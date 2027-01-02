# Les passages du tour de la V2, ce que le `/bord` du site raconte du tour (BV-4a, T2 ; plan du 8/12/2026, § 2, § 3 et § 6 ;
# décision Q6 A du 7/12/2026 ; constat R-17 de la relecture du 8/12/2026). Ce fichier se source (`. passages-v2.sh`) depuis
# `tour-v2.sh`, après `commun-v2.sh` ; il ne se lance pas. Garde : tests/test_atelier_passages.py.
#
# Deux fichiers sous output/tour/ (sort « brut » de la sauvegarde : l'archive de l'hôte suffit, § 6) :
# - `en-cours` : le début du tour (une ligne : un instant ISO 8601 avec son fuseau), écrit une fois L2 pris, effacé à la fin du
#   tour. Un tour mort (coupure, mémoire, `kill -9`) le laisse : le tour suivant note ce passage `interrompu` (R-17). Le
#   lecteur du résumé (T3) ignore un `en-cours` de plus de 6 h, et ne s'en sert que pour `passages.enCours`.
# - `passages.jsonl` : une ligne par tour, `{"debut", "fin", "lancees", "echecs"}`, les 200 dernières seulement. `lancees` : les
#   étapes réellement lancées, sans liste fermée (le tour en lance 16 noms, la liste du bas de `tour-v2.sh`) ; une sonde qui
#   répond « rien » n'est ni lancée ni un échec. `echecs` : une étape en panne ou coupée par sa borne, une sonde en panne,
#   `interrompu` pour un tour mort ; une lecture ratée de `graphies` (T14, « noté, le tour continue ») n'en est pas un. Un tour
#   mort n'a pas noté ses étapes : sa ligne a `lancees` vide.
# Les noms sont ceux du schéma du site (`^[a-z0-9-]+$`, 40 au plus par liste) : un nom qui ne s'y plie pas est écarté ici.
#
# Les passages sont un complément : aucune de ces fonctions ne fait échouer ni ne saute le tour. Une écriture qui échoue se dit sur
# la sortie d'erreur, donc au journal du tour (F4), et le tour continue. Écriture atomique (fichier temporaire, puis `mv`), en LF.
# La garde d'écriture (RECO_GARDE_ECRITURE) ne joue pas ici : elle vit dans les outils Python, ce script écrit depuis l'hôte.
# Forme sûre sous dash : variables globales préfixées `PASSAGE_`, pas de `local`, aucune affectation avant un appel de fonction. Le
# fichier se source dans `tour-v2.sh` : aucune fonction n'écrit une variable sans ce préfixe (revue de BV-4a, dernier tour, constat 4 :
# `sep`, `out`, `i`, `n` et `mort` écrasaient celles du tour, `n` y étant le nombre d'épisodes) ; le test source le fichier avec ces noms posés.
PASSAGES="$RECO_V2_RACINE/output/tour/passages.jsonl"
PASSAGE_EN_COURS="$RECO_V2_RACINE/output/tour/en-cours"
PASSAGE_DEBUT=""; PASSAGE_LANCEES=""; PASSAGE_ECHECS=""

# L'heure est RECO_HORAIRE_MAINTENANT quand elle est posée (F15).
passage_instant() { date -Iseconds -d "${RECO_HORAIRE_MAINTENANT:-now}"; }

# passage_liste <noms séparés par des espaces> : `"a","b"` (40 au plus, les noms hors motif écartés).
passage_liste() {
  PASSAGE_SEP=""; PASSAGE_SORTIE=""; PASSAGE_COMPTE=0
  for PASSAGE_NOM in $1; do
    case "$PASSAGE_NOM" in *[!a-z0-9-]*) continue ;; esac
    [ "$PASSAGE_COMPTE" -lt 40 ] || break
    PASSAGE_SORTIE="$PASSAGE_SORTIE$PASSAGE_SEP\"$PASSAGE_NOM\""; PASSAGE_SEP=","; PASSAGE_COMPTE=$((PASSAGE_COMPTE + 1))
  done
  printf '%s' "$PASSAGE_SORTIE"
}

