"""
importer_publication_jugement.py — juger un plan d'import verdict par verdict, avant toute écriture (plan PR-07v
§ 4.6.4, étape 3 ; la table IP1 à IP19 et la table F17 au journal du plan, § 25.1.0 ; PR-07v-6, 20/11).

`Jugement.verdict` lit l'état trouvé de chaque entité du plan et accumule ce qu'il faudra écrire dans un `Travail` ;
`Jugement.finir` calcule les listes de liens visées et fait simuler chaque écriture d'œuvre par `ecrire_oeuvre`
(`simuler=True`), dont la fiche obtenue doit redonner chaque valeur d'après. Rien n'est écrit ici : `importer_publication`
écrit ensuite, tout jugé (F17-W3).

Choix qui peuvent surprendre :
- DV-07v-3 A (Étienne, 18/11) : une entité absente se crée depuis sa ligne publique, champs publics seuls ; une citation
  créée reçoit sa mention et sa carte, sans quoi elle ne serait pas publique (K3 de 07v-5c) ; un épisode est marqué
  finalisé par `save_state`, jamais `published` (F2) ;
- DV-07v-5 B (Étienne, 18/11) : un lien retiré par le poste se juge comme un champ : présent et égal à l'avant (rang
  compris, PR07v-D192), retiré ; absent, rien ; autre, arrêt. Le retrait passe avant les rangs des autres liens ;
- PR07v-D208 : un lien `lien` (`links`, la fiche seule) s'écrit en valeur et peut changer de rang ; un lien `perso` ou
  `diffuseur` passe par les changements d'`ecrire_oeuvre` (fiche et cartes), qui ajoutent en fin de liste et ne
  déplacent rien : un rang qui ne s'obtient pas ainsi arrête (H7) ;
- une entité à créer déjà là, égale à sa ligne, est déjà faite (une reprise) ; autrement, arrêt ;
- PR07v-D213 à D215 (revue 1, 20/11) : un champ se juge avant de chercher son écrivain (IP6) ; la fiche neuve est contrôlée
  après réception de ses liens et la mention neuve par `mention_from_dict` ; le dernier lien retiré ôte la clé `links` ; un
  retrait introuvable est dit au résumé, un rang de `perso` ou de `diffuseur` qui suit un retrait est dit en `derives` ;
- PR07v-D220 (revue 1, tour 2, 20/11) : une citation créée là où une carte existe sans mention (un brouillon) fusionne ses
  champs publics dans cette carte, au même fichier, sans perdre les autres (DV-07v-3 A) ; une carte sous un autre nom arrête (IP11b) ;
- PR07v-D224, D225 (tour 3) : la fusion garde du brouillon ses seuls champs non publics (`quote`, `note`, `timestamp` retirés si la
  ligne ne les a pas) ; une reprise dont la carte diffère de la fusion la répare et se dit `crees` (T3-1, IP10, IP11b) ;
- PR07v-D223 : un retrait de lien dont l'œuvre est absente des données est dit au résumé, comme un retrait introuvable (IP14).
- E7 (PRIMP-D6, A5b, 24/11/2026) : `etat` et `verifieLe` d'un lien `lien` gardé suivent sa copie dans `finale` (ni l'adresse
  ni la région ne changent ici, H7), et `ecrire_oeuvre`, simulé puis réel, les reporte et les contrôle (`liens_avec_l_etat`) :
  aucun report de plus ici ; un lien créé n'a que ses `ATTRIBUTS`, donc aucun état.
"""
from __future__ import annotations

import copy
from collections import defaultdict
from typing import Any

from depot_oeuvres import LectureEnPanne
from importer_publication_donnees import (
    _SOUS_SOURCE,
    ATTRIBUTS,
    DERIVES,
    ECRITS,
    LISTES,
    REQUALIFIES,
    RIEN,
    Arret,
    Donnees,
    Travail,
    cles_doubles,
    date_stockee,
    egal,
    juger,
    ligne_citation,
    ligne_episode,
    ligne_oeuvre,
    projeter,
    publiees,
    vers_ecrire_oeuvre,
)
from repository.serialization.mention_codec import mention_from_dict
from requalifier_mention import ABSENT

