"""review_publier.py — la garde, la connexion et la déconnexion de l'écran « Publier » (PR-07b-2,
tranche 2.2, 22/11 ; `03` § 5 ; décisions PR07b-D4, D5, D8, D9, D10, D11, D31 ; ADR 0059).

`servir(handler, methode, chemin)` reçoit toute route sous `/publier` de `servir_hors_relecture`,
avant la garde d'origine et le journal de la relecture (D11) : rien de l'écran ne va à la
télémétrie. Il suit la table T-ACCES du plan, dans cet ordre :

1. l'interrupteur `RECO_PUBLICATION_UI` : seule la valeur exacte `1` ouvre (D4), sinon 404, rien lu ;
   puis l'adresse du client (`adresse_admise`, S-9, PR-07b-R2, 24/11) : la boucle locale, ou le réseau
   privé en mode LAN, sinon 403 pour toute méthode, rien lu ;
2. le HTTPS (la connexion est une `ssl.SSLSocket`), sinon 503 (D5) ;
3. `RECO_PUBLICATION_MOT_DE_PASSE`, absente ou mal formée, ou `RECO_PUBLICATION_SESSIONS` relative (T1-7, 25/11) : 503 qui la nomme,
   sans sa valeur (D8) ;
4. pour un POST, l'origine (`_is_same_origin` et `https://` avec le port exact, 403, corps non lu), puis la longueur (16 Kio : 400, 413) ;
5. `/publier/connexion` (le formulaire, ou T-CONNEXION), puis la route connue de `ROUTES` (404) ;
6. la session (le cookie `reco_publier`, jugé par `Sessions.valide`, qui ne lit le fichier que pour
   un cookie bien formé) : 401 et le formulaire ; un fichier illisible, 503 nommé et journalisé (F4).

La connexion (T-CONNEXION) : le champ `mot_de_passe` seul, d'1 Kio au plus (400) ; le frein de
l'adresse jugé **avant** de comparer (429 « réessaie à HH:MM », la minute arrondie au-dessus) ;
un faux compte un échec (401), le 5e ferme l'adresse 15 min (429, une ligne au journal, sans
l'adresse, et l'alerte des connexions, ci-dessous) ; un bon ouvre une session (303 vers `/publier`)
et pose le cookie `Secure; HttpOnly; SameSite=Strict; Path=/publier; Max-Age=<DUREE_SESSION>` (D9). La
déconnexion est un POST gardé (A12) : la session et le cookie effacés.

La session sert à voir ; chaque action qui écrit redemande le mot de passe (D31).
Le frein vit en mémoire, par adresse, jamais journalisé (D10). L'heure vient de `horloge`, que les
tests remplacent (F15). Aucun mot de passe, jeton ni adresse n'est journalisé.

Les routes de l'écran (PR-07b-6, tranche 6.3, 23/11 ; plan PR-07b § 1.6, T-ACTION, T-PUBLIER ;
décisions PR07b-D17, D24, D30, D31, D35, D38, PR07b-6.1-c) ; l'écoute par `client_publieur.appeler`,
la page par `review_render_publier.page_ecran` :

- `GET /publier` : l'état (`/ecran`) et le script qui poste une fois `/publier/actualiser` ;
  `?vue=<nom>` (le nom jugé par `forme_du_nom`, D38, sinon 400 et l'écoute pas appelée) et
  `?actualise=1` : l'état, le compte rendu et la vue nommée seule, **jamais le script** (D35 : pas de
  boucle). Un autre paramètre, ou un paramètre répété : 400. Le script ne vient qu'avec un état.
- `POST /publier/actualiser` : `/actualiser`, puis 303 vers `?vue=<nom>` si une préparation est faite,
  sinon vers `?actualise=1` ; `attendre` et `erreur` s'affichent (D30 : rien n'est retenté).
- `POST /publier/publier`, T-ACTION : T1 les champs à leur forme (400, mot de passe non lu) ; T2 le
  frein, jugé avant de comparer (429) ; T3 un mot de passe faux (401, l'échec compté, la vue de
  nouveau : seul `/ecran`, qui ne fait que lire, est appelé) ; T4 le 5e (429) ; T5 les champs
  transmis tels quels à `/publier` (D17), et l'issue de T-PUBLIER dite par son texte. Rien ne part à
  `/publier` avant le bon mot de passe (F17). Le frein est celui de la connexion.
- PR-07b-6, tour 1 : T3 dit « Mot de passe faux » en tête de page quel que soit le résultat de `/ecran`
  (401 ; 503 pour une `erreur`) ; une issue de `/publier` hors de T-PUBLIER est « illisible », jamais
  une réussite ; un état illisible au rendu se sert en 503, sans le script.
- Toute `erreur` de l'écoute, la source étrangère de `/ecran` (D33) comprise, se sert en 503 (6.1-c).
  Pendant l'appel, la relecture, à fil unique, est figée (D24).

L'historique et le retour (PR-07b-7, tranche 7.2, 23/11 ; plan PR-07b § 1.7, T-RETOUR ; PR07b-D35, D38,
PR07v-D109, DV-07v-4 A), **sans mot de passe** (le retour ne fait que préparer ; l'approbation reste à T-ACTION) :

- `GET /publier?historique=<depuis>` : `depuis` un entier sûr (400 sans appel, sinon), une page de `/historique`,
  sans le script (D35) ;
- `POST /publier/retour { numero }` : `/retour` (`preparer retour:n`), puis 303 vers `?vue=<nom>` si la préparation
  est faite (R4) ; un refus se dit sans bouton (R1, R2), avec le remède « depuis le poste » si l'export manque (R3).

PR-07b-R1, tranche R1.1b-2 (23/11 ; plan PR-07b-R § 3.1, U7 bis ; constat C-1, L-6) : `journal`, le nombre de lignes du journal
des épisodes que la page a montré, est un champ obligatoire de T1, envoyé à `/publier` en entier JSON.

L'alerte des connexions (PR-07b-7, tranche 7.3, 23/11 ; plan § 1.7, T-CONNEXION C5, T-ACTION T4 ; PR07b-D10) : quand le
frein ferme une adresse, par la connexion ou par une action, `_mot_de_passe_bon` appelle `/signaler { cause: "connexion" }`
une fois (la cause seule : ni adresse ni navigateur) ; l'échec suivant, l'adresse fermée, n'appelle rien (T2). Lever, retirer et
rétablir, sous T-ACTION : `review_publier_actions` (ce module passerait 500 lignes), dont `inscrire()` ajoute les routes à `ROUTES` ;
l'entrée réelle, `review_hors_relecture`, l'appelle au chargement (T1-10, PR-07b-R2, 24/11 : plus d'import circulaire).

Revue de 07b-7, tour 1 (23/11 ; PR07b-7.T1-a, T1-1) : l'appel ne se fait plus dans la requête. `review_alerte_connexion.Alerte` le
lance sur un fil à part, le retente toutes les 60 s tant que rien n'a pu partir (15 min au plus ; R1.8, PR07bR-D8), n'en garde qu'une en cours
et qu'une par 15 min, quelle que soit l'adresse ; la page du 5e échec porte une seule phrase fixe, sans promesse (R2T1-2, PR07bR-2.T1-a), un échec final se
journalise (F4) et l'écran suivant le dit (depuis R2.3a, C-10 et T2-5 : toute page d'une session, avec le moment du constat). T1-9 : un mot de passe faux sur lever, retirer ou rétablir relit l'écran avec la vue
ouverte (le champ caché `vue`, jugé par `forme_du_nom`, comme « Approuver et publier »).

PR-07b-R1, tranche R1.7a (23/11 ; plan PR-07b-R § 3.6 ; PR07bR-D6, C-4) : `_page`, seule, lit l'avis d'une action
(`review_avis_publier`), sur `?vue=` et `?actualise=1` ; si `/ecran` échoue alors, l'avis, déjà effacé, passe en `details`.

PR-07b-R1, tranche R1.7b (23/11 ; même plan, H2, H3) : toute issue de `/publier` après le bon mot de passe redirige, pour qu'un
refus rechargé après la levée d'un blocage ne republie pas. Publiée : `?actualise=1` ; sinon, retour à la préparation.
"""

