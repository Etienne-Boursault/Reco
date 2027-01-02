"""Les clics remis par le site, interrupteur `RECO_BORD_CLICS` allumé : `tools/bord_envoi.py` (BV-4b-1, T3, plan de BV-4b § 2 et § 3,
constats 1, 2, 5, 6 et 12 ; F8, F13, F17).

Même site d'essai que `tests/test_bord_envoi.py` (un vrai serveur HTTP local). Les identifiants des clics sont écrits en dur :
`sha256(type \\0 cible)[:16]`, comme `actions.mjs` du site (F6 : jamais calculés par le code testé).
"""
from __future__ import annotations

import json
import logging
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest

import bord_envoi
import common
import test_bord_envoi as base
from test_bord_contenu import annonce_un_bouton, ecrire_rapport
from test_bord_envoi import MAINTENANT, envoi_json, lancer, repondre

site = base.site  # la fixture du site d'essai, réutilisée telle quelle
bord = base.bord

YT12 = {"id": "076c15435a3f9939", "type": "youtube-fait", "cible": "yt-ep12"}
YT13 = {"id": "a3fcbcfde6e7ff3c", "type": "youtube-fait", "cible": "yt-ep13"}
YT14 = {"id": "1f0e5577feca9a1b", "type": "youtube-fait", "cible": "yt-ep14"}
RETRAIT_A = {"id": "309d1ebf73a64bae", "type": "retirer-lien", "cible": "https://mort.example.org/a"}
RETRAIT_B = {"id": "769e8be5754fa75c", "type": "retirer-lien", "cible": "https://mort.example.org/b"}
VU_ANCIEN = "2026-12-01T08:00:00+00:00"


