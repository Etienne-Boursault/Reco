"""
liens_avant_relecture.py — chercher les liens AVANT la relecture, pas après.

Jusqu'ici, les passes de liens tournaient à la finalisation, une fois tout
relu : l'éditeur relisait sans voir un seul lien, et découvrait après la
publication ce qui manquait (44 % des liens finaux posés à la main sur
S6-E01 à S6-E04). Cette étape lance les MÊMES passes juste après
l'extraction ; la page de relecture montre ensuite, sur chaque carte, les liens
trouvés — un lien faux se retire d'un clic, un manque se voit aussitôt.

Trois contraintes ont dicté la forme :

1. **Les passes ne traitent que les recos validées.** Plutôt que de relâcher ce
   filtre dans sept outils, elles tournent sur une COPIE des brouillons, statut
   forcé à `validated`, dans un dossier temporaire (`common.RECOS_DIR` est
   redirigé le temps des passes ; tous les adaptateurs le lisent à l'appel).
2. **La page de relecture reste ouverte** (pas de verrou pipeline) : l'éditeur
   peut valider une reco pendant que les passes tournent. On ne recopie donc
   jamais la reco entière : l'étape écrit les liens nouveaux (et les
   identifiants externes absents) et, avec la variable, retire les recherches
   que R-L2 fait sortir ; la fusion se fait dans le fichier RELU juste avant
   l'écriture. Statut, attribution, titre : ce qu'a décidé l'humain gagne.
3. **Un lien retiré à la relecture ne revient pas.** La page note son URL dans
   `linksRejected` ; la fusion l'ignore, et `purger_rejetes` le retire en fin
   de finalisation si une passe l'a retrouvé.

La finalisation garde ses passes : elles ne cherchent plus que les plateformes
encore absentes, et servent de filet pour une reco ajoutée ou retitrée pendant
la relecture.

Une œuvre déjà validée donne au brouillon, avant les passes, ses liens ET sa
fiche TMDB (`meme_oeuvre.ids_meme_oeuvre`), pour que la passe TMDB relise la
bonne fiche au lieu d'en chercher une par titre (TEST-LIENS A, 13/12/2026 :
Drive recevait 1596275 au lieu de 64690). La fiche passe en bloc ou pas du
tout (`ids_de_la_copie`), et la relance des sorties annoncées ne la reçoit pas.

AVEC `RECO_LIENS_REGLES=1` (O2-5 A, 11/11 ; plan 2c-2, 2c-2b, 13/11 ; `02` § 8)
-------------------------------------------------------------------------------
La variable est lue une fois au début de l'étape (`actif()`, environnement ou
`tools/.env`), puis les modules des règles sont importés : une erreur de
lecture du fichier (D8) ou d'import lève, avant que l'état ne change. Les
liens trouvés suivent R-L1, R-L2, R-L5 et R-L6 (`liens_brouillon`) ; les
rejets se comparent par clé. Pour chaque carte (D2) : calcul, seconde lecture
(et recalcul si elle a changé, sans troisième lecture), journaux, brouillon.
Une écriture de la relecture dans les millisecondes entre la seconde lecture
et l'écriture serait écrasée, comme avant ; une panne entre le journal et le
brouillon laisse une ligne qui décrit ce qui n'a pas eu lieu ; une reprise
repart d'un nouvel instantané. L'état des journaux est lu une fois par
épisode. Un fichier de reco illisible de la source est sauté et signalé dans
le message de chaque épisode (un brouillon illisible de l'épisode n'est donc
plus cherché) ; une carte illisible, ou aux champs de liens mal formés, n'est
pas écrite et n'est plus recherchée. La variable ne se change que quand aucun
épisode n'attend sa finalisation.

Sans la variable, sur les chemins sans erreur, rien ne change (fixture figée
de cc9959f1) ; un fichier de reco illisible fait lever `chercher` dans
`a_chercher`, avant toute boucle (D3). La sonde `a-chercher-liens` qui lève
répond qu'il y a du travail, avec ou sans la variable (D12, `sonde`) :
l'étape tourne alors et échoue franchement, au lieu d'être sautée pour
toujours.
"""
from __future__ import annotations

