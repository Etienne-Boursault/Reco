"""IMP-T16 sur `registre_operations` seul (plan PR-IMPORT § 6, tranche B2b-1, 24/11/2026).

La table des états (RP, FU, SU, SC) est au journal du plan, « ## B2b-1 ». Le registre et le journal sont écrits à la
main (F6) ; une coupure du poste est simulée par une exception levée au point voulu (`Coupure`), puis l'opération est
relancée : un événement chacune, aucune mention écrite deux fois.
"""
from __future__ import annotations

import ast
import json
from pathlib import Path

import pytest

import common
import registre_chaine
from domain import journal_identifiants
from domain import registre_fichier as rf
from domain import registre_operations as op

SOURCE = "demo-source"
A, B, C = "aaaa0001", "aaaa0002", "aaaa0003"


class Coupure(Exception):
    """L'arrêt simulé au point voulu."""


@pytest.fixture
def contenu(tmp_path, monkeypatch, role_pipeline) -> Path:
    content = tmp_path / "depot" / "src" / "content"
    for sub in ("items", "mentions"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    return content


def _v(titre: str) -> dict:
    return {"etat": "vivant", "cles": [[titre, ""]]}


def _registre(content: Path, ids: dict) -> None:
    doc = {"schemaVersion": 1, "source": SOURCE, "ids": ids, "jusqua": 0}
    (content / rf.NOM).write_text(json.dumps(doc), encoding="utf-8")


def _fiche(content: Path, iid: str, titre: str) -> Path:
    p = content / "items" / SOURCE / f"{iid}.json"
    p.write_text(json.dumps({"id": iid, "schemaVersion": 1, "title": titre, "types": ["film"]}), encoding="utf-8")
    return p


def _mention(content: Path, rid: str, iid: str) -> Path:
    p = content / "mentions" / SOURCE / f"{rid}.json"
    p.write_text(json.dumps({"id": rid, "itemId": iid}), encoding="utf-8")
    return p


def _mentions(content: Path) -> list[tuple[Path, dict]]:
    return [(p, json.loads(p.read_text(encoding="utf-8"))) for p in sorted((content / "mentions" / SOURCE).glob("*.json"))]


def _cibles(content: Path) -> dict[str, str]:
    return {p.stem: m["itemId"] for p, m in _mentions(content)}


def _journal() -> list[dict]:
    chemin = journal_identifiants.chemin_par_defaut()
    if not chemin.exists():
        return []
    return [{k: v for k, v in json.loads(ligne).items() if k != "le"} for ligne in chemin.read_text(encoding="utf-8").splitlines()]


def _redirections(content: Path) -> dict:
    p = content / "redirections-oeuvres.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def _attente() -> None:
    dossier = journal_identifiants.chemin_par_defaut().parent
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / rf.ATTENTE).write_text("{}", encoding="utf-8")


def _couper(monkeypatch, cible, nom: str, apres: int = 0) -> None:
    """`cible.nom` lève `Coupure` à son appel numéro `apres + 1`."""
    vrai, appels = getattr(cible, nom), []

    def coupe(*a, **k):
        appels.append(1)
        if len(appels) > apres:
            raise Coupure(nom)
        return vrai(*a, **k)
    monkeypatch.setattr(cible, nom, coupe)


# ===== repointer (RP-0 à RP-3) ==========================================================

def test_rp2_rp3_repointer_repris_apres_une_coupure_n_ecrit_aucune_mention_deux_fois(contenu, monkeypatch):
    for rid, iid in (("m1", A), ("m2", A), ("m3", B), ("m4", C), ("m5", A)):
        _mention(contenu, rid, iid)
    _couper(monkeypatch, op, "ecrire_doc", apres=1)
    with pytest.raises(Coupure):
        op.repointer(_mentions(contenu), [A], B)
    assert _cibles(contenu) == {"m1": B, "m2": A, "m3": B, "m4": C, "m5": A}
    monkeypatch.undo()
    monkeypatch.setattr(common, "CONTENT_DIR", contenu)
    ecrites = []
    vrai = op.ecrire_doc
    monkeypatch.setattr(op, "ecrire_doc", lambda p, d: (ecrites.append(p.stem), vrai(p, d)))
    assert op.repointer(_mentions(contenu), [A], B) == 2
    assert ecrites == ["m2", "m5"]
    assert _cibles(contenu) == {"m1": B, "m2": B, "m3": B, "m4": C, "m5": B}


