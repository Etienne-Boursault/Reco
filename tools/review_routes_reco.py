"""review_routes_reco.py — Routes de cycle de vie d'une reco (create/delete).

Extrait de review_routes.py (#M4 : garder chaque fichier sous 500 lignes).
`RecoCrudRoutesMixin` regroupe les routes /add-reco et /delete-reco (+ le
garde-fou backup) ; `review_routes.Handler` en hérite. Les deux fonctions
module `_allocate_new_reco` (importée de `nouvelle_reco.allouer`, qui suit la numérotation
de `noms_fichiers` et la garde d'écriture M-05 ; JUMELLE-A A3b, R-7, 1/12/2026 : une seule
règle, celle de la création de l'extraction) et `_assert_under_recos` servent /add-reco ;
`_allocate_new_reco` reste ré-exporté par review_routes pour la compat des tests et de
review_server.

Mixin pur : les méthodes s'appuient sur `self.source_id` + les helpers de
réponse de `BaseHandler` (`_send`, `_send_redirect`). Aucun état propre.
"""

from __future__ import annotations

import json as _json
import urllib.parse
from pathlib import Path

import bandeaux_v2
import liens_oeuvre as lo
import review_bandeaux
import review_bandeaux_v1
from common import (
    log,
    read_json,
    recos_dir_for,
    write_json_if_changed,
)
from depot_oeuvres import DepotJson
from lien_retire import retirer_lien
from nouvelle_reco import allouer as _allocate_new_reco
from reco_dedup_merge import BACKUP_DIR
from requalifier_mention import lire_mention
from review_handler_base import (
    _RE_GUID,
    _RE_RECO_ID,
    _reco_path,
)
from review_render import _load_groups, refresh_reco_in_cache


def _cartes_de_l_oeuvre(source_id: str, reco_id: str, reco: dict) -> tuple[str, list[tuple[str, dict]], dict | None]:
    """L'œuvre de la carte ouverte, ses cartes prises (la carte ouverte, lue à l'instant, comprise) et sa fiche.

    Un brouillon (aucune mention) n'a pas d'œuvre : la carte se juge seule, sous son identifiant (BV-4b-1, revue, tour 1, constat 6).
    Revue, tour 2, constat 3 : l'index lit tout le dossier ; une carte, une mention ou la fiche illisible (même d'une autre œuvre)
    ne doit pas bloquer tous les retraits. La lecture en défaut est journalisée (F4) et la carte ouverte se juge seule, sans fiche :
    c'est le comportement d'avant le contexte de l'œuvre, et la relecture n'écrit de toute façon que la carte ouverte.
    """
    mention = lire_mention(source_id, reco_id)
    oeuvre = mention.get("itemId") if mention else None
    if not isinstance(oeuvre, str) or not oeuvre:
        return reco_id, [(reco_id, reco)], None
    try:
        depot = DepotJson()
        mentions = depot.mentions(source_id)
        bruts = depot.cartes(source_id, [m["id"] for m in mentions if m.get("itemId") == oeuvre])
        lues = {i: doc for i, (_, doc) in bruts.items()} | {reco_id: reco}
        prises = [i for i, _ in lo.cartes_prises(mentions, lues, oeuvre)]
        cartes = [(i, lues[i]) for i in prises]
        if reco_id not in prises:
            cartes.append((reco_id, reco))
        return oeuvre, cartes, depot.lire_fiche(source_id, oeuvre)
    except ValueError as exc:  # `LectureEnPanne` en hérite
        log.warning("Retrait de lien (%s) : lecture de l'œuvre %s impossible (%s) : carte jugée seule", reco_id, oeuvre, exc)
        return oeuvre, [(reco_id, reco)], None


def _assert_under_recos(path: Path, source_id: str) -> bool:
    """#7 sécu — True si `path` résout sous `recos_dir_for(source_id)`.

    Defense in depth : nos chemins viennent déjà de `_reco_path` ou
    `_allocate_new_reco`, mais on garde la vérification explicite pour
    blinder contre une régression future (ex. user-supplied path).
    """
    try:
        root = recos_dir_for(source_id).resolve()
        return path.resolve().is_relative_to(root)
    except (OSError, ValueError):
        return False


