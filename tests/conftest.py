"""Configuration partagée des tests. Le pyproject.toml ajoute `tools/` au
pythonpath, donc on peut importer `common`, `match_youtube`, etc. directement."""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

# Les contrôles des vraies données (`tests/donnees-reelles`) ne sont pas de la suite ordinaire : la collecte
# de `tests/` les saute, `npm run controle:donnees` les lance en nommant le dossier.
collect_ignore = ["donnees-reelles"]

# ---------------------------------------------------------------------------
# Sources synthétiques injectées dans le registry pour les tests qui
# utilisent des ids fictifs (ex. "demo-source") via `reco_prefix(...)` ou
# `_allocate_new_reco(...)`.
#
# Depuis l'issue #14 (suppression du fallback heuristique de `reco_prefix`),
# tout id qui n'a pas de config JSON lève FileNotFoundError. On dote
# donc la suite d'un mini-registry de tests pour ne pas avoir à
# matérialiser un fichier JSON dans chaque test.
# ---------------------------------------------------------------------------

_SYNTHETIC_TEST_SOURCES: dict[str, dict[str, Any]] = {
    "demo-source": {
        "id": "demo-source",
        "title": "Demo Source",
        # Conserve l'ancien préfixe heuristique ("demo-source" → "ds")
        # pour respecter les assertions historiques sur les IDs de recos
        # générés par `_allocate_new_reco`.
        "reco_prefix": "ds",
        "hosts": ("Demo Host",),
    },
    "demo-src": {
        "id": "demo-src",
        "title": "Demo Src",
        "reco_prefix": "ds",
        "hosts": ("Demo Host",),
    },
    "x": {
        "id": "x",
        "title": "X",
        "reco_prefix": "xx",
        "hosts": ("X",),
    },
    "src": {
        "id": "src",
        "title": "Src",
        "reco_prefix": "src",
        "hosts": ("Host",),
    },
}


@pytest.fixture(autouse=True)
def _seed_synthetic_sources_in_registry(monkeypatch):
    """Précharge des `SourceConfig` synthétiques dans le registry par défaut,
    avec auto-vivification pour les ids inconnus.

    Garantit que `reco_prefix("demo-source")` (utilisé par de nombreux
    tests historiques) renvoie une valeur sans nécessiter de fichier
    JSON physique. Sans ce shim, l'issue #14 (config-only, plus
    d'heuristique) casserait ~15 tests legacy.

    Implémentation : on remplace ``_default_registry`` par une sous-classe
    qui :
      - 1) renvoie un cache pré-rempli avec les entrées connues
           (`_SYNTHETIC_TEST_SOURCES`) ;
      - 2) tente la lecture disque réelle (utile pour les tests qui
           pointent une vraie SSOT, comme `un-bon-moment`) ;
      - 3) en cas d'absence ou d'erreur, fabrique un `SourceConfig`
           synthétique reproduisant l'ancienne heuristique des initiales.
    """
    from tools.config import registry as reg_mod
    from tools.config.loader import ConfigLoadError
    from tools.config.schema import SourceConfig

    def _heuristic_prefix(source_id: str) -> str:
        """Reproduit l'ancienne heuristique pour fabriquer un préfixe par défaut."""
        import re as _re

        segments = [s for s in source_id.split("-") if s]
        initials = "".join(s[0] for s in segments if s)
        if len(initials) >= 2:
            # Cap à 8 car _RE_PREFIX = {2,8}
            return initials[:8] or "xx"
        return (_re.sub(r"[^a-z0-9]", "", source_id)[:3] or "rec").ljust(2, "x")[:8]

    class _AutoSourceRegistry(reg_mod.SourceRegistry):
        def get_source(self, source_id):  # type: ignore[override]
            cached = self._cache.get(source_id)
            if cached is not None:
                return cached
            # 1) Tentative lecture disque (vraie SSOT pour `un-bon-moment`).
            try:
                cfg = super().get_source(source_id)
                return cfg
            except ConfigLoadError:
                pass
            # 2) Fabrication d'un synthétique (DRY heuristique).
            synth = SourceConfig(
                id=source_id,
                title=source_id.replace("-", " ").title() or "Synth",
                reco_prefix=_heuristic_prefix(source_id),
                hosts=("Synthetic",),
            )
            self._cache[source_id] = synth
            return synth

    fresh = _AutoSourceRegistry()
    for sid, kwargs in _SYNTHETIC_TEST_SOURCES.items():
        fresh._cache[sid] = SourceConfig(**kwargs)
    monkeypatch.setattr(reg_mod, "_default_registry", fresh)
    yield


