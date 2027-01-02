#!/bin/sh
# La restauration d'une copie de nuit de la V2 (PR-SAUVEGARDE, plan du 25/11/2026, tranche S7a ; § 3 de 04-exploitation.md).
# `restaurer-v2.sh verifier <copie>` contrôle une copie extraite dans un dossier, avant toute restauration, sans rien écrire (ni dans la
# copie, ni dans les données en place : la copie est montée en lecture seule, aucun fichier n'est créé).
# `restaurer-v2.sh remettre <copie>` (tranche S7b, SV-Q3 A du 25/11/2026) la remet en place, sans rien effacer : voir plus bas, et la table R du plan.
# Ordre (F17, le bon marché avant le conteneur) : 1. les octets, par le vrai `sha256sum -c --strict` sous `LC_ALL=C` ; 2. l'ensemble des
# fichiers égal au manifeste (`instantane.py ensemble --manifeste`, F2) ; 3. la vérification rejouée par la commande de l'instantané
# (E9, `verifier_copie` de commun-v2.sh) ; 4. le numéro et l'empreinte de la dernière publication égaux à ceux de `RESUME.json` (sans publication : numéro 0 et
# empreinte nulle des deux côtés, T1-2) : un manifeste intègre ne prouve pas que ce sont les bonnes données. Chaque refus nomme sa cause. La version affichée est celle de `RESUME.json`.
# raccourci : `RESUME.json` et la ligne de `verif-copie` se lisent par `sed` (champs d'un JSON écrit par `instantane.py resume` et
# `JSON.stringify`) ; un autre format donnerait une empreinte vide, refusée. À revoir si `RESUME.json` change de mise en forme.
# raccourci : la vérification tourne dans l'image de RECO_V2_VERSION, pas dans celle de la version de la copie ; à revoir quand `04` § 3 la demandera.
# Variables : RECO_V2_VERSION (exigée : l'image de `verif-copie` ; l'environnement, à défaut `$RECO_V2_RACINE/.env` par `version_v2`, T1-7, comme
# l'instantané ; sans l'une ni l'autre : code 2) ; RECO_V2_HOTE (par défaut le dossier de ce script) ; `remettre` exige aussi
# RECO_V2_RACINE (la racine de la V2) et RECO_V2_ENV_SALON (le fichier des variables RECO_MATRIX_*, pour l'alerte d'une relance en échec : code 2 sinon,
# T1-1, 26/11/2026), et lit RECO_V2_ALERTES (par défaut `$RECO_V2_RACINE/output/tour/alertes`, comme les autres scripts) ; `verifier` ne lit ni le salon ni les alertes, mais RECO_V2_RACINE s'il lui faut chercher la version dans `.env`.
# `remettre` arrête l'écoute et le site s'ils tournent et ne les relance que s'ils tournaient (T1-3 ; le site : revue de site-output, tour 2, car son
# montage de `output/{audience,clicks,reports,bord-site}` suivrait sinon les dossiers renommés) ; les `-wal` et `-shm` de la télémétrie suivent leur base (T1-4).
# Codes de `verifier` : 0 copie vérifiée ; 1 copie refusée (la cause sur la sortie d'erreur) ; 2 appel faux ou variable absente.
# Codes de `remettre` : 0 remise faite ; 2 appel faux ; 3 refus avant toute écriture (crontab, préparation restée, copie refusée) ; 75, 3, 4, 5 les verrous, comme
# l'instantané ; 5 une panne après le blocage (le message dit ce qui est fait) ; 129, 130, 143 un signal.
set -u
usage() { echo "restaurer : $1" >&2; exit 2; }
case "${1:-}:$#" in verifier:2 | remettre:2) ;; *) usage "usage : restaurer-v2.sh verifier|remettre <dossier de la copie extraite>" ;; esac
copie=$(cd "$2" 2>/dev/null && pwd) || usage "$2 n'est pas un dossier"
SOI="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"  # T1-6 : `remettre` relance ce script après un `cd`, un chemin relatif ne désignerait plus rien
RECO_V2_HOTE="${RECO_V2_HOTE:-$(dirname "$SOI")}"
export RECO_V2_HOTE
. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
version_v2 || usage "RECO_V2_VERSION, la version de la V2 qui vérifie, n'est ni dans l'environnement ni dans \$RECO_V2_RACINE/.env"
cd "$RECO_V2_HOTE" || exit 2
refuser() { echo "restaurer : copie refusée : $1" >&2; exit 1; }

