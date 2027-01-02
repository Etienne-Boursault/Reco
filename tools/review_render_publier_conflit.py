"""review_render_publier_conflit.py — la section « Récupération » de l'écran « Publier », sous `BLOQUE-RECUPERATION`
(PR-07b-8, tranche 8.4, 23/11 ; plan PR-07b § 1.8, § 3.15 T-CONFLIT, § 3.14 T-LEVER, § 9 Q2 ; PR07b-D19, D20, D36,
PR07b-8.2-a, PR07b-8.3-a ; `03` § 7.3, `04` § 5).

`section(ligne, vue)` rend K2 à K7 depuis `donnees.recuperation`, que le client a jugé ; rien n'y est lu ni appelé, et tout
texte venu de l'écoute est échappé. L'écran ne résout rien en écrivant (D20) : il montre, dit la conduite et lève.

Choix qui peuvent surprendre :
- Une clé ne dit pas l'épisode d'une reco : pour `oeuvres`, `citations` et `liens`, l'indication nomme le tableau des recos, d'où
  s'ouvre chaque fiche ; seul `episodes` nomme son épisode (le guid), et `sources` et `redirections` n'ont aucun formulaire (Q2).
  Ces indications sont du texte, sans lien (T1-1, revue 1 de la partie D, 25/11) : sur le nom de l'écran, la relecture rend 404 (S-10).
- La case n'est proposée qu'en K3, par `ecart_acceptable`, la règle de la route (F2 ; PR07b-8.3-a).
- PR-07b-R2, R2.2 (23/11, T2-4, PR07bR-D13) : K3 dit ce que le TypeScript a coupé à l'affichage, et où lire la liste entière.
- `cas` non nul sans la ligne de `BLOQUE-RECUPERATION` dans `blocages` lève `KeyError` : `rendre_ecran` dit l'état illisible (F4).
"""

from __future__ import annotations

import html
import json

from review_render_publier import (
    ATTENTE,
    RECUPERATION,
    _e,
    _sous_mot_de_passe,
    _vue_ouverte,
    c_dit,
    ecart_acceptable,
    empreinte_defauts,
)

_CLAUDE = "demande à une session de Claude"
# § 9, Q2, table par table : où cela se corrige (vérifié le 23/11 dans les routes de la relecture).
CONDUITES = {
    "oeuvres": "« Modifier » d’une reco de cette œuvre",
    "citations": "« Modifier » de cette reco",
    "liens": f"rattacher ou retirer le lien ; pour le rang, {_CLAUDE}",
    "episodes": f"l’invité ; pour le titre, la date ou le statut, {_CLAUDE}",
    "sources": f"aucun formulaire : {_CLAUDE}",
    "redirections": f"aucun formulaire : {_CLAUDE}",
}
_SIGNALER = "<p>Un impossible ne se corrige pas ici : signale-le à une session de Claude.</p>"  # T1-3
_CONDUITE = ("<p>Corrige la valeur, puis lève le blocage : la récupération suivante importe. Pour garder ta valeur : "
             "prends la valeur publiée, puis remets la tienne après l’import.</p>")
_CASE = ('<label><input type="checkbox" name="accepte" value="1" required> J’accepte l’écart : '
         "les imports jusqu’à la dernière publication confirmée sont tenus pour contrôlés par moi</label> ")


def _valeur(v) -> str:
    """Une des trois valeurs : `null` se dit, et un texte garde ses guillemets (le texte "absente" n'est pas l'absence)."""
    return "absente" if v is None else html.escape(json.dumps(v, ensure_ascii=False))


def _lien(table: str, cle: str) -> str:
    # T1-1 (PR-ATELIER, partie D, revue 1, 25/11) : un texte, sans lien. Sur le nom de l'écran (S-10), la relecture rend 404.
    if table == "episodes":
        return f"Épisode {_e(cle)}, dans la relecture : "
    return "Le tableau des recos, dans la relecture : " if table in ("oeuvres", "citations", "liens") else ""


