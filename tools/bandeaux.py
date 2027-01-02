"""bandeaux.py — les bandeaux affichés à l'écran par la production : fonctions pures.

Demande d'Étienne du 30/11/2026 : « les bandeaux est un excellent détecteur des oeuvres qui complète très
bien l'extraction audio et que moi, ensuite, peux valider comme reco ou citation ». La production affiche en
bas de l'écran un bandeau rose : le titre d'une œuvre, puis une ligne d'accès (« DISPONIBLE SUR … », « AU
CINÉMA … »). Copie de la V1 : code identique, gardé par `tests/test_copies_v1.py` (seuls les commentaires
et les docstrings peuvent différer).

Rien ici ne touche le disque, le réseau ni un sous-processus : l'appelant passe les octets et les textes
(le téléchargement, ffmpeg et Tesseract sont dans `lire_bandeaux.py`, B2).

Décisions de conception, appliquées ici :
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
from personnes_bandeaux import a_verifier, adresse_gardee, compte_garde
from titres import meme_titre

# Le rose du cadre : rouge > 170, vert < 90, rouge - bleu > 40 (mesuré sur S6-E11, S6-E10 et S6-E07 : le tri
# garde 2,7 à 4,3 % des images et retrouve tous les bandeaux). Seuil : 20 pour mille des pixels. La mesure
# de référence portait sur la bande réduite à 128 x 15 pixels ; ici on échantillonne un pixel sur huit de la
# bande de 1024 x 116, soit 128 x 15 pixels aussi : même ordre de grandeur, pas la même mesure (le
# rééchantillonnage de ffmpeg moyenne les pixels, l'échantillonnage les saute). Un défaut de réglage se
# verrait à la mesure sur l'hôte, avant la mise en service.
ROSE_ROUGE_MIN = 170
ROSE_VERT_MAX = 90
ROSE_ECART_MIN = 40
SEUIL_ROSE = 20

# Le texte d'un bandeau (titre, accès) : au plus 120 signes (borne de ce qui entre dans la consigne).
MAX_TEXTE = 120
# Deux lectures à 3 s d'écart au plus et d'au moins 0,5 de ressemblance sont le même bandeau (accès : `_meme_ligne`).
ECART_LECTURES_S = 3
RESSEMBLANCE_LECTURES, RESSEMBLANCE_ACCES = 0.5, 0.7
# Un bandeau s'apparie à une carte dont le minutage est à 90 s au plus de son début.
ECART_APPARIEMENT_S = 90
# Bornes du fichier : un jour d'épisode, et un nombre de bandeaux sans commune mesure avec le réel (24 pour
# S6-E11, la plus longue des trois mesures).
MAX_SECONDES = 86_400
MAX_BANDEAUX = 1000
MAX_ESSAIS = 3

def _flou(lettres: tuple[str, ...]) -> str:
    """Le mot, une lettre quelconque à chaque place tour à tour (Tesseract en lit souvent une fausse)."""
    return "|".join("".join(r"\w" if i == j else lettre for j, lettre in enumerate(lettres))
                    for i in range(len(lettres)))


# Les lignes d'accès, même mal lues par Tesseract (« DISPONTBLE », « AUICINÉMA », « AUTHÉATRE »).
# Mesure du 1/12/2026 sur deux épisodes neufs, S6-E08 et S6-E09 : deux bandeaux d'œuvre dont le titre était
# bien lu étaient rejetés par leur seule ligne d'accès. « AU THÉÂTRE LA PÉPINIÈRE » était lu « AU THEAIRE LA
# PEPINIERE » (le T devient un I) : « THÉÂTRE » admet donc une lettre mal lue, à n'importe quelle place. Et
# « LE12 NOVEMBRE 2027 & EN TOURNÉE » n'avait aucun des mots connus : une date (mois, année) suivie de « EN
# TOURNÉE » est un accès. Le mois fait au moins 3 lettres, sans chiffre ; les espaces sont facultatifs, car
# Tesseract en perd souvent.
# Mesure du 4/12/2026 sur S6-E12 : « DISPUNIBLE SUK LA CHAINE YOUIUBE DE RIL » et « SPECIACLE DISPUNIBLE SUR
# PARIS », deux bandeaux d'œuvre au titre bien lu, étaient écartés de même : « DISPONIBLE » et « SPECTACLE »
# admettent aussi une lettre mal lue (le préfixe « DISPON » reste reconnu tel quel). Leur forme approchée commence un
# mot : sinon « RESPECTABLE », dans un titre, contient « SPECTABLE » et passe pour un accès. « SPECTACLE » exact reste
# reconnu partout, même avec un glyphe parasite collé devant (« ISPECTACLE »).
_THEATRE = ("T", "H", "[EÉ]", "[AÂ]", "T", "R", "E")
_THEATRE_FLOU = _flou(_THEATRE)
_DISPONIBLE_FLOU = r"\b(?:" + _flou(tuple("DISPONIBLE")) + ")"
_SPECTACLE_FLOU = r"SPECTACLE|\b(?:" + _flou(tuple("SPECTACLE")) + ")"
ACCES = re.compile(r"D[I1J]SPON|" + _DISPONIBLE_FLOU + r"|AU\W*\w?\W*[CG]IN[EÉ]MA|AU\W*\w?\W*(?:" + _THEATRE_FLOU
                   + r")|" + _SPECTACLE_FLOU + r"|LIBRAIRIE|BIENT[OÔ]T|[^\W\d_]{3,}\W*20\d\d\W*EN\W*TOURN[EÉ]E",
                   re.IGNORECASE)
# Un bandeau de code promotionnel a les mêmes cadres qu'un bandeau d'œuvre (« PRO RE VALABLE DANS LA LIMITE DES
# CODES DISPONIBLES » : « DISPONIBLE » suffit à ACCES) : ces mots de sa ligne d'accès l'écartent. « CODE » est
# cherché en mot entier, pour que « DÉCODEUR » passe. Décision du 1/12/2026 : l'annonceur dont le titre est un code
# n'est pas l'autopromotion de l'émission (un titre égal à celui de la source), qui est une autre règle.
# Ses mots longs se lisent aussi avec une lettre fausse (« VALAB1E »), comme « THÉÂTRE » ci-dessus ; en mot entier
# pour cette variante, sans quoi « PRODUCTION » passerait pour « RÉDUCTION » (la lettre libre du R).
_MOTS_PROMO = (("V", "A", "L", "A", "B", "L", "E"), ("P", "R", "O", "F", "I", "T", "E", "Z"),
               ("R", "[EÉ]", "D", "U", "C", "T", "I", "O", "N"))
PROMO = re.compile(r"VALABLE|PROFITEZ|R[EÉ]DUCTION|\bCODES?\b|\b(?:" + "|".join(map(_flou, _MOTS_PROMO)) + r")\b",
                   re.IGNORECASE)
# Les signes qui lient deux mots d'un titre (« BIGFLO & OLI - DOMMAGE ») : gardés entre deux mots, retirés en bout.
_LIENS = frozenset("-–&+")
# Accès inconnus (`acces_inconnus`) : au plus 5 vont au journal, de 60 signes chacun.
MAX_ACCES_INCONNUS = 5
MAX_ACCES_JOURNAL = 60
# Accès inconnus du fichier (`lignes_inconnues`), que la relecture montre : au plus 20, le total à part.
MAX_INCONNUS_FICHIER = 20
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
    mots = [m for m in ligne.split() if m in _LIENS or sum(c.isalnum() for c in m) >= max(1, len(m) // 2)]
    # Les bords de la bande donnent des bribes : on garde la plus longue suite de mots en capitales ou chiffres.
    suites: list[list[str]] = []
    courante: list[str] = []
    for m in mots:
        if (m in _LIENS and courante) or (m.upper() == m and any(c.isalpha() or c.isdigit() for c in m)):
            courante.append(m)  # un lien ne commence jamais une suite ; en bout, le strip final le retire
        else:
            suites.append(courante)
            courante = []
    suites.append(courante)
    titre = " ".join(max(suites, key=lambda s: sum(len(m) for m in s)))
    titre = titre[:MAX_TEXTE].lstrip(" -–&+.,;:").rstrip(" -–&.,;:")  # « + » en bout : collé au mot (« APPLE TV+ »), il reste
    return titre[:-2].rstrip(" -–&.,;:") if titre.endswith(" +") else titre


def _acces_propre(texte: str) -> str:
    return " ".join(_CROCHETS.sub(" ", texte).split())[:MAX_TEXTE].rstrip()


def _titre_et_acces(texte: str) -> tuple[str, str]:
    """Les lignes 1 et 2 d'une lecture par cadres : le titre brut et la ligne d'accès brute (vide si absente)."""
    lignes = texte.split("\n")
    return lignes[0], lignes[1] if len(lignes) > 1 else ""


def _analyser_cadres(texte: str, personnes: list[str] | None = None) -> tuple[str, str] | None:
    titre_brut, acces = _titre_et_acces(texte)
    if PROMO.search(acces):
        return None
    titre = _nettoyer(titre_brut)
    if sum(c.isalpha() for c in titre) < 3:
        return None
    if (ACCES.search(acces) or adresse_gardee(acces, titre, personnes)
            or compte_garde(titre_brut, acces, titre, personnes)):
        return titre, _acces_propre(acces)
    return None


def analyser(texte: str, *, par_cadres: bool = False, personnes: list[str] | None = None) -> tuple[str, str] | None:
    """Le (titre, accès) d'une lecture de Tesseract, ou `None` s'il n'y a pas de bandeau.

    On repère la ligne d'accès, même mal lue, et le titre est la ligne au-dessus, même courte (THE MOTH,
    TASK), ou le début de la ligne d'accès (« KARMA AU CINÉMA… »). Un titre de moins de 3 lettres écarte
    la lecture. Titre et accès sortent bornés à 120 signes et sans crochets.

    `par_cadres` : la lecture vient des cadres du bandeau, la ligne 1 est le titre entier et la ligne 2 l'accès
    (1/12/2026). Seule la ligne 2 est cherchée pour l'accès, et un code promotionnel dans cette ligne écarte la
    lecture : un titre « MOLIÈRE SPECTACLE » n'est plus coupé en deux. Sans `par_cadres`, la lecture est celle de
    l'ancienne méthode : le texte de toute la bande, à plusieurs lignes.

    `personnes` (par cadres seulement) : les animateurs et les invités de l'épisode ; un compte « @ » qui n'est
    pas le leur tient lieu d'accès. Une adresse web aussi (BANDEAUX A, 28/12/2026)."""
    if par_cadres:
        return _analyser_cadres(texte, personnes)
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


