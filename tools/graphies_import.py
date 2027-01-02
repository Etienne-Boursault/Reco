"""graphies_import.py — Importe dans la V2 le registre des graphies appris par la V1.

Décision Q3 A d'Étienne, 2026-12-07 : les corrections déjà apprises par la V1
ne doivent pas être perdues au jour J, la V2 repartant d'un registre vide. On
lance cette commande une fois, le jour J, la veille au soir, après la dernière
finalisation de la V1 : `python graphies_import.py <registre.json de la V1>`.

Le fichier de la V1 a la forme du registre de la V2 (même module `graphies`).
Chaque entrée est contrôlée par `graphies._entree_valide` ; une entrée refusée
est comptée écartée. Les doublons se fusionnent sur (fausse, juste) : union des
champs et des épisodes, `vu` augmenté des épisodes nouveaux, comme `enregistrer`.
Les entrées mal formées de la V2 restent telles quelles dans le fichier.

Codes : 0 fait ; 2 refus, registre de la V2 inchangé (arguments, fichier de la V1 absent
ou illisible, registre de la V2 illisible, écriture impossible : disque, droits, garde
d'écriture `RECO_GARDE_ECRITURE`, demi-caractère déjà dans la V2). Une entrée de la V1
qui porte un demi-caractère est écartée. Rejouée, la commande ne change rien.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import common
import graphies
from common import log
from garde_ecriture import EcritureRefusee


def _fusionner(cible: dict[str, Any], entree: dict[str, Any]) -> bool:
    """Ajoute à `cible` les champs et épisodes qui lui manquent. Vrai si elle a gagné."""
    gain = False
    for champ in entree["champs"]:
        if champ not in cible["champs"]:
            cible["champs"].append(champ)
            gain = True
    for guid in entree["episodes"]:
        if guid not in cible["episodes"]:
            cible["episodes"].append(guid)
            cible["vu"] += 1
            gain = True
    return gain


def _s_encode(entree: dict[str, Any]) -> bool:
    """Faux si un texte de l'entrée porte un demi-caractère (« \\ud83d » en JSON) : l'écriture échouerait."""
    try:
        json.dumps(entree, ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        log.error("Usage : python graphies_import.py <registre des graphies de la V1>")
        return 2
    try:
        brutes = common.read_json(Path(argv[0])).get("entrees")
    except (OSError, ValueError, AttributeError) as exc:
        log.error("Import des graphies refusé : %s illisible (%s) ; rien n'est écrit.", argv[0], exc)
        return 2
    if not isinstance(brutes, list):
        log.error("Import des graphies refusé : %s : « entrees » n'est pas une liste ; "
                  "rien n'est écrit.", argv[0])
        return 2
    try:
        entrees, ecartees = graphies._lire()
    except graphies.RegistreIllisible as exc:
        log.error("Import des graphies refusé : %s ; fichier de la V2 laissé intact.", exc)
        return 2
    index = {(e["fausse"], e["juste"]): e for e in entrees}
    nouvelles: set[tuple[str, str]] = set()
    fusionnees: set[tuple[str, str]] = set()
    refusees = 0
    for brute in brutes:
        entree = graphies._entree_valide(brute)
        if entree is None or not _s_encode(entree):
            refusees += 1
            continue
        cle = (entree["fausse"], entree["juste"])
        cible = index.get(cle)
        if cible is None:
            index[cle] = entree
            entrees.append(entree)
            nouvelles.add(cle)
        elif _fusionner(cible, entree) and cle not in nouvelles:
            fusionnees.add(cle)
    if nouvelles or fusionnees:
        try:
            common.write_json_if_changed(graphies._registre(),
                                         {"version": 1, "entrees": entrees + ecartees})
        except (OSError, UnicodeEncodeError, EcritureRefusee) as exc:  # Unicode : demi-caractère déjà dans la V2
            # L'écriture est atomique (fichier temporaire, puis remplacement) : un échec laisse l'ancien registre.
            log.error("Import des graphies refusé : écriture de %s impossible (%s) ; registre de la V2 "
                      "laissé tel quel.", graphies._registre(), exc)
            return 2
    log.info("Import des graphies de la V1 : %d nouvelle(s), %d fusionnée(s), %d écartée(s).",
             len(nouvelles), len(fusionnees), refusees)
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main(sys.argv[1:]))
