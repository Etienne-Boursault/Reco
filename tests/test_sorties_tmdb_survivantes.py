"""`sorties_tmdb.py` : les cas que les mutations de BV-4b-2 ont montrés absents des autres fichiers de test (9/12/2026).

Chaque test nomme la mutation qui le fait rougir (P13, P15, P16, P17, P22, P23, P27, P32, P40, P78, P172, P186, P201 : le script
`bv4b2-mutations.mjs`, passage du commit `71a6b238`) : une règle de choix des dates, une garde de cadence, un plafond, un repli. Mêmes
aides que `test_sorties_tmdb.py` ; aucun appel réseau, aucune horloge réelle (l'instant est injecté). Attendus écrits en dur (F6).
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta

import pytest

from _sorties_tmdb_aides import (
    AUJOURDHUI,
    CLE,
    MIDI,
    FausseSession,
    _jour,
    creer_dossiers,
    film_fr,
    lancer,
    lu,
    poser,
    reco,
    serie,
)


@pytest.fixture
def dossiers(tmp_path):
    return creer_dossiers(tmp_path)


def _etat(dossiers, etat: dict) -> None:
    dossiers[1].parent.mkdir(parents=True, exist_ok=True)
    dossiers[1].write_text(json.dumps(etat), encoding="utf-8")


def _film_a_sorties(*sorties: tuple[str, int]) -> dict:
    """Charge de `/movie/<id>/release_dates` : plusieurs sorties françaises `(jour, type TMDB)` dans un même pays."""
    return {"results": [{"iso_3166_1": "FR", "release_dates": [{"release_date": f"{jour}T00:00:00.000Z", "type": genre}
                                                                  for jour, genre in sorties]}]}


# --- Quelle date TMDB retient-on ? ------------------------------------------------------------------------------------------------

def test_p13_une_serie_au_prochain_episode_connu_est_reinterrogee_des_le_lendemain(dossiers):
    """Une série dont le prochain épisode est connu se revérifie chaque jour (la date peut bouger) ; seule une série finie attend 7 jours."""
    poser(dossiers[0], reco("s1", tmdb="21", genre="tv"))
    session = FausseSession({"/tv/21": serie({"air_date": _jour(30), "season_number": 2, "episode_number": 5})})
    lancer(dossiers, session)
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=1))
    assert session.appels == ["/tv/21", "/tv/21"]


def test_p15_entre_deux_sorties_en_salle_en_france_la_premiere_l_emporte(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": _film_a_sorties((_jour(9), 3), (_jour(4), 3))}))
    assert [e["date"] for e in lu(dossiers)["liste"]] == [_jour(4)]


@pytest.mark.parametrize("type_salle", [1, 2, 3])
@pytest.mark.parametrize("type_autre", [4, 5, 6])
def test_p16_la_sortie_en_salle_l_emporte_sur_une_numerique_plus_proche(dossiers, type_salle, type_autre):
    """Types TMDB 1 à 3 : en salle (première, limitée, large) ; 4 à 6 : numérique, physique, télévision."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    charge = _film_a_sorties((_jour(3), type_autre), (_jour(10), type_salle))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": charge}))
    assert [e["date"] for e in lu(dossiers)["liste"]] == [_jour(10)]


def test_p17_la_date_mondiale_est_la_plus_ancienne_et_arrete_les_appels_au_bout_d_un_an(dossiers):
    poser(dossiers[0], reco("r1", tmdb="11"))
    charge = film_fr(_jour(5), mondiale=_jour(-400))
    charge["results"].append({"iso_3166_1": "GB", "release_dates": [{"release_date": f"{_jour(-100)}T00:00:00.000Z", "type": 3}]})
    session = FausseSession({"/movie/11/release_dates": charge})
    lancer(dossiers, session)
    assert lu(dossiers)["vus"]["r1"]["mondiale"] == _jour(-400)
    lancer(dossiers, session, maintenant=MIDI + timedelta(days=1))
    assert session.appels == ["/movie/11/release_dates"]  # sorti dans le monde il y a plus d'un an : plus interrogé


# --- Quelles recos sont interrogées, et ce que la liste dit d'elles ---------------------------------------------------------------

@pytest.mark.parametrize("ident", ["absent", "", None])
def test_p22_une_reco_validee_sans_identifiant_est_ecartee_sans_appel_ni_plantage(dossiers, ident):
    sans_id = reco("x", tmdb="11")
    if ident == "absent":
        del sans_id["id"]
    else:
        sans_id["id"] = ident
    (dossiers[0] / "sans-id.json").write_text(json.dumps(sans_id), encoding="utf-8")
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(5))})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert session.appels == [] and (sortie["interroges"], sortie["illisibles"], sortie["liste"], sortie["vus"]) == (0, 0, [], {})


def test_p23_un_film_a_identifiant_tmdb_et_sortie_annoncee_a_la_main_n_est_pas_interroge(dossiers):
    poser(dossiers[0], reco("f1", tmdb="11", titre="Annoncé", releaseDate=_jour(10)))
    session = FausseSession({"/movie/11/release_dates": film_fr(_jour(40))})
    assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert session.appels == [] and sortie["interroges"] == 0 and sortie["vus"] == {}
    assert sortie["liste"] == [{"id": "f1", "titre": "Annoncé", "date": _jour(10), "detail": None, "origine": "annoncee"}]


