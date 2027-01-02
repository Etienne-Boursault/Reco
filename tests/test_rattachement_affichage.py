"""Le rattachement de 2b, ce que la relecture montre : l'encadré et son formulaire, les
encadrés des autres cartes et des grappes, l'effet d'une correction sur la fiche, la
file /doutes, et la garde PUB27 A.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py` ;
les aides partagées par les fichiers du rattachement, de `_rattachement_aides.py`.
Ces tests étaient rangés par tour de revue (`test_rattachement_revue5.py` à `revue18.py`) ;
ils le sont par comportement depuis M3, le ménage de PR-MC-outils-2 (constat B1,
2026-11-14), sans une ligne changée.
"""
# ruff: noqa: F811 (la fixture `depot` vient de `test_rattachement_relecture.py`)
from __future__ import annotations

import json
import types
import urllib.parse

import pytest

import common
import publication
import publier_episode as pe
import rattachement_relecture as rr
import review_doubts
from _rattachement_aides import _json
from review_edit_form import _render_impact_oeuvre
from review_lock import acquire_server_lock
from review_rattachement import render_rattachement
from review_render_cluster import _dedup_cluster_card
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    fiche,
    finaliser,
    lire,
    mention,
)
from test_review_rattachement import _Requete, flash

# ===== l'encadré ======================================================================

def test_une_carte_renommee_par_une_autre_carte_le_dit(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-1")
    carte(depot, "ubm-2", titre="MR. NOBODY")
    bloc = render_rattachement(lire(p), SOURCE)
    assert "la finalisation lui donnera le titre « MR. NOBODY »" in bloc


def test_l_entete_dit_la_fiche_du_plan(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", titre="Autre", createur=None)
    commiter(depot)
    p = carte(depot, "ubm-9")
    vraie = pe.preparer

    def preparer(*a, **kw):
        plan = vraie(*a, **kw)
        plan.cartes["ubm-9"].fiche = "aaaa0002"
        return plan

    monkeypatch.setattr(pe, "preparer", preparer)
    bloc = render_rattachement(lire(p), SOURCE)
    assert "Rattachée à « Autre » — aaaa0002" in bloc and 'name="retenue" value="aaaa0002"' in bloc


def test_une_fiche_d_un_autre_type_n_est_pas_dite_absente(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur="Herbert", types=("livre",))
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", titre="Dune", createur="Herbert")), SOURCE)
    assert "aucune fiche ne porte ce titre et ce créateur avec un type commun" in bloc


def test_les_libelles_de_champ_portent_leurs_accents(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    p = carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte",
                                            "valeurs": {"creator": "Jaco"}})
    bloc = render_rattachement(lire(p), SOURCE)
    assert "créateur « Jaco »" in bloc and "createur «" not in bloc


def test_une_carte_ecartee_ne_montre_pas_d_ecart(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", titre="MR. NOBODY", status="discarded")), SOURCE)
    assert "Rattachée à" in bloc and 'name="titre"' not in bloc


def test_les_episodes_publies_se_comptent_sur_le_statut_de_la_carte(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    mention(depot, "ubm-2", "aaaa0001", "g2")
    carte(depot, "ubm-1", guid="g1", status="discarded")  # écartée depuis, sa mention dit encore validée
    carte(depot, "ubm-2", guid="g2")
    commiter(depot)
    assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))).fiche.episodes == 1


def test_le_formulaire_de_rattachement_marque_son_identifiant(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    assert 'name="id" value="ubm-9" data-rattachement>' in render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)


# ===== les encadrés des autres cartes et des grappes ==================================

