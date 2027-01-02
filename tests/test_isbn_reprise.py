"""Tests de `tools/isbn_reprise.py` : la reprise des livres validés qui n'ont qu'un ISBN (« ISBN-1 B », 16/12/2026).

Voisin étendu : `test_ecrire_oeuvre.py` (corpus d'essai en `tmp_path`, fiche et cartes, comme `test_ecrire_oeuvre_cas.py`
pour ses ISBN) ; ce fichier est neuf parce que l'outil n'a pas de voisin (il enchaîne la recherche des livres et
`ecrire_oeuvre`). La recherche est une doublure de `livres_libraire.chercher` : aucun réseau. Les attendus sont en
dur (F6) ; « rien n'a été écrit » se prouve sur les octets des fichiers (F13 : l'outil n'écrit lui-même aucun fichier,
tout passe par `ecrire_oeuvre`). Chaque test cite la mutation qui le rend rouge.
"""
# ruff: noqa: F811 (les fixtures `corpus` et les aides viennent du fichier voisin)
from __future__ import annotations

import pytest

import isbn_reprise as ir
import livres_libraire as ll
from requalifier_mention import VerrouAbsent
from review_lock import acquire_pipeline_lock
from test_ecrire_oeuvre import (  # noqa: F401 (corpus : la fixture)
    SOURCE,
    carte,
    corpus,
    fiche,
    lire,
)
from test_ecrire_oeuvre_cas import A, B, C
from wikidata_matching import RAISON_HTTP_ERROR, RAISON_OK, Lien

MAUVAISE_CLE = "9782070360025"  # A, dernier chiffre changé
LIVRE = {"title": "Le livre", "creator": "Une autrice", "types": ["livre"]}
ADRESSE = "https://www.leslibraires.fr/livre/1-le-livre-une-autrice-un-editeur"
EXTERNES = {"isbn": A}
UN_ENRICHI = (
    "Reprise des ISBN : 1 livre(s) vu(s) ; 1 enrichi(s) ; 0 inchangé(s) ; 0 dont l'ISBN actuel manque aux éditions ; "
    "0 en panne réseau ; 0 refusé(s).")


class Doublure:
    """Remplace `chercher` : la réponse est choisie par titre, les appels sont notés."""

    def __init__(self, reponses):
        self.reponses, self.appels = reponses, []

    def __call__(self, _session, titre, createur, type_, externes):
        self.appels.append((titre, createur, type_, externes))
        return self.reponses[titre]


def editions(*isbns, **plus) -> ll.ResolutionLivre:
    return ll.ResolutionLivre((Lien("leslibraires", "buy", "indie", "Leslibraires.fr", ADRESSE),), RAISON_OK,
                              qid=isbns[0], isbn=isbns, **plus)


def un_livre(corpus, iid="abc12345", cartes=("ubm-1", "ubm-2"), titre="Le livre", **plus):
    """La fiche d'un livre qui a l'ISBN A, et ses cartes validées ; rend les chemins (fiche d'abord)."""
    commun = {"title": titre, "creator": "Une autrice", "types": ["livre"], "externalIds": dict(EXTERNES), **plus}
    return [fiche(corpus, iid, **commun), *(carte(corpus, rid, iid=iid, **commun) for rid in cartes)]


def octets(chemins) -> dict:
    return {p: p.read_bytes() for p in chemins}


