"""
registre_oeuvres.py — le registre des identifiants d'œuvre (PR-ID, `02` § 7).

POURQUOI
--------
`generate_item_id` ne connaît que les fiches vivantes : une œuvre supprimée ou
fusionnée libère son identifiant, et une nouvelle œuvre de même titre et même
créateur le reçoit à nouveau. 235 des 277 identifiants retirés de l'historique
étaient dans ce cas, dont 233 sources d'une redirection : la nouvelle page
aurait été masquée par la redirection (`02` § 7.1).

Le registre connaît tous les identifiants émis, leur état (vivant, fusionné,
supprimé) et toutes les clés qu'ils ont portées, anciens titres et alias
compris. Il n'est ni versionné ni déployé [D DV-09] : jusqu'à l'amorçage de la
V2, il se calcule à partir de l'historique Git de la V1, et refuse un clone
superficiel, dont l'historique est incomplet.

UN SEUL MODULE (R-ID-8)
-----------------------
Ce module émet, rattache, fusionne, scinde et supprime. Aucun autre outil
n'appelle `generate_item_id` ni ne supprime une fiche d'œuvre : un test le
vérifie (`tests/test_registre_oeuvres.py`).

Exception à la règle du paquet `domain` : ce module lit Git et écrit des
fichiers, parce que `02` § 7 le place ici.

ACTIVATION
----------
`RECO_REGISTRE_IDS=1` le met en service pour l'émission et le rattachement
(`resolveur`). Sans elle, la politique d'avant reste en place, à l'identique :
même clé canonique et un type commun, sinon `generate_item_id` sur les fiches
du disque. Fusion et suppression passent toujours par ce module.
"""
from __future__ import annotations

import json
import os
import subprocess
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from redirections_oeuvres import ecrire, fichier_pour, lire, noter_fusion, source_de

from .services.identity import _normalize_text, canonical_key, generate_item_id

VARIABLE = "RECO_REGISTRE_IDS"

VIVANT = "vivant"
NOUVELLE = "nouvelle"  # le choix de la relecture qui refuse tout rattachement (O2-4)
NOUVELLE_SEULE = "nouvelle-seule"  # une œuvre neuve, distincte aussi des cartes de même clé de l'épisode
FUSIONNE = "fusionne"
SUPPRIME = "supprime"

Cle = tuple[str, str]


def actif(environ: Mapping[str, str] | None = None) -> bool:
    """Le registre est en service si `RECO_REGISTRE_IDS` vaut `1`."""
    return (os.environ if environ is None else environ).get(VARIABLE) == "1"


def cle(titre: Any, createur: Any) -> Cle:
    """Titre et créateur normalisés, comme `canonical_key` (`_normalize_text`)."""
    texte = lambda v: _normalize_text(v) if isinstance(v, str) else ""
    return (texte(titre), texte(createur))


def cles_de_fiche(fiche: Mapping[str, Any]) -> list[Cle]:
    """Les clés d'une version de fiche : son titre, puis chaque alias, avec et sans créateur."""
    createur = fiche.get("creator")
    cles = [cle(fiche.get("title"), createur)]
    # Règle C (`05` § 0) : des alias qui ne sont pas une liste de textes ne donnent
    # aucune clé ; une chaîne en donnerait une par lettre.
    alias = fiche.get("aliases")
    for a in alias if isinstance(alias, list) else []:
        if isinstance(a, str):
            cles += [cle(a, createur), cle(a, None)]
    return list(dict.fromkeys(c for c in cles if c[0]))


@dataclass
class Entree:
    etat: str
    cles: list[Cle] = field(default_factory=list)
    vers: str | None = None
    #: Date du retrait (fusion ou suppression), `AAAA-MM-JJ`, quand l'historique la donne.
    le: str | None = None

    def ajouter_cles(self, cles: Iterable[Cle]) -> None:
        for c in cles:
            if c not in self.cles:
                self.cles.append(c)


