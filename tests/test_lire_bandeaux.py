"""Tests de `tools/lire_bandeaux.py` — l'étape `lire-bandeaux`, sa table d'états et la règle d'attente de la copie (`attend`, que l'extraction de la V2 n'appelle plus).

Demande d'Étienne du 30/11/2026 (PR-BANDEAUX, B2). Le téléchargement, ffmpeg et Tesseract sont des doublures
passées à `lire` : aucun réseau, aucun binaire. Les enveloppes qui les appellent pour de bon sont testées dans
`test_lire_bandeaux_externe.py`.
"""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import bandeaux
import common
import lire_bandeaux as lb
import traiter_nouveaux_episodes as tne

SOURCE = "demo-source"
URL = "https://www.youtube.com/watch?v=abc"
TEXTE = "TASK\nSPECTACLE DISPONIBLE SUR LA TV"


@pytest.fixture
def contenu(tmp_path, monkeypatch):
    for nom, sous in (("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    return tmp_path


def _episode(racine: Path, guid: str, **champs) -> Path:
    """Un épisode `yt-…` transcrit depuis YouTube, avec sa transcription."""
    chemin = racine / "episodes" / SOURCE / f"{common.slugify(guid)}.json"
    donnees = {"sourceId": SOURCE, "guid": guid, "title": f"Titre {guid}", "transcriptStatus": "auto",
               "transcriptSource": "youtube", "youtubeUrl": URL, **champs}
    chemin.write_text(json.dumps(donnees), encoding="utf-8")
    transcription = common.transcript_path_for(SOURCE, guid)
    transcription.parent.mkdir(parents=True, exist_ok=True)
    transcription.write_text("[00:00:01] bonjour\n", encoding="utf-8")
    return chemin


def _fichier(guid: str) -> dict | None:
    chemin = common.bandeaux_path_for(SOURCE, guid)
    return json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else None


def _poser(guid: str, donnees) -> None:
    chemin = common.bandeaux_path_for(SOURCE, guid)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(donnees if isinstance(donnees, str) else json.dumps(donnees), encoding="utf-8")


def _lire(racine, *, parts=(0, 0, 30, 30, 0, 0), textes=None, une=False, guid=None, state=None, **doublures):
    """Joue `lire` avec des doublures ; rend (code, appels) où `appels` note ce que l'étape a demandé."""
    appels = SimpleNamespace(urls=[], dossiers=[], images=[])

    def telecharger(url, dossier):
        appels.urls.append(url)
        appels.dossiers.append(dossier)
        return dossier / "video.mp4"

    def passage(video, dossier):
        for seconde in bandeaux.secondes_a_lire(list(parts)):
            (dossier / f"{seconde}.ppm").write_bytes(b"image")
        return list(parts)

    def tesseract(image):
        assert image.read_bytes() == b"image"  # l'étape donne le chemin du PPM que le passage a écrit
        appels.images.append(int(image.stem))
        if textes is not None:
            return textes.get(int(image.stem), "")
        return TEXTE if int(image.stem) in (2, 3) else ""

    code = lb.lire(SOURCE, state if state is not None else tne.load_state(SOURCE),
                   tne._transcrits(SOURCE), une=une, guid=guid,
                   **{"telecharger": telecharger, "passage": passage, "tesseract": tesseract, **doublures})
    return code, appels


def _echoue(exception):
    def double(*_a, **_k):
        raise exception
    return double


# ===== common : le chemin ===================================================
def test_le_chemin_des_bandeaux_est_sous_output_bandeaux_et_pas_sous_audio(contenu):
    chemin = common.bandeaux_path_for(SOURCE, "yt-Ab/c")
    assert chemin == common.OUTPUT_DIR / "bandeaux" / SOURCE / f"{common.slugify('yt-Ab/c')}.json"
    assert common.AUDIO_DIR not in chemin.parents


# ===== la table d'états : ce que `lire-bandeaux` écrit ======================
def test_youtube_lecture_reussie_ecrit_lu_et_le_dossier_temporaire_disparait(contenu):
    _episode(contenu, "yt-a")

    code, appels = _lire(contenu)

    assert code == 0
    assert _fichier("yt-a") == {"v": 1, "etat": "lu", "bandeaux": [
        {"debut": 2, "fin": 3, "titre": "TASK", "acces": "SPECTACLE DISPONIBLE SUR LA TV"}]}
    assert appels.urls == [URL] and sorted(appels.images) == [1, 2, 3, 4]
    assert common.OUTPUT_DIR not in appels.dossiers[0].parents and not appels.dossiers[0].exists()


def test_l_etape_analyse_les_lectures_par_cadres_titre_entier_et_promo_ecartee(contenu, caplog):
    """Décision du 1/12/2026 : la ligne 1 est le titre entier (l'ancienne analyse coupait « SPECTACLE »), et le code promotionnel
    (accès « VALABLE… CODES ») n'est pas un bandeau ; la promo, expliquée, n'est pas non plus un accès inconnu."""
    _episode(contenu, "yt-a")
    moliere = "MOLIÈRE SPECTACLE\nAU THÉÂTRE"
    promo = "UNBONMOMENT20\nPRO RE VALABLE DANS LA LIMITE DES CODES DISPONIBLES"

    with caplog.at_level("WARNING"):
        _lire(contenu, parts=[0, 0, 30, 30, 0, 0, 0, 0, 0, 0, 30, 30, 0],
              textes={2: moliere, 3: moliere, 10: promo, 11: promo})

    assert _fichier("yt-a")["bandeaux"] == [{"debut": 2, "fin": 3, "titre": "MOLIÈRE SPECTACLE", "acces": "AU THÉÂTRE"}]
    assert "inconnu" not in caplog.text


def test_les_acces_inconnus_sont_ecrits_au_journal_avec_le_nombre_de_secondes(contenu, caplog):
    """Décision du 1/12/2026 : ce que `ACCES` ne connaît pas (ici, à plus de 3 s du bandeau) se lit au journal, pas dans le fichier."""
    _episode(contenu, "yt-a")

    with caplog.at_level("WARNING"):
        _lire(contenu, parts=[30, 0, 0, 0, 0, 0, 0, 0, 0, 30, 0],
              textes={0: TEXTE, 1: TEXTE, 8: "AUTRE TITRE\nAUTRE FORMAT", 9: "AUTRE TITRE\nFORMAT INCONNU DU 12",
                      10: "AUTRE TITRE\nFORMAT INCONNU DU 12"})

    assert [b["debut"] for b in _fichier("yt-a")["bandeaux"]] == [0]
    # Trois secondes, deux accès distincts : le journal dit les deux nombres sans les confondre.
    assert "Bandeaux de yt-a : 3 seconde(s) lue(s) dont l'accès est inconnu : AUTRE FORMAT | FORMAT INCONNU DU 12" \
        in caplog.text


def test_une_lecture_sans_aucun_bandeau_s_ecrit_lu_avec_une_liste_vide(contenu, caplog):
    _episode(contenu, "yt-a")

    with caplog.at_level("WARNING"):
        _lire(contenu, parts=[0] * 100)

    assert _fichier("yt-a") == {"v": 1, "etat": "lu", "bandeaux": []}
    assert "aucun bandeau" not in caplog.text  # moins d'une heure : normal


def test_un_episode_d_une_heure_sans_bandeau_ecrit_un_avertissement(contenu, caplog):
    _episode(contenu, "yt-a")

    with caplog.at_level("WARNING"):
        _lire(contenu, parts=[0] * 3600)

    assert _fichier("yt-a") == {"v": 1, "etat": "lu", "bandeaux": []}
    assert "aucun bandeau lu" in caplog.text and "yt-a" in caplog.text


def test_un_episode_d_une_heure_avec_un_bandeau_n_avertit_pas(contenu, caplog):
    _episode(contenu, "yt-a")

    with caplog.at_level("WARNING"):
        _lire(contenu, parts=[0, 0, 30, 30] + [0] * 3600)

    assert len(_fichier("yt-a")["bandeaux"]) == 1 and "aucun bandeau" not in caplog.text


def test_transcrit_depuis_acast_s_ecrit_sans_et_rien_n_est_telecharge(contenu):
    _episode(contenu, "yt-a", transcriptSource="acast")

    code, appels = _lire(contenu)

    assert code == 0 and appels.urls == []
    assert _fichier("yt-a") == {"v": 1, "etat": "sans", "raison": "minutages d'Acast"}


def test_sans_youtube_url_s_ecrit_sans(contenu):
    _episode(contenu, "yt-a", youtubeUrl="")

    code, appels = _lire(contenu)

    assert code == 0 and appels.urls == []
    assert _fichier("yt-a") == {"v": 1, "etat": "sans", "raison": "pas de vidéo"}


def test_une_video_retiree_ou_privee_s_ecrit_sans_des_le_premier_refus(contenu):
    _episode(contenu, "yt-a")

    code, _ = _lire(contenu, telecharger=_echoue(lb.EchecDefinitif("vidéo retirée ou privée : Private video")))

    assert code == 0
    assert _fichier("yt-a") == {"v": 1, "etat": "sans", "raison": "vidéo retirée ou privée : Private video"}


def test_un_echec_passager_ecrit_a_reprendre_puis_trois_echecs_ecrivent_sans(contenu):
    _episode(contenu, "yt-a")
    panne = _echoue(lb.EchecPassager("429 Too Many Requests"))

    for essais in (1, 2):
        assert _lire(contenu, telecharger=panne)[0] == 0
        assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": essais,
                                    "raison": "429 Too Many Requests"}
    assert _lire(contenu, telecharger=panne)[0] == 0

    assert _fichier("yt-a") == {"v": 1, "etat": "sans", "raison": "3 échecs : 429 Too Many Requests"}


@pytest.mark.parametrize("double", ["passage", "tesseract"])
def test_ffmpeg_ou_tesseract_coupe_est_un_echec_passager(contenu, double):
    _episode(contenu, "yt-a")

    code, _ = _lire(contenu, **{double: _echoue(lb.EchecPassager(f"{double} coupé"))})

    assert code == 0
    assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": f"{double} coupé"}


def test_un_resultat_hors_forme_est_un_echec_passager_et_pas_une_attente_sans_fin(contenu):
    """Plus de 1 000 bandeaux de bruit : le fichier serait refusé ; l'épisode ne doit pas attendre pour toujours."""
    _episode(contenu, "yt-a")
    parts = [30, 0, 0, 0, 0] * 1001  # un bandeau toutes les 5 s : plus de 3 s d'écart, donc 1 001 bandeaux
    texte = "TASK\nSPECTACLE DISPONIBLE"

    _lire(contenu, parts=parts, textes={s: texte for s in range(0, len(parts), 5)})

    assert _fichier("yt-a")["etat"] == "a-reprendre"
    assert "hors forme" in _fichier("yt-a")["raison"]


def test_une_erreur_de_programme_remonte_et_le_dossier_temporaire_disparait(contenu):
    _episode(contenu, "yt-a")
    appels = SimpleNamespace(dossier=None)

    def casse(url, dossier):
        appels.dossier = dossier
        raise ZeroDivisionError("bogue")

    with pytest.raises(ZeroDivisionError):
        _lire(contenu, telecharger=casse)

    assert appels.dossier is not None and not appels.dossier.exists()
    assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": 1,
                                "raison": "lecture interrompue par ZeroDivisionError : bogue"}


