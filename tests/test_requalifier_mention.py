"""Tests de `tools/requalifier_mention.py` — la commande de requalification (PR-MC-sync).

`02` § 8 de la documentation de la V2 : la mention est propriétaire de `kind`,
`guestWork`, `recommendedBy` et `status`, la reco en est le miroir. La commande
écrit la mention, puis la reco ; une panne entre les deux se rejoue. Le « test
des écrivains », en fin de fichier, inventorie tout ce qui écrit ces champs,
dans l'esprit du test de R-ID-8 (`test_registre_oeuvres.py`).

Tout vit dans `tmp_path` : `common.MENTIONS_DIR` et `common.RECOS_DIR` y sont redirigés.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

import requalifier_mention as rq
import review_telemetrie
from review_lock import acquire_pipeline_lock, acquire_server_lock, role_tenu

SOURCE = "demo-source"
TOOLS = Path(__file__).resolve().parent.parent / "tools"


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common

    content = tmp_path / "content"
    for sub in ("mentions", "recos"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    return content


@pytest.fixture
def evenements(monkeypatch):
    notes: list[dict] = []

    def _noter(source_id, reco_id, action, avant, apres, **kw):
        notes.append({"source": source_id, "id": reco_id, "action": action,
                      "avant": avant, "apres": apres, **kw})
        return True

    monkeypatch.setattr(review_telemetrie, "enregistrer_evenement", _noter)
    return notes


def poser(content: Path, rid: str = "ubm-1", *, reco_extra=None, mention_extra=None,
          mention: bool = True, reco: bool = True) -> tuple[Path, Path]:
    """Une mention `<id>.json` et sa reco, dont le fichier ne porte PAS l'id (comme le corpus)."""
    p_m = content / "mentions" / SOURCE / f"{rid}.json"
    p_r = content / "recos" / SOURCE / f"{rid.split('-')[-1]}.json"
    if mention:
        p_m.write_text(json.dumps({
            "id": rid, "itemId": "abc", "kind": "reco", "status": "validated",
            "recommendedBy": "Alice", "schemaVersion": 1,
            "sourceRef": {"sourceId": SOURCE, "episodeGuid": "g1"}, **(mention_extra or {})}),
            encoding="utf-8")
    if reco:
        p_r.write_text(json.dumps({
            "id": rid, "title": "Mortel", "sourceId": SOURCE, "episodeGuid": "g1",
            "kind": "reco", "status": "validated", "recommendedBy": "Alice",
            **(reco_extra or {})}), encoding="utf-8")
    return p_m, p_r


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def citation(doc: dict) -> dict:
    return {c: doc[c] for c in rq.CHAMPS if c in doc}


def requalifier(p_r: Path, action: str, recommended: str = "Bob", rid: str = "ubm-1", **kw):
    return rq.requalifier_mention(rid, rq.champs_de_decision(action, recommended),
                                  source_id=SOURCE, auteur="humain", chemin_reco=p_r,
                                  action=action, **kw)


# ===== la variable ===========================================================
def test_la_variable_est_desactivee_par_defaut():
    assert not rq.actif({})
    assert not rq.actif({rq.VARIABLE: "0"})
    assert rq.actif({rq.VARIABLE: "1"})


def test_la_variable_est_lue_a_chaque_appel(monkeypatch):
    assert not rq.actif()
    monkeypatch.setenv(rq.VARIABLE, "1")
    assert rq.actif()


# ===== les règles viennent de review_actions.py ===============================
def test_chaque_decision_ne_rend_que_les_champs_quelle_touche():
    A = rq.ABSENT
    assert rq.champs_de_decision("guest-work", "Bob") == {
        "kind": "reco", "guestWork": True, "recommendedBy": "Bob", "status": "validated"}
    assert rq.champs_de_decision("validate", "") == {
        "kind": "reco", "guestWork": A, "recommendedBy": A, "status": "validated"}
    assert rq.champs_de_decision("citation", "Bob") == {
        "kind": "citation", "guestWork": A, "recommendedBy": "Bob", "status": "validated"}
    # `discard` garde `kind` et `guestWork` (`review_actions.py`).
    assert rq.champs_de_decision("discard", "Bob") == {"status": "discarded"}


def test_une_decision_inconnue_est_refusee():
    with pytest.raises(ValueError, match="inconnue"):
        rq.champs_de_decision("unsure", "")


def test_le_calcul_a_blanc_ne_journalise_rien(caplog):
    import common
    caplog.set_level("INFO", logger=common.log.name)
    rq.champs_de_decision("validate", "Bob")
    assert caplog.records == [] and not common.log.disabled


