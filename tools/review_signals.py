"""review_signals.py — Ce qui mérite un second regard sur une reco.

L'encadré « À vérifier » de la page de relecture : au lieu de relire chaque
carte en entier, on montre d'abord ce qui cloche probablement. Chaque signal
vient d'une erreur réellement rencontrée en relecture :

- attribution réduite au prénom (« Carla » pour Carla de Coignac) — le
  transcript n'est pas diarisé, l'extracteur n'a que ce que les gens disent ;
- recommandeur ni animateur ni invité de l'épisode ;
- créateur qui est l'invité lui-même, sans être marqué « leur œuvre » ;
- numéro différent entre le titre et la citation (« Bref » contre « la
  saison 2 de Bref ») ;
- citation absente, minutage absent ou au-delà de la fin de l'épisode ;
- mot du titre que la transcription ne contient jamais (S1, `signaux_noms`) ;
- bandeau lu à l'écran, apparié à la carte, d'un titre différent du sien (PR-BANDEAUX, B5b, 30/11/2026 :
  « Écran : … », sans bouton) ; aucun signal de confirmation quand les titres sont égaux ;
- graphie déjà corrigée dans un épisode précédent (« Hilleret » → « Hillairet », registre de `graphies`, R6 A,
  27/11/2026) : proposée, jamais appliquée.

Fonctions pures, sans I/O, sauf S1 qui lit la transcription de l'épisode (gardée en mémoire,
`signaux_noms`) et `titres_ecran`, qui lit le fichier des bandeaux : la page appelle les signaux pour chaque
carte, et `titres_ecran` une fois.
"""
from __future__ import annotations

import html
import re
from typing import NamedTuple

import bandeaux
import bandeaux_v2
import lire_bandeaux
from common import format_timestamp
from graphies import propositions
from review_bandeaux_v1 import classement

# `episode_people` est ré-exporté (tests, appelants historiques) : le repérage
# des personnes de l'épisode et du prénom seul vit dans review_guests, partagé
# avec `collect_guests` (review_guests ne peut pas importer ce module : cycle).
from review_guests import episode_people, split_names
from review_guests import fold_name as _fold
from review_guests import partial_match as _partial_match
from review_render_common import _safe_int, _ts_seconds
from signaux_noms import hors_bandeaux, mots_jamais_entendus, noms_jamais_entendus
from titres import meme_titre


class Signal(NamedTuple):
    """Un point à vérifier.

    `fix_from` / `fix_to` : correction d'attribution applicable en un clic
    (décocher l'un, cocher l'autre dans « Qui recommande ? »). Vides quand la
    correction demande un jugement.
    """
    kind: str
    message: str
    fix_from: str = ""
    fix_to: str = ""


# « saison 2 », « tome III », « vol. 4 », « partie 2 », « chapitre 1 ».
_NUMBERED = re.compile(
    r"\b(saison|tome|vol(?:ume|\.)?|partie|chapitre|episode|épisode)\s+"
    r"(\d+|[ivx]+)\b",
    re.IGNORECASE,
)
_BARE_NUMBER = re.compile(r"\b(\d+|[ivxIVX]+)\b")
_ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7,
          "viii": 8, "ix": 9, "x": 10}


def _as_int(token: str) -> int | None:
    token = token.lower()
    if token.isdigit():
        return int(token)
    return _ROMAN.get(token)


def _numbers(text: str) -> dict[str, set[int]]:
    """Numéros de saison/tome/… cités dans un texte, par mot-clé."""
    found: dict[str, set[int]] = {}
    for word, num in _NUMBERED.findall(text or ""):
        n = _as_int(num)
        if n is None:
            continue
        key = _fold(word).rstrip(".")
        key = {"vol": "volume", "episode": "épisode"}.get(key, key)
        found.setdefault(key, set()).add(n)
    return found


def _who_signals(r: dict, people: list[str]) -> list[Signal]:
    known = {_fold(p) for p in people}
    out: list[Signal] = []
    for name in split_names(r.get("recommendedBy", "")):
        if _fold(name) in known:
            continue
        full = _partial_match(name, people)
        if full:
            out.append(Signal(
                "who-partial",
                f"« {name} » : sans doute {full}.",
                fix_from=name, fix_to=full,
            ))
        else:
            out.append(Signal(
                "who-unknown",
                f"« {name} » n'est ni animateur ni invité de l'épisode.",
            ))
    return out


