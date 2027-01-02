"""review_undo.py — Pile d'annulation des décisions de relecture.

Avant chaque décision humaine sur une reco depuis /doutes (Valider, Citation,
Leur œuvre, Pas une reco, ou une correction via « Corriger »), on empile un
INSTANTANÉ de l'état disque de la reco. « ↩ Annuler » (POST /undo-save) dépile
le dernier instantané et le réécrit tel quel : la reco revient EXACTEMENT à son
état d'avant la décision et réapparaît donc dans la file des doutes.

Contexte mono-utilisateur / mono-thread : la pile vit sur disque en fichiers
numérotés sous ``tools/output/review-undo/<source>/`` — hors du contenu
versionné (``src/content``) — et survit au rechargement comme au redémarrage du
serveur. LIFO : chaque annulation défait la décision la plus récente ; annuler
plusieurs fois remonte l'historique décision par décision.

Retour utilisateur 2026-07-24 : « un bouton retour pour annuler une validation
faite par erreur ».
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from common import TOOLS_DIR, log, read_json, write_json_if_changed

_UNDO_ROOT: Path = TOOLS_DIR / "output" / "review-undo"
# Borne la profondeur : au-delà, on oublie les décisions les plus anciennes
# (on ne remonte jamais un historique infini — inutile et coûteux en fichiers).
_MAX_DEPTH = 100
# `push_snapshot(mention=…)` non fourni : la mention est photographiée à l'appel.
_MAINTENANT: Any = object()


def _dir(source_id: str) -> Path:
    return _UNDO_ROOT / source_id


def _entries(source_id: str) -> list[Path]:
    """Instantanés de la source, du plus ANCIEN au plus RÉCENT (tri lexical sur
    l'index numéroté zero-paddé)."""
    d = _dir(source_id)
    if not d.exists():
        return []
    return sorted(d.glob("*.json"))


def _next_index(existing: list[Path]) -> int:
    if not existing:
        return 0
    try:
        return int(existing[-1].name.split("__", 1)[0]) + 1
    except ValueError:
        return len(existing)


def push_snapshot(source_id: str, reco_id: str, path: str,
                  snapshot: dict, label: str = "", *, mention: Any = _MAINTENANT,
                  oeuvre: dict | None = None) -> None:
    """Empile l'état actuel (`snapshot`) d'une reco AVANT de la muter.

    `path` : chemin disque exact de la reco (restauré à l'identique au pop).
    `snapshot` doit être l'état PRÉ-mutation (copie profonde côté appelant).
    `mention` : la citation de la mention prise avant la mutation, quand l'appelant
    empile après coup (« Corriger ») ; sinon elle est photographiée ici.
    `oeuvre` : `{"avant", "apres"}`, l'œuvre d'une carte publiée avant et après
    « Corriger », avec `RECO_OEUVRE_RELECTURE=1` (`ecrire_oeuvre.instantane_de_carte`).
    """
    d = _dir(source_id)
    try:
        d.mkdir(parents=True, exist_ok=True)
        existing = _entries(source_id)
        n = _next_index(existing)
        payload = {"reco_id": reco_id, "path": path,
                   "label": label, "snapshot": snapshot}
        if mention is _MAINTENANT:
            mention = _instantane_mention(source_id, reco_id)
        if mention is not None:
            payload["mention"] = mention
        if oeuvre is not None:
            payload["oeuvre"] = oeuvre
        (d / f"{n:06d}__{reco_id}.json").write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        # Purge des plus anciennes au-delà de la profondeur max.
        for p in _entries(source_id)[:-_MAX_DEPTH]:
            try:
                p.unlink()
            except OSError:
                pass
    except OSError as exc:
        # L'annulation est un filet de sécurité best-effort : si on ne peut pas
        # empiler (disque plein, droits…), la décision s'applique quand même —
        # on ne casse PAS le flux de relecture pour un undo indisponible.
        log.warning("Undo: empilement %s impossible (%s)", reco_id, exc)


def _instantane_mention(source_id: str, reco_id: str) -> dict | None:
    """Avec `RECO_REQUALIF_SYNC=1`, la citation de la mention est photographiée
    aussi : la décision la requalifie, « ↩ Annuler » la rétablit. Sinon, rien."""
    import requalifier_mention
    if not requalifier_mention.actif():
        return None
    try:
        return requalifier_mention.instantane_mention(source_id, reco_id)
    except (OSError, ValueError) as exc:
        log.warning("Undo: mention de %s non photographiée (%s)", reco_id, exc)
        return None


#: Les entrées d'annulation qui ont pu revalider une carte écartée (décision, « Consolider »).
_REVALIDANTES = ("validate", "citation", "guest-work", "consolidate")


def _carte_a_ecrire(source_id: str, reco_id: str, path: Path, snapshot: dict, oeuvre: Any,
                    label: str | None = None) -> dict:
    """Avec `RECO_OEUVRE_RELECTURE=1`, une carte publiée ne revient pas en entier :
    ses champs d'œuvre restent ceux de son œuvre, sauf ce que la correction
    annulée a changé (`ecrire_oeuvre.carte_a_retablir`). Un brouillon, ou sans
    la variable : l'instantané tel quel.

    Le choix de rattachement (2b) reste celui de la carte courante : il n'a pas
    d'instantané, et annuler une décision ne le défait pas."""
    import ecrire_oeuvre
    from rattachement_choix import CHAMP, cle_de
    simple = not ecrire_oeuvre.actif() or ecrire_oeuvre.oeuvre_de(source_id, reco_id) is None
    try:
        courante = read_json(path) if path.exists() else {}
    except (OSError, ValueError):
        if simple:  # l'instantané suffit, comme avant 2b, choix compris
            return dict(snapshot)
        raise
    if simple:
        carte = dict(snapshot)
    else:
        avant = apres = None
        if isinstance(oeuvre, dict) and oeuvre.get("apres") is not None:
            avant, apres = oeuvre["avant"]["cartes"].get(reco_id), oeuvre["apres"]["cartes"].get(reco_id)
        carte = ecrire_oeuvre.carte_a_retablir(snapshot, courante, avant, apres)
    # Écartée de nouveau par l'annulation de ce qui l'a revalidée : elle n'est pas une copie,
    # elle reprend ses propres valeurs.
    if (str(label or "").removeprefix("edit:") in _REVALIDANTES and snapshot.get("status") == "discarded"
            and courante.get("status") != "discarded"):
        carte = dict(snapshot)
    import review_requalif  # annuler un « Pas une reco » la revalide : elle redevient une copie de sa fiche
    review_requalif.revalider(source_id, carte, courante.get("status") == "discarded")
    carte.pop(CHAMP, None)
    if CHAMP in courante:
        carte[CHAMP] = courante[CHAMP]
        # Posé depuis la correction, il vaut pour la carte rétablie ; un choix déjà périmé le reste.
        if isinstance(carte[CHAMP], dict) and carte[CHAMP].get("pour") == cle_de(courante):
            carte[CHAMP] = {**carte[CHAMP], "pour": cle_de(carte)}
    return carte


def has_undo(source_id: str) -> bool:
    return bool(_entries(source_id))


def dessus(source_id: str) -> dict | None:
    """Le libellé et la carte de la dernière entrée, ce que « ↩ Annuler » défera ; None sans entrée lisible."""
    ents = _entries(source_id)
    try:
        data = json.loads(ents[-1].read_text(encoding="utf-8")) if ents else None
    except (OSError, ValueError):
        return None
    return {"label": data.get("label"), "reco_id": data.get("reco_id")} if isinstance(data, dict) else None


def pop_and_restore(source_id: str) -> dict:
    """Dépile la dernière décision et restaure la reco sur disque.

    Retourne ``{"restored": bool, "reco_id": str, "guid": str}``.
    """
    ents = _entries(source_id)
    if not ents:
        return {"restored": False, "reco_id": "", "guid": ""}
    last = ents[-1]
    try:
        data = json.loads(last.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        log.warning("Undo: entrée illisible %s (%s), jetée", last.name, exc)
        try:
            last.unlink()
        except OSError:
            pass
        return {"restored": False, "reco_id": "", "guid": ""}
    reco_id = data.get("reco_id", "")
    snapshot = data.get("snapshot")
    path = data.get("path")
    guid = (snapshot or {}).get("episodeGuid", "")
    if snapshot is not None and path:
        try:
            # L'œuvre d'abord (fiche, puis cartes), puis la mention, comme toute
            # écriture chez le propriétaire (PR-MC-outils-2, PR-MC-sync). Seul ce
            # que la correction a changé est défait (de `avant` à `apres`).
            oeuvre = data.get("oeuvre")
            if isinstance(oeuvre, dict) and oeuvre.get("apres") is not None:
                import ecrire_oeuvre
                ecrire_oeuvre.retablir_oeuvre(oeuvre["avant"], oeuvre["apres"])
            if data.get("mention") is not None:
                import requalifier_mention
                requalifier_mention.retablir_mention(data["mention"])
            write_json_if_changed(Path(path), _carte_a_ecrire(source_id, reco_id, Path(path), snapshot, oeuvre,
                                                              data.get("label")))
        except (OSError, ValueError, RuntimeError) as exc:
            # L'instantané reste empilé : l'annulation peut se rejouer ; le motif se dit.
            log.warning("Undo: restauration %s échouée (%s)", reco_id, exc)
            return {"restored": False, "reco_id": reco_id, "guid": guid, "motif": str(exc)}
    try:
        last.unlink()
    except OSError:
        pass
    log.info("Undo: %s restaurée depuis l'instantané", reco_id)
    return {"restored": True, "reco_id": reco_id, "guid": guid}