# ===== PR-MC-sync : la séquence guest-work → validate → citation ================
def test_la_sequence_guest_work_validate_citation_sur_une_mention_existante(corpus, evenements):
    p_m, p_r = poser(corpus)
    attendus = [("guest-work", {"kind": "reco", "guestWork": True}),
                ("validate", {"kind": "reco"}),
                ("citation", {"kind": "citation"})]
    with acquire_pipeline_lock():
        for action, attendu in attendus:
            res = requalifier(p_r, action)
            m, r = lire(p_m), lire(p_r)
            assert citation(m) == citation(r) == {**attendu, "recommendedBy": "Bob",
                                                  "status": "validated"}, action
            assert res.mention_ecrite and res.reco_ecrite
    # Le reste des deux fichiers ne bouge pas.
    assert lire(p_r)["title"] == "Mortel" and lire(p_m)["itemId"] == "abc"
    assert [e["action"] for e in evenements] == ["guest-work", "validate", "citation"]


def test_ecarter_garde_kind_et_guest_work_des_deux_cotes(corpus):
    p_m, p_r = poser(corpus, mention_extra={"kind": "citation", "guestWork": True},
                     reco_extra={"kind": "citation", "guestWork": True})
    with acquire_pipeline_lock():
        res = requalifier(p_r, "discard", "")
    assert res.champs == ("status",)
    for doc in (lire(p_m), lire(p_r)):
        assert doc["status"] == "discarded" and doc["kind"] == "citation"
        assert doc["guestWork"] is True and doc["recommendedBy"] == "Alice"


def test_rejouer_ne_change_plus_rien(corpus, evenements):
    _, p_r = poser(corpus)
    with acquire_pipeline_lock():
        requalifier(p_r, "guest-work")
        res = requalifier(p_r, "guest-work")
    assert not res.mention_ecrite and not res.reco_ecrite
    assert len(evenements) == 1


def test_une_panne_entre_les_deux_ecritures_se_voit_puis_se_rejoue(corpus, monkeypatch,
                                                                    evenements):
    p_m, p_r = poser(corpus)
    ecrire = rq._ecrire

    def _panne(chemin, doc):
        if chemin == p_r:
            raise OSError("disque plein")
        return ecrire(chemin, doc)

    monkeypatch.setattr(rq, "_ecrire", _panne)
    with acquire_pipeline_lock(), pytest.raises(OSError):
        requalifier(p_r, "citation")
    # La mention est passée, la reco non : « miroir = propriétaire » échoue.
    assert lire(p_m)["kind"] == "citation" and lire(p_r)["kind"] == "reco"
    assert rq.ecarts_de_citation(lire(p_m), lire(p_r)) == {"kind": "reco", "recommendedBy": "Alice"}

    monkeypatch.setattr(rq, "_ecrire", ecrire)
    with acquire_pipeline_lock():
        res = requalifier(p_r, "citation")
    assert not res.mention_ecrite and res.reco_ecrite
    assert citation(lire(p_m)) == citation(lire(p_r))
    # Un seul événement, celui du rejeu, sur la reco qui a changé.
    assert [(e["avant"]["kind"], e["apres"]["kind"]) for e in evenements] == [("reco", "citation")]


def test_sans_mention_la_reco_seule_change(corpus):
    _, p_r = poser(corpus, mention=False)
    with acquire_pipeline_lock():
        res = requalifier(p_r, "guest-work")
    assert res.mention_absente and res.reco_ecrite and lire(p_r)["guestWork"] is True
    assert not (corpus / "mentions" / SOURCE / "ubm-1.json").exists()


def test_sans_reco_la_mention_seule_change(corpus, evenements):
    p_m, _ = poser(corpus, reco=False)
    with acquire_pipeline_lock():
        res = rq.requalifier_mention("ubm-1", {"guestWork": True}, source_id=SOURCE,
                                     auteur="lot", chemin_reco=None)
    assert res.reco_absente and lire(p_m)["guestWork"] is True
    assert evenements[0]["actor_kind"] == "system" and evenements[0]["action"] == "requalify"
    assert evenements[0]["apres"] == {**citation(lire(p_m)), "episodeGuid": "g1"}


def test_une_reco_preparee_par_l_appelant_est_ecrite_avec_ses_autres_champs(corpus):
    p_m, p_r = poser(corpus)
    preparee = {**lire(p_r), "agentReview": {"reviewedByHuman": True}}
    with acquire_pipeline_lock():
        assert rq.ecrire_decision(p_r, preparee, "citation", "Bob", source_id=SOURCE,
                                  auteur="humain")
    assert lire(p_r)["agentReview"] == {"reviewedByHuman": True}
    assert citation(lire(p_m)) == citation(lire(p_r))