def test_rp1_a_blanc_compte_sans_rien_ecrire_meme_pendant_la_recuperation(contenu):
    _mention(contenu, "m1", A)
    _mention(contenu, "m2", C)
    _attente()
    mentions = _mentions(contenu)
    assert op.repointer(mentions, [A, C], B, ecrire=False) == 2
    assert [m["itemId"] for _p, m in mentions] == [B, B]  # changées en mémoire, comme les deux copies d'avant
    assert _cibles(contenu) == {"m1": A, "m2": C}


def test_rp0_la_recuperation_en_attente_refuse_le_repointage_sans_rien_changer(contenu):
    _mention(contenu, "m1", A)
    _attente()
    mentions = _mentions(contenu)
    with pytest.raises(RuntimeError, match="récupération"):
        op.repointer(mentions, [A], B)
    assert mentions[0][1]["itemId"] == A and _cibles(contenu) == {"m1": A}


# ===== l'attente refuse chaque opération (FU-0, SU-0, SC-0) =============================

@pytest.mark.parametrize("operation", ["fusionner", "supprimer", "scinder"])
def test_la_recuperation_en_attente_refuse_chaque_operation_avant_toute_ecriture(contenu, operation):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    pa, pb = _fiche(contenu, A, "alpha"), _fiche(contenu, B, "beta")
    _attente()
    appel = {"fusionner": lambda: op.fusionner([(pa, B)]), "supprimer": lambda: op.supprimer([pa]),
             "scinder": lambda: op.scinder(pa, {"id": A, "title": "autre"})}[operation]
    with pytest.raises(RuntimeError, match="RECUPERATION-EN-ATTENTE"):
        appel()
    assert pa.exists() and pb.exists() and json.loads(pa.read_text(encoding="utf-8"))["title"] == "alpha"
    assert _redirections(contenu) == {} and _journal() == []


def test_t1_b9_le_blocage_pose_la_ou_le_publieur_le_pose_refuse_aussi_les_operations(contenu, monkeypatch, tmp_path):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    pa, _pb = _fiche(contenu, A, "alpha"), _fiche(contenu, B, "beta")
    publieur = tmp_path / "publieur"
    publieur.mkdir()
    (publieur / rf.ATTENTE).write_text("{}", encoding="utf-8")
    monkeypatch.setenv("RECO_PUBLICATION_DOSSIER", str(publieur))
    with pytest.raises(RuntimeError, match="RECUPERATION-EN-ATTENTE"):
        op.fusionner([(pa, B)])
    assert pa.exists() and _journal() == []


# ===== fusionner (FU-1 à FU-7) ==========================================================

def test_imp_t16_fusion_coupee_apres_la_fiche_puis_relancee_donne_un_evenement(contenu, monkeypatch):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    pa = _fiche(contenu, A, "alpha")
    _fiche(contenu, B, "beta")
    vrai = registre_chaine.consolider
    _couper(monkeypatch, registre_chaine, "consolider")
    with pytest.raises(Coupure):
        op.fusionner([(pa, B)])
    assert not pa.exists() and _journal() == []
    monkeypatch.setattr(registre_chaine, "consolider", vrai)
    assert op.fusionner([(pa, B)]) == 1
    assert _journal() == [{"type": "fusionner", "id": A, "vers": B}]
    assert _redirections(contenu) == {f"/{SOURCE}/oeuvre/{A}": f"/{SOURCE}/oeuvre/{B}"}


