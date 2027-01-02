"""Le rappel du dimanche soir : `tools/rappel_dimanche.py` (BV-4b-2, T3 ; plan de BV-4b § 1, § 3 et § 4 ; constats 11 et 13 du § 7).

Port de `tests/test_rappel_dimanche.py` de la V1, adapté au partage du travail de la V2 : Python rend le texte (`texte`, qui le
laisse dans `output/bord/rappel-texte.txt` avec la semaine ISO en première ligne) et marque la semaine (`marquer`) ; l'envoi par
`envoyer_salon` est dans `deploy/venus-v2/bord-v2.sh` (`tests/test_atelier_bord_rappel.py`). Le résumé est injecté (un faux
`lire_resume`), l'horloge aussi (F15) : aucun réseau, aucun envoi. Les instants sont en UTC, en décembre (Paris = UTC + 1) : sans
`tzdata` (le poste), le module compte l'heure en UTC (19 h pour 20 h de Paris), ce qui rend le même verdict ces jours-là.
Attendus en dur (F6).
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

import bord_resume
import common
import rappel_dimanche
from rappel_dimanche import A_ENVOYER, main

DIMANCHE_20H = datetime(2026, 12, 13, 19, 0, tzinfo=UTC)  # 20 h à Paris, semaine ISO 2026-W50
SEMAINE = "2026-W50"
A_ENVOYER_EN_DUR = 10  # le code que le shell attend : « un texte est laissé, envoie-le » (revue de BV-4b-2, tour 2, constat 8)


def ligne(bloc: str, texte: str, *, inconnu: bool = False, note: bool = False) -> dict[str, Any]:
    return {"bloc": bloc, "texte": texte, "guid": None, "inconnu": inconnu, "note": note, "href": None}


def resume(*lignes: dict[str, Any], total: int | None = None) -> dict[str, Any]:
    return {"afaire": {"liste": list(lignes), "total": len(lignes) if total is None else total}}


@pytest.fixture
def bord(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "output")
    monkeypatch.delenv("RECO_BORD_DIR", raising=False)
    (tmp_path / "output" / "bord").mkdir(parents=True)
    return tmp_path / "output" / "bord"


ALLUME = {"RECO_RAPPEL_DIMANCHE": "1"}
A_FAIRE = resume(ligne("relecture", "relire S6·E12 (2 recos)"), ligne("liens", "1 lien mort"))


def lance(maintenant: datetime, lu: dict[str, Any] | Exception | None = A_FAIRE, *args: str, env: dict[str, str] | None = None) -> int:
    def lire_resume(source: str, instant: datetime) -> dict[str, Any]:
        if isinstance(lu, Exception):
            raise lu
        if lu is None:
            raise AssertionError("le résumé n'aurait pas dû être lu")
        return lu
    return main(["texte", *args], maintenant=maintenant, env=ALLUME if env is None else env, lire_resume=lire_resume)


def texte_laisse(bord: Path) -> list[str] | None:
    chemin = bord / "rappel-texte.txt"
    return chemin.read_bytes().decode("utf-8").split("\n") if chemin.exists() else None


# --- Le texte (F8 : un compte dans le texte diffère du nombre de lignes) ---------------------------------------------------

def test_le_texte_joint_les_lignes_par_un_point_median_apres_il_te_reste(bord: Path) -> None:
    assert lance(DIMANCHE_20H) == A_ENVOYER
    assert texte_laisse(bord) == [SEMAINE, "🗒️ Il te reste : relire S6·E12 (2 recos) · 1 lien mort", ""]


def test_des_lignes_inconnues_seules_partent_sous_une_autre_forme_jamais_un_silence(bord: Path) -> None:
    lu = resume(ligne("liens", "liens morts : rapport ancien du 01/12", inconnu=True, note=True), ligne("sorties", "sorties : inconnu", inconnu=True))
    assert lance(DIMANCHE_20H, lu) == A_ENVOYER
    assert texte_laisse(bord)[1] == "🗒️ Rien de sûr cette semaine : liens morts : rapport ancien du 01/12 · sorties : inconnu"


def test_une_ligne_inconnue_a_cote_d_une_vraie_tache_ne_change_pas_l_en_tete(bord: Path) -> None:
    lu = resume(ligne("relecture", "relire S6·E12 (1 reco)"), ligne("sorties", "sorties : inconnu", inconnu=True))
    lance(DIMANCHE_20H, lu)
    assert texte_laisse(bord)[1] == "🗒️ Il te reste : relire S6·E12 (1 reco) · sorties : inconnu"


def test_le_plafond_du_bloc_laisse_tomber_des_lignes_et_le_texte_dit_combien(bord: Path) -> None:
    lu = resume(*(ligne("reseaux", f"réseaux de E{n} : YouTube") for n in range(30)), total=42)  # 30 lignes, 42 à faire
    lance(DIMANCHE_20H, lu)
    assert texte_laisse(bord)[1].endswith(" · … et 12 autres")
    assert texte_laisse(bord)[1].count(" · ") == 30  # les 30 lignes puis la fin : 12 est le total moins les lignes, pas leur nombre


def test_une_seule_ligne_laissee_tomber_se_dit_au_singulier(bord: Path) -> None:
    """Revue de BV-4b-2, tour 1, constat 9 : « … et 1 autre », pas « 1 autres »."""
    lance(DIMANCHE_20H, resume(*(ligne("reseaux", f"réseaux de E{n} : YouTube") for n in range(30)), total=31))
    assert texte_laisse(bord)[1].endswith(" · … et 1 autre")


def test_sans_ligne_laissee_tomber_le_texte_ne_dit_pas_et_autres(bord: Path) -> None:
    lance(DIMANCHE_20H, resume(ligne("liens", "2 liens morts")))
    assert texte_laisse(bord)[1] == "🗒️ Il te reste : 2 liens morts"


def test_un_bloc_afaire_absent_du_resume_se_dit_inconnu_jamais_rien_a_faire(bord: Path) -> None:
    lance(DIMANCHE_20H, {"afaire": None})
    assert texte_laisse(bord)[1] == "🗒️ Rien de sûr cette semaine : à faire : inconnu"


def test_une_liste_vide_ne_dit_rien_et_ne_laisse_aucun_texte(bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="reco.rappel_dimanche"):
        assert lance(DIMANCHE_20H, resume()) == 0
    assert texte_laisse(bord) is None and not (bord / "rappel.json").exists()
    assert "rien à dire" in caplog.text


def test_le_texte_ne_cite_jamais_les_signalements_ni_aucun_lien(bord: Path) -> None:
    lance(DIMANCHE_20H)
    assert "signalement" not in texte_laisse(bord)[1] and "http" not in texte_laisse(bord)[1]


# --- La règle : interrupteur, dimanche, 20 h, une fois par semaine ISO ---------------------------------------------------------

@pytest.mark.parametrize("env", [{}, {"RECO_RAPPEL_DIMANCHE": "0"}, {"RECO_RAPPEL_DIMANCHE": "true"}, {"RECO_RAPPEL_DIMANCHE": " 1"}, {"RECO_RAPPEL_DIMANCHE": ""}])
def test_sans_la_valeur_exacte_1_rien_n_est_lu_ni_laisse(bord: Path, env: dict[str, str]) -> None:
    assert lance(DIMANCHE_20H, None, env=env) == 0  # `None` : le résumé lu lèverait
    assert texte_laisse(bord) is None


@pytest.mark.parametrize("jour", range(7, 13))  # du lundi 7 au samedi 12 décembre 2026, tard le soir
def test_un_autre_jour_que_le_dimanche_rien_n_est_lu(bord: Path, jour: int) -> None:
    assert lance(datetime(2026, 12, jour, 21, 0, tzinfo=UTC), None) == 0
    assert texte_laisse(bord) is None


@pytest.mark.parametrize("heure, minute", [(0, 0), (12, 0), (18, 59)])  # 19 h 59 à Paris au plus
def test_le_dimanche_avant_20_h_a_paris_rien_n_est_lu(bord: Path, heure: int, minute: int) -> None:
    assert lance(datetime(2026, 12, 13, heure, minute, tzinfo=UTC), None) == 0
    assert texte_laisse(bord) is None


@pytest.mark.parametrize("heure, minute", [(19, 0), (19, 1), (22, 59)])  # de 20 h à 23 h 59 à Paris
def test_le_dimanche_des_20_h_a_paris_le_texte_est_laisse(bord: Path, heure: int, minute: int) -> None:
    assert lance(datetime(2026, 12, 13, heure, minute, tzinfo=UTC)) == A_ENVOYER
    assert texte_laisse(bord) is not None


def test_une_semaine_deja_marquee_ne_laisse_rien_la_suivante_oui(bord: Path) -> None:
    (bord / "rappel.json").write_bytes(b'{"semaine": "2026-W50", "envoye": "2026-12-13T20:01:00+01:00"}\n')
    assert lance(datetime(2026, 12, 13, 22, 0, tzinfo=UTC), None) == 0  # même dimanche, plus tard : pas relu
    assert texte_laisse(bord) is None
    assert lance(datetime(2026, 12, 20, 19, 0, tzinfo=UTC)) == A_ENVOYER  # le dimanche suivant : 2026-W51
    assert texte_laisse(bord)[0] == "2026-W51"


def test_la_semaine_est_l_annee_et_la_semaine_iso_au_changement_d_annee(bord: Path) -> None:
    # Le dimanche 3 janvier 2027 est dans la semaine 53 de 2026 (ISO), pas dans une semaine de 2027 : une année civile ou un
    # simple jour donnerait une autre clé, et le rappel repartirait.
    (bord / "rappel.json").write_bytes(b'{"semaine": "2026-W53", "envoye": "2027-01-03T20:01:00+01:00"}\n')
    assert lance(datetime(2027, 1, 3, 21, 0, tzinfo=UTC), None) == 0
    assert texte_laisse(bord) is None
    lance(datetime(2027, 1, 10, 19, 0, tzinfo=UTC))
    assert texte_laisse(bord)[0] == "2027-W01"


# --- Un état illisible : rien envoyé, rien écrit, jamais écrasé (F4, F22) ------------------------------------------------------

@pytest.mark.parametrize("contenu", [b"pas du json", b"", b'{"envoye": "x"}', b'{"semaine": 50}', b"[]", b'{"semaine": null}'])
def test_un_etat_illisible_ne_laisse_aucun_texte_et_n_est_pas_ecrase(bord: Path, contenu: bytes, caplog: pytest.LogCaptureFixture) -> None:
    (bord / "rappel.json").write_bytes(contenu)
    with caplog.at_level(logging.ERROR, logger="reco.rappel_dimanche"):
        assert lance(DIMANCHE_20H, None) == 1
    assert texte_laisse(bord) is None and (bord / "rappel.json").read_bytes() == contenu
    assert "rappel.json" in caplog.text and "illisible" in caplog.text


def test_un_etat_illisible_un_autre_jour_ne_dit_rien_il_n_est_lu_que_le_dimanche_soir(bord: Path) -> None:
    (bord / "rappel.json").write_bytes(b"pas du json")
    assert lance(datetime(2026, 12, 9, 12, 0, tzinfo=UTC), None) == 0


def test_un_texte_d_un_passage_precedent_ne_reste_pas_quand_il_n_y_a_rien_a_dire(bord: Path) -> None:
    (bord / "rappel-texte.txt").write_bytes(b"2026-W49\nvieux texte\n")
    assert lance(DIMANCHE_20H, resume()) == 0
    assert texte_laisse(bord) is None  # sinon le shell enverrait le texte d'hier


# --- Un résumé qui ne se construit pas : le code 1, le journal, aucun texte ---------------------------------------------------------

def test_un_resume_qui_leve_rend_1_sans_texte_et_le_dit_au_journal(bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.ERROR, logger="reco.rappel_dimanche"):
        assert lance(DIMANCHE_20H, OSError("disque")) == 1
    assert texte_laisse(bord) is None and "OSError" in caplog.text


def test_le_resume_est_lu_a_l_instant_donne_et_pour_la_source_demandee(bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    vus: list[Any] = []

    def construire(source: str, *, maintenant: datetime, **plus: Any) -> dict[str, Any]:
        vus.append((source, maintenant, plus))
        return A_FAIRE
    monkeypatch.setattr(bord_resume, "construire", construire)
    assert main(["texte", "--source", "autre"], maintenant=DIMANCHE_20H, env=ALLUME) == A_ENVOYER
    assert vus == [("autre", DIMANCHE_20H, {})]  # lecture seule : ni cases appliquées ni simulées


# --- Où le texte est laissé, et le code qui le dit (revue de BV-4b-2, tour 2, constat 8) -----------------------------------------------

def test_le_code_a_envoyer_est_celui_que_le_shell_attend_et_n_est_ni_zero_ni_un_code_d_echec() -> None:
    assert A_ENVOYER == A_ENVOYER_EN_DUR and A_ENVOYER not in (0, 1, 2, 3, 4, 70, 75, 124, 137)


def test_le_texte_va_toujours_la_ou_l_hote_le_lit_meme_si_recobord_dir_pointe_ailleurs(
        bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """L'hôte lit `$ETAT/rappel-texte.txt`, soit `output/bord` ; `rappel.json`, lui, suit `bord_distant.dossier()` (RECO_BORD_DIR). Avant, le
    texte suivait aussi la variable : posée ailleurs, il partait là où l'hôte ne le cherchait pas, et le rappel se perdait sans alerte."""
    ailleurs = tmp_path / "ailleurs"
    ailleurs.mkdir()
    monkeypatch.setenv("RECO_BORD_DIR", str(ailleurs))
    assert lance(DIMANCHE_20H) == A_ENVOYER
    assert texte_laisse(bord) is not None and not (ailleurs / "rappel-texte.txt").exists()
    (bord / "rappel-texte.txt").unlink()
    (ailleurs / "rappel.json").write_bytes(b'{"semaine": "2026-W50", "envoye": "2026-12-13T20:01:00+01:00"}\n')  # l'état, lui, suit la variable
    assert lance(DIMANCHE_20H, None) == 0 and texte_laisse(bord) is None


