r"""Hygiène du dépôt : aucun fichier vide suivi par git, et aucune adresse du réseau de la chaîne dans le dépôt.

Deux gardes vivent ici. La seconde, plus bas (famille F29), est la garde des adresses de la V1, reprise dans la V2
par BV-0 le 7/12/2026 ; sa raison est écrite au-dessus de son code.

POURQUOI (fichiers vides) — incident du 2026-07-29.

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

import hashlib
import json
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


# --- Aucune adresse du réseau de la chaîne dans le dépôt (famille F29, décision du 2026-12-02, reprise de la V1) ----
#
# POURQUOI — le dépôt est public : l'adresse locale de la machine de la chaîne, celle du VPN et leurs plages étaient
# écrites dans la documentation de déploiement, puis l'une d'elles est revenue dans un test. La V1 a une garde depuis le
# 2/12/2026 (PR #272) ; la V2 en gardait sept fichiers. On les garde par leur empreinte (SHA-256, 16 premiers signes),
# pour que ce test ne les écrive pas lui-même : les mêmes empreintes que la V1. Tout le dépôt est contrôlé, tests
# compris. Pour un exemple, prendre une adresse réservée à la documentation (`203.0.113.7`, `198.51.100.0/24`).
EMPREINTES_INTERDITES = frozenset({
    "2b20540ab0f12677", "6630f1d0895e1a29", "d01a825c13311b46", "6e6de366f1f6bea1",  # machine, VPN, deux plages
    "805ebf201c523f69", "67e0142bdc18c8dd", "d6fc3593ff8d09ff",  # un autre poste, et les deux réseaux sans masque
})
# Une adresse en fin de phrase est suivie d'un point : seul un point suivi d'un chiffre la prolonge.
ADRESSE_IPV4 = re.compile(r"(?<!\d)(?<!\d\.)\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2})?(?!\.?\d)")


def _en_texte(octets: bytes) -> str:
    """UTF-16 s'il commence par son BOM, sinon UTF-8 ; un octet illisible devient « � » au lieu de sauter le fichier."""
    if octets.startswith((b"\xff\xfe", b"\xfe\xff")):
        return octets.decode("utf-16", errors="replace")
    return octets.decode("utf-8", errors="replace")


def _textes_suivis() -> dict[str, str]:
    textes = {}
    for rel in _fichiers_suivis():
        try:
            textes[rel] = _en_texte((RACINE / rel).read_bytes())
        except OSError:
            continue  # absent du disque (checkout partiel)
    return textes


def _empreinte(texte: str) -> str:
    return hashlib.sha256(texte.encode()).hexdigest()[:16]


def _adresses_interdites(fichiers: dict[str, str], interdites: frozenset[str] = EMPREINTES_INTERDITES) -> list[str]:
    """`fichier:ligne` de chaque adresse dont l'empreinte est interdite, avec ou sans son masque (`/24`, `/32`…)."""
    return [
        f"{rel}:{n}"
        for rel, texte in sorted(fichiers.items())
        for n, ligne in enumerate(texte.splitlines(), 1)
        if any(_empreinte(a) in interdites or _empreinte(a.split("/")[0]) in interdites
               for a in ADRESSE_IPV4.findall(ligne))
    ]


def test_aucune_adresse_du_reseau_de_la_chaine_dans_le_depot():
    trouvees = _adresses_interdites(_textes_suivis())
    assert not trouvees, (
        "Adresse du réseau de la chaîne dans le dépôt public ; écrire `<adresse-locale>` ou une adresse "
        "réservée à la documentation :\n  " + "\n  ".join(trouvees)
    )


def test_la_garde_des_adresses_voit_une_adresse_interdite_avec_ou_sans_plage():
    # Rouge sur le défaut : l'empreinte d'une adresse de documentation tient lieu d'adresse interdite.
    interdites = frozenset(hashlib.sha256(a.encode()).hexdigest()[:16] for a in ("203.0.113.7", "198.51.100.0/24"))
    fichiers = {
        "deploy/a.md": "sur <http://203.0.113.7:8000>\nplage `198.51.100.0/24`\nelle écoute sur 203.0.113.7.\n"
                       "depuis 198.51.100.0/24.\n",
        "tests/b.py": "ip = '203.0.113.70'  # autre adresse\nv = '1.203.0.113.7'\nw = '203.0.113.7.5'\n",
    }
    assert _adresses_interdites(fichiers, interdites) == ["deploy/a.md:1", "deploy/a.md:2", "deploy/a.md:3",
                                                          "deploy/a.md:4"]


