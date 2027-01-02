"""Tests de `tools/sorties_annoncees.py`, partie écriture : ce que la relance quotidienne écrit.

R4b-T3, 8/12/2026. Situations du § 5.1 du plan des reprises R4 à R6 : S8 (les contrôles C1 à C6,
tous avant la première écriture d'une carte, puis les six écritures dans l'ordre), S9, S11, S12,
S14, et EL-3 (les rejets se comparent par clé). La lecture (S1 à S7, S10, S13) est dans
`test_sorties_annoncees_lecture.py`. Le corpus (fiches, mentions, cartes) est celui de
`_reunion_corpus`, sous `tmp_path` ; les passes de liens, Matrix et l'horloge sont remplacés, et le
verrou de la chaîne est tenu par la fixture `role_pipeline`.
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest

import _reunion_corpus as rc
import common
import date_sortie
import ecrire_oeuvre as eo
import liens_journaux as lj
import liens_oeuvre as lo
import liens_reunion
import review_lock
import sorties_annoncees as sa
import sorties_plan as sp
from _reunion_corpus import SOURCE, L
from test_liens_reunion import _attendue

CLE, CLE2 = f"{SOURCE}/ubm-1", f"{SOURCE}/ubm-2"
URL_A = "https://www.deezer.com/album/1"
URL_B = "https://music.apple.com/fr/album/2"
URL_C = "https://open.spotify.com/album/3"
RECHERCHE = "https://www.deezer.com/search/Rebelle"
SPOTIFY = "https://open.spotify.com/album/X"
SPOTIFY_SI = "https://open.spotify.com/album/X?si=abc"
INTERRUPTEURS = ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT")
ENV = {"RECO_SORTIES_ANNONCEES": "1", **dict.fromkeys(INTERRUPTEURS, "1")}  # la sonde et l'étape lisent tout dans `env`
MIDI = datetime(2026, 11, 27, 8, 0, tzinfo=UTC)  # J+7 de la sortie du 20/11
MESSAGE_A = ("🗓️ « (Re)belle » : 1 lien trouvé après sa sortie du 20/11 (Deezer), écrit sur la carte et sur "
             "l'œuvre. Ils apparaîtront sur l'écran « Publier » au prochain lot ; à retirer en relecture s'ils "
             "sont faux.\nCarte : demo/ubm-1\nhttp://reco.test/ep?guid=yt-1")


@pytest.fixture(autouse=True)
def poste(monkeypatch, contenu, role_pipeline):
    """Paris = UTC+1 (sans `tzdata` sous Windows), journaux d'essai, interrupteurs d'O2-7 à 1, verrou de la chaîne tenu."""
    faux = lambda _nom: timezone(timedelta(hours=1))
    monkeypatch.setattr(sa, "ZoneInfo", faux)
    monkeypatch.setattr(date_sortie, "ZoneInfo", faux)
    monkeypatch.setattr(common, "OUTPUT_DIR", contenu / "output")
    for nom in INTERRUPTEURS:
        monkeypatch.setenv(nom, "1")
    import contextlib
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", contextlib.nullcontext)


def chemin(rid="ubm-1"):
    return common.RECOS_DIR / SOURCE / f"{rid}.json"


def carte(rid="ubm-1", links=None, **champs):
    """Une carte validée, sortie le 20/11, sans mention : un brouillon validé non finalisé."""
    return rc.carte(rid, [] if links is None else links, types=["album"], releaseDate="2026-11-20",
                    title="(Re)belle", **champs)


def publiee(rid="ubm-1", item="f1", links=None, **champs):
    """La même carte, publiée : une mention et la fiche `item` (créée au besoin)."""
    if not (common.ITEMS_DIR / SOURCE / f"{item}.json").exists():
        rc.fiche(item, types=["album"], title="(Re)belle")
    rc.mention(rid, item)
    return carte(rid, links, **champs)


class Passe:
    """Une passe de liens factice : ajoute `liens[rid]` (une liste de `(libellé, adresse)`) à la carte de la copie."""

    def __init__(self, liens=None, externes=None):
        self.liens, self.externes, self.appels = liens or {}, externes or {}, 0

    def __call__(self, source, ids):
        self.appels += 1
        for rid in ids:
            doc = rc.lire(common.RECOS_DIR / source / f"{rid}.json")
            doc["links"] += [{"kind": "streaming", "label": nom, "url": u, "ethics": "neutral"}
                             for nom, u in self.liens.get(rid, [])]
            if self.externes.get(rid):
                doc["externalIds"] = {**doc.get("externalIds", {}), **self.externes[rid]}
            rc.ecrire(common.RECOS_DIR / source / f"{rid}.json", doc)


def passe(*liens, externes=None):
    """La passe d'une seule carte, `ubm-1`."""
    return Passe({"ubm-1": list(liens)}, {"ubm-1": externes or {}})


