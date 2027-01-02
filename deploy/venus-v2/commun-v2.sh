# Les fonctions communes des scripts de l'hôte de la V2 (PR-ATELIER, plan du 25/11/2026, tranche C1a ; § 3.2).
# Ce fichier se source (`. commun-v2.sh`), il ne se lance pas : `tour-v2.sh` (C1b), `outil-v2.sh`, `reconcilier-v2.sh`
# les enchaînent, une seule fois écrites (F2). Aucune valeur d'infrastructure : chemins et adresses viennent de
# variables ou d'arguments. Garde : tests/test_atelier_commun.py.
#
# Variables lues : RECO_V2_HOTE (le dossier de ces scripts et de `horaire.py`), RECO_V2_ALERTES (le dossier des motifs
# déjà alertés), RECO_V2_ENV_SALON (le fichier qui porte RECO_MATRIX_HOMESERVER, _TOKEN et _ROOM), RECO_V2_RELECTURE,
# RECO_V2_ETAPE_GRACE, RECO_V2_RACINE (son marqueur `V1-ARRETEE`, d'où la variable posée RECO_V1_ARRETEE, 1 ou 0) ; l'heure est
# `RECO_HORAIRE_MAINTENANT` quand elle est posée (F15). Les commandes `docker
# compose` se lancent depuis le dossier du compose (ou avec COMPOSE_FILE) : rien ici ne nomme son chemin.
#
# ATELIER-D3, D4 : les verrous sont pris par le script appelant (L2) et par `entree.sh` (L3, L1), pas ici.
# ATELIER-D6 : l'horaire est `horaire.py`, lancé par le `python3` de l'hôte.
# ATELIER-D7 : la crontab de la V1 doit porter exactement les trois horaires connus, plus les facultatifs de
#   `horaire.py` au plus une fois (T0 ; TOUR-V2, 6/12/2026).
# ATELIER-D14 : un compteur d'attente par clé, dans un fichier JSON (T9 : l'attente de la V1, F2).
# ATELIER-D15 : les alertes vont au salon de la V2 par `curl`, jamais par Docker : une panne de Docker (code 125, T7)
#   doit pouvoir s'alerter. Une alerte part une fois tant que son motif dure ; un envoi raté se retente au tour suivant.
# ATELIER-D13, C3a (25/11/2026, F2) : la réconciliation et la note de `dernier-commit` (`reconcilier_lancer`) sont ici, pour le tour
#   et `reconcilier-v2.sh`, qui ne les écrivent plus chacun de leur côté.
# ATELIER-D3, C3b (25/11/2026, F2) : la prise de L2 (`prendre_l2`) est ici, pour le tour et pour les commandes à la main, et le bloc
#   « fenêtre de la V1, L2, marge » (`gardes_hote`) pour `outil-v2.sh`, `reconcilier-v2.sh` et `deployer-v2.sh` ; la crontab de la
#   V1 en tête, pour les deux premiers seulement (T2-3).
# PR-SAUVEGARDE, S4 (26/11/2026, F2) : une seule façon de prendre un verrou (`prendre_verrou`, pour L2, L3 de `deployer-v2.sh` et la
#   séquence de la copie) ; `lancer_etape` accepte une borne donnée (ETAPE_BORNE) ; `verrous_copie_prendre` et `verrous_copie_rendre` sont
#   la séquence commune à l'instantané et à `remettre`. Garde : tests/test_atelier_commun_verrous.py.
# N-1 : avec RECO_V2_RELECTURE=absente, la relecture n'est ni arrêtée ni relancée, et jamais trouvée arrêtée.
# N-4 : une étape est lancée sous `timeout`, bornée par `horaire.py borne` ; à l'expiration, `docker stop`.
#
# Codes : `horaire` rend ceux de `horaire.py` (0, 1, 2) ; `lancer_etape` rend celui de l'étape (124 : coupée par sa
# borne, 137 : tuée après le délai de grâce, coupée elle aussi quand la borne est écoulée, ETAPE_COUPEE ; 70 : borne illisible,
# étape non lancée). La borne est celle de l'horaire, ou ETAPE_BORNE (secondes, entier sans zéro en tête) quand elle est posée.

horaire() { python3 "${RECO_V2_HOTE:?RECO_V2_HOTE : le dossier des scripts de l'hôte}/horaire.py" "$@"; }

