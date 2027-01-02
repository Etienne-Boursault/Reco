"""Les règles des liens sur le brouillon (`tools/liens_brouillon.py`, plan 2c-2 § 7.1 et § 7.2).

`fusionner_selon_regles` calcule, pour une carte, ce que `chercher-liens`
écrit avec `RECO_LIENS_REGLES` : R-L1, R-L2, R-L5 et R-L6 sur les seuls liens
trouvés, la version et l'ordre des liens déjà sur la carte, la règle C. Les
tests de bout en bout (relecture de D2, journaux, message) sont dans
`test_chercher_liens_regles.py`.
"""
from __future__ import annotations

import json

import pytest

import liens_brouillon as lb
import liens_regles as lr

SRC = "demo"
RID = "ubm-1"
TMDB_SLUG = "https://www.themoviedb.org/movie/123-film-un"
TMDB = "https://www.themoviedb.org/movie/123"
RECHERCHE = "https://www.deezer.com/search/trois"
DIRECT = "https://www.deezer.com/album/3"
APPLE = "https://music.apple.com/fr/album/x/3"


def L(label, url, **attributs):
    return {"label": label, "url": url, **attributs}


def carte(*links, **champs):
    return {"id": RID, "status": "draft", "links": list(links), **champs}


def fusion(copie, instantane=None, reel=None):
    instantane = carte() if instantane is None else instantane
    return lb.fusionner_selon_regles(SRC, RID, copie, instantane, instantane if reel is None else reel)


def urls(res):
    return [link["url"] for link in res.doc["links"]]


# --- lire_carte et les champs : la seule définition d'« illisible » (règle C) ------------------

@pytest.mark.parametrize(("contenu", "etat"), [
    (None, "absente"), ("dossier", "illisible"), (b"{pas du json", "illisible"), (b'{"id": "\xff"}', "illisible"),
    (b"[1]", "illisible"), (b'{"id": ""}', "illisible"), (b'{"id": 3}', "illisible"), (b'{"links": []}', "illisible"),
    (b'{"id": "ubm-1"}', "lue")])
def test_regle_c_lire_carte_dit_absente_illisible_ou_lue(tmp_path, contenu, etat):
    path = tmp_path / "0001.json"
    if contenu == "dossier":
        path.mkdir()
    elif contenu is not None:
        path.write_bytes(contenu)
    lecture = lb.lire_carte(path)
    assert lecture.etat == etat
    assert (lecture.motif != "") is (etat == "illisible")
    if etat == "lue":
        assert lecture.doc == {"id": "ubm-1"} and lecture.texte == '{"id": "ubm-1"}'
    assert lb._relire is lb.lire_carte


@pytest.mark.parametrize(("doc", "attendu"), [
    ({"links": [], "externalIds": {}, "enrichedAt": {}}, []), ({"links": None, "externalIds": None}, []), ({}, []),
    ({"links": "x"}, ["links"]), ({"externalIds": []}, ["externalIds"]), ({"enrichedAt": "t"}, ["enrichedAt"]),
    ({"links": {}, "externalIds": 1, "enrichedAt": [1]}, ["links", "externalIds", "enrichedAt"])])
def test_regle_c_les_champs_illisibles(doc, attendu):
    assert lb.champs_illisibles(doc) == attendu


def test_regle_c_lire_entrees():
    assert lb.lire_entrees("x", {}) == []
    sans_url, sans_label, region = lb.lire_entrees([{"label": "x"}, {"url": TMDB, "label": 3},
                                                    {"url": TMDB, "label": "TMDB", "region": 5, "autre": 1}], {})
    assert sans_url.cle is None and sans_url.lien is None
    assert sans_label.lien is None and sans_label.cle == (TMDB, "")
    assert region.lien == {"url": TMDB, "label": "TMDB"} and region.cle == (TMDB, "")


# --- Le contexte (étape 4) -----------------------------------------------------------------