def test_fu4_la_relance_termine_une_fusion_coupee_entre_la_redirection_et_l_effacement(contenu):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    pa = _fiche(contenu, A, "alpha")
    _fiche(contenu, B, "beta")
    (contenu / "redirections-oeuvres.json").write_text(  # DI-3 : redirection écrite, fiche pas encore effacée
        json.dumps({f"/{SOURCE}/oeuvre/{A}": f"/{SOURCE}/oeuvre/{B}"}), encoding="utf-8")
    assert op.fusionner([(pa, B)]) == 1
    assert not pa.exists() and _journal() == [{"type": "fusionner", "id": A, "vers": B}]


def test_fu1_une_source_que_le_registre_fichier_ne_tient_pas_refuse_avant_toute_ecriture(contenu):
    """L1 bis : `consolider` arrêterait sur une source étrangère, après l'écriture de ses fiches."""
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    (contenu / "items" / "autre").mkdir()
    p, g = (contenu / "items" / "autre" / f"{i}.json" for i in (A, B))
    for chemin, titre in ((p, "alpha"), (g, "beta")):
        chemin.write_text(json.dumps({"id": chemin.stem, "schemaVersion": 1, "title": titre, "types": ["film"]}), encoding="utf-8")
    with pytest.raises(ValueError, match="autre source"):
        op.fusionner([(p, B)])
    assert p.exists() and g.exists() and _redirections(contenu) == {} and _journal() == []


@pytest.mark.parametrize("operation", ["supprimer", "scinder"])
def test_l2_bis_supprimer_et_scinder_refusent_aussi_une_source_que_le_registre_ne_tient_pas(contenu, operation):
    _registre(contenu, {A: _v("alpha")})
    (contenu / "items" / "autre").mkdir()
    p = contenu / "items" / "autre" / f"{A}.json"
    fiche = {"id": A, "schemaVersion": 1, "title": "alpha", "types": ["film"]}
    p.write_text(json.dumps(fiche), encoding="utf-8")
    appel = {"supprimer": lambda: op.supprimer([p]), "scinder": lambda: op.scinder(p, fiche)}[operation]
    with pytest.raises(ValueError, match=r"autre source.*rien n'est écrit"):
        appel()
    assert p.exists() and _redirections(contenu) == {} and _journal() == []


def test_fu6_une_fusion_en_lot_annonce_toutes_les_siennes_et_passe_la_garde_de_vague(contenu):
    perdantes = [f"bbbb000{n}" for n in range(1, 8)]
    _registre(contenu, {A: _v("alpha"), **{p: _v(f"t{p}") for p in perdantes}})
    _fiche(contenu, A, "alpha")
    paires = [(_fiche(contenu, p, f"t{p}"), A) for p in perdantes]
    assert op.fusionner(paires) == 7
    assert [e["id"] for e in _journal()] == perdantes


def test_t1_b1_fusionner_une_gardee_qui_avait_absorbe_une_oeuvre_laisse_consolider_vert(contenu):
    """La redirection de A (fusionné dans B) est raccourcie en A → C quand B est fusionnée dans C."""
    _registre(contenu, {A: {"etat": "fusionne", "cles": [["alpha", ""]], "vers": B}, B: _v("beta"), C: _v("gamma")})
    (contenu / "redirections-oeuvres.json").write_text(json.dumps({f"/{SOURCE}/oeuvre/{A}": f"/{SOURCE}/oeuvre/{B}"}), encoding="utf-8")
    pb = _fiche(contenu, B, "beta")
    _fiche(contenu, C, "gamma")
    assert op.fusionner([(pb, C)]) == 1
    assert _redirections(contenu)[f"/{SOURCE}/oeuvre/{A}"] == f"/{SOURCE}/oeuvre/{C}"
    assert registre_chaine.consolider(SOURCE) == 0  # un second consolider reste vert


def _lot_en_chaine(contenu):
    _registre(contenu, {A: _v("alpha"), B: _v("beta"), C: _v("gamma")})
    return _fiche(contenu, A, "alpha"), _fiche(contenu, B, "beta"), _fiche(contenu, C, "gamma")


