#!/bin/sh
# Le contrôle hebdomadaire des liens morts du site de la V2, lancé par la crontab de la V2 (BV-4b-3, T4 de BV-4b-2 ; « Q-B4b-2 A » d'Étienne,
# 9/12/2026 : le /bord affiche le dernier rapport de liens, la V2 le produit elle-même). Garde : tests/test_atelier_liens.py.
#
# Il lance `docker compose run --rm -T liens` sous `lancer_etape` (commun-v2.sh : la borne, l'arrêt du conteneur coupé). Le conteneur
# (`liens-conteneur.sh`) lit les pages du site en service, sonde leurs liens externes par `verifier_liens.py externes` et n'écrit sous `output/liens`
# qu'un rapport complet, par renommage. Aucun message Matrix : le /bord porte le signal ; seule une panne alerte, par `alerter`, comme `bord-v2.sh`.
#
# Un seul verrou, le sien (`verrous/liens.lock`) : ni L1, ni L2, ni L3, et aucun appel à `gardes_hote`. Le contrôle ne lit que le corpus et n'écrit que
# sous `output/liens` : il ne gêne ni un tour ni la V1, et un tour ne le gêne pas. La V1 ne le voit pas non plus : il n'a pas de ligne dans sa crontab.
#
# L'heure. La nuit du dimanche au lundi, sa borne pleine (3 600 s, puis 60 s de grâce) finit à 2 h 16 au plus tard : avant le contrôle de liens de la V1
# (lundi 3 h 17, environ 22 minutes) et avant la copie de nuit de venus (3 h 30). Il faut la ligne ci-dessous, au caractère près (`<racine>` : la racine de
# la V2 sur l'hôte ; le texte réel, avec les chemins, va dans `hosts.md` à I1) :
#   crontab : `15 1 * * 1 RECO_V2_RACINE=<racine> RECO_V2_ENV_SALON=<racine>/env/publieur.env <racine>/hote/courant/deploy/venus-v2/liens-v2.sh >> <racine>/journaux/liens.log 2>&1`
#
# Ce que fait chaque code du conteneur (le sort de l'alerte compte : chaque panne lève celles des autres natures, un succès les lève toutes) :
#   0    rapport écrit : les alertes de panne sont levées ;
#   22   le site en service ne se lit pas (page en erreur, plan illisible ou vide) : alerte `liens-site` ;
#   124  la borne a coupé le contrôle (le sous-shell rend 124 aussi quand `lancer_etape` rend 137 une fois la borne écoulée, `ETAPE_COUPEE`) :
#        alerte `liens-coupe` ; rien n'est écrit sous `output/liens` ; 137 : le conteneur est tué avant la borne, une panne (`liens-panne`) ;
#   75   un contrôle tourne déjà (`liens.lock`) : le journal seulement ;
#   3, 4 (ce script) `verrous/liens.lock` impossible à prendre : alerte `liens-panne`, rien n'est lancé (sinon la tâche hebdomadaire serait muette) ;
#   23   `SITE_URL` vide (`RECO_V2_SITE_URL` manque dans `.env`) ou `RECO_LIENS_SITE` fausse : alerte `liens-panne` qui nomme les deux ; rien n'est lu ;
#   24   rapport publié mais état non mis à jour (le dernier renommage a échoué ; décision du 9/12/2026 : le doublon plutôt que la perte) : alerte
#        `liens-panne` qui dit que les morts de cette semaine reviendront « nouveaux » au prochain contrôle ;
#   autre  panne de la sonde ou de Docker : alerte `liens-panne`, avec le code (21 : rapport non publié) ;
#   2 (ce script) RECO_LIENS_BORNE fausse : alerte `liens-borne`, rien n'est lancé.
# Un signal (HUP, INT, TERM) arrête le conteneur et sort avec 128 + le signal, sans alerte ni rapport.
#
# Variables lues : RECO_V2_RACINE (obligatoire), RECO_V2_HOTE (par défaut le dossier de ce script), RECO_V2_ALERTES (par défaut output/liens/alertes),
# RECO_V2_ENV_SALON (l'alerte), RECO_LIENS_BORNE (secondes, 3 600 par défaut), RECO_V2_ETAPE_GRACE (60 s). Aucune valeur d'infrastructure ici.
set -u
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RECO_V2_RACINE/output/liens/alertes}"
. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
cd "$RECO_V2_HOTE" || exit 1
mkdir -p "$RECO_V2_RACINE/verrous" "$RECO_V2_RACINE/output/liens" || exit 1  # le dossier monté dans le conteneur : créé ici, par l'utilisateur de la V2