COMMENCEE = "lecture commencée, pas finie"
TROISIEME = {"v": 1, "etat": "sans", "raison": "3 essais : lecture commencée, jamais finie"}


@pytest.mark.parametrize(("coupure", "raison", "troisieme"), [
    # Une coupure ne peut rien écrire de plus que le début ; une exception ordinaire laisse sa cause (F-d, ménage).
    (KeyboardInterrupt(), COMMENCEE, TROISIEME),
    (SystemExit(124), COMMENCEE, TROISIEME),
    (MemoryError(), "lecture interrompue par MemoryError",
     {"v": 1, "etat": "sans", "raison": "3 essais : lecture interrompue par MemoryError"}),
    (ZeroDivisionError("bogue"), "lecture interrompue par ZeroDivisionError : bogue",
     {"v": 1, "etat": "sans", "raison": "3 essais : lecture interrompue par ZeroDivisionError : bogue"}),
], ids=["interruption", "borne", "memoire", "exception"])
def test_e1_une_lecture_coupee_compte_comme_un_essai_et_le_troisieme_donne_sans(contenu, coupure, raison, troisieme):
    """E1 (tour 1) : une coupure ou une exception ne laissait aucun fichier, donc aucun essai ; l'épisode restait à lire sans fin (dans la V1, où l'extraction attend, il la bloquait)."""
    _episode(contenu, "yt-a")

    for essais in (1, 2):
        with pytest.raises(type(coupure)):
            _lire(contenu, telecharger=_echoue(coupure))
        assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": essais, "raison": raison}
        assert _en_attente()
    with pytest.raises(type(coupure)):
        _lire(contenu, telecharger=_echoue(coupure))

    assert _fichier("yt-a") == troisieme
    assert not _en_attente()
    assert lb.a_lire(SOURCE, tne._transcrits(SOURCE), tne.load_state(SOURCE)) == []  # le tour suivant ne le relit pas


