"""Les VRAIES sources : le schéma Python les lit, et la première est complète.

Sorties de Git avec `src/content` (PR sans données, tranche 6b) ; la suite joue
les mêmes règles sur la source d'exemple (`test_config_cross_stack.py`,
`test_config_integration.py`).
"""
from __future__ import annotations

from tools.config.registry import SourceRegistry

import voix
from _donnees_reelles import contenu_reel
from test_config_cross_stack import fichiers_des_sources, verifier_source

SOURCES = contenu_reel() / "sources"


def test_chaque_source_reelle_se_charge_sans_champ_inconnu(caplog) -> None:
    chemins = fichiers_des_sources(SOURCES)
    assert "un-bon-moment" in [p.stem for p in chemins]
    for chemin in chemins:
        caplog.clear()
        verifier_source(chemin, caplog)


def test_la_source_d_origine_est_complete_et_porte_les_animateurs_reconnus_a_la_voix() -> None:
    cfg = SourceRegistry(sources_dir=SOURCES).get_source("un-bon-moment")
    assert cfg.title == "Un Bon Moment"
    assert cfg.reco_prefix == "ubm"
    assert "Kyan Khojandi" in cfg.hosts
    assert cfg.rss_url is not None
    assert cfg.youtube_channel_url is not None
    assert set(voix.ANIMATEURS) <= set(cfg.hosts)
