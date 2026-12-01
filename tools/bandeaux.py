"""bandeaux.py — les bandeaux affichés à l'écran par la production : fonctions pures.

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres qui complète très
bien l'extraction audio et que moi, ensuite, peux valider comme reco ou citation ». La production affiche en
bas de l'écran un bandeau rose : le titre d'une œuvre, puis une ligne d'accès (« DISPONIBLE SUR … », « AU
CINÉMA … »). Plan : `_shared/docs/reco-v2/plans/pr-bandeaux.md` (tranche B1) ; mesures :
`pr-extraction.journal.md`, sections « Bandeaux de S6-E11 lus à l'écran » et « Tri des images par la couleur ».

Rien ici ne touche le disque, le réseau ni un sous-processus : l'appelant passe les octets et les textes
(le téléchargement, ffmpeg et Tesseract sont dans `lire_bandeaux.py`, B2).

Décisions du plan, appliquées ici :
- D2 : le tri par le rose précède la lecture du texte (`part_rose`, `secondes_a_lire`) ; lire toutes les
  images prendrait 12 à 14 min par épisode.
- D3 : le rose, le seuil et la zone sont des constantes du module. Une maquette changée se voit par
  l'avertissement « aucun bandeau lu » (journal, relecture), pas par un réglage.
- D6 : l'appariement bandeau-carte (`apparier`) est un pour un, les titres égaux d'abord, comme le banc
  (`titres.meme_titre`, règle partagée, F2).

Le texte lu à l'écran entre dans la consigne de l'extraction : il est borné (120 signes), sans crochets,
et ne contient ni saut de ligne ni retour chariot, pour qu'une ligne « [À L'ÉCRAN] » ne puisse en faire
naître une autre. `analyser` le produit ainsi et `lire_fichier` le vérifie.
"""
from __future__ import annotations

import re
from collections import Counter
from difflib import SequenceMatcher
from typing import Any

from common import format_timestamp
from titres import meme_titre

# Le rose du cadre : rouge > 170, vert < 90, rouge - bleu > 40 (mesuré sur S6-E11, S6-E10 et S6-E07 : le tri
# garde 2,7 à 4,3 % des images et retrouve tous les bandeaux). Seuil : 20 pour mille des pixels. La mesure
# du journal portait sur la bande réduite à 128 x 15 pixels ; ici on échantillonne un pixel sur huit de la
# bande de 1024 x 116, soit 128 x 15 pixels aussi : même ordre de grandeur, pas la même mesure (le
# rééchantillonnage de ffmpeg moyenne les pixels, l'échantillonnage les saute). Un défaut de réglage se
# verrait à la mesure sur l'hôte, avant la mise en service.
ROSE_ROUGE_MIN = 170
ROSE_VERT_MAX = 90
ROSE_ECART_MIN = 40
SEUIL_ROSE = 20

# Le texte d'un bandeau (titre, accès) : au plus 120 signes (borne de ce qui entre dans la consigne).
MAX_TEXTE = 120
# Deux lectures de moins de 3 s d'écart et d'au moins 0,5 de ressemblance sont le même bandeau.
ECART_LECTURES_S = 3
RESSEMBLANCE_LECTURES = 0.5
# Un bandeau s'apparie à une carte dont le minutage est à 90 s au plus de son début.
ECART_APPARIEMENT_S = 90
# Bornes du fichier : un jour d'épisode, et un nombre de bandeaux sans commune mesure avec le réel (24 pour
# S6-E11, la plus longue des trois mesures).
MAX_SECONDES = 86_400
MAX_BANDEAUX = 1000
MAX_ESSAIS = 3

# Les lignes d'accès, même mal lues par Tesseract (« DISPONTBLE », « AUICINÉMA », « AUTHÉATRE »).
ACCES = re.compile(r"D[I1J]SPON|AU\W*\w?\W*[CG]IN[EÉ]MA|AU\W*\w?\W*TH[EÉ][AÂ]TRE|SPECTACLE|LIBRAIRIE|BIENT[OÔ]T",
                   re.IGNORECASE)
_INTERDITS = re.compile(r"[\[\]\r\n]")
_CROCHETS = re.compile(r"[\[\]]")
_MINUTAGE_LIGNE = re.compile(r"\[(\d+):(\d{2}):(\d{2})\]")
_MINUTAGE_CARTE = re.compile(r"(\d+):(\d+)(?::(\d+))?", re.ASCII)
_COUPURE_TITRE = re.compile(r"-")