def casse(_texte):
    raise OSError("Matrix coupé")


class Banc:
    def __init__(self, tmp_path):
        self.tmp, self.chemin_etat = tmp_path, tmp_path / "etat" / "sorties.json"
        self.messages, self.maintenant = [], MIDI

    def lancer(self, passes, **kw):
        reglages = {"env": ENV, "maintenant": lambda: self.maintenant,
                    "source": SOURCE, "passes": [("musique", passes)], "notify": self.messages.append,
                    "review_url": "http://reco.test"}
        reglages.update(kw)
        return sa.relancer(chemin_etat=self.chemin_etat, **reglages)

    def etat(self):
        return rc.lire(self.chemin_etat)

    def fichiers(self):
        """Tous les fichiers du corpus et des journaux (hors l'état de la relance), en octets."""
        return {str(p.relative_to(self.tmp)): p.read_bytes() for p in self.tmp.rglob("*")
                if p.is_file() and "etat" not in p.relative_to(self.tmp).parts}

    def demain(self):
        self.maintenant += timedelta(days=1)


@pytest.fixture
def banc(tmp_path):
    return Banc(tmp_path)


def liens_de_la_carte(rid="ubm-1"):
    return [lien["url"] for lien in rc.lire(chemin(rid))["links"]]


def urls_de_la_fiche(item="f1"):
    return [lien["url"] for lien in rc.liens_de(item) or []]


# --- S8 : les écritures --------------------------------------------------------------------

def test_s8_une_carte_publiee_ecrit_la_carte_la_fiche_les_journaux_l_etat_et_le_message(banc):
    publiee(links=[L(RECHERCHE)])
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A})) == 0
    assert liens_de_la_carte() == [URL_A] and rc.lire(chemin())["externalIds"] == {"deezer": URL_A}
    assert urls_de_la_fiche() == [URL_A]
    assert rc.lire(common.ITEMS_DIR / SOURCE / "f1.json")["externalIds"] == {"deezer": URL_A}
    retraits = lj.lire(lj.RETRAITS)[0]
    assert [(r["regle"], r["carte"], r["url"], r["direct"]) for r in retraits] == [("R-L2", "ubm-1", RECHERCHE, URL_A)]
    assert banc.etat() == {**sp.etat_vide(), "dernier_jour": "2026-11-27", "relancees": [CLE],
                           "liens_au_depart": {CLE: [RECHERCHE]}, "ajoutees": {CLE: [URL_A]},
                           "identifiants": {CLE: {"deezer": URL_A}}}
    assert banc.messages == [MESSAGE_A]


def test_une_carte_publiee_ne_recoit_pas_la_fiche_tmdb_d_une_oeuvre_de_meme_titre(banc):
    """Revue de liens-reprise, constat 5 : la fiche de l'œuvre connue ne se pose que sur un brouillon que la passe TMDB relira."""
    # « film » en plus d'« album » : les types servis par la relance ne comptent pas le film, et la garde du type de la
    # fiche ne doit pas être ce qui retient la fiche ici.
    rc.fiche("f1", types=["album", "film"], title="(Re)belle")
    rc.mention("ubm-1", "f1")
    rc.carte("ubm-1", [], types=["album", "film"], releaseDate="2026-11-20", title="(Re)belle")
    rc.carte("ubm-2", [], types=["album", "film"], title="(Re)belle", guid="autre", status="validated",
             externalIds={"tmdb": "64690", "tmdbType": "movie"})
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert liens_de_la_carte() == [URL_A] and "externalIds" not in rc.lire(chemin())
    assert "externalIds" not in rc.lire(common.ITEMS_DIR / SOURCE / "f1.json")


