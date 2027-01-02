#!/bin/sh
# Le déploiement de la V2 : `deployer-v2.sh <commit>` (PR-ATELIER, plan du 25/11/2026, tranche C3b ; § 3.1, remarque 31 ; § 3.4, ligne du
# déploiement ; ATELIER-D23, F17 ; § 11, « Après B1b » ; DEP-1 à DEP-5). Garde : tests/test_atelier_deployer.py et tests/test_atelier_deployer_site.py. Lancé par Étienne ou sa
# session, jamais par la crontab ; le dépôt nu (RECO_V2_DEPOT) est celui où le code de la V2 est poussé.
#
# Dans cet ordre, chaque refus sans rien écrire (`.env`, images, lien, services : rien ne bouge) :
# - usage faux (pas exactement un commit, ou qui n'est pas de 7 à 40 chiffres hexadécimaux en minuscules) : 2 ;
# - `.env` absent, ou une valeur manque : 3, une ligne par valeur. RECO_V2_NODE_EMPREINTE, RECO_V2_SITE_URL et RECO_V2_BASE : la variable
#   de l'environnement, à défaut la ligne de `.env` ; ce sont les `--build-arg` NODE_EMPREINTE, SITE_URL et BASE (§ 11, « Après B1b » :
#   sans valeur par défaut, relevées à I1, jamais dans le dépôt). RECO_V2_CLE_DOSSIER : la ligne de `.env` seule (revue 1 T1-6 : les
#   commandes de la crontab ne lisent que lui ; revue 2 T2-5 : son message le dit) ; l'environnement ne peut que la répéter, sinon 3 ;
# - le commit absent du dépôt nu : 3 ;
# - `gardes_hote` (commun-v2.sh, F2), sans la crontab de la V1 (revue 2, T2-3 : quand la V1 change son horaire, le remède est de
#   déployer un nouvel `horaire.py`) : fenêtre de la V1 (3), L2 attendu 30 min au plus (75), marge de 25 min (plancher de 15, § 3.4 ; 3) ;
# - L3 attendu sur le temps qui reste de ces 30 min (75) : L2 puis L3, comme § 3.1 (remarque 31 : une étape restée orpheline d'un
#   script tué n'écrit pas pendant `up -d`). RECO_V2_DEPLOIEMENT_ATTENTE règle les 30 min (secondes) ;
# - ATELIER-D23, F17, DEP-5 : RECO_V2_CLE_DOSSIER sous ~/docker (le chemin réel, `..` et liens résolus), ou la clé de venus, sa phrase ou
#   toute clé TLS (`tls/*-cle.pem`, dont `relecture-cle.pem` que lit le compose et qu'écrit certificat-relecture.sh) lisibles par le
#   groupe ou les autres, ou le dossier de la clé de venus ou `tls/` ouvert au groupe ou aux autres (T1-18, S-1 ; remède chmod 700) : 3, chaque
#   fichier nommé avec son remède. Ce contrôle précède la construction et toute écriture ; la clé de venus et sa phrase doivent exister
#   (N-9 : créées avant ce déploiement), la clé TLS non (l'autorité attend AT-Q3 : le premier déploiement se fait sans elle) ;
# - un fichier de `deploy/venus-v2/donnees-outils.liste` du commit déployé manquant ou vide dans `$RECO_V2_RACINE/donnees-outils` : 3, les
#   fichiers nommés et la commande qui remplit le dossier (`donnees-outils.sh`) ; un commit sans liste n'est pas contrôlé ; un fichier de
#   l'hôte différent de celui du commit : une ligne d'avertissement, sans refus.
# Puis, une fois les verrous tenus :
# 1. le commit est tiré du dépôt nu (`git archive`) dans un dossier temporaire, jamais le dossier de travail ; les trois images se
#    construisent à l'étiquette `<sha12>` (`reco-v2-chaine`, `reco-v2-publieur`, `reco-v2-site`), passée aussi en `--build-arg VERSION` : le
#    site l'écrit dans son `version.txt`, d'où vient son `buildId` (`03` § 8.3). Une construction en échec : 5, rien d'autre n'a changé (DEP-2) ;
#    PR-VOIX, C2 : une quatrième, `reco-v2-voix:<sha12>` (`Dockerfile.voix`, à part), seulement si `RECO_VOIX=1` dans `env/chaine.env` ; son
#    `--build-arg PYTHON_VOIX_EMPREINTE` vient de RECO_V2_PYTHON_VOIX_EMPREINTE (l'environnement, à défaut `.env`), exigée dans ce seul cas (3) ; à la fin,
#    les images `voix` autres que la nouvelle et la précédente sont effacées ;
# 2. `deploy/venus-v2/` du même commit est extrait dans `hote/<sha12>` (avec un lien `.env` vers celui de l'installation : `docker
#    compose` lancé depuis ce dossier, par le tour ou ici, le lit) ; sauf si `hote/courant` désigne déjà ce commit (T1-11) ;
# 3. les dossiers `output/{audience,clicks,reports,bord-site}` que monte le site sont créés (`mkdir -p`, au nom de l'utilisateur du script,
#    pas de root comme le ferait Docker), et chacun doit appartenir à l'utilisateur du site (RECO_V2_UID_SITE, 1000 par défaut, essais seulement) :
#    sinon 5, avant `up -d`, le message nomme le dossier et le `chown` à faire. En échec : 5, `hote/courant` et `.env` n'ont pas changé (les images
#    sont construites, `hote/<sha12>` est extrait, et une partie des dossiers a pu être créée). Puis `docker compose up -d` des services longs, depuis `hote/<sha12>/deploy/venus-v2`, `RECO_V2_VERSION=<sha12>` posée dans son
#    environnement seulement (T1-12). Avec RECO_V2_RELECTURE=absente (N-1), `--scale review=0` : la relecture n'est pas démarrée (T1-5).
#    En échec : 5, ni `.env` ni le lien n'ont changé, et le message dit de relancer la même commande (elle se rejoue sans dommage) ;
# 4. `RECO_V2_VERSION=<sha12>` est écrite dans `.env` par renommage atomique (le mode est gardé). En échec : 5, les services tournent déjà
#    sur la nouvelle version, `.env` et le lien n'ont pas changé ;
# 5. le lien `hote/courant` passe à `<sha12>`, en dernier (DEP-3), par un lien neuf renommé sur l'ancien.
# Codes : 0, 2, 3, 5, 75.
#
# Décisions de la tranche (le plan ne fixe pas ces cas) : C3b-1, le lien `.env` de l'extraction ; C3b-2, le lien `hote/courant` passe
# après `up -d` et non avant : les crontabs ne voient la nouvelle version que si elle tourne ; C3b-3, la marge est jugée avant l'attente de
# L3 (raccourci : seule une étape orpheline tient L3 sans L2, et sa borne est courte ; à reprendre si une attente longue se voit) ;
# C3b-4, `mv -T` et `stat -c` sont ceux de GNU (venus est un Debian).
# Variables lues : RECO_V2_RACINE, RECO_V2_DEPOT (obligatoires), RECO_V2_HOTE (par défaut le dossier de ce script), RECO_V2_DEPLOIEMENT_ATTENTE
# (secondes, sans zéro en tête), RECO_V2_UID_SITE (l'uid du site, 1000 comme `user:` du compose ; les essais seulement), RECO_V2_RELECTURE (lancee ou absente : l'environnement, à défaut `.env`, par `relecture_geree`, T2-2), HOME, TMPDIR ; l'heure est RECO_HORAIRE_MAINTENANT quand elle est posée (F15). Aucune valeur d'infrastructure ici.
set -u
USAGE="usage : deployer-v2.sh <commit>"
[ "$#" -eq 1 ] || { echo "$USAGE" >&2; exit 2; }
COMMIT=$1
case "$COMMIT" in ""|*[!0-9a-f]*) echo "$USAGE" >&2; exit 2 ;; esac
{ [ "${#COMMIT}" -ge 7 ] && [ "${#COMMIT}" -le 40 ]; } || { echo "$USAGE" >&2; exit 2; }
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
: "${RECO_V2_DEPOT:?RECO_V2_DEPOT : le dépôt nu du code de la V2}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
ENV="$RECO_V2_RACINE/.env"
HOTES="$RECO_V2_RACINE/hote"
ATTENTE="${RECO_V2_DEPLOIEMENT_ATTENTE:-1800}"
# un zéro en tête (« 0900 ») serait lu en octal par l'arithmétique du shell (revue 1, T1-14)
case "$ATTENTE" in ""|*[!0-9]*|0[0-9]*) echo "deployer-v2 : refus, RECO_V2_DEPLOIEMENT_ATTENTE : « $ATTENTE » n'est pas un nombre de secondes (sans zéro en tête)" >&2; exit 3 ;; esac

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1