def test_t1_b6_a_la_relance_d_un_lot_en_chaine_coupe_avant_consolider_la_commande_du_journal_passe(contenu, monkeypatch, caplog):
    pa, pb, _pc = _lot_en_chaine(contenu)
    lot = [(pa, B), (pb, C)]
    vrai = registre_chaine.consolider
    _couper(monkeypatch, registre_chaine, "consolider")
    with caplog.at_level("INFO"), pytest.raises(Coupure):
        op.fusionner(lot)
    assert not pa.exists() and not pb.exists() and _journal() == []
    assert [f"/{SOURCE}/oeuvre/{A}", f"/{SOURCE}/oeuvre/{B}"] == sorted(_redirections(contenu))  # A → C, B → C
    monkeypatch.setattr(registre_chaine, "consolider", vrai)
    import shlex

    import fusionner_fiche
    commande = next(r.getMessage().split(" : ", 1)[1] for r in caplog.records if "fusionner_fiche.py" in r.getMessage())
    assert fusionner_fiche.main(shlex.split(commande)[2:]) == 0  # la reprise, dans l'état qu'elle décrit (F8)
    assert sorted((e["id"], e["vers"]) for e in _journal()) == [(A, C), (B, C)]  # la redirection de A a été raccourcie


def test_t1_b6_b_une_gardee_fusionnee_plus_tot_dans_le_lot_refuse_avant_toute_ecriture(contenu):
    pa, pb, pc = _lot_en_chaine(contenu)
    with pytest.raises(ValueError, match="fusionnée plus tôt dans le lot"):
        op.fusionner([(pb, C), (pa, B)])
    assert pa.exists() and pb.exists() and pc.exists() and _redirections(contenu) == {} and _journal() == []


@pytest.mark.parametrize("cas", ["citee", "elle-meme", "gardee-introuvable", "perdante-introuvable"])
def test_fu1_fu2_un_refus_dans_le_lot_n_ecrit_rien(contenu, cas):
    _registre(contenu, {A: _v("alpha"), B: _v("beta"), C: _v("gamma")})
    pa, pb = _fiche(contenu, A, "alpha"), _fiche(contenu, B, "beta")
    pc = _fiche(contenu, C, "gamma")
    seconde = {"citee": (pc, B), "elle-meme": (pc, C), "gardee-introuvable": (pc, "aaaa0009"),
               "perdante-introuvable": (contenu / "items" / SOURCE / "aaaa0008.json", B)}[cas]
    if cas == "citee":
        _mention(contenu, "m1", C)
    with pytest.raises(ValueError):
        op.fusionner([(pa, B), seconde])
    assert pa.exists() and pb.exists() and pc.exists()
    assert _redirections(contenu) == {} and _journal() == []


def test_fu5_sans_registre_fichier_la_fusion_se_fait_sans_consolider(contenu, monkeypatch):
    pa = _fiche(contenu, A, "alpha")
    _fiche(contenu, B, "beta")
    _couper(monkeypatch, registre_chaine, "consolider")
    assert op.fusionner([(pa, B)]) is None
    assert not pa.exists() and _journal() == []


def test_fu7_un_arret_de_consolider_dit_que_la_fiche_est_faite_et_qu_il_faut_relancer(contenu):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    doc = json.loads((contenu / rf.NOM).read_text(encoding="utf-8"))
    (contenu / rf.NOM).write_text(json.dumps({**doc, "jusqua": 3}), encoding="utf-8")  # RF : au-delà du journal
    pa = _fiche(contenu, A, "alpha")
    _fiche(contenu, B, "beta")
    with pytest.raises(RuntimeError, match=r"jusqua 3.*relancer la même opération"):
        op.fusionner([(pa, B)])
    assert not pa.exists()


# ===== supprimer (SU-1 à SU-7) ==========================================================

