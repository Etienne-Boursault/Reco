"""Qobuz par les pages : tables O, B et L du plan `pr-liens-qobuz-pages` (v4, T2). Aucun réseau, aucun Obscura.

Un faux lecteur sert des pages construites par le vrai `reconnaitre` (T1) ; les attendus sont en dur.
Voisin non étendu : `test_qobuz_enchainement.py` joue E1 à E13 avec un faux client MusicBrainz ; ici C est
une simple `Lecture` donnée à la main et le faux est le lecteur de pages, deux doublures sans préparation commune.
"""
from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest

import music_links_matching as m
import music_links_pipeline as pipeline
import qobuz_obscura as qo
import qobuz_pages as qp
from qobuz_musicbrainz import Lecture

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "liens" / "qobuz-pages"
FR = "https://www.qobuz.com/fr-fr/album/aimee-julien-dore/jgkn5ykpf3z5b"
GB = "https://www.qobuz.com/gb-en/album/aimee-julien-dore/jgkn5ykpf3z5b"
RECO = {"id": "ubm-1", "title": "aimée", "creator": "Julien Doré", "types": ["album"], "status": "validated"}
ARTISTE = {"id": "ubm-9", "title": "Achile", "types": ["artiste"], "status": "validated"}
RECHERCHE_ALBUM = "https://www.qobuz.com/fr-fr/search?q=aim%C3%A9e%20Julien%20Dor%C3%A9"
RECHERCHE_ARTISTE = "https://www.qobuz.com/fr-fr/search?q=Achile"
ATTENDRE = m.REASON_QOBUZ_NON_LU
MUET = Lecture(None, m.REASON_NO_MATCH, "aucun lien Qobuz")  # E9, B6
NON_LU = Lecture(None, m.REASON_QOBUZ_NON_LU, "MusicBrainz arrêté")  # E4, B7


def _album(titre: str, artiste: str, ident: str, slug: str = "slug", region: str = "fr-fr") -> qo.Page:
    """Une page d'album passée par le vrai `reconnaitre` (JSON-LD `MusicAlbum` et `Product`, comme la fixture de T1).

    `region` est celle de l'adresse FINALE : `gb-en` joue une redirection qu'Obscura a suivie seul (tour 1, constat 5)."""
    url = f"https://www.qobuz.com/{region}/album/{slug}/{ident}"
    html = ('<script type="application/ld+json">' + json.dumps({"@type": "Product", "name": titre,
            "brand": {"@type": "Brand", "name": artiste}}) + "</script>"
            '<script type="application/ld+json">' + json.dumps({"@type": "MusicAlbum", "name": titre}) + "</script>")
    return qo.reconnaitre(200, url, html)


def _artiste(nom: str, ident: str, region: str = "fr-fr") -> qo.Page:
    html = (f'<title>Discographie de {nom} - Téléchargez des albums - Qobuz</title>'
            '<meta property="og:type" content="artist">')
    return qo.reconnaitre(200, f"https://www.qobuz.com/{region}/interpreter/slug/{ident}", html)


def _resultats(*albums: tuple[str, str, str]) -> qo.Page:
    """Une recherche d'albums : (titre, artiste, identifiant) par résultat."""
    # `title` puis `aria-label`, comme la vraie page (défaut du 26/12/2026 : le motif traversait le guillemet entre les deux)
    corps = "".join(f'<a class="x" href="/fr-fr/album/slug/{i}" title="Plus de détails sur {t} par {a}."'
                    f' aria-label="Plus de détails sur {t} par {a}.">' for t, a, i in albums)
    html = '<script type="application/ld+json">{"@type": "SearchResultsPage"}</script>' + corps
    return qo.reconnaitre(200, "https://www.qobuz.com/fr-fr/search/albums/x", html)


