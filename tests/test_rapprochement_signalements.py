"""L'étape `rapprocher` ne tait rien et ne repaie rien : un épisode inconnu est dit, un message n'est jamais vide, une panne qui
ne compte aucun essai est bornée, le client ne se crée que pour un appel, les liens d'une carte tardive ne touchent pas
l'audio, et `--guid` dit quand il n'y a rien à faire.

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47), et sa règle du même jour : le bandeau est un complément, jamais un
remplacement (une œuvre de l'audio n'est jamais modifiée). Le dépôt est un dossier temporaire, le client du modèle un double,
l'horloge est injectée ; les attendus sont écrits en dur.

Copie de `test_rapprochement_signalements.py` de la V1, aux codes de la V2 (PR-BANDEAUX-JUMELLE, B2a, plan § 4) : la sonde rend
0, 1 ou 2 (V1 : 0, 3, 2), l'inconnu se dit une fois et rend 0, un client en panne rend 0. La recherche de liens des cartes
créées passe par `chercher_episode(ids=)` (B2b : la marque `B2B` du test est retirée, il joue). Vues
rouges dans la V2 (B2a) : l'interrupteur retiré de la sonde, de l'étape, ou du refus de `--guid`.

Mutations vues rouges, une à une : la sonde qui ne dit 2 que sans épisode « rien » ; l'épisode inconnu sauté sans message ; l'erreur d'un épisode qui sort du rapprochement non effacée ; l'heure d'une panne non retenue (ou non lue par le
jugement, ou non oubliée par `--guid`) ; le client créé avant le jugement de ce qu'il y a à demander ; le client créé pour un
abandon, un bandeau couvert ou une création reprise ; la recherche de liens sans la liste des cartes créées ; la recherche de
liens faite pour un épisode pas encore passé aux liens ; l'interrupteur lu dans l'environnement au lieu de celui reçu ; le
silence décidé sur le premier bandeau d'un groupe (et non le plus neuf) ou sur un résultat qui a une carte ; `--guid` muet.
"""
from __future__ import annotations

import json

import pytest

import common
import liens_avant_relecture
import rapprochement_bandeaux as rap
import reecoute_bandeaux
from _rapprochement_fakes import (
    TITRE,
    URL,
    entree,
    etat_chaine,
    marquer,
    octets,
    passer,
    plus,
    sonde,
    vus,
)
from _reecoute_fakes import (
    CITATION_FOLAMOUR,
    FOLAMOUR,
    GAULLE,
    GUID,
    SOURCE,
    TRANSCRIPTION,
    Client,
    _bandeaux,
    _carte,
    _fiches,
    _reco,
    monter_depot,
)

depot = pytest.fixture(monter_depot)

ENTETE = f"🖥️ {TITRE} : réécoute autour des bandeaux de l'écran"
LIEN = f"\n{URL}/ep?guid={GUID}"
UNE_CARTE = " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran"
FOLAMOUR_RECO = [_reco("Docteur Folamour", CITATION_FOLAMOUR)]
AUTRE = "yt-b"


def un_bandeau():
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)


def refuser_le_client():
    raise AssertionError("le client n'a pas à être créé")


def _episode_inconnu():
    """Un second épisode extrait et inscrit dont la marque est abîmée deux fois : inconnu, jamais remis à zéro."""
    (common.EPISODES_DIR / SOURCE / f"{AUTRE}.json").write_text(json.dumps({
        "sourceId": SOURCE, "guid": AUTRE, "title": "Titre yt-b", "season": 6, "transcriptStatus": "auto",
        "transcriptSource": "youtube"}), encoding="utf-8")
    common.transcript_path_for(SOURCE, AUTRE).write_text(TRANSCRIPTION, encoding="utf-8")
    common.bandeaux_path_for(SOURCE, AUTRE).parent.mkdir(parents=True, exist_ok=True)
    common.bandeaux_path_for(SOURCE, AUTRE).write_text(json.dumps({"v": 1, "etat": "lu", "bandeaux": [FOLAMOUR]}),
                                                       encoding="utf-8")
    rap.inscrire(SOURCE, AUTRE)
    marque = rap.chemin(SOURCE, AUTRE)
    marque.write_text("n'importe quoi", encoding="utf-8")
    marque.with_name(marque.name + ".abimee").write_text("x", encoding="utf-8")


INCONNU = ("⚠️ Rapprochement des bandeaux impossible pour « Titre yt-b » : marque illisible (yt-b.json), déjà mise de côté "
           "une fois (yt-b.json.abimee)")


