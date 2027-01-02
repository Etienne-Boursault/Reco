"""Valide un registre écrit dans un fichier, par `tools/meta/validator.py` (plan PR-06 § 6.1, PR06-D11, D45).

BOUT-1 l'appelle sur le registre que le serveur de la V2 a réellement servi :
`python tests/meta/valider_registre.py <fichier>`. Il sort en 0 en écrivant « registre valide »,
en 1 avec le motif sinon (fichier absent, JSON illisible, document refusé). L'aide `validerRegistre`
(`tests/ssr/bout1Aides.mjs`) exige les deux, le code et la ligne : un code 0 sans elle est un échec.

Il vit sous `tests/`, hors du seuil de couverture de `tools/` : `tools/meta/validator.py` n'a pas de
point d'entrée en ligne de commande, et lui en ajouter un toucherait un module de la V1 (PR06-D45).
REG-2 le joue (`tests/meta/test_valider_registre.py`).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

# Lancé comme un script : `tools/` dans le chemin, comme pour les tests (`conftest.py`).
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))

from meta.validator import RegistryValidationError, validate_registry

VALIDE = "registre valide"


def dire(message: str) -> None:
    """La sortie du script : une ligne, que l'aide de BOUT-1 lit."""
    sys.stdout.write(f"{message}\n")


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        dire("usage : valider_registre.py <fichier>")
        return 1
    chemin = Path(argv[1])
    try:
        validate_registry(json.loads(chemin.read_text(encoding="utf-8")))
    except FileNotFoundError:
        dire(f"registre refusé : fichier absent ({chemin})")
        return 1
    except json.JSONDecodeError as e:
        dire(f"registre refusé : JSON illisible ({e.msg}, ligne {e.lineno})")
        return 1
    except RegistryValidationError as e:
        dire(f"registre refusé : {e}")
        return 1
    dire(VALIDE)
    return 0


if __name__ == "__main__":
    # En UTF-8 sur Windows aussi, où la console est en cp1252 : l'aide de BOUT-1 lit de l'UTF-8.
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.exit(main(sys.argv))