# --- Le tri par le rose -------------------------------------------------------------------------
def part_rose(rgb: bytes, largeur: int, hauteur: int, pas: int = 8) -> int:
    """La part, pour mille, des pixels échantillonnés qui ont le rose du cadre.

    `rgb` : l'image en RVB, 3 octets par pixel, ligne après ligne. On mesure un pixel sur `pas` en
    largeur et en hauteur. Lève `ValueError` si la taille ou le nombre d'octets est faux : une image
    tronquée ne doit pas passer pour « pas de bandeau »."""
    if largeur <= 0 or hauteur <= 0:
        raise ValueError(f"taille d'image nulle : {largeur} x {hauteur}")
    if pas < 1:
        raise ValueError(f"pas d'échantillonnage inférieur à 1 : {pas}")
    if len(rgb) != largeur * hauteur * 3:
        raise ValueError(f"{len(rgb)} octets pour une image de {largeur} x {hauteur} (attendu "
                         f"{largeur * hauteur * 3})")
    total = rose = 0
    for y in range(0, hauteur, pas):
        ligne = rgb[y * largeur * 3:(y + 1) * largeur * 3]
        for r, g, b in zip(ligne[0::3 * pas], ligne[1::3 * pas], ligne[2::3 * pas], strict=True):
            total += 1
            rose += r > ROSE_ROUGE_MIN and g < ROSE_VERT_MAX and r - b > ROSE_ECART_MIN
    return rose * 1000 // total


def secondes_a_lire(parts: dict[int, int] | list[int], seuil: int = SEUIL_ROSE) -> set[int]:
    """Les secondes dont la part de rose atteint `seuil`, avec la seconde d'avant et celle d'après
    (le bandeau apparaît et disparaît entre deux images), bornées à l'épisode.

    `parts` : une liste (l'indice est la seconde) ou un dictionnaire seconde -> part ; une seconde absente
    vaut zéro, et la plus grande seconde connue est la dernière de l'épisode."""
    valeurs = parts if isinstance(parts, dict) else dict(enumerate(parts))
    if not valeurs:
        return set()
    derniere = max(valeurs)
    return {s for seconde, part in valeurs.items() if part >= seuil
            for s in (seconde - 1, seconde, seconde + 1) if 0 <= s <= derniere}


