"""L'horaire de la V2 sur l'hôte : quand la V2 peut lancer une étape sans gêner la V1 (PR-ATELIER, plan du 25/11/2026).

ATELIER-D6 : un module pur, bibliothèque standard seule (Python 3.9 et plus), à l'horloge injectée (F15). Il porte
en dur les trois horaires de la crontab de la V1, plus les facultatifs (`FACULTATIFS_V1`), et calcule, à l'heure de Paris, la fenêtre de la V1 (T2), son
prochain tour, et si une étape tient avant lui (T8) : la marge est le maximum entre la plus longue durée notée de
l'étape et son plancher, plus 10 min, et l'étape est refusée quand le prochain tour tombe au plus tard à
maintenant + marge (l'égalité refuse). Au changement d'heure, au plus prudent : en octobre, les deux 2 h 05 sont
des tours ; en mars, 3 h 00 est compté comme un tour, par prudence (revue 1, T1-11 : on ne sait pas si le cron rattrape
le 2 h 05 sauté ; pour une ligne à joker sur les heures comme `5 */2`, le cron dérivé de Vixie ne le rattrape pas, et
compter 3 h 00 ne coûte qu'une étape refusée de trop). Un tour qui tombe dans la minute en cours compte encore. ATELIER-D7 : la crontab de la V1 doit porter
exactement ces trois horaires (T0), plus au plus une fois chacun les horaires facultatifs (TOUR-V2, 6/12/2026). N-4 : la borne d'une étape. N-6 : l'alerte « transcription jamais possible »,
étendue à toutes les étapes par la revue 2 de la partie C (T2-1, 25/11/2026 : « <étape> ne tient plus avant la V1 », une seule
règle, `ne_tient_plus`). N-7 : les planchers.

L'heure de Paris suit la règle de l'Union européenne, comme `tools/review_publier._paris` (F2 : un test joue les
deux sur la même table), et non `zoneinfo`, dont les données manquent sous Windows, où ces tests tournent aussi.
raccourci : la règle de l'Union codée en dur, à revoir si la France change d'heure légale.

« V1-ARRETEE » (1/1/2027) : la crontab de la V1 retirée, `commun-v2.sh` pose `RECO_V1_ARRETEE=1`. Alors `crontab-v1`
n'accepte plus aucune ligne de la V1, il n'y a plus de fenêtre, et son prochain tour est remplacé par une échéance à 2 h
d'ici (`tient`, `borne` ; `tient-dans-le-tour` refuse à partir de 2 h de marge).

Ligne de commande, pour les scripts `sh` de l'hôte (partie C) : `python3 horaire.py <sous-commande>`. L'heure est
`RECO_HORAIRE_MAINTENANT` (ISO 8601 avec décalage, `2026-11-24T03:40:00+01:00`) quand la variable est posée,
sinon l'horloge. Code 0 : la V2 peut aller ; 1 : elle ne le peut pas, et la raison est sur la sortie standard ;
2 : appel faux, ou heure illisible (message sur la sortie d'erreur).

- `crontab-v1` : lit `crontab -l` sur l'entrée standard. 0 si les lignes de la V1 (celles qui nomment
  `/tick.sh` sous `/docker/reco/`) ont exactement les trois horaires, plus au plus une fois chaque facultatif ;
  sinon 1, une ligne par écart.
- `hors-fenetre` : 0 hors des fenêtres de la V1, 1 dedans (sans message).
- `tient <etape> <durees.json>` : 0 si l'étape tient avant le prochain tour de la V1 ; sinon 1 et
  « trop près de la V1 : … ». Un fichier de durées absent, illisible ou hors forme donne le plancher seul, avec
  un message sur la sortie d'erreur (F4).
- `tient-dans-le-tour <etape> <durees.json>` : 0 tant que la marge de l'étape reste sous 70 min ; sinon 1 et
  « <etape> ne tient plus avant la V1 : … ».
- `borne` : écrit les secondes qui restent avant le prochain tour de la V1, moins 5 min, au moins 1 (pour
  `timeout`, que 0 ne bornerait pas) ; code 0.

`durees.json` (écrit par le tour) : `{"<etape>": [<secondes>, …]}`, les 20 dernières durées de chaque étape.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

UTC = timezone.utc  # noqa: UP017 : `datetime.UTC` n'existe qu'à partir de Python 3.11
MINUTE = timedelta(minutes=1)
FENETRES_V1 = ("*/10 9-18 * * 0", "*/10 11-16 * * 5")
HORAIRES_V1 = (*FENETRES_V1, "5 */2 * * *")
# TOUR-V2 (6/12/2026) : la V1 passe aussi chaque minute de 12 h 01 à 12 h 09 le vendredi depuis le 4/12, demande
# d'Étienne ; ses trois tours du 4/12 refusés en T0. Facultative : acceptée une fois, jamais exigée, et toujours
# comptée comme un tour (en compter un de trop ne fait que refuser une étape de plus). Le texte doit rester celui de
# la crontab de la V1, au caractère près (T0 compare le texte) : toute réécriture de la ligne se reporte ici.
FACULTATIFS_V1 = ("1-9 12 * * 5",)
PLANCHERS = {"transcrire": 40, "extraire": 20, "finaliser": 15, "chercher-liens": 15, "recuperer": 30,
             "reconcilier": 10, "deployer": 15,
             # PR-BANDEAUX, B3a : téléchargement de la vidéo + 3 min 18 de calcul mesurées sur la machine des tests ; à remesurer sur l'hôte
             "lire-bandeaux": 10,
             # PR-BANDEAUX, B4 : tous les épisodes dus en un passage, un appel du modèle par grappe de fenêtres de bandeaux (`reecoute_bandeaux._grappes`) ; 10 min comme la lecture, à remesurer sur l'hôte
             "rapprocher": 10,
             # R4b (revue, tour 1, 8/12/2026) : la relance des sorties annoncées fait plusieurs recherches sur le réseau par carte en fenêtre, comme `chercher-liens` ; à remesurer sur l'hôte
             "sorties": 15,
             # PR-VOIX, C2 (plan du 14/12/2026, § 3) : un épisode par passage, 15 min de plancher ; la mesure F12 de l'épisode le plus long dira s'il faut plus
             "voix": 15}  # les autres étapes, dont `consolider` et `verser-publication` : 5 min ; `deployer` : § 3.4 (C3b)
PLANCHER = 5
SEUIL_TOUR = timedelta(minutes=70)
ECHEANCE = timedelta(hours=2)  # « V1-ARRETEE » : ce qui remplace le prochain tour de la V1, compté de maintenant


def v1_arretee(environ=os.environ) -> bool:
    """La crontab de la V1 est-elle retirée ? `commun-v2.sh` le lit une fois dans le marqueur et pose la variable."""
    return environ.get("RECO_V1_ARRETEE") == "1"


def _decalage(u: datetime) -> timedelta:
    """Heure d'été du dernier dimanche de mars au dernier dimanche d'octobre, à 1 h UTC."""
    def dernier_dimanche(mois: int) -> datetime:  # mars et octobre ont 31 jours
        fin = datetime(u.year, mois, 31, 1, tzinfo=UTC)
        return fin - timedelta(days=(fin.weekday() + 1) % 7)

    return timedelta(hours=2 if dernier_dimanche(3) <= u < dernier_dimanche(10) else 1)


def _paris(u: datetime) -> datetime:
    """L'heure murale de Paris (sans fuseau) d'un instant."""
    u = u.astimezone(UTC)
    return (u + _decalage(u)).replace(tzinfo=None)


def _champ(texte: str, v: int) -> bool:
    """Un champ de cron, sous les seules formes des horaires de la V1 : `*`, `*/n`, `a-b`, `n`."""
    if texte == "*":
        return True
    if texte.startswith("*/"):
        return v % int(texte[2:]) == 0
    if "-" in texte:
        debut, fin = texte.split("-")
        return int(debut) <= v <= int(fin)
    return v == int(texte)


def _correspond(horaire: str, mur: datetime, rangs: tuple[int, ...] = (0, 1, 2, 3, 4)) -> bool:
    champs = horaire.split()
    valeurs = (mur.minute, mur.hour, mur.day, mur.month, mur.isoweekday() % 7)  # cron : dimanche = 0
    return all(_champ(champs[i], valeurs[i]) for i in rangs)


def dans_fenetre(u: datetime) -> bool:
    """T2 : dans une fenêtre de la V1, jugée sur l'heure et le jour seuls (dimanche 9 h à 19 h, vendredi 11 h à
    17 h)."""
    mur = _paris(u)
    return any(_correspond(f, mur, (1, 4)) for f in FENETRES_V1)


def _est_tour(u: datetime) -> bool:
    """La minute UTC `u` compte-t-elle comme un tour de la V1 ? En mars, la première minute après l'heure sautée porte
    aussi les minutes sautées, par prudence (T1-11) : on ne prête pas ce rattrapage au cron."""
    sautees = max(0, (_decalage(u) - _decalage(u - MINUTE)) // MINUTE)
    mur = _paris(u)
    return any(_correspond(h, mur - k * MINUTE) for h in (*HORAIRES_V1, *FACULTATIFS_V1) for k in range(sautees + 1))


def prochain_tour_v1(u: datetime) -> datetime:
    """Le prochain tour de la V1, en UTC, la minute en cours comprise ; la boucle s'arrête en deux heures au plus, grâce à
    `5 */2`. « V1-ARRETEE » : l'échéance, à 2 h de `u`."""
    if v1_arretee():
        return u.astimezone(UTC) + ECHEANCE
    t = u.astimezone(UTC).replace(second=0, microsecond=0)
    while not _est_tour(t):
        t += MINUTE
    return t