def test_s8_un_brouillon_valide_non_finalise_n_ecrit_que_la_carte_sans_fiche_ni_reunion(banc, monkeypatch):
    carte()
    monkeypatch.setattr(liens_reunion, "reunir", lambda *a, **k: pytest.fail("la finalisation réunira"))
    monkeypatch.setattr(eo, "ecrire_oeuvre", lambda *a, **k: pytest.fail("pas de fiche"))
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A})) == 0
    assert liens_de_la_carte() == [URL_A] and rc.lire(chemin())["externalIds"] == {"deezer": URL_A}
    assert not (common.ITEMS_DIR).exists()
    assert banc.etat()["ajoutees"] == {CLE: [URL_A]} and banc.etat()["identifiants"] == {CLE: {"deezer": URL_A}}
    assert banc.messages == [MESSAGE_A]


def test_s8_les_ecritures_se_font_dans_l_ordre_du_plan_et_le_jour_se_note_en_dernier(banc, monkeypatch):
    publiee()
    ordre = []

    def espion(nom, objet, attribut, ou=None):
        vrai = getattr(objet, attribut)

        def appel(*a, **k):
            if ou is None or ou(*a, **k):
                ordre.append((nom, a[1]["dernier_jour"] if nom == "etat" else None))
            return vrai(*a, **k)
        monkeypatch.setattr(objet, attribut, appel)

    espion("fiche", eo, "ecrire_oeuvre", lambda *_a, **k: not k.get("simuler"))
    espion("simulation", eo, "ecrire_oeuvre", lambda *_a, **k: k.get("simuler") and not ordre)  # C6, avant toute écriture (la réunion simule aussi, plus tard)
    espion("carte", common, "write_json_if_changed",  # la carte avec le lien trouvé (`ecrire_oeuvre` en écrit d'autres états)
           lambda p, doc, *_a, **_k: p == chemin() and URL_A in [lien["url"] for lien in doc["links"]])
    espion("reunion", liens_reunion, "reunir")
    espion("retraits", lj, "ajouter_retraits")
    espion("adresses", lj, "ajouter_adresses")
    espion("etat", sp, "ecrire_etat")
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A}),
                       notify=lambda texte: ordre.append(("message", None))) == 0
    # la réunion écrit elle-même ses journaux et ses fiches : ces écritures-là suivent l'entrée « reunion »,
    # puis viennent les journaux de la tranche, l'état, le message, l'état qui efface l'annonce (écrit dès que
    # le message est parti, dernier tour de revue de R4b), enfin celui qui note le jour
    assert [nom for nom, _ in ordre] == ["simulation", "fiche", "carte", "reunion", "retraits", "adresses", "fiche",
                                         "retraits", "adresses", "etat", "message", "etat", "etat"]
    assert [jour for nom, jour in ordre if nom == "etat"] == [None, None, "2026-11-27"]


# --- CR-2 : la fiche reçoit les liens de la carte ----------------------------------------------

def test_cr_2_apres_un_lien_trouve_sur_une_carte_publiee_la_carte_ne_fait_pas_d_ecart_avec_la_fiche(banc):
    publiee(links=[L(RECHERCHE)])
    banc.lancer(passe(("Deezer", URL_A)))
    fiche = rc.lire(common.ITEMS_DIR / SOURCE / "f1.json")
    # ce que la construction réunirait d'après les cartes est exactement ce que la fiche porte
    assert rc.liens_de() == _attendue() and urls_de_la_fiche() == [URL_A]
    assert set(liens_de_la_carte()) <= set(urls_de_la_fiche()) and "externalIds" not in fiche
    assert lo.liens_lus_de_fiche(fiche)  # la fiche garde des liens que le schéma lit


