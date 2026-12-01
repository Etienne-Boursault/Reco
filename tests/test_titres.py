"""Tests de `titres.meme_titre`, déplacée de `banc_modeles` (PR-BANDEAUX, B1, 30/11/2026)."""
from __future__ import annotations

import banc_modeles
import titres


def test_meme_titre_tolere_accents_casse_et_petites_fautes():
    assert titres.meme_titre("Les Piliers de la Terre", "les piliers de la terre")
    assert titres.meme_titre("Kaamelott", "Kaamelot")
    assert titres.meme_titre("Fleabag", "Fleabag (série)")
    assert not titres.meme_titre("Alien", "Aliens vs Predator : Requiem")
    assert not titres.meme_titre("", "Alien")


def test_exact_ne_garde_que_les_titres_egaux_une_fois_normalises():
    assert titres.meme_titre("Les Piliers de la Terre", "les piliers de la terre", exact=True)
    assert not titres.meme_titre("Kaamelott", "Kaamelot", exact=True)
    assert not titres.meme_titre("Fleabag", "Fleabag (série)", exact=True)
    assert not titres.meme_titre("", "", exact=True)


def test_le_banc_importe_la_regle_sans_la_copier():
    assert banc_modeles.meme_titre is titres.meme_titre


def test_le_module_n_importe_ni_client_de_modele_ni_extraction():
    import subprocess
    import sys
    from pathlib import Path

    tools = Path(titres.__file__).parent
    code = (f"import sys; sys.path.insert(0, {str(tools)!r}); import titres; "
            "print(sorted(m for m in ('extract_recos', 'anthropic', 'openai', 'banc_modeles') "
            "if m in sys.modules))")
    sortie = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True,
                            check=True).stdout.strip()
    assert sortie == "[]"
