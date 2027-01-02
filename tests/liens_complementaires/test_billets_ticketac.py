"""`tools/billets_ticketac` : la fiche ou la tournée Ticketac d'un spectacle, ou la raison du refus (PR 5, T1).

Aucun réseau : une fausse session répond selon l'adresse, et une adresse non prévue fait échouer le test (la recherche du
site, interdite par son robots.txt, n'est jamais prévue : « ROBOTS C », 14/12/2026). Les pages sont des extraits des pages
réelles relevées le 16/12/2026 (`tests/fixtures/liens/ticketac/`) ; une variante se fait par un remplacement vérifié.
L'horloge et la pause sont injectées (F15) ; les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import re
from datetime import date
from pathlib import Path

import pytest
import requests

import liens_regles as lr
from _liens_fakes import FausseReponse, FausseSession
from billets_ticketac import INTERDITS_ROBOTS, Ticketac, adresse_de_fiche, interdit_par_robots

FX = Path(__file__).resolve().parents[1] / "fixtures" / "liens" / "ticketac"
B = "https://www.ticketac.com"
AC = f"{B}/recherche/autocomplete?term="
PLAN_S, PLAN_T = f"{B}/sitemap_spectacles.xml", f"{B}/sitemap_tournees.xml"
AUJOURDHUI = date(2026, 12, 16)
UA = "Mozilla/5.0 (compatible; lecteur-web)"


def lire(nom: str) -> str:
    return (FX / nom).read_bytes().decode("utf-8")


def remplacer(texte: str, *couples: tuple[str, str]) -> str:
    for ancien, nouveau in couples:
        assert ancien in texte, ancien
        texte = texte.replace(ancien, nouveau)
    return texte


def rep(texte: str, statut: int = 200) -> FausseReponse:
    return FausseReponse(texte, statut)


def ac(*adresses: str, artistes: tuple[str, ...] = ()) -> str:
    """Un fragment d'autocomplétion : les tournées dans leur section, le reste dans celle des spectacles."""
    def cartes(liste):
        return "".join(f'<div data-href="{a}" data-search-suggestion><h3>X</h3></div>' for a in liste)
    return ('<div data-search-suggestions>'
            f'<div data-search-suggestion-type="spectacle">{cartes(a for a in adresses if "/tournees/" not in a)}</div>'
            f'<div data-search-suggestion-type="tournee">{cartes(a for a in adresses if "/tournees/" in a)}</div>'
            f'<div data-search-suggestion-type="artiste">{cartes(artistes)}</div>'
            '<div data-search-suggestion-type="salle"></div></div>')


class Site(FausseSession):
    """Une adresse d'autocomplétion non prévue reçoit la réponse par défaut ; toute autre non prévue échoue."""

    def __init__(self, pages=None, ac_defaut=None):
        super().__init__(pages)
        self.ac_defaut = ac_defaut or (ac(), 200)

    def get(self, url, params=None, headers=None, timeout=None):
        if url.startswith(AC) and url not in self.pages:
            self.pages[url] = FausseReponse(*self.ac_defaut)
        return super().get(url, params, headers, timeout)

    def nb(self, morceau: str) -> int:
        return sum(morceau in a["url"] for a in self.appels)


def passage(pages=None, ac_defaut=None, aujourdhui=AUJOURDHUI, pause=0.0):
    pauses: list[float] = []
    site = Site(pages, ac_defaut)
    return Ticketac(site, aujourdhui=lambda: aujourdhui, pause=pause, dormir=pauses.append), site, pauses


LILLE, MARINE_REELLE, YASSIR, ROI_LION = (lire(f"fiche_{n}.html") for n in ("lille", "marine", "yassir", "roilion"))
MARINE = remplacer(MARINE_REELLE, ('"startDate": "",\n "endDate": "",',
                                   '"startDate": "2026-12-17T20:00:00+01:00",\n "endDate": "2026-12-17T22:00:00+01:00",'))
TOURNEE = lire("tournee_blandine.html")
PERF = '"performer": [{"@type": "Person", "name": "Marine Leonardi"}]'
FICHE_LILLE, FICHE_MARINE = f"{B}/spectacles/blandine-lehout-4", f"{B}/spectacles/marine-leonardi"
BLANDINE = ("La vie de ta mère", "Blandine Lehout")


def ville(nom: str, slug: str) -> str:
    return remplacer(LILLE, ("LILLE", nom.upper()), ("Lille", nom), ("blandine-lehout-4", slug))


