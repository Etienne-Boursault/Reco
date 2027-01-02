"""Les modules copiés dans la V1 n'ont pas dérivé : leur empreinte est celle écrite ici.

La copie est inévitable (deux dépôts, pas de paquet commun : famille F2). Pour qu'une correction
faite d'un seul côté ne passe pas inaperçue, ce test compare une empreinte (sha256) des jetons du
code, sans les commentaires, sans les docstrings (module, classe, fonction), sans les fins de ligne
ni la largeur de l'indentation, à une valeur écrite en dur. Un jeton changé, une ligne sortie de son
bloc ou une chaîne modifiée changent l'empreinte.

Si une empreinte rougit : porter la même correction dans l'autre dépôt (la V1), puis changer la valeur
dans les deux. Le jumeau de ce test vit dans la V1 : `tests/test_copies_v2.py`, pour les modules et pour
la constante `INDICATION_REECOUTE` (mêmes valeurs, même règle d'empreinte : `empreinte`, recopiable
telle quelle ; le module témoin en garde la forme). Le paragraphe des bandeaux de la consigne, dont le
jumeau était `tests/test_consigne_extraction.py` de la V1, n'existe plus des deux côtés depuis le
1/12/2026 (consigne v5 ici, #253 là-bas). Décision « BV1 B » du 1/12/2026.

Les COPIES ADAPTÉES (F2, JUMELLE-A A3b, plan § 2) diffèrent de la V1 par des remplacements déclarés : `REMPLACEMENTS`
donne, par module, des entrées (texte de la V2, texte de la V1, nombre d'occurrences attendu). `ramener_a_la_v1` les
applique au fichier de la V2 ; l'empreinte du résultat est celle de la V1 (`EMPREINTES_ADAPTEES`, recopiée de son
`tests/test_copies_v2.py`). Une différence non déclarée change l'empreinte ; un compte faux lève. Au-delà de
`MAX_ENTREES` entrées pour un module, ce n'est plus une copie : il faut un module propre à la V2.

raccourci : les valeurs sont celles des jetons de Python 3.12 (un f-string y est découpé en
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

import consigne_extraction as ce

TOOLS = Path(__file__).resolve().parents[1] / "tools"

# Écrites en dur, jamais calculées par ce test.
EMPREINTES = {
    "titres.py": "a1002d70a0cd6017096f07df0cf322baddbe3034d5155c4c298fab6338219371",
    "bandeaux.py": "de45fe67ed657574eeb71173fc50a114c1b14ca19529af73474345d2f4ef7888",
    "personnes_bandeaux.py": "db583f9ff4547dbcb22dbac5d69bed39643777e12f4bcd4c3f917e45cb4cf76c",
    "cadres_bandeaux.py": "4874f6fbb2a82163c167c67fc90153df1853fb5adce3c0dd80b0f6dc1fa23f0b",
    "lire_bandeaux.py": "eb41d5b3c7a92c16e6121a86899510b8ee85c43fc3d52499c8625b171b3551a7",
    "review_bandeaux.py": "696ef4c782b6c5b11272e57ddc96b22b6a60759b928c71daaa983497836fb823",
    "cartes_bandeaux.py": "ccde35a273aab35d1dca97aefb8f6bdde7c6c6321ea2456bd63bddba5afcce1b",
    "caler_citations.py": "8723d308e3f8a272324f73162b2e46c1e237c8f0a567bc9bc323b94901802737",
    "review_bandeaux_v1.py": "3697c89f2d9b311dbec9d79726f22844b3aca65bd15ff6b7f25f3f6b913ec92b",
    # JUMELLE-B, B2a : le traitement d'un épisode n'a besoin d'aucun écart (les codes de la V2 sont dans `executer`).
    "rapprochement_traitement.py": "4d3181652438f50b0d2125ffdfa3640f84aae75b797cb594b528f7f6f9d3f2ce",
    # BV-1, T3 : la V1 n'a pas de jumeau pour ce script (question BV1-Q1 du plan) ; une correction côté V1 ne se voit pas ici.
    "construire_table_hebergeurs.py": "c08330c3380072b9177f944e4a66cb52f1029d09443f0287d0aa2a8db7fa64a3",
    # R6-T1 (7/12/2026) : le registre des graphies de la V1 (décision R6 A, 27/11/2026), copie identique ; seul le mot « shortcut » d'un commentaire y est écrit « raccourci » (A-9).
    "graphies.py": "0a433c5bb77d33351362879c974d9a492bf9685f95451d86f9de3f6dbfd3c331",
    # R4a-T1 (7/12/2026) : le validateur de la date de sortie annoncée de la V1 (décision « R4 B », 27/11/2026), copie identique.
    "date_sortie.py": "ff16137bbc7900f86222509b9fb307509740be7e5ccb711eb432f4c99503d4c3",
}

EMPREINTE_TEMOIN = "d473356206b0e5f98854bc92d1d9f2b177a27df74d44478e013c81a0d9b0c903"

# La constante n'est pas un module : l'empreinte est celle de sa valeur, encodée en UTF-8, octet pour octet.
EMPREINTE_INDICATION_REECOUTE = "0087e20f41194f2881161f803e4da117b9a335741358aecd191293008a4559e2"

# Copies adaptées : l'empreinte est celle du fichier de la V1, que le fichier de la V2 retrouve après ses remplacements.
EMPREINTES_ADAPTEES = {
    "nouvelle_reco.py": "12750f7033cbc85dcc1eaca0a37218e6acd6bffd29db941e5fbbc9bbfddc211e",
    "reecoute_bandeaux.py": "0f70b84b1a73267fc3b6462ed4dd5aa873221a17a5a709cc3527c6664ddc64f2",
    "rapprochement_bandeaux.py": "f5f18e7326f23231ea599595a621630b7afe50f304c3a12c2542edce980d23eb",
}

MAX_ENTREES = 10

# Par module : (texte de la V2, texte de la V1, nombre d'occurrences du texte de la V2). Écrits en dur, jamais lus
# d'un fichier : un écart de plus doit se déclarer ici, avec sa raison.
REMPLACEMENTS: dict[str, list[tuple[str, str, int]]] = {
    "nouvelle_reco.py": [
        # R-7 : la numérotation est celle de `noms_fichiers` ; la V1 a la sienne (`_NOM`).
        (("import os\nfrom pathlib import Path\nfrom typing import Any\n\nimport garde_ecriture\n"
          "from common import log, read_json, reco_prefix, recos_dir_for\n"
          "from noms_fichiers import reco_filename, reco_id, reco_index_of_id, reco_stem_index\n"),
         ("import os\nimport re\nfrom pathlib import Path\n\n"
          "from common import log, read_json, reco_prefix, recos_dir_for\n\n"
          "_NOM = re.compile(r\"[0-9]+\")\n"), 1),
        ("        plus_grand = max(plus_grand, reco_stem_index(chemin.stem) or 0)\n",
         "        if _NOM.fullmatch(chemin.stem):\n            plus_grand = max(plus_grand, int(chemin.stem))\n", 1),
        (("        if isinstance(rid, str):\n"
          "            plus_grand = max(plus_grand, reco_index_of_id(rid, prefixe) or 0)\n"),
         ("        if isinstance(rid, str) and rid.startswith(f\"{prefixe}-\") "
          "and _NOM.fullmatch(rid[len(prefixe) + 1:]):\n"
          "            plus_grand = max(plus_grand, int(rid[len(prefixe) + 1:]))\n"), 1),
        ("        new_id, chemin = reco_id(prefixe, n), dossier / reco_filename(n)\n",
         "        new_id, chemin = f\"{prefixe}-{n:04d}\", dossier / f\"{n:04d}.json\"\n", 1),
        # M-05 : la garde d'écriture de la V2.
        ("    garde_ecriture.exiger(dossier)  # M-05, avant même la création du dossier\n", "", 1),
        # R-3 : `relu` vit ici, dans la V1 il est dans `publier_episode.py`.
        (("def relu(recos: list[dict[str, Any]]) -> bool:\n"
          "    \"\"\"L'épisode est relu de bout en bout : il a des recos et aucune n'est en brouillon (une reco sans statut "
          "en est\n"
          "    une). La règle de `traiter_nouveaux_episodes.a_finaliser` ; la réécoute des bandeaux ne crée aucun "
          "brouillon sur un\n"
          "    épisode relu, qu'il soit finalisé ou non.\"\"\"\n"
          "    statuts = [r.get(\"status\", \"draft\") for r in recos]\n"
          "    return bool(statuts) and \"draft\" not in statuts\n"), "", 1),
    ],
    "reecoute_bandeaux.py": [
        # R-15 : l'interrupteur de la V2 est dans `bandeaux_v2` (l'import et l'appel de `reecouter_episode`).
        ("bandeaux_v2", "bandeaux_v1", 2),
    ],
    # B2a : les écarts du plan § 2 (R-2) et § 4. Dans l'ordre : l'inconnu avant le nom du module, que la dernière entrée change.
    "rapprochement_bandeaux.py": [
        # La sonde de la V2 est `bandeaux_v2.a_rapprocher` (liste comptée par `sonde_chaine`) : ni `Counter`, ni `sonde`.
        ("import os\nfrom collections.abc import Callable, Mapping\n",
         "import os\nfrom collections import Counter\nfrom collections.abc import Callable, Mapping\n", 1),
        ("PANNES = \"rapprochementPannes\"",
         "RIEN_A_RAPPROCHER = 3\nPANNE = 2\nPANNES = \"rapprochementPannes\"", 1),
        ("def _refus_guid(source_id: str, guid: str, state: dict[str, Any]) -> str:\n",
         ("def sonde(source_id: str, state: dict[str, Any], episodes: list[tuple[Path, dict[str, Any]]], *,\n"
          "          env: Mapping[str, str] = os.environ, maintenant: datetime | None = None) -> int:\n"
          "    import bandeaux_v1\n"
          "    if not bandeaux_v1.actif(env):\n"
          "        return RIEN_A_RAPPROCHER\n"
          "    maintenant = maintenant or _maintenant()\n"
          "    comptes: Counter[str] = Counter()\n"
          "    for _, episode in episodes:\n"
          "        try:\n"
          "            comptes[juger(source_id, episode, state, maintenant).statut] += 1\n"
          "        except ValueError as exc:\n"
          "            log.error(\"Sonde du rapprochement : %s ; l'étape ne se lance pas\", exc)\n"
          "            return PANNE\n"
          "    if comptes[\"travail\"]:\n"
          "        return 0\n"
          "    return PANNE if comptes[\"inconnu\"] else RIEN_A_RAPPROCHER\n\n\n"
          "def _refus_guid(source_id: str, guid: str, state: dict[str, Any]) -> str:\n"), 1),
        # R-3 : `relu` vit dans `nouvelle_reco`.
        ("    from nouvelle_reco import relu\n", "    from publier_episode import relu\n", 2),
        # R-2, R-10 : l'inconnu est dit une fois, par la fonction que la sonde compare à `lastErrors`, et rend 0.
        ("                        _report_once(state, *bandeaux_v2.inconnu(episode, j.cause), notify)\n",
         ("                        _report_once(state, f\"rapprochement:{g}\",\n"
          "                                     f\"⚠️ Rapprochement des bandeaux impossible pour « {titre} » : {j.cause}\", "
          "notify)\n"
          "                        code = 1\n"), 1),
        # R-2 : un client en panne rend le code qu'avaient les épisodes d'avant (0 sinon), le tour finit normalement.
        ("                    return code\n", "                    return 1\n", 1),
        # R-2 : le verrou tenu rend 75, sans alerte ni écriture (T13).
        ("    except LockBusy:\n        return 75\n",
         ("    except LockBusy as exc:\n"
          "        _report_once(state, \"rapprochement:verrou\",\n"
          "                     f\"⚠️ Rapprochement des bandeaux repoussé, la page de validation tient le verrou : {exc}\", "
          "notify)\n"
          "        return 1\n"), 1),
        # T1-1 (revue, tour 1) : guéri avec le statut `rien` (et sans panne retenue), l'épisode oublie son message.
        ("                    elif j.statut == \"hors\" or (j.statut == \"rien\" and g not in (state.get(PANNES) or {})):\n",
         "                    elif j.statut == \"hors\":\n", 1),
        # R-15 : l'interrupteur de la V2 (dernière entrée : elle compte `bandeaux_v2` dans `executer` seul).
        ("bandeaux_v2", "bandeaux_v1", 4),
    ],
}

# La fonction `relu` n'est gardée par aucune des tables ci-dessus (la V2 la range dans `nouvelle_reco.py`, que sa table de
# remplacements efface avant l'empreinte) : l'empreinte est celle du texte de la fonction, identique dans les deux dépôts.
EMPREINTE_RELU = "d89a109e52141800c327523c94b56f5f7989a339bc43c23bd35016e10bdc2f51"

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


def source_de_fonction(chemin: Path, nom: str) -> str:
    """Le texte de la fonction `nom` de premier niveau, tel que le fichier l'écrit (`ast.get_source_segment`)."""
    texte = chemin.read_text(encoding="utf-8")
    for noeud in ast.parse(texte).body:
        if isinstance(noeud, ast.FunctionDef) and noeud.name == nom:
            return ast.get_source_segment(texte, noeud)
    raise AssertionError(f"fonction {nom} introuvable dans {chemin.name}")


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


