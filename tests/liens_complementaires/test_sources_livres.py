"""Les livres, source de la passe groupée (T3a de la PR 4 des liens, plan `pr-liens-livres.md` § 4 règle 6 et § 5).

Le disque est réel (`tmp_path`) ; la vraie fiche Leslibraires.fr (fixture de T2) est servie par une fausse session ;
la recherche d'ISBN (Google, BnF) est une doublure qui note ses instances, sa clé et ses appels : aucun réseau.
Voisin étendu autant que possible : `test_sources_liens.py` (double de source, précédent) et `test_sources_youtube.py`
(clé de test, écriture de l'identifiant). Ce fichier est neuf parce que les deux voisins portent déjà 249 et 206 lignes
et que les livres ont leur session, leur recherche d'ISBN et leur fiche. L'horloge est injectée (F15), la pause est 0,
les attendus sont écrits en dur (F6). Chaque test cite la mutation qui le rend rouge.
"""
from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import enrich_tmdb
import livres_libraire as ll
import sources_liens as sl
from _liens_fakes import FausseReponse, ecrire_reco, lire
from livres_isbn import Candidats
from wikidata_matching import RAISON_OK, Lien

FICHE = (Path(__file__).parent.parent / "fixtures" / "liens" / "livres" / "leslibraires_fiche_oscar.html"
         ).read_bytes().decode("utf-8")
OSCAR, SCHMITT = "Oscar et la dame rose", "Éric-Emmanuel Schmitt"
ISBN, AUTRE_ISBN = "9782226135025", "9782253009993"
CANONIQUE = "https://www.leslibraires.fr/livre/483883-oscar-et-la-dame-rose-eric-emmanuel-schmitt-albin-michel"
CLE = "cle-de-test-AIzaSyXXXX"
JOUR = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)


class Fiches:
    """La session de Leslibraires : répond selon l'ISBN cherché (une réponse, une `Exception`, ou une liste consommée)."""

    def __init__(self, pages):
        self.pages, self.appels = dict(pages), []

    def get(self, url, params=None, headers=None, timeout=None):
        self.appels.append(params["q"])
        page = self.pages[params["q"]]
        page = page.pop(0) if isinstance(page, list) else page
        if isinstance(page, Exception):
            raise page
        return page


def fiche(texte=FICHE) -> FausseReponse:
    return FausseReponse(texte=texte, url=CANONIQUE)


class Recherches:
    """Remplace `RechercheIsbn` : une instance par passage, avec la clé reçue ; `candidats` est une réponse, ou une liste
    de réponses consommées dans l'ordre des appels."""

    def __init__(self):
        self.candidats = Candidats((ISBN,))
        self.cles, self.appels = [], []

    def __call__(self, _session, cle):
        self.cles.append(cle)
        recherches = self

        class Une:
            def chercher(self, titre, createur):
                recherches.appels.append((titre, createur))
                c = recherches.candidats
                return c.pop(0) if isinstance(c, list) else c
        return Une()