def _resultats_artistes(*idents: str) -> qo.Page:
    html = ('<script type="application/ld+json">{"@type": "SearchResultsPage"}</script>'
            + "".join(f'<a href="/fr-fr/interpreter/slug/{i}">' for i in idents))
    return qo.reconnaitre(200, "https://www.qobuz.com/fr-fr/search/artists/x", html)


class Faux:
    """Le lecteur : sert les pages données par adresse, note ce qui est lu, compté ou remis à neuf."""

    def __init__(self, pages: dict[str, qo.Page | Exception] | None = None, *, cause: str | None = None) -> None:
        self.pages, self.cause = pages or {}, cause
        self.lues: list[str] = []
        self.comptes: list[str] = []
        self.arrets = 0

    def fermeture(self, actif: bool = True, budget: float = 0.0) -> str | None:
        return qo.CAUSE_COUPEE if not actif else self.cause

    def lire(self, url: str) -> qo.Page:
        self.lues.append(url)
        page = self.pages[url]
        if isinstance(page, Exception):
            raise page
        return page

    def compter(self, sort: str) -> None:
        self.comptes.append(sort)

    def arreter(self) -> None:
        self.arrets += 1


def _resoudre(faux: Faux, lecture: Lecture, reco: dict = RECO, kind: str = "album", *, actif: bool = True) -> m.Resolution:
    return qp.pages_sans_lever(qp.Contexte(faux, actif, 300.0), reco, kind, lecture)


def _pose(res: m.Resolution) -> tuple[str, str] | None:
    """(adresse, source) du lien posé, ou None."""
    return (res.link.url, res.link.source) if res.link else None


# ===== Table O : B fermée, et ce que la carte dit =============================
@pytest.mark.parametrize(("cause", "attendu"), [
    pytest.param(qo.CAUSE_ABSENT, (None, ATTENDRE, "navigateur absent"), id="O2-absent"),
    pytest.param(qo.CAUSE_REFUS, (None, ATTENDRE, "Qobuz a refusé"), id="O3-arret"),
    pytest.param(qo.CAUSE_BUDGET, (None, ATTENDRE, "budget de l'étape"), id="O4-budget"),
])
@pytest.mark.parametrize("lecture", [MUET, NON_LU], ids=["B6", "B7"])
def test_b9_fermee_la_carte_attend_et_aucune_page_n_est_ouverte(cause, attendu, lecture):
    faux = Faux(cause=cause)
    res = _resoudre(faux, lecture)
    assert (res.link, res.reason, res.detail) == attendu and faux.lues == []


@pytest.mark.parametrize("lecture", [MUET, NON_LU], ids=["B6", "B7"])
def test_o1_interrupteur_coupe_rend_la_sortie_de_c_telle_quelle(lecture):
    faux = Faux()
    res = _resoudre(faux, lecture, actif=False)
    assert (res.link, res.reason, res.detail) == (None, lecture.reason, lecture.detail) and faux.lues == []


def test_o5_ouverte_la_recherche_est_lue():
    faux = Faux({RECHERCHE_ALBUM: _resultats()})
    _resoudre(faux, MUET)
    assert faux.lues == [RECHERCHE_ALBUM]


# ===== Table B : ce que C a rendu =============================================
@pytest.mark.parametrize("lecture", [
    pytest.param(Lecture(None, m.REASON_QOBUZ_REJETE, "adresse Qobuz de cet album déjà refusée"), id="B3-rejete"),
    pytest.param(Lecture(None, m.REASON_QOBUZ_CONTROLE, "x"), id="B3-controle"),
    pytest.param(Lecture(None, m.REASON_NO_CREATOR), id="sans-createur"),
])
def test_b3_rien_et_aucune_page_quand_l_editeur_ou_le_controle_a_refuse(lecture):
    faux = Faux()
    res = _resoudre(faux, lecture)
    assert (res.link, res.reason, res.detail) == (None, lecture.reason, lecture.detail) and faux.lues == []


def test_b4_une_adresse_fr_fr_reste_posee_sans_page():
    faux = Faux()
    assert _pose(_resoudre(faux, Lecture(FR, m.REASON_LINKED))) == (FR, "qobuz:album/jgkn5ykpf3z5b") and faux.lues == []


