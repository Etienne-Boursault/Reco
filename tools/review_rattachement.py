"""review_rattachement.py — le rattachement d'une carte, à la relecture (PR-MC-outils-2, 2b).

Avec `RECO_RATTACHEMENT=1`, chaque carte pas encore publiée montre l'œuvre à
laquelle la finalisation la rattachera (`rattachement_relecture.proposer`, qui
lit le plan de la finalisation lancée sans écrire, REV2B A du 12/11) : la fiche
et ses épisodes publiés, « nouvelle œuvre », ou les fiches possibles d'un cas
ambigu, et ce que la finalisation refuserait. L'éditeur garde la proposition, la refuse, ou choisit une autre
fiche, parmi celles de même titre replié ou par son identifiant ; et, quand la
carte et la fiche diffèrent, la valeur du titre et du créateur à retenir, celle
de la carte par défaut (DV-03 B). `POST /rattachement` écrit ce choix sur la
carte ; la finalisation le suit. Changer de fiche remet le titre et le créateur
retenus à « carte » : l'écart montré était celui de l'ancienne fiche. Une carte
publiée dont l'alignement attend une reprise le montre, et peut l'abandonner.
Chaque enregistrement renvoie aussi les encadrés des autres cartes de l'épisode
(`rattachements_de`) : la finalisation à blanc a pu changer pour elles. Sans la
variable : rien ne s'affiche, la route répond 404.

Chaque requête de la relecture calcule une seule fois l'état du registre, les
mentions et la finalisation à blanc de l'épisode (`rattachement_relecture.une_requete`),
quel que soit le nombre de cartes.

Mixin pur, sur le modèle de `review_routes_edit` : `self.source_id`,
`self._reply_post` et `self._send_404`.
"""
from __future__ import annotations

import html
from collections.abc import Callable
from typing import Any

import rattachement_relecture as rr
import reprise_v1
from common import log, read_json, write_json_if_changed
from domain.registre_oeuvres import ClonePartiel
from review_handler_base import _RE_RECO_ID, _reco_path
from review_render import refresh_reco_in_cache

_CHAMPS = {"title": ("titre", "Titre"), "creator": ("createur", "Créateur")}


def _fiche_html(f: rr.Fiche) -> str:
    createur = f", {html.escape(f.createur)}" if f.createur else ""
    if f.id.startswith(reprise_v1.PREFIXE):  # PRIMP-D12 (C1b-2) : une fiche du clone de la V1, qui naîtra à la finalisation
        return f"« {html.escape(f.titre)} »{createur} — fiche de la V1, {html.escape(f.id[len(reprise_v1.PREFIXE):])}, pas encore dans la V2"
    episodes = f"{f.episodes} épisode{'s' if f.episodes > 1 else ''} publié{'s' if f.episodes > 1 else ''}"
    return f"« {html.escape(f.titre)} »{createur} — {html.escape(f.id)}, {episodes}"


def _radio(nom: str, valeur: str, texte: str, coche: bool) -> str:
    return (f'<label class="rattachement-choix"><input type="radio" name="{nom}" value="{html.escape(valeur)}"'
            f'{" checked" if coche else ""}> {texte}</label>')


def _form(rid: str, retenu: str, contenu: str, bouton: str) -> str:
    return (f'<form method="post" action="/rattachement" class="rattachement" data-rattachement-de="{rid}">'
            # `data-rattachement` : dans une grappe, ce champ n'est pas celui de la carte (review_client.js).
            f'<input type="hidden" name="id" value="{rid}" data-rattachement>'
            f'<input type="hidden" name="retenue" value="{html.escape(retenu)}">'
            f'{contenu}<button type="submit">{bouton}</button></form>')


