"""L'envoi du résumé : la case YouTube ne se coche qu'une fois les contrôles C4, C5 et C6 passés (BV-4b-1, revue, tour 1, constat 4 ; F17).

Sorti de `test_bord_envoi.py` (plafond de 500 lignes) : mêmes fixtures (`site`, `bord`) et mêmes aides.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import bord_resume
import common
import test_bord_envoi as base
from test_bord_envoi import Site, aucun_post_et_la_raison, lancer

site = base.site  # la fixture du site d'essai, réutilisée telle quelle
bord = base.bord


GUID_YT = "yt-ep12"


def un_clic_youtube_remis(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """L'interrupteur allumé, un épisode publié au registre du publieur et un clic `youtube-fait` remis ; rend le chemin de `reseaux.json`."""
    import bord_clics
    monkeypatch.setenv("RECO_BORD_CLICS", "1")
    (tmp_path / "episodes" / bord_resume.SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / bord_resume.SOURCE / f"{common.slugify(GUID_YT)}.json").write_text(
        json.dumps({"guid": GUID_YT, "date": "2026-12-08", "transcriptStatus": "auto", "title": "S6-E12 Un épisode"}), encoding="utf-8")
    (tmp_path / "output" / "publication").mkdir(parents=True)
    (tmp_path / "output" / "publication" / "deja-publies.json").write_text(
        json.dumps({"v": 1, "source": bord_resume.SOURCE, "jusqua": 0, "guids": [GUID_YT]}), encoding="utf-8")
    (tmp_path / "output" / "bord").mkdir(parents=True, exist_ok=True)
    (tmp_path / "output" / "bord" / "remises.json").write_text(json.dumps(
        [{"id": bord_clics.empreinte(bord_clics.YOUTUBE, GUID_YT), "type": "youtube-fait", "cible": GUID_YT, "vu": "2026-12-08T11:30:00+00:00"}]),
        encoding="utf-8")
    return tmp_path / "output" / "bord" / "reseaux.json"


def test_constat_4_une_horloge_en_arriere_n_a_pas_coche_la_case_youtube(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    reseaux = un_clic_youtube_remis(tmp_path, monkeypatch)
    (bord / "resume-envoye.json").write_text(json.dumps({"genere": "2026-12-08T13:00:00+00:00"}), encoding="utf-8")
    aucun_post_et_la_raison(site, bord, 2, "horloge en arrière")
    assert not reseaux.exists()  # C5 refuse AVANT l'écriture de la case : le clic reste remis, sans rapport


def test_constat_4_un_resume_trop_gros_n_a_pas_coche_la_case_youtube(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    reseaux = un_clic_youtube_remis(tmp_path, monkeypatch)
    monkeypatch.setattr(bord_resume, "TAILLE_MAX", 100)
    aucun_post_et_la_raison(site, bord, 2, "résumé trop gros")
    assert not reseaux.exists()


def test_constat_4_envoye_la_case_est_cochee_et_le_rapport_dit_appliquee(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    reseaux = un_clic_youtube_remis(tmp_path, monkeypatch)
    assert lancer() == 0
    assert json.loads(reseaux.read_text(encoding="utf-8")) == {GUID_YT: {"youtube": "2026-12-08T12:00:00+00:00"}}
    envoye = json.loads(site.posts[0]["corps"])
    assert [a["etat"] for a in envoye["actions"]["liste"]] == ["appliquee"]
    assert envoye["reseaux"]["episodes"][0]["youtube"]["etat"] == "fait"


def test_constat_5_un_resume_juge_trop_gros_avec_la_case_n_a_pas_ecrit_reseaux_json(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Le résumé qui partirait AVEC la case est jugé avant que la case s'écrive (F17) : trop gros, `reseaux.json` reste tel qu'il était, octet pour octet."""
    reseaux = un_clic_youtube_remis(tmp_path, monkeypatch)
    avant = b'{"autre-episode": {"youtube": "2026-12-01T09:00:00+00:00"}}'
    reseaux.write_bytes(avant)
    vrai = bord_resume.serialiser

    def trop_gros_avec_la_case(resume: dict) -> bytes:
        if any(e.get("youtube", {}).get("etat") == "fait" and e.get("guid") == GUID_YT for e in resume["reseaux"]["episodes"]):
            raise bord_resume.TropGros("simulé : trop gros une fois la case posée")
        return vrai(resume)

    monkeypatch.setattr(bord_resume, "serialiser", trop_gros_avec_la_case)
    aucun_post_et_la_raison(site, bord, 2, "résumé trop gros")
    assert reseaux.read_bytes() == avant


def test_un_resume_refuse_apres_la_case_ecrite_ne_part_pas_et_dit_le_refus(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """BV-4b-1, mutation P64 : le résumé reconstruit sur ce que la case a écrit se recontrôle ; refusé (deuxième ligne de défense), rien ne part, code 2."""
    reseaux = un_clic_youtube_remis(tmp_path, monkeypatch)
    vrai = bord_resume.serialiser
    appels: list[int] = []

    def trop_gros_au_second_appel(resume: dict) -> bytes:
        appels.append(1)
        if len(appels) == 2:  # le premier appel juge le résumé simulé (il passe) ; le second, celui d'après l'écriture de la case
            raise bord_resume.TropGros("simulé : trop gros après la case")
        return vrai(resume)

    monkeypatch.setattr(bord_resume, "serialiser", trop_gros_au_second_appel)
    aucun_post_et_la_raison(site, bord, 2, "résumé trop gros")
    assert len(appels) == 2 and reseaux.exists()  # la case est écrite : c'est le résumé reconstruit qui est refusé


def test_constat_9_l_envoi_lit_remises_json_une_seule_fois(
        site: Site, bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """`remises.json` se lit une fois par envoi : le même contenu juge le clic YouTube et garde les `vu` (deux lectures pouvaient voir deux états)."""
    import sys
    un_clic_youtube_remis(tmp_path, monkeypatch)
    lectures: list[str] = []
    vrai = Path.read_text

    def compter(self: Path, *args: object, **kwargs: object) -> str:
        if self.name == "remises.json" and sys._getframe(1).f_globals.get("__name__") == "bord_envoi":
            lectures.append(str(self))
        return vrai(self, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(Path, "read_text", compter)
    assert lancer() == 0
    assert len(lectures) == 1
