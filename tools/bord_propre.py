"""bord_propre.py — le nettoyage des textes que la chaîne met dans le résumé du `/bord` (BV-4a, T1).

Le site refuse le résumé en entier (400) dès qu'un seul texte dépasse sa longueur ou ressemble à de
l'infrastructure ; le `/bord` se figerait alors sur son dernier résumé. Ce module est la moitié « chaîne » de
`texte(max)` de `src/lib/bord/resume-recu.mjs` : il coupe et filtre avant l'envoi.

DEUX FONCTIONS (plan BV-4a, § 2)
--------------------------------
- `titre(v, maxi)` : coupe seule, pour une donnée du corpus (le site la garde sans filtre, `infra: false`) ;
- `propre(v, maxi, repli)` : coupe, puis `repli` si une forme d'infrastructure reste, pour un texte venu d'un tiers
  ou du système.

LA COUPE EST EN UNITÉS UTF-16 (constat R-8 de la relecture du 8/12/2026)
------------------------------------------------------------------------
Le site compte `v.length`, donc des unités UTF-16 : 150 emoji font 300 unités et seraient refusés à 200. Python
compte des points de code ; on coupe donc en UTF-16, sans jamais séparer une paire de substitution (le texte
rendu n'a jamais plus de `maxi` unités, et pas de moitié d'emoji).

`_INFRA` : « propre ⊂ site » (constat R-19, plan § 2)
----------------------------------------------------
La règle visée est : tout texte que `propre` laisse passer, le site l'accepte. Ce n'est pas l'égalité : on garde
les 12 motifs de la V1 (`tools/bord_resume.py` de la V1), un peu plus larges que les 11 du site (insensibles à la
casse partout, IPv6 plus large). Le 12e (`reco-atelier:`) est voulu : c'est le nom des images de la chaîne.
Un point où la V1 faisait moins que le site : `\\s` de JavaScript compte l'espace insécable, l'espace
cadratin, l'espace idéographique et le BOM, pas `\\s` de Python en mode ASCII. `_ESPACES` les rend, sinon
`« \\u00a0/home/x »` passerait ici et serait refusé là-bas. Ce que le site refuse est joué par le vrai code du
site : `tests/bord/casInfra.test.ts` écrit `tests/fixtures/bord/cas-infra.json` (F1), que
`tests/test_bord_propre.py` relit.
"""
from __future__ import annotations

import re
from typing import Any

# Le `\s` de JavaScript (espaces ASCII, insécables, cadratins, idéographique, séparateurs de ligne, BOM) : en mode
# ASCII, le `\s` de Python n'a que les six premiers.
_ESPACES = r" \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"

_INFRA = [re.compile(motif, re.ASCII | re.IGNORECASE) for motif in (
    r"""(^|[""" + _ESPACES + r""""'(=])/(home|mnt|srv|var|etc|root|opt|usr|tmp|run|proc|Users|Volumes)/""",
    r"""(^|[""" + _ESPACES + r""""'(=])/[A-Za-z]/\S""",
    r"""(^|[""" + _ESPACES + r""""'(=])~/""",
    r"""\b[A-Za-z]:[\\/]""",
    r"""\\\\[\w.-]+\\""",
    r"""\b(?:\d{1,3}\.){3}\d{1,3}\b""",
    r"""(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])""",
    r"""(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:[0-9a-f]{1,4}""",
    r"""(^|[^\w:])::(?:[0-9a-f]{1,4}:?){1,7}""",
    r"""\b[\w-]+\.(?:local|lan|home|internal|localdomain)\b""",
    r"""\b[a-z][a-z0-9_.-]*:\d{4}-\d{2}-\d{2}[\w.-]*""",
    r"""reco-atelier:""",
)]

# Voir `lien_publie` : après l'hôte, seuls `/`, `?` ou `#`, puis ni espace (au sens de JavaScript) ni caractère de contrôle.
_LIEN = re.compile(r"https://(?:(?!xn--)[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#][^" + _ESPACES + r"\x00-\x1f\x7f]*)?")


def _coupe(texte: str, maxi: int) -> str:
    """`texte` ramené à `maxi` unités UTF-16 au plus, sans couper une paire de substitution."""
    octets = texte.encode("utf-16-le", "surrogatepass")
    if len(octets) <= 2 * maxi:
        return texte
    fin = 2 * maxi
    # La coupe tombe entre le haut (D800-DBFF) et le bas (DC00-DFFF) d'une paire : on ôte le haut. Un substitut isolé
    # (texte mal décodé) n'est pas une paire : il reste, comme une unité de plus.
    if maxi > 0 and 0xD8 <= octets[fin - 1] <= 0xDB and 0xDC <= octets[fin + 1] <= 0xDF:
        fin -= 2
    return octets[:fin].decode("utf-16-le", "surrogatepass")


def titre(valeur: Any, maxi: int) -> str | None:
    """Un titre du corpus : coupé à `maxi` unités UTF-16, jamais filtré ; `None` s'il manque ou s'il est vide."""
    if not isinstance(valeur, str) or not valeur:
        return None
    return _coupe(valeur, maxi) or None


def lien_publie(valeur: Any) -> str | None:
    """Une adresse à mettre dans un champ `lien` du site, ou `None`. « `lien_publie` ⊂ site » : `https://`, 500 unités au plus.

    raccourci : plus étroite que le `lien` de `resume-recu.mjs` : un nom de domaine en minuscules ASCII (ni identifiant, ni
    port, ni adresse IP, ni nom international). Les posts enregistrés sont tous de cette forme ; élargir ici si un jour non.
    """
    return valeur if isinstance(valeur, str) and _LIEN.fullmatch(valeur) and _coupe(valeur, 500) == valeur else None


def propre(valeur: Any, maxi: int, repli: str | None = None) -> str | None:
    """Un texte non vide coupé à `maxi` unités UTF-16 ; `repli` s'il manque ou ressemble à de l'infrastructure.

    Le filtre joue sur le texte coupé : c'est lui que le site lira. `repli` n'est pas coupé (à l'appelant d'en
    donner un qui tienne dans le champ, et qui ne ressemble pas à de l'infrastructure).
    """
    coupe = titre(valeur, maxi)
    if coupe is None or any(motif.search(coupe) for motif in _INFRA):
        return repli
    return coupe