@pytest.mark.parametrize("actif", [True, False], ids=["pages-allumees", "pages-coupees"])
@pytest.mark.parametrize(("refuse", "lecture", "attendu"), [
    pytest.param(GB, Lecture(FR, m.REASON_LINKED), (FR, "qobuz:album/jgkn5ykpf3z5b", m.REASON_LINKED, ""), id="fr-posee"),
    pytest.param(FR, Lecture(GB, m.REASON_LINKED), (GB, "qobuz:album/jgkn5ykpf3z5b", m.REASON_LINKED, ""), id="etrangere-posee"),
    pytest.param(GB, NON_LU, (None, None, ATTENDRE, "MusicBrainz arrêté"), id="non-lue"),
    pytest.param(GB, MUET, (None, None, m.REASON_NO_MATCH, "aucun lien Qobuz"), id="introuvable"),
], )
def test_b8_un_lien_qobuz_refuse_sur_la_carte_n_ouvre_aucune_page_et_rend_la_sortie_de_c(actif, refuse, lecture, attendu):
    """Constats 2 et 3 du tour 1 : la table d'états de la garde (refus sur la carte × sortie de C × pages allumées ou coupées).
    Mutation : retirer la garde de `_pages` (la recherche de B6 et B7 et la page `fr-fr` de L repartent)."""
    faux = Faux({RECHERCHE_ALBUM: _resultats(), FR: _album("aimée", "Julien Doré", "jgkn5ykpf3z5b", "aimee-julien-dore")})
    res = _resoudre(faux, lecture, {**RECO, "linksRejected": [refuse]}, actif=actif)
    assert (*(_pose(res) or (None, None)), res.reason, res.detail) == attendu and faux.lues == []


@pytest.mark.parametrize("lecture", [MUET, NON_LU,
                                     Lecture(None, m.REASON_AMBIGUOUS, "2 candidats"),
                                     Lecture(None, m.REASON_TITLE_MISMATCH),
                                     Lecture(None, m.REASON_ARTIST_MISMATCH)],
                         ids=["E9", "E4-E6", "E8", "E7-titre", "E7-artiste"])
def test_b6_b7_la_recherche_part_pour_ce_que_c_n_a_pas_trouve(lecture):
    faux = Faux({RECHERCHE_ALBUM: _resultats()})
    assert _resoudre(faux, lecture).reason == m.REASON_NO_MATCH and faux.lues == [RECHERCHE_ALBUM]


def test_b10_un_refus_attend_et_ne_lit_rien_de_plus():
    faux = Faux({RECHERCHE_ALBUM: qo.Page(qo.REFUS)})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason, res.detail) == (None, ATTENDRE, "Qobuz a refusé") and faux.lues == [RECHERCHE_ALBUM]


def test_b11_une_page_illisible_attend():
    faux = Faux({RECHERCHE_ALBUM: qo.Page(qo.INCONNUE)})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason, res.detail) == (None, ATTENDRE, "page illisible")


def test_b11_une_exception_est_non_lue_erreur_et_remet_le_lecteur_a_neuf():
    faux = Faux({RECHERCHE_ALBUM: ValueError("boum")})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason, res.detail) == (None, ATTENDRE, "erreur")
    assert faux.comptes == [qo.INCONNUE] and faux.arrets == 1


def test_garde_sans_client_une_exception_est_non_lue_et_la_carte_suivante_continue():
    """E3 : la garde des pages ne passe pas par `qobuz_sans_lever`, `carte_en_panne` n'existe même pas ici."""
    faux = Faux({RECHERCHE_ALBUM: ValueError("boum")})
    ctx = qp.Contexte(faux, True, 300.0)
    premiere = pipeline._resolve_qobuz(RECO, None, kind="album", pages=ctx)
    faux.pages[RECHERCHE_ALBUM] = _resultats()
    suivante = pipeline._resolve_qobuz(RECO, None, kind="album", pages=ctx)
    assert (premiere.reason, premiere.detail) == (ATTENDRE, "erreur") and suivante.reason == m.REASON_NO_MATCH


