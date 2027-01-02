#!/bin/sh
# La copie de nuit des données de la V2, lancée par la sauvegarde de venus (PR-SAUVEGARDE, plan du 25/11/2026, tranches S5a à S5c ; table E, E0 à E14).
# Le script source commun-v2.sh (les verrous, l'arrêt et la relance de la relecture, les alertes : F2) et lit les chemins copiés dans
# `instantane.py table` (SAUV-D4) ; aucune règle n'est recopiée ici. Garde : tests/test_sauvegarde_instantane_script.py.
#
# SAUV-D2 : en `sh`, avec un contrôle explicite à chaque étape (`set -e` ne joue pas dans une fonction appelée sous `||`) ; les attentes
# longues (L2 en E1 dans `prendre_verrou`, `verif-copie` en E9 ici) tournent en fond, pour qu'un signal les interrompe aussitôt sous `dash` ;
# un signal pendant E9 arrête aussi le conteneur de l'étape (`docker stop`, `nettoyer`). Corrections du tour 1, T1-5 et T1-14 (26/11/2026).
#
# Variables lues : RECO_V2_RACINE et RECO_V2_ENV_SALON (exigées), RECO_V2_VERSION (exigée, S5c : la version va au RESUME.json et donne l'image de
# `verif-copie` ; l'environnement, à défaut `$RECO_V2_RACINE/.env` que `deployer-v2.sh` réécrit à chaque déploiement, par `version_v2`, T1-7),
# RECO_V2_HOTE (par défaut le dossier de ce script),
# RECO_V2_ALERTES (par défaut celui du tour : un motif d'alerte se lève au même endroit), RECO_V2_INSTANTANE_ATTENTE (attente de L2, en
# secondes : chiffres, sans zéro de tête, au moins 1 ; 2 400 par défaut, SV-Q1 B) et RECO_V2_RELECTURE (N-1, lue par commun-v2.sh).
# Codes : 0 (aussi quand seule la rotation échoue : alerte, la copie est en place) ; 2 usage ou variable ; 3 fichier de verrou impossible à ouvrir ; 4 `flock` en erreur ; 5 panne ; 75 verrou non obtenu, ou
# un autre instantané tourne ; 128 + n un signal. Tout échec après E0 relance la relecture si elle est arrêtée, efface le dossier
# provisoire et alerte (« copie Reco en échec ») ; le 75 du verrou propre, lui, ne touche à rien et n'alerte pas : la copie en cours le fera.
# Écart au plan (S5a) : `instantane.py telemetrie` fait aussi le contrôle d'intégrité de la base copiée (E8), donc sous les verrous, en E5.
set -u
[ -n "${RECO_V2_RACINE:-}" ] || { echo "instantane : RECO_V2_RACINE, la racine de la V2 sur l'hôte, n'est pas posée" >&2; exit 2; }
[ -n "${RECO_V2_ENV_SALON:-}" ] || { echo "instantane : RECO_V2_ENV_SALON, le fichier des variables RECO_MATRIX_*, n'est pas posée" >&2; exit 2; }
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RECO_V2_RACINE/output/tour/alertes}"
export RECO_V2_HOTE RECO_V2_ALERTES
INST="$RECO_V2_RACINE/instantane"
TMP=""
VERIF=""
VERIF_PID=""
RELANCE_RC=0
MOTIF="copie Reco en échec"

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1  # `instantane` (instantane.py) et `verifier_copie` (E9) en viennent
# F17 : refusée ici, avant toute étape ; absente, la copie n'échouerait qu'en E9, après l'arrêt de la relecture (le compose l'exige aussi).
version_v2 || { echo "instantane : RECO_V2_VERSION, la version de la V2 qui fait la copie, n'est ni dans l'environnement ni dans $RECO_V2_RACINE/.env" >&2; exit 2; }

# Ce que chaque sortie défait : le `flock` en attente, les verrous (la relecture est relancée si elle est arrêtée), le dossier provisoire.
nettoyer() {
  arreter_verrou_en_attente
  # T1-5 : la vérification (E9) tourne en fond ; le conteneur s'arrête d'abord (son client finit alors tout seul), puis le fond est tué
  if [ -n "${VERIF_PID:-}" ]; then
    docker stop "$(etape_nom)" >/dev/null 2>&1 || echo "instantane : $(etape_nom) déjà arrêté, ou docker stop en échec" >&2
    kill "$VERIF_PID" 2>/dev/null
  fi
  verrous_copie_rendre || RELANCE_RC=5  # l'alerte « relecture non relancée » est déjà partie
  [ -z "$TMP" ] || rm -rf "$TMP"
  [ -z "$VERIF" ] || rm -f "$VERIF"
}
# echouer <code> <cause> : la relance et le ménage, puis l'alerte qui nomme la cause et la copie saine gardée, puis la sortie.
echouer() {
  local code=$1 gardee
  nettoyer
  echo "instantane : $2" >&2
  # T1-10 (F2) : la règle de nom et de date est celle de la rotation, `instantane.py derniere` ; une copie datée du futur n'est pas nommée
  if gardee=$(instantane derniere "$INST"); then
    if [ -n "$gardee" ]; then gardee="la dernière copie saine, $gardee, est gardée"; else gardee="il n'y a aucune copie saine"; fi
  else gardee="la dernière copie saine n'a pas pu être cherchée"; fi
  alerter "$MOTIF" "$MOTIF : $2 ($gardee)"
  exit "$code"
}
sur_signal() { nettoyer; exit $((128 + $1)); }
trap 'sur_signal 1' HUP
trap 'sur_signal 2' INT
trap 'sur_signal 15' TERM

