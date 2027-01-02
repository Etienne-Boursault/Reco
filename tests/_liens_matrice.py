"""Les cas et le déroulé du test en matrice des liens de l'éditeur (M5, registre C-1, famille F3, 15/11).

Partagé par `test_liens_matrice_editeur.py`, qui porte les invariants et l'attendu
écrit à la main ; ce module ne calcule aucun attendu. Il énumère les états d'un
lien (`CAS`) et joue chacun de bout en bout : une carte validée et sa fiche sur
disque, une ou deux tentatives de `traiter_nouveaux_episodes.finaliser` avec de
vraies purge et réunion, des passes doublées qui posent le lien étudié.

LA GÉNÉRATION
-------------
Dix dimensions : rapport au rejet (8) × origine, moment et passe du lien (10) ×
moment du rejet (2) × issue de la première tentative (5) × état relu du disque
ou gardé en mémoire (2, sans objet sans seconde tentative) × avec ou sans
`RECO_LIENS_REGLES` × fiche suivie par Git ou non × fiche vide, qui porte déjà
l'adresse rejetée ou une autre forme équivalente (3). Contraintes (`_valide`) :
une première tentative qui finalise l'épisode n'a pas de « entre deux
tentatives » (ni lien posé ou rejet ajouté entre, ni passe qui ne trouve qu'à la
seconde, ni état relu) ; l'éditeur n'ajoute pas et ne rejette pas la même
adresse exacte dans le même geste ; deux formes sur la carte n'existent que pour
un rapport qui en a deux (`AUTRE_FORME`). Le produit sous contraintes compte
12 258 cas, trop pour 20 secondes (de 40 à 70 ms par cas, les vraies écritures
de la chaîne). On garde (`_cibles`) :
- avec la variable, le produit complet des quatre premières dimensions, celles
  de D14 à D18, l'issue réduite à sa classe (`classe` : réussie ; arrêtée avant
  la publication, par un refus ou une panne de la passe des liens ; arrêtée après
  les passes complémentaires, par une panne de la purge ou de la réunion), qui est
  tout ce que l'attendu en lit (le « noyau ») ; puis chaque quadruplet lien ×
  rejet × issue × état relu (D16 : la note survit à la coupure), le même pour
  un lien d'une passe avec un rapport de forme équivalente (`EQUIVALENTS` :
  avec `exacte`, D15 a décide seul, revue de M5 ; un seul rapport par
  quadruplet, et non chacun, pour tenir en 20 secondes), chaque rapport × lien ×
  fiche quand la fiche n'est pas suivie (B1, C2, D18 ; une fiche suivie n'est
  vérifiée qu'octet pour octet, I-4), et chaque rapport × rejet × issue ;
- sans la variable, chaque triplet rapport × origine × rejet (I-5) ;
- avec et sans la variable, chaque paire de valeurs de deux dimensions.
Le noyau est pris dans l'ordre, chaque cas complété gloutonnement par les
valeurs qui couvrent le plus de cibles encore libres ; puis les cibles qui
restent le sont par un recouvrement glouton.
"""
from __future__ import annotations

import contextlib
import itertools
from dataclasses import dataclass, fields
from types import SimpleNamespace

import _reunion_corpus as rc
import depot_oeuvres
import liens_avant_relecture as lar
import traiter_nouveaux_episodes as tne
from _reunion_corpus import DZ, GUID, SOURCE

YT = "https://www.youtube.com/"
A0 = DZ + "album/1"  # un lien de l'éditeur sans rapport avec le rejet, toujours sur la carte
CHAINE = "UCwrong"
LL = "https://www.leslibraires.fr/livre/"
ISBN = "9782226135025"  # celui de la fiche Oscar des tests de `livres_libraire`

#: Le rapport au rejet : `(adresse rejetée, lien étudié, champs de la carte)`. `youtube_pose` : la carte n'a pas
#: de `youtubeChannelId`, la passe le pose (§ 4.5 ; `02` § 8 : celui de la carte relue compte).
RAPPORTS = {
    "exacte": (DZ + "album/9", DZ + "album/9", {}),
    "equivalente": (DZ + "fr/album/9", DZ + "en/album/9", {}),
    "fixe_retombe": (DZ + "album/9", DZ + "fr/album/9", {}),  # sa forme fixe est l'adresse rejetée (B1)
    "youtube": (YT + "channel/UCwrong", YT + "@Right", {"externalIds": {"youtubeChannelId": CHAINE}}),
    "youtube_pose": (YT + "channel/UCwrong", YT + "@Right", {}),
    "sans_rapport": (DZ + "album/5", DZ + "album/77", {}),
    # PR 4, T5 (plan § 8, remarque 19) : l'ISBN suit son lien. `livre` : la carte porte l'ISBN, le lien Leslibraires.fr
    # est rejeté et aucun autre libraire ne reste (`A0` est Deezer) ; `livre_autre` : le rejet est un lien Deezer et
    # aucun lien Leslibraires.fr n'est retiré (l'ISBN, posé à la main, reste).
    "livre": (LL + "483883-oscar", LL + "483883-oscar", {"externalIds": {"isbn": ISBN}}),
    "livre_autre": (DZ + "album/9", DZ + "album/9", {"externalIds": {"isbn": ISBN}}),
}