@pytest.fixture(autouse=True)
def decor(monkeypatch):
    monkeypatch.setattr(enrich_tmdb, "load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("RECO_GOOGLE_BOOKS_CLE", CLE)
    monkeypatch.setattr(ll, "PAUSE_S", 0)
    monkeypatch.setattr(ll, "ATTENTE_503_S", 0)  # M3 : la reprise d'un 503 attend 5 s en production (F15)


@pytest.fixture()
def recherches(monkeypatch):
    r = Recherches()
    monkeypatch.setattr(sl, "RechercheIsbn", r)
    return r


def carte(rid="b-1", titre=OSCAR, createur=SCHMITT, **plus):
    return {"id": rid, "title": titre, "creator": createur, "types": ["livre"], "status": "validated", "links": [],
            **plus}


def jouer(tmp_path, session, *, quand=JOUR, precedents=True, ids=()):
    return sl.run(root=tmp_path / "recos", session=session, source="src", ids=ids, apply=True, sources=[sl.LIVRES],
                  precedent=tmp_path / "precedents.json", maintenant=lambda: quand, precedents=precedents)


def precedents(tmp_path) -> dict:
    chemin = tmp_path / "precedents.json"
    return lire(chemin) if chemin.exists() else {}


def lue(tmp_path, rid="b-1") -> dict:
    return lire(tmp_path / "recos" / "src" / f"{rid}.json")


def test_une_fiche_juste_pose_le_lien_canonique_et_l_isbn_sans_precedent(tmp_path, recherches):
    """Mutation : retirer `_ecrire_isbn` de la source Livres (l'ISBN n'est plus écrit), ou `kind` autre que `buy`."""
    ecrire_reco(tmp_path / "recos", "src", carte())
    session = Fiches({ISBN: fiche()})

    rapport = jouer(tmp_path, session)

    assert rapport.servies == {"b-1"} and rapport.liens_poses == 1 and rapport.cherchees == {("livre", "b-1")}
    reco = lue(tmp_path)
    assert [(x["url"], x["kind"], x["ethics"], x["label"]) for x in reco["links"]] == [
        (CANONIQUE, "buy", "indie", "Leslibraires.fr")]
    assert reco["externalIds"]["isbn"] == ISBN and reco["externalIds"]["isbns"] == ISBN
    assert session.appels == [ISBN] and recherches.cles == [CLE] and precedents(tmp_path) == {}


def test_deux_editions_justes_ecrivent_l_isbn_du_lien_et_la_liste_dans_leur_ordre(tmp_path, recherches):
    """« ISBN-MULTI A » (14/12/2026), plan `pr-liens-isbn` § 6. Mutation : retirer l'écriture de `isbns` dans
    `_ecrire_isbn` (la liste manque), ou l'écrire dans l'ordre inverse."""
    recherches.candidats = Candidats((ISBN, AUTRE_ISBN))
    ecrire_reco(tmp_path / "recos", "src", carte())

    jouer(tmp_path, Fiches({ISBN: fiche(), AUTRE_ISBN: fiche(FICHE.replace(ISBN, AUTRE_ISBN))}))  # la poche, autre GTIN

    assert lue(tmp_path)["externalIds"] == {"isbn": ISBN, "isbns": f"{ISBN} {AUTRE_ISBN}"}


def test_un_isbn_present_n_est_jamais_remplace(caplog):
    """Mutation : écrire `externalIds.isbn` sans regarder s'il est présent ; ou écrire `isbns` malgré l'ISBN présent
    (« ISBN-MULTI A » : ni `isbn` ni `isbns`) ; ou remplacer un `isbns` déjà présent."""
    reco = {"id": "b-1", "externalIds": {"isbn": AUTRE_ISBN}}
    res = ll.ResolutionLivre((Lien("leslibraires", "buy", "indie", "Leslibraires.fr", CANONIQUE),), RAISON_OK, qid=ISBN,
                             isbn=(ISBN, AUTRE_ISBN))

    with caplog.at_level(logging.WARNING):
        assert sl._ecrire_isbn(reco, res) is False

    assert reco["externalIds"] == {"isbn": AUTRE_ISBN} and "externalIds.isbn déjà présent" in caplog.text
    vide = {"id": "b-2"}
    assert sl._ecrire_isbn(vide, res) is True and vide["externalIds"] == {"isbn": ISBN, "isbns": f"{ISBN} {AUTRE_ISBN}"}
    a_la_main = {"id": "b-3", "externalIds": {"isbns": "9780306406157"}}  # une liste sans `isbn` : jamais remplacée
    assert sl._ecrire_isbn(a_la_main, res) is True
    assert a_la_main["externalIds"] == {"isbn": ISBN, "isbns": "9780306406157"}


def test_une_carte_avec_isbn_va_directement_a_la_fiche_sans_interroger_google_ni_la_bnf(tmp_path, recherches):
    """Mutation : ne pas passer l'ISBN de la carte à `livres_libraire.chercher` (Google serait interrogé)."""
    ecrire_reco(tmp_path / "recos", "src", carte(externalIds={"isbn": ISBN}))

    jouer(tmp_path, Fiches({ISBN: fiche()}))

    assert recherches.appels == [] and lue(tmp_path)["links"][0]["url"] == CANONIQUE


def test_sans_createur_refus_retenu_et_cherchee_sans_aucun_appel(tmp_path, recherches):
    """Plan § 5 : I1 oui, `cherchees` oui, I2 non. Mutation : ne pas compter ce refus dans `cherchees`."""
    ecrire_reco(tmp_path / "recos", "src", carte(createur=None))
    session = Fiches({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and recherches.appels == [] and rapport.liens_poses == 0
    assert rapport.cherchees == {("livre", "b-1")}
    assert precedents(tmp_path)["Livres|b-1"]["raison"] == "no-creator-to-verify"
    assert lue(tmp_path)["links"] == []


def test_aucun_candidat_refus_retenu_et_cherchee(tmp_path, recherches):
    """Google et BnF ont répondu : `no-isbn-found`, I1 oui, `cherchees` oui, rien d'écrit sur la carte."""
    recherches.candidats = Candidats()
    ecrire_reco(tmp_path / "recos", "src", carte())

    rapport = jouer(tmp_path, Fiches({}))

    assert rapport.cherchees == {("livre", "b-1")} and precedents(tmp_path)["Livres|b-1"]["raison"] == "no-isbn-found"
    assert "externalIds" not in lue(tmp_path)


def test_partiel_attend_ni_precedent_ni_cherchee_et_la_source_continue(tmp_path, recherches):
    """BnF en panne, aucun candidat : `partiel`. Mutation : retirer `partiel` de `attente` dans `resoudre` (un précédent
    est écrit et la carte compte comme cherchée), ou le faire arrêter la source (la seconde carte ne serait pas vue)."""
    recherches.candidats = Candidats((), ("BnF : réponse 503",))
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Autre livre"))

    rapport = jouer(tmp_path, Fiches({}))

    assert rapport.cherchees == set() and precedents(tmp_path) == {}
    assert [a[0] for a in recherches.appels] == [OSCAR, "Autre livre"]


def test_les_deux_sources_d_isbn_muettes_pour_un_livre_le_mettent_en_attente_sans_arreter_les_suivants(tmp_path, recherches):
    """R3 (revue F12, 14/12), plan § 5 corrigé : Google coupé et BnF en 503 sur le 2e livre : `partiel`, I1 non,
    `cherchees` non, et le 3e livre est encore cherché. Mutation : rendre `http-error` quand les deux sont muettes
    (la source s'arrête, le 3e livre n'est pas cherché, `PanneDeSource` levée)."""
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Panne"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-3"))
    recherches.candidats = [Candidats((ISBN,)), Candidats((), ("Google Books : quota épuisé", "BnF : réponse 503")),
                            Candidats((ISBN,))]

    rapport = jouer(tmp_path, Fiches({ISBN: fiche()}))

    assert rapport.cherchees == {("livre", "b-1"), ("livre", "b-3")} and precedents(tmp_path) == {}
    assert lue(tmp_path, "b-1")["links"][0]["url"] == CANONIQUE and lue(tmp_path, "b-2")["links"] == []
    assert lue(tmp_path, "b-3")["links"][0]["url"] == CANONIQUE
    assert [a[0] for a in recherches.appels] == [OSCAR, "Panne", OSCAR]


def test_les_deux_sources_d_isbn_muettes_plusieurs_livres_de_suite_arretent_la_source_et_le_disent(tmp_path, recherches):
    """Revue, tour 2 (14/12) : clé absente et BnF en 503 toute la journée finissaient en passe « réussie », sans alerte.
    Au livre où la recherche demande l'arrêt, la source s'arrête et `PanneDeSource` le dit ; aucun précédent, aucune
    carte « cherchée », le livre suivant n'est pas cherché. Mutation : ignorer `Candidats.arreter` (`partiel`)."""
    for i in range(1, 5):
        ecrire_reco(tmp_path / "recos", "src", carte(f"b-{i}", titre=f"Livre {i}"))
    muettes = ("Google Books : clé absente", "BnF : réponse 503")
    recherches.candidats = [Candidats((), muettes), Candidats((), muettes), Candidats((), muettes, arreter=True),
                            Candidats((ISBN,))]

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, Fiches({ISBN: fiche()}))

    assert "Livres : sources d'ISBN muettes sur plusieurs livres de suite" in str(exc.value)
    assert exc.value.cherchees == set() and precedents(tmp_path) == {}
    assert [a[0] for a in recherches.appels] == ["Livre 1", "Livre 2", "Livre 3"]


