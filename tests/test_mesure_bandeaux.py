"""Tests de `tools/mesure_bandeaux.py` : la mesure hors ligne de la règle des bandeaux (décisions du 1/12/2026).

Les épisodes sont écrits en dur dans un dossier temporaire ; les attendus sont des lignes de texte écrites à la main,
jamais recalculées par le code testé. L'outil ne doit rien écrire : le dossier est comparé octet à octet avant et après.
"""
from __future__ import annotations

import io
import json
from pathlib import Path

import common
import mesure_bandeaux

SOURCE = "essai"
GUID = "yt-Essai1"
AUTRE = "yt-Essai2"
LIGNES = "[00:01:40] on parle de Birdman\n[00:02:00] la série Mare of Easttown\n[00:03:00] Ghost\n"


def _b(debut: int, titre: str, fin: int | None = None) -> dict:
    return {"debut": debut, "fin": debut + 2 if fin is None else fin, "titre": titre, "acces": "AU CINÉMA"}


def _ecrire(chemin: Path, contenu) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")


def _episode(sortie: Path, guid: str, bandeaux: list[dict] | dict, transcription: str | None = LIGNES) -> None:
    fichier = bandeaux if isinstance(bandeaux, dict) else {"v": 1, "etat": "lu", "bandeaux": bandeaux}
    _ecrire(sortie / "bandeaux" / SOURCE / f"{common.slugify(guid)}.json", fichier)
    if transcription is not None:
        _ecrire(sortie / "transcripts" / SOURCE / f"{common.slugify(guid)}.txt", transcription)


def _carte(dossier: Path, nom: str, **champs) -> None:
    _ecrire(dossier / f"{nom}.json", {"episodeGuid": GUID, "extractors": ["audio"], **champs})


def _lieu(tmp_path, monkeypatch) -> tuple[Path, Path]:
    """Un dossier de sortie du pipeline et un dossier de cartes, que `common` désigne."""
    sortie, recos = tmp_path / "output", tmp_path / "recos"
    monkeypatch.setattr(common, "OUTPUT_DIR", sortie)
    monkeypatch.setattr(common, "TRANSCRIPTS_DIR", sortie / "transcripts")
    monkeypatch.setattr(common, "RECOS_DIR", recos)
    return sortie, recos / SOURCE


def _grand_episode(tmp_path, monkeypatch) -> Path:
    sortie, cartes = _lieu(tmp_path, monkeypatch)
    _carte(cartes, "1", id="t-1", title="Birdman", timestamp="00:01:40")
    _carte(cartes, "2", id="t-2", title="Ghost", timestamp="00:03:00", status="discarded")
    _carte(cartes, "3", id="t-3", title="Zorro", timestamp="00:01:40", extractors=["bandeau"])  # ne compte pas
    _carte(cartes, "4", id="t-4", title="Mare of Easttown", timestamp="00:02:00")
    _ecrire(cartes / "5.json", {"episodeGuid": AUTRE, "id": "t-5", "title": "Parasite", "timestamp": "00:06:40"})
    _ecrire(cartes / "6.json", "[1, 2]")      # pas une fiche
    _ecrire(cartes / "7.json", "{abîmé")      # illisible : dit, pas fatal
    _episode(sortie, GUID, [_b(100, "BIRDMAN"), _b(100, "MAREOFEASTIOWN CC"), _b(185, "GHOST"),
                            _b(400, "ZORRO LE RENARD"), _b(500, "AB"), _b(700, "BIRDMAN")])
    return sortie


ATTENDU = [
    "=== yt-Essai1 : 6 bandeaux, 3 cartes",
    "  fondu  | t-1 « Birdman » | écart 0 s | 00:01:40-00:01:42 / carte 00:01:40-00:02:00 | écran « BIRDMAN » | egal",
    ("  fondu  | t-4 « Mare of Easttown » | écart 18 s | 00:01:40-00:01:42 / carte 00:02:00-00:03:00"
     " | écran « MAREOFEASTIOWN CC » | morceau 10"),
    "  fondu  | t-2 « Ghost » | écart 2 s | 00:03:05-00:03:07 / carte 00:03:00-00:03:03 | écran « GHOST » | egal",
    "  libre  | — | écart — | 00:06:40-00:06:42 | écran « ZORRO LE RENARD » | —",
    "  bruit  | — | écart — | 00:08:20-00:08:22 | écran « AB » | sans mot de 4 lettres",
    "  rappel | t-1 « Birdman » | écart — | 00:11:40-00:11:42 | écran « BIRDMAN » | meme_titre",
    "  carte proposée : « ZORRO LE RENARD » à 00:06:40 (1 bandeau(x))",
]
TOTAUX = [
    "TOTAUX : 6 bandeaux",
    "  fondus 3 : titre égal 2, ressemblance 1 (dont morceau commun seul 1), écart le plus grand 18 s",
    "  rappels 1",
    "  bruits 1",
    "  libres 1, cartes proposées 1",
]


