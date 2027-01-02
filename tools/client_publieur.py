"""client_publieur.py — le client de l'écoute du publieur, pour l'écran « Publier » de la relecture
(PR-07b-6, tranche 6.1, 23/11 ; plan PR-07b § 1.6, § 3.7 T-ECOUTE et § 3.8 T-REPONSE ; décisions
PR07b-D3, D24, D25, D30, D33).

`appeler(route, corps, environ)` poste `corps` à l'écoute (`src/publieur/ecoute.ts`) et rend une
`Reponse` : la conduite de l'écran, le texte qu'il montre et le corps lu, selon T-REPONSE.

- PR07b-D25 : la relecture lit les mêmes noms que l'écoute : `RECO_PUBLICATION_ECOUTE_PORT`,
  `RECO_PUBLICATION_JETON_FICHIER`, `RECO_PUBLICATION_ECOUTE_SOURCE` ; une fausse est nommée, jamais
  sa valeur, et l'écoute n'est pas appelée.
- PR07b-D3 : le jeton est relu dans son fichier à chaque appel, par la règle de la table commune
  `tests/fixtures/jeton-ecoute.json` (F2) ; il ne va que dans l'en-tête `Authorization`, jamais
  dans un texte, un journal ni une exception.
- PR07b-D24 : `http.client` vers `127.0.0.1`, une borne par route, celle de l'écoute plus une minute.
- F1 : chaque réponse est jugée contre la forme des fixtures `tests/fixtures/ecoute/` ; hors de sa
  forme, `ReponseIllisible`, que T-REPONSE rend « illisible » : une erreur pour `/ecran`, une attente
  pour une action, qui a pu partir (D30).
- PR07b-D30 : pas de réponse avant la borne, 504 `borne` ou 500 `fils` : l'état se relit à
  l'actualisation, rien n'est retenté. Une connexion coupée sans réponse suit la même ligne, et se
  journalise (F4), comme la borne du client, que l'écoute ne voit pas.
- PR07b-D33 : la source de l'écran rendu par `/ecran` doit être celle de la relecture.
- PR-07b-6, tour 1 (23/11) : l'issue d'une ligne se juge par commande (`issues_de`, table jouée contre
  `ecoute/issues.json`, écrite par le TypeScript) ; `apres: null` et un JSON trop imbriqué sont illisibles ;
  la source de la variable suit `formeSource` (table `source-ecoute.json`, jouée aussi par le TypeScript).
- PR-07b-7, tranche 7.2 (23/11 ; plan § 1.7, T-ROUTES ; PR07v-D109) : `/historique` (2 min), `/retour` (`preparer
  retour:n`, 15 min) et `/signaler` (2 min), une minute de plus chacune ; les `donnees` d'une page de l'historique,
  et le nom ou le refus d'un retour, jugés contre les fixtures ; une page de l'historique illisible est une erreur,
  comme `/ecran` (une lecture : rien n'a pu partir, 6.1-c).
- PR-07b-8, tranche 8.4 (23/11 ; plan § 3.15 T-CONFLIT ; PR07b-D19, D36, PR07b-8.3-a) : `donnees.recuperation` d'un `/ecran`
  lu, toujours présent, `null` ou un `cas` fermé, se juge ici contre `SCHEMA_CONFLIT` et `SCHEMA_DEFAUTS` (F1) : un `cas`
  inconnu, une entité sans ses champs ou une valeur hors de sa forme rendent la réponse illisible.
- PR-07b-R1, tranche R1.8 (23/11 ; plan PR-07b-R § 3.7 ; PR07bR-D8) : `Reponse.retentable` dit que rien n'a pu partir : `occupe`,
  `verrou`, la connexion refusée. Seule l'alerte des connexions le lit ; un résultat incertain n'est jamais rejoué.
- PR-ATELIER, tranche D2b (25/11 ; ATELIER-D16, S-2, essai SOC-3) : hors Windows, l'écoute se joint par la socket Unix
  `RECO_PUBLICATION_ECOUTE_SOCKET` (chemin absolu), le même HTTP, les mêmes en-têtes ; le client ne retombe jamais sur
  TCP, même si `RECO_PUBLICATION_ECOUTE_PORT` est posé (le jeton ne doit pas voyager sur un port que l'hôte voit).
  Une socket absente ou restée d'un arrêt brutal est « l'écoute ne répond pas », retentable. Sous `win32` (le poste),
  le port reste la règle et la socket est refusée (H12). La plateforme est un paramètre injecté, `sys.platform` par
  défaut. Le journal ne dit jamais le chemin de la socket.

Les conduites : `attendre`, `erreur`, `rien` (publication coupée) et `suite` (la route décide, sur
`corps` : T-PUBLIER, T-OUVERTURE, T-LEVER).
"""