def test_une_panne_de_leslibraires_arrete_les_livres_et_garde_ce_qui_est_pose(tmp_path, recherches):
    """Seule la panne de Leslibraires.fr arrête la source (plan § 5) : panne, I1 non, `cherchees` non. Mutation :
    `http-error` compté comme refus (précédent, `cherchees`)."""
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Panne"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-3", titre="Après la panne"))
    recherches.candidats = [Candidats((ISBN,)), Candidats((AUTRE_ISBN,)), Candidats((ISBN,))]

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, Fiches({ISBN: fiche(), AUTRE_ISBN: FausseReponse(status_code=403)}))

    assert "Livres : Leslibraires.fr : réponse 403" in str(exc.value) and "1 lien(s) posé(s) avant" in str(exc.value)
    assert exc.value.cherchees == {("livre", "b-1")} and precedents(tmp_path) == {}
    assert lue(tmp_path, "b-1")["links"][0]["url"] == CANONIQUE and lue(tmp_path, "b-3")["links"] == []
    assert [a[0] for a in recherches.appels] == [OSCAR, "Panne"]


def test_un_503_a_une_reprise_et_deux_503_sont_une_panne_sans_precedent(tmp_path, recherches):
    """Plan § 5 : 503 puis 200 = fiche juste ; 503 deux fois = panne (I1 non, `cherchees` non). Mutation : retirer la
    reprise de `_page` (le premier cas tombe en panne), ou compter la panne comme refus."""
    ecrire_reco(tmp_path / "recos", "src", carte())
    reprise = Fiches({ISBN: [FausseReponse(status_code=503), fiche()]})

    assert jouer(tmp_path, reprise).liens_poses == 1 and reprise.appels == [ISBN, ISBN]

    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Autre"))
    deux = Fiches({ISBN: [FausseReponse(status_code=503), FausseReponse(status_code=503)]})
    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, deux)
    assert "Livres : Leslibraires.fr : réponse 503" in str(exc.value) and exc.value.cherchees == frozenset()
    assert precedents(tmp_path) == {}