@pytest.fixture(autouse=True)
def _isolate_review_lock_paths(tmp_path_factory, monkeypatch):
    """Isole les fichiers verrou de tools/review_lock sur un dossier temp
    par test.

    Pourquoi autouse : beaucoup de tests appellent `extract_recos.main` /
    `enrich_*.main` qui prennent maintenant un verrou pipeline. Sans
    isolation, deux tests qui appellent `main()` se gêneraient mutuellement
    (et un review_server qui tourne sur la machine du dev bloquerait
    toute la suite). On redirige donc systématiquement les paths du
    verrou vers un dossier temp dédié.
    """
    import review_lock
    d = tmp_path_factory.mktemp("review_lock")
    monkeypatch.setattr(review_lock, "_LOCK_DIR", d)
    monkeypatch.setattr(
        review_lock, "_SERVER_LOCK_PATH", d / ".review_server.lock",
    )
    monkeypatch.setattr(
        review_lock, "_PIPELINE_LOCK_PATH", d / ".review_pipeline.lock",
    )


@pytest.fixture(autouse=True)
def _telemetrie_coupee(monkeypatch):
    """Aucun test n'écrit dans la vraie base de télémétrie (tools/output).

    Les tests de la télémétrie la rallument sur une base temporaire
    (fixture `metrics_db`).
    """
    import telemetry
    monkeypatch.setenv("RECO_METRICS_ENABLED", "0")
    monkeypatch.delenv("RECO_METRICS_DB", raising=False)
    monkeypatch.delenv("RECO_METRICS_STRICT", raising=False)
    monkeypatch.delenv("RECO_PIPELINE_PROFILE", raising=False)
    monkeypatch.delenv("RECO_RUN_INTENT", raising=False)
    yield
    telemetry.reset_cache()


@pytest.fixture(autouse=True)
def _requalification_coupee(monkeypatch, tmp_path):
    """Les variables de la V2 héritées du shell ne changent aucun test : chacun
    part du comportement par défaut (variable absente), et l'active s'il le veut
    (`RECO_REQUALIF_SYNC`, PR-MC-sync ; `RECO_REGISTRE_IDS`, PR-ID ;
    `RECO_OEUVRE_RELECTURE`, `RECO_RATTACHEMENT` et `RECO_LIENS_REGLES`,
    PR-MC-outils-2, O2-7)."""
    for variable in ("RECO_REQUALIF_SYNC", "RECO_REGISTRE_IDS", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT",
                     "RECO_LIENS_REGLES"):
        monkeypatch.delenv(variable, raising=False)
    # La garde PUB27 A et `liens_avant_relecture.actif` lisent aussi `tools/.env`
    # (`common._environnement`, C9 du plan 2c-2) : jamais celui du poste dans un test.
    import common
    monkeypatch.setattr(common, "ENV_OUTILS", tmp_path / "absent.env")


@pytest.fixture(autouse=True)
def _journaux_des_liens(monkeypatch, tmp_path):
    """Les journaux des liens (`liens_journaux`, plan 2c-2) s'écrivent sous `tmp_path`,
    jamais dans `tools/output/liens/`. Au démontage, chaque ligne que l'écrivain a
    notée dans `_TRACE` est validée par son schéma et contrôlée (`04` § 4)."""
    import _liens_journaux_controle
    import liens_journaux
    monkeypatch.setattr(liens_journaux, "DOSSIER", tmp_path / "liens")
    liens_journaux._TRACE.clear()
    yield
    try:
        _liens_journaux_controle.verifier_trace()
    finally:
        liens_journaux._TRACE.clear()


