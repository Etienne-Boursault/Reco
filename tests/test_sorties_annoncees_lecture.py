"""Tests de `tools/sorties_annoncees.py`, partie lecture : la relance quotidienne des sorties annoncées.

R4b-T2, 8/12/2026. Repris de la V1 sans git (R4 B, 27/11/2026) : les cartes se lisent sur le
disque, dans un dossier d'essai ; les passes de liens, Matrix et l'horloge sont remplacés, aucun
test ne sort sur le réseau. Situations du § 5.1 du plan des reprises : S1, S1b, S2, S3, S4, S5,
S6, S7, S10, S13, puis la sonde `a-sorties`. Les écritures (S8, S9, S11, S12, S14) sont celles
de R4b-T3 : `tests/test_sorties_annoncees_ecriture.py`.
"""
from __future__ import annotations

import contextlib
import json
from datetime import UTC, datetime, timedelta, timezone
from zoneinfo import ZoneInfoNotFoundError

import pytest

import common
import date_sortie
import finalisation_passes
import sorties_annoncees as sa
import sorties_plan as sp
import traiter_nouveaux_episodes as tne

SOURCE = "un-bon-moment"
INTERRUPTEURS = ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT")
ENV = {"RECO_SORTIES_ANNONCEES": "1", **dict.fromkeys(INTERRUPTEURS, "1")}  # la sonde et l'étape lisent tout dans `env`
CLE = f"{SOURCE}/ubm-1"
URL_A = "https://www.deezer.com/album/1"
URL_B = "https://music.apple.com/fr/album/2"
MIDI = datetime(2026, 11, 27, 8, 0, tzinfo=UTC)  # J+7 de la sortie du 20/11