#: `les_deux_formes` : la forme équivalente au rejet que pose la passe, à côté de celle de l'éditeur.
AUTRE_FORME = {"equivalente": DZ + "album/9", "fixe_retombe": DZ + "de/album/9", "youtube": YT + "channel/UCwrong",
               "youtube_pose": YT + "channel/UCwrong"}
#: `avec_equivalent` : la forme équivalente au rejet, autre que l'adresse exacte, que la fiche porte déjà.
EQUIVALENT_SUR_LA_FICHE = {"exacte": DZ + "fr/album/9", "equivalente": DZ + "de/album/9",
                           "fixe_retombe": DZ + "en/album/9", "youtube": YT + "channel/UCwrong?si=x",
                           "youtube_pose": YT + "channel/UCwrong?si=x", "sans_rapport": DZ + "fr/album/5",
                           "livre_autre": DZ + "fr/album/9"}  # `livre` : une fiche Leslibraires.fr n'a pas de forme équivalente
#: `(origine, moment, passe qui pose le lien)` ; `les_deux` : l'éditeur l'a, une passe le repose tel quel ;
#: `les_deux_formes` : l'éditeur l'a, une passe pose à côté une autre forme équivalente au rejet (`AUTRE_FORME`).
LIENS = (("editeur", "avant", "-"), ("editeur", "entre", "-"),
         *((o, m, p) for o, m in (("passe", "t1"), ("passe", "t2"), ("les_deux", "avant"), ("les_deux_formes", "t1"))
           for p in ("liens", "complement")))
REJETS = ("avant", "entre")
ISSUES = ("reussie", "refusee", "panne_passe", "panne_purge", "panne_reunion")
FICHES = ("vide", "avec_rejet", "avec_equivalent")
#: Les rapports où la reprise de D16 se joue sur une forme équivalente, et non sur l'adresse exacte (D15 a).
EQUIVALENTS = ("equivalente", "fixe_retombe", "youtube")


@dataclass(frozen=True)
class Cas:
    rel: str
    origine: str
    moment: str
    passe: str
    rejet: str
    t1: str
    relu: str  # « disque » : la coupure du processus, l'état relu ; « memoire » ; « - » sans seconde tentative
    regles: bool
    suivie: bool
    fiche: str

    @property
    def nom(self) -> str:
        return "-".join([self.rel, self.origine, self.moment, self.passe, "rejet_" + self.rejet, self.t1, self.relu,
                         "regles" if self.regles else "sans", "suivie" if self.suivie else "libre", self.fiche])


def finalise_a_la_premiere(t1: str, regles: bool) -> bool:
    """Sans la variable, la réunion ne lit pas la fiche : sa panne n'existe pas."""
    return t1 == "reussie" or (t1 == "panne_reunion" and not regles)


def _valide(c: Cas) -> bool:
    if finalise_a_la_premiere(c.t1, c.regles):
        if c.moment in ("entre", "t2") or c.rejet == "entre" or c.relu != "-":
            return False
    elif c.relu == "-":
        return False
    if c.origine == "les_deux_formes" and c.rel not in AUTRE_FORME:
        return False
    if c.rel == "livre" and c.fiche == "avec_equivalent":
        return False
    return not (c.rel in ("exacte", "livre", "livre_autre") and c.moment == "entre" and c.rejet == "entre")


def toutes() -> list[Cas]:
    """Le produit complet des dix dimensions, sous les contraintes."""
    produit = itertools.product(RAPPORTS, LIENS, REJETS, ISSUES, ("memoire", "disque", "-"), (True, False),
                                (False, True), FICHES)
    return [c for rel, lien, rejet, t1, relu, regles, suivie, fiche in produit
            if _valide(c := Cas(rel, *lien, rejet, t1, relu, regles, suivie, fiche))]


