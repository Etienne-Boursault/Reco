"""Tests de `mesure_bandeaux.py --reecouter` : la mesure payante de la réécoute des bandeaux (tranche F, décisions du
1/12/2026 à 15 h 48 et 15 h 50). Le client du modèle est un double (`_reecoute_fakes`) : aucun appel réel. L'option ne
doit écrire aucune carte, ni sous `--sortie`, hors son rendu : les attendus sont des lignes de texte écrites à la main.
"""
from __future__ import annotations

import io
import os
import shutil
import sqlite3
from types import SimpleNamespace

import pytest

import common
import mesure_bandeaux
import modeles_llm
from _reecoute_fakes import (
    CITATION_DUNE,
    CITATION_FOLAMOUR,
    FOLAMOUR,
    GAULLE,
    GUID,
    MODELE,
    SECOURS,
    SOURCE,
    Client,
    Introuvable,
    _bandeaux,
    _carte,
    _fiches,
    _reco,
    monter_depot,
)

depot = pytest.fixture(monter_depot)

FOLAMOUR_TROUVE = {**_reco("Docteur Folamour", CITATION_FOLAMOUR), "creator": "Stanley Kubrick"}
ENTETE = [
    "=== yt-a : 1 bandeaux, 0 cartes",
    "  libre  | — | écart — | 00:14:49-00:14:51 | écran « DOCTEUR FOLAMOUR 7 » | —",
    "  carte proposée : « DOCTEUR FOLAMOUR 7 » à 00:14:49 (1 bandeau(x))",
]
TOTAUX = [
    "TOTAUX : 1 bandeaux",
    "  fondus 0 : titre égal 0, ressemblance 0 (dont morceau commun seul 0), écart le plus grand 0 s",
    "  rappels 0",
    "  bruits 0",
    "  libres 1, cartes proposées 1",
]


@pytest.fixture(autouse=True)
def _modele(monkeypatch):
    monkeypatch.setenv(modeles_llm.ENV_MODELE, MODELE)


def _mesurer(client, *argv, factory=None) -> tuple[int, list[str]]:
    sortie = io.StringIO()
    code = mesure_bandeaux.main(["--source", SOURCE, "--guids", GUID, "--reecouter", *argv], sortie,
                                factory or (lambda: client))
    return code, sortie.getvalue().splitlines()


def _dossiers():
    """Tout ce que la mesure ne doit pas toucher : cartes, bandeaux, transcriptions, épisodes, sources (sauf son rendu et la
    base de télémétrie, qu'elle écrit)."""
    racine = common.OUTPUT_DIR.parent
    return {str(p): p.read_bytes() for p in racine.rglob("*")
            if p.is_file() and p.name != "reecoute.txt" and "telemetry" not in p.parts}


def test_un_groupe_trouve_montre_la_carte_proposee_et_le_cout(depot, metrics_db):
    _bandeaux(FOLAMOUR)
    client = Client([FOLAMOUR_TROUVE])

    code, lignes = _mesurer(client, "--sortie", str(common.OUTPUT_DIR))

    assert code == 0
    assert lignes == [
        *ENTETE,
        "  réécoute « DOCTEUR FOLAMOUR 7 » à 00:14:49 : retenue",
        "    carte proposée : « Docteur Folamour » | créateur Stanley Kubrick | minutage 00:14:42 | modèle claude-opus-5-5",
        f"    citation : « {CITATION_FOLAMOUR} »",
        *TOTAUX,
        "RÉÉCOUTE : 1 groupes",
        "  retenue 1, refusees 0, vide 0, echec 0, promo 0, sans_transcription 0",
        "  coût relevé : 1 appels, 100 jetons lus, 10 écrits, 0.0006 USD",
    ]
    assert (common.OUTPUT_DIR / "reecoute.txt").read_text(encoding="utf-8") == "\n".join(lignes) + "\n"
    assert os.environ["RECO_METRICS_DB"] == str(metrics_db)  # la base choisie par l'environnement est remise telle quelle


def test_un_groupe_refuse_dit_le_titre_et_la_raison(depot):
    _bandeaux(FOLAMOUR)
    client = Client([_reco("Dune", CITATION_DUNE)])

    _, lignes = _mesurer(client)

    assert lignes[3:5] == [
        "  réécoute « DOCTEUR FOLAMOUR 7 » à 00:14:49 : refusees",
        "    refusée : « Dune » (ne ressemble à aucun bandeau à créer)",
    ]
    assert lignes[-3:] == [
        "RÉÉCOUTE : 1 groupes",
        "  retenue 0, refusees 1, vide 0, echec 0, promo 0, sans_transcription 0",
        "  coût non relevé : télémétrie coupée (RECO_METRICS_ENABLED=0)",
    ]


