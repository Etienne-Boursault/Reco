#!/bin/sh
# La base de test du poste, pour les tests de la V2 qui demandent MariaDB (plan
# PR-04, § 3 ; décisions PR04-D3 à PR04-D6 du 16/11).
#
#   sh scripts/bdd-test.sh demarrer   # tire les identifiants s'il le faut, lance, attend
#   sh scripts/bdd-test.sh arreter    # arrête le conteneur, qui s'efface avec ses données
#   sh scripts/bdd-test.sh etat       # dit si elle tourne (code 0 ; 1 arrêtée ; 2 état inconnu)
#   sh scripts/bdd-test.sh constat-arret  # n'arrête rien : une phrase sur la base après BOUT-1
#
# Ce qu'elle est :
# - `mariadb:10.11.19`, la version de l'hébergeur, épinglée par son empreinte et
#   vérifiée après le lancement ;
# - joignable du seul poste, `127.0.0.1:3317`, jamais `0.0.0.0` ;
# - jetable : `--tmpfs` et `--rm`, aucun volume ; chaque `demarrer` repart d'une
#   base vide, et `arreter` efface tout ;
# - réglée exprès de façon permissive (mode SQL sans `STRICT_*`, isolation
#   globale `READ-COMMITTED`) : le mode strict et `REPEATABLE READ` n'existent
#   que si le code les pose à chaque connexion (PR04-D28) ;
# - bornée en mémoire : 768 Mo, `tmpfs` compris (règle M-1).
#
# Les identifiants : `~/.reco-v2-bdd-test.env`, tiré la première fois de
# `tests/bdd/bdd-test.env.example` par `scripts/bdd-test-identifiants.mjs`, mot
# de passe tiré au hasard ; aucune valeur n'est affichée, ni passée en argument.
# Les tests lisent `RECO_BDD_TEST_*` (`tests/bdd/base.ts`) ; `avant-fusion.sh`
# démarre la base juste avant vitest et l'arrête juste après.
#
# Sous Git Bash, les chemins donnés à Docker passent par `cygpath -w`, et
# `MSYS_NO_PATHCONV=1` empêche Git Bash de réécrire ceux du conteneur.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

NOM=reco-v2-bdd-test
EMPREINTE=sha256:7d829180b5b2a9ba74f6242876ab401a0d7dd338a807e522ef92bc9698760f20
IMAGE="mariadb:10.11.19@$EMPREINTE"
FICHIER="$HOME/.reco-v2-bdd-test.env"
EXEMPLE=tests/bdd/bdd-test.env.example
ATTENTE=60

chemin_docker() {   # un chemin de l'hôte, tel que Docker Desktop le lit
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s\n' "$1"; fi
}

arreter() {   # « arrêtée » seulement si docker stop a réussi (revue 1 de PR-04a)
  if docker stop "$NOM" >/dev/null 2>&1; then
    echo "base de test arrêtée"
  else
    echo "base de test : docker stop a échoué (Docker arrêté, ou aucun conteneur $NOM)"
    return 1
  fi
}

tourne() {   # le conteneur existe encore ; avec --rm, un conteneur arrêté a disparu
  [ -n "$(docker ps -q -f "name=^${NOM}\$" 2>/dev/null)" ]
}

prete() {   # le serveur final répond en TCP, et l'utilisateur de test s'y connecte
  docker exec "$NOM" healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1 &&
    MSYS_NO_PATHCONV=1 docker exec --env-file "$ENV_W" "$NOM" \
      sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" mariadb -h127.0.0.1 -ureco_test -e "SELECT 1"' >/dev/null 2>&1
}

demarrer() {
  node scripts/bdd-test-identifiants.mjs "$EXEMPLE" "$FICHIER" || return 1
  docker info >/dev/null 2>&1 || { echo "Docker ne répond pas : démarrer Docker Desktop"; return 1; }
  docker rm -f "$NOM" >/dev/null 2>&1   # un conteneur déjà là est refait
  ENV_W="$(chemin_docker "$FICHIER")"
  INIT_W="$(chemin_docker "$PWD/tests/bdd/initdb")"
  MSYS_NO_PATHCONV=1 docker run -d --rm --name "$NOM" \
    -p 127.0.0.1:3317:3306 \
    --tmpfs /var/lib/mysql:rw,size=256m \
    -v "$INIT_W:/docker-entrypoint-initdb.d:ro" \
    --env-file "$ENV_W" \
    --memory 768m \
    "$IMAGE" \
    --sql-mode=NO_ENGINE_SUBSTITUTION --transaction-isolation=READ-COMMITTED \
    --innodb-buffer-pool-size=64M --innodb-log-file-size=16M \
    --performance-schema=OFF --max-connections=40 >/dev/null || { echo "la base de test ne se lance pas"; return 1; }
  case " $(docker image inspect --format '{{join .RepoDigests " "}}' "$IMAGE" 2>/dev/null) " in
    *"@$EMPREINTE "*) ;;
    *) echo "l'image de la base de test n'a pas l'empreinte attendue"; arreter; return 1 ;;
  esac
  # Les secondes vraies, lues à l'horloge ; un conteneur arrêté fait sortir tout de suite. Ses
  # journaux ne s'affichent pas : ils contiennent le mot de passe de root tiré par l'image.
  debut=$(date +%s)
  while :; do
    if ! tourne; then
      echo "le conteneur s'est arrêté avant d'être prêt (ses journaux portent un secret : ne pas les publier)"
      return 1
    fi
    if prete; then
      echo "base de test prête sur 127.0.0.1:3317 ($(( $(date +%s) - debut )) s)"
      return 0
    fi
    [ "$(( $(date +%s) - debut ))" -ge "$ATTENTE" ] && break
    sleep 1
  done
  echo "la base de test ne démarre pas en $ATTENTE s"
  arreter
  return 1
}

etat() {   # 0 : elle tourne ; 1 : Docker répond et elle est arrêtée ; 2 : docker ps échoue, état inconnu
  statut=$(docker ps --filter "name=^${NOM}\$" --format '{{.Status}}' 2>/dev/null) || {
    echo "base de test : état inconnu (Docker ne répond pas)"; return 2; }
  if [ -n "$statut" ]; then echo "base de test : $statut"; else echo "base de test : arrêtée"; return 1; fi
}

constat_arret() {   # n'arrête rien : dit, d'après etat, ce qu'on sait de la base après l'arrêt de BOUT-1
  etat >/dev/null
  case $? in
    1) echo "base de test arrêtée après BOUT-1" ;;
    0) echo "base de test : l'arrêt après BOUT-1 a échoué, à vérifier" ;;
    *) echo "base de test : état inconnu après BOUT-1 (Docker ne répond pas), à vérifier" ;;
  esac
}

case "${1:-}" in
  demarrer) demarrer ;;
  arreter) arreter ;;
  etat) etat ;;
  constat-arret) constat_arret ;;
  *) echo "usage : sh scripts/bdd-test.sh demarrer | arreter | etat | constat-arret"; exit 2 ;;
esac
