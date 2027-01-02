"""Le résumé que la chaîne envoie au `/bord` : `tools/bord_resume.py` (BV-4a, T9, plan § 2 et § 3, F1, F4, F13, F17).

Le monde d'essai est un petit corpus sous `tmp_path` ; chaque bloc passe par le vrai module de T3 à T8 (les fichiers de
passages, les registres, le rapport de liens, la base de télémétrie sont écrits par les mêmes aides que leurs tests).
`tests/fixtures/bord/resume-chaine.json` est écrit par ce `construire`, comparé à l'octet (LF), puis passé à `validerResume`
du site par `tests/bord/resumeChaine.test.ts` (`RECO_FIXTURES_ECRIRE=1` la réécrit).
"""
from __future__ import annotations

import json
import logging
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

import bord_clics
import bord_resume
import common
from bord_resume import TropGros, construire, garde_q_b4a_5, serialiser
from test_bord_contenu import annonce_un_bouton, ecrire_rapport
from test_bord_passages import ecrire, tour
from test_bord_systeme import base as base_telemetrie

SOURCE = "un-bon-moment"
RACINE = Path(__file__).resolve().parent
FIXTURE = RACINE / "fixtures" / "bord" / "resume-chaine.json"
EXEMPLE = json.loads((RACINE / "fixtures" / "bord" / "resume-exemple.json").read_text(encoding="utf-8"))
MAINTENANT = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
GUID = "yt-ep12"
TITRE_RECO = "Mortel 😀"


def _json(chemin: Path, donnees: Any) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees, ensure_ascii=False), encoding="utf-8")


