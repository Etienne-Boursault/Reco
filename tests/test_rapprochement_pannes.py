"""L'étape `rapprocher` en panne : écriture refusée, appel qui échoue, création qui échoue, marque abîmée, épisode devenu
relu entre la sonde et l'étape ; et la sonde contre l'étape, ligne à ligne.

Décision d'Étienne du 1/12/2026, « R1 A » (19 h 47). Le dépôt est un dossier temporaire, le client du modèle un double,
l'horloge est injectée ; les attendus sont écrits en dur.

Copie de `test_rapprochement_pannes.py` de la V1, aux codes de la V2 (PR-BANDEAUX-JUMELLE, B2a, plan § 4) : la sonde rend 0
(travail), 1 (rien) ou 2 (panne) comme `sonde_chaine` (V1 : 0, 3, 2) ; un épisode inconnu rend 0 à l'étape et 0 à la sonde
tant que son message n'est pas dans `lastErrors`, puis 1 ; le verrou tenu rend 75 sans rien dire ; un client en panne rend 0.
La V2 n'a pas le registre des graphies : la panne « après la carte écrite » est celle de `_fixer`.

Mutations vues rouges dans la V1 : la sonde qui compte l'inconnu pour du travail ; la cause dite à chaque essai ; l'abandon
non écrit dans le passage du troisième échec ; une marque abîmée remise à zéro une seconde fois ; l'écriture refusée qui
n'arrête pas l'appel ; le jugement non refait sous le verrou.
Vues rouges dans la V2 (B2a), une à une : l'inconnu rendu en 1 par l'étape ; l'inconnu rendu en 2 par la sonde, ou jamais tu
par elle ; son message changé d'un côté seulement ; le verrou tenu rendu en 1, ou dit ; le client en panne rendu en 1, ou sans
`PANNES` ; `relu` toujours faux dans `juger` ; la sonde qui ne rend jamais le travail, ou qui avale la fiche illisible ;
`en-cours` jamais écrit avant l'appel ; `creee` non retenu pour une carte écrite puis une panne.
"""
from __future__ import annotations

import contextlib
import json
import os

import pytest

import common
import nouvelle_reco
import rapprochement_bandeaux as rap
import reecoute_bandeaux
from _rapprochement_fakes import (
    T0,
    TITRE,
    URL,
    entree,
    etat_chaine,
    marquer,
    octets,
    passer,
    plus,
    sonde,
    vus,
)
from _reecoute_fakes import (
    CITATION_FOLAMOUR,
    FOLAMOUR,
    GAULLE,
    GUID,
    SOURCE,
    Client,
    _bandeaux,
    _carte,
    _fiches,
    _reco,
    _transcription,
    monter_depot,
)

depot = pytest.fixture(monter_depot)

ENTETE = f"🖥️ {TITRE} : réécoute autour des bandeaux de l'écran"
LIEN = f"\n{URL}/ep?guid={GUID}"
FOLAMOUR_RECO = [_reco("Docteur Folamour", CITATION_FOLAMOUR)]


def un_bandeau():
    _bandeaux(FOLAMOUR)
    rap.inscrire(SOURCE, GUID)


# ===== l'écriture avant l'appel ================================================
def test_en_cours_est_ecrit_avant_l_appel(depot):
    un_bandeau()
    vu_a_l_appel = []

    class Espion(Client):
        def _creer(self, **params):
            vu_a_l_appel.append(vus())
            return super()._creer(**params)

    passer(Espion(FOLAMOUR_RECO), etat_chaine())

    assert vu_a_l_appel == [{"DOCTEUR FOLAMOUR 7": ("en-cours", 1)}]


def test_une_ecriture_refusee_ne_donne_aucun_appel_et_la_panne_est_dite(depot, monkeypatch, caplog):
    un_bandeau()
    avant, client, ecrire = octets(), Client(FOLAMOUR_RECO), common.write_json_if_changed

    def refuser(chemin, donnees):
        if donnees.get("bandeaux"):
            raise OSError("disque en lecture seule")
        return ecrire(chemin, donnees)

    monkeypatch.setattr(common, "write_json_if_changed", refuser)

    code, messages = passer(client, etat_chaine())

    assert (code, client.appels, octets(), _fiches()) == (1, [], avant, {})
    assert messages == [f"⚠️ Rapprochement des bandeaux impossible pour « {TITRE} » : disque en lecture seule"]
    assert "disque en lecture seule" in caplog.text