# « V1-ARRETEE » (1/1/2027) : le fichier ordinaire `$RECO_V2_RACINE/V1-ARRETEE` dit que la crontab de la V1 est retirée. Lu une
# seule fois, au chargement : un tour garde le même régime du début à la fin. Une valeur héritée (crontab, terminal) est écrasée.
# `horaire.py` lit la variable ; sans racine, ou avec autre chose qu'un fichier ordinaire, c'est le régime d'avant.
RECO_V1_ARRETEE=0
v1_marqueur=${RECO_V2_RACINE:+$RECO_V2_RACINE/V1-ARRETEE}
if [ -f "$v1_marqueur" ] && [ ! -L "$v1_marqueur" ]; then RECO_V1_ARRETEE=1
elif [ -e "$v1_marqueur" ] || [ -L "$v1_marqueur" ]; then echo "V1-ARRETEE n'est pas un fichier ordinaire, lu comme absent : $v1_marqueur" >&2; fi
export RECO_V1_ARRETEE

# T0 : 0 conforme ; 1 écart (une ligne par écart sur la sortie) ; 2 `crontab -l` en échec (pas une crontab vide).
verifier_crontab_v1() {
  local texte
  texte=$(crontab -l) || { echo "verifier_crontab_v1 : crontab -l en échec (code $?)" >&2; return 2; }
  printf '%s\n' "$texte" | horaire crontab-v1
}

# T1 : le verrou de la V1 (chemin en argument) est un fichier ordinaire ; sinon le montage en ferait un dossier.
verifier_verrou_v1() {
  # « V1-ARRETEE » : plus de `tick.sh` pour recréer le verrou ni le rajeunir ; les deux se font ici, au même chemin. Rajeuni à chaque
  # passage, il n'est pas effacé en plein tour par le nettoyage de `/tmp` (10 jours). Ni un lien ni un dossier n'est touché.
  if [ "$RECO_V1_ARRETEE" = 1 ] && [ ! -L "$1" ] && { [ -f "$1" ] || [ ! -e "$1" ]; }; then touch "$1"; fi
  [ -f "$1" ] || { echo "le verrou de la V1 est absent ou n'est pas un fichier ordinaire : $1" >&2; return 1; }
}

# --- la relecture (T4, T12, T15) --------------------------------------------------------------------------------------
# relecture_geree : le seul lecteur de RECO_V2_RELECTURE (revue 2, T2-2, F2), pour le tour, les commandes à la main et le
# déploiement : l'environnement, à défaut la ligne de `$RECO_V2_RACINE/.env` (N-1 : « `.env` de la V2 gagne RECO_V2_RELECTURE »).
# Avant, seul le déploiement lisait `.env` : une relecture posée absente là n'était pas créée, et le tour la trouvait arrêtée.
relecture_geree() {
  local valeur=${RECO_V2_RELECTURE:-}
  [ -n "$valeur" ] || [ ! -r "${RECO_V2_RACINE:-}/.env" ] || valeur=$(lire_variable "$RECO_V2_RACINE/.env" RECO_V2_RELECTURE)
  case "${valeur:-lancee}" in
    lancee) return 0 ;;
    absente) return 1 ;;
    *) echo "RECO_V2_RELECTURE : « $valeur » inconnue (lancee ou absente), lue comme lancee" >&2; return 0 ;;
  esac
}
# Un arrêt ou une relance réussis lèvent l'alerte de leur propre échec (T1-1 : une seule levée, F2, pour le tour et les commandes à la main).
relecture_arreter() { relecture_geree || return 0; docker compose stop review && alerte_levee "relecture non arrêtée"; }
relecture_relancer() { relecture_geree || return 0; docker compose start review && alerte_levee "relecture non relancée"; }
# T4 : 0 arrêtée, 1 elle tourne, 2 Docker ne répond pas (on ne sait pas).
relecture_trouvee_arretee() {
  relecture_geree || return 1
  local ids
  ids=$(docker compose ps --status running -q review) || { echo "relecture_trouvee_arretee : docker compose ps en échec (code $?)" >&2; return 2; }
  [ -z "$ids" ]
}

