"""`tools/bord_clics_tour.py` : l'étape `bord-clics` du tour applique le clic « retirer ce lien » du `/bord` (BV-4b-1, T4, 9/12/2026).

Plan v2 de BV-4b, § 2 (table d'états, ordre des contrôles, F17) et § 3 (le rejet sur chaque carte prise qui porte l'adresse) ;
décision « Q-B4b-1 A » ; constats 9 et 15 de la relecture du plan. Le monde d'essai est celui de `fake_source` (une source, un
épisode, des cartes sous `tmp_path`), avec deux cartes validées d'une même œuvre qui portent toutes deux l'adresse morte.
Le verrou de la chaîne est remplacé par un contexte vide, sauf dans les tests des refus ; la garde d'écriture est éteinte, sauf dans le sien.
"""
from __future__ import annotations

import contextlib
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

import bord_clics
import bord_clics_tour as bt
import common
import garde_ecriture
import review_lock
import review_render as rr
from test_bord_contenu import ecrire_rapport
from test_review_server import (  # noqa: F401 — fixtures réutilisées
    _clear_review_server_caches,
    fake_source,
)

URL = "https://mort.example.org/a"
AUTRE = "https://vivant.example.org/b"
ID_CLIC = "309d1ebf73a64bae"  # sha256("retirer-lien\0https://mort.example.org/a")[:16], en dur (F6)
CLIC = {"id": ID_CLIC, "type": "retirer-lien", "cible": URL}
OEUVRE = "00080c17"
ALLUME = {"RECO_BORD_CLICS": "1"}


def _json(chemin: Path, donnees: Any) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(donnees, ensure_ascii=False), encoding="utf-8")


def _lire(chemin: Path) -> Any:
    return json.loads(chemin.read_text(encoding="utf-8"))


def _carte(rid: str, **plus: Any) -> dict[str, Any]:
    return {"id": rid, "episodeGuid": "ep-001", "title": "Paranormal Activity", "status": "validated",
            "links": [{"label": "Site", "url": URL}, {"label": "Autre", "url": AUTRE}], **plus}


