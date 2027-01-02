"""Tests des sources d'ISBN des livres : Google Books et BnF (T1 de la PR 4 des liens, plan `pr-liens-livres.md`).

Fixtures de `tests/fixtures/liens/livres/` : `bnf_*_reel.xml` sont de vraies réponses du SRU de la BnF (Dublin Core),
relevées le 14/12/2026 sans clé ; `bnf_oscar_editions.xml` et `google_oscar.json` sont écrites à la main d'après la forme
documentée des réponses (aucun appel à Google Books n'a été fait). Aucune ne contient de clé. Aucun réseau : une fausse
session répond selon l'adresse ; les attendus sont écrits en dur (F6). Chaque test cite la mutation qui le rend rouge.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest
import requests

import livres_isbn as li
from _liens_fakes import FausseReponse, FausseSession

CLE = "cle-de-test-AIzaSyXXXX"
FIXTURES = Path(__file__).parent.parent / "fixtures" / "liens" / "livres"
OSCAR, SCHMITT = "Oscar et la dame rose", "Éric-Emmanuel Schmitt"
ISBN_ALBIN, ISBN_POCHE = "9782226135025", "9782253009993"
ENTETE = '<?xml version="1.0" encoding="UTF-8"?><srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/">'
DC = 'xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/"'


def _octets(nom: str) -> str:
    return (FIXTURES / nom).read_bytes().decode("utf-8")


def _json(nom: str) -> FausseReponse:
    return FausseReponse(charge=json.loads((FIXTURES / nom).read_text(encoding="utf-8")))


def _xml(texte: str, status: int = 200) -> FausseReponse:
    return FausseReponse(texte=texte, status_code=status)


def _notice(titre: str, *, createur: str | None = None, editeur: str = "Albin Michel (Paris)",
            isbn: tuple[str, ...] = ("ISBN 9782226135025",), description: str | None = None) -> str:
    champs = [f"<dc:title>{titre}</dc:title>", f"<dc:publisher>{editeur}</dc:publisher>"]
    champs += [f"<dc:creator>{createur}</dc:creator>"] if createur else []
    champs += [f"<dc:identifier>{i}</dc:identifier>" for i in isbn]
    champs += [f"<dc:description>{description}</dc:description>"] if description else []
    return f"<srw:record><srw:recordData><oai_dc:dc {DC}>{''.join(champs)}</oai_dc:dc></srw:recordData></srw:record>"


def _bnf(*notices: str) -> FausseReponse:
    return _xml(f"{ENTETE}<srw:numberOfRecords>{len(notices)}</srw:numberOfRecords><srw:records>"
                f"{''.join(notices)}</srw:records></srw:searchRetrieveResponse>")


BNF_VIDE = _bnf()
GOOGLE_VIDE = FausseReponse(charge={"kind": "books#volumes", "totalItems": 0})


def _volume(titre: str, auteur: str, *isbn13: str) -> dict:
    return {"kind": "books#volume", "volumeInfo": {
        "title": titre, "authors": [auteur],
        "industryIdentifiers": [{"type": "ISBN_13", "identifier": i} for i in isbn13]}}


def _google(*volumes: dict) -> FausseReponse:
    return FausseReponse(charge={"kind": "books#volumes", "totalItems": len(volumes), "items": list(volumes)})


def _chercher(google=GOOGLE_VIDE, bnf=BNF_VIDE, titre=OSCAR, createur=SCHMITT, cle=CLE):
    session = FausseSession({li.GOOGLE_BOOKS: google, li.BNF_SRU: bnf})
    return li.RechercheIsbn(session, cle).chercher(titre, createur), session


def _isbn_bnf(notice: str, titre=OSCAR, createur=SCHMITT) -> tuple[str, ...]:
    return _chercher(bnf=_bnf(notice), titre=titre, createur=createur)[0].isbn


# ===== Google Books =========================================================
def test_google_rend_les_isbn_des_volumes_au_bon_titre_et_au_bon_auteur_et_cle_en_en_tete_seulement():
    """Mutation : retirer `volume_corrobore` (le volume de Pierre Martin passerait), ou mettre la clé dans `params`."""
    res, session = _chercher(google=_json("google_oscar.json"))
    assert res.isbn == (ISBN_ALBIN, ISBN_POCHE) and res.pannes == ()
    appel = session.appels[0]
    assert appel["url"] == li.GOOGLE_BOOKS and appel["headers"] == {"X-Goog-Api-Key": CLE}
    assert appel["params"] == {"q": 'intitle:"Oscar et la dame rose" inauthor:"Éric-Emmanuel Schmitt"',
                               "country": "FR", "maxResults": 5}


def test_google_ignore_une_entree_mal_formee():
    """Mutation : retirer le garde `isinstance` (un `None` dans `items` lèverait)."""
    res, _ = _chercher(google=FausseReponse(charge={"items": [None, "x", _volume(OSCAR, SCHMITT, ISBN_ALBIN)]}))
    assert res.isbn == (ISBN_ALBIN,)


def test_google_cherche_par_le_premier_nom_du_createur():
    """« Kyan Khojandi, Navo » : Google cherche l'auteur par le premier nom, le comparateur garde les deux."""
    _, session = _chercher(titre="Bref", createur="Kyan Khojandi, Navo")
    assert session.appels[0]["params"]["q"] == 'intitle:"Bref" inauthor:"Kyan Khojandi"'