@dataclass
class Rattachement:
    """Ce que le registre décide pour un candidat (R-ID-2, R-ID-3).

    `action` vaut :
    - `rattacher` : la clé est celle d'une fiche vivante avec un type commun ;
    - `rattacher-fusionnee` : la clé est celle d'une fiche fusionnée, rattachée à
      la fiche gardée ; à annoncer, et refusable [D DV-09 A] ;
    - `ambigu` : plusieurs fiches vivantes, la relecture choisit (`candidats`) ;
    - `emettre` : aucune fiche connue, un identifiant neuf ;
    - `emettre-signale` : la clé est celle d'une fiche retirée sans fiche gardée
      qui convienne, identifiant neuf, signalé (`depuis`).
    """

    action: str
    id: str | None = None
    candidats: list[str] = field(default_factory=list)
    depuis: str | None = None


@dataclass
class Registre:
    source: str
    ids: dict[str, Entree] = field(default_factory=dict)
    #: Redirections dont la source est une fiche vivante (`02` § 7.1) ; aucune depuis le lot 7.
    sources_vivantes: list[str] = field(default_factory=list)
    #: Les identifiants de chaque clé, construits à la première recherche ; après elle,
    #: seuls `emettre` et l'ajout d'un identifiant changent les clés du registre.
    _index: dict[Cle, set[str]] | None = field(default=None, init=False, repr=False, compare=False)
    _indexes: int = field(default=0, init=False, repr=False, compare=False)

    def comptes(self) -> dict[str, int]:
        etats = [e.etat for e in self.ids.values()]
        return {
            "vivants": etats.count(VIVANT),
            "fusionnes": etats.count(FUSIONNE),
            "supprimes": etats.count(SUPPRIME),
            "retires": etats.count(FUSIONNE) + etats.count(SUPPRIME),
        }

    def _avec_cle(self, c: Cle, etat: str) -> list[str]:
        if self._index is None or self._indexes != len(self.ids):
            self._index, self._indexes = {}, len(self.ids)
            for i, e in self.ids.items():
                for k in e.cles:
                    self._index.setdefault(k, set()).add(i)
        return sorted(i for i in self._index.get(c, ()) if self.ids[i].etat == etat)

    def gardee(self, identifiant: str) -> str | None:
        """La fiche vivante au bout d'une chaîne de fusions ; `None` si la chaîne finit ailleurs."""
        vus = {identifiant}
        courant = identifiant
        while (e := self.ids.get(courant)) is not None and e.etat == FUSIONNE and e.vers and e.vers not in vus:
            vus.add(e.vers)
            courant = e.vers
        fin = self.ids.get(courant)
        return courant if fin is not None and fin.etat == VIVANT else None

    def rattacher(self, titre: str, createur: str | None, types: Iterable[Any],
                  types_vivants: Mapping[str, Iterable[Any]]) -> Rattachement:
        """R-ID-2 et R-ID-3, avant toute émission. L'ordre des identifiants ne tranche jamais."""
        c = cle(titre, createur)
        voulus = set(types)
        type_commun = lambda i: not voulus or bool(voulus & set(types_vivants.get(i, ())))
        vivants = [i for i in self._avec_cle(c, VIVANT) if type_commun(i)]
        if len(vivants) > 1:
            return Rattachement("ambigu", candidats=vivants)
        if vivants:
            return Rattachement("rattacher", id=vivants[0])
        # Une fiche fusionnée mène à sa gardée, si celle-ci vit et partage un type,
        # comme pour un rattachement direct.
        par_gardee: dict[str, str] = {}
        fusionnees = self._avec_cle(c, FUSIONNE)
        for fusionnee in fusionnees:
            g = self.gardee(fusionnee)
            if g is not None and type_commun(g):
                par_gardee.setdefault(g, fusionnee)
        if len(par_gardee) > 1:
            return Rattachement("ambigu", candidats=sorted(par_gardee))
        if par_gardee:
            [(g, depuis)] = par_gardee.items()
            return Rattachement("rattacher-fusionnee", id=g, depuis=depuis)
        # Une fiche retirée portait cette clé (supprimée, ou fusionnée dans une
        # fiche disparue ou d'un autre type) : identifiant neuf, signalé.
        retirees = self._avec_cle(c, SUPPRIME) + fusionnees
        if retirees:
            return Rattachement("emettre-signale", depuis=retirees[0])
        return Rattachement("emettre")

    def emettre(self, titre: str, createur: str | None, autres: Iterable[str] = ()) -> str:
        """R-ID-1 : un identifiant neuf, absent du registre quel que soit l'état et des `autres`.

        `autres` : les identifiants déjà pris ailleurs, par exemple les fiches du
        clone de la V1 sur venus pendant l'essai, ou ceux émis dans le même lot.
        """
        pris = frozenset(self.ids) | frozenset(autres)
        identifiant = generate_item_id(canonical_key(titre, createur), pris)
        self.ids[identifiant] = Entree(VIVANT, [cle(titre, createur)])
        if self._index is not None and self._indexes == len(self.ids) - 1:
            self._index.setdefault(cle(titre, createur), set()).add(identifiant)
            self._indexes += 1
        return identifiant

    def en_json(self) -> dict[str, Any]:
        """La forme de `02` § 7.2."""
        ids: dict[str, Any] = {}
        for i in sorted(self.ids):
            e = self.ids[i]
            ids[i] = {"etat": e.etat, **({"vers": e.vers} if e.vers else {}),
                      **({"le": e.le} if e.le else {}), "cles": [list(c) for c in e.cles]}
        return {"schemaVersion": 1, "source": self.source, "ids": ids}


