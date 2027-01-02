"""
reconcilier_confirmer.py — la confirmation d'une proposition R-A5 de la réconciliation : garder l'identifiant `i` de la
V1, rediriger vers lui la fiche `v` de la V2 (plan PR-IMPORT § 4.4, PRIMP-D17).

    python tools/reconcilier_confirmer.py --source <id> <v> <i>

Tranche C3a (25/11/2026) : la commande jusqu'à sa décision. Tranche C3b (25/11/2026) : les étapes, dans l'ordre S1 (la
fiche `i`, copie de `v`, par `DepotJson.ecrire_fiche`), S2 (`registre_operations.repointer`, puis
`registre_operations.fusionner` : redirection, effacement de `v`, `consolider`), S3 (la proposition retirée, le fichier
réécrit d'un coup). Le `consolider` de CF-7 est ce même `fusionner`, qui sur une fiche déjà effacée ne fait que
consolider, `v` annoncée. Un arrêt entre deux étapes se reprend en relançant la commande : la décision retombe sur CF-6,
CF-7 ou CF-8, et chaque événement n'est noté qu'une fois.

Choix qui peuvent surprendre :
- F-4, N-3 (25/11/2026) : avant S1 (CF-5), `i` doit encore être une fiche du clone de la V1 (`reprise_v1.fiches_du_clone`)
  et `v` ne doit pas l'être devenue (deux œuvres de la V1 fusionnées, invariant d'E-1) ; sinon refus nommé, remède :
  relancer la réconciliation. Après S1 la reprise ne relit plus le clone.
- M-2 (25/11/2026) : une confirmation coupée après S1 laisse une fiche `i` aux clés de `v` : l'arrêt que la chaîne rencontre
  ensuite (`emettre i : la clé … est déjà celle de v`) nomme cette commande, voir `registre_fichier._confirmation_coupee`.
- CF-0 : les verrous et les attentes de la réconciliation, par la même fonction (`sous_les_verrous`, F2, PRIMP-D31).
- Le registre est lu par `registre_fichier.lire` (le fichier, puis le journal au-delà de `jusqua`), **sans** `comparer` :
  après S1, la fiche `i` porte les clés de `v` vivante, et `comparer` arrêterait (une clé émise deux fois) ; au milieu
  de S2, fiche et redirection de `v` toutes deux là (DI-3). La décision lit donc le registre et le disque séparément.
- La table du plan, complétée (F10 ; table entière au journal du plan, « ## C3a ») : CF-7 est jugée avant la proposition
  (une réconciliation lancée entre une coupure et la relance lit le disque, voit `v` fusionnée, et retire la proposition :
  il ne reste qu'à consolider) ; CF-7 couvre aussi un `consolider` coupé entre `fusionner v` et `emettre i` ; « aux clés
  de `v` » : une clé commune (PRIMP-D23) entre la fiche `i` et celles de `v` (sa fiche, et son entrée au registre, qui
  garde les anciens titres).

Codes : 0 fait (CF-5 à CF-8) ou déjà fait (CF-1) ; 1 une attente, un refus ou un arrêt avant les étapes, rien n'est
écrit, ou un arrêt pendant les étapes (`registre_operations` le nomme, la relance reprend) ; 2 une faute d'usage.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping
from typing import Any, NamedTuple

import common
import reconcilier_identifiants as ri
import registre_chaine
import reprise_v1
from depot_oeuvres import DepotJson
from domain import journal_identifiants, registre_fichier, registre_operations
from domain.journal_identifiants import _OEUVRE
from domain.registre_oeuvres import FUSIONNE, VIVANT, Cle, Registre, _mentions_de

_RIEN = "rien n'est écrit"


class Decision(NamedTuple):
    """La ligne de la table § 4.4 ; `etapes` (parmi `S1`, `S2`, `consolider`, `S3`, dans l'ordre) vide pour un refus ou
    « déjà fait », dont `texte` dit la raison et le remède."""
    ligne: str
    etapes: tuple[str, ...]
    texte: str


def _etat(registre: Registre, fiches: Mapping[str, list[Cle]], redir: Mapping[str, str], x: str,
          sans_cle_avec: str | None = None) -> str:
    e = registre.ids.get(x)
    fiche = "absente" if x not in fiches else f"sans clé commune avec {sans_cle_avec}" if sans_cle_avec else "présente"
    return (f"registre : {registre_fichier._dit(e) if e else 'absent'} ; fiche : {fiche} ; "
            f"redirection : {'vers ' + redir[x] if x in redir else 'aucune'}")


def decider(v: str, i: str, proposee: bool, registre: Registre, fiches: Mapping[str, list[Cle]],
            redir: Mapping[str, str]) -> Decision:
    """CF-1 à CF-8 ; `fiches` : les clés de chaque fiche sur le disque, `redir` : ses redirections (`_disque`)."""
    rv, ri_, dv, fv = registre.ids.get(v), registre.ids.get(i), redir.get(v), v in fiches
    aux_cles = i in fiches and bool(set(fiches[i]) & (set(fiches.get(v, ())) | set(rv.cles if rv else ())))
    vivante = rv is not None and rv.etat == VIVANT
    fusionnee = rv is not None and rv.etat == FUSIONNE and rv.vers == i
    i_neuf = ri_ is None and i not in fiches and i not in redir
    i_copie = aux_cles and i not in redir and (ri_ is None or ri_.etat == VIVANT)  # la fiche i est la copie de v (S1)
    if i_copie and not fv and dv == i and (vivante or (fusionnee and ri_ is None)):
        return Decision("CF-7", ("consolider", "S3"), "")
    if not proposee:
        if i_copie and fusionnee and ri_ is not None and not fv:
            return Decision("CF-1", (), f"{v} est déjà fusionnée vers {i}, qui vit dans la V2 : rien à faire")
        return Decision("CF-2", (), f"aucune proposition « garder {i}, rediriger {v} » dans propositions.json : vérifier "
                                    f"l'ordre (la fiche de la V2, puis l'identifiant de la V1) ; {_RIEN}")
    if not (i_neuf or i_copie):
        etat = _etat(registre, fiches, redir, i, None if aux_cles else v)
        return Decision("CF-3", (), f"{i} est déjà pris dans la V2 ({etat}) : la proposition ne tient plus ; {_RIEN}")
    if i_neuf and vivante and fv and dv is None:
        return Decision("CF-5", ("S1", "S2", "S3"), "")
    if i_copie and vivante and fv and dv in (None, i):
        return Decision("CF-6", ("S2", "S3"), "")
    if i_copie and fusionnee and ri_ is not None and not fv:
        return Decision("CF-8", ("S3",), "")
    return Decision("CF-4", (), f"{v} n'est ni vivante ni fusionnée vers {i} dans la V2 "
                                f"({_etat(registre, fiches, redir, v)}) : la proposition ne tient plus ; {_RIEN}")


def _proposee(source: str, v: str, i: str) -> tuple[Any, bool]:
    """Le document `propositions.json` (forme écrite par la réconciliation, C2b), et si la proposition R-A5 `(v, i)` y est ;
    absent : aucune."""
    chemin = ri.chemin_propositions()
    try:
        doc: Any = json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {"source": source, "propositions": []}
        propositions = doc["propositions"] if doc["source"] == source else []
        return doc, {"ligne": "R-A5", "id": i, "rediriger": v} in propositions
    except (OSError, ValueError, TypeError, KeyError) as exc:  # F4 : l'arrêt nommé, jamais « aucune proposition »
        raise RuntimeError(f"{chemin.name} illisible ({exc}) : la prochaine réconciliation le réécrit en entier") from exc


def _faire(source: str, v: str, i: str, etapes: tuple[str, ...], doc: Any, proposee: bool) -> None:
    """S1, S2 (ou le `consolider` de CF-7), S3, dans cet ordre : un arrêt entre deux se reprend par la relance (§ 4.4)."""
    items = common.CONTENT_DIR / "items"
    chemin_v = items / source / f"{v}.json"
    if "S1" in etapes:  # la fiche i, copie de v, par l'écrivain des fiches (F2)
        depot = DepotJson(items=items)
        depot.ecrire_fiche(source, i, {**depot.lire_fiche(source, v), "id": i})  # la fiche v est là : CF-5 l'exige
    if "S2" in etapes or "consolider" in etapes:  # CF-7 : `fusionner` sur la fiche v déjà effacée ne fait que consolider
        citations = [(p, json.loads(p.read_text(encoding="utf-8"))) for p in _mentions_de(chemin_v, v)]
        registre_operations.repointer(citations, [v], i)
        registre_operations.fusionner([(chemin_v, i)])
    if proposee:  # S3, en dernier ; sans proposition (CF-7, retirée entre-temps) : rien à retirer
        doc["propositions"].remove({"ligne": "R-A5", "id": i, "rediriger": v})
        ri._ecrire(ri.chemin_propositions(), ri._json(doc))  # réécrit d'un coup, la forme de la réconciliation


def _confirmer(source: str, v: str, i: str) -> tuple[int, str]:
    doc, proposee = _proposee(source, v, i)
    try:
        lecture = registre_fichier.lire(common.CONTENT_DIR, journal_identifiants.chemin_par_defaut(), source,
                                        depot=registre_chaine._depot())
        if lecture is None:  # RF-1 : un contenu suivi par Git, sans registre fichier
            return 1, f"la V2 n'a pas de registre fichier ({registre_fichier.NOM}) : lancer l'amorçage ; {_RIEN}"
        fiches, redir = registre_fichier._disque(common.CONTENT_DIR, source)
    except registre_fichier.Arret as exc:
        raise RuntimeError(str(exc)) from exc
    d = decider(v, i, proposee, lecture.registre, fiches, redir)
    if "S1" in d.etapes:  # F-4 : avant d'écrire la fiche i, le clone doit encore l'avoir ; après S1 la reprise n'en dépend plus
        clone = reprise_v1.fiches_du_clone(source, remede="corriger, puis relancer la confirmation")
        if clone is not None and (i not in clone or v in clone):  # N-3 : `v` au clone, c'est une œuvre de la V1 (invariant d'E-1)
            fait = f"{i} n'est plus une fiche" if i not in clone else f"{v} est maintenant une fiche"
            return 1, (f"{d.ligne} : {fait} du clone de la V1 : la proposition ne tient plus ; "
                       f"relancer la réconciliation, puis la confirmation ; {_RIEN}")
    if d.etapes:
        try:
            _faire(source, v, i, d.etapes, doc, proposee)
        except (RuntimeError, OSError, ValueError) as exc:  # F8 : une étape a pu écrire, « rien n'est écrit » serait faux
            return 1, (f"{d.ligne} : arrêt pendant les étapes {', '.join(d.etapes)} ({exc}) : relancer la même commande une "
                       "fois l'arrêt réparé, elle reprend où elle s'est arrêtée")
        faites = [e for e in d.etapes if e != "S3" or proposee]  # F-1 : S3 n'a lieu que s'il y a une proposition à retirer
        return 0, f"{d.ligne} : {', '.join(faites)} faites : {v} est fusionnée vers {i}, qui vit dans la V2"
    return (0 if d.ligne == "CF-1" else 1), f"{d.ligne} : {d.texte}"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="reconcilier_confirmer.py", description="Confirmer une proposition R-A5 de la réconciliation.")
    p.add_argument("--source", required=True)
    p.add_argument("v", help="la fiche de la V2 à rediriger")
    p.add_argument("i", help="l'identifiant de la V1 à garder")
    o = p.parse_args(argv)
    if not ri.FORME_SOURCE.fullmatch(o.source):  # F-12 : `--source` entre dans des chemins
        code, texte = 2, ri.source_fausse(o.source)
    elif faux := next((x for x in (o.v, o.i) if not _OEUVRE.fullmatch(x)), None):  # avant tout chemin bâti sur eux
        code, texte = 2, f"{faux} n'est pas un identifiant d'œuvre ; {_RIEN}"
    elif o.v == o.i:
        code, texte = 2, f"{o.v} deux fois : la fiche de la V2 à rediriger, puis l'identifiant de la V1 à garder ; {_RIEN}"
    else:
        code, texte = ri.sous_les_verrous(lambda: _confirmer(o.source, o.v, o.i), _RIEN)
    print(texte)
    return code


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