def test_une_panne_au_milieu_laisse_en_cours_et_se_reprend_apres_une_heure(depot):
    un_bandeau()
    state = etat_chaine()

    class Coupure(Client):
        def _creer(self, **params):
            raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        passer(Coupure(), state)
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("en-cours", 1)}

    sans_appel = Client()
    assert (passer(sans_appel, state, plus(59))[0], sans_appel.appels, sonde(state, plus(59))) == (0, [], 1)
    assert sonde(state, plus(60)) == 0
    code, messages = passer(Client(FOLAMOUR_RECO), state, plus(60))

    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 2)})
    assert messages == [ENTETE + " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran" + LIEN]


def test_le_client_en_panne_n_ecrit_rien_et_ne_compte_aucun_essai(depot):
    un_bandeau()
    avant = octets()

    def casse():
        raise RuntimeError("clé absente")

    state = etat_chaine()
    code, messages = passer(Client(), state, client_factory=casse)

    # R-2 : le tour finit normalement (0) ; la panne est dite, et l'épisode attend une heure sans essai compté
    assert (code, octets(), messages) == (0, avant, ["⚠️ Rapprochement des bandeaux impossible : clé absente"])
    assert state["rapprochementPannes"] == {GUID: T0.isoformat()}
    assert passer(Client(), state, plus(10), client_factory=casse) == (0, [])  # l'épisode attend : l'étape n'y touche pas


def test_le_verrou_tenu_rend_75_sans_rien_ecrire_ni_dire(depot):
    from review_lock import LockBusy

    un_bandeau()
    avant, client, state = octets(), Client(FOLAMOUR_RECO), etat_chaine()
    etat_avant = json.dumps(state, sort_keys=True)

    @contextlib.contextmanager
    def tenu():
        raise LockBusy("la page de validation tourne")
        yield

    assert passer(client, state, lock=tenu) == (75, [])  # T13 : le tour le note à son journal, aucune alerte
    assert passer(client, state, lock=tenu) == (75, [])
    assert (client.appels, octets(), json.dumps(state, sort_keys=True)) == ([], avant, etat_avant)  # ni `lastErrors`, ni `PANNES`


# ===== les essais, l'attente et l'abandon ======================================
def test_trois_echecs_a_une_heure_d_ecart_disent_la_cause_une_fois_puis_abandonnent_dans_le_meme_passage(depot):
    un_bandeau()
    state = etat_chaine()

    code, messages = passer(Client(RuntimeError("boum")), state)
    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("echec", 1)})
    assert messages == [ENTETE + " (réécoute impossible pour 1 bandeau(x) de l'écran : boum)" + LIEN]

    avant, attente = octets(), Client()
    assert passer(attente, state, plus(10)) == (0, []) and attente.appels == []  # n = 1, 10 min après
    assert (octets(), sonde(state, plus(10))) == (avant, 1)

    assert (passer(Client(RuntimeError("boum")), state, plus(60)), vus()) == (
        (0, []), {"DOCTEUR FOLAMOUR 7": ("echec", 2)})  # le deuxième essai ne redit pas la cause, et n'envoie rien

    code, messages = passer(Client(RuntimeError("boum")), state, plus(120))
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("abandon", 3)}
    assert messages == [ENTETE + " (réécoute abandonnée après 3 essais pour 1 bandeau(x) de l'écran : boum)" + LIEN]

    fini = Client()
    assert (passer(fini, state, plus(500)), fini.appels, sonde(state, plus(500))) == ((0, []), [], 1)