@pytest.fixture(autouse=True)
def monde_vide(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(common, "MENTIONS_DIR", tmp_path / "mentions")  # jamais le vrai corpus


@pytest.fixture
def allume(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_BORD_CLICS", "1")


def remettre(site: base.Site, *clics: dict[str, str]) -> None:
    repondre(site, 200, {"ok": True, "actions": list(clics), "total": len(clics)})


def poser_remises(bord: Path, *entrees: dict[str, str]) -> None:
    bord.mkdir(parents=True, exist_ok=True)
    (bord / "remises.json").write_bytes((json.dumps(list(entrees), ensure_ascii=False) + "\n").encode("utf-8"))


def passages(tmp_path: Path, *lignes: dict[str, Any]) -> None:
    dossier = tmp_path / "output" / "tour"
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / "passages.jsonl").write_bytes("".join(json.dumps(p) + "\n" for p in lignes).encode("utf-8"))


def passage(debut: str, *lancees: str) -> dict[str, Any]:
    return {"debut": debut, "fin": debut.replace(":00:00", ":05:00"), "lancees": list(lancees), "echecs": []}


# --- remises.json : écrit sur une liste, jamais sur `null` (constat 1, F13, F17) --------------------------------------------

def test_un_200_avec_une_liste_ecrit_remises_json_en_octets_lf_avec_l_instant_de_premiere_vue(
        site: base.Site, bord: Path, allume: None) -> None:
    remettre(site, YT12, RETRAIT_A)
    assert lancer() == 0
    attendu = ('[{"id": "076c15435a3f9939", "type": "youtube-fait", "cible": "yt-ep12", "vu": "2026-12-08T12:00:00+00:00"}, '
               '{"id": "309d1ebf73a64bae", "type": "retirer-lien", "cible": "https://mort.example.org/a", '
               '"vu": "2026-12-08T12:00:00+00:00"}]\n')
    assert (bord / "remises.json").read_bytes() == attendu.encode("utf-8")  # F13 : comparé en octets, LF


def test_une_liste_vide_ecrase_remises_json(site: base.Site, bord: Path, allume: None) -> None:
    poser_remises(bord, {**YT12, "vu": VU_ANCIEN})
    remettre(site)
    assert lancer() == 0
    assert (bord / "remises.json").read_bytes() == b"[]\n"


def test_actions_null_laisse_remises_json_tel_quel_et_n_alerte_pas(
        site: base.Site, bord: Path, allume: None, caplog: pytest.LogCaptureFixture) -> None:
    poser_remises(bord, {**YT12, "vu": VU_ANCIEN})  # un clic vu depuis 7 jours : il alerterait si la liste était lue
    avant = (bord / "remises.json").read_bytes()
    repondre(site, 200, {"ok": True, "actions": None, "total": 0})
    with caplog.at_level(logging.WARNING):
        assert lancer() == 0
    assert (bord / "remises.json").read_bytes() == avant
    assert envoi_json(bord)["raison"] is None and "bord-clics" not in caplog.text


def test_un_clic_deja_vu_garde_son_instant_de_premiere_vue(site: base.Site, bord: Path, allume: None) -> None:
    poser_remises(bord, {**YT12, "vu": "2026-12-08T09:30:00+00:00"})
    remettre(site, YT12, YT13)
    assert lancer() == 0
    vus = {e["id"]: e["vu"] for e in json.loads((bord / "remises.json").read_text(encoding="utf-8"))}
    assert vus == {YT12["id"]: "2026-12-08T09:30:00+00:00", YT13["id"]: "2026-12-08T12:00:00+00:00"}


def test_une_entree_au_mauvais_identifiant_n_entre_pas_dans_remises_json(site: base.Site, bord: Path, allume: None) -> None:
    remettre(site, {**YT12, "id": "0000000000000000"}, YT13)
    assert lancer() == 0
    assert [e["id"] for e in json.loads((bord / "remises.json").read_text(encoding="utf-8"))] == [YT13["id"]]


def test_interrupteur_coupe_rien_n_est_ecrit_et_l_alerte_est_celle_de_bv_4a(
        site: base.Site, bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    remettre(site, YT12)
    with caplog.at_level(logging.WARNING):
        assert lancer() == 0
    assert not (bord / "remises.json").exists()
    assert envoi_json(bord)["raison"] == "1 clic remis sans être appliqué" and "bord-clics" in caplog.text


def test_remises_json_qui_ne_s_ecrit_pas_rend_5_mais_le_resume_est_gardé(site: base.Site, bord: Path, allume: None) -> None:
    (bord / "remises.json").mkdir(parents=True)  # un dossier à la place du fichier : `replace` échoue
    remettre(site, YT12)
    assert lancer() == bord_envoi.CODE_NOTE_RATEE
    assert len(site.posts) == 1 and (bord / "resume-envoye.json").exists()


# --- L'alerte `bord-clics` (constat 5, F8) --------------------------------------------------------------------------------

@pytest.mark.parametrize(("age", "alerte"), [(timedelta(hours=47, minutes=59), False), (timedelta(hours=48, minutes=1), True)])
def test_un_youtube_fait_alerte_apres_48_h(site: base.Site, bord: Path, allume: None, age: timedelta, alerte: bool,
                                           caplog: pytest.LogCaptureFixture) -> None:
    poser_remises(bord, {**YT12, "vu": (MAINTENANT - age).isoformat()})
    remettre(site, YT12)
    with caplog.at_level(logging.WARNING):
        assert lancer() == 0
    assert envoi_json(bord)["raison"] == ("1 clic sans rapport après 48 h ou après un passage du tour" if alerte else None)
    assert ("bord-clics" in caplog.text) is alerte


def test_le_compte_de_l_alerte_est_celui_des_clics_pas_celui_des_fichiers_qu_ils_touchent(
        site: base.Site, bord: Path, tmp_path: Path, allume: None) -> None:
    # Trois clics, deux fichiers (`reseaux.json` pour les deux `youtube-fait`, une carte pour le retrait) : la raison dit 3.
    poser_remises(bord, {**YT12, "vu": VU_ANCIEN}, {**YT13, "vu": VU_ANCIEN}, {**RETRAIT_A, "vu": "2026-12-08T08:00:00+00:00"})
    passages(tmp_path, passage("2026-12-08T10:00:00+00:00", "consolider", "bord-clics"))
    remettre(site, YT12, YT13, RETRAIT_A)
    assert lancer() == 0
    assert envoi_json(bord)["raison"] == "3 clics sans rapport après 48 h ou après un passage du tour"


@pytest.mark.parametrize(("lignes", "alerte"), [
    ([passage("2026-12-08T10:00:00+00:00", "bord-clics")], True),  # le tour a tourné après la remise (8 h) et il attend encore
    ([passage("2026-12-08T07:00:00+00:00", "bord-clics")], False),  # le tour a tourné avant la remise
    ([passage("2026-12-08T10:00:00+00:00", "consolider")], False),  # un tour sans l'étape des clics
    ([], False),  # aucun passage lu
], ids=["apres", "avant", "sans-l-etape", "aucun"])
def test_un_retirer_lien_n_alerte_que_si_l_etape_bord_clics_a_tourne_apres_sa_remise(
        site: base.Site, bord: Path, tmp_path: Path, allume: None, lignes: list[dict[str, Any]], alerte: bool) -> None:
    poser_remises(bord, {**RETRAIT_B, "vu": "2026-12-08T08:00:00+00:00"})
    passages(tmp_path, *lignes)
    remettre(site, RETRAIT_B)
    assert lancer() == 0
    assert (envoi_json(bord)["raison"] is not None) is alerte


def test_un_retirer_lien_ancien_sans_passage_de_l_etape_n_alerte_pas_meme_apres_48_h(
        site: base.Site, bord: Path, allume: None) -> None:
    poser_remises(bord, {**RETRAIT_B, "vu": VU_ANCIEN})
    remettre(site, RETRAIT_B)
    assert lancer() == 0
    assert envoi_json(bord)["raison"] is None


# --- Le résumé porte les rapports (constat 2) -------------------------------------------------------------------------------

def test_le_resume_poste_porte_le_rapport_d_un_retrait_d_une_adresse_plus_morte(
        site: base.Site, bord: Path, tmp_path: Path, allume: None) -> None:
    ecrire_rapport(tmp_path / "output" / "liens", "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-0006"])})
    poser_remises(bord, {**RETRAIT_B, "vu": "2026-12-08T08:00:00+00:00"})
    assert lancer() == 0
    envoye = json.loads(site.posts[0]["corps"])
    assert envoye["actions"] == {"liste": [{"id": "769e8be5754fa75c", "etat": "refusee", "raison": "plus morte au dernier contrôle",
                                           "pr": None}], "total": 1}


