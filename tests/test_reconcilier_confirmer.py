"""IMP-T21 (plan PR-IMPORT § 4.4, tranches C3a et C3b, 25/11/2026) : `reconcilier_confirmer`, sa décision et ses étapes.

La décision (`decider`) est jouée sur des registres et des disques écrits à la main, une ligne CF-1 à CF-8 au moins
chacune, avec les états que la table du plan laissait entre deux lignes (journal du plan, « ## C3a ») ; les attendus sont
en dur (F6). La commande est jouée sur de vrais fichiers (registre fichier, journal, fiches, redirections,
`propositions.json`) : CF-0 et chaque attente levée par son remède (F8), les fautes d'usage, les arrêts de lecture
(rien d'écrit) ; CF-5 à CF-8 de bout en bout, jusqu'au même état final (`_fini`) ; un arrêt à chaque étape, puis la
relance qui retombe sur la bonne ligne et finit, un seul `fusionner v` et un seul `emettre i` au journal (F10, F17).
"""
from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

import common
import reconcilier_confirmer as rc
import reconcilier_identifiants as ri
import registre_chaine
import reprise_v1
import review_lock
from domain import journal_identifiants, registre_oeuvres
from domain import registre_fichier as rf
from test_reconcilier_identifiants import K1, K2, F, S, V, reg
from test_registre_oeuvres import SOURCE

I, W, X = "aaaa0001", "bbbb0001", "bbbb0002"  # i de la V1, v la fiche de la V2 à rediriger, x une autre fiche


def _d(proposee=True, registre=None, fiches=None, redir=None):
    return rc.decider(W, I, proposee, registre or reg(), fiches or {}, redir or {})


def _refus(ligne: str, texte: str) -> rc.Decision:
    return rc.Decision(ligne, (), texte)


# ===== La décision, CF-1 à CF-8 ========================================================================================

def test_cf5_pas_de_fiche_i_les_trois_etapes():
    assert _d(registre=reg(bbbb0001=V(K1)), fiches={W: [K1]}) == rc.Decision("CF-5", ("S1", "S2", "S3"), "")


@pytest.mark.parametrize(("registre", "redir"), [
    (reg(bbbb0001=V(K1)), {}),  # arrêt après S1 : la fiche i, copie de v, que le registre ne connaît pas
    (reg(bbbb0001=V(K1)), {W: I}),  # arrêt dans S2, entre la redirection et l'effacement de v (DI-3)
    (reg(bbbb0001=V(K1), aaaa0001=V(K1)), {}),  # i déjà noté vivant, v encore vivante
], ids=["apres-s1", "fusion-coupee", "i-deja-note"])
def test_cf6_fiche_i_aux_cles_de_v_v_vivante_s2_puis_s3(registre, redir):
    assert _d(registre=registre, fiches={W: [K1], I: [K1]}, redir=redir) == rc.Decision("CF-6", ("S2", "S3"), "")


@pytest.mark.parametrize(("registre", "proposee"), [
    (reg(bbbb0001=V(K1)), True),  # la fusion faite sur les fiches, `consolider` pas encore passé
    (reg(bbbb0001=F(I, K1)), True),  # `consolider` coupé entre la ligne `fusionner v` et la ligne `emettre i`
    (reg(bbbb0001=V(K1)), False),  # la proposition retirée entre-temps par une réconciliation (elle lit le disque)
], ids=["non-consolide", "consolider-coupe", "sans-proposition"])
def test_cf7_v_redirigee_vers_i_sans_fiche_registre_en_retard_consolider_puis_s3(registre, proposee):
    attendu = rc.Decision("CF-7", ("consolider", "S3"), "")
    assert _d(proposee, registre=registre, fiches={I: [K1]}, redir={W: I}) == attendu


def test_cf8_tout_fait_proposition_encore_la_s3_seule():
    assert (_d(registre=reg(bbbb0001=F(I, K1), aaaa0001=V(K1)), fiches={I: [K1]}, redir={W: I})
            == rc.Decision("CF-8", ("S3",), ""))


def test_cf1_tout_fait_sans_proposition_deja_fait():
    assert (_d(False, registre=reg(bbbb0001=F(I, K1), aaaa0001=V(K1)), fiches={I: [K1]}, redir={W: I})
            == rc.Decision("CF-1", (), "bbbb0001 est déjà fusionnée vers aaaa0001, qui vit dans la V2 : rien à faire"))