@pytest.mark.parametrize("etat", ["en-cours", "echec", "a-creer"])
def test_un_bandeau_a_trois_essais_s_abandonne_sans_appel_et_la_sonde_le_dit_une_seule_fois(depot, etat):
    un_bandeau()
    marquer((FOLAMOUR, etat, 3, plus(-120)))
    state, client = etat_chaine(), Client()
    assert sonde(state) == 0

    code, messages = passer(client, state)

    assert (code, client.appels, vus(), _fiches()) == (0, [], {"DOCTEUR FOLAMOUR 7": ("abandon", 3)}, {})
    assert messages == [ENTETE + " (réécoute abandonnée après 3 essais pour 1 bandeau(x) de l'écran)" + LIEN]
    assert sonde(state) == 1


# ===== la création reprise =====================================================
def test_une_panne_de_creation_garde_la_reco_et_la_carte_est_creee_une_heure_plus_tard_sans_appel(depot, monkeypatch):
    un_bandeau()
    state, allouer = etat_chaine(), nouvelle_reco.allouer

    def panne(*args):
        raise OSError("disque plein")

    monkeypatch.setattr(nouvelle_reco, "allouer", panne)
    code, messages = passer(Client(FOLAMOUR_RECO), state)
    assert (code, vus(), _fiches(), state["liensCherches"]) == (0, {"DOCTEUR FOLAMOUR 7": ("a-creer", 1)}, {}, [GUID])
    assert entree(FOLAMOUR)["reco"]["reco"]["title"] == "Docteur Folamour"
    assert messages == [ENTETE + " (réécoute impossible pour 1 bandeau(x) de l'écran : disque plein)" + LIEN]

    monkeypatch.setattr(nouvelle_reco, "allouer", allouer)
    client = Client()
    assert (passer(client, state, plus(59))[1], sonde(state, plus(59)), sonde(state, plus(60))) == ([], 1, 0)
    code, messages = passer(client, state, plus(60))

    assert (code, client.appels) == (0, [])  # pas d'appel
    assert messages == [ENTETE + " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran" + LIEN]  # la carte reprise est dite
    assert vus() == {"DOCTEUR FOLAMOUR 7": ("creee", 2)} and entree(FOLAMOUR)["carte"] == "ds-0001"
    assert [f["title"] for f in _fiches().values()] == ["Docteur Folamour"] and state["liensCherches"] == [GUID]
    assert sonde(state, plus(60)) == 1


def test_un_resultat_avec_une_carte_et_un_echec_est_enregistre_creee(depot, monkeypatch):
    un_bandeau()
    fixer = reecoute_bandeaux._fixer

    def panne_apres_la_carte(res, etat, cause=""):
        if etat == "creee":  # la carte est écrite, `res.carte` posé : la panne vient juste après
            raise RuntimeError("registre fermé")
        fixer(res, etat, cause)

    monkeypatch.setattr(reecoute_bandeaux, "_fixer", panne_apres_la_carte)

    code, messages = passer(Client(FOLAMOUR_RECO), etat_chaine())

    assert (code, vus(), entree(FOLAMOUR)["carte"]) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 1)}, "ds-0001")
    assert messages == [ENTETE + " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran (carte ds-0001 créée, mais registre "
                        "fermé)" + LIEN]


def test_une_reco_retenue_illisible_est_redemandee_une_heure_plus_tard(depot):
    un_bandeau()
    marquer((FOLAMOUR, "a-creer", 1, plus(-120)))  # sans reco retenue : une marque modifiée à la main
    state = etat_chaine()

    sans_appel = Client()
    assert (passer(sans_appel, state)[0], sans_appel.appels) == (0, [])
    assert (vus(), entree(FOLAMOUR)["cause"]) == ({"DOCTEUR FOLAMOUR 7": ("echec", 1)}, "reco retenue illisible")

    code, _ = passer(Client(FOLAMOUR_RECO), state, plus(60))
    assert (code, vus()) == (0, {"DOCTEUR FOLAMOUR 7": ("creee", 2)})


