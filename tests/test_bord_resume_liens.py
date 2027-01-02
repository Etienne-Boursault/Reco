"""Le bloc `liensMorts` du résumé, interrupteur `RECO_BORD_CLICS` allumé : le bouton « retirer » et les adresses déjà écartées
(BV-4b-1, T6 ; F2, F4, F8). Même monde d'essai que `tests/test_bord_resume.py`, dont les aides sont reprises telles quelles.
"""
from __future__ import annotations

import logging
from types import SimpleNamespace
from typing import Any

import pytest

import bord_resume
import test_bord_resume as base
from test_bord_contenu import ecrire_rapport
from test_bord_resume import (
    ALLUME,
    _carte_qui_ecarte_l_adresse_morte,
    _carte_qui_porte_l_adresse_morte,
    faire,
)

monde = base.monde  # les fixtures du monde d'essai, reprises telles quelles
monde_clics = base.monde_clics

ADRESSE = "https://mort.example.org/a"  # l'adresse morte du monde d'essai, citée par `ubm-0006` et `ubm-9999`
COUPE = {"RECO_MODELE_EXTRACTION": "claude-x"}


def test_coupe_aucun_lien_n_a_de_bouton_meme_avec_un_rapport_de_liens(monde_clics: SimpleNamespace) -> None:
    for env in (COUPE, {**COUPE, "RECO_BORD_CLICS": "true"}, {**COUPE, "RECO_BORD_CLICS": "0"}):
        liste = faire(monde_clics, env=env)["liensMorts"]["liste"]
        assert [(ligne["url"], ligne["retirable"], ligne["raison"]) for ligne in liste] == [(ADRESSE, False, None)]


def test_allume_un_lien_cite_par_une_reco_et_porte_par_une_carte_a_son_bouton(monde_clics: SimpleNamespace) -> None:
    _carte_qui_porte_l_adresse_morte(monde_clics)
    bloc = faire(monde_clics, env=ALLUME)["liensMorts"]
    assert [(ligne["url"], ligne["retirable"], ligne["raison"]) for ligne in bloc["liste"]] == [(ADRESSE, True, None)]


def test_allume_une_adresse_deja_ecartee_quitte_la_liste_et_reste_comptee_dans_morts(monde_clics: SimpleNamespace) -> None:
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    bloc = faire(monde_clics, env=ALLUME)["liensMorts"]
    assert bloc["liste"] == [] and bloc["morts"] == 1  # F8 : le compte diffère de la longueur de la liste