# ===== garde-fous ============================================================
def test_sans_verrou_la_commande_refuse_avant_toute_ecriture(corpus):
    p_m, p_r = poser(corpus)
    avant = (p_m.read_text(encoding="utf-8"), p_r.read_text(encoding="utf-8"))
    with pytest.raises(rq.VerrouAbsent):
        requalifier(p_r, "citation")
    assert (p_m.read_text(encoding="utf-8"), p_r.read_text(encoding="utf-8")) == avant


def test_le_verrou_de_la_relecture_suffit(corpus):
    _, p_r = poser(corpus)
    with acquire_server_lock():
        assert role_tenu() == "server"
        assert requalifier(p_r, "citation").reco_ecrite
    assert role_tenu() is None


def test_force_passe_mais_se_signale(corpus, caplog):
    _, p_r = poser(corpus)
    with acquire_pipeline_lock(force=True):
        assert role_tenu() == "force"
        requalifier(p_r, "citation")
    assert "--force" in caplog.text


@pytest.mark.parametrize("champs, motif", [
    ({"title": "x"}, "hors de la citation"),
    ({"guestWork": False, "kind": "film"}, "kind invalide"),
    ({"status": rq.ABSENT}, "status invalide"),
    ({"guestWork": "oui"}, "vrai ou est absent"),
    ({"recommendedBy": 3}, "recommendedBy invalide"),
])
def test_des_champs_invalides_sont_refuses(corpus, champs, motif):
    _, p_r = poser(corpus)
    with acquire_pipeline_lock(), pytest.raises(ValueError, match=motif):
        rq.requalifier_mention("ubm-1", champs, source_id=SOURCE, auteur="lot", chemin_reco=p_r)


def test_guest_work_faux_et_recommended_by_vide_retirent_la_cle(corpus):
    p_m, p_r = poser(corpus, mention_extra={"guestWork": True}, reco_extra={"guestWork": True})
    with acquire_pipeline_lock():
        rq.requalifier_mention("ubm-1", {"guestWork": False, "recommendedBy": " "},
                               source_id=SOURCE, auteur="lot", chemin_reco=p_r)
    for doc in (lire(p_m), lire(p_r)):
        assert "guestWork" not in doc and "recommendedBy" not in doc


def test_identifiants_auteur_et_fichiers_sont_controles(corpus):
    _, p_r = poser(corpus)
    autre = corpus / "recos" / SOURCE / "autre.json"
    autre.write_text(json.dumps({"id": "ubm-2"}), encoding="utf-8")
    with acquire_pipeline_lock():
        with pytest.raises(ValueError, match="auteur inconnu"):
            rq.requalifier_mention("ubm-1", {}, source_id=SOURCE, auteur="robot", chemin_reco=p_r)
        with pytest.raises(ValueError, match="mention_id invalide"):
            rq.requalifier_mention("../x", {}, source_id=SOURCE, auteur="lot", chemin_reco=p_r)
        with pytest.raises(ValueError, match="lue à la place"):
            rq.requalifier_mention("ubm-1", {}, source_id=SOURCE, auteur="lot", chemin_reco=autre)
        with pytest.raises(ValueError, match="demande son chemin"):
            rq.requalifier_mention("ubm-1", {}, source_id=SOURCE, auteur="lot",
                                   chemin_reco=None, reco={"id": "ubm-1"})
        with pytest.raises(LookupError):
            rq.requalifier_mention("ubm-9", {}, source_id=SOURCE, auteur="lot", chemin_reco=None)


# ===== les écarts vus par publier_episode =====================================
def test_les_ecarts_suivent_les_valeurs_par_defaut_du_verificateur():
    mention = {"kind": "reco", "status": "validated", "recommendedBy": "Alice"}
    assert rq.ecarts_de_citation(mention, {"status": "validated", "recommendedBy": "Alice",
                                           "guestWork": False}) == {}
    assert rq.ecarts_de_citation(mention, {"status": "validated", "guestWork": True}) == {
        "guestWork": True, "recommendedBy": rq.ABSENT}
    assert repr(rq.ABSENT) == "ABSENT"
    # La télémétrie ne voit que la citation, et l'épisode quand il est connu.
    assert rq._vue({"kind": "reco", "title": "x"}) == {"kind": "reco"}


