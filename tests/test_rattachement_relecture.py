"""Le rattachement vu et choisi à la relecture (PR-MC-outils-2, 2b, O2-3 et O2-4) :
`tools/rattachement_relecture.py` et la finalisation qui suit le choix
(`publier_episode.py`), avec `RECO_RATTACHEMENT=1` et `RECO_REGISTRE_IDS=1`.

Tout vit dans un dépôt Git temporaire : le registre se calcule sur son historique.
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

import publication
import publier_episode as pe
import rattachement_etat
import rattachement_relecture as rr
from ecrire_oeuvre import Liste
from requalifier_mention import ABSENT
from review_lock import acquire_pipeline_lock

SOURCE = "demo-source"
GUID = "g-neuf"


@pytest.fixture
def depot(tmp_path, monkeypatch):
    import common

    racine = tmp_path / "depot"
    content = racine / "src" / "content"
    for sub in ("recos", "items", "mentions"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "ITEMS_DIR", content / "items")
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    for commande in (("init", "-q"), ("config", "user.email", "t@t"), ("config", "user.name", "t")):
        subprocess.run(["git", "-C", str(racine), *commande], check=True, capture_output=True)
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    monkeypatch.setenv(rr.VARIABLE, "1")
    monkeypatch.setattr(publication, "PAR_GIT", False)  # la publication de la V2 : la garde PUB27 A ne joue pas
    rattachement_etat._ETAT.clear()
    rattachement_etat._DERIVE.clear()
    return content


def fusionner(content: Path, perdante: str, gardee: str) -> None:
    """Deux fiches commitées, puis la première fusionnée dans la seconde (sa redirection)."""
    p = fiche(content, perdante)
    fiche(content, gardee)
    commiter(content)
    p.unlink()
    (content / "redirections-oeuvres.json").write_text(json.dumps({
        f"/{SOURCE}/oeuvre/{perdante}": f"/{SOURCE}/oeuvre/{gardee}"}), encoding="utf-8")
    commiter(content)


def commiter(content: Path) -> None:
    racine = content.parent.parent
    subprocess.run(["git", "-C", str(racine), "add", "-A"], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(racine), "commit", "-q", "-m", "état"], check=True, capture_output=True)


def ecrire(p: Path, doc: dict) -> Path:
    p.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return p


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def fiche(content: Path, iid: str, titre: str = "Mr. Nobody", createur: str | None = "Jaco Van Dormael",
          types=("film",)) -> Path:
    doc = {"id": iid, "schemaVersion": 1, "title": titre, "types": list(types)}
    if createur:
        doc["creator"] = createur
    return ecrire(content / "items" / SOURCE / f"{iid}.json", doc)


def mention(content: Path, rid: str, iid: str, guid: str = "g1", status: str = "validated") -> None:
    ecrire(content / "mentions" / SOURCE / f"{rid}.json", {
        "id": rid, "itemId": iid, "kind": "reco", "status": status, "schemaVersion": 1,
        "sourceRef": {"sourceId": SOURCE, "episodeGuid": guid}})


def carte(content: Path, rid: str, titre: str = "Mr. Nobody", createur: str | None = "Jaco Van Dormael",
          types=("film",), guid: str = GUID, **plus) -> Path:
    doc = {"id": rid, "sourceId": SOURCE, "episodeGuid": guid, "title": titre, "types": list(types),
           "kind": "reco", "status": "validated", **plus}
    if createur:
        doc["creator"] = createur
    return ecrire(content / "recos" / SOURCE / f"{rid.split('-')[-1]}.json", doc)


# ===== proposer ================================================================

def test_actif_ne_vaut_que_pour_1_et_exige_le_registre(depot, monkeypatch):
    assert rr.actif({rr.VARIABLE: "1"}) and not rr.actif({})
    monkeypatch.delenv("RECO_REGISTRE_IDS")
    with pytest.raises(ValueError, match="exige RECO_REGISTRE_IDS=1"):
        rr.proposer(SOURCE, {"id": "ubm-9", "title": "X", "types": ["film"]})


def test_la_proposition_donne_la_fiche_ses_episodes_publies_et_l_ecart_de_graphie(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    mention(depot, "ubm-2", "aaaa0001", "g2")
    mention(depot, "ubm-3", "aaaa0001", "g3", status="discarded")
    commiter(depot)
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9", titre="Mr Nobody")))
    assert p.action == "rattacher" and p.retenue == p.fiche
    assert (p.fiche.id, p.fiche.titre, p.fiche.createur, p.fiche.episodes) == ("aaaa0001", "Mr. Nobody", "Jaco Van Dormael", 2)
    assert p.ecarts == {"title": ("Mr Nobody", "Mr. Nobody")} and p.candidats == ()


def test_sans_fiche_une_oeuvre_nouvelle_et_les_fiches_de_meme_titre_replie(depot):
    fiche(depot, "aaaa0001", createur="Quelqu'un d'autre")
    commiter(depot)
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    assert p.action == "emettre" and p.fiche is None and p.ecarts == {}
    assert [f.id for f in p.candidats] == ["aaaa0001"]


def test_un_cas_ambigu_donne_ses_fiches_possibles(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002")
    commiter(depot)
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    assert p.action == "ambigu" and p.fiche is None
    assert [f.id for f in p.candidats] == ["aaaa0001", "aaaa0002"]


def test_une_carte_publiee_n_a_pas_de_proposition(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001")
    commiter(depot)
    assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))) is None


def test_le_registre_n_est_recalcule_que_si_le_commit_ou_les_fiches_changent(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    monkeypatch.setattr(rattachement_etat, "RECENT_NS", 0)  # les fiches viennent d'être écrites
    calculs: list[int] = []
    vrai = rattachement_etat.registre_courant
    monkeypatch.setattr(rattachement_etat, "registre_courant", lambda *a, **k: calculs.append(1) or vrai(*a, **k))
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    rr.proposer(SOURCE, lire(carte(depot, "ubm-8")))
    assert len(calculs) == 1
    fiche(depot, "aaaa0002", titre="Autre", createur=None)
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    assert len(calculs) == 2


# ===== le choix de l'éditeur =====================================================

def test_poser_un_choix_le_controle(depot):
    fiche(depot, "aaaa0001")
    reco = {"id": "ubm-9"}
    assert rr.poser_choix(SOURCE, reco, "aaaa0001", "fiche")[rr.CHAMP] == {
        "oeuvre": "aaaa0001", "titre": "fiche", "createur": "carte", "pour": ["", ""]}
    assert rr.poser_choix(SOURCE, reco, rr.NOUVELLE)[rr.CHAMP]["oeuvre"] == rr.NOUVELLE
    with pytest.raises(ValueError, match="la fiche bbbb0001 n'existe pas"):
        rr.poser_choix(SOURCE, reco, "bbbb0001")
    with pytest.raises(ValueError, match="« carte » ou « fiche »"):
        rr.poser_choix(SOURCE, reco, rr.NOUVELLE, "autre")
    assert rr.CHAMP not in rr.poser_choix(SOURCE, reco, rr.PROPOSITION)  # retour à la proposition


def test_un_choix_illisible_n_en_est_pas_un():
    assert rr.choix_de({}) is None and rr.choix_de({rr.CHAMP: "aaaa0001"}) is None
    assert rr.choix_de({rr.CHAMP: {"oeuvre": "aaaa0001", "titre": "?"}}) == {
        "oeuvre": "aaaa0001", "titre": "carte", "createur": "carte"}


def test_le_resolveur_d_une_carte_passe_son_choix_au_registre():
    appels: list[dict] = []
    resolver = lambda c, cr, t, **kw: appels.append(kw) or "neuf0001"
    assert rr.resolveur_de({}, resolver) is resolver
    rr.resolveur_de({rr.CHAMP: {"oeuvre": rr.NOUVELLE}}, resolver)("k", None, ())
    rr.resolveur_de({rr.CHAMP: {"oeuvre": "aaaa0001"}}, resolver)("k", None, ())
    assert appels == [{"choix": rr.NOUVELLE}, {"choix": "aaaa0001"}]


def test_les_valeurs_retenues_et_l_union_des_types():
    f = {"title": "Mr. Nobody", "creator": "Jaco Van Dormael", "types": ["film"]}
    reco = {"id": "ubm-9", "title": "Mister Nobody", "creator": "J. Van Dormael", "types": ["serie"]}
    assert rr.champs_de_fiche(f, [reco]) == ({"title": "Mister Nobody", "creator": "J. Van Dormael",
                                              "types": Liste(("film", "serie"))}, [])
    choix = {rr.CHAMP: {"oeuvre": "x", "titre": "fiche", "createur": "fiche"}}
    attendu = {"title": "Mr. Nobody", "creator": "Jaco Van Dormael", "types": Liste(("film", "serie"))}
    assert rr.champs_de_fiche(f, [{**reco, **choix}]) == (attendu, [])
    # Rien qui diffère : rien à écrire ; une reprise réécrit ce que l'écriture notée écrivait.
    assert rr.champs_de_fiche(f, [{**f, "id": "ubm-9"}]) == ({}, [])
    reprise = rr.noter_reprise({**f, "id": "ubm-9"}, "x", {"title": "Mr. Nobody"})
    assert rr.champs_de_fiche(f, [reprise]) == ({"title": "Mr. Nobody"}, [])
    ancienne = {**reprise, rr.CHAMP: {k: v for k, v in reprise[rr.CHAMP].items() if k != "champs"}}
    assert rr.champs_de_fiche(f, [ancienne]) == (  # une note sans ses champs : tout
        {"title": "Mr. Nobody", "creator": "Jaco Van Dormael", "types": Liste(("film",))}, [])
    # Une fiche sans créateur n'en reçoit aucun, sauf d'un écart retenu.
    assert rr.champs_de_fiche({"title": "X"}, [{"id": "ubm-9", "title": "X"}]) == ({}, [])
    assert rr.champs_de_fiche({"title": "X"}, [{"id": "ubm-9", "title": "X", "types": ["film"]}])[0] == {
        "types": Liste(("film",))}
    assert rr.champs_de_fiche(f, [{**reco, **choix, "creator": "Autre"}, {**reco, "id": "ubm-8", "creator": "Autre"}])[1] == [
        "plusieurs cartes retiennent un créateur différent, « Jaco Van Dormael » (ubm-9), « Autre » (ubm-8)",
        "plusieurs cartes retiennent un titre différent, « Mr. Nobody » (ubm-9), « Mister Nobody » (ubm-8)"]
    choix_absent = {rr.CHAMP: {"oeuvre": "x", "titre": "carte", "createur": "fiche"}}
    assert rr.champs_de_fiche({"title": "X", "types": ["film"]},
                              [{"id": "ubm-9", "title": "X", "creator": "C", **choix_absent}])[0]["creator"] is ABSENT


def test_une_carte_sans_createur_un_autre_nom_ou_des_espaces_ne_font_pas_d_ecart():
    f = {"title": "Mr. Nobody", "creator": "Jaco Van Dormael", "aliases": ["Mister Nobody"], "types": ["film", "serie"]}
    assert rr.ecarts({"title": "Mister Nobody"}, f) == {}
    # Normalisé : la casse et les accents ne font pas d'un autre nom un nouveau titre.
    assert rr.ecarts({"title": "MISTER NOBODY"}, f) == {}
    assert rr.ecarts({"title": " Mr. Nobody ", "creator": "  "}, f) == {}
    assert rr.ecarts({"title": "Mr. Nobody", "creator": "Jaco Van Dormael "}, f) == {}
    assert rr.ecarts({"title": "Mr Nobody"}, f) == {"title": ("Mr Nobody", "Mr. Nobody")}


# ===== la finalisation ===========================================================

def finaliser():
    with acquire_pipeline_lock():
        return pe.preparer(SOURCE, GUID, apply=True)


def test_sans_le_registre_la_finalisation_refuse(depot, monkeypatch):
    monkeypatch.delenv("RECO_REGISTRE_IDS")
    carte(depot, "ubm-9")
    assert finaliser().errors == ["RECO_RATTACHEMENT=1 exige RECO_REGISTRE_IDS=1 : le rattachement vient du registre"]


def test_nouvelle_oeuvre_cree_une_fiche_malgre_la_cle_commune(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1 and plan.items_created != ["aaaa0001"]
    assert lire(depot / "mentions" / SOURCE / "ubm-9.json")["itemId"] == plan.items_created[0]


def test_une_autre_fiche_choisie_recoit_la_carte_et_l_ecart_retenu(depot):
    p_f = fiche(depot, "aaaa0001", titre="L'Horizon des événements", types=("livre",))
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte(depot, "ubm-1", titre="L'Horizon des événements", guid="g1", types=("livre",))
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Horizon des événements", types=("film",), rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert not plan.refused and plan.items_reused == ["aaaa0001"] and plan.items_created == []
    assert "ubm-9 : la fiche aaaa0001 et 2 carte(s) alignées (O2-3)" in plan.signalements[-1]
    f = lire(p_f)
    # Par défaut, la valeur de la carte (DV-03 B) ; l'ancienne graphie reste un autre nom.
    assert f["title"] == lire(p_1)["title"] == lire(p_9)["title"] == "Horizon des événements"
    assert f["aliases"] == ["L'Horizon des événements"]
    # Les types s'unissent partout ; chaque copie garde son ordre (la commande ne réordonne jamais).
    assert f["types"] == ["livre", "film"] == lire(p_1)["types"] and lire(p_9)["types"] == ["film", "livre"]


def test_le_titre_de_la_fiche_retenu_va_sur_la_carte(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mister Nobody",
                rattachement={"oeuvre": "aaaa0001", "titre": "fiche", "createur": "carte"})
    finaliser()
    assert lire(p_f)["title"] == lire(p_9)["title"] == "Mr. Nobody"
    assert lire(p_f)["aliases"] == ["Mister Nobody"]


def test_un_cas_ambigu_attend_un_choix_puis_le_suit(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002")
    commiter(depot)
    p_9 = carte(depot, "ubm-9")
    assert "la relecture choisit" in finaliser().errors[0]
    ecrire(p_9, {**lire(p_9), "rattachement": {"oeuvre": "aaaa0002"}})
    plan = finaliser()
    assert not plan.refused and plan.items_reused == ["aaaa0002"]


def test_une_fiche_choisie_disparue_depuis_refuse_la_carte(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0007"})
    assert "aaaa0007, n'existe plus" in finaliser().errors[0]


def test_un_alignement_qui_echoue_apres_l_ecriture_est_garde_puis_repris(depot, monkeypatch):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mr Nobody")
    vrai = pe.ecrire_oeuvre.ecrire_oeuvre
    def panne(*a, **k):
        if not k.get("simuler"):
            raise OSError("disque")
        return vrai(*a, **k)

    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre", panne)
    plan = finaliser()
    # Les mentions sont écrites ; l'épisode est refusé, pour que la chaîne le reprenne, et le choix reste noté.
    assert plan.refused and "la prochaine finalisation la reprendra" in plan.errors[-1]
    assert (depot / "mentions" / SOURCE / "ubm-9.json").exists()
    assert lire(p_9)[rr.CHAMP] == {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte", "choisi": False,
                                   "valeurs": {"title": "Mr Nobody"}, "avant": {"title": "Mr Nobody"},
                                   "champs": ["title"]}
    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre", vrai)
    plan = finaliser()
    assert not plan.refused and lire(p_f)["title"] == "Mr Nobody" and rr.CHAMP not in lire(p_9)


def test_un_ecart_refuse_au_controle_n_ecrit_rien(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", titre="Mr Nobody")
    monkeypatch.setattr(pe.ecrire_oeuvre, "_controler", lambda c, v: (_ for _ in ()).throw(ValueError("refus")))
    plan = finaliser()
    assert plan.errors == ["ubm-9 : l'alignement de la fiche aaaa0001 est refusé : refus"]
    assert not (depot / "mentions" / SOURCE / "ubm-9.json").exists()


def test_un_choix_perime_sur_une_carte_publiee_s_efface_sans_bloquer(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p_9 = carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0002"})
    plan = finaliser()
    assert not plan.refused and "périmé" in plan.signalements[-1] and rr.CHAMP not in lire(p_9)


def test_une_carte_publiee_dont_la_cle_est_devenue_ambigue_ne_bloque_pas(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    carte(depot, "ubm-9")
    assert not finaliser().refused


def test_nouvelle_emporte_les_autres_cartes_de_meme_cle(depot):
    fiche(depot, "zzzz0009", titre="Sans rapport", createur=None)
    commiter(depot)
    carte(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-8")
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 1
    assert {lire(depot / "mentions" / SOURCE / f"ubm-{n}.json")["itemId"] for n in (8, 9)} == set(plan.items_created)
    assert rr.CHAMP not in lire(depot / "recos" / SOURCE / "9.json")


def test_deux_cartes_qui_retiennent_deux_titres_refusent_l_episode(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", titre="Mr Nobody")
    carte(depot, "ubm-9", titre="Mister Nobody", rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert plan.errors == [("ubm-8, ubm-9 : fiche aaaa0001 : plusieurs cartes retiennent un titre différent, "
                            "« Mr Nobody » (ubm-8), « Mister Nobody » (ubm-9) : retiens la même valeur "
                            "sur chacune à la relecture, au besoin en corrigeant l'une d'elles")]


def test_le_registre_refuse_un_choix_sans_lui_ou_une_fiche_retiree(depot, monkeypatch):
    from domain.registre_oeuvres import resolveur

    resoudre, _ = resolveur({}, environ={})
    with pytest.raises(ValueError, match="exige RECO_REGISTRE_IDS=1"):
        resoudre("k", None, (), choix="aaaa0001")


def test_poser_un_choix_sur_une_carte_publiee_est_refuse(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001")
    with pytest.raises(ValueError, match="déjà publiée"):
        rr.poser_choix(SOURCE, {"id": "ubm-9"}, "aaaa0001")


def test_une_fiche_absente_n_est_pas_proposee(depot):
    assert rr._fiches(SOURCE, ["inconnu0"]) == {}


def test_la_tete_se_lit_detachee_rangee_ou_par_git(depot, tmp_path):
    racine = depot.parent.parent
    fiche(depot, "aaaa0001")
    commiter(depot)
    git = lambda *a: subprocess.run(["git", "-C", str(racine), *a], check=True, capture_output=True, text=True).stdout.strip()
    vraie = git("rev-parse", "HEAD")
    assert rattachement_etat._tete(racine) == vraie
    git("pack-refs", "--all")  # la branche n'a plus de fichier : git répond
    assert rattachement_etat._tete(racine) == vraie
    git("checkout", "-q", "--detach")  # HEAD porte le commit lui-même
    assert rattachement_etat._tete(racine) == vraie
    git("worktree", "add", "-q", "--detach", str(tmp_path / "copie"))  # `.git` est un fichier
    assert rattachement_etat._tete(tmp_path / "copie") == vraie
