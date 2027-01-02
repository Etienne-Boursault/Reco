"""
rattachement_choix.py — le choix de rattachement écrit sur une carte, et l'écart
entre la carte et sa fiche (PR-MC-outils-2, 2b, O2-3 et O2-4) : un seul calcul,
pour la relecture et la finalisation (`rattachement_relecture`).

Le choix vaut pour la clé (titre et créateur normalisés) que la carte portait
quand l'éditeur l'a fait ; une note de reprise (`noter_reprise`) vaut quelle
que soit la clé sur une carte publiée, et redevient le choix d'origine sur une
carte qui ne l'est pas encore (`sans_reprise`). Séparé de
`rattachement_relecture` pour rester sous 500 lignes.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from typing import Any

from domain.registre_oeuvres import cle
from ecrire_oeuvre import Liste, annee_qui_suit_la_date
from isbn_accord import AUCUN, accord_isbn, ensemble_isbn, reference_isbn
from requalifier_mention import ABSENT

#: Le champ de la carte qui garde le choix de l'éditeur, jusqu'à son application.
CHAMP = "rattachement"
#: La valeur du formulaire qui retire le choix : la proposition, ou l'abandon d'un alignement en attente.
PROPOSITION = "proposition"
VALEURS = ("carte", "fiche")
NOMS = {"title": "titre", "creator": "createur"}
_LIBELLES = {"title": "un titre différent", "creator": "un créateur différent", "releaseDate": "une date de sortie différente",
             "year": "une année différente"}


# --- L'écart entre la carte et la fiche (un seul calcul, pour la relecture et la finalisation) ---

def net(v: Any) -> str | None:
    """Un texte sans ses espaces de bord ; vide, il est absent (comme à la lecture de la carte)."""
    return (v.strip() or None) if isinstance(v, str) else None


def _autre_nom(titre: str, fiche: Mapping[str, Any]) -> bool:
    """Le titre est, normalisé, l'un des autres noms de la fiche, et pas son titre."""
    k = cle(titre, None)[0]
    return k != cle(str(fiche.get("title") or ""), None)[0] and any(
        isinstance(a, str) and cle(a, None)[0] == k for a in fiche.get("aliases") or [])


def ecarts(reco: Mapping[str, Any], fiche: Mapping[str, Any]) -> dict[str, tuple[Any, Any]]:
    """`{champ: (carte, fiche)}` : le titre et le créateur que l'éditeur départage ; aucun
    pour une carte sans créateur, ou dont le titre est un autre nom de la fiche."""
    out: dict[str, tuple[Any, Any]] = {}
    titre, sur_fiche = net(reco.get("title")), net(fiche.get("title"))
    if titre is not None and titre != sur_fiche and not _autre_nom(titre, fiche):
        out["title"] = (titre, sur_fiche)
    createur, createur_fiche = net(reco.get("creator")), net(fiche.get("creator"))
    if createur is not None and createur != createur_fiche:
        out["creator"] = (createur, createur_fiche)
    return out


def retenus(reco: Mapping[str, Any], fiche: Mapping[str, Any]) -> dict[str, Any]:
    """Pour chaque écart, la valeur retenue (celle de la carte par défaut) ; pour une
    reprise, les valeurs notées, sauf là où la carte ne porte plus ni celle d'avant
    ni la notée : une correction faite depuis, qu'une reprise ne défait pas."""
    choix = choix_de(reco) or {"titre": "carte", "createur": "carte"}
    if "valeurs" in choix:
        avant = choix.get("avant", {})
        # Une carte vidée depuis (sans créateur) prend la valeur de la fiche, comme toujours.
        return {c: (v if c not in avant or net(reco.get(c)) in (net(v), net(avant[c]))
                    else net(reco.get(c)) or net(fiche.get(c))) for c, v in choix["valeurs"].items()}
    return {champ: (carte if choix[NOMS[champ]] == "carte" else valeur_fiche)
            for champ, (carte, valeur_fiche) in ecarts(reco, fiche).items()}


def _conflits(valeurs: Mapping[str, Mapping[Any, list[str]]]) -> list[str]:
    """Une phrase par champ où les cartes retiennent deux valeurs différentes, avec les cartes de chacune."""
    return [f"plusieurs cartes retiennent {_LIBELLES[c]}, "
            + ", ".join(f"« {v or '—'} » ({', '.join(ids)})" for v, ids in vs.items())
            for c, vs in sorted(valeurs.items()) if len(vs) > 1]


