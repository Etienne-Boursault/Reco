#!/bin/sh
# Le tour de la chaîne de la V2, lancé par la crontab de la V2 aux heures paires, à 45 (PR-ATELIER, plan du 25/11/2026,
# tranche C1b ; table T-TOUR, § 3.2 : chaque ligne `T<n>` ci-dessous est celle de la table). Garde : tests/test_atelier_tour.py.
#
# Il prend L2 (verrous/tour.lock, ATELIER-D3), source commun-v2.sh (les fonctions ne se recopient pas, F2) et déroule les trois
# phases : avant toute étape (T0 à T3), L2 tenu (T4), puis chaque étape dans l'ordre de la liste du bas (T5 à T17) et T18.
# Les codes du tour : 0, 3 (un refus avant L2) et 5 (une alerte, le tour s'arrête). L'étape coupée par sa borne (N-4) est un
# cas de T14 (code 124, ou 137 la borne écoulée) ; sa durée compte dans sa marge jusqu'au premier refus de T8 (`ne_tient_plus`).
#
# Variables lues (aucune valeur d'infrastructure ici) : RECO_V2_RACINE (la racine de la V2 : verrous/, journaux/, output/,
# publication/), RECO_V2_VERROU_V1 (le verrou de la V1, T1), RECO_V2_CLONE_V1 (le clone de la V1 dont on lit le HEAD, D13),
# RECO_V2_ENV_SALON (les variables RECO_MATRIX_*, D15), RECO_V2_HOTE (le dossier de ces scripts ; par défaut le sien),
# RECO_V2_ALERTES (les motifs déjà alertés ; par défaut output/tour/alertes), RECO_V2_RELECTURE (N-1 : lancee ou absente),
# RECO_V2_PING (l'adresse du moniteur de surveillance, T18, facultative) ; l'heure est RECO_HORAIRE_MAINTENANT quand elle est
# posée (F15). `docker compose` se lance depuis le dossier de ce script, qui porte le compose.
#
# « V1-ARRETEE » (1/1/2027) : avec le marqueur `$RECO_V2_RACINE/V1-ARRETEE` (lu par commun-v2.sh), T0 n'accepte plus de ligne
# de la V1, T1 recrée le verrou absent, il n'y a plus de fenêtre (T2), T8 et les bornes comptent jusqu'à une échéance à 2 h,
# et T9 à T11 (la sonde de la V1) sont passés.
#
# Décisions de la tranche (le plan n'a pas de ligne pour ces cas) :
# - ATELIER-C1b-1 (25/11, session principale) : `docker compose ps` qui ne répond pas (relecture_trouvee_arretee rend 2) :
#   alerte « Docker ne répond pas (relecture) » une fois par motif, puis fin, code 5, aucune étape, comme T7.
# - ATELIER-C1b-2 : une crontab illisible (T0) ou une heure illisible (T2) arrête le tour comme T0 : alerte, code 3.
# - ATELIER-C1b-3 : le compte d'attente de la récupération (D14) se tient en fin de tour, quelle que soit la façon dont il
#   finit : un tour qui s'arrête tôt (la V1 tourne) compte aussi, et une récupération réussie ce tour-ci ne déclenche rien.
# - ATELIER-C1b-4 : un HEAD du clone de la V1 illisible alerte et passe la réconciliation, sans arrêter le tour.
# - N-2 : T16 ne finit le tour que si `a-transcrire` annonce moins d'épisodes qu'avant `transcrire --une` ; sinon le tour
#   continue, l'échec se compte (output/tour/attente.json, clé `transcription`), et le sixième de suite alerte une fois. Le
#   tour ne sait pas quel épisode échoue : `a-transcrire` ne donne que le nombre.
set -u
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
: "${RECO_V2_VERROU_V1:?RECO_V2_VERROU_V1 : le verrou de la V1}"
: "${RECO_V2_CLONE_V1:?RECO_V2_CLONE_V1 : le clone de la V1}"
: "${RECO_V2_ENV_SALON:?RECO_V2_ENV_SALON : le fichier des variables RECO_MATRIX_*}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
SOURCE=un-bon-moment
ETAT="$RECO_V2_RACINE/output/tour"
LOG="$RECO_V2_RACINE/journaux/tour.log"
DUREES="$ETAT/durees.json"
ATTENTE="$ETAT/attente.json"
RECOVER="$ETAT/recover.json"
BLOCAGE="$RECO_V2_RACINE/publication/RECUPERATION-EN-ATTENTE"
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$ETAT/alertes}"
CHAINE="python traiter_nouveaux_episodes.py --source $SOURCE"
PUBLIEUR="node scripts/publieur-sous-verrou.ts"
SORTIE_CHAINE="--sortie-chaine /app/tools/output"
TENU=0

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
. "$RECO_V2_HOTE/passages-v2.sh" || exit 1  # BV-4a, T2 : les passages du tour pour le /bord ; aucune de ses fonctions ne fait échouer le tour
cd "$RECO_V2_HOTE" || exit 1
mkdir -p "$RECO_V2_RACINE/journaux" "$ETAT" "$RECO_V2_RACINE/verrous" || exit 1
exec >>"$LOG" 2>&1  # le journal du tour : ce que disent les étapes et les fonctions de commun-v2.sh, et une ligne par décision