def test_un_livre_a_plusieurs_editions_recoit_sa_liste_isbn_actuel_en_tete_sur_la_fiche_et_ses_cartes(corpus):
    """Un livre, trois fichiers : le compte du message dit les fichiers, pas les livres (F8). Mutation : l'ensemble pris
    dans l'ordre de la recherche (l'ISBN actuel n'est plus en tête), ou `ecrire_oeuvre` jamais appelée."""
    chemins = un_livre(corpus)
    d = Doublure({"Le livre": editions(B, A, C)})

    with acquire_pipeline_lock():
        rapport = ir.reprendre(source=SOURCE, ecrire=True, chercher=d)

    for p in chemins:
        assert lire(p)["externalIds"] == {"isbn": A, "isbns": f"{A} {B} {C}"}
    assert d.appels == [("Le livre", "Une autrice", "livre", {})]  # la recherche n'a pas l'ISBN : elle cherche les éditions
    assert ir.message(rapport, ecrire=True).splitlines()[:3] == [
        UN_ENRICHI,
        "Écrit : 1 fiche(s) et 2 carte(s).",
        f"  enrichi : ubm-1 : {A} {B} {C}"]


def test_l_apercu_ne_touche_a_aucun_fichier_et_le_dit(corpus):
    """Mutation : `simuler=not ecrire` devenu `simuler=False` (l'aperçu écrit : sans verrou il lève, avec il écrit)."""
    chemins = un_livre(corpus)
    avant = octets(chemins)

    rapport = ir.reprendre(source=SOURCE, chercher=Doublure({"Le livre": editions(A, B)}))

    assert octets(chemins) == avant
    assert ir.message(rapport, ecrire=False).splitlines()[:2] == [
        UN_ENRICHI,
        "Aperçu, rien n'a été écrit : 1 fiche(s) et 2 carte(s) le seraient (--ecrire)."]


@pytest.mark.parametrize(("trouvees", "ligne"), [
    (editions(B, C), f"  ISBN actuel absent : ubm-1 : {A} absent des éditions trouvées ({B}, {C})"),
    (ll.ResolutionLivre((), "no-isbn-found"), f"  ISBN actuel absent : ubm-1 : {A} absent des éditions trouvées (no-isbn-found)"),
    (editions(A), None),
])
def test_un_isbn_actuel_absent_ou_seul_ne_change_rien_et_le_rapport_le_nomme(corpus, trouvees, ligne):
    """Jamais un remplacement. Mutation : le contrôle `actuel not in trouves` retiré (« B C » ou « A B C » écrit), ou
    `len(ensemble) == 1` retiré (la liste « A » est écrite sur un livre qui n'a pas d'autre édition)."""
    chemins = un_livre(corpus)
    avant = octets(chemins)

    with acquire_pipeline_lock():
        rapport = ir.reprendre(source=SOURCE, ecrire=True, chercher=Doublure({"Le livre": trouvees}))

    assert octets(chemins) == avant
    assert (len(rapport.absents), len(rapport.inchanges), len(rapport.enrichis)) == ((1, 0, 0) if ligne else (0, 1, 0))
    if ligne:
        assert ligne in ir.message(rapport, ecrire=True).splitlines()
    assert ir.message(rapport, ecrire=True).splitlines()[1] == "Écrit : 0 fiche(s) et 0 carte(s)."


@pytest.mark.parametrize(("panne", "texte"), [
    (ll.ResolutionLivre((), RAISON_HTTP_ERROR, detail="Leslibraires.fr : coupure réseau"), "Leslibraires.fr : coupure réseau"),
    (ll.ResolutionLivre((), ll.RAISON_PARTIEL, detail="Google : muet"), "Google : muet"),
    (editions(A, B, panne="coupure après une fiche juste"), "coupure après une fiche juste"),
    # « ISBN-MULTI A », revue, tour 1, R1 : une source d'ISBN muette rend la raison `ok` avec une liste tronquée ; le
    # livre ne serait plus jamais candidat une fois la liste écrite.
    (editions(A, B, pannes_sources=("BnF : réponse 503",), detail="BnF : réponse 503"), "BnF : réponse 503"),
])
def test_une_panne_saute_le_livre_le_nomme_et_les_autres_continuent(corpus, panne, texte, capsys):
    """Une liste incomplète (panne après une première fiche juste, ou source d'ISBN muette) n'est jamais écrite. Mutation :
    `panne` retirée de la condition (la liste partielle est écrite), `pannes_sources` retiré (idem, 4e cas),
    `RAISON_HTTP_ERROR` ou `RAISON_PARTIEL` retirés (le livre devient « absent »), code de sortie 0 malgré la panne."""
    en_panne = un_livre(corpus, cartes=("ubm-1",))
    autre = un_livre(corpus, "def67890", ("ubm-3",), titre="L'autre livre")
    avant = octets(en_panne)
    d = Doublure({"Le livre": panne, "L'autre livre": editions(A, C)})

    code = ir.main(["--source", SOURCE, "--ecrire"], chercher=d)  # `main` prend le verrou lui-même

    assert code == 1 and octets(en_panne) == avant
    assert [lire(p)["externalIds"] for p in autre] == [{"isbn": A, "isbns": f"{A} {C}"}] * 2
    sortie = capsys.readouterr().out.splitlines()
    assert sortie[1:3] == ["Écrit : 1 fiche(s) et 1 carte(s).", f"  enrichi : ubm-3 : {A} {C}"]
    assert f"  panne réseau : ubm-1 : {texte}" in sortie


