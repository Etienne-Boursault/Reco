"""Tests de la fiche Leslibraires.fr (T2 de la PR 4 des liens, plan `pr-liens-livres.md`, § 4 règles 3 à 5 et § 5).

`leslibraires_fiche_oscar.html` est la vraie fiche de l'ISBN 9782226135025, relevée le 14/12/2026 sans clé (User-Agent
honnête, aucun contournement ; recherche 302 -> `/article/<ISBN>` 301 -> `/livre/483883-…` 200), réduite de 1 161 à
128 lignes (la garde des 500 lignes compte les `.html`) : en-tête, fils de catégories, caractéristiques, titre,
auteur, autre version ; le reste de la page (menus, scripts, pied) n'est pas lu par le module. Les cas de refus la
modifient par un remplacement vérifié ; la page de résultats, le 503, le 403 et le défi sont écrits à la main (la
recherche d'un ISBN inconnu, 302 vers `/article/…`, n'a pas été suivie : la limite de requêtes était atteinte). Aucun
réseau : une fausse session répond selon l'ISBN cherché ; les attendus sont écrits en dur (F6). Chaque test cite la
mutation qui le rend rouge.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest
import requests

import livres_libraire as ll
from _liens_fakes import FausseReponse
from livres_isbn import USER_AGENT, Candidats

FIXTURES = Path(__file__).parent.parent / "fixtures" / "liens" / "livres"
FICHE = (FIXTURES / "leslibraires_fiche_oscar.html").read_bytes().decode("utf-8")
OSCAR, SCHMITT = "Oscar et la dame rose", "Éric-Emmanuel Schmitt"
ISBN, AUTRE_ISBN, TROISIEME = "9782226135025", "9782253009993", "9782070360024"
CANONIQUE = "https://www.leslibraires.fr/livre/483883-oscar-et-la-dame-rose-eric-emmanuel-schmitt-albin-michel"
CLE = "cle-de-test-AIzaSyXXXX"
UN_CANDIDAT = Candidats((ISBN,))


class Session:
    """Répond selon le `q` de la recherche : une réponse, une `Exception`, ou une liste consommée dans l'ordre."""

    def __init__(self, pages):
        self.pages, self.appels = dict(pages), []

    def get(self, url, params=None, headers=None, timeout=None):
        self.appels.append({"url": url, "params": params, "headers": headers})
        page = self.pages[params["q"]]
        page = page.pop(0) if isinstance(page, list) else page
        if isinstance(page, Exception):
            raise page
        return page


class Recherche:
    def __init__(self, candidats=UN_CANDIDAT):
        self.candidats, self.appels = candidats, []

    def chercher(self, titre, createur):
        self.appels.append((titre, createur))
        return self.candidats


def _fiche(texte=FICHE, url=CANONIQUE) -> FausseReponse:
    return FausseReponse(texte=texte, url=url)


def _modifiee(ancien: str, nouveau: str) -> str:
    assert FICHE.count(ancien) >= 1, ancien
    return FICHE.replace(ancien, nouveau)


def _chercher(pages, candidats=UN_CANDIDAT, titre=OSCAR, createur=SCHMITT, isbn=None, pause=0):
    session, recherche, pauses = Session(pages), Recherche(candidats), []
    res = ll.chercher(session, recherche, titre, createur, isbn=isbn, pause=pause, dormir=pauses.append)
    return res, session, recherche, pauses


def _adresses(res) -> list[str]:
    return [lien.url for lien in res.liens]


def test_la_fixture_est_la_vraie_fiche_en_lf_et_sans_cle():
    """Mutation : convertir la fixture en CRLF (F13), ou y coller un en-tête de clé."""
    brut = (FIXTURES / "leslibraires_fiche_oscar.html").read_bytes()
    assert b"\r" not in brut and b"X-Goog" not in brut and b"AIza" not in brut
    assert 'itemprop="gtin13" content="9782226135025"' in FICHE