[ -f "$ENV" ] || { echo "deployer-v2 : refus, $ENV est absent : le fichier d'interpolation de l'installation" >&2; exit 3; }
# Le dossier de la clé est celui de `.env` : les commandes de la crontab (étape du publieur, publication) le montent sans autre source.
# L'environnement du déploiement ne peut que le répéter (revue 1, T1-6 ; D23, F17).
CLE=$(lire_variable "$ENV" RECO_V2_CLE_DOSSIER)
EMPREINTE=${RECO_V2_NODE_EMPREINTE:-$(lire_variable "$ENV" RECO_V2_NODE_EMPREINTE)}
ADRESSE=${RECO_V2_SITE_URL:-$(lire_variable "$ENV" RECO_V2_SITE_URL)}
BASE=${RECO_V2_BASE:-$(lire_variable "$ENV" RECO_V2_BASE)}
# PR-VOIX, C2 (plan du 14/12/2026, § 3) : l'image `reco-v2-voix` ne se construit que si `RECO_VOIX` vaut `1` dans `env/chaine.env` (lu comme le compose le lit, sans
# jamais afficher une valeur) ; son empreinte de base n'est alors exigée, comme celle de Node. Interrupteur coupé : ni image, ni empreinte demandée.
VOIX_EMPREINTE=${RECO_V2_PYTHON_VOIX_EMPREINTE:-$(lire_variable "$ENV" RECO_V2_PYTHON_VOIX_EMPREINTE)}
VOIX=0
if [ -r "$RECO_V2_RACINE/env/chaine.env" ] && [ "$(lire_variable "$RECO_V2_RACINE/env/chaine.env" RECO_VOIX)" = 1 ]; then VOIX=1; fi
ANCIENNE=$(lire_variable "$ENV" RECO_V2_VERSION)  # la version en service avant ce déploiement : son image `voix` reste, pour le retour arrière
MANQUE=0
# exiger <nom> <valeur> [<où>] : <où> dit où la poser, par défaut `.env` ou l'environnement
exiger() {
  [ -n "$2" ] || { echo "deployer-v2 : refus, $1 manque : le poser dans ${3:-$ENV ou dans l'environnement}" >&2; MANQUE=1; }
}
exiger RECO_V2_CLE_DOSSIER "$CLE" "$ENV (l'environnement seul ne suffit pas)"  # T2-5
if [ -n "$CLE" ] && [ -n "${RECO_V2_CLE_DOSSIER:-}" ] && [ "$RECO_V2_CLE_DOSSIER" != "$CLE" ]; then
  echo "deployer-v2 : refus, RECO_V2_CLE_DOSSIER : l'environnement ($RECO_V2_CLE_DOSSIER) et $ENV ($CLE) diffèrent : les commandes de la crontab lisent .env" >&2
  MANQUE=1
