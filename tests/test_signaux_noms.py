"""Tests de `tools/signaux_noms.py` : le signal S1, « nom jamais entendu » (PR-EXTRACTION, T2).

Les attendus sont écrits en dur. La transcription de S6-E11 n'est pas dans le dépôt : les lignes
ci-dessous en sont recopiées telles quelles (30/11/2026). Ce sont celles qui portent les quatre voisins
que le script de mesure cite pour « thévenoux » (« tu veux », « théâtre ou », « chien roux »,
« cheveux »), et celles qui nomment Pierre Hilleret.
"""
from __future__ import annotations

import logging

import pytest

import common
import review_signals as rsig
import signaux_noms as sn

HOSTS = ["Kyan Khojandi", "Navo"]
EP = {"guid": "yt-DNoUz4FJ_Z8", "sourceId": "ubm", "guestsParsed": ["Pierre Hillairet"]}
LIGNES_3399 = (
    "[00:02:17] Et il y avait un chien avec Scully, qui avait un petit chien roux comme ça, et puis il était là "
    "« Mais y'a quoi dans le chien ? »\n"
    "[00:05:22] Moi je dis que c'est vrai, c'est trop tirer par les cheveux pour être faux.\n"
    "[00:20:12] C'est sur les conséquences, c'est plus sensationnel si tu veux.\n"
    "[00:50:57] D'ailleurs, je pense que c'est bien de le dire quand même ça, parce qu'il y a un peu cette vision "
    "maintenant que si tu vas prendre des cours de théâtre, c'est pour devenir un comédien de théâtre ou un "
    "comédien de cinéma,\n"
    "[01:08:35] Très souvent, il y a Pierre Hilleret qui vient nous faire une petite chronique.\n"
    "[01:08:40] Donc, je vous propose de l'accueillir tout de suite, Pierre Hilleret.\n"
)


@pytest.fixture
def transcriptions(tmp_path, monkeypatch):
    monkeypatch.setattr(common, "TRANSCRIPTS_DIR", tmp_path)
    (tmp_path / "ubm").mkdir()

    def poser(texte: str, guid: str = EP["guid"]):
        (tmp_path / "ubm" / f"{common.slugify(guid)}.txt").write_text(texte, encoding="utf-8")
    return poser


def reco(titre: str, **kw) -> dict:
    return {"id": "ubm-3399", "title": titre, "quote": "Une phrase.", "timestamp": "01:08:35",
            "recommendedBy": "Navo", "status": "validated", **kw}


def signaux_nom(r: dict, ep: dict = EP) -> list[str]:
    return [s.message for s in rsig.reco_signals(r, ep, HOSTS) if s.kind == "name-unheard"]


def test_3399_pierre_thevenoux_est_signale_malgre_cheveux(transcriptions):
    transcriptions(LIGNES_3399)
    assert signaux_nom(reco("Pierre Thévenoux")) == [(
        "« Thévenoux » : ce mot du titre n'apparaît pas dans la transcription de l'épisode. "
        "Écoute le passage.")]


def test_plusieurs_mots_jamais_entendus_se_lisent_au_pluriel(transcriptions):
    transcriptions(LIGNES_3399)
    assert signaux_nom(reco("Pierre Kheroufi et Thévenoux")) == [(
        "« Kheroufi », « Thévenoux » : ces mots du titre n'apparaissent pas dans la transcription de "
        "l'épisode. Écoute le passage.")]


def test_le_bon_nom_ne_declenche_rien(transcriptions):
    transcriptions(LIGNES_3399)
    assert signaux_nom(reco("Pierre Hilleret")) == []


def test_mare_of_easttown_face_a_east_town_ne_declenche_rien(transcriptions):
    transcriptions("[00:10:00] On a regardé Mare of East Town hier soir.\n")
    assert signaux_nom(reco("Mare of Easttown")) == []


def test_carte_ecartee_sans_signal(transcriptions):
    transcriptions(LIGNES_3399)
    assert rsig.reco_signals(reco("Pierre Thévenoux", status="discarded"), EP, HOSTS) == []


def test_transcription_absente_pas_de_signal_et_une_ligne_au_journal(transcriptions, caplog):
    ep = {**EP, "guid": "yt-introuvable"}
    with caplog.at_level(logging.INFO, logger="reco"):
        assert signaux_nom(reco("Pierre Thévenoux"), ep) == []
        assert signaux_nom(reco("Pierre Thévenoux"), ep) == []
    lignes = [m for m in caplog.messages if "yt-introuvable" in m]
    assert lignes == [("Transcription introuvable pour ubm/yt-introuvable : "
                       "le signal « nom jamais entendu » n'est pas évalué.")]