# --- EL-3 : les rejets et les adresses déjà écrites se comparent par clé -------------------------

def test_el_3_une_forme_equivalente_a_un_rejet_de_l_editeur_ne_revient_pas(banc):
    publiee(rejets=[SPOTIFY_SI])
    assert banc.lancer(passe(("Spotify", SPOTIFY), ("Deezer", URL_A))) == 0
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]
    assert banc.etat()["ajoutees"] == {CLE: [URL_A]}


def test_el_3_une_adresse_deja_ecrite_puis_retiree_par_l_editeur_ne_revient_pas_sous_une_autre_forme(banc):
    publiee()
    sp.ecrire_etat(banc.chemin_etat, {**sp.etat_vide(), "ajoutees": {CLE: [SPOTIFY_SI]}, "relancees": [CLE],
                                      "liens_au_depart": {CLE: []}})
    assert banc.lancer(passe(("Spotify", SPOTIFY), ("Deezer", URL_A))) == 0
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]
    assert banc.etat()["ajoutees"] == {CLE: [SPOTIFY_SI, URL_A]}


# --- F17 : un contrôle cassé juste avant l'écriture, et rien n'est écrit pour la carte ---------

def casser(monkeypatch, banc, action):
    """Fait `action(etat)` après la recherche, juste avant les contrôles de la carte, et note les fichiers alors."""
    pris = {}
    vraie = sa._controler

    def controler(t, source, jour, etat):
        action(etat)
        pris["fichiers"] = banc.fichiers()
        return vraie(t, source, jour, etat)
    monkeypatch.setattr(sa, "_controler", controler)
    return pris


def sans_ecriture(banc, pris, *, signalee):
    """Aucune écriture pour la carte : ni fichier, ni état, ni message 🗓️ ; la panne grave est dite une fois."""
    assert pris and banc.fichiers() == pris["fichiers"]
    etat = banc.etat()
    assert etat["ajoutees"] == {} and etat["identifiants"] == {} and etat["annonces"] == {}
    assert [m for m in banc.messages if m.startswith("🗓️")] == []
    assert len(banc.messages) == (1 if signalee else 0)


def abimer(chemin_carte, **champs):
    doc = rc.lire(chemin_carte)
    rc.ecrire(chemin_carte, {**doc, **champs})


CASSURES = {
    "c1 illisible": (lambda b: chemin().write_text("{pas du json", encoding="utf-8"), False),
    "c1 disparue": (lambda b: chemin().unlink(), False),
    "c2 date": (lambda b: abimer(chemin(), releaseDate="2027-01-01"), False),
    "c2 validation": (lambda b: abimer(chemin(), status="pending"), False),
    "c5 lien refusé par le schéma": (lambda b: abimer(chemin(), links=[
        {"kind": "streaming", "label": "Deezer", "url": URL_B, "ethics": "neutral", "verifieLe": "hier"}]), True),
    "c6 fiche disparue": (lambda b: (common.ITEMS_DIR / SOURCE / "f1.json").unlink(), True),
}


@pytest.mark.parametrize("nom", CASSURES)
def test_f17_un_controle_casse_avant_l_ecriture_ne_laisse_rien_d_ecrit(banc, monkeypatch, nom):
    action, signalee = CASSURES[nom]
    publiee()
    pris = casser(monkeypatch, banc, lambda _etat: action(banc))
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A})) == 0
    sans_ecriture(banc, pris, signalee=signalee)


def test_f17_c3_une_fusion_qui_ne_change_plus_rien_n_ecrit_rien(banc, monkeypatch):
    publiee()
    # l'éditeur a posé le même lien à la main entre la recherche et l'écriture : plus rien à écrire
    pris = casser(monkeypatch, banc, lambda _etat: abimer(chemin(), links=[
        {"kind": "streaming", "label": "Deezer", "url": URL_A, "ethics": "neutral"}]))
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    sans_ecriture(banc, pris, signalee=False)


