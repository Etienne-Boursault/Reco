"""Tests de `tools/review_bandeaux_v1.py` : la relecture juge les bandeaux de l'écran par la règle de `cartes_bandeaux`
(décisions d'Étienne du 1/12/2026, 14 h 38 et 14 h 47 : l'écran complète l'audio, en comparant des plages).

Les attendus sont écrits en dur, jamais recalculés par le code testé.

Mutations vues rouges (F6) : la liste qui montre aussi les fondus et les rappels ; la ligne des rappels retirée ;
le titre de la carte ou le texte du bandeau non échappé dans la ligne des rappels ; la liste qui oublie le bruit ;
la délégation à la copie retirée (états `sans`, `a-reprendre`, liste vide) ; le classement sans la transcription ;
la route qui accepte un bandeau fondu, puis un rappel, ou qui refuse le bruit ; le contrôle du rang après relecture
retiré ; le signal « Écran » qui sort aussi pour un titre égal, ou jamais pour un morceau commun ; l'interrupteur
ignoré par `titres_ecran`, puis (B3) par la page, par le signal et par la route, chacun dans les deux sens (toujours la V1, jamais la V1).

B3 (JUMELLE-B, 2/12/2026) : les cinq tests sautés de A3a jouent ; le dernier, qui voulait une page sans panneau interrupteur
coupé (la V1), est remplacé par ceux de « la page d'avant » : la V2 garde son panneau et sa route d'avant.
"""
from __future__ import annotations

import logging

import pytest

import cartes_bandeaux
import common
import lire_bandeaux
import review_bandeaux
import review_bandeaux_v1 as v1
import review_render_focus as rf
import review_render_page as rp
import review_signals as rsig
from _html_helpers import parse, text_of
from test_review_bandeaux import (
    GUID,
    ecrire,
    fichiers_recos,
    lignes,
    page,
    post,
    verifier_refus,
)
from test_review_server import _clear_review_server_caches, fake_source  # noqa: F401