from __future__ import annotations

import http.client
import json
import os
import re
import socket
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from common import log

VAR_PORT = "RECO_PUBLICATION_ECOUTE_PORT"
VAR_SOCKET = "RECO_PUBLICATION_ECOUTE_SOCKET"
VAR_JETON = "RECO_PUBLICATION_JETON_FICHIER"
VAR_SOURCE = "RECO_PUBLICATION_ECOUTE_SOURCE"

# T-ROUTES, les routes livrées (07b-3 à 07b-7) : la commande de la ligne rendue, ou `None` pour
# une réponse composée ; la borne en secondes, celle de l'écoute plus une minute (D24).
COMMANDES = {"/lever": "lever", "/retirer-episode": "retirer-episode", "/retablir-episode": "retablir-episode", "/publier": "publier-ecran", "/ecran": None, "/actualiser": None,
             "/historique": "historique", "/retour": "preparer", "/signaler": "signaler"}
BORNES = {"/lever": 180, "/retirer-episode": 180, "/retablir-episode": 180, "/publier": 660, "/ecran": 180, "/actualiser": 960,
          "/historique": 180, "/retour": 960, "/signaler": 180}
# PR07b-6.1-c : une lecture illisible est une erreur (rien n'a pu partir) ; toute autre route attend (D30).
LECTURES = ("/ecran", "/historique")

RELIRE = "l’état se relit à l’actualisation"
ACCORD = "l’écran et l’écoute ne s’accordent pas"
ILLISIBLE = "réponse de l’écoute illisible"
# T-REPONSE, une ligne par refus de l'écoute (fixture `ecoute/erreurs.json`) : son statut, la
# conduite, le texte, et s'il va au journal.
REFUS = {
    "jeton": (401, "erreur", ACCORD, True),
    "route": (404, "erreur", ACCORD, True),
    "corps": (400, "erreur", ACCORD, True),
    "publication-coupee": (503, "rien", "publication coupée", False),
    "occupe": (409, "attendre", "une opération est en cours : actualise dans un moment", False),
    "verrou": (503, "attendre", "la vérification ou la copie de nuit tient le verrou ; réessaie dans une minute", False),
    "borne": (504, "attendre", RELIRE, False),
    "fils": (500, "attendre", RELIRE, False),
    "lancement": (500, "erreur", "l’écoute n’a pas pu lancer la commande ; rien n’est parti", True),
}
# PR07bR-D8 : les refus où la commande n'a pas été lancée : les seuls, avec la connexion refusée, qu'on peut retenter.
RETENTABLES = ("occupe", "verrou")
# Le code de chaque issue de la ligne de sortie (`SCHEMA_SORTIE`, `src/publieur/sortie.ts`).
CODE_DE = {
    "preparee": 0, "publiee": 0, "deja-publiee": 0, "en-cours": 1, "lu": 0, "rien": 0, "conclu": 0, "attend-tour": 0,
    "attend-envoi": 0, "sous-blocage": 0, "bloque": 0, "sans-reponse": 1,
    "fait": 0, "incertaine": 1, "refus": 1, "usage": 2, "configuration": 2, "vecteurs": 3, "coupee": 0,
}
# Les issues propres d'une commande, qui remplacent `fait` (`PROPRES` de `sortie.ts`) ; les communes s'y ajoutent.
# PR-07b-6, T1-3 (F1, F2) : une issue se juge par commande, comme `SCHEMA_SORTIE` ; la table est jouée contre
# la fixture `ecoute/issues.json`, écrite par le TypeScript (`issuesDe`).
_PROPRES = {
    "preparer": ("preparee",), "publier-ecran": ("publiee", "deja-publiee", "en-cours"), "ecran": ("lu",), "vue": ("lu",), "historique": ("lu",),
    "recuperer": ("rien", "conclu", "attend-tour", "attend-envoi", "sous-blocage", "bloque", "sans-reponse"), "signaler": ("fait", "incertaine"),
}
_COMMUNES = ("refus", "usage", "configuration", "vecteurs", "coupee")
# `formeSource` (`configuration.ts`, `FORMATS.source`) ; jouée contre `fixtures/source-ecoute.json` (PR-07b-6, T1-7, F2).
_SOURCE = re.compile(r"(?=.{1,64}\Z)[a-z0-9]+(?:-[a-z0-9]+)*")
_JETON = re.compile(r"([A-Za-z0-9_-]{43})(\r?\n)?")
_PORT = re.compile(r"[1-9][0-9]{0,4}")
_ENTIER = re.compile(r"0|[1-9][0-9]{0,15}")
ENTIER_SUR_MAX = 2**53 - 1
# `TABLES` (`empreinte.ts`), recopiée et lue dans le TypeScript par un test (F2).
TABLES = ("sources", "episodes", "oeuvres", "liens", "citations", "redirections")
# T-CONFLIT, un `cas` par ligne de K2 à K7 (`Recuperation`, `ecran.ts`) : ses champs.
# PR07b-8.T1-a : `plus` (les entités au-delà du plafond, T1-2) et `acceptable` (la case, T1-5) sont calculés par le TypeScript.
# PR-07b-R2, R2.2 (23/11, T2-4, PR07bR-D13) : `defautsCoupes` aussi ; `plus` reste propre aux conflits.
CHAMPS_DU_CAS = {"conflit": ("cas", "conflit", "plus", "plusImpossibles"), "defauts": ("cas", "defauts", "defautsCoupes", "acceptable"), "motif": ("cas",),
                 "conflit-illisible": ("cas", "fichier"), "defauts-illisibles": ("cas", "fichier"),
                 "conflit-et-defauts": ("cas", "conflit", "plus", "plusImpossibles")}