def _reprise(r: dict, rid: str, source_id: str) -> str:
    """Une carte publiée dont l'alignement de la fiche attend une reprise : ce que
    la chaîne réécrira, et de quoi l'abandonner s'il ne se fait plus."""
    # Une carte écartée n'est pas reprise : la finalisation efface sa note sans rien écrire.
    if (en_attente := rr.attente(source_id, r)) is None:
        return ""
    valeurs, refus = en_attente
    liste = "".join(f", {_CHAMPS[c][1].lower()} « {html.escape(v or '—')} »" for c, v in valeurs.items())
    suite = (f"La reprise sera refusée : {html.escape(refus)} ; abandonne-la, ou corrige la fiche ou ses cartes."
             if refus else "La chaîne la reprend à son prochain passage.")
    return _form(rid, rr.PROPOSITION, f'<p class="rattachement-titre">Alignement de la fiche '
                 f'{html.escape(rr.choix_de(r)["oeuvre"])} en attente{liste}. {suite} '
                 "Abandonné, la fiche et ses cartes gardent ce qu’elles portent.</p>"
                 f'<input type="hidden" name="choix" value="{rr.PROPOSITION}">', "Abandonner cet alignement")


def _retenu(p: rr.Proposition, choix: dict | None, voisine: str | None) -> str:
    """La valeur cochée : « Enregistrer » sans rien changer garde ce que la finalisation fera."""
    if voisine is not None:
        return voisine
    if choix and p.retenue is not None:  # un choix fusionné depuis : la fiche gardée (R-ID-2)
        return p.retenue.id
    if choix:
        return str(choix["oeuvre"])
    if p.fiche is not None:
        return p.fiche.id
    return "" if p.action.startswith("ambigu") else rr.NOUVELLE


