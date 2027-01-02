"""IMP-T20, la part de la commande (plan PR-IMPORT § 4.3, tranche C2b, 25/11/2026) : `reconcilier_identifiants.main`.

Les deux lectures (le clone de la V1, le registre de la V2) sont remplacées par des registres écrits à la main, sauf dans
le test de bout en bout de R-A2 ; les attendus sont en dur (F6). L'horloge et le salon sont injectés (F15) ; aucun envoi
réel ne part. Chaque ligne BL-0 à BL-3 a son test ; un arrêt simulé (`Coupure`) entre chaque écriture laisse l'ancien
blocage, et la relance refait tout ; le message ne part qu'après l'écriture qu'il annonce ; un envoi en échec ne change
pas le code (F8) ; chaque attente se lève par le remède qu'elle donne (F8). Le blocage écrit par Python est la fixture
`tests/fixtures/reconciliation/BLOQUE-IDENTIFIANTS`, que lisent `blocagePresent`, `poser` et `lever` dans
`tests/publieur/blocages.test.ts` (F1) ; elle se compare en octets et se réécrit par `RECO_FIXTURES_ECRIRE=1`.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import UTC, datetime
from pathlib import Path

import pytest

import common
import reconcilier_identifiants as ri
import reprise_v1
import review_lock
from domain.registre_oeuvres import cle
from test_reconcilier_identifiants import K1, K1_AUTRE, K2, K3, F, S, V, reg
from test_registre_oeuvres import SOURCE, Depot

COMMIT = "c" * 40
INSTANT = datetime(2026, 11, 25, 2, 40, tzinfo=UTC)
RAPPORT = "20261125T024000Z.json"
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "reconciliation" / "BLOQUE-IDENTIFIANTS"
ANCIEN = '{"le":"2026-11-24T00:00:00.000Z","motif":"ancien","v":1}\n'
MOTIF = ("conflits d'identifiants entre la V1 et la V2 : R-A2 aaaa0001 (même identifiant, deux œuvres) ; "
         "R-A4 aaaa0002 (vivant dans la V1, supprimé dans la V2) ; corriger dans la V1 ou dans la V2, "
         "puis relancer la réconciliation, qui efface ce blocage")
ENTETE = f"Réconciliation des identifiants ({SOURCE}, V1 à cccccccc)"


class Coupure(Exception):
    """L'arrêt simulé (une coupure du poste) au point voulu."""


class Scene:
    def __init__(self, tmp_path: Path) -> None:
        self.sortie = tmp_path / "sortie"
        self.publication = tmp_path / "publication"
        self.contenu_v1 = tmp_path / "v1" / "src" / "content"
        self.v1 = reg()
        self.v2 = reg()
        self.lu: tuple[Path, str] | None = None
        self.messages: list[tuple[str, bool]] = []

    @property
    def blocage(self) -> Path:
        return self.publication / "BLOQUE-IDENTIFIANTS"

    @property
    def reconciliation(self) -> Path:
        return self.sortie / "reconciliation"

    def lancer(self) -> int:
        # Chaque message note si le blocage existe quand il part : il ne part qu'après l'écriture qu'il annonce.
        return ri.main(["--source", SOURCE], notifier=lambda t: self.messages.append((t, self.blocage.exists())),
                       maintenant=lambda: INSTANT)

    def etat(self) -> dict[str, bytes]:
        return {p.relative_to(self.sortie.parent).as_posix(): p.read_bytes()
                for d in (self.reconciliation, self.publication) for p in sorted(d.rglob("*")) if p.is_file()}

    def doc(self, nom: str) -> dict:
        return json.loads((self.reconciliation / nom).read_text(encoding="utf-8"))


@pytest.fixture
def scene(tmp_path, monkeypatch) -> Scene:
    s = Scene(tmp_path)
    monkeypatch.setattr(common, "OUTPUT_DIR", s.sortie)
    monkeypatch.setenv(reprise_v1.VARIABLE, str(s.contenu_v1))
    monkeypatch.setenv("RECO_PUBLICATION_VERROU", "1")
    monkeypatch.setenv("RECO_PUBLICATION_DOSSIER", str(s.publication))
    for nom in ("RECO_MATRIX_HOMESERVER", "RECO_MATRIX_TOKEN", "RECO_MATRIX_ROOM"):
        monkeypatch.delenv(nom, raising=False)

    def lire_v1(contenu: Path, source: str):
        s.lu = (contenu, source)
        return COMMIT, s.v1

    monkeypatch.setattr(ri, "lire_v1", lire_v1)
    monkeypatch.setattr(ri.registre_chaine, "lire_en_memoire", lambda source: s.v2)
    return s