def test_p27_un_titre_garde_ses_deux_cents_premiers_caracteres(dossiers):
    poser(dossiers[0], reco("a1", titre="y" * 250, releaseDate=_jour(10), types=["album"]))
    lancer(dossiers, FausseSession())
    assert [e["titre"] for e in lu(dossiers)["liste"]] == ["y" * 200]


def test_p32_la_memoire_d_une_reco_disparue_du_corpus_s_efface(dossiers):
    poser(dossiers[0], reco("presente", tmdb="11"))
    ancien = {"date": _jour(5), "detail": None, "mondiale": None, "verifie": "2026-12-01"}
    _etat(dossiers, {"jour": "2026-12-01", "vus": {"disparue": ancien}})
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    sortie = lu(dossiers)
    assert list(sortie["vus"]) == ["presente"]
    assert [e["id"] for e in sortie["liste"]] == ["presente"]  # une reco disparue ne reste pas à l'affiche non plus


# --- La cadence : une journée faite ne se rejoue pas --------------------------------------------------------------------------------

def test_p40_une_journee_faite_ne_relit_ni_la_cle_ni_ne_reecrit_le_fichier(dossiers):
    """Sans la garde, le second passage du jour relirait la clé (code 3 si elle manque) et réécrirait `genere` : les fiches du jour ne sont
    pas rappelées (leur `verifie`), de sorte que les appels seuls ne montrent pas la garde."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    lancer(dossiers, FausseSession({"/movie/11/release_dates": film_fr(_jour(5))}))
    ecrit = dossiers[1].read_bytes()

    def sans_cle() -> str:
        raise RuntimeError("absente")

    apres = MIDI + timedelta(hours=3)  # même jour de Paris
    assert lancer(dossiers, FausseSession(), cle=sans_cle, maintenant=apres) == 0
    assert dossiers[1].read_bytes() == ecrit


# --- Le fichier du passage d'avant et les réponses malformées -----------------------------------------------------------------------

@pytest.mark.parametrize("heure", [MIDI, datetime(2026, 12, 3, 2, 0, tzinfo=UTC)])  # 9 h à Paris, puis 3 h le lendemain (avant l'ouverture)
def test_p172_un_ancien_fichier_sans_panne_dont_quelques_fiches_seulement_ont_echoue_n_est_pas_une_panne(dossiers, heure):
    """Un fichier écrit avant le tour 2 n'a pas `panne` : 1 fiche en échec sur 3 ne vaut pas « TMDB en panne » (journée faite, code 0)."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    _etat(dossiers, {"jour": AUJOURDHUI.isoformat(), "interroges": 3, "echecs": 1, "complet": True, "illisibles": 0, "liste": [], "vus": {}})
    session = FausseSession()  # un appel lèverait `KeyError` : il n'y en a aucun à faire
    assert lancer(dossiers, session, maintenant=heure) == 0 and session.appels == []


@pytest.mark.parametrize("charge", [{"results": ["FR"]},
                                    {"results": [{"iso_3166_1": "FR", "release_dates": ["2026-12-10"]}]}])
def test_p186_une_charge_dont_un_element_n_est_pas_un_objet_compte_pour_cette_fiche_seule(dossiers, caplog, charge):
    """`'FR'.get(…)` lève `AttributeError` : ce n'est ni `ValueError` ni `TypeError`, et ne doit pas perdre tout le passage."""
    poser(dossiers[0], reco("r1", tmdb="11"), reco("r2", tmdb="12"))
    session = FausseSession({"/movie/11/release_dates": charge, "/movie/12/release_dates": film_fr(_jour(5))})
    with caplog.at_level(logging.WARNING):
        assert lancer(dossiers, session) == 0
    sortie = lu(dossiers)
    assert (sortie["interroges"], sortie["echecs"], sortie["panne"]) == (2, 1, False)
    assert [e["id"] for e in sortie["liste"]] == ["r2"]
    assert "r1" in caplog.text and "AttributeError" in caplog.text


@pytest.mark.parametrize("etat", [[], "texte", 3, {"vus": []}, {"vus": "x"}, {"vus": None}])
def test_p201_un_fichier_d_etat_de_forme_inattendue_n_est_pas_ecrase_et_rend_1(dossiers, etat):
    poser(dossiers[0], reco("r1", tmdb="11"))
    _etat(dossiers, etat)
    avant = dossiers[1].read_bytes()
    session = FausseSession()
    assert lancer(dossiers, session) == 1
    assert session.appels == [] and dossiers[1].read_bytes() == avant


# --- La clé coupée par la borne du corps ---------------------------------------------------------------------------------------------

def test_p78_la_cle_a_cheval_sur_la_coupe_du_corps_n_en_laisse_aucun_morceau_au_journal(dossiers, caplog):
    """Le corps de l'erreur est coupé à 200 caractères ; la clé commence au 189e (12 caractères avant la coupe). Expurgée d'abord, elle disparaît
    entière ; coupée d'abord, il en resterait un morceau, que `CLE not in …` ne verrait pas."""
    poser(dossiers[0], reco("r1", tmdb="11"))
    debut = len('{"status_message": "')
    corps = {"status_message": "x" * (188 - debut) + CLE}
    assert len(json.dumps(corps)) > 200 and json.dumps(corps).index(CLE) == 188
    with caplog.at_level(logging.DEBUG):
        lancer(dossiers, FausseSession({"/movie/11/release_dates": (401, corps)}))
    assert "401" in caplog.text and "…" in caplog.text
    assert CLE[:12] not in caplog.text and CLE[:12] not in dossiers[1].read_text(encoding="utf-8")

