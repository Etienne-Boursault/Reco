"""personnes_bandeaux.py — une adresse web ou un compte « @ » à l'écran est-il celui d'une personne de l'épisode ?

Décision « BANDEAUX A » d'Étienne, 28/12/2026 : deux bandeaux de S6-E14 (Octobre Rose, L'ARSLA) étaient perdus,
leur ligne d'accès étant une adresse web ou un compte. Mais un invité a le même cadre, avec son compte ou son
site : `personnes` (les animateurs et les invités) départage. Fonctions pures, sorties de `bandeaux.py` à la revue
du report dans la V2 (28/12/2026). Même code dans la V1, gardé par `tests/test_copies_v1.py`.

Ce qui compte comme le nom d'une personne, à une lettre mal lue près (`RESSEMBLANCE_PERSONNE`) :

| Ce qu'on compare                      | adresse web              | compte « @ »             |
|---------------------------------------|--------------------------|--------------------------|
| le nom entier, ou un de ses mots      | tout le texte ressemble  | tout le texte ressemble  |
| prénom et nom ensemble, au milieu     | oui                      | oui                      |
| un seul mot de 4 lettres, au milieu   | non (« GUIDEDEMARIE »)   | oui (« @GASTONOFFICIEL ») |
| un mot de moins de 4 lettres (« Jul ») | comme mot entier, ou devant un « _ » | de même       |

raccourci : « @DJ_JUL » (l'invité Jul) et « @HBO_MAX » (l'invité Max) ont la même forme ; les deux sont gardés, pour
ne perdre aucune œuvre. « NOM - ŒUVRE » et « NOM - MÉTIER » ne se distinguent pas non plus : avec une adresse web, la
ligne va dans les lignes à vérifier.

Ce que devient une lecture de `bandeaux.py` (accès lu en ligne 2), pour qu'une œuvre écartée se voie toujours :

| La lecture                                              | bandeau | ligne à vérifier                       |
|---------------------------------------------------------|---------|----------------------------------------|
| accès connu, adresse ou compte hors de toute personne   | oui     | non                                    |
| la même ligne, lue à 3 s comme celle d'une personne (1) | non     | oui, marquée `personne`                |
| adresse web ou courriel, écartés pour une personne      | non     | oui, marquée ; sauf si la même ligne   |
|                                                         |         | est à 3 s dans un bandeau gardé        |
| compte « @ » seul, écarté pour le titre                 | non     | de même                                |
| compte « @ » seul, qui ressemble à la personne          | non     | non : c'est son compte                 |
| code promotionnel                                       | non     | non                                    |
| rien de tout cela                                       | non     | oui ; sauf à 3 s d'une ligne expliquée |

(1) Au moins aussi souvent. La même ligne : le titre et l'accès se ressemblent (`bandeaux._meme_ligne`).

raccourci : trois limites acceptées le 28/12/2026, car une ligne de trop vaut mieux qu'une œuvre perdue.
- Le site mal lu d'un invité reste un bandeau quand ses autres lectures l'ont à moitié apparu (« WWW.GAST », issue 301
  de la V1). Comparer les débuts ferait tomber le film « MARIE DUPRE » à côté de « MARIE DUPONT / WWW.MARIE » : aucun
  seuil ne sépare les deux cas (débuts : 0,88 et 1,0 ; titres : 0,75 et 0,78). Essayé puis retiré.
- Un film au titre et au site proches de ceux d'un invité (« MARIE DUBOIS » et « MARIE DUPONT », sites entiers), lu à
  3 s et pas plus souvent que lui, n'est plus un bandeau ; il reste dans les lignes à vérifier, sous son propre titre.
- « KARIM DUPONT / @KDPNT », le compte mal lu d'un invité, va dans les lignes à vérifier.
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher

from common import normalize_text

# Une adresse web, même mal lue (« HIIPS.//0CIOBREROSE.FOUNDATION-AKC.UKG ») : « H??P(S) » et une barre, « WWW. » ou
# une fin de domaine courante.
ADRESSE_WEB = re.compile(r"\bH\w\wPS?\W{0,2}/|\bWWW\W|\w\.(?:ORG|COM|FR|NET|EU|BE|CH|CA|IO|TV|INFO)\b", re.IGNORECASE)
_COMPTE = re.compile(r"@([\w.]+)")
_COMPTE_ENTIER = re.compile(r"(?<!\w)@[\w.]+")  # « @LUCIANEVERNOIS.FR » ; « DONS@ARSLA.ORG » est un courriel
_DOMAINE = re.compile(r"[\w-]+(?:\.[\w-]+)+")  # « WWW.LUCIANEVERNOIS.FR »
# « HTTPS:// », même lu « HTTPS.I/ » ; pas un dossier du chemin (« ….ORG/HELP/… »).
_PROTOCOLE = re.compile(r"(?<![\w/.-])H\w\wPS?\W{0,2}\w?/+", re.IGNORECASE)
_CHEMIN = re.compile(r"(\.\w+)[/?#]\S*")  # ce qui suit la fin du domaine
# Ressemblance d'un titre ou d'un compte au nom d'une personne de l'épisode (une lettre mal lue passe encore).
RESSEMBLANCE_PERSONNE = 0.8


def _cle(texte: str) -> str:
    return "".join(c for c in normalize_text(texte) if c.isalnum())


def _ressemble(texte: str, personnes: list[str], *, morceau: bool) -> bool:
    """`texte` est-il le nom d'une personne ? Voir la table du module ; `morceau` : un seul mot du nom compte aussi
    au milieu du texte (la colonne des comptes)."""
    cle = _cle(texte)
    mots = {_cle(m) for bloc in re.split(r"\W+", texte) for m in (bloc, bloc.lstrip("_").split("_")[0])}
    for nom in personnes:
        entier = _cle(nom)
        for n in {entier} | {m for m in map(_cle, nom.split()) if len(m) >= 4}:
            au_milieu = morceau or (n == entier and len(nom.split()) > 1)
            if n and (SequenceMatcher(None, cle, n).ratio() >= RESSEMBLANCE_PERSONNE
                      or (n in mots if len(n) < 4 else au_milieu and n in cle)):
                return True
    return False


def _hors_personnes(textes: list[str], personnes: list[str], *, morceau: bool) -> bool:
    return not any(_ressemble(t, personnes, morceau=morceau) for t in textes if _cle(t))


def compte_garde(titre_brut: str, acces: str, titre: str, personnes: list[str] | None) -> bool:
    """Un compte « @ » en ligne 2 est un accès si ni le titre ni le compte ne ressemblent à une personne de
    l'épisode (« @ARSLA_ »). Sans personnes connues (`None`, F22), aucun ne l'est."""
    comptes = _COMPTE.findall(acces)
    if personnes is None or not comptes or "@" in titre_brut:
        return False
    return _hors_personnes([titre, *comptes], personnes, morceau=True)


def porte_adresse(acces: str) -> bool:
    """La ligne porte-t-elle une adresse web ou un courriel, une fois ses comptes « @ » retirés ?"""
    return ADRESSE_WEB.search(_COMPTE_ENTIER.sub(" ", acces)) is not None


def a_verifier(acces: str, personnes: list[str]) -> bool:
    """Une lecture écartée pour une personne peut-elle être une œuvre ? Oui, sauf si son accès n'est qu'un compte
    « @ » qui ressemble lui-même à la personne (« KARMA / @KARMA_LEFILM » se vérifie, avec un invité Karim)."""
    return porte_adresse(acces) or _hors_personnes(_COMPTE.findall(acces), personnes, morceau=True)


def adresse_gardee(acces: str, titre: str, personnes: list[str] | None) -> bool:
    """Une adresse web en ligne 2 est un accès, sauf si le titre ou un nom du domaine (sans « www », la fin ni le
    chemin) ressemblent à une personne de l'épisode. Sans personnes connues (`None`), elle est gardée."""
    if not porte_adresse(acces):
        return False
    noms = _DOMAINE.findall(_CHEMIN.sub(r"\1", _PROTOCOLE.sub(" ", _COMPTE_ENTIER.sub(" ", acces))))
    domaines = [d for nom in noms for d in nom.split(".")[:-1] if _cle(d) != "www"]
    return personnes is None or _hors_personnes([titre, *domaines], personnes, morceau=False)