# ===== BnF : la requête et les vraies notices ===============================
def test_la_bnf_est_interrogee_sans_cle_avec_un_agent_honnete():
    """Mutation : envoyer l'en-tête de la clé Google à la BnF."""
    _, session = _chercher(titre='Oscar "et" la dame rose')
    appel = session.appels[1]
    assert appel["url"] == li.BNF_SRU and appel["headers"] == {"User-Agent": li.USER_AGENT}
    assert li.USER_AGENT.startswith("reco-liens-livres/1.0 (+https://github.com/")
    assert appel["params"] == {"version": "1.2", "operation": "searchRetrieve", "recordSchema": "dublincore",
                               "maximumRecords": 20,
                               "query": 'bib.title all "Oscar et la dame rose" and bib.author all "Éric-Emmanuel Schmitt"'}


def test_une_vraie_notice_de_la_bnf_donne_son_isbn():
    """Titre sans « / », auteur seulement dans `dc:creator` inversé (« Ramphul, Kalindi »). Mutation : ne pas inverser."""
    res, _ = _chercher(bnf=_xml(_octets("bnf_solitudes_reel.xml")), titre="Les solitudes de Petite Rivière",
                       createur="Kalindi Ramphul")
    assert res.isbn == ("9782709677424",) and res.pannes == ()


def test_un_autre_auteur_n_obtient_pas_l_isbn_de_la_vraie_notice():
    """Mutation : retirer `auteur_correspond` côté BnF."""
    res, _ = _chercher(bnf=_xml(_octets("bnf_solitudes_reel.xml")), titre="Les solitudes de Petite Rivière",
                       createur="Caroline Laurent")
    assert res.isbn == ()


def test_le_titre_est_strict_a_la_bnf_comme_chez_google():
    """« Oscar et la dame en rose » n'est pas « Oscar et la dame rose » (vraies notices, vrai volume). Mutation : similarité."""
    res, _ = _chercher(google=_json("google_oscar.json"), bnf=_xml(_octets("bnf_oscar_reel.xml")),
                       titre="Oscar et la dame en rose")
    assert res.isbn == ()


def test_les_notices_de_la_bnf_sont_triees_editions_exclues_cles_fausses_et_homonyme_ecartes():
    """Huit notices : 1 (ISBN-10 à tirets) et 6 (mention coupée sur « ; », deux ISBN dont un à clé fausse) restent."""
    res, _ = _chercher(bnf=_xml(_octets("bnf_oscar_editions.xml")))
    assert res.isbn == (ISBN_ALBIN, ISBN_POCHE)


def test_google_d_abord_puis_la_bnf_sans_doublon():
    """Mutation : BnF d'abord ; ne pas dédoublonner."""
    google = _google(_volume(OSCAR, SCHMITT, ISBN_POCHE))
    res, _ = _chercher(google=google, bnf=_xml(_octets("bnf_oscar_editions.xml")))
    assert res.isbn == (ISBN_POCHE, ISBN_ALBIN)


def test_au_plus_six_candidats_google_en_tete():
    """Google en rend cinq (limite de `eans_valides`), la BnF quatre : six restent. Mutation : retirer le plafond."""
    a, b, c, d, e = "9782000000006", "9782000000013", "9782000000020", "9782000000037", "9782000000044"
    f, g, h, i = "9782000000051", "9782000000068", "9782070000104", "9782070000111"
    google = _google(*(_volume(OSCAR, SCHMITT, x) for x in (a, b, c, d, e)))
    bnf = _bnf(*(_notice(f"{OSCAR} / {SCHMITT}", isbn=(f"ISBN {x}",)) for x in (f, g, h, i)))
    res, _ = _chercher(google=google, bnf=bnf)
    assert res.isbn == (a, b, c, d, e, f)