def test_imp_t16_suppression_coupee_apres_la_fiche_puis_relancee_donne_un_evenement(contenu, monkeypatch):
    _registre(contenu, {A: _v("alpha")})
    pa = _fiche(contenu, A, "alpha")
    vrai = registre_chaine.consolider
    _couper(monkeypatch, registre_chaine, "consolider")
    with pytest.raises(Coupure):
        op.supprimer([pa])
    assert not pa.exists() and _journal() == []
    monkeypatch.setattr(registre_chaine, "consolider", vrai)
    assert op.supprimer([pa]) == 1
    assert _journal() == [{"type": "supprimer", "id": A}]


def test_su2_une_fiche_citee_dans_le_lot_refuse_tout_le_lot(contenu):
    _registre(contenu, {A: _v("alpha"), B: _v("beta")})
    pa, pb = _fiche(contenu, A, "alpha"), _fiche(contenu, B, "beta")
    _mention(contenu, "m1", B)
    with pytest.raises(ValueError, match="citée"):
        op.supprimer([pa, pb])
    assert pa.exists() and pb.exists() and _journal() == []


def test_su1_une_fiche_hors_d_items_source_est_refusee(contenu, tmp_path):
    _registre(contenu, {A: _v("alpha")})
    pa = _fiche(contenu, A, "alpha")
    dehors = tmp_path / "ailleurs.json"
    dehors.write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="items/<source>"):
        op.supprimer([pa, dehors])
    assert pa.exists() and dehors.exists()


def test_su1_un_lot_de_deux_sources_est_refuse_avant_toute_ecriture(contenu):
    _registre(contenu, {A: _v("alpha")})
    pa = _fiche(contenu, A, "alpha")
    (contenu / "items" / "autre-source").mkdir()
    pb = contenu / "items" / "autre-source" / f"{B}.json"
    pb.write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="une seule source"):
        op.supprimer([pa, pb])
    assert pa.exists() and pb.exists()


def test_su5_sans_registre_fichier_la_suppression_se_fait_sans_consolider(contenu):
    pa = _fiche(contenu, A, "alpha")
    assert op.supprimer([pa]) is None
    assert not pa.exists() and _journal() == []


# ===== scinder (SC-1 à SC-7) ============================================================

def _fusionnee(contenu: Path) -> Path:
    _registre(contenu, {A: _v("alpha"), B: {"etat": "fusionne", "vers": A, "cles": [["beta", ""]]}})
    _fiche(contenu, A, "alpha")
    (contenu / "redirections-oeuvres.json").write_text(
        json.dumps({f"/{SOURCE}/oeuvre/{B}": f"/{SOURCE}/oeuvre/{A}"}), encoding="utf-8")
    return contenu / "items" / SOURCE / f"{B}.json"


@pytest.mark.parametrize("coupure", ["revivre", "consolider"])
def test_imp_t16_scission_coupee_puis_relancee_donne_un_evenement(contenu, monkeypatch, coupure):
    pb = _fusionnee(contenu)
    doc = {"id": B, "schemaVersion": 1, "title": "beta", "types": ["film"]}
    cible = op if coupure == "revivre" else registre_chaine
    vrai = getattr(cible, coupure)
    _couper(monkeypatch, cible, coupure)
    with pytest.raises(Coupure):
        op.scinder(pb, doc)
    assert json.loads(pb.read_text(encoding="utf-8")) == doc and _journal() == []
    monkeypatch.setattr(cible, coupure, vrai)
    assert op.scinder(pb, doc) == 1
    assert _journal() == [{"type": "scinder", "id": B, "depuis": A}]
    assert _redirections(contenu) == {} and json.loads(pb.read_text(encoding="utf-8")) == doc


@pytest.mark.parametrize("remede", ["fusion", "scission"])
def test_di10_le_message_nomme_les_deux_causes_et_chaque_remede_termine_la_sienne(contenu, remede):
    """B2b-1 bis, F8 : fusionnée, fiche et redirection présentes. Une fusion notée pas encore effacée, ou une scission
    coupée avant `revivre` : relancer la fusion efface la fiche, relancer la scission la garde et retire la redirection."""
    pb = _fusionnee(contenu)
    doc = {"id": B, "schemaVersion": 1, "title": "beta", "types": ["film"]}
    pb.write_text(json.dumps(doc), encoding="utf-8")
    with pytest.raises(RuntimeError, match=r"relancer la même fusion.*relancer la même scission"):
        registre_chaine.consolider(SOURCE)
    if remede == "fusion":
        assert op.fusionner([(pb, A)]) == 0
        assert not pb.exists() and _journal() == []
    else:
        assert op.scinder(pb, doc) == 1
        assert pb.exists() and _redirections(contenu) == {} and _journal() == [{"type": "scinder", "id": B, "depuis": A}]
    assert registre_chaine.consolider(SOURCE) == 0