noter() { printf '%s %s\n' "$(date +%FT%T%z)" "$*"; }
borner_journal() { tail -n 5000 "$LOG" >"$LOG.tmp" && cat "$LOG.tmp" >"$LOG"; rm -f "$LOG.tmp"; }
blocage_present() { [ -e "$BLOCAGE" ] || [ -L "$BLOCAGE" ]; }  # comme `blocagePresent` (src/publieur/dossier.ts) : TOUR-20

# Fin du tour sous L2 : le compte d'attente de la récupération (D14), puis le journal borné à 5 000 lignes.
fin() {
  if [ "$TENU" -eq 1 ]; then
    if blocage_present; then
      if d=$(attente_noter "$ATTENTE" recuperation); then
        alerter "la récupération attend" "la récupération (RECUPERATION-EN-ATTENTE) attend depuis $d"
      fi
    else
      attente_remettre "$ATTENTE" recuperation "la récupération attend"
    fi
    passage_fin  # BV-4a, T2 : la ligne du passage, quelle que soit la fin ; `en-cours` effacé
    borner_journal
  fi
  exit "$1"
}
# alerter_et_finir <code> <étape> <cas> <motif> <message> : la ligne du journal, l'alerte (une fois par motif), la fin.
alerter_et_finir() {
  noter "$2 $3 $5"
  [ "$TENU" -eq 0 ] || passage_echec "$2"  # un arrêt sous L2 (T4, T7, T11, T12) est un échec du passage ; avant L2 (T0 à T3) il n'y a pas de passage
  alerter "$4" "$5"
  fin "$1"
}

# --- phase 1 : avant toute étape (T0 à T3) -----------------------------------------------------------------------------
ecarts=$(verifier_crontab_v1 2>&1); rc=$?
ecarts=$(printf '%s' "$ecarts" | tr '\n' ' ')
case "$rc" in
  0) alerte_levee "crontab de la V1 différente de l'horaire connu"; alerte_levee "crontab de la V1 illisible" ;;
  1) alerter_et_finir 3 tour T0 "crontab de la V1 différente de l'horaire connu" "crontab de la V1 : $ecarts" ;;
  *) alerter_et_finir 3 tour T0 "crontab de la V1 illisible" "crontab de la V1 illisible : $ecarts" ;;
esac
if verifier_verrou_v1 "$RECO_V2_VERROU_V1"; then
  alerte_levee "verrou de la V1 absent ou faux"
else
  alerter_et_finir 3 tour T1 "verrou de la V1 absent ou faux" "verrou de la V1 absent ou n'est pas un fichier ordinaire : $RECO_V2_VERROU_V1"
