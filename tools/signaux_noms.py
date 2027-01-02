"""Signal S1 de la relecture : un mot du titre que l'épisode ne prononce jamais (PR-EXTRACTION, T2).

Demandé le 2026-11-30 après la carte 3399 de S6-E11, « Pierre Thévenoux », alors que l'épisode dit
« Pierre Hilleret » : le modèle avait corrigé un nom entendu, et rien ne le signalait en relecture.

La règle est celle mesurée le 30/11 sur les 134 transcriptions de la V1 (décision EXT-D, plan § 5) :
- mots `[^\\W_]+` en minuscules, **accents gardés** : sans eux, « thevenoux » approche « cheveux » à 0,75
  et le signal se tait sur 3399 (avec eux, le meilleur voisin est à 0,67) ;
- vocabulaire de l'épisode : les mots de la transcription sans les minutages, plus chaque paire de mots
  voisins recollée (« East Town » donne « easttown ») ;
- mots du titre jugés : 4 signes au moins (ce qui écarte aussi les mots vides : le, de, des, et, the, of…) ;
- signal si aucun mot du vocabulaire (longueur à ±3) ne ressemble au mot à 0,70 ou plus (`SequenceMatcher`).

Le vocabulaire est gardé en mémoire par épisode, tant que le fichier garde sa signature (date, taille) ;
le résultat l'est par titre ; le moins récemment utilisé part le premier. Une transcription absente ou
illisible n'a pas de signal, et une ligne au journal (F4).

Les mots des bandeaux lus à l'écran (titre et accès, `lire_bandeaux.bandeaux_lus`) comptent comme entendus
(PR-BANDEAUX, B5b, 30/11/2026) : l'orthographe affichée par la production prime sur ce que le modèle a entendu.
Ils se jugent à part, après le résultat gardé en mémoire, avec la même ressemblance (`_entendu`).
"""
from __future__ import annotations

import re
from collections import OrderedDict
from difflib import SequenceMatcher
from itertools import pairwise

import lire_bandeaux
from common import log, transcript_path_for

SEUIL = 0.70
_MOT = re.compile(r"[^\W_]+")
_MINUTAGE = re.compile(r"\[\d\d:\d\d:\d\d\]")
# Épisodes gardés en mémoire (le serveur de relecture reste ouvert des jours).
_MAX_EPISODES = 16
# (source, guid) -> (signature du fichier, vocabulaire, {titre: mots jamais entendus})
_EPISODES: OrderedDict[tuple[str, str], tuple[tuple[str, int, int], frozenset[str], dict[str, list[str]]]] = OrderedDict()
_ABSENTES: set[tuple[str, str]] = set()


def vocabulaire(transcription: str) -> frozenset[str]:
    """Mots de la transcription (sans minutages), et chaque paire de mots voisins recollée."""
    mots = [m.casefold() for m in _MOT.findall(_MINUTAGE.sub(" ", transcription))]
    return frozenset(mots) | {a + b for a, b in pairwise(mots)}


def _entendu(mot: str, vocab: frozenset[str]) -> bool:
    if mot in vocab:
        return True
    sm = SequenceMatcher(None)
    sm.set_seq1(mot)
    for x in vocab:
        if abs(len(x) - len(mot)) > 3:
            continue
        sm.set_seq2(x)
        # Les deux bornes sont des majorants de `ratio()` : même résultat, sans le calcul coûteux (F-a de la revue).
        if sm.real_quick_ratio() >= SEUIL and sm.quick_ratio() >= SEUIL and sm.ratio() >= SEUIL:
            return True
    return False


def mots_jamais_entendus(titre: str, vocab: frozenset[str]) -> list[str]:
    """Mots du titre (graphie du titre) qu'aucun mot du vocabulaire n'approche à `SEUIL`.

    Un mot fait de chiffres (« 1917 », « 2001 ») n'est jamais visé : une transcription écrit « mille neuf
    cent dix-sept » ou le chiffre, on ne peut pas juger.
    """
    return [m for m in _MOT.findall(titre or "")
            if len(m) >= 4 and not m.isdigit() and not _entendu(m.casefold(), vocab)]


def hors_bandeaux(source_id: str, guid: str, mots: list[str]) -> list[str]:
    """Les `mots` que ne porte aucun bandeau lu à l'écran de l'épisode (PR-BANDEAUX, B5b : un nom affiché compte
    comme entendu). Le fichier se lit à chaque appel, et seulement s'il reste un mot à juger : le résultat gardé
    en mémoire par `noms_jamais_entendus` ne doit pas survivre à un fichier de bandeaux qui change."""
    if not mots:
        return mots
    lus = lire_bandeaux.bandeaux_lus(source_id, guid)
    if not lus:
        return mots
    vocab = vocabulaire(" ".join(f"{b['titre']} {b['acces']}" for b in lus))
    return [m for m in mots if not _entendu(m.casefold(), vocab)]


def noms_jamais_entendus(source_id: str, guid: str, titre: str) -> list[str]:
    """`mots_jamais_entendus` sur la transcription de l'épisode, moins les mots des bandeaux de l'écran ; `[]` quand
    la transcription manque (ligne au journal)."""
    cle = (source_id or "", guid or "")
    chemin = transcript_path_for(*cle) if source_id and guid else None
    try:
        st = chemin.stat() if chemin else None
    except OSError:
        st = None
    if st is None:
        if cle not in _ABSENTES:
            _ABSENTES.add(cle)
            log.info("Transcription introuvable pour %s/%s : le signal « nom jamais entendu » "
                     "n'est pas évalué.", *cle)
        return []
    signature = (str(chemin), st.st_mtime_ns, st.st_size)
    en_memoire = _EPISODES.get(cle)
    if en_memoire is None or en_memoire[0] != signature:
        try:
            texte = chemin.read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            if cle not in _ABSENTES:
                _ABSENTES.add(cle)
                log.info("Transcription illisible pour %s/%s : le signal « nom jamais entendu » "
                         "n'est pas évalué (%s).", *cle, type(e).__name__)
            return []
        en_memoire = _EPISODES[cle] = (signature, vocabulaire(texte), {})
        if len(_EPISODES) > _MAX_EPISODES:
            _EPISODES.popitem(last=False)
    _ABSENTES.discard(cle)
    _EPISODES.move_to_end(cle)
    _, vocab, resultats = en_memoire
    if titre not in resultats:
        resultats[titre] = mots_jamais_entendus(titre, vocab)
    return hors_bandeaux(source_id, guid, resultats[titre])
