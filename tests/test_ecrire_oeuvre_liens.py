"""`links`, un champ de la fiche seule, et « ↩ Annuler » sorti dans son module (plan 2c-3, § 6.2 et § 7.2, 2c-3b).

C6 (plan 2c, 12/11 ; 2c-3b, 14/11) : la réunion des liens écrit `links` de la
fiche en valeur, par la commande ; il n'est jamais recopié sur les cartes, ni
photographié par « ↩ Annuler », ni produit par la relecture. I3 et le point 1
du § 14 : « ↩ Annuler » vit dans `ecrire_oeuvre_annuler.py`, qui n'importe
`ecrire_oeuvre` que dans ses fonctions ; `ecrire_oeuvre` le réexporte.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

import ecrire_oeuvre as eo
import ecrire_oeuvre_annuler as eoa
from requalifier_mention import ABSENT, VerrouAbsent
from review_lock import acquire_pipeline_lock

SOURCE = "demo-source"
RACINE = Path(__file__).resolve().parents[1]
DZ = {"label": "Deezer", "url": "https://www.deezer.com/album/1", "kind": "streaming"}
TMDB = {"label": "TMDB", "url": "https://www.themoviedb.org/movie/31011-mr-nobody", "kind": "info"}


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common
    contenu = tmp_path
    for nom, sub in (("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"), ("RECOS_DIR", "recos")):
        monkeypatch.setattr(common, nom, tmp_path / sub)
    monkeypatch.setattr(common, "CONTENT_DIR", tmp_path)
    for sub in ("items", "mentions", "recos"):
        (contenu / sub / SOURCE).mkdir(parents=True)
    _ecrire(contenu / "items" / SOURCE / "abc12345.json", {
        "id": "abc12345", "schemaVersion": 1, "title": "Mr. Nobody", "types": ["film"], "externalIds": {"tmdb": 31011}})
    for rid in ("ubm-1", "ubm-2"):
        _ecrire(contenu / "mentions" / SOURCE / f"{rid}.json", {
            "id": rid, "itemId": "abc12345", "kind": "reco", "status": "validated", "schemaVersion": 1,
            "sourceRef": {"episodeGuid": "g1", "sourceId": SOURCE}})
        _ecrire(contenu / "recos" / SOURCE / f"{rid}.json", {
            "id": rid, "title": "Mr. Nobody", "types": ["film"], "status": "validated", "episodeGuid": "g1",
            "sourceId": SOURCE, "links": [DZ], "externalIds": {"tmdb": "31011"}})
    return contenu


def _ecrire(p: Path, doc: dict) -> None:
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def _fiche(corpus: Path) -> dict:
    return _lire(corpus / "items" / SOURCE / "abc12345.json")


def _cartes(corpus: Path) -> list[bytes]:
    return [p.read_bytes() for p in sorted((corpus / "recos" / SOURCE).glob("*.json"))]


def test_c6_links_s_ecrit_sur_la_fiche_et_jamais_sur_les_cartes(corpus):
    cartes = _cartes(corpus)
    with acquire_pipeline_lock():
        e = eo.ecrire_oeuvre("abc12345", {"links": [DZ, TMDB]}, source_id=SOURCE)
    assert _fiche(corpus)["links"] == [DZ, TMDB]
    assert e.fiche_ecrite and e.cartes_ecrites == () and _cartes(corpus) == cartes
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"links": ABSENT}, source_id=SOURCE)
    assert "links" not in _fiche(corpus)


def test_c6_la_commande_exige_le_verrou_hors_simulation(corpus):
    with pytest.raises(VerrouAbsent):
        eo.ecrire_oeuvre("abc12345", {"links": [DZ]}, source_id=SOURCE)
    assert eo.ecrire_oeuvre("abc12345", {"links": [DZ]}, source_id=SOURCE, simuler=True).fiche_ecrite
    assert "links" not in _fiche(corpus)


def test_c6_un_lien_que_le_schema_refuserait_fait_lever_valueerror(corpus):
    with pytest.raises(ValueError, match="logoUrl invalide"):
        eo.ecrire_oeuvre("abc12345", {"links": [{**DZ, "logoUrl": "logo.png"}]}, source_id=SOURCE, simuler=True)


def test_c6_la_relecture_ne_produit_jamais_links_et_tmdb_ne_le_lit_pas(corpus):
    assert "links" not in eo.CHAMPS
    assert eo.champs_corriges({"links": [DZ]}, {"links": []}) == {}
    fiche = {"externalIds": {"tmdb": 31011}, "links": [TMDB]}
    eo._suivre_tmdb(fiche, {"externalIds.tmdb": "42"})
    assert fiche["links"] == [TMDB]  # la page TMDB de l'ancien numéro reste dans links


def test_c6_annuler_ne_photographie_ni_ne_touche_links(corpus):
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"links": [DZ]}, source_id=SOURCE)
        avant = eo.instantane_de_carte(SOURCE, "ubm-1")
        eo.ecrire_oeuvre("abc12345", {"title": "Mr Nobody"}, source_id=SOURCE)
        apres = eo.instantane_de_carte(SOURCE, "ubm-1")
        eo.ecrire_oeuvre("abc12345", {"links": [TMDB]}, source_id=SOURCE)
        assert "links" not in avant["fiche"] and "links" not in apres["fiche"]
        eo.retablir_oeuvre(avant, apres)
    assert _fiche(corpus)["title"] == "Mr. Nobody" and _fiche(corpus)["links"] == [TMDB]


def test_i3_annuler_vit_dans_son_module_et_ecrire_oeuvre_le_reexporte():
    assert eo.retablir_oeuvre is eoa.retablir_oeuvre and eo.carte_a_retablir is eoa.carte_a_retablir
    assert {"retablir_oeuvre", "carte_a_retablir"} <= set(eo.__all__)


def test_i3_le_module_d_annulation_s_importe_en_premier_sans_import_circulaire():
    """Point 1 du § 14 du plan : un processus neuf qui importe `ecrire_oeuvre_annuler` d'abord."""
    script = ("import ecrire_oeuvre_annuler as a, ecrire_oeuvre as e; "
              "assert e.retablir_oeuvre is a.retablir_oeuvre and e.carte_a_retablir is a.carte_a_retablir; print('ok')")
    env = {**os.environ, "PYTHONPATH": str(RACINE / "tools")}
    fait = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, cwd=RACINE, env=env,
                          check=False)
    assert fait.returncode == 0 and fait.stdout.strip() == "ok", fait.stderr