# --- E0 : variables, verrou propre, ménage des restes -------------------------------------------------------------------------
ATTENTE="${RECO_V2_INSTANTANE_ATTENTE:-2400}"
case "$ATTENTE" in *[!0-9]*|0*) echouer 2 "RECO_V2_INSTANTANE_ATTENTE « $ATTENTE » n'est pas un nombre de secondes (entier sans zéro en tête, au moins 1)" ;; esac
cd "$RECO_V2_HOTE" || exit 2
prendre_verrou 4 "$RECO_V2_RACINE/verrous/instantane.lock"; rc=$?  # sans attente : le verrou propre se rend à la fin du processus
case "$rc" in
  0) ;;
  75) echo "instantane : un autre instantané tourne : rien n'a été touché" >&2; exit 75 ;;
  3) echouer 3 "le verrou de l'instantané ne s'ouvre pas : $VERROU_FICHIER" ;;
  *) echouer 4 "flock de l'instantané en erreur (code $VERROU_RC)" ;;
esac
restes=$(instantane menage "$INST") || echouer 5 "ménage des restes en échec"
[ -z "$restes" ] || printf 'instantane : restes effacés (F4) :\n%s\n' "$restes" >&2
table=$(instantane table) || echouer 5 "instantane.py table en échec"

# --- E1 à E4 : les quatre verrous, la relecture arrêtée -----------------------------------------------------------------------
verrous_copie_prendre "$ATTENTE"; rc=$?
case "$rc" in
  0) ;;
  75) echouer 75 "verrou $COPIE_REFUS pris par un autre, rien n'a été copié" ;;
  3) echouer 3 "verrou $COPIE_REFUS impossible à ouvrir : $VERROU_FICHIER" ;;
  4) echouer 4 "flock du verrou $COPIE_REFUS en erreur (code $VERROU_RC)" ;;
  *) echouer 5 "arrêt de la relecture en échec" ;;
esac

# --- E5 : le dossier provisoire, un rsync par chemin, la télémétrie ----------------------------------------------------------
TMP="$INST/.en-cours-$$"  # jamais pris pour une copie : il commence par un point
mkdir -p "$INST" && mkdir "$TMP" || echouer 5 "dossier provisoire impossible à créer : $TMP"
for sort in copie facultatif; do
  for chemin in $(printf '%s\n' "$table" | awk -F'\t' -v s="$sort" '$1 == s { print $2 }'); do
    [ "$sort" = copie ] || [ -e "$RECO_V2_RACINE/$chemin" ] || continue  # un facultatif absent est noté par `resume`, jamais créé à la source
    rsync -aR "$RECO_V2_RACINE/./$chemin" "$TMP/" || echouer 5 "rsync de $chemin en échec (code $?)"
  done
done
base=$(printf '%s\n' "$table" | awk -F'\t' '$1 == "sqlite" { print $2 }')
etat=$(instantane telemetrie "$RECO_V2_RACINE/$base" "$TMP/$base" 2>&1) || echouer 5 "télémétrie refusée : $etat"

# --- E6 : la chaîne, puis la relecture, puis les autres verrous (E14 : code 5 si la relance a échoué) ---------------------------
verrous_copie_rendre || RELANCE_RC=5

# --- E7 : le contrôle d'ensemble des chemins -----------------------------------------------------------------------------------
refus=$(instantane ensemble "$TMP" 2>&1) || echouer 5 "contrôle d'ensemble refusé : $refus"