# ===== un épisode inconnu ne se tait pas =======================================
def test_un_episode_inconnu_a_cote_d_un_episode_a_faire_est_dit_une_fois_et_rend_1(depot):
    un_bandeau()
    _episode_inconnu()
    state = etat_chaine(extracted=[GUID, AUTRE])

    code, messages = passer(Client(FOLAMOUR_RECO), state)

    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 1)})  # l'épisode suivant est passé ; l'inconnu rend 0
    assert messages == [ENTETE + UNE_CARTE + LIEN, INCONNU]
    assert state["lastErrors"] == {"rapprochement:yt-b": INCONNU}

    assert passer(Client(), state, plus(10)) == (0, [])  # la même panne, dite une seule fois, et gardée


def test_la_sonde_dit_0_une_fois_pour_un_episode_inconnu_puis_1_quand_il_est_dit(depot):
    un_bandeau()
    marquer((FOLAMOUR, "vide", 1, plus(-120)))
    state = etat_chaine(extracted=[GUID, AUTRE])
    assert sonde(state) == 1
    _episode_inconnu()

    assert sonde(state) == 0  # R-10 : pas encore dit, l'étape part pour le dire (V1 : 2 à chaque passage)
    assert passer(Client(), state) == (0, [INCONNU])
    assert sonde(state) == 1  # dit : sans cela, chaque passage du tour relancerait l'étape pour rien

    state["lastErrors"]["rapprochement:yt-b"] = "un autre message"
    assert sonde(state) == 0  # un message qui diffère de celui d'aujourd'hui compte comme pas dit


def test_l_erreur_d_un_episode_s_efface_quand_il_sort_du_rapprochement(depot):
    un_bandeau()
    state = etat_chaine(finalized=[GUID], lastErrors={"rapprochement:yt-a": "⚠️ ancienne panne", "autre": "reste"})

    assert passer(Client(), state) == (0, [])

    assert state["lastErrors"] == {"autre": "reste"}


# ===== un message n'est jamais vide ============================================
def test_un_deuxieme_essai_en_echec_n_envoie_aucun_message(depot):
    un_bandeau()
    marquer((FOLAMOUR, "echec", 1, plus(-120)))

    code, messages = passer(Client(RuntimeError("boum")), etat_chaine())

    assert (code, vus(), messages) == (0, {"DOCTEUR FOLAMOUR 7": ("echec", 2)}, [])


def test_un_deuxieme_essai_qui_cree_la_carte_puis_tombe_dit_la_carte(depot, monkeypatch):
    un_bandeau()
    marquer((FOLAMOUR, "echec", 1, plus(-120)))
    fixer = reecoute_bandeaux._fixer

    def panne_apres_la_carte(res, etat, cause=""):
        if etat == "creee":  # la carte est écrite, `res.carte` posé : la panne vient juste après (V2 : pas de registre des graphies)
            raise RuntimeError("registre fermé")
        fixer(res, etat, cause)

    monkeypatch.setattr(reecoute_bandeaux, "_fixer", panne_apres_la_carte)

    code, messages = passer(Client(FOLAMOUR_RECO), etat_chaine())

    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 2)})
    assert messages == [ENTETE + UNE_CARTE + " (carte ds-0001 créée, mais registre fermé)" + LIEN]


def test_la_cause_d_un_bandeau_neuf_se_dit_meme_groupe_avec_un_bandeau_deja_essaye(depot):
    _bandeaux(FOLAMOUR, {**FOLAMOUR, "debut": 895, "fin": 897})  # même titre : un seul groupe
    rap.inscrire(SOURCE, GUID)
    marquer((FOLAMOUR, "echec", 1, plus(-120)))

    code, messages = passer(Client(RuntimeError("boum")), etat_chaine())

    marque = json.loads(octets())["bandeaux"]  # deux bandeaux de même titre : `vus()` les confondrait
    assert code == 0 and sorted((e["etat"], e["essais"]) for e in marque.values()) == [("echec", 1), ("echec", 2)]
    assert messages == [ENTETE + " (réécoute impossible pour 2 bandeau(x) de l'écran : boum)" + LIEN]


# ===== une carte créée par une création reprise est annoncée ===================
def _panne_de_creation(monkeypatch):
    import nouvelle_reco
    allouer = nouvelle_reco.allouer

    def panne(*args):
        raise OSError("disque plein")

    monkeypatch.setattr(nouvelle_reco, "allouer", panne)
    return lambda: monkeypatch.setattr(nouvelle_reco, "allouer", allouer)


def test_une_creation_reprise_annonce_sa_carte_et_ne_cree_aucun_client(depot, monkeypatch):
    un_bandeau()
    state, reparer = etat_chaine(), _panne_de_creation(monkeypatch)
    passer(Client(FOLAMOUR_RECO), state)
    reparer()

    code, messages = passer(Client(), state, plus(60), client_factory=refuser_le_client)

    assert (code, vus(), messages) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 2)}, [ENTETE + UNE_CARTE + LIEN])


