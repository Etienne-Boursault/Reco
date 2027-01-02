"""Un petit corpus sur disque pour les tests de la réunion des liens (plan 2c-3, § 7.2, 2c-3b).

Les dossiers sont ceux de la fixture `contenu` de `conftest.py` (`common.ITEMS_DIR`,
`MENTIONS_DIR`, `RECOS_DIR` sous `tmp_path`), lus à l'appel. Partagé par
`test_liens_reunion.py` et `test_liens_reunion_pannes.py`.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import common

SOURCE = "demo"
GUID = "yt-1"
DZ = "https://www.deezer.com/"


def L(url: str, label: str = "Deezer", **attributs: Any) -> dict[str, Any]:
    return {"label": label, "url": url, **attributs}


def ecrire(path: Path, doc: Any) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
    return path


def lire(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def fiche(item_id: str = "f1", links: Any = None, **champs: Any) -> Path:
    doc = {"id": item_id, "schemaVersion": 1, "title": "Album", "types": ["musique"], **champs}
    if links is not None:
        doc["links"] = links
    return ecrire(common.ITEMS_DIR / SOURCE / f"{item_id}.json", doc)


def mention(rid: str, item_id: str = "f1", *, guid: str = GUID, status: str = "validated",
            nom: str | None = None) -> Path:
    doc = {"id": rid, "itemId": item_id, "kind": "reco", "schemaVersion": 1, "status": status,
           "sourceRef": {"episodeGuid": guid, "sourceId": SOURCE}}
    return ecrire(common.MENTIONS_DIR / SOURCE / f"{nom or rid}.json", doc)


def carte(rid: str, links: Any = None, *, rejets: Any = None, guid: str = GUID, status: str = "validated",
          **champs: Any) -> Path:
    doc = {"id": rid, "episodeGuid": guid, "sourceId": SOURCE, "title": "Album", "creator": "Artiste",
           "types": ["musique"], "status": status, **champs}
    if links is not None:
        doc["links"] = links
    if rejets is not None:
        doc["linksRejected"] = rejets
    return ecrire(common.RECOS_DIR / SOURCE / f"{rid}.json", doc)


def oeuvre(rid: str, item_id: str = "f1", links: Any = None, **champs: Any) -> Path:
    """Une carte et sa mention."""
    mention(rid, item_id, guid=champs.get("guid", GUID), status=champs.get("status", "validated"))
    return carte(rid, links, **champs)


def liens_de(item_id: str = "f1") -> Any:
    return lire(common.ITEMS_DIR / SOURCE / f"{item_id}.json").get("links")


def octets(item_id: str = "f1") -> bytes:
    return (common.ITEMS_DIR / SOURCE / f"{item_id}.json").read_bytes()
