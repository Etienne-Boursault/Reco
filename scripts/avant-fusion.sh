#!/bin/sh
# Les contrôles à passer avant chaque fusion dans `main` de reco-v2.
#
# La V2 se développe dans un dépôt local, sans GitHub ni CI jusqu'au jour J
# (décision DÉPÔT-DEV du 2026-11-03) : « Sans CI, ces commandes sont la CI ».
# Ce script reprend, sur le poste, les travaux de `.github/workflows/ci.yml` et
# `a11y.yml`, avec les mêmes commandes et les mêmes seuils, sous Node 24 comme
# la CI (le Node du poste est trop ancien pour Astro 7.4). Le build se fait avec
# l'adresse du site, comme le demande `05` § 0.
#
# Il contrôle le commit à fusionner : un arbre de travail modifié, ou un fichier
# non suivi, compte comme un échec, puisque ce qui serait vérifié ne serait pas
# ce qui est fusionné. Chaque contrôle tourne même si un précédent échoue ; le
# bilan les liste tous, avec la durée de chacun (EFF-2 A), et le code de sortie
# n'est 0 que si tous passent.
#
# PR sans données (31/12/2026, tranche 8c) : rien ici ne lit les vraies données,
# qui ont leur commande, `npm run controle:donnees`. Les invariants du corpus,
# qui jugeaient `src/content`, sont partis, et RECO_ARBITRAGES n'est plus lu.
#
# Depuis PR-04a (16/11), vitest joue aussi les tests de la base de la V2, sur
# la base de test du poste (`scripts/bdd-test.sh`, plan PR-04 § 3.4, PR04-D5 et
# D6) : elle est démarrée juste avant vitest (un contrôle bloquant, Docker
# Desktop doit tourner), ses identifiants chargés pour vitest seul, dans sa
# sous-coquille, avec `RECO_BDD_TEST_EXIGEE=1`, pour qu'aucune suite de la base
# ne soit sautée et que le code de la
# base soit tenu à 100 % (PR04-D36), puis elle est arrêtée juste après vitest,
# et sur interruption. Rien ici n'appelle `lourd.sh`, qui n'est pas réentrant.
#
# Depuis PR-04b-1 (16/11, plan PR-04 § 3.4 et IMP-1, R8), chaque module `.ts`
# de `src/server/` est chargé réellement sous Node 22.18.0 et 24.11.1, les deux
# versions que la V2 rencontre : l'effacement des types, les extensions des
# imports et les imports JSON ne se jugent que par un vrai chargement. Le
# script de ce chargement tient sur une ligne : `npx`, sous Windows, coupe un
# argument au premier saut de ligne, et Node ne chargerait rien sans le dire ;
# le contrôle exige donc que la sortie dise le nombre de modules (PR04-D64).
#
# PR-04b-2 (16/11, PR04-D79) n'ajoute aucun contrôle : ses six modules `.ts`
# (le service, le rechargement, la configuration, l'accès à la base, les
# réglages de la base, le lancement), quinze en tout dans `src/server/`, entrent
# dans ce chargement réel, qui les compte par `git ls-files`, et ses tests, ceux de la
# base compris, dans vitest. `server.mjs` n'est lancé qu'au bout en bout de
# PR-04c, qui demande le build de production.
#
# Depuis PR-04c (16/11, plan PR-04 § 7.4, PR04-D37 et § 16 point 3), le dernier
# contrôle est le bout en bout BOUT-1 (`tests/ssr/verifier-instantane-ssr.mjs`) :
# « une publication change les pages sans redémarrage, et aucune réponse ne
# mélange deux états ». Il passe après « npm ci, dépendances remises », pour
# disposer des dépendances de développement, et construit dans sa propre copie
# de travail (`git worktree`, son `node_modules` fait d'une jonction par entrée
# de celui du dépôt, sans les caches, PR04-D91), si bien que ni le `dist/` des
# contrôles précédents ni les caches du dépôt ne sont touchés ; il démarre et arrête la
# base de test autour de lui. Il coûte un build de plus : de 5 min 41 s à
# 8 min 42 s aux passages verts du 16/11, presque tout en build de la copie.
#
# PARITE-1 (PR-05b), qui comparait le rendu à la demande au statique, est
# partie avec le build statique (31/12/2026, tranche 8c). BOUT-1 construit
# seul sa copie, et retire au départ celles d'un passage tué.
#
# Usage, depuis la racine du dépôt :
#   sh scripts/avant-fusion.sh
# Pour un contrôle seul, relancer sa commande ci-dessous.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