def un(titre, createur, pages, **kw):
    t, site, pauses = passage(pages, **kw)
    return t.chercher(titre, createur), site, pauses


# --- les règles de décision (plan § 4) ---------------------------------------------------------------------------

def test_la_fiche_dont_le_titre_est_dans_celui_de_la_page_est_posee_sous_son_adresse_canonique():
    r, _, _ = un("Mauvaise Graine", "Marine Leonardi", {FICHE_MARINE: rep(MARINE)}, ac_defaut=(ac("/spectacles/marine-leonardi"), 200))
    assert (r.raison, r.arret) == ("ok", False)
    assert [(l.source, l.kind, l.url) for l in r.liens] == [("ticketac", "buy", FICHE_MARINE)]
    # R3 (tour 1) : le libellé posé est dans la liste validée, sinon `liens_brouillon` marque le lien `hors_liste`
    assert [lr.libelle_valide(l.label, l.url) for l in r.liens] == ["Ticketac"]


def test_la_fiche_reelle_de_marine_sans_aucune_date_est_refusee():
    r, _, _ = un("Mauvaise Graine", "Marine Leonardi", {FICHE_MARINE: rep(MARINE_REELLE)}, ac_defaut=(ac("/spectacles/marine-leonardi"), 200))
    assert (r.raison, r.liens) == ("aucune-date", ())


@pytest.mark.parametrize("titre, page, raison", [
    ("Les Voisins", MARINE.replace("</body>", "<p>Les Voisins</p></body>"), "page-mismatch"),  # dans la page, pas dans la zone
    ("Graine", MARINE.replace("Mauvaise Graine", "Graineterie"), "page-mismatch"),  # un fragment de mot
    ("Mauvaise Graines", MARINE, "page-mismatch"),  # pas la même forme du mot
    ("Graine", MARINE, "ok"),  # le même mot, entier
    # mesure du 16/12 (Violet et Blanc) : la description cite un autre spectacle ; `remplacer` vérifie que le texte existe
    pytest.param("Les Voisins", remplacer(MARINE, ('"description": "Ne vous inquiétez pas', '"description": "Après le succès de Les Voisins, ne vous inquiétez pas')),
                 "page-mismatch", id="description-cite-un-autre-spectacle"),
    # la vraie fiche de Lille s'ouvre ainsi : « La vie de ta mère, de quoi ça parle ? »
    pytest.param("Les Voisins", remplacer(MARINE, ('"description": "Ne vous inquiétez pas', '"description": "Les Voisins, de quoi ça parle ? Ne vous inquiétez pas')),
                 "ok", id="description-ouverte-par-le-titre"),
])
def test_le_titre_se_cherche_en_mots_entiers_dans_la_zone_bornee(titre, page, raison):
    r, _, _ = un(titre, "Marine Leonardi", {FICHE_MARINE: rep(page)}, ac_defaut=(ac("/spectacles/marine-leonardi"), 200))
    assert r.raison == raison


def test_une_bonne_soiree_n_est_pas_bonne_soiree_mais_bonne_soiree_l_est():
    page = remplacer(MARINE, ("Marine Leonardi : Spectacle Mauvaise Graine - Point Virgule", "Bonne soirée - Théâtre"),
                     ('"name": "MARINE LEONARDI"', '"name": "BONNE SOIRÉE"'), ("Marine Leonardi\"}]", "Jean Dupont\"}]"),
                     ("marine-leonardi", "bonne-soiree-1"))
    pages = {f"{B}/spectacles/bonne-soiree-1": rep(page), AC + "une%20bonne%20soiree": rep(lire("autocompletion_soiree.html")),
             AC + "bonne%20soiree": rep(lire("autocompletion_soiree.html"))}
    assert un("Une bonne soirée", "Jean Dupont", pages)[0].raison == "page-mismatch"
    assert un("Bonne soirée", "Jean Dupont", pages)[0].raison == "ok"


