"""L'horaire de la V2 sur l'hôte, `deploy/venus-v2/horaire.py` : HOR-1 à HOR-11 (PR-ATELIER, tranche A1, plan du 25/11/2026).

ATELIER-D6 : la fenêtre de la V1, son prochain tour, la marge d'une étape (l'égalité refuse) ; ATELIER-D7 : la
crontab de la V1 comparée aux trois horaires que l'horaire connaît. N-4 (la borne), N-6 (l'alerte à 70 min) et N-7
(les planchers) viennent du § 11 du plan. Le module est importé par son chemin (N-8), et chaque sous-commande est
aussi jouée en sous-processus, comme les scripts `sh` de la partie C la lanceront. Toutes les heures sont écrites
en dur avec leur décalage (F6, F15) : aucune ne vient de l'horloge réelle.
"""
from __future__ import annotations

import importlib.util
import io
import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import review_publier

CHEMIN = Path(__file__).resolve().parents[1] / "deploy" / "venus-v2" / "horaire.py"
_spec = importlib.util.spec_from_file_location("horaire_v2", CHEMIN)
horaire = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(horaire)


def h(texte: str) -> datetime:
    return datetime.fromisoformat(texte)


V1 = "/srv/essai/docker/reco/depot/deploy/venus/tick.sh"
CRONTAB_BONNE = f"""# m h dom mon dow command
*/10 9-18 * * 0  {V1}
*/10 11-16 * * 5 {V1}
5    */2  * * *  {V1}
45 */2 * * * /srv/essai/docker/reco-v2/hote/courant/tour-v2.sh
10,40 * * * * /srv/essai/docker/reco-v2/hote/courant/bord-v2.sh >> /srv/essai/docker/reco-v2/journaux/bord.log 2>&1
15 1 * * 1 RECO_V2_RACINE=/srv/essai/docker/reco-v2 RECO_V2_ENV_SALON=/srv/essai/docker/reco-v2/env/publieur.env /srv/essai/docker/reco-v2/hote/courant/deploy/venus-v2/liens-v2.sh >> /srv/essai/docker/reco-v2/journaux/liens.log 2>&1
0 4 * * * /srv/essai/docker/reco/sauvegarde.sh
*/5 * * * * /srv/essai/autre/tick.sh
"""


def lancer(*args: str, maintenant: str | None = None, entree: str = "") -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if k != "RECO_HORAIRE_MAINTENANT"}
    env["PYTHONIOENCODING"] = "utf-8"  # sous Windows, un tube est en cp1252 ; sous Linux, Python lit déjà l'UTF-8
    if maintenant is not None:
        env["RECO_HORAIRE_MAINTENANT"] = maintenant
    return subprocess.run([sys.executable, str(CHEMIN), *args], input=entree, capture_output=True, text=True,
                          encoding="utf-8", env=env, timeout=60, check=False)


# HOR-1 et HOR-2 : la fenêtre de la V1 (T2).

def test_hor1_le_dimanche_la_fenetre_va_de_9_h_a_18_h_59() -> None:
    assert horaire.dans_fenetre(h("2026-11-29T09:00:00+01:00"))
    assert horaire.dans_fenetre(h("2026-11-29T18:59:00+01:00"))
    assert not horaire.dans_fenetre(h("2026-11-29T08:59:00+01:00"))
    assert not horaire.dans_fenetre(h("2026-11-29T19:00:00+01:00"))


def test_hor2_le_vendredi_la_fenetre_va_de_11_h_a_16_h_59() -> None:
    assert horaire.dans_fenetre(h("2026-11-27T11:00:00+01:00"))
    assert horaire.dans_fenetre(h("2026-11-27T16:59:00+01:00"))
    assert not horaire.dans_fenetre(h("2026-11-27T17:00:00+01:00"))
    assert not horaire.dans_fenetre(h("2026-11-27T10:59:00+01:00"))
    assert not horaire.dans_fenetre(h("2026-11-26T11:05:00+01:00"))  # un jeudi


def test_hor1_hors_fenetre_en_sous_processus() -> None:
    assert lancer("hors-fenetre", maintenant="2026-11-27T11:05:00+01:00").returncode == 1
    assert lancer("hors-fenetre", maintenant="2026-11-26T11:05:00+01:00").returncode == 0


# HOR-3, HOR-4 et HOR-7 : le prochain tour de la V1.