# `npx -p node@24 -- npm` laisserait npm lui-même sous le Node du poste : le
# script `npm` de Windows appelle le node.exe posé à côté de lui. On lance donc
# le npm du poste par son point d'entrée, sous le Node 24 de npx.
N24="npx -y -p node@24.11.1 --"
NPM_CLI="$(dirname "$(command -v npm)")/node_modules/npm/bin/npm-cli.js"
[ -f "$NPM_CLI" ] || { echo "npm-cli.js introuvable : $NPM_CLI"; exit 2; }
npm24() { $N24 node "$NPM_CLI" "$@"; }   # le chemin contient une espace (Program Files)
export SITE_URL="${SITE_URL:-https://unebonnere.co}"   # exigée par astro.config.mjs
bilan=""
echecs=0
# EFF-2 A (Étienne, 2026-11-15) : chaque contrôle affiche son heure de début,
# chaque ligne du bilan sa durée, et le bilan finit par la durée totale et les
# sous-totaux de la partie Python et de la partie site (de « npm ci » à la fin),
# pour savoir ce que coûte le site quand une PR ne touche que du Python. Les
# contrôles, leur ordre, le décompte et le code de sortie ne changent pas.
_debut_total=$(date +%s)
_debut_site=""
lisible() {   # $1 secondes, en « 45 s » ou « 10 min 12 s »
  if [ "$1" -ge 60 ]; then echo "$(($1 / 60)) min $(($1 % 60)) s"; else echo "$1 s"; fi
}
duree() { lisible "$(( $(date +%s) - $1 ))"; }   # le temps écoulé depuis $1

controle() {
  nom="$1"
  shift
  printf '\n=== %s (%s)\n' "$nom" "$(date +%H:%M:%S)"
  _debut_controle=$(date +%s)
  if "$@"; then
    bilan="$bilan
  OK     $nom — $(duree "$_debut_controle")"
  else
    bilan="$bilan
  ÉCHEC  $nom — $(duree "$_debut_controle")"
    echecs=$((echecs + 1))
  fi
}

arbre_propre() {
  etat=$(git status --porcelain --untracked-files=all)
  [ -z "$etat" ] || { echo "Modifications non commitées :"; echo "$etat"; return 1; }
}
node24() { $N24 node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)'; }
entree_serveur() { test -f dist/server/entry.mjs; }
cartes_og() {
  test -d rendu/og || { echo "rendu/og absent : aucune carte OG produite."; return 1; }
  # En octets : `-size -1k` arrondit au kilo-octet supérieur et ne trouverait que
  # les fichiers vides, jamais le repli PNG 1x1 de 68 octets.
  vides=$(find rendu/og -name '*.png' -size -1024c)
  [ -z "$vides" ] || { echo "Cartes OG vides (repli PNG 1x1) :"; echo "$vides"; return 1; }
}
# Vert seulement si la commande réussit et que sa sortie dit « 32/32 » : un
# script qui ne rejouerait rien sortirait en 0 sans rien écrire (revue 1 de
# PR-03a, F9, 16/11).
vecteurs32() {
  _sortie=$("$@")
  _code=$?
  printf '%s\n' "$_sortie"
  [ "$_code" -eq 0 ] || return 1
  case "$_sortie" in "32/32 "*) return 0 ;; esac
  echo "La sortie ne dit pas « 32/32 » : les vecteurs n'ont pas été rejoués."
  return 1
}