# ===== BnF : une notice à la fois ===========================================
@pytest.mark.parametrize(("notice", "attendu"), [
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 2-226-13502-2",)), (ISBN_ALBIN,)),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 2226135022",)), (ISBN_ALBIN,)),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 2226135023",)), ()),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 9782226135026",)), ()),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 978-2-226-13502-5 (br.)",)), (ISBN_ALBIN,)),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ISBN 2070360024", "ISBN 9782253009993")), ("9782070360024", ISBN_POCHE)),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=("ark:/12148/cb00000001a",)), ()),
    (_notice(f"{OSCAR} / {SCHMITT}", isbn=()), ()),
])
def test_isbn_de_la_notice_dix_converti_treize_a_cle_juste_et_cles_fausses_ecartees(notice, attendu):
    """ISBN-10 converti en ISBN-13 (2226135022 -> 9782226135025) ; un ISBN-10 ou un ISBN-13 à clé fausse n'est pas
    candidat. Mutations : garder la clé du 10 (9782226135022, clé fausse, écartée à tort) ; retirer le contrôle de clé."""
    assert _isbn_bnf(notice) == attendu


@pytest.mark.parametrize("notice", [
    _notice(f"{OSCAR} / {SCHMITT} ; texte en gros caractères"),
    _notice(f"{OSCAR} / {SCHMITT}", description="Édition en grands caractères"),
    _notice(f"{OSCAR} / {SCHMITT}", description="Texte en GROS CARACTÈRES"),
    _notice(f"{OSCAR} / {SCHMITT}", editeur="France Loisirs (Paris)"),
    _notice(f"{OSCAR} / {SCHMITT}", editeur="Le Grand livre du mois (Paris)"),
    _notice("Oscar et la dame en rose / Éric-Emmanuel Schmitt"),
])
def test_une_notice_d_edition_exclue_ou_d_un_autre_titre_n_est_pas_candidate(notice):
    """Gros caractères (titre), grands caractères (description, deux casses), deux clubs, autre titre.
    Mutations : retirer l'exclusion concernée ; comparer les titres par similarité."""
    assert _isbn_bnf(notice) == ()


@pytest.mark.parametrize("titre", [
    f"{OSCAR} / Pierre Martin",
    f"{OSCAR} / Pierre Martin ; trad. de l'anglais par {SCHMITT}",
    f"{OSCAR} / Pierre Martin, trad. de l'anglais par {SCHMITT}",
])
def test_un_homonyme_de_titre_a_un_autre_auteur_n_est_pas_candidat(titre):
    """Même titre, autre auteur ; le traducteur n'est pas l'auteur. Mutation : retirer `auteur_correspond`, ou ne
    pas couper la mention avant « trad. »."""
    assert _isbn_bnf(_notice(titre)) == ()


@pytest.mark.parametrize("mention", [
    f"{SCHMITT} ; trad. de l'anglais par Maurice Dupont",
    f"{SCHMITT} ; traduit par Maurice Dupont",
    f"{SCHMITT} ; préf. de Jean Paulhan",
    f"{SCHMITT} ; trad. Maurice Dupont ; préf. Jean Paulhan",
    f"{SCHMITT}, trad. de l'anglais par Maurice Dupont",
    f"{SCHMITT}, traduit par Maurice Dupont",
    SCHMITT,
])
def test_la_mention_d_auteur_est_coupee_sur_le_point_virgule_et_sans_les_traducteurs(mention):
    """Mutations : ne pas couper sur « ; » ; ne pas retirer « trad. », « traduit par », « préf. »."""
    assert _isbn_bnf(_notice(f"{OSCAR} / {mention}")) == (ISBN_ALBIN,)


def test_le_dc_creator_est_lu_en_prenom_nom_sans_dates_ni_role():
    """« Schmitt, Éric-Emmanuel (1960-....). Auteur du texte » est Éric-Emmanuel Schmitt. Mutation : ne pas inverser."""
    notice = _notice(OSCAR, createur="Schmitt, Éric-Emmanuel (1960-....). Auteur du texte")
    assert _isbn_bnf(notice) == (ISBN_ALBIN,)
    assert _isbn_bnf(notice, createur="Éric Schmitt") == ()


