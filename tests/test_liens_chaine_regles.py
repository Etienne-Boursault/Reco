"""`RECO_LIENS_REGLES` dans la chaîne : la sonde (D12), la finalisation (D13), une lecture par
étape (A bis, D8, P4), `chercher` sans la variable sur un fichier illisible (D3), et la purge (F).

Plan 2c-2, § 3 et § 7.7. D12 et D13 valent avec ou sans la variable : ce sont
les deux exceptions, sur des chemins d'erreur, à « sans la variable, rien ne
change ».
"""
from __future__ import annotations

import contextlib
import json
import logging
import sys
from types import SimpleNamespace

import pytest

import common
import liens_avant_relecture as lar
import traiter_nouveaux_episodes as tne

SOURCE = "demo"
GUID = "yt-1"
APPLE = "https://music.apple.com/fr/album/x/3"


@pytest.fixture
def corpus(tmp_path, monkeypatch, contenu, role_pipeline):  # I4 (2c-3b) : la réunion lit le corpus et exige le rôle
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE / f"{GUID}.json").write_text(
        json.dumps({"sourceId": SOURCE, "guid": GUID, "title": "Un"}), encoding="utf-8")
    return tmp_path / "recos" / SOURCE


def _reco(dossier, rid, status="draft", **champs):
    doc = {"id": rid, "episodeGuid": GUID, "sourceId": SOURCE, "title": f"Titre {rid}", "status": status,
           "links": [], **champs}
    path = dossier / f"{rid}.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def _lire(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _cli(etape):
    return tne.main([etape, "--source", SOURCE, "--notify", "none"])


def _compter_actif(monkeypatch, lever=None):
    appels = []
    vraie = lar.actif

    def compte(environ=None):
        appels.append(1)
        if lever is not None:
            raise lever
        return vraie(environ)

    monkeypatch.setattr(lar, "actif", compte)
    return appels


# --- D3 et D8 ------------------------------------------------------------------------------

def test_d3_sans_la_variable_chercher_leve_sur_un_fichier_illisible(corpus):
    _reco(corpus, "r-1")
    (corpus / "casse.json").write_text("{pas du json", encoding="utf-8")
    state = {"extracted": [GUID]}
    with pytest.raises(ValueError):
        lar.chercher(SOURCE, lambda _m: None, state, passes=[])
    assert state == {"extracted": [GUID], lar.ETAT: []}


def test_d8_une_erreur_de_tools_env_fait_lever_chercher(corpus, monkeypatch):
    monkeypatch.setattr(common, "ENV_OUTILS", corpus.parent / "outils.env")
    (corpus.parent / "outils.env").write_bytes(b"RECO_LIENS_REGLES=\xff\n")
    state = {"extracted": [GUID]}
    with pytest.raises(ValueError):
        lar.chercher(SOURCE, lambda _m: None, state, passes=[])
    assert state == {"extracted": [GUID]}


# --- D12 : la sonde ------------------------------------------------------------------------

def test_d12_une_sonde_qui_leve_repond_qu_il_y_a_du_travail(corpus, monkeypatch, caplog):
    _reco(corpus, "r-1")
    (corpus / "casse.json").write_text("{pas du json", encoding="utf-8")
    common.write_json_if_changed(tne.state_path(SOURCE), {"extracted": [GUID]})
    with caplog.at_level(logging.ERROR):
        assert _cli("a-chercher-liens") == 0  # sans la variable : le fichier illisible fait lever
    assert "sonde a-chercher-liens en panne" in caplog.text
    caplog.clear()
    monkeypatch.setenv(lar.VARIABLE, "1")
    _compter_actif(monkeypatch, lever=OSError("tools/.env illisible"))
    with caplog.at_level(logging.ERROR):
        assert _cli("a-chercher-liens") == 0  # avec la variable : la lecture de tools/.env lève
    assert "tools/.env illisible" in caplog.text


