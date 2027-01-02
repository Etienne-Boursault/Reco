"""review_session.py — le mot de passe, les sessions et le frein de l'écran « Publier » (PR-07b-2,
tranche 2.1, 22/11 ; `03` § 5 ; décisions PR07b-D8, D9, D10, D31 ; ADR 0059).

- `verifier_mot_de_passe(saisie, environ)` compare la saisie à `RECO_PUBLICATION_MOT_DE_PASSE`,
  de forme `scrypt:15:8:1:<sel base64>:<empreinte base64>` : des deux-points, jamais de `$`, que
  Docker Compose interpolerait dans un `.env` (D8). `hashlib.scrypt` tourne avec `maxmem = 64 Mio`
  (N = 2^15, r = 8 en demande 32, la limite d'OpenSSL) ; comparaison par `hmac.compare_digest`.
  Une variable absente ou mal formée lève `ConfigurationMotDePasse`, qui la nomme sans sa valeur
  (la garde en fait un 503). `empreinte_mot_de_passe` fait la ligne, pour l'outil
  `mot_de_passe_publier.py` : une seule dérivation (F2).
- `Sessions` (D9) garde dans un fichier (`publier/sessions.json` de la sortie de la chaîne) le
  SHA-256 de chaque jeton, sa naissance, sa fin (8 h, jamais prolongée) et la génération du mot de
  passe ; jamais le jeton. S-5 (PR-07b-R2, 24/11, PR07bR-D11) : la génération est le début du SHA-256
  du sel, pas une dérivée de l'empreinte. Un nouveau mot de passe a un nouveau sel : ses sessions
  d'avant sont purgées, comme les lignes de l'ancienne forme, sans génération, sans 503.
  `valide` suit la table T-SESSION du plan : un cookie hors de sa forme (43 signes base64url) est
  refusé sans lire le fichier ; une ligne finie, ou née plus de 5 min dans l'avenir (une horloge
  reculée), est refusée et purgée. Chaque lecture purge ; l'écriture est atomique, en `0600`. Un
  fichier illisible, de mauvaise forme ou non écrivable lève `SessionsIndisponibles` (503 nommé),
  jamais un ensemble vide (F4). La session sert à voir ; chaque action qui écrit redemande le mot
  de passe (D31).
- `Frein` (D10) : par adresse du client, en mémoire, jamais journalisé ; 5 échecs dans les
  15 dernières minutes ferment l'adresse 15 min. Il compte les échecs de la connexion et ceux du
  mot de passe redemandé au clic (D31). Un redémarrage de la relecture le remet à zéro.

L'heure vient d'une horloge injectée (F15). Aucun mot de passe, jeton ni adresse n'est journalisé.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from collections.abc import Callable, Mapping
from pathlib import Path

from common import atomic_write_text

VAR_MOT_DE_PASSE = "RECO_PUBLICATION_MOT_DE_PASSE"
PREFIXE = "scrypt:15:8:1:"
_MAXMEM = 64 * 1024 * 1024
DUREE_SESSION = 8 * 3600  # le `Max-Age` du cookie (D9)
_AVENIR_TOLERE = 5 * 60
MAX_CHAMP = 1024  # octets UTF-8 du mot de passe saisi : la connexion (C1) et l'outil la partagent
ECHECS_MAX = 5
FENETRE_FREIN = 15 * 60
_FORME_JETON = re.compile(r"[A-Za-z0-9_-]{43}")
_FORME_CLE = re.compile(r"[0-9a-f]{64}")
_FORME_GENERATION = re.compile(r"[0-9a-f]{16}")


class ConfigurationMotDePasse(Exception):
    """`RECO_PUBLICATION_MOT_DE_PASSE` est absente ou mal formée."""


class SessionsIndisponibles(Exception):
    """Le fichier des sessions est illisible, de mauvaise forme ou non écrivable."""


def _deriver(mot: str, sel: bytes) -> bytes:
    return hashlib.scrypt(mot.encode("utf-8"), salt=sel, n=2**15, r=8, p=1, maxmem=_MAXMEM, dklen=32)


def empreinte_mot_de_passe(mot: str) -> str:
    sel = os.urandom(16)
    return f"{PREFIXE}{base64.b64encode(sel).decode()}:{base64.b64encode(_deriver(mot, sel)).decode()}"


def empreinte_configuree(environ: Mapping[str, str]) -> tuple[bytes, bytes]:
    """Le sel et l'empreinte de la variable ; la garde l'appelle aussi pour son 503."""
    valeur = environ.get(VAR_MOT_DE_PASSE, "")
    if not valeur:
        raise ConfigurationMotDePasse(f"{VAR_MOT_DE_PASSE} manque : l'écran « Publier » reste fermé")
    parties = valeur[len(PREFIXE):].split(":") if valeur.startswith(PREFIXE) else []
    try:
        sel, attendue = (base64.b64decode(partie, validate=True) for partie in parties)
    except ValueError:  # deux parties attendues, en base64 standard (`binascii.Error` en est)
        sel = attendue = b""
    if len(sel) != 16 or len(attendue) != 32:
        raise ConfigurationMotDePasse(f"{VAR_MOT_DE_PASSE} mal formée : attendu {PREFIXE}<sel>:<empreinte>, "
                                      "faite par tools/mot_de_passe_publier.py")
    return sel, attendue


def verifier_mot_de_passe(saisie: str, environ: Mapping[str, str]) -> bool:
    sel, attendue = empreinte_configuree(environ)
    return hmac.compare_digest(_deriver(saisie, sel), attendue)


def generation_courante(environ: Mapping[str, str]) -> str:
    """La génération des sessions (S-5, PR07bR-D11) ; lève si le mot de passe est mal configuré."""
    sel, _ = empreinte_configuree(environ)
    return hashlib.sha256(sel).hexdigest()[:16]


def _cle(jeton: str) -> str:
    return hashlib.sha256(jeton.encode("ascii")).hexdigest()


def _bien_formee(cle, ligne) -> bool:
    return (isinstance(cle, str) and bool(_FORME_CLE.fullmatch(cle)) and isinstance(ligne, dict)
            and set(ligne) - {"generation"} == {"naissance", "fin"}
            and all(type(ligne[k]) in (int, float) for k in ("naissance", "fin"))
            and ("generation" not in ligne or (isinstance(ligne["generation"], str)
                                               and bool(_FORME_GENERATION.fullmatch(ligne["generation"])))))


class Sessions:
    def __init__(self, chemin: Path, horloge: Callable[[], float], generation: str):
        self.chemin = chemin
        self.horloge = horloge
        self.generation = generation

    def _lire(self) -> dict:
        """Les lignes en cours ; les finies, celles nées dans l'avenir et celles d'un autre sel sont purgées."""
        try:
            texte = self.chemin.read_text(encoding="utf-8")
        except FileNotFoundError:
            return {}
        except OSError as exc:
            raise SessionsIndisponibles(f"{self.chemin.name} illisible ({type(exc).__name__})") from None
        try:
            lignes = json.loads(texte)
        except ValueError:
            lignes = None
        if not isinstance(lignes, dict) or not all(_bien_formee(c, l) for c, l in lignes.items()):
            raise SessionsIndisponibles(f"{self.chemin.name} de mauvaise forme : l'écran reste fermé")
        maintenant = self.horloge()
        gardees = {c: l for c, l in lignes.items()
                   if "generation" in l and l["generation"] == self.generation
                   and maintenant < l["fin"] and l["naissance"] <= maintenant + _AVENIR_TOLERE}
        if gardees != lignes:
            self._ecrire(gardees)
        return gardees

    def _ecrire(self, lignes: dict) -> None:
        try:
            atomic_write_text(self.chemin, json.dumps(lignes, indent=2, sort_keys=True) + "\n", newline="\n")
            # 0600 posé après le remplacement : le fichier ne porte que des SHA-256, inutiles sans le jeton.
            os.chmod(self.chemin, 0o600)
        except OSError as exc:
            raise SessionsIndisponibles(f"{self.chemin.name} non écrivable ({type(exc).__name__})") from None

    def ouvrir(self) -> str:
        """Une session neuve ; rend le jeton du cookie. Lève avant de le rendre si rien n'est écrit."""
        lignes = self._lire()
        jeton = secrets.token_urlsafe(32)
        naissance = self.horloge()
        lignes[_cle(jeton)] = {"naissance": naissance, "fin": naissance + DUREE_SESSION,
                               "generation": self.generation}
        self._ecrire(lignes)
        return jeton

    def valide(self, jeton: str | None) -> bool:
        if not isinstance(jeton, str) or not _FORME_JETON.fullmatch(jeton):
            return False  # S1, S2 : le fichier n'est pas lu
        return _cle(jeton) in self._lire()

    def fermer(self, jeton: str | None) -> None:
        if not isinstance(jeton, str) or not _FORME_JETON.fullmatch(jeton):
            return
        lignes = self._lire()
        if lignes.pop(_cle(jeton), None) is not None:
            self._ecrire(lignes)