fi
horaire hors-fenetre; rc=$?
case "$rc" in
  0) alerte_levee "heure illisible" ;;
  1) alerte_levee "heure illisible"; noter "tour T2 dans une fenêtre de la V1 : rien"; exit 0 ;;
  *) alerter_et_finir 3 tour T2 "heure illisible" "heure illisible : le tour ne sait pas s'il est dans une fenêtre de la V1" ;;
esac
prendre_l2; rc=$?  # L2 : tenu par ce script jusqu'à sa fin (commun-v2.sh, comme les commandes à la main)
case "$rc" in
  0|75) alerte_levee "verrou du tour illisible"; alerte_levee "verrou du tour en erreur" ;;
esac
case "$rc" in
  0) ;;
  75) noter "tour T3 un tour ou une commande tient L2 : rien"; exit 0 ;;  # T1-16 : une ligne au journal, comme T2
  3) alerter_et_finir 3 tour T3 "verrou du tour illisible" "verrou du tour impossible à ouvrir : $L2_FICHIER" ;;
  *) alerter_et_finir 3 tour T3 "verrou du tour en erreur" "flock du tour en erreur (code $L2_RC)" ;;
esac
TENU=1
passage_debut  # BV-4a, T2 : L2 tenu, aucun autre tour ne court ; un `en-cours` laissé par un tour mort est noté `interrompu`

# --- phase 2 : L2 tenu, aucune étape lancée (T4) -----------------------------------------------------------------------
relecture_trouvee_arretee; rc=$?
case "$rc" in
  0)
    alerte_levee "Docker ne répond pas (relecture)"
    noter "tour T4 relecture trouvée arrêtée : relancée"
    relecture_relancer; rc=$?
    [ "$rc" -eq 0 ] || alerter_et_finir 5 tour T4 "relecture non relancée" "relecture non relancée (code $rc)"
    alerter "relecture trouvée arrêtée, relancée" ;;
  1) alerte_levee "relecture trouvée arrêtée, relancée"; alerte_levee "Docker ne répond pas (relecture)" ;;
  *) alerter_et_finir 5 tour T4 "Docker ne répond pas (relecture)" "Docker ne répond pas (relecture)" ;;
esac

# --- phase 3 : une étape ------------------------------------------------------------------------------------------------
# a_faire <étape> : la condition de l'étape, quand elle n'a pas de sonde `a-…` (0 : à faire ; 1 : rien à faire, T5 ; 2 : passée
# pour une raison déjà dite, C1b-4).
a_faire() {
  case "$1" in
    reconcilier) # D13 : le HEAD du clone de la V1 diffère du dernier réconcilié
      TETE=$(git -C "$RECO_V2_CLONE_V1" rev-parse HEAD); rc=$?
      if [ "$rc" -ne 0 ]; then
        noter "reconcilier T5 HEAD du clone de la V1 illisible (code $rc) : réconciliation passée"
        alerter "HEAD du clone de la V1 illisible" "HEAD du clone de la V1 illisible (code $rc) : réconciliation passée"
        return 2
      fi
      alerte_levee "HEAD du clone de la V1 illisible"
      [ "$TETE" != "$(cat "$(reconcilie_fichier)" 2>/dev/null)" ] ;;
    recuperer) blocage_present ;;
    recover) [ "$(date -d "${RECO_HORAIRE_MAINTENANT:-now}" +%G-W%V)" != "$(sed -n 's/.*"semaine": "\([^"]*\)".*/\1/p' "$RECOVER" 2>/dev/null)" ] ;;
    *) return 0 ;;
  esac
}
# apres_reussite <étape> : ce que seul un succès note.
apres_reussite() {
  case "$1" in
    recover) printf '{"semaine": "%s"}\n' "$(date -d "${RECO_HORAIRE_MAINTENANT:-now}" +%G-W%V)" >"$RECOVER" || echo "recover.json non écrit : recover repartira" >&2 ;;
  esac
}
# nombre_a_transcrire <sortie d'`a-transcrire`> : « N épisode(s) à transcrire. » -> N (vide si illisible).
nombre_a_transcrire() { printf '%s\n' "$1" | grep -o '[0-9][0-9]* épisode(s) à transcrire' | tail -n 1 | cut -d' ' -f1; }