CHAINE = "https://www.youtube.com/channel/UCright"


def test_p3_le_contexte_ne_vient_pas_d_un_lien_rejete():
    reel = carte(externalIds={"youtubeChannelId": "UCright"}, linksRejected=["https://www.youtube.com/@Wrong"])
    copie = carte(L("YouTube", "https://www.youtube.com/@Wrong"), L("YouTube", CHAINE))
    c = lb.contexte_de_carte(reel, copie, carte())
    assert c.ctx == {"poignee": None, "youtubeChannelId": "UCright"}
    res = fusion(copie, reel=reel)
    assert urls(res) == [CHAINE]  # la chaîne n'est pas prise pour la poignée rejetée


def test_rejeter_la_chaine_rejette_sa_poignee():
    reel = carte(linksRejected=["https://www.youtube.com/channel/UCbref"])
    copie = carte(L("YouTube", "https://www.youtube.com/@Bref"), externalIds={"youtubeChannelId": "UCbref"})
    c = lb.contexte_de_carte(reel, copie, carte())
    assert c.ctx == {"poignee": "Bref", "youtubeChannelId": "UCbref"}
    res = fusion(copie, reel=reel)
    # mesure du 14/12 (R1) : l'identifiant ne reste pas quand son lien est rejeté ; rien d'autre à écrire
    assert res.doc is None


@pytest.mark.parametrize("url", ["https://music.youtube.com/@Autre", "https://example.com/youtube.com/@Autre",
                                 "https://www.youtube.com/watch?v=1&r=youtube.com/@Autre"])
def test_la_poignee_ne_se_lit_que_sur_les_liens_youtube_com_arobase(url):
    reel = carte(L("YouTube", "https://www.youtube.com/@Bref"))
    assert lb.contexte_de_carte(reel, carte(L("X", url)), carte()).ctx["poignee"] == "Bref"
    assert lb.contexte_de_carte(carte(), carte(L("X", url)), carte()).ctx["poignee"] is None


def test_d6_un_lien_channel_dont_la_requete_porte_une_poignee_ne_donne_pas_de_poignee():
    copie = carte(L("YouTube", "https://www.youtube.com/channel/UCbref?r=youtube.com/@x"))
    assert lr.poignee_des_liens([copie["links"]]) == "x"  # l'écart de la fonction partagée avec le TS
    assert lb.contexte_de_carte(carte(), copie, carte()).ctx["poignee"] is None


def test_une_copie_qui_reecrit_un_lien_arobase_de_l_instantane_n_en_fait_pas_un_lien_trouve():
    instantane = carte(L("YouTube", "https://www.youtube.com/@Bref"))
    copie = carte(L("YouTube", "https://www.youtube.com/@bref"))
    assert lb.contexte_de_carte(carte(), copie, instantane).ctx["poignee"] is None


def test_l_identifiant_pose_par_une_passe_compte_s_il_manquait():
    copie = carte(externalIds={"youtubeChannelId": "UCx"})
    assert lb.contexte_de_carte(carte(), copie, carte()).ctx["youtubeChannelId"] == "UCx"
    assert lb.contexte_de_carte(carte(externalIds={"youtubeChannelId": "UCa"}), copie,
                                carte()).ctx["youtubeChannelId"] == "UCa"


def test_regle_c_un_youtube_channel_id_qui_n_est_pas_du_texte_ne_donne_rien_sans_repli():
    copie = carte(externalIds={"youtubeChannelId": "UCx"})
    assert lb.contexte_de_carte(carte(externalIds={"youtubeChannelId": 5}), copie,
                                carte()).ctx["youtubeChannelId"] is None
    assert lb.contexte_de_carte(carte(), carte(externalIds={"youtubeChannelId": 5}),
                                carte()).ctx["youtubeChannelId"] is None