# ===== la marque abîmée ========================================================
def test_deux_mises_de_cote_successives_ne_font_qu_un_appel(depot):
    un_bandeau()
    marque = rap.chemin(SOURCE, GUID)
    marque.write_text("{pas du json", encoding="utf-8")
    state, client = etat_chaine(), Client(FOLAMOUR_RECO)
    assert sonde(state) == 0

    code, messages = passer(client, state)

    assert (code, len(client.appels), vus()) == (0, 1, {"DOCTEUR FOLAMOUR 7": ("creee", 1)})
    assert marque.with_name(marque.name + ".abimee").read_text(encoding="utf-8") == "{pas du json"
    assert messages == [ENTETE + " + 1 carte(s) retrouvée(s) à l'audio grâce à l'écran (marque du rapprochement illisible, "
                        "mise de côté : l'épisode repart sans bandeau déjà vu)" + LIEN]

    marque.write_text("{encore abîmée", encoding="utf-8")
    assert sonde(state, plus(500)) == 0  # un épisode inconnu pas encore dit : la sonde lance l'étape, qui le dit
    code, messages = passer(client, state, plus(500))

    assert (code, len(client.appels)) == (0, 1)  # l'épisode inconnu est dit (R-2 : une fois, et 0), jamais sauté en silence
    assert messages == [(f"⚠️ Rapprochement des bandeaux impossible pour « {TITRE} » : marque illisible ({GUID}.json), "
                         f"déjà mise de côté une fois ({GUID}.json.abimee)")]
    assert marque.read_text(encoding="utf-8") == "{encore abîmée"
    assert marque.with_name(marque.name + ".abimee").read_text(encoding="utf-8") == "{pas du json"
    assert sonde(state, plus(501)) == 1  # dit : la sonde se tait, sinon chaque passage relancerait l'étape pour rien
    assert passer(client, state, plus(501)) == (0, [])  # et l'étape ne le redit pas


def test_une_transcription_changee_remet_la_marque_a_zero(depot):
    _bandeaux(GAULLE)
    rap.inscrire(SOURCE, GUID)
    state = etat_chaine()
    passer(Client([]), state)
    assert sonde(state) == 1

    _transcription(open(common.transcript_path_for(SOURCE, GUID), encoding="utf-8").read() + "[00:26:50] Une ligne de plus.\n")
    assert sonde(state, plus(1)) == 0
    client = Client([])
    code, _ = passer(client, state, plus(1))

    assert (code, len(client.appels), vus()) == (0, 1, {"LA BATAILLE DE GAULLE": ("vide", 1)})


# ===== l'épisode devenu relu entre la sonde et l'étape =========================
def test_un_episode_devenu_relu_entre_la_sonde_et_l_etape_ne_recoit_aucun_appel(depot):
    carte = _carte("0001", "ds-0001", "Dune", "00:40:00")  # le seul brouillon : l'épisode n'est pas relu
    _bandeaux(GAULLE)
    rap.inscrire(SOURCE, GUID)
    state, client = etat_chaine(), Client([])
    assert sonde(state) == 0

    carte.write_text(json.dumps({**json.loads(carte.read_text(encoding="utf-8")), "status": "validated"}),
                     encoding="utf-8")
    avant = octets()
    code, messages = passer(client, state)

    assert (code, client.appels, messages, octets(), sonde(state)) == (0, [], [], avant, 1)


# ===== la sonde contre l'étape, ligne à ligne ==================================
def _jamais_vu(mp):
    un_bandeau()


def _transcription_changee(mp):
    un_bandeau()
    marquer((FOLAMOUR, "vide", 1, T0))  # le bandeau du fichier, vu : seule la transcription change ce qui est dû
    _transcription("[00:26:39] Il y a eu le succès énorme de De Gaulle, là, en salle.\n")


def _marque_abimee(mp):
    un_bandeau()
    rap.chemin(SOURCE, GUID).write_text("n'importe quoi", encoding="utf-8")


def _abandon_a_ecrire(mp):
    un_bandeau()
    marquer((FOLAMOUR, "en-cours", 3, plus(-120)))


def _essai_echu(mp):
    un_bandeau()
    marquer((FOLAMOUR, "echec", 1, plus(-120)))