CF2 = ("aucune proposition « garder aaaa0001, rediriger bbbb0001 » dans propositions.json : vérifier l'ordre (la fiche "
       "de la V2, puis l'identifiant de la V1) ; rien n'est écrit")


@pytest.mark.parametrize(("registre", "fiches", "redir"), [
    (reg(bbbb0001=V(K1)), {W: [K1]}, {}),  # l'état de CF-5, sans proposition
    (reg(bbbb0001=V(K1)), {W: [K1], I: [K1]}, {}),  # l'état de CF-6, sans proposition
    (reg(bbbb0001=F(X, K1), aaaa0001=V(K1)), {I: [K1]}, {W: X}),  # i vivant aux clés de v, v fusionnée ailleurs
], ids=["etat-cf5", "etat-cf6", "fusionnee-ailleurs"])
def test_cf2_sans_proposition_hors_de_cf1_et_cf7_refus(registre, fiches, redir):
    assert _d(False, registre=registre, fiches=fiches, redir=redir) == _refus("CF-2", CF2)


def _cf3(etat: str) -> str:
    return f"aaaa0001 est déjà pris dans la V2 ({etat}) : la proposition ne tient plus ; rien n'est écrit"


@pytest.mark.parametrize(("registre", "fiches", "redir", "etat"), [
    (reg(bbbb0001=V(K1), aaaa0001=S(K1)), {W: [K1]}, {},
     "registre : supprimé ; fiche : absente ; redirection : aucune"),
    (reg(bbbb0001=V(K1), aaaa0001=S(K1)), {W: [K1], I: [K1]}, {},  # la fiche i aux clés de v, mais i supprimé (DI-12)
     "registre : supprimé ; fiche : présente ; redirection : aucune"),
    (reg(bbbb0001=V(K1), aaaa0001=F(X, K1)), {W: [K1]}, {I: X},
     "registre : fusionné vers bbbb0002 ; fiche : absente ; redirection : vers bbbb0002"),
    (reg(bbbb0001=V(K1), aaaa0001=V(K1)), {W: [K1]}, {},
     "registre : vivant ; fiche : absente ; redirection : aucune"),
    (reg(bbbb0001=V(K1), aaaa0001=V(K2)), {W: [K1], I: [K2]}, {},
     "registre : vivant ; fiche : sans clé commune avec bbbb0001 ; redirection : aucune"),
    (reg(bbbb0001=V(K1)), {W: [K1], I: [K2]}, {},
     "registre : absent ; fiche : sans clé commune avec bbbb0001 ; redirection : aucune"),
    (reg(bbbb0001=V(K1)), {W: [K1]}, {I: X},
     "registre : absent ; fiche : absente ; redirection : vers bbbb0002"),
], ids=["supprime", "supprime-avec-fiche", "fusionne", "vivant-sans-fiche", "autre-oeuvre", "fiche-hors-registre", "redirige"])
def test_cf3_i_pris_autrement_refus(registre, fiches, redir, etat):
    assert _d(registre=registre, fiches=fiches, redir=redir) == _refus("CF-3", _cf3(etat))


def _cf4(etat: str) -> str:
    return (f"bbbb0001 n'est ni vivante ni fusionnée vers aaaa0001 dans la V2 ({etat}) : la proposition ne tient plus ; "
            "rien n'est écrit")


