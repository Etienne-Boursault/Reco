#!/bin/sh
# Le lanceur du publieur sur l'hôte : `publieur-v2.sh verifier` (la crontab de la V2, toutes les 10 minutes) et
# `publieur-v2.sh secours <commande> [arguments…]` (Étienne, à la main) (PR-ATELIER, plan du 25/11/2026, tranche C2b ; § 3.5 T-PUBLIEUR,
# lignes P1, P2 et P4 ; ATELIER-D12 ; PUB-H1, PUB-H3). Garde : tests/test_atelier_outil.py.
#
# Les deux lancent `docker compose run --rm publication node scripts/publieur-sous-verrou.ts <commande> --source … [arguments…]` : le
# verrou du publieur (`.publication.lock`, 60 s d'attente au plus) est celui de `filsDe` (F2, jamais recopié ici). Ni L1, ni L2, ni L3
# (D12) : ces commandes parlent au site d'essai par le réseau et n'écrivent que `publication/` ; elles passent donc dans une fenêtre de la
# V1 et pendant un tour. Le service `publication` n'a pas d'entrée `entree.sh`.
# - P1, `verifier` : sans terminal (`-T`, la crontab n'en a pas). Un 75 (le verrou du publieur est pris) se tait et se rend. S'il dure
#   plus d'une heure de suite (PUB-H3 ; à un passage toutes les 10 minutes, l'alerte part au huitième, revue 2, S-2), une alerte part au salon de la V2, une seule tant que le 75 dure ; un
#   passage qui aboutit (tout autre code) remet le compte à zéro et lève l'alerte. Le compte est dans `output/tour/attente-verifier.json`,
#   à part de celui du tour (deux écrivains sur un même fichier se perdraient des tours).
# - P2, `secours` : avec terminal (pas de `-T`) ; un 75 dit « une publication tourne, réessaie dans une minute ». Le code du publieur est
#   rendu tel quel.
#
# Variables lues : RECO_V2_RACINE (obligatoire), RECO_V2_HOTE (par défaut le dossier de ce script ; `docker compose` s'y lance, il porte le
# compose), RECO_V2_ALERTES (par défaut output/tour/alertes), RECO_V2_ENV_SALON (l'alerte), RECO_HORAIRE_MAINTENANT (F15). Aucune valeur
# d'infrastructure ici.
set -u
SOURCE=un-bon-moment
USAGE="usage : publieur-v2.sh verifier | secours <commande> [arguments…]"
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RECO_V2_RACINE/output/tour/alertes}"
ATTENTE="$RECO_V2_RACINE/output/tour/attente-verifier.json"

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
cd "$RECO_V2_HOTE" || exit 1

case "${1:-}" in
  verifier)
    docker compose run --rm -T publication node scripts/publieur-sous-verrou.ts verifier --source "$SOURCE"; rc=$?
    if [ "$rc" -eq 75 ]; then
      if d=$(attente_noter "$ATTENTE" verifier 0 1); then
        alerter "la vérification des 10 minutes attend" "la vérification des 10 minutes n'a pas pu tourner depuis $d : une publication garde le verrou"
      fi
    else
      attente_remettre "$ATTENTE" verifier "la vérification des 10 minutes attend"
    fi
    exit "$rc" ;;
  secours)
    [ "$#" -ge 2 ] || { echo "$USAGE" >&2; exit 2; }
    shift
    commande=$1
    shift
    docker compose run --rm publication node scripts/publieur-sous-verrou.ts "$commande" --source "$SOURCE" "$@"; rc=$?
    [ "$rc" -ne 75 ] || echo "publieur-v2 : une publication tourne, réessaie dans une minute" >&2
    exit "$rc" ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