def test_hor3_un_mardi_a_3_h_40_le_prochain_tour_est_a_4_h_05() -> None:
    assert horaire.prochain_tour_v1(h("2026-11-24T03:40:00+01:00")) == h("2026-11-24T04:05:00+01:00")


def test_hor3_un_tour_de_la_minute_en_cours_compte_deja() -> None:
    assert horaire.prochain_tour_v1(h("2026-11-24T04:05:30+01:00")) == h("2026-11-24T04:05:00+01:00")


def test_hor4_samedi_a_23_h_50_le_prochain_tour_est_dimanche_a_0_h_05() -> None:
    assert horaire.prochain_tour_v1(h("2026-11-28T23:50:00+01:00")) == h("2026-11-29T00:05:00+01:00")
    assert horaire.prochain_tour_v1(h("2026-11-29T09:01:00+01:00")) == h("2026-11-29T09:10:00+01:00")


def test_hor7a_le_dernier_dimanche_d_octobre_les_deux_2_h_05_comptent() -> None:
    assert horaire.prochain_tour_v1(h("2026-10-25T01:50:00+02:00")) == h("2026-10-25T02:05:00+02:00")
    # À 2 h 50 de l'heure d'été, le second 2 h 05 (heure d'hiver) tombe 15 min plus tard.
    assert horaire.prochain_tour_v1(h("2026-10-25T02:50:00+02:00")) == h("2026-10-25T02:05:00+01:00")
    assert horaire.prochain_tour_v1(h("2026-10-25T02:50:00+01:00")) == h("2026-10-25T04:05:00+01:00")


def test_hor7b_le_dernier_dimanche_de_mars_3_h_00_remplace_le_2_h_05_saute() -> None:
    assert horaire.prochain_tour_v1(h("2026-03-29T01:50:00+01:00")) == h("2026-03-29T03:00:00+02:00")
    assert horaire.prochain_tour_v1(h("2026-03-29T03:01:00+02:00")) == h("2026-03-29T04:05:00+02:00")


def test_f2_l_heure_de_paris_est_celle_de_review_publier() -> None:
    """F2 : la règle de l'heure d'été est copiée de `review_publier._paris` (l'hôte n'a que `deploy/venus-v2/`) ;
    les deux se jouent sur la même table d'instants, autour des deux changements d'heure de trois années."""
    instants = [datetime(an, mois, jour, heure, minute, tzinfo=UTC)
                for an, mois, jour in ((2026, 3, 29), (2026, 10, 25), (2027, 3, 28), (2027, 10, 31), (2028, 3, 26))
                for heure in (0, 1, 2) for minute in (0, 59)]
    instants += [datetime(2026, 7, 1, 12, tzinfo=UTC), datetime(2026, 12, 31, 23, 30, tzinfo=UTC)]
    for u in instants:
        assert horaire._paris(u) == review_publier._paris(u.timestamp()).replace(tzinfo=None), u


# HOR-5, HOR-9 et N-7 : la marge.

def test_hor5_la_duree_la_plus_longue_l_emporte_sur_le_plancher() -> None:
    assert horaire.marge("transcrire", [1800, 3000, 2000]) == timedelta(minutes=60)


def test_hor5_le_plancher_l_emporte_sur_une_duree_plus_courte() -> None:
    assert horaire.marge("transcrire", [600]) == timedelta(minutes=50)


def test_hor5_sans_mesure_le_plancher_seul() -> None:
    assert horaire.marge("transcrire", []) == timedelta(minutes=50)


def test_n7_les_planchers_de_chaque_etape() -> None:
    attendus = {"consolider": 5, "reconcilier": 10, "recuperer": 30, "detecter": 5, "transcrire": 40,
                "extraire": 20, "chercher-liens": 15, "finaliser": 15, "preparer": 5, "verser-publication": 5,
                "recover": 5, "veiller-modeles": 5, "deployer": 15, "inconnue": 5,  # deployer : § 3.4, C3b
                "lire-bandeaux": 10, "rapprocher": 10,  # PR-BANDEAUX, B3a et B4
                "sorties": 15,  # R4b : plusieurs recherches réseau par carte, comme chercher-liens
                "voix": 15}  # PR-VOIX, C2 : un épisode par passage
    assert {e: horaire.marge(e, []) - timedelta(minutes=10) for e in attendus} == {
        e: timedelta(minutes=m) for e, m in attendus.items()}


