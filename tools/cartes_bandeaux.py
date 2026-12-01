"""cartes_bandeaux.py — la règle qui range chaque bandeau de l'écran face aux cartes de l'audio.

Décisions d'Étienne du 1/12/2026 :
- 14 h 38 : le bandeau complète l'audio « au lieu d'être en séquentielle, elles sont en parallèle et se
  complètent » : l'extraction ne reçoit plus les bandeaux, et ce module range chacun d'eux après coup ;
- 14 h 47 : comparer la **plage** où le bandeau est affiché à la **plage** de la phrase de la carte, « voir
  s'ils se superposent ou s'ils sont très proches ».

Ce module n'écrit rien : il lit des listes, rend un classement, et ne modifie jamais une carte de l'audio.
Seule `lire_lignes` lit un fichier (la transcription).

Le sort d'un bandeau :
- `fondu` : il est la carte, à 30 s au plus de la plage de sa phrase ET ressemblant (jamais le temps seul) ;
- `rappel` : l'œuvre d'une carte est montrée de nouveau, à toute distance ;
- `bruit` : un résidu de lecture, sans carte, mais visible dans la liste de la relecture ;
- `libre` : une œuvre sans carte ; les bandeaux libres d'une même œuvre forment un groupe, et chaque groupe
  est une carte proposée.

Pourquoi jamais le temps seul : « LES FILS DE L'HOMME » (940-942) recouvre la phrase de « Birdman » ; avec
la seule fenêtre de −5 à +15 s, « VS À (TT M » se fondait aussi avec PDC, et « RT DARKMATIER » avec « S'inscrire
sur les listes électorales ».

La plage d'une carte : la ligne de son minutage (déjà calé sur la citation), les lignes de sa citation
(8 au plus, jusqu'à ses trois derniers mots), et les lignes où son titre est dit mot pour mot à 60 s au plus.
L'écart est 0 si deux plages se recouvrent ou se touchent, sinon la distance qui les sépare.

Les passes sont globales et jouent dans cet ordre, sur toutes les cartes (écartées ou faites d'un bandeau
comprises) : fusion par titre égal, fusion par ressemblance, rappels, bruit, groupes. Le plus petit écart
passe d'abord, un bandeau pour une carte ; à égalité, le plus petit rang de bandeau, puis de carte.

Réutilise, sans les copier : `titres.meme_titre`, `bandeaux.noms_carte` et `bandeaux._noms_bandeau` (copies
de la V2, gardées par empreinte : elles ne changent pas ici), `caler_citations.mots`, `secondes`.
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher
from pathlib import Path
from typing import NamedTuple

from bandeaux import _noms_bandeau, noms_carte
from caler_citations import Ligne, lire_transcription, mots, secondes
from common import normalize_text
from titres import meme_titre

BORNE_S = 30          # écart au-delà duquel un bandeau ne se fond plus dans une carte
FENETRE_TITRE_S = 60  # les lignes où le titre est dit comptent à 60 s au plus du minutage
LIGNES_CITATION = 8   # lignes de transcription que peut couvrir une citation
MORCEAU_MIN = 5       # lettres du morceau commun, et de chacun des deux textes
FIN_DERNIERE_LIGNE_S = 3  # durée prêtée à la dernière ligne de la transcription

Plage = tuple[int, int]


class Sort(NamedTuple):
    sort: str            # fondu | rappel | bruit | libre
    carte: int | None    # rang de la carte (fondu, rappel)
    ecart: int | None    # secondes (fondu)
    raison: str          # egal | meme_titre | morceau N | sans mot de 4 lettres | résidu | ""
    plage: str           # comment la plage de la carte a été trouvée (fondu), pour la mesure


class Classement(NamedTuple):
    sorts: list[Sort]            # un par bandeau, dans l'ordre reçu
    groupes: list[list[int]]     # les bandeaux libres, par œuvre, dans l'ordre du temps

    def libres(self) -> list[int]:
        """Les rangs de la liste « sans carte » de la relecture : le bruit et les libres."""
        return [i for i, s in enumerate(self.sorts) if s.sort in ("bruit", "libre")]

    def rappels(self) -> dict[int, int]:
        return {i: s.carte for i, s in enumerate(self.sorts) if s.sort == "rappel"}

    def fusions(self) -> dict[int, tuple[int, bool]]:
        """Bandeau -> (carte, titre différent) : le second champ allume le signal « Écran »."""
        return {i: (s.carte, s.raison != "egal") for i, s in enumerate(self.sorts) if s.sort == "fondu"}

    def a_creer(self) -> list[list[int]]:
        """Les cartes proposées : un groupe chacune, avec le titre et le minutage de son premier bandeau."""
        return self.groupes


def lire_lignes(chemin: Path, *, strict: bool = False) -> list[Ligne]:
    """Les lignes de la transcription, ou aucune si elle manque : les plages se réduisent alors à
    l'instant du minutage (`Sort.plage == "instant"`, que l'appelant peut dire au journal). Une transcription qui
    existe mais ne se lit pas rend aussi aucune ligne (l'affichage de la relecture), ou, avec `strict`, lève
    `OSError` : la réécoute ne dit jamais « sans transcription » d'un fichier qu'elle n'a pas pu lire."""
    try:
        return lire_transcription(chemin)
    except FileNotFoundError:
        return []
    except OSError as exc:
        if strict:
            raise OSError(f"transcription illisible ({exc})") from exc
        return []


# ===== la plage d'une carte ====================================================
def _contient(seq: list[str], sous: list[str]) -> bool:
    n = len(sous)
    return n > 0 and any(seq[k:k + n] == sous for k in range(len(seq) - n + 1))


def plage_carte(carte: dict, lignes: list[Ligne]) -> tuple[Plage | None, str]:
    """La plage de la phrase de la carte, et comment elle a été trouvée (`illisible`, `instant`,
    `ligne`, `citation`, avec `+titre` quand le titre dit élargit la plage ; `instant` aussi quand le minutage tombe
    après la dernière ligne de la transcription). `None` si le minutage est
    illisible : la carte ne se fond alors avec rien."""
    t = secondes(carte.get("timestamp"))
    if t is None:
        return None, "illisible"
    if not lignes or t >= lignes[-1][0] + FIN_DERNIERE_LIGNE_S:  # sans transcription, ou minutée après sa dernière ligne
        return (t, t), "instant"
    i = max((k for k, (d, _) in enumerate(lignes) if d <= t), default=0)
    pris, quoi = {i}, "ligne"
    queue = mots(carte.get("quote"))[-3:]
    for j in range(i, min(len(lignes), i + LIGNES_CITATION)):
        if _contient([m for _, ms in lignes[i:j + 1] for m in ms], queue):
            pris |= set(range(i, j + 1))
            quoi = "citation"
            break
    titre, avec_titre = mots(carte.get("title")), False
    for k, (d, ms) in enumerate(lignes):
        if abs(d - t) > FENETRE_TITRE_S:
            continue
        suite = lignes[k + 1][1] if k + 1 < len(lignes) else []
        if _contient(ms, titre):
            pris.add(k)
            avec_titre = True
        elif _contient(ms + suite, titre) and not _contient(suite, titre):
            pris |= {k, k + 1}
            avec_titre = True
    a, b = min(pris), max(pris)
    fin = lignes[b + 1][0] if b + 1 < len(lignes) else lignes[b][0] + FIN_DERNIERE_LIGNE_S
    return (lignes[a][0], fin), quoi + ("+titre" if avec_titre else "")


def ecart(bandeau: dict, plage: Plage) -> int:
    return max(0, bandeau["debut"] - plage[1], plage[0] - bandeau["fin"])


# ===== la ressemblance =========================================================
def _morceau(a: str, b: str) -> int:
    """Longueur du plus long morceau commun aux deux textes collés (sans espaces), 0 sous 5 lettres."""
    a, b = (normalize_text(x).replace(" ", "") for x in (a, b))
    n = SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b)).size
    return n if n >= MORCEAU_MIN else 0