# --- remettre (tranche S7b ; table R du plan) : R0 refus et `verifier`, R1 verrous, R2 blocage en place, R3 préparation, R4 remise, R5 fin ---
# Le blocage du publication/ en place est posé (écrit à côté, puis renommé) avant toute remise et n'en bouge plus : un signal ne coupe jamais un
# couple de renommages, il est noté (`ARRET`) et jugé entre deux chemins. raccourci : la fenêtre entre les deux renommages de `publication/` (quelques
# millisecondes, sans publication/ du tout) n'est pas close contre un `kill -9` ou une coupure : l'ancien est alors sous `publication.avant-restauration-*`.
BLOCAGE=BLOQUE-APRES-RESTAURATION
poser_blocage() {  # <dossier> : le provisoire commence par un point (blocagePresent ne le voit pas) ; un blocage déjà là garde son heure et son motif
  [ -e "$1/$BLOCAGE" ] && return 0
  printf '{"le":"%s","motif":"restauration de venus","v":1}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" > "$1/.$BLOCAGE.tmp" && mv "$1/.$BLOCAGE.tmp" "$1/$BLOCAGE"
}
# T1-3 : l'écoute (profil `ecran`) garde les dossiers qu'elle a montés au départ, donc les anciens, renommés : arrêtée en R1 si elle tourne, relancée
# seulement si elle tournait, comme la relecture (écarté : un refus en R0, qui ajoute une étape à la main).
# Revue de site-output, tour 2 : le site monte de même `output/{audience,clicks,reports,bord-site}` (compose.yml) ; laissé en marche, son montage suivrait
# l'ancien dossier, renommé, et les clics, l'audience, les signalements et le résumé du /bord partiraient sous `.avant-restauration-*`. Même règle : arrêté
# avant le premier renommage s'il tourne, relancé après le dernier, et seulement s'il tournait.
# raccourci : « il tourne » se lit par `docker compose ps` sur ces deux services nommés ; un autre conteneur qui monterait ces dossiers n'est pas cherché, à revoir s'il en vient un.
libelle() { case "$1" in ecoute) echo "l'écoute" ;; site) echo "le site" ;; *) echo "$1" ;; esac; }  # le service, dit en français
service_arreter() {  # <service> : arrêté s'il tourne, noté dans ARRETES pour la relance
  ids=$(docker compose ps --status running -q "$1") || fin 5 "docker compose ps en échec (code $?) : on ne sait pas si $(libelle "$1") tourne ; rien n'a été touché"
  [ -n "$ids" ] || return 0
  ARRETES="${ARRETES:+$ARRETES }$1"  # avant l'arrêt : un arrêt qui échoue peut avoir arrêté le conteneur
  if [ "$1" = ecoute ]; then de="de l'écoute"; else de="du $1"; fi
  docker compose stop "$1" || fin 5 "arrêt $de en échec ; rien n'a été touché"
}
services_relancer() {  # 0 : rien à faire ou tout relancé ; 1 : une relance a échoué (alerte par service, ECHEC_RELANCE les dit, la suite est relancée quand même)
  arretes=$ARRETES; ARRETES=""; ECHEC_RELANCE=""; pire=0
  for s in $arretes; do
    # T2-1 : le motif se lève quand le service repart, comme celui de la relecture (`relecture_relancer`) ; sans cela, une panne des mois plus tard se tairait
    if [ "$s" = ecoute ]; then motif="écoute non relancée"; else motif="$s non relancé"; fi
    if docker compose start "$s"; then alerte_levee "$motif"; continue; fi
    alerter "$motif" "$motif : à relancer à la main"; rc=$?; [ "$rc" -eq 0 ] || pire=$rc
    ECHEC_RELANCE="${ECHEC_RELANCE:+$ECHEC_RELANCE ; }$(libelle "$s") n'a pas été relancé$([ "$s" != ecoute ] || echo e)"
  done
  [ -z "$ECHEC_RELANCE" ] && return 0
  ALERTE_RC=$pire; return 1
}
# T2-1 : « alerte envoyée » seulement si `alerter` a réussi (le salon peut être illisible) ; ALERTE_RC vient de `services_relancer` ou de `verrous_copie_rendre`
alerte_dite() { if [ "${ALERTE_RC:-1}" -eq 0 ]; then echo "alerte envoyée"; else echo "alerte non envoyée"; fi; }
fin() {  # <code> <message> : les verrous rendus (la relecture repart), puis l'écoute et le site, la préparation effacée tant que la remise n'a rien déplacé, puis la sortie
  verrous_copie_rendre || echo "restaurer : la relecture n'a pas été relancée ($(alerte_dite))" >&2
  services_relancer || echo "restaurer : $ECHEC_RELANCE ($(alerte_dite))" >&2
  [ "${PREP_A_EFFACER:-0}" -eq 0 ] || rm -rf "$PREP"
  echo "restaurer : $2" >&2
  exit "$1"
}
arret() { [ -z "$ARRET" ] || fin "$ARRET" "signal reçu pendant $1 ; $2"; }
remettre() {
  [ -n "${RECO_V2_RACINE:-}" ] || usage "RECO_V2_RACINE, la racine de la V2 où remettre la copie, n'est pas posée"
  # T1-1 : le salon est exigé ici, avant tout, comme l'instantané en E0 (une alerte de relance sans salon dirait « envoyée » à tort) ; le dossier des
  # alertes a le même défaut que les autres scripts de l'hôte (sans lui, `alerte_levee` fait sortir `sh` dès l'arrêt de la relecture, qui reste arrêtée)
  [ -n "${RECO_V2_ENV_SALON:-}" ] || usage "RECO_V2_ENV_SALON, le fichier des variables RECO_MATRIX_*, n'est pas posée"
  RACINE=$RECO_V2_RACINE; PREP="$RACINE/.remise-en-cours"; PREP_A_EFFACER=0; ARRET=""; ARRETES=""
  RECO_V2_ALERTES="${RECO_V2_ALERTES:-$RACINE/output/tour/alertes}"; export RECO_V2_ALERTES
  refus() { echo "restaurer : $1 : rien n'a été touché" >&2; exit 3; }
  cron=$(crontab -l 2>&1) || refus "crontab -l en échec ($cron), une crontab illisible n'est pas tenue pour vide"
  trouve=$(printf '%s\n' "$cron" | grep -vE '^[[:space:]]*#' | grep -E 'tour-v2\.sh|publieur-v2\.sh|bord-v2\.sh') && refus "la crontab porte encore : $trouve ; la suspendre d'abord (04 § 3)"
  [ ! -e "$PREP" ] || refus "une remise interrompue a laissé $PREP : la regarder, puis l'effacer à la main"
  sh "$SOI" verifier "$copie" || refus "copie refusée par verifier (la cause est ci-dessus)"
  table=$(instantane table) || refus "instantane.py table en échec"
  # ce qui est remis : les chemins copiés que la copie porte, `publication` d'abord ; un chemin que la copie n'a pas reste en place
  presents=$(printf 'publication\n%s\n' "$(printf '%s\n' "$table" | awk -F'\t' '$1 == "copie" || $1 == "facultatif" || $1 == "sqlite" { print $2 }')" | awk '!vu[$0]++')
  presents=$(for c in $presents; do [ ! -e "$copie/$c" ] || printf '%s\n' "$c"; done | tr '\n' ' '); presents=${presents% }
  DATE=$(date -u +%Y%m%d-%H%M%S)
  # le `flock` en attente d'un verrou est tué tout de suite (T1-9 : `arreter_verrou_en_attente`, commun-v2.sh)
  signal() { ARRET=$1; arreter_verrou_en_attente; }
  trap 'signal 129' HUP; trap 'signal 130' INT; trap 'signal 143' TERM
  verrous_copie_prendre; rc=$?  # R1 : L2 sans attente (un tour qui tourne refuse), les trois autres 60 s
  arret "la prise des verrous" "rien n'a été touché"
  case "$rc" in
    0) ;;
    75) fin 75 "verrou $COPIE_REFUS pris par un autre, rien n'a été touché" ;;
    3) fin 3 "verrou $COPIE_REFUS impossible à ouvrir : $VERROU_FICHIER" ;;
    4) fin 4 "flock du verrou $COPIE_REFUS en erreur (code $VERROU_RC)" ;;
    *) fin 5 "arrêt de la relecture en échec" ;;
  esac
  service_arreter ecoute
  service_arreter site  # revue de site-output, tour 2 : avant le premier renommage (R4), comme l'écoute
  poser_blocage "$RACINE/publication" || fin 5 "le blocage n'a pas pu être posé dans publication/ ; rien d'autre n'a été touché"  # R2
  arret "R2" "$BLOCAGE est posé dans publication/, rien d'autre n'a été touché"
  mkdir "$PREP" || fin 5 "préparation impossible à créer : $PREP"  # R3
  PREP_A_EFFACER=1
  for chemin in $presents; do
    rsync -aR "$copie/./$chemin" "$PREP/" || fin 5 "rsync de $chemin en échec (code $?) ; la préparation est effacée"
    arret "R3" "rien n'a été remis, la préparation est effacée"
  done
  lignes=$(awk -v l="$presents" 'BEGIN { n = split(l, c, " ") } { p = substr($0, 67); for (i = 1; i <= n; i++) if (p == c[i] || index(p, c[i] "/") == 1) { print; next } }' "$copie/MANIFESTE.sha256")
  ecart=$(printf '%s\n' "$lignes" | (cd "$PREP" && LC_ALL=C sha256sum -c --strict --quiet - 2>&1)) || fin 5 "la préparation n'est pas celle du manifeste : $ecart ; elle est effacée"
  [ "$(printf '%s\n' "$lignes" | wc -l)" -eq "$(cd "$PREP" && find . -type f | wc -l)" ] || fin 5 "la préparation n'a pas les fichiers du manifeste ; elle est effacée"
  # le verrou du publieur que la remise tient est celui du fichier en place : le nouveau publication/ en reprend le fichier (même inode)
  ln -f "$RACINE/publication/.publication.lock" "$PREP/publication/.publication.lock" || fin 5 "le verrou du publieur n'a pas pu être reporté dans la préparation"
  poser_blocage "$PREP/publication" || fin 5 "le blocage n'a pas pu être posé dans la préparation ; elle est effacée"
  arret "R3" "rien n'a été remis, la préparation est effacée"
  PREP_A_EFFACER=0; FAITS=""; RESTE=$presents  # R4 : de là, un arrêt garde la préparation
  bilan() { echo "remise interrompue : faits : $FAITS ; restent : $RESTE ; l'ancien de chaque chemin fait est sous <chemin>.avant-restauration-$DATE, les chemins restants sont dans $PREP, et publication/ porte $BLOCAGE"; }
  for chemin in $presents; do
    arret "R4" "$(bilan)"
    dest="$RACINE/$chemin.avant-restauration-$DATE"
    mkdir -p "$(dirname "$RACINE/$chemin")"
    # T1-4 : le journal et la mémoire partagée d'une base SQLite suivent leur base (la copie n'en a pas : sauvegarde par l'API de SQLite), et passent
    # d'abord : un reste à côté de la base remise serait rejoué sur elle à la première ouverture ; ils gardent la base de leur côté, sous le même suffixe
    case "$chemin" in *.sqlite) for s in -wal -shm; do
      ! [ -e "$RACINE/$chemin$s" ] || mv -T "$RACINE/$chemin$s" "$dest$s" || fin 5 "$(bilan) ; le renommage de $chemin$s en $dest$s a échoué"
    done ;; esac
    ! [ -e "$RACINE/$chemin" ] || mv -T "$RACINE/$chemin" "$dest" || fin 5 "$(bilan) ; le renommage de $chemin en $dest a échoué"
    mv -T "$PREP/$chemin" "$RACINE/$chemin" || {
      rendu=""; [ ! -e "$dest" ] || mv -T "$dest" "$RACINE/$chemin" || rendu=" ; ATTENTION : l'ancien $chemin est resté sous $dest, à remettre à la main"
      case "$chemin" in *.sqlite) for s in -wal -shm; do
        [ ! -e "$dest$s" ] || mv -T "$dest$s" "$RACINE/$chemin$s" || rendu="$rendu ; ATTENTION : $chemin$s est resté sous $dest$s, à remettre à la main"
      done ;; esac
      fin 5 "$(bilan) ; la mise en place de $chemin a échoué$rendu"
    }
    FAITS="${FAITS:+$FAITS }$chemin"; RESTE=${RESTE#"$chemin"}; RESTE=${RESTE# }
  done
  find "$PREP" -depth -type d -empty -delete  # R5 : la préparation est vide (tout a été remis) ; sinon elle reste, et le dit
  [ ! -e "$PREP" ] || echo "restaurer : $PREP n'est pas vide : la regarder" >&2
  verrous_copie_rendre || { echo "restaurer : la remise est faite, mais la relecture n'a pas été relancée ($(alerte_dite))" >&2; services_relancer; exit 5; }
  services_relancer || { echo "restaurer : la remise est faite, mais $ECHEC_RELANCE ($(alerte_dite))" >&2; exit 5; }
  echo "remise faite : $FAITS ; les anciens sont sous <chemin>.avant-restauration-$DATE, rien n'a été effacé."
  echo "À faire à la main, dans cet ordre (04 § 3) :"
  echo "  1. créer une clé neuve pour venus, ajouter sa ligne dans le Manager, effacer l'ancienne, puis redémarrer le site ;"
  echo "  2. rétablir la crontab ;"
  echo "  3. laisser venus se réconcilier avec le site, vérifier, puis lever $BLOCAGE (posé dans publication/)."
  exit 0
}
[ "$1" != remettre ] || remettre