def test_une_transcription_modifiee_est_relue(transcriptions):
    transcriptions("[00:00:01] Pierre Thévenoux est là.\n", guid="yt-change")
    ep = {**EP, "guid": "yt-change"}
    assert signaux_nom(reco("Pierre Thévenoux"), ep) == []
    transcriptions("[00:00:01] Pierre Hilleret est là, vraiment.\n", guid="yt-change")
    assert len(signaux_nom(reco("Pierre Thévenoux"), ep)) == 1


def test_un_vocabulaire_passe_en_parametre_l_emporte_sur_la_transcription_du_disque(transcriptions):
    # M3 de la revue : R6 branchera la transcription que la page a déjà ; S1 ne relit pas le disque.
    transcriptions("[00:00:01] Pierre Thévenoux est là.\n", guid="yt-param")
    ep = {**EP, "guid": "yt-param"}
    r = reco("Pierre Thévenoux")
    assert signaux_nom(r, ep) == []
    vocabulaire = sn.vocabulaire("[00:00:01] Pierre Hilleret est là.")
    assert [s.kind for s in rsig.reco_signals(r, ep, HOSTS, vocabulaire=vocabulaire)
            if s.kind == "name-unheard"] == ["name-unheard"]


def test_transcription_illisible_pas_de_signal_et_une_ligne_au_journal(transcriptions, tmp_path, caplog):
    # Un dossier à la place du fichier : `stat` réussit, la lecture échoue (OSError).
    (tmp_path / "ubm" / f"{common.slugify('yt-dossier')}.txt").mkdir()
    ep = {**EP, "guid": "yt-dossier"}
    with caplog.at_level(logging.INFO, logger="reco"):
        assert signaux_nom(reco("Pierre Thévenoux"), ep) == []
        assert signaux_nom(reco("Pierre Thévenoux"), ep) == []
    lignes = [m for m in caplog.messages if "yt-dossier" in m]
    assert len(lignes) == 1 and lignes[0].startswith("Transcription illisible pour ubm/yt-dossier : ")


def test_la_memoire_des_episodes_oublie_le_moins_recemment_utilise(transcriptions, monkeypatch):
    monkeypatch.setattr(sn, "_MAX_EPISODES", 2)
    sn._EPISODES.clear()
    for guid in ("yt-a", "yt-b"):
        transcriptions("[00:00:01] Pierre Hilleret.\n", guid=guid)
        signaux_nom(reco("Pierre"), {**EP, "guid": guid})
    signaux_nom(reco("Pierre"), {**EP, "guid": "yt-a"})  # a redevient le plus récent
    transcriptions("[00:00:01] Pierre Hilleret.\n", guid="yt-c")
    signaux_nom(reco("Pierre"), {**EP, "guid": "yt-c"})
    assert [g for _, g in sn._EPISODES] == ["yt-a", "yt-c"]


def test_la_liste_de_relecture_compte_le_signal(transcriptions):
    import review_render_focus as rf
    transcriptions(LIGNES_3399)
    assert rf.reco_entry(reco("Pierre Thévenoux"), EP, HOSTS, ["Pierre Hillairet"])["signals"] == 1
    assert rf.reco_entry(reco("Pierre Hilleret"), EP, HOSTS, ["Pierre Hillairet"])["signals"] == 0


@pytest.mark.parametrize("titre,attendu", [
    ("Pierre Thévenoux", ["Thévenoux"]),
    ("Pierre Kheroufi et Thévenoux", ["Kheroufi", "Thévenoux"]),
    ("Pierre Hilleret", []),
    ("Pierre Hillaret", []),  # une autre graphie, à 0,875 de « hilleret » : entendu
    ("Le Bar", []),  # mots de moins de 4 signes ignorés
    ("1917", []),  # un mot fait de chiffres n'est jamais visé (F-c de la revue)
    ("2001 Thévenoux", ["Thévenoux"]),
    ("", []),
])
def test_mots_jamais_entendus(titre, attendu):
    vocabulaire = sn.vocabulaire("[00:00:01] pierre hilleret chien roux cheveux tu veux théâtre ou")
    assert sn.mots_jamais_entendus(titre, vocabulaire) == attendu