def _a_creer_echu(mp):
    un_bandeau()
    marquer((FOLAMOUR, "a-creer", 1, plus(-120)))  # sans reco retenue : l'étape l'écrit « echec » sans appel


def _fichier_vide(mp):
    _bandeaux()
    rap.inscrire(SOURCE, GUID)


def _tout_vu(mp):
    un_bandeau()
    marquer((FOLAMOUR, "vide", 1, plus(-120)))


def _attendre(mp):
    un_bandeau()
    marquer((FOLAMOUR, "echec", 1, plus(-10)))


def _pas_inscrit(mp):
    _bandeaux(FOLAMOUR)


def _fichier_absent(mp):
    rap.inscrire(SOURCE, GUID)


def _a_reprendre(mp):
    rap.inscrire(SOURCE, GUID)
    common.bandeaux_path_for(SOURCE, GUID).parent.mkdir(parents=True)
    common.bandeaux_path_for(SOURCE, GUID).write_text(
        json.dumps({"v": 1, "etat": "a-reprendre", "essais": 1, "raison": "réseau coupé"}), encoding="utf-8")


def _sans(mp):
    _a_reprendre(mp)
    common.bandeaux_path_for(SOURCE, GUID).write_text(
        json.dumps({"v": 1, "etat": "sans", "raison": "minutages d'Acast"}), encoding="utf-8")


def _fichier_abime(mp):
    _a_reprendre(mp)
    common.bandeaux_path_for(SOURCE, GUID).write_text("pas du json", encoding="utf-8")


def _relu(mp):
    un_bandeau()
    _carte("0001", "ds-0001", "Dune", "00:40:00", status="validated")


def _fiche_illisible(mp):
    un_bandeau()
    _carte("0001", "ds-0001", "Dune", "00:40:00")
    common.recos_dir_for(SOURCE).joinpath("0002.json").write_text("{illisible", encoding="utf-8")


def _transcription_absente(mp):
    un_bandeau()
    common.transcript_path_for(SOURCE, GUID).unlink()


def _bandeaux_inaccessibles(mp):
    rap.inscrire(SOURCE, GUID)
    common.bandeaux_path_for(SOURCE, GUID).mkdir(parents=True)  # lire un dossier : erreur d'accès


def _marque_inaccessible(mp):
    un_bandeau()
    lire = common.read_json

    def refuser(chemin):
        if "rapprochement" in str(chemin):
            raise PermissionError("accès refusé")
        return lire(chemin)

    mp.setattr(common, "read_json", refuser)


def _marque_abimee_deja_mise_de_cote(mp):
    _marque_abimee(mp)
    rap.chemin(SOURCE, GUID).with_name(rap.chemin(SOURCE, GUID).name + ".abimee").write_text("x", encoding="utf-8")


# (mise en place, état de la chaîne, genre) : le genre dit ce que la sonde rend avant l'étape, puis après elle (plan § 4)
LIGNES = {
    "jamais_vu": (_jamais_vu, {}, "travail"), "transcription_changee": (_transcription_changee, {}, "travail"),
    "marque_abimee": (_marque_abimee, {}, "travail"), "abandon_a_ecrire": (_abandon_a_ecrire, {}, "travail"),
    "essai_echu": (_essai_echu, {}, "travail"), "a_creer_echu": (_a_creer_echu, {}, "travail"),
    "fichier_vide": (_fichier_vide, {}, "rien"),
    "tout_vu": (_tout_vu, {}, "rien"), "attendre": (_attendre, {}, "rien"), "pas_inscrit": (_pas_inscrit, {}, "rien"),
    "fichier_absent": (_fichier_absent, {}, "rien"), "a_reprendre": (_a_reprendre, {}, "rien"), "sans": (_sans, {}, "rien"),
    "fichier_abime": (_fichier_abime, {}, "rien"), "relu": (_relu, {}, "rien"),
    "finalise": (_jamais_vu, {"finalized": [GUID]}, "rien"), "publie": (_jamais_vu, {"published": [GUID]}, "rien"),
    "pas_extrait": (_jamais_vu, {"extracted": []}, "rien"),
    "fiche_illisible": (_fiche_illisible, {}, "panne"), "transcription_absente": (_transcription_absente, {}, "inconnu"),
    "bandeaux_inaccessibles": (_bandeaux_inaccessibles, {}, "inconnu"),
    "marque_inaccessible": (_marque_inaccessible, {}, "inconnu"),
    "marque_abimee_deja_mise_de_cote": (_marque_abimee_deja_mise_de_cote, {}, "inconnu"),
}
# Codes de la sonde avant l'étape, puis après : l'inconnu lance l'étape une fois (qui le dit), puis la sonde se tait (R-10).
SONDE_AVANT = {"travail": 0, "rien": 1, "inconnu": 0, "panne": 2}
SONDE_APRES = {"travail": 1, "rien": 1, "inconnu": 1, "panne": 2}