@pytest.mark.parametrize(("registre", "fiches", "redir", "etat"), [
    (reg(), {}, {}, "registre : absent ; fiche : absente ; redirection : aucune"),
    (reg(bbbb0001=S(K1)), {}, {}, "registre : supprimé ; fiche : absente ; redirection : aucune"),
    # F10 : i vivant avec une fiche aux clés de v, et v fusionnée ailleurs que vers i
    (reg(bbbb0001=F(X, K1), aaaa0001=V(K1)), {I: [K1]}, {W: X},
     "registre : fusionné vers bbbb0002 ; fiche : absente ; redirection : vers bbbb0002"),
    (reg(bbbb0001=V(K1)), {}, {}, "registre : vivant ; fiche : absente ; redirection : aucune"),
    (reg(bbbb0001=V(K1)), {W: [K1]}, {W: X}, "registre : vivant ; fiche : présente ; redirection : vers bbbb0002"),
    (reg(bbbb0001=V(K1)), {W: [K1]}, {W: I}, "registre : vivant ; fiche : présente ; redirection : vers aaaa0001"),
    (reg(bbbb0001=F(I, K1)), {}, {W: I}, "registre : fusionné vers aaaa0001 ; fiche : absente ; redirection : vers aaaa0001"),
    (reg(bbbb0001=F(I, K1), aaaa0001=V(K1)), {W: [K1], I: [K1]}, {},
     "registre : fusionné vers aaaa0001 ; fiche : présente ; redirection : aucune"),
], ids=["inconnue", "supprimee", "fusionnee-ailleurs", "sans-fiche", "redirigee-ailleurs", "redirigee-sans-fiche-i",
        "fusionnee-sans-fiche-i", "fusionnee-avec-sa-fiche"])
def test_cf4_v_ni_vivante_ni_fusionnee_vers_i_refus(registre, fiches, redir, etat):
    assert _d(registre=registre, fiches=fiches, redir=redir) == _refus("CF-4", _cf4(etat))


def test_cf6_les_cles_de_v_au_registre_comptent_quand_sa_fiche_a_change_de_titre():
    # La fiche v corrigée (K2) après S1 : la fiche i garde l'ancienne clé, que le registre de v porte encore.
    assert (_d(registre=reg(bbbb0001=V(K1, K2)), fiches={W: [K2], I: [K1]})
            == rc.Decision("CF-6", ("S2", "S3"), ""))


# ===== La commande, sur de vrais fichiers ==============================================================================

class Scene:
    def __init__(self, tmp_path: Path) -> None:
        self.racine = tmp_path
        self.contenu = tmp_path / "depot" / "src" / "content"
        self.publication = tmp_path / "publication"
        (self.contenu / "items" / SOURCE).mkdir(parents=True)

    def registre(self, ids: dict, journal: list[dict] = ()) -> None:
        doc = {"schemaVersion": 1, "source": SOURCE, "ids": ids, "jusqua": 0}
        (self.contenu / rf.NOM).write_text(json.dumps(doc), encoding="utf-8")
        for e in journal:
            journal_identifiants.noter(e, le="2026-11-25T03:00:00.000Z")

    def fiche(self, iid: str, titre: str) -> None:
        p = self.contenu / "items" / SOURCE / f"{iid}.json"
        p.write_text(json.dumps({"id": iid, "schemaVersion": 1, "title": titre, "types": ["film"]}), encoding="utf-8")

    def rediriger(self, de: str, vers: str) -> None:
        p = self.contenu / "redirections-oeuvres.json"
        p.write_text(json.dumps({f"/{SOURCE}/oeuvre/{de}": f"/{SOURCE}/oeuvre/{vers}"}), encoding="utf-8")

    def mention(self, rid: str, iid: str) -> None:
        p = self.contenu / "mentions" / SOURCE / f"{rid}.json"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"id": rid, "itemId": iid}), encoding="utf-8")

    def proposer(self, *propositions: dict, source: str = SOURCE) -> None:
        ri.chemin_propositions().parent.mkdir(parents=True, exist_ok=True)
        doc = {"v": 1, "source": source, "commit": "c" * 40, "propositions": list(propositions)}
        ri.chemin_propositions().write_text(json.dumps(doc), encoding="utf-8")

    def etat(self) -> dict[str, bytes]:
        return {p.relative_to(self.racine).as_posix(): p.read_bytes() for p in sorted(self.racine.rglob("*")) if p.is_file()}


R_A5 = {"ligne": "R-A5", "id": I, "rediriger": W}
R_A6 = {"ligne": "R-A6", "id": "aaaa0009", "candidates": [W, X]}
FAIT = "bbbb0001 est fusionnée vers aaaa0001, qui vit dans la V2"
CF5 = f"CF-5 : S1, S2, S3 faites : {FAIT}\n"
DUNE = [["dune", ""]]


