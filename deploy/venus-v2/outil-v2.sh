#!/bin/sh
# Un outil de la chaîne de la V2 lancé à la main : `outil-v2.sh <étape> [arguments…]` ou `outil-v2.sh --outil <fichier>.py [arguments…]`
# (PR-ATELIER, plan du 25/11/2026, tranche C2b ; § 3.4, ligne « commande à la main » ; OUT-1 à OUT-4). Garde : tests/test_atelier_outil.py.
#
# T1-7 (revue 1 de la partie C, 25/11/2026, décision de la session) : AT-Q2 A (« rien à la main dans les données, tout par `outil-v2.sh` »)
# et le refus de la garde (`tools/garde_ecriture.py`, G4, G5, GAR-8) renvoient tous les outils de `tools/` à ce script, pas seulement
# les étapes de `traiter_nouveaux_episodes.py`. `--outil <fichier>.py` lance donc `python <fichier>.py [arguments…]` dans le service
# `etape` (dossier `tools/`), après les mêmes gardes, avec le plancher de 5 min des commandes inconnues (OUT-3), la sonde de la V1 et la
# relecture arrêtée (un outil inconnu peut écrire ce que la relecture lit). Le nom est un nom seul : ni chemin, ni option, ni `..` ; les
# outils de publication et de commentaire, tout nom qui contient « publi » ou « comment » (revue 2, T2-7), sont refusés comme
# `publier` et `commenter` (OUT-1). Les outils qui demandent le verrou du
# publieur (réconciliation) gardent `reconcilier-v2.sh`.
# PR-VOIX, C2 : `--service voix --outil <fichier>.py` (apprentissage des références : `voix_apprendre.py --saison N`, sans réseau) lance le même outil
# dans le service `voix`, mêmes gardes. `voix_modele.py telecharger` et `voix_tour.py son-references` ont besoin du réseau, que `voix` n'a pas :
# ils passent par `--outil` seul, dans `etape` (`telecharger` retire lui-même `HF_HUB_OFFLINE`, que `etape` ne pose pas).
#
# L'étape est une étape de `traiter_nouveaux_episodes.py` (detecter, transcrire, extraire, a-extraire…), lancée comme le tour la lance
# (`etape python traiter_nouveaux_episodes.py --source … <étape> …`, sous L1 et L3 par `entree.sh`). Les gardes sont celles du tour
# (fonctions de commun-v2.sh, F2), dans cet ordre, chacune sans rien lancer quand elle refuse :
# - OUT-1 : `publier` et `commenter` ne se lancent jamais à la main (code 2) ; sans étape, ou avec une option en tête : l'usage (2) ;
# - T0 (T1-17, revue 2 T2-3) : la crontab de la V1 n'est plus celle que l'horaire connaît : refus (3) ;
# - T2 : dans une fenêtre de la V1, ou à une heure illisible : refus (3) ;
# - ATELIER-D3 : L2 (verrous/tour.lock) pris sans attendre : « un tour tourne », refus (75) ;
# - T8 : la marge avant la prochaine heure de la V1, d'après `horaire.py tient` et `output/tour/durees.json` ; une étape inconnue de la
#   table des planchers reçoit celui de 5 min (OUT-3) : refus (3) ;
# - T9 à T11 : la sonde de la V1 (« la V1 a un épisode à transcrire ? ») pour toute étape qui écrit, pas pour une sonde `a-…` :
#   0 refus (3), 75 la V1 tourne (75), autre panne (5).
# - « V1-ARRETEE » (1/1/2027, marqueur `$RECO_V2_RACINE/V1-ARRETEE`) : plus de ligne de la V1 acceptée, plus de fenêtre, une
#   échéance à 2 h pour T8, plus de sonde de la V1, et son verrou absent est recréé.
# Puis l'étape, relecture arrêtée pour `extraire`, `finaliser` et `rapprocher` par `lancer_etape_relecture_arretee` (OUT-4, la fonction du tour) ; une
# relecture non arrêtée ne lance pas l'étape (5), une relecture non relancée alerte (5). Le code rendu est celui de l'étape (75 : un
# verrou est pris ; 124 : coupée par sa borne). Une étape réussie note sa durée (`duree_noter`, comme le tour), une sonde non.
#
# Rien ne passe par le journal du tour : la personne qui lance lit la sortie. Pas d'alerte, sauf la relecture non relancée (personne
# ne la relancerait). Variables lues : RECO_V2_RACINE (obligatoire : verrous/, output/tour/), RECO_V2_HOTE (par défaut le dossier de
# ce script), RECO_V2_ALERTES (par défaut output/tour/alertes), RECO_V2_ENV_SALON (pour l'alerte), RECO_V2_RELECTURE (N-1) ; l'heure est
# RECO_HORAIRE_MAINTENANT quand elle est posée (F15). Aucune valeur d'infrastructure ici.
#
# raccourci : la liste des étapes qui arrêtent la relecture (`extraire`, `finaliser`, `rapprocher`) redit la colonne « r » de `tour-v2.sh` pour les
# étapes de la chaîne ; `consolider`, la réconciliation et `recuperer` ne se lancent pas par cet outil. À unifier si une troisième liste apparaît.
set -u
SOURCE=un-bon-moment
CHAINE="python traiter_nouveaux_episodes.py --source $SOURCE"