# signaler <motif> <texte> : l'alerte de cette panne ; les motifs des autres natures de panne sont levés (elles repartiraient si elles revenaient).
signaler() {
  for m in liens-site liens-coupe liens-panne; do [ "$m" = "$1" ] || alerte_levee "$m"; done
  alerter "$1" "$2"
}
# Un signal arrête le conteneur (son client `docker` finit alors seul), puis le fond est tué ; l'étape se nomme `reco-v2-etape-<pid>-liens`.
sur_signal() {
  if [ -n "${ETAPE_PID:-}" ]; then
    ETAPE_SUFFIXE=liens; docker stop "$(etape_nom)" >/dev/null 2>&1 || echo "liens-v2 : $(etape_nom) déjà arrêté, ou docker stop en échec" >&2; ETAPE_SUFFIXE=
    kill "$ETAPE_PID" 2>/dev/null
  fi
  exit $((128 + $1))
}
trap 'sur_signal 1' HUP
trap 'sur_signal 2' INT
trap 'sur_signal 15' TERM

BORNE=${RECO_LIENS_BORNE:-3600}
case "$BORNE" in
  *[!0-9]*|0*|"")
    echo "liens-v2 : RECO_LIENS_BORNE « $BORNE » n'est pas un nombre de secondes (entier sans zéro en tête, au moins 1) : rien n'est lancé" >&2
    alerter "liens-borne" "la borne du contrôle des liens est fausse (RECO_LIENS_BORNE « $BORNE ») : le contrôle n'est pas lancé"
    exit 2 ;;
esac
alerte_levee "liens-borne"

prendre_verrou 3 "$RECO_V2_RACINE/verrous/liens.lock"; rc=$?
case "$rc" in
  0) ;;
  75) echo "liens-v2 : un contrôle des liens tourne : rien lancé" >&2; exit 75 ;;
  *)
    echo "liens-v2 : verrous/liens.lock impossible à prendre (code $rc)" >&2
    signaler "liens-panne" "le contrôle des liens n'est pas lancé : verrous/liens.lock impossible à prendre (code $rc) ; aucun rapport n'a été écrit (journaux/liens.log)"
    exit "$rc" ;;
esac

# En fond puis `wait` : sous `dash`, un signal attend sinon la fin du conteneur (une heure) ; sans le descripteur 3, un `kill -9` du script ne laisse pas un fils qui garde le verrou.
# `ETAPE_COUPEE` (posé par `lancer_etape`) se perd avec le sous-shell : il sort avec 124 quand la borne a coupé (137 après la borne compris), sinon avec le code de l'étape.
ETAPE_BORNE=$BORNE; ETAPE_SUFFIXE=liens; ( exec 3>&-; lancer_etape liens; rc=$?; [ "$ETAPE_COUPEE" != 1 ] || rc=124; exit "$rc" ) & ETAPE_PID=$!; ETAPE_BORNE=; ETAPE_SUFFIXE=
wait "$ETAPE_PID"; rc=$?; ETAPE_PID=
case "$rc" in
  0)
    for m in liens-site liens-coupe liens-panne; do alerte_levee "$m"; done ;;
  22)
    echo "liens-v2 : le site en service ne se lit pas" >&2
    signaler "liens-site" "le contrôle des liens n'a pas pu lire le site de la V2 : une page ou son plan ne répond pas ; aucun rapport n'a été écrit (journaux/liens.log)" ;;
  124)
    echo "liens-v2 : le contrôle est coupé par sa borne ($BORNE s)" >&2
    signaler "liens-coupe" "le contrôle des liens a dépassé sa borne ($BORNE s) et a été coupé : aucun rapport n'a été écrit" ;;
  137)  # tué avant la borne (une fois la borne écoulée, le sous-shell rend 124) : une panne
    echo "liens-v2 : le conteneur est tué (code $rc)" >&2
    signaler "liens-panne" "le contrôle des liens a échoué (code $rc) : aucun rapport n'a été écrit (journaux/liens.log)" ;;
  24)
    echo "liens-v2 : rapport publié, état non mis à jour (code 24)" >&2
    signaler "liens-panne" "le contrôle des liens a publié son rapport mais pas son état (code 24) : les morts de cette semaine reviendront « nouveaux » au prochain contrôle (journaux/liens.log)" ;;
  23)
    echo "liens-v2 : RECO_V2_SITE_URL manque ou RECO_LIENS_SITE est fausse : le conteneur ne lit rien" >&2
    signaler "liens-panne" "le contrôle des liens n'est pas lancé (code 23) : RECO_V2_SITE_URL manque dans .env, ou RECO_LIENS_SITE n'est pas une adresse ; aucun rapport n'a été écrit (journaux/liens.log)" ;;
  *)
    echo "liens-v2 : le contrôle rend $rc" >&2
    signaler "liens-panne" "le contrôle des liens a échoué (code $rc) : aucun rapport n'a été écrit (journaux/liens.log)" ;;
esac
exit "$rc"
