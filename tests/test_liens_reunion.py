"""La réunion des liens à la finalisation, avec `RECO_LIENS_REGLES` (plan 2c-3, § 6.2 et § 7.2, 2c-3b).

`liens_reunion.reunir` écrit sur chaque fiche des cartes prises de l'épisode
la liste de liens que la construction calcule (`liens_oeuvre.fusion_de_l_oeuvre`),
ou rien, et signale ce qu'elle a fait. Les pannes et les reprises sont dans
`test_liens_reunion_pannes.py`.
"""
from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path
from types import SimpleNamespace

import pytest

import _reunion_corpus as rc
import liens_avant_relecture as lar
import liens_oeuvre as lo
import traiter_nouveaux_episodes as tne
from _reunion_corpus import DZ, GUID, SOURCE, L

A1, A2 = DZ + "album/1", DZ + "album/2"
SP = "https://open.spotify.com/album/x"
OK = SimpleNamespace(refused=False, errors=[], drafts=[], items_created=[], items_reused=[], mentions_created=[],
                     signalements=[])
_PASSES = ("oeuvre", "fiches", "video", "wikidata", "boutique", "plateformes", "jeux", "youtube_music")


@pytest.fixture
def chaine(contenu, role_pipeline, monkeypatch):
    """Le corpus, le rôle de la chaîne, la variable, et l'épisode `yt-1` ; les passes ne font rien."""
    import common
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, contenu / sous)
    rc.ecrire(contenu / "episodes" / SOURCE / f"{GUID}.json", {"sourceId": SOURCE, "guid": GUID, "title": "Un"})
    monkeypatch.setenv(lar.VARIABLE, "1")
    return contenu


def _rien(*_a):
    return SimpleNamespace(servies=[], linked=[], outcomes=[])


def finaliser(inbox=None, publier=OK):
    state = tne.load_state(SOURCE)
    code = tne.finaliser(SOURCE, (inbox if inbox is not None else []).append, state, liens=_rien,
                         publier=lambda *_a, **_k: publier, lock=contextlib.nullcontext,
                         **{p: _rien for p in _PASSES})
    return code, state


def _attendue(item_id="f1"):
    """Ce que la construction réunirait : `fusion_de_l_oeuvre` sur la fiche et les cartes prises, lues du disque."""
    fiche = lo.nettoyer(rc.lire(rc.common.ITEMS_DIR / SOURCE / f"{item_id}.json"))
    mentions = [rc.lire(p) for p in sorted((rc.common.MENTIONS_DIR / SOURCE).glob("*.json"))]
    resumes = [{"id": m["id"], "itemId": m["itemId"], "status": m["status"], **m["sourceRef"]} for m in mentions]
    cartes = {rc.lire(p)["id"]: rc.lire(p) for p in sorted((rc.common.RECOS_DIR / SOURCE).glob("*.json"))}
    prises = lo.cartes_prises(resumes, cartes, item_id)
    chaine = lo.identifiant_de_chaine(fiche.get("externalIds"), [c.get("externalIds") for _, c in prises])
    return lo.fusion_de_l_oeuvre(item_id, lo.liens_lus_de_fiche(fiche), chaine, prises).fusion.liens


def test_c4_avec_la_variable_la_finalisation_reunit_les_liens_sur_la_fiche_neuve(chaine):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    rc.oeuvre("ubm-2", links=[L(A1), L(SP, "Spotify")])
    code, state = finaliser()
    assert code == 0 and state["finalized"] == [GUID]
    assert rc.liens_de() == _attendue() == [{"url": A1, "label": "Deezer"}, {"url": SP, "label": "Spotify"}]


# --- La réunion, appelée seule --------------------------------------------------------------

@pytest.fixture
def reunion(contenu, role_pipeline, monkeypatch):
    monkeypatch.setenv(lar.VARIABLE, "1")
    return contenu


def reunir(*ids, ajoutes=None):
    import liens_reunion
    ids = ids or tuple(rc.lire(p)["id"] for p in sorted((rc.common.RECOS_DIR / SOURCE).glob("*.json")))
    return liens_reunion.reunir(SOURCE, set(ids), regles=True, ajoutes={} if ajoutes is None else ajoutes)


def journal(nom):
    import liens_journaux as lj
    return lj.lire(nom)[0]


