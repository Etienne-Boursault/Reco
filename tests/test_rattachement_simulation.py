"""Le rattachement de 2b, quatrième revue : la relecture fait tourner la
finalisation à blanc, la finalisation note ses valeurs avant d'écrire, et
n'écrit que ce qu'une carte de l'épisode fait changer.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
"""
# ruff: noqa: F811 (la fixture `depot` vient du fichier d'aides)
from __future__ import annotations

import subprocess

import pytest

import publier_episode as pe
import rattachement_etat
import rattachement_relecture as rr
from depot_oeuvres import DepotJson
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    GUID,
    SOURCE,
    carte,
    commiter,
    depot,
    ecrire,
    fiche,
    finaliser,
    lire,
    mention,
)
from test_review_rattachement import poster


def itemid(depot, n: int) -> str:
    return lire(depot / "mentions" / SOURCE / f"ubm-{n}.json")["itemId"]


# ===== la finalisation à blanc ===================================================

def test_une_carte_qui_suit_une_oeuvre_neuve_de_meme_cle_le_montre(depot):
    fiche(depot, "aaaa0001", titre="Dune", createur=None)
    commiter(depot)
    carte(depot, "ubm-1", titre="Dune", createur=None, types=("livre",))  # traitée d'abord, sans type commun
    carte(depot, "ubm-2", titre="Dune", createur=None, types=("livre",))  # le livre aussi : elle la suit
    p = rr.proposer(SOURCE, lire(depot / "recos" / SOURCE / "2.json"))
    assert (p.action, p.depuis, p.retenue) == ("nouvelle-voisine", "ubm-1", None)
    plan = finaliser()
    assert not plan.refused and itemid(depot, 1) == itemid(depot, 2) != "aaaa0001"


def test_une_carte_ecartee_marquee_nouvelle_n_entraine_pas_une_carte_validee(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-1", status="discarded", rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-2")
    assert rr.proposer(SOURCE, lire(depot / "recos" / SOURCE / "2.json")).retenue.id == "aaaa0001"
    plan = finaliser()
    assert not plan.refused and itemid(depot, 2) == "aaaa0001" != itemid(depot, 1)


def test_la_relecture_dit_le_choix_nouvelle_et_la_proposition_refusee(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})), SOURCE)
    assert "Nouvelle œuvre, comme tu l’as choisi ; proposée : « Mr. Nobody »" in bloc
    assert "Rattachée à" not in bloc