from __future__ import annotations

import math
import os
import re
import ssl
import time
import urllib.parse
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path

import common
import review_session
from client_publieur import ILLISIBLE, Reponse, appeler, entier_sur
from common import log
from review_alerte_connexion import A_DIRE, Alerte
from review_avis_publier import BLOQUANTS_MAX, BoiteAvis, conclure
from review_entetes_publier import ENTETES_PUBLIER
from review_handler_base import _parse_post_data, adresse_admise, lire_origine
from review_render_publier import (
    NOM_PREPARATION,
    page_connexion,
    page_ecran,
    page_historique,
    rendre_ecran,
)
from review_session import (
    MAX_CHAMP,
    ConfigurationMotDePasse,
    Frein,
    Sessions,
    SessionsIndisponibles,
    empreinte_configuree,
    generation_courante,
    verifier_mot_de_passe,
)

VAR_UI = "RECO_PUBLICATION_UI"
COOKIE = "reco_publier"
_ATTRIBUTS = "Path=/publier; Secure; HttpOnly; SameSite=Strict"
MAX_CORPS = 16 * 1024
CONNEXION = "/publier/connexion"
CHAMPS_PUBLIER = ("preparation", "lot", "arrivee", "journal", "resume")  # le corps de `/publier` (`ecoute.ts`)
MAX_RESUME = 1000
ISSUES_PUBLIER = {"publiee": "suite", "deja-publiee": "suite", "en-cours": "attendre", "refus": "erreur"}  # T-PUBLIER
_HEX64 = re.compile(r"[0-9a-f]{64}")
# T-RETOUR R3 : les trois refus d'`exportDe` (`registres.ts`) nomment `<n>.export.gz` ; un test les y lit (F2).
MARQUE_EXPORT = ".export.gz"
REMEDE_EXPORT = (" — l’export de venus manque ou ne se lit pas : le retour se fait alors depuis le poste, "
                 "qui reconstitue l’état visé à partir du journal du site (03 § 6).")

