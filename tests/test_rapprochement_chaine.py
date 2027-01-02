"""L'étape `rapprocher` et sa sonde `a-rapprocher` par la ligne de commande de la chaîne (`traiter_nouveaux_episodes.main`) :
l'état de la chaîne sauvé, le client, le modèle et le secours de la chaîne, le message envoyé, les codes de sortie.

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47) : la réécoute autour des bandeaux n'est plus accrochée à la fin de
l'extraction, elle devient une étape à part. Reprend, adaptés à l'étape, les tests de `test_nouvelle_reco.py` qui jouaient
la réécoute à la fin de `extraire`. Aucune API, aucun réseau : le client du modèle est une doublure
(`_reecoute_fakes.Client`), l'épisode est extrait et inscrit à la main. Attendus écrits en dur.

Retirés, car `test_rapprochement_etape.py` et `test_rapprochement_pannes.py` les jouent déjà sur l'étape : le second
passage ne fait aucun appel ; un fichier de bandeaux absent, à reprendre ou vide ; une fiche illisible qui arrête la
réécoute ; une panne à la création d'un groupe ; `--guid` refusé (interrupteur coupé, épisode relu ou finalisé).
Disparus avec l'accrochage à l'extraction : l'ordre « les cartes se créent après le calage ».

Copie de `test_rapprochement_chaine.py` de la V1, aux codes de la V2 (PR-BANDEAUX-JUMELLE, B2b, plan § 4) : la sonde rend 1
quand il n'y a rien à faire (V1 : 3) ; en plus, les trois codes du tour jouent par la ligne de commande : 75 (verrou tenu),
0 (client en panne, dit une fois, `PANNES` posée), 1 (vraie panne, au-dessus). Vues rouges dans la V2 (B2b) : `rapprocher`
qui reçoit une copie de l'état ; `--guid` non transmis ; `a-rapprocher` retiré de `STEPS` ; la sonde qui lit les épisodes
interrupteur coupé ; le code de l'étape plafonné à 1 (le verrou tenu ne rend plus 75).

Mutations vues rouges (F6), une à une : `rapprocher` qui reçoit une copie de l'état au lieu de l'état ; `--guid` non
transmis à l'étape ; `a-rapprocher` retiré de `STEPS` ; la sonde qui lit les épisodes interrupteur coupé, qui rend 1 au lieu
de 2 sur un état illisible, ou qui rend toujours 3 ; l'état de la panne non sauvé ; la promo qui envoie un message ;
le lien du message retiré ; le suffixe qui compte les groupes au lieu des cartes, qui tait la cause d'un échec, la dit deux
fois, ou ne compte pas les bandeaux « refusés » ; le secours ou le modèle de la chaîne non transmis ; un épisode en panne qui
rend 0 ; une carte d'un autre épisode, ou une carte écartée, prise en compte à tort ou ignorée. Interrupteur coupé : l'étape et
la réécoute le gardent chacune, donc seule la double mutation fait rougir `test_interrupteur_coupe_l_etape_...`.
"""
from __future__ import annotations

import contextlib
import json
from types import SimpleNamespace

import pytest

import bandeaux_v2
import common
import liens_avant_relecture
import rapprochement_bandeaux as rap
import reecoute_bandeaux
import traiter_nouveaux_episodes as tne
from _reecoute_fakes import Client, Introuvable, _reco
from review_lock import LockBusy

SOURCE = "demo-source"
GUID = "yt-a"
MODELE = "claude-opus-5-5"
SECOURS = "claude-sonnet-5-5"
TRANSCRIPTION = ("[00:10:25] une phrase\n[00:10:30] la phrase de mortel\n[00:10:35] la suite\n"
                 "[00:24:50] on parle d'un film\n[00:25:00] Fiascorama est une série de courts métrages\n"
                 "[00:41:30] et puis un autre\n[00:41:40] le film Hippocrate m'a marqué\n")
CITATION_FIASCORAMA = "Fiascorama est une série de courts métrages"
CITATION_HIPPOCRATE = "le film Hippocrate m'a marqué"
ENTETE = "🖥️ Titre yt-a : réécoute autour des bandeaux de l'écran"
LIEN = "\nu/ep?guid=yt-a"
UNE_CARTE = " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran"
DEUX_CARTES = " + 2 carte(s) retrouvée(s) à l'audio grâce à l'écran"


def _b(debut: int, titre: str) -> dict:
    return {"debut": debut, "fin": debut + 2, "titre": titre, "acces": "AU CINÉMA"}