def dates_contraires(cartes: list[dict[str, Any]]) -> list[str]:
    """Le conflit des dates de sortie de ces cartes, par la même phrase que `champs_de_fiche`, pour une fiche
    neuve comme pour une fiche existante : une carte datée et les autres sans date n'en font pas (R4 B, 27/11 ;
    correction après remise, 7/12, F4 : une date d'une carte ne se perd pas en silence)."""
    valeurs: dict[str, dict[Any, list[str]]] = {}
    for reco in cartes:
        if reco.get("releaseDate"):
            valeurs.setdefault("releaseDate", {}).setdefault(reco["releaseDate"], []).append(str(reco["id"]))
    return _conflits(valeurs)


def annees_contraires(cartes: list[dict[str, Any]]) -> list[str]:
    """Le conflit des années de ces cartes, par la même phrase que les dates, quand la fiche n'a pas d'année et qu'une date
    est en jeu (appelants : `champs_de_fiche`, `neuves_a_aligner`) : une seule année présente, ou aucune, n'en fait pas
    (dernier tour de revue de R4a, D2, 7/12 : deux années ne s'écrasent plus en silence, l'éditeur tranche)."""
    valeurs: dict[str, dict[Any, list[str]]] = {}
    for reco in cartes:
        if reco.get("year"):
            valeurs.setdefault("year", {}).setdefault(reco["year"], []).append(str(reco["id"]))
    return _conflits(valeurs)


def motif_de_conflit(item_id: str, conflit: str) -> str:
    """Le motif de refus d'un conflit entre cartes d'une fiche (existante ou neuve)."""
    return (f"fiche {item_id} : {conflit} : retiens la même valeur sur chacune à la relecture, "
            "au besoin en corrigeant l'une d'elles")


def annee_visee(annees: list[Any], ancienne: Any, date: str) -> int:
    """L'année que vise `date` (02 § 2.1, « l'année suit la date quand elle venait d'elle ») : l'année présente est la
    première de `annees` (la fiche en tête quand il y en a une, sinon les cartes) ; elle suit la date si elle manque ou
    venait de l'`ancienne` date de la fiche, sinon elle reste (F2 : la règle d'`ecrire_oeuvre`). Toutes les copies s'y
    alignent ; deux cartes d'années différentes sans année de fiche sont refusées avant (`annees_contraires`)."""
    presente = next((a for a in annees if a), None)
    return annee_qui_suit_la_date(presente, ancienne, date) or presente


def _ensemble(ids: Any) -> list[str]:
    """L'ensemble d'ISBN d'une copie d'après son `externalIds` (règle d'`isbn_accord`) ; ce qui n'est pas du texte ne compte pas."""
    ids = ids if isinstance(ids, Mapping) else {}
    return ensemble_isbn(*(ids[k] if isinstance(ids.get(k), str) else None for k in ("isbn", "isbns")))


def _ensemble_item(item: Any) -> list[str]:
    """L'ensemble d'ISBN d'une fiche du domaine (neuve)."""
    return _ensemble({"isbn": item.external_ids.isbn, "isbns": item.external_ids.isbns})


def union_isbn(fiche: list[str], cartes: list[list[str]], existantes: Sequence[list[str]] = ()) -> tuple[list[str], bool]:
    """L'union des ISBN de la fiche et de toutes ses copies, et si une de ces copies ne la porte pas encore
    (« ISBN-MULTI A », 14/12/2026, plan `pr-liens-isbn` § 3). Ordre : la fiche, puis les nouveaux dans l'ordre des
    copies. Une carte sans ISBN ne dit rien ; une fiche sans ISBN prend l'ensemble de la première copie qui en a un
    (C2, `isbn_accord.reference_isbn`, R2).

    Revue, tour 1, R3 : `ecrire_oeuvre` écrit l'ISBN sur TOUTES les copies de l'œuvre. `cartes` sont celles qu'on
    finalise, `existantes` celles déjà rattachées (lues comme `ecrire_oeuvre.copies`, et rangées avant les autres : la
    référence d'une fiche vide est la plus ancienne). L'union porte les ISBN de toutes ; une seule copie sans rien de
    commun avec la référence (C3) l'interdit : l'union lui prendrait son ISBN, sans décision de l'éditeur. Rien ne
    s'écrit alors (`(fiche, False)`), et ce n'est pas un conflit : un conflit deviendrait un refus de la finalisation
    que l'éditeur ne peut pas lever (`isbns` n'est pas dans son formulaire), la lacune reste celle du catalogue."""
    copies = [e for e in (*existantes, *cartes) if e]
    reference = reference_isbn(fiche, copies)
    if any(accord_isbn(e, reference) != AUCUN for e in copies):
        return list(fiche), False
    union = list(fiche)
    for ensemble in copies:
        union += [i for i in ensemble if i not in union]
    return union, any(set(c) != set(union) for c in (fiche, *copies))


