"""Le rattachement de 2b, seconde et troisième revues : l'alignement de la fiche
rattachée et de ses cartes à la finalisation, la carte qui suit une voisine
« nouvelle », le choix de titre remis à « carte » quand la fiche change,
« ↩ Annuler », et le calcul unique par requête.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
"""
# ruff: noqa: F811 (la fixture `depot` vient du fichier d'aides)
from __future__ import annotations

import os
import urllib.parse

import publier_episode as pe
import rattachement_etat
import rattachement_relecture as rr
import review_undo
from depot_oeuvres import DepotJson
from domain import registre_oeuvres
from review_lock import acquire_server_lock
from review_rattachement import RattachementRoutesMixin, render_rattachement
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
from test_review_rattachement import _Requete, poster


def test_un_autre_nom_ou_une_carte_sans_createur_prennent_la_valeur_de_la_fiche(depot):
    p_f = fiche(depot, "aaaa0001")
    ecrire(p_f, {**lire(p_f), "aliases": ["Mister Nobody"]})
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="mister nobody", createur=None, rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert not plan.refused
    # La fiche ne change pas de titre ; la carte, miroir, prend son titre et son créateur.
    assert lire(p_f)["title"] == lire(p_9)["title"] == "Mr. Nobody"
    assert lire(p_9)["creator"] == "Jaco Van Dormael"