def test_e1_apres_deux_coupures_un_succes_donne_lu_et_le_troisieme_essai_n_est_pas_perdu(contenu):
    _episode(contenu, "yt-a")
    for _ in range(2):
        with pytest.raises(KeyboardInterrupt):
            _lire(contenu, telecharger=_echoue(KeyboardInterrupt()))

    _, appels = _lire(contenu)

    assert appels.urls == [URL] and _fichier("yt-a")["etat"] == "lu"
    assert not _en_attente()


def test_e1_apres_une_coupure_un_echec_passager_continue_le_compte(contenu):
    _episode(contenu, "yt-a")
    with pytest.raises(SystemExit):
        _lire(contenu, telecharger=_echoue(SystemExit(124)))

    _lire(contenu, telecharger=_echoue(lb.EchecPassager("429")))
    assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"}
    _lire(contenu, telecharger=_echoue(lb.EchecPassager("429")))
    assert _fichier("yt-a") == {"v": 1, "etat": "sans", "raison": "3 échecs : 429"}


def test_e1_la_trace_du_debut_est_ecrite_avant_le_telechargement(contenu):
    _episode(contenu, "yt-a")
    vu = []

    def telecharger(url, dossier):
        vu.append(_fichier("yt-a"))
        raise lb.EchecPassager("x")

    _lire(contenu, telecharger=telecharger)

    assert vu == [{"v": 1, "etat": "a-reprendre", "essais": 1, "raison": COMMENCEE}]