def _meme_bandeau(un: str, autre: str, seuil: float = RESSEMBLANCE_LECTURES) -> bool:
    return SequenceMatcher(None, un, autre).ratio() >= seuil


def _meme_ligne(une: tuple[str, str], autre: tuple[str, str]) -> bool:
    """Une même ligne lue deux fois : titre et accès. « MARIE DUPONT » n'est pas « MARIE-ANTOINETTE » (28/12/2026)."""
    return _meme_bandeau(une[0], autre[0]) and _meme_bandeau(une[1], autre[1], RESSEMBLANCE_ACCES)


def _suites(lus: dict[int, tuple[str, str]]) -> list[dict[str, Any]]:
    """Les lectures (titre, accès) d'un même bandeau, réunies : 3 s d'écart au plus et un titre ressemblant au
    titre retenu jusque-là. Sortie triée : `{"debut", "fin", "lectures": {seconde: (titre, accès)}}`."""
    suites: list[dict[str, Any]] = []
    for seconde, lu in sorted(lus.items()):
        courant = suites[-1] if suites else None
        if (courant and seconde - courant["fin"] <= ECART_LECTURES_S
                and _meme_bandeau(_retenue([*courant["lectures"].values()])[0], lu[0])):
            courant["fin"] = seconde
            courant["lectures"][seconde] = lu
        else:
            suites.append({"debut": seconde, "fin": seconde, "lectures": {seconde: lu}})
    return suites