def render_rattachement(r: dict, source_id: str) -> str:
    """Le bloc de rattachement d'une carte ; vide sans la variable, ou pour une
    carte publiée sans alignement en attente. Un registre incalculable le dit au
    lieu de proposer."""
    if not rr.actif():
        return ""
    rid = html.escape(str(r.get("id") or ""))
    try:  # l'alignement en attente lit aussi la fiche et le registre : ses erreurs se disent de même
        p = rr.proposer(source_id, r)
        reprise = _reprise(r, rid, source_id) if p is None else ""
    except (ClonePartiel, RuntimeError, OSError, ValueError) as exc:
        return (f'<p class="rattachement erreur" data-rattachement-de="{rid}">Rattachement indisponible : '
                f'{html.escape(str(exc))}</p>')
    if p is None:
        return reprise
    choix = rr.choix_de(rr.sans_reprise(r))
    voisine = p.action == "nouvelle-voisine"  # la même œuvre neuve qu'une carte traitée avant : ni écart, ni choix
    # Une voisine qui porte elle-même « Nouvelle œuvre » le garde : l'enregistrer tel quel ne l'efface pas.
    meme = rr.NOUVELLE if choix and choix["oeuvre"] == rr.NOUVELLE else rr.PROPOSITION
    retenu = _retenu(p, choix, meme if voisine else None)
    if p.refus is not None:
        entete = f"La finalisation refuserait cette carte : {html.escape(p.refus)} ; change le rattachement ou la valeur retenue"
    elif voisine:
        entete = (f"Nouvelle œuvre, la même que la carte {html.escape(p.depuis or '')} (même titre et même créateur, "
                  "traitée avant celle-ci)" + "".join(f" ; elle prendra le {_CHAMPS[c][1].lower()} « {html.escape(v or '—')} »"
                                                     for c, (_carte, v) in p.ecarts.items()))
    elif choix and choix["oeuvre"] == rr.NOUVELLE_SEULE:
        entete = "Nouvelle œuvre, distincte des cartes de même titre, comme tu l’as choisi"
    elif choix and choix["oeuvre"] == rr.NOUVELLE:
        entete = "Nouvelle œuvre, comme tu l’as choisi" + (f" ; proposée : {_fiche_html(p.fiche)}" if p.fiche else "")
    elif choix and str(choix["oeuvre"]).startswith(reprise_v1.PREFIXE) and p.retenue is None:  # PRIMP-D12 : pas encore une fiche
        # F-6 : une fois écrite (finalisation coupée, EM-6), `p.retenue` la porte et les cas suivants la nomment.
        v1 = next((f for f in p.candidats if f.id == choix["oeuvre"]), None)  # absente : choisie par son identifiant
        entete = (f"Rattachée à {_fiche_html(v1) if v1 else 'la fiche de la V1 ' + html.escape(choix['oeuvre'])}, "
                  "comme tu l’as choisi ; la finalisation la créera dans la V2 sous son identifiant")
    elif choix and p.retenue is not None and p.retenue.id != str(choix["oeuvre"]).removeprefix(reprise_v1.PREFIXE):  # R-ID-2
        entete = f"Rattachée à {_fiche_html(p.retenue)}, qui a absorbé la fiche choisie, {html.escape(str(choix['oeuvre']).removeprefix(reprise_v1.PREFIXE))}"
    elif choix and p.retenue is not None:
        entete = f"Rattachée à {_fiche_html(p.retenue)}, comme tu l’as choisi"
    elif p.fiche is not None:
        entete = f"Rattachée à {_fiche_html(p.fiche)}"
        if p.action == "rattacher-fusionnee":
            entete += f", qui a absorbé {html.escape(p.depuis or '')}"
    elif p.action == "ambigu":
        entete = "Plusieurs fiches possibles : choisis celle de cette carte"
    elif p.action == "emettre-signale":
        entete = (f"Nouvelle œuvre : aucune fiche vivante ne porte ce titre et ce créateur, "
                  f"mais une fiche retirée les portait ({html.escape(p.depuis or '')})")
    else:
        entete = "Nouvelle œuvre : aucune fiche ne porte ce titre et ce créateur avec un type commun"
    if p.refus is None and not voisine:  # retenu sur une autre carte de l'épisode
        entete += "".join(f" ; la finalisation lui donnera le {_CHAMPS[c][1].lower()} « {html.escape(v or '—')} »"
                          for c, v in p.prendra.items())
    options = [_radio("choix", meme, f"La même œuvre que la carte {html.escape(p.depuis or '')}", True)
               ] if voisine else []
    options += [_radio("choix", p.fiche.id, _fiche_html(p.fiche), retenu == p.fiche.id)] if p.fiche else []
    options += [_radio("choix", f.id, _fiche_html(f), retenu == f.id) for f in p.candidats]
    connus = {p.fiche.id if p.fiche else "", *(f.id for f in p.candidats), rr.NOUVELLE, rr.NOUVELLE_SEULE, rr.PROPOSITION}
    if voisine:  # « Nouvelle œuvre » sépare alors la carte de sa voisine
        options.append(_radio("choix", rr.NOUVELLE_SEULE, f"Nouvelle œuvre, distincte de la carte "
                              f"{html.escape(p.depuis or '')}", False))
    else:
        if p.action != "ambigu-neuves":  # entre deux fiches neuves, elle en rejoindrait une : seule « distincte » sépare
            options.append(_radio("choix", rr.NOUVELLE, "Nouvelle œuvre", retenu == rr.NOUVELLE))
        if retenu == rr.NOUVELLE_SEULE or p.action == "ambigu-neuves":  # entre deux fiches neuves : s'en séparer
            options.append(_radio("choix", rr.NOUVELLE_SEULE, "Nouvelle œuvre, distincte des cartes de même titre",
                                  retenu == rr.NOUVELLE_SEULE))
    autre = retenu if retenu not in connus else ""
    options.append(_radio("choix", "autre", "Une autre fiche :", bool(autre))
                   + f' <input type="text" name="autre" value="{html.escape(autre)}" placeholder="identifiant" aria-label="Identifiant de la fiche">')
    ecarts = []
    if p.retenue is not None and p.retenue != p.fiche and p.ecarts:
        ecarts.append(f'<p class="rattachement-retenue">Écart avec la fiche retenue, {_fiche_html(p.retenue)} :</p>')
    for champ, (carte, fiche) in ({} if voisine else p.ecarts).items():
        cle, nom = _CHAMPS[champ]
        garde = choix[cle] if choix else "carte"
        ecarts.append(f'<fieldset class="rattachement-ecart"><legend>{nom}</legend>'
                      + _radio(cle, "carte", f"« {html.escape(carte or '—')} » (la carte)", garde == "carte")
                      + _radio(cle, "fiche", f"« {html.escape(fiche or '—')} » (la fiche)", garde == "fiche")
                      + "</fieldset>")
    return _form(rid, retenu, f'<p class="rattachement-titre">{entete}.</p>'
                 f'<fieldset><legend>Rattacher à</legend>{"".join(options)}</fieldset>{"".join(ecarts)}',
                 "Enregistrer le rattachement")