class ReponseIllisible(ValueError):
    """Une réponse de l'écoute hors de sa forme (F1)."""


@dataclass(frozen=True)
class Reponse:
    conduite: str  # attendre, erreur, rien, suite
    texte: str
    corps: dict | None = None
    retentable: bool = False  # PR07bR-D8 : vrai seulement si rien n'a pu partir ; ce qui n'est pas dit retentable ne se retente pas


def entier_sur(valeurs: list[str]) -> int | None:
    """Une seule valeur, un entier sûr ≥ 0 écrit sans zéro de tête (`POINT.shape.numero` d'`ecoute.ts`, qui rejuge),
    ou `None`. raccourci : la règle recopiée (F2), sans table commune : un désaccord rend 400 `corps` à l'écoute."""
    if len(valeurs) != 1 or not _ENTIER.fullmatch(valeurs[0]) or int(valeurs[0]) > ENTIER_SUR_MAX:
        return None
    return int(valeurs[0])


def lire_jeton(chemin: str | None) -> str | None:
    """Le jeton du fichier `chemin` par la règle de D3, ou `None` : absent, illisible, hors forme."""
    if not chemin:
        return None
    try:
        texte = Path(chemin).read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    m = _JETON.fullmatch(texte)
    return m[1] if m else None


def _exige(condition: bool, quoi: str) -> None:
    if not condition:
        raise ReponseIllisible(quoi)


def _objet(o, requises: tuple[str, ...], permises: tuple[str, ...] = ()) -> None:
    _exige(isinstance(o, dict) and set(requises) <= o.keys() <= {*requises, *permises}, f"champs attendus {requises}")


def _texte(o) -> bool:
    return isinstance(o, str)


def issues_de(commande: str) -> tuple[str, ...]:
    """Les issues permises à `commande` : ses propres, ou `fait`, puis les communes (`issuesDe` de `sortie.ts`)."""
    return (*_PROPRES.get(commande, ("fait",)), *_COMMUNES)


