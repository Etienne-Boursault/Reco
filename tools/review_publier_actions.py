"""review_publier_actions.py — lever un blocage, retirer et rétablir un épisode depuis l'écran « Publier »
(PR-07b-7, tranche 7.3, 23/11 ; plan PR-07b § 1.7, § 3.4 T-ACTION, § 3.14 T-LEVER ; décisions PR07b-D10, D31,
PR07b-6.3-a ; `03` § 6, `04` § 5).

Trois routes sous la garde de `review_publier` (la session, A12), inscrites dans `ROUTES` par `inscrire()`, que l'entrée réelle
`review_hors_relecture` appelle au chargement (T1-10, PR-07b-R2, 24/11 : plus d'import circulaire) :
`POST /publier/lever { blocage }`, `POST /publier/retirer { guid, motif }`, `POST /publier/retablir { guid }`. Chacune suit
T-ACTION, comme « Approuver et publier », par les mêmes fonctions (F2) :

- T1 : chaque champ une fois, à sa forme, avant le mot de passe (400, rien d'appelé) ; un motif vide compte (EPISODE-1) ; la vue
  ouverte, champ caché facultatif, une fois et par `forme_du_nom` si elle est là (T1-9) ;
- T2 à T4 : `review_publier._mot_de_passe_bon` (le frein jugé avant de comparer ; le 5e faux ferme l'adresse et lance
  l'alerte des connexions, D10) ; T3 relit `/ecran` pour remontrer l'écran, avec sa vue (6.3-a, T1-9), rien qui écrive (F17),
  et dit l'action qui n'a pas eu lieu (T1-5) ;
- T5 : l'appel à l'écoute ; son texte, `fait` en information, `refus` en erreur (T-REPONSE, T-LEVER L5 à L7).

T-LEVER L1 : après le bon mot de passe, le blocage se juge sur `apres.blocages` du `/ecran` lu juste avant `/lever` :
absent, rien n'est lancé (« déjà levé, ou jamais posé : actualise »).

« J'accepte l'écart » (PR-07b-8, tranche 8.4, 23/11 ; plan § 3.14, L2 à L4 ; PR07b-D36, PR07b-8.2-a, PR07b-8.3-a), qui remplace
le refus en T1 de la 7.3 : `RECUPERATION-EN-ATTENTE` se juge sur ce même `/ecran`, par `ecart_acceptable`, la règle de la page
(F2). L2 : pas `cas: 'defauts'`, le message, rien de lancé. L3 : case non cochée, 400. L4 : cochée, `/lever` est lancé, sans
transmettre la case. La case elle-même se juge en T1 : absente, ou la seule valeur `1`.

PR07b-8.T1-a (23/11, revue 07b-8 tour 1, T1-1, F17) : « j'accepte l'écart » ne vaut que pour ce qui a été montré. Le formulaire
porte `empreinte` (SHA-256 des défauts affichés, `empreinte_defauts`) et `c` (le numéro C d'`apres`, ou « aucune ») ; T1 juge leur
forme avant le mot de passe ; après L1 et L2, la route les compare au `/ecran` relu et, s'ils diffèrent, ne lance pas `/lever` et
remontre l'écran (« les défauts ont changé : relis-les »), sans compter un échec de mot de passe. Fenêtre acceptée entre `/ecran` et
`/lever` (deux commandes sous le verrou chacune) : sous `BLOQUE-RECUPERATION`, `recuperer` ne change pas les défauts.

PR-07b-R1, tranche R1.4 (23/11 ; PR07bR-D4, C-2, L4) : seule cette réponse, sur `fait`, dit « écart accepté », avec ce qu'il reste à
lever si `BLOQUE-RECUPERATION` est encore posé. Le motif affiché ne le dit jamais : il serait faux après un effacement à la main.

PR-07b-R1, tranche R1.7a (23/11 ; plan PR-07b-R § 3.6, H1 ; PR07bR-D6, C-4, C-7) : après le bon mot de passe, toute issue de `lever`
redirige (303) et son avis s'affiche sur la page d'arrivée, pour qu'un rechargement ne renvoie pas le formulaire. CHANGE repasse
ainsi par `_page`, qui relit l'écran avec sa vue. T1, L3 et le mot de passe gardent leur réponse (H4, H5).

PR-07b-R1, tranche R1.7b (23/11 ; même plan, H1) : retirer et rétablir redirigent de même, par `_fin`.
"""

from __future__ import annotations

import re
from collections.abc import Callable

import review_publier as rp
from client_publieur import Reponse
from importer_publication_donnees import _EPISODE
from review_avis_publier import conclure
from review_render_publier import (  # noqa: F401 (`BLOCAGE`, lue par un test : F2)
    ATTENTE,
    BLOCAGE,
    RECUPERATION,
    c_dit,
    ecart_acceptable,
    empreinte_defauts,
    poses,
    rien_a_accepter,
    se_leve,
)

# `_EPISODE` : `FORMATS.episode` (`formes.ts`), déjà recopiée par l'import des publications, jouée par un test (F2).

# `BLOCAGE` (`principal.ts`, la forme de `lever <blocage>`, LE-0) vit dans `review_render_publier`, avec `se_leve` : le bouton et la
# route jugent par la même fonction (T1-3, F2). `MOTIF` de `retraits.ts` : recopie lue dans le TypeScript par
# `test_f2_les_formes_sont_celles_du_typescript` (F2).
MAX_MOTIF = 1000
L1 = "déjà levé, ou jamais posé : actualise"
CHANGE = "les défauts ont changé : relis-les"  # T1-1
# `lever` ne dit le numéro que dans son alerte : sa réponse se complète ici, sur `fait` seulement (F8, L4).
TENUS = "les imports jusqu’à la dernière publication confirmée sont tenus pour contrôlés par toi"
# La fin de la phrase est celle de `motifAffiche` (`blocages.ts`), comparée par un test (F2) ; « avant de » : un autre blocage peut rester (F8).
RESTE = "écart accepté : il reste à lever BLOQUE-RECUPERATION avant de reprendre les publications"