@pytest.fixture
def depot(request, monkeypatch, tmp_path):
    """`fake_source`, un dossier `output` à part (le fichier des bandeaux s'écrit avec `ecrire`) et l'interrupteur mis."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return request.getfixturevalue("fake_source")


EP = {"youtubeUrl": "https://www.youtube.com/watch?v=abc"}
MORTEL = {"id": "c1", "title": "Mortel", "timestamp": "00:10:30", "status": "draft", "quote": "Une série"}
SOLO = {"id": "c2", "title": "Solo", "timestamp": "01:02:03", "status": "validated"}


def _b(debut: int, titre: str, acces: str = "AU CINÉMA") -> dict:
    return {"debut": debut, "fin": debut + 3, "titre": titre, "acces": acces}


# Mortel (fondu, 631 s), Fiascorama (libre), XX (bruit), SOLO (rappel : la carte « Solo » est à 3723 s).
LUS = [_b(631, "Mortel"), _b(1500, "Fiascorama"), _b(2000, "XX"), _b(5000, "SOLO", "DISPONIBLE SUR TV")]
FICHIER = {"v": 1, "etat": "lu", "bandeaux": LUS}


def _transcription(depot: str, *lignes: str) -> None:
    with common.transcript_path_for(depot, GUID).open("a", encoding="utf-8") as f:
        f.write("".join(f"{ligne}\n" for ligne in lignes))


# ===== Le panneau ============================================================
def test_la_liste_montre_les_libres_et_le_bruit_sans_les_fondus_ni_les_rappels(depot):
    ecrire(depot, FICHIER)
    rangs = lignes(page(depot))
    assert [text_of(r.select_one("b")) for r in rangs] == ["Fiascorama", "XX"]
    assert text_of(parse(page(depot)).select_one(".bandeaux-ecran h3")) == "Bandeaux lus à l'écran, sans carte (2)"
    assert [r.select_one("input[name=rang]")["value"] for r in rangs] == ["1", "2"]  # le rang du fichier


def test_la_ligne_des_rappels_donne_le_titre_le_minutage_l_acces_et_la_carte(depot):
    ecrire(depot, FICHIER)
    soupe = parse(page(depot))
    assert text_of(soupe.select_one(".bandeaux-rappels h3")) == "Rappels à l'écran (1)"
    [rappel] = soupe.select(".bandeaux-rappels li")
    assert text_of(rappel) == "▶ 01:23:20 SOLO DISPONIBLE SUR TV → « Solo »"
    assert "start=5000" in rappel.select_one("a.tc")["href"]
    assert rappel.select_one("form, button") is None  # sans bouton


def test_la_ligne_des_rappels_est_echappee(depot):
    mechant = '<script>alert("x")</script> Zorro'
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(3000, mechant, '<b>"x"')]})
    html = v1.render_panel(depot, GUID, EP, [{"id": "c9", "title": mechant, "timestamp": "00:01:00"}])
    assert "<script>" not in html and "<b>\"x\"" not in html
    assert html.count("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Zorro") == 2  # le bandeau, puis la carte
    assert "&lt;b&gt;&quot;x&quot;" in html


def test_sans_aucune_ligne_libre_la_ligne_des_rappels_reste_seule(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(5000, "SOLO")]})
    html = v1.render_panel(depot, GUID, EP, [SOLO])
    assert "bandeaux-ecran" not in html and "Rappels à l'écran (1)" in html


def test_tout_fondu_le_panneau_est_vide(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(631, "Mortel")]})
    assert v1.render_panel(depot, GUID, EP, [MORTEL]) == ""


@pytest.mark.parametrize("contenu", [
    None,
    {"v": 1, "etat": "sans", "raison": "minutages d'Acast"},
    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"},
    {"v": 1, "etat": "lu", "bandeaux": []},
    "{pas du json",
])
def test_les_autres_etats_sont_ceux_de_la_copie(depot, contenu):
    if contenu is not None:
        ecrire(depot, contenu)
    assert v1.render_panel(depot, GUID, EP, [MORTEL]) == review_bandeaux.render_panel(depot, GUID, EP, [MORTEL])


def test_les_lignes_de_la_transcription_rapprochent_la_phrase_de_la_carte(depot):
    """Le titre est redit à 650 s : la plage de la carte court jusqu'à 655 s, et le bandeau « MORTEL » de 680 s
    (25 s plus loin) se fond ; sans transcription, la plage est l'instant 630 s et il serait un rappel."""
    _transcription(depot, "[00:10:50] Mortel revient.", "[00:10:55] Fin.")
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(680, "MORTEL")]})
    assert v1.render_panel(depot, GUID, EP, [MORTEL]) == ""


def test_sans_transcription_le_journal_le_dit_et_la_plage_est_l_instant(caplog):
    with caplog.at_level(logging.INFO):
        c = v1.classement("nulle-part", "g-absent", [_b(680, "MORTEL")], [MORTEL])
    assert "Bandeaux de g-absent : transcription absente" in caplog.text
    assert [(s.sort, s.carte, s.plage) for s in c.sorts] == [("rappel", 0, "")]  # 50 s de l'instant 630 : plus de 30


# ===== La route ===============================================================
def _corps(rang: int) -> str:
    return f"guid=ep-001&rang={rang}&debut={LUS[rang]['debut']}"


def test_la_route_refuse_un_bandeau_fondu(depot):
    ecrire(depot, FICHIER)
    avant = fichiers_recos(depot)
    verifier_refus(depot, post(depot, _corps(0)), avant, "Ce bandeau a déjà une carte.")


def test_la_route_refuse_un_rappel_et_nomme_la_carte(depot):
    ecrire(depot, FICHIER)
    avant = fichiers_recos(depot)
    verifier_refus(depot, post(depot, _corps(3)), avant, "Ce bandeau est un rappel de « Solo ».")