def ramener_a_la_v1(module: str, source: str, table: list[tuple[str, str, int]] | None = None) -> str:
    """Le texte de la V2 ramené à la forme de la V1 par les remplacements déclarés ; un compte faux lève."""
    for v2, v1, attendu in REMPLACEMENTS[module] if table is None else table:
        vu = source.count(v2)
        if vu != attendu:
            raise AssertionError(f"{module} : {vu} occurrence(s) de {v2[:60]!r}, {attendu} déclarée(s)")
        source = source.replace(v2, v1)
    return source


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
def test_la_copie_n_a_pas_derive_de_la_v1(module):
    attendue = EMPREINTES[module]
    assert empreinte((TOOLS / module).read_text(encoding="utf-8")) == attendue, (
        f"{module} ne correspond plus à la copie de la V1 : porter la correction dans l'autre "
        "dépôt, puis changer la valeur dans les deux")


def test_l_indication_de_reecoute_n_a_pas_derive_de_la_v1():
    assert hashlib.sha256(ce.INDICATION_REECOUTE.encode("utf-8")).hexdigest() == EMPREINTE_INDICATION_REECOUTE, (
        "INDICATION_REECOUTE ne correspond plus à la copie de la V1 : porter la correction dans "
        "l'autre dépôt, puis changer la valeur dans les deux")