def test_seuls_les_livres_valides_avec_un_isbn_sans_liste_sont_cherches_une_fois_par_oeuvre(corpus):
    """La doublure n'a qu'une réponse : tout autre titre lèverait `KeyError`. Mutation : le filtre `validated`, le filtre
    `livre`, l'exigence d'un `isbn`, l'exclusion d'un `isbns` présent, ou le regroupement par œuvre (deux appels)."""
    un_livre(corpus)  # deux cartes d'une même œuvre : une seule recherche
    carte(corpus, "ubm-4", iid=None, status="draft", **LIVRE, externalIds=EXTERNES)
    carte(corpus, "ubm-5", iid=None, **{**LIVRE, "types": ["film"], "title": "Un film"}, externalIds=EXTERNES)
    carte(corpus, "ubm-6", iid=None, **{**LIVRE, "title": "Sans isbn"}, externalIds={})
    carte(corpus, "ubm-7", iid=None, **{**LIVRE, "title": "Déjà une liste"}, externalIds={"isbn": A, "isbns": f"{A} {B}"})
    d = Doublure({"Le livre": editions(A)})

    rapport = ir.reprendre(source=SOURCE, chercher=d)

    assert [a[0] for a in d.appels] == ["Le livre"] and rapport.vus == 1


def test_des_isbn_differents_ou_une_liste_deja_la_ne_cherchent_rien_et_n_ecrivent_rien(corpus):
    """Mutation : la comparaison des `isbn` des copies retirée (la liste est écrite sur une carte qui a un autre ISBN) ;
    la liste d'une copie ignorée (elle serait remplacée)."""
    discordants = un_livre(corpus, cartes=("ubm-1",))
    discordants.append(carte(corpus, "ubm-2", **LIVRE, externalIds={"isbn": B}))
    deja = un_livre(corpus, "def67890", ("ubm-3",), titre="L'autre livre")
    # la fiche porte déjà une liste ; ses cartes ne l'ont pas encore
    fiche(corpus, "def67890", **{**LIVRE, "title": "L'autre livre", "externalIds": {"isbn": A, "isbns": f"{A} {C}"}})
    avant = octets([*discordants, *deja])
    d = Doublure({})

    rapport = ir.reprendre(source=SOURCE, chercher=d)

    assert d.appels == [] and octets([*discordants, *deja]) == avant
    assert rapport.refus == [f"ubm-1 : ISBN différents sur la fiche et ses cartes ({A}, {B}) : rien d'écrit"]
    assert rapport.inchanges == ["ubm-3 : une liste existe déjà"]