# --- Dérivation depuis l'historique Git -----------------------------------------

class Ambigu(ValueError):
    """La relecture choisit : une clé qui désigne plusieurs fiches vivantes (`sorte`
    vaut `fiches`), ou une carte qui rejoindrait plusieurs fiches neuves (`neuves`)."""

    def __init__(self, message: str, sorte: str) -> None:
        super().__init__(message)
        self.sorte = sorte


class ClonePartiel(RuntimeError):
    """L'historique est incomplet : le registre en tirerait des identifiants à tort libres."""


def _git(depot: Path, *args: str, entree: bytes | None = None) -> bytes:
    resultat = subprocess.run(["git", "-C", str(depot), *args], input=entree,
                              capture_output=True, check=False)
    if resultat.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} : {resultat.stderr.decode('utf-8', 'replace').strip()}")
    return resultat.stdout


def _contenus(depot: Path, objets: list[str]) -> list[Any]:
    """Le JSON de chaque objet (`<commit>:<chemin>` ou empreinte), `None` s'il est illisible."""
    if not objets:
        return []
    sortie = _git(depot, "cat-file", "--batch", entree=("\n".join(objets) + "\n").encode("utf-8"))
    valeurs: list[Any] = []
    pos = 0
    for _ in objets:
        fin = sortie.index(b"\n", pos)
        entete = sortie[pos:fin].split()
        if len(entete) != 3:  # « <objet> missing »
            valeurs.append(None)
            pos = fin + 1
            continue
        taille = int(entete[2])
        brut = sortie[fin + 1:fin + 1 + taille]
        pos = fin + 1 + taille + 1
        try:
            valeurs.append(json.loads(brut.decode("utf-8")))
        except (UnicodeDecodeError, json.JSONDecodeError):
            valeurs.append(None)
    return valeurs


