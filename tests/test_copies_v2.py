"""Les modules copiés de la V2 n'ont pas dérivé : leur empreinte est celle écrite ici.

La copie est inévitable (deux dépôts, pas de paquet commun). Pour qu'une correction faite d'un
seul côté ne passe pas inaperçue, ce test compare une empreinte (sha256) des jetons du code, sans
les commentaires, sans les docstrings (module, classe, fonction), sans les fins de ligne ni la
largeur de l'indentation, à une valeur écrite en dur. Un jeton changé, une ligne sortie de son
bloc ou une chaîne modifiée changent l'empreinte.

Si l'empreinte d'une copie rougit : porter la même correction dans l'autre dépôt, puis changer la
valeur dans les deux. Le jumeau de ce test vit dans la V2, avec les mêmes valeurs et la même règle
d'empreinte (`empreinte`, recopiable telle quelle ; le module témoin en garde la forme).

shortcut : les valeurs sont celles des jetons de Python 3.12 (un f-string y est découpé en
plusieurs jetons, d'un seul sous 3.11) ; sous 3.11 la comparaison des copies est sautée, à
reprendre si la CI repasse sous 3.11.
"""
from __future__ import annotations

import ast
import hashlib
import io
import sys
import tokenize
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1] / "tools"

# Écrites en dur, jamais calculées par ce test.
EMPREINTES = {
    "titres.py": "a1002d70a0cd6017096f07df0cf322baddbe3034d5155c4c298fab6338219371",
    "bandeaux.py": "c51657b96206aa95bab6d8b9de8c133ead39926ec984854daf76fdfc9adf28ee",
    "cadres_bandeaux.py": "4874f6fbb2a82163c167c67fc90153df1853fb5adce3c0dd80b0f6dc1fa23f0b",
    "lire_bandeaux.py": "e15899c87a43acf4f818eda1164d0242d70699fdc56b7703298b0e91e98e006f",
    "review_bandeaux.py": "bc807d8bedad9b60b32bf89a524d20cb18f56d9e4cb9bc036fe226d29dc44694",
}

EMPREINTE_TEMOIN = "d473356206b0e5f98854bc92d1d9f2b177a27df74d44478e013c81a0d9b0c903"

TEMOIN = '''"""Docstring du module."""
import re


class A:
    """Docstring de classe."""

    def f(self, x):
        """Docstring de fonction."""
        # un commentaire
        if x:
            y = re.sub("a", "b", x) + "c"
        return y
'''


def empreinte(source: str) -> str:
    docstrings = []
    for noeud in ast.walk(ast.parse(source)):
        if isinstance(noeud, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            tete = noeud.body[0]
            if (isinstance(tete, ast.Expr) and isinstance(tete.value, ast.Constant)
                    and isinstance(tete.value.value, str)):
                docstrings.append(((tete.lineno, tete.col_offset), tete.end_lineno))
    h = hashlib.sha256()
    apres_docstring = False
    for jeton in tokenize.generate_tokens(io.StringIO(source).readline):
        nom = tokenize.tok_name[jeton.type]
        if nom in ("COMMENT", "NL", "ENCODING", "ENDMARKER"):
            continue
        if nom == "STRING" and any(d[0] <= jeton.start and jeton.start[0] <= d[1] for d in docstrings):
            apres_docstring = True
            continue
        if nom == "NEWLINE" and apres_docstring:
            apres_docstring = False
            continue
        apres_docstring = False
        # La forme de NEWLINE, INDENT et DEDENT (fin de ligne, largeur) ne compte pas, leur place oui.
        h.update((nom if nom in ("NEWLINE", "INDENT", "DEDENT") else f"{nom} {jeton.string}").encode())
        h.update(b"\0")
    return h.hexdigest()


def test_l_empreinte_du_module_temoin_ne_change_pas():
    assert empreinte(TEMOIN) == EMPREINTE_TEMOIN


def test_commentaires_docstrings_fins_de_ligne_et_largeur_ne_changent_pas_l_empreinte():
    autre = (TEMOIN.replace("Docstring du module.", "Autre texte.")
             .replace("Docstring de classe.", "Autre\n    texte.")
             .replace("        # un commentaire\n", "        # un autre commentaire\n\n")
             .replace("    ", "  ").replace("\n", "\r\n"))
    assert empreinte(autre.replace("\r\n", "\n")) == EMPREINTE_TEMOIN
    assert empreinte(autre) == EMPREINTE_TEMOIN


@pytest.mark.parametrize("ancien, nouveau", [
    ("+ \"c\"", "- \"c\""),
    ("\"c\"", "\"d\""),
    ("        return y", "    return y"),
    ("re.sub", "re.subn"),
])
def test_un_jeton_une_chaine_ou_un_niveau_changes_changent_l_empreinte(ancien, nouveau):
    assert ancien in TEMOIN
    assert empreinte(TEMOIN.replace(ancien, nouveau)) != EMPREINTE_TEMOIN


@pytest.mark.skipif(sys.version_info < (3, 12), reason="empreintes calculées sous les jetons de 3.12")
@pytest.mark.parametrize("module", sorted(EMPREINTES))
def test_la_copie_n_a_pas_derive_de_la_v2(module):
    attendue = EMPREINTES[module]
    assert empreinte((TOOLS / module).read_text(encoding="utf-8")) == attendue, (
        f"{module} ne correspond plus à la copie de la V2 : porter la correction dans l'autre "
        "dépôt, puis changer la valeur dans les deux")