_DIMS = [f.name for f in fields(Cas) if f.name != "regles"]


def classe(t1: str) -> str:
    """Où s'arrête la première tentative : avant la publication, les passes complémentaires n'ont pas tourné."""
    return {"reussie": "finalise", "refusee": "avant_publier", "panne_passe": "avant_publier"}.get(t1, "apres_passes")


def cle_du_noyau(c: Cas) -> tuple:
    return c.rel, c.origine, c.moment, c.passe, c.rejet, classe(c.t1)


def _cibles(c: Cas) -> frozenset[tuple]:
    """Ce qu'un cas couvre : ses paires de valeurs (de son côté de la variable), et avec la variable, son noyau,
    ses quadruplets de reprise (D16), son quadruplet de fiche (I-4, B1, C2) et son triplet d'issue."""
    lien = (c.origine, c.moment, c.passe)
    out = {(c.regles, *p) for p in itertools.combinations([(d, getattr(c, d)) for d in _DIMS], 2)}
    if c.regles:
        out |= {("noyau", *cle_du_noyau(c)), ("reprise", *lien, c.rejet, c.t1, c.relu),
                ("issue", c.rel, c.rejet, c.t1)}
        if not c.suivie:  # une fiche suivie n'est vérifiée qu'octet pour octet (I-4)
            out.add(("fiche", c.rel, *lien, c.fiche))
        if c.origine == "passe" and c.rel in EQUIVALENTS:  # revue de M5 : la reprise sans l'aide de D15 a
            out.add(("reprise_equivalente", *lien, c.rejet, c.t1, c.relu))
    else:
        out.add(("sans", c.rel, c.origine, c.rejet))
    return frozenset(out)


def _generer() -> list[Cas]:
    """Le noyau, puis le recouvrement glouton ; les cibles sont des bits d'entiers, pour aller vite."""
    cibles = {c: _cibles(c) for c in toutes()}
    numeros: dict[tuple, int] = {}
    bits = {c: sum(1 << numeros.setdefault(x, len(numeros)) for x in cs) for c, cs in cibles.items()}
    couvertes, out = 0, []
    noyau: dict[tuple, list[Cas]] = {}
    for c in cibles:
        if c.regles:
            noyau.setdefault(cle_du_noyau(c), []).append(c)
    for choix in noyau.values():  # le noyau en entier, chaque cas complété au mieux (à égalité, le premier)
        cas = max(choix, key=lambda c: (bits[c] & ~couvertes).bit_count())
        couvertes |= bits[cas]
        out.append(cas)
    restants = list(cibles)
    while restants := [c for c in restants if bits[c] & ~couvertes]:  # le reste, par recouvrement glouton
        cas = max(restants, key=lambda c: (bits[c] & ~couvertes).bit_count())
        couvertes |= bits[cas]
        out.append(cas)
    return out


CAS = _generer()

OK = SimpleNamespace(refused=False, errors=[], drafts=[])
REFUS = SimpleNamespace(refused=True, errors=["fiche non alignée"], drafts=[])
_RIEN = ("oeuvre", "video", "wikidata", "boutique", "plateformes", "jeux", "youtube_music")


def _rien(*_a):
    return SimpleNamespace(servies=[], linked=[], outcomes=[])


def lien(url: str) -> dict[str, str]:
    return rc.L(url, "YouTube" if url.startswith(YT) else "Leslibraires.fr" if url.startswith(LL) else "Deezer")


def urls(liens) -> list[str]:
    return [x["url"] for x in liens or []]