def deriver(depot: Path, source: str, commit: str = "HEAD") -> Registre:
    """Calcule le registre de `source` à `commit`, depuis l'historique Git.

    - vivants : les fiches présentes à `commit` ;
    - fusionnés : les fiches retirées de l'historique dont l'adresse est la
      source d'une redirection, avec la fiche gardée ;
    - supprimés : les autres fiches retirées ;
    - clés : toutes celles qu'une fiche a portées dans une de ses versions
      (R-ID-4 : une correction de titre garde l'ancienne clé).

    Raises:
        ClonePartiel: si le dépôt est un clone superficiel.
    """
    if _git(depot, "rev-parse", "--is-shallow-repository").strip() != b"false":
        raise ClonePartiel(f"{depot} est un clone superficiel : le registre refuse de se calculer")
    prefixe = f"src/content/items/{source}/"
    id_de = lambda chemin: chemin[len(prefixe):-len(".json")]

    vivants = [l for l in _git(depot, "ls-tree", "-r", "--name-only", commit, "--", prefixe)
               .decode("utf-8").splitlines() if l.endswith(".json")]
    registre = Registre(source)
    for chemin, fiche in zip(vivants, _contenus(depot, [f"{commit}:{c}" for c in vivants]), strict=True):
        registre.ids[id_de(chemin)] = Entree(VIVANT, cles_de_fiche(fiche) if isinstance(fiche, dict) else [])

    # Toutes les versions de chaque fiche : l'empreinte d'avant et d'après de chaque changement.
    versions: dict[str, set[str]] = {}
    retires: dict[str, str] = {}  # identifiant → date du dernier retrait (le journal va du plus récent au plus ancien)
    # `--no-renames` : un changement d'identifiant est un retrait, pas un renommage.
    # `--full-history` : une fiche vue seulement dans une branche fusionnée depuis compte aussi.
    journal = _git(depot, "log", commit, "--format=@%cs", "--raw", "--no-abbrev", "--no-renames",
                   "--full-history", "--", prefixe)
    date = ""
    for ligne in journal.decode("utf-8").splitlines():
        if ligne.startswith("@"):
            date = ligne[1:]
            continue
        if not ligne.startswith(":"):
            continue
        meta, chemin = ligne.split("\t", 1)
        if not chemin.endswith(".json"):
            continue
        _, _, avant, apres, statut = meta.split()
        identifiant = id_de(chemin)
        versions.setdefault(identifiant, set()).update(e for e in (avant, apres) if set(e) != {"0"})
        if statut == "D" and identifiant not in registre.ids:
            retires.setdefault(identifiant, date)
    redirections = _redirections_a(depot, commit, source)
    for identifiant, le in retires.items():
        if identifiant in redirections:
            registre.ids[identifiant] = Entree(FUSIONNE, vers=redirections[identifiant], le=le)
        else:
            registre.ids[identifiant] = Entree(SUPPRIME, le=le)
    connus = sorted(versions)
    empreintes = [e for i in connus for e in sorted(versions[i])]
    fiches = iter(_contenus(depot, empreintes))
    for identifiant in connus:
        for _ in versions[identifiant]:
            fiche = next(fiches)
            if identifiant in registre.ids and isinstance(fiche, dict):
                registre.ids[identifiant].ajouter_cles(cles_de_fiche(fiche))
    registre.sources_vivantes = sorted(i for i in redirections if registre.ids.get(i, Entree("")).etat == VIVANT)
    return registre


def _redirections_a(depot: Path, commit: str, source: str) -> dict[str, str]:
    """Identifiant perdant → identifiant gardé, d'après `redirections-oeuvres.json` à `commit`."""
    table = _contenus(depot, [f"{commit}:src/content/redirections-oeuvres.json"])[0]
    if not isinstance(table, dict):
        return {}
    debut = f"/{source}/oeuvre/"
    return {de[len(debut):]: vers[len(debut):] for de, vers in table.items()
            if isinstance(de, str) and isinstance(vers, str) and de.startswith(debut) and vers.startswith(debut)}


# --- Émission et rattachement dans la chaîne ----------------------------------------

Resoudre = Callable[[str, "str | None", tuple[Any, ...]], str]