fi
exiger RECO_V2_NODE_EMPREINTE "$EMPREINTE"
exiger RECO_V2_SITE_URL "$ADRESSE"
exiger RECO_V2_BASE "$BASE"
[ "$VOIX" -eq 0 ] || exiger RECO_V2_PYTHON_VOIX_EMPREINTE "$VOIX_EMPREINTE"
[ "$MANQUE" -eq 0 ] || exit 3

COMPLET=$(git --git-dir="$RECO_V2_DEPOT" rev-parse --verify --quiet "$COMMIT^{commit}") ||
  { echo "deployer-v2 : refus, le commit $COMMIT n'est pas dans le dépôt nu $RECO_V2_DEPOT" >&2; exit 3; }
VERSION=$(printf '%.12s' "$COMPLET")

# --- L2 puis L3, attendus (§ 3.1, remarque 31) ; la fenêtre de la V1 et la marge (plancher de 15 min) --------------------------------
DEBUT=$(date +%s)
trap 'arreter_verrou_en_attente; exit 143' HUP INT TERM  # T1-9 : posé avant les attentes de L2 et de L3, dont le `flock` en fond ne doit pas survivre au signal
# raccourci : avec le marqueur « V1-ARRETEE », ce script ne lit toujours pas la crontab : il n'a plus de fenêtre et déploie même
# si une ligne `tick.sh` de la V1 est revenue (le tour et les commandes à la main, eux, refusent). À revoir si la V1 reprend.
gardes_hote deployer-v2 deployer "$ATTENTE" || exit $?
L3="$RECO_V2_RACINE/verrous/etape.lock"
RESTE=$((ATTENTE - ($(date +%s) - DEBUT)))
prendre_verrou 7 "$L3" "$RESTE"; rc=$?  # L3 sur le descripteur 7 : tenu jusqu'à la fin de ce script, après L2 (l'ordre de prise est toujours L2, L3, L1) ; S4 de PR-SAUVEGARDE (F2)
case "$rc" in
  0) ;;
  75) echo "deployer-v2 : le verrou des étapes est resté pris au-delà de l'attente de $ATTENTE s : rien n'a été fait" >&2; exit 75 ;;
  3) echo "deployer-v2 : verrou des étapes impossible à ouvrir : $L3" >&2; exit 3 ;;
  *) echo "deployer-v2 : flock des étapes en erreur (code $VERROU_RC)" >&2; exit 3 ;;