def rattachements_de(source_id: str, guid: str, sauf: str,
                     garder: Callable[[dict], Any] = lambda _c: True) -> dict[str, str]:
    """Les encadrés des autres cartes de l'épisode, après une écriture (l'appelant
    ouvre un mémo neuf, partagé avec la carte renvoyée) ; aucun si les cartes ne
    se lisent pas : l'écriture est faite, la page garde ses encadrés."""
    if not (rr.actif() and guid):
        return {}
    try:
        cartes = rr.cartes_episode(source_id, guid)
    except (OSError, ValueError) as exc:
        log.warning("Encadrés de rattachement de %s non recalculés : %s", guid, exc)
        return {}
    return {str(c["id"]): render_rattachement(c, source_id) for c in cartes
            if c.get("id") and c["id"] != sauf and garder(c)}


class RattachementRoutesMixin:
    """`POST /rattachement` : écrit sur la carte le choix de l'éditeur ; et, pour
    toute requête, le calcul unique du rattachement (`une_requete`)."""

    def handle_one_request(self) -> None:
        with rr.une_requete():
            super().handle_one_request()  # type: ignore[misc]

    def _handle_rattachement(self, data: dict) -> None:
        if not rr.actif():
            self._send_404()
            return
        reco_id = (data.get("id") or [""])[0]
        path = _reco_path(self.source_id, reco_id) if _RE_RECO_ID.match(reco_id) else None
        if path is None:
            self._reply_post("", "Carte introuvable.", "error", "Carte introuvable.", reco_id)
            return
        lu = lambda nom, defaut="": ((data.get(nom) or [defaut])[0] or defaut).strip()
        # Un identifiant tapé dans « Une autre fiche » vaut choix, sauf si l'éditeur a
        # coché autre chose que ce que la page cochait.
        choix = lu("autre") if lu("autre") and lu("choix") in ("autre", "", lu("retenue")) else lu("choix")
        choix = "" if choix == "autre" else choix
        # L'écart montré était celui de la fiche retenue à l'affichage : une autre
        # fiche repart de la valeur de la carte, et la page montre son écart.
        titre, createur = (lu("titre", "carte"), lu("createur", "carte")) if choix == lu("retenue") else ("carte", "carte")
        guid = ""
        try:
            reco = read_json(path)
            guid = str(reco.get("episodeGuid") or "")
            rr.poser_choix(self.source_id, reco, choix, titre, createur)
            write_json_if_changed(path, reco)
        except (OSError, ValueError) as exc:
            self._reply_post(guid, f"Rattachement non enregistré : {exc}.", "error", f"Rattachement non enregistré : {exc}.", reco_id)
            return
        refresh_reco_in_cache(self.source_id, path)
        log.info("Rattachement %s : %s", reco_id, reco.get(rr.CHAMP))
        self._reply_post(guid, "Rattachement enregistré.", "success", "Rattachement enregistré.", reco_id)