def test_c9_sans_la_variable_seule_la_purge_tourne(contenu, git_de_la_reunion, monkeypatch):
    import liens_reunion
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    vus = []
    monkeypatch.setattr(lar, "purger_rejetes",
                        lambda s, ids, regles=False, ajoutes=None: vus.append((regles, ajoutes)) or 3)
    r = liens_reunion.reunir(SOURCE, {"ubm-1"})
    assert r == liens_reunion.Reunion(purges=3) and r.lignes() == [] and vus == [(False, None)]
    assert git_de_la_reunion.appels == [] and rc.liens_de() is None


def test_d28_une_fiche_que_n_atteint_qu_une_carte_ecartee_n_est_pas_lue(reunion):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)], status="discarded")
    avant = rc.octets()
    r = reunir()
    assert r.ok and r.ecrites == [] and rc.octets() == avant


def test_2b_une_carte_rattachee_et_une_fiche_fusionnee_rejoignent_la_fiche_gardee(reunion):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)], title="Un autre titre")  # le choix de 2b : sa mention vise f1
    rc.mention("ubm-0", guid="yt-0")  # une carte d'un autre épisode, venue d'une fiche fusionnée dans f1
    rc.carte("ubm-0", [L(SP, "Spotify")], guid="yt-0")
    r = reunir("ubm-1")
    # À longueur égale, l'identifiant ordonne les cartes : ubm-0 d'abord.
    assert r.ecrites == ["f1"] and rc.liens_de() == [{"url": SP, "label": "Spotify"}, {"url": A1, "label": "Deezer"}]


def test_c7_une_fiche_suivie_n_est_pas_ecrite_mais_calculee_et_signalee(reunion, git_de_la_reunion):
    rc.fiche()
    rc.fiche("f2")
    rc.oeuvre("ubm-1", "f1", links=[L(A1)])
    rc.oeuvre("ubm-2", "f1", links=[L(A2)], rejets=[A1])
    rc.oeuvre("ubm-3", "f2", links=[L(A1)])
    rc.oeuvre("ubm-4", "f2", links=[L(A1, kind="buy")])
    git_de_la_reunion.deja_suivis = {rc.common.ITEMS_DIR / SOURCE / "f1.json", rc.common.ITEMS_DIR / SOURCE / "f2.json"}
    avant = (rc.octets("f1"), rc.octets("f2"))
    r = reunir()
    assert (rc.octets("f1"), rc.octets("f2")) == avant and r.ecrites == []
    assert r.deja_publiees == ["f1"] and [f for f, _ in r.a_trancher] == ["f2"]
    assert r.rejets_autres == [("f1", A1, "ubm-2", "ubm-1")]
    assert len(git_de_la_reunion.appels) == 1 and len(git_de_la_reunion.appels[0]) == 2  # une seule requête
    assert "1 fiche(s) déjà publiée(s) : réunion différée tant que la publication passe par Git." in r.lignes()


def test_c7_une_fiche_suivie_que_la_reunion_ne_changerait_pas_n_est_pas_comptee(reunion, git_de_la_reunion):
    rc.fiche(links=[L(A1)])
    rc.oeuvre("ubm-1", links=[L(A1)])
    git_de_la_reunion.deja_suivis = {rc.common.ITEMS_DIR / SOURCE / "f1.json"}
    assert reunir().deja_publiees == []  # § 14, point 3 : « rien ne change » passe avant


def test_d23_un_suivi_git_illisible_n_empeche_que_l_ecriture(reunion, git_de_la_reunion):
    import publication
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    rc.oeuvre("ubm-2", links=[L(A2)])
    git_de_la_reunion.erreur = publication.ErreurGit("git ls-files → 128 : pas un dépôt")
    avant = rc.octets()
    r = reunir()
    assert r.ok and rc.octets() == avant and r.deja_publiees == []
    assert r.contradictions == [("f1", "deezer.com", "Deezer")]
    assert "Réunion différée : suivi Git illisible (git ls-files → 128 : pas un dépôt)." in r.lignes()
    # Revue 1 de 2c-3b : `--json` nomme la fiche non écrite, et le message n'a pas d'autre ligne pour elle.
    assert r.differees == [("f1", "suivi Git illisible")]
    assert not any("déjà publiée" in l or "non réunie" in l for l in r.lignes())


def test_c7_sans_la_publication_par_git_aucune_requete(reunion, git_de_la_reunion, monkeypatch):
    import publication
    monkeypatch.setattr(publication, "PAR_GIT", False)
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1)])
    assert reunir().ecrites == ["f1"] and git_de_la_reunion.appels == []