_CHAMPS_FICHE_NEUVE = ("title", "types", "creator", "year", "releaseDate", "externalIds", "linkOverrides")
_LISTE_DE = {champ: liste for liste, champ in LISTES.items()}  # links, lien : customLinks, perso : watchProviders, diffuseur
_CITATION_A_PLAT = ("kind", "status", "quote", "recommendedBy", "guestWork", "extractors", "note")


def _forme_carte(liste: str, e: dict[str, Any]) -> dict[str, Any]:
    """Un lien de la fiche dans la forme de la carte, que reçoivent les changements d'`ecrire_oeuvre`."""
    attrs = {k: v for k, v in e.items() if k in ATTRIBUTS[liste]}
    return {("label" if k == "name" else k): v for k, v in attrs.items()} if liste == "diffuseur" else attrs


class Jugement:
    def __init__(self, donnees: Donnees, finalises: set[str]) -> None:
        self.d, self.finalises, self.t = donnees, finalises, Travail()
        self._liens: dict[tuple[str, str], dict[str, list[Any]]] = defaultdict(lambda: {"retraits": [], "imports": [], "creations": []})

    def _note(self, cle: str, quoi: str) -> None:
        self.t.resume[cle].append(quoi)

    def _ecrit(self, table: str, cle: str, champ: str, c: dict[str, Any], actuel: Any) -> bool:
        ecrire = juger(table, cle, champ, actuel, c)  # IP1 à IP4 d'abord (R-1) : un champ déjà à l'après n'a pas besoin d'écrivain
        if ecrire and champ not in ECRITS[table]:
            raise Arret(f"{table} {cle} {champ} : sans écrivain (H7) : rien n’est écrit")
        self._note("ecrits" if ecrire else "dejaFaits", f"{table} {cle} {champ}")
        return ecrire

    def verdict(self, v: dict[str, Any]) -> None:
        table, cle, quoi = v["table"], v["cle"], v["quoi"]
        if quoi in ("evenement", "sans-effet", "rien"):
            return
        if quoi in ("conflit", "impossible"):
            raise Arret(f"{table} {cle} : verdict {v['ligne']} : jamais envoyé à l’écrivain (F4)")
        if table == "liens":
            self._lien(v)
        elif quoi == "importer":
            getattr(self, f"_importer_{table}")(cle, v["champs"])
        elif quoi == "creer":
            getattr(self, f"_creer_{table}")(cle, v["creer"])
        else:
            raise Arret(f"{table} {cle} : {quoi} hors de la table des liens")
        if v.get("marquer") is True and table == "episodes" and cle not in self.finalises and cle not in self.t.marques:
            self.t.marques.append(cle)
            self._note("marques", cle)

    # --- importer (C1, C3, C8) -------------------------------------------------------------------------------

    def _importer_oeuvres(self, cle: str, champs: list[dict[str, Any]]) -> None:
        fiche = self.d.fiche(cle)
        if fiche is None:
            raise Arret(f"oeuvres {cle} : absente des données depuis le plan")
        actuel = ligne_oeuvre(fiche)
        for c in champs:
            champ = c["champ"]
            if champ in DERIVES["oeuvres"]:  # SIG-D8 : la liste de venus le donne, les données ne le portent jamais
                self._note("derives", f"oeuvres {cle} {champ}")
                continue
            a = actuel.get(champ, RIEN)
            if champ == "types":  # sans leur ordre, comme ecrire_oeuvre
                trie = lambda x: sorted(x) if isinstance(x, list) else x
                a, c = trie(a), {k: trie(x) for k, x in c.items()}
            if self._ecrit("oeuvres", cle, champ, c, a):
                self.t.oeuvres.setdefault(cle, {}).update(vers_ecrire_oeuvre(champ, a, c.get("apres", RIEN)))
                self.t.attendus.setdefault(cle, {})[champ] = c.get("apres", RIEN)

    def _importer_citations(self, cle: str, champs: list[dict[str, Any]]) -> None:
        from requalifier_mention import normaliser
        mention = self.d.mention(cle)
        if mention is None:
            raise Arret(f"citations {cle} : absente des données depuis le plan")
        carte = self.d.carte(cle)
        actuel = ligne_citation(mention, carte[1] if carte else None)
        for c in champs:
            if self._ecrit("citations", cle, c["champ"], c, actuel.get(c["champ"], RIEN)):
                valeur = copy.deepcopy(c["apres"]) if "apres" in c else ABSENT
                try:
                    if c["champ"] in REQUALIFIES:
                        normaliser({c["champ"]: valeur})
                except ValueError as exc:
                    raise Arret(f"citations {cle} {c['champ']} : {exc}") from exc
                self.t.citations.setdefault(cle, {})[c["champ"]] = valeur

    def _par_valeur(self, table: str, cle: str, chemin: Any, doc: dict[str, Any] | None, champs: list[dict[str, Any]]) -> None:
        if doc is None:
            raise Arret(f"{table} {cle} : absente des données depuis le plan")
        actuel = ligne_episode(doc) if table == "episodes" else projeter(doc)
        nouveau = self.t.documents.get(chemin) or copy.deepcopy(doc)
        for c in champs:
            if c["champ"] == "vignettes" and table == "episodes":
                self._note("derives", f"episodes {cle} vignettes")
            elif self._ecrit(table, cle, c["champ"], c, actuel.get(c["champ"], RIEN)):
                if "apres" not in c:
                    nouveau.pop(c["champ"], None)
                else:
                    nouveau[c["champ"]] = date_stockee(c["apres"]) if c["champ"] == "date" else copy.deepcopy(c["apres"])
                self.t.documents[chemin] = nouveau

    def _importer_episodes(self, cle: str, champs: list[dict[str, Any]]) -> None:
        self._par_valeur("episodes", cle, *self.d.episode(cle), champs)

    def _importer_sources(self, cle: str, champs: list[dict[str, Any]]) -> None:
        self._par_valeur("sources", cle, *self.d.source_doc(cle), champs)

    def _table(self) -> dict[str, str]:
        if self.t.redirections is None:
            self.t.redirections = dict(self.d.table_redirections)
        return self.t.redirections

    def _importer_redirections(self, cle: str, champs: list[dict[str, Any]]) -> None:
        table, de = self._table(), self.d.adresse(cle)
        if de not in table:
            raise Arret(f"redirections {cle} : absente des données depuis le plan")
        for c in champs:
            if self._ecrit("redirections", cle, c["champ"], c, table[de].removeprefix(self.d.adresse(""))):
                table[de] = self.d.adresse(c["apres"])

    # --- créer (C4, C9) ---------------------------------------------------------------------------------------

    def _deja(self, table: str, cle: str, actuel: dict[str, Any] | None, ligne: dict[str, Any], *, dire: bool = True) -> bool:
        """IP10, IP11 : l'entité déjà là, égale à sa ligne (vrai) ou autrement (arrêt) ; absente : faux."""
        if actuel is None:
            return False
        if not all(egal(actuel.get(k, RIEN), v) for k, v in ligne.items()):
            raise Arret(f"{table} {cle} : déjà dans les données, autrement que la ligne à créer")
        if dire:
            self._note("dejaFaits", f"{table} {cle}")
        return True

    def _creer_episodes(self, cle: str, ligne: dict[str, Any]) -> None:
        chemin, doc = self.d.episode(cle)
        if doc is None and (chemin := self.d.chemin_episode(ligne)).exists():
            raise Arret(f"episodes {cle} : le fichier {chemin.name} porte déjà un autre épisode (R-5) : rien n’est écrit")
        voulu = {k: copy.deepcopy(v) for k, v in ligne.items() if k != "vignettes"}
        if "vignettes" in ligne:
            self._note("derives", f"episodes {cle} vignettes")
        if not self._deja("episodes", cle, ligne_episode(doc) if doc else None, voulu):
            self.t.documents[chemin] = {**voulu, **({"date": date_stockee(voulu["date"])} if "date" in voulu else {})}
            self._note("crees", f"episodes {cle}")

    @staticmethod
    def _controler_neuve(cle: str, fiche: dict[str, Any]) -> None:
        """Une fiche neuve est construite (`item_from_dict`) et ses liens contrôlés comme `ecrire_oeuvre` (F-2, F17-W3)."""
        from liens_oeuvre import controler_liens_de_fiche
        from repository.serialization.item_codec import item_from_dict
        try:
            item_from_dict(fiche)
            if "links" in fiche:
                controler_liens_de_fiche(fiche["links"])
        except (KeyError, ValueError, TypeError) as exc:
            raise Arret(f"oeuvres {cle} : la fiche neuve serait refusée : {exc}") from exc

    def _creer_oeuvres(self, cle: str, ligne: dict[str, Any]) -> None:
        fiche = self.d.fiche(cle)
        # SIG-D8 : ôté avant `_deja` ; la fiche écrite ne l'a pas, la reprise d'un envoi coupé s'arrêterait (comme `vignettes`).
        voulu = {k: v for k, v in ligne.items() if k not in DERIVES["oeuvres"]}
        for champ in sorted(ligne.keys() - voulu.keys()):
            self._note("derives", f"oeuvres {cle} {champ}")
        if self._deja("oeuvres", cle, ligne_oeuvre(fiche) if fiche else None, voulu):
            return
        neuve = {"id": cle, "schemaVersion": 1, **{k: copy.deepcopy(ligne[k]) for k in _CHAMPS_FICHE_NEUVE if k in ligne}}
        self._controler_neuve(cle, neuve)
        self.t.fiches_neuves[cle] = neuve
        self._note("crees", f"oeuvres {cle}")

    def _creer_citations(self, cle: str, ligne: dict[str, Any]) -> None:
        mention = self.d.mention(cle)
        carte = self.d.carte(cle)
        if carte is None and (chemin := self.d.chemin_carte(cle)).exists():
            raise Arret(f"citations {cle} : le fichier {chemin.name} porte déjà une autre carte (R-2) : rien n’est écrit")
        if carte is not None and mention is None and carte[0].name != (nom := self.d.chemin_carte(cle).name):  # IP11b : deux fichiers pour un id
            raise Arret(f"citations {cle} : la carte {carte[0].name} porte un autre nom que {nom} (T2-1) : rien n’est écrit")
        a_plat = {k: copy.deepcopy(ligne[k]) for k in _CITATION_A_PLAT if k in ligne}
        sous = {k: ligne[k] for k in ("sourceId", "episodeGuid", "timestamp", "transcriptSource") if k in ligne}
        # IP11b, D224 : d'une carte existante, seuls les champs non publics restent ; ceux que la ligne n'a pas (`quote`, `note`, `timestamp`) sont retirés
        prive = {k: v for k, v in carte[1].items() if k not in (*_CITATION_A_PLAT, *_SOUS_SOURCE)} if carte else {}
        nouvelle_carte = {**prive, "id": cle, **a_plat, **sous}
        if self._deja("citations", cle, ligne_citation(mention, carte[1] if carte else None) if mention else None, ligne, dire=False):
            if carte is None or carte[1] != nouvelle_carte:  # T3-1 (IP10, IP11b) : une reprise arrêtée entre la mention et la carte
                self.t.citations_neuves[cle] = (None, nouvelle_carte)
                self._note("crees", f"citations {cle}")
            else:
                self._note("dejaFaits", f"citations {cle}")
            return
        if self.d.fiche(ligne["itemId"]) is None and ligne["itemId"] not in self.t.fiches_neuves:
            raise Arret(f"citations {cle} : son œuvre {ligne['itemId']} n’est ni dans les données ni créée par le plan")
        mention_neuve = {"id": cle, "schemaVersion": 1, "itemId": ligne["itemId"], **a_plat, "sourceRef": sous}
        try:  # F-2 : la mention neuve est construite comme la fiche neuve
            mention_from_dict(mention_neuve)
        except (KeyError, ValueError, TypeError) as exc:
            raise Arret(f"citations {cle} : la mention neuve serait refusée : {exc}") from exc
        self.t.citations_neuves[cle] = (mention_neuve, nouvelle_carte)
        self._note("crees", f"citations {cle}")

    def _creer_redirections(self, cle: str, ligne: dict[str, Any]) -> None:
        table, de = self._table(), self.d.adresse(cle)
        actuel = {"de": cle, "vers": table[de].removeprefix(self.d.adresse(""))} if de in table else None
        if not self._deja("redirections", cle, actuel, ligne):
            table[de] = self.d.adresse(ligne["vers"])
            self._note("crees", f"redirections {cle}")

    def _creer_sources(self, cle: str, _ligne: dict[str, Any]) -> None:
        raise Arret(f"sources {cle} : sans écrivain (H7) : une source neuve se crée sur venus")

    # --- les liens (DV-07v-5 B) -------------------------------------------------------------------------------

    def _lien(self, v: dict[str, Any]) -> None:
        if v["quoi"] == "importer":
            ou = self.d.lien(v["cle"])
            if ou is None:
                raise Arret(f"liens {v['cle']} : absent des données depuis le plan")
            self._liens[ou]["imports"].append((v["cle"], v["champs"]))
        else:
            retrait = v["quoi"] == "retirer-lien"
            ligne = v["avant"] if retrait else v["creer"]
            self._liens[(ligne["oeuvreId"], ligne["liste"])]["retraits" if retrait else "creations"].append((ligne, v["ligne"]))

    def _liste(self, oeuvre: str, liste: str, ops: dict[str, list[Any]]) -> None:
        neuve = self.t.fiches_neuves.get(oeuvre)
        fiche = neuve if neuve is not None else self.d.fiche(oeuvre)
        if fiche is None:
            if ops["imports"] or ops["creations"]:
                raise Arret(f"oeuvres {oeuvre} : absente des données, ses liens ne s’écrivent pas")
            for ligne, verdict in ops["retraits"]:  # T2-6 : IP14, le résumé le dit aussi
                self._note("dejaFaits", f"liens {ligne['id']} introuvable : œuvre {oeuvre} absente ({verdict})")
            return  # C5e : l'œuvre n'est pas sur venus, ses liens non plus
        originales = fiche.get(LISTES[liste]) or []
        entrees = copy.deepcopy(originales)
        publiee = publiees(oeuvre, liste, entrees)  # R-3 : le rang publié (`liensDe`), la place brute à côté
        lignes, doubles = [x for _, x in publiee], cles_doubles(oeuvre, liste, entrees)
        pos = lambda cle: next((r for r, x in enumerate(lignes) if x["id"] == cle), None)
        for cle in [x["id"] for x, _ in ops["retraits"] + ops["creations"]] + [c for c, _ in ops["imports"]]:
            if cle in doubles:  # IP16 : deux liens lisibles sous la même clé, pour toute opération
                raise Arret(f"liens {cle} : deux liens des données sous la même clé (H14) : à dédoublonner dans l’atelier")
        retirees, rangs, effaces, neufs = set(), {}, defaultdict(set), []
        for ligne, verdict in ops["retraits"]:
            r = pos(ligne["id"])
            if r is None:  # IP14 : introuvable, dit au résumé (F-5)
                self._note("dejaFaits", f"liens {ligne['id']} introuvable ({verdict})")
            elif not egal(lignes[r], ligne):
                raise Arret(f"liens {ligne['id']} : présent dans les données autrement que l’avant (DV-07v-5 B) : rien n’est écrit")
            else:
                retirees.add(publiee[r][0])
                self._note("retires", f"liens {ligne['id']}")
        for cle, champs in ops["imports"]:
            r = pos(cle)
            i = publiee[r][0]
            for c in champs:
                champ = c["champ"]
                if juger("liens", cle, champ, lignes[r].get(champ, RIEN), c):  # IP1 à IP4 d'abord (R-1)
                    if champ not in (*ATTRIBUTS[liste], "rang") or champ in ("url", "region"):
                        raise Arret(f"liens {cle} {champ} : sans écrivain (H7)")
                    if champ == "rang":
                        rangs[i] = c["apres"]
                        # un rang de `perso` ou de `diffuseur` ne s'écrit pas : il suit des retraits et des ajouts (F-5)
                        self._note("ecrits" if liste == "lien" else "derives", f"liens {cle} {champ}")
                        continue
                    self._note("ecrits", f"liens {cle} {champ}")
                    if "apres" in c:
                        entrees[i][champ] = copy.deepcopy(c["apres"])
                    else:
                        entrees[i].pop(champ, None)
                        effaces[i].add("label" if champ == "name" else champ)
                else:
                    self._note("dejaFaits", f"liens {cle} {champ}")
        for ligne, _ in ops["creations"]:
            r = pos(ligne["id"])
            if r is not None:  # IP10, IP11 : déjà là, égal (une reprise) ou autrement (arrêt)
                self._deja("liens", ligne["id"], lignes[r], ligne)
                continue
            neufs.append((ligne["rang"], {k: copy.deepcopy(ligne[k]) for k in ATTRIBUTS[liste] if k in ligne}))
            self._note("crees", f"liens {ligne['id']}")
        modifiees = {i for i in range(len(entrees)) if entrees[i] != originales[i]}
        if not (retirees or rangs or neufs or modifiees):
            return
        gardees = [(i, e) for i, e in enumerate(entrees) if i not in retirees]
        if liste == "lien":
            finale = [e for i, e in gardees if i not in rangs]
            for rang, e in sorted([(rangs[i], e) for i, e in gardees if i in rangs] + neufs, key=lambda x: x[0]):
                vues = publiees(oeuvre, liste, finale)
                finale.insert(vues[rang][0] if rang < len(vues) else len(finale), e)  # le rang est un rang publié
        else:
            finale = [e for _, e in gardees] + [e for _, e in sorted(neufs, key=lambda x: x[0])]
        vues = publiees(oeuvre, liste, finale)
        for rang, e in [(rangs[i], entrees[i]) for i in rangs] + neufs:
            if not (rang < len(vues) and finale[vues[rang][0]] is e):
                raise Arret(f"oeuvres {oeuvre} : le rang {rang} d’un lien {liste} ne s’obtient pas (sans écrivain, H7)")
        cible = LISTES[liste]
        if neuve is not None:
            neuve[cible] = finale
        elif liste == "lien":
            self.t.oeuvres.setdefault(oeuvre, {})["links"] = finale or ABSENT  # aucun lien : la clé s'ôte (F-3)
        else:
            from ecrire_oeuvre import Liste
            urls = [e["url"] for i, e in enumerate(entrees) if i in retirees]
            if any(e.get("url") in urls for _, e in gardees):
                raise Arret(f"oeuvres {oeuvre} : un lien {liste} retiré partage son adresse avec un lien gardé (sans écrivain, H7)")
            ajouts = [_forme_carte(liste, entrees[i]) for i in sorted(modifiees)] + [_forme_carte(liste, e) for _, e in neufs]
            effaces_url = tuple((entrees[i]["url"], tuple(sorted(effaces[i]))) for i in sorted(effaces))
            self.t.oeuvres.setdefault(oeuvre, {})[cible] = Liste(tuple(ajouts), tuple(urls), effaces_url)
            self.t.attendus.setdefault(oeuvre, {})[cible] = [projeter(e, ATTRIBUTS[liste]) for e in finale]

    def finir(self) -> Travail:
        """Les listes de liens visées, puis chaque écriture d'œuvre simulée et comparée aux valeurs d'après (IP19)."""
        from ecrire_oeuvre import ecrire_oeuvre
        for (oeuvre, liste), ops in sorted(self._liens.items()):
            self._liste(oeuvre, liste, ops)
        for iid, neuve in self.t.fiches_neuves.items():  # F-2 : la fiche neuve, une fois ses liens reçus
            self._controler_neuve(iid, neuve)
        for oeuvre, champs in sorted(self.t.oeuvres.items()):
            try:
                fiche = ecrire_oeuvre(oeuvre, champs, source_id=self.d.source, depot=self.d.depot, simuler=True).apres["fiche"]  # type: ignore[index]
            except LectureEnPanne:
                raise
            except (ValueError, LookupError) as exc:
                raise Arret(f"oeuvres {oeuvre} : {exc}") from exc
            obtenue = ligne_oeuvre(fiche)
            for champ, apres in self.t.attendus.get(oeuvre, {}).items():
                vue = [projeter(e, ATTRIBUTS[_LISTE_DE[champ]]) for e in fiche.get(champ) or []] if champ in _LISTE_DE else obtenue.get(champ, RIEN)
                if champ == "types":
                    vue, apres = sorted(vue), sorted(apres)
                if not egal(vue, apres):
                    raise Arret(f"oeuvres {oeuvre} {champ} : l’écriture ne donnerait pas la valeur publiée (IP19) : rien n’est écrit")
        return self.t


__all__ = ["Jugement"]
