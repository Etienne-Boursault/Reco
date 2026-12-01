r"""Hygiène du dépôt : aucun fichier vide ne doit être suivi par git.

POURQUOI — incident du 2026-07-29.

Les commandes shell mal échappées (un `>` non protégé dans une chaîne, un
heredoc non quoté) créent des fichiers de 0 octet aux noms absurdes à la racine
du dépôt : `0)`, `2\``, `branches`, `r.data)`, `{,+`… Pris isolément c'est
anodin. Le problème est qu'un `git add -A` les fait entrer dans un commit sans
que personne ne les voie — c'est arrivé **sept fois**, sur quatre commits
différents, dont un datant de plusieurs mois.

Ce test les attrape à la première exécution de la suite, avec leur nom exact.

Les seuls fichiers vides légitimes sont les `__init__.py` qui marquent un
paquet Python.
"""
from __future__ import annotations

import subprocess
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]

#: Fichiers vides admis : marqueurs de paquet Python.
NOMS_AUTORISES = {"__init__.py", ".gitkeep", ".keep"}


def _fichiers_suivis() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=RACINE, capture_output=True, text=True, check=True,
    )
    return [p for p in out.stdout.split("\0") if p]


def test_aucun_fichier_vide_suivi_par_git():
    vides = []
    for rel in _fichiers_suivis():
        chemin = RACINE / rel
        if Path(rel).name in NOMS_AUTORISES:
            continue
        try:
            if chemin.is_file() and chemin.stat().st_size == 0:
                vides.append(rel)
        except OSError:
            # Fichier listé par git mais absent du disque (checkout partiel) :
            # ce n'est pas l'objet de ce test.
            continue

    assert not vides, (
        "Fichiers de 0 octet suivis par git — presque toujours des résidus de "
        "commandes shell mal échappées, entrés via un `git add -A` :\n  "
        + "\n  ".join(repr(v) for v in vides)
        + "\n\nSupprimez-les : git rm --cached <fichier> && rm <fichier>"
    )


# --- Aucun renvoi à `_shared/` dans le code public (revue de PR-BANDEAUX-V1, T1-12 puis T2-4) -----------------------
#
# POURQUOI — le dépôt est public, `_shared/` ne l'est pas : un renvoi à un plan ou à un document de `_shared/` mène
# à un fichier que le lecteur ne peut pas ouvrir, et laisse entendre qu'une infrastructure existe. Famille vue deux
# fois en revue (T1-12, T2-4) : contrôle automatique, registre `docs/capitalisation-constats.md`, F27. Le commentaire
# garde le sens (« la décision datée du … »), jamais le chemin. Les tests n'y sont pas soumis.
DOSSIERS_PUBLICS = ("tools/", "scripts/", "deploy/", "src/")
RENVOI_INTERDIT = "_shared/"


def _renvois_interdits(fichiers: dict[str, str]) -> list[str]:
    """`fichier:ligne` de chaque ligne qui cite `_shared/`, pour les fichiers des dossiers publics."""
    return [
        f"{rel}:{n}"
        for rel, texte in sorted(fichiers.items())
        if rel.startswith(DOSSIERS_PUBLICS)
        for n, ligne in enumerate(texte.splitlines(), 1)
        if RENVOI_INTERDIT in ligne
    ]


def _textes_suivis() -> dict[str, str]:
    textes = {}
    for rel in _fichiers_suivis():
        try:
            textes[rel] = (RACINE / rel).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue  # absent du disque (checkout partiel) ou binaire : pas du texte à relire
    return textes


def test_aucun_renvoi_a_shared_dans_le_code_public():
    trouves = _renvois_interdits(_textes_suivis())
    assert not trouves, (
        "Renvoi à `_shared/` (absent du dépôt public) ; écrire « la décision datée du … » au lieu du chemin :\n  "
        + "\n  ".join(trouves)
    )


def test_la_garde_voit_un_renvoi_dans_un_dossier_public_et_pas_ailleurs():
    # Rouge sur le défaut : sans cette garde, un renvoi remis dans un commentaire passerait en silence.
    fichiers = {
        "tools/a.py": "x = 1\n# plan : _shared/docs/plan.md\n",
        "deploy/venus/README.md": "voir _shared/docs/hosts.md",
        "tests/test_b.py": "_shared/ est cité ici sans conséquence",
        "tools/propre.py": "# rien\n",
    }
    assert _renvois_interdits(fichiers) == ["deploy/venus/README.md:1", "tools/a.py:2"]