import contextlib
import copy
import tempfile
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from pathlib import Path
from typing import Any

import common
from align_same_work_links import TITRE_MINI, compatibles, fold_titre
from brouillons_episode import brouillons as _brouillons  # sorti d'ici : plafond de 500 lignes
from common import log, read_json, write_json_if_changed
from ids_suivent_liens import ids_sans_lien, ids_sans_lien_retire
from meme_oeuvre import ext, groupe_meme_oeuvre, ids_de_la_copie, ids_meme_oeuvre  # sortis d'ici

Notify = Callable[[str], None]
Passe = Callable[[str, set[str]], Any]

#: Clé de l'état de la chaîne : épisodes dont les liens ont été cherchés.
ETAT = "liensCherches"
#: Champ de reco : URL retirées à la relecture, à ne jamais reposer.
REJETES = "linksRejected"
#: Les règles des liens sur le brouillon (R-L1, R-L2, R-L5, R-L6), coupées par
#: défaut et dans les tests (O2-5 A, O2-7 A ; plan 2c-2, 2c-2b).
VARIABLE = "RECO_LIENS_REGLES"


def actif(environ: Mapping[str, str] | None = None) -> bool:
    """Vrai si `RECO_LIENS_REGLES` vaut exactement `1`, dans l'environnement ou `tools/.env`.

    Sans repli (D8, plan 2c-2) : une erreur de lecture de `tools/.env` remonte et
    fait échouer l'étape, comme la garde PUB27 (`publication.exiger_perimetre`).
    """
    return (common._environnement() if environ is None else environ).get(VARIABLE) == "1"


def _passes_par_defaut() -> list[tuple[str, Passe]]:
    """Les passes de la finalisation, dans le même ordre (cf. finaliser)."""
    import finalisation_passes as fp
    return [("musique", fp.liens_musicaux), ("TMDB", fp.fiches_tmdb),
            ("fiches", fp.fiches_video), ("Wikidata", fp.liens_wikidata),
            ("boutique", fp.liens_boutique), ("plateformes", fp.liens_plateformes),
            ("jeux", fp.liens_jeux), ("YouTube Music", fp.liens_youtube_music),
            ("sources", fp.liens_sources)]


def _urls(doc: dict[str, Any]) -> list[str]:
    return [link["url"] for link in doc.get("links") or []
            if isinstance(link, dict) and link.get("url")]


def _episodes_lisibles(source_id: str, illisibles: list[str]) -> tuple[set[Any], list[bytes]]:
    """Les épisodes qui ont une reco lisible, et les octets des fichiers illisibles (qui vont dans `illisibles`)."""
    import liens_brouillon as lb
    guids, bruts = set(), []
    for path in sorted(common.recos_dir_for(source_id).glob("*.json")):
        lecture = lb.lire_carte(path)
        if lecture.doc is not None:
            guids.add(lecture.doc.get("episodeGuid"))
            continue
        if lecture.etat != "illisible":
            continue  # disparu entre la liste et la lecture
        illisibles.append(path.name)  # premier relevé de l'étape : la liste est encore vide
        with contextlib.suppress(OSError):
            bruts.append(path.read_bytes())
    return guids, bruts


def _sans_reco_lisible_mais_nomme(guid: str, lus: set[Any], bruts: list[bytes]) -> bool:
    """Un épisode sans reco lisible qu'un fichier illisible nomme, son guid entre guillemets dans ses octets.

    Revue 2 de 2c-2b (14/11) : un fichier illisible qu'on ne peut attribuer à
    aucun épisode ne fait retenir aucun épisode sans reco ; il reste signalé
    dans le journal, et dans le message des épisodes qui ont des brouillons."""
    motif = f'"{guid}"'.encode()
    return guid not in lus and any(motif in b for b in bruts)