def test_un_createur_a_deux_noms_est_compare_nom_par_nom():
    """Mutation : ne comparer que la chaîne entière du créateur."""
    res, _ = _chercher(bnf=_bnf(_notice("Bref / Kyan Khojandi")), titre="Bref", createur="Kyan Khojandi, Navo")
    assert res.isbn == (ISBN_ALBIN,)


# ===== pannes : une source ne répond pas ====================================
@pytest.mark.parametrize(("google", "texte"), [
    (FausseReponse(status_code=503), "Google Books : réponse 503"),
    (FausseReponse(charge={"items": "oups"}), "Google Books : réponse illisible"),
    (requests.ConnectionError(f"coupé : {li.GOOGLE_BOOKS}?key={CLE}"), "Google Books : coupure réseau"),
])
def test_google_en_panne_la_bnf_reste_et_la_panne_est_dite(google, texte):
    """Mutation : avaler la panne (candidats sans `pannes`) ou arrêter la recherche."""
    res, _ = _chercher(google=google, bnf=_bnf(_notice(f"{OSCAR} / {SCHMITT}")))
    assert res.isbn == (ISBN_ALBIN,) and res.pannes == (texte,)


@pytest.mark.parametrize(("bnf", "texte"), [
    (_xml("", 503), "BnF : réponse 503"),
    (requests.ConnectionError("coupé : https://catalogue.bnf.fr/api/SRU?query=x"), "BnF : coupure réseau"),
])
def test_la_bnf_en_panne_google_reste_et_la_panne_est_dite(bnf, texte):
    """Un 5xx ou une coupure est la panne du service. Mutation : les rendre vides."""
    res, _ = _chercher(google=_google(_volume(OSCAR, SCHMITT, ISBN_ALBIN)), bnf=bnf)
    assert res.isbn == (ISBN_ALBIN,) and res.pannes == (texte,)


def _diagnostic(uri: str) -> FausseReponse:
    return _xml(f'{ENTETE}<srw:diagnostics><diag:diagnostic xmlns:diag="http://www.loc.gov/zing/srw/diagnostic/">'
                f"<diag:uri>{uri}</diag:uri><diag:message>message</diag:message></diag:diagnostic></srw:diagnostics>"
                "</srw:searchRetrieveResponse>")


@pytest.mark.parametrize(("bnf", "texte"), [
    (_xml("<html><title>Maintenance</title>pas du XML"), "BnF : réponse illisible"),
    (_diagnostic("info:srw/diagnostic/1/2"), "BnF : diagnostic SRU 2"),
    (_diagnostic("info:srw/diagnostic/1/1"), "BnF : diagnostic SRU 1"),
    (_diagnostic("sans numéro"), "BnF : diagnostic SRU illisible"),
], ids=["200-illisible", "service-indisponible", "erreur-generale", "diagnostic-sans-numero"])
def test_un_200_illisible_ou_un_diagnostic_du_service_est_une_panne_de_la_bnf(bnf, texte):
    """Revue, tour 2 (14/12) : une page de maintenance servie en 200, ou un diagnostic SRU général (1 à 9 : erreur ou
    indisponibilité du service), est une panne ; « rien trouvé » ferait écrire un précédent à un livre jamais cherché.
    Mutation : rendre « rien trouvé » sans panne (l'ancienne règle R3), ou ne compter que le non-XML."""
    res, _ = _chercher(google=_google(_volume(OSCAR, SCHMITT, ISBN_ALBIN)), bnf=bnf)
    assert res.isbn == (ISBN_ALBIN,) and res.pannes == (texte,)


def test_un_diagnostic_propre_a_la_requete_est_rien_trouve_a_la_bnf_sans_panne_et_journalise(caplog):
    """Un diagnostic de 10 et plus (syntaxe, index) tient au titre cherché, pas au service ; F4 : le journal le dit.
    Mutation : en faire une panne (seuil à 11), ou ne rien journaliser."""
    caplog.set_level(logging.DEBUG)
    res, _ = _chercher(google=_google(_volume(OSCAR, SCHMITT, ISBN_ALBIN)), bnf=_diagnostic("info:srw/diagnostic/1/10"))
    assert res == li.Candidats(isbn=(ISBN_ALBIN,), pannes=())
    assert "BnF : diagnostic SRU 10 propre à ce titre ; rien trouvé" in caplog.text