def test_f17_c4_une_adresse_deja_dans_ajoutees_n_est_pas_reecrite(banc, monkeypatch):
    publiee()
    pris = casser(monkeypatch, banc, lambda etat: etat["ajoutees"].update({CLE: [URL_A]}))
    assert banc.lancer(passe(("Deezer", URL_A), externes={"deezer": URL_A})) == 0
    assert pris and banc.fichiers() == pris["fichiers"] and banc.messages == []
    assert banc.etat()["ajoutees"] == {CLE: [URL_A]}  # ce que la fausse passe y avait mis, rien de plus


def test_f17_une_carte_modifiee_entre_la_recherche_et_l_ecriture_garde_la_modification(banc, monkeypatch):
    publiee()
    casser(monkeypatch, banc, lambda _etat: abimer(chemin(), title="(Re)belle (édition)"))
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert rc.lire(chemin())["title"] == "(Re)belle (édition)" and liens_de_la_carte() == [URL_A]


def test_f17_une_carte_refusee_ne_retient_pas_les_autres(banc, monkeypatch):
    publiee("ubm-1")
    publiee("ubm-2", item="f2")
    casser(monkeypatch, banc, lambda _etat: (common.ITEMS_DIR / SOURCE / "f1.json").unlink(missing_ok=True))
    assert banc.lancer(Passe({"ubm-1": [("Deezer", URL_A)], "ubm-2": [("Deezer", URL_B)]},
                             {"ubm-1": {"deezer": URL_A}, "ubm-2": {"deezer": URL_B}})) == 0
    assert liens_de_la_carte("ubm-1") == [] and liens_de_la_carte("ubm-2") == [URL_B]
    assert banc.etat()["ajoutees"] == {CLE2: [URL_B]}


# --- S9 : le verrou de la chaîne ---------------------------------------------------------------

def test_s9_verrou_tenu_rend_75_sans_rien_lire_ni_noter(banc, monkeypatch, capsys):
    publiee()

    def occupe():
        raise review_lock.PipelineLockBusy("Un autre script pipeline tourne déjà")
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    p = passe(("Deezer", URL_A))
    avant = banc.fichiers()
    assert banc.lancer(p) == 75
    assert p.appels == 0 and banc.messages == [] and not banc.chemin_etat.exists() and banc.fichiers() == avant
    assert "Un autre script pipeline" in capsys.readouterr().err


def test_s9_le_tour_suivant_reprend_quand_le_verrou_est_libre(banc, monkeypatch):
    publiee()
    vrai = review_lock.acquire_pipeline_lock

    def occupe():
        raise review_lock.PipelineLockBusy("pris")
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", occupe)
    assert banc.lancer(passe(("Deezer", URL_A))) == 75
    monkeypatch.setattr(review_lock, "acquire_pipeline_lock", vrai)
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert banc.messages == [MESSAGE_A]


# --- S11 : le sablier ----------------------------------------------------------------------

def test_s11_fenetre_fermee_sans_lien_le_sablier_part_une_seule_fois(banc):
    carte()
    assert banc.lancer(passe()) == 0 and banc.messages == []
    banc.maintenant = datetime(2026, 12, 21, 8, 0, tzinfo=UTC)  # J+31 : la fenêtre est fermée
    assert banc.lancer(passe()) == 0
    assert banc.messages == [("⏳ « (Re)belle » : sortie annoncée le 20/11, aucun lien trouvé en 30 jours. "
                              "La relance s'arrête ; les liens se posent à la main si besoin.")]
    assert banc.etat()["signaux"] == [f"sablier:{CLE}"]
    banc.demain()
    assert banc.lancer(passe()) == 0 and len(banc.messages) == 1


def test_s11_un_lien_trouve_pendant_la_fenetre_supprime_le_sablier(banc):
    carte()
    banc.lancer(passe(("Deezer", URL_A)))
    banc.maintenant = datetime(2026, 12, 21, 8, 0, tzinfo=UTC)
    banc.lancer(passe())
    assert banc.messages == [MESSAGE_A]