esac

# --- D23, F17, DEP-5 : où est la clé, qui peut lire les secrets ; avant la construction et toute écriture ---------------------------------
reel() { (cd "$1" 2>/dev/null && pwd -P) || printf '%s' "$1"; }
case "$(reel "$CLE")/" in
  "$(reel "${HOME:?HOME : le dossier de l'utilisateur}/docker")"/*)
    echo "deployer-v2 : refus, RECO_V2_CLE_DOSSIER ($CLE) est sous $HOME/docker, que l'archive nocturne emporte : le placer hors de ce dossier (D23)" >&2
    exit 3 ;;
esac
REFUS=0
# controler <fichier> <1 s'il doit exister> : le fichier lisible par le groupe ou les autres refuse, avec son remède
controler() {
  remede=${3:-600}
  if [ ! -e "$1" ]; then
    [ "$2" -eq 0 ] || { echo "deployer-v2 : refus, $1 est absent : le créer avant de déployer" >&2; REFUS=1; }
    return 0
  fi
  mode=$(stat -L -c %a "$1") || { echo "deployer-v2 : refus, le mode de $1 est illisible" >&2; REFUS=1; return 0; }
  if [ $((0$mode & 077)) -ne 0 ]; then
    echo "deployer-v2 : refus, $1 est lisible par le groupe ou les autres (mode $mode) : chmod $remede $1" >&2
    REFUS=1
  fi
}
controler "$CLE" 1 700
controler "$RECO_V2_RACINE/tls" 0 700  # S-1 (ATELIER-D24) : le dossier des clés TLS en 700, même contrôle et même remède que T1-18
controler "$CLE/cle-venus" 1
controler "$CLE/phrase-venus" 1
for f in "$RECO_V2_RACINE"/tls/*-cle.pem; do controler "$f" 0; done  # relecture-cle.pem (RECO_RELECTURE_CLE_TLS), et toute autre clé posée là
[ "$REFUS" -eq 0 ] || exit 3

# --- les données d'outils (PR-SANS-DONNEES, tranche 3b, 31/12/2026 ; F17) : la liste du commit déployé, pas celle de la version en place ---
# Un commit sans liste (retour en arrière) n'est pas contrôlé. L'hôte fait foi : une différence avec le commit avertit sans refuser.
if git --git-dir="$RECO_V2_DEPOT" cat-file -e "$COMPLET:deploy/venus-v2/donnees-outils.liste" 2>/dev/null; then
  LISTE=$(git --git-dir="$RECO_V2_DEPOT" show "$COMPLET:deploy/venus-v2/donnees-outils.liste") ||
    { echo "deployer-v2 : refus, la liste des données d'outils du commit $VERSION est illisible" >&2; exit 3; }
  MANQUANTS=""; DIFFERENTS=""
  for f in $LISTE; do
    if [ ! -s "$RECO_V2_RACINE/donnees-outils/$f" ]; then MANQUANTS="$MANQUANTS $f"
    elif git --git-dir="$RECO_V2_DEPOT" cat-file -e "$COMPLET:tools/data/$f" 2>/dev/null &&
      ! git --git-dir="$RECO_V2_DEPOT" show "$COMPLET:tools/data/$f" | cmp -s - "$RECO_V2_RACINE/donnees-outils/$f"; then DIFFERENTS="$DIFFERENTS $f"
    fi
  done
  if [ -n "$MANQUANTS" ]; then
    echo "deployer-v2 : refus, manquant ou vide dans $RECO_V2_RACINE/donnees-outils :$MANQUANTS." >&2
    echo "  Les scripts de ce commit, sur l'hôte : git --git-dir=$RECO_V2_DEPOT archive $VERSION deploy/venus-v2 | tar -x -C <dossier>" >&2
    echo "  Puis, depuis le poste, avec les fichiers de la liste dans tools/data : tar -C tools/data -cf - <fichiers> | ssh <hôte> RECO_V2_RACINE=$RECO_V2_RACINE sh <dossier>/deploy/venus-v2/donnees-outils.sh remettre" >&2
    echo "  Dossier déjà en partie rempli : d'abord « donnees-outils.sh prendre », compléter, puis « remettre » avec son EMPREINTES." >&2
    exit 3
  fi
  [ -z "$DIFFERENTS" ] || echo "deployer-v2 : avertissement, différents du commit dans donnees-outils :$DIFFERENTS (l'hôte fait foi)" >&2
fi

# --- 1. les images, du commit et d'aucun autre ----------------------------------------------------------------------------------------
CTX=$(mktemp -d) || { echo "deployer-v2 : dossier temporaire impossible à créer" >&2; exit 5; }
trap 'rm -rf "$CTX" "$CTX.tar"' EXIT
git --git-dir="$RECO_V2_DEPOT" archive --format=tar -o "$CTX.tar" "$COMPLET" && tar -x -f "$CTX.tar" -C "$CTX" ||
  { echo "deployer-v2 : le commit $VERSION n'a pas pu être tiré du dépôt nu : rien n'a été changé" >&2; exit 5; }
# construire <Dockerfile> <étage> <image> [<option>…] : une image à l'étiquette de la version
construire() {
  fichier=$1; etage=$2; image=$3; shift 3
  docker build -f "$CTX/deploy/venus-v2/$fichier" --target "$etage" "$@" -t "$image:$VERSION" "$CTX"; rc=$?
  [ "$rc" -eq 0 ] || { echo "deployer-v2 : la construction de l'image $image:$VERSION a échoué (code $rc) : rien n'a été changé" >&2; exit 5; }
}
construire Dockerfile.chaine chaine reco-v2-chaine --build-arg "BASE=$BASE" --build-arg "NODE_EMPREINTE=$EMPREINTE"
construire Dockerfile.chaine publieur reco-v2-publieur --build-arg "BASE=$BASE" --build-arg "NODE_EMPREINTE=$EMPREINTE"
construire Dockerfile.node service reco-v2-site --build-arg "NODE_EMPREINTE=$EMPREINTE" --build-arg "SITE_URL=$ADRESSE" --build-arg "VERSION=$VERSION"
# PR-VOIX, C2 : l'image `voix` ne dépend ni de `BASE` ni de Node ; sa seule base est `python:3.12-slim@<empreinte>`. Elle a son propre
# Dockerfile (revue de PR-VOIX, constat 2) : BuildKit développe le `FROM` de chaque étage, et dans `Dockerfile.chaine` une empreinte ou un
# `BASE` absent faisait échouer les autres constructions.
[ "$VOIX" -eq 0 ] || construire Dockerfile.voix voix reco-v2-voix --build-arg "PYTHON_VOIX_EMPREINTE=$VOIX_EMPREINTE"

# --- 2. les scripts de l'hôte, du même commit ------------------------------------------------------------------------------------------
# Le dossier que désigne `hote/courant` est celui d'une version en service : un `rm -rf` puis un `mv` le laisseraient absent un moment, et
# un `mv` en échec le laisserait cassé (revue 1, T1-11). Même commit, mêmes scripts : on le garde tel quel.
if [ "$(readlink "$HOTES/courant" 2>/dev/null)" != "$VERSION" ]; then
  { rm -rf "$HOTES/$VERSION.nouveau" && mkdir -p "$HOTES/$VERSION.nouveau/deploy" &&
    cp -R "$CTX/deploy/venus-v2" "$HOTES/$VERSION.nouveau/deploy/" && ln -sf "$ENV" "$HOTES/$VERSION.nouveau/deploy/venus-v2/.env" &&
    rm -rf "$HOTES/$VERSION" && mv "$HOTES/$VERSION.nouveau" "$HOTES/$VERSION"; } ||
    { echo "deployer-v2 : les scripts de l'hôte n'ont pas pu être extraits dans $HOTES/$VERSION : hote/courant n'a pas changé" >&2; exit 5; }
fi

# --- 3. les services longs, avec la nouvelle version par l'environnement ---------------------------------------------------------------
# `.env` et `hote/courant` ne changent qu'après le succès de `up -d` : un échec laisse les scripts de l'ancienne version sur les images de
# l'ancienne (revue 1, T1-12). N-1 (T1-5) : relecture déclarée absente, `review` n'est pas démarré (`relecture_geree`, commun-v2.sh).
# Les quatre dossiers de `output/` que le compose monte dans le site existent avant `up -d` : un dossier d'hôte absent est créé par Docker au
# nom de root, et le site (utilisateur 1000) ne pourrait plus y écrire (revue de site-output, constat 1 ; déjà vu pour `data/site`).
mkdir -p "$RECO_V2_RACINE/output/audience" "$RECO_V2_RACINE/output/clicks" "$RECO_V2_RACINE/output/reports" "$RECO_V2_RACINE/output/bord-site" ||
  { echo "deployer-v2 : les dossiers d'écriture du site n'ont pas pu être créés sous $RECO_V2_RACINE/output : hote/courant et .env n'ont pas changé ; corriger, puis relancer deployer-v2.sh $COMPLET" >&2; exit 5; }
# `mkdir -p` ne change rien à un dossier déjà là : un dossier resté au nom de root (ancien `up` de Docker, action à la main) donnerait EACCES au site et le
# déploiement se dirait réussi (revue de site-output, tour 2). Chacun doit appartenir à l'utilisateur du site : l'uid de `user:` du service `site`
# de compose.yml (1000 ; RECO_V2_UID_SITE ne sert qu'aux essais). Le remède est un `chown` à faire en root : ce script n'en prend pas les droits.
UID_SITE="${RECO_V2_UID_SITE:-1000}"
PROPRIO=0
for d in audience clicks reports bord-site; do
  proprio=$(stat -c %u "$RECO_V2_RACINE/output/$d") || proprio="illisible"
  [ "$proprio" = "$UID_SITE" ] || { echo "deployer-v2 : refus, $RECO_V2_RACINE/output/$d appartient à l'utilisateur $proprio et non à $UID_SITE (celui du site) : il n'y écrirait pas ; chown -R $UID_SITE $RECO_V2_RACINE/output/$d (en root), puis relancer deployer-v2.sh $COMPLET ; hote/courant et .env n'ont pas changé" >&2; PROPRIO=1; }
done
[ "$PROPRIO" -eq 0 ] || exit 5
if relecture_geree; then set --; else set -- --scale review=0; fi
( cd "$HOTES/$VERSION/deploy/venus-v2" && RECO_V2_VERSION=$VERSION docker compose up -d "$@" ); rc=$?
[ "$rc" -eq 0 ] || {
  echo "deployer-v2 : « docker compose up -d » a échoué (code $rc) : RECO_V2_VERSION n'est pas écrite, hote/courant n'a pas changé ; corriger, puis relancer deployer-v2.sh $COMPLET" >&2
  exit 5
}

# --- 4. la version dans `.env`, par renommage atomique, puis 5. le lien, en dernier ---------------------------------------------------
NOUVEAU="$ENV.nouveau.$$"
{ cp -p "$ENV" "$NOUVEAU" && { grep -v '^RECO_V2_VERSION=' "$ENV"; printf 'RECO_V2_VERSION=%s\n' "$VERSION"; } >"$NOUVEAU" &&
  mv -f "$NOUVEAU" "$ENV"; } ||
  { rm -f "$NOUVEAU"; echo "deployer-v2 : RECO_V2_VERSION n'a pas pu être écrite dans $ENV : les services tournent déjà sur $VERSION, .env et hote/courant n'ont pas changé ; corriger, puis relancer deployer-v2.sh $COMPLET" >&2; exit 5; }
{ ln -s "$VERSION" "$HOTES/courant.nouveau.$$" && mv -fT "$HOTES/courant.nouveau.$$" "$HOTES/courant"; } ||
  { rm -f "$HOTES/courant.nouveau.$$"; echo "deployer-v2 : hote/courant n'a pas pu passer à $VERSION : les services tournent, relancer deployer-v2.sh $COMPLET" >&2; exit 5; }
# PR-VOIX, C2 : les images `voix` plus vieilles que la version précédente s'effacent (3,5 Go chacune environ), la nouvelle et la précédente restent
# (retour arrière). Un redéploiement du même commit (ancienne = nouvelle) n'efface rien : la vraie précédente serait perdue. Un échec n'arrête rien (F4 : il est dit).
if [ "$VOIX" -eq 1 ] && [ -n "$ANCIENNE" ] && [ "$ANCIENNE" != "$VERSION" ]; then
  for etiquette in $(docker image ls --format '{{.Tag}}' reco-v2-voix); do
    case "$etiquette" in "$VERSION"|"$ANCIENNE") continue ;; esac
    docker image rm "reco-v2-voix:$etiquette" >/dev/null || echo "deployer-v2 : l'ancienne image reco-v2-voix:$etiquette n'a pas pu être effacée : à effacer à la main" >&2
  done
fi
echo "deployer-v2 : $VERSION en service (images reco-v2-*:$VERSION, hote/courant)"