def test_c2_le_filtre_des_rejets_d_une_carte_compare_par_cle():
    rejete = lb.rejet_de_carte(carte(linksRejected=["https://www.deezer.com/fr/album/4"]))
    assert rejete("https://www.deezer.com/album/4") and not rejete(APPLE)


# --- R-L5 --------------------------------------------------------------------------------

def test_r_l5_un_slug_est_reecrit_et_note_non_verifie():
    res = fusion(carte(L("TMDB", TMDB_SLUG, kind="info")))
    assert res.doc["links"] == [L("TMDB", TMDB, kind="info")]
    assert res.adresses == [{"etape": "chercher-liens", "sourceId": SRC, "carte": RID, "cle": TMDB, "url": TMDB,
                             "etat": "non-verifie", "avant": TMDB_SLUG}]
    assert res.bilan.reecrites == [(RID, TMDB_SLUG, TMDB)] and res.ajoutes == 1
    region = fusion(carte(L("TMDB", TMDB_SLUG, region="FR")))
    assert region.adresses[0]["region"] == "FR"


def test_r_l5_une_adresse_deja_fixe_ou_un_candidat_refuse_ne_donnent_rien():
    assert fusion(carte(L("TMDB", TMDB))).adresses == []
    refuse = fusion(carte(L("TMDB", TMDB_SLUG)), reel=carte(L("TMDB", TMDB)))
    assert refuse.doc is None and refuse.adresses == [] and refuse.bilan.reecrites == []


def test_r_l5_la_garde_quand_la_plateforme_changerait():
    url = "https://help.instagram.com/123?utm_x=1&a=2"
    res = fusion(carte(L("Instagram", url)))
    assert urls(res) == [url] and res.adresses == []
    assert res.bilan.gardes == [(RID, url)]
    rejete = fusion(carte(L("Instagram", url)), reel=carte(linksRejected=["https://help.instagram.com/123?a=2"]))
    assert rejete.doc is None  # la clé est l'adresse sans les paramètres retirés


def test_r_l5_la_garde_quand_la_cle_changerait():
    url = "https://www.youtube.com/channel/UCbref?r=/@autre"
    res = fusion(carte(L("YouTube", url), L("YouTube", "https://www.youtube.com/@Bref"),
                       externalIds={"youtubeChannelId": "UCbref"}))
    assert urls(res) == [url]  # forme brute ; la poignée, équivalente, n'entre pas
    assert res.bilan.gardes == [(RID, url)] and res.adresses == []


def test_r_l5_un_candidat_illisible_n_est_pas_reecrit_et_entre_signale():
    url = "https://exa mple.com/x"
    res = fusion(carte(L("Machin", url)))
    assert urls(res) == [url] and res.adresses == []
    assert res.bilan.adresses_illisibles == 1 and res.bilan.libelles == []


# --- R-L6 --------------------------------------------------------------------------------

@pytest.mark.parametrize(("label", "url", "attendu"), [
    ("Où regarder", "https://www.themoviedb.org/movie/123/watch?locale=FR", "TMDB — où regarder"),
    ("Deezer", "https://www.deezer.com/artist/12", "Deezer — page artiste"),
    ("AlloCine (fiche serie)", "https://www.allocine.fr/series/ficheserie_gen_cserie=1.html", "AlloCiné")])
def test_r_l6_les_libelles_de_la_liste_validee(label, url, attendu):
    res = fusion(carte(L(label, url)))
    assert res.doc["links"][0]["label"] == attendu and res.bilan.libelles == []


def test_r_l6_un_libelle_hors_liste_est_garde_et_signale():
    res = fusion(carte(L("Machin", "https://www.deezer.com/album/1")))
    assert res.doc["links"][0]["label"] == "Machin"
    assert res.bilan.libelles == [("Machin", RID)]


def test_p17_r_l6_se_lit_sur_l_adresse_brute(monkeypatch):
    vues = []
    vraie = lr.libelle_regle
    monkeypatch.setattr(lr, "libelle_regle", lambda label, url, table=None: vues.append(url) or vraie(label, url))
    fusion(carte(L("TMDB", TMDB_SLUG)))
    assert vues == [TMDB_SLUG]