def test_les_deux_sources_muettes_trois_livres_de_suite_demandent_l_arret_de_la_source():
    """Revue, tour 2 (14/12) : Google coupé et BnF en 503 toute la journée ne doivent pas finir en passe « réussie »
    sans alerte. Mutation : seuil à 4, ou compter les livres où une seule source est muette."""
    session = FausseSession({li.GOOGLE_BOOKS: FausseReponse(status_code=500), li.BNF_SRU: _xml("", 503)})
    recherche = li.RechercheIsbn(session, CLE)
    assert [recherche.chercher(OSCAR, SCHMITT).arreter for _ in range(3)] == [False, False, True]


def test_une_source_qui_repond_remet_le_compte_des_livres_muets_a_zero():
    """Mutation : ne jamais remettre le compte à zéro (le 4e livre muet demanderait l'arrêt)."""
    session = FausseSession({li.GOOGLE_BOOKS: FausseReponse(status_code=500), li.BNF_SRU: _xml("", 503)})
    recherche = li.RechercheIsbn(session, CLE)
    vus = [recherche.chercher(OSCAR, SCHMITT).arreter for _ in range(2)]
    session.pages[li.BNF_SRU] = BNF_VIDE
    vus.append(recherche.chercher(OSCAR, SCHMITT).arreter)
    session.pages[li.BNF_SRU] = _xml("", 503)
    vus += [recherche.chercher(OSCAR, SCHMITT).arreter for _ in range(2)]
    assert vus == [False] * 5


def test_les_deux_sources_en_panne_aucun_candidat_deux_pannes():
    res, _ = _chercher(google=FausseReponse(status_code=500), bnf=_xml("", 502))
    assert res.isbn == () and res.pannes == ("Google Books : réponse 500", "BnF : réponse 502")


def test_les_deux_sources_ont_repondu_sans_candidat_aucune_panne():
    """Ce qui distingue « rien trouvé » (refus) de « n'a pas pu demander » (attendre)."""
    res, _ = _chercher()
    assert res == li.Candidats(isbn=(), pannes=())


def test_une_coupure_n_est_journalisee_que_par_le_nom_de_l_exception(caplog):
    caplog.set_level(logging.DEBUG)
    _chercher(google=requests.ConnectionError(f"coupé {CLE}"), bnf=requests.ConnectionError("coupé https://x?y"))
    assert "Google Books : coupure (ConnectionError)" in caplog.text and "BnF : coupure (ConnectionError)" in caplog.text
    assert CLE not in caplog.text and "https://x" not in caplog.text


# ===== Google coupé pour le passage =========================================
@pytest.mark.parametrize(("reponse", "texte"), [
    (FausseReponse(status_code=429, charge={"error": {"code": 429, "message": "Quota exceeded"}}), "quota épuisé"),
    (FausseReponse(status_code=400, charge={"error": {"code": 400, "details": [{"reason": "API_KEY_INVALID"}]}}),
     "clé refusée"),
])
def test_un_quota_ou_une_cle_refusee_coupe_google_pour_la_suite_du_passage(reponse, texte, caplog):
    """Au 2e livre, Google n'est plus appelé et la panne reste dite ; le journal l'annonce une fois.
    Mutation : ne pas retenir la coupure (Google rappelé à chaque livre)."""
    caplog.set_level(logging.DEBUG)
    session = FausseSession({li.GOOGLE_BOOKS: reponse, li.BNF_SRU: BNF_VIDE})
    recherche = li.RechercheIsbn(session, CLE)
    premier = recherche.chercher(OSCAR, SCHMITT)
    second = recherche.chercher("Bref", "Kyan Khojandi")
    assert [a["url"] for a in session.appels] == [li.GOOGLE_BOOKS, li.BNF_SRU, li.BNF_SRU]
    assert premier.pannes == second.pannes == (f"Google Books : {texte}",)
    assert caplog.text.count(f"Google Books : {texte} ; BnF seule") == 1


def test_une_coupure_de_google_au_passage_un_est_oubliee_au_passage_deux():
    """L'état est celui d'une recherche, pas du module. Mutation : état de module (le passage 2 n'appellerait pas Google)."""
    quota = FausseReponse(status_code=429, charge={"error": {"code": 429}})
    session = FausseSession({li.GOOGLE_BOOKS: quota, li.BNF_SRU: BNF_VIDE})
    li.RechercheIsbn(session, CLE).chercher(OSCAR, SCHMITT)
    li.RechercheIsbn(session, CLE).chercher(OSCAR, SCHMITT)
    assert [a["url"] for a in session.appels].count(li.GOOGLE_BOOKS) == 2