def test_d24_un_retrait_de_la_reunion_se_journalise_une_fois_par_oeuvre(reunion, monkeypatch):
    import liens_journaux as lj
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "search/album", region="FR"), L(A1, region="FR")])
    lus = []
    vraie = lj.etat_des_journaux
    monkeypatch.setattr(lj, "etat_des_journaux", lambda: lus.append(1) or vraie())
    with monkeypatch.context() as m:  # la première réunion, un autre jour
        m.setattr(lj, "_horodatage", lambda _maintenant: "2026-01-01T00:00:00.000Z")
        r = reunir()
    assert r.ecrites == ["f1"] and r.retraits == ["f1"] and lus == [1]
    lignes = journal(lj.RETRAITS)
    assert [(l["etape"], l["oeuvre"], l["region"], l["url"], l["le"][:10]) for l in lignes] == [
        ("reunion", "f1", "FR", DZ + "search/album", "2026-01-01")]
    for _ in range(2):  # le lendemain, puis le même jour : la fiche rendue à l'état d'avant, à réunir de nouveau
        rc.fiche(links=[])
        assert reunir().ecrites == ["f1"]
    assert len(journal(lj.RETRAITS)) == 1


def test_r_l2_le_message_compte_les_recherches_retirees_et_non_les_fiches(reunion):
    """Revue 1 de 2c-3b : trois recherches sortent d'une fiche ; le journal a trois lignes, le message en dit trois."""
    import liens_journaux as lj
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "search/a"), L(DZ + "search/b"), L(DZ + "search/c"), L(A1)])
    r = reunir()
    assert len(journal(lj.RETRAITS)) == 3
    assert "R-L2 : 3 recherche(s) retirée(s) de la fiche devant un lien direct : `f1`" in r.lignes()


def test_r_l5_une_adresse_reecrite_est_notee_non_verifiee_avec_l_oeuvre(reunion):
    import liens_journaux as lj
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "fr/album/3", region="FR")])
    r = reunir()
    # N2-1 : sans pareil dans la fiche d'avant, la fiche dit `non-verifie` comme le journal, sans `verifieLe`
    assert rc.liens_de() == [{"url": DZ + "album/3", "label": "Deezer", "region": "FR", "etat": "non-verifie"}]
    assert r.adresses_reecrites == [("f1", DZ + "fr/album/3", DZ + "album/3")]
    [ligne] = journal(lj.ADRESSES)
    assert {k: ligne[k] for k in ("etape", "oeuvre", "avant", "url", "etat", "region")} == {
        "etape": "reunion", "oeuvre": "f1", "avant": DZ + "fr/album/3", "url": DZ + "album/3", "etat": "non-verifie",
        "region": "FR"}
    assert any(l.startswith("R-L5 : 1 adresse(s) réécrite(s) en forme fixe sur la fiche") for l in r.lignes())
    assert reunir().ecrites == [] and len(journal(lj.ADRESSES)) == 1  # rien ne change, rien ne s'écrit


# --- D18 de bout en bout ----------------------------------------------------------------------

def test_d18_la_chaine_gardee_quand_sa_forme_equivalente_est_rejetee_sur_la_meme_carte(reunion):
    rc.fiche(externalIds={"youtubeChannelId": "UCbref"})
    rc.oeuvre("ubm-1", links=[L("https://www.youtube.com/@Bref", "YouTube — chaîne")],
              rejets=["https://www.youtube.com/channel/UCbref"])
    reunir()
    assert rc.liens_de() == [{"url": "https://www.youtube.com/@Bref", "label": "YouTube — chaîne"}]


def test_d18_deezer_album_4_garde_quand_fr_album_4_est_rejete(reunion):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "album/4")], rejets=[DZ + "fr/album/4"])
    reunir()
    assert rc.liens_de() == [{"url": DZ + "album/4", "label": "Deezer"}]


def test_b1_fr_album_4_garde_et_non_reecrit_quand_album_4_est_rejete(reunion):
    import liens_journaux as lj
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "album/4"), L(DZ + "fr/album/4")], rejets=[DZ + "album/4"])
    r = reunir()
    assert rc.liens_de() == [{"url": DZ + "fr/album/4", "label": "Deezer"}] and journal(lj.ADRESSES) == []
    assert r.formes_ecartees == [("f1", DZ + "fr/album/4", "ubm-1")]
    assert any(l.startswith("R-L5 : forme fixe non écrite") and "(rejetée par ubm-1)" in l for l in r.lignes())