# ===== l'annulation ==========================================================
def test_retablir_ne_touche_que_la_citation_de_la_mention(corpus):
    """L'instantané peut dater : une fusion a pu repointer `itemId` entre-temps
    (R-ID-5). « ↩ Annuler » ne remet que les quatre champs de la citation."""
    p_m, p_r = poser(corpus, mention_extra={"guestWork": True})
    instantane = rq.instantane_mention(SOURCE, "ubm-1")
    assert instantane == {"source": SOURCE, "id": "ubm-1", "citation": {
        "kind": "reco", "guestWork": True, "recommendedBy": "Alice", "status": "validated"}}
    with acquire_pipeline_lock():
        requalifier(p_r, "citation")
        fusionnee = {**lire(p_m), "itemId": "survivant"}
        p_m.write_text(json.dumps(fusionnee), encoding="utf-8")
        assert rq.retablir_mention(instantane)
    m = lire(p_m)
    assert m["itemId"] == "survivant"
    assert citation(m) == instantane["citation"]


def test_retablir_remet_l_absence_mais_ne_retire_jamais_kind_ni_status(corpus):
    p_m, _ = poser(corpus, mention_extra={"kind": "citation"})
    with acquire_pipeline_lock():
        assert rq.retablir_mention({"source": SOURCE, "id": "ubm-1", "citation": {}})
    m = lire(p_m)
    assert (m["kind"], m["status"]) == ("citation", "validated") and "recommendedBy" not in m


def test_retablir_une_mention_disparue_ou_illisible(corpus):
    p_m, _ = poser(corpus)
    assert rq.instantane_mention(SOURCE, "ubm-2") is None
    with acquire_pipeline_lock():
        assert rq.retablir_mention({"source": SOURCE, "id": "ubm-2", "citation": {}}) is False
        with pytest.raises(ValueError, match="illisible"):
            rq.retablir_mention({"source": SOURCE, "id": "ubm-1", "citation": None})
        p_m.write_text("{pas du json", encoding="utf-8")
        with pytest.raises(ValueError, match="illisible"):
            rq.retablir_mention({"source": SOURCE, "id": "ubm-1", "citation": {}})


def test_une_mention_qui_porte_un_autre_identifiant_est_refusee(corpus):
    p_m, p_r = poser(corpus)
    p_m.write_text(json.dumps({**lire(p_m), "id": "ubm-2"}), encoding="utf-8")
    with acquire_pipeline_lock(), pytest.raises(ValueError, match="autre identifiant"):
        requalifier(p_r, "citation")


def test_force_sans_verrou_tenu_ne_couvre_aucune_requalification(corpus, monkeypatch):
    """`--force` qui n'obtient pas le verrou de la chaîne : aucun rôle, refus (`02` § 8)."""
    import review_lock
    _, p_r = poser(corpus)
    monkeypatch.setattr(review_lock, "_try_acquire", lambda *_a, **_kw: None)
    with acquire_pipeline_lock(force=True):
        assert role_tenu() is None
        with pytest.raises(rq.VerrouAbsent):
            requalifier(p_r, "citation")


def test_un_formulaire_ne_passe_par_la_commande_que_si_la_citation_change(corpus):
    p_m, p_r = poser(corpus)
    avant = p_m.read_text(encoding="utf-8")
    with acquire_pipeline_lock():
        assert rq.ecrire_reco(p_r, {**lire(p_r), "title": "Mortel (série)"},
                              source_id=SOURCE, auteur="humain")
        assert p_m.read_text(encoding="utf-8") == avant
        assert rq.ecrire_reco(p_r, {**lire(p_r), "recommendedBy": "Bob"},
                              source_id=SOURCE, auteur="humain")
    assert lire(p_m)["recommendedBy"] == "Bob" == lire(p_r)["recommendedBy"]


# ===== le test des écrivains =================================================