def test_une_simple_panne_de_google_ne_le_coupe_pas():
    """Un 503 est ponctuel. Mutation : couper Google à toute panne."""
    session = FausseSession({li.GOOGLE_BOOKS: FausseReponse(status_code=503), li.BNF_SRU: BNF_VIDE})
    recherche = li.RechercheIsbn(session, CLE)
    recherche.chercher(OSCAR, SCHMITT)
    recherche.chercher("Bref", "Kyan Khojandi")
    assert [a["url"] for a in session.appels].count(li.GOOGLE_BOOKS) == 2


@pytest.mark.parametrize("en_tetes", [{"Retry-After": "30"}, None], ids=["retry-after-court", "raison-de-debit"])
def test_un_429_de_debit_est_une_panne_de_ce_livre_et_ne_coupe_pas_google(en_tetes):
    """R2 (revue F12, 14/12) : un 429 à `Retry-After` court, ou à raison `rateLimitExceeded`, n'est pas le quota.
    Mutation : tout 429 coupe Google (le 2e livre n'appelle plus Google), ou la panne n'est pas dite."""
    corps = {"error": {"code": 429, **({} if en_tetes else {"errors": [{"reason": "rateLimitExceeded"}]})}}
    reponse = FausseReponse(status_code=429, charge=corps, headers=en_tetes)
    session = FausseSession({li.GOOGLE_BOOKS: reponse, li.BNF_SRU: BNF_VIDE})
    recherche = li.RechercheIsbn(session, CLE)
    premier = recherche.chercher(OSCAR, SCHMITT)
    recherche.chercher("Bref", "Kyan Khojandi")
    assert premier.pannes == ("Google Books : limite de débit",)
    assert [a["url"] for a in session.appels].count(li.GOOGLE_BOOKS) == 2


def test_sans_cle_google_n_est_pas_appele_et_la_panne_le_dit(caplog):
    caplog.set_level(logging.DEBUG)
    res, session = _chercher(bnf=_bnf(_notice(f"{OSCAR} / {SCHMITT}")), cle="")
    assert [a["url"] for a in session.appels] == [li.BNF_SRU]
    assert res.isbn == (ISBN_ALBIN,) and res.pannes == ("Google Books : clé absente",)
    assert "Google Books : clé absente ; BnF seule" in caplog.text


# ===== frontières et clé ====================================================
@pytest.mark.parametrize("createur", [None, "", "  "])
def test_sans_createur_aucun_appel(createur):
    """Règle 1 : le refus `no-creator-to-verify` est pour l'appelant ; ici, on ne dépense pas un appel."""
    res, session = _chercher(createur=createur)
    assert res == li.Candidats() and session.appels == []


def test_la_cle_n_apparait_ni_dans_les_params_ni_au_journal_ni_dans_le_resultat(caplog):
    """Mutation : mettre la clé dans `params`, ou dans un texte de panne."""
    caplog.set_level(logging.DEBUG)
    cas = [(_json("google_oscar.json"), BNF_VIDE),
           (FausseReponse(status_code=429, charge={"error": {"code": 429}}), BNF_VIDE),
           (FausseReponse(status_code=400, charge={"error": {"code": 400, "message": "API key not valid"}}), BNF_VIDE),
           (requests.ConnectionError(f"coupé {CLE}"), _xml("", 500))]
    for google, bnf in cas:
        res, session = _chercher(google=google, bnf=bnf)
        assert all(CLE not in json.dumps(a["params"]) and "key" not in a["params"] for a in session.appels)
        assert CLE not in repr(res)
    assert CLE not in caplog.text


def test_cle_absente_message_sans_chemin_ni_env():
    """La clé se lit dans `sources_liens` (rattrapage de `cle_api`) ; ici, la panne n'a ni `.env` ni chemin."""
    res, _ = _chercher(cle="")
    assert all(".env" not in p and "/" not in p and "\\" not in p for p in res.pannes)


def test_aucune_fixture_ne_garde_d_en_tete_ni_d_adresse_avec_une_cle():
    """Les réponses brutes n'en portent pas ; la clé est dans l'en-tête de la requête, que l'on ne versait pas."""
    fichiers = list(FIXTURES.iterdir())
    assert len(fichiers) >= 4
    for fichier in fichiers:
        texte = fichier.read_bytes().decode("utf-8")
        assert "X-Goog-Api-Key" not in texte and "key=" not in texte and "AIza" not in texte, fichier.name
        assert "\r" not in texte, fichier.name  # F13 : fixtures en LF