def test_la_fiche_juste_pose_l_adresse_canonique_du_site_et_l_isbn_retenu():
    """Adresse résolue avec un suivi de campagne : le lien est la canonique. Mutation : écrire l'adresse résolue
    ou demandée, ou changer le libellé, le genre ou l'éthique."""
    resolue = CANONIQUE + "?utm_source=x"
    res, session, _, _ = _chercher({ISBN: _fiche(url=resolue)})
    assert res.raison == "ok" and res.qid == ISBN and res.preuve == "isbn+fiche"
    assert _adresses(res) == [CANONIQUE]
    lien = res.liens[0].as_link()
    assert lien == {"kind": "buy", "ethics": "indie", "label": "Leslibraires.fr", "url": CANONIQUE}
    assert session.appels == [{"url": "https://www.leslibraires.fr/recherche/", "params": {"q": ISBN},
                               "headers": {"User-Agent": USER_AGENT}}]


@pytest.mark.parametrize(("ancien", "nouveau", "titre", "createur", "raison"), [
    ('itemprop="gtin13" content="9782226135025"', 'itemprop="gtin13" content="9782226135026"',
     OSCAR, SCHMITT, "page-mismatch"),
    ("", "", "Oscar et la dame en rose", SCHMITT, "page-mismatch"),
    ("", "", OSCAR, "Pierre Martin", "page-mismatch"),
    ('itemprop="author"', 'itemprop="editor"', OSCAR, SCHMITT, "page-mismatch"),
    ("<td>Broché</td>", "<td>Livre audio</td>", OSCAR, SCHMITT, "format-exclu"),
    ("<td>Broché</td>", "<td></td>", OSCAR, SCHMITT, "format-exclu"),
    ("Théâtre", "Bandes dessinées", OSCAR, SCHMITT, "format-exclu"),
    ("Théâtre", "Manga", OSCAR, SCHMITT, "format-exclu"),
], ids=["gtin", "titre", "auteur", "auteur-absent", "audio", "format-absent", "bd", "manga"])
def test_une_fiche_qui_ne_dit_pas_ce_livre_ne_passe_pas(ancien, nouveau, titre, createur, raison):
    """Mutation : retirer le contrôle de `gtin13`, du titre strict (similarité), de l'auteur (`itemprop`), du format
    (liste fermée, absence comprise) ou du fil de catégories."""
    res = _chercher({ISBN: _fiche(_modifiee(ancien, nouveau))}, titre=titre, createur=createur)[0]
    assert (res.liens, res.raison) == ((), raison)


@pytest.mark.parametrize("format_", ["Broché", "Poche", "Relié", "Cartonné"])
def test_les_quatre_formats_imprimes_passent(format_):
    """Mutation : retirer un format de la liste fermée."""
    res = _chercher({ISBN: _fiche(_modifiee("<td>Broché</td>", f"<td>{format_}</td>"))})[0]
    assert res.raison == "ok"


@pytest.mark.parametrize("url", [
    "https://www.leslibraires.fr/recherche/?q=9782226135025",
    "https://www.leslibraires.fr/ebook/9782226197368/oscar-et-la-dame-rose-eric-emmanuel-schmitt-albin-michel",
    "https://www.exemple.fr/livre/483883-oscar-et-la-dame-rose",
])
def test_une_page_de_resultats_un_ebook_ou_un_autre_site_ne_passent_pas(url):
    """Même corps que la vraie fiche, adresse résolue ailleurs. Mutation : retirer `sur_fiche`."""
    res = _chercher({ISBN: FausseReponse(texte=_modifiee("", ""), url=url)})[0]
    assert (res.liens, res.raison) == ((), "page-de-resultats")


def test_une_canonique_hors_de_livre_ne_passe_pas():
    """La page résolue est sous `/livre/`, mais déclare une autre adresse. Mutation : ne contrôler que l'adresse résolue."""
    res = _chercher({ISBN: _fiche(_modifiee(CANONIQUE + '">', "https://www.leslibraires.fr/ebooks/\">"))})[0]
    assert (res.liens, res.raison) == ((), "page-de-resultats")


def test_pas_de_page_pour_l_isbn_refus_isbn_page_absent():
    """Mutation : traiter un 404 en panne, ou en fiche juste."""
    res = _chercher({ISBN: FausseReponse(status_code=404, texte="introuvable")})[0]
    assert (res.liens, res.raison) == ((), "isbn-page-absent")