# --- le lancement d'une étape (N-4) -----------------------------------------------------------------------------------
# etape_nom : le nom du conteneur d'une étape de ce processus ; `docker stop "$(etape_nom)"` l'arrête (PR-SAUVEGARDE, tour 1, T1-5 : un signal
# pendant E9 de l'instantané). `$$` est celui du script, même dans un `$( )` ou un fond.
# ETAPE_SUFFIXE (facultatif, lettres et tirets) : un nom propre à chaque étape d'un même script, `reco-v2-etape-<pid>-<suffixe>` (BV-4b-2, revue du
# tour 1, constat 3 : l'envoi, les sorties, le rappel et le marquage du /bord portaient le même nom, et un conteneur resté après une coupe
# faisait refuser ce nom à l'étape suivante). Posé puis vidé en gestes séparés, comme ETAPE_BORNE ; sans lui, le nom ne change pas.
etape_nom() { echo "reco-v2-etape-$$${ETAPE_SUFFIXE:+-$ETAPE_SUFFIXE}"; }
# lancer_etape <service> <commande…> : le code de l'étape en retour et dans ETAPE_RC, sa sortie sur la sortie. Avec
# ETAPE_TERMINAL=1 (la confirmation de `reconcilier-v2.sh`, P5) : sans `-T`, et `timeout --foreground` pour que `docker` garde
# le terminal (sinon `timeout` le met en arrière-plan et le terminal le suspend).
# ETAPE_COUPEE vaut 1 quand l'étape a été coupée par sa borne : 124, ou 137 une fois la borne écoulée (revue 2, T2-4 : `timeout
# --kill-after` rend 137 quand il a dû tuer le client après le délai de grâce ; un 137 plus tôt est une panne, un conteneur tué).
lancer_etape() {
  local borne nom debut sans_terminal=-T avant_plan=
  ETAPE_COUPEE=0
  if [ -n "${ETAPE_BORNE:-}" ]; then  # PR-SAUVEGARDE S4 : une borne donnée (la vérification d'une copie, 15 min) remplace celle de l'horaire
    borne=$ETAPE_BORNE
    case "$borne" in *[!0-9]*|0*) echo "lancer_etape : ETAPE_BORNE « $borne » n'est pas un nombre de secondes (entier sans zéro en tête, au moins 1) : étape non lancée" >&2; ETAPE_RC=70; return 70 ;; esac
  else
    borne=$(horaire borne) || { echo "lancer_etape : borne de l'étape illisible (code $?) : étape non lancée" >&2; ETAPE_RC=70; return 70; }
  fi
  nom=$(etape_nom)
  [ "${ETAPE_TERMINAL:-}" != 1 ] || { sans_terminal=; avant_plan=--foreground; }
  debut=$(date +%s)
  # shellcheck disable=SC2086  # les deux variables sont vides ou une option : le mot doit disparaître quand elles sont vides
  timeout $avant_plan --kill-after="${RECO_V2_ETAPE_GRACE:-60s}" "$borne" docker compose run --rm $sans_terminal --name "$nom" "$@"
  ETAPE_RC=$?
  case "$ETAPE_RC" in
    124) ETAPE_COUPEE=1 ;;
    137) [ $(($(date +%s) - debut)) -lt "$borne" ] || ETAPE_COUPEE=1 ;;
  esac
  case "$ETAPE_RC" in  # `timeout` ne tue que le client : le conteneur de l'étape s'arrête à part
    124|137) docker stop "$nom" >/dev/null 2>&1 || echo "lancer_etape : $nom déjà arrêté, ou docker stop en échec" >&2 ;;
  esac
  return "$ETAPE_RC"
}

# PR-SAUVEGARDE, S7a (26/11/2026, F2) : ce que partagent `instantane-v2.sh` (E9) et `restaurer-v2.sh verifier`. `instantane` lance
# `instantane.py` ; `verifier_copie <dossier>` rejoue la vérification d'une copie par la même commande (15 min, copie en lecture
# seule), la ligne JSON de `verifier-copie.ts` sur la sortie et le code de l'étape en retour.
instantane() { python3 "${RECO_V2_HOTE:?RECO_V2_HOTE : le dossier des scripts de l'hôte}/instantane.py" "$@"; }
verifier_copie() {
  local rc
  # Poser puis vider ETAPE_BORNE, jamais `ETAPE_BORNE=900 lancer_etape` : sous dash l'affectation peut rester posée après l'appel.
  ETAPE_BORNE=900; lancer_etape -v "$1:/copie:ro" verif-copie; rc=$?; ETAPE_BORNE=
  return "$rc"
}

# classer_code sonde|etape <code> : fait (0), rien (1 d'une sonde), occupe (75, L1 ou L3 pris), coupee (124, borne), panne.
classer_code() {
  case "$1" in sonde|etape) ;; *) echo "classer_code : genre « $1 » inconnu (sonde ou etape)" >&2; return 2 ;; esac
  case "$2" in
    0) echo fait ;;
    75) echo occupe ;;
    124) echo coupee ;;
    1) if [ "$1" = sonde ]; then echo rien; else echo panne; fi ;;
    *) echo panne ;;
  esac
}

