"""Test en matrice de la purge et de la réunion des liens : rien de l'éditeur ne se perd, un rejet ne revient pas.

POURQUOI (M5, 15/11 ; règle C-1, `~/.claude/rules/enchainement-des-pr.md`, point 5)
-----------------------------------------------------------------------------------
Famille F3 du registre (`capitalisation-constats.md`) : onze corrections en
chaîne, de (a) à (k), parce que chaque règle de purge ou de réunion n'était
testée que sur le cas réparé. Ce fichier parcourt les états d'un lien
(`_liens_matrice.CAS`, génération décrite en tête de ce module) et vérifie sur
chacun, de bout en bout (`finaliser`, la vraie purge, la vraie réunion), les
invariants ci-dessous, avec l'attendu écrit à la main d'après les décisions, et
non recalculé avec le code (sinon c'est la famille F2).

LES INVARIANTS (`02` § 8 ; `decisions.md`, ligne OUTILS2)
---------------------------------------------------------
- I-1 : une adresse exactement rejetée n'est jamais sur la carte à la fin, ni
  sur la fiche quand la réunion l'écrit, qu'elle vienne de la carte ou de la
  fiche ; la forme fixe ne retombe jamais sur elle (D15 a, D18, B1).
- I-2 : une forme que l'éditeur a vue et gardée, ou ajoutée, n'est jamais
  retirée par équivalence, ni de la carte ni de la fiche (D14, D16, D17, D18) ;
  la fiche la reçoit, fondue avec les autres formes de sa clé en une seule
  entrée ; un lien sans rapport avec un rejet ne sort jamais.
- I-3 : une forme équivalente à un rejet sort : de la carte, si une passe l'a
  reposée (le rejet était sur la carte quand elle l'a ajoutée), même après une
  tentative refusée, en panne ou coupée (C2, D16, D17) ; de la fiche, si aucune
  carte prise ne garde elle-même une forme équivalente (C2, D18).
- I-4 : une fiche suivie par Git n'est jamais écrite (C7, D23).
- I-6 (PR 4, T5, plan § 5 « l'ISBN suit son lien ») : l'ISBN de la carte part avec le lien Leslibraires.fr que la
  purge retire, ou que l'éditeur retire à la relecture, quand aucun autre libraire ne reste (rapport `livre`) ; il
  reste quand le lien retiré est un autre (rapport `livre_autre` : ISBN posé à la main, aucun lien Leslibraires.fr).
  Un rapport sans ISBN n'en gagne jamais.
- I-5 : sans `RECO_LIENS_REGLES`, la règle d'avant : la purge compare par
  adresse exacte, rien n'est noté dans l'état, la fiche n'est pas touchée (C9).
Soit, avec la variable : un lien sort de la carte si et seulement si son
adresse exacte est rejetée, ou s'il est équivalent à un rejet et reposé par
une passe ; un lien de la fiche sort si et seulement si son adresse exacte est
rejetée, ou s'il est équivalent à un rejet qu'aucune carte ne contredit en
gardant une forme équivalente.

LES LIMITES ACCEPTÉES, EXCLUES DE LA MATRICE (`decisions.md`, OUTILS2)
----------------------------------------------------------------------
- Le processus tué pendant les passes, avant le relevé (D16) : les pannes de la
  matrice sont des exceptions, le relevé a toujours lieu.
- L'adresse qu'une passe avait ajoutée, retirée puis remise à l'identique par
  l'éditeur, qui compte comme un ajout d'une passe (D16) : l'éditeur n'agit
  qu'une fois, entre les deux tentatives, et jamais sur un lien d'une passe.
- L1 : un lien qui quitte les cartes sans rejet reste sur la fiche : aucun cas
  ne réunit deux fois une fiche déjà écrite.
Hors du champ : la revalidation et « ↩ Annuler » (l'état après l'annulation
égal à l'état d'avant, à tester à part), `publier_episode --apply` (D25), et les
rejets d'une autre carte (D18, `test_liens_reunion.py`).
"""
from __future__ import annotations

import itertools

import pytest

import _liens_matrice as m
import _reunion_corpus as rc
import common
import traiter_nouveaux_episodes as tne
from _liens_matrice import A0, CAS, DZ, YT, Cas