echo "Branche : $(git rev-parse --abbrev-ref HEAD) ($(git rev-parse --short HEAD))"
controle "arbre de travail propre" arbre_propre
controle "Node 24" node24

# PR-ATELIER (plan du 25/11/2026, § 5) : sous Linux, un test de l'atelier qui demande un vrai `flock`
# échoue au lieu de sauter (`tests/atelier_linux.py`), comme RECO_BDD_TEST_EXIGEE pour la base.
if [ "$(uname -s)" = Linux ]; then export RECO_ATELIER_LINUX_EXIGE=1; fi

# Python (ci.yml : lint-python, test-python)
controle "ruff" ruff check tools/ tests/ scripts/ deploy/venus-v2/
# Depuis le 2/1/2027, quatre pytest à la fois sous Linux (le PC de test, 4 cœurs, 15 Go) : 15 min au lieu de
# 46. Le poste Windows, de secours, garde le lancement unique : quatre n'y tiendraient pas en mémoire.
pytest_couvert() {
  if [ "$(uname -s)" = Linux ]; then python scripts/pytest_en_parallele.py; return; fi
  python -m pytest tests/ -q --tb=short --cov=tools --cov=deploy/venus-v2 --cov-branch --cov-report=json \
    --cov-report=term-missing --cov-fail-under=0
}
controle "pytest, couverture des lignes et des branches" pytest_couvert
controle "seuil de 95 % par métrique" python scripts/check_coverage.py --min 95

# JavaScript et Astro (ci.yml : lint-js, test-vitest, build ; a11y.yml)
_debut_site=$(date +%s)
controle "npm ci" npm24 ci
# Le test « JSON canonique » de `05` § 4 (PR-03a, 15/11) : les 32 vecteurs
# rejoués sous Node seul, sous les deux versions que la V2 rencontre.
controle "vecteurs sous Node 22" vecteurs32 npx -y -p node@22.18.0 -- node scripts/rejouer-vecteurs.ts
controle "vecteurs sous Node 24" vecteurs32 $N24 node scripts/rejouer-vecteurs.ts
# IMP-1 : vert seulement si chaque module se charge et que la sortie dit leur
# nombre (un script qui ne chargerait rien sortirait en 0, comme les vecteurs).
# PR-07v-1 (18/11, PR07v-D26) : le même chargement pour `src/publieur/`, sous Node 24 seul
# (le conteneur `publication` est `node:24-slim`).
modules_de() {   # $1 : le dossier ; la suite : la commande qui lance node
  _dossier=$1
  shift
  _modules=$(git ls-files "$_dossier/*.ts")
  _nombre=$(printf '%s\n' "$_modules" | grep -c .)
  [ "$_nombre" -gt 0 ] || { echo "aucun module .ts dans $_dossier/"; return 1; }
  # shellcheck disable=SC2086
  _sortie=$("$@" --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { resolve } = await import("node:path"); const ms = process.argv.slice(1); for (const m of ms) await import(pathToFileURL(resolve(m)).href); console.log(`${ms.length} modules chargés sous Node ${process.version}`);' $_modules)
  _code=$?
  printf '%s\n' "$_sortie"
  [ "$_code" -eq 0 ] || return 1
  case "$_sortie" in "$_nombre modules chargés "*) return 0 ;; esac
  echo "La sortie ne dit pas « $_nombre modules chargés » : les modules n'ont pas été chargés."
  return 1
}
controle "modules du serveur sous Node 22" modules_de src/server npx -y -p node@22.18.0 -- node
controle "modules du serveur sous Node 24" modules_de src/server $N24 node
controle "modules du publieur sous Node 24" modules_de src/publieur $N24 node
controle "astro check" npm24 exec -- astro check
# PR sans données, tranche 4 (31/12/2026) : le rendu remplace le build statique. Il
# construit le site de la V2 et écrit dans `rendu/` les pages du corpus d'exemple,
# que lisent vitest, les liens internes, l'accessibilité et le contrôle des cartes OG.
controle "rendu" npm24 run rendu
controle "cartes OG" cartes_og
# La base de test, au plus près de vitest (M-1) : démarrée, chargée, exigée.
arreter_base() { sh scripts/bdd-test.sh arreter; }
trap 'arreter_base >/dev/null 2>&1' EXIT
trap 'arreter_base >/dev/null 2>&1; exit 130' INT TERM
controle "base de test démarrée" sh scripts/bdd-test.sh demarrer
# Les identifiants ne vivent que dans la sous-coquille de vitest (les parenthèses) :
# aucun autre contrôle ne les reçoit (revue 1 de PR-04a). Sous `sh`, un `.` sur un
# fichier absent arrêterait le script : sans le fichier, le contrôle ci-dessus est
# déjà en échec, et vitest échoue par EXI-1.
vitest_avec_base() (
  if [ -f "$HOME/.reco-v2-bdd-test.env" ]; then set -a; . "$HOME/.reco-v2-bdd-test.env"; set +a; fi
  export RECO_BDD_TEST_EXIGEE=1
  npm24 run test:coverage
)
controle "vitest, avec couverture" vitest_avec_base
_debut_arret=$(date +%s)
if arreter_base; then _arret="base de test arrêtée"; else _arret="base de test : l'arrêt a échoué, à vérifier"; fi
trap - EXIT INT TERM
bilan="$bilan
         $_arret (pas un contrôle) — $(duree "$_debut_arret")"