def _sans_conflit(s: Scene) -> None:
    s.v1, s.v2 = reg(aaaa0001=V(K1)), reg(aaaa0001=V(K1_AUTRE))


def _deux_conflits(s: Scene) -> None:
    s.v1, s.v2 = reg(aaaa0001=V(K1), aaaa0002=V(K3)), reg(aaaa0001=V(K2), aaaa0002=S(K3))


def _poser_ancien(s: Scene) -> None:
    s.publication.mkdir(parents=True, exist_ok=True)
    s.blocage.write_bytes(ANCIEN.encode())


# ===== BL-0 à BL-3 ====================================================================================================

def test_bl0_sans_conflit_ni_proposition_ecrit_les_trois_fichiers_et_rien_d_autre(scene, capsys):
    scene.v1, scene.v2 = reg(aaaa0001=V(K1), aaaa0009=V(K2)), reg(aaaa0001=V(K1_AUTRE))
    assert scene.lancer() == 0
    assert scene.lu == (scene.contenu_v1, SOURCE)
    assert sorted(p.name for p in scene.reconciliation.iterdir()) == [RAPPORT, "pris-par-la-v1.json", "propositions.json"]
    assert scene.doc(RAPPORT) == {"v": 1, "source": SOURCE, "commit": COMMIT, "le": "2026-11-25T02:40:00.000Z",
                                  "conflits": [], "propositions": [], "listes": [{"ligne": "R-A7", "id": "aaaa0009"}],
                                  "pris": ["aaaa0009"], "hors_format": 0}
    assert scene.doc("propositions.json") == {"v": 1, "source": SOURCE, "commit": COMMIT, "propositions": [],
                                              "annonce": {"propositions": [], "motif": None}}
    # PRIMP-D29 : la forme que lit la reprise, lue par elle (F1).
    assert reprise_v1.pris_par_la_v1(SOURCE) == frozenset({"aaaa0009"})
    assert all(b"\r" not in o for o in scene.etat().values())  # F13
    assert not scene.publication.exists() and scene.messages == []
    assert capsys.readouterr().out == (f"réconciliation de {SOURCE} à {COMMIT} : 0 conflit, 0 proposition, 1 à lister, "
                                       "1 pris par la V1 ; BL-0\n")


def test_bl0_les_propositions_neuves_seules_partent_au_salon_et_r_a5_donne_la_commande(scene):
    scene.v1, scene.v2 = reg(aaaa0003=V(K1)), reg(bbbb0001=V(K1_AUTRE))
    assert scene.lancer() == 0
    assert scene.messages == [((f"{ENTETE}\n1 proposition neuve :\n- garder aaaa0003 de la V1, rediriger bbbb0001 : "
                                f"python tools/reconcilier_confirmer.py --source {SOURCE} bbbb0001 aaaa0003"), False)]
    assert scene.doc("propositions.json")["propositions"] == [{"ligne": "R-A5", "id": "aaaa0003", "rediriger": "bbbb0001"}]
    # Relancée : la même proposition n'est plus neuve ; une R-C1 et une R-A6 apparaissent. F8 : le compte (2) n'est ni
    # celui des propositions (3), ni celui des fichiers écrits.
    scene.v1 = reg(aaaa0003=V(K1), aaaa0004=S(K2), aaaa0005=V(K3))
    scene.v2 = reg(bbbb0001=V(K1_AUTRE), aaaa0004=V(K2), bbbb0002=V(K3), bbbb0003=V(K3))
    scene.messages.clear()
    assert scene.lancer() == 0
    assert scene.messages == [((f"{ENTETE}\n2 propositions neuves :\n"
                                "- supprimer aaaa0004 dans la V2 (supprimée dans la V1)\n"
                                "- garder aaaa0005 de la V1 : plusieurs fiches de la V2 de même clé (bbbb0002, bbbb0003), "
                                "à choisir"), False)]
    assert len(scene.doc("propositions.json")["propositions"]) == 3
    scene.messages.clear()
    assert scene.lancer() == 0
    assert scene.messages == []