def test_d18_le_lien_d_une_autre_carte_sort_et_se_signale_celui_de_la_fiche_sort_sans_signal(reunion):
    rc.fiche(links=[L(A2), L(SP, "Spotify")])
    rc.oeuvre("ubm-1", links=[L(A1)], rejets=[A2, SP])
    rc.oeuvre("ubm-2", links=[L(A2)])
    r = reunir()
    assert rc.liens_de() == [{"url": A1, "label": "Deezer"}]
    assert r.rejets_autres == [("f1", A2, "ubm-1", "ubm-2")]  # SP, que seule la fiche portait : sans signal
    assert any(l.startswith("Rejet qui retire le lien d'une autre carte : `f1`") for l in r.lignes())



def test_c4_la_purge_passe_avant_la_reunion_une_forme_reposee_ne_rejoint_pas_la_fiche(reunion):
    """Sans la purge d'abord, la carte porterait encore la forme reposée, équivalente à son rejet, et D18 la
    garderait sur la fiche comme une forme que l'éditeur a gardée."""
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1), L(DZ + "album/4")], rejets=[DZ + "fr/album/4"])
    reunir(ajoutes={"ubm-1": [DZ + "album/4"]})
    assert rc.liens_de() == [{"url": A1, "label": "Deezer"}]

# --- La suspension et la règle C -----------------------------------------------------------------

@pytest.mark.parametrize(("liens", "cause"), [
    ([[L(A1)], [L(A1, "Écouter l’album")]], "libellés divergents"),
    ([[L(A1, kind="streaming")], [L(A1, kind="buy")]], "attribut divergent"),
])
def test_d27_un_libelle_ou_un_attribut_a_trancher_suspend_la_fiche(reunion, liens, cause):
    rc.fiche()
    for i, l in enumerate(liens):
        rc.oeuvre(f"ubm-{i}", links=l)
    avant = rc.octets()
    r = reunir()
    assert rc.octets() == avant and r.a_trancher[0][0] == "f1" and r.a_trancher[0][1].startswith(cause)
    assert any(l.startswith("Fiche(s) non réunie(s), liens à trancher : `f1`") for l in r.lignes())


@pytest.mark.parametrize(("fiche", "liens", "cause"), [
    (None, [L("https://help.instagram.com/123", "Instagram")], "forme fixe qui changerait de plateforme ou de clé"),
    (None, [L(A1, logoUrl="logo.png")], "lien refusé par le schéma"),
    ("x", [L(A1)], "liens de la fiche illisibles"),
    ([{"url": 1, "label": "A"}], [L(A1)], "liens de la fiche illisibles"),
    ([{**L(A2), "statut": "ok"}], [L(A1)], "liens de la fiche illisibles"),
    ([{**L(A2), "kind": "video"}], [L(A1)], "liens de la fiche illisibles"),
])
def test_d20_d21_d22_la_fiche_est_differee_et_garde_ses_octets(reunion, fiche, liens, cause):
    rc.fiche(links=fiche)
    rc.oeuvre("ubm-1", links=liens)
    avant = rc.octets()
    r = reunir()
    assert rc.octets() == avant and r.a_corriger == [("f1", cause)] and r.ok


def test_d22_un_null_et_un_doublon_exact_ne_sont_pas_des_pertes_la_liste_est_reecrite_sans_eux(reunion):
    rc.fiche(links=[L(A1), None, L(A1)])
    rc.oeuvre("ubm-1", links=[L(A1)])
    assert reunir().ecrites == ["f1"] and rc.liens_de() == [{"url": A1, "label": "Deezer"}]


def test_rien_ne_change_une_seconde_reunion_n_ecrit_ni_fiche_ni_journal(reunion):
    import liens_journaux as lj
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(DZ + "search/x"), L(DZ + "fr/album/1")])
    reunir()
    p = rc.common.ITEMS_DIR / SOURCE / "f1.json"
    etat = (p.read_bytes(), p.stat().st_mtime_ns, len(journal(lj.RETRAITS)), len(journal(lj.ADRESSES)))
    assert reunir().ecrites == []
    assert (p.read_bytes(), p.stat().st_mtime_ns, len(journal(lj.RETRAITS)), len(journal(lj.ADRESSES))) == etat