# Mortel : fondu dans la carte de l'audio (631 s) ; deux « Fiascorama » : un seul groupe, un appel ; « XX » : aucun
# mot de quatre lettres : du bruit, écrit couvert sans appel ; « HIPPOCRATE » : un second appel.
LUS = [_b(631, "MORTEL"), _b(1500, "FIASCORAMA"), _b(1600, "FIASCORAMA"), _b(2000, "XX"), _b(2500, "HIPPOCRATE")]


@pytest.fixture
def depot(tmp_path, monkeypatch):
    """Un épisode `yt-a` extrait et inscrit, sa transcription, une carte de l'audio (`0001.json`), l'interrupteur mis et
    le fichier de bandeaux lu ; la chaîne y trouve le client, le verrou et les messages de `chaine`."""
    monkeypatch.setenv(bandeaux_v2.VARIABLE, "1")
    monkeypatch.setenv("RECO_MODELE_EXTRACTION", MODELE)
    monkeypatch.setattr(liens_avant_relecture, "_passes_par_defaut", list)  # aucun réseau pour les liens des cartes
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"),
                      ("AUDIO_DIR", "output/audio")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    (tmp_path / "sources").mkdir()
    (tmp_path / "sources" / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": "Démo", "hosts": ["A"]}), encoding="utf-8")
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE / f"{GUID}.json").write_text(json.dumps({
        "sourceId": SOURCE, "guid": GUID, "title": "Titre yt-a", "transcriptStatus": "auto",
        "transcriptSource": "youtube"}), encoding="utf-8")
    transcription = common.transcript_path_for(SOURCE, GUID)
    transcription.parent.mkdir(parents=True)
    transcription.write_text(TRANSCRIPTION, encoding="utf-8")
    _fichier({"v": 1, "etat": "lu", "bandeaux": LUS})
    _carte("0001", "ds-0001", "Mortel", "00:10:30")
    etat = tne.load_state(SOURCE)
    etat.update(extracted=[GUID], liensCherches=[GUID])
    tne.save_state(SOURCE, etat)
    rap.inscrire(SOURCE, GUID)
    return tmp_path


@pytest.fixture
def chaine(depot, monkeypatch):
    """Ce que la chaîne donne à l'étape : le client (à poser dans `chaine.client`), le verrou toujours libre, et les messages."""
    c = SimpleNamespace(client=Client(), messages=[])
    monkeypatch.setattr(tne, "build_notify", lambda _canal: c.messages.append)
    monkeypatch.setattr(tne, "_pipeline_lock", contextlib.nullcontext)
    monkeypatch.setattr(common, "make_anthropic_client", lambda: c.client)
    return c


def _fichier(donnees) -> None:
    chemin = common.bandeaux_path_for(SOURCE, GUID)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees), encoding="utf-8")


def _carte(nom: str, rid: str, titre: str, minutage: str, *, guid: str = GUID, **champs):
    dossier = common.recos_dir_for(SOURCE)
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{nom}.json"
    chemin.write_text(json.dumps({"id": rid, "sourceId": SOURCE, "episodeGuid": guid, "title": titre,
                                  "timestamp": minutage, "status": "draft", **champs}), encoding="utf-8")
    return chemin


def _fiches() -> dict[str, dict]:
    return {p.name: json.loads(p.read_text(encoding="utf-8")) for p in sorted(common.recos_dir_for(SOURCE).glob("*.json"))}


def _audio() -> bytes:
    return (common.recos_dir_for(SOURCE) / "0001.json").read_bytes()


def _vus() -> list[tuple[str, str, int]]:
    """Ce que la marque retient : (titre du bandeau, état, essais), triés."""
    entrees = json.loads(rap.chemin(SOURCE, GUID).read_bytes())["bandeaux"]
    return sorted((json.loads(cle)[2], e["etat"], e["essais"]) for cle, e in entrees.items())


def rapprocher(*options: str) -> int:
    return tne.main(["rapprocher", "--source", SOURCE, "--review-url", "u", *options])


def sonde() -> int:
    return tne.main(["a-rapprocher", "--source", SOURCE])


def _deux_oeuvres(*avant) -> Client:
    """Un appel pour « Fiascorama » (deux bandeaux, un groupe), un pour « Hippocrate » ; « XX » (du bruit) n'en fait aucun."""
    return Client(*avant, [_reco("Fiascorama", CITATION_FIASCORAMA)], [_reco("Hippocrate", CITATION_HIPPOCRATE)])