def test_un_fichier_illisible_au_moment_de_relire_les_essais_repart_a_zero_et_le_dit(contenu, caplog):
    _episode(contenu, "yt-a")
    _poser("yt-a", "{pas du json")

    with caplog.at_level("WARNING"):
        assert lb._essais_avant(SOURCE, "yt-a") == 0

    assert "yt-a" in caplog.text and "repart à 0 essai" in caplog.text


def test_les_essais_precedents_sont_relus_dans_le_fichier(contenu):
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "x"})
    assert lb._essais_avant(SOURCE, "yt-a") == 2
    assert lb._essais_avant(SOURCE, "yt-absent") == 0


def test_l_ecriture_refuse_un_contenu_hors_forme(contenu):
    with pytest.raises(ValueError, match="hors forme"):
        lb._ecrire(SOURCE, "yt-a", {"v": 1, "etat": "lu"})
    assert _fichier("yt-a") is None


# ===== un épisode par appel, l'ordre, --guid ================================
def test_une_ne_lit_qu_un_episode_et_les_echecs_passent_apres_les_autres(contenu):
    for guid in ("yt-a", "yt-b", "yt-c"):
        _episode(contenu, guid)
    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"})

    assert _lire(contenu, une=True)[1].urls == [URL]
    assert _fichier("yt-b")["etat"] == "lu" and _fichier("yt-c") is None
    assert _fichier("yt-a")["etat"] == "a-reprendre"  # pas touché : d'autres passent d'abord

    _lire(contenu, une=True)
    assert _fichier("yt-c")["etat"] == "lu"
    _lire(contenu, une=True)
    assert _fichier("yt-a")["etat"] == "lu"  # puis la reprise


def test_sans_une_tous_les_episodes_en_attente_sont_lus_et_un_extrait_est_laisse(contenu):
    _episode(contenu, "yt-a")
    _episode(contenu, "yt-b")
    _episode(contenu, "yt-extrait")
    state = tne.load_state(SOURCE)
    state["extracted"].append("yt-extrait")

    _lire(contenu, state=state)

    assert _fichier("yt-a") and _fichier("yt-b") and _fichier("yt-extrait") is None


def test_remede_effacer_le_fichier_puis_relancer_avec_guid_relit_un_episode_deja_extrait(contenu):
    """F8 : le remède du plan, joué dans l'état qu'il décrit (épisode extrait, fichier `lu` à refaire)."""
    _episode(contenu, "yt-a")
    state = tne.load_state(SOURCE)
    state["extracted"].append("yt-a")
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": []})

    _, appels = _lire(contenu, guid="yt-a", state=state)
    assert appels.urls == [] and _fichier("yt-a")["bandeaux"] == []  # un fichier lu n'est pas relu

    common.bandeaux_path_for(SOURCE, "yt-a").unlink()
    _, appels = _lire(contenu, guid="yt-a", state=state)

    assert appels.urls == [URL] and len(_fichier("yt-a")["bandeaux"]) == 1