def test_chaque_enregistrement_renvoie_les_encadres_des_autres_cartes(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8")
    carte(depot, "ubm-9")
    corps = urllib.parse.urlencode({"id": "ubm-8", "choix": rr.NOUVELLE, "retenue": "aaaa0001"}).encode("utf-8")
    r = _Requete("/rattachement", corps)
    r.headers["Accept"] = "application/json"
    with acquire_server_lock():
        r.do_POST()
    reponse = json.loads(r.wfile.getvalue().decode("utf-8").split("\r\n\r\n")[-1])
    assert list(reponse["rattachements"]) == ["ubm-9"]
    assert "la même que la carte ubm-8" in reponse["rattachements"]["ubm-9"]


def test_les_cartes_en_grappe_montrent_leur_rattachement(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    membres = [lire(carte(depot, "ubm-8")), lire(carte(depot, "ubm-9"))]
    grappe = types.SimpleNamespace(members=membres, canonical_id="ubm-8", similarity=0.9, avg_timecode_delta=3)
    html = _dedup_cluster_card(grappe, {"guid": GUID}, SOURCE)
    assert html.count('action="/rattachement"') == 2 and 'data-rattachement-de="ubm-9"' in html
    assert html.index("</form>") < html.index('action="/rattachement"')  # jamais un formulaire dans un autre


def test_chaque_encadre_d_une_grappe_dit_sa_carte(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-7", "aaaa0001", GUID)  # publiée : pas d'encadré, pas de titre
    commiter(depot)
    membres = [lire(carte(depot, "ubm-8")), lire(carte(depot, "ubm-9", titre="Mr Nobody")), lire(carte(depot, "ubm-7"))]
    grappe = types.SimpleNamespace(members=membres, canonical_id="ubm-8", similarity=0.9, avg_timecode_delta=3)
    html = _dedup_cluster_card(grappe, {"guid": GUID}, SOURCE)
    assert "Rattachement de « Mr. Nobody » (ubm-8)" in html and "Rattachement de « Mr Nobody » (ubm-9)" in html
    assert "(ubm-7) :" not in html


# ===== « Corriger » annonce l'effet sur la fiche ======================================

def test_le_formulaire_d_une_carte_publiee_ecartee_n_annonce_l_ecriture_que_si_elle_est_validee(depot, monkeypatch):
    monkeypatch.setenv("RECO_OEUVRE_RELECTURE", "1")
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    assert "ne touche pas sa fiche, sauf si tu la valides" in _render_impact_oeuvre(
        lire(carte(depot, "ubm-9", status="discarded")), decision=True)
    assert "s’écrit sur sa fiche" in _render_impact_oeuvre(lire(carte(depot, "ubm-9")))


def test_le_formulaire_annonce_l_effet_d_une_decision(depot, monkeypatch):
    monkeypatch.setenv("RECO_OEUVRE_RELECTURE", "1")
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    ecartee = _render_impact_oeuvre(lire(carte(depot, "ubm-9", status="discarded")), decision=True)
    assert "sauf si tu la valides dans le même envoi" in ecartee and "s’écrit alors sur sa fiche" in ecartee
    assert "sauf si tu l’écartes dans le même envoi" in _render_impact_oeuvre(lire(carte(depot, "ubm-9")), decision=True)


# ===== la file /doutes ================================================================

def depuis_doutes(json_: bool, **champs) -> _Requete:
    r = _Requete("/rattachement", urllib.parse.urlencode(champs).encode("utf-8"))
    r.headers["Referer"] = "http://127.0.0.1:8000/doutes"
    r.headers["Accept"] = "application/json" if json_ else ""
    with acquire_server_lock():
        r.do_POST()
    return r


def test_la_file_des_doutes_montre_le_rattachement(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    r = lire(carte(depot, "ubm-9", status="draft"))
    bloc = review_doubts._signalement_card("lowconf", {"guid": GUID}, r, [], SOURCE, [], None)
    assert 'data-rattachement-de="ubm-9"' in bloc and "Rattachée à « Mr. Nobody »" in bloc


def test_sur_les_doutes_l_encadre_revient_sans_carte_de_la_page_episode(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", status="draft", agentReview={"flags": ["titre-douteux"]})
    r = depuis_doutes(True, id="ubm-9", choix=rr.NOUVELLE, retenue="aaaa0001")
    reponse = json.loads(r.wfile.getvalue().decode("utf-8").split("\r\n\r\n")[-1])
    assert reponse["card_html"] == "" and list(reponse["rattachements"]) == ["ubm-9"]
    assert "Nouvelle œuvre, comme tu l’as choisi" in reponse["rattachements"]["ubm-9"]


def test_une_carte_introuvable_depuis_les_doutes_y_revient(depot):
    r = depuis_doutes(False, id="ubm-404", choix=rr.NOUVELLE)
    assert flash(r).startswith("/doutes") and "Carte introuvable" in flash(r)


def test_les_doutes_ne_recoivent_que_les_encadres_de_leurs_cartes(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", status="draft")
    carte(depot, "ubm-9", status="draft", agentReview={"flags": ["titre-douteux"]})
    r = depuis_doutes(True, id="ubm-9", choix=rr.NOUVELLE, retenue="aaaa0001")
    reponse = json.loads(r.wfile.getvalue().decode("utf-8").split("\r\n\r\n")[-1])
    assert list(reponse["rattachements"]) == ["ubm-9"]


def test_une_decision_sur_les_doutes_ne_renvoie_que_leurs_encadres(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-7", status="draft", agentReview={"flags": ["titre-douteux"]})
    carte(depot, "ubm-8", status="draft")
    carte(depot, "ubm-9", status="draft", agentReview={"flags": ["titre-douteux"]})
    r = _Requete("/save", urllib.parse.urlencode({"id": "ubm-9", "action": "validate"}).encode("utf-8"))
    r.headers["Referer"] = "http://127.0.0.1:8000/doutes"
    r.headers["Accept"] = "application/json"
    with acquire_server_lock():
        r.do_POST()
    assert list(_json(r).get("rattachements", {})) == ["ubm-7"]


# ===== PUB27 A ========================================================================

def test_la_ligne_de_commande_refuse_un_outil_hors_episode(depot, monkeypatch):
    monkeypatch.setattr(pe.publication, "PAR_GIT", True)
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9")
    assert pe.main(["--source", SOURCE, "--guid", GUID, "--apply"]) == 2
    assert not (depot / "mentions" / SOURCE / "ubm-9.json").exists()


def test_la_finalisation_refuse_un_outil_hors_episode_tant_que_git_publie(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9")
    monkeypatch.setattr(publication, "PAR_GIT", True)
    assert not pe.preparer(SOURCE, GUID).refused  # le plan seul n'écrit rien
    plan = finaliser()
    assert plan.errors == [("RECO_RATTACHEMENT=1 réécrit les cartes d'autres épisodes, que la publication par Git "
                            "refuserait : à laisser coupée jusqu'à la publication de la V2 (PUB27 A) ; aucun épisode "
                            "ne se finalisera tant qu'elle vaut 1")]
    assert not (depot / "mentions" / SOURCE / "ubm-9.json").exists()


def test_la_garde_lit_aussi_le_fichier_d_environnement_des_outils(tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text("RECO_OEUVRE_RELECTURE=1\n", encoding="utf-8")
    monkeypatch.setattr(common, "ENV_OUTILS", env)  # C9 du plan 2c-2 : le fichier se lit dans `common`
    with pytest.raises(publication.HorsPerimetre, match="RECO_OEUVRE_RELECTURE=1"):
        publication.exiger_perimetre()
    monkeypatch.setattr(publication, "PAR_GIT", False)
    publication.exiger_perimetre()


def test_le_refus_pub27_dit_que_rien_ne_se_reprendra():
    with pytest.raises(publication.HorsPerimetre, match="aucun épisode ne se finalisera tant qu'elle vaut 1"):
        publication.exiger_perimetre({"RECO_RATTACHEMENT": "1"})