@pytest.mark.parametrize("rang, titre", [(1, "Fiascorama"), (2, "XX")])
def test_la_route_accepte_un_libre_et_le_bruit(depot, rang, titre):
    ecrire(depot, FICHIER)
    avant = fichiers_recos(depot)
    h = post(depot, _corps(rang))
    assert h._status == 303 and "kind=info" in h._sent_headers["Location"]
    [nouvelle] = [common.read_json(common.recos_dir_for(depot) / n) for n in fichiers_recos(depot) - avant]
    assert nouvelle["title"] == titre and nouvelle["extractors"] == ["bandeau"]


def test_la_route_refuse_si_le_fichier_a_change_entre_les_deux_lectures(depot, monkeypatch):
    ecrire(depot, FICHIER)
    monkeypatch.setattr(lire_bandeaux, "bandeaux_lus", lambda *a: [])
    assert v1.champs_carte(depot, GUID, [MORTEL], "1", "1500") == (None, "Ce bandeau n'existe pas dans le fichier.")


def test_la_copie_garde_les_controles_du_rang_et_du_fichier(depot):
    ecrire(depot, FICHIER)
    assert v1.champs_carte(depot, GUID, [], "abc", "1500") == (None, "Rang de bandeau absent ou invalide.")
    assert v1.champs_carte(depot, GUID, [], "1", "1499")[1].startswith("Le bandeau de ce rang n'est plus celui")
    assert v1.champs_carte(depot, GUID, [], "1", "1500")[0]["title"] == "Fiascorama"


def test_le_createur_seul_ne_couvre_pas_un_bandeau_que_la_copie_aurait_apparie(depot):
    """Le bandeau « THOMAS VDB » est à 61 s de la carte « Fiascorama » de Thomas VDB : `bandeaux.apparier` (90 s, avec
    le créateur) le couvrirait ; la règle de la V1 ne rapproche jamais par le seul créateur, il reste libre et la route
    l'accepte (la copie est appelée avec une liste de cartes vide)."""
    carte = {"id": "c4", "title": "Fiascorama", "creator": "Thomas VDB", "timestamp": "00:09:30", "status": "draft"}
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(631, "THOMAS VDB")]})
    common.transcript_path_for(depot, GUID).write_text("[00:09:30] Bonjour.\n[00:09:35] Au revoir.\n", encoding="utf-8")
    champs, refus = v1.champs_carte(depot, GUID, [carte], "0", "631")
    assert refus == "" and champs["title"] == "THOMAS VDB"
    assert "Bandeaux lus à l'écran, sans carte (1)" in v1.render_panel(depot, GUID, EP, [carte])


def test_les_cartes_ecartees_comptent_pour_le_jugement(depot):
    """Créer puis écarter ne fait pas revenir la ligne, ni le bouton : la carte écartée fond encore son bandeau."""
    ecrire(depot, FICHIER)
    ecartee = {**MORTEL, "status": "discarded"}
    assert v1.champs_carte(depot, GUID, [ecartee], "0", "631") == (None, "Ce bandeau a déjà une carte.")


# ===== Le signal « Écran » ====================================================
DARK = {"id": "c3", "title": "Dark Matter", "timestamp": "00:20:00", "status": "draft"}


def test_le_signal_sort_pour_une_fusion_par_le_morceau_commun(depot):
    _transcription(depot, "[00:20:00] Dark Matter.")
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(1201, "RT DARKMATIER")]})
    assert rsig.titres_ecran(depot, GUID, [DARK]) == {"c3": _b(1201, "RT DARKMATIER")}


def test_pas_de_signal_pour_un_titre_egal_ni_pour_un_rappel(depot):
    _transcription(depot, "[00:20:00] Dark Matter.")
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [_b(1201, "DARK MATTER"), _b(9000, "DARK MATTER")]})
    assert rsig.titres_ecran(depot, GUID, [DARK]) == {}  # le premier est égal, le second un rappel