def test_des_espaces_de_bord_ne_font_ni_ecart_ni_refus(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", createur="Jaco Van Dormael ")
    plan = finaliser()
    assert not plan.refused and lire(p_f)["creator"] == lire(p_9)["creator"] == "Jaco Van Dormael"


def test_une_ecriture_partielle_refuse_l_episode_puis_se_rejoue_jusqu_aux_cartes_laissees(depot, monkeypatch):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte(depot, "ubm-1", guid="g1")
    commiter(depot)
    choix = {"oeuvre": "aaaa0001", "titre": "carte", "createur": "fiche"}
    p_9 = carte(depot, "ubm-9", titre="Mr Nobody", rattachement=choix)
    vraie = DepotJson.ecrire_carte

    def panne(self, chemin, doc):
        if chemin.name == "1.json":
            raise OSError("disque plein")
        return vraie(self, chemin, doc)

    monkeypatch.setattr(DepotJson, "ecrire_carte", panne)
    plan = finaliser()
    # Refusé : la chaîne ne marque pas l'épisode finalisé et le reprend au passage suivant.
    assert plan.refused and "la prochaine finalisation la reprendra" in plan.errors[-1]
    # Notées avant d'écrire : les valeurs que le passage suivant réécrira.
    assert lire(p_9)[rr.CHAMP] == {**choix, "valeurs": {"title": "Mr Nobody"}, "avant": {"title": "Mr Nobody"},
                                   "champs": ["title"]}
    # La fiche est écrite, la carte de l'autre épisode non.
    assert lire(p_f)["title"] == "Mr Nobody" and lire(p_1)["title"] == "Mr. Nobody"
    monkeypatch.setattr(DepotJson, "ecrire_carte", vraie)
    plan = finaliser()
    assert not plan.refused and lire(p_1)["title"] == lire(p_9)["title"] == "Mr Nobody"
    assert rr.CHAMP not in lire(p_9)


def test_une_carte_ecartee_n_aligne_pas_la_fiche(depot):
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="mr nobody", status="discarded", rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert not plan.refused and plan.items_reused == ["aaaa0001"]
    assert lire(p_f)["title"] == "Mr. Nobody" and lire(p_9)["title"] == "mr nobody" and rr.CHAMP not in lire(p_9)


def test_l_alignement_ne_touche_pas_les_cartes_ecartees_des_autres_episodes(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1", status="discarded")
    p_1 = carte(depot, "ubm-1", titre="Une autre oeuvre", createur="Autre", guid="g1", status="discarded")
    commiter(depot)
    carte(depot, "ubm-9", titre="Mr Nobody")
    assert not finaliser().refused
    assert lire(p_f)["aliases"] == ["Mr. Nobody"] and lire(p_1)["title"] == "Une autre oeuvre"


def test_sans_rien_a_changer_dans_l_episode_les_autres_cartes_restent(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-1", "aaaa0001", "g1")
    p_1 = carte(depot, "ubm-1", titre="mr nobody", guid="g1")
    commiter(depot)
    carte(depot, "ubm-9")
    plan = finaliser()
    assert not plan.refused and not any("alignées" in s for s in plan.signalements)
    assert "aliases" not in lire(p_f) and lire(p_1)["title"] == "mr nobody"


def test_une_fiche_absente_ou_refusee_arrete_tout_avant_d_ecrire(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0009", GUID)
    commiter(depot)
    carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0009", "valeurs": {"title": "Mr. Nobody"}})
    carte(depot, "ubm-8", titre="Une œuvre neuve")
    plan = finaliser()
    assert plan.errors == [("ubm-9 : l'alignement de la fiche aaaa0009 est refusé : "
                            "fiche aaaa0009 absente : rien n'a été écrit ; alignement repris d'une finalisation "
                            "interrompue : la relecture permet de l'abandonner")]
    assert not (depot / "mentions" / SOURCE / "ubm-8.json").exists()


def test_nouvelle_ou_une_carte_ecartee_sur_une_carte_publiee_ne_l_alignent_pas(depot):
    p_f = fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001", GUID)
    mention(depot, "ubm-8", "aaaa0001", GUID, status="discarded")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mister Nobody", rattachement={"oeuvre": rr.NOUVELLE})
    p_8 = carte(depot, "ubm-8", titre="Autre", status="discarded", rattachement={"oeuvre": "aaaa0001"})
    plan = finaliser()
    assert not plan.refused and lire(p_f)["title"] == "Mr. Nobody"
    assert any("ubm-9 : le choix de rattachement nouvelle est périmé" in s for s in plan.signalements)
    assert rr.CHAMP not in lire(p_9) and rr.CHAMP not in lire(p_8)


def test_sans_le_verrou_rien_n_est_ecrit(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-9")
    carte(depot, "ubm-8", titre="Une œuvre neuve", rattachement={"oeuvre": rr.NOUVELLE})
    plan = pe.preparer(SOURCE, GUID, apply=True)
    assert plan.errors and "Finalisation avec le rattachement refusée" in plan.errors[0]
    assert not list((depot / "mentions" / SOURCE).glob("*.json"))
    assert rr.CHAMP in lire(depot / "recos" / SOURCE / "8.json")


def test_nouvelle_sur_une_cle_retiree_reste_signalee(depot):
    perdue = fiche(depot, "aaaa0002")
    commiter(depot)
    perdue.unlink()
    fiche(depot, "zzzz0009", titre="Sans rapport", createur=None)
    commiter(depot)
    carte(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})
    plan = finaliser()
    assert not plan.refused and any("une fiche retirée (aaaa0002) portait cette clé" in s for s in plan.signalements)


def test_l_alignement_suit_le_contenu_meme_si_seuls_ses_chemins_sont_rediriges(depot, monkeypatch, tmp_path):
    import common

    # La finalisation lit les fiches et les mentions sous CONTENT_DIR : l'alignement aussi.
    for nom in ("ITEMS_DIR", "MENTIONS_DIR"):
        monkeypatch.setattr(common, nom, tmp_path / "ailleurs")
    p_f = fiche(depot, "aaaa0001")
    commiter(depot)
    p_9 = carte(depot, "ubm-9", titre="Mr Nobody")
    assert not finaliser().refused and lire(p_f)["title"] == lire(p_9)["title"] == "Mr Nobody"
    assert not (tmp_path / "ailleurs").exists()


# ===== la relecture ==============================================================

def test_une_carte_suit_sa_voisine_marquee_nouvelle(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    carte(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE})
    carte(depot, "ubm-7", titre="Autre chose", rattachement={"oeuvre": rr.NOUVELLE})
    p = rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    # Le registre propose la fiche ; la finalisation suivra la voisine, et c'est ce qui se montre.
    assert (p.action, p.fiche.id, p.depuis, p.retenue, p.ecarts) == ("nouvelle-voisine", "aaaa0001", "ubm-8", None, {})
    bloc = render_rattachement(lire(depot / "recos" / SOURCE / "9.json"), SOURCE)
    assert "Nouvelle œuvre, la même que la carte ubm-8" in bloc and 'value="nouvelle" checked' not in bloc
    # La relecture et la finalisation s'accordent : les deux cartes vont à la même fiche neuve.
    plan = finaliser()
    assert not plan.refused and len(plan.items_created) == 2
    fiches = {n: lire(depot / "mentions" / SOURCE / f"ubm-{n}.json")["itemId"] for n in (7, 8, 9)}
    assert fiches[8] == fiches[9] != "aaaa0001" and fiches[7] not in (fiches[8], "aaaa0001")


def test_une_voisine_publiee_ne_compte_pas(depot):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-8", "aaaa0001", GUID)
    commiter(depot)
    carte(depot, "ubm-8", rattachement={"oeuvre": rr.NOUVELLE})
    assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))).action == "rattacher"


def test_une_carte_publiee_n_a_rien_a_montrer_meme_sans_registre(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001")
    monkeypatch.delenv("RECO_REGISTRE_IDS")
    assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))) is None