def _fiche_de(isbn: str, numero: str) -> FausseReponse:
    """La vraie fiche, rendue pour un autre ISBN et une autre édition (adresse canonique propre)."""
    texte = _modifiee('content="9782226135025"', f'content="{isbn}"').replace("/livre/483883-", f"/livre/{numero}-")
    return _fiche(texte, CANONIQUE.replace("/483883-", f"/{numero}-"))


def test_isbn_multi_deux_editions_imprimees_passent_le_lien_est_le_premier_la_liste_les_deux_dans_l_ordre():
    """EDITIONS A + ISBN-MULTI A : la fiche du 3e candidat porte un autre ISBN et ne passe pas ; le doublon du premier
    n'est demandé qu'une fois. Mutation : s'arrêter à la première fiche juste (liste d'un ISBN) ; poser le lien de la
    dernière ; ne pas dédoublonner les candidats (4 appels) ; trier la liste."""
    pages = {AUTRE_ISBN: _fiche_de(AUTRE_ISBN, "111111"), ISBN: _fiche(), TROISIEME: _fiche()}
    res, session, _, pauses = _chercher(pages, Candidats((AUTRE_ISBN, ISBN, AUTRE_ISBN, TROISIEME)), pause=0.5)
    assert res.raison == "ok" and res.panne == ""
    assert res.isbn == (AUTRE_ISBN, ISBN) and res.qid == AUTRE_ISBN
    assert _adresses(res) == [CANONIQUE.replace("/483883-", "/111111-")]
    assert [a["params"]["q"] for a in session.appels] == [AUTRE_ISBN, ISBN, TROISIEME] and pauses == [0.5, 0.5]


@pytest.mark.parametrize(("panne", "detail"), [
    (FausseReponse(status_code=403), "Leslibraires.fr : réponse 403"),
    ([FausseReponse(status_code=503)] * 2, "Leslibraires.fr : réponse 503"),
    (requests.ConnectionError("coupure"), "Leslibraires.fr : coupure réseau"),
], ids=["403", "503-deux-fois", "coupure"])
def test_isbn_multi_une_panne_apres_une_fiche_juste_garde_le_lien_et_les_isbn_vus_et_dit_la_panne(panne, detail):
    """Le candidat suivant la panne n'est pas demandé. Mutation : rendre `http-error` malgré la fiche juste ; ignorer
    la panne (champ vide) ; continuer au candidat suivant."""
    res, session, _, _ = _chercher({ISBN: _fiche(), AUTRE_ISBN: panne, TROISIEME: _fiche()},
                                   Candidats((ISBN, AUTRE_ISBN, TROISIEME)))
    assert (res.raison, res.isbn, res.panne) == ("ok", (ISBN,), detail)
    assert _adresses(res) == [CANONIQUE] and res.qid == ISBN
    assert [a["params"]["q"] for a in session.appels][-1] == AUTRE_ISBN


def test_une_fiche_fausse_laisse_la_place_au_candidat_suivant_avec_une_pause_entre_les_deux():
    """Mutation : s'arrêter à la première fiche refusée ; pas de pause ; pause avant la première fiche."""
    pages = {ISBN: FausseReponse(status_code=404), AUTRE_ISBN: _fiche(),  # cette fiche porte un autre ISBN que celui demandé
             TROISIEME: _fiche(_modifiee('content="9782226135025"', 'content="9782070360024"'))}
    res, session, _, pauses = _chercher(pages, Candidats((ISBN, AUTRE_ISBN, TROISIEME)), pause=0.5)
    assert res.raison == "ok" and res.qid == TROISIEME and res.isbn == (TROISIEME,)
    assert [a["params"]["q"] for a in session.appels] == [ISBN, AUTRE_ISBN, TROISIEME] and pauses == [0.5, 0.5]