def forme_ligne(o, commande: str) -> None:
    """Une ligne de sortie de `commande`, à la forme de `SCHEMA_SORTIE` ; `donnees` n'est pas jugé, sauf la source et
    `recuperation` d'un `ecran` lu (D33 ; PR-07b-8 : `_recuperation`, en détail : un champ renommé côté TypeScript rend tout
    `/ecran` illisible, d'où la fixture) et les `donnees` de l'historique, d'une préparée ou d'un refus (`_donnees_07b7`).
    raccourci : le reste de `donnees` se juge au rendu (6.2)."""
    _objet(o, ("v", "commande", "code", "issue", "texte"), ("apres", "donnees"))
    _exige(type(o["v"]) is int and o["v"] == 1 and o["commande"] == commande and _texte(o["texte"]), "ligne")
    _exige(type(o["code"]) is int and _texte(o["issue"]) and o["issue"] in issues_de(commande) and CODE_DE.get(o["issue"]) == o["code"], "issue ou code")
    _exige(o.get("apres", {}) is not None, "apres null")  # T1-2 : `APRES.optional()` refuse `null`
    apres = o.get("apres")
    if o["issue"] in ("usage", "coupee"):
        _exige(apres is None, "usage et coupee sans apres")
    elif isinstance(apres, dict) and "illisible" in apres:
        _objet(apres, ("illisible",))
        _exige(_texte(apres["illisible"]), "apres.illisible")
    elif apres is not None:
        _objet(apres, ("c", "blocages", "envoiEnCours"))
        c = apres["c"]
        _exige(c is None or (type(c) is int and c >= 0), "apres.c")
        _exige(isinstance(apres["blocages"], list) and all(map(_texte, apres["blocages"])), "apres.blocages")
        _exige(type(apres["envoiEnCours"]) is bool, "apres.envoiEnCours")
    if commande == "ecran" and o["issue"] == "lu":
        _exige(isinstance(o.get("donnees"), dict) and _texte(o["donnees"].get("source")), "ecran sans source")
        _exige("recuperation" in o["donnees"], "ecran sans recuperation")
        _recuperation(o["donnees"]["recuperation"])
    _donnees_07b7(o, commande)


def _entite_du_conflit(e) -> None:
    """Une entité de `SCHEMA_CONFLIT` : un conflit et ses champs (les trois valeurs, tout JSON), ou un impossible et sa raison."""
    _exige(isinstance(e, dict), "entité")
    if e.get("ligne") in ("I1", "I2"):
        _objet(e, ("table", "cle", "ligne", "raison"))
        _exige(_texte(e["raison"]), "raison")
    else:
        _objet(e, ("table", "cle", "ligne", "champs"))
        _exige(e["ligne"] in ("C2", "C5d", "C7") and isinstance(e["champs"], list) and len(e["champs"]) > 0, "champs")
        for ch in e["champs"]:
            _objet(ch, ("champ", "avant", "publiee", "venus"))
            _exige(_texte(ch["champ"]), "champ")
    _exige(e["table"] in TABLES and _texte(e["cle"]), "table ou clé")


def _recuperation(r) -> None:
    """`donnees.recuperation` : `null` (K1), ou le `cas` de K2 à K7 avec ses seuls champs (F1)."""
    if r is None:
        return
    _exige(isinstance(r, dict) and _texte(r.get("cas")) and r["cas"] in CHAMPS_DU_CAS, "cas")
    _objet(r, CHAMPS_DU_CAS[r["cas"]])
    if "plus" in r:
        _exige(type(r["plus"]) is int and r["plus"] >= 0, "plus")
        # PR07b-8.T2-a, T2-2 : dont les impossibles (I1, I2) ; la conduite se juge sur le conflit entier, pas sur les entités montrées
        _exige(type(r["plusImpossibles"]) is int and 0 <= r["plusImpossibles"] <= r["plus"], "plusImpossibles")
    if "acceptable" in r:
        _exige(type(r["acceptable"]) is bool, "acceptable")
    if "conflit" in r:
        c = r["conflit"]
        _objet(c, ("v", "numero", "entites"))
        _exige(type(c["v"]) is int and c["v"] == 1 and type(c["numero"]) is int and 0 <= c["numero"] <= 2**53 - 1, "conflit")
        _exige(isinstance(c["entites"], list) and len(c["entites"]) > 0, "entites")
        for e in c["entites"]:
            _entite_du_conflit(e)
    elif "defauts" in r:
        _exige(isinstance(r["defauts"], list) and len(r["defauts"]) > 0 and all(map(_texte, r["defauts"])), "defauts")
        c = r["defautsCoupes"]
        _objet(c, ("enPlus", "tronques", "sansFichier"))
        _exige(type(c["enPlus"]) is int and c["enPlus"] >= 0 and type(c["tronques"]) is int and 0 <= c["tronques"] <= len(r["defauts"])
               and type(c["sansFichier"]) is bool, "defautsCoupes")
        # T2-4 : la case ne vaut que pour ce qui est montré ; une sortie qui dirait le contraire n'ouvre pas la case.
        _exige(not r["acceptable"] or not (c["enPlus"] or c["tronques"] or c["sansFichier"]), "acceptable")
    elif "fichier" in r:
        _exige(_texte(r["fichier"]), "fichier")


