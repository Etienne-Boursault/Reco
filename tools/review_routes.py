"""review_routes.py — Handlers HTTP métier du serveur de relecture.

Helpers _xxx sont privés au module. Exports publics dans __all__ uniquement.
La plomberie HTTP (sécurité, réponses, cache) vit dans review_handler_base.
"""

from __future__ import annotations

import copy
import urllib.parse
from collections.abc import Callable
from pathlib import Path
from typing import Any

import rattachement_relecture as rr
import review_requalif as _requalif
import review_undo as _undo
from common import (
    log,
    read_json,
    recos_dir_for,
)
from reco_dedup_merge import BACKUP_DIR
from review_actions import SAVE_ACTIONS, apply_review_action
from review_edit import apply_reenrich
from review_guests import handle_rename_guest as _handle_rename_guest_fn
from review_handler_base import (
    _MAX_POST_BYTES,
    _RE_GUID,
    _RE_RECO_ID,
    BaseHandler,
    _invalidate_reco_path_cache,
    _parse_post_data,
    _reco_path,
)
from review_hors_relecture import servir_hors_relecture
from review_rattachement import RattachementRoutesMixin, rattachements_de
from review_render import (
    _load_groups,
    _reco_card,
    _render_episode,
    _render_index,
    refresh_reco_in_cache,
)
from review_routes_edit import EditRoutesMixin
from review_routes_merge import MergeRoutesMixin

# _allocate_new_reco ré-exporté pour la compat (review_server + tests l'importent
# depuis review_routes) ; RecoCrudRoutesMixin fournit /add-reco et /delete-reco.
from review_routes_reco import (
    LienRoutesMixin,
    RecoCrudRoutesMixin,
    _allocate_new_reco,
)
from review_routes_table import TableRoutesMixin
from review_telemetrie import ReviewJournalMixin

__all__ = [
    "Handler",
    "_allocate_new_reco",
    "_cleanup_orphan_tmp_files",
]

# m4 (revue 2026-07-19) — actions POST /save autorisées. Toute autre valeur est
# rejetée (avant : retombait en `validate` silencieux). m3 — message de
# confirmation synthétisé par action (toast JSON + flash non-JS).
_SAVE_ACTIONS: frozenset[str] = SAVE_ACTIONS
_SAVE_FLASH: dict[str, str] = {
    "validate": "Validée.",
    "discard": "Écartée.",
    "citation": "Citation enregistrée.",
    "guest-work": "Marquée « leur œuvre ».",
}


def _cleanup_orphan_tmp_files(source_id: str) -> int:
    """#E + sécu #13 — Au démarrage, supprime les `*.tmp` orphelins.

    Un _atomic_write_json interrompu (crash, Ctrl+C) peut laisser un tmp
    derrière. On nettoie le dossier reco ET le dossier backup pour éviter
    qu'ils s'accumulent. Retourne le nombre de fichiers supprimés.
    """
    n = 0
    dirs_to_clean: list[Path] = []
    d = recos_dir_for(source_id)
    if d.exists():
        dirs_to_clean.append(d)
    if BACKUP_DIR.exists():
        dirs_to_clean.append(BACKUP_DIR)
    for d in dirs_to_clean:
        for p in d.rglob("*.tmp"):
            try:
                p.unlink()
                n += 1
            except OSError as exc:
                log.warning("Cleanup tmp %s impossible : %s", p, exc)
    if n:
        log.info("Cleanup démarrage : %d fichier(s) .tmp orphelin(s) supprimé(s)", n)
    return n