# ===== l'étape =================================================================
def test_les_cartes_retrouvees_a_l_audio_sont_creees_une_par_groupe_sans_toucher_l_audio(chaine):
    audio = _audio()
    chaine.client = _deux_oeuvres()

    assert (sonde(), rapprocher()) == (0, 0)

    assert chaine.messages == [ENTETE + DEUX_CARTES + LIEN]  # le message compte les cartes, non les appels ni les groupes
    assert len(chaine.client.appels) == 2  # « XX », du bruit, n'en fait aucun
    fiches = _fiches()
    assert list(fiches) == ["0001.json", "0002.json", "0003.json"]
    for nom, rid, titre, minutage, citation in (
            ("0002.json", "ds-0002", "Fiascorama", "00:25:00", CITATION_FIASCORAMA),
            ("0003.json", "ds-0003", "Hippocrate", "00:41:40", CITATION_HIPPOCRATE)):
        fiche = fiches[nom]
        assert (fiche["id"], fiche["title"], fiche["timestamp"], fiche["quote"]) == (rid, titre, minutage, citation)
        assert (fiche["status"], fiche["extractors"], fiche["transcriptSource"]) == ("draft", ["anthropic"], "youtube")
    assert _audio() == audio  # la carte de l'audio n'est jamais touchée
    assert _vus() == [("FIASCORAMA", "creee", 1), ("FIASCORAMA", "creee", 1), ("HIPPOCRATE", "creee", 1),
                      ("MORTEL", "couvert", 0), ("XX", "couvert", 0)]
    assert sonde() == 1


def test_l_etat_de_la_chaine_est_sauve_avec_la_panne_de_l_episode(chaine, monkeypatch):
    def casse(*args, **options):
        raise RuntimeError("fiche illisible")

    monkeypatch.setattr(reecoute_bandeaux, "reecouter_episode", casse)

    assert rapprocher() == 1

    etat = tne.load_state(SOURCE)
    assert list(etat["rapprochementPannes"]) == [GUID]
    assert etat["lastErrors"] == {
        f"rapprochement:{GUID}": "⚠️ Rapprochement des bandeaux impossible pour « Titre yt-a » : fiche illisible"}
    assert sonde() == 1  # l'épisode attend une heure


def test_une_carte_ecartee_ou_de_bandeau_compte_pour_ne_pas_recreer(chaine):
    """Une carte écartée par Étienne (statut `rejected`) garde son bandeau fondu : pas d'appel pour lui, pas de recréation."""
    _carte("0002", "ds-0002", "Fiascorama", "00:25:00", status="rejected", extractors=["bandeau"])
    chaine.client = Client([_reco("Hippocrate", CITATION_HIPPOCRATE)])

    rapprocher()

    assert chaine.messages == [ENTETE + UNE_CARTE + LIEN]
    assert len(chaine.client.appels) == 1
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Fiascorama", "Hippocrate"]


def test_une_fiche_d_un_autre_episode_ou_hors_forme_ne_compte_pas(chaine):
    """Les cartes d'un autre épisode (même titre que le bandeau) ne fondent rien, un fichier qui n'est pas une fiche non plus."""
    _carte("0002", "ds-0002", "Fiascorama", "00:25:00", guid="yt-b")
    (common.recos_dir_for(SOURCE) / "0003.json").write_text('["pas une fiche"]', encoding="utf-8")
    chaine.client = _deux_oeuvres()

    rapprocher()

    assert chaine.messages == [ENTETE + DEUX_CARTES + LIEN]


def test_la_promo_de_l_emission_ne_fait_aucun_appel_ni_message(chaine):
    """Le bandeau qui porte le titre de la source (ici « Démo ») n'est pas une œuvre : ni appel, ni carte, ni message."""
    _fichier({"v": 1, "etat": "lu", "bandeaux": [_b(1500, "DEMO")]})

    assert (sonde(), rapprocher()) == (0, 0)

    assert (chaine.client.appels, chaine.messages, list(_fiches()), _vus()) == ([], [], ["0001.json"], [("DEMO", "promo", 1)])


