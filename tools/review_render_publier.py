"""review_render_publier.py — les pages de l'écran « Publier » (PR-07b-2, tranche 2.2, 22/11 ; `03` § 5).

- `page_connexion(message)` : le formulaire du mot de passe (A7, et les 401 et 429 de la garde).
- `page_ecran(etat, avis, actualiser, mot_de_passe_faux)` (PR-07b-6, tranche 6.2, 23/11 ; plan
  PR-07b § 1.6) : des données de l'écoute vers du HTML, sans rien lire ni appeler. `etat` est le
  corps de `/ecran` (`{ecran, vue, actualisation}`, `client_publieur.appeler`), `avis` une `Reponse`.
  - PR07b-D35 : la vue montrée est celle que `/ecran` a rendue, la préparation nommée, et elle seule ;
    le script qui poste une fois `/publier/actualiser` n'est rendu que si l'appelant le demande.
  - PR07b-D17, D31 : « Approuver et publier » porte le nom, le `lotSha256` complet et l'arrivée de la
    vue affichée, et un champ du mot de passe ; il ne paraît que si le départ de la vue est C (sans C,
    le départ vide d'une `premiere`, la règle d'`approbations.ts`) et son arrivée une autre empreinte,
    jamais sous un blocage ni pendant un envoi. Ce n'est qu'un affichage : `publier-ecran` rejuge tout.
  - PR07b-D27 : le résumé de l'approbation se compose des comptes, jamais d'un texte libre ; depuis
    PR07bR-D12 (S-8, 23/11), la vue le calcule en TS, le formulaire le renvoie tel quel, et `publier-ecran` le rejuge ;
    PR07b-D39 : les comptes sont entiers, les entités plafonnées (« et N de plus »).
  - SIG-D7 (PR-SIGNALEMENTS, « SD-Q1 B », 1/1/2027) : les signalements ⚠️ posés, changés ou retirés en tête de la vue,
    tous, sans plafond (`alertes.signalements`, calculés en TS par `vueSignalements.ts`).
  - Tout texte venu de l'écoute passe par `html.escape`, attributs compris. Le reste de `donnees`,
    que le client ne juge pas, se juge ici : hors de sa forme, « réponse de l'écoute illisible »,
    journalisée, et aucun bouton (F4).
- PR-07b-7, tranche 7.2 (23/11 ; plan § 1.7, T-RETOUR ; PR07b-7.1-a, PR07v-D109, DV-07v-4 A) : `page_historique`,
  une page de l'historique dans l'ordre de l'écoute, « Revenir à la n° n » sur chaque ligne plus ancienne que C ;
  la tête d'une vue dit les réapparitions, les retraits renouvelés, les rétablissements caducs et, pour un retour,
  le rappel « le retour ne corrige pas les données de travail » ; chaque écran mène à l'historique.
- PR-07b-7, tranche 7.3 (23/11 ; plan § 1.7, T-LEVER ; PR07b-D31) : « Lever » sur chaque blocage de l'état, sauf
  `RECUPERATION-EN-ATTENTE`, dont la case « j'accepte l'écart » vient en 07b-8 ; « Retirer un épisode » (guid, motif) et
  « Rétablir un épisode » (guid) sous l'état, à saisir : l'écran ne liste pas les retraits. Chaque formulaire qui écrit
  porte le champ du mot de passe, dans son étiquette (plusieurs par page, sans identifiant commun).
- PR-07b-7, corrections du tour 1 (23/11 ; PR07b-7.T1-a) : T1-3 `se_leve`, la forme d'un blocage qui se lève à l'écran, est la
  règle unique du bouton et de la route (le texte « à lever au terminal » remplace le bouton) ; T1-4 le compte rendu d'une
  actualisation ne s'affiche pas sous la vue d'une autre préparation ; T1-5 « Mot de passe faux » nomme l'action en cours ;
  T1-6 les bloquants d'un refus se listent ; T1-8 la page d'un historique refusé mène à l'écran ; T1-9 les formulaires de
  l'état portent la vue ouverte ; T1-1 « la dernière alerte des connexions n'est pas partie » (`alerte`, à trois états depuis R1.8, PR07bR-D16).
- PR-07b-8, tranche 8.4 (23/11 ; plan § 3.14 T-LEVER, § 3.15 T-CONFLIT ; PR07b-D20, D36, PR07b-8.3-a) : sous
  `BLOQUE-RECUPERATION`, la section de `review_render_publier_conflit` porte « Lever » et, en K3, « J'accepte l'écart ».
  `RECUPERATION-EN-ATTENTE` n'a jamais de bouton seul : `ecart_acceptable` est la règle unique de la case et de la route (F2).
- PR-07b-R1, tranche R1.1b-2 (23/11 ; plan PR-07b-R § 3.1, T-JOURNAL ; constat C-1, PR07bR-1.1a-a) : le formulaire porte `journal`,
  le nombre de lignes que la vue a montré ; `journal.bouge` retire le bouton et dit le remède du cas, avec les mots du clic
  (`publierEcran.ts`) ; `enTete.enAttente` s'affiche, phrase de la marque illisible comprise (J1c).
- PR-07b-R1, tranche R1.3r (23/11 ; plan PR-07b-R § 3.2, T-LIENS-NOUVEAUX ; S-1, PR07bR-D14) : « Liens à vérifier » montre aussi
  `alertes.adresses`, sans plafond : l'adresse entière, échappée, en `<code>` et jamais en lien cliquable (elle n'est pas encore vérifiée).
- PR-07b-R1, tranche R1.6 (23/11 ; plan PR-07b-R § 3.6, T-COMPTE-RENDU ; C-6, L-7, PR07bR-D15) : le compte rendu ne dit « prête » que si la
  vue X est ouverte et que `_peut_publier` est vrai, la règle du bouton (F2) ; ailleurs, une phrase qui ne promet rien.
- PR-07b-R2, tranche R2.3a (23/11 ; plan PR-07b-R § 4.2) : C-8 une ligne `/ecran` en refus, sans `donnees`, dit « rien à accepter » ;
  C-9 chaque cas sans bouton dit sa raison, tirée de la règle du bouton (`_causes_sans_bouton`, F2) ; C-10, T2-5 `alerte` est la
  phrase toute faite (`review_publier._alerte_dite`, avec le moment du constat), dite aussi sur l'historique et les pages d'avis.

Ni télémétrie : ces pages n'ont pas le JavaScript de la relecture (`_shell`), qui enverrait ses
battements à `/activite` (décision PR07b-D11) ; seul le script d'actualisation, sur demande.
"""