def resolveur(existant: Mapping[str, tuple[str, tuple[Any, ...]]], *, depot: Path | None = None,
              source: str | None = None, signaler: Callable[[str], None] = lambda _m: None,
              pris_ailleurs: Iterable[str] = (), environ: Mapping[str, str] | None = None,
              courant: tuple[Registre, dict[str, tuple[Any, ...]]] | None = None,
              par_type: bool = False) -> tuple[Resoudre, set[str]]:
    """La fonction qui donne son identifiant d'œuvre à une reco, et les fiches réutilisées.

    `existant` : `{item_id: (canonical, types)}` des fiches sur disque.
    Registre actif : R-ID-1 à R-ID-3 sur le registre calculé depuis `depot`.
    Une clé ambiguë lève `Ambigu` (une `ValueError`) : la relecture doit choisir.
    `pris_ailleurs` : les identifiants qu'aucune émission ne doit prendre, en plus
    du registre et du disque. Pendant l'essai, ce seront ceux des fiches du clone
    de la V1 sur venus (`02` § 7.2, R-ID-1), branchés avec la chaîne de la V2
    (PR-ATELIER).
    Inactif : la politique d'avant, à l'identique.
    `par_type` (`RECO_RATTACHEMENT`, 2b) : une fiche neuve de l'épisode n'emporte que
    les cartes de même clé et d'un type commun ; sans lui, comme avant 2b.
    """
    reused: set[str] = set()
    fresh: dict[str, str] = {}
    used = set(existant)
    if not actif(environ):
        par_cle: dict[str, list[tuple[str, tuple[Any, ...]]]] = {}
        for item_id, (canonical, types) in existant.items():
            par_cle.setdefault(canonical, []).append((item_id, types))

        def resoudre_avant(canonical: str, _createur: str | None, types: tuple[Any, ...], *, choix: str | None = None) -> str:
            if choix is not None:
                raise ValueError(f"un choix de rattachement exige {VARIABLE}=1")
            for item_id, types_existants in par_cle.get(canonical, ()):
                if set(types) & set(types_existants):
                    reused.add(item_id)
                    return item_id
            if canonical not in fresh:
                fresh[canonical] = generate_item_id(canonical, frozenset(used))
                used.add(fresh[canonical])
            return fresh[canonical]

        return resoudre_avant, reused

    if depot is None or source is None:
        raise ValueError(f"{VARIABLE}=1 : le dépôt et la source sont nécessaires")
    # `courant` : un registre déjà calculé, que la relecture passe pour la finalisation à blanc.
    registre, types_vivants = courant if courant is not None else registre_courant(existant, depot=depot, source=source)
    ailleurs = set(pris_ailleurs)

    # Avec le rattachement (2b, `par_type`) : les fiches neuves de l'épisode, par clé,
    # avec les types reçus et leur sorte (« nouvelle », émise sans choix, ou « seule »).
    neuves: dict[str, list[tuple[str, set[Any], str]]] = {}

    def rejoindre(canonical: str, types: tuple[Any, ...], sortes: tuple[str, ...], ecartee: bool) -> str | None:
        """La fiche neuve de même clé qui partage un type avec la carte, et qui en prend
        les types (pas ceux d'une carte écartée) ; deux à la fois : la relecture choisit."""
        possibles = [(i, deja) for i, deja, sorte in neuves.get(canonical, ()) if sorte in sortes and deja & set(types)]
        if len(possibles) > 1:
            raise Ambigu(f"rejoindrait plusieurs fiches neuves de l’épisode ({', '.join(i for i, _ in possibles)}) : "
                         "la relecture choisit, sur cette carte ou sur l’une des autres", "neuves")
        if not possibles:
            return None
        item_id, deja = possibles[0]
        if not ecartee:
            deja.update(types)
        return item_id

    def resoudre(canonical: str, createur: str | None, types: tuple[Any, ...], *, choix: str | None = None,
                 ecartee: bool = False) -> str:
        """`choix` (O2-4) : une fiche vivante, `NOUVELLE`, qui emporte les cartes de même
        clé et d'un type commun, ou `NOUVELLE_SEULE`, qui n'emporte ni ne suit aucune
        carte. Avec `par_type`, une fiche neuve émise sans choix ne passe qu'après les
        fiches vivantes (R-ID-2) : elle n'existe pas encore."""
        titre = canonical.split("\x00", 1)[0]
        if choix not in (None, NOUVELLE, NOUVELLE_SEULE):
            # R-ID-2 : une fiche choisie, fusionnée depuis, mène à sa gardée si celle-ci vit.
            if (gardee := registre.gardee(choix)) is None or gardee not in types_vivants:  # type: ignore[arg-type]
                raise ValueError(f"la fiche choisie à la relecture, {choix}, n'existe plus")
            if gardee != choix:
                signaler(f"la fiche choisie à la relecture, {choix}, a été fusionnée dans {gardee} : "
                         f"rattachée à {gardee}")
            reused.add(gardee)
            return gardee
        seule = choix == NOUVELLE_SEULE
        if not par_type and canonical in fresh:  # d'avant 2b : une clé, un identifiant neuf
            return fresh[canonical]
        if par_type and not seule and (neuve := rejoindre(canonical, types, ("nouvelle",), ecartee)):
            return neuve
        r = registre.rattacher(titre, createur, types, types_vivants)
        if choix in (NOUVELLE, NOUVELLE_SEULE) and r.action != "emettre-signale":  # R-ID-2 : une clé retirée reste signalée
            r = Rattachement("emettre")
        if r.action == "ambigu":
            raise Ambigu(f"« {titre} » désigne plusieurs fiches ({', '.join(r.candidats)}) : la relecture choisit", "fiches")
        if r.action in ("rattacher", "rattacher-fusionnee"):
            if r.action == "rattacher-fusionnee":
                signaler(f"« {titre} » rattachée à {r.id}, qui a absorbé {r.depuis} (refusable à la relecture)")
            reused.add(r.id)  # type: ignore[arg-type]
            return r.id  # type: ignore[return-value]
        if par_type and not seule and (neuve := rejoindre(canonical, types, ("nouvelle", "emise"), ecartee)):
            return neuve
        identifiant = registre.emettre(titre, createur, autres=used | ailleurs)
        used.add(identifiant)
        if par_type:
            sorte = "seule" if seule else "nouvelle" if choix == NOUVELLE else "emise"
            # Ses types, même écartée : seules d'autres cartes écartées passent après elle (`ordre`).
            neuves.setdefault(canonical, []).append((identifiant, set(types), sorte))
        else:
            fresh[canonical] = identifiant
        if r.action == "emettre-signale":
            signaler(f"« {titre} » : identifiant neuf {identifiant}, une fiche retirée ({r.depuis}) portait cette clé")
        return identifiant

    return resoudre, reused


