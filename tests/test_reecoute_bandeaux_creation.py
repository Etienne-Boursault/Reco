"""Tests de `tools/reecoute_bandeaux.py` : la carte créée, le modèle de secours, les pannes et la télémétrie.

Décisions d'Étienne du 1/12/2026 (15 h 48 et 15 h 50). Les cas viennent des épisodes réels (S6-E10, S6-E11, S6-E07),
réécrits à la main et en dur : aucune donnée réelle. Le client du modèle est un double (`_reecoute_fakes`) : aucun appel
réel. Les attendus sont écrits en clair, jamais recalculés par le code testé.
"""
from __future__ import annotations

import json

import pytest

import bandeaux_v1
import common
import graphies
from _reecoute_fakes import (
    CITATION_DUNE,
    CITATION_FOLAMOUR,
    CITATION_GAULLE,
    FOLAMOUR,
    GAULLE,
    GUID,
    MODELE,
    SECOURS,
    SOURCE,
    TRANSCRIPTION,
    Client,
    Introuvable,
    _bandeaux,
    _carte,
    _fiches,
    _reco,
    _reecouter,
    _transcription,
    monter_depot,
)

depot = pytest.fixture(monter_depot)


# ===== les champs de la carte ==================================================
def test_les_champs_de_la_carte_creee(depot):
    _bandeaux(FOLAMOUR)

    resultats = _reecouter(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR, "00:15:22")]), SECOURS)

    fiche = _fiches()["0001.json"]
    assert fiche["id"] == "ds-0001" and resultats[0].carte[0] == "ds-0001"
    assert (fiche["status"], fiche["transcriptSource"], fiche["timestamp"]) == ("draft", "youtube", "00:14:42")
    assert (fiche["extractors"], fiche["types"], fiche["links"]) == (["anthropic"], ["film"], [])
    histoire = fiche["extractionHistory"][0]
    assert (histoire["worker"], histoire["llmModel"], histoire["llmProvider"]) == ("bandeau", MODELE, "anthropic")
    assert histoire["timestamp_at_extraction"] == "00:14:42"


def test_le_brouillon_est_garde_pour_le_registre_des_graphies(depot):
    _bandeaux(FOLAMOUR)

    _reecouter(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)]))

    assert json.loads(graphies._brouillon(SOURCE, "ds-0001").read_text(encoding="utf-8"))["title"] == "Docteur Folamour"


def test_le_nom_ecorche_dans_la_citation_prend_la_graphie_du_titre(depot):
    _transcription("[00:14:42] un huis clos à la Docteur Folamure justement, vraiment\n")
    _bandeaux(FOLAMOUR)

    _reecouter(Client([_reco("Docteur Folamour", "un huis clos à la Docteur Folamure justement, vraiment",
                              dit="Docteur Folamure")]))

    assert _fiches()["0001.json"]["quote"] == "un huis clos à la Docteur Folamour justement, vraiment"


def test_un_second_passage_ne_fait_aucun_appel(depot):
    _bandeaux(FOLAMOUR)
    _reecouter(Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)]))
    client = Client()

    assert _reecouter(client) == []
    assert client.appels == []


# ===== les pannes et le modèle de secours ======================================
def test_un_appel_en_echec_dit_sa_cause_et_les_groupes_suivants_continuent(depot, caplog):
    _transcription(TRANSCRIPTION + "[01:30:10] ce soir on parle d'Hippocrate et de médecine\n"
                   + "".join(f"[01:30:{s:02d}] phrase {s}\n" for s in range(15, 60, 5)))
    _bandeaux(FOLAMOUR, {"debut": 5405, "fin": 5407, "titre": "HIPPOCRATE", "acces": "TV"})
    client = Client(RuntimeError("boum"), [_reco("Hippocrate", "ce soir on parle d'Hippocrate et de médecine")])

    resultats = _reecouter(client)

    assert [(r.etat, r.cause) for r in resultats] == [("echec", "boum"), ("creee", "ds-0001")]
    assert len(client.appels) == 2
    assert "boum" in caplog.text


def test_le_modele_introuvable_se_refait_avec_le_secours_et_la_carte_porte_le_secours(depot):
    _bandeaux(FOLAMOUR)
    client = Client(Introuvable("404"), [_reco("Docteur Folamour", CITATION_FOLAMOUR)])

    resultats = _reecouter(client, SECOURS)

    assert [a["model"] for a in client.appels] == [MODELE, SECOURS]
    assert resultats[0].modele == SECOURS
    assert _fiches()["0001.json"]["extractionHistory"][0]["llmModel"] == SECOURS


def test_sans_secours_ou_avec_un_secours_aussi_introuvable_le_groupe_est_en_echec(depot):
    _bandeaux(FOLAMOUR)
    sans = Client(Introuvable("404"))
    aussi = Client(Introuvable("404"), Introuvable("404 encore"))

    assert [r.etat for r in _reecouter(sans)] == ["echec"]
    assert [r.etat for r in _reecouter(aussi, SECOURS)] == ["echec"]
    assert (len(sans.appels), len(aussi.appels)) == (1, 2)


def test_une_autre_erreur_ne_declenche_pas_le_secours(depot):
    _bandeaux(FOLAMOUR)
    client = Client(RuntimeError("500"), [])

    assert [r.etat for r in _reecouter(client, SECOURS)] == ["echec"]
    assert len(client.appels) == 1


