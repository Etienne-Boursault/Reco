"""review_server.py — Outil de relecture LOCAL (hors site public).

Point d'entrée du serveur de relecture. La logique a été splitée :
- `review_handler_base` : plomberie HTTP (sécurité, cache, réponses).
- `review_routes`        : handlers GET/POST métier (classe `Handler`).
- `review_render*`       : rendu HTML.

Single-threaded by design (HTTPServer, not ThreadingHTTPServer).
Outil local mono-utilisateur — pas de protection de concurrence intentionnelle.
Voir docs/yagni.md pour la justification.

HTTPS (PR-07b-1, 22/11 ; PUBLIER-LAN A, décisions PR07b-D5, D6) : `RECO_RELECTURE_CERTIFICAT` (la
chaîne en PEM) et `RECO_RELECTURE_CLE_TLS` (la clé) posées toutes deux, la relecture sert en HTTPS,
TLS 1.2 au moins (le défaut de Python, non recodé) ; aucune, en HTTP comme avant ; une seule, un
fichier illisible, une clé d'un autre certificat ou une clé chiffrée : code 1 (`review_tls`). La
poignée et chaque lecture d'une requête sont bornées à 10 s de silence (pas de durée totale : un
client qui envoie un octet toutes les 9 s tient le fil), pour qu'un client muet ne bloque pas le fil
unique (D6).
`GET /sante` (`review_hors_relecture`) répond avant toute garde, pour la sonde.

Usage : ``python review_server.py --source un-bon-moment [--port 8000]``
"""

from __future__ import annotations

import argparse
import os
import sys
from functools import partial
from http.server import HTTPServer

try:
    from dotenv import load_dotenv
except ImportError:  # dotenv = commodité de dev ; la visionneuse /doutes tourne
    def load_dotenv(*_args, **_kwargs):  # sans (ex. portable LLM sans pip)
        return False

import publication
import review_tls
from common import (  # noqa: F401 — read_json rétro-compat tests
    TOOLS_DIR,
    log,
    read_json,
)

# --- Ré-exports de compatibilité (tests historiques) -------------------------
# Les nouveaux callers doivent importer depuis les modules dédiés. On garde ces
# alias pour ne pas casser la suite tests/test_review_server.py existante.
from review_handler_base import (  # noqa: F401 — rétro-compat tests
    _MAX_POST_BYTES,
    _RE_GUID,
    _RE_RECO_ID,
    _RECO_PATH_CACHE,
    _SECURITY_HEADERS,
    _invalidate_reco_path_cache,
    _invalidates_reco_cache,
    _rebuild_reco_path_cache,
    _reco_path,
)
from review_lock import PipelineLockBusy, ServerLockBusy, acquire_server_lock
from review_render import (  # noqa: F401 — rétro-compat tests
    _CLIENT_JS,
    _CSS_PATH,
    _STOP,
    _context_around,
    _embed_url,
    _ep_header,
    _flash_banner,
    _fmt,
    _load_groups,
    _load_transcript,
    _parse_guests,
    _reco_card,
    _render_episode,
    _render_index,
    _shell,
    _style,
    _ts_seconds,
    _yt_id,
)
from review_render_cluster import (  # noqa: F401 — rétro-compat tests
    render_merge_preview,
    render_pick_canonical,
)
from review_routes import (
    Handler,
    _allocate_new_reco,  # noqa: F401 — rétro-compat tests
    _cleanup_orphan_tmp_files,
)

__all__ = ["Handler", "main"]


def main() -> None:
    parser = argparse.ArgumentParser(description="Outil de relecture local des recos.")
    parser.add_argument("--source", default="un-bon-moment")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--host", default="127.0.0.1",
        help="Adresse d'écoute. 127.0.0.1 (défaut) = strictement local. "
             "0.0.0.0 = accessible sur le réseau LOCAL (active le mode LAN : "
             "accepte les clients du réseau privé, anti-CSRF conservé). "
             "N'utiliser 0.0.0.0 que sur un réseau de confiance (aucune auth).")
    args = parser.parse_args()

    # Mode LAN explicite : binder ailleurs que sur localhost accepte les clients
    # du réseau privé (cf. review_handler_base.ALLOW_LAN). Réseau maison seulement.
    if args.host not in ("127.0.0.1", "localhost"):
        import review_handler_base
        review_handler_base.ALLOW_LAN = True
        log.warning("Mode LAN activé (--host %s) : accessible sur le réseau "
                    "privé, SANS authentification. À n'utiliser que sur un "
                    "réseau de confiance.", args.host)

    # Charge tools/.env pour que TMDB_API_KEY / SPOTIFY_* soient disponibles
    # dans os.environ — le bouton « Ré-enrichir » en a besoin.
    load_dotenv(TOOLS_DIR / ".env")

    # PUB27 A (11/11) : tant que la publication passe par Git, pas d'outil qui
    # réécrit les cartes d'autres épisodes (cf. publication.exiger_perimetre).
    try:
        publication.exiger_perimetre()
    except publication.HorsPerimetre as exc:
        log.error("%s", exc)
        sys.exit(1)

    try:
        contexte = review_tls.contexte_tls(os.environ)
    except review_tls.ConfigurationTLS as exc:
        log.error("HTTPS impossible : %s", exc)
        sys.exit(1)

    # #E — nettoie les .tmp orphelins éventuellement laissés par un crash.
    _cleanup_orphan_tmp_files(args.source)

    # Verrou de coordination : refuse de démarrer si un script pipeline
    # tourne (extract_recos, enrich_*, migrate_*) — sinon ils écraseraient
    # silencieusement nos validations manuelles. Le verrou est tenu pour
    # toute la durée du serveur (cf. tools/review_lock.py).
    try:
        ctx = acquire_server_lock()
        ctx.__enter__()
    except (PipelineLockBusy, ServerLockBusy) as exc:
        log.error("%s", exc)
        sys.exit(1)

    try:
        handler = partial(Handler, source_id=args.source)
        Handler.timeout = review_tls.DELAI_SECONDES  # D6 : une requête muette libère le fil unique
        if contexte is None:
            server = HTTPServer((args.host, args.port), handler)
        else:
            server = review_tls.ServeurTLS((args.host, args.port), handler, contexte)
        server.handle_error = review_tls.erreur_sans_adresse  # S-3 : ni adresse ni trace au journal
        # #23 sécu — le code suppose single-threaded (cf. docs/yagni.md, pas
        # de lock applicatif). Si quelqu'un swap pour `ThreadingHTTPServer`,
        # on veut casser explicitement plutôt qu'introduire des races
        # silencieuses (le filelock cross-process n'aide pas en intra-process).
        from http.server import ThreadingHTTPServer
        assert not isinstance(server, ThreadingHTTPServer), (
            "review_server est single-threaded by design (pas de lock)"
        )
        shown = "localhost" if args.host in ("127.0.0.1", "localhost") else args.host
        log.info("Relecture sur %s://%s:%d  (Ctrl+C pour arrêter)",
                 "http" if contexte is None else "https", shown, args.port)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            log.info("Arrêt.")
    finally:
        try:
            ctx.__exit__(None, None, None)
        except Exception:  # noqa: BLE001, S110 — release best-effort
            pass


if __name__ == "__main__":
    main()