def test_un_appel_en_echec_dit_sa_cause_une_fois_et_les_groupes_suivants_continuent(chaine):
    audio = _audio()
    chaine.client = Client(RuntimeError("quota dépassé"), [_reco("Hippocrate", CITATION_HIPPOCRATE)])

    assert rapprocher() == 0

    assert chaine.messages == [ENTETE + UNE_CARTE + " (réécoute impossible pour 2 bandeau(x) de l'écran : quota dépassé)" + LIEN]
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Hippocrate"]  # « Fiascorama » : 2 bandeaux en échec
    assert _audio() == audio
    assert sorted(set(_vus())) == [("FIASCORAMA", "echec", 1), ("HIPPOCRATE", "creee", 1), ("MORTEL", "couvert", 0),
                                   ("XX", "couvert", 0)]


def test_deux_appels_en_echec_pour_la_meme_cause_la_disent_une_fois(chaine):
    chaine.client = Client(RuntimeError("quota dépassé"), RuntimeError("quota dépassé"))

    rapprocher()

    assert chaine.messages == [ENTETE + " (réécoute impossible pour 3 bandeau(x) de l'écran : quota dépassé)" + LIEN]  # 2 + 1
    assert list(_fiches()) == ["0001.json"]


@pytest.mark.parametrize(("premiere", "etat"), [([], "vide"), ([_reco("Autre film", CITATION_FIASCORAMA)], "refusees")])
def test_un_bandeau_sans_oeuvre_a_l_audio_est_compte_a_part_et_n_a_pas_de_carte(chaine, premiere, etat):
    chaine.client = Client(premiere, [_reco("Hippocrate", CITATION_HIPPOCRATE)])

    rapprocher()

    assert chaine.messages == [ENTETE + UNE_CARTE + " (2 bandeau(x) de l'écran sans œuvre à l'audio)" + LIEN]  # « Fiascorama » : 2
    assert [f["title"] for f in _fiches().values()] == ["Mortel", "Hippocrate"]
    assert ("FIASCORAMA", etat, 1) in _vus()


def test_la_chaine_passe_son_client_son_modele_et_son_secours_a_la_reecoute(chaine, monkeypatch):
    """Le premier appel va au modèle de la chaîne ; introuvable (404), le groupe se refait avec le secours de la chaîne."""
    monkeypatch.setenv("RECO_MODELE_SECOURS", SECOURS)
    chaine.client = _deux_oeuvres(Introuvable())

    rapprocher()

    assert [appel["model"] for appel in chaine.client.appels] == [MODELE, SECOURS, MODELE]
    assert chaine.messages == [ENTETE + DEUX_CARTES + LIEN]