USAGE="usage : outil-v2.sh <étape> [arguments…] | outil-v2.sh [--service voix] --outil <fichier>.py [arguments…]"
[ "$#" -gt 0 ] || { echo "$USAGE" >&2; exit 2; }
ETAPE=$1
shift
# PR-VOIX, C2 (plan du 14/12/2026, § 3) : `--service voix --outil <fichier>.py` lance l'outil dans le service `voix` (sans réseau, torch) au lieu de `etape` ;
# seul service accepté, toujours suivi de `--outil` : les mêmes gardes valent ensuite, le nom de l'outil est contrôlé comme pour `etape`.
SERVICE=etape
if [ "$ETAPE" = --service ]; then
  [ "${1:-}" = voix ] && [ "${2:-}" = --outil ] || { echo "$USAGE" >&2; exit 2; }
  SERVICE=voix; ETAPE=$2
  shift 2
fi
OUTIL=
case "$ETAPE" in
  publier|commenter) echo "outil-v2 : « $ETAPE » n'est pas lancée à la main : l'atelier ne publie ni ne commente" >&2; exit 2 ;;
  --outil)  # T1-7 : un outil de `tools/`, par son nom seul (ni chemin, ni option), lancé tel quel dans le service `etape`
    [ "$#" -gt 0 ] || { echo "$USAGE" >&2; exit 2; }
    OUTIL=$1; ETAPE=$1
    shift
    case "$OUTIL" in
      *publi*|*comment*)  # T2-7 : une règle sur le nom, pas une liste de préfixes (review_publier.py, client_publieur.py…)
        echo "outil-v2 : « $OUTIL » n'est pas lancé à la main : l'atelier ne publie ni ne commente" >&2; exit 2 ;;
      -*|.*|*[!A-Za-z0-9_.-]*|*..*) echo "$USAGE" >&2; exit 2 ;;  # pas d'option, de chemin, de `..`, de signe de shell
      *.py) ;;
      *) echo "$USAGE" >&2; exit 2 ;;
    esac ;;
  -*) echo "$USAGE" >&2; exit 2 ;;
esac
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RECO_V2_RACINE/output/tour/alertes}"
DUREES="$RECO_V2_RACINE/output/tour/durees.json"

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
cd "$RECO_V2_HOTE" || exit 1

gardes_hote outil-v2 "$ETAPE" 0 crontab || exit $?  # crontab de la V1 (T2-3), fenêtre, L2 (tenu jusqu'à la fin de ce script, comme le tour), marge : commun-v2.sh

SONDE=0
[ -n "$OUTIL" ] || case "$ETAPE" in a-*) SONDE=1 ;; esac
if [ "$SONDE" -eq 0 ] && [ "$RECO_V1_ARRETEE" != 1 ]; then  # « V1-ARRETEE » : plus de V1 à sonder
  lancer_etape sonde-v1 $CHAINE a-transcrire --exiger-episodes; rc=$?
  case "$rc" in
    0) echo "outil-v2 : refus, la V1 a un épisode à transcrire : elle le fera à son tour" >&2; exit 3 ;;
    1) ;;
    75) echo "outil-v2 : la V1 tourne (verrou pris) : réessayer plus tard" >&2; exit 75 ;;
    *) echo "outil-v2 : sonde de la V1 en panne (code $rc)" >&2; exit 5 ;;
  esac
fi

debut=$(date +%s)
if [ -n "$OUTIL" ]; then  # un outil inconnu de la table : relecture arrêtée (il peut écrire ce que la relecture lit), plancher de 5 min
  lancer_etape_relecture_arretee "$SERVICE" python "$OUTIL" "$@"
else
  case "$ETAPE" in
    # rapprocher (PR-BANDEAUX, B4 : il écrit des cartes dans `recos/`, que la relecture lit), comme dans le tour ; `rapprocher --guid <guid>` aussi
    extraire|finaliser|rapprocher) lancer_etape_relecture_arretee etape $CHAINE "$ETAPE" "$@" ;;
    # lire-bandeaux --guid <guid> (PR-BANDEAUX, B3a : le remède est d'effacer le fichier de l'épisode, puis de relancer) passe ici, relecture ouverte
    *) lancer_etape etape $CHAINE "$ETAPE" "$@"; STOP_RC=0; START_RC=0 ;;
  esac
fi
if [ "$STOP_RC" -ne 0 ]; then
  echo "outil-v2 : relecture non arrêtée (code $STOP_RC) : $ETAPE non lancée" >&2
  exit 5
fi
rc=$ETAPE_RC
if [ "$rc" -eq 0 ] && [ "$SONDE" -eq 0 ]; then
  duree_noter "$DUREES" "$ETAPE" "$(($(date +%s) - debut))"
fi
if [ "$START_RC" -ne 0 ]; then
  echo "outil-v2 : relecture non relancée (code $START_RC)" >&2
  alerter "relecture non relancée" "relecture non relancée (code $START_RC)"
  exit 5
fi
exit "$rc"