def _entite(e: dict) -> str:
    tete = f"<h3>{_e(e['table'])} {_e(e['cle'])}</h3>"
    if "raison" in e:
        return f"{tete}<p>impossible : {_e(e['raison'])}</p>"
    lignes = "".join(f"<tr><td>{_e(ch['champ'])}</td><td>{_valeur(ch['avant'])}</td><td>{_valeur(ch['publiee'])}</td><td>{_valeur(ch['venus'])}</td></tr>"
                     for ch in e["champs"])
    return (f"{tete}<table><tr><th>champ</th><th>avant</th><th>publiée</th><th>sur venus</th></tr>{lignes}</table>"
            f"<p>{_lien(e['table'], e['cle'])}{CONDUITES[e['table']]}</p>")


def _lever_recuperation(vue: str | None) -> str:
    return _sous_mot_de_passe("/publier/lever", {"blocage": RECUPERATION, **_vue_ouverte(vue)}, f"Lever {RECUPERATION}")


def _accepter(vue: str | None, ligne: dict) -> str:
    """T1-1 : la case ne vaut que pour ce qui est montré : l'empreinte des défauts et le numéro C que la route recomparera."""
    vus = {"empreinte": empreinte_defauts(ligne["donnees"]["recuperation"]["defauts"]), "c": c_dit(ligne)}
    return _sous_mot_de_passe("/publier/lever", {"blocage": ATTENTE, **vus, **_vue_ouverte(vue)}, "J’accepte l’écart", _CASE)


def section(ligne: dict, vue: str | None) -> str:
    """T-CONFLIT : K1 ne rend rien ; K2 à K7, leur contenu, puis « Lever `BLOQUE-RECUPERATION` »."""
    d = ligne["donnees"]
    r = d["recuperation"]
    if r is None:
        return ""
    motif = f"<p>{_e({b['nom']: b['motif'] for b in d['blocages']}[RECUPERATION])}</p>"
    cas = r["cas"]
    if cas in ("conflit", "conflit-et-defauts"):
        entites = r["conflit"]["entites"]
        # T1-3 : « corrige, lève » seulement s'il y a une valeur à corriger ; les impossibles ont leur phrase (F8).
        # T2-2 : la conduite se juge sur le conflit entier : les entités montrées et celles que le TypeScript a coupées (`plus`).
        a_corriger = any("champs" in e for e in entites) or r["plus"] > r["plusImpossibles"]
        impossible = any("raison" in e for e in entites) or r["plusImpossibles"] > 0
        corps = ("".join(map(_entite, entites)) + (f"<p>… et {r['plus']} de plus, dans imports/{r['conflit']['numero']}.conflit.json</p>" if r["plus"] else "")
                 + (_CONDUITE if a_corriger else "") + (_SIGNALER if impossible else ""))
        if cas == "conflit-et-defauts":  # K7 : `recuperer` sort sous le blocage sans toucher aux fichiers, actualiser ne change rien
            corps = ('<p class="flash flash-warning">défauts aussi présents : lever le blocage les efface, '
                     "et la récupération suivante rejuge</p>" + corps)
    elif cas == "defauts":  # K3
        c = r["defautsCoupes"]
        corps = (f"<ul>{''.join(f'<li>{_e(x)}</li>' for x in r['defauts'])}</ul>"
                 + (f"<p>… et {c['enPlus']} de plus, {c['tronques']} coupé(s) à l’affichage : la liste entière est dans imports/defauts.json</p>"
                    if c["enPlus"] or c["tronques"] else ""))
    elif cas == "motif":  # K4
        corps = motif
    else:  # K5, K6 : jamais une liste vide (F4)
        quoi = "conflit illisible" if cas == "conflit-illisible" else "défauts illisibles"
        corps = f'<p class="flash flash-error">{quoi} : {_e(r["fichier"])}</p>{motif}'
    return (f"<section><h2>Récupération</h2>{corps}{_lever_recuperation(vue)}"
            + (_accepter(vue, ligne) if ecart_acceptable(ligne) else "") + "</section>")