# ===== L'interrupteur coupé : la page d'avant (JUMELLE-B, B3) ================
# Les attendus sont ceux de la copie de la V2 d'avant B3 (`bandeaux.apparier`, fenêtre de 90 s, créateur compris),
# lus une fois sur la V2 d'avant et écrits en dur : coupé, rien de la règle de la V1 ne joue.
CREATEUR = {"id": "c4", "title": "Fiascorama", "creator": "Thomas VDB", "timestamp": "00:09:30", "status": "draft"}
BANDEAU_CREATEUR = _b(631, "THOMAS VDB")


@pytest.fixture
def coupe(depot, monkeypatch):
    monkeypatch.delenv("RECO_BANDEAUX")

    def interdit(nom):
        return lambda *a, **k: pytest.fail(f"{nom} (la V1) appelé interrupteur coupé")
    for module, nom in [(cartes_bandeaux, "classer"), (cartes_bandeaux, "lire_lignes"), (v1, "classement"),
                        (v1, "render_panel"), (v1, "champs_carte"), (rsig, "classement"), (rp, "_panneau_bandeaux")]:
        monkeypatch.setattr(module, nom, interdit(nom))
    return depot


def test_interrupteur_coupe_le_panneau_est_celui_d_avant(coupe):
    """Coupé, « SOLO » (à 5000 s, la carte « Solo » à 3723 s) est un bandeau libre avec son bouton, et il n'y a pas de
    ligne de rappels : la fenêtre de 90 s de la copie ne le rapproche pas, la règle de la V1 en fait un rappel."""
    ecrire(coupe, FICHIER)
    html = page(coupe)
    assert [text_of(r.select_one("b")) for r in lignes(html)] == ["Fiascorama", "XX", "SOLO"]
    assert "bandeaux-rappels" not in html
    _, episodes, groupes = rp._rr._load_groups(coupe)
    assert review_bandeaux.render_panel(coupe, GUID, episodes[GUID], groupes[GUID]) in html


def test_interrupteur_coupe_le_signal_est_celui_d_avant(coupe):
    """Coupé, le créateur seul rapproche le bandeau « THOMAS VDB » de la carte « Fiascorama » (61 s) : le signal sort ;
    mis, il ne sort pas (`test_le_createur_seul_ne_couvre_pas…`)."""
    ecrire(coupe, {"v": 1, "etat": "lu", "bandeaux": [BANDEAU_CREATEUR]})
    assert rsig.titres_ecran(coupe, GUID, [CREATEUR]) == {"c4": BANDEAU_CREATEUR}
    episode = {"guid": GUID, "sourceId": coupe, "title": "Ép", "audioDuration": 3600}
    rf.render_todo([GUID], {GUID: episode}, {GUID: [CREATEUR]}, [])  # l'accueil joue sans la règle de la V1


def test_interrupteur_coupe_la_route_est_celle_d_avant(coupe):
    """Coupé, un rappel (rang 3) n'est pas refusé : la copie ne regarde que sa fenêtre de 90 s, et la carte se crée."""
    ecrire(coupe, FICHIER)
    avant = fichiers_recos(coupe)
    h = post(coupe, _corps(3))
    assert h._status == 303 and "kind=info" in h._sent_headers["Location"]
    [nouvelle] = [common.read_json(common.recos_dir_for(coupe) / n) for n in fichiers_recos(coupe) - avant]
    assert nouvelle["title"] == "SOLO" and nouvelle["extractors"] == ["bandeau"]


def test_interrupteur_mis_le_createur_seul_ne_fait_pas_de_signal(depot):
    _transcription(depot, "[00:09:30] Bonjour.\n[00:09:35] Au revoir.")
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [BANDEAU_CREATEUR]})
    assert rsig.titres_ecran(depot, GUID, [CREATEUR]) == {}