def _ressemble(titre_bandeau: str, noms: list[str], titre_carte: str) -> str:
    """`meme_titre` entre le bandeau entier et l'un des noms de la carte (titre, « créateur - titre »), ou entre une
    moitié du bandeau et le seul **titre** de la carte : la moitié « créateur » du bandeau ne rapproche jamais d'une
    œuvre du même créateur (« BONG JOON-HO - MEMORIES OF MURDER » face à « Parasite »). Sinon le morceau commun avec
    le titre de la carte ; `""` si rien ne ressemble."""
    entier, *moities = _noms_bandeau(titre_bandeau)
    if any(meme_titre(entier, nc) for nc in noms) or any(meme_titre(m, titre_carte) for m in moities):
        return "meme_titre"
    n = _morceau(titre_bandeau, titre_carte)
    return f"morceau {n}" if n else ""


def _egal(bandeau: dict, carte: dict) -> str:
    return "egal" if any(meme_titre(bandeau["titre"], nc, exact=True) for nc in noms_carte(carte)) else ""


def _fusions(bandeaux, cartes, plages, sorts, libres_b, libres_c, exacte: bool) -> None:
    paires = []
    for i in libres_b:
        for j in libres_c:
            if plages[j][0] is None:
                continue
            e = ecart(bandeaux[i], plages[j][0])
            titre = cartes[j].get("title") or ""
            raison = _egal(bandeaux[i], cartes[j]) if exacte else _ressemble(
                bandeaux[i]["titre"], noms_carte(cartes[j]), titre)
            if e <= BORNE_S and raison:
                paires.append((e, i, j, raison))
    for e, i, j, raison in sorted(paires):
        if i in libres_b and j in libres_c:
            sorts[i] = Sort("fondu", j, e, raison, plages[j][1])
            libres_b.discard(i)
            libres_c.discard(j)