def a_chercher(source_id: str, state: dict[str, Any], *, regles: bool | None = None,
               illisibles: list[str] | None = None) -> list[tuple[Path, dict[str, Any]]]:
    """Épisodes extraits, pas encore finalisés, dont les liens restent à chercher.

    `regles` à `None` lit la variable ; avec elle, les fichiers illisibles de la
    source vont dans `illisibles` et dans le journal, au lieu de faire lever (D3),
    et un épisode sans aucune reco lisible est retenu si un fichier illisible
    porte son guid : `chercher` le dit au message, puis le marque (§ 7.2,
    étape 0 ; revues 1 et 2 de 2c-2b, 14/11)."""
    from traiter_nouveaux_episodes import _youtube_episodes
    if regles is None:
        regles = actif()
    liste = (illisibles if illisibles is not None else []) if regles else None
    faits = set(state.get(ETAT) or []) | set(state.get("finalized") or [])
    en_attente = [(path, ep) for path, ep in _youtube_episodes(source_id)
                  if ep["guid"] in (state.get("extracted") or []) and ep["guid"] not in faits]
    if not en_attente:  # E4 (ménage de 2c-2b, 15/11) : sans épisode à chercher, aucune carte n'est lue
        return []
    lus, bruts = _episodes_lisibles(source_id, liste) if liste is not None else (set(), [])
    out = [(path, ep) for path, ep in en_attente
           if _brouillons(source_id, ep["guid"], illisibles=liste)
           or (liste is not None and _sans_reco_lisible_mais_nomme(ep["guid"], lus, bruts))]
    if liste:
        log.warning("liens avant relecture : fichier(s) de recos illisible(s), sauté(s) : %s", ", ".join(liste))
    return out


def sonde(source_id: str, state: dict[str, Any]) -> list[Any]:
    """La sonde `a-chercher-liens` : une sonde qui lève répond qu'il y a du travail (D12).

    `tick.sh` lit « rien à faire » dans un code non nul : un fichier illisible
    faisait sauter l'étape pour toujours, sans alerte. L'étape tourne alors, et
    échoue franchement ; cela vaut avec ou sans la variable."""
    try:
        return a_chercher(source_id, state)
    except Exception as exc:  # noqa: BLE001 — toute panne de la sonde doit faire tourner l'étape.
        log.error("sonde a-chercher-liens en panne, l'étape tournera pour échouer franchement : %s", exc)
        return [("panne", str(exc))]