def _donnees_07b7(o: dict, commande: str) -> None:
    """PR-07b-7, tranche 7.2 : `donnees` d'une page de l'historique, et le nom ou le refus d'un retour
    (`preparer` les écrit en JSON, D32), que l'écran lit ; un refus sans `donnees` (arrêt nommé de `principal`) dit son texte."""
    d = o.get("donnees")
    if commande == "historique" and o["issue"] == "lu":
        _objet(d, ("lignes", "suite"))
        _exige(isinstance(d["lignes"], list) and type(d["suite"]) is bool, "historique")
        for x in d["lignes"]:
            _objet(x, ("numero", "le", "cleId", "texte"))
            _exige(type(x["numero"]) is int and all(map(_texte, (x["le"], x["cleId"], x["texte"]))), "ligne d’historique")
    elif commande == "preparer" and o["issue"] == "preparee":
        _exige(isinstance(d, dict) and _texte(d.get("preparation")), "préparée sans nom")
    elif commande == "preparer" and o["issue"] == "refus" and d is not None:
        _exige(isinstance(d, dict) and _texte(d.get("refus")), "refus sans texte")
        b = d.get("bloquants", [])  # T2-4 : une liste d'objets à `message` texte (le constructeur écrit `{ regle, message }`)
        _exige(isinstance(b, list) and all(isinstance(x, dict) and _texte(x.get("message")) for x in b), "bloquants")


def _compte_rendu(o) -> None:
    _objet(o, ("le", "cas", "texte", "vue", "etapes"))
    _exige(all(map(_texte, (o["le"], o["cas"], o["texte"]))) and (o["vue"] is None or _texte(o["vue"])), "compte rendu")
    _exige(isinstance(o["etapes"], list), "etapes")
    for e in o["etapes"]:
        _objet(e, ("commande", "issue", "texte"))
        _exige(all(map(_texte, e.values())), "etape")


def forme(route: str, o) -> None:
    """La réponse 200 de `route` à sa forme (fixtures `ecoute/`), sinon `ReponseIllisible`."""
    if route == "/actualiser":
        _compte_rendu(o)
    elif route == "/ecran":
        _objet(o, ("ecran", "vue", "actualisation"))
        forme_ligne(o["ecran"], "ecran")
        if o["vue"] is not None:
            forme_ligne(o["vue"], "vue")
        if o["actualisation"] is not None:
            _compte_rendu(o["actualisation"])
    else:
        forme_ligne(o, COMMANDES[route])


class _ConnexionSocket(http.client.HTTPConnection):
    """`HTTPConnection` sur une socket Unix : le même HTTP, seule l'ouverture change (D16)."""

    def __init__(self, chemin: str, timeout: float):
        super().__init__("localhost", timeout=timeout)
        self._chemin = chemin

    def connect(self) -> None:
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)  # `close()` la ferme, même si `connect` lève
        self.sock.settimeout(self.timeout)
        try:
            self.sock.connect(self._chemin)
        except OSError as e:  # T1-2 (revue 1, partie D) : rien n'est parti, quelle que soit l'erreur (absente, refusée, droit, chemin trop long)
            raise ConnectionRefusedError(type(e).__name__) from None  # que la classe : le texte d'une OSError porte le chemin


def _configuration(environ: Mapping[str, str], plateforme: str) -> tuple[int | str, str, str] | list[str]:
    """La cible (un port sous `win32`, sinon le chemin de la socket), le jeton et la source, ou les variables fausses."""
    sur_port = plateforme == "win32"
    variable = VAR_PORT if sur_port else VAR_SOCKET
    cible, jeton, source = environ.get(variable, ""), lire_jeton(environ.get(VAR_JETON)), environ.get(VAR_SOURCE, "")
    bonne = _PORT.fullmatch(cible) and int(cible) <= 65535 if sur_port else PurePosixPath(cible).is_absolute()
    fausses = [v for v, ok in ((variable, bonne), (VAR_JETON, jeton), (VAR_SOURCE, _SOURCE.fullmatch(source))) if not ok]
    return fausses or (int(cible) if sur_port else cible, jeton, source)


