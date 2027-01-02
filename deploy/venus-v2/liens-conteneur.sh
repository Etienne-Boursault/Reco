#!/bin/sh
# Ce que le service `liens` du compose fait dans son conteneur : sonder les liens externes du site de la V2 en service (BV-4b-3, T4 de BV-4b-2 ;
# « Q-B4b-2 A » d'Étienne, 9/12/2026). Lancé par `liens-v2.sh` ; garde : tests/test_atelier_liens_conteneur.py.
#
# Rien n'est construit (PR-SANS-DONNEES, tranche 5) : la sonde de la V1, `verifier_liens.py externes`, lit le plan du site à `RECO_LIENS_SITE` (le site en
# service : `RECO_V2_ADRESSE_SITE` du `.env`), puis ses pages une à une ; une seule en défaut et rien n'est sondé ni écrit (code 22). Un site n'est jamais
# sondé deux fois en moins d'une seconde, et aucun message Matrix : le /bord porte le signal (`--notifier none`). Le corpus éditorial (`editorial/`, monté
# en /app/src/content) ne sert qu'à nommer la fiche qui porte un lien mort.
#
# Rien n'est visible sous `output/liens` tant que la sonde n'est pas finie : elle écrit dans `/etat` (tmpfs), puis les trois fichiers (rapport lisible,
# rapport `liens-<jour>.json` que lit le /bord, état des morts) sont copiés dans un dossier provisoire de `output/liens`, et seulement alors renommés
# (`mv`, même volume). Une coupure, de la borne ou d'un signal, laisse au pire ce dossier provisoire, que le passage suivant efface ; le dernier
# rapport reste celui de la semaine d'avant. L'état précédent (`etat.json`) est lu avant la sonde : un lien mort déjà signalé n'est pas « nouveau ».
# L'ordre des renommages : le rapport lisible, le rapport `.json` que lit le /bord, puis l'état en dernier (revue, tour 2, constat 3 ; décision du
# 9/12/2026 : on préfère le doublon à la perte). Si le rapport `.json` ne se renomme pas, l'état publié n'a pas bougé : le /bord lit encore le rapport
# de la semaine d'avant, et les morts de cette semaine seront encore « nouveaux » au contrôle suivant. Si seul l'état échoue, le rapport est publié
# (code 24) : ces morts reviendront « nouveaux » une seconde fois, un doublon. Dans l'ordre inverse, un état publié sans son rapport ferait perdre
# des « nouveaux » sans qu'aucun rapport lu par le /bord ne les ait montrés.
#
# Codes : 0 rapport écrit ; 21 rapport sondé mais non publié (copie ou renommage impossible, fichiers manquants) ; 22 le site en service ne se lit pas
# (page en erreur, plan illisible ou vide, site éteint ou pas encore publié : le 2 de `verifier_liens.py`, remappé, car le 2 de `liens-v2.sh` est une
# borne fausse) ; 23 `SITE_URL` vide (`RECO_V2_SITE_URL` manque : le compose ne la refuse pas, pour ne pas bloquer les autres services) ou
# `RECO_LIENS_SITE` qui n'est pas une adresse http(s) ; 24 rapport publié mais état non mis à jour (le renommage de `etat.json`, le dernier, a échoué) ;
# tout autre code : celui de la sonde. Le 20 (« le site ne se construit pas ») n'existe plus.
#
# Variables (les valeurs du service sont dans le compose ; les autres ne servent qu'aux tests) : RECO_LIENS_SITE (l'adresse où lire le site), SITE_URL
# (son adresse publique), LIENS_APP (`/app`), LIENS_ETAT (`/etat`), LIENS_SORTIE (`$LIENS_APP/tools/output/liens`).
set -u
APP=${LIENS_APP:-/app}
ETAT=${LIENS_ETAT:-/etat}
SORTIE=${LIENS_SORTIE:-$APP/tools/output/liens}
[ -n "${SITE_URL:-}" ] || { echo "liens-conteneur : SITE_URL est vide (RECO_V2_SITE_URL manque dans .env) : rien n'est lu" >&2; exit 23; }
case "${RECO_LIENS_SITE:-}" in
  http://*|https://*) ;;
  *) echo "liens-conteneur : RECO_LIENS_SITE n'est pas une adresse http(s) : rien n'est lu" >&2; exit 23 ;;
esac
cd "$APP" || exit 1
mkdir -p "$SORTIE" "$ETAT/rapports" || exit 1
rm -rf "$SORTIE"/.en-cours-*  # les restes d'un passage coupé
PROVISOIRE=$SORTIE/.en-cours-$$
trap 'rm -rf "$PROVISOIRE"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [ -f "$SORTIE/etat.json" ]; then
  cp "$SORTIE/etat.json" "$ETAT/etat.json" || { echo "liens-conteneur : l'état précédent ne se copie pas" >&2; exit 21; }
fi
python3 tools/verifier_liens.py externes "$RECO_LIENS_SITE" --recos src/content/recos --etat "$ETAT/etat.json" --sortie "$ETAT/rapports" --notifier none
rc=$?
[ "$rc" -ne 2 ] || { echo "liens-conteneur : le site en service ne se lit pas (la sonde rend 2)" >&2; exit 22; }
[ "$rc" -eq 0 ] || { echo "liens-conteneur : la sonde rend $rc" >&2; exit "$rc"; }

set -- "$ETAT"/rapports/liens-*.md "$ETAT"/rapports/liens-*.json "$ETAT/etat.json"
if [ "$#" -ne 3 ] || [ ! -f "$1" ] || [ ! -f "$2" ] || [ ! -f "$3" ]; then
  echo "liens-conteneur : la sonde n'a pas laissé ses trois fichiers (rapport .md, rapport .json, état)" >&2; exit 21
fi
mkdir "$PROVISOIRE" || exit 21
for f in "$@"; do cp "$f" "$PROVISOIRE/" || { echo "liens-conteneur : copie impossible de $f" >&2; exit 21; }; done
for f in "$1" "$2"; do  # le rapport lisible, puis le rapport que lit le /bord ; l'état vient après, seul (code 24 s'il échoue : un doublon, pas une perte)
  mv -f "$PROVISOIRE/$(basename "$f")" "$SORTIE/" || { echo "liens-conteneur : renommage impossible de $f" >&2; exit 21; }
done
mv -f "$PROVISOIRE/etat.json" "$SORTIE/" || { echo "liens-conteneur : renommage impossible de l'état (etat.json) : le rapport est publié, l'état de la semaine d'avant reste" >&2; exit 24; }
echo "liens-conteneur : rapport écrit sous $SORTIE"
