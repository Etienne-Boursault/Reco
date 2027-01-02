"""ids_suivent_liens.py — un identifiant que les passes posent avec un lien part avec lui : la règle, une seule fois (F2).

PR 4 « liens des livres », tranche T4 (14/12/2026). La passe YouTube pose `youtubeChannelId` avec le lien de la chaîne
(R1), la source Livres pose `externalIds.isbn` avec la fiche Leslibraires.fr (« l'ISBN suit son lien », plan § 5).
Cinq appelants, la même fonction : la fusion sans règles (`liens_avant_relecture.fusionner`) et avec règles
(`liens_brouillon.fusionner_selon_regles`) appellent `ids_sans_lien` ; la purge sans règles
(`liens_avant_relecture.purger_rejetes`), avec règles (`liens_brouillon.purger`) et le retrait à la relecture
(`lien_retire.retirer_lien`) appellent `ids_sans_lien_retire`. La règle de la chaîne reste dans `meme_oeuvre`.

« ISBN-MULTI A » (14/12/2026, PR 4b) : `externalIds.isbns`, la liste des ISBN que la source Livres écrit avec
`isbn`, suit la même règle : les deux clés (`meme_oeuvre.CLES_ISBN`) partent ensemble, aux mêmes conditions, pour les
cinq appelants. Une carte que la PR 4 a dotée d'un `isbn` sans liste suit la règle telle quelle. La liste que
`isbn_reprise.py` écrit (« ISBN-1 B », 16/12/2026) sur les livres déjà validés suit de même : purge et retrait la
retirent avec l'`isbn`, aux mêmes conditions.

TABLE D'ÉTATS DE L'ISBN (ni `isbn` ni `isbns` dans `ext` : rien à faire, dans tous les cas)
- Fusion : l'ISBN que la copie apporte (`ids_de_la_copie` ne rend jamais celui que la carte réelle a déjà : il n'est
  jamais remplacé) n'est écrit que si un lien Leslibraires.fr posé par les passes est gardé. Lien posé gardé : écrit ;
  lien posé rejeté ou retiré pendant les passes : non écrit ; aucun lien Leslibraires posé (ISBN de l'instantané que
  l'éditeur a retiré de la carte réelle pendant les passes) : non écrit.
- Purge et retrait : l'ISBN part quand un lien Leslibraires.fr est retiré et qu'aucun lien de la famille `libraire`
  ne reste (`link_families`, la visée de la source Livres). Un autre libraire qui reste : l'ISBN reste (le livre est
  le même). Aucun lien Leslibraires retiré (Deezer, chaîne, Babelio…) : l'ISBN reste, que la carte l'ait eu avant la
  recherche ou non.

RACCOURCIS : (1) `retirer_lien` ne juge que la carte qui porte le lien : si seule la fiche le porte, l'ISBN de la
carte reste (la fiche n'est jamais écrite). (2) Fusion : le lien posé et le lien gardé se comparent par l'hôte, pas par
l'adresse ; une carte dont le lien posé est rejeté et où l'éditeur ajoute un autre lien Leslibraires pendant les
passes garde l'ISBN (à reprendre si le cas se voit). (3) Un ISBN que l'éditeur a écrit avant la recherche part avec un
lien Leslibraires purgé ou retiré : la purge ne sait pas qui l'a posé, et la source Livres avait jugé cette fiche avec
lui (`livres_libraire.chercher(isbn=…)`) ; maintenu par l'ISBN-MULTI (PR 4b) : la liste que la source écrit ne
dit pas non plus qui a posé `isbn`.
"""
from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from link_families import famille, hote_de
from livres_libraire import HOTE
from meme_oeuvre import CLES_ISBN, sans_chaine_retiree, sans_chaine_sans_lien


def _adresses(liens: Iterable[Any]) -> list[str]:
    """Les adresses d'une liste de liens ou d'adresses ; ce qui n'est pas du texte est écarté."""
    sorties = (x.get("url") if isinstance(x, dict) else x for x in liens)
    return [a for a in sorties if isinstance(a, str)]


def _leslibraires(liens: Iterable[Any]) -> bool:
    return any(hote_de(a) == HOTE for a in _adresses(liens))


def ids_sans_lien(ext: dict[str, Any], poses: Iterable[Any], gardes: Iterable[Any]) -> dict[str, Any]:
    """`ext` (les identifiants que la fusion recopie) sans l'identifiant dont le lien posé n'est pas gardé.

    `poses` : les liens que les passes ont posés (la copie moins l'instantané), `gardes` : ceux qui restent."""
    poses, gardes = list(poses), list(gardes)
    ext = sans_chaine_sans_lien(ext, poses, gardes)
    if any(k in ext for k in CLES_ISBN) and not (_leslibraires(poses) and _leslibraires(gardes)):
        return {k: v for k, v in ext.items() if k not in CLES_ISBN}
    return ext


def ids_sans_lien_retire(ext: dict[str, Any], retires: Iterable[Any], restants: Iterable[Any],
                         rejetes: Any = None) -> dict[str, Any]:
    """`ext` sans l'identifiant dont le lien vient d'être retiré (purge, retrait) et que rien ne porte plus.

    `retires` : les liens que l'opération retire de la carte, `restants` : ceux qui y restent, `rejetes` :
    `linksRejected` (la règle de la chaîne en a besoin)."""
    retires, restants = list(retires), list(restants)
    ext = sans_chaine_retiree(ext, retires, restants, rejetes)
    if (any(k in ext for k in CLES_ISBN) and _leslibraires(retires)
            and not any(famille(a) == "libraire" for a in _adresses(restants))):
        return {k: v for k, v in ext.items() if k not in CLES_ISBN}
    return ext