# L'étape lancée relecture arrêtée (T12 à T15) : STOP_RC, ETAPE_RC (vide si l'étape n'a pas tourné) et START_RC ; le
# retour est ETAPE_RC, ou STOP_RC si l'arrêt a échoué : juger STOP_RC d'abord. Un signal reçu pendant l'étape relance la
# relecture avant de sortir (code 143) ; dash ne le traite qu'à la fin du fils. Le script appelant n'a donc pas de
# trap propre sur HUP, INT et TERM ; un `kill -9` perd le trap, et T4 rattrape au tour suivant.
lancer_etape_relecture_arretee() {
  ETAPE_RC=""; START_RC=0
  relecture_arreter; STOP_RC=$?
  [ "$STOP_RC" -eq 0 ] || return "$STOP_RC"
  trap 'relecture_relancer; exit 143' HUP INT TERM
  lancer_etape "$@"
  trap - HUP INT TERM
  relecture_relancer; START_RC=$?
  return "$ETAPE_RC"
}

# --- L2 et les gardes d'une commande de l'hôte (ATELIER-D3, T2, T3, T8 ; C3b, 25/11/2026, F2) -------------------------------
# prendre_l2 [<secondes>] : prend L2 (`verrous/tour.lock`), tenu par le descripteur 8 jusqu'à la fin du script appelant ; Docker n'en
# hérite pas dans le conteneur. Sans attente, `-n` ; avec, `flock -w`. Rend 0 pris, 75 pris par un autre, 3 fichier impossible à
# ouvrir, 4 `flock` en erreur ; L2_FICHIER et L2_RC (le code de `flock`) sont posés. Muette : l'appelant dit le refus à sa façon (le
# tour l'alerte, les commandes à la main l'écrivent).
prendre_l2() {
  local rc
  L2_FICHIER="${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}/verrous/tour.lock"
  prendre_verrou 8 "$L2_FICHIER" "${1:-0}"; rc=$?  # PR-SAUVEGARDE S4 (F2) : la prise est celle de `prendre_verrou`, définie plus bas
  L2_RC=$VERROU_RC
  return "$rc"
}

# --- la séquence des verrous de la copie (PR-SAUVEGARDE, tranche S4, 26/11/2026 ; SAUV-D2, D3 ; table E, E1 à E4 et E6) -------------------
# Commune à l'instantané et à `restaurer-v2.sh remettre`. Descripteurs (SAUV-D3) : L2 sur 8, L3 sur 7, le publieur sur 6, la chaîne
# sur 5 ; le 4 est le verrou propre de l'instantané (`prendre_verrou 4 …` sans attente), le 9 celui de la sauvegarde de venus.
# L'ordre est celui de l'écrivain du publieur (publieur, puis chaîne) : L2, L3, publieur, arrêt de la relecture, chaîne. Pas d'interblocage :
# un outil Python n'attend la chaîne que 0,5 s, et hors d'un tour la garde refuse avant toute prise (plan, § 3, « L'ordre des verrous »).
# prendre_verrou <fd> <fichier> [<secondes>] : sans attente (0 ou rien), `-n` ; avec, `flock -w` lancé en fond puis `wait` : sous `dash`, un
# signal attend sinon la fin de la commande en cours (SAUV-D2) ; l'appelant dont le `trap` sort arrête ce `flock` par `arreter_verrou_en_attente`.
# Rend 0 pris, 75 pris par un autre, 3 fichier impossible à ouvrir (le descripteur reste fermé), 4 `flock` en erreur ; VERROU_FICHIER,
# VERROU_RC (le code de `flock`, vide si rien n'a été lancé) et VERROU_PID (le `flock` en attente) sont posés. Muette, comme `prendre_l2`,
# qui passe par elle (F2). Le descripteur est ouvert par `eval` : le shell ne lit pas un chiffre venu d'une variable devant `>>`.
prendre_verrou() {
  VERROU_FICHIER=$2; VERROU_RC=""; VERROU_PID=""
  ( : >>"$2" ) 2>/dev/null || return 3
  eval "exec $1>>\"\$2\""
  if [ "${3:-0}" -le 0 ]; then flock -n -E 75 "$1"; VERROU_RC=$?
  else flock -w "$3" -E 75 "$1" & VERROU_PID=$!; wait "$VERROU_PID"; VERROU_RC=$?; VERROU_PID=""
  fi
  case "$VERROU_RC" in 0) return 0 ;; 75) return 75 ;; *) return 4 ;; esac
}
# arreter_verrou_en_attente : à mettre dans le `trap` de tout appelant de `prendre_verrou` avec attente (T1-9, F2). Sans elle, le `flock` en
# fond survit au script et garde ouverte la sortie de l'appelant (un `ssh`, un `tee`) jusqu'à la fin de son attente, jusqu'à 40 min.
arreter_verrou_en_attente() { [ -z "${VERROU_PID:-}" ] || kill "$VERROU_PID" 2>/dev/null; }