def champs_isbn(fiche: list[str], cartes: list[list[str]], existantes: Sequence[list[str]] = ()) -> dict[str, str]:
    """Les changements d'`ecrire_oeuvre` qui portent l'union sur la fiche et ses copies : `externalIds.isbns`, et
    `externalIds.isbn` = le premier de l'union, celui de la fiche quand elle en a un, pour que chaque copie garde
    son `isbn` en tête de sa liste. Vide si rien ne diffère, ou si une copie est en C3 (`union_isbn`)."""
    union, a_ecrire = union_isbn(fiche, cartes, existantes)
    if not a_ecrire:
        return {}
    return {"externalIds.isbn": union[0], **({"externalIds.isbns": " ".join(union)} if len(union) > 1 else {})}


def champs_de_fiche(fiche: Mapping[str, Any], cartes: list[dict[str, Any]],
                    existantes: Sequence[Mapping[str, Any]] = ()) -> tuple[dict[str, Any], list[str]]:
    """Ce que la finalisation écrit sur la fiche et ses cartes (O2-3) : titre et créateur
    retenus (sinon ceux de la fiche), union des types, s'ils changent quelque part ;
    pour une reprise, tous ceux qu'elle écrivait, jusqu'à ce qu'une écriture partielle a laissé.
    Second terme : les champs où deux cartes retiennent deux valeurs différentes.
    La date de sortie (R4 B, 27/11 ; Q1 A, 7/12) : celle des cartes l'emporte, sinon celle de la fiche.
    L'année s'aligne dès qu'une date est en jeu, par `annee_visee` : celle de la fiche l'emporte ; sans elle, la
    première année des cartes, qui suit la date si elle venait de l'ancienne ; si les cartes portent deux années
    différentes et que la fiche n'en a pas, c'est un conflit `year` (second terme), refusé comme un titre.
    Les ISBN (« ISBN-MULTI A », 14/12/2026) : l'union de ceux de la fiche et de toutes ses copies, `champs_isbn`
    (`existantes` : les cartes déjà rattachées à la fiche, que la finalisation n'aligne pas mais que l'écriture
    atteint, revue, tour 1, R3) ; un ISBN sans rien de commun n'est ni uni ni un conflit, et interdit l'union."""
    valeurs: dict[str, dict[Any, list[str]]] = {}
    for reco in cartes:
        for champ, v in retenus(reco, fiche).items():
            valeurs.setdefault(champ, {}).setdefault(v, []).append(str(reco["id"]))
        if reco.get("releaseDate"):
            valeurs.setdefault("releaseDate", {}).setdefault(reco["releaseDate"], []).append(str(reco["id"]))
    date = next(iter(valeurs.get("releaseDate", ())), fiche.get("releaseDate"))
    conflits = _conflits(valeurs) + (annees_contraires(cartes) if date and not fiche.get("year") else [])
    notes = [n for r in cartes if "valeurs" in (n := choix_de(r) or {})]
    reprise = set().union(*(n.get("champs", ("title", "creator", "types")) for n in notes))
    copies = (fiche, *cartes)
    champs: dict[str, Any] = {}
    for champ in ("title", "creator"):
        # Sans valeur retenue, celle de la fiche telle qu'elle est écrite : la fiche
        # ne se réécrit pas pour ses propres espaces, ses cartes s'alignent sur elle.
        v = next(iter(valeurs[champ])) if champ in valeurs else (fiche.get(champ) or None)
        if (v is not None or champ in valeurs) and (champ in reprise or any((c.get(champ) or None) != v for c in copies)):
            champs[champ] = ABSENT if v is None else v
    if date:
        if "releaseDate" in reprise or any(c.get("releaseDate") != date for c in copies):
            champs["releaseDate"] = date
        # L'année s'aligne dès qu'une date est en jeu, qu'elle change ou non (revue de R4a, tour 2, RV2-3 ; table d'états
        # dans `tests/test_ecrire_oeuvre_date.py`).
        annee = annee_visee([c.get("year") for c in copies], fiche.get("releaseDate"), date)
        if "year" in reprise or any(c.get("year") != annee for c in copies):
            champs["year"] = annee
    union = tuple(dict.fromkeys([*(fiche.get("types") or []), *(ty for r in cartes for ty in r.get("types") or [])]))
    if "types" in reprise or any(set(c.get("types") or []) != set(union) for c in copies):
        champs["types"] = Liste(union)
    champs.update(champs_isbn(_ensemble(fiche.get("externalIds")), [_ensemble(c.get("externalIds")) for c in cartes],
                              [_ensemble(c.get("externalIds")) for c in existantes]))
    return champs, conflits