def test_imp_t12_la_reunion_garde_etat_et_verifie_le_de_la_fiche(reunion):
    """E7 (PRIMP-D6, 24/11/2026) : une fiche dont seuls les états diffèrent n'est ni différée ni réécrite ;
    réécrite, elle garde l'état de chacun de ses liens, et un lien neuf n'en a pas."""
    V = "2026-11-20T10:00:00.000Z"
    rc.fiche(links=[L(A1, etat="ok", verifieLe=V)])
    rc.oeuvre("ubm-1", links=[L(A1)])
    avant = rc.octets()
    r = reunir()
    assert r.ok and r.ecrites == [] and r.a_corriger == [] and rc.octets() == avant
    rc.fiche(links=[L(A1, etat="ok", verifieLe=V), L(A2, etat="mort", verifieLe=V)])
    rc.oeuvre("ubm-1", links=[L(A1), L(SP, "Spotify")])
    assert reunir().ecrites == ["f1"]
    assert rc.liens_de() == [L(A1, etat="ok", verifieLe=V), L(A2, etat="mort", verifieLe=V), L(SP, "Spotify")]


def test_t1_5_un_lien_reecrit_en_forme_fixe_passe_a_non_verifie_et_garde_sa_date_comme_le_journal_et_le_ts(reunion):
    """T1-5 (F2) : la réunion journalise `non-verifie` pour la forme réécrite ; la fiche dit la même chose, avec le
    `verifieLe` d'avant, ce que `etatDesLiens` (le dernier événement l'emporte) tire du journal."""
    import liens_journaux as lj
    V = "2026-11-20T10:00:00.000Z"
    rc.fiche(links=[L(DZ + "fr/album/3", region="FR", etat="ok", verifieLe=V)])
    rc.oeuvre("ubm-1", links=[L(DZ + "fr/album/3", region="FR")])
    assert reunir().ecrites == ["f1"]
    assert [l["etat"] for l in journal(lj.ADRESSES)] == ["non-verifie"]
    assert rc.liens_de() == [{"url": DZ + "album/3", "label": "Deezer", "region": "FR", "etat": "non-verifie", "verifieLe": V}]


def test_imp_t12_la_reunion_reporte_l_etat_dans_le_contexte_de_l_oeuvre(reunion, monkeypatch):
    """E7 (A5a bis, 24/11/2026) : la chaîne de la fiche, réécrite en la `@poignée` de sa carte (R-L5), est le même lien
    par le contexte de l'œuvre ; la liste que la réunion donne à l'écrivain porte déjà son état (l'écrivain le
    reporterait aussi : seule cette liste voit le contexte de la réunion)."""
    import ecrire_oeuvre as eo
    V, yt = "2026-11-20T10:00:00.000Z", "YouTube — chaîne"
    vrai, donnees = eo.ecrire_oeuvre, []
    monkeypatch.setattr(eo, "ecrire_oeuvre", lambda f, champs, **k: (donnees.append(champs["links"]), vrai(f, champs, **k))[1])
    rc.fiche(externalIds={"youtubeChannelId": "UCbref"},
             links=[L("https://www.youtube.com/channel/UCbref", yt, etat="ok", verifieLe=V)])
    rc.oeuvre("ubm-1", links=[L("https://www.youtube.com/@Bref", yt)])
    assert reunir().ecrites == ["f1"]
    # T1-5 : la réécriture est journalisée `non-verifie` ; la fiche le dit, avec le `verifieLe` d'avant
    attendu = [L("https://www.youtube.com/@Bref", yt, etat="non-verifie", verifieLe=V)]
    assert donnees == [attendu, attendu] and rc.liens_de() == attendu


def test_les_liens_et_rejets_illisibles_d_une_carte_se_signalent(reunion):
    rc.fiche()
    rc.oeuvre("ubm-1", links=[L(A1), {"url": 1}], rejets=[3])
    rc.oeuvre("ubm-2", links="x")
    r = reunir()
    assert r.rejets_illisibles == ["ubm-1"] and r.liens_illisibles == ["ubm-1", "ubm-2"]
    assert "1 rejet(s) illisible(s) ignoré(s) : ubm-1" in r.lignes()


# --- Le message ----------------------------------------------------------------------------------

def test_le_message_sans_signalement_est_celui_d_avant():
    import finalisation_message as fm
    import liens_reunion
    rapport = SimpleNamespace(linked=[], outcomes=[])
    assert fm.message("T", rapport, OK, [], reunion=liens_reunion.Reunion()) == fm.message("T", rapport, OK, [])
    assert "Réunion des liens : 1 fiche(s)" in fm.message("T", rapport, OK, [], reunion=liens_reunion.Reunion(
        ecrites=["f1"]))