# version_v2 : le seul lecteur de RECO_V2_VERSION (T1-7, F2), pour `instantane-v2.sh` et `restaurer-v2.sh` : l'environnement, à défaut la ligne de
# `$RECO_V2_RACINE/.env`, que `deployer-v2.sh` réécrit à chaque déploiement (une valeur écrite en tête de la crontab de la sauvegarde ne suit pas les
# déploiements). La valeur retenue est exportée, pour que `docker compose` donne à `verif-copie` l'image de cette version. Rend 1 si elle manque.
version_v2() {
  [ -n "${RECO_V2_VERSION:-}" ] || [ -z "${RECO_V2_RACINE:-}" ] || [ ! -r "$RECO_V2_RACINE/.env" ] || RECO_V2_VERSION=$(lire_variable "$RECO_V2_RACINE/.env" RECO_V2_VERSION)
  export RECO_V2_VERSION
  [ -n "${RECO_V2_VERSION:-}" ]
}

# _copie_prise <fd> <nom> <fichier sous la racine> <secondes> : une prise de la séquence ; un refus rend ce qui est pris (tout ou rien).
_copie_prise() {
  local rc
  prendre_verrou "$1" "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}/$3" "$4"; rc=$?
  [ "$rc" -ne 0 ] || return 0
  COPIE_REFUS=$2; verrous_copie_rendre
  return "$rc"
}

# verrous_copie_prendre [<attente de L2, en secondes> [<attente des trois autres, 60>]] : E1 à E4. Rend 0 (tout est pris, la relecture est
# arrêtée), 75 (un verrou est pris par un autre), 3 (un fichier ne s'ouvre pas), 4 (`flock` en erreur : VERROU_RC) ou 5 (l'arrêt a échoué).
# COPIE_REFUS dit le verrou refusé (L2, L3, publieur, chaine). Un refus rend d'abord ce qui était pris, et relance la relecture si
# elle avait été arrêtée : l'appelant n'a rien à défaire. COPIE_RELECTURE_ARRETEE vaut 1 dès avant l'appel d'arrêt (F17 : un arrêt qui
# échoue peut avoir arrêté le conteneur) et jusqu'à la relance ; l'appelant le lit dans son `trap` et appelle `verrous_copie_rendre`.
verrous_copie_prendre() {
  local autres=${2:-60}
  COPIE_RELECTURE_ARRETEE=0; COPIE_REFUS=""
  _copie_prise 8 L2 verrous/tour.lock "${1:-0}" || return $?
  _copie_prise 7 L3 verrous/etape.lock "$autres" || return $?
  _copie_prise 6 publieur publication/.publication.lock "$autres" || return $?
  COPIE_RELECTURE_ARRETEE=1
  relecture_arreter || { verrous_copie_rendre; return 5; }
  _copie_prise 5 chaine output/.review_pipeline.lock "$autres" || return $?
}

# verrous_copie_rendre : E6. La chaîne d'abord (la relecture refuse de démarrer quand elle est prise), la relance, puis le publieur, L3 et
# L2, descripteurs fermés. Rend 0, ou 5 si la relance a échoué (alerte « relecture non relancée », une fois par motif : les verrous sont
# rendus quand même ; ALERTE_RC garde le code d'`alerter`, que l'appelant lit pour dire si l'alerte est partie). Sans effet sur ce qui n'est pas pris, et sans seconde relance : l'appelant peut l'appeler dans son `trap`.
verrous_copie_rendre() {
  local rc=0 code
  exec 5>&-
  if [ "${COPIE_RELECTURE_ARRETEE:-0}" -eq 1 ]; then
    COPIE_RELECTURE_ARRETEE=0
    relecture_relancer || { code=$?; rc=5; alerter "relecture non relancée" "relecture non relancée (code $code)"; ALERTE_RC=$?; }
  fi
  exec 6>&- 7>&- 8>&-
  return "$rc"
}