def neuves_a_aligner(voisines: Mapping[str, list[dict[str, Any]]], new_items: Mapping[str, Any],
                     refus_de: Callable[[str, dict[str, Any], tuple[Any, ...]], str | None],
                     refuser: Callable[[list[str], str], None]) -> list[tuple[str, list[str], dict[str, Any]]]:
    """Les fiches neuves que rejoignent d'autres cartes de même clé (`voisines`, la première en
    tête) : elles prennent le titre et le créateur de la fiche, et toutes l'union des types
    (R6, T2a : déplacé de `publier_episode`). Refusée si deux de ses cartes portent deux dates de sortie
    différentes (`dates_contraires`) ou, une date en jeu, deux années différentes (`annees_contraires`), comme une fiche existante. Refusée par
    `refuser` (avec `refus_de`, `rattachement_relecture.refus_de_neuve`) si cette union en
    fait le double d'une autre fiche ; sinon `(fiche, cartes, champs)` quand une carte diffère. Un ISBN que la fiche
    neuve a réunis (`avec_la_carte`) et qu'une carte d'accord ne porte pas compte comme une différence (« ISBN-MULTI A »,
    14/12/2026), sans conflit si une carte n'a rien de commun."""
    neuves: list[tuple[str, list[str], dict[str, Any]]] = []
    for item_id, cartes in sorted(voisines.items()):
        neuve = new_items[item_id]
        types_neufs = tuple(ty.value for ty in neuve.types)
        ids = [str(r["id"]) for r in cartes]
        # Même refus que pour une fiche existante (rien n'est écrit) : dates contraires, ou années contraires avec une date en jeu.
        if conflits := dates_contraires(cartes) + (annees_contraires(cartes) if neuve.release_date else []):
            for c in conflits:
                refuser(ids, motif_de_conflit(item_id, c))
            continue
        premiere = {"title": neuve.title, "creator": neuve.creator, "types": cartes[0].get("types") or []}
        if (motif := refus_de(item_id, premiere, types_neufs)) is not None:
            refuser(ids, motif)
            continue
        # Avec une date : l'année présente est celle de l'unique année des cartes (RV2-2, tour 2, 7/12 ; D2 : pas de seconde).
        annee = annee_visee([r.get("year") for r in cartes], None, neuve.release_date) if neuve.release_date else None
        # ISBN-MULTI A : les ISBN que la fiche neuve a réunis (`avec_la_carte`) gagnent les cartes d'accord qui ne les portent pas.
        isbn = champs_isbn(_ensemble_item(neuve), [_ensemble(r.get("externalIds")) for r in cartes])
        if isbn or any((r.get("title"), r.get("creator") or None, set(r.get("types") or ()), r.get("releaseDate"), annee and r.get("year"))
                       != (neuve.title, neuve.creator or None, set(types_neufs), neuve.release_date, annee) for r in cartes):
            # R4 B (27/11) : la première date présente des cartes ; les autres cartes s'alignent dessus.
            neuves.append((item_id, ids, {
                "title": neuve.title, "creator": neuve.creator or ABSENT, "types": Liste(types_neufs),
                **({"releaseDate": neuve.release_date, "year": annee} if neuve.release_date else {}), **isbn}))
    return neuves


def avec_la_carte(premiere: Any, item: Any) -> Any:
    """La fiche neuve que rejoint une autre carte : l'union des types et, si la première n'en a pas,
    la date de sortie de l'autre (R4 B, 27/11), avec l'année de cette date quand la première n'en a pas.
    Les ISBN (« ISBN-MULTI A », 14/12/2026) : l'union, `union_isbn` ; `isbn` reste celui de la première carte, sauf
    sans ISBN, où il prend le premier de l'autre."""
    if premiere.release_date is None and item.release_date:
        premiere = replace(premiere, release_date=item.release_date, year=annee_qui_suit_la_date(premiere.year, None, item.release_date) or premiere.year)  # F2 : la règle d'`ecrire_oeuvre`
    avant = _ensemble_item(premiere)
    if (union := union_isbn(avant, [_ensemble_item(item)])[0]) != avant:
        ids = premiere.external_ids
        premiere = replace(premiere, external_ids=replace(ids, isbn=ids.isbn or union[0], isbns=" ".join(union) if len(union) > 1 else ids.isbns))
    return replace(premiere, types=tuple(dict.fromkeys((*premiere.types, *item.types))))