refus=$(cd "$copie" && LC_ALL=C sha256sum -c --strict --quiet MANIFESTE.sha256 2>&1) || refuser "sha256sum -c refuse la copie : $refus"
refus=$(instantane ensemble "$copie" --manifeste 2>&1) || refuser "l'ensemble des fichiers n'est pas celui du manifeste : $refus"
ligne=$(verifier_copie "$copie"); vrc=$?
[ "$vrc" -eq 0 ] || refuser "la vérification rend $vrc : $ligne"
champ() { sed -n "s/^ *\"$1\": *\"\{0,1\}\([^\",]*\).*/\1/p" "$copie/RESUME.json"; }
vu() { printf '%s\n' "$ligne" | sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\).*/\1/p"; }  # `"numero":0` donne 0, `"empreinte":null` donne null
# T1-2 : une copie d'avant la première publication porte le numéro 0 et l'empreinte nulle des deux côtés (VC-4) : `null` égale `null`, donc acceptée ;
# nulle d'un côté seulement : refusée. Le numéro est comparé aussi.
vn=$(vu numero); vue=$(vu empreinte)
[ -n "$vue" ] && [ "$vn" = "$(champ numero)" ] && [ "$vue" = "$(champ empreinte)" ] ||
  refuser "la dernière publication (n° ${vn:-?}, empreinte ${vue:-aucune}) n'est pas celle de RESUME.json (n° $(champ numero), empreinte $(champ empreinte))"
echo "copie vérifiée : $copie"
echo "version de la copie : $(champ version) ; version qui la vérifie : $RECO_V2_VERSION"
echo "publication $(champ numero), empreinte $vue"
