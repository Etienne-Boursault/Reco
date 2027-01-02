#!/bin/sh
# Les données d'outils de l'hôte (`$RECO_V2_RACINE/donnees-outils`, monté en lecture seule sur `/app/tools/data`) : les prendre,
# puis les remettre (PR-SANS-DONNEES, tranche 3b, 31/12/2026). L'hôte fait foi. La liste des fichiers : `donnees-outils.liste`.
#
#   donnees-outils.sh prendre   écrit sur la sortie un `tar` des fichiers de la liste et `EMPREINTES` (forme `sha256sum`).
#   donnees-outils.sh remettre  lit un tel `tar` sur l'entrée et remplace les fichiers, selon cette table :
#
#   | Dossier de l'hôte                        | `EMPREINTES` dans l'envoi | Suite                                            |
#   | absent ou sans aucun fichier de la liste | absent                    | premier remplissage : accepté                    |
#   | absent ou sans aucun fichier de la liste | présent                   | refus : l'original a disparu depuis la prise     |
#   | présent                                  | absent                    | refus : reprendre par `prendre`                  |
#   | présent, empreintes égales               | présent                   | accepté                                          |
#   | présent, empreinte, fichier en plus ou en moins | présent            | refus : l'original a changé, rien n'est touché   |
#
# Contrôles de l'envoi, avant la première écriture dans le dossier (F17) : des fichiers ordinaires, à plat, nommés dans la
# liste (plus `EMPREINTES`), une fois chacun ; aucun manquant ni vide ; chaque `.json` se lit ; aucun retour chariot.
# La comparaison et le remplacement se font sous le verrou d'étape L3. L'état d'avant est copié dans
# `donnees-outils.avant/<AAAAMMJJ-HHMMSS>/` (UTC), jamais effacé par ce script. Les fichiers sont remplacés un par un par `mv`,
# jamais le dossier : un conteneur en marche garde le dossier qu'il a monté.
# raccourci : une coupure entre deux `mv` laisse un mélange ; une relance est alors refusée (« a changé », ou « reprendre par
# `prendre` » au premier remplissage) et l'état d'avant est sous `donnees-outils.avant/`, à remettre à la main.
# Variables : RECO_V2_RACINE (exigée) ; RECO_V2_HOTE (par défaut le dossier de ce script).
# Codes : 0 fait ; 2 appel faux ; 3 refus avant toute écriture ; 75 L3 pris ; 4 `flock` en erreur ; 5 panne.
set -u
usage() { echo "donnees-outils : usage : donnees-outils.sh prendre|remettre, avec RECO_V2_RACINE" >&2; exit 2; }
refuser() { echo "donnees-outils : refusé : $1" >&2; exit 3; }
panne() { echo "donnees-outils : panne : $1" >&2; exit 5; }
case "${1:-}:$#" in prendre:1 | remettre:1) ;; *) usage ;; esac
[ -n "${RECO_V2_RACINE:-}" ] || usage
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
NOMS=$(cat "$RECO_V2_HOTE/donnees-outils.liste") || panne "la liste des fichiers est illisible"
dossier="$RECO_V2_RACINE/donnees-outils"
presents=""
for f in $NOMS; do [ ! -f "$dossier/$f" ] || presents="$presents $f"; done

TMP=""
trap '[ -z "$TMP" ] || rm -rf "$TMP"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [ "$1" = prendre ]; then
  [ -n "$presents" ] || refuser "aucun fichier de la liste dans $dossier"
  TMP=$(mktemp -d) || panne "pas de dossier provisoire"
  for f in $NOMS; do
    if [ -f "$dossier/$f" ]; then cp "$dossier/$f" "$TMP/$f" || panne "copie de $f"
    else echo "donnees-outils : absent de l'hôte : $f" >&2
    fi
  done
  (cd "$TMP" && sha256sum -- $presents >EMPREINTES) || panne "empreintes"
  tar -cf - -C "$TMP" EMPREINTES $presents || panne "écriture du tar"
  exit 0
fi