@pytest.mark.parametrize("createur, interpretes, raison", [
    ("Marine Leonardi", ["Marine Leonardi"], "ok"),
    ("Simon & Garfunkel", ["Simon"], "page-mismatch"),  # jamais de coupe sur « & »
    ("Simon & Garfunkel", ["Simon & Garfunkel"], "ok"),
    ("Kyan Khojandi, Navo", ["Navo"], "page-mismatch"),  # un nom d'un seul mot n'est pas assez sûr
    ("Kyan Khojandi, Navo", ["Kyan Khojandi"], "ok"),
    ("Marine Leonardi", [], "page-mismatch"),  # aucun interprète : la fiche ne passe pas
    ("Marine Leonardi", ["Marine Dupont"], "page-mismatch"),
])
def test_un_interprete_de_la_fiche_est_le_createur(createur, interpretes, raison):
    liste = ", ".join(f'{{"@type": "Person", "name": "{n}"}}' for n in interpretes)
    page = MARINE.replace(PERF, f'"performer": [{liste}]')
    r, _, _ = un("Mauvaise Graine", createur, {FICHE_MARINE: rep(page)}, ac_defaut=(ac("/spectacles/marine-leonardi"), 200))
    assert r.raison == raison


PERF_LILLE = '"performer": [{"@type": "Person", "name": "Blandine Lehout"}]'
LIEU = '{"@type": "Place", "name": "THÉÂTRE SEBASTOPOL", "address": {"@type": "PostalAddress", "addressLocality": "VILLE"}}'
ADRESSE = '{"@type": "PostalAddress", "addressLocality": "VILLE"}'


@pytest.mark.parametrize("ancien, nouveau", [
    (LIEU.replace("VILLE", "Lille"), f'[{LIEU.replace("VILLE", "Lille")}]'),  # schema.org : `location` en liste de `Place`
    (LIEU.replace("VILLE", "Lille"), '"THÉÂTRE SEBASTOPOL, Lille"'),  # en chaîne : pas de ville lisible
    (ADRESSE.replace("VILLE", "Lille"), '"Lille"'),  # `address` en chaîne
    (ADRESSE.replace("VILLE", "Lille"), f'[{ADRESSE.replace("VILLE", "Lille")}]'),  # `address` en liste
    (LIEU.replace("VILLE", "Lille"), "null"),
    (PERF_LILLE, '"performer": {"@type": "Person", "name": "Blandine Lehout"}'),  # un seul interprète, hors liste
    (PERF_LILLE, '"performer": "Blandine Lehout"'),
    (PERF_LILLE, '"performer": ["Blandine Lehout", null]'),
])
def test_une_forme_inattendue_du_json_ld_ne_leve_jamais_et_la_fiche_reste_jugee(ancien, nouveau):
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep(remplacer(LILLE, (ancien, nouveau)))}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert (r.raison, [l.url for l in r.liens]) == ("ok", [FICHE_LILLE])


def test_un_interprete_de_forme_inconnue_donne_page_mismatch_et_non_une_exception():
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep(remplacer(LILLE, (PERF_LILLE, '"performer": 12')))}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert (r.raison, r.liens) == ("page-mismatch", ())


@pytest.mark.parametrize("lieu, raison", [
    ("[{lieu}]", "plusieurs-salles"),  # la ville se lit dans la liste : « … À LILLE » et « … À MURET » sont un même spectacle
    ('"THÉÂTRE, {ville}"', "plusieurs-spectacles"),  # sans ville lisible le nom reste entier : deux spectacles, donc un refus
])
def test_la_regle_des_plusieurs_salles_suit_la_ville_lue(lieu, raison):
    def fiche(nom, slug):
        page = ville(nom, slug)
        return remplacer(page, (LIEU.replace("VILLE", nom), lieu.format(lieu=LIEU.replace("VILLE", nom), ville=nom)))
    pages = {FICHE_LILLE: rep(fiche("Lille", "blandine-lehout-4")), f"{B}/spectacles/blandine-lehout-2": rep(fiche("Muret", "blandine-lehout-2"))}
    r, _, _ = un(*BLANDINE, pages, ac_defaut=(ac("/spectacles/blandine-lehout-4", "/spectacles/blandine-lehout-2"), 200))
    assert (r.raison, r.liens) == (raison, ())