class RecoCrudRoutesMixin:
    """Routes create/delete d'une reco (+ garde-fou backup au delete).

    Suppose `self.source_id` + les helpers de réponse de `BaseHandler`
    (`_send`, `_send_redirect`). Hérité par review_routes.Handler.
    """

    # Renseigné par BaseHandler.__init__ — déclaré ici pour les type-checkers.
    source_id: str

    def _handle_add_reco(self, data: dict) -> None:
        """POST /add-reco : crée un stub de reco vide rattaché à un épisode."""
        guid = self._guid_connu(data, "/add-reco")
        if guid is not None:
            self._creer_reco(guid, None, "Reco créée — complète les champs puis Sauvegarder.")

    def _handle_add_bandeau(self, data: dict) -> None:
        """POST /add-bandeau : crée la carte brouillon d'un bandeau lu à l'écran (PR-BANDEAUX, B5a).

        Le formulaire n'envoie que `guid`, `rang` et `debut` (un contrôle : la page périmée est refusée) : titre,
        minutage et `extractors` viennent du fichier des bandeaux, relu ici (`review_bandeaux.champs_carte`). Un refus revient sur l'épisode avec son message.
        """
        guid = self._guid_connu(data, "/add-bandeau")
        if guid is None:
            return
        # Sous `RECO_BANDEAUX=1` (JUMELLE-B, B3), la règle de la V1 refuse aussi un bandeau fondu ou rappelé ; coupé, d'avant.
        champs_carte = (review_bandeaux_v1 if bandeaux_v2.actif() else review_bandeaux).champs_carte
        champs, refus = champs_carte(self.source_id, guid, _load_groups(self.source_id)[2].get(guid, []),
                                     (data.get("rang") or [""])[0], (data.get("debut") or [""])[0])
        if champs is None:
            log.warning("POST /add-bandeau : refus (épisode %s) : %s", guid, refus)
            self._send_redirect(f"/ep?guid={urllib.parse.quote(guid)}"
                                f"&flash={urllib.parse.quote(refus)}&kind=error")
            return
        self._creer_reco(guid, champs, "Carte créée depuis le bandeau — complète les champs puis Sauvegarder.")

    def _guid_connu(self, data: dict, route: str) -> str | None:
        """Le guid du formulaire s'il est valide ET celui d'un épisode connu, sinon `None` après la redirection
        vers l'accueil.

        #6 sécu — `guid` validé via `_RE_GUID` AVANT toute lecture épisode.
        """
        guid = (data.get("guid") or [""])[0].strip()
        if not guid or not _RE_GUID.match(guid):
            log.warning("POST %s : guid manquant ou invalide « %s »", route, guid)
            self._send_redirect("/")
            return None
        _source, episodes, _g = _load_groups(self.source_id)
        if guid not in episodes:
            self._send_redirect("/")
            return None
        return guid

    def _creer_reco(self, guid: str, champs: dict | None, message: str) -> None:
        """Alloue la reco (`champs` prime sur le stub), la range dans le cache et redirige vers son édition.

        Seul le fichier créé entre dans le cache (`refresh_reco_in_cache`) ;
        les sorties anticipées n'ont rien écrit dans le dossier des recos.
        """
        # m2 (revue 2026-07-19) : reco_prefix() lève FileNotFoundError si la
        # config source est absente. Sans garde, /add-reco renvoyait un 500 +
        # stacktrace brute. On flashe un message actionnable à la place.
        try:
            new_id, new_path = _allocate_new_reco(self.source_id, guid, champs)
        except FileNotFoundError as exc:
            log.warning("add-reco : config source introuvable — %s", exc)
            self._send_redirect(
                f"/ep?guid={urllib.parse.quote(guid)}"
                f"&flash={urllib.parse.quote(f'Config source introuvable : {exc}')}"
                f"&kind=error"
            )
            return
        # #7 sécu — defense in depth : le nouveau fichier doit être sous
        # recos_dir_for(source_id). Si pas le cas, on supprime et on abort.
        if not _assert_under_recos(new_path, self.source_id):
            log.warning("add-reco : path hors recos_root (%s), abort", new_path)
            try:
                new_path.unlink()
            except OSError:
                pass
            self._send_redirect("/")
            return
        refresh_reco_in_cache(self.source_id, new_path)
        log.info("Reco créée : %s (episode %s, extracteurs %s)", new_id, guid,
                 (champs or {}).get("extractors", ["manual"]))
        loc = (f"/ep?guid={urllib.parse.quote(guid)}"
               f"&edit={urllib.parse.quote(new_id)}"
               f"&flash={urllib.parse.quote(message)}"
               f"&kind=info")
        self._send_redirect(loc)

    def _handle_delete_reco(self, data: dict) -> None:
        """POST /delete-reco : supprime DÉFINITIVEMENT le fichier JSON.

        #19 sécu — path containment : on vérifie que le chemin résout
        bien à l'intérieur du dossier reco de la source (defense in depth
        — `_reco_path` ne peut renvoyer qu'un fichier de ce dossier de
        toute façon, mais on garde la garde explicite).

        #13 sécu — un manifest récent référençant cet id peut faire
        "ressusciter" la reco via un undo postérieur. On le flash en
        warning si on détecte le cas.

        Seule la reco supprimée sort du cache (`refresh_reco_in_cache`).
        """
        reco_id = (data.get("id") or [""])[0]
        if not _RE_RECO_ID.match(reco_id):
            self._send_redirect("/")
            return
        path = _reco_path(self.source_id, reco_id)
        if path is None or not path.exists():
            self._send_redirect("/")
            return
        # #19 sécu — assert le path est bien sous recos_dir_for(source_id).
        recos_root = recos_dir_for(self.source_id).resolve()
        try:
            if not path.resolve().is_relative_to(recos_root):
                log.warning("delete-reco refusé : path hors recos_root (%s)", path)
                self._send(403, "Forbidden")
                return
        except (OSError, ValueError) as exc:
            log.warning("delete-reco : resolve %s a échoué : %s", path, exc)
            self._send_redirect("/")
            return
        try:
            guid = read_json(path).get("episodeGuid", "") or ""
        except (OSError, ValueError):
            guid = ""
        try:
            path.unlink()
        except OSError as exc:
            log.warning("Suppression refusée %s : %s", reco_id, exc)
            self._send_redirect("/")
            return
        refresh_reco_in_cache(self.source_id, path)
        log.info("Reco supprimée définitivement : %s", reco_id)
        flash_msg = f"Reco {reco_id} supprimée."
        # #13 sécu — warning si un backup récent référence cet id.
        if self._reco_id_in_recent_backup(reco_id):
            flash_msg += (" ⚠ Un backup récent référence cet id — "
                          "un undo postérieur pourrait la ressusciter.")
            kind = "warning"
        else:
            kind = "success"
        if guid:
            loc = (f"/ep?guid={urllib.parse.quote(guid)}"
                   f"&flash={urllib.parse.quote(flash_msg)}"
                   f"&kind={kind}")
        else:
            loc = "/"
        self._send_redirect(loc)

    def _reco_id_in_recent_backup(self, reco_id: str) -> bool:
        """#13 + #8 sécu — True si l'un des 20 derniers backups référence reco_id.

        Limiter aux 20 plus récents borne le coût pour les sources actives
        (sinon : O(N_backups) à chaque suppression de reco).
        """
        if not BACKUP_DIR.exists():
            return False
        dirs = sorted(
            (d for d in BACKUP_DIR.iterdir() if d.is_dir()), reverse=True,
        )[:20]
        for d in dirs:
            mf = d / "manifest.json"
            if not mf.exists():
                continue
            try:
                m = _json.loads(mf.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if m.get("source_id") != self.source_id:
                continue
            if reco_id == m.get("keep_id") or reco_id in (m.get("loser_ids") or []):
                return True
        return False


class LienRoutesMixin:
    """Route /retirer-lien : retirer un lien trouvé, sans qu'il revienne.

    Les liens sont cherchés avant la relecture (`liens_avant_relecture`) et
    affichés sur la carte. Retirer un lien faux l'ôte de `links` et note son
    URL dans `linksRejected` : ni la recherche suivante, ni les passes de la
    finalisation ne le reposeront (`purger_rejetes`).
    """

    source_id: str

    def _handle_retirer_lien(self, data: dict) -> None:
        reco_id = (data.get("id") or [""])[0]
        url = (data.get("url") or [""])[0].strip()
        if not _RE_RECO_ID.match(reco_id) or not url or len(url) > 2000:
            self._reply_post("", "", "error", "Requête invalide.", reco_id)
            return
        path = _reco_path(self.source_id, reco_id)
        if path is None or not path.exists():
            self._reply_post("", "", "error", "Reco introuvable.", reco_id)
            return
        reco = read_json(path)
        # BV-4b-1, T1 (9/12/2026) : la règle est partagée avec le /bord (`lien_retire`, F2). Revue, tour 1, constat 6 :
        # elle juge dans le contexte de l'œuvre, comme la construction (l'`itemId` de la carte, ses autres cartes
        # prises, sa fiche), mais la relecture n'écrit que la carte ouverte.
        try:
            oeuvre, cartes, fiche = _cartes_de_l_oeuvre(self.source_id, reco_id, reco)
            retrait = retirer_lien(oeuvre, url, cartes, fiche)
        except ValueError:
            self._reply_post(reco.get("episodeGuid", ""), "", "error",
                             "Carte illisible : lien non retiré.", reco_id)
            return
        if not retrait.trouve or reco_id not in retrait.cartes:
            self._reply_post(reco.get("episodeGuid", ""), "", "warning",
                             "Ce lien n'est plus sur la reco.", reco_id)
            return
        reco = retrait.cartes[reco_id]
        write_json_if_changed(path, reco)
        refresh_reco_in_cache(self.source_id, path)
        log.info("Lien retiré : %s → %s", reco_id, url)
        self._reply_post(reco.get("episodeGuid", ""), "Lien retiré.", "success",
                         "Lien retiré : il ne reviendra pas.", reco_id)