def _ecartees(lectures: dict[int, str], personnes: list[str] | None) -> dict[int, tuple[str, str]]:
    """Les secondes lues par cadres écartées pour la seule ressemblance à une personne : seconde -> (titre, accès)."""
    return {s: sans for s, texte in lectures.items() if personnes and _analyser_cadres(texte, personnes) is None
            and (sans := _analyser_cadres(texte, [])) is not None}


def _groupes(lectures: dict[int, str], *, par_cadres: bool,
             personnes: list[str] | None) -> tuple[list[dict[str, Any]], set[int]]:
    """Les suites de `regrouper`, sans celles d'une personne dont une seconde mal lue (« G4ST0N LEBL4NCH ») passerait
    pour une œuvre (revue du 28/12/2026). Une suite tombe si ses voisines (3 s au plus, `_meme_ligne`) écartées pour
    une personne sont au moins aussi nombreuses qu'elle ; jamais si une de ses lectures a un accès d'`ACCES`.
    Avec elles, les secondes à revoir : celles des suites tombées et les écartées que `a_verifier` retient."""
    suites = _suites({s: lu for s, texte in lectures.items()
                      if (lu := analyser(texte, par_cadres=par_cadres, personnes=personnes)) is not None})
    ecartees = _ecartees(lectures, personnes)  # sans effet hors cadres : tout y a un accès d'`ACCES`

    def tombe(suite: dict[str, Any]) -> bool:
        lus = [*suite["lectures"].values()]
        voisines = [s for s, lu in ecartees.items() if _meme_ligne(_retenue(lus), lu)
                    and suite["debut"] - ECART_LECTURES_S <= s <= suite["fin"] + ECART_LECTURES_S]
        return len(voisines) >= len(lus) and not any(ACCES.search(acces) for _, acces in lus)

    gardees = [suite for suite in suites if not tombe(suite)]
    a_revoir = {s for suite in suites if suite not in gardees for s in suite["lectures"]}
    return gardees, a_revoir | {s for s in ecartees if a_verifier(_titre_et_acces(lectures[s])[1], personnes)}