# --- La lecture du texte ------------------------------------------------------------------------
def _nettoyer(ligne: str) -> str:
    ligne = re.sub(r"[|\\{}\[\]€‘’“”=~_]+", " ", ligne)
    mots = [m for m in ligne.split() if sum(c.isalnum() for c in m) >= max(1, len(m) // 2)]
    # Les bords de la bande donnent des bribes : on garde la plus longue suite de mots en capitales ou chiffres.
    suites: list[list[str]] = []
    courante: list[str] = []
    for m in mots:
        if m.upper() == m and any(c.isalpha() or c.isdigit() for c in m):
            courante.append(m)
        else:
            suites.append(courante)
            courante = []
    suites.append(courante)
    titre = " ".join(max(suites, key=lambda s: sum(len(m) for m in s)))
    return titre[:MAX_TEXTE].strip(" -.,;:")


def _acces_propre(texte: str) -> str:
    return " ".join(_CROCHETS.sub(" ", texte).split())[:MAX_TEXTE].rstrip()


def analyser(texte: str) -> tuple[str, str] | None:
    """Le (titre, accès) d'une lecture de Tesseract, ou `None` s'il n'y a pas de bandeau.

    On repère la ligne d'accès, même mal lue, et le titre est la ligne au-dessus, même courte (THE MOTH,
    TASK), ou le début de la ligne d'accès (« KARMA AU CINÉMA… »). Un titre de moins de 3 lettres écarte
    la lecture. Titre et accès sortent bornés à 120 signes et sans crochets."""
    lignes = [ligne for ligne in texte.splitlines() if ligne.strip()]
    for i, ligne in enumerate(lignes):
        trouvee = ACCES.search(ligne)
        if not trouvee:
            continue
        titre = _nettoyer(lignes[i - 1]) if i else ""
        acces = ligne.strip()
        if not titre:  # titre et accès sur une même ligne
            titre = _nettoyer(ligne[:trouvee.start()])
            acces = ligne[trouvee.start():]
        if sum(c.isalpha() for c in titre) >= 3:
            return titre, _acces_propre(acces)
    return None


def _retenue(lectures: list[tuple[str, str]]) -> tuple[str, str]:
    """La lecture la plus fréquente, sinon la plus longue (d'un même bandeau, Tesseract lit souvent deux
    fois « TASK » ou « THE MOTH » et une fois un titre allongé de bruit)."""
    frequences = Counter(titre for titre, _ in lectures)
    titre = max(frequences, key=lambda t: (frequences[t], len(t)))
    return titre, next(acces for t, acces in lectures if t == titre)


def regrouper(lectures: dict[int, str]) -> list[dict]:
    """Les bandeaux d'un épisode, à partir des textes lus seconde par seconde.

    Deux lectures voisines (3 s au plus, ressemblance d'au moins 0,5 avec le titre retenu jusque-là) n'en
    font qu'un. Sortie triée : `[{"debut": s, "fin": s, "titre": …, "acces": …}]`, en secondes entières."""
    groupes: list[dict[str, Any]] = []
    for seconde in sorted(lectures):
        lu = analyser(lectures[seconde])
        if lu is None:
            continue
        courant = groupes[-1] if groupes else None
        if (courant and seconde - courant["fin"] <= ECART_LECTURES_S
                and SequenceMatcher(None, _retenue(courant["lectures"])[0], lu[0]).ratio()
                >= RESSEMBLANCE_LECTURES):
            courant["fin"] = seconde
            courant["lectures"].append(lu)
        else:
            groupes.append({"debut": seconde, "fin": seconde, "lectures": [lu]})
    resultat = []
    for groupe in groupes:
        titre, acces = _retenue(groupe["lectures"])
        resultat.append({"debut": groupe["debut"], "fin": groupe["fin"], "titre": titre, "acces": acces})
    return resultat


# --- Le fichier ---------------------------------------------------------------------------------
def _entier(valeur: Any, minimum: int, maximum: int) -> bool:
    return type(valeur) is int and minimum <= valeur <= maximum


def _texte(valeur: Any) -> bool:
    return isinstance(valeur, str) and 0 < len(valeur) <= MAX_TEXTE and not _INTERDITS.search(valeur)


def _bandeau_valide(bandeau: Any) -> bool:
    return (isinstance(bandeau, dict) and _entier(bandeau.get("debut"), 0, MAX_SECONDES)
            and _entier(bandeau.get("fin"), 0, MAX_SECONDES) and bandeau["debut"] <= bandeau["fin"]
            and _texte(bandeau.get("titre")) and _texte(bandeau.get("acces")))


def lire_fichier(donnees: Any) -> dict | None:
    """Contrôle la forme d'un fichier de bandeaux (plan, point 2) et le rend tel quel, ou `None`.

    Trois formes : `{"v": 1, "etat": "lu", "bandeaux": [{debut, fin, titre, acces}]}`,
    `{"v": 1, "etat": "sans", "raison": …}` et `{"v": 1, "etat": "a-reprendre", "essais": n, "raison": …}`.
    `None` veut dire « hors forme » : l'appelant le dit au journal avec le fichier et la raison (F4). L'étape
    `lire-bandeaux` le relit comme un fichier absent et l'extraction l'attend (F-5) ; les lecteurs (relecture, banc)
    le lisent comme sans bandeaux ; un défaut muet laisserait croire qu'il n'y a pas de bandeau."""
    if not isinstance(donnees, dict) or type(donnees.get("v")) is not int or donnees["v"] != 1:
        return None
    etat = donnees.get("etat")
    if etat == "lu":
        liste = donnees.get("bandeaux")
        bon = (isinstance(liste, list) and len(liste) <= MAX_BANDEAUX
               and all(_bandeau_valide(b) for b in liste))
    elif etat == "sans":
        bon = _raison(donnees)
    elif etat == "a-reprendre":
        bon = _entier(donnees.get("essais"), 1, MAX_ESSAIS) and _raison(donnees)
    else:
        bon = False
    return donnees if bon else None


def _raison(donnees: dict) -> bool:
    raison = donnees.get("raison")
    return isinstance(raison, str) and bool(raison)


# --- Les lignes de la transcription -------------------------------------------------------------
def lignes_ecran(bandeaux: list[dict]) -> list[tuple[int, str]]:
    """Les lignes `[HH:MM:SS] [À L'ÉCRAN] <titre> — <accès>` des bandeaux, avec leur seconde, triées par
    seconde (à seconde égale, dans l'ordre reçu)."""
    return [(b["debut"], f"[{format_timestamp(b['debut'])}] [À L'ÉCRAN] {b['titre']} — {b['acces']}")
            for b in sorted(bandeaux, key=lambda b: b["debut"])]


def transcription_avec_bandeaux(transcription: str, bandeaux: list[dict]) -> str:
    """La transcription avec les lignes des bandeaux, chacune avant la première ligne `[HH:MM:SS] …` dont
    le minutage est strictement plus grand (donc après une ligne de même seconde), ou à la fin. Sans
    bandeau, la même chaîne. Les fins de ligne de la transcription (LF ou CRLF) sont gardées ; une ligne
    sans minutage ne déplace rien."""
    if not bandeaux:
        return transcription
    fin_de_ligne = "\r\n" if "\r\n" in transcription else "\n"
    en_attente = lignes_ecran(bandeaux)[::-1]  # la plus proche à la fin : `pop()`
    sortie: list[str] = []
    for ligne in transcription.splitlines(keepends=True):
        minutage = _MINUTAGE_LIGNE.match(ligne)
        if minutage:
            h, m, s = (int(g) for g in minutage.groups())
            while en_attente and en_attente[-1][0] < h * 3600 + m * 60 + s:
                sortie.append(en_attente.pop()[1] + fin_de_ligne)
        sortie.append(ligne)
    if en_attente:
        if sortie and not sortie[-1].endswith(("\n", "\r")):
            sortie[-1] += fin_de_ligne
        sortie.extend(ligne + fin_de_ligne for _, ligne in reversed(en_attente))
    return "".join(sortie)


# --- L'appariement bandeau-carte ----------------------------------------------------------------
def _secondes_carte(minutage: Any) -> int | None:
    trouve = _MINUTAGE_CARTE.fullmatch(minutage.strip()) if isinstance(minutage, str) else None
    if not trouve:
        return None
    a, b, c = trouve.groups()
    return int(a) * 3600 + int(b) * 60 + int(c) if c is not None else int(a) * 60 + int(b)


def noms_carte(carte: dict) -> list[str]:
    titre, createur = carte.get("title") or "", carte.get("creator") or ""
    return [titre, f"{createur} - {titre}"] if titre and createur else [titre]


def _noms_bandeau(titre: str) -> list[str]:
    """Le titre entier, puis ses moitiés quand il s'écrit « créateur - titre » (« THOMAS VDB- FIASCORAMA » :
    la carte validée s'appelle « Fiascorama » ou « Pierre Hillairet » seul, que ni le titre entier ni
    `meme_titre` ne rapprochent).

    raccourci : on coupe à chaque tiret, même celui d'un titre (« SPIDER-MAN » donne aussi « SPIDER » et
    « MAN »), dans le seul second tour et à 90 s au plus ; passer à mieux si une fausse paire se voit."""
    moities = [m for m in _COUPURE_TITRE.split(titre) if m.strip()]
    return [titre, *moities] if len(moities) > 1 else [titre]


def _passe(bandeaux: list[dict], minutages: list[int | None], libres_b: set[int], libres_c: set[int],
           egaux: bool, cartes: list[dict]) -> dict[int, int]:
    """Les paires qui se ressemblent à 90 s au plus, prises une à une en commençant par la plus proche en
    temps (à égalité : le plus petit rang de bandeau, puis de carte)."""
    paires = []
    for i in libres_b:
        noms_b = [bandeaux[i]["titre"]] if egaux else _noms_bandeau(bandeaux[i]["titre"])
        for j in libres_c:
            ecart = None if minutages[j] is None else abs(minutages[j] - bandeaux[i]["debut"])
            if ecart is not None and ecart <= ECART_APPARIEMENT_S and any(
                    meme_titre(nb, nc, exact=egaux) for nb in noms_b for nc in noms_carte(cartes[j])):
                paires.append((ecart, i, j))
    prises: dict[int, int] = {}
    for _, i, j in sorted(paires):
        if i not in prises and j not in prises.values():
            prises[i] = j
    return prises


def apparier(bandeaux: list[dict], cartes: list[dict]) -> dict[int, int]:
    """Le rang du bandeau -> le rang de la carte, un pour un (D6).

    D'abord les titres égaux une fois normalisés (`meme_titre(…, exact=True)`), puis, sur le reste, les
    titres proches (`meme_titre`) ; chaque fois le plus proche en temps d'abord, à 90 s au plus du début du
    bandeau. Un bandeau se compare au titre de la carte et à « créateur - titre » ; au second tour, aussi à
    chaque moitié de son propre « créateur - titre » (écart au plan, voulu par son cas « Pierre Hillairet »
    contre « Pierre Hillairet - Jour de pluie »).

    Une carte sans minutage lisible (clé `timestamp` absente ou hors « H:MM:SS » ou « MM:SS ») ne s'apparie
    pas du tout, même à un titre égal : « Karma » a deux bandeaux dans S6-E11 (0:00:41 et 1:23:23), et sans
    le temps rien ne départage. Le plus sûr est de ne rien lier ; l'appelant garde le bandeau dans sa liste."""
    minutages = [_secondes_carte(c.get("timestamp")) for c in cartes]
    libres_b, libres_c = set(range(len(bandeaux))), set(range(len(cartes)))
    apparies: dict[int, int] = {}
    for egaux in (True, False):
        prises = _passe(bandeaux, minutages, libres_b, libres_c, egaux, cartes)
        apparies |= prises
        libres_b -= prises.keys()
        libres_c -= set(prises.values())
    return apparies