# --- Équivalences (§ 4.5, § 4.7) et R-L1 --------------------------------------------------

def test_equivalence_une_autre_forme_n_entre_pas():
    assert fusion(carte(L("Deezer", "https://www.deezer.com/fr/album/4")),
                  reel=carte(L("Deezer", "https://www.deezer.com/album/4"))).doc is None


def test_p2_une_forme_rejetee_rejette_ses_formes_equivalentes():
    reel = carte(linksRejected=["https://www.deezer.com/fr/album/4"])
    assert fusion(carte(L("Deezer", "https://www.deezer.com/album/4")), reel=reel).doc is None


def test_c2_un_candidat_dont_la_forme_ecrite_est_rejetee_n_entre_pas(monkeypatch):
    """Aujourd'hui la garde rend la forme écrite équivalente à la brute ; le test double la forme fixe."""
    import liens_fusion as lf
    monkeypatch.setattr(lf, "forme_fixe_gardee", lambda url, ctx: (APPLE, False))
    reel = carte(linksRejected=[APPLE])
    assert fusion(carte(L("Deezer", "https://www.deezer.com/album/4")), reel=reel).doc is None


def test_deux_candidats_equivalents_n_entrent_qu_une_fois():
    res = fusion(carte(L("Deezer", "https://www.deezer.com/fr/album/4"), L("Deezer", "https://www.deezer.com/album/4")))
    assert urls(res) == ["https://www.deezer.com/album/4"] and res.ajoutes == 1


def test_r_l7_les_regions_comptent_et_une_region_illisible_vaut_sans_region():
    reel = carte(L("TMDB", TMDB, region="FR"), L("Apple Music", APPLE))
    res = fusion(carte(L("TMDB", TMDB, region="BE"), L("Apple Music", APPLE, region=5)), reel=reel)
    assert res.doc["links"] == [L("TMDB", TMDB, region="BE"), L("Apple Music", APPLE), L("TMDB", TMDB, region="FR")]


def test_un_lien_retire_pendant_les_passes_ne_revient_pas():
    instantane = carte(L("Apple Music", APPLE))
    res = fusion(carte(L("Apple Music", APPLE), L("TMDB", TMDB)), instantane=instantane, reel=carte())
    assert urls(res) == [TMDB]


def test_une_entree_du_reel_sans_label_textuel_bloque_son_equivalent():
    reel = carte({"url": "https://www.deezer.com/album/4", "label": 3})
    assert fusion(carte(L("Deezer", "https://www.deezer.com/fr/album/4")), reel=reel).doc is None


def test_r_l1_deux_directs_deezer_entrent():
    res = fusion(carte(L("Deezer", "https://www.deezer.com/album/1"), L("Deezer", "https://www.deezer.com/album/2")))
    assert urls(res) == ["https://www.deezer.com/album/1", "https://www.deezer.com/album/2"]


# --- R-L2 --------------------------------------------------------------------------------

def test_r_l2_une_recherche_lisible_sort_devant_un_direct_et_se_journalise():
    instantane = carte(L("Deezer", RECHERCHE), L("Apple Music", APPLE))
    res = fusion(carte(L("Deezer", RECHERCHE), L("Apple Music", APPLE), L("Deezer", "https://www.deezer.com/fr/album/3"),
                       L("Deezer", "https://www.deezer.com/album/33")), instantane=instantane)
    assert urls(res) == [APPLE, DIRECT, "https://www.deezer.com/album/33"]
    assert res.retraits == [{"etape": "chercher-liens", "regle": "R-L2", "sourceId": SRC, "carte": RID,
                             "plateforme": "deezer.com", "url": RECHERCHE, "cle": RECHERCHE, "label": "Deezer",
                             "direct": DIRECT}]  # région omise, premier direct entrant, adresse écrite
    assert res.bilan.retraits == [RID]
    region = carte(L("Deezer", RECHERCHE, region="FR"))
    assert fusion(carte(L("Deezer", DIRECT)), instantane=region).retraits[0]["region"] == "FR"