# gardes_hote <commande> <étape> [<secondes> [crontab]] : ce que fait avant tout une commande lancée à la main (`outil-v2.sh`,
# `reconcilier-v2.sh`, `deployer-v2.sh`), dans l'ordre du tour, chaque refus sans rien lancer, <commande> en tête du message :
# avec `crontab`, la crontab de la V1 (3 ; revue 2, T2-3 : sur demande, car le remède à son écart est un nouvel `horaire.py`, donc un
# déploiement, qui ne la demande pas), la fenêtre de la V1 ou une heure illisible (3), L2 (75 pris, et attendu <secondes> au plus quand elles sont données ; 3 fichier ou
# `flock` en défaut), la marge avant la prochaine heure de la V1 (`horaire.py tient <étape>` sur `output/tour/durees.json`, 3). L2
# reste tenu. Le dossier `verrous/` et `output/tour/` ne sont créés qu'après la fenêtre.
gardes_hote() {
  local rc refus ecarts verrou
  # T1-17 (ATELIER-D7) : l'horaire n'est sûr que si la crontab de la V1 le porte encore ; le tour la vérifie à T0, `outil-v2.sh` et
  # `reconcilier-v2.sh` la demandent ici
  [ "${4:-}" != crontab ] || ecarts=$(verifier_crontab_v1 2>&1) || { echo "$1 : refus, la crontab de la V1 n'est plus celle que l'horaire connaît : $(printf '%s' "$ecarts" | tr '\n' ' ')" >&2; return 3; }
  # « V1-ARRETEE » : le montage des étapes exige le verrou de la V1 ; les mêmes commandes le recréent, lu comme compose le lit
  # (l'environnement, à défaut `.env` ; ni l'un ni l'autre : compose refuse de lui-même).
  if [ "${4:-}" = crontab ] && [ "$RECO_V1_ARRETEE" = 1 ]; then
    verrou=${RECO_V2_VERROU_V1:-}
    [ -n "$verrou" ] || [ ! -r "$RECO_V2_RACINE/.env" ] || verrou=$(lire_variable "$RECO_V2_RACINE/.env" RECO_V2_VERROU_V1)
    [ -z "$verrou" ] || ecarts=$(verifier_verrou_v1 "$verrou" 2>&1) || { echo "$1 : refus, $ecarts" >&2; return 3; }
  fi
  horaire hors-fenetre; rc=$?
  case "$rc" in
    0) ;;
    1) echo "$1 : refus, une fenêtre de la V1 est ouverte (la V1 a la main)" >&2; return 3 ;;
    *) echo "$1 : refus, l'heure est illisible : on ne sait pas si une fenêtre de la V1 est ouverte" >&2; return 3 ;;
  esac
  mkdir -p "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}/verrous" "$RECO_V2_RACINE/output/tour" || return 3
  prendre_l2 "${3:-0}"; rc=$?
  case "$rc" in
    0) ;;
    75)
      if [ "${3:-0}" -gt 0 ]; then echo "$1 : le verrou du tour est resté pris pendant $3 s : rien n'a été fait" >&2
      else echo "$1 : un tour tourne (le verrou du tour est pris) : réessayer quand il aura fini" >&2; fi
      return 75 ;;
    3) echo "$1 : verrou du tour impossible à ouvrir : $L2_FICHIER" >&2; return 3 ;;
    *) echo "$1 : flock du tour en erreur (code $L2_RC)" >&2; return 3 ;;
  esac
  refus=$(horaire tient "$2" "$RECO_V2_RACINE/output/tour/durees.json") || { echo "$1 : refus, $refus" >&2; return 3; }
}

# --- la réconciliation (D13, PRIMP-D31, P5) ---------------------------------------------------------------------------------
# reconcilie_fichier : le dernier commit de la V1 réconcilié (ATELIER-D13), que lit le tour pour savoir s'il faut relancer.
reconcilie_fichier() { printf '%s' "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}/output/reconciliation/dernier-commit"; }

# reconcilier_lancer <commit> : la réconciliation des identifiants, relecture arrêtée, sous L2 tenu par l'appelant (le tour, ou
# `reconcilier-v2.sh`). Le conteneur `etape-publieur` prend L3 et L1 par `entree.sh` ; `publieur-sous-verrou.ts --python` pose
# devant l'outil le préfixe du verrou du publieur (PRIMP-D31). <commit> est le HEAD du clone de la V1 lu avant la commande : il
# n'est noté qu'après un succès (D13), jamais avant, et le tour suivant relance sinon. Mêmes variables que
# `lancer_etape_relecture_arretee` (STOP_RC, ETAPE_RC, START_RC) et même code rendu. La source est écrite en dur, comme dans le
# tour et `outil-v2.sh`.
reconcilier_lancer() {
  : "${1:?reconcilier_lancer : le commit de la V1 réconcilié}"
  local fichier rc
  lancer_etape_relecture_arretee etape-publieur node scripts/publieur-sous-verrou.ts --python tools/reconcilier_identifiants.py --source un-bon-moment
  rc=$?
  if [ "$STOP_RC" -eq 0 ] && [ "$ETAPE_RC" -eq 0 ]; then
    fichier=$(reconcilie_fichier)
    { mkdir -p "$(dirname "$fichier")" && printf '%s\n' "$1" >"$fichier"; } || echo "dernier-commit non écrit : la réconciliation repartira" >&2
  fi
  return "$rc"
}