def test_hor9_un_fichier_de_durees_bien_forme_est_lu(tmp_path: Path) -> None:
    f = tmp_path / "durees.json"
    f.write_text('{"transcrire": [1500, 1800.5], "extraire": [60]}', encoding="utf-8")
    messages: list[str] = []
    assert horaire.lire_durees(f, "transcrire", messages.append) == [1500, 1800.5]
    assert horaire.lire_durees(f, "detecter", messages.append) == []
    assert messages == []


@pytest.mark.parametrize("contenu", [
    None, "{pas du json", b"\xff\xfe", "[1, 2]", '{"transcrire": 1500}', '{"transcrire": ["1500"]}',
    '{"transcrire": [-1]}', '{"transcrire": [true]}', '{"transcrire": [NaN]}', '{"transcrire": [1e9]}',
])
def test_hor9_des_durees_absentes_illisibles_ou_hors_forme_donnent_le_plancher_et_un_message(
        tmp_path: Path, contenu: str | bytes | None) -> None:
    f = tmp_path / "durees.json"
    if isinstance(contenu, bytes):
        f.write_bytes(contenu)
    elif contenu is not None:
        f.write_text(contenu, encoding="utf-8")
    messages: list[str] = []
    assert horaire.lire_durees(f, "transcrire", messages.append) == []
    assert len(messages) == 1
    assert "transcrire" in messages[0]
    assert "plancher" in messages[0]


def test_hor9_le_message_part_sur_la_sortie_d_erreur_en_ligne_de_commande(tmp_path: Path) -> None:
    r = lancer("tient", "detecter", str(tmp_path / "absent.json"), maintenant="2026-11-24T03:40:00+01:00")
    assert r.returncode == 0
    assert r.stdout == ""
    assert "detecter" in r.stderr
    assert "plancher" in r.stderr


# HOR-6 et HOR-10 : l'étape tient-elle avant le prochain tour de la V1 (T8) ?

def test_hor6_transcrire_refusee_a_3_h_20_acceptee_a_2_h_45() -> None:
    refus = horaire.refus("transcrire", h("2026-11-24T03:20:00+01:00"), [])
    assert refus == "trop près de la V1 : transcrire (marge 50 min, prochain tour de la V1 à 04:05)"
    assert horaire.refus("transcrire", h("2026-11-24T02:45:00+01:00"), []) is None


def test_hor10_l_egalite_refuse() -> None:
    assert horaire.refus("detecter", h("2026-11-27T10:45:00+01:00"), []) == (
        "trop près de la V1 : detecter (marge 15 min, prochain tour de la V1 à 11:00)")


def test_hor10_une_minute_avant_l_egalite_l_etape_tient() -> None:
    assert horaire.refus("detecter", h("2026-11-27T10:44:00+01:00"), []) is None


def test_hor6_tient_en_sous_processus_lit_les_durees(tmp_path: Path) -> None:
    f = tmp_path / "durees.json"
    f.write_text('{"transcrire": [4200]}', encoding="utf-8")  # 70 min : marge de 80 min
    r = lancer("tient", "transcrire", str(f), maintenant="2026-11-24T02:45:00+01:00")
    assert (r.returncode, r.stdout, r.stderr) == (
        1, "trop près de la V1 : transcrire (marge 80 min, prochain tour de la V1 à 04:05)\n", "")
    assert lancer("tient", "detecter", str(f), maintenant="2026-11-24T02:45:00+01:00").returncode == 0


# N-6, étendue à toutes les étapes (revue 2, T2-1) : « <étape> ne tient plus avant la V1 », dès 70 min de marge.

def test_n6_l_alerte_part_des_70_min_de_marge() -> None:
    assert horaire.ne_tient_plus("transcrire", [3600]) == "transcrire ne tient plus avant la V1 : marge de 70 min, 70 ou plus"
    assert horaire.ne_tient_plus("transcrire", [3599]) is None
    assert horaire.ne_tient_plus("transcrire", []) is None


def test_t21_la_meme_regle_vaut_pour_toute_etape_avec_son_plancher() -> None:
    assert horaire.ne_tient_plus("consolider", [3600]) == "consolider ne tient plus avant la V1 : marge de 70 min, 70 ou plus"
    assert horaire.ne_tient_plus("consolider", [3599, 120]) is None
    assert horaire.ne_tient_plus("inconnue", []) is None  # plancher de 5 min : marge de 15


