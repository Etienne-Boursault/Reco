"""Le verrou de la chaîne tenu par un test, dans un dossier temporaire (PR-IMPORT A6c-1, 24/11 ; comme PR07v-D230).

`tools/review_lock.py` calcule ses chemins à l'import, depuis `tools/output/` du dépôt : `tools/tenir_verrou.py` lancé
par un test prendrait le verrou réel du poste. Cette enveloppe pose ses chemins dans le dossier donné, puis lance
`tenir_verrou` avec ses vrais arguments, comme `tests/publieur/ecrivainIsole.py` le fait pour l'écrivain.

Usage : `python verrouIsole.py <dossier du verrou> <dossier de l'échange>` ; hors de la collecte de pytest.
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

import tenir_verrou

sys.exit(tenir_verrou.main(sys.argv[2:]))
