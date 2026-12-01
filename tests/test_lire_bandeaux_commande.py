"""Tests des cas de `lire_bandeaux.py` qui passent par la chaîne : `a_extraire`, la commande, `--une` et `--guid`.

Demande d'Étienne du 1/12/2026 (lecture des bandeaux dans la V1, tranche B3a), cas copiés de la V2 et adaptés : la
fixture `contenu` met l'interrupteur `RECO_BANDEAUX=1` (sans lui, `a_extraire` n'attend rien), et `_en_attente` joue
`traiter_nouveaux_episodes.a_extraire` de la V1. Les cas qui n'en ont pas besoin sont dans `test_lire_bandeaux.py`.
"""
from __future__ import annotations

import json

import pytest

import common
import lire_bandeaux as lb
import traiter_nouveaux_episodes as tne
from test_lire_bandeaux import SOURCE, URL, _echoue, _episode, _fichier, _lire, _poser

COMMENCEE = "lecture commencée, pas finie"
TROISIEME = {"v": 1, "etat": "sans", "raison": "3 essais : lecture commencée, jamais finie"}


@pytest.fixture
def contenu(tmp_path, monkeypatch):
    """Comme celle de `test_lire_bandeaux.py`, avec l'interrupteur mis."""
    for nom, sous in (("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    monkeypatch.setenv("RECO_BANDEAUX", "1")
    return tmp_path


def _en_attente(guid: str = "yt-a") -> bool:
    return guid not in [e["guid"] for _, e in tne.a_extraire(SOURCE, tne.load_state(SOURCE))]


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
    """E1 (tour 1) : une coupure ou une exception ne laissait aucun fichier, donc aucun essai ; l'épisode bloquait l'extraction sans fin."""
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


# ===== l'attente de l'extraction ===========================================
def test_l_extraction_attend_tant_que_le_fichier_manque_ou_est_a_reprendre(contenu):
    _episode(contenu, "yt-a")
    assert _en_attente()

    _poser("yt-a", {"v": 1, "etat": "a-reprendre", "essais": 2, "raison": "429"})
    assert _en_attente()


@pytest.mark.parametrize("fichier", [{"v": 1, "etat": "lu", "bandeaux": []},
                                     {"v": 1, "etat": "sans", "raison": "pas de vidéo"}])
def test_l_extraction_part_quand_le_fichier_est_lu_ou_sans(contenu, fichier):
    _episode(contenu, "yt-a")
    _poser("yt-a", fichier)

    assert not _en_attente()


def test_un_episode_deja_extrait_n_est_ni_a_lire_ni_a_extraire(contenu):
    _episode(contenu, "yt-a")
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": []})
    state = tne.load_state(SOURCE)
    state["extracted"].append("yt-a")

    assert tne.a_extraire(SOURCE, state) == [] and lb.a_lire(SOURCE, tne._transcrits(SOURCE), state) == []


def test_de_la_lecture_a_l_extraction_un_episode_acast_ne_perd_pas_un_tour(contenu):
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


def test_la_sonde_repond_par_son_code_de_sortie(contenu):
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3  # rien à lire : 3, jamais 1 (T1-3)
    _episode(contenu, "yt-a")
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 0
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": []})
    assert tne.main(["a-lire-bandeaux", "--source", SOURCE]) == 3


def test_la_ligne_de_commande_rend_0_apres_un_echec_passager_et_pas_apres_une_exception(contenu, monkeypatch):
    """F-3 (tour 1) : le code que le passage lit, joué par la vraie ligne de commande."""
    _episode(contenu, "yt-a")
    monkeypatch.setattr(lb, "_telecharger", _echoue(lb.EchecPassager("429")))

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert _fichier("yt-a") == {"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "429"}

    monkeypatch.setattr(lb, "_telecharger", _echoue(ZeroDivisionError("bogue")))
    with pytest.raises(ZeroDivisionError):  # le processus sort en code 1 : l'échec est noté, et l'essai déjà compté
        tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"])
    assert _fichier("yt-a")["essais"] == 2


def test_la_ligne_de_commande_lit_un_episode_avec_une_et_guid(contenu):
    _episode(contenu, "yt-a", transcriptSource="acast")
    _episode(contenu, "yt-b", transcriptSource="acast")

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--une"]) == 0
    assert [_fichier(g) is not None for g in ("yt-a", "yt-b")].count(True) == 1

    assert tne.main(["lire-bandeaux", "--source", SOURCE, "--notify", "none", "--guid", "yt-b"]) == 0
    assert _fichier("yt-b") is None  # Acast : --guid garde « transcrit depuis YouTube »


# ===== le `stat` qui échoue pendant le signalement d'un fichier abîmé =========
def test_fichier_bandeaux_dit_un_fichier_abime_une_fois_meme_si_stat_echoue(contenu, caplog, monkeypatch):
    """Un fichier abîmé dont `stat` échoue (disparu entre deux appels) se signale quand même, une fois."""
    class Fantome:
        def exists(self):
            return True

        def stat(self):
            raise OSError("disparu")

        def __str__(self):
            return "fantome.json"

    monkeypatch.setattr(common, "bandeaux_path_for", lambda *_: Fantome())
    monkeypatch.setattr(common, "read_json", _echoue(json.JSONDecodeError("pas du json", "", 0)))

    with caplog.at_level("WARNING"):
        assert lb.fichier_bandeaux(SOURCE, "yt-fantome") is None
        assert lb.fichier_bandeaux(SOURCE, "yt-fantome") is None

    lignes = [r.getMessage() for r in caplog.records if "yt-fantome" in r.getMessage()]
    assert len(lignes) == 1 and "illisible" in lignes[0] and "lu comme sans bandeaux" in lignes[0], lignes


def test_bandeaux_lus_rend_ceux_d_un_fichier_lu_et_rien_sans_fichier_ni_avertissement(contenu, caplog):
    """La lecture commune de l'extraction et de la relecture : `lu` rend ses bandeaux, absent ou `sans` rend `[]`, sans rien dire."""
    un = {"debut": 2, "fin": 3, "titre": "TASK", "acces": "SPECTACLE DISPONIBLE SUR LA TV"}
    _poser("yt-a", {"v": 1, "etat": "lu", "bandeaux": [un]})
    _poser("yt-b", {"v": 1, "etat": "sans", "raison": "pas de vidéo"})

    with caplog.at_level("INFO"):
        assert lb.bandeaux_lus(SOURCE, "yt-a") == [un]
        assert lb.bandeaux_lus(SOURCE, "yt-b") == [] and lb.bandeaux_lus(SOURCE, "yt-c") == []

    assert caplog.text == ""
