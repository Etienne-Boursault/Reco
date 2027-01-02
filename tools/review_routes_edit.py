"""review_routes_edit.py — « Corriger » (/edit), « Consolider » (/consolidate) et « ↩ Annuler » (/undo-save).

Extrait de review_routes.py (#M4 : garder chaque fichier sous 500 lignes), quand
ces deux routes ont appris à écrire l'œuvre (PR-MC-outils-2, 2a) : avec
`RECO_OEUVRE_RELECTURE=1`, une carte publiée corrigée écrit sa fiche et ses
autres cartes par `ecrire_oeuvre`, avant la carte elle-même. Un refus de la
commande n'écrit rien et le dit ; une écriture partielle le dit aussi, et
« ↩ Annuler » la défait. Sans la variable, rien ne change.

Mixin pur : les méthodes s'appuient sur `self.source_id`, `self._referer_path`,
`self._send_redirect` (BaseHandler) et `self._apply_save_action` (Handler).
"""
from __future__ import annotations

import copy
import urllib.parse
from pathlib import Path

import review_requalif as _requalif
import review_undo as _undo
from common import log, read_json
from ecrire_oeuvre import CorrectionPartielle
from ecrire_oeuvre import actif as _oeuvre_active
from review_actions import SAVE_ACTIONS as _SAVE_ACTIONS
from review_edit import apply_edit, retour_edition
from review_handler_base import _RE_RECO_ID, _invalidate_reco_path_cache, _reco_path
from review_render import refresh_reco_in_cache


def _guid(path: Path) -> str:
    try:
        return str(read_json(path).get("episodeGuid") or "")
    except (OSError, ValueError):
        return ""


def _libelle_edit(data: dict) -> str:
    """« edit », ou « edit:<décision> » quand la correction en porte une : « ↩ Annuler » sait ainsi
    qu'elle a pu revalider la carte."""
    action = (data.get("action") or [""])[0]
    return f"edit:{action}" if action in _SAVE_ACTIONS else "edit"