def _creator_signal(r: dict, people: list[str]) -> list[Signal]:
    if r.get("guestWork") or r.get("kind") == "citation":
        return []
    creator = _fold(r.get("creator", ""))
    if not creator:
        return []
    for p in people:
        # Mot entier : « Seb » ne doit pas désigner « Sébastien Tellier ».
        if _fold(p) and re.search(rf"(?<!\w){re.escape(_fold(p))}(?!\w)", creator):
            return [Signal(
                "creator-is-guest",
                f"L'œuvre est de {p}, présent dans l'épisode : « Leur œuvre » ?",
            )]
    return []


def _number_signal(r: dict) -> list[Signal]:
    in_quote = _numbers(r.get("quote", ""))
    if not in_quote:
        return []
    title = r.get("title", "")
    in_title = _numbers(title)
    # « Étincelle 2 » : le numéro nu dans le titre suffit.
    bare = {n for t in _BARE_NUMBER.findall(title)
            if (n := _as_int(t)) is not None}
    for word, nums in in_quote.items():
        if (in_title.get(word, set()) | bare) & nums:
            continue
        n = min(nums)
        label = f"{word} {n}"
        if word in in_title:
            have = ", ".join(str(x) for x in sorted(in_title[word]))
            msg = f"La citation parle de {label}, le titre de {word} {have}."
        else:
            msg = f"La citation parle de {label}, le titre n'en dit rien."
        return [Signal("number-mismatch", msg)]
    return []


def _name_signal(r: dict, ep: dict, vocabulaire: frozenset[str] | None) -> list[Signal]:
    """S1 (PR-EXTRACTION, T2) : un mot du titre que l'épisode ne prononce jamais.

    `vocabulaire` : celui de la transcription, quand l'appelant l'a (R6) ; sinon S1 la charge lui-même.
    """
    if vocabulaire is None:
        mots = noms_jamais_entendus(ep.get("sourceId", ""), ep.get("guid", ""), r.get("title", ""))
    else:
        mots = hors_bandeaux(ep.get("sourceId", ""), ep.get("guid", ""),
                             mots_jamais_entendus(r.get("title", ""), vocabulaire))
    if not mots:
        return []
    noms = ", ".join(f"« {m} »" for m in mots)
    verbe = "ce mot du titre n'apparaît pas" if len(mots) == 1 else "ces mots du titre n'apparaissent pas"
    return [Signal("name-unheard", f"{noms} : {verbe} dans la transcription de l'épisode. Écoute le passage.")]


def titres_ecran(source_id: str, guid: str, recs: list[dict]) -> dict[str, dict]:
    """Id de carte -> bandeau lu à l'écran qui lui est apparié, quand son titre diffère de celui de la carte
    (PR-BANDEAUX, B5b : « Écran : … »). `recs` : toutes les cartes de l'épisode, dans l'ordre de la liste (le rang
    de `bandeaux.apparier`). L'appelant le calcule une fois par page et le passe à `reco_signals`.
    Sous `RECO_BANDEAUX=1` (JUMELLE-B, B3), le jugement est celui de la V1 : le bandeau se fond dans une carte par la
    règle de `cartes_bandeaux` (plages, cartes écartées comprises) ; coupé, c'est celui d'avant."""
    lus = lire_bandeaux.bandeaux_lus(source_id, guid) if source_id and guid else []
    if not lus:
        return {}
    if bandeaux_v2.actif():
        fusions = classement(source_id, guid, lus, recs).fusions()
        return {recs[j].get("id", ""): lus[i] for i, (j, differe) in fusions.items() if differe}
    return {recs[j].get("id", ""): lus[i] for i, j in bandeaux.apparier(lus, recs).items()
            if not any(meme_titre(lus[i]["titre"], nom, exact=True) for nom in bandeaux.noms_carte(recs[j]))}