def test_n6_tient_dans_le_tour_en_sous_processus(tmp_path: Path) -> None:
    f = tmp_path / "durees.json"
    f.write_text('{"transcrire": [4500], "consolider": [60]}', encoding="utf-8")  # 75 min, TOUR-18
    r = lancer("tient-dans-le-tour", "transcrire", str(f))
    assert (r.returncode, r.stdout) == (1, "transcrire ne tient plus avant la V1 : marge de 85 min, 70 ou plus\n")
    assert lancer("tient-dans-le-tour", "consolider", str(f)).returncode == 0
    f.write_text('{"transcrire": [1500]}', encoding="utf-8")
    assert lancer("tient-dans-le-tour", "transcrire", str(f)).returncode == 0


# HOR-11 (N-4) : la borne de `timeout`.

def test_hor11_la_borne_laisse_5_min_avant_le_prochain_tour() -> None:
    assert horaire.borne(h("2026-11-24T03:40:00+01:00")) == 20 * 60
    assert horaire.borne(h("2026-11-24T03:40:30+01:00")) == 20 * 60 - 30


def test_hor11_la_borne_ne_vaut_jamais_0() -> None:
    """`timeout 0` ne borne rien : trop près du tour, la borne vaut 1 s."""
    assert horaire.borne(h("2026-11-24T04:00:00+01:00")) == 1
    assert horaire.borne(h("2026-11-24T04:03:00+01:00")) == 1


def test_hor11_borne_en_sous_processus() -> None:
    r = lancer("borne", maintenant="2026-11-24T03:40:00+01:00")
    assert (r.returncode, r.stdout) == (0, "1200\n")


# HOR-8 (ATELIER-D7) : la crontab de la V1.

def test_hor8_les_trois_lignes_et_d_autres_lignes_sont_acceptees() -> None:
    assert horaire.ecarts_crontab(CRONTAB_BONNE) == []


def test_hor8_une_ligne_changee_est_refusee_avec_la_ligne() -> None:
    texte = CRONTAB_BONNE.replace("*/10 9-18 * * 0", "*/10 9-19 * * 0")
    assert horaire.ecarts_crontab(texte) == [f"ligne inattendue : */10 9-19 * * 0  {V1}",
                                             "ligne absente : */10 9-18 * * 0 …/tick.sh"]


def test_hor8_une_ligne_ajoutee_ou_doublee_est_refusee() -> None:
    assert horaire.ecarts_crontab(CRONTAB_BONNE + f"0 3 * * 1 {V1}\n") == [f"ligne inattendue : 0 3 * * 1 {V1}"]
    assert horaire.ecarts_crontab(CRONTAB_BONNE + f"5 */2 * * * {V1}\n") == [f"ligne inattendue : 5 */2 * * * {V1}"]


def test_hor8_une_ligne_retiree_ou_mise_en_commentaire_est_refusee() -> None:
    retiree = CRONTAB_BONNE.replace(f"*/10 11-16 * * 5 {V1}\n", "")
    assert horaire.ecarts_crontab(retiree) == ["ligne absente : */10 11-16 * * 5 …/tick.sh"]
    commentee = CRONTAB_BONNE.replace("5    */2", "#5    */2")
    assert horaire.ecarts_crontab(commentee) == ["ligne absente : 5 */2 * * * …/tick.sh"]
    assert len(horaire.ecarts_crontab("")) == 3


def test_hor8_crontab_v1_en_sous_processus() -> None:
    assert lancer("crontab-v1", entree=CRONTAB_BONNE).returncode == 0
    r = lancer("crontab-v1", entree=CRONTAB_BONNE.replace(f"*/10 11-16 * * 5 {V1}\n", ""))
    assert (r.returncode, r.stdout) == (1, "ligne absente : */10 11-16 * * 5 …/tick.sh\n")


# TOUR-V2 (6/12/2026) : la ligne `1-9 12 * * 5` de la V1, posée le 4/12, est acceptée sans être exigée.

def test_tour_v2_la_ligne_du_vendredi_midi_est_acceptee_avec_ou_sans() -> None:
    avec = CRONTAB_BONNE + f"1-9 12 * * 5 {V1}\n"
    assert horaire.ecarts_crontab(avec) == []
    assert lancer("crontab-v1", entree=avec).returncode == 0
    assert horaire.ecarts_crontab(CRONTAB_BONNE) == []