@pytest.fixture
def monde(fake_source: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:  # noqa: F811
    for nom, dossier in (("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"), ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / dossier)
    for var in ("RECO_BORD_DIR", "RECO_GARDE_ECRITURE"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", contextlib.nullcontext)
    recos = tmp_path / "recos" / fake_source
    for rid in ("ubm-101", "ubm-102"):
        _json(recos / f"{rid}.json", _carte(rid))
        _json(tmp_path / "mentions" / fake_source / f"{rid}.json", {"id": rid, "itemId": OEUVRE, "status": "validated",
              "sourceRef": {"episodeGuid": "ep-001", "sourceId": fake_source}})
    _json(tmp_path / "items" / fake_source / f"{OEUVRE}.json", {"id": OEUVRE, "title": "Paranormal Activity"})
    ecrire_rapport(tmp_path / "output" / "liens", "2026-12-04", morts={URL: ("HTTP 404", ["ubm-101", "ubm-102"])})
    _json(tmp_path / "output" / "bord" / "remises.json", [CLIC])
    return SimpleNamespace(source=fake_source, tmp=tmp_path, recos=recos, fiche=tmp_path / "items" / fake_source / f"{OEUVRE}.json",
                           remises=tmp_path / "output" / "bord" / "remises.json")


def passer(m: SimpleNamespace, env: dict[str, str] | None = None) -> int:
    return bt.appliquer(source=m.source, env=ALLUME if env is None else env)


def octets(m: SimpleNamespace) -> dict[str, bytes]:
    """Tous les fichiers de cartes, de fiches et de remises, tels qu'ils sont."""
    return {str(p): p.read_bytes() for p in sorted([*m.recos.glob("*.json"), m.fiche, m.remises])}


# --- Ce que l'étape écrit ---------------------------------------------------------------------------------------------

def test_le_rejet_se_pose_sur_chaque_carte_prise_qui_porte_l_adresse_et_la_fiche_n_est_pas_ecrite(monde: SimpleNamespace) -> None:
    fiche = monde.fiche.read_bytes()
    assert passer(monde) == 0
    for rid in ("ubm-101", "ubm-102"):
        carte = _lire(monde.recos / f"{rid}.json")
        assert carte["links"] == [{"label": "Autre", "url": AUTRE}] and carte["linksRejected"] == [URL]
        assert carte["title"] == "Paranormal Activity"  # le reste de la carte est celui de la carte lue
    assert monde.fiche.read_bytes() == fiche


def test_une_adresse_que_seule_la_fiche_porte_se_rejette_sur_la_premiere_carte_prise(monde: SimpleNamespace) -> None:
    for rid in ("ubm-101", "ubm-102"):
        _json(monde.recos / f"{rid}.json", _carte(rid, links=[{"label": "Autre", "url": AUTRE}]))
    _json(monde.fiche, {"id": OEUVRE, "title": "Paranormal Activity", "links": [{"label": "Site", "url": URL}]})
    assert passer(monde) == 0
    assert _lire(monde.recos / "ubm-101.json")["linksRejected"] == [URL]
    assert "linksRejected" not in _lire(monde.recos / "ubm-102.json")


def test_une_carte_non_prise_n_est_pas_touchee(monde: SimpleNamespace) -> None:
    _json(monde.recos / "ubm-102.json", _carte("ubm-102", status="draft"))
    avant = (monde.recos / "ubm-102.json").read_bytes()
    assert passer(monde) == 0
    assert (monde.recos / "ubm-102.json").read_bytes() == avant
    assert _lire(monde.recos / "ubm-101.json")["linksRejected"] == [URL]


def test_un_second_passage_n_ecrit_plus_rien(monde: SimpleNamespace) -> None:
    assert passer(monde) == 0
    apres = octets(monde)
    assert passer(monde) == 0
    assert octets(monde) == apres


def test_une_adresse_plus_au_rapport_ou_sans_rapport_n_ecrit_rien(monde: SimpleNamespace) -> None:
    avant = octets(monde)
    _json(monde.remises, [{"id": "769e8be5754fa75c", "type": "retirer-lien", "cible": "https://mort.example.org/b"}])
    assert passer(monde) == 0
    (monde.tmp / "output" / "liens" / "liens-2026-12-04.json").unlink()
    _json(monde.remises, [CLIC])
    assert passer(monde) == 0
    assert {k: v for k, v in octets(monde).items() if k.endswith(".json") and "remises" not in k} == \
           {k: v for k, v in avant.items() if "remises" not in k}


def test_un_clic_youtube_n_est_pas_applique_par_cette_etape(monde: SimpleNamespace) -> None:
    _json(monde.remises, [{"id": bord_clics.empreinte("youtube-fait", "yt-ep12"), "type": "youtube-fait", "cible": "yt-ep12"}])
    avant = octets(monde)
    assert passer(monde) == 0 and octets(monde) == avant


# --- L'interrupteur ---------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("env", [{}, {"RECO_BORD_CLICS": "0"}, {"RECO_BORD_CLICS": "true"}, {"RECO_BORD_CLICS": ""}])
def test_interrupteur_coupe_rien_n_est_lu_ni_ecrit_et_le_journal_le_dit(monde: SimpleNamespace, env: dict[str, str],
                                                                        caplog: pytest.LogCaptureFixture) -> None:
    avant = octets(monde)
    with caplog.at_level(logging.INFO, logger="reco"):
        assert passer(monde, env) == 0
    assert octets(monde) == avant
    assert [r.getMessage() for r in caplog.records if "RECO_BORD_CLICS" in r.getMessage()]


# --- F17 : chaque contrôle joue juste avant l'écriture ---------------------------------------------------------------

def casser_avant_les_controles(monkeypatch: pytest.MonkeyPatch, casse: Any) -> None:
    """Le contrôle d'avant l'écriture, précédé de `casse()` : la donnée change entre la lecture et l'écriture."""
    vrai = bt._controler

    def _controler(*args: Any, **plus: Any) -> Any:
        casse()
        return vrai(*args, **plus)
    monkeypatch.setattr(bt, "_controler", _controler)


def test_f17_un_clic_qui_n_est_plus_remis_ou_dont_l_empreinte_est_fausse_n_ecrit_rien(monde: SimpleNamespace,
                                                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    avant = octets(monde)
    casser_avant_les_controles(monkeypatch, lambda: _json(monde.remises, [{**CLIC, "id": "0123456789abcdef"}]))
    assert passer(monde) == 0
    assert {k: v for k, v in octets(monde).items() if "remises" not in k} == {k: v for k, v in avant.items() if "remises" not in k}


def test_f17_une_adresse_devenue_vivante_ou_deja_ecartee_n_ecrit_rien(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    avant = octets(monde)
    casser_avant_les_controles(monkeypatch, lambda: ecrire_rapport(monde.tmp / "output" / "liens", "2026-12-06", morts={}))
    assert passer(monde) == 0
    assert octets(monde) == avant


def test_f17_une_carte_modifiee_entre_la_lecture_et_l_ecriture_n_est_pas_ecrasee(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    def casse() -> None:
        _json(monde.recos / "ubm-102.json", _carte("ubm-102", quote="changée à la main"))
    casser_avant_les_controles(monkeypatch, casse)
    assert passer(monde) == 0
    assert _lire(monde.recos / "ubm-102.json")["quote"] == "changée à la main"
    assert "linksRejected" not in _lire(monde.recos / "ubm-101.json")  # ni l'autre carte : tout ou rien


def test_f17_une_carte_devenue_illisible_n_ecrit_rien_et_le_clic_attend(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch,
                                                                       caplog: pytest.LogCaptureFixture) -> None:
    def casse() -> None:
        (monde.recos / "ubm-102.json").write_text("{pas du json", encoding="utf-8")
        # L'état relu verrait déjà la carte cassée et refuserait avant elle : on le fige à « à écarter » pour juger le seul contrôle de la carte.
        monkeypatch.setattr(bt, "_etat", lambda *_a: None)
        monkeypatch.setattr(bt, "_a_ecarter", lambda _clic, _etat: True)
    casser_avant_les_controles(monkeypatch, casse)
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert passer(monde) == 0
    assert "linksRejected" not in _lire(monde.recos / "ubm-101.json")
    assert [r for r in caplog.records if r.levelno >= logging.WARNING and "illisible" in r.getMessage()]
    assert _lire(monde.remises) == [CLIC]  # le clic reste remis : le tour suivant le reprend


def test_une_carte_illisible_des_la_lecture_n_ecrit_rien(monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    (monde.recos / "ubm-102.json").write_text("{pas du json", encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert passer(monde) == 0
    assert "linksRejected" not in _lire(monde.recos / "ubm-101.json")
    assert [r for r in caplog.records if r.levelno >= logging.WARNING]


def test_des_rejets_qui_ne_sont_pas_une_liste_n_ecrivent_rien(monde: SimpleNamespace) -> None:
    _json(monde.recos / "ubm-102.json", _carte("ubm-102", linksRejected="https://mort.example.org/a"))
    assert passer(monde) == 0
    assert "linksRejected" not in _lire(monde.recos / "ubm-101.json")


def _seconde_oeuvre(m: SimpleNamespace) -> tuple[str, str]:
    """Une seconde œuvre (`ubm-201`) dont la carte porte une autre adresse morte ; rend (son adresse, l'identifiant de son clic)."""
    url = "https://mort2.example.org/c"
    _json(m.recos / "ubm-201.json", _carte("ubm-201", links=[{"label": "Site", "url": url}]))
    _json(m.tmp / "mentions" / m.source / "ubm-201.json", {"id": "ubm-201", "itemId": "0009ffff", "status": "validated",
          "sourceRef": {"episodeGuid": "ep-001", "sourceId": m.source}})
    ecrire_rapport(m.tmp / "output" / "liens", "2026-12-04", morts={URL: ("HTTP 404", ["ubm-101", "ubm-102"]), url: ("HTTP 404", ["ubm-201"])})
    clic = {"id": bord_clics.empreinte(bord_clics.RETIRER, url), "type": "retirer-lien", "cible": url}
    _json(m.remises, [CLIC, clic])
    return url, clic["id"]


def test_constat_7_une_carte_dont_les_rejets_sont_illisibles_n_arrete_pas_les_clics_des_autres_oeuvres(
        monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    """Revue de BV-4b-1, tour 1, constat 7 : un `ValueError` sur un clic arrêtait toute l'étape ; il se journalise et le clic attend (F4)."""
    url2, _ = _seconde_oeuvre(monde)
    _json(monde.recos / "ubm-102.json", _carte("ubm-102", linksRejected="oups"))  # les rejets de la première œuvre : pas une liste
    avant = octets(monde)
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert passer(monde) == 0
    assert _lire(monde.recos / "ubm-201.json")["linksRejected"] == [url2] and _lire(monde.recos / "ubm-201.json")["links"] == []
    assert octets(monde)[str(monde.recos / "ubm-101.json")] == avant[str(monde.recos / "ubm-101.json")]  # la première œuvre : rien d'écrit
    assert any("ubm-1" in m or ID_CLIC in m for m in caplog.messages if "attend" in m)  # le clic en défaut est journalisé, pas un défaut muet


# --- Les refus : rien n'écrit, une ligne au journal, le clic attend (F4) ----------------------------------------------

def test_verrou_de_la_chaine_tenu_rien_n_est_ecrit_et_le_code_est_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch,
                                                                    caplog: pytest.LogCaptureFixture) -> None:
    def occupe(**_plus: Any) -> Any:
        raise review_lock.PipelineLockBusy("Un autre script pipeline tourne déjà")
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    avant = octets(monde)
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert passer(monde) == 75
    assert octets(monde) == avant
    assert [r for r in caplog.records if "attend" in r.getMessage()]


def test_aucun_clic_remis_ne_prend_pas_le_verrou_de_la_chaine_et_rend_0(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch,
                                                                       caplog: pytest.LogCaptureFixture) -> None:
    """BV-4b-1, mutation P134 : sans clic, l'étape rend 0 sans toucher au verrou (un verrou tenu par la relecture ne la ferait pas rendre 75 pour rien)."""
    def occupe(**_plus: Any) -> Any:
        raise review_lock.PipelineLockBusy("Un autre script pipeline tourne déjà")
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    _json(monde.remises, [])
    with caplog.at_level(logging.INFO, logger="reco"):
        assert passer(monde) == 0
    assert [r.getMessage() for r in caplog.records] == ["bord-clics : aucun clic « retirer » remis"]


def test_relecture_en_marche_rien_n_est_ecrit_et_le_code_est_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    def occupe(**_plus: Any) -> Any:
        raise review_lock.ServerLockBusy("Le review_server tourne actuellement")
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    avant = octets(monde)
    assert passer(monde) == 75 and octets(monde) == avant


def test_le_verrou_est_tenu_pendant_toute_l_ecriture(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    etat = {"tenu": False, "ecrit_sous_verrou": []}

    @contextlib.contextmanager
    def verrou(**_plus: Any) -> Any:
        etat["tenu"] = True
        try:
            yield
        finally:
            etat["tenu"] = False
    vrai = common.write_json_if_changed
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", verrou)
    monkeypatch.setattr(common, "write_json_if_changed", lambda p, d: (etat["ecrit_sous_verrou"].append(etat["tenu"]), vrai(p, d))[1])
    assert passer(monde) == 0
    assert etat["ecrit_sous_verrou"] == [True, True]


def test_garde_d_ecriture_qui_refuse_une_carte_rien_n_est_ecrit_et_le_code_est_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RECO_GARDE_ECRITURE", "1")
    monkeypatch.setattr(common, "CONTENT_DIR", monde.tmp)
    monkeypatch.setattr(review_lock, "role_tenu", lambda: None)
    avant = octets(monde)
    with pytest.raises(garde_ecriture.EcritureRefusee):
        garde_ecriture.exiger(monde.recos / "ubm-101.json")  # la garde joue bien sur ce monde (sinon le test ne dirait rien)
    assert passer(monde) == 75
    assert octets(monde) == avant


def test_garde_qui_refuse_la_seconde_carte_aucune_ecriture_n_est_meme_tentee(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    """F17 : la garde de chaque carte joue avant la première écriture (l'écriture elle-même la rejoue, d'où le compte des écritures tentées)."""
    refusee = garde_ecriture.exiger

    def exiger(chemin: Path | None) -> None:
        if chemin is not None and chemin.name == "ubm-102.json":
            raise garde_ecriture.EcritureRefusee("refus d'essai")
        refusee(chemin)
    tentees: list[str] = []
    monkeypatch.setattr(garde_ecriture, "exiger", exiger)
    monkeypatch.setattr(common, "write_json_if_changed", lambda p, d: tentees.append(p.name))
    avant = octets(monde)
    assert passer(monde) == 75
    assert tentees == [] and octets(monde) == avant


def test_garde_qui_refuse_en_route_la_carte_deja_ecrite_est_rendue_et_le_code_est_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    vrai = common.write_json_if_changed

    def refus_sur_la_seconde(chemin: Path, donnees: dict[str, Any]) -> bool:
        if chemin.name == "ubm-102.json":
            raise garde_ecriture.EcritureRefusee("refus d'essai en cours d'écriture")
        return vrai(chemin, donnees)
    monkeypatch.setattr(common, "write_json_if_changed", refus_sur_la_seconde)
    avant = octets(monde)
    assert passer(monde) == 75
    assert octets(monde) == avant


def test_une_ecriture_en_panne_rend_les_cartes_deja_ecrites_et_le_code_est_1(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    avant = octets(monde)
    vrai = common.write_json_if_changed

    def panne_sur_la_seconde(chemin: Path, donnees: dict[str, Any]) -> bool:
        if chemin.name == "ubm-102.json":
            raise OSError("disque plein")
        return vrai(chemin, donnees)
    monkeypatch.setattr(common, "write_json_if_changed", panne_sur_la_seconde)
    assert passer(monde) == 1
    assert octets(monde) == avant  # la première carte a repris ses octets d'avant : jamais un travail à moitié rejeté


# --- Constat 15 : la relecture relancée relit la carte modifiée -------------------------------------------------------

def test_constat_15_une_relecture_relancee_ou_restee_en_marche_relit_la_carte_modifiee(monde: SimpleNamespace) -> None:
    def liens_de(rid: str) -> list[str]:
        groupes = rr._load_groups(monde.source)[2]
        return [lien["url"] for r in groupes["ep-001"] if r["id"] == rid for lien in r["links"]]

    assert liens_de("ubm-101") == [URL, AUTRE]  # la relecture a lu les cartes (cache chaud)
    assert passer(monde) == 0
    assert liens_de("ubm-101") == [AUTRE] and liens_de("ubm-102") == [AUTRE]  # même processus : la date des fichiers l'a dit
    rr._clear_groups_cache()  # une relecture relancée n'a aucun cache
    assert liens_de("ubm-101") == [AUTRE] and liens_de("ubm-102") == [AUTRE]


# --- La sonde de l'hôte : décider avant d'arrêter la relecture (revue de BV-4b-1, tour 1, constat 2) ----------------------

def sonde(m: SimpleNamespace, env: dict[str, str] | None = None) -> list[Any]:
    return bt.a_appliquer(source=m.source, env=ALLUME if env is None else env)


def test_constat_2_la_sonde_trouve_un_clic_a_appliquer_sans_rien_ecrire(monde: SimpleNamespace) -> None:
    avant = octets(monde)
    assert [c.id for c in sonde(monde)] == [ID_CLIC] and octets(monde) == avant


@pytest.mark.parametrize("env", [{}, {"RECO_BORD_CLICS": "0"}, {"RECO_BORD_CLICS": "true"}])
def test_constat_2_interrupteur_coupe_la_sonde_ne_trouve_rien(monde: SimpleNamespace, env: dict[str, str]) -> None:
    assert sonde(monde, env) == []


def test_constat_2_un_clic_deja_applique_la_sonde_ne_trouve_rien(monde: SimpleNamespace) -> None:
    assert passer(monde) == 0
    assert sonde(monde) == []  # le clic reste remis (le site l'efface), l'adresse est écartée : pas de relecture arrêtée pour rien


def test_constat_2_clic_d_un_autre_type_ou_adresse_plus_au_rapport_la_sonde_ne_trouve_rien(monde: SimpleNamespace) -> None:
    _json(monde.remises, [{"id": bord_clics.empreinte("youtube-fait", "yt-ep12"), "type": "youtube-fait", "cible": "yt-ep12"}])
    assert sonde(monde) == []
    ecrire_rapport(monde.tmp / "output" / "liens", "2026-12-05", morts={})  # le dernier rapport ne cite plus l'adresse : « refusée », rapportable
    _json(monde.remises, [CLIC])
    assert sonde(monde) == []


def test_un_clic_que_l_etat_n_ecarte_pas_n_est_pas_planifie_et_aucun_defaut_n_est_journalise(
        monde: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    """BV-4b-1, mutation P100 : l'adresse n'est plus au rapport ; sans le jugement d'abord, `_planifier` lèverait `KeyError`, que `appliquer` avale (code 0, rien d'écrit)."""
    ecrire_rapport(monde.tmp / "output" / "liens", "2026-12-05", morts={})
    with caplog.at_level(logging.INFO, logger="reco"):
        assert passer(monde) == 0 and sonde(monde) == []
    assert [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING] == []


def test_constat_2_tour_2_un_clic_qui_ne_peut_pas_etre_planifie_la_sonde_le_compte_pour_que_l_alerte_sans_suite_parte(
        monde: SimpleNamespace) -> None:
    """Tour 1 le laissait de côté (il attendrait à chaque tour) ; il n'avancera jamais, et sans étape lancée l'alerte de `bord_envoi` ne part pas."""
    for rid in ("ubm-101", "ubm-102"):
        _json(monde.recos / f"{rid}.json", _carte(rid, linksRejected="oups"))
    assert [c.id for c in sonde(monde)] == [ID_CLIC]


def test_constat_8_la_sonde_suit_le_dossier_du_service_bord(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    ailleurs = monde.tmp / "ailleurs"
    ailleurs.mkdir()
    monde.remises.rename(ailleurs / "remises.json")
    assert sonde(monde) == []  # `RECO_BORD_DIR` non posée : le dossier par défaut est vide
    monkeypatch.setenv("RECO_BORD_DIR", str(ailleurs))
    assert [c.id for c in sonde(monde)] == [ID_CLIC]



# --- Revue de BV-4b-1, tour 2, constat 6 : un verrou refusé après un clic jugé ne perd pas le code acquis ---------------

def _refuser_la_garde_pour(monkeypatch: pytest.MonkeyPatch, nom: str) -> None:
    refusee = garde_ecriture.exiger

    def exiger(chemin: Path | None) -> None:
        if chemin is not None and chemin.name == nom:
            raise garde_ecriture.EcritureRefusee("refus d'essai")
        refusee(chemin)
    monkeypatch.setattr(garde_ecriture, "exiger", exiger)


def test_constat_6_un_verrou_refuse_apres_une_ecriture_en_panne_rend_1_et_non_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    _seconde_oeuvre(monde)
    vrai = common.write_json_if_changed

    def panne_sur_la_seconde_carte(chemin: Path, donnees: dict[str, Any]) -> bool:
        if chemin.name == "ubm-102.json":
            raise OSError("disque plein")
        return vrai(chemin, donnees)
    monkeypatch.setattr(common, "write_json_if_changed", panne_sur_la_seconde_carte)
    _refuser_la_garde_pour(monkeypatch, "ubm-201.json")  # le second clic : la garde refuse son contrôle
    assert passer(monde) == 1  # le 1 du premier clic (alerte « en échec ») ne devient pas le 75 silencieux


def test_constat_6_un_verrou_refuse_apres_un_clic_ecrit_rend_0_et_le_clic_ecrit_reste_ecrit(monde: SimpleNamespace,
                                                                                         monkeypatch: pytest.MonkeyPatch,
                                                                                         caplog: pytest.LogCaptureFixture) -> None:
    _seconde_oeuvre(monde)
    _refuser_la_garde_pour(monkeypatch, "ubm-201.json")
    avant_second = (monde.recos / "ubm-201.json").read_bytes()
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert passer(monde) == 0  # un clic a été jugé : le passage compte, le second attend
    assert _lire(monde.recos / "ubm-101.json")["linksRejected"] == [URL]
    assert (monde.recos / "ubm-201.json").read_bytes() == avant_second
    assert [r for r in caplog.records if "verrou refusé après 1 clic" in r.getMessage()]


def test_constat_6_un_verrou_refuse_des_le_premier_clic_reste_un_75(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    _seconde_oeuvre(monde)
    _refuser_la_garde_pour(monkeypatch, "ubm-101.json")
    avant = octets(monde)
    assert passer(monde) == 75 and octets(monde) == avant  # aucun clic jugé : le passage se retire, le tour suivant reprend


def test_constat_6_un_clic_en_panne_puis_un_clic_ecrit_rend_le_pire_code(monde: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    url2, _ = _seconde_oeuvre(monde)
    vrai = common.write_json_if_changed

    def panne_sur_la_seconde_carte(chemin: Path, donnees: dict[str, Any]) -> bool:
        if chemin.name == "ubm-102.json":
            raise OSError("disque plein")
        return vrai(chemin, donnees)
    monkeypatch.setattr(common, "write_json_if_changed", panne_sur_la_seconde_carte)
    assert passer(monde) == 1  # le premier clic échoue, le second s'écrit : le 1 reste
    assert _lire(monde.recos / "ubm-201.json")["linksRejected"] == [url2]
