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

import re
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
# fois en revue : contrôle automatique, registre `docs/capitalisation-constats.md`, F27. Le commentaire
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


# --- Aucune marque de revue ni de tranche dans le code public (famille F27, vue une seconde fois en revue de la PR #253) ---
#
# POURQUOI — le dépôt est public, les plans et les rapports de revue ne le sont pas : « T1-3 », « F-5 », « tranche B »,
# « PR-BANDEAUX » ou « revue globale, M2 » renvoient à un document que le lecteur ne peut pas ouvrir. Un commentaire dit le
# fait (« la décision datée du … », ou « PR #227 », lisible dans l'historique), jamais le numéro du constat ni de l'étape.
# Un numéro de PR (« tour 1 de revue, PR #227 ») reste admis : il se lit sur GitHub. Les sigles de décision d'Étienne
# (« R4 B, 27/11/2026 ») et les familles du registre (F22, F23) restent aussi : ils nomment une décision datée ou une
# famille de `docs/capitalisation-constats.md`, que le dépôt contient. Ce fichier est exclu : il définit les motifs.
DOSSIERS_SANS_MARQUES = ("tools/", "tests/", "scripts/", "deploy/")
MARQUES_DE_REVUE = tuple(re.compile(m) for m in (
    r"\bT\d-\d+\b",                      # T1-3, T2-7 : constat numéroté d'une revue
    r"\bF-(?:\d+[a-z]?|[a-z])\b",        # F-5, F-2a, F-d : constat ou tranche numérotés
    r"\bPR-[A-Z][A-Z0-9-]*",             # PR-BANDEAUX, PR-LECTURE, PR-PARALLELE : nom d'un plan
    r"(?<![\w-])L-\d+\b|\bV1-[A-Z]\b",  # L-6, L-8 : remarque d'un plan (pas F-L-5) ; V1-C : tranche d'un plan
    r"\b[Tt]ranches? (?:[A-Z]|\d)[A-Za-z0-9]{0,2}(?:-\d)?\b",  # tranche B, tranche 2c, tranche 3d-2 : étape d'un plan
    r"\(\d[a-d]-\d\)|\bnotes? \d[a-d]-\d\b",   # (3d-2), note 2a-2 : étape ou note d'un plan
    r"\bPR (?:\d+|[A-Z])\b",             # PR 4, PR A (sans dièse) : numéro ou lettre de PR d'un plan
    r"\brelectures? (?:du plan,? )?R\d+\b|\brelecture du plan\b",   # relecture du plan R7
    r"`pr-[a-z0-9-]+\.md`|_shared/",     # fichier de plan, ou chemin privé
    r"\b[Rr]evue globale\b|\bREVUE GLOBALE\b",
))
TOUR_DE_REVUE = re.compile(r"\b[Tt]our [12]\b|\brevue du tour\b")
NUMERO_DE_PR = re.compile(r"PR #\d+")


def _ligne_marquee(ligne: str) -> bool:
    if any(m.search(ligne) for m in MARQUES_DE_REVUE):
        return True
    return bool(TOUR_DE_REVUE.search(ligne)) and not NUMERO_DE_PR.search(ligne)


def _marques_de_revue(fichiers: dict[str, str]) -> list[str]:
    """`fichier:ligne` de chaque ligne qui porte une marque de revue ou de tranche, dans les dossiers du dépôt public."""
    return [
        f"{rel}:{n}"
        for rel, texte in sorted(fichiers.items())
        if rel.startswith(DOSSIERS_SANS_MARQUES) and rel != "tests/test_repo_hygiene.py"
        for n, ligne in enumerate(texte.splitlines(), 1)
        if _ligne_marquee(ligne)
    ]


def test_aucune_marque_de_revue_ni_de_tranche_dans_le_code_public():
    trouvees = _marques_de_revue(_textes_suivis())
    assert not trouvees, (
        "Marque de revue ou de tranche (T1-3, F-5, tranche B, PR-…, revue globale, tour 1) dont le document est absent "
        "du dépôt public ; écrire le fait, ou « la décision datée du … » :\n  " + "\n  ".join(trouvees)
    )