@pytest.mark.parametrize("nom_muret, raison, liens", [
    ("BLANDINE LEHOUT", "plusieurs-salles", ()),  # mesure du 16/12 (Jessé) : la fiche voisine compte comme une autre salle
    ("AUTRE SPECTACLE", "ok", (FICHE_LILLE,)),  # un autre spectacle (Amadeus et Père Noël) : la voisine est ignorée
], ids=["voisine-du-meme-spectacle", "voisine-d-un-autre-spectacle"])
def test_une_fiche_qui_ne_cite_le_titre_qu_au_milieu_de_sa_description_compte_comme_salle_sans_faire_poser_de_lien(nom_muret, raison, liens):
    muret = remplacer(ville("Muret", "blandine-lehout-2"), ('"name": "BLANDINE LEHOUT À MURET"', f'"name": "{nom_muret} À MURET"'),
                      ('"description": "La vie de ta mère', '"description": "Un humoriste. La vie de ta mère'))
    pages = {FICHE_LILLE: rep(LILLE), f"{B}/spectacles/blandine-lehout-2": rep(muret)}
    r, _, _ = un(*BLANDINE, pages, ac_defaut=(ac("/spectacles/blandine-lehout-4", "/spectacles/blandine-lehout-2"), 200))
    assert (r.raison, tuple(l.url for l in r.liens)) == (raison, liens)
    if raison == "plusieurs-salles":
        assert r.detail == f"{FICHE_LILLE} ; {B}/spectacles/blandine-lehout-2"


@pytest.mark.parametrize("page, titre, createur", [(YASSIR, "Yassir", "Yassir"),(ROI_LION, "Le Roi Lion", "Elton John")])
def test_les_fiches_reelles_sans_interprete_sont_refusees_et_posees_si_on_en_ajoute_un(page, titre, createur):
    adresse = re.search(r'rel="canonical"\s+href="([^"]+)"', page).group(1)
    ac_defaut = (ac(adresse.removeprefix(B)), 200)
    assert un(titre, createur, {adresse: rep(page)}, ac_defaut=ac_defaut)[0].raison == "page-mismatch"
    avec = page.replace('"performer": []', f'"performer": [{{"@type": "Person", "name": "{createur}"}}]')
    assert un(titre, createur, {adresse: rep(avec)}, ac_defaut=ac_defaut)[0].raison == "ok"


@pytest.mark.parametrize("remplacements, raison", [
    ((('"startDate": "2027-11-06T20:00:00+01:00"', '"startDate": "2026-01-01T20:00:00+01:00"'),
      ('"endDate": "2027-11-06T20:00:00+01:00"', '"endDate": "2026-12-16T20:00:00+01:00"')), "ok"),  # fini aujourd'hui : posé
    ((('"endDate": "2027-11-06T20:00:00+01:00"', '"endDate": "2026-12-15T20:00:00+01:00"'),), "aucune-date"),  # fini hier
    ((('"endDate": "2027-11-06T20:00:00+01:00"', '"endDate": ""'),), "ok"),  # sans fin, le début à venir
    ((('"startDate": "2027-11-06T20:00:00+01:00"', '"startDate": ""'), ('"endDate": "2027-11-06T20:00:00+01:00"', '"endDate": ""')),
     "aucune-date"),
    ((("schema.org/EventScheduled", "schema.org/EventCancelled"),), "aucune-date"),
    ((("schema.org/EventScheduled", "schema.org/EventPostponed"),), "aucune-date"),
])
def test_la_fin_du_spectacle_se_juge_sur_le_jour_injecte(remplacements, raison):
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep(remplacer(LILLE, *remplacements))}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert r.raison == raison


def test_une_horloge_plus_tardive_refuse_la_meme_fiche():
    pages, ac_defaut = {FICHE_LILLE: rep(LILLE)}, (ac("/spectacles/blandine-lehout-4"), 200)
    assert un(*BLANDINE, pages, ac_defaut=ac_defaut)[0].raison == "ok"
    assert un(*BLANDINE, pages, ac_defaut=ac_defaut, aujourdhui=date(2027, 11, 7))[0].raison == "aucune-date"


# --- tournée, plusieurs fiches ----------------------------------------------------------------------------------

def test_la_tournee_dont_une_fiche_passe_est_posee_sans_lire_les_autres_fiches():
    pages = {f"{B}/tournees/blandine-lehout": rep(TOURNEE), FICHE_LILLE: rep(LILLE)}
    r, site, _ = un(*BLANDINE, pages, ac_defaut=(ac("/tournees/blandine-lehout", "/spectacles/blandine-lehout-4", "/spectacles/blandine-lehout-2"), 200))
    assert (r.raison, [l.url for l in r.liens], r.lues) == ("ok", [f"{B}/tournees/blandine-lehout"], 2)
    assert site.nb("/spectacles/") == 1
    assert [lr.libelle_valide(l.label, l.url) for l in r.liens] == ["Ticketac"]  # R3 : aussi pour l'adresse d'une tournée