def test_une_fiche_choisie_disparue_est_dite_a_la_relecture(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": "aaaa0007"})), SOURCE)
    assert ("La finalisation refuserait cette carte : la fiche choisie à la relecture, aaaa0007, n&#x27;existe "
            "plus ; change le rattachement ou la valeur retenue") in bloc


def test_changer_de_fiche_remet_le_titre_retenu_a_carte(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", createur="Autre")
    commiter(depot)
    p = carte(depot, "ubm-9", titre="Mr Nobody")
    poster(id="ubm-9", choix="aaaa0002", retenue="aaaa0001", titre="fiche", createur="fiche")
    assert {k: v for k, v in lire(p)[rr.CHAMP].items() if k != "pour"} == {
        "oeuvre": "aaaa0002", "titre": "carte", "createur": "carte"}
    assert 'name="retenue" value="aaaa0002"' in render_rattachement(lire(p), SOURCE)


def test_une_carte_illisible_n_est_pas_une_panne_du_serveur(depot, monkeypatch):
    import review_rattachement

    carte(depot, "ubm-9")

    def illisible(_chemin):  # la carte devient illisible entre sa recherche et sa lecture
        raise ValueError("JSON tronqué")

    monkeypatch.setattr(review_rattachement, "read_json", illisible)
    r = _Requete("/rattachement", urllib.parse.urlencode({"id": "ubm-9", "choix": "nouvelle"}).encode("utf-8"))
    r.headers["Accept"] = "application/json"
    with acquire_server_lock():
        r.do_POST()
    assert "Rattachement non enregistré" in r.wfile.getvalue().decode("utf-8")


def test_annuler_garde_le_choix_de_rattachement_courant(depot):
    p = carte(depot, "ubm-9", rattachement={"oeuvre": rr.NOUVELLE})
    instantane = {**lire(p), "status": "draft"}
    del instantane[rr.CHAMP]
    assert review_undo._carte_a_ecrire(SOURCE, "ubm-9", p, instantane, None)[rr.CHAMP] == {"oeuvre": rr.NOUVELLE}
    ecrire(p, {k: v for k, v in lire(p).items() if k != rr.CHAMP})
    assert rr.CHAMP not in review_undo._carte_a_ecrire(SOURCE, "ubm-9", p, {**instantane, rr.CHAMP: {"oeuvre": "x"}}, None)
    # Une carte courante illisible : l'instantané suffit, comme avant.
    p.write_text("{tronqué", encoding="utf-8")
    assert review_undo._carte_a_ecrire(SOURCE, "ubm-9", p, instantane, None) == instantane


def test_une_requete_ne_calcule_l_etat_qu_une_fois(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    signatures: list[int] = []
    vraie = rattachement_etat._signature
    monkeypatch.setattr(rattachement_etat, "_signature", lambda s: signatures.append(1) or vraie(s))
    with rr.une_requete():
        rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
        rr.proposer(SOURCE, lire(carte(depot, "ubm-8")))
    assert len(signatures) == 1
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    assert len(signatures) == 2

    class _Base:
        def handle_one_request(self):
            self.memo = rattachement_etat._REQUETE.get()

    class _Requete(RattachementRoutesMixin, _Base):
        pass

    r = _Requete()
    r.handle_one_request()
    assert r.memo == {} and rattachement_etat._REQUETE.get() is None


def test_l_historique_ne_se_relit_qu_a_un_nouveau_commit(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    commiter(depot)
    lectures: list[int] = []
    vraie = registre_oeuvres.deriver
    monkeypatch.setattr(registre_oeuvres, "deriver", lambda *a, **k: lectures.append(1) or vraie(*a, **k))
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    fiche(depot, "aaaa0002", titre="Autre", createur=None)  # une fiche change, pas l'historique
    hors_disque = {"id": "ubm-7", "sourceId": SOURCE, "episodeGuid": GUID, "title": "Autre", "types": ["film"]}
    assert rr.proposer(SOURCE, hors_disque).retenue.id == "aaaa0002"
    assert len(lectures) == 1
    commiter(depot)
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9")))
    assert len(lectures) == 2


def test_une_fiche_recrite_a_l_instant_n_est_pas_prise_pour_inchangee(depot):
    p_f = fiche(depot, "aaaa0001", types=("serie",))
    commiter(depot)
    rr.proposer(SOURCE, lire(carte(depot, "ubm-9", types=("serie",))))
    # Même taille, même date : seule la règle des deux secondes la fait relire.
    stat = p_f.stat()
    ecrire(p_f, {**lire(p_f), "types": ["livre"]})
    os.utime(p_f, ns=(stat.st_atime_ns, stat.st_mtime_ns))
    assert rr.proposer(SOURCE, lire(carte(depot, "ubm-9"))).action == "emettre"