def _empreinte_du_depot() -> dict[str, bytes]:
    racines = (common.OUTPUT_DIR / "rapprochement", common.recos_dir_for(SOURCE))
    return {str(p): p.read_bytes() for racine in racines if racine.is_dir() for p in racine.rglob("*") if p.is_file()}


@pytest.mark.parametrize("ligne", LIGNES)
def test_la_sonde_et_l_etape_sont_d_accord(depot, monkeypatch, ligne):
    """Sonde 0 pour du travail : l'étape fait un appel ou une écriture. Sonde 1, 2 ou 0 pour un inconnu (dit, pas fait) :
    l'étape ne fait ni appel ni écriture. Un inconnu : un seul message, et la même clé et le même message que la sonde compare."""
    mise_en_place, champs, genre = LIGNES[ligne]
    mise_en_place(monkeypatch)
    state, client = etat_chaine(**champs), Client(*[[]] * 5)
    avant = _empreinte_du_depot()

    code_sonde = sonde(state)
    passer(client, state)
    fait = bool(client.appels) or _empreinte_du_depot() != avant

    assert (code_sonde, fait) == (SONDE_AVANT[genre], genre == "travail")
    assert sonde(state, plus(1)) == SONDE_APRES[genre]
    if genre == "inconnu":
        assert list(state["lastErrors"]) == [f"rapprochement:{GUID}"]


def test_l_etape_ne_se_lance_pas_pour_une_fiche_illisible_et_la_sonde_nomme_la_fiche(depot, caplog):
    _fiche_illisible(None)
    client = Client([])

    code, _ = passer(client, etat_chaine())

    assert (code, client.appels) == (1, [])
    assert "fiche 0002.json illisible" in caplog.text and os.path.exists(rap.chemin(SOURCE, GUID))


def test_un_episode_inconnu_gueri_avec_le_statut_rien_oublie_son_message_et_le_redit_s_il_retombe(depot):
    """T1-1 (JUMELLE-B, revue, tour 1) : `rien` ne vidait pas `lastErrors` ; la même panne revenue restait tue, et la sonde
    ne la comptait plus (plan § 4 : « dit une fois, jamais sauté en silence »)."""
    _tout_vu(None)
    marque = rap.chemin(SOURCE, GUID)
    saine = marque.read_bytes()
    state, client = etat_chaine(), Client()
    cause = (f"⚠️ Rapprochement des bandeaux impossible pour « {TITRE} » : marque illisible ({GUID}.json), "
             f"déjà mise de côté une fois ({GUID}.json.abimee)")

    def abimer():
        marque.write_text("{pas du json", encoding="utf-8")
        marque.with_name(marque.name + ".abimee").write_text("x", encoding="utf-8")

    abimer()
    assert passer(client, state, plus(1)) == (0, [cause])

    marque.write_bytes(saine)  # guérie : rien de dû
    assert (passer(client, state, plus(2)), state["lastErrors"]) == ((0, []), {})

    abimer()  # la même panne, de nouveau
    assert sonde(state, plus(3)) == 0  # la sonde la compte de nouveau
    assert (passer(client, state, plus(3)), client.appels) == ((0, [cause]), [])
