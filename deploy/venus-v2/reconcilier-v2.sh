#!/bin/sh
# La réconciliation des identifiants de la V1 et de la V2, lancée à la main : `reconcilier-v2.sh` ou `reconcilier-v2.sh confirmer
# <v2> <v1>` (PR-ATELIER, plan du 25/11/2026, tranche C3a ; § 3.4, lignes « réconciliation » et « confirmation » ; § 3.5, P5 ;
# ATELIER-D13, PRIMP-D31 ; REC-1, REC-2). Garde : tests/test_atelier_reconcilier.py.
#
# Les gardes sont celles du tour (fonctions de commun-v2.sh, F2), dans cet ordre, chacune sans rien lancer quand elle refuse :
# - usage faux (un argument inconnu, `confirmer` sans ses deux identifiants, un identifiant qui commence par `-`) : code 2 ;
# - T2 : dans une fenêtre de la V1, ou à une heure illisible : refus (3) ;
# - ATELIER-D3 : L2 (verrous/tour.lock) pris sans attendre : « un tour tourne », refus (75) ;
# - T8 : la marge avant la prochaine heure de la V1 (`horaire.py tient`, `output/tour/durees.json`), plancher de 10 min pour la
#   réconciliation et de 5 min pour la confirmation (D6) : refus (3). Pas de sonde de la V1 : ni l'une ni l'autre ne transcrit.
# Puis, relecture arrêtée (le tour et ces deux commandes écrivent les données de travail, remarque 2), par `entree.sh` (L3 et L1)
# dans le service `etape-publieur` et `publieur-sous-verrou.ts --python <outil>` (PRIMP-D31 : le préfixe du verrou du publieur) :
# - sans argument : `reconcilier_lancer` (commun-v2.sh, la fonction du tour, F2) ; `output/reconciliation/dernier-commit` n'est noté
#   qu'après un succès (D13) ; le HEAD du clone de la V1 est lu avant la commande ; s'il est illisible : refus (3) ;
# - `confirmer <v2> <v1>` : `tools/reconcilier_confirmer.py --source … <v2> <v1>`, AVEC un terminal (REC-2 : sans `-T`) ; les deux
#   identifiants passent tels quels, entre guillemets, sans `eval` ni coquille de plus.
# Une relecture non arrêtée ne lance rien (5) ; non relancée : alerte une fois par motif et 5. Sinon le code de la commande (75 : un
# verrou est pris ; 1 : une attente ou un refus que l'outil dit lui-même). Une réconciliation réussie note sa durée (`duree_noter`).
#
# Rien ne passe par le journal du tour : la personne qui lance lit la sortie. Variables lues : RECO_V2_RACINE (obligatoire),
# RECO_V2_CLONE_V1 (obligatoire sans argument : le HEAD de la V1), RECO_V2_HOTE (par défaut le dossier de ce script), RECO_V2_ALERTES
# (par défaut output/tour/alertes), RECO_V2_ENV_SALON (l'alerte), RECO_V2_RELECTURE (N-1) ; l'heure est RECO_HORAIRE_MAINTENANT
# quand elle est posée (F15). Aucune valeur d'infrastructure ici.
#
# C3b (25/11/2026, F2) : le bloc « fenêtre, L2, marge » est `gardes_hote` de commun-v2.sh, appelé aussi par `outil-v2.sh` et
# `deployer-v2.sh`. La source est écrite en dur, `un-bon-moment`, comme dans le tour.
set -u
SOURCE=un-bon-moment
USAGE="usage : reconcilier-v2.sh | reconcilier-v2.sh confirmer <identifiant V2> <identifiant V1>"

case "${1-}" in
  "") ETAPE=reconcilier; : "${RECO_V2_CLONE_V1:?RECO_V2_CLONE_V1 : le clone de la V1}" ;;
  confirmer)
    ETAPE=confirmer
    shift
    [ "$#" -eq 2 ] || { echo "$USAGE" >&2; exit 2; }
    case "$1" in -*) echo "$USAGE" >&2; exit 2 ;; esac
    case "$2" in -*) echo "$USAGE" >&2; exit 2 ;; esac ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RECO_V2_RACINE/output/tour/alertes}"
DUREES="$RECO_V2_RACINE/output/tour/durees.json"

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
cd "$RECO_V2_HOTE" || exit 1

gardes_hote reconcilier-v2 "$ETAPE" 0 crontab || exit $?  # crontab de la V1 (T2-3), fenêtre, L2 (tenu jusqu'à la fin de ce script, comme le tour), marge : commun-v2.sh

debut=$(date +%s)
if [ "$ETAPE" = reconcilier ]; then
  tete=$(git -C "$RECO_V2_CLONE_V1" rev-parse HEAD) || { echo "reconcilier-v2 : refus, le HEAD du clone de la V1 est illisible (code $?)" >&2; exit 3; }
  reconcilier_lancer "$tete"
else
  ETAPE_TERMINAL=1 lancer_etape_relecture_arretee etape-publieur node scripts/publieur-sous-verrou.ts --python tools/reconcilier_confirmer.py --source "$SOURCE" "$1" "$2"
fi
if [ "$STOP_RC" -ne 0 ]; then
  echo "reconcilier-v2 : relecture non arrêtée (code $STOP_RC) : $ETAPE non lancée" >&2
  exit 5
fi
rc=$ETAPE_RC
if [ "$rc" -eq 0 ] && [ "$ETAPE" = reconcilier ]; then
  duree_noter "$DUREES" reconcilier "$(($(date +%s) - debut))"
fi
if [ "$START_RC" -ne 0 ]; then
  echo "reconcilier-v2 : relecture non relancée (code $START_RC)" >&2
  alerter "relecture non relancée" "relecture non relancée (code $START_RC)"
  exit 5
fi
exit "$rc"