def test_la_garde_voit_une_adresse_interdite_suivie_d_un_masque_hors_liste():
    # Rouge sur le défaut (revue, tour 1) : une adresse au format WireGuard (`/24`) ou d'hôte (`/32`) passait, car
    # seule la forme « adresse/masque » était passée par l'empreinte, jamais l'adresse nue.
    interdites = frozenset(hashlib.sha256(a.encode()).hexdigest()[:16] for a in ("203.0.113.7", "198.51.100.0"))
    fichiers = {"deploy/a.md": "Address = 203.0.113.7/24\nhôte 203.0.113.7/32.\nréseau 198.51.100.0/25\nautre 203.0.113.70/32\n"}
    assert _adresses_interdites(fichiers, interdites) == ["deploy/a.md:1", "deploy/a.md:2", "deploy/a.md:3"]


def test_un_fichier_non_utf8_est_relu_et_non_saute():
    # Rouge sur le défaut (revue, tour 1) : un fichier qui n'était pas en UTF-8 était sauté sans un mot.
    interdites = frozenset({hashlib.sha256(b"203.0.113.7").hexdigest()[:16]})
    fichiers = {
        "a.txt": _en_texte("é 203.0.113.7\n".encode("latin-1")),
        "b.txt": _en_texte("203.0.113.7\n".encode("utf-16")),  # avec BOM
    }
    assert _adresses_interdites(fichiers, interdites) == ["a.txt:1", "b.txt:1"]


# --- Aucune donnée du podcast suivie par Git (PR « sans données », tranche 11, 1/1/2027) ----------------------------
#
# POURQUOI — le dépôt est public : les fiches, les vignettes, les tables de l'éditeur et les relevés vivent sur le
# serveur. `.gitignore` les écarte, mais un `git add -f` passe outre.
CHEMINS_DE_DONNEES = (
    "src/content/", "public/vignettes/", "tools/data/", "audit/", "docs/migration-reports/",
    "docs/attributions-non-resolues.md", "src/data/liens-104.rapport.md", "src/data/social-handles.candidates.",
)
#: Le mode d'emploi du fichier des signalements ne porte aucune donnée.
MODES_D_EMPLOI = {"tools/data/creator-flags.README.md"}


def _donnees_suivies(suivis: list[str]) -> list[str]:
    return sorted(f for f in suivis if f.startswith(CHEMINS_DE_DONNEES) and f not in MODES_D_EMPLOI)


def test_aucune_donnee_du_podcast_suivie_par_git():
    assert _donnees_suivies(_fichiers_suivis()) == [], (
        "Des données du podcast sont suivies par Git : les retirer (`git rm --cached <fichier>`)."
    )


def test_la_garde_des_donnees_voit_chaque_chemin():
    donnees = ["audit/a.md", "docs/attributions-non-resolues.md", "docs/migration-reports/r.md",
               "public/vignettes/v.jpg", "src/content/sources/s.json", "src/data/liens-104.rapport.md",
               "src/data/social-handles.candidates.json", "tools/data/t.json"]
    assert _donnees_suivies(donnees + ["tools/data/creator-flags.README.md", "src/content.config.ts",
                                       "src/data/merchants.ts"]) == donnees


# --- Aucune vraie fiche hors des dossiers de données (PR « sans données », tranche 6c, 31/12/2026) ------------------
#
# POURQUOI — `src/content`, `tools/data` et `audit` sont sortis de Git : une reco ou une mention recopiée dans une
# fixture y resterait. Une vraie fiche se reconnaît à son identifiant `ubm-NNNN` porté avec une citation, un épisode ou une
# référence de source ; un exemple inventé prend une autre forme (`vdp-0001`, `ubm-0`, `ubm-c01`). La garde ne lit que
# les JSON suivis hors de ces dossiers : elle tient quand les données ne sont plus là.
DOSSIERS_DE_DONNEES = ("src/content/", "tools/data/", "audit/")
IDENTIFIANT_REEL = re.compile(r"ubm-\d{4}")
CLES_DE_FICHE = {"quote", "episodeGuid", "sourceRef"}
EXCEPTIONS_FICHES = {
    "tests/fixtures/migration/recos_minimal/0003.json": "écrite à la main pour la migration : citation inventée",
}