# ===== B12 : la recherche =====================================================
def test_b12_aucun_resultat_rien_trouve():
    faux = Faux({RECHERCHE_ALBUM: qo.reconnaitre(200, "https://www.qobuz.com/fr-fr/search/albums/x",
                                                 (FIXTURES / "recherche-vide.html").read_text(encoding="utf-8"))})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason, res.detail) == (None, m.REASON_NO_MATCH, "aucun résultat")


def test_edition_a_une_autre_edition_seule_ne_pose_rien():
    """E9 « autre édition seule » : la recherche ne trouve que « (Deluxe) », que `verdict` seul accepterait par `cores_match`."""
    reco = {**RECO, "title": "Mesdames", "creator": "Eddy de Pretto"}
    url = "https://www.qobuz.com/fr-fr/search?q=Mesdames%20Eddy%20de%20Pretto"
    faux = Faux({url: _resultats(("Mesdames (Deluxe)", "Eddy de Pretto", "d1"))})
    res = _resoudre(faux, Lecture(None, m.REASON_NO_MATCH, "autre édition seule"), reco)
    assert (res.link, res.reason, res.detail) == (None, m.REASON_TITLE_MISMATCH, "autre édition seule")
    assert faux.lues == [url]  # aucune page de candidat


def test_f1_la_vraie_page_de_recherche_rend_un_candidat_au_titre_et_a_l_artiste_propres():
    """Défaut du 26/12/2026 : sur la vraie page, `title` puis `aria-label` portent la même phrase, et le titre rendu
    traversait le guillemet (`Les amants parallèles par Vincent Delerm." aria-label="Plus de détails sur …`).
    Mutation : remettre `(.+)` à la place de `([^"]+)` pour le titre dans `_RE_DETAIL`."""
    candidats = qp._candidats_albums((FIXTURES / "recherche-album.html").read_text(encoding="utf-8"))
    assert [(c.title, c.artist, c.url) for c in candidats] == [
        ("Les amants parallèles", "Vincent Delerm",
         "https://www.qobuz.com/fr-fr/album/les-amants-paralleles-vincent-delerm/wwcxxpjs0jxkc")]


def test_f1_une_recherche_d_album_sur_la_vraie_page_pose_le_lien():
    """De bout en bout : la vraie page de résultats, puis la page d'album qui confirme (la fixture `album-fr.html` est
    celle d'« aimée », d'où `_album` pour le JSON-LD de cet album-ci)."""
    reco = {**RECO, "title": "Les Amants parallèles", "creator": "Vincent Delerm"}
    cherche = "https://www.qobuz.com/fr-fr/search?q=Les%20Amants%20parall%C3%A8les%20Vincent%20Delerm"
    album = "https://www.qobuz.com/fr-fr/album/les-amants-paralleles-vincent-delerm/wwcxxpjs0jxkc"
    resultats = qo.reconnaitre(200, "https://www.qobuz.com/fr-fr/search/albums/x",
                               (FIXTURES / "recherche-album.html").read_text(encoding="utf-8"))
    faux = Faux({cherche: resultats,
                 album: _album("Les amants parallèles", "Vincent Delerm", "wwcxxpjs0jxkc", "les-amants-paralleles-vincent-delerm")})
    res = _resoudre(faux, MUET, reco)
    assert _pose(res) == (album, "qobuz:album/wwcxxpjs0jxkc") and faux.lues == [cherche, album]


def test_f1_un_titre_qui_contient_par_garde_son_par_et_l_artiste_s_arrete_au_dernier():
    balise = ('<a href="/fr-fr/album/slug/p1" title="Plus de détails sur Par hasard par moments par Artiste X."'
              ' aria-label="Plus de détails sur Par hasard par moments par Artiste X.">')
    assert [(c.title, c.artist) for c in qp._candidats_albums(balise)] == [("Par hasard par moments", "Artiste X")]