from __future__ import annotations

import hashlib
import html
import json
import re

from client_publieur import ILLISIBLE, Reponse, entier_sur
from common import log
from review_render_common import _style

# Recopie d'`EMPREINTE_VIDE` (`empreinte.ts`) : le départ d'une `premiere`, quand il n'y a pas de C ;
# gardée par un test qui la compare au TypeScript (PR07b-6.2-b, `test_review_publier_publier.py`).
EMPREINTE_VIDE = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
OPERATIONS = ("ajout", "modification", "retrait")
# D-7 (R2.3b, 24/11) : la phrase et les champs de chaque type réel d'événement (`SCHEMAS` d'`evenements.ts`, fixture `evenements-types.json`).
_EVENEMENTS = {
    "retirerEpisode": ("retirer l’épisode {guid}", ("guid",)),
    "retablirEpisode": ("rétablir l’épisode {guid}", ("guid",)),
    "emettre": ("émettre l’œuvre {id}", ("id",)),
    "fusionner": ("fusionner l’œuvre {id} dans {vers}", ("id", "vers")),
    "scinder": ("scinder l’œuvre {id} depuis {depuis}", ("id", "depuis")),
    "supprimer": ("supprimer l’œuvre {id}", ("id",)),
}
_CLASSE = {"erreur": "flash-error", "attendre": "flash-warning", "rien": "flash-info", "suite": "flash-info"}
# DV-07v-4 A (18/11) et `03` § 6 : « l'écran le rappelle ».
RAPPEL_RETOUR = ("Le retour ne corrige pas les données de travail : la publication suivante montrera de nouveau "
                 "les changements qu’il retire, à moins que tu ne les corriges dans la relecture.")
_VERS_HISTORIQUE = '<p><a href="/publier?historique=0">Historique des publications</a></p>'
_VERS_ECRAN = '<p><a href="/publier?actualise=1">Revenir à l’écran</a></p>'
#: Le script de l'écran (D35, T1-8). Le rendu le sert tel quel et la CSP de `/publier` en prend l'empreinte (S-4, PR07bR-D9).
SCRIPT_ACTUALISER = ('history.replaceState(null, "", "/publier?actualise=1");'
                     'document.getElementById("actualiser").submit();')