def test_la_garde_des_marques_voit_chaque_forme_et_laisse_passer_les_renvois_lisibles():
    # Rouge sur le défaut : sans cette garde, une marque remise dans un commentaire passerait en silence.
    fichiers = {
        "tools/a.py": "# T1-3 : un constat\n# F-5 et F-d\n# (PR-LECTURE, B2)\n# PR-PARALLELE\n# tranche 3d-2 et (3d-1)\n# PR 4\n# BORD B, PR A\n# relecture du plan R7\n# plan `pr-x.md`\n# L-8 : une remarque\n# V1-C, 1/12/2026\n",
        "tests/test_b.py": "# tranche B\n# Tour 1, M3 : un constat\n# revue du tour 2\n# (revue globale, E1)\n",
        "deploy/c.sh": "# REVUE GLOBALE DU TABLEAU DE BORD\n",
        "scripts/d.py": "ok = 1  # tour 1 de revue, PR #227 : lisible dans l'historique\n# R4 B, 27/11/2026 (F22, F23)\n# F-L-3 : identifiant d'un cas de test\n",
        "src/e.ts": "// T1-3 hors des dossiers contrôlés\n",
        "tests/test_repo_hygiene.py": "# T1-3 : ce fichier définit les motifs\n",
    }
    assert _marques_de_revue(fichiers) == [
        "deploy/c.sh:1", "tests/test_b.py:1", "tests/test_b.py:2", "tests/test_b.py:3", "tests/test_b.py:4",
        "tools/a.py:1", "tools/a.py:2", "tools/a.py:3", "tools/a.py:4", "tools/a.py:5", "tools/a.py:6", "tools/a.py:7",
        "tools/a.py:8", "tools/a.py:9", "tools/a.py:10", "tools/a.py:11",
    ]


# --- Aucune adresse du réseau de la chaîne dans le dépôt (décision du 2026-12-02) -----------------------------------
#
# POURQUOI — le dépôt est public : l'adresse locale de la machine de la chaîne, celle du VPN et leurs plages étaient
# écrites dans la documentation de déploiement, puis l'une d'elles est revenue dans un test. On les garde par leur
# empreinte (SHA-256, 16 premiers signes), pour que ce test ne les écrive pas lui-même. Tout le dépôt est contrôlé,
# tests compris. Pour un exemple, prendre une adresse réservée à la documentation (`203.0.113.7`, `198.51.100.0/24`).
EMPREINTES_INTERDITES = frozenset({
    "2b20540ab0f12677", "6630f1d0895e1a29", "d01a825c13311b46", "6e6de366f1f6bea1",  # machine, VPN, deux plages
    "805ebf201c523f69", "67e0142bdc18c8dd", "d6fc3593ff8d09ff",  # un autre poste, et les deux réseaux sans masque
})
# Une adresse en fin de phrase est suivie d'un point : seul un point suivi d'un chiffre la prolonge.
ADRESSE_IPV4 = re.compile(r"(?<!\d)(?<!\d\.)\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2})?(?!\.?\d)")


def _adresses_interdites(fichiers: dict[str, str], interdites: frozenset[str] = EMPREINTES_INTERDITES) -> list[str]:
    """`fichier:ligne` de chaque adresse dont l'empreinte est interdite."""
    import hashlib
    return [
        f"{rel}:{n}"
        for rel, texte in sorted(fichiers.items())
        for n, ligne in enumerate(texte.splitlines(), 1)
        if any(hashlib.sha256(a.encode()).hexdigest()[:16] in interdites for a in ADRESSE_IPV4.findall(ligne))
    ]


def test_aucune_adresse_du_reseau_de_la_chaine_dans_le_depot():
    trouvees = _adresses_interdites(_textes_suivis())
    assert not trouvees, (
        "Adresse du réseau de la chaîne dans le dépôt public ; écrire `<adresse-locale>` ou une adresse "
        "réservée à la documentation :\n  " + "\n  ".join(trouvees)
    )


def test_la_garde_des_adresses_voit_une_adresse_interdite_avec_ou_sans_plage():
    # Rouge sur le défaut : l'empreinte d'une adresse de documentation tient lieu d'adresse interdite.
    import hashlib
    interdites = frozenset(hashlib.sha256(a.encode()).hexdigest()[:16] for a in ("203.0.113.7", "198.51.100.0/24"))
    fichiers = {
        "deploy/a.md": "sur <http://203.0.113.7:8000>\nplage `198.51.100.0/24`\nelle écoute sur 203.0.113.7.\n"
                       "depuis 198.51.100.0/24.\n",
        "tests/b.py": "ip = '203.0.113.70'  # autre adresse\nv = '1.203.0.113.7'\nw = '203.0.113.7.5'\n",
    }
    assert _adresses_interdites(fichiers, interdites) == ["deploy/a.md:1", "deploy/a.md:2", "deploy/a.md:3",
                                                          "deploy/a.md:4"]