class Deroule:
    """Joue un cas sur le corpus de `contenu` ; garde ce qu'il faut pour vérifier les invariants."""

    def __init__(self, cas: Cas, monkeypatch, git):
        self.cas, self.mp, self.tentative = cas, monkeypatch, 0
        self.rejet, self.u, champs = RAPPORTS[cas.rel]
        self.v = AUTRE_FORME.get(cas.rel) if cas.origine == "les_deux_formes" else None
        self.pose = self.v or self.u  # ce que pose la passe du cas
        rc.ecrire(rc.common.EPISODES_DIR / SOURCE / f"{GUID}.json", {"sourceId": SOURCE, "guid": GUID, "title": "Un"})
        sur_la_fiche = {"vide": None, "avec_rejet": self.rejet, "avec_equivalent": EQUIVALENT_SUR_LA_FICHE.get(cas.rel)}
        rc.fiche(links=None if sur_la_fiche[cas.fiche] is None else [lien(sur_la_fiche[cas.fiche])])
        depart = [A0, *([self.rejet] if cas.rejet == "entre" else [])]
        if cas.origine in ("les_deux", "les_deux_formes") or cas.moment == "avant":
            depart.append(self.u)
        self.carte = rc.oeuvre("ubm-1", links=[lien(u) for u in dict.fromkeys(depart)],
                               rejets=[self.rejet] if cas.rejet == "avant" else None, **champs)
        self.fiche_avant = rc.octets()
        self.apres_t1: tuple[bool, str | None] | None = None
        if cas.regles:
            monkeypatch.setenv(lar.VARIABLE, "1")
        if cas.suivie:
            git.deja_suivis = {rc.common.ITEMS_DIR / SOURCE / "f1.json"}
        monkeypatch.setattr(tne, "_message_finalisation", lambda *_a, **_k: "fini")
        self._pannes()

    def _en_panne(self, issue: str) -> bool:
        return self.cas.t1 == issue and self.tentative == 1

    def _pannes(self) -> None:
        vraie_purge, vraie_fiche = lar.purger_rejetes, depot_oeuvres.DepotJson.lire_fiche

        def purge(*a, **k):
            if self._en_panne("panne_purge"):
                raise OSError("disque plein")
            return vraie_purge(*a, **k)

        def lire_fiche(depot, *a, **k):
            if self._en_panne("panne_reunion"):
                raise OSError("fiche illisible")
            return vraie_fiche(depot, *a, **k)

        self.mp.setattr(lar, "purger_rejetes", purge)
        self.mp.setattr(depot_oeuvres.DepotJson, "lire_fiche", lire_fiche)

    def _passe(self, nom: str):
        debut = 2 if self.cas.moment == "t2" else 1
        # `youtube_pose` : la passe du cas pose l'identifiant de la chaîne ; pour un lien de l'éditeur, celle des liens.
        pose_la_chaine = self.cas.rel == "youtube_pose" and nom == (self.cas.passe if self.cas.passe != "-" else "liens")

        def passe(_source_id, _ids):
            if self.tentative >= debut and (pose_la_chaine or (self.cas.origine != "editeur" and self.cas.passe == nom)):
                doc = rc.lire(self.carte)  # la passe réécrit la carte, le lien reposé en fin s'il manquait
                if self.cas.origine != "editeur" and self.cas.passe == nom and self.pose not in urls(doc["links"]):
                    doc["links"] = [*doc["links"], lien(self.pose)]
                if pose_la_chaine:
                    doc["externalIds"] = {"youtubeChannelId": CHAINE, **(doc.get("externalIds") or {})}
                rc.ecrire(self.carte, doc)
            if nom == "liens" and self._en_panne("panne_passe"):
                raise RuntimeError("Deezer en panne")
            return _rien()
        return passe

    def _tenter(self, state) -> None:
        self.tentative += 1
        publier = REFUS if self._en_panne("refusee") else OK
        tne.finaliser(SOURCE, lambda _m: None, state, liens=self._passe("liens"), fiches=self._passe("complement"),
                      publier=lambda *_a, **_k: publier, lock=contextlib.nullcontext, **{p: _rien for p in _RIEN})

    def _editeur_entre_deux(self) -> None:
        doc = rc.lire(self.carte)
        if self.cas.rejet == "entre":  # le ✕ de la relecture : le lien quitte la carte, son adresse est rejetée
            if self.cas.rel == "livre" and self.rejet in urls(doc["links"]):  # `retirer_lien` : l'ISBN part avec son lien
                doc["externalIds"] = {}
            doc["links"] = [x for x in doc["links"] if x["url"] != self.rejet]
            doc["linksRejected"] = [self.rejet]
        if self.cas.origine == "editeur" and self.cas.moment == "entre" and self.u not in urls(doc["links"]):
            doc["links"].append(lien(self.u))
        rc.ecrire(self.carte, doc)

    def jouer(self) -> dict:
        state = tne.load_state(SOURCE)
        self._tenter(state)
        self.apres_t1 = (GUID in state["finalized"], state["lastErrors"].get(f"finalisation:{GUID}"))
        if GUID not in state["finalized"]:
            self._editeur_entre_deux()
            state = tne.load_state(SOURCE) if self.cas.relu == "disque" else state
            self._tenter(state)
        return state

    def isbn_de_la_carte(self) -> str | None:
        return (rc.lire(self.carte).get("externalIds") or {}).get("isbn")

    def liens_de_la_carte(self) -> list[str]:
        return urls(rc.lire(self.carte)["links"])
