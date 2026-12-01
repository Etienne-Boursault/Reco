"""Le titre lu sur le bandeau de l'écran, quand il diffère de celui de la carte, est un signal « À vérifier »
(PR-BANDEAUX-V1, B6b ; même comportement que la V2).

Demande d'Étienne du 30/11/2026 : les bandeaux « complètent très bien l'extraction audio » ; une carte appariée à un
bandeau d'un autre titre (la carte dit « Pierre Hilleret », l'écran « Pierre Hillairet ») doit le lui montrer.

Dans la V1, fusionner met en service : le signal est sous `RECO_BANDEAUX=1`, comme la liste et le bouton. Interrupteur
coupé, aucun signal, même avec un fichier `lu`, et le classement n'est pas même calculé. Le signal suit les
fusions de `cartes_bandeaux` (décision du 1/12/2026, 14 h 38) : un titre différent, y compris une fusion par morceau commun
(`tests/test_review_bandeaux_v1.py`).

Pas de signal de confirmation : une carte dont le titre est celui de l'écran n'a rien à vérifier.

Mutations vues rouges (F6) : l'interrupteur ignoré par `titres_ecran` ; la comparaison de titres inversée (le signal
sort quand les titres sont égaux) ; le texte du bandeau non échappé dans `render_signals` ; l'appariement refait à
chaque carte au lieu d'une fois par page ; `ecrans` ignoré par `reco_signals`.
"""
from __future__ import annotations

import pytest

import cartes_bandeaux
import common
import review_render as rr
import review_render_focus as rf
import review_render_page as rp
import review_signals as rsig
from _html_helpers import parse
from test_review_bandeaux import GUID, ecrire
from test_review_server import (  # noqa: F401 — fixtures réutilisées
    _clear_review_server_caches,
    fake_source,
)

# « Mortel » (ubm-001, brouillon) est à 00:10:30 ; le bandeau est à 631 s, un peu différent.
ECRAN = {"debut": 631, "fin": 634, "titre": "Mortell", "acces": "DISPONIBLE SUR TV"}
MEME = {**ECRAN, "titre": "MORTEL"}
LU = {"v": 1, "etat": "lu", "bandeaux": [ECRAN]}
EP = {"guid": GUID, "sourceId": "demo-source", "audioDuration": 3600}
CARTE = {"id": "ubm-001", "title": "Mortel", "timestamp": "00:10:30", "status": "draft", "quote": "Une série"}


@pytest.fixture
def depot(request, monkeypatch, tmp_path):
    """`fake_source`, un dossier `output` à part (le fichier des bandeaux s'écrit avec `ecrire`) et l'interrupteur mis."""
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return request.getfixturevalue("fake_source")


def kinds(signaux) -> list[str]:
    return [s.kind for s in signaux]


# ===== L'appariement, une fois par page ======================================
def test_un_titre_different_donne_le_bandeau(depot):
    ecrire(depot, LU)
    assert rsig.titres_ecran(depot, GUID, [CARTE]) == {"ubm-001": ECRAN}


def test_le_meme_titre_ne_signale_rien(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [MEME]})
    assert rsig.titres_ecran(depot, GUID, [CARTE]) == {}


def test_createur_tiret_titre_est_le_meme_titre(depot):
    carte = {**CARTE, "title": "Jour de pluie", "creator": "Pierre Hillairet"}
    lu = {"v": 1, "etat": "lu", "bandeaux": [{**ECRAN, "titre": "PIERRE HILLAIRET - JOUR DE PLUIE"}]}
    ecrire(depot, lu)
    assert rsig.titres_ecran(depot, GUID, [carte]) == {}


def test_une_carte_sans_bandeau_apparie_n_a_rien(depot):
    ecrire(depot, {"v": 1, "etat": "lu", "bandeaux": [{**ECRAN, "debut": 3000, "fin": 3003, "titre": "Ailleurs"}]})
    assert rsig.titres_ecran(depot, GUID, [CARTE]) == {}


def test_sans_fichier_ou_hors_forme_rien(depot):
    assert rsig.titres_ecran(depot, GUID, [CARTE]) == {}
    for contenu in ({"v": 1, "etat": "sans", "raison": "x"},
                    {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "x"},
                    "pas du json", {"v": 2}):
        ecrire(depot, contenu)
        assert rsig.titres_ecran(depot, GUID, [CARTE]) == {}
    assert rsig.titres_ecran("", "", [CARTE]) == {}


# ===== L'interrupteur ========================================================
@pytest.mark.parametrize("valeur", [None, "", "0", "oui", "true", "2"])
def test_interrupteur_coupe_aucun_signal_meme_avec_un_fichier_lu(depot, monkeypatch, valeur):
    ecrire(depot, LU)
    if valeur is None:
        monkeypatch.delenv("RECO_BANDEAUX")
    else:
        monkeypatch.setenv("RECO_BANDEAUX", valeur)
    assert rsig.titres_ecran(depot, GUID, [CARTE]) == {}
    assert "verif-ecran" not in rp.render_episode(depot, GUID)
    assert "verif-ecran" not in rr._reco_card(CARTE, {**EP, "sourceId": depot}, [], depot, siblings=[CARTE])


