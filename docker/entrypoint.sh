#!/usr/bin/env sh
# Reco — entrypoint conteneur.
# Routes : review (défaut) | pipeline | shell | <cmd...>
set -eu

cmd="${1:-review}"
shift || true

case "$cmd" in
  review)
    # review_server bind 127.0.0.1 par défaut → on lance via launcher qui
    # monkeypatche HTTPServer pour écouter 0.0.0.0 (sinon inaccessible
    # depuis l'extérieur du conteneur). Cf. docker/review_launcher.py.
    exec python /app/docker/review_launcher.py \
      --source "${RECO_SOURCE:?mettre le slug de la source}" --port 8000
    ;;
  serve|build)
    # « SD-Q2 A » (1/1/2027) : refus dit, plutôt que le passe-plat « not found ».
    echo "ERR: '$cmd' : l'image ne sert plus le site (le site lit une base, cf." >&2
    echo "     docs/adr/0037-docker-compose-deployment.md). Commandes : review, pipeline, shell." >&2
    exit 2
    ;;
  pipeline)
    SOURCE="${1:-${RECO_SOURCE:?mettre le slug de la source}}"
    echo "==> [pipeline] source=$SOURCE"
    echo "--> build_cache"
    python /app/tools/build_cache.py --source "$SOURCE"
    echo "--> lint_dataset (warnings tolérés)"
    python -m lint_dataset --source "$SOURCE" || true
    echo "--> audit_yt_acast"
    python /app/tools/audit_yt_acast.py --source "$SOURCE" --check --format json || true
    echo "--> audit_tmdb"
    python /app/tools/audit_tmdb.py --source "$SOURCE" --report markdown || true
    echo "==> [pipeline] done."
    ;;
  shell|sh)
    exec /bin/sh
    ;;
  *)
    # Passe-plat — lance n'importe quelle commande dans l'env du venv.
    exec "$cmd" "$@"
    ;;
esac