def _motif(v: str) -> bool:
    """`MOTIF` (zod compte en unités UTF-16) et sans NUL (`SANS_NUL` d'`ecoute.ts`)."""
    return 0 < len(v.encode("utf-16-le")) // 2 <= MAX_MOTIF and "\0" not in v


FORMES: dict[str, Callable[[str], object]] = {
    "blocage": se_leve,
    "empreinte": re.compile(r"[0-9a-f]{64}").fullmatch,  # T1-1 : `empreinte_defauts`
    "c": re.compile(r"aucune|[0-9]{1,16}").fullmatch,  # T1-1 : `c_dit` (`apres.c` est un entier sûr)
    "guid": _EPISODE.fullmatch,
    "motif": _motif,
}


def _sous_le_mot_de_passe(handler, donnees: dict[str, list[str]], noms: tuple[str, ...], rien: str) -> dict[str, str] | None:
    """T1 à T4 ; les champs jugés, si le mot de passe est bon, sinon `None` (la réponse est partie). `rien` : ce que le
    mot de passe faux dit qui n'a pas eu lieu (T1-5, « rien n’est levé »)."""
    vue = donnees.get("vue", [])
    if any(len(donnees.get(n, [])) != 1 or not FORMES[n](donnees[n][0]) for n in noms) or (vue and not (len(vue) == 1 and rp.forme_du_nom(vue[0]))):
        rp._texte(handler, 400, "Champs absents, répétés ou hors de leur forme")  # T1 (la vue, facultative, y compris : T1-9)
        return None
    if not rp._mot_de_passe_bon(handler, donnees.get("mot_de_passe", []),
                                lambda: rp._ecran(handler, {"vue": vue[0]} if vue else {}, 401, mot_de_passe_faux=rien)):
        return None  # T2 à T4 ; T3 remontre l'écran, la vue ouverte comprise
    return {n: donnees[n][0] for n in noms}


def _issue(r: Reponse) -> Reponse:
    """T5 : une ligne `fait` en information, `refus` en erreur (L7 : le blocage reste) ; une réponse sans ligne, telle quelle."""
    return r if r.conduite != "suite" else Reponse("suite" if r.corps["issue"] == "fait" else "erreur", r.texte)


def _fin(handler, donnees, jeton) -> Callable[[Reponse], None]:
    """H1 : dépose l'avis, puis 303 vers la vue ouverte (jugée en T1), sinon vers `?actualise=1`."""
    vue = donnees.get("vue", [None])[0]
    return lambda avis: conclure(handler, rp.boite_avis, jeton, avis, vue)


def _lever(handler, donnees, jeton) -> None:
    if donnees.get("accepte", ["1"]) != ["1"]:
        rp._texte(handler, 400, "Case « j’accepte l’écart » répétée ou hors de sa forme")  # T1
        return
    ecart = donnees.get("blocage") == [ATTENTE]  # T1-1 : seul cet appel porte ce qui a été montré
    champs = _sous_le_mot_de_passe(handler, donnees, ("blocage", "empreinte", "c") if ecart else ("blocage",), "rien n’est levé")
    if champs is None:
        return
    finir = _fin(handler, donnees, jeton)
    r = rp.appeler("/ecran", {})  # L1 à L4 : le dernier état, lu avant de lever
    if r.conduite != "suite":
        finir(r)
        return
    ligne = r.corps["ecran"]
    if champs["blocage"] not in poses(ligne):
        finir(Reponse("attendre", L1))
        return
    if ecart and not ecart_acceptable(ligne):
        finir(Reponse("attendre", rien_a_accepter(ligne)))  # L2
        return
    if ecart and (champs["empreinte"] != empreinte_defauts(ligne["donnees"]["recuperation"]["defauts"]) or champs["c"] != c_dit(ligne)):
        finir(Reponse("attendre", CHANGE))  # T1-1 : rien n'est lancé ; C-7 : `_page` montre les défauts d'à présent
        return
    if ecart and "accepte" not in donnees:
        rp._texte(handler, 400, "Case « j’accepte l’écart » non cochée : rien n’est levé")  # L3
        return
    leve = rp.appeler("/lever", {"blocage": champs["blocage"]})  # L4 à L7 : l'empreinte et C ne partent pas
    if ecart and leve.conduite == "suite" and leve.corps["issue"] == "fait":
        suite = f" ; {RESTE}" if RECUPERATION in poses(leve.corps) else ""
        leve = Reponse("suite", f"{leve.texte} : {TENUS}{suite}", leve.corps)
    finir(_issue(leve))


def _retirer(handler, donnees, jeton) -> None:
    if (champs := _sous_le_mot_de_passe(handler, donnees, ("guid", "motif"), "rien n’est retiré")) is not None:
        _fin(handler, donnees, jeton)(_issue(rp.appeler("/retirer-episode", champs)))


def _retablir(handler, donnees, jeton) -> None:
    if (champs := _sous_le_mot_de_passe(handler, donnees, ("guid",), "rien n’est rétabli")) is not None:
        _fin(handler, donnees, jeton)(_issue(rp.appeler("/retablir-episode", champs)))


def inscrire() -> None:
    """Ajoute les trois routes à `ROUTES` ; idempotente (T1-10)."""
    rp.ROUTES.update({
        ("POST", "/publier/lever"): _lever,
        ("POST", "/publier/retirer"): _retirer,
        ("POST", "/publier/retablir"): _retablir,
    })