def test_un_client_en_panne_dit_d_abord_la_carte_reprise_puis_rend_0_sans_marquer_le_bandeau_neuf(depot, monkeypatch):
    un_bandeau()
    state, reparer = etat_chaine(), _panne_de_creation(monkeypatch)
    passer(Client(FOLAMOUR_RECO), state)
    reparer()
    _bandeaux(FOLAMOUR, GAULLE)  # un bandeau lu tard

    def casse():
        raise RuntimeError("clé absente")

    code, messages = passer(Client(), state, plus(60), client_factory=casse)

    assert code == 0 and messages == [ENTETE + UNE_CARTE + LIEN,  # R-2 : le tour finit normalement
                                      "⚠️ Rapprochement des bandeaux impossible : clé absente"]
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("creee", 2)}  # le bandeau neuf n'est pas marqué : aucun essai compté


# ===== le client ne se crée que pour un appel ==================================
def test_un_abandon_ne_cree_pas_le_client(depot):
    un_bandeau()
    marquer((FOLAMOUR, "en-cours", 3, plus(-120)))

    code, messages = passer(Client(), etat_chaine(), client_factory=refuser_le_client)

    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("abandon", 3)})
    assert messages == [ENTETE + " (réécoute abandonnée après 3 essais pour 1 bandeau(x) de l'écran)" + LIEN]


def test_un_bandeau_couvert_ne_cree_pas_le_client(depot):
    _carte("0001", "ds-0001", "Docteur Folamour", "00:14:42")
    un_bandeau()

    code, messages = passer(Client(), etat_chaine(), client_factory=refuser_le_client)

    assert (code, messages, vus()) == (0, [], {"DOCTEUR FOLAMOUR 7": ("couvert", 0)})


# ===== une panne sans essai compté est bornée ==================================
def _casse(*args, **options):
    raise RuntimeError("fiche illisible")


def test_une_panne_avant_toute_ecriture_n_arrete_la_page_qu_une_fois_par_heure(depot, monkeypatch):
    un_bandeau()
    avant, state = octets(), etat_chaine()
    monkeypatch.setattr(reecoute_bandeaux, "reecouter_episode", _casse)

    code, messages = passer(Client(), state)

    assert (code, octets()) == (1, avant)
    assert messages == [f"⚠️ Rapprochement des bandeaux impossible pour « {TITRE} » : fiche illisible"]
    assert (sonde(state, plus(10)), sonde(state, plus(59)), sonde(state, plus(60))) == (1, 1, 0)
    assert passer(Client(), state, plus(10)) == (0, [])  # l'épisode attend : l'étape n'y touche pas


def test_un_client_en_panne_attend_une_heure_sans_compter_d_essai(depot):
    un_bandeau()
    state = etat_chaine()

    def casse():
        raise RuntimeError("clé absente")

    assert passer(Client(), state, client_factory=casse)[0] == 0  # R-2 : dit une fois, le tour finit normalement
    assert (sonde(state, plus(59)), sonde(state, plus(60)), vus()) == (1, 0, {})


def test_guid_reprend_tout_de_suite_un_episode_en_panne(depot, monkeypatch):
    un_bandeau()
    state = etat_chaine()
    with monkeypatch.context() as m:
        m.setattr(reecoute_bandeaux, "reecouter_episode", _casse)
        assert passer(Client(), state)[0] == 1  # une vraie panne (une exception), non celle du client : 1
    assert sonde(state, plus(10)) == 1

    code, _ = passer(Client(FOLAMOUR_RECO), state, plus(10), guid=GUID)

    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 1)})
    assert "rapprochementPannes" not in state or GUID not in state["rapprochementPannes"]


def test_une_reussite_oublie_la_panne_retenue(depot, monkeypatch):
    un_bandeau()
    state = etat_chaine()
    with monkeypatch.context() as m:
        m.setattr(reecoute_bandeaux, "reecouter_episode", _casse)
        passer(Client(), state)

    passer(Client(FOLAMOUR_RECO), state, plus(60))

    assert state["rapprochementPannes"] == {} and state["lastErrors"] == {}


# ===== les liens d'une carte tardive ne touchent pas l'audio ===================
URL_LIEN = "https://exemple.test/lien"


def _fausse_passe(source_id, ids):
    for rid in ids:
        chemin = common.recos_dir_for(source_id) / f"{rid}.json"  # la copie de travail des passes
        fiche = json.loads(chemin.read_text(encoding="utf-8"))
        chemin.write_text(json.dumps({**fiche, "links": [{"url": URL_LIEN, "label": "fiche"}]}), encoding="utf-8")