horloge: Callable[[], float] = time.time
frein = Frein(lambda: horloge())
boite_avis = BoiteAvis(lambda: horloge())  # C-4 : ce que dit une action, jusqu'à sa page d'arrivée
horloge_alerte: Callable[[], float] = time.monotonic  # T2-3 : l'intervalle et la durée de l'alerte ne reculent jamais (un pas d'horloge ne les rallonge pas)


def nouvelle_alerte() -> Alerte:
    # `appeler` et les horloges, lus à chaque appel (les tests les remplacent)
    return Alerte(lambda route, corps: appeler(route, corps), lambda: horloge_alerte(), mur=lambda: horloge())


alerte = nouvelle_alerte()


def ui_ouverte(environ: Mapping[str, str]) -> bool:
    return environ.get(VAR_UI) == "1"


def _chemin_sessions() -> Path:
    # S-7 (PR-ATELIER, D3, 25/11 ; ATELIER-D18) : `RECO_PUBLICATION_SESSIONS` désigne le fichier (monté hors de `tools/output`) ;
    # sans elle, l'ancien chemin. T1-7 (revue 1 de la partie D) : un chemin relatif se lirait dans `tools/`, hors du volume ;
    # il ferme l'écran comme un mot de passe mal configuré (A3), sans dire la valeur.
    valeur = os.environ.get("RECO_PUBLICATION_SESSIONS")
    if valeur and not Path(valeur).is_absolute():
        raise SessionsIndisponibles("RECO_PUBLICATION_SESSIONS doit être un chemin absolu")
    return Path(valeur) if valeur else common.OUTPUT_DIR / "publier" / "sessions.json"


def _sessions() -> Sessions:
    # Lu à chaque requête : les tests déplacent `common.OUTPUT_DIR`. A3 de `_servir` a jugé la configuration.
    return Sessions(_chemin_sessions(), lambda: horloge(), generation_courante(os.environ))


def _texte(handler, code: int, message: str) -> None:
    handler._send(code, message, headers={"Content-Type": "text/plain; charset=utf-8"})