def test_r_l2_une_recherche_ajoutee_pendant_l_etape_reste_et_se_signale():
    res = fusion(carte(L("Deezer", DIRECT)), reel=carte(L("Deezer", RECHERCHE)))
    assert urls(res) == [DIRECT, RECHERCHE] and res.retraits == []
    assert res.bilan.ajoutees_relecture == [RID]


def test_r_l2_une_recherche_dont_le_libelle_n_est_pas_du_texte_reste_et_se_signale():
    instantane = carte({"url": RECHERCHE, "label": None})
    res = fusion(carte({"url": RECHERCHE, "label": None}, L("Deezer", DIRECT)), instantane=instantane)
    assert urls(res) == [RECHERCHE, DIRECT] and res.retraits == []
    assert res.bilan.carte_illisibles == [RID]


def test_r_l2_une_recherche_retiree_par_l_humain_ne_donne_pas_de_ligne():
    res = fusion(carte(L("Deezer", RECHERCHE), L("Deezer", DIRECT)), instantane=carte(L("Deezer", RECHERCHE)),
                 reel=carte())
    assert urls(res) == [DIRECT] and res.retraits == []


def test_r_l2_une_recherche_trouvee_devant_un_direct_n_entre_pas():
    assert fusion(carte(L("Deezer", RECHERCHE)), reel=carte(L("Deezer", DIRECT))).doc is None
    res = fusion(carte(L("Deezer", RECHERCHE), L("Deezer", DIRECT)))
    assert urls(res) == [DIRECT] and res.retraits == []  # P5 : rien n'est journalisé
    seule = fusion(carte(L("Deezer", RECHERCHE)))
    assert urls(seule) == [RECHERCHE]


def test_r_l2_l_ordre_de_la_copie_ne_change_rien():
    a = fusion(carte(L("Deezer", RECHERCHE), L("Deezer", DIRECT)))
    b = fusion(carte(L("Deezer", DIRECT), L("Deezer", RECHERCHE)))
    assert urls(a) == urls(b) == [DIRECT]


def test_r_l2_une_autre_plateforme_ne_change_rien():
    instantane = carte(L("Deezer", RECHERCHE))
    res = fusion(carte(L("Deezer", RECHERCHE), L("Spotify", "https://open.spotify.com/album/x")), instantane=instantane)
    assert urls(res) == [RECHERCHE, "https://open.spotify.com/album/x"] and res.retraits == []


def test_p6_la_paire_preexistante_reste_tant_qu_aucun_direct_n_entre():
    paire = carte(L("Deezer", RECHERCHE), L("Deezer", DIRECT))
    assert fusion(paire, instantane=paire).doc is None


def test_p6_un_second_direct_qui_entre_fait_sortir_la_recherche_de_la_paire():
    paire = carte(L("Deezer", RECHERCHE), L("Deezer", DIRECT))
    autre = "https://www.deezer.com/album/9"
    res = fusion(carte(*paire["links"], L("Deezer", autre)), instantane=paire)
    assert urls(res) == [DIRECT, autre] and res.retraits[0]["direct"] == autre


def test_r_l2_une_passe_qui_remplace_la_recherche_par_un_direct_ne_la_remet_pas_en_queue():
    instantane = carte(L("Deezer", RECHERCHE), L("Apple Music", APPLE))
    res = fusion(carte(L("Deezer", DIRECT), L("Apple Music", APPLE)), instantane=instantane)
    assert urls(res) == [DIRECT, APPLE] and len(res.retraits) == 1


# --- La version et l'ordre des liens déjà sur la carte ------------------------------------

