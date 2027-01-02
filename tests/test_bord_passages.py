"""Les passages du tour pour le résumé du `/bord` : `tools/bord_passages.py` (BV-4a, T3, plan § 2, R-17).

Horloge injectée (`maintenant`), jamais l'horloge réelle (F15). Deux familles de tests :
- les cas aux bords (5 h 59 et 6 h 01, fichier absent, ligne illisible, 200 lignes), sur des fichiers écrits à la main
  dans la forme de T2 ;
- F1 : les fichiers lus sont écrits par `deploy/venus-v2/passages-v2.sh` lui-même (lancé par `sh`), pas par une forme
  imaginée ici. Ils sautent sans `sh` ni `date -I` GNU ; `pytest-acer.sh` les joue sous Linux.
Le bloc rendu est joué contre le schéma du site par T9 (`resume-chaine.json` passé à `validerResume`) : d'ici là, la forme
est vérifiée ici contre `resume-exemple.json` (le témoin de BV-2, écrit par le TS).
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

import bord_passages
from bord_passages import EN_COURS_MAX, lire_passages

PARIS = timezone(timedelta(hours=1))
MAINTENANT = datetime(2026, 12, 8, 18, 0, 0, tzinfo=PARIS)
HOTE = Path(__file__).resolve().parent.parent / "deploy" / "venus-v2"


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def ecrire(dossier: Path, passages: list[object] | None = None, en_cours: str | None = None) -> Path:
    """Les deux fichiers de T2, dans leur forme (LF, `date -Iseconds`)."""
    dossier.mkdir(parents=True, exist_ok=True)
    if passages is not None:
        lignes = [p if isinstance(p, str) else json.dumps(p) for p in passages]
        (dossier / "passages.jsonl").write_bytes(("".join(f"{ligne}\n" for ligne in lignes)).encode("utf-8"))
    if en_cours is not None:
        (dossier / "en-cours").write_bytes(f"{en_cours}\n".encode())
    return dossier


def passage(debut: str, fin: str = "2026-12-08T10:05:00+01:00", lancees: tuple[str, ...] = ("consolider",),
            echecs: tuple[str, ...] = ()) -> dict:
    return {"debut": debut, "fin": fin, "lancees": list(lancees), "echecs": list(echecs)}


def tour(h: int, **plus: object) -> dict:
    return passage(f"2026-12-08T{h:02d}:00:00+01:00", f"2026-12-08T{h:02d}:05:00+01:00", **plus)  # type: ignore[arg-type]


# --- en-cours : 6 h, fuseau ----------------------------------------------------------------------------------------

def test_un_en_cours_de_5_h_59_est_un_tour_en_cours(tmp_path: Path) -> None:
    debut = iso(MAINTENANT - timedelta(hours=5, minutes=59))
    assert lire_passages(ecrire(tmp_path, [], debut), MAINTENANT)["enCours"] == debut


def test_un_en_cours_de_6_h_01_est_tenu_pour_fini_et_n_est_pas_rendu(tmp_path: Path) -> None:
    dossier = ecrire(tmp_path, [], iso(MAINTENANT - timedelta(hours=6, minutes=1)))
    assert lire_passages(dossier, MAINTENANT)["enCours"] is None


def test_un_en_cours_d_exactement_6_h_est_encore_en_cours(tmp_path: Path) -> None:
    # « plus de 6 h » : la borne est dedans (EN_COURS_MAX = 6 h, plan § 2)
    debut = iso(MAINTENANT - EN_COURS_MAX)
    assert lire_passages(ecrire(tmp_path, [], debut), MAINTENANT)["enCours"] == debut


def test_la_borne_est_de_6_heures() -> None:
    assert EN_COURS_MAX == timedelta(hours=6)


def test_l_age_se_compare_en_instants_pas_en_chaines_quel_que_soit_le_fuseau(tmp_path: Path) -> None:
    # `maintenant` = 18 h à Paris = 17 h UTC. Le même âge, écrit dans deux fuseaux que la chaîne de caractères ne rapproche pas.
    cinq_h_59 = "2026-12-08T11:01:00Z"
    assert lire_passages(ecrire(tmp_path, [], cinq_h_59), MAINTENANT)["enCours"] == cinq_h_59
    six_h_01 = "2026-12-09T00:59:00+14:00"  # = 10 h 59 UTC, et la chaîne dit pourtant « le 9 », donc plus tard que « le 8 »
    assert lire_passages(ecrire(tmp_path / "b", [], six_h_01), MAINTENANT)["enCours"] is None
    six_h_pile = "2026-12-09T01:00:00+14:00"  # = 11 h UTC
    assert lire_passages(ecrire(tmp_path / "c", [], six_h_pile), MAINTENANT)["enCours"] == six_h_pile


def test_un_maintenant_sans_fuseau_est_refuse(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="fuseau"):
        lire_passages(ecrire(tmp_path, [], iso(MAINTENANT)), datetime(2026, 12, 8, 18, 0, 0))


@pytest.mark.parametrize("contenu", ["", "\n", "pas un instant", "2026-12-08T17:00:00", "2026-13-08T17:00:00+01:00",
                                     "2026-12-08T17:00:00+01:00 puis du texte"])
def test_un_en_cours_vide_ou_illisible_vaut_null_et_se_dit_au_journal(tmp_path: Path, caplog: pytest.LogCaptureFixture,
                                                                      contenu: str) -> None:
    dossier = ecrire(tmp_path, [tour(10)])
    (dossier / "en-cours").write_bytes(contenu.encode())
    with caplog.at_level(logging.WARNING, logger="reco.bord_passages"):
        assert lire_passages(dossier, MAINTENANT)["enCours"] is None
    assert any("en-cours" in m for m in caplog.messages)


def test_sans_en_cours_le_champ_vaut_null_sans_bruit(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="reco.bord_passages"):
        assert lire_passages(ecrire(tmp_path, [tour(10)]), MAINTENANT)["enCours"] is None
    assert caplog.messages == []


# --- la liste et le dernier sans erreur ----------------------------------------------------------------------------

def test_la_liste_rend_les_5_derniers_passages_le_plus_recent_d_abord(tmp_path: Path) -> None:
    bloc = lire_passages(ecrire(tmp_path, [tour(h) for h in range(1, 9)]), MAINTENANT)
    assert [p["debut"][11:13] for p in bloc["liste"]] == ["08", "07", "06", "05", "04"]
    assert bloc["liste"][0] == {"debut": "2026-12-08T08:00:00+01:00", "fin": "2026-12-08T08:05:00+01:00",
                                "lancees": ["consolider"], "echecs": []}


def test_un_passage_en_cours_n_est_jamais_dans_la_liste(tmp_path: Path) -> None:
    en_cours = iso(MAINTENANT - timedelta(minutes=10))
    bloc = lire_passages(ecrire(tmp_path, [tour(10), tour(12)], en_cours), MAINTENANT)
    assert bloc["enCours"] == en_cours
    assert [p["debut"] for p in bloc["liste"]] == ["2026-12-08T12:00:00+01:00", "2026-12-08T10:00:00+01:00"]
    assert all(p["debut"] != en_cours for p in bloc["liste"])
    assert bloc["dernierSansErreur"] == {"debut": "2026-12-08T12:00:00+01:00", "fin": "2026-12-08T12:05:00+01:00"}


def test_le_dernier_sans_erreur_se_cherche_dans_tout_le_fichier_pas_dans_les_5_derniers(tmp_path: Path) -> None:
    passages = [tour(1)] + [tour(h, echecs=("liens",)) for h in range(2, 9)] + [tour(9, echecs=("interrompu",))]
    bloc = lire_passages(ecrire(tmp_path, passages), MAINTENANT)
    assert all(p["echecs"] for p in bloc["liste"])
    assert bloc["dernierSansErreur"] == {"debut": "2026-12-08T01:00:00+01:00", "fin": "2026-12-08T01:05:00+01:00"}


def test_sans_aucun_passage_sans_erreur_le_champ_vaut_null(tmp_path: Path) -> None:
    assert lire_passages(ecrire(tmp_path, [tour(1, echecs=("liens",))]), MAINTENANT)["dernierSansErreur"] is None


def test_un_passage_sans_rien_lance_et_sans_echec_compte_comme_sans_erreur(tmp_path: Path) -> None:
    bloc = lire_passages(ecrire(tmp_path, [tour(1, lancees=())]), MAINTENANT)
    assert bloc["dernierSansErreur"]["debut"] == "2026-12-08T01:00:00+01:00"


# --- fichier absent, vide, ligne illisible (F4) --------------------------------------------------------------------

def test_aucun_des_deux_fichiers_vaut_null_et_se_dit_au_journal(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="reco.bord_passages"):
        assert lire_passages(tmp_path, MAINTENANT) is None
    assert any("passages.jsonl" in m for m in caplog.messages)


def test_un_dossier_absent_vaut_null(tmp_path: Path) -> None:
    assert lire_passages(tmp_path / "nulle-part", MAINTENANT) is None


def test_le_tout_premier_tour_en_cours_rend_un_bloc_sans_liste(tmp_path: Path) -> None:
    en_cours = iso(MAINTENANT - timedelta(minutes=3))
    assert lire_passages(ecrire(tmp_path, en_cours=en_cours), MAINTENANT) == {
        "liste": [], "dernierSansErreur": None, "enCours": en_cours}


def test_un_fichier_vide_rend_un_bloc_vide_pas_null(tmp_path: Path) -> None:
    assert lire_passages(ecrire(tmp_path, []), MAINTENANT) == {"liste": [], "dernierSansErreur": None, "enCours": None}


def test_un_passages_jsonl_illisible_leve_au_lieu_de_se_taire(tmp_path: Path) -> None:
    (tmp_path / "passages.jsonl").mkdir()  # un dossier à la place du fichier : l'appelant met le bloc à null et le dit
    with pytest.raises(OSError):
        lire_passages(tmp_path, MAINTENANT)


def test_une_ligne_illisible_est_sautee_et_comptee_sans_faire_tomber_le_bloc(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    sale = ["{pas du json", "[1, 2]", "42", "", json.dumps({"debut": "hier", "fin": "2026-12-08T10:05:00+01:00", "lancees": [], "echecs": []}),
            json.dumps({"debut": "2026-12-08T10:00:00+01:00", "lancees": [], "echecs": []}),  # sans fin
            json.dumps({"debut": "2026-12-08T10:00:00", "fin": "2026-12-08T10:05:00+01:00", "lancees": [], "echecs": []}),  # sans fuseau
            json.dumps(tour(11, lancees=("Majuscule",))), json.dumps(tour(11, echecs=("a b",))),
            json.dumps(tour(11, lancees=("x" * 41,))), json.dumps(tour(11, lancees=("",))),
            json.dumps(tour(11, lancees=("a",) * 41)), '{"debut": "2026-12-08T11:00:00+01:00", "fin": "2026-12-08T11:05:00+01:00", "lancees": null, "echecs": []}',
            json.dumps(tour(11, lancees=(3,))), json.dumps(tour(11, echecs=("a\n",)))]  # type: ignore[arg-type]
    ecrire(tmp_path, [tour(9), *sale, tour(12)])
    with caplog.at_level(logging.WARNING, logger="reco.bord_passages"):
        bloc = lire_passages(tmp_path, MAINTENANT)
    assert [p["debut"][11:13] for p in bloc["liste"]] == ["12", "09"]
    assert len([m for m in caplog.messages if "sautée" in m]) == 1  # une seule ligne de journal, qui compte
    assert f"{len(sale) - 1} ligne" in " ".join(caplog.messages)  # la ligne vide ne compte pas, les autres si


def test_un_octet_invalide_ne_fait_perdre_que_sa_ligne(tmp_path: Path) -> None:
    (tmp_path / "passages.jsonl").write_bytes(json.dumps(tour(9)).encode() + b"\n\xff\xfe\n" + json.dumps(tour(12)).encode() + b"\n")
    assert [p["debut"][11:13] for p in lire_passages(tmp_path, MAINTENANT)["liste"]] == ["12", "09"]


def test_un_nom_hors_motif_fait_sauter_la_ligne_plutot_que_le_nom(tmp_path: Path) -> None:
    # Ôter le nom ferait passer pour propre un passage en échec : la ligne entière saute.
    bloc = lire_passages(ecrire(tmp_path, [tour(9), tour(10, echecs=("Liens",))]), MAINTENANT)
    assert [p["debut"][11:13] for p in bloc["liste"]] == ["09"]


def test_les_fins_de_ligne_crlf_et_l_absence_de_saut_final_sont_acceptees(tmp_path: Path) -> None:
    (tmp_path / "passages.jsonl").write_bytes((json.dumps(tour(9)) + "\r\n" + json.dumps(tour(10))).encode())
    assert len(lire_passages(tmp_path, MAINTENANT)["liste"]) == 2


# --- 200 lignes ----------------------------------------------------------------------------------------------------

def test_200_lignes_rendent_les_5_dernieres_et_le_dernier_sans_erreur_de_tout_le_fichier(tmp_path: Path) -> None:
    base = datetime(2026, 11, 20, 0, 0, 0, tzinfo=PARIS)
    lignes = [passage(iso(base + timedelta(hours=i)), iso(base + timedelta(hours=i, minutes=4)),
                      echecs=("liens",) if i >= 3 else ()) for i in range(200)]
    bloc = lire_passages(ecrire(tmp_path, lignes), MAINTENANT)
    assert [p["debut"] for p in bloc["liste"]] == [lignes[i]["debut"] for i in (199, 198, 197, 196, 195)]
    assert bloc["dernierSansErreur"] == {"debut": lignes[2]["debut"], "fin": lignes[2]["fin"]}


# --- la forme contre le témoin du site ------------------------------------------------------------------------------

def test_la_forme_du_bloc_est_celle_du_temoin_ecrit_par_le_site(tmp_path: Path) -> None:
    temoin = json.loads((HOTE.parent.parent / "tests/fixtures/bord/resume-exemple.json").read_text(encoding="utf-8"))["passages"]
    dossier = ecrire(tmp_path, [tour(8, echecs=("liens",)), tour(10, lancees=("rapprocher", "rappel-dimanche"))])
    bloc = lire_passages(dossier, MAINTENANT)
    assert list(bloc) == list(temoin)
    assert list(bloc["liste"][0]) == list(temoin["liste"][0])
    assert list(bloc["dernierSansErreur"]) == list(temoin["dernierSansErreur"])


# --- F1 : les fichiers écrits par passages-v2.sh lui-même -----------------------------------------------------------

def _sh_utilisable() -> bool:
    sh = shutil.which("sh")
    if sh is None:
        return False
    essai = subprocess.run([sh, "-c", "date -Iseconds -d 2026-12-08T10:00:00Z"], capture_output=True, text=True, check=False)
    return essai.returncode == 0 and essai.stdout.strip().startswith("2026-12-08T")


avec_sh = pytest.mark.skipif(not _sh_utilisable(), reason="sh et date GNU (-Iseconds -d) absents")


def passer(racine: Path, *tours: tuple[str, list[str], list[str], bool]) -> None:
    """Joue, par le vrai `passages-v2.sh`, des tours `(instant du début, lancées, échecs, fini)` ; `fini` faux : tour tué."""
    (racine / "output/tour").mkdir(parents=True, exist_ok=True)
    for debut, lancees, echecs, fini in tours:
        script = ". ./passages-v2.sh; RECO_HORAIRE_MAINTENANT=$DEBUT; passage_debut\n"
        script += "".join(f"passage_lancee {n}\n" for n in lancees) + "".join(f"passage_echec {n}\n" for n in echecs)
        if fini:
            script += "RECO_HORAIRE_MAINTENANT=$FIN; passage_fin\n"
        env = {"PATH": os.environ["PATH"], "TZ": "Etc/GMT-1", "RECO_V2_RACINE": racine.as_posix(),
               "DEBUT": debut, "FIN": iso(datetime.fromisoformat(debut) + timedelta(minutes=4))}
        subprocess.run(["sh", "-c", script], cwd=HOTE, env=env, check=True, capture_output=True, text=True)


@avec_sh
def test_les_fichiers_du_script_de_t2_se_lisent_tels_quels(tmp_path: Path) -> None:
    passer(tmp_path, ("2026-12-08T08:00:00+01:00", ["consolider", "detecter"], [], True),
           ("2026-12-08T10:00:00+01:00", ["consolider", "liens"], ["liens"], True),
           ("2026-12-08T12:00:00+01:00", ["consolider"], [], False))  # tué : son en-cours reste
    passer(tmp_path, ("2026-12-08T14:00:00+01:00", ["consolider"], [], True))  # trouve l'en-cours mort : le note `interrompu`
    bloc = lire_passages(tmp_path / "output/tour", MAINTENANT)
    assert [(p["debut"][11:16], p["lancees"], p["echecs"]) for p in bloc["liste"]] == [
        ("14:00", ["consolider"], []), ("12:00", [], ["interrompu"]),
        ("10:00", ["consolider", "liens"], ["liens"]), ("08:00", ["consolider", "detecter"], [])]
    assert bloc["dernierSansErreur"] == {"debut": "2026-12-08T14:00:00+01:00", "fin": "2026-12-08T14:04:00+01:00"}
    assert bloc["enCours"] is None


@avec_sh
def test_un_tour_en_cours_ecrit_par_le_script_se_lit_avec_son_fuseau(tmp_path: Path) -> None:
    passer(tmp_path, ("2026-12-08T17:30:00+01:00", ["consolider"], [], False))
    bloc = lire_passages(tmp_path / "output/tour", MAINTENANT)
    assert bloc["enCours"] == "2026-12-08T17:30:00+01:00"
    assert bloc["liste"] == []  # un tour en cours n'est pas dans la liste des passages finis


@avec_sh
def test_200_tours_ecrits_par_le_script_se_lisent_en_gardant_les_5_derniers(tmp_path: Path) -> None:
    base = datetime(2026, 11, 1, 0, 0, 0, tzinfo=PARIS)
    # Un lancement de `sh` par tour serait long : 199 lignes posées d'avance, puis deux vrais tours du script.
    (tmp_path / "output/tour").mkdir(parents=True)
    lignes = [json.dumps({"debut": iso(base + timedelta(hours=i)), "fin": iso(base + timedelta(hours=i, minutes=3)),
                          "lancees": [], "echecs": []}) for i in range(199)]
    (tmp_path / "output/tour/passages.jsonl").write_bytes(("\n".join(lignes) + "\n").encode())
    passer(tmp_path, (iso(base + timedelta(hours=199)), ["consolider"], [], True),
           (iso(base + timedelta(hours=200)), ["consolider"], [], True))  # le 201e tour chasse le premier : 200 lignes
    assert len((tmp_path / "output/tour/passages.jsonl").read_text(encoding="utf-8").splitlines()) == 200
    bloc = lire_passages(tmp_path / "output/tour", base + timedelta(hours=300))
    assert bloc["liste"][0]["debut"] == iso(base + timedelta(hours=200))
    assert len(bloc["liste"]) == 5


def test_le_module_ne_lit_pas_l_horloge_reelle() -> None:
    source = Path(bord_passages.__file__).read_text(encoding="utf-8")
    assert "now(" not in source and "utcnow" not in source and "time.time" not in source