def _indisponible(handler, exc: Exception) -> None:
    log.error("Écran « Publier » fermé : %s", exc)
    _texte(handler, 503, f"Écran « Publier » indisponible : {exc}")


def _cookie(handler) -> str | None:
    for morceau in (handler.headers.get("Cookie") or "").split(";"):
        nom, _, valeur = morceau.strip().partition("=")
        if nom == COOKIE:
            return valeur
    return None


def _corps(handler) -> dict[str, list[str]] | None:
    """Le corps d'un POST ; `None` si la réponse est déjà partie (400, 413)."""
    try:
        longueur = int(handler.headers.get("Content-Length"))
    except (TypeError, ValueError):  # absente, ou pas un nombre
        longueur = -1
    if longueur < 0:
        _texte(handler, 400, "Longueur du corps absente ou fausse")
        return None
    if longueur > MAX_CORPS:
        _texte(handler, 413, "Corps trop long")
        return None
    return _parse_post_data(handler.rfile.read(longueur))


def _paris(t: float) -> datetime:
    """L'heure de Paris : le conteneur est en UTC (T1-1). La règle de l'Union européenne (heure d'été du
    dernier dimanche de mars au dernier dimanche d'octobre, 1 h UTC) évite `zoneinfo`, dont les données
    manquent sous Windows. raccourci : la règle codée en dur, à revoir si l'Union la change."""
    u = datetime.fromtimestamp(t, UTC)

    def dernier_dimanche(mois: int) -> datetime:  # mars et octobre ont 31 jours
        fin = datetime(u.year, mois, 31, 1, tzinfo=UTC)
        return fin - timedelta(days=(fin.weekday() + 1) % 7)

    ete = dernier_dimanche(3) <= u < dernier_dimanche(10)
    return u + timedelta(hours=2 if ete else 1)


def _heure_de_paris(t: float) -> str:
    return _paris(t).strftime("%H:%M")


def _alerte_dite() -> str:
    """C-10, T2-5 (PR-07b-R2, 23/11) : la phrase de toute page d'une session, avec le jour et l'heure du constat ; la connexion
    ne la dit pas (aucun mot de passe donné). « Constat » : le moment où l'échec a été su, pas celui d'un envoi qu'on ignore (F8)."""
    etat, quand = alerte.constat()
    return "" if etat == "aucune" else f"{A_DIRE[etat]} Constat du {_paris(quand).strftime('%d/%m à %H:%M')}."


def _origine_https(handler) -> bool:
    """T1-7 : `_is_same_origin` ignore le schéma et admet une origine sans port ; l'écran exige
    `https://` et le même hôte:port que la requête. S-3 : une forme illisible est refusée, sans lever."""
    origine = lire_origine(handler.headers.get("Origin") or handler.headers.get("Referer") or "")
    return (origine is not None and origine.scheme == "https"
            and origine.netloc.lower() == (handler.headers.get("Host") or "").lower())


def _trop_d_essais(handler, fin: float, plus: str = "") -> None:
    heure = _heure_de_paris(math.ceil(fin / 60) * 60)
    handler._send(429, page_connexion(f"Trop d'essais : réessaie à {heure}.{plus}"))


# R2T1-2 (revue 07b-R2, 24/11 ; PR07bR-2.T1-a) : la seule phrase de la page du 5e échec, fixe et vraie dans tous les cas, quel que
# soit l'état de l'alerte : un visiteur sans mot de passe n'apprend rien de cet état (il se lit sur les pages d'une session).
PHRASE_5E_ECHEC = " Ces essais répétés peuvent déclencher une alerte."


