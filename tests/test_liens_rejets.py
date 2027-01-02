"""Les fonctions communes des rejets et de la garde de forme fixe (`tools/liens_fusion.py`, plan 2c-2 § 4).

- C2 : un rejet se compare par clé d'adresse, dans le contexte de la carte ;
  retirer une forme retire toutes ses formes équivalentes, la région ne
  compte pas, une adresse illisible ne vaut qu'elle-même (P9) ;
- R-L5, P1 et D5 : la forme fixe n'est écrite que si elle garde la plateforme ;
  sinon l'adresse reste brute, et sa clé est l'adresse sans les paramètres
  retirés ; une adresse illisible n'a pas de forme fixe (remarque 1 de la passe 3) ;
- règle C : aucune confiance dans la forme des rejets bruts.

Les numéros d'écart sont ceux des cas de 2c-1 (`tests/fixtures/liens/cas.json`,
plan 2c-2 § 7.4).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import liens_fusion as lf
import liens_regles as lr
from _croise_liens import (
    differences_des_libelles_gardes,
    differences_forme_gardee,
    differences_idempotence_des_libelles,
)

RACINE = Path(__file__).resolve().parents[1]
FIDELITE = json.loads((RACINE / "tests/fixtures/liens/fidelite.json").read_text(encoding="utf-8"))
CTX_BREF = {"poignee": "Bref", "youtubeChannelId": "UCbref"}
ILLISIBLES = ["youtube:@x", "youtube:channel:UCabc", "pas une url"]
#: Écarts 6 à 10 de 2c-1 : `finSur` lit un sous-domaine comme la plateforme.
SOUS_DOMAINES = [
    "https://help.instagram.com/581066165581870",
    "https://studio.youtube.com/channel/UC8h8NJG9gacZ5lAJJvhD0fQ",
    "https://kids.youtube.com/@Bref",
    "https://api.deezer.com/album/1",
    "https://partner.steampowered.com/app/620/",
]
#: Une chaîne dont la requête ou le fragment porte une autre « /@poignée » (revue 1 de 2c-2a).
POIGNEE_HORS_CHEMIN = ["https://www.youtube.com/channel/UCbref?r=/@autre",
                       "https://www.youtube.com/channel/UCbref#/@autre"]


def _rejetee(url, rejets, ctx=None):
    return lf.est_rejetee(url, lf.rejets_de(rejets, ctx)[0], ctx)


# --- C2 : les rejets ------------------------------------------------------------------------

@pytest.mark.parametrize(("rejet", "trouve"), [
    ("https://www.deezer.com/album/4", "https://www.deezer.com/album/4"),            # même adresse
    ("https://www.deezer.com/fr/album/4", "https://www.deezer.com/album/4"),         # autre forme Deezer
    ("https://www.instagram.com/Susanoooff/", "https://instagram.com/susanoooff"),   # casse Instagram
    ("https://store.steampowered.com/app/620/", "https://store.steampowered.com/app/620/?l=french"),  # écart 1
    ("https://www.deezer.com/album/1", "https://www.deezer.com/album/1?autoplay=true"),               # écart 2
    ("https://open.spotify.com/track/abc", "https://open.spotify.com/track/abc?context=x"),           # écart 3
    ("https://www.youtube.com/@Bref", "https://www.youtube.com/@Bref?view=1"),                        # écart 4
    ("https://www.youtube.com/channel/UC1", "https://www.youtube.com/channel/UC1?sub_confirmation=1"),  # écart 5
])
def test_c2_un_rejet_vaut_par_cle_d_adresse(rejet, trouve):
    assert _rejetee(trouve, [rejet])
    assert _rejetee(rejet, [trouve])


def test_c2_la_chaine_contre_la_poignee_dans_le_contexte_de_la_carte():
    chaine, poignee = "https://www.youtube.com/channel/UCbref", "https://www.youtube.com/@Bref"
    assert _rejetee(chaine, [poignee], CTX_BREF)
    assert _rejetee(poignee, [chaine], CTX_BREF)
    autre = {"poignee": "Bref", "youtubeChannelId": "UCautre"}
    assert not _rejetee(chaine, [poignee], autre)
    assert not _rejetee(chaine, [poignee])


def test_c2_retirer_une_forme_retire_toutes_ses_formes_equivalentes():
    rejets, ignores = lf.rejets_de(["https://www.deezer.com/fr/album/4"], None)
    assert ignores == 0
    for forme in ("https://www.deezer.com/album/4", "https://deezer.com/album/4", "https://www.deezer.com/en/album/4/",
                  "https://www.deezer.com/fr/album/4?utm_source=x"):
        assert lf.est_rejetee(forme, rejets, None), forme
    assert not lf.est_rejetee("https://www.deezer.com/album/5", rejets, None)


def test_c2_la_region_ne_compte_pas_pour_un_rejet():
    """Un rejet est une adresse seule : il retire le lien quelle que soit sa région (§ 4.7)."""
    rejets = lf.rejets_de(["https://www.themoviedb.org/movie/12/watch?locale=FR"], None)[0]
    liens = [{"url": "https://www.themoviedb.org/movie/12/watch?locale=FR", "label": "Où regarder", "region": r}
             for r in ("FR", "BE", None)]
    assert [lf.est_rejetee(l["url"], rejets, None) for l in liens] == [True, True, True]


def test_p9_ecart_12_neutralise_une_adresse_illisible_ne_vaut_qu_elle_meme():
    assert lr.cle_adresse("youtube:@nardwuar") == lr.cle_adresse("https://www.youtube.com/@Nardwuar")  # l'écart 12
    assert lf.cle_sure("youtube:@nardwuar", None) != lf.cle_sure("https://www.youtube.com/@Nardwuar", None)
    assert not _rejetee("https://www.youtube.com/@Nardwuar", ["youtube:@nardwuar"])
    assert not _rejetee("youtube:@nardwuar", ["https://www.youtube.com/@Nardwuar"])
    assert _rejetee("youtube:@nardwuar", ["youtube:@nardwuar"])
    assert not _rejetee("youtube:@Nardwuar", ["youtube:@nardwuar"])


@pytest.mark.parametrize(("valeurs", "attendu"), [
    (None, (frozenset(), 0)),
    ("x", (frozenset(), 1)),
    ({"a": 1}, (frozenset(), 1)),
    ([{"url": "https://www.deezer.com/album/1"}], (frozenset(), 1)),
    ([1], (frozenset(), 1)),
    ([""], (frozenset(), 1)),
    ([None, "https://www.deezer.com/fr/album/1", 3], (frozenset({"https://www.deezer.com/album/1"}), 2)),
], ids=["None", "texte", "objet", "liste d'objets", "entier", "texte vide", "mélange"])
def test_regle_c_rejets_de_ne_fait_confiance_a_aucune_forme(valeurs, attendu):
    assert lf.rejets_de(valeurs, None) == attendu


@pytest.mark.parametrize("valeur", [None, 3, "", [], {"url": "x"}])
def test_regle_c_cle_sure_d_une_valeur_qui_n_est_pas_un_texte_non_vide(valeur):
    assert lf.cle_sure(valeur, None) is None
    assert not lf.est_rejetee(valeur, frozenset({""}), None)


# --- R-L5 : la garde de plateforme -----------------------------------------------------------

@pytest.mark.parametrize("url", SOUS_DOMAINES)
def test_r_l5_la_forme_fixe_ne_change_pas_de_plateforme(url):
    assert lr.plateforme(lr.forme_fixe(url)) != lr.plateforme(url)  # ce que la garde écarte
    assert lf.garde_joue(url, None)
    assert lf.forme_fixe_gardee(url, None) == (url, True)


def test_r_l5_une_adresse_ordinaire_est_reecrite():
    url = "https://www.themoviedb.org/movie/123-film-un"
    assert not lf.garde_joue(url, None)
    assert lf.forme_fixe_gardee(url, None) == ("https://www.themoviedb.org/movie/123", False)
    poignee = "https://www.youtube.com/channel/UCbref"
    assert lf.forme_fixe_gardee(poignee, CTX_BREF) == ("https://www.youtube.com/@Bref", False)


def test_d5_quand_la_garde_joue_la_cle_est_l_adresse_sans_parametres_retires():
    url = "https://help.instagram.com/581066165581870?utm_source=x&hl=fr&q=1"
    assert lf.cle_sure(url, None) == "https://help.instagram.com/581066165581870?q=1"
    assert lf.cle_sure(url, None) != lf.cle_sure("https://www.instagram.com/581066165581870/", None)
    assert lf.cle_sure("https://kids.youtube.com/@Bref", CTX_BREF) != lf.cle_sure("https://www.youtube.com/@Bref",
                                                                                   CTX_BREF)


@pytest.mark.parametrize("url", POIGNEE_HORS_CHEMIN)
def test_r_l5_la_forme_fixe_ne_change_pas_de_cle(url):
    """Revue 1 de 2c-2a : `forme_fixe` prend une « /@poignée » dans la requête ou le fragment
    et réécrirait la chaîne en une autre ; la garde joue dès que la clé changerait."""
    assert lr.forme_fixe(url, CTX_BREF) == "https://www.youtube.com/@autre"  # ce que la garde écarte
    assert lf.garde_joue(url, CTX_BREF)
    assert lf.forme_fixe_gardee(url, CTX_BREF) == (url, True)
    # D5 ne vaut que pour un changement de plateforme : la clé reste celle de la chaîne (dernier tour).
    assert lf.cle_sure(url, CTX_BREF) == lr.cle_adresse(url, CTX_BREF) == "youtube:@bref"
    assert lf.est_rejetee(url, lf.rejets_de(["https://www.youtube.com/@Bref"], CTX_BREF)[0], CTX_BREF)


@pytest.mark.parametrize("url", ILLISIBLES)
def test_r_l5_une_adresse_illisible_n_a_pas_de_forme_fixe(url):
    assert lr.adresse_lisible(url) is None
    assert not lf.garde_joue(url, None)
    assert lf.forme_fixe_gardee(url, None) == (url, False)
    assert lf.forme_fixe_gardee(url, CTX_BREF) == (url, False)
    assert lf.cle_sure(url, None) == "\x00" + url


# --- Les propriétés --------------------------------------------------------------------------

def _variantes() -> list[tuple[str, dict[str, str] | None]]:
    out: list[tuple[str, dict[str, str] | None]] = []
    for n in range(1, 40):
        out += [(f"https://www.themoviedb.org/movie/{n}-titre-{n}", None),
                (f"https://www.themoviedb.org/tv/{n}-serie/watch?locale=FR", None),
                (f"https://youtu.be/v{n}?si=abc{n}", None),
                (f"https://www.deezer.com/fr/album/{n}", None),
                (f"https://open.spotify.com/intl-fr/album/A{n}b", None),
                (f"https://www.instagram.com/Compte_{n}/", None),
                (f"https://www.youtube.com/channel/UC{n}x", {"poignee": f"Chaine{n}", "youtubeChannelId": f"UC{n}x"}),
                (f"https://www.youtube.com/@Chaine{n}?si=x", {"poignee": f"Chaine{n}", "youtubeChannelId": f"UC{n}x"})]
    return (out + [(u, None) for u in SOUS_DOMAINES] + [(u, CTX_BREF) for u in ILLISIBLES]
            + [(u, CTX_BREF) for u in POIGNEE_HORS_CHEMIN])


def test_r_l5_la_forme_gardee_garde_la_cle_sur_tout_le_corpus_et_des_variantes():
    """Le corpus d'exemple et les variantes ; les vraies données, dans `donnees-reelles/test_croises.py`."""
    cas = [(l["url"], None) for l in FIDELITE["adresses"]] + _variantes()
    assert len(cas) == 324
    assert differences_forme_gardee(cas) == []


def test_r_l6_idempotente_sur_les_libelles_de_la_fixture():
    assert differences_idempotence_des_libelles(FIDELITE["adresses"]) == []


def test_r_l6_le_meme_libelle_sur_l_adresse_brute_et_sa_forme_gardee():
    assert differences_des_libelles_gardes(FIDELITE["adresses"]) == []
