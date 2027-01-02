"""Les quatre appelants de la requalification (`05` § 3, PR-MC-sync), variable
`RECO_REQUALIF_SYNC` active et désactivée.

Désactivée, chaque outil fait ce qu'il faisait : la mention ne bouge pas (les
suites voisines, inchangées, le vérifient en détail). Active, la mention suit la
reco à chaque décision, sous le verrou que l'outil tient déjà : celui de la
relecture pour le serveur, celui de la chaîne pour les scripts.

Tout vit dans `tmp_path`.
"""
from __future__ import annotations

import io
import json
import urllib.parse
from pathlib import Path

import pytest

import apply_verdicts as av
import poser_leur_oeuvre as plo
import publier_episode as pe
import requalifier_mention as rq
import review_lock
import review_render as rr
import review_server as rs
import review_telemetrie
import review_undo
from review_lock import acquire_pipeline_lock, acquire_server_lock

SOURCE = "demo-source"
GUID = "g1"


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common

    content = tmp_path / "content"
    for sub in ("mentions", "recos", "items", "episodes"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    monkeypatch.setattr(common, "EPISODES_DIR", content / "episodes")
    monkeypatch.setattr(review_undo, "_UNDO_ROOT", tmp_path / "review-undo")
    rs._RECO_PATH_CACHE.clear()
    rr._clear_groups_cache()
    yield content
    rs._RECO_PATH_CACHE.clear()
    rr._clear_groups_cache()


@pytest.fixture
def sync(monkeypatch):
    monkeypatch.setenv(rq.VARIABLE, "1")


@pytest.fixture
def evenements(monkeypatch):
    notes: list[dict] = []

    def _noter(*a, **kw):
        notes.append({"args": a, **kw})
        return True

    # La commande l'importe à l'appel ; apply_verdicts le garde sous son nom.
    monkeypatch.setattr(review_telemetrie, "enregistrer_evenement", _noter)
    monkeypatch.setattr(av, "enregistrer_evenement", _noter)
    return notes


def poser(content: Path, n: int = 1, *, status: str = "validated", reco_extra=None,
          mention_extra=None, mention: bool = True) -> tuple[Path, Path]:
    rid = f"ubm-{n}"
    p_m = content / "mentions" / SOURCE / f"{rid}.json"
    p_r = content / "recos" / SOURCE / f"{n:04d}.json"
    if mention:
        p_m.write_text(json.dumps({
            "id": rid, "itemId": "abc", "kind": "reco", "status": status,
            "recommendedBy": "Alice", "schemaVersion": 1,
            "sourceRef": {"sourceId": SOURCE, "episodeGuid": GUID}, **(mention_extra or {})}),
            encoding="utf-8")
    p_r.write_text(json.dumps({
        "id": rid, "title": f"Œuvre {n}", "sourceId": SOURCE, "episodeGuid": GUID,
        "types": ["film"], "creator": "Auteur", "kind": "reco", "status": status,
        "recommendedBy": "Alice", **(reco_extra or {})}), encoding="utf-8")
    return p_m, p_r


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def citation(doc: dict) -> dict:
    return {c: doc[c] for c in rq.CHAMPS if c in doc}


# ===== la relecture ==========================================================
class _Requete(rs.Handler):
    """Le Handler sans socket, comme `_FakeHandler` de `test_review_server.py`."""

    def __init__(self, path: str, body: bytes, referer: str | None = None):
        self.source_id = SOURCE
        self.path = path
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.headers = {"Content-Length": str(len(body)), "Accept": "", "X-Reco-CSRF": "1"}
        if referer:
            self.headers["Referer"] = referer
        self.client_address = ("127.0.0.1", 0)
        self._status = None
        self._sent_headers: dict[str, str] = {}

    def send_response(self, code, *a, **kw):
        self._status = code

    def send_header(self, k, v):
        self._sent_headers[k] = v

    def end_headers(self):
        pass


def post(route: str, referer: str | None = None, **champs) -> _Requete:
    body = urllib.parse.urlencode(champs, doseq=True).encode("utf-8")
    requete = _Requete(route, body, referer)
    requete.do_POST()
    return requete


def test_relecture_sans_la_variable_la_mention_ne_bouge_pas(corpus):
    p_m, p_r = poser(corpus, status="draft")
    avant = p_m.read_text(encoding="utf-8")
    post("/save", id="ubm-1", action="citation", who="Bob")
    assert lire(p_r)["kind"] == "citation"
    assert p_m.read_text(encoding="utf-8") == avant
    assert "mention" not in json.loads(next((review_undo._dir(SOURCE)).glob("*.json"))
                                       .read_text(encoding="utf-8"))


def test_relecture_la_sequence_guest_work_validate_citation(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    with acquire_server_lock():
        for action, kind, etoile in (("guest-work", "reco", True), ("validate", "reco", None),
                                     ("citation", "citation", None)):
            assert post("/save", id="ubm-1", action=action, who="Bob")._status == 303
            m, r = lire(p_m), lire(p_r)
            assert citation(m) == citation(r), action
            assert (m["kind"], m.get("guestWork"), m["recommendedBy"]) == (kind, etoile, "Bob")
            assert r["agentReview"]["reviewedByHuman"] is True and "agentReview" not in m


def test_relecture_annuler_retablit_aussi_la_mention(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    avant_m, avant_r = lire(p_m), lire(p_r)
    with acquire_server_lock():
        post("/save", id="ubm-1", action="guest-work", who="Bob")
        assert lire(p_m)["guestWork"] is True
        post("/undo-save")
    assert lire(p_m) == avant_m and lire(p_r) == avant_r


def test_relecture_annuler_sans_verrou_garde_l_instantane(corpus, sync):
    poser(corpus, status="draft")
    with acquire_server_lock():
        post("/save", id="ubm-1", action="citation", who="Bob")
    assert review_undo.pop_and_restore(SOURCE)["restored"] is False
    assert review_undo.has_undo(SOURCE)


def test_relecture_consolider_requalifie_les_mentions_gardees_et_ecartees(corpus, sync):
    p_m1, p_r1 = poser(corpus, 1, status="draft")
    p_m2, p_r2 = poser(corpus, 2, status="draft")
    with acquire_server_lock():
        post("/consolidate", member=["ubm-1", "ubm-2"], keep="ubm-1", **{"type_ubm-1": "citation"})
    assert lire(p_m1)["kind"] == "citation" and citation(lire(p_m1)) == citation(lire(p_r1))
    assert lire(p_m2)["status"] == "discarded" and citation(lire(p_m2)) == citation(lire(p_r2))


def test_relecture_corriger_puis_decider_requalifie_la_mention(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    with acquire_server_lock():
        post("/edit", referer="http://127.0.0.1:8000/doutes", id="ubm-1", title="Œuvre 1",
             types="film", who="Bob", action="guest-work")
    assert lire(p_m)["guestWork"] is True and lire(p_m)["recommendedBy"] == "Bob"
    assert citation(lire(p_m)) == citation(lire(p_r))


# ===== apply_verdicts.py =====================================================
def _verdicts(tmp_path: Path, verdicts: dict, **kw) -> int:
    chemin = tmp_path / "verdicts.json"
    chemin.write_text(json.dumps(verdicts), encoding="utf-8")
    return av.main(["--source", SOURCE, "--guid", GUID, "--verdicts", str(chemin),
                    "--model", "claude-test", "--allow-partial"], today="2026-11-05", **kw)


def _entree(verdict: str, par: str = "Bob") -> dict:
    return {"verdict": verdict, "confidence": 0.9, "reason": "Raison.", "recommendedBy": par}


def test_verdicts_sans_la_variable_la_mention_ne_bouge_pas(corpus, tmp_path):
    p_m, p_r = poser(corpus, status="draft")
    avant = p_m.read_text(encoding="utf-8")
    assert _verdicts(tmp_path, {"ubm-1": _entree("citation")}, use_lock=False) == 0
    assert lire(p_r)["kind"] == "citation" and p_m.read_text(encoding="utf-8") == avant


def test_verdicts_requalifient_la_mention_sous_le_verrou_de_la_chaine(corpus, tmp_path, sync,
                                                                      evenements):
    couples = [poser(corpus, n, status="draft") for n in (1, 2, 3, 4)]
    verdicts = {"ubm-1": _entree("guest-work"), "ubm-2": _entree("citation"),
                "ubm-3": _entree("discard", ""), "ubm-4": _entree("unsure")}
    assert _verdicts(tmp_path, verdicts) == 0
    for (p_m, p_r), rid in zip(couples[:3], ("ubm-1", "ubm-2", "ubm-3"), strict=True):
        assert citation(lire(p_m)) == citation(lire(p_r)), rid
        assert "agentReview" in lire(p_r) and "agentReview" not in lire(p_m)
    assert lire(couples[0][0])["guestWork"] is True
    # `unsure` laisse la reco en brouillon et ne touche pas la mention.
    assert lire(couples[3][0])["status"] == "draft"
    # Le journal reste celui d'apply_verdicts : un événement par reco écrite.
    assert len(evenements) == 4 and {e["actor_kind"] for e in evenements} == {"agent"}


def test_verdicts_sans_verrou_refusent_avant_toute_ecriture(corpus, tmp_path, sync):
    p_m, p_r = poser(corpus, status="draft")
    avant = (p_m.read_text(encoding="utf-8"), p_r.read_text(encoding="utf-8"))
    with pytest.raises(rq.VerrouAbsent):
        _verdicts(tmp_path, {"ubm-1": _entree("citation")}, use_lock=False)
    assert (p_m.read_text(encoding="utf-8"), p_r.read_text(encoding="utf-8")) == avant


# ===== poser_leur_oeuvre.py ==================================================
POSE = plo.Decision(item_id="abc", titre="Œuvre", etoile=True, pourquoi="test")


def test_leur_oeuvre_sans_la_variable_ecrit_comme_avant(corpus):
    p_m, p_r = poser(corpus)
    rapport = plo.executer((POSE,), apply=True)
    assert rapport["mentions"] == rapport["recos"] == 1
    assert lire(p_m)["guestWork"] is True and lire(p_r)["guestWork"] is True


def test_leur_oeuvre_passe_par_la_commande(corpus, sync, monkeypatch, evenements):
    p_m, p_r = poser(corpus)
    monkeypatch.setattr(plo, "DECISIONS", (POSE,))
    assert plo.main(["--apply"]) == 0
    assert lire(p_m)["guestWork"] is True and citation(lire(p_m)) == citation(lire(p_r))
    assert evenements[0]["actor_kind"] == "system"
    assert evenements[0]["metadata"]["outil"] == "poser_leur_oeuvre"


def test_leur_oeuvre_en_simulation_n_ecrit_rien(corpus, sync, monkeypatch):
    p_m, _ = poser(corpus)
    monkeypatch.setattr(plo, "DECISIONS", (POSE,))
    assert plo.main([]) == 0 and "guestWork" not in lire(p_m)


def test_leur_oeuvre_refuse_une_mention_rangee_ailleurs(corpus, sync):
    egaree = corpus / "mentions" / "ubm-7.json"
    egaree.write_text(json.dumps({"id": "ubm-7", "itemId": "abc", "status": "validated"}),
                      encoding="utf-8")
    invalide = corpus / "mentions" / "Pas_Une_Source"
    invalide.mkdir()
    (invalide / "ubm-8.json").write_text(json.dumps({"id": "ubm-8", "itemId": "abc"}),
                                         encoding="utf-8")
    with acquire_pipeline_lock():
        rapport = plo.executer((POSE,), apply=True)
    assert any("ubm-7 : mention lue hors de" in r for r in rapport["refus"])
    assert any(r.startswith("ubm-8 : source_id invalide") for r in rapport["refus"])
    assert "guestWork" not in lire(egaree)


def test_leur_oeuvre_verrou_pris(corpus, sync, monkeypatch):
    def _occupe(**_kw):
        raise review_lock.ServerLockBusy("le review_server tourne")

    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", _occupe)
    assert plo.main(["--apply"]) == 2


# ===== publier_episode.py ====================================================
def test_publier_sans_la_variable_laisse_la_mention_existante(corpus, capsys):
    p_m, _ = poser(corpus, reco_extra={"guestWork": True})
    avant = p_m.read_text(encoding="utf-8")
    plan = pe.preparer(SOURCE, GUID, apply=True)
    assert plan.mentions_existing == ["ubm-1"] and plan.mentions_requalified == []
    assert p_m.read_text(encoding="utf-8") == avant
    assert pe.main(["--source", SOURCE, "--guid", GUID, "--json"]) == 0
    sortie = json.loads(capsys.readouterr().out)
    assert "mentions_requalified" not in sortie and "cartes" not in sortie  # la sortie d'avant, à l'identique


def test_publier_requalifie_une_mention_existante_depuis_la_reco(corpus, sync, evenements, capsys):
    p_m, p_r = poser(corpus, reco_extra={"guestWork": True, "kind": "citation"})
    poser(corpus, 2)  # même citation des deux côtés : rien à faire
    assert pe.preparer(SOURCE, GUID).mentions_requalified == ["ubm-1"]
    assert "guestWork" not in lire(p_m)  # simulation : rien d'écrit
    with acquire_pipeline_lock():
        plan = pe.preparer(SOURCE, GUID, apply=True)
    assert not plan.refused and plan.mentions_requalified == ["ubm-1"]
    assert citation(lire(p_m)) == citation(lire(p_r)) and lire(p_m)["guestWork"] is True
    assert evenements[0]["metadata"]["outil"] == "publier_episode"
    assert pe.main(["--source", SOURCE, "--guid", GUID, "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["mentions_requalified"] == []


def test_publier_sans_verrou_refuse_avant_toute_ecriture(corpus, sync):
    p_m, _ = poser(corpus, reco_extra={"guestWork": True})
    poser(corpus, 2, mention=False)  # une mention neuve à créer
    plan = pe.preparer(SOURCE, GUID, apply=True)
    assert plan.refused and "verrou" in plan.errors[0]
    assert "guestWork" not in lire(p_m)
    assert not (corpus / "mentions" / SOURCE / "ubm-2.json").exists()


def test_publier_une_mention_illisible_arrete_tout(corpus, sync):
    p_m, _ = poser(corpus)
    p_m.write_text("{pas du json", encoding="utf-8")
    plan = pe.preparer(SOURCE, GUID, apply=True)
    assert plan.refused and "illisible" in plan.errors[0]


def test_publier_annonce_les_requalifications_dans_son_resume(corpus, sync, caplog):
    poser(corpus, reco_extra={"guestWork": True})
    assert pe.main(["--source", SOURCE, "--guid", GUID]) == 0
    assert "Mentions requalifiées depuis la reco : ubm-1" in caplog.text


def test_annuler_un_identifiant_hors_format_n_empeche_pas_l_instantane(corpus, sync, caplog):
    review_undo.push_snapshot(SOURCE, "UBM_1", str(corpus / "x.json"), {"id": "UBM_1"})
    entree = json.loads(next(review_undo._dir(SOURCE).glob("*.json")).read_text(encoding="utf-8"))
    assert "mention" not in entree and "non photographiée" in caplog.text


# ===== relecture : rien d'écrit quand la mention est illisible (constat 4) =====
def _casser(p_m: Path) -> None:
    p_m.write_text("{pas du json", encoding="utf-8")


def test_relecture_enregistrer_refuse_une_mention_illisible_sans_rien_ecrire(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    _casser(p_m)
    avant = p_r.read_text(encoding="utf-8")
    with acquire_server_lock():
        requete = post("/save", id="ubm-1", action="citation", who="Bob")
    assert "kind=error" in requete._sent_headers["Location"]
    assert p_r.read_text(encoding="utf-8") == avant and not review_undo.has_undo(SOURCE)


def test_relecture_corriger_refuse_une_mention_illisible_sans_rien_ecrire(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    _casser(p_m)
    avant = p_r.read_text(encoding="utf-8")
    with acquire_server_lock():
        requete = post("/edit", id="ubm-1", title="Autre titre", types="film", who="Bob")
    assert "kind=error" in requete._sent_headers["Location"]
    assert p_r.read_text(encoding="utf-8") == avant


def test_relecture_corriger_n_annonce_pas_un_succes_quand_la_decision_echoue(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    # La correction ne touche pas la citation (écriture simple) ; la décision
    # passe par la commande, qui refuse : aucun verrou n'est tenu.
    requete = post("/edit", referer="http://127.0.0.1:8000/doutes", id="ubm-1",
                   title="Autre titre", types="film", who="Alice", action="citation")
    location = urllib.parse.unquote(requete._sent_headers["Location"])
    assert "kind=error" in location and "pas la décision" in location
    assert lire(p_r)["title"] == "Autre titre" and lire(p_m)["kind"] == "reco"


def test_relecture_consolider_refuse_une_mention_illisible(corpus, sync):
    p_m1, p_r1 = poser(corpus, 1, status="draft")
    _casser(poser(corpus, 2, status="draft")[0])
    with acquire_server_lock():
        requete = post("/consolidate", member=["ubm-1", "ubm-2"], keep="ubm-1")
    assert "kind=error" in requete._sent_headers["Location"]
    assert lire(p_r1)["status"] == "draft" and lire(p_m1)["status"] == "draft"


# ===== relecture : « Corriger » et les invités suivent sur la mention (constat 6) =====
def test_relecture_corriger_sans_decision_requalifie_recommended_by(corpus, sync):
    p_m, p_r = poser(corpus)
    with acquire_server_lock():
        post("/edit", id="ubm-1", title="Œuvre 1", types="film", who="Bob")
    assert lire(p_m)["recommendedBy"] == "Bob" == lire(p_r)["recommendedBy"]


def test_relecture_annuler_une_correction_retablit_la_mention_d_avant(corpus, sync):
    p_m, p_r = poser(corpus, status="draft")
    avant_m = lire(p_m)
    with acquire_server_lock():
        post("/edit", referer="http://127.0.0.1:8000/doutes", id="ubm-1", title="Œuvre 1",
             types="film", who="Bob", action="guest-work")
        assert lire(p_m)["recommendedBy"] == "Bob"
        post("/undo-save")
    assert lire(p_m) == avant_m and lire(p_r)["recommendedBy"] == "Alice"


def _renommer(corpus: Path, p_r: Path, nouveau: str):
    from review_guests import apply_guest_action

    ep_path = corpus / "episodes" / SOURCE / f"{GUID}.json"
    ep_path.write_text(json.dumps({"guid": GUID, "guests": ["Alice"]}), encoding="utf-8")
    return ep_path, apply_guest_action(
        SOURCE, ep_path, GUID, "rename", "Alice", nouveau,
        load_groups=lambda _s: ({"hosts": []}, {}, {GUID: [lire(p_r)]}),
        reco_path=lambda _s, _rid: p_r, invalidate_cache=lambda _s: None)


def test_renommer_un_invite_requalifie_la_mention(corpus, sync):
    p_m, p_r = poser(corpus)
    with acquire_server_lock():
        _, (_flash, kind) = _renommer(corpus, p_r, "Alicia")
    assert kind == "success"
    assert lire(p_m)["recommendedBy"] == "Alicia" == lire(p_r)["recommendedBy"]


def test_renommer_un_invite_refuse_une_mention_illisible_avant_d_ecrire(corpus, sync):
    p_m, p_r = poser(corpus)
    _casser(p_m)
    with acquire_server_lock():
        ep_path, (_flash, kind) = _renommer(corpus, p_r, "Alicia")
    assert kind == "error" and lire(ep_path)["guests"] == ["Alice"]
    assert lire(p_r)["recommendedBy"] == "Alice"


# ===== apply_verdicts : le verrou avant le premier fichier (constat 3) =====
def test_verdicts_sans_verrou_un_unsure_en_tete_ne_s_ecrit_pas(corpus, tmp_path, sync):
    couples = [poser(corpus, n, status="draft") for n in (1, 2)]
    avant = [p.read_text(encoding="utf-8") for couple in couples for p in couple]
    with pytest.raises(rq.VerrouAbsent):
        _verdicts(tmp_path, {"ubm-1": _entree("unsure"), "ubm-2": _entree("citation")},
                  use_lock=False)
    assert [p.read_text(encoding="utf-8") for couple in couples for p in couple] == avant


# ===== publier_episode : tout se contrôle avant d'écrire (constat 5) =====
def test_publier_une_valeur_invalide_de_la_reco_arrete_tout(corpus, sync):
    p_m, _ = poser(corpus, reco_extra={"kind": "film"})
    poser(corpus, 2, mention=False)
    with acquire_pipeline_lock():
        plan = pe.preparer(SOURCE, GUID, apply=True)
    assert plan.refused and "kind invalide" in plan.errors[0]
    assert lire(p_m)["kind"] == "reco"
    assert not (corpus / "mentions" / SOURCE / "ubm-2.json").exists()


def test_publier_une_reco_introuvable_arrete_tout(corpus, sync, monkeypatch):
    poser(corpus, reco_extra={"guestWork": True})
    monkeypatch.setattr(pe, "_chemins_recos", lambda *_a: {})
    plan = pe.preparer(SOURCE, GUID)
    assert plan.refused and plan.errors == ["ubm-1 : fichier de la reco introuvable"]


# ===== poser_leur_oeuvre : compter ce qui est écrit (constat 7) =====
def test_leur_oeuvre_compte_ce_que_la_commande_a_ecrit(corpus, sync, monkeypatch, caplog):
    poser(corpus, 1, mention_extra={"guestWork": True})  # la reco seule à changer
    p_m2, _ = poser(corpus, 2)
    ecrire = rq.requalifier_mention

    def _panne(mention_id, *a, **kw):
        if mention_id == "ubm-2":
            raise OSError("disque plein")
        return ecrire(mention_id, *a, **kw)

    monkeypatch.setattr(rq, "requalifier_mention", _panne)
    with acquire_pipeline_lock():
        rapport = plo.executer((POSE,), apply=True)
    assert (rapport["mentions"], rapport["recos"]) == (0, 1)
    assert rapport["refus"] == ["ubm-2 : ecriture interrompue (disque plein)"]
    assert "mention ubm-1" not in caplog.text and "guestWork" not in lire(p_m2)


def test_leur_oeuvre_sans_verrou_refuse_avant_d_ecrire(corpus, sync):
    p_m, _ = poser(corpus)
    with pytest.raises(rq.VerrouAbsent):
        plo.executer((POSE,), apply=True)
    assert "guestWork" not in lire(p_m)


def test_le_controle_de_la_relecture_ignore_un_identifiant_hors_format(corpus, sync):
    import review_requalif
    assert review_requalif.refus(SOURCE, ["UBM_1"]) is None