def lire_durees(chemin: Path | str, etape: str, journal=None) -> list[float]:
    """Les durées notées de l'étape, en secondes ; `[]` sans mesure. Un fichier absent, illisible ou hors forme
    donne `[]` (le plancher seul) et un message (F4)."""
    try:
        donnees = json.loads(Path(chemin).read_text(encoding="utf-8"))
        raison = "hors forme"
    except (OSError, ValueError) as exc:
        donnees, raison = None, f"illisible ({exc})"
    liste = donnees.get(etape, []) if isinstance(donnees, dict) else None
    if isinstance(liste, list) and all(type(d) in (int, float) and 0 <= d < 86_400 for d in liste):
        return liste
    (journal or _journal)(f"durées {raison} dans {chemin} : marge de {etape} sur son plancher seul")
    return []


def _journal(message: str) -> None:
    sys.stderr.write(f"horaire : {message}\n")


def marge(etape: str, durees: list[float]) -> timedelta:
    plancher = timedelta(minutes=PLANCHERS.get(etape, PLANCHER))
    return max(timedelta(seconds=max(durees, default=0)), plancher) + timedelta(minutes=10)


def _minutes(d: timedelta) -> int:
    return int(-(-d.total_seconds() // 60))


def refus(etape: str, u: datetime, durees: list[float]) -> str | None:
    """T8 : `None` si l'étape tient avant le prochain tour de la V1 ; sinon la raison du refus."""
    m, prochain = marge(etape, durees), prochain_tour_v1(u)
    if u + m < prochain:
        return None
    if v1_arretee():
        return (f"ne tient pas avant l'échéance de 2 h : {etape} (marge {_minutes(m)} min, échéance à "
                f"{_paris(prochain):%H:%M})")
    return (f"trop près de la V1 : {etape} (marge {_minutes(m)} min, prochain tour de la V1 à "
            f"{_paris(prochain):%H:%M})")


def ne_tient_plus(etape: str, durees: list[float]) -> str | None:
    """N-6, T2-1 : une marge de 70 min ou plus ne tient pas entre un tour de la V2 et la V1 (80 min, moins 10 pour les étapes
    d'avant) ; `None` sinon. « V1-ARRETEE » : à partir de 2 h, la marge que `refus` écarte dès le début du tour."""
    arretee = v1_arretee()
    seuil, avant = (ECHEANCE, "l'échéance de 2 h") if arretee else (SEUIL_TOUR, "la V1")
    m = marge(etape, durees)
    if m < seuil:
        return None
    return f"{etape} ne tient plus avant {avant} : marge de {_minutes(m)} min, {_minutes(seuil)} ou plus"


def borne(u: datetime) -> int:
    """N-4 : les secondes accordées à une étape, 5 min avant le prochain tour de la V1 ; au moins 1."""
    return max(1, int((prochain_tour_v1(u) - u).total_seconds()) - 300)


def ecarts_crontab(texte: str) -> list[str]:
    """D7 : les écarts entre les lignes de la V1 de la crontab et les trois horaires (plus, au plus une fois chacun, les
    facultatifs) ; `[]` si aucun. « V1-ARRETEE » : aucune ligne n'est attendue ni acceptée."""
    attendus, facultatifs = ([], []) if v1_arretee() else (list(HORAIRES_V1), list(FACULTATIFS_V1))
    inattendues = []
    for ligne in texte.splitlines():
        if ligne.lstrip().startswith("#") or "/docker/reco/" not in ligne or "/tick.sh" not in ligne:
            continue
        horaire = " ".join(ligne.split()[:5])
        if horaire in attendus:
            attendus.remove(horaire)
        elif horaire in facultatifs:
            facultatifs.remove(horaire)
        else:
            inattendues.append(f"ligne inattendue : {ligne.strip()}")
    return inattendues + [f"ligne absente : {a} …/tick.sh" for a in attendus]


def maintenant(environ=os.environ, horloge=None) -> datetime:
    """L'heure, en UTC : `RECO_HORAIRE_MAINTENANT` si elle est posée, sinon l'horloge."""
    texte = environ.get("RECO_HORAIRE_MAINTENANT")
    if texte is None:
        return (horloge or (lambda: datetime.now(UTC)))()
    try:
        u = datetime.fromisoformat(texte)
    except ValueError as exc:
        raise ValueError(f"RECO_HORAIRE_MAINTENANT illisible ({texte!r}) : {exc}") from exc
    if u.tzinfo is None:
        raise ValueError(f"RECO_HORAIRE_MAINTENANT sans décalage horaire ({texte!r})")
    return u.astimezone(UTC)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="horaire.py", description="L'horaire de la V2 face à la V1.")
    sous = p.add_subparsers(dest="commande", required=True)
    sous.add_parser("crontab-v1")
    sous.add_parser("hors-fenetre")
    sous.add_parser("borne")
    tient = sous.add_parser("tient")
    tient.add_argument("etape")
    tient.add_argument("durees")
    dans_le_tour = sous.add_parser("tient-dans-le-tour")
    dans_le_tour.add_argument("etape")
    dans_le_tour.add_argument("durees")
    a = p.parse_args(argv)
    if a.commande == "crontab-v1":
        raisons = ecarts_crontab(sys.stdin.read())
    elif a.commande == "tient-dans-le-tour":
        raisons = [ne_tient_plus(a.etape, lire_durees(a.durees, a.etape))]
    else:
        try:
            u = maintenant()
        except ValueError as exc:
            sys.stderr.write(f"horaire : {exc}\n")
            return 2
        if a.commande == "hors-fenetre":
            return 1 if not v1_arretee() and dans_fenetre(u) else 0
        if a.commande == "borne":
            sys.stdout.write(f"{borne(u)}\n")
            return 0
        raisons = [refus(a.etape, u, lire_durees(a.durees, a.etape))]
    raisons = [r for r in raisons if r]
    sys.stdout.writelines(f"{r}\n" for r in raisons)
    return 1 if raisons else 0


if __name__ == "__main__":
    sys.exit(main())