# --- les alertes, une fois par motif (D15) ----------------------------------------------------------------------------
cle_alerte() { printf '%s' "$1" | cksum | cut -d' ' -f1; }
# lire_variable <fichier> <nom> : la valeur lue comme `docker compose` lit un fichier d'environnement (T1-9, F2) : sans le `\r` de
# fin de ligne, sans espaces autour, sans une paire de guillemets (simples ou doubles) autour de la valeur.
lire_variable() {
  sed -n "s/^$2=//p" "$1" | tail -1 | tr -d '\r' | sed -e 's/^[[:space:]]*//; s/[[:space:]]*$//' -e "s/^\"\\(.*\\)\"\$/\\1/; s/^'\\(.*\\)'\$/\\1/"
}

# envoyer_salon <message> : 0 envoyé, 1 non (la raison sur la sortie d'erreur). Le jeton passe par `-K -`, pas en argument.
# Sans RECO_V2_ENV_SALON : 1, jamais l'arrêt du script (T1-10 : `outil-v2.sh` et `reconcilier-v2.sh` la donnent pour facultative).
envoyer_salon() {
  local f hs jeton salle corps
  f="${RECO_V2_ENV_SALON:-}"
  [ -n "$f" ] || { echo "envoyer_salon : RECO_V2_ENV_SALON (le fichier des variables RECO_MATRIX_*) n'est pas posée" >&2; return 1; }
  [ -r "$f" ] || { echo "envoyer_salon : $f illisible" >&2; return 1; }
  hs=$(lire_variable "$f" RECO_MATRIX_HOMESERVER)
  jeton=$(lire_variable "$f" RECO_MATRIX_TOKEN)
  salle=$(lire_variable "$f" RECO_MATRIX_ROOM)
  if [ -z "$hs" ] || [ -z "$jeton" ] || [ -z "$salle" ]; then
    echo "envoyer_salon : RECO_MATRIX_HOMESERVER, RECO_MATRIX_TOKEN ou RECO_MATRIX_ROOM manque dans $f" >&2
    return 1
  fi
  salle=$(printf '%s' "$salle" | sed 's/!/%21/g; s/:/%3A/g; s/#/%23/g')
  # T1-2 : `json.dumps` échappe tout caractère de contrôle (une tabulation brute fait refuser le corps par le serveur) ; ASCII seul
  corps=$(printf '%s' "$1" | tr '\n' ' ' | python3 -c 'import json, sys; sys.stdout.write(json.dumps({"msgtype": "m.text", "body": sys.stdin.buffer.read().decode("utf-8", "replace")}))') ||
    { echo "envoyer_salon : corps JSON impossible à écrire (python3 en échec)" >&2; return 1; }
  printf 'header = "Authorization: Bearer %s"\n' "$jeton" |
    curl -fsS -m 10 -o /dev/null -K - -X PUT -H 'Content-Type: application/json' \
      --data "$corps" \
      "${hs%/}/_matrix/client/v3/rooms/$salle/send/m.room.message/$(date +%s)-$$-$(cle_alerte "$1")"
}

# alerter <motif> [<message>] : le motif garde l'alerte (le message peut changer : une durée). 0 envoyée ou déjà
# envoyée, 1 non envoyée (le motif n'est alors pas noté : le prochain tour retente).
alerter() {
  local dossier cle
  dossier="${RECO_V2_ALERTES:?RECO_V2_ALERTES : le dossier des motifs déjà alertés}"
  cle=$(cle_alerte "$1")
  [ -e "$dossier/$cle" ] && return 0
  envoyer_salon "${2:-$1}" || { echo "alerter : message non envoyé, retenté au prochain tour : ${2:-$1}" >&2; return 1; }
  mkdir -p "$dossier" && printf '%s\n' "$1" >"$dossier/$cle"
}
# Le motif a cessé : une alerte future repartira.
alerte_levee() { rm -f "${RECO_V2_ALERTES:?RECO_V2_ALERTES : le dossier des motifs déjà alertés}/$(cle_alerte "$1")"; }