def test_trois_groupes_retenue_echec_et_vide_s_additionnent(depot):
    _bandeaux(FOLAMOUR, GAULLE, {"debut": 2400, "fin": 2402, "titre": "DUNE", "acces": "VOD"})
    client = Client([FOLAMOUR_TROUVE], RuntimeError("panne"), [])

    _, lignes = _mesurer(client)

    assert [ligne for ligne in lignes if ligne.startswith("  réécoute")] == [
        "  réécoute « DOCTEUR FOLAMOUR 7 » à 00:14:49 : retenue",
        "  réécoute « LA BATAILLE DE GAULLE » à 00:26:43 : echec (panne)",
        "  réécoute « DUNE » à 00:40:00 : vide (sans œuvre à l'audio, ou réponse illisible)",
    ]
    assert lignes[-3:-1] == [
        "RÉÉCOUTE : 3 groupes",
        "  retenue 1, refusees 0, vide 1, echec 1, promo 0, sans_transcription 0",
    ]


def test_la_promo_de_l_emission_ne_fait_aucun_appel(depot, metrics_db):
    promo = {"debut": 889, "fin": 891, "titre": "UN BON MOMENT- ALBERT DUPONTEL, CE GRAND MAITRE DU CINEMA",
             "acces": "VOD"}
    _bandeaux(promo)
    client = Client()

    _, lignes = _mesurer(client)

    assert client.appels == []
    assert lignes[3] == ("  réécoute « UN BON MOMENT- ALBERT DUPONTEL, CE GRAND MAITRE DU CINEMA » à 00:14:49 : "
                         "promo (titre de la source)")
    assert lignes[-1] == "  coût relevé : aucun appel enregistré"


def test_aucune_carte_n_est_ecrite_et_la_base_habituelle_recoit_le_passage(depot, monkeypatch):
    _bandeaux(FOLAMOUR)
    carte = _carte("ds-1", "ds-1", "Autre carte", "00:01:00")
    shutil.copytree(common.OUTPUT_DIR, common.OUTPUT_DIR.parent / "ailleurs")
    monkeypatch.setenv("RECO_METRICS_ENABLED", "1")
    avant = _dossiers()

    code, _ = _mesurer(Client([FOLAMOUR_TROUVE]), "--sortie", str(common.OUTPUT_DIR.parent / "ailleurs"))

    assert code == 0 and _dossiers() == avant and list(_fiches()) == [carte.name]
    assert not (common.OUTPUT_DIR.parent / "ailleurs" / "telemetry").exists()  # pas sous `--sortie`
    base = sqlite3.connect(common.OUTPUT_DIR / "telemetry" / "reco_metrics.sqlite")
    try:
        assert base.execute("SELECT r.intent, s.stage, s.intent FROM workflow_runs r JOIN stage_attempts s "
                            "ON s.workflow_run_id = r.id").fetchall() == [
            ("experiment", "banner_relisten", "experiment")]
        assert base.execute("SELECT count(*) FROM llm_calls").fetchone() == (1,)
    finally:
        base.close()
    assert "RECO_METRICS_DB" not in os.environ  # remis comme avant


def test_sans_reecouter_la_sortie_ne_change_pas(depot):
    _bandeaux(FOLAMOUR)

    def refus():
        raise AssertionError("le client ne se crée pas sans --reecouter")

    sortie = io.StringIO()
    code = mesure_bandeaux.main(["--source", SOURCE, "--guids", GUID, "--sortie", str(common.OUTPUT_DIR)], sortie, refus)

    assert code == 0 and sortie.getvalue().splitlines() == [*ENTETE, *TOTAUX]
    assert not (common.OUTPUT_DIR / "reecoute.txt").exists()


def test_un_client_impossible_est_dit_et_rend_2(depot):
    _bandeaux(FOLAMOUR)

    def sans_cle():
        raise RuntimeError("ANTHROPIC_API_KEY manquante")

    code, lignes = _mesurer(None, factory=sans_cle)

    assert (code, lignes) == (2, ["Réécoute impossible : ANTHROPIC_API_KEY manquante"])


def test_un_modele_sans_tarif_est_dit_dans_le_cout(depot, metrics_db, monkeypatch):
    monkeypatch.setenv(modeles_llm.ENV_MODELE, "modele-sans-tarif")
    _bandeaux(FOLAMOUR)

    _, lignes = _mesurer(Client([FOLAMOUR_TROUVE]))

    assert lignes[-1] == "  coût relevé : 1 appels, 100 jetons lus, 10 écrits, inconnu (1 sans tarif)"


def test_le_cout_ne_compte_que_les_appels_du_passage(depot, metrics_db):
    _bandeaux(FOLAMOUR)

    _mesurer(Client([FOLAMOUR_TROUVE]))
    _, lignes = _mesurer(Client([FOLAMOUR_TROUVE]))  # la base habituelle garde le passage précédent

    assert lignes[-1] == "  coût relevé : 1 appels, 100 jetons lus, 10 écrits, 0.0006 USD"


def test_le_modele_est_celui_de_la_chaine_avec_son_secours(depot, monkeypatch):
    monkeypatch.setenv(modeles_llm.ENV_SECOURS, SECOURS)
    _bandeaux(FOLAMOUR)
    client = Client(Introuvable("modèle retiré"), [FOLAMOUR_TROUVE])
    lues = []
    client.models.retrieve = lambda modele: lues.append(modele) or SimpleNamespace(capabilities=None)

    _, lignes = _mesurer(client)

    assert [appel["model"] for appel in client.appels] == [MODELE, SECOURS]
    assert lues == [MODELE, SECOURS]
    assert lignes[4].endswith("| modèle claude-sonnet-5-5")