def _mot_de_passe_bon(handler, valeurs: list[str], refuser: Callable[[], None]) -> bool:
    """Le frein de l'adresse jugé avant de comparer (C2, T2 : 429) ; un mot de passe absent, répété,
    vide, de plus d'1 Kio ou faux compte un échec (C4, T3 : `refuser`), le 5e ferme l'adresse (C5, T4)."""
    adresse = handler.client_address[0]
    fin = frein.ferme_jusqu_a(adresse)
    if fin is not None:
        _trop_d_essais(handler, fin)
        return False
    if len(valeurs) == 1 and 0 < len(valeurs[0].encode("utf-8")) <= MAX_CHAMP and verifier_mot_de_passe(valeurs[0], os.environ):
        return True
    if frein.echec(adresse):
        log.warning("Écran « Publier » : une adresse fermée 15 min après 5 échecs du mot de passe")
        fin = frein.ferme_jusqu_a(adresse)  # lue avant `fermer()` : un lanceur synchrone (les tests) avance l'horloge
        alerte.fermer()  # C5, T4 : l'alerte part hors de la requête ; son texte ne va sur aucune page (R2T1-2)
        _trop_d_essais(handler, fin, PHRASE_5E_ECHEC)
    else:
        refuser()
    return False


def _connexion(handler, donnees: dict[str, list[str]]) -> None:
    valeurs = donnees.get("mot_de_passe", [])
    if len(valeurs) != 1 or len(valeurs[0].encode("utf-8")) > MAX_CHAMP:
        _texte(handler, 400, "Champ mot_de_passe absent, répété ou trop long")  # C1
        return
    if not _mot_de_passe_bon(handler, valeurs, lambda: handler._send(401, page_connexion("Mot de passe refusé."))):
        return  # C2, C4, C5
    try:
        jeton = _sessions().ouvrir()
    except SessionsIndisponibles as exc:
        _indisponible(handler, exc)  # C6 : aucun cookie
        return
    handler._send(303, headers={"Location": "/publier",  # C3
                                "Set-Cookie": f"{COOKIE}={jeton}; {_ATTRIBUTS}; Max-Age={review_session.DUREE_SESSION}"})


def forme_du_nom(nom: str) -> bool:
    """`formeDuNom` d'`approbations.ts` (D38), jouée sur la table commune `noms-preparation.json`."""
    return NOM_PREPARATION.fullmatch(nom) is not None


def _avis(handler, r: Reponse, code: int = 200, **options) -> None:
    """Une réponse sans état à montrer : son texte ; une erreur en 503 (6.1-c). `options` : `mot_de_passe_faux` (T1-4)."""
    handler._send(503 if r.conduite == "erreur" else code, page_ecran(None, r, alerte=_alerte_dite(), **options))


def _ecran(handler, corps: dict, code: int = 200, **options) -> None:
    """`/ecran`, puis l'écran ; le script n'est rendu qu'avec un état lisible, et un état illisible se sert en 503 (T1-5).
    T1-4 : « Mot de passe faux » (`options`) se dit aussi quand `/ecran` n'a pas d'état."""
    r = appeler("/ecran", corps)
    if r.conduite != "suite":
        gardees = {k: v for k, v in options.items() if k == "mot_de_passe_faux"}
        if "avis" in options:  # C-4 : déjà effacé, il ne serait plus dit ; le même texte ne se répète pas
            gardees["details"] = tuple(x for x in (options["avis"].texte, *options["details"]) if x != r.texte)
        _avis(handler, r, code, **gardees)
        return
    page, lisible = rendre_ecran(r.corps, alerte=_alerte_dite(), **options)  # T1-1, PR07bR-D16 : la dernière alerte perdue ou incertaine se dit
    handler._send(code if lisible else 503, page)


def _page(handler, donnees, jeton) -> None:
    """D35 : sans paramètre, l'état et le script ; `?vue=<nom>` (D38) ou `?actualise=1`, sans lui."""
    parametres = urllib.parse.parse_qs(urllib.parse.urlsplit(handler.path).query, keep_blank_values=True)
    vue = parametres.get("vue", [""])
    if not parametres:
        _ecran(handler, {}, actualiser=True)
    elif parametres == {"actualise": ["1"]}:
        _ecran(handler, {}, **boite_avis.lire(jeton))
    elif list(parametres) == ["vue"] and len(vue) == 1 and forme_du_nom(vue[0]):
        _ecran(handler, {"vue": vue[0]}, **boite_avis.lire(jeton))
    elif list(parametres) == ["historique"] and (depuis := entier_sur(parametres["historique"])) is not None:
        _historique(handler, depuis)
    else:
        _texte(handler, 400, "Paramètre inconnu ou répété, ou nom de préparation hors de sa forme")