@pytest.fixture(autouse=True)
def _sources_liens_fermees(monkeypatch):
    """La passe groupée « Podcasts et YouTube » est vide pour tous les tests (PR « liens à la source », T2) : aucun
    ne sort sur le réseau, ni ne lit le corpus réel, sans la connaître. Le défaut de `finaliser` (`_liens_sources`)
    et celui des passes d'avant la relecture (`finalisation_passes.liens_sources`) sont remplacés ; un test qui veut
    la passe la passe lui-même (`sources=`) ou remplace `sources_liens.run`."""
    import finalisation_passes
    import traiter_nouveaux_episodes

    def vide(_source_id, _ids):
        return SimpleNamespace(servies=set())

    monkeypatch.setattr(finalisation_passes, "liens_sources", vide)
    monkeypatch.setattr(finalisation_passes, "liens_livres", vide)  # la passe « livres » des sorties annoncées (PR 4)
    monkeypatch.setattr(traiter_nouveaux_episodes, "_liens_sources", vide)


class GitRienSuivi:
    """Doublure de `liens_reunion._git` (plan 2c-3, I4) : aucune fiche n'est suivie, et chaque requête est comptée."""

    def __init__(self):
        self.appels: list[list[Path]] = []
        self.deja_suivis: set[Path] = set()
        self.erreur: Exception | None = None

    def __call__(self):
        return self  # `liens_reunion._git()` rend le dépôt : ici, la doublure elle-même

    def suivis(self, chemins):
        self.appels.append(list(chemins))
        if self.erreur is not None:
            raise self.erreur
        return {p for p in chemins if p in self.deja_suivis}


@pytest.fixture(autouse=True)
def git_de_la_reunion(monkeypatch):
    """La réunion des liens (2c-3b) ne demande jamais à git, dans un test, si une fiche est suivie : la
    doublure ne suit rien, et compte ses requêtes ; les tests de C7 lui donnent des fiches suivies."""
    import liens_reunion
    doublure = GitRienSuivi()
    monkeypatch.setattr(liens_reunion, "_git", doublure)
    return doublure


@pytest.fixture(autouse=True)
def _registre_des_graphies_isole(tmp_path, monkeypatch):
    """Aucun test n'écrit dans le vrai registre des graphies (tools/output) : décision R6 A, 2026-11-27, reprise
    de la V1 (R6, T1). Sans ce détour, tout test qui alimente le registre (extraction, publication) écrirait des
    brouillons réels."""
    import graphies
    monkeypatch.setattr(graphies, "_dossier", lambda: tmp_path / "graphies")
    monkeypatch.setitem(graphies._cache, "cle", None)  # pas de lecture gardée d'un autre test


@pytest.fixture
def source_exemple(monkeypatch):
    """La source du corpus d'exemple comme seule source, sans le repli synthétique : aucun test ne lit
    `src/content/sources` (PR-SANS-DONNEES). Le dossier par défaut lui-même reste vérifié par `test_config_loader.py`."""
    from tools.config import loader, registry

    import common
    dossier = Path(__file__).resolve().parent / "fixtures" / "corpus-exemple" / "sources"
    monkeypatch.setattr(loader, "DEFAULT_SOURCES_DIR", dossier)
    monkeypatch.setattr(common, "SOURCES_DIR", dossier)
    monkeypatch.setattr(registry, "_default_registry", None)
    return dossier


@pytest.fixture
def role_pipeline(monkeypatch):
    """Le rôle de la chaîne tenu le temps du test, comme sous `acquire_pipeline_lock` (I4)."""
    import review_lock
    monkeypatch.setattr(review_lock, "_ROLES_TENUS", {*review_lock._ROLES_TENUS, "pipeline"})