def test_la_raison_finale_est_la_plus_precise_format_puis_fiche_fausse_puis_resultats_puis_absence():
    """Mutation : rendre la raison du dernier candidat."""
    faux = _fiche()  # porte l'ISBN 9782226135025 : fausse pour AUTRE_ISBN
    audio = _fiche(_modifiee('content="9782226135025"', 'content="9782070360024"').replace("<td>Broché</td>", "<td>Livre audio</td>"))
    pages = {ISBN: FausseReponse(status_code=404), AUTRE_ISBN: faux, TROISIEME: audio}
    assert _chercher(pages, Candidats((ISBN, AUTRE_ISBN, TROISIEME)))[0].raison == "format-exclu"
    assert _chercher({**pages, TROISIEME: FausseReponse(status_code=404)},
                     Candidats((ISBN, AUTRE_ISBN, TROISIEME)))[0].raison == "page-mismatch"
    resultats = FausseReponse(texte="<html></html>", url="https://www.leslibraires.fr/recherche/?q=1")
    assert _chercher({ISBN: FausseReponse(status_code=404), AUTRE_ISBN: resultats},
                     Candidats((ISBN, AUTRE_ISBN)))[0].raison == "page-de-resultats"


# ===== Pannes : aucun contournement ========================================
def test_un_503_a_une_reprise_apres_une_attente_de_cinq_secondes_puis_la_fiche_passe():
    """Vu le 14/12 (503 puis 200), puis M3 (mesure F12 : 28 cartes sur 107 en 503 en rafale, pause d'une seconde trop
    courte). La pause entre fiches (0,5 ici) n'est pas l'attente de la reprise ; `dormir` est injecté, rien ne dort.
    Mutation : pas de reprise ; pas d'attente avant la reprise ; attendre `pause` au lieu de 5 s ; ramener l'attente à 1 s."""
    res, session, _, pauses = _chercher({ISBN: [FausseReponse(status_code=503), _fiche()]}, pause=0.5)
    assert res.raison == "ok" and len(session.appels) == 2 and pauses == [5.0]


# ===== Défaut de lecture de la mesure F12 (R1, M1, M2) ======================
def test_une_description_qui_dit_just_a_moment_n_est_pas_un_defi_anti_robots():
    """R1 : sur un 200, les mots du défi ne se lisent que dans `<title>`. Mutation : chercher « just a moment » ou
    « attention required » dans tout le corps."""
    description = '<p itemprop="description">Attendez, just a moment. Attention Required, dit le notaire.</p>\n<h1 class='
    res = _chercher({ISBN: _fiche(_modifiee("<h1 class=", description))})[0]
    assert res.raison == "ok" and _adresses(res) == [CANONIQUE]


@pytest.mark.parametrize("titre", ["Just a moment...", "Attention Required! | Cloudflare", "Access Denied"])
def test_un_defi_dans_le_titre_d_un_200_est_une_panne(titre):
    """Mutation : ne plus lire la balise `<title>` d'un 200 (le motif technique `challenge-platform` ne suffit pas)."""
    page = _modifiee("<title>Oscar et la dame rose - Éric-Emmanuel Schmitt - Leslibraires.fr</title>", f"<title>{titre}</title>")
    res = _chercher({ISBN: _fiche(page)})[0]
    assert (res.liens, res.raison, res.detail) == ((), "http-error", "Leslibraires.fr : défi anti-robots")


def test_un_livre_nomme_access_denied_n_est_pas_un_defi():
    """Constat 1 du tour 1 : le titre d'un livre qui commence par « Access Denied » n'arrête pas la passe. Mutation :
    chercher le motif n'importe où dans le titre."""
    page = _modifiee("<title>Oscar et la dame rose - Éric-Emmanuel Schmitt - Leslibraires.fr</title>",
                     "<title>Access Denied - Oscar et la dame rose - Éric-Emmanuel Schmitt - Leslibraires.fr</title>")
    res = _chercher({ISBN: _fiche(page)})[0]
    assert res.raison == "ok" and _adresses(res) == [CANONIQUE]


_AUTEUR_HABITUEL = ('<h2 class="product-details__author">De <a href="/personne/eric-emmanuel-schmitt/612205/" '
                    'itemprop="author" class="link">Éric-Emmanuel Schmitt</a></h2>')