def regrouper(lectures: dict[int, str], *, par_cadres: bool = False,
              personnes: list[str] | None = None) -> list[dict]:
    """Les bandeaux d'un épisode, à partir des textes lus seconde par seconde.

    Deux lectures voisines (3 s au plus, ressemblance d'au moins 0,5 avec le titre retenu jusque-là) n'en
    font qu'un. Sortie triée : `[{"debut": s, "fin": s, "titre": …, "acces": …}]`, en secondes entières.
    `par_cadres` et `personnes` : voir `analyser`."""
    resultat = []
    for groupe in _groupes(lectures, par_cadres=par_cadres, personnes=personnes)[0]:
        titre, acces = _retenue([*groupe["lectures"].values()])
        resultat.append({"debut": groupe["debut"], "fin": groupe["fin"], "titre": titre, "acces": acces})
    return resultat


def _inconnues(lectures: dict[int, str], personnes: list[str] | None) -> tuple[dict[int, tuple[str, str]], set[int]]:
    """Les secondes de `secondes_inconnues` : seconde -> (titre, accès), celles que `_groupes` donne à revoir avec
    `personnes` comprises ; puis ces dernières à part. Toutes les issues : table de `personnes_bandeaux.py`."""
    gardees, a_revoir = _groupes(lectures, par_cadres=True, personnes=personnes)
    vues = {s: lu for suite in gardees for s, lu in suite["lectures"].items()}
    expliquees = vues.keys() | {s for s, texte in lectures.items() if "@" in texte
                                or PROMO.search(_titre_et_acces(texte)[1])} - a_revoir
    inconnues = {}
    for seconde, texte in sorted(lectures.items()):
        titre, acces = _titre_et_acces(texte)
        titre, acces = _nettoyer(titre), _acces_propre(acces)
        # Une seconde expliquée est à 0 s d'elle-même : `expliquees` l'écarte aussi.
        proches = [e for e in expliquees if abs(seconde - e) <= ECART_LECTURES_S]
        if seconde in a_revoir:  # seule la même ligne, dans un bandeau gardé, la rend inutile
            proches = [e for e in proches if e in vues and _meme_ligne(vues[e], (titre, acces))]
        if acces and sum(c.isalpha() for c in titre) >= 3 and not proches:
            inconnues[seconde] = titre, acces
    return inconnues, a_revoir


def secondes_inconnues(lectures: dict[int, str]) -> dict[int, str]:
    """Les secondes lues par cadres dont l'accès n'est expliqué par rien : seconde -> ligne d'accès.
    Ni un bandeau, ni un code promotionnel, ni un compte « @ », et à plus de 3 s (`ECART_LECTURES_S`) de toute
    seconde que l'une de ces règles explique : l'image d'entrée ou de sortie d'un bandeau (accès mal lu) ou un nom
    mal lu avant son compte n'en font pas partie. Il faut un titre d'au moins 3 lettres et un accès non vide : reste
    un format qu'`ACCES` ne connaît pas, écrit au journal pour qu'on l'ajoute (décision du 1/12/2026)."""
    return {s: acces for s, (_, acces) in _inconnues(lectures, None)[0].items()}


def acces_inconnus(lectures: dict[int, str]) -> list[str]:
    """Les accès inconnus à écrire au journal : distincts, dans l'ordre des secondes, de 60 signes au plus,
    au plus 5, puis « + N autres » pour ce qui reste (F23 : une liste coupée dit combien d'éléments restent)."""
    distincts = list(dict.fromkeys(a[:MAX_ACCES_JOURNAL] for a in secondes_inconnues(lectures).values()))
    reste = len(distincts) - MAX_ACCES_INCONNUS
    return distincts[:MAX_ACCES_INCONNUS] + ([f"+ {reste} autre{'s' if reste > 1 else ''}"] if reste > 0 else [])