def test_d12_une_sonde_sans_panne_garde_ses_codes(corpus):
    assert _cli("a-chercher-liens") == 1
    _reco(corpus, "r-1")
    common.write_json_if_changed(tne.state_path(SOURCE), {"extracted": [GUID]})
    assert _cli("a-chercher-liens") == 0
    assert tne.SONDES["a-chercher-liens"][1](SOURCE, {"extracted": [GUID]}) == lar.a_chercher(
        SOURCE, {"extracted": [GUID]})


def test_e4_avec_la_variable_un_tour_sans_episode_a_chercher_ne_lit_aucune_carte(corpus, monkeypatch):
    """Ménage de 2c-2b (E4) : la sonde ne relit les cartes de la source que s'il reste un épisode à chercher."""
    import liens_brouillon as lb
    _reco(corpus, "r-1")
    (corpus / "casse.json").write_text("{pas du json", encoding="utf-8")
    vraie, lues = lb.lire_carte, []
    monkeypatch.setattr(lb, "lire_carte", lambda path: lues.append(path.name) or vraie(path))
    for state in ({}, {"extracted": [GUID], "finalized": [GUID]}, {"extracted": [GUID], lar.ETAT: [GUID]}):
        illisibles = []
        assert lar.a_chercher(SOURCE, state, regles=True, illisibles=illisibles) == [] and illisibles == []
    assert lues == []
    illisibles = []
    assert len(lar.a_chercher(SOURCE, {"extracted": [GUID]}, regles=True, illisibles=illisibles)) == 1
    assert illisibles == ["casse.json"] and "r-1.json" in lues  # avec du travail, rien ne change


# --- A bis : une lecture et un import par étape -------------------------------------------