def _actualiser(handler, donnees, jeton) -> None:
    """303 vers la préparation faite, sinon vers `?actualise=1` (D35) ; attendre et erreur s'affichent."""
    r = appeler("/actualiser", {})
    if r.conduite in ("attendre", "erreur"):
        _avis(handler, r)
        return
    vue = (r.corps or {}).get("vue")  # `rien` (publication coupée) n'a pas de corps : le compte rendu le dit (O1)
    if vue is not None and not forme_du_nom(vue):
        log.error("Écran « Publier » : l’actualisation nomme une préparation hors de sa forme ; la page sans vue")
        vue = None
    handler._send(303, headers={"Location": f"/publier?vue={vue}" if vue else "/publier?actualise=1"})


def _champs_publier(donnees: dict[str, list[str]]) -> dict[str, str | int] | None:
    """T1 : chaque champ une fois, à sa forme ; ceux de `/publier` dans `ecoute.ts`, qui les rejuge
    (`SCHEMA_APPROBATION`, `POINT`). `journal` part en entier JSON : l'écoute refuse un texte (C-1). raccourci : les 64 hex et le résumé recopiés (F2), sans table
    commune : un désaccord rend 400 `corps` à l'écoute, jamais une publication ; à verser si ils changent."""
    if any(len(donnees.get(k, [])) != 1 for k in CHAMPS_PUBLIER):
        return None
    c: dict = {k: donnees[k][0] for k in CHAMPS_PUBLIER} | {"journal": entier_sur(donnees["journal"])}
    bons = (c["journal"] is not None and forme_du_nom(c["preparation"]) and _HEX64.fullmatch(c["lot"]) and _HEX64.fullmatch(c["arrivee"])
            and 0 < len(c["resume"]) <= MAX_RESUME and "\0" not in c["resume"])
    return c if bons else None


def _publier(handler, donnees, jeton) -> None:
    """T-ACTION (D31) : rien ne part à l'écoute avant le bon mot de passe (F17) ; puis T-PUBLIER."""
    champs = _champs_publier(donnees)
    if champs is None:
        _texte(handler, 400, "Champs de la préparation absents, répétés ou hors de leur forme")  # T1
        return
    vue = {"vue": champs["preparation"]}
    if not _mot_de_passe_bon(handler, donnees.get("mot_de_passe", []),
                             lambda: _ecran(handler, vue, 401, mot_de_passe_faux=True)):
        return  # T2 à T4 ; T3 relit l'écran pour montrer la vue de nouveau
    r = appeler("/publier", champs)  # T5 : les champs tels quels (D17), `journal` en entier JSON (C-1)
    if r.conduite != "suite":
        conclure(handler, boite_avis, jeton, r, vue["vue"])  # H3
        return
    # T1-3 : une table fermée ; une issue qui n'est pas celle de T-PUBLIER n'est jamais dite en vert (désaccord de versions).
    conduite = ISSUES_PUBLIER.get(r.corps["issue"])
    avis = Reponse(conduite, r.texte) if conduite else Reponse("attendre", ILLISIBLE)
    conclure(handler, boite_avis, jeton, avis, None if conduite == "suite" else vue["vue"])  # H2, sinon H3


def _historique(handler, depuis: int) -> None:
    """HISTO-1 : une page de l'historique, sans le script (D35) ; une erreur de l'écoute en 503."""
    r = appeler("/historique", {"depuis": depuis})
    if r.conduite != "suite":
        _avis(handler, r)
        return
    handler._send(200, page_historique(r.corps, depuis, alerte=_alerte_dite()))