# `principal.ts`, la forme de `lever <blocage>` (LE-0), recopiée et lue dans le TypeScript par un test (F2).
BLOCAGE = re.compile(r"BLOQUE-[A-Z0-9][A-Z0-9-]*|RECUPERATION-EN-ATTENTE")
# `formeDuNom` d'`approbations.ts` (D38), jouée sur la table commune `noms-preparation.json` : `<départ>-<12 hex>`.
NOM_PREPARATION = re.compile(r"(0|[1-9][0-9]*)-[0-9a-f]{12}")
ATTENTE = "RECUPERATION-EN-ATTENTE"
RECUPERATION = "BLOQUE-RECUPERATION"
AU_TERMINAL = "à lever au terminal"
PAS_UN_FICHIER = "rien à accepter ici : RECUPERATION-EN-ATTENTE n’est pas un fichier, à retirer à la main"  # T-LEVER L2, K3, PR07b-8.T2-a (T2-5)
RIEN_A_ACCEPTER = "rien à accepter ici : l’import attend le tour de la chaîne, ou le contrôle n’a pas dit ses défauts"  # T-LEVER L2
TROP_DE_DEFAUTS = "trop de défauts pour les accepter ici : demande à une session de Claude"  # T2-4, PR07bR-D13
CI_DESSOUS = "voir « Récupération » ci-dessous"
ETAT_NON_LU = "l’état de la publication n’a pas pu être lu : voir ci-dessus"  # C-9
# R2T1-5 (revue 07b-R2, 24/11) : une ligne de l'état en refus (`issue != "lu"`) n'a pas de blocage à expliquer, seulement une lecture ratée.
ETAT_A_ACTUALISER = "rien à accepter ici : l’état n’a pas pu être lu, actualise l’écran"


def se_leve(nom: str) -> bool:
    """T1-3 : ce nom a-t-il la forme d'un blocage qui se lève à l'écran ? La règle du bouton et de la route (F2). PR-07b-8 :
    `RECUPERATION-EN-ATTENTE` y entre, mais seule la case le lève (`ecart_acceptable`, T-LEVER L2 à L4)."""
    return BLOCAGE.fullmatch(nom) is not None


def poses(ligne: dict) -> list[str]:
    """Les blocages du dernier `/ecran` (`apres.blocages`), sur lesquels se jugent L1 à L4."""
    return ligne.get("apres", {}).get("blocages", [])


def ecart_acceptable(ligne: dict) -> bool:
    """T-LEVER L2 à L4, K3 (PR07b-8.3-a) : la case existe si et seulement si `cas` vaut `defauts` et que `acceptable` est vrai.
    `acceptable` est calculé par le TypeScript (`ecran.ts` : `RECUPERATION-EN-ATTENTE` posé et fichier, comme la garde de `lever`,
    PR07b-8.T1-a, T1-5) et lu ici sans être refait. La seule règle, pour la page et pour la route (F2)."""
    return ligne["issue"] == "lu" and (r := ligne["donnees"]["recuperation"]) is not None and r["cas"] == "defauts" and r["acceptable"]