SIX = "https://open.spotify.com/intl-fr/album/six"
QOBUZ = "https://www.qobuz.com/fr-fr/album/cinq/5"


def test_un_libelle_change_par_l_humain_est_garde():
    instantane = carte(L("Spotify", SIX))
    res = fusion(carte(L("Spotify", SIX), L("Qobuz", QOBUZ)), instantane=instantane,
                 reel=carte(L("Spotify — album", SIX)))
    assert res.doc["links"] == [L("Spotify — album", SIX), L("Qobuz", QOBUZ)]


def test_une_forme_equivalente_reecrite_par_une_passe_garde_la_version_du_reel():
    instantane = carte(L("Spotify", SIX))
    res = fusion(carte(L("Spotify", "https://open.spotify.com/album/six"), L("Qobuz", QOBUZ)), instantane=instantane)
    assert urls(res) == [SIX, QOBUZ]


def test_l_ordre_suit_la_copie_puis_les_ajouts_du_reel_sans_attribut_de_passe():
    instantane = carte(L("Deezer", DIRECT), L("Apple Music", APPLE))
    copie = carte(L("Apple Music", APPLE, logoUrl="/x.png"), L("Deezer", DIRECT), L("Qobuz", QOBUZ))
    reel = carte(L("Deezer", DIRECT), L("Apple Music", APPLE), L("Site", "https://perso.fr"))
    res = fusion(copie, instantane=instantane, reel=reel)
    assert res.doc["links"] == [L("Apple Music", APPLE), L("Deezer", DIRECT), L("Qobuz", QOBUZ),
                                L("Site", "https://perso.fr")]


def test_un_doublon_du_reel_ne_sert_qu_une_fois():
    paire = carte(L("Deezer", DIRECT), L("Deezer", DIRECT))
    res = fusion(carte(L("Deezer", DIRECT), L("Deezer", DIRECT), L("Deezer", DIRECT), L("Qobuz", QOBUZ)),
                 instantane=paire)
    assert urls(res) == [DIRECT, DIRECT, QOBUZ]


@pytest.mark.parametrize("copie", [
    carte(L("Apple Music", APPLE), L("Deezer", DIRECT)),  # réordonnement seul
    carte(L("Deezer", DIRECT), L("Apple Music", APPLE), enrichedAt={"deezer": "t"}),  # D9 : trace seule
    carte(L("Deezer", "https://www.deezer.com/fr/album/3"), L("Apple Music", APPLE))])  # version seule
def test_rien_ne_change_sans_lien_identifiant_ni_liste_ou_regarder(copie):
    assert fusion(copie, instantane=carte(L("Deezer", DIRECT), L("Apple Music", APPLE))).doc is None


# --- Le réel ------------------------------------------------------------------------------

@pytest.mark.parametrize(("reel_links", "copie_links"), [
    (["x", {"url": APPLE, "label": 3}], ["x"]),  # l'une servie, l'autre non
    (["x"], ["x"]), ([{"url": APPLE, "label": 3}], [])])
def test_les_entrees_du_reel_illisibles_sont_toutes_signalees_quand_la_carte_est_ecrite(reel_links, copie_links):
    instantane = carte(*reel_links)
    res = fusion(carte(*copie_links, L("TMDB", TMDB)), instantane=instantane)
    assert res.doc["links"][:len(copie_links)] == copie_links and len(res.doc["links"]) == len(reel_links) + 1
    assert res.bilan.carte_illisibles == [RID]
    assert fusion(carte(*copie_links), instantane=instantane).bilan.carte_illisibles == []  # rien d'écrit