def test_bl0_une_fusion_de_la_v1_est_proposee_au_salon(scene):
    scene.v1, scene.v2 = reg(aaaa0001=F("aaaa0002", K2), aaaa0002=V(K1)), reg(aaaa0001=V(K2), aaaa0002=V(K1))
    assert scene.lancer() == 0
    assert scene.messages == [((f"{ENTETE}\n1 proposition neuve :\n"
                                "- fusionner aaaa0001 vers aaaa0002 dans la V2 (fusionnée dans la V1)"), False)]


def test_bl0_un_propositions_json_illisible_dit_pourquoi_et_tout_est_neuf(scene, caplog):
    scene.v1, scene.v2 = reg(aaaa0004=S(K2)), reg(aaaa0004=V(K2))
    scene.reconciliation.mkdir(parents=True)
    (scene.reconciliation / "propositions.json").write_text('{"v": 1, "propo', encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        assert scene.lancer() == 0
    assert "propositions.json illisible" in caplog.text
    assert [t for t, _b in scene.messages] == [(f"{ENTETE}\n1 proposition neuve :\n"
                                                "- supprimer aaaa0004 dans la V2 (supprimée dans la V1)")]


def test_bl1_plus_de_conflit_efface_le_blocage_puis_dit_termine(scene, capsys):
    _sans_conflit(scene)
    _poser_ancien(scene)
    assert scene.lancer() == 0
    assert not scene.blocage.exists()
    assert scene.messages == [((f"{ENTETE}\nréconciliation terminée : plus aucun conflit d'identifiants entre la V1 et "
                                "la V2, BLOQUE-IDENTIFIANTS effacé"), False)]
    assert capsys.readouterr().out.endswith("; BL-1\n")


def test_bl2_un_conflit_pose_le_blocage_dans_la_forme_de_poser_puis_le_message(scene, capsys):
    _deux_conflits(scene)
    assert scene.lancer() == 0
    octets = scene.blocage.read_bytes()
    assert octets == ('{"le":"2026-11-25T02:40:00.000Z","motif":"' + MOTIF + '","v":1}\n').encode()
    assert scene.messages == [(f"{ENTETE}\nBLOQUE-IDENTIFIANTS posé, aucune publication ne part : {MOTIF}", True)]
    assert scene.doc(RAPPORT)["conflits"] == [{"ligne": "R-A2", "id": "aaaa0001"}, {"ligne": "R-A4", "id": "aaaa0002"}]
    assert capsys.readouterr().out.endswith(": 2 conflits, 0 proposition, 0 à lister, 0 pris par la V1 ; BL-2\n")
    assert [p.name for p in scene.publication.iterdir()] == ["BLOQUE-IDENTIFIANTS"]  # aucun provisoire laissé
    if os.environ.get("RECO_FIXTURES_ECRIRE") == "1":
        FIXTURE.parent.mkdir(exist_ok=True)
        FIXTURE.write_bytes(octets)
        pytest.fail("fixture réécrite : relancer sans la variable")
    assert FIXTURE.read_bytes() == octets


def test_bl2_le_motif_nomme_les_bouts_d_un_r_b3(scene):
    scene.v1 = reg(aaaa0001=F("cccc0001", K2), cccc0001=V(K1))
    scene.v2 = reg(aaaa0001=F("dddd0001", K2), dddd0001=V(K3), cccc0001=V(K1))
    assert scene.lancer() == 0
    motif = json.loads(scene.blocage.read_text(encoding="utf-8"))["motif"]
    assert "R-B3 aaaa0001 (fusionné vers cccc0001 dans la V1, vers dddd0001 dans la V2)" in motif


def test_bl3_meme_motif_le_blocage_n_est_pas_reecrit_et_rien_ne_part(scene):
    _deux_conflits(scene)
    assert scene.lancer() == 0
    avant = scene.blocage.read_bytes()
    scene.messages.clear()
    ri_instant = datetime(2026, 11, 26, 2, 40, tzinfo=UTC)
    assert ri.main(["--source", SOURCE], notifier=lambda t: scene.messages.append((t, True)),
                   maintenant=lambda: ri_instant) == 0
    assert scene.blocage.read_bytes() == avant
    # raccourci du plan (BL-3, « message par le rythme d'un jour ») : la chaîne Python n'a pas de rythme ; rien ne part.
    assert scene.messages == []


def test_bl3_un_autre_motif_reecrit_le_blocage_puis_le_dit(scene):
    _poser_ancien(scene)
    _deux_conflits(scene)
    assert scene.lancer() == 0
    assert json.loads(scene.blocage.read_text(encoding="utf-8")) == {"v": 1, "le": "2026-11-25T02:40:00.000Z", "motif": MOTIF}
    assert scene.messages == [(f"{ENTETE}\nBLOQUE-IDENTIFIANTS réécrit, aucune publication ne part : {MOTIF}", True)]


@pytest.mark.parametrize("contenu", ["posé à la main\n", "[1]\n"], ids=["pas-du-json", "pas-un-objet"])
def test_bl3_un_blocage_illisible_est_reecrit_et_dit_pourquoi_au_journal(scene, caplog, contenu):
    scene.publication.mkdir(parents=True)
    scene.blocage.write_text(contenu, encoding="utf-8")
    _deux_conflits(scene)
    with caplog.at_level(logging.WARNING):
        assert scene.lancer() == 0
    assert json.loads(scene.blocage.read_text(encoding="utf-8"))["motif"] == MOTIF
    assert "BLOQUE-IDENTIFIANTS illisible (" in caplog.text  # F-2 (F4) : jamais un motif vide muet


# ===== Les arrêts entre les écritures =================================================================================

#: Chaque écriture de chaque ligne qui écrit le blocage ; l'effacement de BL-1 a son propre test, plus bas.
COUPURES = [(cas, coupe) for cas in ("BL-1", "BL-2", "BL-3")
            for coupe in (RAPPORT, "pris-par-la-v1.json", "propositions.json", ".BLOQUE-IDENTIFIANTS")
            if (cas, coupe) != ("BL-1", ".BLOQUE-IDENTIFIANTS")]


@pytest.mark.parametrize(("cas", "coupe"), COUPURES)
def test_un_arret_avant_le_blocage_laisse_l_ancien_et_la_relance_refait_tout(scene, monkeypatch, cas, coupe):
    if cas != "BL-2":
        _poser_ancien(scene)
    (_sans_conflit if cas == "BL-1" else _deux_conflits)(scene)
    # L'état final d'un lancement sans arrêt, dans une scène jumelle.
    vrai = ri._ecrire
    assert scene.lancer() == 0
    attendu, messages = scene.etat(), list(scene.messages)
    for d in (scene.reconciliation, scene.publication):
        for p in sorted(d.rglob("*"), reverse=True):
            p.unlink()
    if cas != "BL-2":
        _poser_ancien(scene)
    scene.messages.clear()

    def ecrire(chemin: Path, texte: str) -> None:
        if chemin.name == coupe:
            raise Coupure(chemin.name)
        vrai(chemin, texte)

    monkeypatch.setattr(ri, "_ecrire", ecrire)
    with pytest.raises(Coupure):
        scene.lancer()
    assert (scene.blocage.read_text(encoding="utf-8") if scene.blocage.exists() else None) == (None if cas == "BL-2" else ANCIEN)
    assert scene.messages == []
    if coupe == RAPPORT:  # le rapport est la première écriture
        assert list(scene.reconciliation.iterdir()) == []
    monkeypatch.setattr(ri, "_ecrire", vrai)
    assert scene.lancer() == 0
    assert (scene.etat(), scene.messages) == (attendu, messages)


def test_un_effacement_qui_echoue_laisse_le_blocage_et_ne_dit_rien(scene, monkeypatch, capsys):
    _sans_conflit(scene)
    _poser_ancien(scene)

    def refus(self, *a, **k):
        raise PermissionError("refusé")

    monkeypatch.setattr(Path, "unlink", refus)
    assert scene.lancer() == 1
    assert scene.blocage.read_text(encoding="utf-8") == ANCIEN and scene.messages == []
    assert "refusé ; BLOQUE-IDENTIFIANTS reste tel qu'il était ; relancer la réconciliation" in capsys.readouterr().out


# ===== Le salon =======================================================================================================

def _couper_le_message(texte: str) -> None:
    raise Coupure(texte)


def test_m3_une_coupure_avant_le_message_n_annonce_rien_et_la_relance_annonce_la_proposition_neuve(scene):
    scene.v1, scene.v2 = reg(aaaa0003=V(K1)), reg(bbbb0001=V(K1_AUTRE))
    with pytest.raises(Coupure):
        ri.main(["--source", SOURCE], notifier=_couper_le_message, maintenant=lambda: INSTANT)
    # La proposition est écrite, mais pas annoncée.
    assert scene.doc("propositions.json")["propositions"] == [{"ligne": "R-A5", "id": "aaaa0003", "rediriger": "bbbb0001"}]
    assert scene.doc("propositions.json")["annonce"] == {"propositions": [], "motif": None}
    assert scene.lancer() == 0
    assert [t for t, _b in scene.messages] == [(f"{ENTETE}\n1 proposition neuve :\n- garder aaaa0003 de la V1, rediriger bbbb0001 : "
                                                f"python tools/reconcilier_confirmer.py --source {SOURCE} bbbb0001 aaaa0003")]
    assert scene.doc("propositions.json")["annonce"]["propositions"] == [{"ligne": "R-A5", "id": "aaaa0003", "rediriger": "bbbb0001"}]
    scene.messages.clear()
    assert scene.lancer() == 0 and scene.messages == []  # annoncée une fois


def test_m3_une_coupure_avant_le_message_ne_perd_pas_un_motif_bl2_neuf(scene):
    _deux_conflits(scene)
    with pytest.raises(Coupure):
        ri.main(["--source", SOURCE], notifier=_couper_le_message, maintenant=lambda: INSTANT)
    assert scene.blocage.exists()  # posé, mais jamais annoncé
    assert scene.doc("propositions.json")["annonce"] == {"propositions": [], "motif": None}
    assert scene.lancer() == 0
    assert scene.messages == [(f"{ENTETE}\nBLOQUE-IDENTIFIANTS posé, aucune publication ne part : {MOTIF}", True)]
    assert scene.doc("propositions.json")["annonce"] == {"propositions": [], "motif": MOTIF}
    scene.messages.clear()
    assert scene.lancer() == 0 and scene.messages == []


def test_m3_une_coupure_avant_le_message_de_fin_de_blocage_la_relance_dit_termine(scene):
    _deux_conflits(scene)
    assert scene.lancer() == 0
    _sans_conflit(scene)
    scene.messages.clear()
    with pytest.raises(Coupure):
        ri.main(["--source", SOURCE], notifier=_couper_le_message, maintenant=lambda: INSTANT)
    assert not scene.blocage.exists()
    assert scene.lancer() == 0
    assert [t for t, _b in scene.messages] == [(f"{ENTETE}\nréconciliation terminée : plus aucun conflit d'identifiants entre "
                                                "la V1 et la V2, BLOQUE-IDENTIFIANTS effacé")]


@pytest.mark.parametrize("annonce", [3, {"motif": None}, {"propositions": []}, {"propositions": "x", "motif": None},
                                     {"propositions": [], "motif": 5}])
def test_n4_un_champ_annonce_mal_forme_est_lu_comme_illisible_et_dit_au_journal(scene, caplog, annonce):
    scene.v1, scene.v2 = reg(aaaa0003=V(K1)), reg(bbbb0001=V(K1_AUTRE))
    assert scene.lancer() == 0
    chemin = scene.reconciliation / "propositions.json"
    doc = json.loads(chemin.read_text(encoding="utf-8"))
    chemin.write_text(json.dumps({**doc, "annonce": annonce}), encoding="utf-8")
    scene.messages.clear()
    with caplog.at_level("WARNING"):
        assert scene.lancer() == 0  # sans le repli : KeyError ou TypeError hors de tout arrêt nommé
    assert "propositions.json illisible" in caplog.text
    assert [t for t, _b in scene.messages] == [(f"{ENTETE}\n1 proposition neuve :\n- garder aaaa0003 de la V1, rediriger bbbb0001 : "
                                                f"python tools/reconcilier_confirmer.py --source {SOURCE} bbbb0001 aaaa0003")]


def test_m3_un_message_qui_leve_n_enregistre_rien_comme_annonce(scene, capsys):
    scene.v1, scene.v2 = reg(aaaa0003=V(K1)), reg(bbbb0001=V(K1_AUTRE))

    def panne(texte: str) -> None:
        raise RuntimeError("salon coupé")

    assert ri.main(["--source", SOURCE], notifier=panne, maintenant=lambda: INSTANT) == 1
    assert "salon coupé" in capsys.readouterr().out
    assert scene.doc("propositions.json")["annonce"] == {"propositions": [], "motif": None}


def test_un_envoi_en_echec_se_dit_au_journal_et_ne_change_pas_le_code(scene, monkeypatch, caplog):
    import requests

    _deux_conflits(scene)
    monkeypatch.setenv("RECO_MATRIX_HOMESERVER", "https://salon.invalid")
    monkeypatch.setenv("RECO_MATRIX_TOKEN", "jeton-de-test")
    monkeypatch.setenv("RECO_MATRIX_ROOM", "!salon:invalid")

    def panne(*a, **k):
        raise requests.ConnectionError("salon injoignable")

    monkeypatch.setattr(requests, "put", panne)
    with caplog.at_level(logging.INFO):
        code = ri.main(["--source", SOURCE], maintenant=lambda: INSTANT)  # le salon de la chaîne, pas un salon injecté
    assert code == 0
    assert "Matrix (salon.invalid) a échoué : salon injoignable" in caplog.text
    assert json.loads(scene.blocage.read_text(encoding="utf-8"))["motif"] == MOTIF


# ===== Les attentes (CF-0) et les arrêts de lecture : rien d'écrit, le remède joué ====================================

def _chaine_occupee(scene, monkeypatch):
    def occupe():
        raise review_lock.PipelineLockBusy("Un autre script pipeline tourne déjà")
    monkeypatch.setattr(ri, "acquire_pipeline_lock", occupe)
    return lambda: monkeypatch.setattr(ri, "acquire_pipeline_lock", review_lock.acquire_pipeline_lock)


def _recuperation(scene, monkeypatch):
    (scene.publication / "RECUPERATION-EN-ATTENTE").write_text("", encoding="utf-8")
    return lambda: (scene.publication / "RECUPERATION-EN-ATTENTE").unlink()


def _envoi(scene, monkeypatch):
    (scene.publication / "envois" / "faits").mkdir(parents=True)
    (scene.publication / "envois" / "faits" / "E-fini.json").write_text("{}", encoding="utf-8")  # terminé : n'attend pas
    (scene.publication / "envois" / "E-1.json").write_text("{}", encoding="utf-8")
    return lambda: (scene.publication / "envois" / "E-1.json").rename(scene.publication / "envois" / "faits" / "E-1.json")


@pytest.mark.parametrize(("poser", "texte"), [
    (_chaine_occupee, "Un autre script pipeline tourne déjà ; attendre que la chaîne ou la relecture finisse, puis relancer"),
    (_recuperation, "RECUPERATION-EN-ATTENTE est posé : finir la récupération, puis relancer"),
    (_envoi, "un envoi est en cours sous publication/envois/ (E-1) : attendre sa fin, puis relancer"),
], ids=["verrou", "recuperation", "envoi"])
def test_cf0_une_attente_n_ecrit_rien_puis_son_remede_la_leve(scene, monkeypatch, capsys, poser, texte):
    _deux_conflits(scene)
    _poser_ancien(scene)
    remede = poser(scene, monkeypatch)
    avant = scene.etat()
    assert scene.lancer() == 1
    assert capsys.readouterr().out == f"{texte} ; rien n'est écrit\n"
    assert (scene.etat(), scene.lu, scene.messages) == (avant, None, [])
    remede()
    assert scene.lancer() == 0
    assert json.loads(scene.blocage.read_text(encoding="utf-8"))["motif"] == MOTIF


@pytest.mark.parametrize(("variable", "texte"), [
    (reprise_v1.VARIABLE, "RECO_V1_CONTENU absente : la réconciliation n'a pas de clone de la V1 à lire ; rien n'est écrit"),
    ("RECO_PUBLICATION_VERROU", ("RECO_PUBLICATION_VERROU ne vaut pas 1 : le lanceur n'a pas pris le verrou de "
                                 "publication/ (PR07v-D4) ; rien n'est écrit")),
])
def test_une_variable_manquante_est_une_faute_d_usage(scene, monkeypatch, capsys, variable, texte):
    monkeypatch.delenv(variable)
    assert scene.lancer() == 2
    assert capsys.readouterr().out == f"{texte}\n"
    assert (scene.etat(), scene.lu) == ({}, None)


@pytest.mark.parametrize("source", ["../x", "Un-Bon", "a/b", "", "a-", "a" * 65], ids=["remonte", "majuscule", "barre", "vide", "tiret", "trop-long"])
def test_f12_une_source_hors_format_est_une_faute_d_usage_avant_tout_chemin(scene, capsys, source):
    assert ri.main(["--source", source], notifier=lambda t: None, maintenant=lambda: INSTANT) == 2
    assert capsys.readouterr().out == f"--source « {source} » n'a pas la forme d'une source (minuscules, chiffres et tirets) ; rien n'est écrit\n"
    assert (scene.etat(), scene.lu) == ({}, None)


def test_un_clone_illisible_arrete_sans_rien_ecrire_et_garde_le_blocage(scene, monkeypatch, capsys):
    _poser_ancien(scene)

    def illisible(contenu, source):
        raise RuntimeError("le clone de la V1 a changé de commit pendant la lecture (a puis b) : relancer")

    monkeypatch.setattr(ri, "lire_v1", illisible)
    assert scene.lancer() == 1
    assert capsys.readouterr().out == ("le clone de la V1 a changé de commit pendant la lecture (a puis b) : relancer ; "
                                       "BLOQUE-IDENTIFIANTS reste tel qu'il était ; relancer la réconciliation\n")
    assert scene.etat() == {"publication/BLOQUE-IDENTIFIANTS": ANCIEN.encode()}


def test_la_v2_sans_registre_fichier_arrete_et_nomme_l_amorcage(scene, monkeypatch, capsys):
    monkeypatch.setattr(ri.registre_chaine, "lire_en_memoire", lambda source: None)
    assert scene.lancer() == 1
    assert capsys.readouterr().out == ("la V2 n'a pas de registre fichier (registre-oeuvres.json) : lancer l'amorçage "
                                       "avant la réconciliation ; rien n'est écrit\n")
    assert scene.etat() == {}


# ===== R-A2 de bout en bout : un vrai clone de la V1, un vrai registre de la V2 =======================================

def _arbre(racine: Path) -> dict[str, bytes]:
    return {p.relative_to(racine).as_posix(): p.read_bytes() for p in sorted(racine.rglob("*"))
            if p.is_file() and ".git" not in p.relative_to(racine).parts}


def test_t20_r_a2_de_bout_en_bout_bloque_sans_toucher_le_registre_ni_les_fiches(tmp_path, monkeypatch):
    v1 = Depot(tmp_path / "v1")
    v1.fiche("aaaa0001", "Dune", "Herbert")
    v1.commit("la V1")
    v2 = Depot(tmp_path / "v2")
    v2.fiche("aaaa0001", "Solaris", "Lem")
    contenu = v2.racine / "src" / "content"
    (contenu / "registre-oeuvres.json").write_text(json.dumps(
        {"schemaVersion": 1, "source": SOURCE, "jusqua": 0,
         "ids": {"aaaa0001": {"etat": "vivant", "cles": [list(cle("Solaris", "Lem"))]}}}), encoding="utf-8")
    v2.commit("la V2")
    monkeypatch.setattr(common, "CONTENT_DIR", contenu)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setenv(reprise_v1.VARIABLE, str(v1.racine / "src" / "content"))
    monkeypatch.setenv("RECO_PUBLICATION_VERROU", "1")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    monkeypatch.delenv("RECO_PUBLICATION_DOSSIER", raising=False)  # sans elle : à côté du journal de la chaîne
    avant = _arbre(v2.racine)
    messages: list[str] = []
    assert ri.main(["--source", SOURCE], notifier=messages.append, maintenant=lambda: INSTANT) == 0
    blocage = json.loads((tmp_path / "sortie" / "publication" / "BLOQUE-IDENTIFIANTS").read_text(encoding="utf-8"))
    assert blocage["motif"].startswith("conflits d'identifiants entre la V1 et la V2 : R-A2 aaaa0001 (même identifiant")
    assert _arbre(v2.racine) == avant  # PRIMP-D16 : la réconciliation n'écrit jamais dans la V2
    assert len(messages) == 1