def empreinte_defauts(defauts: list[str]) -> str:
    """PR07b-8.T1-a, T1-1 : l'empreinte SHA-256 de la liste des défauts montrés (JSON compact, UTF-8, dans l'ordre), que porte la
    case « j'accepte l'écart » et que la route compare au dernier `/ecran`. Une seule fonction, pour la page et pour la route (F2)."""
    return hashlib.sha256(json.dumps(defauts, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def c_dit(ligne: dict) -> str:
    """T1-1 : le numéro C d'`apres` (« aucune » sans publication confirmée), tel que la case le porte."""
    c = ligne.get("apres", {}).get("c")
    return "aucune" if c is None else str(c)


def _page(corps: str) -> str:
    return ('<!doctype html><html lang="fr"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            f"<title>Publier</title><style>{_style()}</style></head>"
            f"<body><main><h1>Publier</h1>{corps}</main></body></html>")


def page_connexion(message: str = "") -> str:
    alerte = f'<p class="flash flash-error" role="alert">{html.escape(message)}</p>' if message else ""
    return _page(f'{alerte}<form method="post" action="/publier/connexion">'
                 '<label for="mot_de_passe">Mot de passe</label> '
                 '<input id="mot_de_passe" name="mot_de_passe" type="password" '
                 'autocomplete="current-password" required autofocus> '
                 '<button type="submit">Se connecter</button></form>')


def _e(x) -> str:
    """Une valeur de l'écoute, échappée ; ce qui n'est pas un texte, en JSON."""
    return html.escape(x if isinstance(x, str) else json.dumps(x, ensure_ascii=False))


def _bandeau(alerte: str) -> str:
    """C-10, T2-5 : la dernière alerte des connexions perdue ou incertaine, en tête de toute page d'une session."""
    return f'<p class="flash flash-error" role="alert">{_e(alerte)}</p>' if alerte else ""


def _evenement(x) -> str:
    """D-7 : la phrase d'un événement, échappée ; ce qui n'a pas la forme de son type se dit tel quel, sans faire tomber l'écran (F4)."""
    t = x.get("type") if isinstance(x, dict) else None
    modele = _EVENEMENTS.get(t) if isinstance(t, str) else None
    cles = x.get("cles", []) if modele else []
    if (modele is None or not all(isinstance(x.get(c), str) for c in modele[1]) or not isinstance(cles, list)
            or not all(isinstance(p, list) and len(p) == 2 and all(isinstance(v, str) for v in p) for p in cles)):
        return f"événement non reconnu : {_e(x)}"
    phrase = modele[0].format(**{c: _e(x[c]) for c in modele[1]})
    return phrase + (" (clés : " + ", ".join(f"{_e(a)} = {_e(b)}" for a, b in cles) + ")" if cles else "")


def _liste(titre: str, items: list[str]) -> str:
    return f"<h3>{titre}</h3><ul>{''.join(f'<li>{i}</li>' for i in items)}</ul>" if items else ""


def _sous_mot_de_passe(action: str, caches: dict, bouton: str, saisies: str = "") -> str:
    """Un formulaire qui écrit (D31) : ses champs cachés, ses saisies, le mot de passe redemandé."""
    return (f'<form method="post" action="{action}">'
            + "".join(f'<input type="hidden" name="{k}" value="{_e(x)}">' for k, x in caches.items()) + saisies
            + '<label>Mot de passe <input name="mot_de_passe" type="password" autocomplete="current-password" required></label> '
            f'<button type="submit">{bouton}</button></form>')


def _vue_ouverte(vue: str | None) -> dict:
    """T1-9 : la vue ouverte, champ caché facultatif des formulaires de l'état (la route la juge par `forme_du_nom`)."""
    return {} if vue is None else {"vue": vue}


def rien_a_accepter(ligne: dict) -> str:
    """Pourquoi la case manque (T-LEVER L2), pour la page et la route (F2) : sous K3 les défauts sont dits, c'est donc que le blocage
    n'est pas un fichier (T1-5, T2-5), pas que le contrôle s'est tu. PR-07b-R2, R2.2 (23/11, T2-4, M-5, PR07bR-D13) : des défauts coupés
    ne s'acceptent pas ; si le blocage n'est pas non plus un fichier, les deux causes se disent, d'abord celle que l'éditeur règle seul."""
    if ligne["issue"] != "lu":
        return ETAT_A_ACTUALISER  # C-8, R2T1-5 : une ligne en refus n'a pas de `donnees` ; la cause est la lecture, pas l'import
    r = ligne["donnees"]["recuperation"]
    if r is None or r["cas"] != "defauts":
        return RIEN_A_ACCEPTER
    c = r["defautsCoupes"]
    if c["enPlus"] or c["tronques"]:
        return f"{PAS_UN_FICHIER} ; {TROP_DE_DEFAUTS}" if c["sansFichier"] else TROP_DE_DEFAUTS
    return PAS_UN_FICHIER


def _lever(nom: str, vue: str | None, ligne: dict) -> str:
    """Le bouton d'un blocage de l'état ; ceux de la récupération sont dans sa section (K2 à K7, une seule fois par page)."""
    if (nom == RECUPERATION and ligne["donnees"]["recuperation"] is not None) or (nom == ATTENTE and ecart_acceptable(ligne)):
        return f" ({CI_DESSOUS})"
    if nom == ATTENTE:
        return f" ({rien_a_accepter(ligne)})"
    if not se_leve(nom):
        return f" ({AU_TERMINAL})"
    return " " + _sous_mot_de_passe("/publier/lever", {"blocage": nom, **_vue_ouverte(vue)}, "Lever")


def _episodes(vue: str | None) -> str:
    return ("<section><h2>Épisodes</h2>"
            + _sous_mot_de_passe("/publier/retirer", _vue_ouverte(vue), "Retirer l’épisode",
                                 '<label>Épisode <input name="guid" type="text" required></label> '
                                 '<label>Motif <input name="motif" type="text" maxlength="1000" required></label> ')
            + _sous_mot_de_passe("/publier/retablir", _vue_ouverte(vue), "Rétablir l’épisode",
                                 '<label>Épisode <input name="guid" type="text" required></label> ')
            + "</section>")


def _etat(ligne: dict, vue: str | None = None) -> str:
    from review_render_publier_conflit import (
        section,  # import à l'appel : ce module importe celui-ci
    )
    if ligne["issue"] != "lu":
        return f"<section><h2>État</h2><p>{_e(ligne['texte'])}</p></section>"
    d = ligne["donnees"]
    c, retraits = d["c"], d["retraits"]
    envois = ", ".join(f"{_e(x['envoiId'])} " + ("(illisible)" if x["arrivee"] is None else f"vers le n° {_e(x['arrivee']['numero'])}") for x in d["envois"])
    items = [
        "C : " + ("aucune publication confirmée" if c is None else f"n° {_e(c['numero'])} du {_e(c['le'])} ({_e(c['cleId'])})"),
        f"envoi en cours : {envois or 'aucun'}",
        "blocages : " + (", ".join(f"{_e(b['nom'])} ({_e(b['motif'])})" + _lever(b["nom"], vue, ligne) for b in d["blocages"]) or "aucun"),
        "retraits : " + (_e(retraits["erreur"]) if "erreur" in retraits else "en ordre"),
    ]
    return f"<section><h2>État</h2><ul>{''.join(f'<li>{i}</li>' for i in items)}</ul></section>" + section(ligne, vue)


def _tete_compte_rendu(cr: dict, vue: str | None, ecran: dict, ligne_vue: dict | None) -> str:
    """T-COMPTE-RENDU, CR2 à CR7 (C-6, PR07bR-D15, 23/11) : CR7, seul chemin vers « prête », emprunte la règle du bouton (F2)."""
    if cr["cas"] != "O18":  # CR2
        return cr["texte"]
    nom = NOM_PREPARATION.fullmatch(cr["vue"])
    if nom is None:  # hors de sa forme, lève (F4)
        raise TypeError("nom du compte rendu hors de sa forme")
    neutre = f"préparation {cr['vue']} faite : actualise pour savoir si elle est toujours à jour"
    if ecran["issue"] != "lu":  # CR3
        return neutre
    # Comparé en texte : `int` lèverait ValueError au-delà de 4 300 chiffres, que la forme du nom admet.
    if nom.group(1) != str(_point_c(ecran["donnees"])["numero"]):  # CR4
        return "ce compte rendu ne vaut plus : la publication en ligne a changé, actualise"
    if vue is None:  # CR5
        return neutre
    if not _peut_publier(ecran["donnees"], ligne_vue["donnees"]):  # CR6 ; le motif est dans l'état (au-dessus) ou dans la vue (en dessous)
        return f"préparation {cr['vue']} faite, mais elle ne peut pas être publiée telle quelle : voir l’état ci-dessus et la préparation ci-dessous"
    return cr["texte"]  # CR7


def _compte_rendu(cr: dict | None, vue: str | None, ecran: dict, ligne_vue: dict | None) -> str:
    """T1-4, CR1 : sous la vue d'une préparation, seul le compte rendu qui l'a faite (une vue de retour n'est pas celle d'avant)."""
    if cr is None or (vue is not None and cr["vue"] != vue):
        return ""
    etapes = "".join(f"<li>{_e(x['commande'])} : {_e(x['issue'])} — {_e(x['texte'])}</li>" for x in cr["etapes"])
    return f"<section><h2>Dernière actualisation</h2><p>{_e(cr['le'])} : {_e(_tete_compte_rendu(cr, vue, ecran, ligne_vue))}</p><ol>{etapes}</ol></section>"


def _point_c(d: dict) -> dict:
    """Le point de C ; sans C, le départ vide d'une `premiere`. Une seule règle pour le bouton et le compte rendu (F2)."""
    return d["c"]["apres"] if d["c"] is not None else {"numero": 0, "empreinte": EMPREINTE_VIDE}


def _causes_sans_bouton(d: dict, v: dict) -> list[str]:
    """C-9 (23/11) : ce qui retire le bouton, hors du journal et d'`incomplet`, qui disent déjà leur phrase. La règle du bouton (F2).
    R2T1-3 à R2T1-4 (revue 07b-R2, 24/11) : l'arrivée égale à C, c'est cette préparation déjà en ligne (et non « changée ») ; « ne
    change rien » n'est dit que si le départ est C. La liste reste vide exactement quand elle l'était : le bouton ne change pas."""
    c = _point_c(d)
    en_ligne = v["arrivee"] == c
    return [texte for vrai, texte in (
        (en_ligne, "cette préparation est déjà en ligne : actualise l’écran pour voir l’état de la publication"),
        (v["depart"] != c and not en_ligne, "la publication en ligne a changé depuis cette préparation : prépare-la de nouveau"),
        (v["depart"] == c and v["arrivee"]["empreinte"] == v["depart"]["empreinte"], "cette préparation ne change rien à la publication en ligne"),
        (d["blocages"], "un blocage est posé : voir l’état ci-dessus"),
        (d["envois"], "un envoi n’est pas terminé : voir l’état ci-dessus"),
    ) if vrai]


def _peut_publier(d: dict, v: dict) -> bool:
    return not _causes_sans_bouton(d, v) and not v["journal"]["bouge"] and not v["incomplet"]


def _champ(ch: dict, cote: str) -> str:
    return html.escape(json.dumps(ch[cote], ensure_ascii=False)) if cote in ch else "(absent)"


def _formulaire(v: dict) -> str:
    if not isinstance(v["resume"], str):  # S-8 : hors de sa forme, lève (F4), jamais un bouton
        raise TypeError("resume hors de sa forme")
    caches = {"preparation": v["preparation"], "lot": v["lotSha256"], "arrivee": v["arrivee"]["empreinte"],
              "journal": v["journal"]["lignes"], "resume": v["resume"]}
    return _sous_mot_de_passe("/publier/publier", caches, "Approuver et publier")


def _phrase_journal(v: dict) -> str:
    """C-1 (J2, F8) : le remède du cas si le journal a bougé, sinon rien ; un `journal` hors de sa forme lève (F4), jamais un bouton."""
    j = v["journal"]
    if not isinstance(j["bouge"], bool) or entier_sur([json.dumps(j["lignes"])]) is None:
        raise TypeError("journal hors de sa forme")
    if not j["bouge"]:
        return ""
    remede = "Actualise pour préparer un nouveau lot" if v["type"] == "lot" else "relis cette page"
    return f'<p class="flash flash-warning">Publication impossible : le journal des épisodes a changé depuis cette préparation : {remede}.</p>'


def _phrases_incomplet(v: dict) -> str:
    """T-VALEUR (V3, PR07bR-D14, 23/11) : ce que la vue ne peut pas montrer retire le bouton ; hors de sa forme, lève (F4)."""
    if not isinstance(v["incomplet"], list):
        raise TypeError("incomplet hors de sa forme")
    return "".join(f'<p class="flash flash-warning">Publication impossible depuis cet écran : {_e(x)} ; le secours au terminal reste possible.</p>' for x in v["incomplet"])


def _nom_domaine(x: dict, nouveau: bool) -> str:
    return "adresse illisible" if x["domaine"] is None else f"domaine {'nouveau ' if nouveau else ''}{_e(x['domaine'])}"


def _ligne_adresse(x: dict) -> str:
    """LN3 à LN5 : une ligne sans sa nature lève (F4), pour ne jamais dire connu un domaine dont on ne sait rien."""
    change = x.get("schemaChange") is True
    nom = _nom_domaine(x, x["domaine"] is not None and not change and x["domaineNouveau"])
    return (f"<code>{_e(x['adresse'])}</code> : {'même adresse, schéma changé, ' if change else ''}{nom} "
            f"({_e(x['occurrences'])} ; par exemple {_e(x['exemple'])})")


def _groupe_adresses(g: dict) -> str:
    """LN6 : le domaine, le vrai compte (`nombre`) et les premières adresses, parfois aucune faute de place."""
    n, montrees = g["nombre"], ", ".join(f"<code>{_e(a)}</code>" for a in g["adresses"])
    suite = f" : {montrees}" if len(g["adresses"]) == n else f", dont {montrees}" if montrees else ", aucune montrée faute de place"
    return f"{_nom_domaine(g, g['domaineNouveau'])}{', schéma changé' if g['schemaChange'] else ''} : {_e(n)} adresse{'s' if n > 1 else ''}{suite}"


def _magasin(manquent: list[dict]) -> str:
    """PR10-D17 (tranche 12b, décision de la session du 24/11/2026) : les vignettes du corps que le magasin de venus n'a pas
    intactes (`alertes.magasin`), et le remède, dits en texte et non par une couleur ; une ligne sans `nom` ou `sha256` lève, et l'écran se dit illisible (F4)."""
    if not manquent:
        return ""
    return ("<h3>Vignettes absentes du magasin de venus</h3><p>La publication ne partira pas tant qu’elles manquent : recopier chaque "
            "fichier dans le dossier des vignettes ; la publication le range au magasin d’elle-même, sans préparer de nouveau.</p><ul>"
            + "".join(f"<li><code>{_e(x['nom'])}</code> (SHA-256 {_e(x['sha256'][:12])}…)</li>" for x in manquent) + "</ul>")


_SIGNALEMENT = {"pose": "posé", "change": "changé", "retire": "retiré"}


def _cote(c: dict | None) -> str:
    """Un côté d'un signalement ; `None` : l'œuvre n'est pas dans cet état."""
    if c is None:
        return "œuvre absente"
    f = c["signalement"]
    suite = "aucun signalement" if f is None else f"{_e(f['severity'])} ; {_e(f['situation'])} ; source : {_e(f['source'])}"
    return f"créateur {_e(c['createur'])} ; {suite}"


def _signalement(s: dict) -> str:
    """SIG-D7 (PR-SIGNALEMENTS, « SD-Q1 B », 1/1/2027) : une accusation posée, changée ou retirée, en entier ; un `etat`
    inconnu ou une clé qui manque lève, et l'écran se dit illisible, sans bouton (F4)."""
    passage = "" if s["passage"] is None else f"<br><strong>{_e(s['passage'])}</strong>"
    return (f"<strong>signalement {_SIGNALEMENT[s['etat']]}</strong> : {_e(s['titre'])} (œuvre {_e(s['id'])})"
            f"<br>avant : {_cote(s['avant'])}<br>après : {_cote(s['apres'])}{passage}")


def _vue(ecran: dict, ligne: dict | None) -> str:
    if ligne is None:
        return ""
    if ligne["issue"] != "lu":
        return f'<section><h2>Préparation</h2><p class="flash flash-warning">{_e(ligne["texte"])}</p></section>'
    v, t = ligne["donnees"], ligne["donnees"]["enTete"]
    comptes = "".join(f"<tr><th>{_e(table)}</th>{''.join(f'<td>{_e(ops[op])}</td>' for op in OPERATIONS)}</tr>"
                      for table, ops in v["comptes"].items() if any(ops.values()))
    entites = [f"{_e(x['table'])} {_e(x['cle'])} : {_e(x['op'])}"
               + "".join(f" ; {_e(ch['champ'])} : {_champ(ch, 'avant')} → {_champ(ch, 'apres')}" for ch in x.get("champs", []))
               + (" ; champs non montrés, faute de place" if x.get("champsCoupes") else "")  # B-V2 (PR07bR-D14, 23/11)
               for x in v["entites"]] + [f"{_e(x['table'])} {_e(x['op'])} : {_e(x['texte'])}" for x in v["enPlus"]]
    a = v["alertes"]
    corps = (f"<section><h2>Préparation {_e(v['preparation'])}</h2>"
             f"<p>{_e(v['type'])} {_e(v['motif'])}, du n° {_e(v['depart']['numero'])} au n° {_e(v['arrivee']['numero'])} ; lot <code>{_e(v['lotSha256'])}</code></p>"
             + _liste("Signalements ⚠️ posés, changés ou retirés", [*map(_signalement, a["signalements"])])
             + _liste("En tête", [*(f"{_e(r['message'])} ({_e(r['cle'])})" for r in t["reapparitions"]), *map(_e, t["renouvellement"]),
                                  *map(_e, t["caduques"]), *map(_e, t["enAttente"]), *([RAPPEL_RETOUR] if v["motif"] == "retour" else [])])
             + f"<h3>Comptes</h3><table><tr><th>table</th>{''.join(f'<th>{op}</th>' for op in OPERATIONS)}</tr>{comptes}</table>"
             + _liste("Ce qui change", entites) + _liste("Pages touchées", [*map(_e, v["pages"])])
             + _liste("Événements", [*map(_evenement, v["evenements"])])
             + _liste("Vignettes manquantes", [f"{_e(x['guid'])} : {', '.join(map(_e, x['manquantes']))}" for x in a["vignettes"]])
             + _magasin(a["magasin"])
             + _liste("Liens à vérifier", [f"{_e(x['plateforme'])} : {_e(x['avant'])} → {_e(x['apres'])} ({_e(x['occurrences'])} ; par exemple {_e(x['exemple'])})" for x in a["liens"]]
                      + [*map(_ligne_adresse, a["adresses"]["lignes"]), *map(_groupe_adresses, a["adresses"]["groupes"])]))
    causes = _causes_sans_bouton(ecran["donnees"], v) if ecran["issue"] == "lu" else [ETAT_NON_LU]
    phrase = (_phrase_journal(v) + _phrases_incomplet(v)
              + "".join(f'<p class="flash flash-warning">Publication impossible : {_e(x)}.</p>' for x in causes))
    publier = ecran["issue"] == "lu" and _peut_publier(ecran["donnees"], v)
    return corps + phrase + (_formulaire(v) if publier else "") + "</section>"


def rendre_ecran(etat: dict | None, avis: Reponse | None = None, *, actualiser: bool = False, mot_de_passe_faux: bool | str = False,
                 details: tuple[str, ...] = (), alerte: str = "") -> tuple[str, bool]:
    """L'écran et s'il est lisible : l'avis du client, l'état, le compte rendu, la vue nommée et son bouton ; le script sur demande (D35).

    PR-07b-6, tour 1 : T1-4 « Mot de passe faux » se dit en tête de page, hors du formulaire, avec ou sans vue
    approuvable ; T1-5 un état illisible au rendu n'a pas le script d'actualisation, et se sert en 503 (6.1-c) ;
    T1-8 le script remplace l'entrée d'historique par `?actualise=1`, pour que « Précédent » ne relance rien.
    PR-07b-7, tour 1 : `mot_de_passe_faux` est vrai (« rien n’est publié ») ou le texte de l'action en cours (T1-5, « rien n’est
    levé ») ; `details` : des lignes qui suivent l'avis, échappées (T1-6, les bloquants d'un refus) ; `alerte` : la phrase de `_alerte_dite`, ou rien (T1-1, C-10, T2-5)."""
    complement = mot_de_passe_faux if isinstance(mot_de_passe_faux, str) else "rien n’est publié"
    faux = f'<p class="flash flash-error" role="alert">Mot de passe faux : {_e(complement)}.</p>' if mot_de_passe_faux else ""
    message = f'<p class="flash {_CLASSE[avis.conduite]}" role="alert">{_e(avis.texte)}</p>' if avis else ""
    message += f"<ul>{''.join(f'<li>{_e(x)}</li>' for x in details)}</ul>" if details else ""
    lisible = True
    try:
        vue = None if etat is None or etat["vue"] is None or etat["vue"]["issue"] != "lu" else etat["vue"]["donnees"]["preparation"]
        contenu = "" if etat is None else (_etat(etat["ecran"], vue) + _compte_rendu(etat["actualisation"], vue, etat["ecran"], etat["vue"])
                                           + _vue(etat["ecran"], etat["vue"]) + _episodes(vue))
    except (KeyError, TypeError, AttributeError) as e:
        log.error("Écran « Publier » : état ou vue de l’écoute illisible au rendu (%s %s)", type(e).__name__, e)
        contenu, lisible = f'<p class="flash flash-error" role="alert">{ILLISIBLE}</p>', False
    script = f"<script>{SCRIPT_ACTUALISER}</script>" if actualiser and lisible else ""
    return _page(f'{_bandeau(alerte)}{faux}{message}{contenu}{_VERS_HISTORIQUE}<form id="actualiser" method="post" action="/publier/actualiser">'
                 f'<button type="submit">Actualiser</button></form>{script}'
                 '<form method="post" action="/publier/deconnexion"><button type="submit">Se déconnecter</button></form>'), lisible


def page_ecran(etat: dict | None, avis: Reponse | None = None, **options) -> str:
    """La page de `rendre_ecran`, sans son indication de lisibilité."""
    return rendre_ecran(etat, avis, **options)[0]


def page_historique(ligne: dict, depuis: int, *, alerte: str = "") -> str:
    """PR-07b-7, tranche 7.2 : une page de l'historique, dans l'ordre de l'écoute (la plus récente d'abord) ;
    « Revenir à la n° n » sur chaque ligne plus ancienne que C (T-RETOUR R1 : jamais sur C ; sans C, aucun) ;
    le lien vers la page suivante si `suite`. `ligne` est la ligne `historique`, jugée par le client."""
    if ligne["issue"] != "lu":
        return _page(f"{_bandeau(alerte)}<section><h2>Historique des publications</h2><p>{_e(ligne['texte'])}</p></section>{_VERS_ECRAN}")
    d, c = ligne["donnees"], ligne.get("apres", {}).get("c")
    items = [f"n° {_e(x['numero'])} du {_e(x['le'])} ({_e(x['cleId'])}) : {_e(x['texte'])}"
             + (f'<form method="post" action="/publier/retour"><input type="hidden" name="numero" value="{x["numero"]}">'
                f'<button type="submit">Revenir à la n° {x["numero"]}</button></form>' if c is not None and x["numero"] < c else "")
             for x in d["lignes"]]
    liste = f"<ol>{''.join(f'<li>{i}</li>' for i in items)}</ol>" if items else "<p>aucune publication confirmée à partir d’ici</p>"
    suite = f'<p><a href="/publier?historique={depuis + len(d["lignes"])}">Publications plus anciennes</a></p>' if d["suite"] else ""
    return _page(f"{_bandeau(alerte)}<section><h2>Historique des publications</h2>{liste}{suite}</section>"
                 + _VERS_ECRAN)