#: Tout fichier de `tools/` qui écrit `kind`, `guestWork`, `recommendedBy` ou
#: `status` d'un document, et pourquoi il le peut. Un nouvel écrivain échoue ici
#: tant qu'il n'est pas classé.
ECRIVAINS = {
    "review_actions.py": "les règles des décisions, que la commande applique (champs_de_decision)",
    "poser_leur_oeuvre.py": "appelant : passe par la commande avec la variable",
    "review_edit.py": "« Corriger » : écrit par review_requalif.ecrire_correction",
    "review_guests.py": "renommage d'un invité : écrit par review_requalif.ecrire_correction",
    "extract_recos.py": "crée une reco neuve, en brouillon : pas encore de mention",
    "fusion_candidates.py": "fond les candidates d'un passage avant l'écriture du brouillon : une reco l'emporte",
    "repository/serialization/mention_codec.py": "sérialisation d'une mention",
    "repository/serialization/item_codec.py": "sérialisation d'une œuvre (champ hérité)",
    "manage_reports.py": "statut d'un signalement de visiteur, pas d'une citation",
    "liens_avant_relecture.py": "copie de travail dans un dossier temporaire",
}
#: Correctifs datés qui écrivent ces champs sans la commande : avec la variable
#: active, leur `--apply` refuse de tourner (`refuser_ecriture`).
REFUSENT = {
    "aligner_bref.py": "guestWork des recos de Bref",
    "attribuer_mentions_sans_reco.py": "mentions sans reco",
    "fix_floodcast_recos.py": "recos d'un épisode",
    "fix_reco_anomalies.py": "recommendedBy de recos",
}
_CHAMP = r"""["'](?:kind|guestWork|recommendedBy|status)["']"""
_ECRITURE = re.compile(rf"\[\s*{_CHAMP}\s*\]\s*=(?!=)|\.pop\(\s*{_CHAMP}|\bdel\s+[\w.]+\[\s*{_CHAMP}"
                       rf"|\.setdefault\(\s*{_CHAMP}")


def _sources_python() -> list[tuple[str, str]]:
    return [(p.relative_to(TOOLS).as_posix(), p.read_text(encoding="utf-8"))
            for p in sorted(TOOLS.rglob("*.py")) if "cache" not in p.relative_to(TOOLS).parts[:1]]


def test_chaque_ecrivain_des_champs_de_citation_est_classe():
    trouves = {nom for nom, texte in _sources_python() if _ECRITURE.search(texte)}
    assert trouves == set(ECRIVAINS) | set(REFUSENT)


@pytest.mark.parametrize("nom", sorted(REFUSENT))
def test_les_correctifs_dates_refusent_d_ecrire_avec_la_variable(nom):
    assert f'requalifier_mention.refuser_ecriture("{nom}")' in (TOOLS / nom).read_text(
        encoding="utf-8")


def test_les_decisions_ne_s_appliquent_que_chez_les_appelants_de_la_commande():
    """`apply_review_action` mute une reco en mémoire : chaque fichier qui
    l'appelle doit écrire par la commande quand la variable est active."""
    appel = re.compile(r"\b(?:apply_review_action|_apply_save_action)\(")
    appelants = {nom for nom, texte in _sources_python()
                 if any(appel.search(l) and not l.lstrip().startswith(("def ", "#"))
                        for l in texte.splitlines())}
    assert appelants == {"review_routes.py", "review_routes_edit.py", "apply_verdicts.py", "requalifier_mention.py"}


@pytest.mark.parametrize("nom, attendu", [
    ("review_routes.py", "_requalif.ecrire_decision("),
    ("review_routes_edit.py", "_requalif.decider("),
    ("review_requalif.py", "rq.ecrire_decision("),
    ("review_requalif.py", "rq.ecrire_reco("),
    ("review_edit.py", "ecrire_correction("),
    ("review_guests.py", "review_requalif.ecrire_correction("),
    ("apply_verdicts.py", "requalifier_mention.ecrire_decision("),
    ("poser_leur_oeuvre.py", "requalifier_mention.requalifier_mention("),
    ("publier_episode.py", "requalifier_mention.requalifier_mention("),
    ("review_undo.py", "requalifier_mention.retablir_mention("),
])
def test_les_appelants_passent_par_la_commande(nom, attendu):
    assert attendu in (TOOLS / nom).read_text(encoding="utf-8")


def test_refuser_ecriture_ne_refuse_qu_avec_la_variable(monkeypatch, caplog):
    assert rq.refuser_ecriture("outil.py") is False
    monkeypatch.setenv(rq.VARIABLE, "1")
    assert rq.refuser_ecriture("outil.py") is True
    assert "outil.py : écriture refusée" in caplog.text


@pytest.mark.parametrize("nom", sorted(REFUSENT))
def test_un_correctif_date_refuse_son_apply_avec_la_variable(nom, corpus, monkeypatch, caplog):
    import importlib
    module = importlib.import_module(nom.removesuffix(".py"))
    monkeypatch.setenv(rq.VARIABLE, "1")
    avant = sorted(p.name for p in corpus.rglob("*"))
    assert module.main(["--apply"]) == 2
    assert f"{nom} : écriture refusée" in caplog.text
    assert sorted(p.name for p in corpus.rglob("*")) == avant