def test_une_exception_est_dite_l_etat_est_sauve_et_la_sortie_vaut_1(chaine, monkeypatch):
    def boom(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(reecoute_bandeaux, "reecouter", boom)

    assert rapprocher() == 1

    assert chaine.messages == ["⚠️ Rapprochement des bandeaux impossible pour « Titre yt-a » : disque plein"]
    assert tne.load_state(SOURCE)["lastErrors"] == {f"rapprochement:{GUID}": chaine.messages[0]}
    assert list(_fiches()) == ["0001.json"]


# ===== l'interrupteur, la sonde et `--guid` ======================================
def test_interrupteur_coupe_la_sonde_rend_1_sans_lire_les_episodes(chaine, monkeypatch):
    monkeypatch.delenv(bandeaux_v2.VARIABLE)
    monkeypatch.setattr(tne, "_youtube_episodes", lambda *_a: pytest.fail("les épisodes ne se lisent pas"))

    assert sonde() == 1


def test_interrupteur_coupe_l_etape_ne_fait_aucun_appel_n_envoie_rien_et_laisse_la_marque(chaine, monkeypatch):
    monkeypatch.delenv(bandeaux_v2.VARIABLE)
    avant = rap.chemin(SOURCE, GUID).read_bytes()
    chaine.client = _deux_oeuvres()

    assert rapprocher() == 0

    assert (chaine.client.appels, chaine.messages, list(_fiches()), rap.chemin(SOURCE, GUID).read_bytes()) == (
        [], [], ["0001.json"], avant)


def test_la_sonde_rend_0_tant_qu_il_reste_un_appel_ou_une_ecriture_puis_1(chaine):
    chaine.client = _deux_oeuvres()
    assert sonde() == 0
    rapprocher()
    assert sonde() == 1


def test_la_sonde_rend_2_quand_l_etat_de_la_chaine_est_illisible(chaine, caplog):
    tne.state_path(SOURCE).write_text("{pas du json", encoding="utf-8")

    with caplog.at_level("ERROR"):
        assert sonde() == 2

    assert "Sonde a-rapprocher en panne" in caplog.text and "JSONDecodeError" in caplog.text


def test_la_sonde_rend_2_quand_une_fiche_de_la_source_est_illisible(chaine, caplog):
    (common.EPISODES_DIR / SOURCE / "autre.json").write_text("{pas du json", encoding="utf-8")

    with caplog.at_level("ERROR"):
        assert sonde() == 2

    assert "a-rapprocher" in caplog.text


def test_guid_inscrit_l_episode_extrait_puis_le_rapproche(chaine):
    rap.chemin(SOURCE, GUID).unlink()  # extrait avant l'inscription : un épisode d'avant la mise en service
    chaine.client = _deux_oeuvres()
    assert sonde() == 1

    assert rapprocher("--guid", GUID) == 0

    assert chaine.messages == [ENTETE + DEUX_CARTES + LIEN]
    assert rap.inscrit(SOURCE, GUID) and len(chaine.client.appels) == 2


# ===== les codes que le tour lit (B2b, plan § 4 ; V1 : 3 et 1) ==================
def test_les_etapes_du_rapprochement_sont_dans_la_chaine():
    assert {"a-rapprocher", "rapprocher"} <= set(tne.STEPS) and "a-rapprocher" in tne.SONDES


def test_le_verrou_tenu_rend_75_par_la_ligne_de_commande_sans_rien_ecrire_ni_dire(chaine, monkeypatch):
    def tenu():
        raise LockBusy("tenu")

    monkeypatch.setattr(tne, "_pipeline_lock", tenu)
    avant = rap.chemin(SOURCE, GUID).read_bytes()
    chaine.client = _deux_oeuvres()

    assert rapprocher() == 75

    assert (chaine.client.appels, chaine.messages, rap.chemin(SOURCE, GUID).read_bytes()) == ([], [], avant)
    assert tne.load_state(SOURCE)["lastErrors"] == {}


def test_un_client_en_panne_rend_0_se_dit_une_fois_et_l_episode_attend_une_heure(chaine, monkeypatch):
    def en_panne():
        raise RuntimeError("clé absente")

    monkeypatch.setattr(common, "make_anthropic_client", en_panne)

    assert (rapprocher(), rapprocher()) == (0, 0)  # le tour finit normalement, le ping part

    assert chaine.messages == ["⚠️ Rapprochement des bandeaux impossible : clé absente"]
    assert list(tne.load_state(SOURCE)["rapprochementPannes"]) == [GUID]
    assert sonde() == 1  # aucun essai n'est compté : l'épisode attend son heure


def test_un_client_en_panne_apres_un_episode_en_vraie_panne_rend_1_et_ne_perd_pas_l_alerte(chaine, monkeypatch):
    # B4, « à vérifier » : dans le même passage, `yt-a` échoue (vraie panne), puis `yt-b` a besoin d'un client qui manque.
    # Le code reste 1 (le tour alerte « en échec » et ne ping pas) ; `return code` devenu `return 0` le cachait.
    (common.EPISODES_DIR / SOURCE / "yt-b.json").write_text(json.dumps({
        "sourceId": SOURCE, "guid": "yt-b", "title": "Titre yt-b", "transcriptStatus": "auto",
        "transcriptSource": "youtube"}), encoding="utf-8")
    common.transcript_path_for(SOURCE, "yt-b").write_text(TRANSCRIPTION, encoding="utf-8")
    common.bandeaux_path_for(SOURCE, "yt-b").write_text(json.dumps({"v": 1, "etat": "lu", "bandeaux": LUS}), encoding="utf-8")
    etat = tne.load_state(SOURCE)
    etat["extracted"].append("yt-b")
    tne.save_state(SOURCE, etat)
    rap.inscrire(SOURCE, "yt-b")
    vrai = reecoute_bandeaux.reecouter_episode

    def casse_le_premier(source_id, guid, *args, **options):
        if guid == GUID:
            raise RuntimeError("fiche illisible")
        return vrai(source_id, guid, *args, **options)

    def en_panne():
        raise RuntimeError("clé absente")

    monkeypatch.setattr(reecoute_bandeaux, "reecouter_episode", casse_le_premier)
    monkeypatch.setattr(common, "make_anthropic_client", en_panne)

    assert rapprocher() == 1

    assert chaine.messages == ["⚠️ Rapprochement des bandeaux impossible pour « Titre yt-a » : fiche illisible",
                               "⚠️ Rapprochement des bandeaux impossible : clé absente"]
    assert sorted(tne.load_state(SOURCE)["rapprochementPannes"]) == [GUID, "yt-b"]