# --- E9 : la vérification, sur la copie complète, avant le résumé et avant toute mise en place (SAUV-D5, D6) ---------------------
# La ligne JSON de `verifier-copie.ts` va hors de la copie (le manifeste ne la couvre pas) ; le ménage d'E0 en efface les restes.
VERIF="$INST/.en-cours-$$.verification.json"
# En fond puis `wait` (SAUV-D2, T1-5 : un signal sort aussitôt, sous `dash` aussi), sans le descripteur 4 : le client `docker` orphelin ne garderait pas le verrou.
# `exec 4>&-` dans le sous-shell, jamais `verifier_copie … 4>&- &` : sous `dash`, ce dernier en garde une copie dans le sous-shell
# (piège vu dans tick.sh de la V1, 6/12/2026), qui tiendrait le verrou après un `kill -9` du script.
( exec 4>&-; verifier_copie "$TMP" ) > "$VERIF" &  # commun-v2.sh : la même commande que `restaurer-v2.sh verifier`
VERIF_PID=$!; wait "$VERIF_PID"; vrc=$?; VERIF_PID=""
if [ "$vrc" -ne 0 ]; then
  # T1-14 (F4) : la raison du refus n'est que dans la ligne JSON, que le ménage efface : l'alerte cite les règles refusées, ou la ligne tronquée à 300 signes
  regles=$(python3 -c 'import json, sys; print(", ".join(r["regle"] for r in json.load(sys.stdin)["refus"]))' < "$VERIF" 2>/dev/null)
  if [ -n "$regles" ]; then regles="règles refusées : $regles"; else regles="ligne de vérification : $(head -c 300 "$VERIF" | tr '\n' ' ')"; fi
  echouer 5 "vérification de la copie en échec (code $vrc) ; $regles"
fi
# SV-Q2 B : une règle gardée ne refuse pas la copie, elle alerte. raccourci : le statut se lit par grep dans la ligne compacte de
# `JSON.stringify` ; un autre format le manquerait, et `resume` (E10) refuse tout statut autre que saine ou gardee.
if grep -q '"statut":"gardee"' "$VERIF"; then
  alerter "règle rouge dans la copie" "règle rouge dans la copie : la copie est gardée, ses règles rouges sont dans RESUME.json (bloquants)"
fi

# --- E10 : le résumé, avant le manifeste qui le couvre (O-04) ; E11 : le manifeste, relu par le vrai sha256sum --------------------
refus=$(instantane resume "$TMP" "$VERIF" "$RECO_V2_VERSION" 2>&1) || echouer 5 "résumé refusé : $refus"
refus=$(instantane manifeste "$TMP" 2>&1) || echouer 5 "manifeste refusé : $refus"
refus=$(cd "$TMP" && sha256sum -c --strict --quiet MANIFESTE.sha256 2>&1) || echouer 5 "sha256sum -c refuse la copie : $refus"
refus=$(instantane ensemble "$TMP" --manifeste 2>&1) || echouer 5 "contrôle du manifeste refusé : $refus"

# --- E12 : irréversible, le nom (refusé s'il existe déjà : jamais d'écrasement ni de dossier imbriqué), puis la mise en place -------
NOM=$(instantane nom "$INST" 2>&1) || echouer 5 "nom de la copie refusé : $NOM"
mv "$TMP" "$INST/$NOM" || echouer 5 "mise en place de la copie impossible : $INST/$NOM"  # en place, $TMP n'existe plus : le ménage final est sans effet

# --- E13 : irréversible 2, la rotation, après le mv seulement. Pas `echouer` : la copie en place est bonne, il alerterait « copie Reco en
# échec » et sortirait 5. Une rotation en échec ou qui garde les anciennes (garde) donne « anciennes copies gardées » ; code 0 (SAUV-D7).
rotation_sure=1
if rot=$(instantane rotation "$INST" "$NOM" 2>&1); then
  garde=$(printf '%s\n' "$rot" | awk -F'\t' '$1 == "garde" { print $2 }')
  futur=$(printf '%s\n' "$rot" | awk -F'\t' '$1 == "futur" { printf "%s ", $2 }')
else
  rotation_sure=0; futur=""; garde="la rotation a échoué ($rot)"
fi
[ -z "$garde" ] || alerter "anciennes copies gardées" "anciennes copies gardées : $garde ; la copie $NOM est en place"
[ -z "$futur" ] || alerter "copie datée du futur" "copie datée du futur : ${futur% } ; la renommer ou l'effacer à la main"

# --- E14 : la levée des motifs dont la cause a cessé (SAUV-D7). « relecture non relancée » est levée par `relecture_relancer`. ---------
alerte_levee "$MOTIF"
# Une règle rouge se lève quand la copie en place est saine ; une rotation en échec ne dit rien de `futur` : son motif reste.
grep -q '"statut":"saine"' "$VERIF" && alerte_levee "règle rouge dans la copie"
[ -n "$garde" ] || alerte_levee "anciennes copies gardées"
{ [ -n "$futur" ] || [ "$rotation_sure" -eq 0 ]; } || alerte_levee "copie datée du futur"
nettoyer
exit "$RELANCE_RC"