# ===== même œuvre ===========================================================
def liens_meme_oeuvre(brouillon: dict[str, Any],
                      corpus: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Liens déjà relus de la même œuvre, à donner au brouillon (vide sinon)."""
    groupe = groupe_meme_oeuvre(brouillon, corpus)
    deja = set(_urls(brouillon))
    union: dict[str, dict[str, Any]] = {}
    for d in groupe:
        for link in d.get("links") or []:
            if isinstance(link, dict) and link.get("url") and link["url"] not in deja:
                union.setdefault(link["url"], dict(link))
    return list(union.values())


def _corpus_valide(source_id: str, *, regles: bool = False) -> list[dict[str, Any]]:
    """Les recos validées ; avec les règles, sans fichier illisible ni champ mal formé (règle C)."""
    out = []
    for path in common.recos_dir_for(source_id).glob("*.json"):
        if regles:
            import liens_brouillon as lb
            lecture = lb.lire_carte(path)
            if lecture.doc is not None and not lb.champs_illisibles(lecture.doc):
                out += [lecture.doc] if lecture.doc.get("status") == "validated" else []
            continue
        try:
            doc = read_json(path)
        except (OSError, ValueError):
            continue
        if doc.get("status") == "validated":
            out.append(doc)
    return out


# ===== copie de travail ======================================================
@contextlib.contextmanager
def _recos_dir(racine: Path) -> Iterator[None]:
    """Redirige `common.RECOS_DIR` le temps des passes (processus mono-tâche)."""
    avant = common.RECOS_DIR
    common.RECOS_DIR = racine
    try:
        yield
    finally:
        common.RECOS_DIR = avant


def _rejet_par_adresse(doc: dict[str, Any]) -> Callable[[object], bool]:
    rejetes = set(doc.get(REJETES) or [])
    return lambda url: url in rejetes


def _meme_oeuvre_selon_regles(doc: dict[str, Any], corpus: Sequence[dict[str, Any]], bilan: Any,
                              vus: set[Any]) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """`liens_meme_oeuvre` et `ids_meme_oeuvre` sur les seules entrées à clé, du corpus comme du brouillon (revue 4 de 2c-2b, 14/11).

    Une adresse qui n'est pas du texte faisait lever `liens_meme_oeuvre`, et
    l'épisode n'était jamais cherché. Les entrées écartées comptent parmi les
    liens trouvés illisibles pour un groupe que ses garde-fous retiennent
    seulement, une fois par carte du corpus et par épisode (`vus`, revue 5)."""
    import liens_brouillon as lb
    titre, brouillon = fold_titre(doc.get("title")), lb.sans_entrees_sans_cle(doc)[0]
    nets = [lb.sans_entrees_sans_cle(d) for d in corpus]
    groupe = [(d, net, n) for d, (net, n) in zip(corpus, nets, strict=True) if fold_titre(d.get("title")) == titre]
    if len(titre) >= TITRE_MINI and groupe and compatibles([*(g[1] for g in groupe), brouillon]) is None:
        for d, _net, n in groupe:
            bilan.trouves_illisibles += 0 if d.get("id") in vus else n
            vus.add(d.get("id"))
    propres = [net for net, _n in nets]
    return liens_meme_oeuvre(brouillon, propres), ids_meme_oeuvre(brouillon, propres)


def _travailler_sur_copie(source_id: str, brouillons: dict[str, dict[str, Any]],
                          corpus: Sequence[dict[str, Any]],
                          passes: Sequence[tuple[str, Passe]], *,
                          regles: bool = False, bilan: Any = None, ids: bool = True,
                          etrangeres: list[Any] | None = None) -> dict[str, Any]:
    """Déroule les passes sur une copie ; renvoie `{id: copie enrichie}`.

    `etrangeres` reçoit les adresses Qobuz que disent poser les passes (PR 6b, tour 1, 26/12/2026) ; raccourci :
    celles de la copie, la fusion peut en écarter une (rejet ou retrait de l'éditeur entre-temps).

    `ids` pose sur la copie la fiche TMDB de l'œuvre connue, pour que la passe TMDB la relise. `sorties_annoncees`
    le coupe : sa copie est fusionnée dans une fiche publiée, sans passe TMDB ni relecture (revue de liens-reprise, 5).

    Avec les règles, le filtre des rejets compare par clé, dans le contexte de
    l'instantané (C2), les liens de la même œuvre ne viennent que d'entrées à
    clé, et chaque copie est relue par `lire_carte` : la valeur est alors une
    `Lecture`, absente ou illisible si une passe l'a abîmée."""
    if regles:
        import liens_brouillon as lb
    with tempfile.TemporaryDirectory(prefix="liens-") as tmp:
        racine = Path(tmp)
        dossier = racine / source_id
        dossier.mkdir()
        vus: set[Any] = set()
        for rid, doc in brouillons.items():
            travail = copy.deepcopy(doc)
            travail["status"] = "validated"
            rejete = lb.rejet_de_carte(doc) if regles else _rejet_par_adresse(doc)
            meme, fiche = (_meme_oeuvre_selon_regles(doc, corpus, bilan, vus) if regles
                           else (liens_meme_oeuvre(doc, corpus), ids_meme_oeuvre(doc, corpus)))
            travail["links"] = (list(travail.get("links") or [])
                                + [link for link in meme
                                   if not rejete(link["url"])])
            if fiche and ids:
                travail["externalIds"] = {**ext(travail), **fiche}
            write_json_if_changed(dossier / f"{rid}.json", travail)
        with _recos_dir(racine):
            for nom, passe in passes:
                try:
                    lot = getattr(passe(source_id, set(brouillons)), "qobuz_etrangeres", None)  # la plupart ne rendent rien
                    if etrangeres is not None and isinstance(lot, list):
                        etrangeres.extend(lot)
                except Exception as exc:  # noqa: BLE001 — une panne n'arrête pas les autres.
                    log.warning("liens avant relecture : passe %s en panne : %s", nom, exc)
        if regles:
            return {rid: lb.lire_carte(dossier / f"{rid}.json") for rid in brouillons}
        return {rid: read_json(dossier / f"{rid}.json") for rid in brouillons}


# ===== fusion =================================================================
def fusionner(copie: dict[str, Any], instantane: dict[str, Any],
              reel: dict[str, Any]) -> dict[str, Any] | None:
    """La reco RÉELLE enrichie de ce que les passes ont trouvé ; None si rien.

    `instantane` est la reco telle qu'au début des passes, `reel` telle qu'à
    l'instant de l'écriture. Seuls les liens nouveaux entrent ; ceux que
    l'humain a retirés entre-temps (absents de `reel`) ou rejetés restent
    dehors ; ceux qu'il a ajoutés restent. L'ordre suit la copie, qui place les
    plateformes en tête, puis viennent les ajouts de l'humain. Sans la variable
    seulement : avec elle, `liens_brouillon.fusionner_selon_regles`.
    """
    rejetes = set(reel.get(REJETES) or [])
    reels = set(_urls(reel))
    nouveaux = set(_urls(copie)) - set(_urls(instantane)) - rejetes - reels
    ext_copie = copie.get("externalIds") or {}
    ext_reel = reel.get("externalIds") or {}
    gardes = nouveaux | reels
    ext_nouveaux = ids_sans_lien(ids_de_la_copie(ext_copie, ext_reel), set(_urls(copie)) - set(_urls(instantane)), gardes)
    providers = "watchProviders" in copie and "watchProviders" not in reel
    if not nouveaux and not ext_nouveaux and not providers:
        return None
    sortie = copy.deepcopy(reel)
    liens_copie = [link for link in copie.get("links") or []
                   if isinstance(link, dict) and link.get("url") in gardes]
    vus = {link["url"] for link in liens_copie}
    sortie["links"] = liens_copie + [link for link in reel.get("links") or []
                                     if isinstance(link, dict) and link.get("url") not in vus]
    if ext_nouveaux:
        sortie["externalIds"] = {**ext_reel, **ext_nouveaux}
    if providers:
        sortie["watchProviders"] = copie["watchProviders"]
    traces = {k: v for k, v in (copie.get("enrichedAt") or {}).items()
              if k not in (reel.get("enrichedAt") or {})}
    if traces:
        sortie["enrichedAt"] = {**(reel.get("enrichedAt") or {}), **traces}
    return sortie


def chercher_episode(source_id: str, guid: str, passes: Sequence[tuple[str, Passe]] | None = None,
                     regles: bool | None = None, ids: set[str] | None = None,
                     etrangeres: list[Any] | None = None) -> tuple[int, int]:
    """Cherche les liens des brouillons d'un épisode (seulement ceux de `ids`, s'il est donné) : `(liens ajoutés, recos
    sans lien)` (D4). `regles` à `None` lit la variable (R-4 : la réécoute des bandeaux ne le dit pas)."""
    if regles is None:
        regles = actif()
    if regles:
        bilan = _chercher_episode(source_id, guid, passes, [], ids, etrangeres=etrangeres)
        return bilan.ajoutes, bilan.sans_lien
    lus = {rid: v for rid, v in _brouillons(source_id, guid).items() if ids is None or rid in ids}
    if not lus:
        return 0, 0
    instantanes = {rid: doc for rid, (_p, doc) in lus.items()}
    copies = _travailler_sur_copie(source_id, instantanes, _corpus_valide(source_id),
                                   passes if passes is not None else _passes_par_defaut(), etrangeres=etrangeres)
    ajoutes = sans_lien = 0
    for rid, (path, _doc) in lus.items():
        if not path.exists():
            continue  # supprimée pendant les passes
        reel = read_json(path)  # relu À L'INSTANT de l'écriture
        fusion = fusionner(copies[rid], instantanes[rid], reel)
        if fusion is not None:
            ajoutes += len(set(_urls(fusion)) - set(_urls(reel)))
            write_json_if_changed(path, fusion)
        sans_lien += not _urls(fusion or reel)
    return ajoutes, sans_lien


# ===== avec les règles (2c-2b) ================================================
def _lisible(lecture: Any, rid: str, bilan: Any) -> bool:
    """Une lecture du réel utilisable ; absente, la carte est sautée sans signal (étapes 3 et 13)."""
    import liens_brouillon as lb
    if lecture.doc is None:
        if lecture.etat == "illisible":
            bilan.non_traitees.append((rid, "illisible"))
        return False
    champs = lb.champs_illisibles(lecture.doc)
    if champs:
        bilan.non_traitees.append((rid, lb.motif_champs(champs)))
    return not champs


def _traiter_carte(source_id: str, rid: str, path: Path, instantane: dict[str, Any], copie: Any,
                   etat: Any, bilan: Any) -> None:
    """Une carte (D2) : calcul, seconde lecture et recalcul s'il a changé, journaux, puis brouillon."""
    import liens_brouillon as lb
    import liens_journaux as lj
    if copie.doc is None:
        bilan.non_enrichies.append(rid)
        return
    premiere = lb._relire(path)
    if not _lisible(premiere, rid, bilan):
        return
    reel = premiere.doc
    res = lb.fusionner_selon_regles(source_id, rid, copie.doc, instantane, reel)
    if res.doc is not None:
        seconde = lb._relire(path)
        if not _lisible(seconde, rid, bilan):
            return
        if seconde.texte != premiere.texte:
            reel = seconde.doc
            res = lb.fusionner_selon_regles(source_id, rid, copie.doc, instantane, reel)
    if res.doc is not None:
        lj.ajouter_retraits(res.retraits, etat=etat)
        lj.ajouter_adresses(res.adresses, etat=etat)
        write_json_if_changed(path, res.doc)
    bilan.ajouter(res.bilan)
    bilan.ajoutes += res.ajoutes
    bilan.sans_lien += not _urls(res.doc or reel)


def _chercher_episode(source_id: str, guid: str, passes: Sequence[tuple[str, Passe]] | None,
                      illisibles: list[str], ids: set[str] | None = None, etrangeres: list[Any] | None = None) -> Any:
    """`chercher_episode` avec les règles : rend le `Bilan` de l'épisode (D10), pour les seules cartes de `ids` s'il est donné."""
    import liens_brouillon as lb
    import liens_journaux as lj
    bilan = lb.Bilan()
    lus = {rid: v for rid, v in _brouillons(source_id, guid, illisibles=illisibles).items() if ids is None or rid in ids}
    instantanes = {}
    for rid, (_p, doc) in lus.items():
        champs = lb.champs_illisibles(doc)  # règle C sur l'instantané (étape 1)
        if champs:
            bilan.non_traitees.append((rid, lb.motif_champs(champs)))
        else:
            instantanes[rid] = doc
    if instantanes:
        copies = _travailler_sur_copie(source_id, instantanes, _corpus_valide(source_id, regles=True),
                                       passes if passes is not None else _passes_par_defaut(), regles=True,
                                       bilan=bilan, etrangeres=etrangeres)
        etat = lj.etat_des_journaux()  # une fois par épisode (remarque 15)
        for rid, doc in instantanes.items():
            _traiter_carte(source_id, rid, lus[rid][0], doc, copies[rid], etat, bilan)
    bilan.fichiers = list(illisibles)
    return bilan


def chercher(source_id: str, notify: Notify, state: dict[str, Any], *,
             passes: Sequence[tuple[str, Passe]] | None = None) -> int:
    """Étape `chercher-liens` de la chaîne : sans verrou, page de relecture ouverte."""
    regles = actif()  # D8 : une erreur de lecture de `tools/.env` lève
    if regles:  # P4 : une erreur d'import lève ici, avant que l'état ne change
        import liens_brouillon  # noqa: F401
        import liens_journaux  # noqa: F401
    state.setdefault(ETAT, [])
    illisibles: list[str] | None = [] if regles else None
    for _path, episode in a_chercher(source_id, state, regles=regles, illisibles=illisibles):
        guid = episode["guid"]
        lignes: list[str] = []
        etrangeres: list[Any] = []  # une liste par épisode : la ligne ne reparaît pas sous le suivant
        try:
            if illisibles is None:
                ajoutes, sans_lien = chercher_episode(source_id, guid, passes, regles=regles, etrangeres=etrangeres)  # D8
            else:
                bilan = _chercher_episode(source_id, guid, passes, illisibles, etrangeres=etrangeres)
                ajoutes, sans_lien, lignes = bilan.ajoutes, bilan.sans_lien, bilan.lignes()
        except Exception as exc:  # noqa: BLE001 — l'épisode suivant doit passer.
            log.error("liens avant relecture impossibles pour %s : %s", guid, exc)
            continue
        if etrangeres:  # la même fonction que la finalisation (F2) ; sans adresse étrangère, le message est celui d'avant
            from finalisation_message import ligne_etrangeres
            lignes = [*lignes, ligne_etrangeres(etrangeres)]
        state[ETAT].append(guid)
        titre = episode.get("title") or guid
        suite = (f" ; {sans_lien} reco(s) encore sans lien, à compléter pendant la relecture."
                 if sans_lien else ".")
        notify("\n".join([f"🔗 « {titre} » : {ajoutes} lien(s) trouvé(s) avant la relecture{suite}", *lignes]))
    return 0


def purger_rejetes(source_id: str, ids: set[str], *, regles: bool = False,
                   ajoutes: Mapping[str, Iterable[str]] | None = None) -> int:
    """Retire les liens rejetés à la relecture qu'une passe aurait reposés.

    Avec les règles, les rejets se comparent par clé, dans le contexte de la
    carte (`liens_brouillon.purger`), et une forme équivalente à un rejet ne
    sort que si les passes l'ont ajoutée (`ajoutes`, `{id: adresses exactes}`) :
    ce que l'éditeur a gardé ou ajouté reste (D14 et D16, revues 1 et 3 de
    2c-2b, 14/11). Sans `ajoutes`, tout vient des passes. Une carte illisible,
    ou aux `links` mal formés, n'est pas écrite et se note au journal. Sans
    les règles, la comparaison par adresse exacte ignore `ajoutes`."""
    if regles:
        import liens_brouillon as lb
        return lb.purger_dossier(common.recos_dir_for(source_id), ids, ajoutes)
    retires = 0
    for path in common.recos_dir_for(source_id).glob("*.json"):
        doc = read_json(path)
        rejetes = set(doc.get(REJETES) or [])
        if doc.get("id") not in ids or not rejetes:
            continue
        gardes = [link for link in doc.get("links") or []
                  if not (isinstance(link, dict) and link.get("url") in rejetes)]
        if len(gardes) != len(doc.get("links") or []):
            retires += len(doc.get("links") or []) - len(gardes)
            if isinstance(doc.get("externalIds"), dict):  # R1 et T4 : l'identifiant de chaîne et l'ISBN suivent leur lien
                doc["externalIds"] = ids_sans_lien_retire(
                    doc["externalIds"], [x for x in doc["links"] if x not in gardes], gardes, doc.get(REJETES))
            doc["links"] = gardes
            write_json_if_changed(path, doc)
    return retires