def test_coupe_l_adresse_ecartee_ne_change_rien_au_bloc_et_aucune_carte_n_est_lue(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("les cartes ne se lisent pas interrupteur coupé")
    monkeypatch.setattr(bord_resume, "_etat_des_liens", casse)
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    assert [ligne["url"] for ligne in faire(monde_clics, env=COUPE)["liensMorts"]["liste"]] == [ADRESSE]


def test_les_cartes_ne_se_lisent_qu_une_fois_par_resume_pour_le_bloc_et_pour_les_actions(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    vrai = bord_resume._etat_des_liens
    appels: list[int] = []
    monkeypatch.setattr(bord_resume, "_etat_des_liens", lambda *a, **k: appels.append(1) or vrai(*a, **k))
    _carte_qui_ecarte_l_adresse_morte(monde_clics)
    faire(monde_clics, env=ALLUME)
    assert appels == [1]  # F2 : une règle, une lecture


def test_allume_une_lecture_des_cartes_qui_leve_met_le_bloc_a_null_au_lieu_d_une_liste_qui_ment(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    def casse(*_a: Any, **_k: Any) -> Any:
        raise OSError("disque")
    monkeypatch.setattr(bord_resume, "_etat_des_liens", casse)
    with caplog.at_level(logging.WARNING):
        r = faire(monde_clics, env=ALLUME)
    # Sans les cartes, on ne sait pas quelle adresse est déjà écartée : un bouton à tort serait pire que « inconnu » (F4).
    assert r["liensMorts"] is None and r["actions"] is None and r["passages"] is not None
    assert "liensMorts" in caplog.text


# --- Revue de BV-4b-1, tour 1 : une adresse se juge œuvre par œuvre, dans le contexte de chaque œuvre (constats 1, 3, 11, 12) ---

AUTRE_OEUVRE = "00099999"
CHAINE = "UCabcdefghijklmnopqrstuv"  # 24 caractères : un identifiant de chaîne YouTube
URL_CHAINE = f"https://www.youtube.com/channel/{CHAINE}"
URL_POIGNEE = "https://www.youtube.com/@Handle"


def _deux_oeuvres(monde: SimpleNamespace, *, rejette_la_premiere: bool, rejette_la_seconde: bool) -> None:
    """`ubm-0006` (œuvre `00080c17`) et `ubm-9999` (une autre œuvre) citent toutes deux l'adresse morte ; chacune porte le lien, sauf si elle l'a rejeté."""
    for reco, oeuvre, fichier, rejet in (("ubm-0006", "00080c17", "0006", rejette_la_premiere), ("ubm-9999", AUTRE_OEUVRE, "9999", rejette_la_seconde)):
        _carte_qui_porte_l_adresse_morte(monde, reco=reco, oeuvre=oeuvre, fichier=fichier,
                                         liens=[] if rejet else None, rejets=[ADRESSE] if rejet else None)


def test_constat_1_le_rejet_d_une_oeuvre_n_ecarte_pas_l_adresse_qu_une_autre_oeuvre_cite_et_porte_encore(monde_clics: SimpleNamespace) -> None:
    _deux_oeuvres(monde_clics, rejette_la_premiere=True, rejette_la_seconde=False)
    r = faire(monde_clics, env=ALLUME)
    # Pas écartée : le lien reste listé avec son bouton (la seconde œuvre le porte), et aucun état « en attente de publication ».
    assert [(ligne["url"], ligne["retirable"]) for ligne in r["liensMorts"]["liste"]] == [(ADRESSE, True)]
    assert r["actions"] == {"liste": [], "total": 0} and r["afaire"]["total"] == 4  # F8 : « 1 lien mort » reste à faire ; + « sorties : inconnu » (BV-4b-2, T3 : sans `sorties.json`, le bloc est à null)


def test_constat_1_chaque_oeuvre_qui_cite_l_adresse_l_a_rejetee_elle_est_ecartee(monde_clics: SimpleNamespace) -> None:
    _deux_oeuvres(monde_clics, rejette_la_premiere=True, rejette_la_seconde=True)
    r = faire(monde_clics, env=ALLUME)
    assert r["liensMorts"]["liste"] == [] and r["liensMorts"]["morts"] == 1
    assert [a["etat"] for a in r["actions"]["liste"]] == ["en-attente-publication"] and r["afaire"]["total"] == 3  # constat 12 : plus « à faire » ; reste « sorties : inconnu » (BV-4b-2, T3)


def test_constat_1_une_oeuvre_qui_ne_cite_pas_l_adresse_et_qui_la_rejette_ne_l_ecarte_pas(monde_clics: SimpleNamespace) -> None:
    _carte_qui_porte_l_adresse_morte(monde_clics)  # la seule œuvre qui cite l'adresse au rapport la porte
    _carte_qui_porte_l_adresse_morte(monde_clics, reco="ubm-0777", oeuvre=AUTRE_OEUVRE, fichier="0777", liens=[], rejets=[ADRESSE])  # une autre l'a rejetée
    r = faire(monde_clics, env=ALLUME)
    assert [(ligne["url"], ligne["retirable"]) for ligne in r["liensMorts"]["liste"]] == [(ADRESSE, True)]
    assert r["actions"] == {"liste": [], "total": 0}


def test_constat_1_une_adresse_que_le_rapport_ne_cite_plus_et_qu_une_oeuvre_a_rejetee_est_appliquee(monde_clics: SimpleNamespace) -> None:
    ecrire_rapport(monde_clics.tmp / "liens", "2026-12-05", morts={})  # le rapport suivant : l'adresse n'y est plus
    _carte_qui_porte_l_adresse_morte(monde_clics, liens=[], rejets=[ADRESSE])
    base._json(monde_clics.tmp / "output" / "bord" / "remises.json", [base.RETRAIT_A])
    assert faire(monde_clics, env=ALLUME)["actions"]["liste"] == [{"id": base.ID_RETRAIT_A, "etat": "appliquee", "raison": None, "pr": None}]


def _poignee_et_chaine(monde: SimpleNamespace, *, liens: list[dict[str, str]], rejets: list[str] | None = None) -> None:
    ecrire_rapport(monde.tmp / "liens", "2026-12-04", morts={URL_CHAINE: ("HTTP 404", ["ubm-0006"])})
    _carte_qui_porte_l_adresse_morte(monde, liens=liens, rejets=rejets)
    carte = base.json.loads((monde.tmp / "recos" / base.SOURCE / "0006.json").read_text(encoding="utf-8"))
    base._json(monde.tmp / "recos" / base.SOURCE / "0006.json", {**carte, "externalIds": {"youtubeChannelId": CHAINE}})


def test_constat_3_une_adresse_en_forme_chaine_est_portee_par_un_lien_en_forme_poignee_dans_le_contexte_de_l_oeuvre(monde_clics: SimpleNamespace) -> None:
    _poignee_et_chaine(monde_clics, liens=[{"label": "YouTube", "url": URL_POIGNEE}])
    liste = faire(monde_clics, env=ALLUME)["liensMorts"]["liste"]
    assert [(ligne["url"], ligne["retirable"]) for ligne in liste] == [(URL_CHAINE, True)]  # sans le contexte : « portée par aucune carte »


def test_constat_3_un_rejet_en_forme_poignee_ecarte_l_adresse_en_forme_chaine_dans_le_contexte_de_l_oeuvre(monde_clics: SimpleNamespace) -> None:
    _poignee_et_chaine(monde_clics, liens=[{"label": "YouTube", "url": URL_POIGNEE}], rejets=[URL_POIGNEE])
    r = faire(monde_clics, env=ALLUME)
    assert r["liensMorts"]["liste"] == [] and [a["etat"] for a in r["actions"]["liste"]] == ["en-attente-publication"]


def test_constat_11_un_lien_qu_aucune_carte_ne_porte_n_a_pas_de_bouton(monde_clics: SimpleNamespace) -> None:
    _carte_qui_porte_l_adresse_morte(monde_clics, liens=[{"label": "Autre", "url": "https://autre.example.org/x"}])
    liste = faire(monde_clics, env=ALLUME)["liensMorts"]["liste"]
    assert [(ligne["url"], ligne["retirable"]) for ligne in liste] == [(ADRESSE, False)]


def test_constat_10_un_rapport_illisible_n_est_signale_qu_une_fois_par_resume_interrupteur_allume(
        monde_clics: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    (monde_clics.tmp / "liens" / "liens-2026-12-04.json").write_text("{", encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        r = faire(monde_clics, env=ALLUME)
    assert r["liensMorts"] is None and r["actions"] == {"liste": [], "total": 0}
    assert len([m for m in caplog.messages if "rapport illisible" in m]) == 1  # F8 : un avertissement, et non un par lecture


def test_constat_10_un_rapport_absent_n_est_signale_qu_une_fois_par_resume_interrupteur_allume(
        monde_clics: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> None:
    (monde_clics.tmp / "liens" / "liens-2026-12-04.json").unlink()
    with caplog.at_level(logging.WARNING):
        faire(monde_clics, env=ALLUME)
    assert len([m for m in caplog.messages if "aucun rapport de liens" in m]) == 1


# --- Revue de BV-4b-1, tour 2, constat 4 : seules les œuvres concernées (qui portent l'adresse ou l'ont rejetée) comptent ---

def test_constat_4_une_oeuvre_qui_cite_l_adresse_sans_la_porter_ni_l_avoir_rejetee_n_empeche_pas_de_l_ecarter(monde_clics: SimpleNamespace) -> None:
    """Le retrait de la première œuvre est fait ; la seconde cite l'adresse au rapport mais n'a plus de lien à écarter. Avant : « tous les citants
    ont rejeté » restait faux pour toujours, le clic ne se rapportait jamais comme « en attente de publication »."""
    _carte_qui_porte_l_adresse_morte(monde_clics, liens=[], rejets=[ADRESSE])  # l'œuvre 00080c17 l'a retirée et rejetée
    _carte_qui_porte_l_adresse_morte(monde_clics, reco="ubm-9999", oeuvre=AUTRE_OEUVRE, fichier="9999", liens=[])  # l'autre cite sans porter ni rejeter
    r = faire(monde_clics, env=ALLUME)
    assert r["liensMorts"]["liste"] == [] and r["liensMorts"]["morts"] == 1
    assert [a["etat"] for a in r["actions"]["liste"]] == ["en-attente-publication"]


def test_constat_4_aucune_oeuvre_concernee_n_ecarte_rien_la_liste_vide_reste_refusee(monde_clics: SimpleNamespace) -> None:
    """Deux œuvres citent l'adresse, aucune ne la porte ni ne l'a rejetée : rien à écarter, et l'adresse n'est pas « écartée » par défaut."""
    _carte_qui_porte_l_adresse_morte(monde_clics, liens=[])
    _carte_qui_porte_l_adresse_morte(monde_clics, reco="ubm-9999", oeuvre=AUTRE_OEUVRE, fichier="9999", liens=[])
    r = faire(monde_clics, env=ALLUME)
    assert r["actions"] == {"liste": [], "total": 0}
    assert [(ligne["url"], ligne["retirable"]) for ligne in r["liensMorts"]["liste"]] == [(ADRESSE, False)]  # listée, sans bouton : aucune carte ne la porte


# --- BV-4b-1, mutations P74, P76 et P84 (9/12/2026) --------------------------------------------------------------------------------

def test_un_lien_que_seule_la_fiche_de_l_oeuvre_porte_a_son_bouton(monde_clics: SimpleNamespace) -> None:
    """P76 : la fiche compte comme porteuse (la carte, prise, n'a plus le lien) ; sans sa lecture, l'adresse serait « portée par aucune carte »."""
    _carte_qui_porte_l_adresse_morte(monde_clics, liens=[])
    base._json(monde_clics.tmp / "items" / base.SOURCE / "00080c17.json",
               {"id": "00080c17", "title": "Paranormal Activity", "links": [{"label": "Mort", "url": ADRESSE}]})
    liste = faire(monde_clics, env=ALLUME)["liensMorts"]["liste"]
    assert [(ligne["url"], ligne["retirable"]) for ligne in liste] == [(ADRESSE, True)]


def test_un_rapport_illisible_ne_fait_lire_aucune_carte_meme_si_un_clic_est_remis(
        monde_clics: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    """P74 : sans rapport lisible, `morts` vaut `None` ; un clic remis ne suffit pas à lire les cartes (le rapport ne dit rien à juger)."""
    def jamais(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("les cartes ne se lisent pas sans rapport lisible")
    monkeypatch.setattr(bord_resume, "_etat_des_liens", jamais)
    (monde_clics.tmp / "liens" / "liens-2026-12-04.json").write_text("{", encoding="utf-8")
    base._json(monde_clics.tmp / "output" / "bord" / "remises.json", [base.RETRAIT_A])
    r = faire(monde_clics, env=ALLUME)
    assert r["liensMorts"] is None and r["actions"] is not None  # le bloc des actions ne dépend pas de la lecture des cartes


def test_une_adresse_ecartee_que_le_rapport_ne_cite_pas_n_est_pas_comptee_parmi_les_liens_ecartes_de_la_liste_a_faire(monde_clics: SimpleNamespace) -> None:
    """P84 : `afaire.total` retire les seuls liens écartés que le rapport cite (ici aucun : B, rejetée, n'y est pas ; A reste à faire)."""
    _carte_qui_porte_l_adresse_morte(monde_clics, rejets=["https://mort.example.org/b"])
    base._json(monde_clics.tmp / "output" / "bord" / "remises.json", [base.RETRAIT_B])
    r = faire(monde_clics, env=ALLUME)
    assert [(ligne["url"], ligne["retirable"]) for ligne in r["liensMorts"]["liste"]] == [(ADRESSE, True)]
    assert r["afaire"]["total"] == 4  # « 1 lien mort » reste à faire (cf. constat 1), plus « sorties : inconnu » (BV-4b-2, T3)