@pytest.fixture(autouse=True)
def poste(monkeypatch, tmp_path):
    """Paris = UTC+1 (sans `tzdata` sous Windows), corpus et journaux dans un dossier d'essai, interrupteurs
    d'O2-7 à 1, verrou de la chaîne sans effet (R4b-T3 : la relance le prend pour écrire)."""
    faux = lambda _nom: timezone(timedelta(hours=1))
    monkeypatch.setattr(sa, "ZoneInfo", faux)
    monkeypatch.setattr(date_sortie, "ZoneInfo", faux)
    for nom, sous in (("RECOS_DIR", "recos"), ("ITEMS_DIR", "items"), ("MENTIONS_DIR", "mentions"),
                      ("OUTPUT_DIR", "output")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    monkeypatch.setattr(sa.review_lock, "acquire_pipeline_lock", contextlib.nullcontext)
    for nom in INTERRUPTEURS:
        monkeypatch.setenv(nom, "1")
    (tmp_path / "recos" / SOURCE).mkdir(parents=True)


def ecrire_carte(tmp_path, rid="ubm-1", **champs):
    doc = {"id": rid, "sourceId": SOURCE, "status": "validated", "types": ["album"],
           "title": "(Re)belle", "releaseDate": "2026-11-20", "links": []}
    doc.update(champs)
    chemin = tmp_path / "recos" / SOURCE / f"{rid}.json"
    chemin.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return chemin


def toutes_les_cartes(tmp_path):
    return {p.name: p.read_bytes() for p in (tmp_path / "recos" / SOURCE).glob("*.json")}


class Passe:
    """Une passe de liens factice : ajoute des liens à chaque carte de la copie, ou échoue."""

    def __init__(self, *urls, panne=None, externes=None):
        self.urls, self.panne, self.externes, self.ids = urls, panne, externes, []

    def __call__(self, source, ids):
        self.ids.append(set(ids))
        if self.panne:
            raise self.panne
        for rid in ids:
            chemin = common.RECOS_DIR / source / f"{rid}.json"
            doc = json.loads(chemin.read_text(encoding="utf-8"))
            doc["links"] += [{"kind": "streaming", "label": "Deezer", "url": u, "ethics": "neutral"}
                             for u in self.urls]
            if self.externes:
                doc["externalIds"] = {**doc.get("externalIds", {}), **self.externes}
            chemin.write_text(json.dumps(doc), encoding="utf-8")

    @property
    def appels(self):
        return len(self.ids)


class Banc:
    def __init__(self, tmp_path):
        self.tmp, self.chemin_etat = tmp_path, tmp_path / "etat" / "sorties.json"
        self.messages, self.sorties, self.maintenant = [], [], MIDI

    def lancer(self, passes=None, **kw):
        reglages = {"env": ENV, "maintenant": lambda: self.maintenant, "source": SOURCE,
                    "passes": [("musique", Passe(URL_A))] if passes is None else passes,
                    "notify": self.messages.append, "afficher": self.sorties.append, "review_url": "http://reco.test"}
        reglages.update(kw)
        return sa.relancer(chemin_etat=self.chemin_etat, **reglages)

    def etat(self):
        return json.loads(self.chemin_etat.read_text(encoding="utf-8"))

    def etat_illisible(self):
        self.chemin_etat.parent.mkdir(parents=True)
        self.chemin_etat.write_text("{pas du json", encoding="utf-8")


@pytest.fixture
def banc(tmp_path):
    ecrire_carte(tmp_path)
    return Banc(tmp_path)


def casse(_texte):
    raise OSError("Matrix coupé")


def alertes(banc):
    """Les alertes ⚠️ seules : depuis R4b-T3, la carte qui trouve un lien envoie aussi son message 🗓️ (testé dans la partie écriture)."""
    return [m for m in banc.messages if m.startswith("⚠️")]


# --- S1 : la variable --------------------------------------------------------------------

@pytest.mark.parametrize("valeur", [None, "0", "true", "10", " 1", ""])
def test_s1_seule_la_valeur_exacte_1_active_l_etape_et_rien_n_est_lu(banc, valeur):
    banc.etat_illisible()  # lu, il ferait rendre 1 (S3) : l'étape éteinte n'y touche pas
    passe = Passe(URL_A)
    env = {} if valeur is None else {"RECO_SORTIES_ANNONCEES": valeur}
    assert banc.lancer([("musique", passe)], env=env) == 0
    assert passe.appels == 0 and not banc.messages
    assert banc.chemin_etat.read_text(encoding="utf-8") == "{pas du json"


# --- S1b : les interrupteurs d'O2-7 -------------------------------------------------------

@pytest.mark.parametrize("variable", INTERRUPTEURS)
def test_s1b_un_interrupteur_coupe_rend_0_alerte_une_fois_et_n_ecrit_que_le_signal(banc, variable):
    coupe = {**ENV, variable: "0"}
    passe = Passe(URL_A)
    assert banc.lancer([("musique", passe)], env=coupe) == 0
    assert passe.appels == 0
    assert banc.messages == [(f"⚠️ Relance des sorties annoncées, interrupteurs : {variable} ne vaut pas 1, "
                              "la relance ne tourne pas")]
    assert banc.etat() == {**sp.etat_vide(), "signaux": [f"interrupteurs:{variable}"]}
    banc.maintenant += timedelta(days=1)
    assert banc.lancer([("musique", passe)], env=coupe) == 0
    assert len(banc.messages) == 1 and passe.appels == 0


def test_s1b_une_alerte_non_partie_n_est_pas_marquee_envoyee(banc):
    assert banc.lancer(notify=casse, env={**ENV, "RECO_RATTACHEMENT": "0"}) == 0
    assert not banc.chemin_etat.exists()  # rien de marqué : l'alerte repart au passage suivant


# --- S2 : l'heure -------------------------------------------------------------------------

def test_s2_avant_six_heures_a_paris_rien_ne_part(banc):
    passe = Passe(URL_A)
    banc.maintenant = datetime(2026, 11, 27, 4, 59, tzinfo=UTC)  # 5 h 59 à Paris
    assert banc.lancer([("musique", passe)]) == 0
    assert passe.appels == 0 and not banc.chemin_etat.exists()
    banc.maintenant = datetime(2026, 11, 27, 5, 0, tzinfo=UTC)  # 6 h à Paris
    banc.lancer([("musique", passe)])
    assert passe.appels == 1


def test_s2_sans_tzdata_le_repli_utc_ouvre_a_cinq_heures(banc, monkeypatch):
    def absent(_nom):
        raise ZoneInfoNotFoundError
    monkeypatch.setattr(sa, "ZoneInfo", absent)
    monkeypatch.setattr(date_sortie, "ZoneInfo", absent)
    passe = Passe(URL_A)
    banc.maintenant = datetime(2026, 11, 27, 4, 59, tzinfo=UTC)
    banc.lancer([("musique", passe)])
    assert passe.appels == 0
    banc.maintenant = datetime(2026, 11, 27, 5, 0, tzinfo=UTC)
    banc.lancer([("musique", passe)])
    assert passe.appels == 1


# --- S3 : l'état illisible ----------------------------------------------------------------

def test_s3_un_etat_illisible_rend_1_sans_rien_reecrire(banc):
    banc.etat_illisible()
    passe = Passe(URL_A)
    avant = toutes_les_cartes(banc.tmp)
    assert banc.lancer([("musique", passe)]) == 1
    assert passe.appels == 0 and not banc.messages and toutes_les_cartes(banc.tmp) == avant
    assert banc.chemin_etat.read_text(encoding="utf-8") == "{pas du json"


# --- S4 : une fois par jour ---------------------------------------------------------------

def test_s4_une_seule_fois_par_jour_puis_le_lendemain(banc):
    passe = Passe(URL_A)
    banc.lancer([("musique", passe)])
    assert banc.lancer([("musique", passe)]) == 0
    assert passe.appels == 1
    banc.maintenant += timedelta(days=1)
    banc.lancer([("musique", passe)])
    assert passe.appels == 2


# --- S5 : une carte illisible -------------------------------------------------------------

def test_s5_une_carte_illisible_est_sautee_signalee_une_fois_et_effacee_quand_elle_se_relit(banc):
    mauvaise = banc.tmp / "recos" / SOURCE / "ubm-3.json"
    mauvaise.write_text('{"releaseDate": "2026-11-20", pas du json', encoding="utf-8")
    passe = Passe(URL_A)
    assert banc.lancer([("musique", passe)]) == 0
    assert passe.ids == [{"ubm-1"}]  # l'autre carte est cherchée
    cle = f"{SOURCE}/ubm-3"
    assert alertes(banc) == [f"⚠️ Relance des sorties annoncées, reco {cle} : carte illisible, sautée (JSON invalide)"]
    assert f"reco {cle}" in banc.etat()["erreurs"]
    banc.maintenant += timedelta(days=1)
    banc.lancer([("musique", passe)])
    assert len(alertes(banc)) == 1
    ecrire_carte(banc.tmp, "ubm-3", releaseDate="2026-11-21")
    banc.maintenant += timedelta(days=1)
    banc.lancer([("musique", passe)])
    assert banc.etat()["erreurs"] == {} and len(alertes(banc)) == 1


def test_s5_des_liens_mal_formes_sont_sautes_comme_une_carte_illisible(banc):
    ecrire_carte(banc.tmp, "ubm-4", links="pas une liste")
    passe = Passe(URL_A)
    banc.lancer([("musique", passe)])
    assert passe.ids == [{"ubm-1"}]
    assert len(alertes(banc)) == 1 and f"reco {SOURCE}/ubm-4" in alertes(banc)[0] and "`links`" in alertes(banc)[0]


# --- S6 : ce qui est ignoré ---------------------------------------------------------------

def test_s6_non_validee_type_non_servi_date_invalide_ou_hors_fenetre_sont_ignorees(banc):
    for rid, champs in {"ubm-2": {"status": "draft"}, "ubm-3": {"types": ["film"]},
                        "ubm-4": {"releaseDate": "2026-13-45"}, "ubm-5": {"releaseDate": "2026-11-28"},  # demain
                        "ubm-6": {"releaseDate": "2026-10-27"}, "ubm-7": {"releaseDate": None},  # ubm-6 : J+31 ; ubm-7 : sans date
                        "ubm-8": {"releaseDate": "20/11/2026"}}.items():
        ecrire_carte(banc.tmp, rid, **champs)
    passe = Passe(URL_A)
    assert banc.lancer([("musique", passe)]) == 0
    assert passe.ids == [{"ubm-1"}] and alertes(banc) == []
    assert banc.etat()["relancees"] == [CLE]


# --- S7 : en fenêtre, rien de nouveau -----------------------------------------------------

def test_s7_rien_de_nouveau_note_la_relance_et_laisse_la_carte_intacte(banc):
    avant = toutes_les_cartes(banc.tmp)
    assert banc.lancer([("musique", Passe())]) == 0
    assert toutes_les_cartes(banc.tmp) == avant and not banc.messages
    assert banc.etat() == {**sp.etat_vide(), "dernier_jour": "2026-11-27", "relancees": [CLE],
                           "liens_au_depart": {CLE: []}}


def test_s7_une_adresse_deja_ecrite_par_la_relance_n_est_plus_nouvelle(banc):
    sp.ecrire_etat(banc.chemin_etat, sp.noter_ajout(sp.etat_vide(), CLE, ["https://deezer.com/album/1/"]))
    banc.lancer([("musique", Passe(URL_A))], apercu=True)  # C4 : même clé que l'adresse écrite, malgré le texte
    assert banc.sorties == ["1 carte(s) cherchée(s), 0 avec des liens nouveaux."]


# --- S10 : une passe en panne -------------------------------------------------------------

def test_s10_une_passe_en_panne_rend_0_se_signale_une_fois_par_passe_et_s_efface_quand_elle_repasse(banc):
    ecrire_carte(banc.tmp, "ubm-2", releaseDate="2026-11-21")  # deux cartes touchées par la même passe
    en_panne, bonne = Passe(panne=RuntimeError("API muette")), Passe(URL_A)
    assert banc.lancer([("musique", en_panne), ("boutique", bonne)]) == 0
    assert bonne.appels == 1 and en_panne.appels == 1
    assert alertes(banc) == ["⚠️ Relance des sorties annoncées, passe musique : RuntimeError: API muette"]
    banc.maintenant += timedelta(days=1)
    assert banc.lancer([("musique", en_panne), ("boutique", bonne)]) == 0
    assert len(alertes(banc)) == 1
    banc.maintenant += timedelta(days=1)
    banc.lancer([("musique", Passe()), ("boutique", bonne)])
    assert banc.etat()["erreurs"] == {} and len(alertes(banc)) == 1


def test_s10_la_panne_d_une_passe_ne_s_efface_que_si_une_passe_a_tourne(banc):
    banc.lancer([("musique", Passe(panne=RuntimeError("muette")))])
    banc.maintenant = datetime(2026, 12, 28, 8, 0, tzinfo=UTC)  # J+38 : plus de carte en fenêtre
    banc.lancer([("musique", Passe())])
    assert list(banc.etat()["erreurs"]) == ["passe musique"]


def test_s10_une_panne_dont_le_message_n_est_pas_parti_n_est_pas_notee(banc):
    banc.lancer([("musique", Passe(panne=RuntimeError("muette")))], notify=casse)
    assert banc.etat()["erreurs"] == {}
    banc.maintenant += timedelta(days=1)
    banc.lancer([("musique", Passe(panne=RuntimeError("muette")))])
    assert len(banc.messages) == 1


# --- S13 : l'aperçu -----------------------------------------------------------------------

def test_s13_apercu_affiche_sans_rien_ecrire_ni_envoyer_et_ignore_variable_heure_et_jour(banc):
    sp.ecrire_etat(banc.chemin_etat, sp.noter_jour(sp.etat_vide(), date_sortie.jour_a_paris(MIDI)))
    etat_avant, cartes = banc.chemin_etat.read_bytes(), toutes_les_cartes(banc.tmp)
    banc.maintenant = datetime(2026, 11, 27, 1, 0, tzinfo=UTC)  # avant 6 h, jour traité, variable absente
    assert banc.lancer([("musique", Passe(URL_A)), ("boutique", Passe(panne=RuntimeError("muette")))],
                       env=dict.fromkeys(INTERRUPTEURS, "1"), apercu=True) == 0
    assert banc.sorties == [f"{CLE} : {URL_A}", "1 carte(s) cherchée(s), 1 avec des liens nouveaux."]
    assert not banc.messages and banc.chemin_etat.read_bytes() == etat_avant
    assert toutes_les_cartes(banc.tmp) == cartes


def test_s13_apercu_sans_etat_n_en_cree_pas_et_ne_signale_aucun_interrupteur(banc):
    assert banc.lancer(apercu=True, env={**ENV, "RECO_LIENS_REGLES": "0"}) == 0
    assert not banc.chemin_etat.exists() and not banc.messages
    assert len(banc.sorties) == 1 and "RECO_LIENS_REGLES" in banc.sorties[0]


# --- la sonde `a-sorties` -----------------------------------------------------------------

def sonde(banc, **kw):
    reglages = {"env": ENV, "maintenant": lambda: banc.maintenant, "chemin_etat": banc.chemin_etat}
    reglages.update(kw)
    return sa.sonde(SOURCE, {}, **reglages)


def test_la_sonde_repond_du_travail_pour_une_carte_en_fenetre_et_n_ecrit_rien(banc):
    assert len(sonde(banc)) == 1 and not banc.chemin_etat.exists()


def test_la_sonde_repond_rien_variable_coupee(banc):
    assert sonde(banc, env={}) == []


def test_la_sonde_repond_rien_interrupteur_coupe_une_fois_l_alerte_partie(banc):
    coupe = {**ENV, "RECO_OEUVRE_RELECTURE": "0"}
    assert sonde(banc, env=coupe) != []  # R4b revue 1 : l'alerte S1b est du travail, tant qu'elle n'est pas partie
    banc.lancer(env=coupe)
    assert len(banc.messages) == 1 and sonde(banc, env=coupe) == []


def test_la_sonde_repond_rien_avant_six_heures(banc):
    banc.maintenant = datetime(2026, 11, 27, 4, 59, tzinfo=UTC)
    assert sonde(banc) == []


def test_la_sonde_repond_rien_le_jour_deja_traite(banc):
    banc.lancer()
    assert sonde(banc) == []
    banc.maintenant += timedelta(days=1)
    assert len(sonde(banc)) == 1


def test_la_sonde_repond_rien_sans_carte_en_fenetre(banc):
    banc.maintenant = datetime(2026, 12, 28, 8, 0, tzinfo=UTC)  # J+38
    assert sonde(banc) == []


def test_une_sonde_qui_leve_repond_du_travail_et_le_journalise(banc, caplog):
    banc.etat_illisible()  # `lire_etat` lève
    assert sonde(banc) != []
    assert "sonde a-sorties en panne" in caplog.text


# --- la sonde par la ligne de commande de la chaîne (R4b-T4) ------------------------------

@pytest.fixture
def midi(monkeypatch):
    """`main` ne reçoit pas l'heure : `_maintenant` lit `datetime.now`, figé à MIDI (F15)."""
    class Fige(datetime):
        @classmethod
        def now(cls, tz=None):
            return MIDI
    monkeypatch.setattr(sa, "datetime", Fige)


@pytest.mark.parametrize("valeur, code", [("1", 0), ("true", 1), ("01", 1), ("", 1), (None, 1)],
                         ids=["1", "true", "01", "vide", "absente"])
def test_la_chaine_repond_du_travail_a_a_sorties_seulement_avec_1_exact(banc, midi, monkeypatch, valeur, code):
    """Q4 A (7/12/2026) : le code de `a-sorties` est 0 (du travail : la relecture s'arrête) ou 1 (rien : l'étape est passée)."""
    if valeur is None:
        monkeypatch.delenv("RECO_SORTIES_ANNONCEES", raising=False)
    else:
        monkeypatch.setenv("RECO_SORTIES_ANNONCEES", valeur)
    assert tne.main(["a-sorties", "--source", SOURCE]) == code


def test_la_chaine_joue_la_sonde_qui_repond_du_travail_quand_elle_leve_pas_a_sorties_nue(banc, monkeypatch):
    """D12 : sans la sonde (`sa.sonde`), une panne de `a_sorties` rendrait 2 (T7 : le tour s'arrête) ; avec elle, 0 : l'étape tourne et échoue."""
    monkeypatch.setattr(sa, "a_sorties", lambda *_a, **_k: 1 / 0)
    assert tne.main(["a-sorties", "--source", SOURCE]) == 0


# --- la ligne de commande -----------------------------------------------------------------

def test_relancer_sans_passes_prend_celles_des_types_servis(banc, monkeypatch):
    appelees = []
    toutes = [(nom, (lambda source, ids, nom=nom: appelees.append(nom)))
              for nom in ("musique", "TMDB", "fiches", "Wikidata", "boutique", "plateformes",
                          "jeux", "YouTube Music")]
    monkeypatch.setattr(sa, "_passes_par_defaut", lambda: toutes)
    # PR 4 : la passe « livres » (source Livres sans précédent) rejoint celles des sorties, derrière les autres ;
    # « sources » n'y est pas (R14). Mutation : retirer "livres" de `PASSES_RETENUES`.
    monkeypatch.setattr(finalisation_passes, "liens_livres", lambda source, ids: appelees.append("livres"))
    sa.relancer(source=SOURCE, notify=banc.messages.append, chemin_etat=banc.chemin_etat, env=ENV,
                maintenant=lambda: banc.maintenant, review_url="http://reco.test")
    assert appelees == ["musique", "boutique", "jeux", "YouTube Music", "livres"]


def test_main_passe_les_options_a_relancer(monkeypatch, tmp_path):
    recu = {}
    monkeypatch.setattr(sa, "relancer", lambda **kw: recu.update(kw) or 0)
    monkeypatch.setattr("traiter_nouveaux_episodes.build_notify", lambda canal: f"notifier:{canal}")
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path)
    monkeypatch.delenv("RECO_REVIEW_URL", raising=False)
    assert sa.main(["--apercu", "--source", "autre", "--notify", "matrix"]) == 0
    assert recu["apercu"] is True and recu["source"] == "autre" and recu["notify"] == "notifier:none"
    assert recu["review_url"] == "http://localhost:8000"  # l'adresse par défaut de la chaîne, sans `RECO_REVIEW_URL`
    assert recu["chemin_etat"] == tmp_path / "pipeline" / "sorties-annoncees.json"
    assert sa.main(["--notify", "matrix"]) == 0 and recu["apercu"] is False and recu["notify"] == "notifier:matrix"