@pytest.fixture
def monde(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    for nom, dossier in (("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"), ("ITEMS_DIR", "items"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    monkeypatch.delenv("RECO_METRICS_DB", raising=False)
    _json(tmp_path / "episodes" / SOURCE / f"{common.slugify(GUID)}.json",
          {"guid": GUID, "date": "2026-12-08", "transcriptStatus": "auto", "title": "S6-E12 Un épisode 😀"})
    _json(tmp_path / "output" / "pipeline" / f"{SOURCE}.json", {"extracted": [GUID], "finalized": [GUID], "lastErrors": {}})
    _json(tmp_path / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": TITRE_RECO})
    _json(tmp_path / "items" / SOURCE / "00080c17.json", {"id": "00080c17", "title": "Paranormal Activity"})
    ecrire(tmp_path / "output" / "tour", [tour(8), tour(9, echecs=("consolider",))], en_cours="2026-12-08T11:30:00+00:00")
    ecrire_rapport(tmp_path / "liens", "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-0006", "ubm-9999"])})
    _json(tmp_path / "graphies" / "registre.json", {"entrees": [{"fausse": "Mortelle", "juste": "Mortel", "vu": 3}]})
    db = base_telemetrie(tmp_path, [("1.5", "USD", timedelta(days=1), "claude-x")])
    groupes = ({}, {GUID: {"guid": GUID, "title": "S6-E12 Un épisode", "date": "2026-12-08"}},
               {GUID: [{"id": "ubm-0006", "status": "draft"}]})
    audience = {"pagesATitrer": [f"/{SOURCE}/oeuvre/00080c17", f"/{SOURCE}/episode/{GUID}", "/films", f"/{SOURCE}/oeuvre/inconnu"],
                "signalements": {"enAttente": [{"id": "a1b2c3d4", "source": SOURCE, "recoId": "ubm-0006", "categorie": "x",
                                                "date": "2026-12-08T09:00:00+00:00"},
                                               {"id": "a1b2c3d5", "source": SOURCE, "recoId": "ubm-4242", "categorie": "x",
                                                "date": "2026-12-08T09:00:00+00:00"}]}}
    appels = SimpleNamespace(groupes=0)

    def charger(source_id: str) -> Any:
        appels.groupes += 1
        return groupes
    return SimpleNamespace(tmp=tmp_path, db=db, audience=audience, charger=charger, appels=appels, groupes=groupes)


def faire(m: SimpleNamespace, **plus: Any) -> dict[str, Any]:
    plus = {"audience": m.audience, "dossier_liens": m.tmp / "liens", "db_path": m.db, "charger_groupes": m.charger,
            "env": {"RECO_MODELE_EXTRACTION": "claude-x"}, **plus}
    return construire(SOURCE, maintenant=plus.pop("maintenant", MAINTENANT), **plus)


def octets(resume: dict[str, Any]) -> bytes:
    return (json.dumps(resume, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


# --- La forme, et la fixture que le site relit (F1, F13) -------------------------------------------------------------

def test_le_resume_a_les_cles_du_site_et_chaque_bloc_est_lu(monde: SimpleNamespace) -> None:
    r = faire(monde)
    assert set(r) == set(EXEMPLE)
    assert r["version"] == 1 and r["genere"] == "2026-12-08T12:00:00+00:00"
    for bloc in ("passages", "episode", "afaire", "liensMorts", "systeme", "graphies", "titres"):
        assert r[bloc] is not None, bloc
    assert (r["reseaux"], r["sorties"], r["actions"], r["envoi"]) == (None, None, None, None)
    assert r["passages"]["enCours"] == "2026-12-08T11:30:00+00:00" and r["episode"]["guid"] == GUID
    assert r["systeme"]["github"]["etat"] == "inconnu"


def test_la_fixture_du_depot_est_ce_que_le_vrai_code_ecrit_en_octets_lf(monde: SimpleNamespace) -> None:
    attendu = octets(faire(monde))
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE.write_bytes(attendu)
    assert b"\r" not in attendu
    assert FIXTURE.read_bytes() == attendu


def test_un_maintenant_sans_fuseau_leve_au_lieu_d_envoyer_un_instant_refuse(monde: SimpleNamespace) -> None:
    with pytest.raises(ValueError, match="fuseau"):
        faire(monde, maintenant=datetime(2026, 12, 8, 12, 0))


# --- Un bloc illisible part à null, la panne au journal (F4, C3) ---------------------------------------------------------

@pytest.mark.parametrize(("nom", "cible", "bloc"), [
    ("lire_passages", "passages", "passages"), ("lire_episode", "episode", "episode"), ("lire_liens", "liensMorts", "liensMorts"),
    ("lire_systeme", "systeme", "systeme"), ("lire_graphies", "graphies", "graphies"),
    ("lire_publication", "afaire", "publication")])
def test_un_module_qui_leve_met_son_bloc_a_null_le_dit_et_laisse_les_autres(
        monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, nom: str, cible: str, bloc: str) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise OSError("disque")
    monkeypatch.setattr(bord_resume, nom, casse)
    with caplog.at_level(logging.WARNING):
        r = faire(monde)
    if cible != "afaire":
        assert r[cible] is None
    assert any(bloc in m and "OSError" in m for m in caplog.messages)
    assert r["graphies"] is not None or cible == "graphies"
    assert r["afaire"] is not None  # jamais un bloc perdu parce qu'un autre a levé


def test_l_afaire_dit_inconnu_quand_une_source_n_a_pas_pu_etre_lue_et_jamais_vide(monde: SimpleNamespace) -> None:
    def casse(source_id: str) -> Any:
        raise OSError("disque")
    r = faire(monde, charger_groupes=casse)
    textes = [e["texte"] for e in r["afaire"]["liste"]]
    assert "relecture : inconnu" in textes
    assert r["episode"]["etapes"][4]["etat"] == "inconnu"  # `relue`


def test_les_groupes_de_relecture_ne_sont_lus_qu_une_fois_pour_l_episode_et_l_afaire(monde: SimpleNamespace) -> None:
    r = faire(monde)
    assert monde.appels.groupes == 1
    assert any(e["texte"].startswith("relire") for e in r["afaire"]["liste"])


def test_l_etat_de_la_chaine_illisible_rend_les_finalises_inconnus_et_non_vides(monde: SimpleNamespace) -> None:
    (monde.tmp / "output" / "pipeline" / f"{SOURCE}.json").write_text("{", encoding="utf-8")
    r = faire(monde)
    assert r["episode"]["etatLu"] is False
    assert not any(e["texte"].startswith("publier ") for e in r["afaire"]["liste"])
    assert any("inconnu" in e["texte"] for e in r["afaire"]["liste"] if e["bloc"] == "publication")


def test_l_etat_de_la_chaine_n_est_lu_qu_une_fois_par_resume_donc_un_etat_tronque_ne_se_dit_qu_une_fois(
        monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    # Revue de BV-4a, dernier tour, constat 7 : `construire` et `lire_episode` lisaient chacun `pipeline/<source>.json` : deux lectures,
    # deux avertissements identiques par envoi, et deux instants possibles si le tour l'écrivait entre les deux.
    (monde.tmp / "output" / "pipeline" / f"{SOURCE}.json").write_text('{"finalized": ["yt-', encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        r = faire(monde)
    assert [m for m in caplog.messages if "état de la chaîne" in m] == [
        "épisode : état de la chaîne illisible (JSONDecodeError) : étapes de l'état et erreurs inconnues"]
    assert r["episode"]["etatLu"] is False


def test_un_etat_lu_une_fois_sert_a_l_episode_et_a_l_afaire(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    lectures: list[str] = []
    vrai = bord_resume.lire_etat
    monkeypatch.setattr(bord_resume, "lire_etat", lambda s: lectures.append(s) or vrai(s))
    import bord_episode
    monkeypatch.setattr(bord_episode, "lire_etat", lambda s: lectures.append(s) or vrai(s))
    r = faire(monde)
    assert lectures == [SOURCE] and r["episode"]["etatLu"] is True
    assert r["episode"]["etapes"][3]["etat"] == "fait"  # `finalisee` : la liste `finalized` du même état


def test_un_finalise_pas_publie_est_a_publier_et_un_publie_ne_l_est_plus(monde: SimpleNamespace) -> None:
    assert any(e["texte"].startswith("publier") for e in faire(monde)["afaire"]["liste"])
    _json(monde.tmp / "output" / "publication" / "deja-publies.json", {"v": 1, "source": SOURCE, "jusqua": 0, "guids": [GUID]})
    r = faire(monde)
    assert not any(e["texte"].startswith("publier") for e in r["afaire"]["liste"])
    assert r["episode"]["etapes"][5] == {"cle": "publiee", "libelle": "Publié", "etat": "fait", "heure": None}


def test_le_registre_du_publieur_se_lit_la_ou_la_variable_du_dossier_le_met(monde: SimpleNamespace) -> None:
    # BV-4a, T10 : dans le conteneur, le publieur écrit sous `/publication` (RECO_PUBLICATION_DOSSIER, absolu), jamais sous
    # `output/publication` ; lu au mauvais endroit, un registre « absent » est vide et le bord dirait « pas publié » à tort.
    ailleurs = monde.tmp / "publication-du-publieur"
    _json(ailleurs / "deja-publies.json", {"v": 1, "source": SOURCE, "jusqua": 0, "guids": [GUID]})
    env = {"RECO_MODELE_EXTRACTION": "claude-x"}
    assert any(e["texte"].startswith("publier") for e in faire(monde, env=env)["afaire"]["liste"])  # sans la variable : output/publication, vide
    r = faire(monde, env={**env, "RECO_PUBLICATION_DOSSIER": str(ailleurs)})
    assert not any(e["texte"].startswith("publier") for e in r["afaire"]["liste"])
    r = faire(monde, env={**env, "RECO_PUBLICATION_DOSSIER": "publication-relative"})  # un chemin relatif n'est pas le dossier du publieur
    assert any(e["texte"].startswith("publier") for e in r["afaire"]["liste"])


def test_un_guid_sale_ecarte_l_episode_et_le_reste_part(monde: SimpleNamespace) -> None:
    _json(monde.tmp / "episodes" / SOURCE / "yt-sale.json", {"guid": "yt-sale\x07", "date": "2026-12-09", "title": "t"})
    r = faire(monde)
    assert r["episode"] is None and r["passages"] is not None


# --- Le bloc envoi, relu de l'envoi d'avant ------------------------------------------------------------------------------

def _envoi(monde: SimpleNamespace, contenu: Any) -> dict[str, Any]:
    chemin = monde.tmp / "output" / "bord" / "envoi.json"
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")
    return faire(monde)


def test_l_envoi_d_avant_se_relit_avec_sa_raison_filtree(monde: SimpleNamespace) -> None:
    assert _envoi(monde, {"etat": "panne", "quand": "2026-12-08T11:30:00+00:00", "raison": "site indisponible"})["envoi"] == {
        "etat": "panne", "quand": "2026-12-08T11:30:00+00:00", "raison": "site indisponible"}
    assert _envoi(monde, {"etat": "refuse", "quand": None, "raison": "voir /home/etienne/x"})["envoi"]["raison"] is None


@pytest.mark.parametrize("brut", ["{", "[]", {"etat": "ok"}, {"etat": "bizarre", "quand": None, "raison": None},
                                  {"etat": "ok", "quand": "hier", "raison": None}])
def test_un_envoi_illisible_est_inconnu_jamais_ok(monde: SimpleNamespace, brut: Any) -> None:
    assert _envoi(monde, brut)["envoi"] is None


# --- Les titres ----------------------------------------------------------------------------------------------------------

def test_les_titres_viennent_des_fiches_et_sautent_ce_qui_n_a_pas_de_fiche(monde: SimpleNamespace) -> None:
    t = faire(monde)["titres"]
    assert t["pages"] == [{"chemin": f"/{SOURCE}/oeuvre/00080c17", "titre": "Paranormal Activity"},
                          {"chemin": f"/{SOURCE}/episode/{GUID}", "titre": "S6-E12 Un épisode 😀"}]
    assert t["recos"] == [{"source": SOURCE, "id": "ubm-0006", "titre": TITRE_RECO, "page": f"/{SOURCE}/report/ubm-0006"}]


def test_les_titres_sont_absents_sans_audience_et_le_resume_part(monde: SimpleNamespace) -> None:
    r = faire(monde, audience=None)
    assert "titres" not in r and r["passages"] is not None


def test_le_titre_d_une_reco_est_coupe_a_200_unites_utf_16_et_jamais_filtre(monde: SimpleNamespace) -> None:
    _json(monde.tmp / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": "😀" * 150})
    assert faire(monde)["titres"]["recos"][0]["titre"] == "😀" * 100
    _json(monde.tmp / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": "Dossier /home/etienne/x"})
    assert faire(monde)["titres"]["recos"][0]["titre"] == "Dossier /home/etienne/x"


def test_les_titres_des_recos_d_un_lien_mort_sont_ceux_du_corpus(monde: SimpleNamespace) -> None:
    recos = faire(monde)["liensMorts"]["liste"][0]["recos"]["liste"]
    assert recos == [{"id": "ubm-0006", "titre": TITRE_RECO}, {"id": "ubm-9999", "titre": None}]


def test_une_reco_dont_l_id_n_est_pas_un_nom_de_fichier_sur_n_est_pas_cherchee_hors_du_dossier(monde: SimpleNamespace) -> None:
    monde.audience["signalements"]["enAttente"][0]["recoId"] = "../../etc/passwd"
    assert faire(monde)["titres"]["recos"] == []


def test_une_fiche_qui_porte_un_autre_id_ne_donne_pas_son_titre(monde: SimpleNamespace) -> None:
    """`autre-0006` se range sous `0006.json` comme `ubm-0006` : la fiche lue doit porter l'id demandé."""
    monde.audience["signalements"]["enAttente"][0]["recoId"] = "autre-0006"
    assert faire(monde)["titres"]["recos"] == []


def test_les_titres_gardent_50_pages_et_20_recos_au_plus(monde: SimpleNamespace) -> None:
    for i in range(60):
        _json(monde.tmp / "items" / SOURCE / f"i{i}.json", {"id": f"i{i}", "title": f"t{i}"})
        _json(monde.tmp / "recos" / SOURCE / f"{i:04d}.json", {"id": f"ubm-{i:04d}", "title": f"r{i}"})
    monde.audience["pagesATitrer"] = [f"/{SOURCE}/oeuvre/i{i}" for i in range(60)]
    monde.audience["signalements"]["enAttente"] = [
        {"id": f"a1b2c3{i:02d}", "source": SOURCE, "recoId": f"ubm-{i:04d}", "categorie": "x", "date": "2026-12-08T09:00:00+00:00"}
        for i in range(30)]
    t = faire(monde)["titres"]
    assert (len(t["pages"]), len(t["recos"])) == (50, 20)


# --- C4 : la coupe, et le plafond ----------------------------------------------------------------------------------------

def test_un_resume_qui_tient_est_serialise_tel_quel_en_json_compact_utf8(monde: SimpleNamespace) -> None:
    r = faire(monde)
    corps = serialiser(r)
    assert corps == json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    assert "Mortel 😀".encode() in corps and len(corps) <= 64 * 1024


def test_un_resume_trop_gros_est_coupe_par_la_fin_des_listes_et_les_totaux_restent_vrais(monde: SimpleNamespace) -> None:
    r = faire(monde)
    r["afaire"]["liste"] = [{"bloc": "liens", "texte": "x" * 290, "guid": None, "inconnu": False, "note": False, "href": None}] * 30
    r["afaire"]["total"] = 80
    r["titres"]["pages"] = [{"chemin": f"/p/{i}", "titre": "t" * 190} for i in range(50)]
    plein = len(json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode())
    corps = json.loads(serialiser(r, maxi=plein - 5000))
    assert len(json.dumps(corps, ensure_ascii=False, separators=(",", ":")).encode()) <= plein - 5000
    assert corps["afaire"]["total"] == 80 and len(corps["titres"]["pages"]) < 50
    # Mutations de BV-4a, P56 (survivante) : la coupe retire la fin, les premières pages restent, dans l'ordre.
    assert corps["titres"]["pages"] == r["titres"]["pages"][:len(corps["titres"]["pages"])]
    assert len(corps["afaire"]["liste"]) == 30  # les titres tombent d'abord : ils sont facultatifs
    assert len(r["titres"]["pages"]) == 50  # le résumé donné n'est pas modifié


def test_un_resume_qui_ne_tient_pas_meme_vide_leve_trop_gros(monde: SimpleNamespace) -> None:
    with pytest.raises(TropGros):
        serialiser(faire(monde), maxi=200)


def test_les_listes_coupees_gardent_morts_et_le_total_de_l_episode(monde: SimpleNamespace) -> None:
    r = faire(monde)
    r["liensMorts"]["morts"] = 40
    r["liensMorts"]["liste"] = r["liensMorts"]["liste"] * 20
    plein = len(json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode())
    corps = json.loads(serialiser(r, maxi=plein - 400))
    assert corps["liensMorts"]["morts"] == 40 and len(corps["liensMorts"]["liste"]) < 20


# --- Le bloc « actions », interrupteur allumé (BV-4b-1, T3, constats 2 et 6) ----------------------------------------------------------

FIXTURE_CLICS = RACINE / "fixtures" / "bord" / "resume-chaine-clics.json"
ALLUME = {"RECO_MODELE_EXTRACTION": "claude-x", "RECO_BORD_CLICS": "1"}
ID_RETRAIT_A = "309d1ebf73a64bae"  # sha256("retirer-lien\0https://mort.example.org/a")[:16], en dur (F6)
RETRAIT_A = {"id": ID_RETRAIT_A, "type": "retirer-lien", "cible": "https://mort.example.org/a"}
RETRAIT_B = {"id": "769e8be5754fa75c", "type": "retirer-lien", "cible": "https://mort.example.org/b"}


def _remises(monde: SimpleNamespace, *clics: dict[str, str]) -> None:
    _json(monde.tmp / "output" / "bord" / "remises.json", list(clics))


def _carte_qui_ecarte_l_adresse_morte(monde: SimpleNamespace) -> None:
    """La reco `ubm-0006` (citée par l'adresse morte du rapport) est prise par son œuvre, et sa carte a écarté l'adresse."""
    _json(monde.tmp / "mentions" / SOURCE / "ubm-0006.json", {"id": "ubm-0006", "itemId": "00080c17", "status": "validated",
                                                                "sourceRef": {"episodeGuid": GUID, "sourceId": SOURCE}})
    _json(monde.tmp / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": TITRE_RECO, "status": "validated", "episodeGuid": GUID,
                                                        "linksRejected": ["https://mort.example.org/a"]})


def _carte_qui_porte_l_adresse_morte(monde: SimpleNamespace, *, reco: str = "ubm-0006", oeuvre: str = "00080c17", fichier: str = "0006",
                                     liens: list[dict[str, str]] | None = None, rejets: list[str] | None = None) -> None:
    """Une reco de l'œuvre `oeuvre`, prise, dont la carte porte l'adresse morte (ou `liens`) et rejette `rejets` : le bouton « retirer » n'existe que pour un lien porté."""
    _json(monde.tmp / "mentions" / SOURCE / f"{reco}.json", {"id": reco, "itemId": oeuvre, "status": "validated",
                                                              "sourceRef": {"episodeGuid": GUID, "sourceId": SOURCE}})
    carte = {"id": reco, "title": TITRE_RECO, "status": "validated", "episodeGuid": GUID,
             "links": liens if liens is not None else [{"label": "Mort", "url": "https://mort.example.org/a"}]}
    _json(monde.tmp / "recos" / SOURCE / f"{fichier}.json", {**carte, **({"linksRejected": rejets} if rejets else {})})


@pytest.fixture
def monde_clics(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    monkeypatch.setattr(common, "MENTIONS_DIR", monde.tmp / "mentions")
    return monde


def test_allume_sans_remise_ni_adresse_ecartee_actions_est_une_liste_vide(monde_clics: SimpleNamespace) -> None:
    assert faire(monde_clics, env=ALLUME)["actions"] == {"liste": [], "total": 0}


def test_coupe_ou_autre_que_1_actions_reste_a_null_meme_avec_une_remise(monde_clics: SimpleNamespace) -> None:
    _remises(monde_clics, RETRAIT_B)
    for env in ({}, {"RECO_BORD_CLICS": "true"}, {"RECO_BORD_CLICS": "0"}):
        assert faire(monde_clics, env={"RECO_MODELE_EXTRACTION": "claude-x", **env})["actions"] is None


def test_un_clic_sur_une_adresse_plus_au_rapport_est_refuse_pour_le_bord(monde_clics: SimpleNamespace) -> None:
    _remises(monde_clics, RETRAIT_B)
    assert faire(monde_clics, env=ALLUME)["actions"] == {"liste": [
        {"id": "769e8be5754fa75c", "etat": "refusee", "raison": "plus morte au dernier contrôle", "pr": None}], "total": 1}


def test_une_adresse_deja_ecartee_par_une_carte_prise_est_en_attente_de_publication_meme_sans_clic(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    assert faire(monde_clics, env=ALLUME)["actions"] == {"liste": [
        {"id": ID_RETRAIT_A, "etat": "en-attente-publication", "raison": None, "pr": None}], "total": 1}


def test_le_clic_et_l_etat_derive_d_une_meme_adresse_ne_font_qu_une_entree(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    _remises(monde_clics, RETRAIT_A)
    assert faire(monde_clics, env=ALLUME)["actions"]["liste"] == [
        {"id": ID_RETRAIT_A, "etat": "en-attente-publication", "raison": None, "pr": None}]


def test_une_carte_non_validee_n_ecarte_rien(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    _json(monde_clics.tmp / "recos" / SOURCE / "0006.json", {"id": "ubm-0006", "title": TITRE_RECO, "status": "draft",
                                                              "linksRejected": ["https://mort.example.org/a"]})
    assert faire(monde_clics, env=ALLUME)["actions"] == {"liste": [], "total": 0}


def test_sans_rapport_de_liens_lisible_un_retrait_attend_et_n_est_pas_rapporte(monde_clics: SimpleNamespace) -> None:
    _remises(monde_clics, RETRAIT_B)
    assert faire(monde_clics, env=ALLUME, dossier_liens=monde_clics.tmp / "vide")["actions"] == {"liste": [], "total": 0}


def test_la_coupe_a_50_garde_les_rapports_d_abord_et_le_total_dit_le_vrai_nombre(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)  # un état dérivé (l'adresse A) en plus des rapports
    clics = [{"id": bord_clics.empreinte("retirer-lien", f"https://mort.example.org/z{i}"), "type": "retirer-lien",
              "cible": f"https://mort.example.org/z{i}"} for i in range(52)]
    _remises(monde_clics, *clics)
    actions = faire(monde_clics, env=ALLUME)["actions"]
    assert actions["total"] == 53 and len(actions["liste"]) == 50
    assert [a["id"] for a in actions["liste"]] == [c["id"] for c in clics[:50]]  # les rapports, dans l'ordre des remises
    assert ID_RETRAIT_A not in {a["id"] for a in actions["liste"]}  # l'état dérivé vient après, et il est coupé


def test_un_resume_trop_gros_coupe_aussi_la_liste_des_actions_et_son_total_reste_vrai(monde_clics: SimpleNamespace) -> None:
    """BV-4b-1, mutation P93 : `actions.liste` est la dernière liste raccourcie ; sans elle, ce résumé-ci ne tiendrait pas (`TropGros`)."""
    r = faire(monde_clics, env=ALLUME)
    r["actions"] = {"liste": [{"id": f"{i:016x}", "etat": "refusee", "raison": "x" * 200, "pr": None} for i in range(30)], "total": 30}
    plein = len(json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode())
    corps = json.loads(serialiser(r, maxi=plein - 3000))  # plus que les autres listes ne pèsent (1 000 octets environ)
    assert corps["actions"]["total"] == 30 and 0 < len(corps["actions"]["liste"]) < 30
    assert corps["actions"]["liste"] == r["actions"]["liste"][:len(corps["actions"]["liste"])]  # la coupe retire la fin


def test_une_lecture_des_cartes_qui_leve_met_actions_a_null_et_laisse_les_autres_blocs(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise OSError("disque")
    monkeypatch.setattr(bord_resume, "_etat_des_liens", casse)
    with caplog.at_level(logging.WARNING):
        r = faire(monde_clics, env=ALLUME)
    assert r["actions"] is None and r["passages"] is not None and "actions" in caplog.text


def test_la_fixture_des_clics_est_ce_que_le_vrai_code_ecrit_en_octets_lf(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    _remises(monde_clics, RETRAIT_B)
    attendu = octets(faire(monde_clics, env=ALLUME))
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE_CLICS.write_bytes(attendu)
    assert b"\r" not in attendu and FIXTURE_CLICS.read_bytes() == attendu


# --- C6 : aucun bouton avant BV-4b (Q-B4a-5, option A) -----------------------------------------------------------------

def test_un_resume_sans_bouton_passe_la_garde(monde: SimpleNamespace) -> None:
    garde_q_b4a_5(faire(monde))


def test_un_lien_retirable_leve(monde: SimpleNamespace) -> None:
    r = faire(monde)
    r["liensMorts"]["liste"][0]["retirable"] = True
    with pytest.raises(AssertionError, match="Q-B4a-5"):
        garde_q_b4a_5(r)


@pytest.mark.parametrize("cle", ["reseaux", "sorties", "actions"])
def test_un_bloc_de_bouton_non_nul_leve_et_nomme_la_cle(monde: SimpleNamespace, cle: str) -> None:
    # Revue de BV-4a, tour 1, constat 7 : `sorties` manquait à la garde, alors que le module dit « reseaux, sorties et actions ».
    r = faire(monde)
    r[cle] = {"episodes": []}
    with pytest.raises(AssertionError, match=f"Q-B4a-5.*{cle}"):
        garde_q_b4a_5(r)


def test_retirable_vrai_dans_le_module_de_contenu_se_voit_a_la_garde(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    annonce_un_bouton(monkeypatch)
    with pytest.raises(AssertionError, match="Q-B4a-5"):
        garde_q_b4a_5(faire(monde, env={"RECO_MODELE_EXTRACTION": "claude-x"}))


def test_la_commande_affiche_le_resume_sans_rien_envoyer(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    vu: dict[str, Any] = {}

    def faux(source: str, **k: Any) -> dict[str, Any]:
        vu.update(source=source, audience=k["audience"])
        return {"version": 1, "texte": "é"}
    monkeypatch.setattr(bord_resume, "construire", faux)
    monkeypatch.setattr("bord_distant.lire", lambda **_k: {"donnees": {"pagesATitrer": []}})
    assert bord_resume.main(["--source", "une-source"]) == 0
    assert json.loads(capsys.readouterr().out) == {"version": 1, "texte": "é"}
    assert vu == {"source": "une-source", "audience": {"pagesATitrer": []}}


@pytest.mark.parametrize(("env", "leve"), [(None, True), ({}, True), ({"RECO_BORD_CLICS": "true"}, True), ({"RECO_BORD_CLICS": "1"}, False)])
def test_la_garde_se_relache_seulement_a_l_interrupteur_allume(monde: SimpleNamespace, env: dict[str, str] | None, leve: bool) -> None:
    r = faire(monde)
    r["actions"] = {"liste": [], "total": 0}
    if leve:
        with pytest.raises(AssertionError, match=r"Q-B4a-5.*actions"):
            garde_q_b4a_5(r, env)
    else:
        garde_q_b4a_5(r, env)



# --- BV-4b-2, T3 : `afaire` porte les lignes `reseaux` et `sorties` quand l'interrupteur est allumé --------------------------

def _blocs_de_l_afaire(r: dict[str, Any]) -> list[str]:
    return [i["bloc"] for i in r["afaire"]["liste"]]


def test_coupe_afaire_n_a_ni_ligne_reseaux_ni_ligne_sorties_pas_meme_inconnu(monde_clics: SimpleNamespace) -> None:
    r = faire(monde_clics)
    assert r["reseaux"] is None and r["sorties"] is None
    assert "reseaux" not in _blocs_de_l_afaire(r) and "sorties" not in _blocs_de_l_afaire(r)


def test_allume_afaire_cite_les_cases_youtube_a_cocher_et_les_sorties_illisibles_et_le_total_les_compte(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    ep = {"guid": GUID, "titre": "S6-E12 Un épisode", "commentaire": None, "youtube": {"etat": "a-faire", "lien": None, "date": None}}
    monkeypatch.setattr(bord_resume.bord_reseaux, "construire_bloc", lambda *_a, **_k: {"episodes": [ep]})
    seul = faire(monde_clics, env=ALLUME)  # pas de `sorties.json` : le bloc `sorties` est `null`, la ligne dit « inconnu »
    assert seul["sorties"] is None
    lignes = [(i["bloc"], i["texte"], i["guid"]) for i in seul["afaire"]["liste"]]
    assert lignes[-2:] == [("reseaux", "réseaux de S6-E12 Un épisode : YouTube", GUID), ("sorties", "sorties : inconnu", None)]
    assert seul["afaire"]["total"] == len(lignes) == 5  # relecture, publication, liens morts, réseaux, sorties