# --- S12 : Matrix échoue -----------------------------------------------------------------------

def test_s12_matrix_en_echec_ecrit_l_etat_garde_l_annonce_et_la_renvoie_sans_doubler_les_liens(banc):
    publiee()
    assert banc.lancer(passe(("Deezer", URL_A)), notify=casse) == 0
    etat = banc.etat()
    assert etat["ajoutees"] == {CLE: [URL_A]} and etat["annonces"] == {CLE: MESSAGE_A}
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]
    banc.demain()
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert banc.messages == [MESSAGE_A] and banc.etat()["annonces"] == {}
    assert banc.etat()["ajoutees"] == {CLE: [URL_A]}
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]
    banc.demain()
    assert banc.lancer(passe(("Deezer", URL_A))) == 0 and banc.messages == [MESSAGE_A]  # partie une seule fois


# --- S14 : la réunion des liens en panne -------------------------------------------------------

def panne_de_reunion(exc=None):
    def reunir(*_a, **_k):
        if exc:
            raise exc
        return liens_reunion.Reunion(ok=False, pannes=[("f1", "disque plein")])
    return reunir


@pytest.mark.parametrize("exc", [None, OSError("disque plein")])
def test_s14_reunion_en_panne_la_carte_reprend_son_contenu_et_rien_n_est_note(banc, monkeypatch, exc):
    publiee(links=[L(RECHERCHE)])
    avant = chemin().read_bytes()
    vrai = liens_reunion.reunir
    monkeypatch.setattr(liens_reunion, "reunir", panne_de_reunion(exc))
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert chemin().read_bytes() == avant and urls_de_la_fiche() == []
    etat = banc.etat()
    assert etat["ajoutees"] == {} and etat["annonces"] == {} and etat["dernier_jour"] == "2026-11-27"
    assert [m for m in banc.messages if m.startswith("🗓️")] == []  # F8 : pas de « liens trouvés » pour une carte revenue en arrière
    assert len(banc.messages) == 1 and banc.messages[0].startswith(f"⚠️ Relance des sorties annoncées, réunion {CLE} : ")
    banc.demain()  # retentée le lendemain, la panne dure : dite une seule fois
    assert banc.lancer(passe(("Deezer", URL_A))) == 0 and len(banc.messages) == 1
    monkeypatch.setattr(liens_reunion, "reunir", vrai)
    banc.demain()
    assert banc.lancer(passe(("Deezer", URL_A))) == 0
    assert banc.messages[1:] == [MESSAGE_A] and banc.etat()["erreurs"] == {}
    assert liens_de_la_carte() == [URL_A] and urls_de_la_fiche() == [URL_A]


# --- F8 : les messages comptent les liens, pas les fichiers --------------------------------------

def test_f8_deux_cartes_et_trois_liens_donnent_deux_messages_qui_comptent_deux_et_un(banc):
    publiee("ubm-1", item="f1")
    publiee("ubm-2", item="f2")
    p = Passe({"ubm-1": [("Deezer", URL_A), ("Apple Music", URL_B)], "ubm-2": [("Spotify", URL_C)]})
    assert banc.lancer(p) == 0
    assert [m.split("\n")[0] for m in banc.messages] == [
        ("🗓️ « (Re)belle » : 2 liens trouvés après sa sortie du 20/11 (Deezer, Apple Music), écrits sur la carte "
         "et sur l'œuvre. Ils apparaîtront sur l'écran « Publier » au prochain lot ; à retirer en relecture "
         "s'ils sont faux."),
        ("🗓️ « (Re)belle » : 1 lien trouvé après sa sortie du 20/11 (Spotify), écrit sur la carte et sur "
         "l'œuvre. Ils apparaîtront sur l'écran « Publier » au prochain lot ; à retirer en relecture s'ils "
         "sont faux.")]
    assert urls_de_la_fiche("f1") == [URL_A, URL_B] and urls_de_la_fiche("f2") == [URL_C]
    assert banc.etat()["ajoutees"] == {CLE: [URL_A, URL_B], CLE2: [URL_C]}