def test_le_texte_d_hier_est_efface_la_ou_l_hote_le_lit_meme_si_recobord_dir_pointe_ailleurs(
        bord: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ailleurs = tmp_path / "ailleurs"
    ailleurs.mkdir()
    monkeypatch.setenv("RECO_BORD_DIR", str(ailleurs))
    (bord / "rappel-texte.txt").write_bytes(b"2026-W49\nvieux texte\n")
    assert lance(DIMANCHE_20H, resume()) == 0
    assert texte_laisse(bord) is None


def test_un_dossier_du_texte_absent_est_cree_au_lieu_de_perdre_le_rappel(bord: Path) -> None:
    bord.rmdir()
    assert lance(DIMANCHE_20H) == A_ENVOYER and texte_laisse(bord) is not None


# --- L'écriture : octets LF, atomique (F13) ----------------------------------------------------------------------------------

def test_le_texte_laisse_est_en_lf_avec_un_saut_final_et_sans_retour_chariot(bord: Path) -> None:
    lance(DIMANCHE_20H)
    octets = (bord / "rappel-texte.txt").read_bytes()
    assert octets == "2026-W50\n🗒️ Il te reste : relire S6·E12 (2 recos) · 1 lien mort\n".encode() and b"\r" not in octets


# --- Marquer la semaine (après un envoi réussi, par le shell) ----------------------------------------------------------------

def test_marquer_ecrit_la_semaine_et_l_heure_de_paris_en_octets_lf(bord: Path) -> None:
    assert main(["marquer", "--semaine", SEMAINE], maintenant=datetime(2026, 12, 13, 19, 2, 3, tzinfo=UTC)) == 0
    attendu = b'{"semaine": "2026-W50", "envoye": "2026-12-13T20:02:03+01:00"}\n'
    # Sans `tzdata` (le poste), l'heure est celle d'UTC : le test lit la semaine et la forme, l'heure de Paris vaut « +01:00 » ou « +00:00 ».
    ecrit = (bord / "rappel.json").read_bytes()
    assert ecrit == attendu or ecrit == attendu.replace(b"20:02:03+01:00", b"19:02:03+00:00")
    assert b"\r" not in ecrit and json.loads(ecrit)["semaine"] == SEMAINE


def test_marquer_ecrit_l_heure_du_fuseau_de_paris_et_non_celle_d_utc_meme_sans_tzdata(bord: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Le test d'au-dessus accepte l'heure d'UTC (le poste n'a pas `tzdata`) et ne voit donc pas un instant écrit sans conversion ;
    ici le fuseau est posé (UTC+1, sans base des fuseaux) : l'heure écrite est celle de Paris, en dur (BV-4b-2, mutation P126)."""
    monkeypatch.setattr(rappel_dimanche, "_paris", lambda: (timezone(timedelta(hours=1)), 20))
    assert main(["marquer", "--semaine", SEMAINE], maintenant=datetime(2026, 12, 13, 19, 2, 3, tzinfo=UTC)) == 0
    assert (bord / "rappel.json").read_bytes() == b'{"semaine": "2026-W50", "envoye": "2026-12-13T20:02:03+01:00"}\n'


def test_marquer_remplace_une_semaine_plus_ancienne(bord: Path) -> None:
    (bord / "rappel.json").write_bytes(b'{"semaine": "2026-W49", "envoye": "2026-12-06T20:00:00+01:00"}\n')
    assert main(["marquer", "--semaine", SEMAINE], maintenant=DIMANCHE_20H) == 0
    assert json.loads((bord / "rappel.json").read_bytes())["semaine"] == SEMAINE


def test_marquer_n_ecrase_pas_un_etat_illisible_et_rend_1(bord: Path, caplog: pytest.LogCaptureFixture) -> None:
    (bord / "rappel.json").write_bytes(b"pas du json")
    with caplog.at_level(logging.ERROR, logger="reco.rappel_dimanche"):
        assert main(["marquer", "--semaine", SEMAINE], maintenant=DIMANCHE_20H) == 1
    assert (bord / "rappel.json").read_bytes() == b"pas du json" and "illisible" in caplog.text


@pytest.mark.parametrize("semaine", ["", "2026-12-13", "2026-W5", "2026-W50\n", "2026-w50", "W50", "2026-W50 ; rm -rf /", "2026-W99"])
def test_marquer_refuse_une_semaine_qui_n_est_pas_une_semaine_iso(bord: Path, semaine: str, capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as sortie:
        main(["marquer", "--semaine", semaine], maintenant=DIMANCHE_20H)
    assert sortie.value.code == 2 and not (bord / "rappel.json").exists()
    # le refus dit pourquoi, dans les mots du module : sans la garde, `argparse` sort aussi par 2 mais dit « invalid … value » (BV-4b-2, mutation P130)
    assert "n'est pas une semaine ISO (AAAA-Wss)" in capsys.readouterr().err


def test_marquer_une_ecriture_impossible_rend_1_et_le_dit(bord: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    def casse(*_a: Any, **_k: Any) -> None:
        raise OSError("disque plein")
    monkeypatch.setattr(common, "atomic_write_text", casse)
    with caplog.at_level(logging.ERROR, logger="reco.rappel_dimanche"):
        assert main(["marquer", "--semaine", SEMAINE], maintenant=DIMANCHE_20H) == 1
    assert "repartira" in caplog.text


def test_la_semaine_du_texte_est_celle_que_le_shell_donne_a_marquer_meme_passe_minuit(bord: Path) -> None:
    lance(datetime(2026, 12, 13, 22, 59, tzinfo=UTC))  # dimanche 23 h 59 à Paris
    semaine = texte_laisse(bord)[0]
    # Le shell marque la semaine du TEXTE, pas celle de l'instant où l'envoi a fini (lundi 00 h 01 : 2026-W51).
    assert main(["marquer", "--semaine", semaine], maintenant=datetime(2026, 12, 13, 23, 1, tzinfo=UTC)) == 0
    assert json.loads((bord / "rappel.json").read_bytes())["semaine"] == "2026-W50"


# --- L'aperçu : ni interrupteur, ni jour, ni état, aucune écriture -----------------------------------------------------------------

def test_l_apercu_affiche_le_texte_ignore_l_interrupteur_le_jour_et_l_etat_et_n_ecrit_rien(bord: Path, capsys: pytest.CaptureFixture[str]) -> None:
    (bord / "rappel.json").write_bytes(b"pas du json")
    code = main(["apercu"], maintenant=datetime(2026, 12, 9, 10, 0, tzinfo=UTC), env={}, lire_resume=lambda s, m: A_FAIRE)
    assert code == 0 and capsys.readouterr().out == "🗒️ Il te reste : relire S6·E12 (2 recos) · 1 lien mort\n"
    assert not (bord / "rappel-texte.txt").exists() and (bord / "rappel.json").read_bytes() == b"pas du json"


def test_l_apercu_sans_rien_a_dire_le_dit(bord: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["apercu"], maintenant=DIMANCHE_20H, env={}, lire_resume=lambda s, m: resume()) == 0
    assert capsys.readouterr().out == "rien à dire : aucun message ne partirait\n"


def test_un_apercu_dont_le_resume_ne_se_construit_pas_rend_1_et_le_dit_au_journal_sans_pile(
        bord: Path, capsys: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture) -> None:
    """Revue de BV-4b-2, tour 1, constat 10 : même traitement que `texte` (journal, code 1), aucune exception qui sort."""
    def casse(source: str, instant: datetime) -> dict[str, Any]:
        raise OSError("disque")
    with caplog.at_level(logging.ERROR, logger="reco.rappel_dimanche"):
        code = main(["apercu"], maintenant=DIMANCHE_20H, env={}, lire_resume=casse)
    assert code == 1 and "OSError" in caplog.text and capsys.readouterr().out == ""
    assert not (bord / "rappel-texte.txt").exists()


def test_sans_sous_commande_le_module_refuse() -> None:
    with pytest.raises(SystemExit) as sortie:
        main([], maintenant=DIMANCHE_20H)
    assert sortie.value.code == 2
    assert rappel_dimanche.VARIABLE == "RECO_RAPPEL_DIMANCHE" and rappel_dimanche.HEURE == 20