@pytest.mark.parametrize(("auteur", "createur", "raison"), [
    ('<h2 class="product-details__author" itemprop="author">Éric-Emmanuel Schmitt</h2>', SCHMITT, "ok"),
    ('<h2 class="product-details__author" itemprop="author">Valérie Perrin</h2>', SCHMITT, "page-mismatch"),
    (('<h2 class="product-details__author">De <a href="/p/1/" itemprop="author">Marie Martin</a> et '
      '<a href="/p/2/" itemprop="author">Éric-Emmanuel Schmitt</a></h2>'), SCHMITT, "ok"),
    ('<span itemprop="author"><span>Éric-Emmanuel</span> <span>Schmitt</span></span>', SCHMITT, "ok"),
    ('<div itemprop="author"><div>Valérie</div><div>Perrin</div></div>', SCHMITT, "page-mismatch"),
    ('<span itemprop="creator author">Éric-Emmanuel Schmitt</span>', SCHMITT, "ok"),
], ids=["h2-sans-lien", "h2-autre-auteur", "deux-auteurs", "imbrique", "imbrique-autre-auteur", "itemprop-a-deux-valeurs"])
def test_m1_l_auteur_est_le_texte_de_l_element_qui_porte_itemprop_author(auteur, createur, raison):
    """M1 : 6 fiches sur 101 (France Loisirs) portent l'auteur sur un `<h2 itemprop="author">` sans lien (la forme
    habituelle, `De <a itemprop="author">`, est jouée par tous les autres tests). Revue, tour 2 (14/12) : un élément
    imbriqué dans l'auteur ne coupe pas son texte. Mutation : ne lire que `<a itemprop="author">` (le premier cas
    rougit) ; s'arrêter à la première balise fermante du même nom (le cas « imbrique » ne lit que « Éric-Emmanuel ») ;
    comparer `itemprop` en entier (un attribut microdata porte plusieurs propriétés : le dernier cas rougit)."""
    res = _chercher({ISBN: _fiche(_modifiee(_AUTEUR_HABITUEL, auteur))}, createur=createur)[0]
    assert res.raison == raison


@pytest.mark.parametrize(("entete", "titre"), [
    ('<a href="#">Oscar et la dame rose</a> Oscar et la dame rose', OSCAR),
    ('<a href="#">Oscar et la dame rose. Ou presque</a> Oscar et la dame rose', OSCAR),
    ('<a href="#">Oscar et la dame rose</a>', OSCAR),
    ('<a href="/serie/">Une série</a> — <a href="#">Oscar et la dame rose</a>', OSCAR),
    ('Tome 2 : <a href="#">Oscar et la dame rose</a>', OSCAR),
], ids=["serie-doublee", "serie-differente", "titre-seulement-en-lien", "titre-en-lien-apres-serie",
        "titre-en-lien-apres-texte"])
def test_m2_le_titre_est_le_texte_du_h1_hors_des_liens(entete, titre):
    """M2 : 3 fiches sur 101 ont un lien de série dans le `<h1>` ; le texte lu doublait le titre (« La Boîte de petits
    pois La Boîte de petits pois »). Un `<h1>` qui n'a que son lien garde ce texte. Revue, tour 2 (14/12) : le titre
    peut être lui-même un lien, après un autre lien ou du texte ; le texte de chaque lien est aussi essayé. Mutation :
    lire le `<h1>` entier seul ; n'essayer que le texte hors liens et, s'il est vide, celui des liens (les deux
    derniers cas lisent « — » et « Tome 2 : »)."""
    page = _modifiee("\n    Oscar et la dame rose\n  </h1>", f"\n    {entete}\n  </h1>")
    res = _chercher({ISBN: _fiche(page)}, titre=titre)[0]
    assert res.raison == "ok" and res.qid == ISBN


def test_m2_le_titre_lu_sans_le_lien_ne_passe_pas_pour_un_autre_livre_et_le_detail_ne_double_pas():
    """Le détail du refus nomme le titre hors lien : la série n'y entre pas. Mutation : le détail lit le `<h1>` entier."""
    page = _modifiee("\n    Oscar et la dame rose\n  </h1>", '\n    <a href="#">Une série</a> Oscar et la dame rose\n  </h1>')
    res = _chercher({ISBN: _fiche(page)}, titre="Un autre livre")[0]
    assert (res.raison, res.detail) == ("page-mismatch", f"{ISBN} : fiche de « Oscar et la dame rose »")