def _juger(route: str, statut: int, octets: bytes, source: str) -> Reponse:
    """T-REPONSE, pour une réponse reçue."""
    try:
        lu = json.loads(octets)
        if statut != 200:
            _objet(lu, ("erreur",))
            _exige(_texte(lu["erreur"]) and REFUS.get(lu["erreur"], (None,))[0] == statut, "refus")
            _statut, conduite, texte, au_journal = REFUS[lu["erreur"]]
            if au_journal:
                log.error("Écran « Publier » : l’écoute refuse %s (%s %s)", route, statut, lu["erreur"])
            return Reponse(conduite, texte, retentable=lu["erreur"] in RETENTABLES)
        forme(route, lu)
    except (ValueError, RecursionError) as e:  # pas du JSON, pas de l'UTF-8, ReponseIllisible, ou un JSON trop imbriqué (T1-2)
        log.error("Écran « Publier » : réponse de l’écoute illisible sur %s (%s, %s)", route, statut, e)
        return Reponse("erreur" if route in LECTURES else "attendre", ILLISIBLE)
    if route == "/actualiser":
        return Reponse("suite", lu["texte"], lu)
    ligne = lu["ecran"] if route == "/ecran" else lu
    if route == "/ecran" and ligne["issue"] == "lu" and ligne["donnees"]["source"] != source:
        log.error("Écran « Publier » : l’écoute sert une autre source (%s), pas %s", ligne["donnees"]["source"], source)
        return Reponse("erreur", "l’écoute sert une autre source")
    if ligne["issue"] in ("usage", "configuration", "vecteurs"):
        return Reponse("erreur", f"erreur de configuration : {ligne['texte']}", lu)
    if ligne["issue"] == "coupee":
        return Reponse("rien", "publication coupée", lu)
    if ligne["issue"] == "incertaine":  # R2.3b (journal § 34, S5, S8) : l'alerte a pu arriver, même si l'état relu est illisible : ni rejouée, ni dite perdue
        return Reponse("attendre", ligne["texte"], lu)
    if "illisible" in ligne.get("apres", {}):
        return Reponse("erreur", f"état de publication illisible : {ligne['texte']} ; {ligne['apres']['illisible']}", lu)
    return Reponse("suite", ligne["texte"], lu)


def appeler(route: str, corps: dict, environ: Mapping[str, str] = os.environ, plateforme: str | None = None) -> Reponse:
    """Poste `corps` à la route `route` de l'écoute ; la `Reponse` selon T-REPONSE. `plateforme` : `sys.platform` par défaut."""
    conf = _configuration(environ, plateforme or sys.platform)
    if isinstance(conf, list):
        log.error("Écran « Publier » : variables fausses, l’écoute n’est pas appelée : %s", ", ".join(conf))
        return Reponse("erreur", f"écran mal configuré : {', '.join(conf)}")
    cible, jeton, source = conf
    connexion = http.client.HTTPConnection("127.0.0.1", cible, timeout=BORNES[route]) if isinstance(cible, int) else _ConnexionSocket(cible, BORNES[route])
    try:
        connexion.request("POST", route, body=json.dumps(corps).encode(), headers={"Authorization": f"Bearer {jeton}", "Content-Type": "application/json"})
        reponse = connexion.getresponse()
        statut, octets = reponse.status, reponse.read()
    except (ConnectionRefusedError, FileNotFoundError) as e:  # le port fermé, ou une erreur de `connect` sur la socket (voir `_ConnexionSocket`) : rien n'est parti
        log.error("Écran « Publier » : connexion refusée par l’écoute (%s, %s, %s)", f"127.0.0.1:{cible}" if isinstance(cible, int) else "socket Unix", route, e)
        return Reponse("attendre", "l’écoute ne répond pas : elle redémarre, ou elle est arrêtée", retentable=True)
    except (OSError, http.client.HTTPException) as e:  # la borne (TimeoutError) comprise
        log.error("Écran « Publier » : pas de réponse de l’écoute sur %s (%s)", route, type(e).__name__)
        return Reponse("attendre", RELIRE)
    finally:
        connexion.close()
    return _juger(route, statut, octets, source)