def test_une_panne_de_fiche_apres_une_premiere_fiche_juste_garde_le_lien_et_arrete_la_source(tmp_path, recherches):
    """Décision `ResolutionLivre.panne` (14/12) : la carte reçoit son lien et son ISBN, la panne arrête la source pour la
    suite du passage, la carte reste « cherchée ». Mutation : ne pas lire `panne` dans `resoudre` (la seconde carte
    serait cherchée, aucune panne levée)."""
    recherches.candidats = Candidats((ISBN, AUTRE_ISBN))
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Suivante"))
    session = Fiches({ISBN: fiche(), AUTRE_ISBN: FausseReponse(status_code=403)})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(tmp_path, session)

    assert "Livres : Leslibraires.fr : réponse 403 ; 1 lien(s) posé(s) avant" in str(exc.value)
    assert exc.value.cherchees == {("livre", "b-1")} and precedents(tmp_path) == {}
    assert lue(tmp_path)["links"][0]["url"] == CANONIQUE and lue(tmp_path)["externalIds"]["isbn"] == ISBN
    assert [a[0] for a in recherches.appels] == [OSCAR]
    # « ISBN-MULTI A », revue, tour 1, R1 : la liste est incomplète (la panne a coupé la recherche des fiches) ; elle ne
    # s'écrit pas, la reprise (`isbn_reprise`) la complétera. Mutation : `incomplete` retiré de `_ecrire_isbn`.
    assert "isbns" not in lue(tmp_path)["externalIds"]