@pytest.mark.parametrize("cas", ["vivante-differente", "jamais-fusionnee", "id-autre"])
def test_sc1_sc2_une_scission_n_ecrase_jamais_une_fiche_et_n_ecrit_rien(contenu, cas):
    pb = _fusionnee(contenu)
    pa = contenu / "items" / SOURCE / f"{A}.json"
    avant = pa.read_text(encoding="utf-8")
    chemin, doc = {"vivante-differente": (pa, {"id": A, "title": "autre"}),
                   "jamais-fusionnee": (contenu / "items" / SOURCE / f"{C}.json", {"id": C, "title": "gamma"}),
                   "id-autre": (pb, {"id": C, "title": "beta"})}[cas]
    with pytest.raises(ValueError):
        op.scinder(chemin, doc)
    assert pa.read_text(encoding="utf-8") == avant and not pb.exists() and not chemin.with_name(f"{C}.json").exists()
    assert len(_redirections(contenu)) == 1 and _journal() == []


def test_sc5_sans_registre_fichier_la_scission_se_fait_sans_consolider(contenu):
    pb = _fusionnee(contenu)
    (contenu / rf.NOM).unlink()
    doc = {"id": B, "title": "beta"}
    assert op.scinder(pb, doc) is None
    assert json.loads(pb.read_text(encoding="utf-8")) == doc and _redirections(contenu) == {} and _journal() == []


# --- PRIMP-D22 (plan PR-IMPORT, 24/11/2026) : une fiche ne se touche que par `registre_operations` ----------------------

#: Les seuls modules qui appellent ou importent ces trois fonctions : le registre, `registre_operations`, et
#: `ItemRepoJson.delete`, sans appelant en production, que la garde des `.delete(` ci-dessous tient.
_OPERATIONS_FICHE = {"fusionner_fiche", "supprimer_fiche", "revivre"}
_ADMIS = {"domain/registre_oeuvres.py", "domain/registre_operations.py", "repository/item_repo.py"}
TOOLS = Path(__file__).resolve().parent.parent / "tools"
#: B-2 (PR-MENAGE-IMPORT, 25/11/2026) : les effacements (`unlink`, `os.remove`) de `tools/`, figés par fichier et par nombre
#: comme `PLAFONDS` (relevé du 25/11) ; seuls ceux de `domain/registre_oeuvres.py` effacent des fiches. BV-4b-2 (9/12/2026) :
#: `rappel_dimanche.py` efface `output/bord/rappel-texte.txt`, le texte d'un passage précédent, pour qu'il ne reparte jamais.
#: Reprise de la V1 (31/12/2026) : `carrousel_episode.py` efface les pages d'un rendu précédent dans son dossier de sortie.
EFFACEMENTS = {"backfill_extraction_history.py": 1, "carrousel_episode.py": 1, "common.py": 1, "construire_table_pays.py": 1,
               "domain/registre_oeuvres.py": 2, "enrich_audit/flag_writer.py": 1, "extract_from_acast_backups.py": 1,
               "match_audit/cli_runner.py": 2, "match_audit/sidecar.py": 1, "nouvelle_reco.py": 1, "publication.py": 1, "reco_dedup_merge.py": 2,
               "rappel_dimanche.py": 1, "reconcilier_identifiants.py": 1, "repository/mention_repo.py": 1, "review_lock.py": 2,
               "review_routes.py": 1, "review_routes_reco.py": 2, "review_undo.py": 3,
               "transcribe.py": 1}  # PR-VOIX C1 : le son (chaîne, étape voix, références), une seule règle d'effacement (F2)


