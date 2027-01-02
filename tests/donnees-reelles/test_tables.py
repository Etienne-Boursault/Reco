"""Les tables de décisions tenues par l'éditeur, contre les VRAIES données.

`tools/data` et `src/content` sortent de Git (PR sans données, tranche 6b) : ces
contrôles quittent la suite pour `npm run controle:donnees`.
"""
from __future__ import annotations

import json

import aligner_types_item_reco as ali
import creator_flags as cf
import fix_items_homonymes as fih
from _donnees_reelles import racine_reelle

RACINE = racine_reelle()


def test_la_vraie_liste_des_signalements_passe_la_regle() -> None:
    index, problemes = cf.lire_signalements(RACINE / "tools" / "data" / cf._FLAGS_PATH.name)
    assert problemes == []
    assert index


def test_la_table_des_types_alignes_est_valide() -> None:
    """Elle est lue telle quelle par la CLI : une faute de frappe dans un type
    ferait échouer le build Astro, pas ce script."""
    table = ali.charger_table(RACINE / "tools" / "data" / ali.CHEMIN_TABLE.name)
    assert len(table) > 40
    for ligne in table:
        assert ligne["titre"], ligne["id"]
        assert ligne["motif"], ligne["id"]


def test_chaque_titre_attendu_existe_dans_le_corpus() -> None:
    """Une garde qui ne mord jamais ne protège rien : elle rend l'entrée
    muette, et son silence ressemble à un succès.

    C'est arrivé le 2026-08-18 sur « La jeune fille et la mort » : le titre
    recopié était celui de la reco (en capitales) alors que la table vise
    l'item, qui l'écrit en minuscules.
    """
    reels = {}
    for chemin in (RACINE / "src" / "content" / "items").rglob("*.json"):
        try:
            doc = json.loads(chemin.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if doc.get("id"):
            reels[doc["id"]] = doc.get("title")
    assert len(reels) > 500, "corpus d'items introuvable"

    ecarts = [(iid, attendu, reels.get(iid))
              for iid, (attendu, *_) in fih.CORRECTIONS.items()
              if iid in reels and reels[iid] != attendu]
    assert not ecarts, (
        f"le titre attendu ne correspond pas à l'item : {ecarts} — "
        f"l'entrée ne s'appliquera jamais.")