@pytest.fixture
def scene(tmp_path, monkeypatch) -> Scene:
    s = Scene(tmp_path)
    monkeypatch.setattr(common, "CONTENT_DIR", s.contenu)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    monkeypatch.setenv("RECO_PUBLICATION_VERROU", "1")
    monkeypatch.setenv("RECO_PUBLICATION_DOSSIER", str(s.publication))
    return s


def _cf5(s: Scene) -> None:
    s.registre({W: {"etat": "vivant", "cles": DUNE}})
    s.fiche(W, "Dune")
    s.mention("m1", W)
    s.mention("m2", W)
    s.proposer(R_A6, R_A5)


def _lancer(*args: str) -> int:
    return rc.main(["--source", SOURCE, *(args or (W, I))])


def _journal() -> list[dict]:
    chemin = journal_identifiants.chemin_par_defaut()
    lignes = chemin.read_text(encoding="utf-8").splitlines() if chemin.exists() else []
    return [{k: v for k, v in json.loads(ligne).items() if k != "le"} for ligne in lignes]


def _lire(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


def _fini(s: Scene, mentions: dict[str, str] | None = None) -> None:
    """L'état final de la table § 4.4, quel que soit le chemin : la fiche i seule, copie de v ; v redirigée vers i ; au
    journal un seul `fusionner v` et un seul `emettre i` ; le registre consolidé ; les citations sur i ; la proposition
    retirée, et elle seule."""
    items = s.contenu / "items" / SOURCE
    assert [p.name for p in items.iterdir()] == [f"{I}.json"]
    assert _lire(items / f"{I}.json") == {"id": I, "schemaVersion": 1, "title": "Dune", "types": ["film"]}
    assert _lire(s.contenu / "redirections-oeuvres.json") == {f"/{SOURCE}/oeuvre/{W}": f"/{SOURCE}/oeuvre/{I}"}
    assert _journal() == [{"type": "fusionner", "id": W, "vers": I}, {"type": "emettre", "id": I, "cles": DUNE}]
    registre = _lire(s.contenu / rf.NOM)
    assert registre["jusqua"] == 2
    assert {k: {c: x for c, x in e.items() if c != "le"} for k, e in registre["ids"].items()} == {
        I: {"etat": "vivant", "cles": DUNE}, W: {"etat": "fusionne", "vers": I, "cles": DUNE}}
    assert {p.stem: _lire(p)["itemId"] for p in (s.contenu / "mentions" / SOURCE).glob("*.json")} == (
        mentions or {"m1": I, "m2": I})
    assert _lire(ri.chemin_propositions())["propositions"] == [R_A6]


# ----- CF-5 à CF-8, de bout en bout ---------------------------------------------------------------------------------------

def test_cf5_copie_v_sous_i_repointe_fusionne_consolide_et_retire_la_proposition(scene, capsys):
    _cf5(scene)
    assert _lancer() == 0
    assert capsys.readouterr().out == CF5
    _fini(scene)


def _clone(scene, monkeypatch, *ids: str) -> None:
    dossier = scene.racine / "v1" / "src" / "content"
    (dossier / "items" / SOURCE).mkdir(parents=True)
    (dossier / "sources").mkdir()  # T1-F2 : un clone sans `sources/` n'est plus lisible
    for x in ids:
        (dossier / "items" / SOURCE / f"{x}.json").write_text("{}", encoding="utf-8")
    monkeypatch.setenv(reprise_v1.VARIABLE, str(dossier))


def test_c3_cf5_une_source_que_le_clone_lisible_n_a_jamais_eue_refuse_avant_s1_sans_rien_ecrire(scene, monkeypatch, capsys):
    # PR-MENAGE-IMPORT, C-3, MENAGE-D2 : ni `items/<source>` ni `sources/<source>.json` au clone, l'ensemble est vide.
    _cf5(scene)
    _clone(scene, monkeypatch)
    (scene.racine / "v1" / "src" / "content" / "items" / SOURCE).rmdir()
    avant = scene.etat()
    assert _lancer() == 1
    assert capsys.readouterr().out == ("CF-5 : aaaa0001 n'est plus une fiche du clone de la V1 : la proposition ne tient plus ; "
                                       "relancer la réconciliation, puis la confirmation ; rien n'est écrit\n")
    assert scene.etat() == avant


def test_cf6_la_fiche_i_deja_la_que_la_lecture_comparee_refuserait_s2_puis_s3(scene, capsys):
    # La fiche i aux clés de v vivante : `comparer` arrêterait (une clé émise deux fois) ; la décision lit sans comparer.
    # Une citation déjà sur i reste sur i ; `repointer` ne déplace que celles de v.
    _cf5(scene)
    scene.fiche(I, "Dune")
    scene.mention("m3", I)
    assert _lancer() == 0
    assert capsys.readouterr().out == f"CF-6 : S2, S3 faites : {FAIT}\n"
    _fini(scene, {"m1": I, "m2": I, "m3": I})


@pytest.mark.parametrize("proposee", [True, False], ids=["proposition-la", "proposition-retiree-entre-temps"])
def test_cf7_v_deja_effacee_et_redirigee_consolide_puis_s3(scene, capsys, proposee):
    # Sans proposition : une réconciliation, lancée entre la coupure et la relance, l'a déjà retirée ; S3 n'a rien à faire.
    _cf5(scene)
    if not proposee:
        scene.proposer(R_A6)
    (scene.contenu / "items" / SOURCE / f"{W}.json").unlink()
    scene.fiche(I, "Dune")
    scene.rediriger(W, I)
    for m in ("m1", "m2"):
        scene.mention(m, I)
    assert _lancer() == 0
    # F-1 : S3 n'a pas eu lieu sans proposition, le message ne la dit pas faite.
    assert capsys.readouterr().out == f"CF-7 : consolider{', S3' if proposee else ''} faites : {FAIT}\n"
    _fini(scene)


def test_cf8_le_journal_au_dela_de_jusqua_rejoue_tout_fait_s3_seule_puis_cf1(scene, capsys):
    # Le fichier dit v vivante ; le journal, `fusionner v` puis `emettre i` : tout est fait, la proposition reste (CF-8).
    scene.registre({W: {"etat": "vivant", "cles": DUNE}},
                   [{"type": "fusionner", "id": W, "vers": I}, {"type": "emettre", "id": I, "cles": DUNE}])
    scene.fiche(I, "Dune")
    scene.rediriger(W, I)
    scene.proposer(R_A6, R_A5)
    avant = scene.etat()
    assert _lancer() == 0
    assert capsys.readouterr().out == f"CF-8 : S3 faites : {FAIT}\n"
    assert _lire(ri.chemin_propositions())["propositions"] == [R_A6]
    assert _lancer() == 0
    assert capsys.readouterr().out == "CF-1 : bbbb0001 est déjà fusionnée vers aaaa0001, qui vit dans la V2 : rien à faire\n"
    assert {k: v for k, v in scene.etat().items() if "propositions" not in k} == {
        k: v for k, v in avant.items() if "propositions" not in k}


def test_une_proposition_d_une_autre_source_ne_compte_pas(scene, capsys):
    _cf5(scene)
    scene.proposer(R_A5, source="autre")
    assert _lancer() == 1
    assert capsys.readouterr().out == f"CF-2 : {CF2}\n"


def test_un_refus_nomme_sa_ligne_et_garde_le_code_1(scene, capsys):
    _cf5(scene)
    scene.registre({W: {"etat": "vivant", "cles": [["dune", ""]]}, I: {"etat": "supprime", "cles": [["dune", ""]]}})
    assert _lancer() == 1
    assert capsys.readouterr().out == "CF-3 : " + _cf3("registre : supprimé ; fiche : absente ; redirection : aucune") + "\n"


# ----- CF-0 : chaque attente n'écrit rien, puis son remède la lève (F8) --------------------------------------------------

def _chaine_occupee(scene, monkeypatch):
    def occupe():
        raise review_lock.PipelineLockBusy("Un autre script pipeline tourne déjà")
    monkeypatch.setattr(ri, "acquire_pipeline_lock", occupe)
    return lambda: monkeypatch.setattr(ri, "acquire_pipeline_lock", review_lock.acquire_pipeline_lock)


def _recuperation(scene, monkeypatch):
    scene.publication.mkdir(parents=True, exist_ok=True)
    (scene.publication / "RECUPERATION-EN-ATTENTE").write_text("", encoding="utf-8")
    return lambda: (scene.publication / "RECUPERATION-EN-ATTENTE").unlink()


def _envoi(scene, monkeypatch):
    (scene.publication / "envois" / "faits").mkdir(parents=True)
    (scene.publication / "envois" / "E-1.json").write_text("{}", encoding="utf-8")
    return lambda: (scene.publication / "envois" / "E-1.json").rename(scene.publication / "envois" / "faits" / "E-1.json")


@pytest.mark.parametrize(("poser", "texte"), [
    (_chaine_occupee, "Un autre script pipeline tourne déjà ; attendre que la chaîne ou la relecture finisse, puis relancer"),
    (_recuperation, "RECUPERATION-EN-ATTENTE est posé : finir la récupération, puis relancer"),
    (_envoi, "un envoi est en cours sous publication/envois/ (E-1) : attendre sa fin, puis relancer"),
], ids=["verrou", "recuperation", "envoi"])
def test_cf0_une_attente_n_ecrit_rien_puis_son_remede_la_leve(scene, monkeypatch, capsys, poser, texte):
    _cf5(scene)
    remede = poser(scene, monkeypatch)
    avant = scene.etat()
    assert _lancer() == 1
    assert capsys.readouterr().out == f"{texte} ; rien n'est écrit\n"
    assert scene.etat() == avant
    remede()
    assert _lancer() == 0
    assert capsys.readouterr().out == CF5
    _fini(scene)


@pytest.mark.parametrize(("args", "texte"), [
    ((W, "AAAA/../x"), "AAAA/../x n'est pas un identifiant d'œuvre ; rien n'est écrit"),
    ((W, W), "bbbb0001 deux fois : la fiche de la V2 à rediriger, puis l'identifiant de la V1 à garder ; rien n'est écrit"),
], ids=["format", "deux-fois"])
def test_des_identifiants_faux_sont_une_faute_d_usage(scene, capsys, args, texte):
    _cf5(scene)
    assert _lancer(*args) == 2
    assert capsys.readouterr().out == f"{texte}\n"


@pytest.mark.parametrize("source", ["../x", "Un-Bon", "a/b"], ids=["remonte", "majuscule", "barre"])
def test_f12_une_source_hors_format_est_une_faute_d_usage_avant_tout_chemin(scene, capsys, source):
    _cf5(scene)
    avant = scene.etat()
    assert rc.main(["--source", source, W, I]) == 2
    assert capsys.readouterr().out == f"--source « {source} » n'a pas la forme d'une source (minuscules, chiffres et tirets) ; rien n'est écrit\n"
    assert scene.etat() == avant


def test_le_verrou_du_publieur_est_exige(scene, monkeypatch, capsys):
    _cf5(scene)
    monkeypatch.delenv("RECO_PUBLICATION_VERROU")
    assert _lancer() == 2
    assert capsys.readouterr().out == ("RECO_PUBLICATION_VERROU ne vaut pas 1 : le lanceur n'a pas pris le verrou de "
                                       "publication/ (PR07v-D4) ; rien n'est écrit\n")


def test_la_v2_sans_registre_fichier_arrete(scene, capsys):
    _cf5(scene)
    (scene.contenu / rf.NOM).unlink()
    assert _lancer() == 1
    assert capsys.readouterr().out.startswith(f"{rf.NOM} absent et content n’est pas suivi par Git")


def test_la_v2_encore_suivie_par_git_sans_registre_fichier_nomme_l_amorcage(scene, monkeypatch, capsys):
    _cf5(scene)
    (scene.contenu / rf.NOM).unlink()
    monkeypatch.setattr(rf, "_non_suivi", lambda depot, contenu: None)  # RF-1 : le contenu suivi par le Git du dépôt
    avant = scene.etat()
    assert _lancer() == 1
    assert capsys.readouterr().out == ("la V2 n'a pas de registre fichier (registre-oeuvres.json) : lancer l'amorçage ; "
                                       "rien n'est écrit\n")
    assert scene.etat() == avant


def test_un_propositions_json_illisible_arrete_puis_la_reconciliation_le_reecrit(scene, monkeypatch, capsys):
    _cf5(scene)
    ri.chemin_propositions().write_text("{coupé", encoding="utf-8")
    avant = scene.etat()
    assert _lancer() == 1
    sortie = capsys.readouterr().out
    assert sortie.startswith("propositions.json illisible (")
    assert sortie.endswith(") : la prochaine réconciliation le réécrit en entier ; rien n'est écrit\n")
    assert scene.etat() == avant
    # Le remède : la réconciliation suivante réécrit le fichier en entier (ses deux lectures remplacées, comme dans
    # `test_reconcilier_commande`), et la confirmation repart.
    _clone(scene, monkeypatch, I)  # F-4 : la confirmation relit le clone
    monkeypatch.setattr(ri, "lire_v1", lambda contenu, source: ("c" * 40, reg(aaaa0001=V(K1))))
    monkeypatch.setattr(ri.registre_chaine, "lire_en_memoire", lambda source: reg(bbbb0001=V(K1)))
    assert ri.main(["--source", SOURCE], notifier=lambda t: None, maintenant=lambda: datetime(2026, 11, 25, tzinfo=UTC)) == 0
    capsys.readouterr()
    assert _lancer() == 0
    assert capsys.readouterr().out == CF5


# ----- La reprise : un arrêt à chaque étape, puis la relance retombe sur la bonne ligne et finit (F10, F17) ---------------

class Coupure(Exception):
    """L'arrêt simulé du poste ; ni `RuntimeError` ni `OSError` : rien ne le rattrape en route."""


@pytest.mark.parametrize(("cible", "nom", "apres", "relance"), [
    (rc.registre_operations, "repointer", False, "CF-6 : S2, S3"),  # après S1
    (rc.registre_operations, "repointer", True, "CF-6 : S2, S3"),  # S2, les citations repointées
    (registre_oeuvres, "noter_fusion", True, "CF-6 : S2, S3"),  # S2, la redirection posée, la fiche v encore là
    (registre_chaine, "consolider", False, "CF-7 : consolider, S3"),  # S2, la fiche v effacée, `consolider` pas passé
    (rf, "noter", True, "CF-7 : consolider, S3"),  # `consolider` coupé entre `fusionner v` et `emettre i`
    (ri, "_ecrire", False, "CF-8 : S3"),  # avant S3
], ids=["apres-s1", "apres-repointer", "apres-redirection", "avant-consolider", "consolider-coupe", "avant-s3"])
def test_un_arret_a_chaque_etape_puis_la_relance_finit_avec_un_seul_evenement_chacun(
        scene, monkeypatch, capsys, cible, nom, apres, relance):
    _cf5(scene)
    vrai = getattr(cible, nom)

    def coupe(*a, **k):  # la coupure au premier appel, avant ou après l'appel réel
        if apres:
            vrai(*a, **k)
        raise Coupure(nom)
    monkeypatch.setattr(cible, nom, coupe)
    with pytest.raises(Coupure):
        _lancer()
    monkeypatch.setattr(cible, nom, vrai)
    assert _lancer() == 0
    assert capsys.readouterr().out == f"{relance} faites : {FAIT}\n"
    _fini(scene)


def test_un_arret_nomme_pendant_les_etapes_ne_dit_pas_rien_n_est_ecrit_et_la_relance_promise_finit(
        scene, monkeypatch, capsys):
    # F8 : S1 et la fusion sont faites quand `consolider` refuse ; le message le dit, et son remède (relancer) finit.
    _cf5(scene)
    vrai = registre_chaine.consolider

    def refuse(source, annonces=()):
        raise RuntimeError("le registre n'a pas pu être noté : panne")
    monkeypatch.setattr(registre_chaine, "consolider", refuse)
    assert _lancer() == 1
    assert capsys.readouterr().out == (
        "CF-5 : arrêt pendant les étapes S1, S2, S3 (fusion faite sur les fiches, mais le registre ne l'a pas notée : "
        "le registre n'a pas pu être noté : panne ; relancer la même opération une fois l'arrêt réparé) : relancer la "
        "même commande une fois l'arrêt réparé, elle reprend où elle s'est arrêtée\n")
    monkeypatch.setattr(registre_chaine, "consolider", vrai)
    assert _lancer() == 0
    assert capsys.readouterr().out == f"CF-7 : consolider, S3 faites : {FAIT}\n"
    _fini(scene)