def test_f1_la_vraie_page_de_recherche_d_artiste_rend_cinq_pages_distinctes_dans_l_ordre():
    """Fixture réduite aux vraies balises `<a>` de la page lue le 18/12/2026 (la page entière fait 1,3 Mo) : huit
    balises, sept artistes, dont le premier deux fois ; `PAGES_ARTISTES` garde les cinq premiers."""
    urls = qp._urls_artistes((FIXTURES / "recherche-artiste.html").read_text(encoding="utf-8"))
    assert urls == [f"https://www.qobuz.com/fr-fr/interpreter/{p}" for p in (
        "juliette-armanet/1616054", "jean-pierre-armanet/11152358", "moodoid/1267983", "ricky-hollywood/152213", "sab/152618")]


def test_b12_un_homonyme_d_un_autre_artiste_est_refuse():
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Quelqu'un d'autre", "a1"))})
    assert _resoudre(faux, MUET).reason == m.REASON_ARTIST_MISMATCH and faux.lues == [RECHERCHE_ALBUM]


def test_b12_deux_albums_au_titre_exact_et_a_l_artiste_juste_sont_ambigus():
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1"), ("aimée", "Julien Doré", "a2"))})
    assert _resoudre(faux, MUET).reason == m.REASON_AMBIGUOUS and faux.lues == [RECHERCHE_ALBUM]


# ===== B13 et B14 : la page du candidat =======================================
@pytest.mark.parametrize(("page", "raison"), [
    pytest.param(_album("aimée (Live)", "Julien Doré", "a1"), m.REASON_TITLE_MISMATCH, id="titre"),
    pytest.param(_album("aimée", "Quelqu'un d'autre", "a1"), m.REASON_ARTIST_MISMATCH, id="artiste"),
])
def test_b13_la_page_du_candidat_refusee_ne_pose_rien(page, raison):
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")), candidat: page})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason) == (None, raison) and faux.lues == [RECHERCHE_ALBUM, candidat]


def test_b14_la_page_confirmee_pose_le_lien_fr_fr_de_l_adresse_finale():
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")),
                 candidat: _album("aimée", "Julien Doré", "a1")})
    res = _resoudre(faux, NON_LU)
    assert _pose(res) == (candidat, "qobuz:album/a1") and (res.reason, res.detail) == (m.REASON_LINKED, "par la page")


def test_b14_une_page_redirigee_hors_de_fr_fr_ne_confirme_rien():
    """Constat 5 : Obscura suit seul `/fr-fr/…` vers `/gb-en/…` ; l'adresse finale n'est pas posée comme confirmée en français.
    Mutation : retirer le contrôle de la région dans `_confirmer`."""
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")),
                 candidat: _album("aimée", "Julien Doré", "a1", region="gb-en")})
    res = _resoudre(faux, MUET)
    assert (res.link, res.reason, res.detail) == (None, m.REASON_NO_MATCH, "page redirigée vers gb-en")


def test_b14_une_page_d_un_autre_genre_ne_pose_rien():
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")), candidat: _artiste("Julien Doré", "9")})
    assert _resoudre(faux, MUET).reason == m.REASON_NO_MATCH


def test_b14_une_page_qui_n_existe_plus_ne_pose_rien():
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    faux = Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")), candidat: qo.Page(qo.INTROUVABLE)})
    assert _resoudre(faux, MUET).reason == m.REASON_NO_MATCH