def test_un_livre_sans_mention_ou_sans_fiche_est_refuse_et_nomme(corpus):
    """Mutation : `item_id is None` ou `fiche is None` retiré (la carte passe à la recherche ou à l'écriture)."""
    carte(corpus, "ubm-1", iid=None, **{**LIVRE, "title": "Orphelin"}, externalIds=EXTERNES)  # validée, sans mention
    carte(corpus, "ubm-2", iid="zzz99999", **{**LIVRE, "title": "Sans fiche"}, externalIds=EXTERNES)  # mention, pas de fiche
    d = Doublure({})

    rapport = ir.reprendre(source=SOURCE, chercher=d)

    assert d.appels == []
    assert rapport.refus == ["ubm-1 : aucune fiche (pas de mention) : rien d'écrit",
                             "ubm-2 : fiche zzz99999 absente : rien d'écrit"]


def test_une_liste_mal_formee_est_refusee_avant_toute_ecriture(corpus):
    """F17 : l'ISBN à la clé fausse vient de la recherche, juste avant l'écriture. Mutation : `controler_isbns` retiré de
    l'outil (le refus vient alors d'`ecrire_oeuvre`, avec un autre texte : `liste refusée` disparaît)."""
    chemins = un_livre(corpus)
    avant = octets(chemins)

    with acquire_pipeline_lock():
        rapport = ir.reprendre(source=SOURCE, ecrire=True, chercher=Doublure({"Le livre": editions(A, MAUVAISE_CLE)}))

    assert octets(chemins) == avant and len(rapport.enrichis) == 0
    assert len(rapport.refus) == 1 and rapport.refus[0].startswith("ubm-1 : liste refusée (isbns : « 9782070360025 »")


def test_ecrire_sans_le_verrou_s_arrete_avant_tout_appel_reseau(corpus):
    """Mutation : `exiger_verrou` retiré de `reprendre` (la recherche a lieu avant que l'écriture ne refuse)."""
    chemins = un_livre(corpus)
    avant = octets(chemins)
    d = Doublure({"Le livre": editions(A, B)})

    with pytest.raises(VerrouAbsent):
        ir.reprendre(source=SOURCE, ecrire=True, chercher=d)

    assert d.appels == [] and octets(chemins) == avant


def test_un_fichier_de_carte_illisible_est_nomme_et_rien_n_est_cherche_ni_ecrit(corpus):
    """F4 : un fichier cassé de la source est nommé, et les livres de la source ne sont pas touchés (leurs copies ne se
    lisent plus : `copies` refuse). Mutation : l'exception de lecture laissée passer (la reprise s'arrête sans rapport)."""
    (corpus / "recos" / SOURCE / "0.json").write_text("{", encoding="utf-8")
    chemins = un_livre(corpus, cartes=("ubm-1",))
    avant = octets(chemins)
    d = Doublure({})

    rapport = ir.reprendre(source=SOURCE, chercher=d)

    assert d.appels == [] and octets(chemins) == avant and rapport.enrichis == []
    assert rapport.refus[0].startswith("0.json : fichier illisible (") and len(rapport.refus) == 2
    assert rapport.refus[1].startswith("ubm-1 : copies illisibles (carte illisible 0.json")


def test_main_est_un_apercu_par_defaut_et_ne_prend_le_verrou_que_pour_ecrire(corpus, capsys):
    """Mutation : `--ecrire` ignoré (rien n'est écrit), ou l'aperçu qui écrit ; code 0 quand rien ne reste à lire."""
    chemins = un_livre(corpus)
    avant = octets(chemins)
    d = Doublure({"Le livre": editions(A, B)})

    assert ir.main(["--source", SOURCE], chercher=d) == 0
    assert octets(chemins) == avant and "Aperçu, rien n'a été écrit : 1 fiche(s) et 2 carte(s)" in capsys.readouterr().out

    assert ir.main(["--source", SOURCE, "--ecrire"], chercher=d) == 0
    assert [lire(p)["externalIds"]["isbns"] for p in chemins] == [f"{A} {B}"] * 3
    assert "Écrit : 1 fiche(s) et 2 carte(s)." in capsys.readouterr().out