#: Ce que tout signalement de `date_non_portee` contient : `finalisation_message` le reconnaît pour le titrer à part
#: (D4, dernier tour de revue de R4a, 7/12 : `publier_episode.py`, à son plafond de lignes, garde une seule liste).
MARQUE_DATE = " : sa date de sortie "


def date_non_portee(item: Any, reco: Mapping[str, Any], fiche: Any) -> str | None:
    """Sans rattachement, la carte garde sa date et la fiche la sienne ; l'écart se dit au lieu de se perdre en silence
    (F4 ; revue de R4a, tour 2, RV2-8 et RV2-9, 7/12). Rien pour une carte écartée, qui désigne souvent une autre œuvre."""
    if reco.get("status") == "discarded" or fiche is None or fiche.release_date == item.release_date:
        return None
    sur = f"différente de celle de la fiche {item.id} ({fiche.release_date})" if fiche.release_date else f"absente de la fiche {item.id}"
    return f"{reco['id']}{MARQUE_DATE}{item.release_date} est {sur} ; sans rattachement, ni la carte ni la fiche ne change"


def cle_de(reco: Mapping[str, Any]) -> list[Any]:
    return list(cle(str(reco.get("title") or ""), reco.get("creator")))


def _lisibles(valeurs: Mapping[str, Any]) -> bool:
    """Les valeurs d'une note de reprise sont du texte, ou vides."""
    return all(v is None or isinstance(v, str) for v in valeurs.values())


def sans_reprise(reco: Mapping[str, Any]) -> dict[str, Any]:
    """Une carte pas encore publiée n'a commencé aucun alignement (il suit la
    publication des mentions) : sa note de reprise redevient le choix d'origine
    de l'éditeur, avec sa clé, ou rien s'il n'avait rien choisi."""
    c = reco.get(CHAMP)
    if not (isinstance(c, dict) and isinstance(c.get("valeurs"), dict)):
        return dict(reco)
    out = {k: v for k, v in reco.items() if k != CHAMP}
    if c.get("choisi") is not False and _lisibles(c["valeurs"]):  # une note corrompue n'est pas un choix
        out[CHAMP] = {k: c[k] for k in ("oeuvre", "titre", "createur", "pour") if k in c}
    return out


def choix_de(reco: Mapping[str, Any]) -> dict[str, Any] | None:
    """Le choix écrit sur la carte, s'il est lisible et que la carte porte encore
    la clé pour laquelle il a été fait ; avec les valeurs notées pour une reprise
    (`noter_reprise`), qui valent quelle que soit la clé : l'alignement la change."""
    c = reco.get(CHAMP)
    if not (isinstance(c, dict) and isinstance(c.get("oeuvre"), str) and c["oeuvre"]):
        return None
    if not isinstance(c.get("valeurs"), dict) and isinstance(c.get("pour"), list) and c["pour"] != cle_de(reco):
        return None
    if isinstance(c.get("valeurs"), dict) and not _lisibles(c["valeurs"]):
        return None  # une note corrompue : la finalisation l'efface, la relecture ne la montre pas
    out: dict[str, Any] = {"oeuvre": c["oeuvre"], "titre": c.get("titre") if c.get("titre") in VALEURS else "carte",
                           "createur": c.get("createur") if c.get("createur") in VALEURS else "carte"}
    if isinstance(c.get("valeurs"), dict):
        out["valeurs"] = {k: v for k, v in c["valeurs"].items() if k in NOMS}
        out["avant"] = {k: v for k, v in (c.get("avant") if isinstance(c.get("avant"), dict) else {}).items()
                        if k in NOMS}
        if c.get("choisi") is False:
            out["choisi"] = False
        if isinstance(c.get("champs"), list):
            out["champs"] = [x for x in c["champs"] if x in (*NOMS, "types", "releaseDate", "year")]
    return out


__all__ = ["CHAMP", "MARQUE_DATE", "NOMS", "PROPOSITION", "VALEURS", "annees_contraires", "avec_la_carte", "champs_de_fiche", "choix_de", "cle_de", "date_non_portee", "dates_contraires", "ecarts",
           "motif_de_conflit", "net", "neuves_a_aligner", "retenus", "sans_reprise"]