def registre_courant(existant: Mapping[str, tuple[str, tuple[Any, ...]]], *, depot: Path, source: str,
                     derive: Registre | None = None, alias: Mapping[str, tuple[Any, tuple[str, ...]]] | None = None,
                     ) -> tuple[Registre, dict[str, tuple[Any, ...]]]:
    """Le registre à HEAD et sur disque, et les types des fiches vivantes (finalisation et relecture).
    `alias` : le créateur et les autres noms des fiches du disque, dont les clés comptent
    avant même d'être commitées (R-ID-4 ; `ItemRepoJson.index_et_alias`)."""
    registre = derive if derive is not None else deriver(depot, source)  # `derive` : une copie, modifiée ici
    # Une fiche écrite sur disque mais pas encore commitée est vivante aussi.
    for item_id, (canonical, _types) in existant.items():
        titre_norm, _, createur_norm = canonical.partition("\x00")
        entree = registre.ids.get(item_id)
        if entree is None or entree.etat != VIVANT:
            entree = registre.ids[item_id] = Entree(VIVANT, list(entree.cles) if entree else [])
        entree.ajouter_cles([(titre_norm, createur_norm)])
        createur, noms = (alias or {}).get(item_id, (None, ()))
        entree.ajouter_cles(cles_de_fiche({"creator": createur, "aliases": list(noms)}))
    # Une fusion ou une suppression faite sur le disque, pas encore commitée, compte
    # aussi (PR-01b) : une fiche vivante à HEAD mais absente du disque est fusionnée
    # si la table du disque la redirige, supprimée sinon.
    prefixe = f"/{source}/oeuvre/"
    redirections = lire(fichier_pour(depot / "src" / "content" / "items"))
    for item_id, entree in registre.ids.items():
        if entree.etat != VIVANT or item_id in existant:
            continue
        cible = redirections.get(prefixe + item_id, "")
        if cible.startswith(prefixe):
            entree.etat, entree.vers = FUSIONNE, cible[len(prefixe):]
        else:
            entree.etat = SUPPRIME
    registre._index = None  # des clés et des états viennent de changer : l'index se refera
    return registre, {i: t for i, (_c, t) in existant.items()}


# --- Fusion, scission, suppression des fiches ------------------------------------------

def _mentions_de(chemin_fiche: Path, identifiant: str) -> list[Path]:
    """Les mentions de la même source qui désignent encore `identifiant`."""
    dossier = chemin_fiche.parent.parent.parent / "mentions" / chemin_fiche.parent.name
    if not dossier.is_dir():
        return []
    restantes = []
    for chemin in sorted(dossier.rglob("*.json")):
        try:
            if json.loads(chemin.read_text(encoding="utf-8")).get("itemId") == identifiant:
                restantes.append(chemin)
        except (OSError, ValueError, AttributeError):
            continue
    return restantes


def _refuser_si_citee(chemin_fiche: Path) -> None:
    restantes = _mentions_de(chemin_fiche, chemin_fiche.stem)
    if restantes:
        raise ValueError(f"{chemin_fiche.stem} est encore citée par {len(restantes)} mention(s) "
                         f"({restantes[0].name}…) : les repointer d'abord (R-ID-5)")