def test_le_fragment_reel_d_autocompletion_donne_la_tournee_puis_les_fiches_sans_artiste_ni_salle():
    pages = {AC + "blandine%20lehout": rep(lire("autocompletion_blandine.html")), f"{B}/tournees/blandine-lehout": rep(TOURNEE),
             FICHE_LILLE: rep(LILLE)}
    r, site, _ = un(*BLANDINE, pages)
    assert [l.url for l in r.liens] == [f"{B}/tournees/blandine-lehout"]
    assert [a["url"] for a in site.appels if "/recherche/" not in a["url"]] == [f"{B}/tournees/blandine-lehout", FICHE_LILLE]


def test_la_tournee_d_un_autre_spectacle_est_refusee_sans_lire_de_fiche():
    page = remplacer(TOURNEE, ("Blandine Lehout", "Gad Elmaleh"), ("BLANDINE LEHOUT en", "GAD ELMALEH en"), ("La vie de ta mère", "Dernier spectacle"))
    r, site, _ = un("Papa est en haut", "Gad Elmaleh", {f"{B}/tournees/gad-elmaleh": rep(page)}, ac_defaut=(ac("/tournees/gad-elmaleh"), 200))
    assert (r.raison, r.liens) == ("page-mismatch", ())
    assert site.nb("/spectacles/") == 0


@pytest.mark.parametrize("interdit", ["/spectacles/avis/xyz", "/spectacles/blandine-choix-sur-plan"])
def test_un_lien_de_tournee_interdit_par_le_robots_txt_n_est_jamais_demande_et_la_recherche_continue(interdit):
    page = remplacer(TOURNEE, ('href="/spectacles/blandine-lehout-4"', f'href="{interdit}"'))  # la première fiche de la tournée
    pages = {f"{B}/tournees/blandine-lehout": rep(page), f"{B}/spectacles/blandine-lehout-2": rep(ville("Muret", "blandine-lehout-2"))}
    r, site, _ = un(*BLANDINE, pages, ac_defaut=(ac("/tournees/blandine-lehout"), 200))
    assert (r.raison, [l.url for l in r.liens], r.lues) == ("ok", [f"{B}/tournees/blandine-lehout"], 2)
    assert [a["url"] for a in site.appels if "/recherche/" not in a["url"]] == [f"{B}/tournees/blandine-lehout", f"{B}/spectacles/blandine-lehout-2"]


def test_plusieurs_fiches_d_un_meme_spectacle_sans_tournee_sont_refusees_et_une_seule_est_posee():
    pages = {FICHE_LILLE: rep(LILLE), f"{B}/spectacles/blandine-lehout-2": rep(ville("Muret", "blandine-lehout-2"))}
    assert un(*BLANDINE, pages, ac_defaut=(ac("/spectacles/blandine-lehout-4", "/spectacles/blandine-lehout-2"), 200))[0].raison == "plusieurs-salles"
    assert un(*BLANDINE, pages, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))[0].raison == "ok"


def test_deux_fiches_de_deux_spectacles_sont_refusees():
    autre = remplacer(ville("Muret", "blandine-lehout-2"), ("BLANDINE LEHOUT À MURET", "UN AUTRE SPECTACLE À MURET"))
    pages = {FICHE_LILLE: rep(LILLE), f"{B}/spectacles/blandine-lehout-2": rep(autre)}
    r, _, _ = un(*BLANDINE, pages, ac_defaut=(ac("/spectacles/blandine-lehout-4", "/spectacles/blandine-lehout-2"), 200))
    assert (r.raison, r.liens) == ("plusieurs-spectacles", ())


# --- les pages ou les adresses que le site ne donne pas ---------------------------------------------------------

@pytest.mark.parametrize("statut, texte", [(404, lire("fiche_404.html")), (200, lire("fiche_404.html"))])
def test_une_fiche_disparue_est_une_absence_et_non_une_panne(statut, texte):
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep(texte, statut)}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert (r.raison, r.arret) == ("no-entity", False)


@pytest.mark.parametrize("reponse", [rep("", 500), requests.ConnectionError("coupure")])
def test_une_panne_de_la_fiche_est_une_panne_de_la_carte_sans_arreter_le_passage(reponse):
    t, site, _ = passage({FICHE_LILLE: reponse}, (ac("/spectacles/blandine-lehout-4"), 200))
    r = t.chercher(*BLANDINE)
    assert (r.raison, r.arret, t.arrete) == ("http-error", False, False)