def test_interrupteur_coupe_l_accueil_ne_compte_pas_le_signal(depot, monkeypatch):
    ecrire(depot, LU)
    monkeypatch.delenv("RECO_BANDEAUX")
    episode = {"guid": GUID, "sourceId": depot, "title": "Ép", "audioDuration": 3600}
    assert "à vérifier" not in rf.render_todo([GUID], {GUID: episode}, {GUID: [CARTE]}, [])


def test_interrupteur_coupe_l_appariement_n_est_pas_calcule(depot, monkeypatch):
    ecrire(depot, LU)
    monkeypatch.delenv("RECO_BANDEAUX")
    monkeypatch.setattr(cartes_bandeaux, "classer", lambda *a: pytest.fail("classement calculé interrupteur coupé"))
    rp.render_episode(depot, GUID)


# ===== Le signal =============================================================
def test_le_signal_dit_ce_que_l_ecran_affiche():
    [s] = rsig.reco_signals(CARTE, EP, [], ecrans={"ubm-001": ECRAN})
    assert s.kind == "ecran"
    assert s.message == "Écran : « Mortell » (bandeau à 00:10:31)."
    assert (s.fix_from, s.fix_to) == ("", "")


def test_sans_ecrans_les_signaux_sont_ceux_d_avant():
    avant = rsig.reco_signals(CARTE, EP, [])
    assert avant == rsig.reco_signals(CARTE, EP, [], ecrans=None) == rsig.reco_signals(CARTE, EP, [], ecrans={})
    assert "ecran" not in kinds(avant)
    # Un signal d'une autre carte ne déborde pas.
    assert rsig.reco_signals(CARTE, EP, [], ecrans={"autre": ECRAN}) == avant


def test_une_carte_ecartee_n_a_pas_de_signal():
    assert rsig.reco_signals({**CARTE, "status": "discarded"}, EP, [], ecrans={"ubm-001": ECRAN}) == []


def test_le_texte_du_bandeau_est_echappe():
    hostile = {**ECRAN, "titre": '<script>alert("x")</script> "Mortel"'}
    signaux = rsig.reco_signals(CARTE, EP, [], ecrans={"ubm-001": hostile})
    rendu = rsig.render_signals(signaux)
    assert "<script>" not in rendu
    assert "&lt;script&gt;" in rendu and "&quot;Mortel&quot;" in rendu
    assert 'class="verif-ecran"' in rendu and "<button" not in rendu


# ===== La page ===============================================================
def test_la_carte_montre_le_signal_et_compte_un_point_de_plus(depot):
    ecrire(depot, LU)
    soupe = parse(rr._reco_card(CARTE, {**EP, "sourceId": depot}, [], depot, siblings=[CARTE]))
    assert [li.get_text(" ", strip=True) for li in soupe.select("li.verif-ecran")] == [
        "Écran : « Mortell » (bandeau à 00:10:31)."]
    avant = rsig.reco_signals(CARTE, EP, [])
    assert soupe.select_one("li.row")["data-signals"] == str(len(avant) + 1)


def test_la_page_de_l_episode_signale_la_carte_appariee_et_une_seule(depot):
    ecrire(depot, LU)
    soupe = parse(rp.render_episode(depot, GUID))
    assert len(soupe.select("li.verif-ecran")) == 1
    assert "Mortell" in soupe.select_one("li.verif-ecran").get_text()
    ligne = soupe.select_one('li.row[data-reco-id="ubm-001"]')
    assert ligne.select_one("li.verif-ecran") is not None


def test_l_accueil_compte_le_signal_d_ecran_dans_a_verifier(depot):
    episode = {"guid": GUID, "sourceId": depot, "title": "Ép", "audioDuration": 3600}
    assert "à vérifier" not in rf.render_todo([GUID], {GUID: episode}, {GUID: [CARTE]}, [])
    ecrire(depot, LU)
    assert "1 à vérifier" in rf.render_todo([GUID], {GUID: episode}, {GUID: [CARTE]}, [])


def test_la_page_sans_fichier_n_a_aucun_signal_d_ecran(depot):
    assert "verif-ecran" not in rp.render_episode(depot, GUID)


def test_l_appariement_se_calcule_une_fois_par_page(depot, monkeypatch):
    ecrire(depot, LU)
    appels = []
    vrai = cartes_bandeaux.classer
    monkeypatch.setattr(cartes_bandeaux, "classer", lambda *a: appels.append(1) or vrai(*a))
    rp.render_episode(depot, GUID)
    # Une fois pour la liste de B6a, une fois pour les signaux : pas une fois par carte (quatre cartes).
    assert len(appels) == 2


def test_l_entree_de_liste_compte_le_signal_d_ecran():
    # La pastille « ! » de la liste de gauche vient de ce compte.
    sans = rf.reco_entry(CARTE, EP, [], None)["signals"]
    assert rf.reco_entry(CARTE, EP, [], None, {"ubm-001": ECRAN})["signals"] == sans + 1