# sonder <nom> <sonde> : la sonde `a-…` de l'étape. T5 rien (rend 1 : l'étape est passée), T6 verrou pris (fin), T7 panne (fin) ;
# rend 0 s'il y a du travail. La sortie de la sonde va au journal ; SONDE_N en garde le nombre d'épisodes à transcrire.
sonder() {
  SONDE_SORTIE=$(lancer_etape etape $CHAINE "$2"); rc=$?
  printf '%s\n' "$SONDE_SORTIE"
  SONDE_N=$(nombre_a_transcrire "$SONDE_SORTIE")
  case "$(classer_code sonde "$rc")" in
    fait) alerte_levee "sonde en panne : $1"; return 0 ;;
    rien) alerte_levee "sonde en panne : $1"; alerte_levee "$1 : lecture ratée"; noter "$1 T5 rien à faire"  # constat 7 : des remises redevenues lisibles et sans clic lèvent l'alerte de leur lecture ratée
          [ "$1" != transcrire ] || attente_remettre "$ATTENTE" transcription "la transcription n'avance pas"  # plus rien à transcrire : l'attente a fini
          return 1 ;;
    occupe) noter "$1 T6 verrou pris (sonde, code $rc) : fin du tour"; fin 0 ;;
    *) alerter_et_finir 5 "$1" T7 "sonde en panne : $1" "sonde en panne : $1 (code $rc)" ;;
  esac
}

# sonde_v1 <nom> : T9 à T11, la V1 a-t-elle un épisode à transcrire ? Rend 0 quand l'étape peut partir, sinon le tour finit.
sonde_v1() {
  rc=1  # « V1-ARRETEE » : la V1 n'a plus d'épisode à transcrire, la sonde n'est pas lancée
  [ "$RECO_V1_ARRETEE" = 1 ] || { lancer_etape sonde-v1 $CHAINE a-transcrire --exiger-episodes; rc=$?; }
  case "$rc" in
    0) noter "$1 T9 la V1 a un épisode à transcrire : fin du tour"; alerte_levee "sonde de la V1 en panne"
       if d=$(attente_noter "$ATTENTE" v1); then alerter "la V1 attend une transcription" "la V1 attend une transcription depuis $d : la V2 attend"; fi
       fin 0 ;;
    75) noter "$1 T10 la V1 tourne : fin du tour"; fin 0 ;;
    1) attente_remettre "$ATTENTE" v1 "la V1 attend une transcription"; alerte_levee "sonde de la V1 en panne" ;;
    *) alerter_et_finir 5 "$1" T11 "sonde de la V1 en panne" "sonde de la V1 en panne (code $rc)" ;;
  esac
}

# transcription_avancee <avant> : T16 après `transcrire --une` (N-2). Finit le tour si un épisode est parti, sinon le compte.
transcription_avancee() {
  apres=$(lancer_etape etape $CHAINE a-transcrire); rc=$?
  printf '%s\n' "$apres"
  n=$(nombre_a_transcrire "$apres")
  case "$rc" in 0|1) ;; 75) noter "transcrire T6 verrou pris (sonde, code 75) : fin du tour"; fin 0 ;;
    *) alerter_et_finir 5 transcrire T7 "sonde en panne : transcrire" "sonde en panne : transcrire (code $rc)" ;; esac
  if [ -n "$1" ] && [ -n "$n" ] && [ "$n" -lt "$1" ]; then
    attente_remettre "$ATTENTE" transcription "la transcription n'avance pas"
    noter "transcrire T16 un épisode de moins : fin du tour"; fin 0
  fi
  if [ -z "$1" ] || [ -z "$n" ]; then noter "transcrire T16 nombre d'épisodes illisible (avant « $1 », après « $n ») : le tour continue"
  else noter "transcrire T16 aucun épisode de moins : le tour continue"; fi
  if d=$(attente_noter "$ATTENTE" transcription); then
    alerter "la transcription n'avance pas" "la transcription n'avance pas depuis $d : ${n:-?} épisode(s) restent à transcrire"
  fi
}