def _porte_une_fiche(valeur) -> bool:
    """Parcourt le JSON, y compris celui qu'une sortie figée garde en texte."""
    if isinstance(valeur, str) and valeur.lstrip().startswith(("{", "[")):
        try:
            valeur = json.loads(valeur)
        except ValueError:
            return False  # une phrase qui commence par une accolade : pas une fiche sérialisée
    if isinstance(valeur, dict):
        if IDENTIFIANT_REEL.fullmatch(str(valeur.get("id"))) and CLES_DE_FICHE & valeur.keys():
            return True
        valeur = list(valeur.values())
    return isinstance(valeur, list) and any(map(_porte_une_fiche, valeur))


def _fichiers_avec_fiche(textes: dict[str, str]) -> set[str]:
    trouves = set()
    for rel, texte in textes.items():
        if not rel.endswith((".json", ".jsonl")) or rel.startswith(DOSSIERS_DE_DONNEES):
            continue
        texte = texte.removeprefix("\ufeff")
        try:
            lignes = texte.splitlines() if rel.endswith(".jsonl") else [texte]
            trouve = _porte_une_fiche([json.loads(x) for x in lignes if x.strip()])
        except ValueError:
            # Fixture illisible (certaines le sont exprès) : jugée sur son texte, un JSON cassé ne cache rien.
            trouve = bool(IDENTIFIANT_REEL.search(texte))
        if trouve:
            trouves.add(rel)
    return trouves


def test_aucune_vraie_fiche_hors_des_dossiers_de_donnees():
    trouves = _fichiers_avec_fiche(_textes_suivis())
    assert sorted(trouves - EXCEPTIONS_FICHES.keys()) == [], (
        "Ces fichiers portent une fiche à l'identifiant réel : la remplacer par un exemple inventé (`vdp-0001`)."
    )
    assert sorted(EXCEPTIONS_FICHES.keys() - trouves) == [], "Exception devenue inutile : la retirer."


def test_la_garde_des_fiches_voit_une_reco_et_une_mention_recopiees():
    fiche = '{"id": "ubm-0001", "%s": "x"}'
    assert _fichiers_avec_fiche({
        "a.json": fiche % "quote",
        "b.jsonl": fiche % "sourceRef" + "\n",
        "c.json": json.dumps({"fichiers": {"r": fiche % "episodeGuid"}}),
        "d.json": "{ubm-0001",
    }) == {"a.json", "b.jsonl", "c.json", "d.json"}
    assert _fichiers_avec_fiche({
        "a.json": '{"id": "ubm-0001", "titre": "x"}',
        "b.json": fiche.replace("ubm-0001", "vdp-0001") % "quote",
        "src/content/c.json": fiche % "quote",
        "d.py": fiche % "quote",
    }) == set()


# --- Les workflows : actions figées par empreinte, lecture seule par défaut (PR « sans données », 1/1/2027) ----------
#
# POURQUOI — une étiquette (`@v7`) se déplace : qui prend la main sur une action exécute son code avec les jetons du
# dépôt. Une empreinte ne bouge pas, et Dependabot la fait avancer. Même règle que la V1.
_USES = re.compile(r"^\s*(?:- )?uses:\s*(\S+)(.*)$", re.MULTILINE)


def _actions_non_figees(texte: str) -> list[str]:
    return [action for action, suite in _USES.findall(texte)
            if not action.startswith("./")
            and not (re.search(r"@[0-9a-f]{40}$", action) and re.match(r"\s+# v\d+\.\d+\.\d+", suite))]


def test_toute_action_est_figee_par_empreinte_et_aucun_workflow_n_ecrit_par_defaut():
    workflows = sorted((RACINE / ".github" / "workflows").glob("*.yml"))
    assert workflows
    for w in workflows:
        texte = w.read_text(encoding="utf-8")
        assert _actions_non_figees(texte) == [], w.name
        # Un droit d'écriture se donne à la tâche qui s'en sert : le bloc de tête n'en porte aucun.
        assert not re.search(r"^permissions:.*(?:\n[ \t]+.*)*\bwrite\b", texte, re.MULTILINE), w.name


def test_la_garde_des_actions_voit_une_etiquette_et_une_empreinte_sans_version():
    sha = "0" * 40
    texte = (f"      - uses: a/etiquette@v7\n        uses: a/sans-version@{sha}\n"
             f"      - uses: a/figee@{sha} # v7.0.1\n      - uses: ./.github/actions/locale\n")
    assert _actions_non_figees(texte) == ["a/etiquette@v7", f"a/sans-version@{sha}"]