def test_sans_remises_le_resume_poste_a_une_liste_d_actions_vide(site: base.Site, bord: Path, allume: None) -> None:
    assert lancer() == 0
    assert json.loads(site.posts[0]["corps"])["actions"] == {"liste": [], "total": 0}


# --- La case YouTube : cochée avant le POST, rapportée « appliquée » dans le même résumé (BV-4b-1, T5, F17) ------------------

def monde_publie(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *, ecrit_reseaux: bool = True) -> Path:
    """Un épisode publié (`yt-ep12`) au registre du publieur, dans des dossiers d'essai."""
    for nom, dossier in (("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"), ("ITEMS_DIR", "items"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    source = bord_envoi.bord_resume.SOURCE
    for chemin, donnees in ((tmp_path / "episodes" / source / "yt-ep12.json", {"guid": "yt-ep12", "date": "2026-12-08", "title": "S6-E12 Essai"}),
                            (tmp_path / "output" / "publication" / "deja-publies.json",
                             {"v": 1, "source": source, "jusqua": 0, "guids": ["yt-ep12"]})):
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_text(json.dumps(donnees), encoding="utf-8")
    return tmp_path / "output" / "bord" / "reseaux.json"


def test_le_clic_youtube_fait_coche_la_case_avant_le_post_et_le_resume_poste_dit_fait_et_appliquee(
        site: base.Site, bord: Path, tmp_path: Path, allume: None, monkeypatch: pytest.MonkeyPatch) -> None:
    reseaux = monde_publie(tmp_path, monkeypatch)
    poser_remises(bord, {**YT12, "vu": VU_ANCIEN})  # remis par l'envoi précédent
    assert lancer() == 0
    assert reseaux.read_bytes() == b'{\n  "yt-ep12": {\n    "youtube": "2026-12-08T12:00:00+00:00"\n  }\n}\n'  # F13 : octets LF, en dur
    envoye = json.loads(site.posts[0]["corps"])
    assert envoye["reseaux"]["episodes"][0]["youtube"] == {"etat": "fait", "lien": None, "date": "2026-12-08T12:00:00+00:00"}
    assert envoye["actions"]["liste"] == [{"id": YT12["id"], "etat": "appliquee", "raison": None, "pr": None}]


def test_une_case_qui_ne_s_ecrit_pas_n_envoie_aucun_rapport_appliquee(
        site: base.Site, bord: Path, tmp_path: Path, allume: None, monkeypatch: pytest.MonkeyPatch) -> None:
    reseaux = monde_publie(tmp_path, monkeypatch)
    reseaux.mkdir(parents=True)  # un dossier à la place du fichier : illisible, jamais écrasé
    poser_remises(bord, {**YT12, "vu": VU_ANCIEN})
    assert lancer() == 0
    envoye = json.loads(site.posts[0]["corps"])
    assert envoye["reseaux"] is None and envoye["actions"] == {"liste": [], "total": 0}
    assert reseaux.is_dir()


# --- C6 (constat 12) : active tant que l'interrupteur n'est pas allumé -------------------------------------------------------

@pytest.mark.parametrize("valeur", [None, "", "0", "true", "01", " 1"])
def test_c6_reste_active_tant_que_l_interrupteur_n_est_pas_exactement_1(
        site: base.Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, valeur: str | None) -> None:
    if valeur is not None:
        monkeypatch.setenv("RECO_BORD_CLICS", valeur)
    ecrire_rapport(tmp_path / "output" / "liens", "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-0006"])})
    annonce_un_bouton(monkeypatch)
    assert lancer() == 2
    assert site.posts == [] and envoi_json(bord)["raison"] == bord_envoi.RAISONS["garde"]


def test_c6_se_relache_quand_l_interrupteur_est_allume(
        site: base.Site, tmp_path: Path, allume: None, monkeypatch: pytest.MonkeyPatch) -> None:
    ecrire_rapport(tmp_path / "output" / "liens", "2026-12-04", morts={"https://mort.example.org/a": ("HTTP 404", ["ubm-0006"])})
    annonce_un_bouton(monkeypatch)
    assert lancer() == 0
    assert len(site.posts) == 1