def test_une_source_d_isbn_en_panne_ecrit_l_isbn_du_lien_mais_pas_la_liste_et_la_carte_reste_candidate_a_la_reprise(
        tmp_path, recherches):
    """« ISBN-MULTI A », revue, tour 1, R1 : Google répond, la BnF est muette ; deux fiches passent, mais une
    troisième édition, vue par la BnF, manque peut-être. Le lien est juste, donc `isbn` s'écrit ; la liste tronquée ne
    s'écrit pas (elle ne serait jamais complétée : la carte a un `isbn`, la passe ne la revoit plus). Mutation :
    `incomplete` retiré de `_ecrire_isbn` ; ou `pannes_sources` non rempli par `livres_libraire.chercher`."""
    recherches.candidats = Candidats((ISBN, AUTRE_ISBN), ("BnF : réponse 503",))
    ecrire_reco(tmp_path / "recos", "src", carte())

    rapport = jouer(tmp_path, Fiches({ISBN: fiche(), AUTRE_ISBN: fiche(FICHE.replace(ISBN, AUTRE_ISBN))}))

    assert rapport.liens_poses == 1 and lue(tmp_path)["externalIds"] == {"isbn": ISBN}


def test_isbn_page_absente_puis_isbn_pose_par_l_editeur_la_carte_est_cherchee_de_nouveau(tmp_path, recherches):
    """Remarque 3 du plan : l'ISBN entre dans l'empreinte. Mutation : retirer l'ISBN de `_empreinte` (la troisième
    passe verrait un précédent frais et ne chercherait pas)."""
    chemin = ecrire_reco(tmp_path / "recos", "src", carte())
    session = Fiches({ISBN: [FausseReponse(status_code=404), fiche()]})

    jouer(tmp_path, session)
    assert precedents(tmp_path)["Livres|b-1"]["raison"] == "isbn-page-absent" and session.appels == [ISBN]

    jouer(tmp_path, session)  # même carte, même empreinte : non recherchée
    assert session.appels == [ISBN] and len(recherches.appels) == 1

    reco = lue(tmp_path)
    reco["externalIds"] = {"isbn": ISBN}  # l'éditeur pose l'ISBN : une autre empreinte
    chemin.write_text(json.dumps(reco), encoding="utf-8")
    assert jouer(tmp_path, session).liens_poses == 1
    assert session.appels == [ISBN, ISBN] and len(recherches.appels) == 1  # direct à la fiche, sans Google ni BnF


@pytest.mark.parametrize(("ancien", "nouveau", "raison"), [
    ("<td>Broché</td>", "<td>Livre audio</td>", "format-exclu"),
    ("    Oscar et la dame rose\n", "    Un autre titre\n", "page-mismatch"),
])
def test_une_fiche_qui_ne_passe_pas_est_un_refus_retenu_et_cherchee(tmp_path, recherches, ancien, nouveau, raison):
    """Mutation : retirer le format (ou le titre) du jugement de la fiche, ou ne pas retenir le refus."""
    assert FICHE.count(ancien) >= 1
    ecrire_reco(tmp_path / "recos", "src", carte())

    rapport = jouer(tmp_path, Fiches({ISBN: fiche(FICHE.replace(ancien, nouveau))}))

    assert rapport.liens_poses == 0 and rapport.cherchees == {("livre", "b-1")}
    assert precedents(tmp_path)["Livres|b-1"]["raison"] == raison and lue(tmp_path)["links"] == []


def test_google_se_coupe_pour_un_passage_et_pas_pour_le_suivant(tmp_path, recherches):
    """Une instance de recherche par passage : le « Google coupé » ne survit pas. Mutation : créer la recherche à
    l'import (une seule instance pour tous les passages)."""
    recherches.candidats = Candidats()
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Autre"))

    jouer(tmp_path, Fiches({}))
    assert recherches.cles == [CLE] and len(recherches.appels) == 2  # une instance pour les deux cartes

    jouer(tmp_path, Fiches({}), quand=JOUR + timedelta(days=31))  # les précédents ont expiré
    assert recherches.cles == [CLE, CLE] and len(recherches.appels) == 4