# ===== Un artiste : pas de nom dans la recherche, chaque page se confirme =======
def test_artiste_une_seule_page_confirmee_est_posee():
    faux = Faux({RECHERCHE_ARTISTE: _resultats_artistes("11", "22"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/11": _artiste("Autre", "11"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/22": _artiste("Achile", "22")})
    res = _resoudre(faux, MUET, ARTISTE, "artist")
    assert _pose(res) == ("https://www.qobuz.com/fr-fr/interpreter/slug/22", "qobuz:artist/22")


def test_artiste_une_page_redirigee_hors_de_fr_fr_ne_confirme_rien_et_ne_rend_pas_ambigu():
    """Constat 5, recherche d'artiste. Mutation : retirer le contrôle de la région dans la boucle des artistes."""
    deux = Faux({RECHERCHE_ARTISTE: _resultats_artistes("11", "22"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/11": _artiste("Achile", "11", "gb-en"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/22": _artiste("Achile", "22")})
    assert _pose(_resoudre(deux, MUET, ARTISTE, "artist")) == ("https://www.qobuz.com/fr-fr/interpreter/slug/22",
                                                                "qobuz:artist/22")
    seule = Faux({RECHERCHE_ARTISTE: _resultats_artistes("11"),
                  "https://www.qobuz.com/fr-fr/interpreter/slug/11": _artiste("Achile", "11", "gb-en")})
    res = _resoudre(seule, MUET, ARTISTE, "artist")
    assert (res.link, res.reason, res.detail) == (None, m.REASON_NO_MATCH, "aucun artiste confirmé par sa page")


def test_artiste_deux_pages_confirmees_sont_ambigues_et_aucune_n_est_confirmee_rien():
    deux = Faux({RECHERCHE_ARTISTE: _resultats_artistes("11", "22"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/11": _artiste("Achile", "11"),
                 "https://www.qobuz.com/fr-fr/interpreter/slug/22": _artiste("Achile", "22")})
    assert _resoudre(deux, MUET, ARTISTE, "artist").reason == m.REASON_AMBIGUOUS
    aucune = Faux({RECHERCHE_ARTISTE: _resultats_artistes("11"),
                   "https://www.qobuz.com/fr-fr/interpreter/slug/11": _artiste("Autre", "11")})
    assert _resoudre(aucune, MUET, ARTISTE, "artist").reason == m.REASON_NO_MATCH


def test_artiste_au_plus_cinq_pages_de_candidats_sont_ouvertes():
    idents = [str(i) for i in range(10, 18)]
    pages = {f"https://www.qobuz.com/fr-fr/interpreter/slug/{i}": _artiste("Autre", i) for i in idents}
    faux = Faux({RECHERCHE_ARTISTE: _resultats_artistes(*idents), **pages})
    _resoudre(faux, MUET, ARTISTE, "artist")
    assert len(faux.lues) == 1 + qp.PAGES_ARTISTES


# ===== Table L : une adresse étrangère de MusicBrainz ==========================
ETRANGERE = Lecture(GB, m.REASON_LINKED)


def _locale(page: qo.Page | Exception | None, **kw) -> tuple[m.Resolution, Faux]:
    faux = Faux({FR: page} if page is not None else {}, **kw)
    return _resoudre(faux, ETRANGERE), faux


def test_l0_une_adresse_fr_fr_deja_refusee_n_ouvre_aucune_page():
    """Le refus de l'adresse `fr-fr` est un refus sur la carte : la garde de `_pages` rend la sortie de C (constat 3)."""
    faux = Faux()
    res = _resoudre(faux, ETRANGERE, {**RECO, "linksRejected": [FR]})
    assert (_pose(res), res.reason) == ((GB, "qobuz:album/jgkn5ykpf3z5b"), m.REASON_LINKED) and faux.lues == []


def test_l1_la_page_francaise_verifiee_est_posee_en_fr_fr():
    res, faux = _locale(_album("aimée", "Julien Doré", "jgkn5ykpf3z5b", "aimee-julien-dore"))
    assert _pose(res) == (FR, "qobuz:album/jgkn5ykpf3z5b") and res.detail == "page française vérifiée"
    assert faux.lues == [FR]


def test_l1_une_adresse_sans_region_ouvre_aussi_la_page_fr_fr():
    faux = Faux({FR: _album("aimée", "Julien Doré", "jgkn5ykpf3z5b", "aimee-julien-dore")})
    res = _resoudre(faux, Lecture("https://www.qobuz.com/album/aimee-julien-dore/jgkn5ykpf3z5b", m.REASON_LINKED))
    assert faux.lues == [FR] and res.link.url == FR


def test_l1_une_page_redirigee_hors_de_fr_fr_pose_l_adresse_etrangere_de_c_avec_sa_raison():
    """Constat 5 : `/fr-fr/…` redirigée vers `/gb-en/…` par Qobuz ; rien n'est posé comme confirmé en français.
    Mutation : retirer le contrôle de la région dans `_locale`."""
    res, _ = _locale(_album("aimée", "Julien Doré", "jgkn5ykpf3z5b", "aimee-julien-dore", "gb-en"))
    assert _pose(res) == (GB, "qobuz-locale:redirigée vers gb-en") and res.reason == m.REASON_LINKED


def test_l2_la_page_absente_pose_l_adresse_etrangere_avec_sa_raison():
    res, _ = _locale(qo.Page(qo.INTROUVABLE))
    assert _pose(res) == (GB, "qobuz-locale:absente du catalogue français") and res.reason == m.REASON_LINKED


def test_l3a_un_autre_identifiant_ne_pose_rien_et_la_recherche_prend_le_relais():
    faux = Faux({FR: _album("aimée", "Julien Doré", "autre", "aimee-julien-dore"), RECHERCHE_ALBUM: _resultats()})
    res = _resoudre(faux, ETRANGERE)
    assert (res.link, res.reason) == (None, m.REASON_NO_MATCH) and faux.lues == [FR, RECHERCHE_ALBUM]


@pytest.mark.parametrize("page", [_album("aimée (édition limitée)", "Julien Doré", "jgkn5ykpf3z5b", "aimee-julien-dore"),
                                  _album("aimée", "Quelqu'un d'autre", "jgkn5ykpf3z5b", "aimee-julien-dore")], ids=["titre", "artiste"])
def test_l3b_meme_identifiant_titre_different_pose_l_adresse_etrangere(page):
    res, _ = _locale(page)
    assert _pose(res) == (GB, "qobuz-locale:titre de la page française différent")


@pytest.mark.parametrize(("cause", "detail"), [
    pytest.param(qo.CAUSE_ABSENT, "navigateur absent", id="O2"),
    pytest.param(qo.CAUSE_REFUS, "Qobuz a refusé", id="O3"),
    pytest.param(qo.CAUSE_BUDGET, "budget de l'étape", id="O4"),
])
def test_l4_b_fermee_avant_la_page_pose_l_adresse_etrangere_sans_ouvrir_de_page(cause, detail):
    res, faux = _locale(None, cause=cause)
    assert _pose(res) == (GB, f"qobuz-locale:page française non lue : {detail}") and faux.lues == []


def test_l4_interrupteur_coupe_pose_l_adresse_etrangere():
    faux = Faux()
    res = _resoudre(faux, ETRANGERE, actif=False)
    assert _pose(res) == (GB, "qobuz-locale:page française non lue : pages Qobuz coupées") and faux.lues == []


@pytest.mark.parametrize(("page", "detail"), [
    pytest.param(qo.Page(qo.REFUS), "Qobuz a refusé", id="refus"),
    pytest.param(qo.Page(qo.INCONNUE), "page illisible", id="illisible"),
])
def test_l5_une_page_refusee_ou_illisible_pose_l_adresse_etrangere(page, detail):
    res, _ = _locale(page)
    assert _pose(res) == (GB, f"qobuz-locale:page française non lue : {detail}")


def test_l5_une_page_d_un_autre_genre_pose_l_adresse_etrangere():
    res, _ = _locale(_artiste("Julien Doré", "9"))
    assert _pose(res) == (GB, "qobuz-locale:page française non lue : page illisible")


def test_l7_une_exception_ne_pose_rien_et_attend():
    res, faux = _locale(ValueError("boum"))
    assert (res.link, res.reason, res.detail) == (None, ATTENDRE, "erreur") and faux.arrets == 1


# ===== Par `run` : la variable, le câblage, F17 ================================
def _ecrire(racine: Path, reco: dict) -> Path:
    dossier = racine / "src"
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{reco['id']}.json"
    chemin.write_text(json.dumps(reco, ensure_ascii=False), encoding="utf-8")
    return chemin


@pytest.fixture
def sans_autres_plateformes(monkeypatch):
    monkeypatch.setattr(pipeline, "_resolve_search", lambda *a, **k: m.Resolution(None, m.REASON_NO_MATCH))


def _faux_complet() -> Faux:
    candidat = "https://www.qobuz.com/fr-fr/album/slug/a1"
    return Faux({RECHERCHE_ALBUM: _resultats(("aimée", "Julien Doré", "a1")),
                 candidat: _album("aimée", "Julien Doré", "a1")})


def test_run_ouvre_la_voie_b_quand_la_variable_est_absente_et_la_ferme_a_zero(tmp_path, monkeypatch, sans_autres_plateformes):
    chemin = _ecrire(tmp_path, RECO)
    monkeypatch.delenv("RECO_QOBUZ_PAGES")
    ouvert = _faux_complet()
    rapport = pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=None, lecteur=ouvert)
    assert len(ouvert.lues) == 2 and rapport.reasons == {m.REASON_LINKED: 1}
    assert [x["url"] for x in json.loads(chemin.read_text(encoding="utf-8"))["links"]] == [
        "https://www.qobuz.com/fr-fr/album/slug/a1"]
    monkeypatch.setenv("RECO_QOBUZ_PAGES", "0")
    ferme = _faux_complet()
    pipeline.run(root=_ecrire(tmp_path / "autre", RECO).parents[1], session=None, sleep=0, client=None, lecteur=ferme)
    assert ferme.lues == []


def test_run_sans_lecteur_ne_lit_aucune_page(tmp_path, monkeypatch, sans_autres_plateformes):
    _ecrire(tmp_path, RECO)
    monkeypatch.delenv("RECO_QOBUZ_PAGES")
    monkeypatch.setattr(qp, "lecteur_du_processus", lambda: pytest.fail("le lecteur ne doit pas être demandé"))
    pipeline.run(root=tmp_path, session=None, sleep=0, client=None, lecteur=None)


def test_f17_un_lien_qobuz_ajoute_pendant_la_lecture_n_est_pas_double_et_la_carte_reste_en_octets(
        tmp_path, monkeypatch, sans_autres_plateformes):
    """La page est lue, puis un lien Qobuz apparaît sur la carte avant l'écriture : `controle_qobuz` l'arrête (I1)."""
    chemin = _ecrire(tmp_path, RECO)
    avant = chemin.read_bytes()
    monkeypatch.delenv("RECO_QOBUZ_PAGES")
    cartes: list[dict] = []
    lire = pipeline.read_json
    monkeypatch.setattr(pipeline, "read_json", lambda p: cartes.append(lire(p)) or cartes[-1])
    faux = _faux_complet()
    lire_page = faux.lire
    faux.lire = lambda url: (cartes[-1].setdefault("links", []).append(
        {"label": "Qobuz", "url": "https://www.qobuz.com/fr-fr/album/deja/1"}), lire_page(url))[1]
    journal = MagicMock()
    monkeypatch.setattr(pipeline, "log", journal)
    pipeline.run(root=tmp_path, session=None, sleep=0, apply=True, client=None, lecteur=faux)
    assert len(faux.lues) == 2  # la page a bien été lue : le lien existait au moment du contrôle
    assert any("lien Qobuz déjà présent" in str(c.args) for c in journal.error.call_args_list)
    assert chemin.read_bytes() == avant