def test_a_bis_actif_est_lu_une_fois_par_etape(corpus, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    _reco(corpus, "r-1")
    appels = _compter_actif(monkeypatch)
    lar.chercher(SOURCE, lambda _m: None, {"extracted": [GUID]}, passes=[])
    assert len(appels) == 1
    appels.clear()
    lar.sonde(SOURCE, {"extracted": [GUID]})
    assert len(appels) == 1
    appels.clear()
    _reco(corpus, "r-1", status="validated")
    assert tne.finaliser(SOURCE, lambda _m: None, tne.load_state(SOURCE), lock=_verrou_pris) == 1
    assert len(appels) == 1


class _Introuvable:
    """Un chercheur de `sys.meta_path` : le catalogue des règles est absent."""

    def find_spec(self, name, path=None, target=None):
        if name == "liens_regles":
            raise FileNotFoundError("src/lib/catalog/regles-liens.json")
        return None


def _import_casse(monkeypatch, forme):
    for nom in ("liens_brouillon", "liens_fusion", "liens_regles"):
        monkeypatch.delitem(sys.modules, nom, raising=False)
    if forme == "module":
        monkeypatch.setitem(sys.modules, "liens_brouillon", None)
    else:
        monkeypatch.setattr(sys, "meta_path", [_Introuvable(), *sys.meta_path])


@pytest.mark.parametrize("forme", ["module", "catalogue"])
def test_p4_une_erreur_d_import_fait_lever_chercher_sans_changer_l_etat(corpus, monkeypatch, forme):
    monkeypatch.setenv(lar.VARIABLE, "1")
    _reco(corpus, "r-1")
    common.write_json_if_changed(tne.state_path(SOURCE), tne.load_state(SOURCE) | {"extracted": [GUID]})
    avant = tne.state_path(SOURCE).read_bytes()
    _import_casse(monkeypatch, forme)
    state = {"extracted": [GUID]}
    with pytest.raises((ImportError, FileNotFoundError)):
        lar.chercher(SOURCE, lambda _m: None, state, passes=[])
    assert state == {"extracted": [GUID]}
    with pytest.raises((ImportError, FileNotFoundError)):
        _cli("chercher-liens")
    assert tne.state_path(SOURCE).read_bytes() == avant


# --- D13 : la finalisation ----------------------------------------------------------------

@contextlib.contextmanager
def _verrou_pris():
    from review_lock import LockBusy
    raise LockBusy("relecture ouverte")
    yield  # pragma: no cover


def _finaliser(state, inbox, lock=None):
    verrous = []

    def compte():
        verrous.append(1)
        return (lock or contextlib.nullcontext)()

    code = tne.finaliser(SOURCE, inbox.append, state, lock=compte, publier=lambda *_a, **_k: None)
    return code, verrous


@pytest.mark.parametrize("erreur", [OSError("lecture impossible"), ValueError("UTF-8 invalide")])
def test_d13_une_erreur_de_tools_env_annonce_la_finalisation_impossible_et_rend_1(corpus, monkeypatch, erreur):
    _reco(corpus, "r-1", status="validated")
    _compter_actif(monkeypatch, lever=erreur)
    state, inbox = tne.load_state(SOURCE), []
    assert _finaliser(state, inbox) == (1, [])  # aucun verrou pris, aucun épisode traité
    assert _finaliser(state, inbox) == (1, [])
    assert inbox == [f"⚠️ Finalisation impossible : {erreur}"]  # une seule fois pour l'étape
    assert state["finalized"] == [] and "finalisation:environnement" in state["lastErrors"]
    monkeypatch.setattr(lar, "actif", lambda environ=None: False)
    assert _finaliser(state, inbox, lock=_verrou_pris) == (1, [1])
    assert "finalisation:environnement" not in state["lastErrors"]  # oubliée au tour suivant


def test_d13_avec_la_variable_une_erreur_d_import_suit_le_meme_chemin(corpus, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    _reco(corpus, "r-1", status="validated")
    _import_casse(monkeypatch, "module")
    state, inbox = tne.load_state(SOURCE), []
    assert _finaliser(state, inbox) == (1, [])
    assert len(inbox) == 1 and inbox[0].startswith("⚠️ Finalisation impossible : ")


def test_d13_sans_episode_a_finaliser_la_variable_n_est_pas_lue(corpus, monkeypatch):
    appels = _compter_actif(monkeypatch, lever=OSError("x"))
    assert tne.finaliser(SOURCE, lambda _m: None, tne.load_state(SOURCE)) == 0
    assert appels == []


# --- F : la purge -------------------------------------------------------------------------

@pytest.mark.parametrize("regles", [False, True])
def test_f_finaliser_passe_la_variable_jusqu_a_la_purge(corpus, monkeypatch, regles):
    if regles:
        monkeypatch.setenv(lar.VARIABLE, "1")
    _reco(corpus, "r-1", status="validated")
    vus = []
    monkeypatch.setattr(lar, "purger_rejetes",
                        lambda source_id, ids, regles=False, ajoutes=None: vus.append(regles) or 0)
    monkeypatch.setattr(tne, "_passe_sans_bloquer", lambda *_a, **_k: None)
    monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
    inbox = []
    plan = SimpleNamespace(refused=False, errors=[], drafts=[])
    assert tne.finaliser(SOURCE, inbox.append, tne.load_state(SOURCE), liens=lambda *_a: None,
                         publier=lambda *_a, **_k: plan, lock=contextlib.nullcontext) == 0
    assert vus == [regles] and inbox == ["fini"]


def test_f_la_purge_avec_les_regles_compare_par_cle_et_saute_l_illisible(corpus, caplog):
    rejete = _reco(corpus, "r-1", status="validated", links=[{"label": "Deezer", "url": "https://www.deezer.com/album/4"},
                                                            {"label": "Apple Music", "url": APPLE}],
                   linksRejected=["https://www.deezer.com/fr/album/4", 3])
    hors = _reco(corpus, "r-2", status="validated", links=[{"label": "Apple Music", "url": APPLE}],
                 linksRejected=[APPLE])
    champs = _reco(corpus, "r-3", status="validated", links="x", linksRejected=[APPLE])
    (corpus / "casse.json").write_text("{", encoding="utf-8")
    (corpus / "vide.json").mkdir()
    with caplog.at_level(logging.WARNING):
        assert lar.purger_rejetes(SOURCE, {"r-1", "r-3"}, regles=True) == 1
    assert [l["url"] for l in _lire(rejete)["links"]] == [APPLE]
    assert len(_lire(hors)["links"]) == 1 and _lire(champs)["links"] == "x"
    assert "casse.json" in caplog.text and "1 rejet(s) illisible(s)" in caplog.text and "`links`" in caplog.text
    assert lar.purger_rejetes(SOURCE, {"r-1"}, regles=True) == 0  # idempotente


# --- D14 : la purge ne retire que ce qu'une passe de la finalisation a reposé ---------------

DEEZER_4 = {"label": "Deezer", "url": "https://www.deezer.com/album/4"}
DEEZER_FR_4 = {"label": "Deezer", "url": "https://www.deezer.com/fr/album/4"}
BREF = {"label": "YouTube", "url": "https://www.youtube.com/@Bref"}
RIGHT = {"label": "YouTube", "url": "https://www.youtube.com/@Right"}

GARDEES = [
    ("forme_deezer", [DEEZER_4], {"linksRejected": [DEEZER_FR_4["url"]]}),
    ("poignee_de_la_chaine_retiree", [BREF], {"linksRejected": ["https://www.youtube.com/channel/UCbref"],
                                              "externalIds": {"youtubeChannelId": "UCbref"}}),
    ("poignee_ajoutee_par_l_editeur", [RIGHT], {"linksRejected": ["https://www.youtube.com/channel/UCwrong"],
                                                "externalIds": {"youtubeChannelId": "UCwrong"}})]


@pytest.mark.parametrize(("liens", "champs"), [(l, c) for _n, l, c in GARDEES], ids=[n for n, _l, _c in GARDEES])
def test_d14_la_purge_garde_une_forme_que_l_editeur_a_gardee(liens, champs):
    import liens_brouillon as lb
    doc = {"id": "r-1", "links": liens, **champs}
    assert lb.purger(doc)[1] == 1  # la lettre de C2 : la forme équivalente serait retirée
    assert lb.purger(doc, ajoutes=set()) == (None, 0, [])  # aucune passe ne l'a ajoutée


def test_d14_une_forme_equivalente_reposee_par_une_passe_est_retiree():
    import liens_brouillon as lb
    doc = {"id": "r-1", "links": [DEEZER_4], "linksRejected": [DEEZER_FR_4["url"]]}
    assert lb.purger(doc, ajoutes={DEEZER_4["url"]})[0]["links"] == []
    assert lb.purger(doc, ajoutes=set()) == (None, 0, [])


def test_d14_la_finalisation_donne_a_la_purge_les_liens_d_avant_ses_passes(corpus, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    carte = _reco(corpus, "r-1", status="validated", links=[DEEZER_4], linksRejected=[DEEZER_FR_4["url"]])

    def passe(_source_id, _ids):
        carte.write_text(json.dumps({**_lire(carte), "links": [DEEZER_4, DEEZER_FR_4]}), encoding="utf-8")

    monkeypatch.setattr(tne, "_passe_sans_bloquer", lambda *_a, **_k: None)
    monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
    plan = SimpleNamespace(refused=False, errors=[], drafts=[])
    assert tne.finaliser(SOURCE, lambda _m: None, tne.load_state(SOURCE), liens=passe,
                         publier=lambda *_a, **_k: plan, lock=contextlib.nullcontext) == 0
    assert _lire(carte)["links"] == [DEEZER_4]  # la forme gardée par l'éditeur reste, la forme reposée sort


def test_d13_un_catalogue_mal_forme_annonce_la_finalisation_impossible(corpus, monkeypatch):
    """Revue 1 de 2c-2b : un catalogue sans `naturesAdresse` levait `KeyError` à l'import, hors du `except`."""
    from pathlib import Path
    monkeypatch.setenv(lar.VARIABLE, "1")
    _reco(corpus, "r-1", status="validated")
    for nom in ("liens_brouillon", "liens_fusion", "liens_regles"):
        monkeypatch.delitem(sys.modules, nom, raising=False)
    vraie = Path.read_text

    def sans_natures(self, *a, **k):
        texte = vraie(self, *a, **k)
        if self.name != "regles-liens.json":
            return texte
        regles = json.loads(texte)
        del regles["naturesAdresse"]
        return json.dumps(regles)

    monkeypatch.setattr(Path, "read_text", sans_natures)
    state, inbox = tne.load_state(SOURCE), []
    assert _finaliser(state, inbox) == (1, [])
    assert inbox == ["⚠️ Finalisation impossible : règles des liens : 'naturesAdresse'"]


# --- D15 a et D16 : ce que les passes ont ajouté, cumulé d'une tentative à l'autre ------------

REJET_9 = "https://www.deezer.com/album/9"
FR_9 = "https://www.deezer.com/fr/album/9"
OK = SimpleNamespace(refused=False, errors=[], drafts=[])
REFUS = SimpleNamespace(refused=True, errors=["fiche non alignée"], drafts=[])


def _finalisation_doublee(monkeypatch, carte, reposee=None, lever=None):
    """`finaliser` avec une passe `liens` qui remplace les liens de la carte par `reposee` (rien si `None`)."""
    def passe(_source_id, _ids):
        if reposee is not None:
            carte.write_text(json.dumps({**_lire(carte), "links": [{"label": "Deezer", "url": reposee}]}),
                             encoding="utf-8")
        if lever is not None:
            raise lever

    monkeypatch.setattr(tne, "_passe_sans_bloquer", lambda *_a, **_k: None)
    monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
    return lambda state, publier, inbox=None: tne.finaliser(
        SOURCE, (inbox if inbox is not None else []).append, state, liens=passe, publier=publier,
        lock=contextlib.nullcontext)


@pytest.mark.parametrize("reposee", [REJET_9, FR_9], ids=["exacte", "equivalente"])
def test_d16_un_lien_rejete_repose_avant_un_refus_est_purge_a_la_reprise(corpus, monkeypatch, reposee):
    monkeypatch.setenv(lar.VARIABLE, "1")
    carte = _reco(corpus, "r-1", status="validated", linksRejected=[REJET_9])
    finaliser = _finalisation_doublee(monkeypatch, carte, reposee)
    state = tne.load_state(SOURCE)
    finaliser(state, lambda *_a, **_k: REFUS)
    assert [l["url"] for l in _lire(carte)["links"]] == [reposee]  # refusée avant la purge
    assert state["liensAjoutesParPasses"] == {GUID: {"r-1": [reposee]}}
    finaliser(state, lambda *_a, **_k: OK)
    assert _lire(carte)["links"] == [] and state["finalized"] == [GUID]
    assert "liensAjoutesParPasses" not in state  # l'ensemble s'efface au passage en `finalized`


def test_d16_un_lien_ajoute_par_l_editeur_entre_deux_tentatives_est_garde(corpus, monkeypatch):
    """Revue 3 de 2c-2b : la note figée de D15 b effaçait `@Right`, équivalent au rejet de la chaîne."""
    monkeypatch.setenv(lar.VARIABLE, "1")
    carte = _reco(corpus, "r-1", status="validated", linksRejected=["https://www.youtube.com/channel/UCwrong"],
                  externalIds={"youtubeChannelId": "UCwrong"})
    finaliser = _finalisation_doublee(monkeypatch, carte)
    state = tne.load_state(SOURCE)
    finaliser(state, lambda *_a, **_k: REFUS)
    carte.write_text(json.dumps({**_lire(carte), "links": [RIGHT]}), encoding="utf-8")  # l'éditeur
    finaliser(state, lambda *_a, **_k: OK)
    assert _lire(carte)["links"] == [RIGHT] and state["finalized"] == [GUID]


def test_d16_les_ajouts_sont_releves_sur_disque_meme_quand_une_passe_leve(corpus, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    carte = _reco(corpus, "r-1", status="validated", linksRejected=[REJET_9])
    inbox = []
    _finalisation_doublee(monkeypatch, carte, FR_9, lever=RuntimeError("Deezer en panne"))(
        tne.load_state(SOURCE), lambda *_a, **_k: OK, inbox)
    assert inbox == ["⚠️ Finalisation impossible pour « Un » : Deezer en panne"]
    relu = tne.load_state(SOURCE)  # l'état en mémoire est perdu
    assert relu["liensAjoutesParPasses"] == {GUID: {"r-1": [FR_9]}}
    _finalisation_doublee(monkeypatch, carte)(relu, lambda *_a, **_k: OK)
    assert _lire(carte)["links"] == []  # la forme équivalente, ajoutée à la tentative 1, sort


def test_d16_une_ecriture_de_l_etat_en_panne_n_arrete_que_son_episode(corpus, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    (corpus.parent.parent / "episodes" / SOURCE / "yt-2.json").write_text(
        json.dumps({"sourceId": SOURCE, "guid": "yt-2", "title": "Deux"}), encoding="utf-8")
    _reco(corpus, "r-1", status="validated", linksRejected=[REJET_9])  # un ajout reposé se note (D17)
    deux = corpus / "r-2.json"
    deux.write_text(json.dumps({"id": "r-2", "episodeGuid": "yt-2", "status": "validated", "links": [],
                                "linksRejected": [REJET_9]}), encoding="utf-8")

    def passe(source_id, ids):
        for rid in ids:
            p = corpus / f"{rid}.json"
            p.write_text(json.dumps({**_lire(p), "links": [{"label": "Deezer", "url": REJET_9}]}), encoding="utf-8")

    appels = []
    vraie = tne.save_state

    def en_panne(source_id, state):
        appels.append(1)
        if len(appels) == 1:
            raise OSError("disque plein")
        vraie(source_id, state)

    monkeypatch.setattr(tne, "save_state", en_panne)
    monkeypatch.setattr(tne, "_passe_sans_bloquer", lambda *_a, **_k: None)
    monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
    state, inbox = tne.load_state(SOURCE), []
    assert tne.finaliser(SOURCE, inbox.append, state, liens=passe, publier=lambda *_a, **_k: OK,
                         lock=contextlib.nullcontext) == 0
    assert inbox == ["⚠️ Finalisation impossible pour « Un » : disque plein", "fini"]
    assert state["finalized"] == ["yt-2"]


def test_d15_a_une_adresse_exacte_rejetee_sort_meme_si_aucune_passe_ne_l_a_ajoutee():
    import liens_brouillon as lb
    doc = {"id": "r-1", "links": [DEEZER_4, DEEZER_FR_4], "linksRejected": [DEEZER_FR_4["url"]]}
    assert lb.purger(doc, ajoutes=set())[0]["links"] == [DEEZER_4]


def test_d16_sans_la_variable_rien_n_est_note(corpus, monkeypatch):
    carte = _reco(corpus, "r-1", status="validated", linksRejected=[REJET_9])
    state = tne.load_state(SOURCE)
    _finalisation_doublee(monkeypatch, carte, REJET_9)(state, lambda *_a, **_k: REFUS)
    assert "liensAjoutesParPasses" not in state and not tne.state_path(SOURCE).exists()


def test_d16_oublier_un_episode_garde_les_ajouts_des_autres():
    state = {"liensAjoutesParPasses": {GUID: {}, "yt-2": {"r-2": [REJET_9]}}}
    tne._oublier_ajouts_des_passes(state, GUID)
    assert state == {"liensAjoutesParPasses": {"yt-2": {"r-2": [REJET_9]}}}


# --- La purge ne s'arrête que sur `links` (revue 2 de 2c-2b) ------------------------------

def test_purge_un_enriched_at_mal_forme_n_empeche_pas_de_retirer_un_rejet():
    import liens_brouillon as lb
    doc = {"id": "r-1", "links": [DEEZER_4], "linksRejected": [DEEZER_4["url"]], "enrichedAt": "2026-11-01"}
    assert lb.purger(doc) == ({**doc, "links": []}, 1, [])


def test_purge_un_external_ids_mal_forme_donne_un_contexte_sans_identifiant_et_se_signale():
    import liens_brouillon as lb
    chaine = {"label": "YouTube", "url": "https://www.youtube.com/channel/UCbref"}
    doc = {"id": "r-1", "links": [BREF, chaine], "linksRejected": [chaine["url"]], "externalIds": "x"}
    sortie, retires, signaux = lb.purger(doc)
    assert sortie["links"] == [BREF] and retires == 1  # sans identifiant, la poignée n'équivaut pas à la chaîne
    assert signaux == ["champ illisible : `externalIds`, contexte sans youtubeChannelId"]