# --- le compteur d'attente (D14, T9) ----------------------------------------------------------------------------------
# attente_noter <fichier> <clé> [<tours> [<heures>]] : un tour d'attente de plus. 0 si le seuil est atteint (par défaut six
# tours, ou plus de 12 h : la durée en « H h MM » sur la sortie), 1 sinon, 2 si l'heure est illisible. `<tours>` 0 : aucun
# seuil en tours (PUB-H3 : la vérification des 10 minutes alerte au-delà d'une heure, non au sixième passage). Un fichier ou
# un compte abîmé repart de zéro, et le dit (F4). attente_remettre <fichier> <clé> [<motif>] : l'attente a cessé (T18) ; avec un
# <motif>, son alerte est levée aussi (T1-1 : sans cela, une seconde attente ne s'alertait plus jamais, D14).
attente_noter() { _attente "$1" "$2" noter "${3:-6}" "${4:-12}"; }
attente_remettre() { local rc; _attente "$1" "$2" remettre 6 12; rc=$?; [ -z "${3:-}" ] || alerte_levee "$3"; return "$rc"; }
_attente() {
  python3 - "$@" <<'PY'
import json, os, sys
from datetime import datetime, timedelta
sys.path.insert(0, os.environ["RECO_V2_HOTE"])
from horaire import UTC, maintenant

fichier, cle, op, seuil_tours, seuil_heures = sys.argv[1:]
dire = lambda m: sys.stderr.write(f"attente : {m}\n")
try:
    now = maintenant()
except ValueError as exc:
    dire(exc)
    sys.exit(2)
try:
    with open(fichier, encoding="utf-8") as f:
        etat = json.load(f)
    if not isinstance(etat, dict):
        raise ValueError("pas un objet JSON")
except FileNotFoundError:
    etat = {}
except (OSError, ValueError) as exc:
    dire(f"{fichier} illisible ({exc}) : comptes repris à zéro")
    etat = {}

def ecrire():
    os.makedirs(os.path.dirname(fichier) or ".", exist_ok=True)
    with open(fichier + ".tmp", "w", encoding="utf-8", newline="\n") as f:
        json.dump(etat, f, indent=2)
        f.write("\n")
    os.replace(fichier + ".tmp", fichier)

if op == "remettre":
    if etat.pop(cle, None) is not None:
        ecrire()
    sys.exit(0)
e = etat.get(cle)
try:
    depuis, tours = datetime.fromisoformat(e["depuis"]).astimezone(UTC), int(e["tours"]) + 1
except (TypeError, KeyError, ValueError):
    if e is not None:
        dire(f"compte « {cle} » illisible : repris à zéro")
    depuis, tours = now, 1
etat[cle] = {"tours": tours, "depuis": depuis.isoformat()}
ecrire()
duree = now - depuis
print(f"{int(duree.total_seconds()) // 3600} h {int(duree.total_seconds()) // 60 % 60:02d}")
sys.exit(0 if 0 < int(seuil_tours) <= tours or duree > timedelta(hours=int(seuil_heures)) else 1)
PY
}

# --- les durées des étapes (D6, TOUR-12) ------------------------------------------------------------------------------
# duree_noter <fichier> <étape> <secondes> : ajoute la durée à la liste de l'étape, qui garde les 20 dernières ; c'est le
# `durees.json` que lit `horaire.py` pour la marge. Un fichier abîmé repart de zéro, et le dit (F4). 0, ou 2 si la durée
# n'est pas un entier. duree_oublier <fichier> <étape> : retire la plus longue durée de l'étape (revue 2, T2-1 : un refus faute
# de marge l'oublie, pour qu'une mesure longue, une coupure ou une lenteur passagère, ne bloque l'étape qu'un tour) ; une liste
# abîmée est vidée, et le dit.
duree_noter() { _durees noter "$@"; }
duree_oublier() { _durees oublier "$1" "$2" 0; }
_durees() {
  python3 - "$@" <<'PY'
import json, os, sys

op, fichier, etape, texte = sys.argv[1:]
try:
    secondes = int(texte)
except ValueError:
    sys.stderr.write(f"durée : « {texte} » n'est pas un nombre de secondes\n")
    sys.exit(2)
try:
    with open(fichier, encoding="utf-8") as f:
        etat = json.load(f)
    if not isinstance(etat, dict) or not all(isinstance(v, list) for v in etat.values()):
        raise ValueError("pas un objet de listes")
except FileNotFoundError:
    etat = {}
except (OSError, ValueError) as exc:
    sys.stderr.write(f"durées : {fichier} illisible ({exc}) : durées reprises à zéro\n")
    etat = {}
liste = etat.get(etape, [])
if op == "noter":
    etat[etape] = [*liste, secondes][-20:]
elif not liste:
    sys.exit(0)
elif all(type(d) in (int, float) for d in liste):
    liste.remove(max(liste))
else:
    sys.stderr.write(f"durées : la liste de {etape} est abîmée ({liste!r}) : vidée\n")
    etat[etape] = []
os.makedirs(os.path.dirname(fichier) or ".", exist_ok=True)
with open(fichier + ".tmp", "w", encoding="utf-8", newline="\n") as f:
    json.dump(etat, f, indent=2)
    f.write("\n")
os.replace(fichier + ".tmp", fichier)
PY
}