def _efface(n: ast.Call) -> bool:
    f = n.func
    return isinstance(f, ast.Attribute) and (f.attr == "unlink" or (f.attr == "remove" and getattr(f.value, "id", None) == "os"))


def _hors_registre_operations(tools: Path) -> list[str]:
    """Chaque appel ou import de `_OPERATIONS_FICHE` hors de `_ADMIS`, chaque `.delete(` (un dépôt d'œuvres), chaque
    citation repointée à la main (`…["itemId"] = …`, la boucle que `repointer` remplace, ou un `itemId` passé à un appel ou
    à un `.update({…})`, B-2), et les effacements d'un fichier au-delà de son nombre dans `EFFACEMENTS` (B-2)."""
    fautifs = []
    for p in sorted(tools.rglob("*.py")):
        nom = p.relative_to(tools).as_posix()
        if nom.startswith("cache/"):
            continue
        arbre = ast.parse(p.read_text(encoding="utf-8"))
        effaces = [n for n in ast.walk(arbre) if isinstance(n, ast.Call) and _efface(n)]
        if len(effaces) > EFFACEMENTS.get(nom, 0):
            fautifs += [(nom, n.lineno, ("unlink (une fiche passe par registre_operations ; sinon, ajouter ce site à "
                                         "EFFACEMENTS, avec sa raison)")) for n in effaces]
        for n in ast.walk(arbre):
            if isinstance(n, ast.ImportFrom):
                vus = [a.name for a in n.names if a.name in _OPERATIONS_FICHE and nom not in _ADMIS]
            elif isinstance(n, ast.Call):
                f = getattr(n.func, "id", None) or getattr(n.func, "attr", None)
                vus = [f] if f == "delete" or (f in _OPERATIONS_FICHE and nom not in _ADMIS) else []
                vus += ["itemId"] if any(k.arg == "itemId" for k in n.keywords) or (f == "update" and any(
                    isinstance(a, ast.Dict) and any(getattr(k, "value", None) == "itemId" for k in a.keys)
                    for a in n.args)) else []
            elif isinstance(n, ast.Assign):
                vus = ["itemId"] if nom != "domain/registre_operations.py" and any(
                    isinstance(c, ast.Subscript) and getattr(c.slice, "value", None) == "itemId"
                    for c in n.targets) else []
            else:
                continue
            fautifs += [(nom, n.lineno, v) for v in vus]
    return [f"{nom}:{ligne} : {v}" for nom, ligne, v in sorted(fautifs)]


def test_primp_d22_aucune_fiche_ni_citation_touchee_hors_de_registre_operations(tmp_path):
    assert _hors_registre_operations(TOOLS) == []
    # La garde voit un appel direct, un import renommé, un `.delete(` et un repointage à la main, et (B-2) un effacement
    # hors d'`EFFACEMENTS` et un `update` d'`itemId` ; `item_repo` et le registre gardent leurs appels.
    (tmp_path / "repository").mkdir()
    (tmp_path / "outil.py").write_text(
        "from domain.registre_oeuvres import revivre as r\nregistre.fusionner_fiche(p, g)\nItemRepoJson().delete(i)\n"
        "for m in ms:\n    m['itemId'] = g\nPath(x).unlink()\nm.update(itemId='a')\nm.update({'itemId': 'a'})\n",
        encoding="utf-8")
    (tmp_path / "repository" / "item_repo.py").write_text("supprimer_fiche(p)\n", encoding="utf-8")
    assert _hors_registre_operations(tmp_path) == ["outil.py:1 : revivre", "outil.py:2 : fusionner_fiche",
                                                   "outil.py:3 : delete", "outil.py:5 : itemId",
                                                   ("outil.py:6 : unlink (une fiche passe par registre_operations ; "
                                                    "sinon, ajouter ce site à EFFACEMENTS, avec sa raison)"),
                                                   "outil.py:7 : itemId", "outil.py:8 : itemId"]

