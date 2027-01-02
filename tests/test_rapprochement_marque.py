"""La marque du rapprochement des bandeaux et la règle de ce qui est dû : fichier par épisode, état de chaque bandeau vu,
horloge injectée. Aucun appel du modèle ; le dépôt est un dossier temporaire."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import common
import nouvelle_reco  # `relu` y vit dans la V2 (R-3)
import rapprochement_bandeaux as rap
import traiter_nouveaux_episodes as tne

SOURCE = "demo-source"
GUID = "yt-A b"  # le nom du fichier passe par `slugify`
MAINTENANT = datetime(2026, 12, 2, 10, 0, tzinfo=UTC)
SHA_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
BANDEAU = {"debut": 889, "fin": 891, "titre": "DOCTEUR FOLAMOUR 7", "acces": "VOD"}
AUTRE = {"debut": 898, "fin": 900, "titre": "RUMOURS", "acces": "VOD"}


@pytest.fixture
def depot(tmp_path, monkeypatch):
    for nom, sous in (("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    _transcription("abc")
    return tmp_path


def _transcription(texte):
    chemin = common.transcript_path_for(SOURCE, GUID)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(texte, encoding="utf-8")


def _il_y_a(minutes):
    return (MAINTENANT - timedelta(minutes=minutes)).isoformat()


def _marque_avec(**entrees):
    return rap.Marque(SHA_ABC, entrees)


def _entree(etat, essais=0, dernier=""):
    return {"etat": etat, "essais": essais, "dernier": dernier, "cause": "", "carte": None, "reco": None}


# ===== le chemin, la clé, l'empreinte ==========================================
def test_la_marque_d_un_episode_est_un_fichier_nomme_par_slugify(depot):
    assert rap.chemin(SOURCE, GUID) == depot / "output" / "rapprochement" / SOURCE / "yt-a-b.json"


def test_la_cle_d_un_bandeau_est_son_debut_sa_fin_son_titre_et_son_acces():
    assert rap.cle(BANDEAU) == '[889, 891, "DOCTEUR FOLAMOUR 7", "VOD"]'
    assert rap.cle({**BANDEAU, "acces": "AU CINEMA"}) != rap.cle(BANDEAU)
    assert rap.cle({**BANDEAU, "fin": 892}) != rap.cle(BANDEAU)


def test_l_empreinte_est_celle_des_octets_de_la_transcription(depot):
    assert rap.empreinte_transcription(SOURCE, GUID) == SHA_ABC


# ===== l'inscription ===========================================================
def test_inscrire_cree_la_marque_vide_avec_l_empreinte(depot):
    assert not rap.inscrit(SOURCE, GUID)
    rap.inscrire(SOURCE, GUID)
    assert rap.inscrit(SOURCE, GUID)
    assert json.loads(rap.chemin(SOURCE, GUID).read_text(encoding="utf-8")) == {
        "bandeaux": {}, "transcription": SHA_ABC, "v": 1}


def test_inscrire_ne_vide_jamais_une_marque_qui_existe(depot):
    marque = _marque_avec(**{rap.cle(BANDEAU): _entree("creee", 1, _il_y_a(5))})
    rap.ecrire(SOURCE, GUID, marque)
    avant = rap.chemin(SOURCE, GUID).read_bytes()
    _transcription("autre texte")  # même une transcription changée : l'inscription n'y touche pas
    rap.inscrire(SOURCE, GUID)
    assert rap.chemin(SOURCE, GUID).read_bytes() == avant


def test_inscrire_laisse_une_marque_illisible_ou_a_mettre_de_cote(depot):
    chemin = rap.chemin(SOURCE, GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text("{pas du json", encoding="utf-8")
    rap.inscrire(SOURCE, GUID)
    assert chemin.read_text(encoding="utf-8") == "{pas du json"
    assert rap.inscrit(SOURCE, GUID)


def test_inscrire_sans_transcription_leve_et_n_ecrit_rien(depot):
    common.transcript_path_for(SOURCE, GUID).unlink()
    with pytest.raises(OSError):
        rap.inscrire(SOURCE, GUID)
    assert not rap.inscrit(SOURCE, GUID)


# ===== la lecture ==============================================================
def test_lire_une_marque_absente_rend_une_marque_vide_a_ne_pas_ecarter(depot):
    marque = rap.lire(SOURCE, GUID)
    assert (marque.empreinte, marque.entrees, marque.ecarter) == (SHA_ABC, {}, False)


def test_lire_rend_ce_qui_a_ete_ecrit(depot):
    ecrite = _marque_avec(**{rap.cle(BANDEAU): {**_entree("echec", 2, _il_y_a(90)), "cause": "panne"}})
    rap.ecrire(SOURCE, GUID, ecrite)
    assert rap.lire(SOURCE, GUID) == ecrite


def test_une_transcription_changee_remet_la_marque_a_zero_en_memoire(depot):
    rap.ecrire(SOURCE, GUID, _marque_avec(**{rap.cle(BANDEAU): _entree("creee", 1, _il_y_a(5))}))
    _transcription("abcd")
    marque = rap.lire(SOURCE, GUID)
    assert marque.entrees == {}
    assert marque.empreinte == "88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589"
    assert marque.ecarter is False


@pytest.mark.parametrize("texte", [
    "{pas du json",
    json.dumps({"v": 2, "transcription": SHA_ABC, "bandeaux": {}}),
    json.dumps({"v": 1, "transcription": SHA_ABC, "bandeaux": {"k": {"etat": "inconnu", "essais": 0}}}),
    json.dumps({"v": 1, "transcription": SHA_ABC, "bandeaux": {"k": {"etat": "echec", "essais": "deux"}}}),
    json.dumps([1, 2]),
])
def test_une_marque_illisible_ou_hors_forme_se_met_de_cote_sans_rien_ecrire(depot, texte):
    chemin = rap.chemin(SOURCE, GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text(texte, encoding="utf-8")
    marque = rap.lire(SOURCE, GUID)
    assert (marque.entrees, marque.ecarter) == ({}, True)
    assert chemin.read_text(encoding="utf-8") == texte  # la lecture n'écrit pas : la sonde s'en sert aussi


def test_une_marque_illisible_deja_mise_de_cote_n_est_jamais_remise_a_zero(depot):
    chemin = rap.chemin(SOURCE, GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text("{pas du json", encoding="utf-8")
    chemin.with_name(chemin.name + ".abimee").write_text("la première", encoding="utf-8")
    with pytest.raises(rap.MarqueAbimee):
        rap.lire(SOURCE, GUID)
    with pytest.raises(rap.MarqueAbimee):
        rap.ecarter(SOURCE, GUID)
    assert chemin.read_text(encoding="utf-8") == "{pas du json"
    assert chemin.with_name(chemin.name + ".abimee").read_text(encoding="utf-8") == "la première"


def test_une_marque_inaccessible_remonte_l_erreur_d_acces(depot, monkeypatch):
    rap.inscrire(SOURCE, GUID)

    def refuse(_chemin):
        raise PermissionError("refusé")
    monkeypatch.setattr(common, "read_json", refuse)
    with pytest.raises(OSError, match="refusé"):
        rap.lire(SOURCE, GUID)


def test_une_transcription_illisible_remonte_l_erreur_d_acces(depot):
    common.transcript_path_for(SOURCE, GUID).unlink()
    with pytest.raises(OSError):
        rap.lire(SOURCE, GUID)


# ===== la mise de côté =========================================================
def test_ecarter_garde_la_marque_abimee_et_repart_vide_et_inscrit(depot):
    chemin = rap.chemin(SOURCE, GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text("{pas du json", encoding="utf-8")
    rap.ecarter(SOURCE, GUID)
    assert chemin.with_name(chemin.name + ".abimee").read_text(encoding="utf-8") == "{pas du json"
    assert rap.lire(SOURCE, GUID) == rap.Marque(SHA_ABC, {}, False)
    assert rap.inscrit(SOURCE, GUID)


def test_ecarter_dont_l_ecriture_echoue_remet_la_marque_en_place(depot, monkeypatch):
    chemin = rap.chemin(SOURCE, GUID)
    chemin.parent.mkdir(parents=True)
    chemin.write_text("{pas du json", encoding="utf-8")

    def refuse(*_a, **_k):
        raise OSError("disque plein")
    monkeypatch.setattr(common, "write_json_if_changed", refuse)
    with pytest.raises(OSError, match="disque plein"):
        rap.ecarter(SOURCE, GUID)
    assert chemin.read_text(encoding="utf-8") == "{pas du json"
    assert not chemin.with_name(chemin.name + ".abimee").exists()


# ===== noter =====================================================================
def test_noter_ecrit_l_etat_d_un_bandeau_sous_sa_cle(depot):
    marque = rap.lire(SOURCE, GUID)
    reco = {"title": "Docteur Folamour"}
    rap.noter(marque, BANDEAU, "a-creer", essais=2, maintenant=MAINTENANT, cause="panne", carte="ds-1", reco=reco)
    assert marque.entrees == {'[889, 891, "DOCTEUR FOLAMOUR 7", "VOD"]': {
        "etat": "a-creer", "essais": 2, "dernier": "2026-12-02T10:00:00+00:00", "cause": "panne",
        "carte": "ds-1", "reco": reco}}


# ===== ce qui est dû ===========================================================
def _rangs(etat, essais, minutes, lus=(BANDEAU,)):
    d = rap.dus(list(lus), _marque_avec(**{rap.cle(lus[0]): _entree(etat, essais, _il_y_a(minutes))}), MAINTENANT)
    return {nom: getattr(d, nom) for nom in ("a_voir", "a_creer", "a_abandonner", "attendre", "vus")}


def _seul(nom):
    return {n: [0] if n == nom else [] for n in ("a_voir", "a_creer", "a_abandonner", "attendre", "vus")}


@pytest.mark.parametrize(("etat", "essais", "minutes", "attendu"), [
    # un essai en échec ou resté en cours : dû au bout d'1 h, à attendre avant, abandonné au troisième
    ("echec", 1, 10, "attendre"),
    ("echec", 1, 59, "attendre"),
    ("echec", 1, 60, "a_voir"),
    ("echec", 2, 61, "a_voir"),
    ("en-cours", 1, 10, "attendre"),
    ("en-cours", 2, 120, "a_voir"),
    ("echec", 3, 1, "a_abandonner"),
    ("en-cours", 3, 1, "a_abandonner"),
    ("en-cours", 3, 600, "a_abandonner"),
    # une création ratée : refaite seule au bout d'1 h, jamais un nouvel appel
    ("a-creer", 1, 30, "attendre"),
    ("a-creer", 1, 60, "a_creer"),
    ("a-creer", 2, 600, "a_creer"),
    ("a-creer", 3, 600, "a_abandonner"),
    # ce qui est vu pour toujours
    *[(e, 1, 600, "vus") for e in ("couvert", "promo", "sans_transcription", "vide", "refusees", "couverte", "creee",
                                   "abandon")],
])
def test_ce_qui_est_du_selon_l_etat_les_essais_et_l_heure(etat, essais, minutes, attendu):
    assert _rangs(etat, essais, minutes) == _seul(attendu)


def test_un_bandeau_jamais_vu_est_a_voir_et_le_reste_est_range_par_rang():
    c = {"debut": 1000, "fin": 1002, "titre": "TENET", "acces": "VOD"}
    d = rap.dus([BANDEAU, AUTRE, c], _marque_avec(**{rap.cle(AUTRE): _entree("creee", 1, _il_y_a(600))}), MAINTENANT)
    assert (d.a_voir, d.vus) == ([0, 2], [1])


@pytest.mark.parametrize("dernier", ["", "pas une date", None, 12, "2026-12-02T09:59:00", "2026-12-02T11:00:00+00:00"])
def test_une_heure_illisible_sans_fuseau_ou_dans_le_futur_compte_comme_echue(dernier):
    d = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree("echec", 1, dernier)}), MAINTENANT)
    assert d.a_voir == [0]


def test_le_nombre_d_essais_borne_meme_une_heure_illisible():
    d = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree("echec", 3, "pas une date")}), MAINTENANT)
    assert (d.a_voir, d.a_abandonner) == ([], [0])


def test_un_bandeau_a_attendre_ou_deja_vu_n_est_pas_du_travail():
    attendre = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree("echec", 1, _il_y_a(10))}), MAINTENANT)
    vu = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree("couvert", 1, _il_y_a(10))}), MAINTENANT)
    sans = rap.dus([], _marque_avec(), MAINTENANT)
    assert [attendre.travail(), vu.travail(), sans.travail()] == [False, False, False]


@pytest.mark.parametrize("etat", ["echec", "a-creer", "en-cours"])
def test_un_bandeau_du_ou_a_abandonner_est_du_travail(etat):
    echu = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree(etat, 1, _il_y_a(120))}), MAINTENANT)
    abandon = rap.dus([BANDEAU], _marque_avec(**{rap.cle(BANDEAU): _entree(etat, 3, _il_y_a(120))}), MAINTENANT)
    neuf = rap.dus([BANDEAU], _marque_avec(), MAINTENANT)
    assert [echu.travail(), abandon.travail(), neuf.travail()] == [True, True, True]


# ===== la règle « relu » ===========================================================
@pytest.mark.parametrize("recos", [
    [],
    [{"status": "draft"}],
    [{}],
    [{"status": "auto"}],
    [{"status": "auto"}, {"status": "draft"}],
    [{"status": "auto"}, {"status": "discarded"}],
    [{"status": "discarded"}],
    [{"status": "auto"}, {}],
])
def test_relu_rend_ce_que_rend_la_regle_de_finalisation(recos, monkeypatch):
    episode = (Path("yt-1.json"), {"guid": "yt-1"})
    monkeypatch.setattr(tne, "_youtube_episodes", lambda _source: [episode])
    monkeypatch.setattr(tne, "_recos_de", lambda _source, _guid: recos)
    assert nouvelle_reco.relu(recos) is bool(tne.a_finaliser(SOURCE, {"finalized": []}))


def test_relu_en_dur():
    assert nouvelle_reco.relu([{"status": "auto"}, {"status": "discarded"}]) is True
    assert nouvelle_reco.relu([{"status": "auto"}, {}]) is False  # sans statut : brouillon
    assert nouvelle_reco.relu([]) is False
