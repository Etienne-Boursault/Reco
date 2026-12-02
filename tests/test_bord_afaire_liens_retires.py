"""Tests de la ligne « À faire » des PR de liens retirés (`tools/bord_afaire.py`).

Décision du 2026-12-01 : l'application des clics du tableau de bord ouvre une PR
`contenu/liens-retires-…` ; tant qu'elle n'est pas fusionnée, le retrait n'est pas fait.
Fichier à part : `test_bord_afaire.py` est à la limite des 500 lignes.
"""
from __future__ import annotations

import bord_afaire as ba

PR_URL = "https://github.com/Etienne-Boursault/Reco/pull/"


def _pr(numero, titre="contenu: liens morts retirés (1 adresse)"):
    return {"numero": numero, "titre": titre, "branche": f"contenu/liens-retires-{numero}",
            "groupe": "liens", "date": "2026-12-02T08:00:00Z", "adresse": f"{PR_URL}{numero}"}


def _github(liens="absent", etat="ok", **groupes):
    ouvertes = {"episodes": [], "sorties": [], "coupee": False, **groupes}
    if liens != "absent":
        ouvertes["liens"] = liens
    return {"etat": etat, "donnees": {"depot": "Etienne-Boursault/Reco", "ouvertes": ouvertes,
                                      "fusionnees": []}}


def test_une_pr_de_liens_retires_ouverte_est_une_ligne_avec_son_lien():
    assert ba.lignes_liens_retires(_github([_pr(61)])) == [
        ("fusionner la PR des liens retirés : contenu: liens morts retirés (1 adresse) (#61)",
         f"{PR_URL}61")]


def test_toutes_les_pr_de_liens_retires_sont_dites():
    """F23 : deux PR ouvertes font deux lignes, aucune n'est coupée en silence."""
    lignes = ba.lignes_liens_retires(_github([_pr(61), _pr(62)]))
    assert [href for _, href in lignes] == [f"{PR_URL}61", f"{PR_URL}62"]
    assert len(ba.lignes_liens_retires(_github([_pr(n) for n in range(30)]))) == 30


def test_sans_pr_de_liens_retires_il_n_y_a_aucune_ligne():
    assert ba.lignes_liens_retires(_github([])) == []


def test_un_cache_d_avant_le_groupe_n_est_pas_illisible():
    """Ces PR sont alors rangées avec les épisodes : elles restent une tâche, sous « publication »."""
    github = _github(episodes=[{**_pr(61), "groupe": "episodes"}])
    assert ba.lignes_liens_retires(github) == []
    assert [t for t, _ in ba.lignes_publication(github, [])] == [
        "fusionner la PR #61 : contenu: liens morts retirés (1 adresse)"]


def test_une_github_illisible_ou_un_groupe_de_forme_inattendue_est_inconnu():
    assert ba.lignes_liens_retires(None) is None
    assert ba.lignes_liens_retires(_github([_pr(61)], etat="limite")) is None
    assert ba.lignes_liens_retires(_github("pas une liste")) is None
    assert ba.lignes_liens_retires(_github([3])) is None


def test_la_ligne_vient_apres_les_liens_morts_dans_le_meme_bloc():
    items = ba.a_faire(episodes={}, groups={}, recents=[], coches={}, signalements=[],
                       liens=["3 liens morts"], sorties=[],
                       liens_retires=ba.lignes_liens_retires(_github([_pr(61)])))
    assert [(i["bloc"], i["texte"]) for i in items] == [
        ("liens", "3 liens morts"),
        ("liens", "fusionner la PR des liens retirés : contenu: liens morts retirés (1 adresse) (#61)")]
    assert items[1]["href"] == f"{PR_URL}61"


def test_a_faire_depuis_porte_la_ligne_et_la_date_quand_github_est_perime():
    github = {**_github([_pr(61)]), "lu": "2026-11-27T10:00:00+00:00", "age": 72 * 3600}
    items = ba.a_faire_depuis(episodes={}, groups={}, recents=[], coches={}, audience=None,
                              github=github, contenu=None)
    assert [i["texte"] for i in items if i["texte"].startswith("fusionner la PR des liens")] == [
        ("fusionner la PR des liens retirés : contenu: liens morts retirés (1 adresse) (#61)"
         " (données du 27/11)")]