def lignes_inconnues(lectures: dict[int, str], personnes: list[str] | None = None) -> dict:
    """Les lignes à revoir dans la relecture (BANDEAUX A : deux bandeaux de S6-E14 perdus au journal) : une par
    bandeau (`_suites`) puis par titre et accès distincts, à sa première seconde, au plus 20, total à part (F23,
    F25) : `{"inconnus": [{debut, titre, texte}], "inconnus_total": n}` ou `{}`. `"personne": True` marque une
    ligne écartée pour la ressemblance à l'une des `personnes` (issue 298 de la V1 : « KARMA » et Karim)."""
    inconnues, a_revoir = _inconnues(lectures, personnes)
    lignes: dict[tuple[str, str], dict] = {}
    for suite in _suites(inconnues):
        titre, acces = _retenue([*suite["lectures"].values()])
        proche = {"personne": True} if a_revoir & suite["lectures"].keys() else {}
        lignes.setdefault((titre, acces), {"debut": suite["debut"], "titre": titre, "texte": acces, **proche})
    if not lignes:
        return {}
    return {"inconnus": [*lignes.values()][:MAX_INCONNUS_FICHIER], "inconnus_total": len(lignes)}


# --- Le fichier ---------------------------------------------------------------------------------
def _entier(valeur: Any, minimum: int, maximum: int) -> bool:
    return type(valeur) is int and minimum <= valeur <= maximum


def _texte(valeur: Any) -> bool:
    return isinstance(valeur, str) and 0 < len(valeur) <= MAX_TEXTE and not _INTERDITS.search(valeur)


def _bandeau_valide(bandeau: Any) -> bool:
    return (isinstance(bandeau, dict) and _entier(bandeau.get("debut"), 0, MAX_SECONDES)
            and _entier(bandeau.get("fin"), 0, MAX_SECONDES) and bandeau["debut"] <= bandeau["fin"]
            and _texte(bandeau.get("titre")) and _texte(bandeau.get("acces")))


def lire_fichier(donnees: Any, *, strict: bool = False) -> dict | None:
    """Contrôle la forme d'un fichier de bandeaux et le rend tel quel, ou `None`. Trois formes :
    `{"v": 1, "etat": "lu", "bandeaux": [{debut, fin, titre, acces}]}`, `{"v": 1, "etat": "sans", "raison": …}`
    et `{"v": 1, "etat": "a-reprendre", "essais": n, "raison": …}`. `None` veut dire « hors forme » : l'appelant
    le dit au journal avec le fichier et la raison (F4). L'étape `lire-bandeaux` le relit comme un fichier absent
    (celle de la V1 l'attend) ; les lecteurs (relecture, banc) le lisent comme sans bandeaux ; un défaut muet
    laisserait croire qu'il n'y a pas de bandeau."""
    if not isinstance(donnees, dict) or type(donnees.get("v")) is not int or donnees["v"] != 1:
        return None
    etat = donnees.get("etat")
    if etat == "lu":
        liste = donnees.get("bandeaux")
        bon = (isinstance(liste, list) and len(liste) <= MAX_BANDEAUX
               and all(_bandeau_valide(b) for b in liste))
        if bon and not _inconnus_valides(donnees):  # `strict` (écriture) : une erreur de programme, refusée ;
            # à la lecture, le journal abîmé part seul et la relecture dit « inconnu », pas « aucun » (F22)
            garde = {k: v for k, v in donnees.items() if k not in ("inconnus", "inconnus_total")}
            return None if strict else garde | {"inconnus_illisible": True}
    elif etat == "sans":
        bon = _raison(donnees)
    elif etat == "a-reprendre":
        bon = _entier(donnees.get("essais"), 1, MAX_ESSAIS) and _raison(donnees)
    else:
        bon = False
    return donnees if bon else None


def _inconnus_valides(donnees: dict) -> bool:
    """Les accès inconnus d'un fichier `lu` sont facultatifs ; présents, ils vont ensemble et sont bornés. Dans une
    ligne, `titre` et `personne` sont facultatifs (un fichier écrit avant la revue du 28/12/2026 ne les a pas)."""
    if "inconnus" not in donnees and "inconnus_total" not in donnees:
        return True
    liste = donnees.get("inconnus")
    return (isinstance(liste, list) and 0 < len(liste) <= MAX_INCONNUS_FICHIER
            and all(isinstance(ligne, dict) and _entier(ligne.get("debut"), 0, MAX_SECONDES)
                    and _texte(ligne.get("texte")) and _texte(ligne.get("titre", "-"))
                    and ligne.get("personne", True) is True for ligne in liste)
            and _entier(donnees.get("inconnus_total"), len(liste), MAX_SECONDES))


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
    chaque moitié de son propre « créateur - titre » (voulu par son cas « Pierre Hillairet »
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