def test_une_carte_invalide_le_dit_au_lieu_de_proposer(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9")
    ecrire(p, {k: v for k, v in lire(p).items() if k != "sourceId"})
    assert "Rattachement indisponible : reco : champ requis manquant" in render_rattachement(lire(p), SOURCE)


def test_les_cartes_de_tous_les_episodes_ne_se_lisent_qu_une_fois_par_requete(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    lectures: list[int] = []
    vraie = DepotJson.cartes_par_episode
    monkeypatch.setattr(DepotJson, "cartes_par_episode", lambda s, src: lectures.append(1) or vraie(s, src))
    with rr.une_requete():
        rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
        rr.proposer(SOURCE, lire(carte(depot, "ubm-8", guid="g-autre")))
    assert len(lectures) == 1


def test_une_reference_rangee_se_lit_sans_lancer_git(depot, monkeypatch):
    racine = depot.parent.parent
    fiche(depot, "aaaa0001")
    commiter(depot)
    subprocess.run(["git", "-C", str(racine), "pack-refs", "--all"], check=True, capture_output=True)
    vraie = subprocess.run(["git", "-C", str(racine), "rev-parse", "HEAD"], check=True, capture_output=True,
                           text=True).stdout.strip()
    monkeypatch.setattr(rr.registre_oeuvres, "_git", lambda *a: pytest.fail("git lancé"))
    assert rattachement_etat._tete(racine) == vraie


# ===== ce que la finalisation écrit ==============================================

def test_un_type_qui_manque_n_en_fait_pas_retitrer_les_cartes_des_autres_episodes(depot):
    p_f = fiche(depot, "aaaa0001", titre="Dune", createur=None, types=("livre", "film"))
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte(depot, "ubm-1", titre="Dune (le film)", createur=None, guid="g1", types=("livre", "film"))
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Dune", createur=None, types=("livre",))
    assert not finaliser().refused
    assert lire(p_1)["title"] == "Dune (le film)" and "aliases" not in lire(p_f)
    assert lire(p_9)["types"] == ["livre", "film"]


def test_une_fiche_aux_espaces_de_bord_ne_se_reecrit_pas(depot):
    p_f = fiche(depot, "aaaa0001", titre="Dune ", createur=None)
    commiter(depot)
    carte(depot, "ubm-9", titre="Dune ", createur=None)
    plan = finaliser()
    assert not plan.refused and lire(p_f)["title"] == "Dune " and "aliases" not in lire(p_f)


def test_les_valeurs_sont_notees_avant_la_publication(depot, monkeypatch):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mr Nobody")

    def panne(*_a, **_k):
        raise OSError("disque plein")

    vraie = pe.write_json_idempotent
    monkeypatch.setattr(pe, "write_json_idempotent", panne)
    with pytest.raises(OSError):
        finaliser()
    # Rien n'est publié, mais la carte sait déjà ce que sa fiche doit recevoir.
    assert not (depot / "mentions" / SOURCE / "ubm-9.json").exists()
    assert lire(p_9)[rr.CHAMP]["valeurs"] == {"title": "Mr Nobody"}
    monkeypatch.setattr(pe, "write_json_idempotent", vraie)
    assert not finaliser().refused
    assert lire(p_f)["title"] == "Mr Nobody" and rr.CHAMP not in lire(p_9)


def test_une_reprise_suit_ses_valeurs_notees_meme_si_la_fiche_a_change(depot):
    p_f = fiche(depot, "aaaa0001", titre="Autre graphie")
    mention(depot, "ubm-8", "aaaa0001", GUID)
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    note = {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte", "valeurs": {"title": "Mr Nobody"}}
    p_8 = carte(depot, "ubm-8", titre="Mr Nobody", rattachement=note)
    p_9 = carte(depot, "ubm-9", titre="Mister Nobody", rattachement=note)
    assert not finaliser().refused
    assert lire(p_f)["title"] == lire(p_8)["title"] == lire(p_9)["title"] == "Mr Nobody"


def test_un_refus_apres_ecriture_emporte_les_signalements(depot, monkeypatch):
    perdue = fiche(depot, "aaaa0002")
    fiche(depot, "aaaa0001", titre="Autre film", createur=None)
    commiter(depot)
    perdue.unlink()
    commiter(depot)
    carte(depot, "ubm-8")  # la clé d'une fiche retirée : signalée
    carte(depot, "ubm-9", titre="Autre Film", createur=None)
    vraie = pe.ecrire_oeuvre.ecrire_oeuvre
    monkeypatch.setattr(pe.ecrire_oeuvre, "ecrire_oeuvre",
                        lambda *a, **k: vraie(*a, **k) if k.get("simuler") else (_ for _ in ()).throw(OSError("disque")))
    plan = finaliser()
    assert plan.refused and any(e.startswith("à relire aussi : ") and "aaaa0002" in e for e in plan.errors)


def test_une_carte_a_l_identifiant_invalide_est_une_erreur_et_non_une_panne(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9", id="ubm 9!")
    plan = finaliser()
    assert plan.refused and plan.errors[0].startswith("ubm 9! : ")


def test_un_titre_retenu_qui_ferait_un_double_est_refuse(depot):
    fiche(depot, "aaaa0001", titre="Mr Nobody")
    fiche(depot, "aaaa0002", titre="Mister Nobody")
    commiter(depot)
    carte(depot, "ubm-9", titre="Mister Nobody", rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert plan.errors == [("ubm-9 : l'alignement de la fiche aaaa0001 est refusé : le titre et le créateur "
                            "retenus sont ceux de la fiche aaaa0002 : choisis-la à la relecture, ou retiens la "
                            "valeur de la fiche")]


# ===== « Une autre fiche » =======================================================

def test_un_identifiant_tape_vaut_choix_sauf_autre_case_cochee(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", createur="Autre")
    commiter(depot)
    p = carte(depot, "ubm-9")
    poster(id="ubm-9", choix="aaaa0001", retenue="aaaa0001", autre="aaaa0002")
    assert lire(p)[rr.CHAMP]["oeuvre"] == "aaaa0002"
    poster(id="ubm-9", choix="nouvelle", retenue="aaaa0002", autre="aaaa0002")
    assert lire(p)[rr.CHAMP]["oeuvre"] == rr.NOUVELLE
    poster(id="ubm-9", choix="autre", retenue="nouvelle", autre="")
    assert lire(p)[rr.CHAMP]["oeuvre"] == rr.NOUVELLE
    with pytest.raises(ValueError, match="choisis une fiche"):
        rr.poser_choix(SOURCE, lire(p), "")


# ===== les cas de bord ===========================================================

def test_une_reprise_deja_faite_s_efface_sans_rien_ecrire(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    commiter(depot)
    note = {"oeuvre": "aaaa0001", "titre": "carte", "createur": "carte", "valeurs": {"title": "Mr. Nobody"}}
    p_9 = carte(depot, "ubm-9", rattachement=note)
    plan = finaliser()
    assert not plan.refused and not any("alignées" in s for s in plan.signalements) and rr.CHAMP not in lire(p_9)


def test_une_carte_sans_episode_n_est_d_aucun_episode(depot):
    carte(depot, "ubm-9")
    carte(depot, "ubm-8", guid="")
    assert [c["id"] for c in rr.depot().cartes_par_episode(SOURCE)[GUID]] == ["ubm-9"]
    assert pe._episode_lues("source-absente", GUID) == []


def test_une_reference_introuvable_se_demande_a_git(tmp_path, monkeypatch):
    git = tmp_path / ".git"
    git.mkdir()
    (git / "HEAD").write_text("ref: refs/heads/rien\n", encoding="utf-8")
    (git / "packed-refs").write_text("abc refs/heads/autre\n", encoding="utf-8")
    monkeypatch.setattr(rr.registre_oeuvres, "_git", lambda *a: b"tete\n")
    assert rattachement_etat._tete(tmp_path) == "tete"