# ne_tient_plus <étape> : après un refus de T8 (revue 2, T2-1, 25/11/2026 ; R-2 étendue à toutes les étapes, N-6). Avec une marge de
# 70 min ou plus, l'étape ne tient plus dans le tour : une alerte une fois par motif, levée par un succès dont la marge tient, et sa plus
# longue durée oubliée, pour qu'une mesure longue (une coupure, une lenteur passagère) ne la refuse qu'un tour, jamais pour toujours.
# Sous 70 min, la V1 approche seulement (les étapes d'avant ont pris le temps) : rien de plus que la ligne de T8.
ne_tient_plus() {
  plus=$(horaire tient-dans-le-tour "$1" "$DUREES"); [ "$?" -eq 1 ] || return 0
  noter "$1 T8 $plus : sa plus longue durée est oubliée"
  alerter "$1 ne tient plus avant la V1" "$plus : passée ce tour-ci, sa plus longue durée est oubliée"
  duree_oublier "$DUREES" "$1"
}

# voix_image : PR-VOIX, C2 (plan du 14/12/2026, § 3). La sonde `a-voix` tourne dans `etape` et ne voit pas Docker : l'image `reco-v2-voix` n'est construite par
# `deployer-v2.sh` que si `RECO_VOIX=1` dans `env/chaine.env` au déploiement. Interrupteur mis sans redéploiement : l'image manque, `docker compose run` échouerait
# (code 1, une panne qui finirait le tour avant `graphies`). Ici une note, une alerte « voix : image absente » une fois, et le tour continue ; l'image présente la lève.
voix_image() {
  if version_v2 && docker image inspect "reco-v2-voix:$RECO_V2_VERSION" >/dev/null 2>&1; then alerte_levee "voix : image absente"; return 0; fi
  noter "voix T8 image reco-v2-voix absente : noté, le tour continue"
  alerter "voix : image absente" "voix : image absente, redéployer (l'interrupteur RECO_VOIX est à 1, l'image reco-v2-voix n'est pas construite)"
  return 1
}