def test_une_page_sans_evenement_est_illisible():
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep("<html><title>Ticketac</title></html>")}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert r.raison == "unreadable"


# « Access Denied » : le titre de la page Akamai de Qobuz, partagé par `titre_de_defi` (PR 6b, T1) ; mutation : retirer le motif.
@pytest.mark.parametrize("reponse", [rep("", 403), rep("", 429), rep(lire("defi.html")),
                                     rep("<html><head><TITLE>Access Denied</TITLE></head><body></body></html>")])
def test_un_403_un_429_ou_un_defi_arrete_ticketac_pour_tout_le_passage(reponse):
    t, site, _ = passage({FICHE_LILLE: reponse}, (ac("/spectacles/blandine-lehout-4"), 200))
    r = t.chercher(*BLANDINE)
    assert (r.raison, r.arret, t.arrete) == ("http-error", True, True)
    avant = len(site.appels)
    suite = t.chercher("Mauvaise Graine", "Marine Leonardi")
    assert (suite.raison, suite.arret, len(site.appels)) == ("http-error", True, avant)


def test_un_spectacle_nomme_access_denied_n_est_pas_un_defi():
    """Constat 1 du tour 1 : seul un titre ENTIER de défi arrête le passage. Mutation : chercher le motif n'importe où dans le titre."""
    page = remplacer(LILLE, ("<title>Blandine Lehout à Lille - Théâtre Sébastopol | Réservation</title>",
                             "<title>Access Denied - Blandine Lehout à Lille | Réservation</title>"))
    t, _, _ = passage({FICHE_LILLE: rep(page)}, (ac("/spectacles/blandine-lehout-4"), 200))
    r = t.chercher(*BLANDINE)
    assert (r.raison, r.arret, t.arrete) == ("ok", False, False)


def test_le_script_de_detection_de_cloudflare_d_une_page_ordinaire_n_est_pas_un_defi():
    script = '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'
    t, _, _ = passage({FICHE_LILLE: rep(remplacer(LILLE, ("</body>", f"{script}</body>")))}, (ac("/spectacles/blandine-lehout-4"), 200))
    r = t.chercher(*BLANDINE)
    assert (r.raison, r.arret, t.arrete) == ("ok", False, False)


def test_sans_createur_rien_n_est_demande():
    for createur in (None, "", "  "):
        r, site, _ = un(*BLANDINE[:1], createur, {})
        assert (r.raison, site.appels) == ("no-creator-to-verify", [])


def test_une_page_d_artiste_n_est_jamais_une_candidate():
    r, site, _ = un(*BLANDINE, {}, ac_defaut=(ac("/artistes/marie-kominek.htm", artistes=("/artistes/marie-kominek.htm",)), 200))
    assert (r.raison, site.nb("/artistes/")) == ("no-entity", 0)


# --- PLANS C : le repli sur les plans du site ---------------------------------------------------------------------

MUET = (lire("autocompletion_erreur.html"), 500)
PLANS = {PLAN_S: rep(lire("plan_spectacles.xml")), PLAN_T: rep(lire("plan_tournees.xml"))}


def test_l_autocompletion_muette_se_replie_sur_les_plans_lus_une_seule_fois_pour_tout_le_passage():
    pages = {**PLANS, f"{B}/tournees/blandine-lehout": rep(TOURNEE), FICHE_LILLE: rep(LILLE), FICHE_MARINE: rep(MARINE)}
    t, site, _ = passage(pages, MUET)
    premiere = t.chercher(*BLANDINE)
    assert (premiere.raison, [l.url for l in premiere.liens]) == ("ok", [f"{B}/tournees/blandine-lehout"])
    deuxieme = t.chercher("Mauvaise Graine", "Marine Leonardi")
    assert (deuxieme.raison, [l.url for l in deuxieme.liens]) == ("ok", [FICHE_MARINE])
    assert (site.nb("sitemap_spectacles"), site.nb("sitemap_tournees")) == (1, 1)


def test_une_autocompletion_illisible_se_replie_aussi_sur_les_plans():
    t, site, _ = passage({**PLANS, FICHE_MARINE: rep(MARINE)}, ("<html>maintenance</html>", 200))
    assert t.chercher("Mauvaise Graine", "Marine Leonardi").raison == "ok"
    assert site.nb("sitemap_spectacles") == 1