def test_deux_503_de_suite_sont_une_panne_apres_deux_appels_seulement():
    """Mutation : des reprises sans fin (la fausse session lèverait faute de réponse), ou un refus au lieu d'une panne."""
    res, session, _, _ = _chercher({ISBN: [FausseReponse(status_code=503)] * 2}, Candidats((ISBN, AUTRE_ISBN)))
    assert (res.liens, res.raison, res.detail) == ((), "http-error", "Leslibraires.fr : réponse 503")
    assert len(session.appels) == 2


@pytest.mark.parametrize(("page", "detail"), [
    (FausseReponse(status_code=403, texte="Just a moment..."), "Leslibraires.fr : réponse 403"),
    (FausseReponse(status_code=429), "Leslibraires.fr : réponse 429"),
    (FausseReponse(status_code=500), "Leslibraires.fr : réponse 500"),
    (FausseReponse(texte='<html><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></html>',
                   url=CANONIQUE), "Leslibraires.fr : défi anti-robots"),
])
def test_un_403_un_429_un_5xx_ou_un_defi_est_une_panne_sans_essayer_le_candidat_suivant(page, detail):
    """Aucun contournement. Mutation : traiter la réponse en refus de fiche (candidat suivant), ou ne pas lire le défi."""
    res, session, _, pauses = _chercher({ISBN: page, AUTRE_ISBN: _fiche()}, Candidats((ISBN, AUTRE_ISBN)))
    assert (res.liens, res.raison, res.detail) == ((), "http-error", detail)
    assert len(session.appels) == 1 and pauses == []


def test_une_coupure_est_une_panne_dont_le_journal_ne_nomme_que_le_type(caplog):
    """L'exception cite l'adresse de la requête. Mutation : relever l'exception telle quelle, ou la journaliser."""
    coupure = requests.ConnectionError(f"Max retries https://www.leslibraires.fr/recherche/?q={ISBN} {CLE}")
    with caplog.at_level(logging.WARNING):
        res = _chercher({ISBN: coupure})[0]
    assert (res.raison, res.detail) == ("http-error", "Leslibraires.fr : coupure réseau")
    assert "ConnectionError" in caplog.text and ISBN not in caplog.text and CLE not in caplog.text


# ===== Sources d'ISBN : refus, attente ou panne ============================
def test_sans_createur_refus_sans_aucun_appel():
    """Règle 1. Mutation : chercher quand même."""
    for createur in (None, "", "  "):
        res, session, recherche, _ = _chercher({}, createur=createur)
        assert (res.raison, session.appels, recherche.appels) == ("no-creator-to-verify", [], [])


def test_deux_sources_qui_ont_repondu_sans_candidat_refus_no_isbn_found():
    """Mutation : rendre `isbn-page-absent`."""
    res, session, recherche, _ = _chercher({}, Candidats())
    assert (res.liens, res.raison) == ((), "no-isbn-found")
    assert recherche.appels == [(OSCAR, SCHMITT)] and session.appels == []


def test_une_source_en_panne_et_aucune_fiche_attendre_partiel():
    """Ni refus, ni panne : la ligne « partiel » du § 5, avec ou sans candidat de l'autre source. Mutation : refuser."""
    panne = ("Google Books : quota épuisé",)
    sans = _chercher({}, Candidats((), panne))[0]
    assert (sans.liens, sans.raison, sans.detail) == ((), "partiel", "Google Books : quota épuisé")
    avec = _chercher({ISBN: _fiche(_modifiee('content="9782226135025"', 'content="9782253009993"'))},
                     Candidats((ISBN,), panne))[0]
    assert (avec.liens, avec.raison) == ((), "partiel") and avec.detail.startswith("Google Books : quota épuisé ; ")