class Frein:
    def __init__(self, horloge: Callable[[], float] = time.time):
        self.horloge = horloge
        self._echecs: dict[str, list[float]] = {}
        self._fermee: dict[str, float] = {}

    def ferme_jusqu_a(self, adresse: str) -> float | None:
        """L'heure où l'adresse rouvre, si elle est fermée ; sinon `None`."""
        fin = self._fermee.get(adresse)
        if fin is not None and self.horloge() >= fin:
            del self._fermee[adresse]
            return None
        return fin

    def echec(self, adresse: str) -> bool:
        """Compte un échec ; vrai s'il ferme l'adresse (l'alerte de 07b-7)."""
        maintenant = self.horloge()
        # Les adresses sans échec dans la fenêtre, et celles dont la fermeture est finie, sont oubliées :
        # la mémoire reste bornée.
        self._fermee = {a: fin for a, fin in self._fermee.items() if maintenant < fin}
        self._echecs = {a: r for a, t in self._echecs.items()
                        if (r := [x for x in t if x > maintenant - FENETRE_FREIN])}
        recents = self._echecs.setdefault(adresse, [])
        recents.append(maintenant)
        if len(recents) < ECHECS_MAX:
            return False
        del self._echecs[adresse]
        self._fermee[adresse] = maintenant + FENETRE_FREIN
        return True