def _mesurer(*argv) -> tuple[int, list[str]]:
    sortie = io.StringIO()
    code = mesure_bandeaux.main(list(argv), sortie)
    return code, sortie.getvalue().splitlines()


def test_une_ligne_par_bandeau_les_cartes_proposees_et_les_totaux(tmp_path, monkeypatch):
    _grand_episode(tmp_path, monkeypatch)
    code, lignes = _mesurer("--source", SOURCE, "--guids", GUID)
    illisible = [ligne for ligne in lignes if "illisible" in ligne]
    assert len(illisible) == 1 and illisible[0].startswith("  fiche illisible, ignorée : 7.json (")
    assert [ligne for ligne in lignes if ligne not in illisible] == ATTENDU + TOTAUX
    assert code == 0


def test_aucune_ecriture(tmp_path, monkeypatch):
    _grand_episode(tmp_path, monkeypatch)

    def instantane():
        return {str(p): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}

    avant = instantane()
    _mesurer("--source", SOURCE, "--guids", GUID)
    assert instantane() == avant


def test_sortie_lit_un_autre_dossier_et_remet_les_chemins(tmp_path, monkeypatch):
    sortie, cartes = _lieu(tmp_path, monkeypatch)
    ailleurs = tmp_path / "ailleurs"
    _carte(cartes, "1", id="t-1", title="Birdman", timestamp="00:01:40")
    _episode(ailleurs, GUID, [_b(100, "BIRDMAN")])
    code, lignes = _mesurer("--source", SOURCE, "--guids", GUID, "--sortie", str(ailleurs))
    assert code == 0 and "  fondus 1 : titre égal 1, ressemblance 0 (dont morceau commun seul 0), écart le plus grand 0 s" in lignes
    assert (common.OUTPUT_DIR, common.TRANSCRIPTS_DIR) == (sortie, sortie / "transcripts")


def test_deux_episodes_s_additionnent_et_l_ecart_garde_le_plus_grand(tmp_path, monkeypatch):
    sortie = _grand_episode(tmp_path, monkeypatch)
    _episode(sortie, AUTRE, [_b(400, "ZORRO LE RENARD")])
    code, lignes = _mesurer("--source", SOURCE, "--guids", f" {GUID}, ,{AUTRE}")
    assert code == 0
    assert lignes[-5:] == [
        "TOTAUX : 7 bandeaux",
        "  fondus 3 : titre égal 2, ressemblance 1 (dont morceau commun seul 1), écart le plus grand 18 s",
        "  rappels 1",
        "  bruits 1",
        "  libres 2, cartes proposées 2",
    ]
    assert "=== yt-Essai2 : 1 bandeaux, 1 cartes" in lignes  # la carte de l'autre épisode (t-5) est la sienne


def test_un_fichier_pas_lu_est_dit_et_rend_1(tmp_path, monkeypatch):
    sortie, _ = _lieu(tmp_path, monkeypatch)
    _episode(sortie, GUID, {"v": 1, "etat": "sans", "raison": "pas de bandeau"})
    _ecrire(sortie / "bandeaux" / SOURCE / "yt-essai2.json", "{abîmé")
    code, lignes = _mesurer("--source", SOURCE, "--guids", f"{GUID},{AUTRE}")
    assert code == 1
    assert lignes[:2] == ["=== yt-Essai1 : fichier des bandeaux sans, rien à mesurer",
                          "=== yt-Essai2 : fichier des bandeaux absent, illisible ou hors forme, rien à mesurer"]
    assert lignes[2] == "TOTAUX : 0 bandeaux"


def test_sans_transcription_la_plage_se_reduit_a_l_instant(tmp_path, monkeypatch):
    sortie, cartes = _lieu(tmp_path, monkeypatch)
    _carte(cartes, "1", id="t-1", title="Birdman", timestamp="00:01:40")
    _episode(sortie, GUID, [_b(100, "BIRDMAN")], transcription=None)
    _, lignes = _mesurer("--source", SOURCE, "--guids", GUID)
    assert lignes[:2] == [
        "=== yt-Essai1 : 1 bandeaux, 1 cartes, SANS transcription (plages réduites à l'instant)",
        "  fondu  | t-1 « Birdman » | écart 0 s | 00:01:40-00:01:42 / carte 00:01:40-00:01:40 | écran « BIRDMAN » | egal",
    ]


def test_sans_dossier_de_cartes_chaque_bandeau_libre_devient_une_carte(tmp_path, monkeypatch):
    sortie, _ = _lieu(tmp_path, monkeypatch)
    _episode(sortie, GUID, [_b(400, "ZORRO LE RENARD")])
    _, lignes = _mesurer("--source", SOURCE, "--guids", GUID)
    assert lignes[:3] == [
        "=== yt-Essai1 : 1 bandeaux, 0 cartes",
        "  libre  | — | écart — | 00:06:40-00:06:42 | écran « ZORRO LE RENARD » | —",
        "  carte proposée : « ZORRO LE RENARD » à 00:06:40 (1 bandeau(x))",
    ]
