"""Le « test des écrivains » des champs d'œuvre (PR-MC-outils-2, 2a).

Sur le modèle de celui des champs de citation (`test_requalifier_mention.py`) :
tout fichier de `tools/` qui écrit un champ d'œuvre est classé, avec sa raison,
et la relecture passe par la commande `ecrire_oeuvre`.
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent / "tools"


# ===== le test des écrivains des champs d'œuvre ================================

#: Tout fichier de `tools/` qui écrit un champ d'œuvre d'un document (fiche ou
#: carte), et pourquoi il le peut. Un nouvel écrivain échoue ici tant qu'il
#: n'est pas classé. `relecture` : écrit par la commande avec la variable ;
#: `chaîne` : tourne dans la chaîne de la V2 sur des brouillons, et passera par
#: la commande en 2b ou 2c ; `fiche` : écrit la fiche elle-même.
ECRIVAINS_OEUVRE = {
    "ecrire_oeuvre.py": "fiche : la commande",
    "rattachement_choix.py": "fiche : prépare les valeurs que la commande écrit sur la fiche rattachée (champs_de_fiche, 2b)",
    "importer_publication_jugement.py": ("fiche : la récupération prépare les changements que la commande écrit "
                                         "(importer_publication._ecrire), et la fiche neuve d'une œuvre absente (DV-07v-3 A, PR-07v-6)"),
    "repository/serialization/item_codec.py": "fiche : sérialisation d'une œuvre",
    "review_edit.py": "relecture : « Corriger » et « Ré-enrichir », par review_requalif.ecrire_correction",
    "review_edit_sortie.py": ("relecture : la date de sortie saisie dans « Corriger » pose `year` sur la carte avec "
                              "`releaseDate` ; la fiche par la commande (R4a-T3, R4 B)"),
    "review_routes_edit.py": "relecture : « Consolider » un titre, par review_requalif.ecrire_oeuvre_de",
    "review_routes_table.py": "relecture : accepter un type, par review_requalif.ecrire_correction",
    "lien_retire.py": ("relecture et /bord : liens de la carte retirés (`retirer_lien`, BV-4b-1, T1), réunis sur "
                       "l'œuvre à la finalisation (2c) ; la fiche n'est jamais écrite"),
    "extract_recos.py": "chaîne : crée une carte neuve, en brouillon, sans fiche",
    "fusion_candidates.py": "chaîne : fond les candidates d'un épisode (types, créateur) avant l'écriture de la carte neuve (T1b)",
    "liens_avant_relecture.py": ("chaîne : chercher-liens, sur le brouillon ; avec RECO_LIENS_REGLES, l'écriture "
                                 "passe par liens_brouillon (2c-2b)"),
    "liens_brouillon.py": ("chaîne : les règles des liens sur le brouillon (R-L1, R-L2, R-L5, R-L6) et la purge "
                           "des rejets, derrière RECO_LIENS_REGLES (2c-2b)"),
    # Les passes gardent leurs libellés et leurs adresses brutes sur les cartes ; seule la réunion
    # écrit la fiche selon les règles, par la commande (C8, plan 2c-2 ; liens_reunion, 2c-3b).
    "apply_links.py": "chaîne : passe de liens de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "enrich_music.py": "chaîne : passe de liens de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "enrich_tmdb.py": "chaîne : passe de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "refresh_enrichment.py": "chaîne : passe de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "refresh_watch_provider_urls.py": "chaîne : passe de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "align_same_work_links.py": "chaîne : liens d'une même œuvre, finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "completer_visionnage.py": "chaîne : passe de la finalisation, sur la carte ; la fiche par la réunion des liens (2c-3b)",
    "reseaux_episode.py": "chaîne : publication sur les réseaux, copie de travail",
    "sorties_annoncees.py": ("chaîne : relance quotidienne d'une sortie annoncée, `externalIds` de la carte ; la fiche "
                             "par la commande `ecrire_oeuvre` (R4b)"),
}
#: Correctifs datés et outils lancés à la main sur le corpus de la V1, repris dans
#: `reco-v2` par cherry-pick : ils ne tournent jamais dans la chaîne de la V2.
CORRECTIFS_OEUVRE = frozenset({
    "aligner_bref.py", "aligner_recos_meme_oeuvre.py", "aligner_titres_item_reco.py", "aligner_types_item_reco.py",
    "appliquer_types_items.py", "apply_types.py", "corriger_attributions_erronees.py", "fill_guest_creators.py",
    "fix_creator_aliases.py", "fix_duplicate_links.py", "fix_floodcast_recos.py", "fix_items_homonymes.py",
    "fix_liens_instagram.py", "fix_liens_plateformes.py", "fix_liens_verifies.py", "fix_ordre_liens.py",
    "fix_reco_anomalies.py", "fix_tmdb_ids.py", "fix_tmdb_ids_faux.py", "fix_watchpage_coherent.py",
    "fusion_items_doublons.py", "fusionner_doublons_cures.py", "marquer_artistes_musicaux.py", "migrate_types.py",
    "nettoyer_type_autre.py", "normalize_youtube_channels.py", "propager_types_vers_recos.py", "reco_dedup_merge.py",
})
_CHAMP = r"""["'](?:title|creator|types|year|externalIds|customLinks|watchProviders|linkOverrides|links|aliases)["']"""
_ECRITURE = re.compile(rf"\[\s*{_CHAMP}\s*\]\s*=(?!=)|\.pop\(\s*{_CHAMP}|\bdel\s+[\w.]+\[\s*{_CHAMP}"
                       rf"|\.setdefault\(\s*{_CHAMP}")


def test_chaque_ecrivain_des_champs_d_oeuvre_est_classe():
    trouves = {p.relative_to(TOOLS).as_posix() for p in sorted(TOOLS.rglob("*.py"))
               if "cache" not in p.relative_to(TOOLS).parts[:1] and _ECRITURE.search(p.read_text(encoding="utf-8"))}
    assert trouves == set(ECRIVAINS_OEUVRE) | CORRECTIFS_OEUVRE


@pytest.mark.parametrize("nom, attendu", [
    ("review_requalif.py", "eo.ecrire_carte("),
    ("review_edit.py", "ecrire_correction("),
    ("review_routes_edit.py", "_requalif.ecrire_oeuvre_de("),
    ("review_routes_table.py", "_requalif.ecrire_correction("),
    ("review_edit.py", "ecrire_correction(path.parent.name, path, reco)"),
    ("importer_publication.py", "ecrire_oeuvre(iid, champs, source_id=src, depot=d.depot)"),
])
def test_la_relecture_passe_par_la_commande(nom, attendu):
    assert attendu in (TOOLS / nom).read_text(encoding="utf-8")


def test_g_la_reunion_des_liens_n_ecrit_la_fiche_que_par_la_commande():
    """Plan 2c-3, § 7.2, G : `liens_reunion.py` n'écrit aucun champ d'œuvre lui-même ; « ↩ Annuler », sorti
    dans `ecrire_oeuvre_annuler.py`, applique ses changements par `_appliquer` de la commande."""
    reunion = (TOOLS / "liens_reunion.py").read_text(encoding="utf-8")
    assert not _ECRITURE.search(reunion) and reunion.count("ecrire_oeuvre.ecrire_oeuvre(") == 2
    annuler = (TOOLS / "ecrire_oeuvre_annuler.py").read_text(encoding="utf-8")
    assert not _ECRITURE.search(annuler) and "_appliquer(" in annuler