def test_tour_v2_la_ligne_du_vendredi_midi_doublee_est_refusee() -> None:
    doublee = CRONTAB_BONNE + f"1-9 12 * * 5 {V1}\n" * 2
    assert horaire.ecarts_crontab(doublee) == [f"ligne inattendue : 1-9 12 * * 5 {V1}"]
    r = lancer("crontab-v1", entree=doublee)
    assert (r.returncode, r.stdout) == (1, f"ligne inattendue : 1-9 12 * * 5 {V1}\n")


def test_tour_v2_les_minutes_du_vendredi_midi_sont_des_tours_de_la_v1() -> None:
    assert horaire.prochain_tour_v1(h("2026-12-04T12:02:00+01:00")) == h("2026-12-04T12:02:00+01:00")
    assert horaire.prochain_tour_v1(h("2026-12-04T12:09:30+01:00")) == h("2026-12-04T12:09:00+01:00")
    assert horaire.prochain_tour_v1(h("2026-12-04T13:02:00+01:00")) == h("2026-12-04T13:10:00+01:00")


# L'heure : `RECO_HORAIRE_MAINTENANT`, sinon l'horloge.

def test_maintenant_lit_la_variable_avec_son_decalage() -> None:
    u = horaire.maintenant({"RECO_HORAIRE_MAINTENANT": "2026-11-24T03:40:00+01:00"})
    assert u == h("2026-11-24T02:40:00+00:00")
    assert u.utcoffset() == timedelta(0)


def test_maintenant_sans_variable_lit_l_horloge() -> None:
    fixe = h("2026-11-24T02:40:00+00:00")
    assert horaire.maintenant({}, lambda: fixe) is fixe
    assert horaire.maintenant({}).utcoffset() == timedelta(0)


@pytest.mark.parametrize("valeur", ["2026-11-24T03:40:00", "", "demain"])
def test_maintenant_refuse_une_heure_sans_decalage_ou_illisible(valeur: str) -> None:
    with pytest.raises(ValueError, match="RECO_HORAIRE_MAINTENANT"):
        horaire.maintenant({"RECO_HORAIRE_MAINTENANT": valeur})


def test_une_heure_illisible_rend_2_en_sous_processus() -> None:
    r = lancer("borne", maintenant="2026-11-24T03:40:00")
    assert r.returncode == 2
    assert "RECO_HORAIRE_MAINTENANT" in r.stderr
    assert r.stdout == ""


# `main` en processus, pour la couverture (les sous-processus ne sont pas mesurés).

def test_main_en_processus(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
                           tmp_path: Path) -> None:
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "2026-11-24T03:20:00+01:00")
    monkeypatch.setattr(sys, "stdin", io.StringIO(CRONTAB_BONNE))
    assert horaire.main(["crontab-v1"]) == 0
    monkeypatch.setattr(sys, "stdin", io.StringIO(""))
    assert horaire.main(["crontab-v1"]) == 1
    assert horaire.main(["hors-fenetre"]) == 0
    assert horaire.main(["borne"]) == 0
    f = tmp_path / "durees.json"
    f.write_text('{"transcrire": [4500]}', encoding="utf-8")
    assert horaire.main(["tient", "transcrire", str(f)]) == 1
    assert horaire.main(["tient", "detecter", str(f)]) == 0
    assert horaire.main(["tient-dans-le-tour", "transcrire", str(f)]) == 1
    assert horaire.main(["tient-dans-le-tour", "transcrire", str(tmp_path / "absent.json")]) == 0
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "demain")
    assert horaire.main(["borne"]) == 2
    sortie = capsys.readouterr()
    assert sortie.out.splitlines() == [
        "ligne absente : */10 9-18 * * 0 …/tick.sh", "ligne absente : */10 11-16 * * 5 …/tick.sh",
        "ligne absente : 5 */2 * * * …/tick.sh", "2400",
        "trop près de la V1 : transcrire (marge 85 min, prochain tour de la V1 à 04:05)",
        "transcrire ne tient plus avant la V1 : marge de 85 min, 70 ou plus"]
    assert "absent.json" in sortie.err
    assert "RECO_HORAIRE_MAINTENANT" in sortie.err
    monkeypatch.setenv("RECO_HORAIRE_MAINTENANT", "2026-11-27T11:05:00+01:00")
    assert horaire.main(["hors-fenetre"]) == 1