def test_guid_garde_la_condition_transcrit_depuis_youtube_et_dit_pourquoi_il_ne_lit_pas(contenu, caplog):
    _episode(contenu, "yt-acast", transcriptSource="acast")

    with caplog.at_level("ERROR"):
        code, appels = _lire(contenu, guid="yt-acast")
        _lire(contenu, guid="yt-inconnu")

    assert code == 0 and appels.urls == [] and _fichier("yt-acast") is None
    assert "yt-acast" in caplog.text and "yt-inconnu" in caplog.text


def test_guid_ne_lit_que_cet_episode(contenu):
    _episode(contenu, "yt-a")
    _episode(contenu, "yt-b")

    _lire(contenu, guid="yt-b")

    assert _fichier("yt-a") is None and _fichier("yt-b")["etat"] == "lu"


# ===== la règle d'attente (`attend`, copie de la V1 : l'extraction de la V2 ne l'appelle plus, 1/12/2026) ============
def _en_attente(guid: str = "yt-a") -> bool:
    return lb.attend(SOURCE, guid)


def test_attend_tant_que_le_fichier_manque_ou_est_a_reprendre(contenu):
    _episode(contenu, "yt-a")
    assert _en_attente()

    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"})
    assert _en_attente()


@pytest.mark.parametrize("fichier", [{"v": 1, "etat": "lu", "bandeaux": []},
                                     {"v": 1, "etat": "sans", "raison": "pas de vidéo"}])
def test_attend_est_faux_quand_le_fichier_est_lu_ou_sans(contenu, fichier):
    _episode(contenu, "yt-a")
    _poser("yt-a", fichier)

    assert not _en_attente()


def test_attend_cesse_apres_la_lecture_d_un_episode_acast(contenu):
    _episode(contenu, "yt-a", transcriptSource="acast")
    assert _en_attente()

    _lire(contenu)

    assert not _en_attente()


# ===== la ligne de commande =================================================
def test_les_etapes_sont_dans_l_ordre_de_la_chaine():
    etapes = list(tne.STEPS)
    assert etapes.index("transcrire") < etapes.index("a-lire-bandeaux") < etapes.index("lire-bandeaux")
    assert etapes.index("lire-bandeaux") < etapes.index("a-extraire") < etapes.index("extraire")
    assert "a-lire-bandeaux" in tne.SONDES


def test_la_sonde_repond_par_son_code_de_sortie(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")  # B2b : la lecture est derrière l'interrupteur
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 1
    _episode(contenu, "yt-a")
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": []})
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 1


def test_la_ligne_de_commande_rend_0_apres_un_echec_passager_et_pas_apres_une_exception(contenu, monkeypatch):
    """F-3 (tour 1) : le code que le tour lit (`tour-v2.sh`, T14), joué par la vraie ligne de commande."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a")
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"}

    monkeypatch.setattr(lb, "_telecharger", _echoue(ZeroDivisionError("bogue")))
    with pytest.raises(ZeroDivisionError):  # le processus sort en code 1 : T14, l'alerte, et l'essai déjà compté
        tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"])
    assert _fichier("yt-a")["essais"] == 2


def test_la_ligne_de_commande_lit_un_episode_avec_une_et_guid(contenu, monkeypatch):
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a", transcriptSource="acast")
    _episode(contenu, "yt-b", transcriptSource="acast")

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert [_fichier(g) is not None for g in ("yt-a", "yt-b")].count(True) == 1

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--guid", "yt-b"]) == 0
    assert _fichier("yt-b") is None  # Acast : --guid garde « transcrit depuis YouTube »


def test_la_ligne_de_commande_ne_reecrit_pas_l_etat_qu_un_passage_a_change_pendant_la_lecture(contenu, monkeypatch):
    """T1-1 (jumeau de la V1) : la lecture dure des minutes sans le verrou de la chaîne (un écrivain de l'état comme `importer_publication` peut passer pendant ce temps) et ne touche pas à l'état, donc ne le sauve pas."""
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    _episode(contenu, "yt-a")

    def telecharger_pendant_un_passage(url, dossier):
        etat = tne.load_state(SOURCE)  # un passage extrait yt-y pendant que la lecture tourne
        etat["extracted"].append("yt-y")
        tne.save_state(SOURCE, etat)
        raise lb.EchecPassager("429")

    monkeypatch.setattr(lb, "_telecharger", telecharger_pendant_un_passage)

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0

    assert _fichier("yt-a")["etat"] == "a-reprendre"
    assert tne.load_state(SOURCE)["extracted"] == ["yt-y"]