def _morceau_mots(a: str, b: str) -> int:
    """Lettres du plus long morceau commun aux deux textes en mots entiers (un mot coupé ne compte pas), 0 sous 5."""
    mots_a, mots_b = normalize_text(a).split(), normalize_text(b).split()
    m = SequenceMatcher(None, mots_a, mots_b, autojunk=False).find_longest_match(0, len(mots_a), 0, len(mots_b))
    n = sum(len(w) for w in mots_a[m.a:m.a + m.size])
    return n if n >= MORCEAU_MIN else 0


def _lettres(texte: str) -> int:
    return len(normalize_text(texte).replace(" ", ""))


def ressemblance_stricte(titre_bandeau: str, titre_reco: str) -> str:
    """La ressemblance des rappels, de la couverture et de la réécoute : `meme_titre` entre une moitié du bandeau et
    le titre de la reco, sinon un morceau commun de 5 lettres au moins, en mots entiers, qui couvre 80 % des lettres
    du plus court des deux titres ; `""` si rien ne ressemble (« Le Sommet des dieux » ne ressemble pas à
    « RUMOURS, NUIT BLANCHE AU SOMMET » : « sommet » couvre 6 lettres sur 16 ; « Les Fils de l'homme » ne ressemble
    pas à « Le Fils de Saul »)."""
    if any(meme_titre(nb, titre_reco) for nb in _noms_bandeau(titre_bandeau)):
        return "meme_titre"
    n = _morceau_mots(titre_bandeau, titre_reco)
    return f"morceau {n}" if n and n * 5 >= min(_lettres(titre_bandeau), _lettres(titre_reco)) * 4 else ""


_PARTIES_TITRE = re.compile(r"[,:;()]|\s[-–—]\s")  # « RUMOURS, NUIT BLANCHE AU SOMMET » se dit aussi « Rumours »


def cite(citation: str, titre: str) -> bool:
    """La citation nomme l'œuvre : une suite de ses mots ressemble (`meme_titre`) au titre ou à l'une de ses parties
    (le titre coupé aux virgules, deux-points, parenthèses et tirets entourés d'espaces), ou un morceau commun en
    mots entiers de 5 lettres au moins couvre 80 % des lettres du titre (revue du tour 1, T1-2 : « On est loin du
    président de Rumors. » nomme « Rumours, nuit blanche au sommet » ; « Il y en a qui sont dispo sur YouTube. »
    ne nomme pas « THOMAS WIESEL »)."""
    dits = normalize_text(citation).split()
    for partie in (titre, *_PARTIES_TITRE.split(titre)):
        if _lettres(partie) < 4:
            continue
        for k in range(1, len(normalize_text(partie).split()) + 2):
            if any(meme_titre(" ".join(dits[i:i + k]), partie) for i in range(len(dits) - k + 1)):
                return True
    n = _morceau_mots(citation, titre)
    return bool(n) and n * 5 >= _lettres(titre) * 4


def rappel(titre_bandeau: str, cartes: list[dict]) -> tuple[int, str] | None:
    """La première carte dont le **titre** (jamais le créateur) ressemble au bandeau (`ressemblance_stricte`), à toute
    distance. La réécoute s'en sert aussi pour savoir si le titre d'une reco est déjà celui d'une carte."""
    for j, c in enumerate(cartes):
        if raison := ressemblance_stricte(titre_bandeau, c.get("title") or ""):
            return j, raison
    return None


def _mot_de_4(titre: str) -> bool:
    return any(len(m) >= 4 and m.isalpha() for m in normalize_text(titre).split())


# ===== le classement ===========================================================
def classer(bandeaux: list[dict], cartes: list[dict], lignes: list[Ligne]) -> Classement:
    """Le sort de chaque bandeau d'un fichier `lu`, face à toutes les cartes de l'épisode (rang pour rang)."""
    plages = [plage_carte(c, lignes) for c in cartes]
    sorts: dict[int, Sort] = {}
    libres_b, libres_c = set(range(len(bandeaux))), set(range(len(cartes)))
    for exacte in (True, False):
        _fusions(bandeaux, cartes, plages, sorts, libres_b, libres_c, exacte)
    for i in sorted(libres_b):
        b = bandeaux[i]
        trouve = rappel(b["titre"], cartes)
        residu = b["debut"] == b["fin"] and any(
            k != i and o["fin"] + 1 == b["debut"] for k, o in enumerate(bandeaux))
        if trouve:
            sorts[i] = Sort("rappel", trouve[0], None, trouve[1], "")
        elif not _mot_de_4(b["titre"]):
            sorts[i] = Sort("bruit", None, None, "sans mot de 4 lettres", "")
        elif residu:
            sorts[i] = Sort("bruit", None, None, "résidu", "")
        else:
            sorts[i] = Sort("libre", None, None, "", "")
    groupes: list[list[int]] = []
    for i in sorted((k for k, s in sorts.items() if s.sort == "libre"), key=lambda k: (bandeaux[k]["debut"], k)):
        for g in groupes:
            if meme_titre(bandeaux[g[0]]["titre"], bandeaux[i]["titre"]):
                g.append(i)
                break
        else:
            groupes.append([i])
    return Classement([sorts[i] for i in range(len(bandeaux))], groupes)