@pytest.mark.parametrize("reponse", [[], "pas du json du tout", {"recos": [{"type": "film"}]}],
                         ids=["vide", "illisible", "sans-titre"])
def test_une_reponse_vide_ou_illisible_ne_cree_rien(depot, reponse):
    _bandeaux(FOLAMOUR)

    resultats = _reecouter(Client(reponse if not isinstance(reponse, dict) else json.dumps(reponse)))

    assert ([r.etat for r in resultats], _fiches()) == (["vide"], {})


def test_une_transcription_absente_ne_fait_aucun_appel(depot):
    common.transcript_path_for(SOURCE, GUID).unlink()
    _bandeaux(FOLAMOUR)
    client = Client()

    resultats = _reecouter(client)

    assert (client.appels, [r.etat for r in resultats]) == ([], ["sans_transcription"])


def test_une_fenetre_sans_ligne_ne_fait_aucun_appel(depot):
    _bandeaux({"debut": 7000, "fin": 7002, "titre": "FIASCORAMA", "acces": "TV"})
    client = Client()

    assert [r.etat for r in _reecouter(client)] == ["sans_transcription"]
    assert client.appels == []


def test_interrupteur_coupe_fichier_pas_lu_ou_rien_a_creer_ne_font_aucun_appel(depot, monkeypatch):
    _bandeaux(FOLAMOUR)
    client = Client()
    monkeypatch.delenv(bandeaux_v1.VARIABLE)
    assert _reecouter(client) == []
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
    common.bandeaux_path_for(SOURCE, GUID).write_text(
        json.dumps({"v": 1, "etat": "sans", "raison": "pas de vidéo"}), encoding="utf-8")
    assert _reecouter(client) == []
    _bandeaux(FOLAMOUR)
    _carte("0001", "ds-0001", "Docteur Folamour", "00:14:42")  # le bandeau est fondu : rien à créer
    assert _reecouter(client) == []
    assert client.appels == []


def test_la_creation_ne_touche_jamais_une_carte_de_l_audio(depot):
    """La réécoute ne passe pas par l'upsert de `_persist_recos` : la carte de l'audio garde ses octets."""
    _bandeaux(GAULLE)
    audio = _carte("0001", "ds-0001", "Dune", "00:40:00", quote=CITATION_DUNE)
    avant = audio.read_bytes()

    _reecouter(Client([_reco("La Bataille de Gaulle", CITATION_GAULLE, dit="De Gaulle")]))

    assert audio.read_bytes() == avant
    assert sorted(_fiches()) == ["0001.json", "0002.json"]


# ===== la télémétrie ===========================================================
def test_chaque_appel_est_une_etape_banner_relisten(depot, metrics_db):
    import sqlite3
    _bandeaux(FOLAMOUR)

    _reecouter(Client([]))

    conn = sqlite3.connect(metrics_db)
    try:
        assert conn.execute("SELECT stage, episode_guid, season FROM stage_attempts").fetchall() == [
            ("banner_relisten", GUID, 6)]
        assert conn.execute("SELECT count(*) FROM llm_calls").fetchone() == (1,)
    finally:
        conn.close()


def test_l_empreinte_de_la_consigne_de_la_reecoute_suit_son_indication(depot, metrics_db, monkeypatch):
    """Changer le texte de l'indication change l'empreinte notée par l'étape (revue du tour 1, T1-15)."""
    import sqlite3

    import extraction_mesures
    import reecoute_bandeaux as rb
    _bandeaux(FOLAMOUR)

    _reecouter(Client([]))
    monkeypatch.setattr(rb, "INDICATION_REECOUTE", rb.INDICATION_REECOUTE + " Une phrase de plus.")
    _reecouter(Client([]))

    conn = sqlite3.connect(metrics_db)
    try:
        empreintes = [ligne[0] for ligne in conn.execute("SELECT prompt_sha256 FROM stage_attempts ORDER BY started_at")]
    finally:
        conn.close()
    assert len(set(empreintes)) == 2 and extraction_mesures.empreinte_prompt() not in empreintes


def test_une_fiche_illisible_qui_porte_le_titre_du_bandeau_ne_fait_ni_appel_ni_doublon(depot):
    """Revue du tour 1, T1-4 : la carte de l'audio « Docteur Folamour » est illisible ; le bandeau n'est pas « libre »."""
    _carte("0001", "ds-0001", "Docteur Folamour", "00:14:42").write_bytes(b"{pas du json")
    _bandeaux(FOLAMOUR)
    client = Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)])

    with pytest.raises(ValueError, match=r"fiche 0001.json illisible"):
        _reecouter(client)

    assert client.appels == [] and sorted(p.name for p in common.recos_dir_for(SOURCE).glob("*.json")) == ["0001.json"]


def test_une_transcription_illisible_arrete_la_reecoute_au_lieu_de_la_dire_vide(depot):
    chemin = common.transcript_path_for(SOURCE, GUID)
    chemin.unlink()
    chemin.mkdir()
    _bandeaux(FOLAMOUR)
    client = Client()

    with pytest.raises(OSError, match="transcription illisible"):
        _reecouter(client)

    assert client.appels == []