def _retour(handler, donnees, jeton) -> None:
    """T-RETOUR : `/retour` prépare le renvoi complet (PR07v-D109), sans mot de passe : l'approbation reste sous
    T-ACTION. R4 : 303 vers la vue nommée (D35, D38) ; R1 à R3 : le refus, sans bouton, et le remède pour un export (R3)."""
    numero = entier_sur(donnees.get("numero", []))
    if numero is None:
        _texte(handler, 400, "Champ numero absent, répété ou hors de sa forme")
        return
    r = appeler("/retour", {"numero": numero})
    if r.conduite != "suite":
        _avis(handler, r)
        return
    ligne, d = r.corps, r.corps.get("donnees")
    if ligne["issue"] == "preparee":
        if forme_du_nom(d["preparation"]):
            handler._send(303, headers={"Location": f"/publier?vue={d['preparation']}"})
            return
        log.error("Écran « Publier » : le retour au n° %s nomme une préparation hors de sa forme ; rien n’est montré", numero)
        handler._send(200, page_ecran(None, Reponse("attendre", ILLISIBLE), alerte=_alerte_dite()))
        return
    refus = d["refus"] if d is not None else ligne["texte"]  # un arrêt nommé de `principal` n'a pas de `donnees`
    tous = [b["message"] for b in (d or {}).get("bloquants", [])]  # R5 : jugés par le client (T2-4), que la page échappe (T1-6)
    bloquants = (*tous[:BLOQUANTS_MAX], *((f"et {len(tous) - BLOQUANTS_MAX} de plus",) if len(tous) > BLOQUANTS_MAX else ()))
    handler._send(200, page_ecran(None, Reponse("erreur", refus + (REMEDE_EXPORT if MARQUE_EXPORT in refus else "")), details=bloquants, alerte=_alerte_dite()))


def _deconnexion(handler, donnees, jeton) -> None:
    _sessions().fermer(jeton)
    handler._send(303, headers={"Location": CONNEXION, "Set-Cookie": f"{COOKIE}=; {_ATTRIBUTS}; Max-Age=0"})


#: Les routes gardées par la session (A12) ; la connexion est jugée avant elles.
ROUTES: dict[tuple[str, str], Callable] = {
    ("GET", "/publier"): _page,
    ("POST", "/publier/actualiser"): _actualiser,
    ("POST", "/publier/publier"): _publier,
    ("POST", "/publier/retour"): _retour,
    ("POST", "/publier/deconnexion"): _deconnexion,
}


def servir(handler, methode: str, chemin: str) -> None:
    envoyer = handler._send

    def sans_cache(code, corps="", headers=None):  # T1-6 : rien n'est repris du cache ; S-4 (D9) : toute réponse porte ses en-têtes
        envoyer(code, corps, {"Cache-Control": "no-store", **(headers or {}), **ENTETES_PUBLIER})

    handler._send = sans_cache
    try:
        _servir(handler, methode, chemin)
    finally:  # T2-1 : l'enveloppe ne survit pas à la requête (`protocol_version` n'est pas posé : une requête par connexion, pour l'instant)
        del handler._send


def _servir(handler, methode: str, chemin: str) -> None:
    if not ui_ouverte(os.environ):
        handler._send_404()  # A1
        return
    if not adresse_admise(handler.client_address[0]):
        _texte(handler, 403, "Forbidden (adresse non admise)")  # AC2 : toute méthode, avant toute lecture (S-9)
        return
    if not isinstance(handler.connection, ssl.SSLSocket):
        _texte(handler, 503, "L'écran « Publier » exige HTTPS")  # A2
        return
    try:
        empreinte_configuree(os.environ)
        _chemin_sessions()
    except (ConfigurationMotDePasse, SessionsIndisponibles) as exc:
        _indisponible(handler, exc)  # A3
        return
    donnees: dict[str, list[str]] = {}
    if methode == "POST":
        if not (handler._is_same_origin() and _origine_https(handler)):
            _texte(handler, 403, "Forbidden (cross-site)")  # A4
            return
        donnees = _corps(handler)
        if donnees is None:
            return  # A5
    if chemin == CONNEXION:
        if methode == "GET":
            handler._send(200, page_connexion())  # A7
        else:
            _connexion(handler, donnees)  # A8
        return
    route = ROUTES.get((methode, chemin))
    if route is None:
        handler._send_404()  # A6
        return
    jeton = _cookie(handler)
    try:
        if not _sessions().valide(jeton):
            handler._send(401, page_connexion())  # A9, A11
            return
        route(handler, donnees, jeton)  # A12
    except SessionsIndisponibles as exc:
        _indisponible(handler, exc)  # A10 ; la déconnexion lève avant de répondre