# etape <nom> <sonde ou -> <r (relecture arrêtée) ou o (ouverte)> <service> <commande…> : T5 à T17 pour une étape.
etape() {
  nom=$1; sonde=$2; relecture=$3; shift 3
  a_faire "$nom"; rc=$?
  [ "$rc" -eq 0 ] || { [ "$rc" -ne 1 ] || noter "$nom T5 rien à faire"; return 0; }
  SONDE_N=""
  if [ "$sonde" != - ]; then sonder "$nom" "$sonde" || return 0; fi
  [ "$nom" != voix ] || voix_image || return 0  # après la sonde : interrupteur coupé, aucune image n'est cherchée
  refus=$(horaire tient "$nom" "$DUREES") || { noter "$nom T8 $refus"; ne_tient_plus "$nom"; return 0; }  # T8 ; une heure illisible a déjà fini le tour à T2
  sonde_v1 "$nom"
  debut=$(date +%s)
  passage_lancee "$nom"
  if [ "$nom" = reconcilier ]; then reconcilier_lancer "$TETE"  # relecture arrêtée, et `dernier-commit` noté après un succès (F2)
  elif [ "$relecture" = r ]; then lancer_etape_relecture_arretee "$@"; else lancer_etape "$@"; STOP_RC=0; START_RC=0; fi
  [ "$STOP_RC" -eq 0 ] || alerter_et_finir 5 "$nom" T12 "relecture non arrêtée" "relecture non arrêtée (code $STOP_RC) : $nom non lancée"
  fin_etape=0
  genre=$(classer_code etape "$ETAPE_RC")
  [ "${ETAPE_COUPEE:-0}" -eq 0 ] || genre=coupee  # T2-4 : un 137 une fois la borne écoulée (lancer_etape)
  # R6 A, RV2-1 : `graphies_tour.py` rend 3 sur une lecture ratée (`tick.sh` de la V1 le note et continue), 2 sur un plantage ; tout autre code, un 1 brut compris, est une panne.
  # BV-4b-1, revue, tour 2, constat 7 : `bord_clics_tour.py` rend 3 sur des remises illisibles (alerte « bord-clics : lecture ratée » une fois), comme `graphies`
  # PR-VOIX, C2 : `voix_tour.py` rend 4 sur un épisode sauté (note : alerte « voix : lecture ratée » une fois, le tour continue). Pas le 3 : c'est celui d'`entree.sh` (verrou de la V1 absent ou monté de travers), une vraie panne.
  case "$genre$nom$ETAPE_RC" in pannegraphies3|pannebord-clics3|pannevoix4) genre=note ;; esac
  case "$genre" in
    fait) noter "$nom T17 fait"; alerte_levee "$nom en échec"; alerte_levee "$nom : lecture ratée"; alerte_levee "$nom coupée par sa borne"
          duree_noter "$DUREES" "$nom" "$(($(date +%s) - debut))"
          if horaire tient-dans-le-tour "$nom" "$DUREES" >/dev/null; then alerte_levee "$nom ne tient plus avant la V1"; fi
          apres_reussite "$nom" ;;
    occupe) passage_non_lancee "$nom"; noter "$nom T13 verrou pris (étape, code 75) : fin du tour" ;;  # constat 5 : un 75 n'a rien jugé, il n'est pas « lancée »
    note) noter "$nom T14 lecture ratée (code $ETAPE_RC) : noté, le tour continue"  # une alerte de son nom, distincte de celle de la panne (RV2-1)
          # RV3-2 (revue, tour 3, 7/12/2026) : l'étape est allée au bout, comme au succès : sa durée compte et les alertes de borne et de tenue se lèvent
          # (sinon une lecture ratée qui dure 30 jours laisse « coupée par sa borne » posée et la durée jamais apprise) ; ni « en échec » ni la note
          alerte_levee "$nom coupée par sa borne"
          duree_noter "$DUREES" "$nom" "$(($(date +%s) - debut))"
          if horaire tient-dans-le-tour "$nom" "$DUREES" >/dev/null; then alerte_levee "$nom ne tient plus avant la V1"; fi
          alerter "$nom : lecture ratée" "$nom : lecture ratée (code $ETAPE_RC)" ;;
    coupee) fin_etape=5; passage_echec "$nom"; noter "$nom T14 coupée par sa borne (code $ETAPE_RC) : fin du tour"
            # T1-3 : la durée écoulée est une borne basse ; sans elle la marge (D6) reste au plancher, T8 laisse repartir l'étape et
            # chaque tour la coupe de nouveau, les étapes suivantes ne tournent plus jamais. T2-1 : elle ne compte que jusqu'au
            # premier refus faute de marge (`ne_tient_plus`), d'où le message, qui ne promet pas le tour suivant
            duree_noter "$DUREES" "$nom" "$(($(date +%s) - debut))"
            avant="la V1"; [ "$RECO_V1_ARRETEE" != 1 ] || avant="l'échéance de 2 h"
            alerter "$nom coupée par sa borne" "$nom coupée par sa borne (code $ETAPE_RC) : sa durée compte dans sa marge, elle repart quand sa marge tient avant $avant" ;;
    *) fin_etape=5; passage_echec "$nom"; noter "$nom T14 en échec (code $ETAPE_RC) : fin du tour"; alerter "$nom en échec" "$nom en échec (code $ETAPE_RC)" ;;
  esac
  if [ "$START_RC" -ne 0 ]; then  # T15 : jugé après T13 et T14, et en plus d'eux
    noter "$nom T15 relecture non relancée (code $START_RC) : fin du tour"; passage_echec relecture
    alerter "relecture non relancée" "relecture non relancée (code $START_RC)"
    fin 5
  fi
  [ "$ETAPE_RC" -eq 0 ] || [ "$genre" = note ] || fin "$fin_etape"
  [ "$nom" != transcrire ] || transcription_avancee "$SONDE_N"  # T16 : une étape lourde par tour, si elle a avancé
}