#: La forme du lien étudié sur la fiche réunie : la forme fixe (R-L5), sauf quand elle retomberait sur
#: l'adresse rejetée (B1, D18) ; `exacte` n'y arrive jamais (I-1).
SUR_LA_FICHE = {"equivalente": DZ + "album/9", "fixe_retombe": DZ + "fr/album/9", "youtube": YT + "@Right",
                "youtube_pose": YT + "@Right", "sans_rapport": DZ + "album/77"}
#: `avec_equivalent`, quand la carte garde une forme équivalente : une seule entrée, dont la forme est celle
#: de la fiche, qui vient en tête, prise en forme fixe, sauf `fixe_retombe` : la forme fixe de `en/album/9`
#: est l'adresse rejetée `album/9` (B1).
FONDUE_AVEC_LA_FICHE = {"equivalente": DZ + "album/9", "fixe_retombe": DZ + "en/album/9", "youtube": YT + "@Right",
                        "youtube_pose": YT + "@Right"}
#: Le motif laissé dans `lastErrors` par une première tentative qui ne finalise pas.
MOTIFS = {"refusee": "⚠️ Finalisation à reprendre pour « Un » : fiche non alignée",
          "panne_passe": "⚠️ Finalisation impossible pour « Un » : Deezer en panne",
          "panne_purge": "⚠️ Finalisation impossible pour « Un » : disque plein",
          "panne_reunion": "⚠️ Finalisation à reprendre pour « Un » : réunion des liens en panne (f1 : fiche illisible)"}


def reposee(cas: Cas) -> bool:
    """D17 : le rejet était sur la carte quand la passe du cas a posé sa forme.

    La passe la pose à la première tentative où elle tourne à partir de son
    moment ; une passe complémentaire ne tourne pas après un refus ou une panne
    de la passe des liens. Le rejet est sur la carte dès le départ, ou à partir
    de la seconde tentative s'il est ajouté entre les deux."""
    premiere = 2 if cas.moment == "t2" or (cas.passe == "complement" and cas.t1 in ("refusee", "panne_passe")) else 1
    return cas.rejet == "avant" or premiere == 2


def le_lien_reste(cas: Cas) -> tuple[bool, str]:
    """Le lien étudié est-il sur la carte à la fin, et l'invariant qui le dit."""
    if cas.rel in ("exacte", "livre", "livre_autre"):
        return False, "I-1"
    if not cas.regles:
        return True, "I-5"
    if cas.rel == "sans_rapport":
        return True, "I-2"
    if cas.origine == "passe" and reposee(cas):
        return False, "I-3"
    return True, "I-2"  # l'éditeur l'avait avant toute passe (`les_deux*`), ou l'a gardé après (D17)


def l_autre_forme_reste(cas: Cas) -> tuple[bool, str]:
    """`les_deux_formes` : la forme équivalente que la passe pose à côté de celle de l'éditeur."""
    if m.AUTRE_FORME[cas.rel] == m.RAPPORTS[cas.rel][0]:
        return False, "I-1"
    if not cas.regles:
        return True, "I-5"
    return (False, "I-3") if reposee(cas) else (True, "I-2")


def attendu(cas: Cas) -> tuple[list[str], list[str] | None, str]:
    """Les liens de la carte, ceux de la fiche quand la réunion l'écrit (sinon `None`), l'invariant en jeu."""
    reste, inv = le_lien_reste(cas)
    autre, inv_autre = l_autre_forme_reste(cas) if cas.origine == "les_deux_formes" else (False, "")
    _rejet, u, _champs = m.RAPPORTS[cas.rel]
    carte = [A0, *([u] if reste else []), *([m.AUTRE_FORME[cas.rel]] if autre else [])]
    inv = inv if cas.origine != "les_deux_formes" or inv_autre == "I-2" else inv_autre
    if not cas.regles or cas.suivie:
        return carte, None, inv
    garde = (reste and cas.rel != "sans_rapport") or autre  # la carte garde une forme équivalente au rejet
    if cas.fiche == "avec_equivalent":
        if garde:
            return carte, [FONDUE_AVEC_LA_FICHE[cas.rel], A0], "I-2"
        inv = inv if inv != "I-2" else "I-3"  # la forme de la fiche sort (C2, D18)
    return carte, [A0, *([SUR_LA_FICHE[cas.rel]] if reste else [])], inv