# passage_ligne <début> <fin> <lancées> <échecs> : la ligne JSON d'un passage.
passage_ligne() {
  printf '{"debut": "%s", "fin": "%s", "lancees": [%s], "echecs": [%s]}' "$1" "$2" "$(passage_liste "$3")" "$(passage_liste "$4")"
}

# passage_ajouter <ligne> : la ligne en fin de fichier, les 199 précédentes gardées (200 en tout).
passage_ajouter() {
  { tail -n 199 "$PASSAGES" 2>/dev/null; printf '%s\n' "$1"; } >"$PASSAGES.tmp" && mv "$PASSAGES.tmp" "$PASSAGES" \
    || { echo "passages : $PASSAGES non écrit : le passage manquera au /bord" >&2; rm -f "$PASSAGES.tmp"; }
}

# passage_debut : L2 pris, avant la première étape. Note `interrompu` le tour mort qu'un `en-cours` laissé révèle, puis ouvre le nôtre.
passage_debut() {
  PASSAGE_LANCEES=""; PASSAGE_ECHECS=""
  PASSAGE_DEBUT=$(passage_instant) || { PASSAGE_DEBUT=""; echo "passages : heure illisible : ce tour ne sera pas noté" >&2; return 0; }
  if [ -e "$PASSAGE_EN_COURS" ]; then
    PASSAGE_MORT=$(sed -n 1p "$PASSAGE_EN_COURS" 2>/dev/null)
    case "$PASSAGE_MORT" in ""|*[!0-9TZ:+.-]*) PASSAGE_MORT=$PASSAGE_DEBUT ;; esac  # un en-cours illisible garde sa place, sous l'heure d'aujourd'hui
    passage_ajouter "$(passage_ligne "$PASSAGE_MORT" "$PASSAGE_DEBUT" "" interrompu)"
    rm -f "$PASSAGE_EN_COURS" || echo "passages : $PASSAGE_EN_COURS non effacé" >&2
  fi
  printf '%s\n' "$PASSAGE_DEBUT" >"$PASSAGE_EN_COURS.tmp" && mv "$PASSAGE_EN_COURS.tmp" "$PASSAGE_EN_COURS" \
    || { echo "passages : $PASSAGE_EN_COURS non écrit : le tour en cours manquera au /bord" >&2; rm -f "$PASSAGE_EN_COURS.tmp"; }
}

# passage_lancee <étape> et passage_echec <étape> : notés pour la ligne de fin.
passage_lancee() { PASSAGE_LANCEES="$PASSAGE_LANCEES $1"; }
passage_echec() { PASSAGE_ECHECS="$PASSAGE_ECHECS $1"; }
# passage_non_lancee <étape> : retire la dernière étape notée lancée, quand elle n'a rien jugé (code 75, verrou tenu : elle est sortie
# avant d'agir ; BV-4b-1, revue, tour 1, constat 5 : l'alerte « sans suite » de `bord_envoi` compte les passages où `bord-clics` a jugé).
passage_non_lancee() {
  case "$PASSAGE_LANCEES" in *" $1") PASSAGE_LANCEES=${PASSAGE_LANCEES% "$1"} ;; esac
}

# passage_fin : la ligne du tour, puis `en-cours` effacé (même si la ligne n'a pas pu s'écrire : ce tour-ci n'est pas mort).
passage_fin() {
  [ -n "$PASSAGE_DEBUT" ] || return 0
  PASSAGE_FIN=$(passage_instant) || PASSAGE_FIN=$PASSAGE_DEBUT
  passage_ajouter "$(passage_ligne "$PASSAGE_DEBUT" "$PASSAGE_FIN" "$PASSAGE_LANCEES" "$PASSAGE_ECHECS")"
  rm -f "$PASSAGE_EN_COURS" || echo "passages : $PASSAGE_EN_COURS non effacé : le prochain tour le notera interrompu" >&2
  PASSAGE_DEBUT=""
}