# ===== les copies adaptées : la V2 ramenée à la V1 par la table des remplacements ==============================
@pytest.mark.skipif(sys.version_info < (3, 12), reason="empreintes calculées sous les jetons de 3.12")
@pytest.mark.parametrize("module", sorted(EMPREINTES_ADAPTEES))
def test_la_copie_adaptee_n_a_pas_derive_de_la_v1(module):
    ramene = ramener_a_la_v1(module, (TOOLS / module).read_text(encoding="utf-8"))
    assert empreinte(ramene) == EMPREINTES_ADAPTEES[module], (
        f"{module} diffère de la V1 hors de sa table de remplacements : porter la correction dans l'autre dépôt, "
        "ou déclarer l'écart dans `REMPLACEMENTS` avec sa raison")


def test_chaque_copie_adaptee_a_une_table_et_au_plus_une_dizaine_d_entrees():
    assert set(REMPLACEMENTS) == set(EMPREINTES_ADAPTEES)
    assert all(len(entrees) <= MAX_ENTREES for entrees in REMPLACEMENTS.values()), (
        "plus d'une dizaine d'entrées : ce n'est plus une copie, il faut un module de la V2")


@pytest.mark.skipif(sys.version_info < (3, 12), reason="empreintes calculées sous les jetons de 3.12")
def test_une_difference_non_declaree_dans_une_copie_adaptee_change_l_empreinte():
    source = (TOOLS / "nouvelle_reco.py").read_text(encoding="utf-8")
    assert '"extractors": ["manual"]' in source
    muté = source.replace('"extractors": ["manual"]', '"extractors": ["manuel"]')
    assert empreinte(ramener_a_la_v1("nouvelle_reco.py", muté)) != EMPREINTES_ADAPTEES["nouvelle_reco.py"]


def test_un_compte_faux_dans_la_table_ou_dans_le_fichier_leve():
    source = (TOOLS / "nouvelle_reco.py").read_text(encoding="utf-8")
    v2, v1, n = REMPLACEMENTS["nouvelle_reco.py"][3]
    with pytest.raises(AssertionError, match="2 occurrence"):
        ramener_a_la_v1("nouvelle_reco.py", source + "\n" + v2)  # le texte déclaré apparaît une fois de trop
    with pytest.raises(AssertionError, match=r"1 occurrence.*2 déclarée"):
        ramener_a_la_v1("nouvelle_reco.py", source, [(v2, v1, n + 1)])


@pytest.mark.skipif(sys.version_info < (3, 12), reason="empreintes calculées sous les jetons de 3.12")
def test_relu_n_a_pas_derive_de_la_v1():
    assert empreinte(source_de_fonction(TOOLS / "nouvelle_reco.py", "relu")) == EMPREINTE_RELU, (
        "`relu` ne correspond plus à celle de la V1 : porter la correction dans l'autre dépôt, "
        "puis changer la valeur dans les deux")