def verifier_fusion(chemin_perdant: Path, gardee: str) -> None:
    """Les refus de `fusionner_fiche` que l'appelant contrôle AVANT d'écrire quoi
    que ce soit, mentions comprises : un refus en cours de route laisserait une
    fusion à moitié faite (PR-01b).

    Ni boucle (`02` § 7.4). La gardée existe sur le disque, dans le dossier de la
    perdante, donc dans la même source. La source se déduit du chemin : sans
    elle, la redirection ne s'écrirait pas, et la fiche disparaîtrait sans
    adresse de remplacement.
    """
    if gardee == chemin_perdant.stem:
        raise ValueError(f"{gardee} ne peut pas être fusionnée dans elle-même")
    if not chemin_perdant.with_name(f"{gardee}.json").exists():
        raise ValueError(f"{chemin_perdant.stem} → {gardee} : la fiche gardée est introuvable "
                         "dans le dossier de la perdante")
    if source_de(chemin_perdant) is None:
        raise ValueError(f"{chemin_perdant} : hors de `items/<source>/`, la redirection ne s'écrirait pas")


def fusionner_fiche(chemin_perdant: Path, gardee: str) -> None:
    """R-ID-5 : la fiche perdante redirige vers la gardée, puis son fichier disparaît.

    Refus de `verifier_fusion`, et refus si ses citations n'ont pas été
    repointées avant.

    L'ordre tient les pannes (PR-01b) : la redirection s'écrit, atomiquement,
    avant que le fichier disparaisse. Interrompue entre les deux, la fusion
    laisse une redirection depuis une fiche vivante, que le vérificateur du
    corpus signale et que la passe suivante termine ; dans l'autre ordre, la
    fiche disparaîtrait sans redirection, et plus rien ne la reprendrait.
    """
    verifier_fusion(chemin_perdant, gardee)
    _refuser_si_citee(chemin_perdant)
    noter_fusion(chemin_perdant, gardee)
    chemin_perdant.unlink()


def supprimer_fiche(chemin: Path) -> bool:
    """R-ID-7 : suppression sans fusion ; l'adresse répondra 404. `False` si la fiche n'existait pas."""
    if not chemin.exists():
        return False
    _refuser_si_citee(chemin)
    chemin.unlink()
    return True


def revivre(dossier_items: Path, source: str, identifiant: str) -> bool:
    """R-ID-6 : la partie séparée est l'ancienne fiche ; son identifiant revit, sa redirection disparaît.

    L'appelant écrit ensuite la fiche sous cet identifiant. `True` si une redirection a été retirée.
    """
    fichier = fichier_pour(dossier_items)
    table = lire(fichier)
    if table.pop(f"/{source}/oeuvre/{identifiant}", None) is None:
        return False
    ecrire(fichier, table)
    return True


def main(argv: list[str] | None = None) -> int:
    """Calcule le registre et affiche ses comptes et sa durée, sans rien écrire.

        cd tools && python -m domain.registre_oeuvres --source un-bon-moment [--depot ..] [--json]

    Code de sortie : 0 calculé ; 2 clone superficiel ou erreur Git.
    """
    import argparse
    import time

    parser = argparse.ArgumentParser(description="Registre des identifiants d'œuvre, en lecture seule.")
    parser.add_argument("--source", required=True)
    parser.add_argument("--depot", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--commit", default="HEAD")
    parser.add_argument("--json", action="store_true", help="Le registre entier, dans la forme de `02` § 7.2.")
    args = parser.parse_args(argv)
    debut = time.perf_counter()
    try:
        r = deriver(args.depot, args.source, args.commit)
    except (ClonePartiel, RuntimeError) as exc:
        print(f"ERREUR : {exc}")
        return 2
    duree = time.perf_counter() - debut
    if args.json:
        print(json.dumps(r.en_json(), ensure_ascii=False, indent=1))
    else:
        c = r.comptes()
        print(f"{args.source} à {args.commit} : {c['vivants']} vivants, {c['fusionnes']} fusionnés, "
              f"{c['supprimes']} supprimés ({c['retires']} retirés) ; "
              f"redirections depuis une fiche vivante : {', '.join(r.sources_vivantes) or 'aucune'} ; "
              f"calculé en {duree:.2f} s")
    return 0


__all__ = [
    "FUSIONNE",
    "SUPPRIME",
    "VARIABLE",
    "VIVANT",
    "Ambigu",
    "ClonePartiel",
    "Entree",
    "Rattachement",
    "Registre",
    "actif",
    "cle",
    "cles_de_fiche",
    "deriver",
    "fusionner_fiche",
    "main",
    "resolveur",
    "revivre",
    "supprimer_fiche",
]

if __name__ == "__main__":
    raise SystemExit(main())
