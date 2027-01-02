"""Les ISBN-13 candidats d'un livre : Google Books, puis la BnF (SRU, Dublin Core). Aucun lien, aucune décision de carte.

T1 de la PR 4 des liens (plan `pr-liens-livres.md`, § 4 règle 2 et § 5). Le module prend un titre et un créateur, une
session HTTP et la clé Google Books ; il rend des candidats ISBN-13 à clé juste (`Candidats`). C'est la fiche du libraire
qui juge ensuite (`livres_libraire`, T2) : un candidat n'est qu'une piste.

Décisions d'Étienne, 14/12/2026 :
- « ROBOTS C » : tout est permis, rien n'est contourné. Google Books passe par l'API officielle (clé en en-tête, jamais
  dans l'adresse : `google_api`, « CLEYT A ») ; la BnF par son SRU public, sans clé, avec un agent honnête.
- « POEMES B » : le module ne connaît ni Reco ni sa configuration (la clé lui est donnée) ; il n'importe que les
  comparateurs communs de `boutique_matching` (titre strict, nom d'auteur, clé ISBN-13).
- « Refuser plutôt que prendre un premier résultat » : le titre est strict et l'auteur s'accorde, côté Google comme côté
  BnF. Une notice BnF en gros ou grands caractères, ou d'un club (France Loisirs, Le Grand Livre du mois), n'est pas
  candidate : une édition de club ou de lecture adaptée n'est pas celle qu'un lecteur cherche.

La BnF (Dublin Core) : le titre est « Titre / mention de responsabilité » ; la mention, coupée sur « ; » et débarrassée de
« trad. », « traduit par », « préf. », est un auteur, comme le `dc:creator` (« Schmitt, Éric-Emmanuel (1960-....). Auteur du
texte », lu « Éric-Emmanuel Schmitt »). Un ISBN-10 est converti en ISBN-13 après contrôle de sa clé ; la clé du 13 se
recalcule, elle n'est pas celle du 10. Au plus 6 candidats, Google d'abord, chacun à clé ISBN-13 juste.

Pannes : une source qui ne répond pas n'est pas une source qui n'a rien trouvé. `Candidats.pannes` nomme chaque source
muette (« Google Books : quota épuisé ») ; l'appelant attend (`partiel`) quand aucune fiche ne passe, que l'une des
deux ou les deux soient muettes : la panne d'une source d'ISBN ne coupe jamais la passe (revue de la mesure F12,
14/12/2026, R3). Mais quand les deux sont muettes sur `MUETTES_AVANT_ARRET` livres de suite, `Candidats.arreter`
demande l'arrêt de la source (revue, tour 2) : sans cela, une clé absente et une BnF en 503 toute la journée finissaient
en passe « réussie », sans alerte ; une réponse de l'une ou de l'autre remet le compte à zéro. La BnF est « muette » sur
toute réponse autre que 200, une coupure, un 200 qui n'est pas du XML (page de maintenance) ou un diagnostic SRU général
(1 à 9 : erreur ou indisponibilité du service) ; un diagnostic de requête (10 et plus : syntaxe, index) tient au titre
cherché, il vaut « rien trouvé » et se journalise (revue, tour 2 : la règle R3 comptait le 200 illisible pour « rien
trouvé », d'où un précédent pour un livre jamais cherché). Google Books : un 429 de débit (`Retry-After` court
ou raison `rateLimitExceeded`, R2) est une panne de ce livre, qui ne coupe pas Google. Un quota
épuisé ou une clé refusée coupe Google pour **le reste du passage** (l'état est celui d'une `RechercheIsbn`, que
l'appelant crée une fois par passage ; rien ne survit au suivant) : le journal le dit une fois, « BnF seule ».
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET  # raccourci : réponse de la BnF, service public ; defusedxml si la source change
from dataclasses import dataclass

import requests

from boutique_matching import (
    MAX_EAN_ESSAYES,
    auteur_correspond,
    cle_ean13,
    eans_valides,
    titres_correspondent,
    volume_corrobore,
)
from common import log, normalize_text
from google_api import DELAI_S, TEXTE_CLE, TEXTE_QUOTA, Echec, appeler
from music_links_matching import creator_names

GOOGLE_BOOKS = "https://www.googleapis.com/books/v1/volumes"
BNF_SRU = "https://catalogue.bnf.fr/api/SRU"
USER_AGENT = "reco-liens-livres/1.0 (+https://github.com/Etienne-Boursault/Reco)"
MAX_CANDIDATS = 6
MAX_NOTICES = 20
MUETTES_AVANT_ARRET = 3
DIAGNOSTIC_DE_REQUETE = 10  # SRU : 1 à 9, le service ou le protocole ; 10 et plus, la requête (syntaxe, index)
_GOOGLE, _BNF = "Google Books", "BnF"
_DC = "{http://purl.org/dc/elements/1.1/}"
_OAI = "{http://www.openarchives.org/OAI/2.0/oai_dc/}dc"
_SRW_DIAGNOSTICS = "{http://www.loc.gov/zing/srw/}diagnostics"
_RE_DIAGNOSTIC = re.compile(r"info:srw/diagnostic/1/(\d+)")
_RE_ISBN = re.compile(r"^ISBN\s+([0-9Xx][0-9Xx -]{8,16})")
_RE_FIN_DE_MENTION = re.compile(r"\s*;\s*|\s+(?:trad\.|traduit|préf\.|préface)", re.IGNORECASE)
_RE_DATES = re.compile(r"\s*\(.*$")
_EXCLUSIONS = ("gros caracteres", "grands caracteres", "france loisirs", "grand livre du mois")


@dataclass(frozen=True)
class Candidats:
    """Les ISBN-13 à essayer (Google d'abord), les sources qui n'ont pas pu répondre (« BnF : réponse 503 »), et
    `arreter` quand les deux sont muettes depuis `MUETTES_AVANT_ARRET` livres de suite (celui-ci compris)."""

    isbn: tuple[str, ...] = ()
    pannes: tuple[str, ...] = ()
    arreter: bool = False


def isbn10_vers_13(isbn10: str) -> str | None:
    """L'ISBN-13 d'un ISBN-10 à clé juste (modulo 11, « X » vaut 10) ; None sinon. La clé du 13 est recalculée."""
    chiffres = isbn10.upper()
    if not re.fullmatch(r"\d{9}[\dX]", chiffres):
        return None
    somme = sum((10 - i) * (10 if c == "X" else int(c)) for i, c in enumerate(chiffres))
    if somme % 11:
        return None
    base = "978" + chiffres[:9]
    return base + str(cle_ean13(base))


def _isbn_de(identifiant: str) -> str | None:
    """L'ISBN-10 converti ou l'ISBN-13 brut d'un `dc:identifier` « ISBN … » ; la clé du 13 se contrôle plus loin."""
    trouve = _RE_ISBN.match(identifiant.strip())
    chiffres = re.sub(r"[^0-9Xx]", "", trouve.group(1)) if trouve else ""
    return isbn10_vers_13(chiffres) if len(chiffres) == 10 else (chiffres if len(chiffres) == 13 else None)


def _auteur_du_createur(createur: str) -> str:
    """« Schmitt, Éric-Emmanuel (1960-....). Auteur du texte » -> « Éric-Emmanuel Schmitt » (sans dates ni rôle)."""
    nom = _RE_DATES.sub("", createur).strip()
    nom, virgule, prenom = nom.partition(", ")
    return f"{prenom.strip()} {nom}".strip() if virgule else nom


def _texte(notice: ET.Element, champ: str) -> list[str]:
    return [(e.text or "").strip() for e in notice.findall(_DC + champ)]


def _candidat(notice: ET.Element, titre: str, createur: str) -> list[str]:
    """Les ISBN-13 de cette notice, si elle est ce livre (titre strict, auteur), et pas une édition exclue."""
    titres = _texte(notice, "title")
    if not titres:
        return []
    avant, _, mention = titres[0].partition("/")
    auteurs = [_auteur_du_createur(c) for c in _texte(notice, "creator")]
    if mention.strip():
        auteurs.append(_RE_FIN_DE_MENTION.split(mention, maxsplit=1)[0].strip(" ,"))
    tout = normalize_text(" ".join([titres[0], *_texte(notice, "description"), *_texte(notice, "publisher")]))
    if any(m in tout for m in _EXCLUSIONS) or not titres_correspondent(avant, titre) \
            or not auteur_correspond(auteurs, createur):
        return []
    return [i for i in map(_isbn_de, _texte(notice, "identifier")) if i]


def _epure(titre: str) -> str:
    """Le titre sans guillemet doublé, qui casserait la requête (Google comme BnF)."""
    return " ".join(titre.replace('"', " ").split())


class RechercheIsbn:
    """Les candidats ISBN d'un livre pour un passage : l'état « Google coupé » vit ici, pas dans le module."""

    def __init__(self, session: requests.Session, cle: str):
        self._session, self._cle = session, cle
        self._google_coupe: str | None = None  # le texte de la panne qui a coupé Google, tant que ce passage dure
        self._muettes_de_suite = 0  # livres de suite où Google et la BnF étaient muettes toutes deux

    def _couper_google(self, texte: str) -> None:
        self._google_coupe = texte
        log.warning("  Google Books : %s ; BnF seule", texte)

    def chercher(self, titre: str, createur: str | None) -> Candidats:
        """Les candidats de ce titre et de ce créateur ; sans créateur, aucun appel (le refus est à l'appelant)."""
        noms = creator_names(createur)
        if not noms or not titre.strip():
            return Candidats()
        pannes: list[str] = []
        google = self._google(_epure(titre), noms[0], createur or "", pannes)
        google_muet = len(pannes)
        bnf = self._bnf(_epure(titre), noms[0], createur or "", pannes)
        muettes = bool(google_muet) and len(pannes) > google_muet
        self._muettes_de_suite = self._muettes_de_suite + 1 if muettes else 0
        return Candidats(tuple(dict.fromkeys([*google, *bnf]))[:MAX_CANDIDATS], tuple(pannes),
                         arreter=self._muettes_de_suite >= MUETTES_AVANT_ARRET)

    def _google(self, titre: str, nom: str, createur: str, pannes: list[str]) -> list[str]:
        if self._google_coupe is None and not self._cle:
            self._couper_google("clé absente")
        if self._google_coupe is not None:
            pannes.append(f"{_GOOGLE} : {self._google_coupe}")
            return []
        try:
            volumes = appeler(self._session, self._cle, GOOGLE_BOOKS, {
                "q": f'intitle:"{titre}" inauthor:"{_epure(nom)}"', "country": "FR", "maxResults": MAX_EAN_ESSAYES},
                service=_GOOGLE, google_books=True)
        except Echec as echec:
            if echec.texte in (TEXTE_QUOTA, TEXTE_CLE):
                self._couper_google(echec.texte)
            pannes.append(f"{_GOOGLE} : {echec.texte}")
            return []
        return eans_valides([isbn for v in volumes if isinstance(v, dict) for isbn in volume_corrobore(v, titre, createur)])

    def _bnf(self, titre: str, nom: str, createur: str, pannes: list[str]) -> list[str]:
        try:
            reponse = self._session.get(BNF_SRU, params={
                "version": "1.2", "operation": "searchRetrieve", "recordSchema": "dublincore",
                "maximumRecords": MAX_NOTICES, "query": f'bib.title all "{titre}" and bib.author all "{_epure(nom)}"'},
                headers={"User-Agent": USER_AGENT}, timeout=DELAI_S)
        except requests.RequestException as exc:  # F4 : le journal dit pourquoi, sans l'adresse de la requête
            log.warning("  %s : coupure (%s)", _BNF, type(exc).__name__)
            pannes.append(f"{_BNF} : coupure réseau")
            return []
        if reponse.status_code != 200:
            pannes.append(f"{_BNF} : réponse {reponse.status_code}")
            return []
        try:
            racine = ET.fromstring(reponse.content)  # noqa: S314 (raccourci : service public, voir l'import)
        except ET.ParseError:  # une page de maintenance servie en 200 : panne, jamais « rien trouvé » (revue, tour 2)
            pannes.append(f"{_BNF} : réponse illisible")
            return []
        diagnostics = racine.find(f".//{_SRW_DIAGNOSTICS}")
        if diagnostics is not None:
            numeros = [int(m.group(1)) for e in diagnostics.iter() if (m := _RE_DIAGNOSTIC.search(e.text or ""))]
            if not numeros or min(numeros) < DIAGNOSTIC_DE_REQUETE:
                pannes.append(f"{_BNF} : diagnostic SRU {min(numeros) if numeros else 'illisible'}")
            else:  # F4 : propre à ce titre (syntaxe, index), pas une panne du service : rien trouvé, et le journal le dit
                log.warning("  %s : diagnostic SRU %d propre à ce titre ; rien trouvé", _BNF, min(numeros))
            return []
        return eans_valides([isbn for n in racine.iter(_OAI) for isbn in _candidat(n, titre, createur)])