def _liens(nom):
    return [lien["url"] for lien in _fiches()[nom].get("links", [])]


def test_une_carte_tardive_cherche_ses_liens_sans_toucher_une_carte_de_l_audio(depot, monkeypatch):
    monkeypatch.setattr(liens_avant_relecture, "_passes_par_defaut", lambda: [("fausse", _fausse_passe)])
    audio = _carte("0001", "ds-0001", "Rumours", "00:15:00")
    avant = audio.read_bytes()
    un_bandeau()
    state = etat_chaine()  # les liens de l'épisode ont déjà été cherchés

    code, _ = passer(Client(FOLAMOUR_RECO), state)

    assert code == 0 and audio.read_bytes() == avant  # aucun lien neuf sur l'œuvre de l'audio
    assert _liens("0002.json") == [URL_LIEN]
    assert state["liensCherches"] == [GUID]


def test_une_carte_creee_avant_la_recherche_de_liens_est_laissee_a_chercher_liens(depot, monkeypatch):
    monkeypatch.setattr(liens_avant_relecture, "_passes_par_defaut", lambda: [("fausse", _fausse_passe)])
    _carte("0001", "ds-0001", "Rumours", "00:15:00")
    un_bandeau()

    passer(Client(FOLAMOUR_RECO), etat_chaine(liensCherches=[]))

    assert _liens("0002.json") == []  # `chercher-liens` du même passage les cherchera, toutes les cartes


# ===== l'interrupteur reçu =====================================================
def test_l_interrupteur_est_lu_dans_l_environnement_recu(depot, monkeypatch):
    un_bandeau()
    monkeypatch.delenv("RECO_BANDEAUX")
    client = Client(FOLAMOUR_RECO)

    code, messages = passer(client, etat_chaine(), env={"RECO_BANDEAUX": "1"})

    assert (code, len(client.appels), messages) == (0, 1, [ENTETE + UNE_CARTE + LIEN])
    assert entree(FOLAMOUR)["carte"] == "ds-0001"


def _jamais_juger(*_args, **_options):
    raise AssertionError("interrupteur coupé : rien ne se juge ni ne se lit")


def test_interrupteur_coupe_la_sonde_rend_1_sans_rien_lire_et_l_etape_rend_0_sans_rien_faire(depot, monkeypatch, caplog):
    un_bandeau()
    monkeypatch.delenv("RECO_BANDEAUX")
    monkeypatch.setattr(rap, "juger", _jamais_juger)
    avant, client, state = octets(), Client(FOLAMOUR_RECO), etat_chaine()

    assert sonde(state) == 1
    assert passer(client, state) == (0, [])

    assert (client.appels, octets(), state["lastErrors"]) == ([], avant, {})
    assert "étape inactive (RECO_BANDEAUX absent)" in caplog.text


def test_guid_est_refuse_interrupteur_coupe(depot, monkeypatch, caplog):
    un_bandeau()
    monkeypatch.delenv("RECO_BANDEAUX")
    monkeypatch.setattr(rap, "juger", _jamais_juger)
    client = Client(FOLAMOUR_RECO)

    assert passer(client, etat_chaine(), guid=GUID) == (1, [])

    assert client.appels == []
    assert f"rapprocher --guid {GUID} refusé : RECO_BANDEAUX n'est pas mis à 1" in caplog.text


# ===== `--guid` dit quand il n'y a rien à faire ================================
def test_guid_dit_que_le_fichier_de_bandeaux_n_est_pas_lu(depot, caplog):
    rap.inscrire(SOURCE, GUID)

    code, _ = passer(Client(), etat_chaine(), guid=GUID)

    assert code == 0
    assert f"rapprocher --guid {GUID} : rien à faire (le fichier de bandeaux n'est pas lu, ou n'a aucun bandeau)" in caplog.text


def test_guid_dit_que_tout_est_vu(depot, caplog):
    un_bandeau()
    marquer((FOLAMOUR, "vide", 1, plus(-120)))

    code, _ = passer(Client(), etat_chaine(), guid=GUID)

    assert code == 0
    assert f"rapprocher --guid {GUID} : rien à faire (tout est vu, ou attend son prochain essai)" in caplog.text


def test_guid_dit_un_episode_inconnu_et_rend_0(depot):
    _episode_inconnu()

    code, messages = passer(Client(), etat_chaine(extracted=[AUTRE]), guid=AUTRE)

    assert (code, messages) == (0, [INCONNU])  # plan § 4 : l'inconnu est dit une fois, 0 (V1 : 1)