def test_le_message_dit_chaque_ligne_et_plafonne_a_cinq():
    import liens_reunion
    r = liens_reunion.Reunion(ecrites=[f"f{i}" for i in range(7)], deja_publiees=["g"], liens_illisibles=["ubm-1"],
                              a_corriger=[("f9", "fiche absente")], retraits=["f1"], recherches_retirees=1,
                              contradictions=[("f2", "deezer.com", "Deezer")])
    lignes = r.lignes()
    assert lignes[0] == "Réunion des liens : 7 fiche(s) écrite(s) : `f0`, `f1`, `f2`, `f3`, `f4`, …"
    assert "R-L2 : 1 recherche(s) retirée(s) de la fiche devant un lien direct : `f1`" in lignes
    assert "R-L4 : adresses contradictoires gardées toutes deux, à trancher : `f2` deezer.com « Deezer »" in lignes
    assert "Fiche(s) non réunie(s), à corriger : `f9` (fiche absente)" in lignes
    assert "1 lien(s) de carte illisible(s), ignoré(s) : ubm-1" in lignes
    assert r.differees == [("f9", "fiche absente"), ("g", "déjà publiée")]


# --- O2-7 : la finalisation sans la variable ne charge aucun module des règles -------------------

_SCRIPT = textwrap.dedent("""
    import json, os, sys
    from pathlib import Path
    from types import SimpleNamespace
    os.environ.pop("RECO_LIENS_REGLES", None)
    os.environ["RECO_METRICS_ENABLED"] = "0"
    import common
    racine = Path(sys.argv[1])
    common.ENV_OUTILS = racine / "absent.env"
    for nom, sous in (("RECOS_DIR", "recos"), ("EPISODES_DIR", "episodes"), ("SOURCES_DIR", "sources"),
                      ("OUTPUT_DIR", "output"), ("CONTENT_DIR", "."), ("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions")):
        setattr(common, nom, racine / sous)
    (racine / "recos" / "demo").mkdir(parents=True)
    (racine / "episodes" / "demo").mkdir(parents=True)
    (racine / "episodes" / "demo" / "yt-1.json").write_text(
        json.dumps({"sourceId": "demo", "guid": "yt-1", "title": "Un"}), encoding="utf-8")
    (racine / "recos" / "demo" / "0001.json").write_text(json.dumps(
        {"id": "ubm-1", "episodeGuid": "yt-1", "status": "validated", "title": "Album", "links": []}), encoding="utf-8")
    import contextlib
    import liens_reunion
    import traiter_nouveaux_episodes as tne

    def git():
        raise AssertionError("aucune requête Git sans la variable")

    liens_reunion._git = git
    rien = lambda *_a: SimpleNamespace(servies=[], linked=[], outcomes=[])
    plan = SimpleNamespace(refused=False, errors=[], drafts=[], items_created=[], items_reused=[], mentions_created=[],
                           signalements=[])
    state, messages = tne.load_state("demo"), []
    code = tne.finaliser("demo", messages.append, state, liens=rien, publier=lambda *_a, **_k: plan,
                         lock=contextlib.nullcontext, **{p: rien for p in ("oeuvre", "fiches", "video", "wikidata",
                         "boutique", "plateformes", "jeux", "youtube_music", "sources")})
    charges = sorted(m for m in ("liens_regles", "liens_fusion", "liens_journaux", "liens_brouillon", "liens_oeuvre")
                     if m in sys.modules)
    print(json.dumps({"code": code, "finalises": state["finalized"], "charges": charges}))
""")


def test_o2_7_la_finalisation_sans_la_variable_ne_charge_aucun_module_des_regles(tmp_path):
    env = {k: v for k, v in os.environ.items() if k != "RECO_LIENS_REGLES"}
    env.update(PYTHONIOENCODING="utf-8", PYTHONPATH=str(Path(__file__).resolve().parents[1] / "tools"))
    fait = subprocess.run([sys.executable, "-c", _SCRIPT, str(tmp_path)], capture_output=True, text=True,
                          encoding="utf-8", cwd=Path(__file__).resolve().parents[1], env=env, check=False)
    assert fait.returncode == 0, fait.stderr
    rendu = json.loads(fait.stdout.strip().splitlines()[-1])
    assert rendu == {"code": 0, "finalises": ["yt-1"], "charges": []}