def test_une_autocompletion_a_200_sans_candidat_est_une_reponse_sans_repli():
    r, site, _ = un(*BLANDINE, {})
    assert (r.raison, site.nb("sitemap")) == ("no-entity", 0)


def test_un_403_de_l_autocompletion_arrete_tout_sans_lire_les_plans():
    t, site, _ = passage({}, ("", 403))
    r = t.chercher(*BLANDINE)
    assert (r.raison, r.arret, site.nb("sitemap")) == ("http-error", True, 0)


def test_un_plan_en_panne_est_une_panne_de_la_carte_et_n_est_pas_redemande():
    t, site, _ = passage({PLAN_S: rep("", 500)}, MUET)
    assert [t.chercher(*BLANDINE).raison, t.chercher("Mauvaise Graine", "Marine Leonardi").raison] == ["http-error", "http-error"]
    assert (site.nb("sitemap_spectacles"), site.nb("sitemap_tournees")) == (1, 0)


# --- robots.txt, adresses, politesse -----------------------------------------------------------------------------

def test_les_interdits_codes_en_dur_sont_ceux_du_robots_txt_releve():
    releves = [ligne.split(": ", 1)[1] for ligne in lire("robots.txt").splitlines() if ligne.startswith("Disallow: ")]
    assert sorted(INTERDITS_ROBOTS) == sorted(releves) and len(releves) == 19


@pytest.mark.parametrize("adresse, interdite", [
    (f"{B}/recherche?filter[query]=blandine", True), (f"{B}/spectacles/avis/blandine-lehout-4", True),
    (f"{B}/panier", True), (f"{B}/salles/lieu/paris", True), (f"{AC}blandine%20lehout&_=1", True),
    (f"{AC}blandine%20lehout&_=1782", True), (f"{B}/spectacles/blandine-lehout-4?search-inner=x", True),
    (FICHE_LILLE, False), (f"{AC}blandine%20lehout", False), (f"{B}/tournees/blandine-lehout", False), (PLAN_S, False),
])
def test_une_adresse_interdite_par_le_robots_txt_est_reconnue(adresse, interdite):
    assert interdit_par_robots(adresse) is interdite


@pytest.mark.parametrize("adresse", [f"{B}/recherche?filter[query]=blandine", f"{AC}blandine%20lehout&_=1782", f"{B}/spectacles/avis/x"])
def test_le_client_refuse_d_envoyer_une_adresse_interdite(adresse):
    t, site, _ = passage()
    with pytest.raises(ValueError):
        t._get(adresse)
    assert site.appels == []


@pytest.mark.parametrize("adresse, valide", [
    (FICHE_LILLE, True), (f"{B}/tournees/blandine-lehout", True), ("https://ticketac.com/spectacles/le-roi-lion-theatre-mogador.htm", True),
    (f"{FICHE_LILLE}?x=1", False), (f"{FICHE_LILLE}#haut", False), ("https://autre.example/spectacles/blandine-lehout-4", False),
    (f"{B}/artistes/blandine-lehout.htm", False), (f"{B}/spectacles/avis/blandine-lehout-4", False), (f"{B}/recherche?filter[query]=x", False),
    (f"{B}/spectacles/", False), ("http://www.ticketac.com/spectacles/blandine-lehout-4", False),
    ("https://[x/spectacles/a", False),
])
def test_adresse_de_fiche_n_accepte_que_fiche_et_tournee(adresse, valide):
    assert adresse_de_fiche(adresse) is valide


def test_une_adresse_canonique_hors_de_la_forme_est_remplacee_par_celle_de_la_demande():
    page = LILLE.replace("blandine-lehout-4\">", "blandine-lehout-4?utm=1\">", 1)
    r, _, _ = un(*BLANDINE, {FICHE_LILLE: rep(page)}, ac_defaut=(ac("/spectacles/blandine-lehout-4"), 200))
    assert [l.url for l in r.liens] == [FICHE_LILLE]


def test_chaque_requete_porte_un_agent_generique_et_une_pause_sauf_la_premiere():
    t, site, pauses = passage({FICHE_LILLE: rep(LILLE)}, (ac("/spectacles/blandine-lehout-4"), 200), pause=2.5)
    assert t.chercher(*BLANDINE).raison == "ok"
    assert [a["headers"] for a in site.appels] == [{"User-Agent": UA}] * 3
    assert pauses == [2.5, 2.5]