@pytest.fixture
def jouer(contenu, role_pipeline, git_de_la_reunion, monkeypatch):
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, nom, contenu / sous)
    return lambda cas: m.Deroule(cas, monkeypatch, git_de_la_reunion)


@pytest.mark.parametrize("cas", CAS, ids=[c.nom for c in CAS])
def test_le_lien_de_l_editeur_et_le_rejet_sur_la_carte_et_la_fiche(jouer, cas):
    d = jouer(cas)
    state = d.jouer()
    finalise = m.finalise_a_la_premiere(cas.t1, cas.regles)  # le scénario a bien été joué (revue de M5)
    assert d.apres_t1 == (finalise, None if finalise else MOTIFS[cas.t1])
    assert state["finalized"] == [rc.GUID] and tne.AJOUTS_DES_PASSES not in state  # la note s'oublie (D16)
    carte_voulue, fiche_voulue, inv = attendu(cas)
    carte = d.liens_de_la_carte()
    assert d.rejet not in carte, f"I-1 : l'adresse rejetée est sur la carte : {carte}"
    assert carte == carte_voulue, f"{inv} : liens de la carte {carte}"
    # I-6 : écrit en dur, sans passer par `le_lien_reste` ; seul `livre_autre` garde son ISBN
    assert d.isbn_de_la_carte() == (m.ISBN if cas.rel == "livre_autre" else None), "I-6 : l'ISBN ne suit pas son lien"
    if not cas.regles:
        assert rc.octets() == d.fiche_avant, "I-5 : la fiche a changé sans la variable"
        assert tne.AJOUTS_DES_PASSES not in tne.load_state(rc.SOURCE), "I-5 : des ajouts de passes notés sur disque"
        return
    if cas.suivie:
        assert rc.octets() == d.fiche_avant, "I-4 : une fiche suivie par Git a été écrite"
        return
    fiche = m.urls(rc.liens_de())
    assert d.rejet not in fiche, f"I-1 : l'adresse rejetée est sur la fiche : {fiche}"
    assert fiche == fiche_voulue, f"{inv} : liens de la fiche {fiche}"


# --- La matrice elle-même ------------------------------------------------------------------------

def _paires(liste: list[Cas]) -> set[tuple]:
    """Chaque paire de valeurs de deux dimensions, de chaque côté de la variable : recalculée ici, sans `_cibles`."""
    dims = [d for d in Cas.__dataclass_fields__ if d != "regles"]
    return {(c.regles, *p) for c in liste for p in itertools.combinations([(d, getattr(c, d)) for d in dims], 2)}


def test_la_matrice_couvre_le_noyau_en_entier_ses_quadruplets_et_toutes_les_paires():
    toutes = m.toutes()
    assert len(toutes) == 12258 and set(CAS) <= set(toutes) and len(set(CAS)) == len(CAS)
    noyau = {m.cle_du_noyau(c) for c in toutes if c.regles}
    assert {m.cle_du_noyau(c) for c in CAS if c.regles} == noyau and len(noyau) == 330
    assert set().union(*map(m._cibles, CAS)) == set().union(*map(m._cibles, toutes))
    assert _paires(CAS) == _paires(toutes)


def test_l_attendu_n_est_pas_toujours_le_meme():
    """Un attendu constant ne prouverait rien : chaque invariant décide d'au moins un cas."""
    assert {le_lien_reste(c) for c in CAS} == {(False, "I-1"), (True, "I-2"), (False, "I-3"), (True, "I-5")}
    deux = [c for c in CAS if c.origine == "les_deux_formes" and c.regles]
    assert {l_autre_forme_reste(c) for c in deux} == {(False, "I-1"), (False, "I-3"), (True, "I-2")}
    equivalente = [attendu(c)[1] for c in CAS if c.regles and not c.suivie and c.fiche == "avec_equivalent"]
    assert any(f and f[0] != A0 for f in equivalente) and any(f and f[0] == A0 for f in equivalente)
    assert any(c.regles and not c.suivie and c.fiche == "avec_rejet" and le_lien_reste(c)[0]
               and c.rel == "fixe_retombe" for c in CAS)  # B1 avec la fiche qui porte l'adresse rejetée
