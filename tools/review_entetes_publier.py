"""review_entetes_publier.py — les en-têtes propres à l'écran « Publier » (S-4, PR-07b-R1, 23/11 ; décision PR07bR-D9).

Sur `/publier` seul : le seul script admis est celui de l'écran, par son empreinte, et la fenêtre est isolée
(`Cross-Origin-Opener-Policy`). Pas sur toute la relecture : la même politique des deux côtés y rétablirait le lien entre
les fenêtres. Limite : un script injecté ailleurs dans la relecture peut encore imiter l'écran dans sa propre page ; seule
une origine distincte l'empêcherait (S-10, PR-ATELIER).
"""

from __future__ import annotations

import base64
import hashlib

from review_render_publier import SCRIPT_ACTUALISER

_EMPREINTE = base64.b64encode(hashlib.sha256(SCRIPT_ACTUALISER.encode("utf-8")).digest()).decode("ascii")

ENTETES_PUBLIER: dict[str, str] = {
    "Content-Security-Policy": (f"default-src 'none'; script-src 'sha256-{_EMPREINTE}'; style-src 'unsafe-inline'; "
                                "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"),
    "Cross-Origin-Opener-Policy": "same-origin",
}