def _ecran_signal(r: dict, ecrans: dict[str, dict] | None) -> list[Signal]:
    b = (ecrans or {}).get(r.get("id", ""))
    if not b:
        return []
    return [Signal("ecran", f"Écran : « {b['titre']} » (bandeau à {format_timestamp(b['debut'])}).")]


def _timing_signals(r: dict, ep: dict) -> list[Signal]:
    secs = _ts_seconds(r.get("timestamp"))
    if secs is None:
        return [Signal("no-timestamp", "Pas de minutage : impossible de réécouter.")]
    durations = [d for d in (_safe_int(ep.get("audioDuration"), 0),
                             _safe_int(ep.get("youtubeDuration"), 0)) if d]
    if durations and secs > max(durations):
        return [Signal("timestamp-out",
                       "Le minutage dépasse la fin de l'épisode.")]
    return []


def render_signals(signals: list[Signal]) -> str:
    """Encadré « À vérifier » d'une carte ("" quand il n'y a rien à signaler).

    Une correction d'attribution sûre devient un bouton : le client décoche
    `fix_from` et coche `fix_to` dans « Qui recommande ? ». Rien n'est
    enregistré avant la décision (Valider, etc.).
    """
    if not signals:
        return ""
    items = []
    for s in signals:
        fix = ""
        if s.fix_to:
            fix = (f' <button type="button" class="verif-fix" '
                   f'data-fix-from="{html.escape(s.fix_from)}" '
                   f'data-fix-to="{html.escape(s.fix_to)}">'
                   f'Corriger en {html.escape(s.fix_to)}</button>')
        elif s.kind == "creator-is-guest":
            fix = (' <button type="button" class="verif-fix" '
                   'data-fix-action="guest-work">Marquer « Leur œuvre »</button>')
        items.append(f'<li class="verif-{s.kind}">{html.escape(s.message)}{fix}</li>')
    return (f'<div class="verif" role="note"><b class="verif-h">À vérifier</b>'
            f'<ul>{"".join(items)}</ul></div>')


def _graphie_signals(r: dict, registre: list[dict]) -> list[Signal]:
    """Une faute de Whisper déjà corrigée dans un épisode précédent (R6 A, 2026-11-27).

    Proposée seulement : un nom proche peut désigner une autre personne. Rien
    sur une reco déjà validée : sa relecture est faite.
    """
    if r.get("status") == "validated":
        return []
    return [Signal("graphie", f"Graphie déjà corrigée : « {fausse} » → « {juste} » "
                              f"(vue {vu} fois).")
            for fausse, juste, vu in propositions(r, registre)]


def reco_signals(r: dict, ep: dict, hosts: list[str],
                 parsed: list[str] | None = None,
                 vocabulaire: frozenset[str] | None = None,
                 registre: list[dict] | None = None,
                 ecrans: dict[str, dict] | None = None) -> list[Signal]:
    """Liste ordonnée des points à vérifier pour une reco (vide si rien).

    `ecrans` (`titres_ecran`) : les bandeaux appariés aux cartes de l'épisode, calculés une fois par page ;
    `None`, aucun signal d'écran.

    `vocabulaire` (`signaux_noms.vocabulaire`) : celui de la transcription déjà chargée par l'appelant ;
    `None`, S1 charge la transcription de l'épisode (M3 de la revue, plan § 9 : R6 se branche ici).

    `registre` : les graphies déjà corrigées (`graphies.charger()`), lues par l'appelant, une fois par page, pour que
    ce module reste sans I/O ; `None` ou vide, aucun signal de graphie (R6 A, reprise R6, T3).
    """
    if r.get("status") == "discarded":
        return []
    people = episode_people(ep, hosts, parsed)
    out: list[Signal] = []
    out += _who_signals(r, people)
    out += _creator_signal(r, people)
    out += _number_signal(r)
    out += _name_signal(r, ep, vocabulaire)
    out += _ecran_signal(r, ecrans)
    if not (r.get("quote") or "").strip():
        out.append(Signal("no-quote", "Pas de citation : écoute le passage."))
    out += _timing_signals(r, ep)
    out += _graphie_signals(r, registre or [])
    return out