def test_la_cle_absente_est_dite_sans_chemin_et_la_cle_presente_n_est_jamais_ecrite(tmp_path, recherches, monkeypatch,
                                                                                 caplog):
    """Mutation : laisser passer le `RuntimeError` de `cle_api` (son texte cite un chemin de l'hôte), ou journaliser
    la clé."""
    ecrire_reco(tmp_path / "recos", "src", carte())
    with caplog.at_level(logging.DEBUG):
        jouer(tmp_path, Fiches({ISBN: fiche()}))
    assert CLE not in caplog.text and CLE not in (tmp_path / "recos" / "src" / "b-1.json").read_text(encoding="utf-8")

    def sans_cle(_nom):
        raise RuntimeError("clé absente : voir C:/Users/quelquun/.reco.env")
    monkeypatch.setattr(enrich_tmdb, "cle_api", sans_cle)
    caplog.clear()
    recherches.candidats = Candidats()
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Autre"))
    with caplog.at_level(logging.DEBUG):
        jouer(tmp_path, Fiches({}), quand=JOUR + timedelta(days=40))
    assert recherches.cles == [CLE, ""] and "C:/Users" not in caplog.text


@pytest.mark.parametrize("rejete", [CANONIQUE, "https://www.libraires-ensemble.com/livre/9782226135025/oscar"])
def test_un_lien_de_libraire_rejete_la_carte_n_est_pas_cherchee_et_son_reste_a_sa_raison(tmp_path, recherches, rejete):
    """Règle 6 : zéro appel, ni précédent ni `cherchees`. Mutation : retirer le contrôle de `famille_rejetee` de `servie`
    (la carte serait cherchée), ou limiter `famille_rejetee` à l'hôte `leslibraires.fr` (le second cas)."""
    ecrire_reco(tmp_path / "recos", "src", carte(linksRejected=[rejete]))
    session = Fiches({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and recherches.appels == [] and rapport.cherchees == set() and rapport.vues == 0
    assert precedents(tmp_path) == {} and lue(tmp_path)["links"] == []
    assert sl.famille_rejetee(lue(tmp_path), "libraire") is True


def test_seul_un_rejet_de_libraire_ecarte_la_carte_et_un_lien_de_libraire_present_la_laisse_nue(tmp_path, recherches):
    """Mutation : `famille_rejetee` vrai pour tout rejet (le rejet d'une page YouTube écarterait le livre) ; ne pas
    tenir compte de la famille des liens présents (la carte déjà servie par un autre libraire serait cherchée)."""
    assert sl.famille_rejetee({"linksRejected": ["https://www.youtube.com/watch?v=abc"]}, "libraire") is False
    assert sl.famille_rejetee({}, "libraire") is False
    ecrire_reco(tmp_path / "recos", "src", carte(links=[{"url": "https://www.libraires-ensemble.com/livre/1/x"}]))
    session = Fiches({})

    rapport = jouer(tmp_path, session)

    assert session.appels == [] and rapport.vues == 0


@pytest.mark.parametrize(("qid", "adresse", "defaut", "liste"), [
    ("9782226135026", CANONIQUE, "ISBN sans clé valide", None),
    (ISBN, "https://www.amazon.fr/livre/483883-oscar", "adresse hors d'une fiche Leslibraires.fr", None),
    (ISBN, "https://www.leslibraires.fr/ebook/483883-oscar", "adresse hors d'une fiche Leslibraires.fr", None),
    # « ISBN-MULTI A » : les trois défauts de la liste, `qid` juste (plan § 4, F17)
    (ISBN, CANONIQUE, "n'est pas un ISBN-13 à clé juste", (ISBN, "9782253009994")),
    (ISBN, CANONIQUE, "un ISBN en double", (ISBN, AUTRE_ISBN, ISBN)),
    (ISBN, CANONIQUE, "le premier ISBN de la liste n'est pas celui du lien", (AUTRE_ISBN, ISBN)),
])
def test_une_donnee_cassee_juste_avant_l_ecriture_n_ecrit_rien_ni_precedent_ni_cherchee(
        tmp_path, recherches, monkeypatch, caplog, qid, adresse, defaut, liste):
    """F17, plan § 5 : le contrôle joue avant I2 (carte écrite) et avant I1 (précédent). Mutation : retirer
    `controler` de la source Livres, ou l'un de ses contrôles (dont, pour la liste, l'appel de `controler_isbns` ou
    la clé, le doublon et le premier ISBN)."""
    cassee = ll.ResolutionLivre((Lien("leslibraires", "buy", "indie", "Leslibraires.fr", adresse),), RAISON_OK, qid=qid,
                                isbn=liste or (qid,))
    monkeypatch.setattr(ll, "chercher", lambda *a, **k: cassee)
    chemin = ecrire_reco(tmp_path / "recos", "src", carte())
    avant = chemin.read_bytes()

    with caplog.at_level(logging.WARNING):
        rapport = jouer(tmp_path, Fiches({}))

    assert chemin.read_bytes() == avant and precedents(tmp_path) == {}
    assert rapport.cherchees == set() and rapport.liens_poses == 0 and defaut in caplog.text


def test_le_controle_refuse_une_adresse_rejetee_ou_un_lien_de_libraire_deja_present():
    """F11 et plan § 5 : ces deux contrôles gardent l'écriture si la visée (`servie`) a été contournée. Mutation :
    retirer la comparaison par `cle_sure`, ou le contrôle de famille. raccourci : `cle_sure` ne ramène pas deux
    écritures d'une fiche Leslibraires (http, sans `www`) à la même clé ; seule l'adresse identique est reconnue."""
    res = ll.ResolutionLivre((Lien("leslibraires", "buy", "indie", "Leslibraires.fr", CANONIQUE),), RAISON_OK, qid=ISBN,
                             isbn=(ISBN,))
    rejetee = {"externalIds": {}, "linksRejected": [CANONIQUE]}
    assert sl._controler_livre(rejetee, res) == "adresse rejetée par l'éditeur"
    present = {"externalIds": {}, "links": [{"url": "https://www.libraires-ensemble.com/livre/1/x"}]}
    assert sl._controler_livre(present, res) == "la carte porte déjà un lien de libraire"
    assert sl._controler_livre({"externalIds": {}}, res) == ""


def test_le_compte_annonce_est_celui_des_liens_pas_des_cartes_vues_ni_cherchees(tmp_path, recherches):
    """F8 : trois cartes vues, deux cherchées, un seul lien posé et un seul fichier écrit. Mutation : annoncer `vues`
    ou `len(cherchees)` à la place de `liens_poses`."""
    recherches.candidats = [Candidats((ISBN,)), Candidats()]  # la troisième carte, sans créateur, ne cherche rien
    ecrire_reco(tmp_path / "recos", "src", carte("b-1"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-2", titre="Sans piste"))
    ecrire_reco(tmp_path / "recos", "src", carte("b-3", titre="Sans créateur", createur=None))

    rapport = jouer(tmp_path, Fiches({ISBN: fiche()}))

    assert (rapport.vues, len(rapport.cherchees), rapport.liens_poses, rapport.ecrites) == (3, 3, 1, 1)


def test_sans_precedents_la_relance_cherche_chaque_jour_et_n_ecrit_aucun_fichier(tmp_path, recherches):
    """Plan § 5 (sorties annoncées) : `precedents=False` ni lit ni n'écrit. Mutation : ignorer l'argument (le refus de la
    veille bloquerait la relance, et `--apercu` écrirait le fichier)."""
    recherches.candidats = Candidats()
    ecrire_reco(tmp_path / "recos", "src", carte())
    jouer(tmp_path, Fiches({}))  # le précédent de la veille
    assert precedents(tmp_path)["Livres|b-1"]["raison"] == "no-isbn-found"
    avant = (tmp_path / "precedents.json").read_bytes()

    jouer(tmp_path, Fiches({}), precedents=False)

    assert len(recherches.appels) == 2 and (tmp_path / "precedents.json").read_bytes() == avant
    autre = tmp_path / "autre"
    ecrire_reco(autre / "recos", "src", carte())
    sl.run(root=autre / "recos", session=Fiches({}), source="src", apply=True, sources=[sl.LIVRES],
           precedent=autre / "p.json", maintenant=lambda: JOUR, precedents=False)
    assert not (autre / "p.json").exists()