# La liste des étapes et leur ordre (§ 3.2) : la relecture arrêtée est celle des étapes qui prennent le verrou de la chaîne.
etape consolider - r etape python registre_chaine.py consolider --source "$SOURCE"
etape reconcilier - r reconcilier_lancer  # la commande est celle de `reconcilier_lancer` (commun-v2.sh)
etape recuperer - r etape-publieur $PUBLIEUR recuperer --source "$SOURCE" $SORTIE_CHAINE
# BV-4b-1, T4 : les clics « retirer ce lien » du /bord, avant `detecter` : le rejet est posé sur les cartes avant tout ce qui les lit ensuite (l'étape
# `preparer` comprise). Relecture arrêtée (elle écrit des cartes sous le verrou de la chaîne), mais seulement si la sonde `a-bord-clics` (le Python de
# l'étape, sur le fichier du service `bord`, `RECO_BORD_DIR` suivie) trouve un clic que l'étape écrirait : interrupteur coupé, clic déjà appliqué ou en
# attente, la relecture n'est pas arrêtée (revue de BV-4b-1, tour 1, constats 2 et 8 : un `grep` sur un chemin fixe l'arrêtait à chaque tour).
# Codes de l'étape : 0 fait ou clic en attente ; 75 verrou tenu, relecture en marche ou garde refusée avant tout clic jugé (T13, sans alerte, le tour
# suivant reprend) ; 1 écriture en panne (T14, alerte, fin du tour) ; 3 `remises.json` illisible (T14 note, alerte « bord-clics : lecture ratée » une fois,
# le tour continue : revue de BV-4b-1, tour 2, constat 7). La sonde lance aussi l'étape pour un clic qui attend sans fin (constat 2) : sans étape lancée,
# l'alerte « sans suite » de `bord_envoi` ne partirait jamais.
etape bord-clics a-bord-clics r etape python bord_clics_tour.py --source "$SOURCE"
etape detecter - o etape $CHAINE detecter
etape transcrire a-transcrire o etape $CHAINE transcrire --une
etape extraire a-extraire r etape $CHAINE extraire
etape chercher-liens a-chercher-liens o etape $CHAINE chercher-liens
etape finaliser a-finaliser r etape $CHAINE finaliser
etape preparer - o etape-publieur $PUBLIEUR preparer --source "$SOURCE" $SORTIE_CHAINE -- lot
etape verser-publication - o etape-publieur python3 tools/metrics_report.py verser-publication --publication /publication
etape recover - o etape python metrics_report.py recover
etape veiller-modeles - o etape $CHAINE veiller-modeles
# PR-BANDEAUX, B4 (R-1, R-2, R-18) : les deux étapes de l'écran passent tout en dernier. Dans la V2 une étape coupée ou en échec finit le
# tour : ni une lecture coupée par sa borne, ni une vraie panne de `rapprocher` ne retarde ainsi l'audio, les liens, la finalisation, la
# publication ou la veille des modèles. L'ordre ne change aucun état : `rapprocher` cherche lui-même les liens des cartes qu'il crée.
# - `lire-bandeaux` : un épisode par tour, relecture ouverte (l'étape n'écrit que sous output/bandeaux/, rien de ce que lit la relecture).
#   Pas de T16 : l'étape rend 0 même en échec, et un épisode qui échoue repasse trois fois au plus avant `sans` ; `extraire` ne l'attend
#   pas (JUMELLE-A, A2, 1/12/2026 : l'audio et l'écran se lisent en parallèle). Sa borne est celle de l'horaire (N-4) ; le plancher de
#   `horaire.py` (10 min) est la marge : 198 s de calcul mesurées sur un épisode de 84 min, plus le téléchargement de la vidéo.
# - `rapprocher` : relecture arrêtée (il écrit des cartes, `recos/`, que la relecture lit), plancher de 10 min. Codes : 0 fait (un client
#   en panne aussi, dit une fois : le tour finit normalement et le ping T18 part), 75 verrou tenu (T13, sans alerte), 1 vraie panne (T14,
#   alerte « en échec », fin du tour). Un client en panne après un épisode en vraie panne rend 1 : l'alerte du premier ne se perd pas.
etape lire-bandeaux a-lire-bandeaux o etape $CHAINE lire-bandeaux --une
etape rapprocher a-rapprocher r etape $CHAINE rapprocher
# R4b-T4 (« R4 B », 27/11/2026 ; « Q4 A », 7/12/2026) : la relance quotidienne des sorties annoncées (§ 5.1 du plan des reprises R4 à R6). Elle écrit des
# cartes et des fiches sous le verrou de la chaîne, que la relecture ouverte tient : relecture arrêtée, mais la sonde `a-sorties` ne la laisse s'arrêter
# qu'un jour où il y a à faire : « rien » sans la variable, avant 6 h, un jour déjà traité ou sans rien à faire ; « travail » pour une carte en fenêtre,
# un ⏳ ou une annonce 🗓️ à envoyer, une carte illisible pas encore signalée, un signal à effacer, et l'alerte d'un interrupteur d'O2-7 coupé tant qu'elle
# n'est pas partie (revue de R4b, dernier tour : un interrupteur coupé ne rend pas « rien » tout de suite). Codes : 0 fait ; 75 verrou tenu (T13, fin du tour sans alerte, le
# tour suivant reprend) ; 1 état illisible (T14, panne : alerte, fin du tour). Après `rapprocher` (CR-3, EL-1) : sa panne ne retarde ni la publication ni les
# bandeaux ; avant `graphies` : un échec de celles-ci peut durer 30 jours et ne doit pas arrêter la relance.
etape sorties a-sorties r etape python sorties_annoncees.py --source "$SOURCE"
# PR-VOIX, C2 (plan du 14/12/2026, § 3) : la suggestion du recommandeur par la voix, un épisode par passage, du plus ancien au plus récent. Service `voix` (sans réseau, torch),
# non `etape` : le premier mot de la commande est le service. Relecture ouverte (elle n'écrit que sous `output/voix/`), plancher de 15 min, sonde `a-voix` (« rien » interrupteur
# coupé). Avant `graphies` (une panne de celles-ci peut durer 30 jours) ; compromis écrit : une panne de `voix` finit le tour avant `graphies`, elle compte un essai, trois essais
# mettent l'épisode en `sans` : trois tours perdus au plus. Codes : 0 fait ; 4 une note (alerte « voix : lecture ratée » une fois, le tour continue) ; 75 verrou tenu (T13) ; tout
# autre code, le 3 d'`entree.sh` compris, une panne. Image absente : une note et une alerte (`voix_image`), jamais une panne.
etape voix a-voix o voix python voix_tour.py voix
# R6 A (27/11/2026), R6-T4 : le rattrapage des graphies corrigées après la finalisation (30 jours), comme `tick.sh` de la V1 ; idempotent,
# sans verrou, relecture ouverte. Code 3 (une lecture ratée) : une alerte « graphies : lecture ratée » une fois par motif, et le tour va jusqu'au
# ping T18 (§ 5.2). RV1-2 et RV2-1 (revue, tours 1 et 2, 7/12/2026) : par `graphies_tour.py`, qui rend 0, 3 (le 1 de `graphies.py`) ou 2 (toute
# exception) ; sans lui, un plantage de Python (code 1 aussi) passerait pour une note et le ping partirait. La copie de la V1 ne peut pas changer.
# La note et la panne ont deux noms d'alerte : une note qui dure 30 jours n'éteint pas l'alerte d'une panne. Tout autre code (1 compris) est une panne.
etape graphies - o etape python graphies_tour.py

# T18 : toutes les étapes ont été vues (lancées, ou passées par T5 et T8).
noter "tour T18 fin du tour"
if [ -n "${RECO_V2_PING:-}" ]; then
  printf 'url = "%s"\n' "$RECO_V2_PING" | curl -fsS -m 10 -o /dev/null -K - || echo "ping de surveillance en échec" >&2
fi
fin 0