V = "2026-11-20T10:00:00.000Z"
CHAINE = {"label": "YouTube — chaîne", "url": "https://www.youtube.com/channel/UCbref"}
POIGNEE = {**CHAINE, "url": "https://www.youtube.com/@Bref"}


def _avec_chaine(corpus: Path, liens: list) -> None:
    """La fiche porte la chaîne `UCbref` et ces liens ; la carte `ubm-1` porte la `@poignée` de la chaîne."""
    _ecrire(corpus / "items" / SOURCE / "abc12345.json",
            {**_fiche(corpus), "externalIds": {"tmdb": 31011, "youtubeChannelId": "UCbref"}, "links": liens})
    p = corpus / "recos" / SOURCE / "ubm-1.json"
    _ecrire(p, {**_lire(p), "links": [POIGNEE]})


def test_imp_t12_links_ecrit_en_valeur_garde_l_etat_de_la_fiche_dans_le_contexte_de_l_oeuvre(corpus):
    """E7 (PRIMP-D6, A5b, 24/11/2026) : la chaîne de la fiche et la `@poignée` de sa carte sont un même lien par le
    contexte de l'œuvre ; chaque lien gardé garde son état, un lien neuf n'en a pas, même s'il en apporte un."""
    _avec_chaine(corpus, [{**CHAINE, "etat": "ok", "verifieLe": V}, {**DZ, "etat": "mort", "verifieLe": V}])
    with acquire_pipeline_lock():
        eo.ecrire_oeuvre("abc12345", {"links": [POIGNEE, DZ, {**TMDB, "etat": "ok", "verifieLe": V}]}, source_id=SOURCE)
    assert _fiche(corpus)["links"] == [{**POIGNEE, "etat": "ok", "verifieLe": V}, {**DZ, "etat": "mort", "verifieLe": V}, TMDB]


def test_imp_t12_un_etat_de_la_fiche_hors_forme_fait_lever_valueerror_sans_rien_ecrire(corpus):
    """E7 : l'état reporté est contrôlé comme les liens reçus (D21), avant toute écriture."""
    _avec_chaine(corpus, [{**DZ, "etat": "bon"}])
    avant = _cartes(corpus), (corpus / "items" / SOURCE / "abc12345.json").read_bytes()
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="etat"):
        eo.ecrire_oeuvre("abc12345", {"links": [DZ, TMDB]}, source_id=SOURCE)
    assert (_cartes(corpus), (corpus / "items" / SOURCE / "abc12345.json").read_bytes()) == avant


# I3 (`ecrire_oeuvre.py` sous 500 lignes) est gardé par `tests/test_longueur_fichiers.py`, pour tout le dépôt (M4).