class Handler(EditRoutesMixin, RattachementRoutesMixin, MergeRoutesMixin, RecoCrudRoutesMixin, LienRoutesMixin,
              TableRoutesMixin, ReviewJournalMixin, BaseHandler):
    """Handler HTTP métier — assemble GET/POST sur les routes du review_server.

    Hérite de :
    - `EditRoutesMixin` (routes /edit, /consolidate et /undo-save — review_routes_edit) ;
    - `MergeRoutesMixin` (routes /merge-recos et /undo-merge — review_routes_merge) ;
    - `RecoCrudRoutesMixin` (routes /add-reco et /delete-reco — review_routes_reco) ;
    - `TableRoutesMixin` (routes /tableau, /curation, /accept-type —
      review_routes_table) ;
    - `BaseHandler` (plomberie : sécurité, réponses, cache).

    Ces mixins ont été extraits pour tenir chaque fichier sous 500 lignes (M4).
    """

    def do_GET(self) -> None:
        if servir_hors_relecture(self, "GET"):
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/":
            self._send(200, _render_index(self.source_id))
            return
        if parsed.path == "/doutes":
            # File de validation des incertitudes agent (cf. review_doubts).
            # `?edit=<id>` rend le formulaire d'édition inline dans la file
            # (retour à /doutes après save via #M3). L'id n'est utilisé qu'en
            # comparaison d'égalité (jamais réinjecté brut) → pas de risque XSS.
            from review_doubts import render_doubts
            qs = urllib.parse.parse_qs(parsed.query)
            edit_id = qs.get("edit", [None])[0]
            # Refonte perf 2026-07-21 : `?ep=<guid>` → un seul épisode ; sans
            # ce param → l'index léger des épisodes à revoir.
            ep_guid = qs.get("ep", [None])[0]
            # rev-render m3 — propager flash/kind (POST /save depuis /doutes
            # redirige avec ces params ; sans JS, la bannière est le seul retour).
            flash = qs.get("flash", [""])[0] or None
            kind = qs.get("kind", [""])[0]
            if kind not in ("success", "warning", "error", "info"):
                kind = "info"
            self._send(200, render_doubts(
                self.source_id, ep=ep_guid, edit_id=edit_id,
                flash=flash, flash_kind=kind))
            return
        if parsed.path == "/doublons":
            # Page de consolidation MANUELLE des doublons (cf. review_dedup_page).
            from review_dedup_page import render_dedup_page
            qs = urllib.parse.parse_qs(parsed.query)
            flash = qs.get("flash", [""])[0] or None
            kind = qs.get("kind", [""])[0]
            if kind not in ("success", "warning", "error", "info"):
                kind = "info"
            self._send(200, render_dedup_page(self.source_id, flash=flash,
                                              flash_kind=kind))
            return
        if parsed.path == "/tableau":
            # Tableau de pilotage des recos actives (cf. review_table) : une
            # ligne par reco, tri côté client, commentaire + coche persistés
            # dans le sidecar tools/output/curation/.
            self._handle_get_table(parsed.query)
            return
        if parsed.path == "/ep":
            self._handle_get_episode(parsed.query)
            return
        if parsed.path == "/card":
            # Fragment HTML d'une seule carte — pour le rafraîchissement
            # partiel côté JS après /edit ou /reenrich.
            qs = urllib.parse.parse_qs(parsed.query)
            reco_id = qs.get("id", [""])[0]
            self._send_card_fragment(reco_id)
            return
        if parsed.path == "/doubt-frag":
            # Fragment /doutes d'UNE reco (signalement OU formulaire d'édition)
            # pour swap AJAX in-place — « Corriger » sans recharger la page (le
            # lecteur vidéo garde sa pause). Retour utilisateur 2026-07-23.
            qs = urllib.parse.parse_qs(parsed.query)
            reco_id = qs.get("id", [""])[0]
            if not _RE_RECO_ID.match(reco_id):
                self._send_404()
                return
            edit = qs.get("edit", ["0"])[0] == "1"
            from review_doubts import render_doubt_fragment
            self._send(200, render_doubt_fragment(self.source_id, reco_id, edit))
            return
        self._send_404()

    def _handle_get_episode(self, query: str) -> None:
        qs = urllib.parse.parse_qs(query)
        guid = qs.get("guid", [""])[0]
        # m2 (revue 2026-07-19) : valider le FORMAT du guid en amont (défense en
        # profondeur). Un guid non vide au format invalide (espaces, >256 chars,
        # caractères d'injection) est rejeté avant tout rendu. Un guid vide passe
        # (comportement historique : page « épisode introuvable ») et un guid de
        # bon format mais inconnu suit son cours (rendu « introuvable »).
        if guid and not _RE_GUID.match(guid):
            log.warning("GET /ep : guid format invalide « %s »", guid)
            self._send_404()
            return
        edit_id = qs.get("edit", [""])[0] or None
        if edit_id and not _RE_RECO_ID.match(edit_id):
            edit_id = None  # garde-fou : format invalide → mode normal
        flash = qs.get("flash", [""])[0] or None
        kind = qs.get("kind", [""])[0]
        if kind not in ("success", "warning", "error", "info"):
            kind = "info"
        self._send(200, _render_episode(
            self.source_id, guid, edit_id, flash=flash, flash_kind=kind,
        ))

    def _send_card_fragment(self, reco_id: str) -> None:
        """Renvoie le HTML d'une carte seule (200) ou 404."""
        # #12 sécu — un Handler sans source_id ne devrait jamais arriver ici
        # (BaseHandler.__init__ raise déjà ValueError), mais on garde l'assert
        # explicite pour les tests qui poke directement la méthode.
        assert self.source_id, "_send_card_fragment requires source_id"
        if not _RE_RECO_ID.match(reco_id):
            self._send_404()
            return
        path = _reco_path(self.source_id, reco_id)
        if path is None:
            self._send_404()
            return
        reco = read_json(path)
        source, episodes, _groups = _load_groups(self.source_id)
        ep = episodes.get(reco.get("episodeGuid", ""))
        if not ep:
            self._send_404()
            return
        hosts = source.get("hosts", [])
        siblings = _groups.get(reco.get("episodeGuid", ""), [])
        self._send(200, _reco_card(
            reco, ep, hosts, self.source_id, siblings=siblings,
        ))

    def do_POST(self) -> None:
        if servir_hors_relecture(self, "POST"):
            return
        if not self._is_same_origin():
            log.warning("POST refusé : origine non admise")  # S-3 : un en-tête reçu n'entre pas au journal
            self._send(403, "Forbidden (cross-site)")
            return
        # #26 sécu — Content-Length peut être absent ou non-numérique.
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            log.warning("POST refusé : Content-Length non-numérique")
            self._send(400, "Bad Content-Length")
            return
        if length < 0:
            self._send(400, "Bad Content-Length")
            return
        if length > _MAX_POST_BYTES:
            log.warning("POST refusé : Content-Length=%d > %d", length, _MAX_POST_BYTES)
            self._send(413, "Payload too large")
            return
        data = _parse_post_data(self.rfile.read(length))
        route = urllib.parse.urlparse(self.path).path
        if route == "/activite":
            self._handle_activite(data)
            return
        # Avant/après sur disque : seules les écritures réussies sont journalisées.
        with self._journal_revue(route, data):
            self._router_post(route, data)

    def _router_post(self, route: str, data: dict) -> None:
        if route == "/rename-guest":
            self._handle_rename_guest(data)
            return
        if route == "/add-reco":
            self._handle_add_reco(data)
            return
        if route == "/add-bandeau":
            self._handle_add_bandeau(data)
            return
        if route == "/delete-reco":
            self._handle_delete_reco(data)
            return
        if route == "/rattachement":
            self._handle_rattachement(data)
            return
        if route == "/retirer-lien":
            self._handle_retirer_lien(data)
            return
        if route == "/merge-recos":
            self._handle_merge_recos(data)
            return
        if route == "/undo-merge":
            self._handle_undo_merge(data)
            return
        if route == "/undo-save":
            self._handle_undo_save(data)
            return
        if route == "/consolidate":
            self._handle_consolidate(data)
            return
        if route == "/curation":
            self._handle_curation(data)
            return
        if route == "/accept-type":
            self._handle_accept_type(data)
            return
        # M1 (revue 2026-07-19) : router les routes « reco » EXPLICITEMENT. Sans
        # ça, TOUTE route POST inconnue (même `POST /`) tombait dans le
        # `else: _save_status` → action par défaut `validate` → mutation
        # silencieuse de la reco `id=…` du body.
        if route not in ("/edit", "/reenrich", "/save"):
            self._send_404()
            return
        reco_id = (data.get("id") or [""])[0]
        if not _RE_RECO_ID.match(reco_id):
            log.warning("POST refusé : reco_id invalide « %s »", reco_id)
            self._reply_post("", "", "error", "ID invalide.", reco_id)
            return
        path = _reco_path(self.source_id, reco_id)
        guid, flash, kind = "", "", ""
        if path is None:
            pass  # path inconnu → redirige vers /
        elif route == "/edit":
            guid, flash, kind = self._dispatch_edit(path, reco_id, data)
        elif route == "/reenrich":
            guid, flash, kind = apply_reenrich(path, reco_id)
            refresh_reco_in_cache(self.source_id, path)
        else:
            guid, flash, kind = self._save_status(path, reco_id, data)
        self._reply_post(guid, flash, kind, flash, reco_id)

    def _referer_path(self) -> str:
        """Path du header Referer (ou "" si absent/illisible).

        #M3 — sert à `_reply_post` : quand un POST /save a été initié depuis la
        file des doutes (/doutes), on y retourne au lieu d'être éjecté vers /ep.
        Le Referer est déjà validé same-origin par `_is_same_origin` en amont
        du dispatch POST.
        """
        ref = self.headers.get("Referer")
        if not ref:
            return ""
        try:
            return urllib.parse.urlparse(ref).path
        except ValueError:
            return ""

    def _reply_post(self, guid: str, flash: str, kind: str,
                    message: str, reco_id: str) -> None:
        """Termine un POST : JSON si Accept JSON, sinon 303 PRG (fallback non-JS).

        #M3 — si le POST a été initié depuis /doutes (Referer path == /doutes),
        on redirige vers /doutes (avec flash) plutôt que vers /ep : la file des
        doutes se traite ainsi en un seul passage, sans éjection vers l'épisode
        à chaque validation. `/save` ne produit pas de flash propre → on en
        synthétise un pour confirmer que la reco a bien quitté la file.
        """
        if self._wants_json():
            self._send_json_post(guid, kind or "info", message, reco_id)
            return
        if self._referer_path() == "/doutes":
            # Refonte perf 2026-07-21 : on retourne à l'ÉPISODE en cours
            # (/doutes?ep=<guid>), pas à l'index global — on enchaîne les
            # doutes d'un même épisode sans recharger toute la file.
            doubt_flash = flash or "Traité — reco suivante."
            doubt_kind = kind or "success"
            loc = (f"/doutes?{f'ep={urllib.parse.quote(guid)}&' if guid else ''}"
                   f"flash={urllib.parse.quote(doubt_flash)}"
                   f"&kind={urllib.parse.quote(doubt_kind)}")
            self._send_redirect(loc)
            return
        if guid:
            loc = f"/ep?guid={urllib.parse.quote(guid)}"
            if flash:
                loc += (f"&flash={urllib.parse.quote(flash)}"
                        f"&kind={urllib.parse.quote(kind)}")
        else:
            loc = "/"
        self._send_redirect(loc)

    def _send_json_post(self, guid: str, kind: str, message: str,
                        reco_id: str) -> None:
        """Réponse JSON pour fetch côté client. Inclut le HTML de la carte
        fraîche pour permettre l'update partiel sans rechargement."""
        import json as _json
        # rev-render m4 (revue 2026-07-19) : dériver l'edit_origin du Referer.
        # Sans ça, la carte fraîche renvoyée à un fetch initié depuis /doutes
        # pointait son bouton Éditer vers /ep (au lieu de /doutes inline) —
        # incohérent avec le retour #M3.
        edit_origin = "/doutes" if self._referer_path() == "/doutes" else "/ep"
        garder = None
        if edit_origin == "/doutes":
            from review_doubts import section_for  # les seules cartes que /doutes affiche
            garder = section_for
        path = _reco_path(self.source_id, reco_id)
        # Après l'écriture, un mémo neuf pour la carte et les encadrés voisins (2b).
        with rr.une_requete():
            card_html, rattachements = self._apres_ecriture(
                path, guid, reco_id, edit_origin, garder)
        payload = {"kind": kind, "message": message, "card_html": card_html}
        if rattachements:
            payload["rattachements"] = rattachements
        self._send_json(_json.dumps(payload, ensure_ascii=False))

    def _apres_ecriture(self, path: Path | None, guid: str, reco_id: str,
                        edit_origin: str, garder: Callable[[dict], Any] | None = None,
                        ) -> tuple[str, dict[str, str]]:
        """La carte fraîche, et les encadrés de rattachement des autres cartes de l'épisode,
        filtrés par `garder` (celui de /doutes, ou aucun) que l'appelant décide.
        Un rattachement enregistré sur /doutes ne renvoie que les encadrés, le sien compris :
        la carte de la file n'est pas celle de la page épisode, et le lecteur ne se recharge pas."""
        filtre = {"garder": garder} if garder else {}
        if edit_origin == "/doutes" and self.path == "/rattachement":
            return "", rattachements_de(self.source_id, guid, "", **filtre)
        card_html = ""
        if path and guid:
            try:
                reco = read_json(path)
                source, episodes, groups = _load_groups(self.source_id)
                ep = episodes.get(reco.get("episodeGuid", ""))
                if ep:
                    # #29 review — passer `siblings` pour que les candidates
                    # "recommendedBy" reflètent le contexte épisode.
                    siblings = groups.get(reco.get("episodeGuid", ""), [])
                    card_html = _reco_card(
                        reco, ep, source.get("hosts", []), self.source_id,
                        siblings=siblings, edit_origin=edit_origin,
                    )
            except (OSError, ValueError, KeyError) as exc:
                # #12 sécu — différencier les erreurs "normales" (rebuild
                # silencieux, on renvoie kind/message seulement) des erreurs
                # imprévues (relance pour 500).
                log.warning("Rebuild card_html pour %s : %s", reco_id, exc)
        # 2b : un choix, une décision ou une correction change la finalisation à
        # blanc des autres cartes de l'épisode ; leurs encadrés suivent.
        return card_html, rattachements_de(self.source_id, guid, reco_id, **filtre)

    def _save_status(self, path: Path, reco_id: str,
                     data: dict) -> tuple[str, str, str]:
        """POST /save : validate / discard / citation / guest-work.

        Retourne `(guid, flash, kind)` :
          - `guid` : pour la redirection PRG (ou le contexte JSON) ;
          - `flash`/`kind` : message de confirmation (m3) ou d'erreur (m4).

        #2 review — pas de @_invalidates_reco_cache : on mute le contenu
        d'un fichier existant (même path, même id) → mise à jour ciblée du
        cache des groupes, sans tout relire.
        """
        # #14 sécu / #17 — single-pass : combine who/other et strip une fois.
        names = [n.strip() for n in (data.get("who", []) + data.get("other", []))
                 if n.strip()]
        recommended = " & ".join(dict.fromkeys(names))
        action = (data.get("action") or ["validate"])[0]
        reco = read_json(path)
        guid = reco.get("episodeGuid", "")
        etait_ecartee = reco.get("status") == "discarded"  # avant la décision (B4)
        # m4 (revue 2026-07-19) : une action inconnue ne retombe PLUS en `validate`
        # silencieux — flash d'erreur, SANS toucher la reco.
        if action not in _SAVE_ACTIONS:
            log.warning("POST /save refusé : action inconnue « %s »", action)
            return guid, "Action de sauvegarde inconnue.", "error"
        if refus := _requalif.refus(self.source_id, [reco_id]):
            return guid, refus, "error"
        # Instantané AVANT mutation : « ↩ Annuler » restaure l'état d'avant (2026-07-24).
        _undo.push_snapshot(self.source_id, reco_id, str(path),
                            copy.deepcopy(reco), label=action)
        self._apply_save_action(reco, action, recommended, reco_id)
        _requalif.ecrire_decision(self.source_id, path, reco, action, etait_ecartee=etait_ecartee)
        # Contenu muté : on relit CE fichier dans le cache des groupes (pas les ~3000
        # recos), sans dépendre de la granularité mtime du FS (cf. review_render).
        refresh_reco_in_cache(self.source_id, path)
        # m3 (revue 2026-07-19) : un flash succès, sans quoi ni le fetch JSON ni la
        # redirection non-JS ne confirmaient rien à l'utilisateur·rice.
        return guid, _SAVE_FLASH[action], "success"

    @staticmethod
    def _apply_save_action(reco: dict, action: str, recommended: str,
                           reco_id: str) -> None:
        """#16 review — décision HUMAINE : mute `reco` selon `action`.

        La mutation elle-même vit dans `review_actions.apply_review_action`,
        partagée avec `apply_verdicts.py` (verdicts d'agents).
        """
        # Une décision humaine (quelle qu'elle soit) sort la reco de la file des
        # doutes : `section_for` ignore désormais les recos `reviewedByHuman`.
        # Sans ça, une reco validée mais encore porteuse de flags (ou de faible
        # confiance) réapparaissait dans /doutes au rechargement (retour
        # utilisateur 2026-07-21).
        reco.setdefault("agentReview", {})["reviewedByHuman"] = True
        apply_review_action(reco, action, recommended, reco_id)

    def _handle_rename_guest(self, data: dict) -> None:
        """POST /rename-guest : délègue à review_guests.handle_rename_guest.

        #11 sécu — la validation du guid est faite côté handler métier
        (`_GUID_RE.match`), pas la peine de la dupliquer ici.
        """
        loc = _handle_rename_guest_fn(
            self.source_id, data,
            load_groups=_load_groups,
            reco_path=_reco_path,
            invalidate_cache=_invalidate_reco_path_cache,
        )
        self._send_redirect(loc)
