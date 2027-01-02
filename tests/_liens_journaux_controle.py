"""Le contrôle des lignes que les tests font écrire aux journaux des liens (`04` § 4, plan 2c-2 § 6.4 E).

`04` § 4 : « chaque ligne produite par les tests est validée par son schéma.
Une recherche de `Cookie`, `Authorization`, `Bearer`, `BEGIN` et d'adresses
IPv4 ou IPv6 ne trouve rien. » La fixture automatique `_journaux_des_liens` du
`conftest` appelle `verifier_trace()` au démontage de chaque test : seules les
plages que l'écrivain a notées dans `liens_journaux._TRACE` sont lues, si bien
qu'une ligne fausse écrite à la main par un test n'y est pas contrôlée.
"""
from __future__ import annotations

import ipaddress
import json
import re
from typing import Any

import liens_journaux

INTERDITS = ("Cookie", "Authorization", "Bearer", "BEGIN")
#: Un morceau en forme d'adresse IP : quatre nombres pointés, ou des groupes hexadécimaux séparés par `:`.
_FORME_IP = re.compile(r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])"
                       r"|(?<![0-9A-Fa-f:])[0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,7}(?![0-9A-Fa-f:])")


def hygiene(ligne: dict[str, Any]) -> None:
    """Lève `AssertionError` si une valeur, hors `le`, porte un secret ou une adresse IP valide."""
    for cle, valeur in ligne.items():
        if cle == "le":
            continue
        texte = valeur if isinstance(valeur, str) else json.dumps(valeur, ensure_ascii=False)
        for mot in INTERDITS:
            assert mot not in texte, f"{cle} contient « {mot} »"
        for m in _FORME_IP.finditer(texte):
            try:
                ipaddress.ip_address(m[0])
            except ValueError:
                continue
            raise AssertionError(f"{cle} contient une adresse IP : {m[0]}")


def verifier_trace() -> int:
    """Valide par le schéma et l'hygiène chaque ligne écrite par l'écrivain ; rend leur nombre."""
    n = 0
    for chemin, debut, fin in liens_journaux._TRACE:
        with open(chemin, "rb") as f:
            f.seek(debut)
            morceau = f.read(fin - debut)
        assert morceau.endswith(b"\n") and b"\r" not in morceau
        for brute in morceau.split(b"\n")[:-1]:
            ligne = json.loads(brute.decode("utf-8"))
            liens_journaux.valider(chemin.name, ligne)
            hygiene(ligne)
            n += 1
    return n