controle "liens internes" python tools/verifier_liens.py internes rendu
controle "accessibilité" npm24 run test:a11y
controle "contrastes" npm24 run test:contrast

# Comme l'hébergeur (ci.yml : build-prod), en dernier : `--omit=dev` retire les
# dépendances de développement, que la dernière étape remet.
controle "npm ci --omit=dev" npm24 ci --omit=dev
controle "build de production" npm24 run build
controle "entrée serveur" entree_serveur
controle "npm ci, dépendances remises" npm24 ci

# BOUT-1 (PR-04c, PR04-D37) : la base démarrée et arrêtée par le script lui-même,
# ses identifiants dans cette seule sous-coquille, comme pour vitest, et jamais
# de mutation (`BOUT1_MUTATION` retirée, revue 1 de PR-04c, F4). La base est
# arrêtée ici aussi, sans condition, comme après vitest : un script tué ne
# laisse pas le conteneur tourner (M1) ; le piège la couvre jusque-là.
trap 'arreter_base >/dev/null 2>&1' EXIT
trap 'arreter_base >/dev/null 2>&1; exit 130' INT TERM
bout_en_bout() (
  if [ -f "$HOME/.reco-v2-bdd-test.env" ]; then set -a; . "$HOME/.reco-v2-bdd-test.env"; set +a; fi
  env -u BOUT1_MUTATION $N24 node tests/ssr/verifier-instantane-ssr.mjs
)
controle "bout en bout (BOUT-1)" bout_en_bout
_debut_arret=$(date +%s)
# BOUT-1 arrête déjà sa base dans ses nettoyages : ce second arrêt échoue alors faute de conteneur.
# `constat-arret` dit l'un des trois états : arrêtée, encore en marche, inconnue si Docker ne répond pas
# (portabilité Linux, 2026-11-23) ; ligne hors des contrôles bloquants.
arreter_base >/dev/null 2>&1
_arret=$(sh scripts/bdd-test.sh constat-arret 2>&1)
bilan="$bilan
         $_arret (pas un contrôle) — $(duree "$_debut_arret")"
trap - EXIT INT TERM

printf '\n=== Bilan%s\n' "$bilan"
echo "Durée totale : $(duree "$_debut_total") (Python : $(lisible "$(( _debut_site - _debut_total ))") ; site, de « npm ci » à la fin : $(duree "$_debut_site"))"
[ "$echecs" -eq 0 ] && echo "Tous les contrôles bloquants passent." || echo "$echecs contrôle(s) en échec."
[ "$echecs" -eq 0 ]