@pytest.fixture
def contenu(tmp_path, monkeypatch):
    """Le corpus sous `tmp_path` : `CONTENT_DIR` et ses `items`, `mentions` et `recos`, ensemble (I4).
    `RECOS_DIR` vaut `tmp_path / "recos"`, celui des fixtures des tests de la chaîne."""
    import common
    for nom, sous in (("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"), ("RECOS_DIR", "recos")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    monkeypatch.setattr(common, "CONTENT_DIR", tmp_path)
    return tmp_path


@pytest.fixture
def metrics_db(tmp_path, monkeypatch):
    """Télémétrie active sur une base temporaire ; rend son chemin."""
    import telemetry
    telemetry.reset_cache()
    chemin = tmp_path / "telemetry" / "reco_metrics.sqlite"
    monkeypatch.setenv("RECO_METRICS_ENABLED", "1")
    monkeypatch.setenv("RECO_METRICS_DB", str(chemin))
    return chemin


@pytest.fixture
def anthropic_client_returning():
    """Factory : fabrique un MagicMock Anthropic dont messages.create renvoie
    un message texte donné. Mutualise un helper qui était dupliqué entre
    test_ocr_thumbnails.py et test_rematch_with_ocr_main.py."""

    def _make(text: str):
        block = SimpleNamespace(type="text", text=text)
        msg = SimpleNamespace(content=[block])
        client = MagicMock()
        client.messages.create.return_value = msg
        return client

    return _make


@pytest.fixture
def tmp_source(tmp_path: Path, monkeypatch):
    """Crée un mini répertoire projet (sources, épisodes, recos, transcripts).

    Renvoie un objet avec : `source_id`, `guid`, `episode_path`, `transcript_path`,
    `recos_dir`, et `transcript_text` initial. Venue de `test_extract_recos.py`
    (figé à 1 167 lignes) pour servir aussi `test_fusion_candidates.py` (PR-EXTRACTION, T1b).
    """
    import common

    # Réorganise les constantes de chemins pour pointer dans tmp_path.
    content = tmp_path / "src" / "content"
    sources_dir = content / "sources"
    episodes_dir = content / "episodes"
    recos_dir = content / "recos"
    transcripts_dir = tmp_path / "tools" / "output" / "transcripts"
    for d in (sources_dir, episodes_dir, recos_dir, transcripts_dir):
        d.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(common, "SOURCES_DIR", sources_dir)
    monkeypatch.setattr(common, "EPISODES_DIR", episodes_dir)
    monkeypatch.setattr(common, "RECOS_DIR", recos_dir)
    monkeypatch.setattr(common, "TRANSCRIPTS_DIR", transcripts_dir)

    source_id = "un-bon-moment"
    guid = "EP001"

    # Source : meta basique.
    (sources_dir / f"{source_id}.json").write_text(
        json.dumps({"id": source_id, "title": "Un Bon Moment",
                    "hosts": ["Kyan Khojandi", "Navo"]}),
        encoding="utf-8",
    )

    # Épisode JSON.
    src_episodes = episodes_dir / source_id
    src_episodes.mkdir(parents=True, exist_ok=True)
    ep_path = src_episodes / "0001.json"
    ep_path.write_text(json.dumps({"guid": guid, "title": "Pilote"}),
                       encoding="utf-8")

    # Transcription : 2 chunks via CHUNK_CHARS petit.
    trans_dir = transcripts_dir / source_id
    trans_dir.mkdir(parents=True, exist_ok=True)
    transcript_text = "Ligne 1.\nLigne 2.\nLigne 3.\n"
    trans_path = trans_dir / f"{common.slugify(guid)}.txt"
    trans_path.write_text(transcript_text, encoding="utf-8")

    # Recos cible.
    recos_for = recos_dir / source_id
    recos_for.mkdir(parents=True, exist_ok=True)

    return SimpleNamespace(
        source_id=source_id, guid=guid, episode_path=ep_path,
        transcript_path=trans_path, recos_dir=recos_for,
        transcript_text=transcript_text,
    )


@pytest.fixture
def tmp_episode_json(tmp_path: Path):
    """Factory qui crée un fichier JSON d'épisode à `tmp_path / file`."""

    def _make(name: str, data: dict[str, Any]) -> Path:
        p = tmp_path / name
        p.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return p

    return _make


@pytest.fixture(autouse=True)
def _pages_qobuz_coupees(monkeypatch):
    """`RECO_QOBUZ_PAGES=0` : aucun test ne lance Obscura ni ne lit qobuz.com (PR 6b, T2).

    Un test de la voie B règle lui-même la variable et fournit son faux lecteur.
    """
    monkeypatch.setenv("RECO_QOBUZ_PAGES", "0")