def test_le_reel_garde_statut_attribution_rejets_et_identifiants():
    reel = carte(status="validated", recommendedBy="Carla", linksRejected=[APPLE], externalIds={"tmdb": "1"})
    copie = carte(L("TMDB", TMDB), linksRejected=[], status="validated", externalIds={"tmdb": "9", "imdb": "tt1"},
                  watchProviders=["X"], enrichedAt={"tmdb": "t"})
    res = fusion(copie, reel=reel)
    assert res.doc["status"] == "validated" and res.doc["recommendedBy"] == "Carla"
    assert res.doc["linksRejected"] == [APPLE]  # jamais écrit
    assert res.doc["externalIds"] == {"tmdb": "1", "imdb": "tt1"}  # existants non écrasés
    assert res.doc["watchProviders"] == ["X"] and res.doc["enrichedAt"] == {"tmdb": "t"}
    assert fusion(carte(externalIds={"tmdb": "9"}), reel=carte(externalIds={"tmdb": "1"})).doc is None


@pytest.mark.parametrize("rejets", ["x", {"a": 1}, [{"url": APPLE}], [1]])
def test_regle_c_des_rejets_illisibles_sont_ignores_et_signales(rejets):
    res = fusion(carte(L("Apple Music", APPLE)), reel=carte(linksRejected=rejets))
    assert urls(res) == [APPLE] and res.bilan.rejets_illisibles == [RID]


def test_regle_c_un_champ_illisible_de_la_copie_est_ignore_et_signale():
    res = fusion(carte(L("TMDB", TMDB), externalIds="x", enrichedAt=[1]))
    assert urls(res) == [TMDB] and "externalIds" not in res.doc and "enrichedAt" not in res.doc
    assert res.bilan.non_traitees == [(RID, "copie : `externalIds`, `enrichedAt`")]
    assert fusion(carte(links="x")).doc is None


def test_une_entree_de_la_copie_sans_cle_est_ecartee_et_comptee():
    res = fusion(carte("y", {"url": TMDB, "label": 3}, L("TMDB", TMDB)), instantane=carte("x"))
    assert res.bilan.trouves_illisibles == 2
    assert res.doc["links"] == [L("TMDB", TMDB), "x"]  # l'entrée sans clé du réel reste


# --- Le message (§ 7.3) -------------------------------------------------------------------

def test_le_message_sans_signalement_n_a_aucune_ligne():
    assert lb.Bilan().lignes() == []


def test_le_message_a_une_ligne_par_signalement_et_cinq_entrees_au_plus():
    b = lb.Bilan(reecrites=[(f"ubm-{i}", "a", "b") for i in range(6)], gardes=[("ubm-1", "u")],
                 retraits=["ubm-1", "ubm-1", "ubm-2"], libelles=[("X", "ubm-1")], ajoutees_relecture=["ubm-3"],
                 trouves_illisibles=2, adresses_illisibles=1, carte_illisibles=["ubm-4"],
                 rejets_illisibles=["ubm-5", "ubm-5"], non_traitees=[("ubm-6", "`links`"), ("ubm-7", "illisible")],
                 non_enrichies=["ubm-8"], fichiers=["0006.json"])
    assert b.lignes() == [
        ("R-L5 : 6 adresse(s) réécrite(s) en forme fixe, à vérifier dans un navigateur : ubm-0 `a` → `b`, "
         "ubm-1 `a` → `b`, ubm-2 `a` → `b`, ubm-3 `a` → `b`, ubm-4 `a` → `b`, …"),
        "R-L5 : forme fixe non écrite, elle changerait de plateforme ou de clé : ubm-1 `u`",
        "R-L2 : 3 recherche(s) retirée(s) devant un lien direct : ubm-1, ubm-2",
        "R-L6 : libellé(s) hors de la liste validée, gardés, nature ajoutée s'il y a lieu : « X » (ubm-1)",
        "R-L2 : recherche(s) ajoutée(s) pendant la relecture, gardée(s) à côté d'un lien direct : ubm-3",
        "2 lien(s) trouvé(s) illisible(s), écarté(s).",
        "1 lien(s) à l'adresse illisible, gardé(s) tel(s) quel(s).",
        "Lien(s) de la carte illisibles, gardés tels quels : ubm-4",
        "2 rejet(s) illisible(s) ignoré(s) : ubm-5",
        ("Carte(s) non traitée(s), illisible ou champ illisible, à compléter pendant la relecture : "
         "ubm-6 (`links`), ubm-7 (illisible)"),
        "Carte(s) non enrichie(s), copie illisible : ubm-8",
        ("1 fichier(s) de recos illisible(s) dans la source, sauté(s) ; un brouillon de cet épisode n'y sera "
         "plus cherché : `0006.json`")]


