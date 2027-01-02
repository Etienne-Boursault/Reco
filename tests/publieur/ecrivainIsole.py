"""L'écrivain des données de travail lancé par un test, le verrou de la chaîne isolé (PR07v-D230, 07v-6b, 22/11).

`tools/review_lock.py` calcule ses chemins à l'import, depuis `tools/output/` du dépôt, et aucune variable ne les
déplace : un vrai `importer_publication.py` lancé par un test prendrait le verrou réel du poste, et attendrait (code 4)
si la page de validation tournait. Cette enveloppe pose les chemins du verrou dans le dossier donné, puis lance
l'écrivain avec ses vrais arguments, comme `tests/conftest.py` le fait pour pytest (`monkeypatch`). Elle donne aussi
son préfixe de reco à la source « un » des corpus de test (plus bas).

Usage : `python ecrivainIsole.py <dossier du verrou> <les arguments d'importer_publication.py>` ; hors de la collecte
de pytest (ce n'est pas un `test_*.py`).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))

import review_lock

verrou = Path(sys.argv[1])
review_lock._LOCK_DIR = verrou
review_lock._SERVER_LOCK_PATH = verrou / ".review_server.lock"
review_lock._PIPELINE_LOCK_PATH = verrou / ".review_pipeline.lock"
review_lock._SERVER_PID_PATH = verrou / ".review_server.pid"
review_lock._PIPELINE_PID_PATH = verrou / ".review_pipeline.pid"

import common
import importer_publication

# Comme `tests/conftest.py` (`_seed_synthetic_sources_in_registry`) : la source « un » des corpus de test n'a pas de
# configuration dans `src/content/sources/` du dépôt, où `reco_prefix` la cherche ; son préfixe est celui du corpus de
# test (`recoPrefix` de `source()`, `tests/catalog/catalogueFixture.ts`).
_reco_prefix = common.reco_prefix
common.reco_prefix = lambda source: "ubm" if source == "un" else _reco_prefix(source)

sys.exit(importer_publication.main(sys.argv[2:]))