class EditRoutesMixin:
    """Les routes de la relecture qui corrigent une carte."""

    def _dispatch_edit(self, path: Path, reco_id: str,
                       data: dict) -> tuple[str, str, str]:
        """Branche /edit : applique + log + flash succès/erreur."""
        # Instantané PRÉ-édition, empilé seulement si l'édition RÉUSSIT : « ↩ Annuler »
        # restaure l'état d'avant « Corriger » (retour utilisateur 2026-07-24).
        from_doutes = self._referer_path() == "/doutes"
        if refus := _requalif.refus(self.source_id, [reco_id]):
            return _guid(path), refus, "error"
        pre_edit = mention_avant = oeuvre_avant = None
        if from_doutes:
            try:
                pre_edit = copy.deepcopy(read_json(path))
                mention_avant = _requalif.instantane(self.source_id, reco_id)
                oeuvre_avant = _requalif.instantane_oeuvre(self.source_id, reco_id)
            except (OSError, ValueError):
                pre_edit = None
        partielle = None
        try:
            ok, guid = apply_edit(path, data, avertissements=(avis := []))  # R4 B : un refus de date se voit
        except _requalif.CorrectionRefusee as exc:
            log.warning("Correction %s refusée : %s", reco_id, exc)
            return _guid(path), f"Rien n'a été enregistré : {exc}.", "error"
        except CorrectionPartielle as exc:
            log.warning("Correction %s partielle : %s", reco_id, exc)
            ok, guid, partielle = True, _guid(path), str(exc)
        if not ok:
            guid = _guid(path)
            title_raw = (data.get("title") or [""])[0].strip()
            if not title_raw:
                flash = "Modification refusée : titre vide."
            else:
                flash = ("Modification refusée : type manquant ou "
                         "inconnu (sélectionne au moins un type).")
            return guid, flash, "error"
        if from_doutes and pre_edit is not None:
            # L'œuvre avant et après : « ↩ Annuler » ne défait que ce que la correction a changé.
            apres = _requalif.instantane_apres(self.source_id, reco_id, path, oeuvre_avant, partielle is not None)
            oeuvre = None if oeuvre_avant is None else {"avant": oeuvre_avant, "apres": apres}
            _undo.push_snapshot(self.source_id, reco_id, str(path),
                                pre_edit, label=_libelle_edit(data), mention=mention_avant, oeuvre=oeuvre)
        if partielle is not None:
            refresh_reco_in_cache(self.source_id, path)
            return guid, (f"Correction partielle : {partielle}. Rejoue la correction, "
                          "ou « ↩ Annuler »."), "error"
        # Sur /doutes, « Corriger » est une décision humaine TERMINALE : la reco corrigée
        # QUITTE la file. Les radios de TYPE (name="action") du formulaire appliquent ce
        # type EN PLUS de la correction (retour 2026-07-24). Sans radio (/ep, ancien
        # client), juste le marqueur reviewedByHuman quand on venait de /doutes, sinon
        # la reco réapparaîtrait au rechargement malgré la correction (retour 2026-07-21).
        action, erreur = (data.get("action") or [None])[0], None
        if action in _SAVE_ACTIONS or from_doutes:
            try:
                reco = read_json(path)
                etait_ecartee = reco.get("status") == "discarded"  # avant la décision (B4)
                if action in _SAVE_ACTIONS:
                    recby = str(reco.get("recommendedBy") or "").strip()
                    self._apply_save_action(reco, action, recby, reco_id)
                else:
                    reco.setdefault("agentReview", {})["reviewedByHuman"] = True
                erreur = _requalif.decider(self.source_id, path, reco,
                                           action if action in _SAVE_ACTIONS else None,
                                           etait_ecartee=etait_ecartee)
            except (OSError, ValueError) as exc:
                log.warning("post-édition %s : %s", reco_id, exc)
                if action in _SAVE_ACTIONS:  # une vraie décision ; le seul marqueur reste au mieux
                    erreur = f"Correction enregistrée, mais pas la décision : {exc}."
            if erreur and action in _SAVE_ACTIONS:  # l'œuvre a suivi la carte telle que la décision la laissait
                erreur += " Rejoue la décision : la correction a été écrite en la supposant faite."
        # Un seul rafraîchissement pour toutes les écritures : si l'œuvre a réécrit
        # d'autres cartes, le cache le voit et se reconstruit en entier.
        refresh_reco_in_cache(self.source_id, path)
        log.info("Édité : %s", reco_id)
        return (guid, erreur, "error") if erreur else (guid, *retour_edition(avis))

    def _handle_consolidate(self, data: dict) -> None:
        """POST /consolidate (page /doublons) : garde les recos COCHÉES du cluster
        (avec leur type + titre corrigé), écarte les autres. reviewedByHuman posé
        partout (décision humaine). Le recommendedBy existant est préservé.
        Avec RECO_OEUVRE_RELECTURE=1, un titre corrigé sur une carte publiée va
        aussi sur sa fiche et ses autres cartes ; un refus arrête la consolidation.
        Un titre est corrigé s'il diffère de celui que la carte avait avant la
        consolidation : deux cartes d'une même œuvre dans le groupe ne se
        défont pas l'une l'autre."""
        from review_render import _GROUPS_CACHE
        members = data.get("member", [])
        keep = set(data.get("keep", []))
        if refus := _requalif.refus(self.source_id, members):
            return self._send_redirect(f"/doublons?flash={urllib.parse.quote(refus)}&kind=error")
        chemins = {rid: p for rid in members if _RE_RECO_ID.match(rid) and (p := _reco_path(self.source_id, rid))}
        titres = {rid: read_json(p).get("title") for rid, p in chemins.items()}
        n_keep = n_disc = 0
        faites: list[str] = []
        # Les cartes écartées d'abord : une carte gardée qui écrit l'œuvre ne les
        # compte plus parmi ses copies, quel que soit l'ordre du formulaire.
        revalidees: list[str] = []
        for rid, path in sorted(chemins.items(), key=lambda kv: kv[0] in keep):
            reco = read_json(path)
            avant = copy.deepcopy(reco)
            # Revalidée, elle s'annule : sa mention et son œuvre se photographient avant toute écriture.
            revalidee = rid in keep and avant.get("status") == "discarded"
            mention_avant = oeuvre_avant = None
            try:  # illisibles : la commande le dira ; l'annulation ne rendra que la carte
                mention_avant = _requalif.instantane(self.source_id, rid) if revalidee else None
                oeuvre_avant = _requalif.instantane_oeuvre(self.source_id, rid) if revalidee else None
            except (OSError, ValueError) as exc:
                log.warning("Consolider %s : instantané incomplet (%s)", rid, exc)
            if rid in keep:
                new_title = (data.get(f"title_{rid}") or [""])[0].strip()
                if new_title and new_title != titres[rid]:
                    reco["title"] = new_title
                try:
                    _requalif.ecrire_oeuvre_de(self.source_id, path, reco, ecartee=False)  # gardée : validée ensuite
                except (_requalif.CorrectionRefusee, CorrectionPartielle) as exc:
                    _GROUPS_CACHE.pop(self.source_id, None)
                    deja = f" ; déjà consolidées : {', '.join(faites)}" if faites else ""
                    flash = f"Consolidation arrêtée sur {rid} : {exc}{deja}."
                    return self._send_redirect(f"/doublons?flash={urllib.parse.quote(flash)}&kind=error")
                action = (data.get(f"type_{rid}") or ["validate"])[0]
                if action not in _SAVE_ACTIONS or action == "discard":
                    action = "validate"
                existing = str(reco.get("recommendedBy") or "").strip()
                self._apply_save_action(reco, action, existing, rid)
                n_keep += 1
            else:
                self._apply_save_action(reco, "discard", "", rid)
                n_disc += 1
            _requalif.ecrire_decision(self.source_id, path, reco, action if rid in keep else "discard",
                                      etait_ecartee=avant.get("status") == "discarded")
            if revalidee:  # elle reprend sa fiche ; « ↩ Annuler » rend la carte, sa mention et ce que l'œuvre a reçu
                apres = _requalif.instantane_apres(self.source_id, rid, path, oeuvre_avant)
                _undo.push_snapshot(self.source_id, rid, str(path), avant, label="consolidate", mention=mention_avant,
                                    oeuvre=None if oeuvre_avant is None else {"avant": oeuvre_avant, "apres": apres})
                revalidees.append(rid)
            faites.append(rid)
        _GROUPS_CACHE.pop(self.source_id, None)
        log.info("Consolidé : %d gardée(s), %d écartée(s)", n_keep, n_disc)
        flash = f"Consolidé : {n_keep} gardée(s), {n_disc} écartée(s)." + (
            f" Écartée(s) entre-temps, revalidée(s) : {', '.join(revalidees)}"
            + (" ; publiée, chacune reprend sa fiche" if _oeuvre_active() else "")
            + " ; « ↩ Annuler » ci-dessous les rend, la dernière d'abord." if revalidees else "")
        self._send_redirect(
            f"/doublons?flash={urllib.parse.quote(flash)}&kind=success")

    def _handle_undo_save(self, data: dict) -> None:
        """POST /undo-save : dépile la dernière décision de relecture (Valider /
        Citation / Leur œuvre / Pas une reco, ou « Corriger ») et restaure la
        reco à son état d'avant. Elle réapparaît alors dans la file des doutes.

        Retour utilisateur 2026-07-24 : « un bouton retour pour annuler une
        validation faite par erreur ». Réponse JSON pour le client AJAX (qui
        recharge la page pour ré-afficher la reco), sinon 303 PRG.
        """
        attendu = (data.get("attendu") or [None])[0]  # le bouton de /doublons nomme l'entrée qu'il défait
        haut = _undo.dessus(self.source_id) if attendu else None
        if attendu and (haut is None or haut["label"] != "consolidate" or haut["reco_id"] != attendu):
            msg = f"La dernière décision n’est plus la consolidation de {attendu} : rien n’est annulé."
            return self._send_redirect(f"/doublons?flash={urllib.parse.quote(msg)}&kind=warning")
        result = _undo.pop_and_restore(self.source_id)
        restored = bool(result.get("restored"))
        reco_id = result.get("reco_id", "")
        # La restauration réécrit le fichier de CETTE reco à son chemin d'origine
        # → mise à jour ciblée du cache ; sinon (rien restauré, chemin inconnu)
        # invalidation complète, comme avant.
        path = _reco_path(self.source_id, reco_id) if restored and reco_id else None
        if path is not None:
            refresh_reco_in_cache(self.source_id, path)
        else:
            _invalidate_reco_path_cache(self.source_id)
        guid = result.get("guid", "")
        if restored:
            msg, kind = f"Annulé : {reco_id} rétablie.", "success"
        else:
            motif = result.get("motif")
            msg, kind = (f"Annulation impossible : {motif}. L’instantané reste, l’annulation peut se rejouer.", "error") \
                if motif else ("Rien à annuler.", "warning")
        if self._wants_json():
            import json as _json

            import rattachement_relecture as rr
            from review_rattachement import rattachements_de
            with rr.une_requete():  # 2b : les encadrés des autres cartes suivent la carte rétablie
                # /doutes se recharge après une annulation : les encadrés n'y serviraient pas.
                rattachements = (rattachements_de(self.source_id, guid, reco_id)
                                 if restored and self._referer_path() != "/doutes" else {})
            self._send_json(_json.dumps({
                "kind": kind, "message": msg,
                "restored": restored, "reco_id": reco_id,
                **({"rattachements": rattachements} if rattachements else {}),
            }, ensure_ascii=False))
            return
        loc = "/doutes"
        if self._referer_path() == "/doublons":  # le bouton de « Consolider » y ramène
            loc = "/doublons"
        elif guid:
            loc = f"/doutes?ep={urllib.parse.quote(guid)}"
        sep = "&" if "?" in loc else "?"
        loc += (f"{sep}flash={urllib.parse.quote(msg)}"
                f"&kind={urllib.parse.quote(kind)}")
        self._send_redirect(loc)