def test_un_bilan_s_ajoute_a_un_autre():
    a, b = lb.Bilan(retraits=["ubm-1"], trouves_illisibles=1, ajoutes=2), lb.Bilan(retraits=["ubm-2"],
                                                                                    trouves_illisibles=2, sans_lien=1)
    a.ajouter(b)
    assert a.retraits == ["ubm-1", "ubm-2"] and a.trouves_illisibles == 3 and (a.ajoutes, a.sans_lien) == (2, 1)


# --- La purge (F) -------------------------------------------------------------------------

def test_f_la_purge_retire_les_formes_equivalentes_et_garde_les_entrees_sans_cle():
    doc = carte("x", L("Deezer", "https://www.deezer.com/album/4"), L("Apple Music", APPLE),
                linksRejected=["https://www.deezer.com/fr/album/4"])
    sortie, retires, signaux = lb.purger(doc)
    assert sortie["links"] == ["x", L("Apple Music", APPLE)] and retires == 1 and signaux == []
    assert doc["links"][1]["url"] == "https://www.deezer.com/album/4"  # la carte lue n'est pas mutée
    assert lb.purger(sortie) == (None, 0, [])  # idempotente


def test_f_la_purge_garde_le_contexte_hors_des_liens_rejetes():
    doc = carte(L("YouTube", "https://www.youtube.com/@Wrong"), L("YouTube", CHAINE),
                externalIds={"youtubeChannelId": "UCright"}, linksRejected=["https://www.youtube.com/@Wrong"])
    sortie, retires, _ = lb.purger(doc)
    assert sortie["links"] == [L("YouTube", CHAINE)] and retires == 1


def test_f_la_purge_signale_un_rejet_illisible_et_n_ecrit_pas_une_carte_aux_champs_illisibles():
    assert lb.purger(carte(L("Apple Music", APPLE), linksRejected=[1])) == (None, 0, ["1 rejet(s) illisible(s)"])
    assert lb.purger(carte(links="x", linksRejected=[APPLE])) == (None, 0, ["champ(s) illisible(s) : `links`"])
    assert lb.purger(carte(linksRejected=[APPLE])) == (None, 0, [])


# --- Écarts épinglés (§ 7.4) ---------------------------------------------------------------

def test_ecart_17_youtu_be_est_un_lien_youtube_qui_n_entre_pas_devant_lui_meme():
    res = fusion(carte(L("YouTube", "https://youtu.be/abc")))
    assert urls(res) == ["https://youtu.be/abc"] and res.adresses == []
    assert fusion(carte(L("YouTube", "https://youtu.be/abc")), reel=carte(L("YouTube", "https://youtu.be/abc"))).doc is None


def test_ecarts_13_a_15_le_module_n_appelle_ni_canoniser_url_ni_fusionner_liens():
    with open(lb.__file__, encoding="utf-8") as f:
        source = f.read()
    assert "canoniser_url(" not in source and "fusionner_liens(" not in source
    assert 'sortie["links"] = ' in source  # la forme que trouve `_ECRITURE` (test G)


def test_les_lignes_de_journal_sont_du_json_de_texte():
    res = fusion(carte(L("Deezer", DIRECT), L("TMDB", TMDB_SLUG)), instantane=carte(L("Deezer", RECHERCHE)))
    for ligne in res.retraits + res.adresses:
        assert all(isinstance(v, str) for v in ligne.values())
        json.dumps(ligne)