[ -d "$RECO_V2_RACINE" ] || refuser "$RECO_V2_RACINE n'est pas un dossier"
TMP=$(mktemp -d "$RECO_V2_RACINE/.donnees-outils-envoi.XXXXXX") || panne "pas de dossier provisoire"
recu="$TMP/recu"
mkdir "$recu" || panne "pas de dossier provisoire"
cat >"$TMP/envoi.tar" || panne "lecture de l'envoi"
tar -tvf "$TMP/envoi.tar" >"$TMP/types" && tar -tf "$TMP/envoi.tar" >"$TMP/noms" || refuser "l'entrée n'est pas un tar lisible"
! grep -qv '^-' "$TMP/types" || refuser "l'envoi ne doit porter que des fichiers ordinaires"
printf '%s\n' EMPREINTES $NOMS >"$TMP/permis"
intrus=$(grep -vxF -f "$TMP/permis" "$TMP/noms" | head -n 1)
[ -z "$intrus" ] || refuser "hors de la liste : $intrus"
double=$(sort "$TMP/noms" | uniq -d | head -n 1)
[ -z "$double" ] || refuser "en double : $double"
tar -xf "$TMP/envoi.tar" -C "$recu" --no-same-owner || refuser "l'entrée n'est pas un tar lisible"
for f in $NOMS; do
  [ -s "$recu/$f" ] || refuser "manque ou est vide : $f"
  case "$f" in *.json) python3 -c 'import json, sys; json.load(open(sys.argv[1], encoding="utf-8"))' "$recu/$f" 2>/dev/null || refuser "JSON illisible : $f" ;; esac
done
for f in "$recu"/*; do ! grep -q "$(printf '\r')" "$f" || refuser "retour chariot : ${f##*/}"; done

mkdir -p "$RECO_V2_RACINE/verrous" || panne "pas de dossier de verrous"
prendre_verrou 7 "$RECO_V2_RACINE/verrous/etape.lock"
rc=$?
[ "$rc" -eq 0 ] || { echo "donnees-outils : $([ "$rc" -eq 75 ] && echo "le verrou des étapes est pris, relancer plus tard" || echo "verrou des étapes en échec"), rien n'est touché" >&2; exit "$rc"; }
presents=""
for f in $NOMS; do [ ! -f "$dossier/$f" ] || presents="$presents $f"; done  # relu sous le verrou

if [ -z "$presents" ]; then
  [ ! -e "$recu/EMPREINTES" ] || refuser "l'original a disparu depuis la prise ($dossier)"
else
  [ -e "$recu/EMPREINTES" ] || refuser "$dossier a déjà des fichiers et l'envoi n'a pas d'EMPREINTES : reprendre par \`prendre\`"
  (cd "$dossier" && sha256sum -- $presents) >"$TMP/hote" || panne "empreintes de l'hôte"
  [ "$(LC_ALL=C sort "$TMP/hote")" = "$(LC_ALL=C sort "$recu/EMPREINTES")" ] ||
    refuser "l'original a changé depuis la prise, rien n'est touché : reprendre par \`prendre\` (après une coupure, l'état d'avant est sous $dossier.avant/)"
  date=$(python3 -B -c 'import sys; sys.path.insert(0, sys.argv[1]); from horaire import maintenant; print(maintenant().strftime("%Y%m%d-%H%M%S"))' "$RECO_V2_HOTE") || panne "heure illisible"
  mkdir -p "$dossier.avant" && mkdir "$dossier.avant/$date" || panne "la copie de l'état d'avant ($dossier.avant/$date) n'a pas pu être créée, rien n'est touché"
  for f in $presents; do cp -p "$dossier/$f" "$dossier.avant/$date/$f" || panne "copie de l'état d'avant de $f, rien n'est touché"; done
fi

mkdir -p "$dossier" || panne "$dossier n'a pas pu être créé"
for f in $NOMS; do
  chmod 644 "$recu/$f" && mv -f "$recu/$f" "$dossier/$f" || panne "$f n'a pas été remplacé : les fichiers avant lui le sont, l'état d'avant est sous $dossier.avant/"
done
echo "donnees-outils : remis dans $dossier" >&2