def test_une_source_en_panne_mais_une_fiche_qui_passe_pose_le_lien():
    """Mutation : refuser une fiche juste parce qu'une source a une panne. « ISBN-MULTI A », revue, tour 1, R1 : la
    panne d'une source d'ISBN a son champ (`pannes_sources`), pas seulement le détail : la liste est incomplète, et
    l'appelant doit le savoir ; sans panne le champ est vide. Mutation : champ non rempli, ou rempli sans panne."""
    res = _chercher({ISBN: _fiche()}, Candidats((ISBN,), ("BnF : réponse 503",)))[0]
    assert res.raison == "ok" and _adresses(res) == [CANONIQUE] and res.detail == "BnF : réponse 503"
    assert res.pannes_sources == ("BnF : réponse 503",) and res.incomplete
    saine = _chercher({ISBN: _fiche()}, Candidats((ISBN,)))[0]
    assert saine.pannes_sources == () and not saine.incomplete
    apres_une_fiche = _chercher({ISBN: _fiche(), AUTRE_ISBN: FausseReponse(status_code=403)}, Candidats((ISBN, AUTRE_ISBN)))[0]
    assert apres_une_fiche.pannes_sources == () and apres_une_fiche.incomplete  # la panne de fiche rend aussi la liste incomplète


def test_google_et_la_bnf_en_panne_pour_ce_livre_c_est_partiel_pas_une_panne_de_source_sans_appel_chez_le_libraire():
    """R3 (revue F12, 14/12) : une fois Google coupé, la panne BnF d'un seul livre ne doit pas arrêter la source Livres :
    ce livre attend, les suivants sont cherchés. Mutation : rendre `http-error` quand les deux sont muettes."""
    pannes = ("Google Books : quota épuisé", "BnF : réponse 503")
    res, session, _, _ = _chercher({}, Candidats((), pannes))
    assert (res.liens, res.raison, res.detail) == ((), "partiel", "Google Books : quota épuisé ; BnF : réponse 503")
    assert session.appels == []


def test_les_deux_sources_muettes_plusieurs_livres_de_suite_arretent_la_source_sans_appel_chez_le_libraire():
    """Revue, tour 2 (14/12) : quand la recherche d'ISBN dit que les deux sources sont muettes depuis plusieurs livres
    (`Candidats.arreter`), c'est une panne de la source Livres : `http-error`, qui l'arrête et lève l'alerte.
    Mutation : ignorer `arreter` (`partiel`)."""
    pannes = ("Google Books : quota épuisé", "BnF : réponse 503")
    res, session, _, _ = _chercher({}, Candidats((), pannes, arreter=True))
    attendu = "sources d'ISBN muettes sur plusieurs livres de suite : Google Books : quota épuisé ; BnF : réponse 503"
    assert (res.liens, res.raison, res.detail) == ((), "http-error", attendu)
    assert session.appels == []


# ===== Règle 5 : l'ISBN déjà sur la carte ==========================================
def test_un_isbn_de_la_carte_va_droit_a_la_fiche_sans_interroger_les_sources_et_n_est_pas_remplace():
    """Les tirets sont lus comme ISBN. Mutation : interroger Google et la BnF ; remplacer l'ISBN par un candidat."""
    res, session, recherche, _ = _chercher({ISBN: _fiche()}, Candidats((AUTRE_ISBN,)), isbn="978-2-226-13502-5")
    assert res.raison == "ok" and res.qid == ISBN and recherche.appels == []
    assert [a["params"]["q"] for a in session.appels] == [ISBN]


def test_un_isbn_de_la_carte_sans_fiche_qui_passe_refuse_isbn_page_absent():
    """Mutation : rendre `page-mismatch` ou `partiel`, ou essayer un autre ISBN."""
    fausse = _fiche(_modifiee('content="9782226135025"', 'content="9782253009993"'))
    res, session, _, _ = _chercher({ISBN: fausse}, isbn=ISBN)
    assert (res.liens, res.raison) == ((), "isbn-page-absent") and len(session.appels) == 1


def test_un_isbn_de_la_carte_a_cle_fausse_est_refuse_avant_tout_appel():
    """Mutation : retirer le contrôle de clé (F17 : rien n'est demandé au libraire)."""
    res, session, recherche, _ = _chercher({}, isbn="9782226135026")
    assert (res.raison, res.detail, session.appels, recherche.appels) == ("id-mismatch", "ISBN de la carte illisible", [], [])
