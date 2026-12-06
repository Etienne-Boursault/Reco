"""Tests de `tools/bord_actions.py` : appliquer les clics de l'éditeur reçus du tableau de bord du site.

Décision du 2026-12-01 (tableau de bord sur le site) ; la vérification contre la liste des liens morts de la chaîne
est celle du 2026-12-02. Le git est RÉEL (un dépôt temporaire et son `origin` nu, comme pour les sorties
annoncées) : aucun test ne pousse ailleurs ni n'appelle le réseau. Seule l'ouverture de la PR (l'API de GitHub)
est remplacée, et la poussée quand on veut la voir échouer.
"""
from __future__ import annotations

import json
import subprocess
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest

import bord_actions as ba
import bord_reseaux
import branche_de_contenu as bdc
import common
import date_sortie
import review_render_page
from publication import ErreurGit, Git

SOURCE = "un-bon-moment"
MAINTENANT = datetime(2026, 12, 2, 9, 30, tzinfo=UTC)
URL_A = "https://www.primevideo.com/a"
URL_B = "https://www.deezer.com/track/1"
PR = "https://github.com/essai/depot/pull/7"


def _git(racine: Path, *args: str) -> str:
    fini = subprocess.run(["git", *args], cwd=racine, capture_output=True, text=True, encoding="utf-8", check=True)
    return (fini.stdout or "").strip()


def _chemin(id_: str) -> str:
    return f"src/content/recos/{SOURCE}/{id_}.json"


def _ecrire_reco(racine: Path, numero: str, *urls: str, **champs) -> None:
    """Le fichier se nomme `<numero>.json`, l'id de la reco est `ubm-<numero>` : le nom n'est pas l'id."""
    doc = {"id": f"ubm-{numero}", "title": f"Reco {numero}", "status": "validated",
           "links": [{"url": u, "label": "L", "kind": "streaming", "ethics": "neutral"} for u in urls], **champs}
    fichier = racine / _chemin(numero)
    fichier.parent.mkdir(parents=True, exist_ok=True)
    common.write_json_if_changed(fichier, doc)


def _sur_origin(racine: Path, branche: str, id_: str) -> dict:
    return json.loads(_git(racine, "show", f"{branche}:{_chemin(id_)}"))


def _branches(racine: Path) -> list[str]:
    sortie = _git(racine, "ls-remote", "--heads", "origin", "contenu/liens-retires-*")
    return [ligne.split("refs/heads/")[1] for ligne in sortie.splitlines()]


@pytest.fixture
def depot(tmp_path):
    """Un clone sur `main` : 0001 porte A et B, 0002 porte A, 0003 porte B ; et son `origin` nu."""
    origine, racine = tmp_path / "origine.git", tmp_path / "clone"
    _git(tmp_path, "init", "--bare", "-b", "main", str(origine))
    racine.mkdir()
    _git(racine, "init", "-b", "main")
    _git(racine, "remote", "add", "origin", str(origine))
    _git(racine, "config", "user.name", "Reco (essai)")
    _git(racine, "config", "user.email", "essai@example.test")
    _ecrire_reco(racine, "0001", URL_A, URL_B)
    _ecrire_reco(racine, "0002", URL_A)
    _ecrire_reco(racine, "0003", URL_B)
    _git(racine, "add", ".")
    _git(racine, "commit", "-m", "depart")
    _git(racine, "push", "-u", "origin", "main")
    return racine


@pytest.fixture(autouse=True)
def paris(monkeypatch):
    """Paris = UTC+1 : l'essai ne dépend pas de `tzdata` (absent sous Windows)."""
    monkeypatch.setattr(date_sortie, "ZoneInfo", lambda _nom: timezone(timedelta(hours=1)))


@pytest.fixture
def bord(tmp_path, monkeypatch):
    """Le dossier d'état, avec la liste des liens morts de la chaîne : A (reco 0001 et 0002) et B (0001, 0003)."""
    dossier = tmp_path / "bord"
    dossier.mkdir()
    monkeypatch.setenv("RECO_BORD_DIR", str(dossier))
    _liens_morts(dossier, {URL_A: ["ubm-0001", "ubm-0002"], URL_B: ["ubm-0001", "ubm-0003"]})
    return dossier


def _liens_morts(dossier: Path, morts: dict[str, list[str]]) -> None:
    (dossier / "liens.json").write_text(json.dumps({
        "date": "2026-12-02", "morts": len(morts), "nouveaux": 0, "inconnus": 0, "vivants": 10,
        "liste": [{"url": u, "reponse": "404", "recos": ids} for u, ids in morts.items()]}), encoding="utf-8")


def _clic(id_: str, type_: str, cible: str, **champs) -> dict:
    return {"id": id_, "type": type_, "cible": cible, "recu": "2026-12-02T09:00:00+00:00", "etat": None,
            "raison": None, "pr": None, "envoyee": None, **champs}


def _recues(bord: Path, *clics: dict) -> None:
    (bord / "actions-recues.json").write_text(json.dumps({"actions": list(clics)}), encoding="utf-8")


def _lues(bord: Path) -> dict[str, dict]:
    return {a["id"]: a for a in json.loads((bord / "actions-recues.json").read_text(encoding="utf-8"))["actions"]}


@pytest.fixture
def pr_ouverte(monkeypatch):
    """L'API de GitHub est remplacée : la PR « s'ouvre » à une adresse connue."""
    def ouvrir(racine, resultat, *_args):
        resultat.lien, resultat.pr_ouverte = PR, True
    monkeypatch.setattr(bdc, "_ouvrir_la_pr", ouvrir)


def _appliquer(racine: Path, **options) -> int:
    return ba.appliquer(racine, source=SOURCE, maintenant=MAINTENANT, env={}, **options)


# --- Retirer un lien ----------------------------------------------------------------------------------------
def test_un_lien_est_retire_de_sa_reco_sur_une_branche_et_la_pr_est_dite(depot, bord, pr_ouverte):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B), _clic("bbbbbbbb", "retirer-lien", URL_A))
    avant = (depot / _chemin("0001")).read_text(encoding="utf-8")

    assert _appliquer(depot) == 0

    branches = _branches(depot)
    assert len(branches) == 1 and branches[0].startswith("contenu/liens-retires-")  # une branche pour tout le passage
    reco = _sur_origin(depot, f"origin/{branches[0]}", "0001")
    assert reco["links"] == [] and sorted(reco["linksRejected"]) == sorted([URL_A, URL_B])
    for id_ in ("0002", "0003"):  # une URL citée par deux recos : retirée de chacune
        assert _sur_origin(depot, f"origin/{branches[0]}", id_)["links"] == []
    assert (_lues(bord)["aaaaaaaa"]["etat"], _lues(bord)["aaaaaaaa"]["pr"]) == ("pr-ouverte", PR)
    assert _lues(bord)["bbbbbbbb"]["etat"] == "pr-ouverte"
    # Le clone vivant n'a pas bougé, ni main.
    assert (depot / _chemin("0001")).read_text(encoding="utf-8") == avant
    assert _git(depot, "status", "--porcelain") == "" and _git(depot, "branch", "--show-current") == "main"
    assert _sur_origin(depot, "origin/main", "0001")["links"] != []


def test_une_branche_sans_pr_donne_son_lien_de_comparaison_ou_rien(depot, bord):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B))
    _appliquer(depot)
    fait = _lues(bord)["aaaaaaaa"]
    # Sans API de GitHub, l'adresse du dépôt d'essai n'est pas un https:// : aucune adresse n'est dite.
    assert fait["etat"] == "pr-ouverte" and fait["pr"] is None and "PR" in fait["raison"]


def test_une_url_absente_des_links_sur_origin_main_est_introuvable(depot, bord, pr_ouverte):
    _ecrire_reco(depot, "0001", URL_B)  # A n'est plus sur 0001 ni sur 0002 : seule la liste de la chaîne la cite
    _ecrire_reco(depot, "0002")
    _git(depot, "add", ".")
    _git(depot, "commit", "-m", "A retiré à la main")
    _git(depot, "push", "origin", "main")
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    fait = _lues(bord)["aaaaaaaa"]
    assert fait["etat"] == "refusee" and "introuvable" in fait["raison"]
    assert _branches(depot) == []


def test_une_reco_citee_illisible_dans_le_clone_laisse_le_clic_a_faire(depot, bord, pr_ouverte):
    # A est citée par 0001 et 0002 ; 0002 est abîmée dans le clone : le jugement serait faux, le clic attend.
    (depot / _chemin("0002")).write_text("{pas du json", encoding="utf-8")
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    assert _lues(bord)["aaaaaaaa"]["etat"] is None
    assert _branches(depot) == []


def test_dans_un_meme_passage_l_introuvable_reste_introuvable_a_cote_d_un_retrait(depot, bord, pr_ouverte):
    _ecrire_reco(depot, "0001", URL_B)
    _ecrire_reco(depot, "0002")
    _git(depot, "add", ".")
    _git(depot, "commit", "-m", "A retiré à la main")
    _git(depot, "push", "origin", "main")
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A), _clic("bbbbbbbb", "retirer-lien", URL_B))

    _appliquer(depot)

    assert _lues(bord)["aaaaaaaa"]["etat"] == "refusee" and _lues(bord)["bbbbbbbb"]["etat"] == "pr-ouverte"


def test_une_url_absente_de_la_liste_des_liens_morts_de_la_chaine_est_refusee(depot, bord, pr_ouverte):
    _ecrire_reco(depot, "0003", URL_B, "https://www.exemple.test/vivant")
    _git(depot, "add", ".")
    _git(depot, "commit", "-m", "un lien vivant")
    _git(depot, "push", "origin", "main")
    # Le lien est bien sur la reco, mais la chaîne ne l'a pas établi mort : la clé de /audience suffit à forger un résumé.
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", "https://www.exemple.test/vivant"))

    assert _appliquer(depot) == 0

    fait = _lues(bord)["aaaaaaaa"]
    assert fait["etat"] == "refusee" and "liens morts" in fait["raison"]
    assert _branches(depot) == []


@pytest.mark.parametrize("champ, phrase", [("customLinks", "à corriger à la main"), ("watchProviders", "lien de TMDB")])
def test_un_lien_hors_des_links_n_est_jamais_retire_et_la_raison_est_celle_du_resume(
        depot, bord, pr_ouverte, champ, phrase):
    autre = "https://www.exemple.test/hors-links"
    _ecrire_reco(depot, "0004", **{champ: [{"url": autre}]})
    _git(depot, "add", ".")
    _git(depot, "commit", "-m", "un lien hors des links")
    _git(depot, "push", "origin", "main")
    _liens_morts(bord, {URL_A: ["ubm-0001", "ubm-0002"], autre: ["ubm-0004"]})
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", autre), _clic("bbbbbbbb", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    fait = _lues(bord)["aaaaaaaa"]
    assert (fait["etat"], fait["raison"]) == ("refusee", phrase)
    assert _lues(bord)["bbbbbbbb"]["etat"] == "pr-ouverte"  # l'autre clic du passage part
    assert _sur_origin(depot, f"origin/{_branches(depot)[0]}", "0004")[champ] == [{"url": autre}]


def test_sans_liste_des_liens_morts_lisible_rien_n_est_decide(depot, bord, pr_ouverte):
    (bord / "liens.json").write_text("{pas du json", encoding="utf-8")  # inconnu : ni « absent » ni « refusé »
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 1

    assert _lues(bord)["aaaaaaaa"]["etat"] is None and _branches(depot) == []


def test_une_reco_modifiee_dans_le_clone_est_remise_au_passage_suivant_sans_rien_perdre(depot, bord, pr_ouverte):
    _ecrire_reco(depot, "0002", URL_A, note="travail de l'éditeur, pas encore commité")
    modifiee = (depot / _chemin("0002")).read_text(encoding="utf-8")
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A), _clic("bbbbbbbb", "retirer-lien", URL_B))

    assert _appliquer(depot) == 0

    assert _lues(bord)["aaaaaaaa"]["etat"] is None  # remise : une de ses recos est en cours de modification
    assert (depot / _chemin("0002")).read_text(encoding="utf-8") == modifiee  # rien d'écrit dans le clone
    # L'autre clic ne touche pas la reco modifiée : il passe.
    assert _lues(bord)["bbbbbbbb"]["etat"] == "pr-ouverte"
    assert _sur_origin(depot, f"origin/{_branches(depot)[0]}", "0002")["links"] != []

    _git(depot, "checkout", "--", _chemin("0002"))  # l'éditeur a fini : le clone est propre
    assert _appliquer(depot) == 0
    assert _lues(bord)["aaaaaaaa"]["etat"] == "pr-ouverte" and len(_branches(depot)) == 2


def test_une_poussee_ratee_ne_perd_rien_l_action_reste_a_faire(depot, bord, pr_ouverte, monkeypatch):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    def refuse(self, branche):
        raise ErreurGit("git push → 1 : refusé")

    with monkeypatch.context() as ratee:
        ratee.setattr(Git, "pousser", refuse)  # le vrai `publier_branche` crée sa copie jetable, puis échoue
        assert _appliquer(depot) == 1
    assert _lues(bord)["aaaaaaaa"]["etat"] is None and _branches(depot) == []
    assert _git(depot, "worktree", "list").count("\n") == 0  # aucune copie jetable ne reste

    assert _appliquer(depot) == 0  # le passage suivant reprend
    assert _lues(bord)["aaaaaaaa"]["etat"] == "pr-ouverte"


def _changer_sur_origin_seulement(racine: Path, changer) -> None:
    """`changer(racine)` est poussé sur `origin/main`, puis le clone revient en arrière : il ne le voit pas."""
    changer(racine)
    _git(racine, "add", "-A")
    _git(racine, "commit", "-m", "changé ailleurs")
    _git(racine, "push", "origin", "main")
    _git(racine, "reset", "--hard", "HEAD~1")


def test_une_reco_citee_supprimee_sur_main_est_sautee_et_le_lien_retire_des_autres(depot, bord, pr_ouverte):
    _changer_sur_origin_seulement(depot, lambda r: (r / _chemin("0002")).unlink())
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    (branche,) = _branches(depot)
    assert [lien["url"] for lien in _sur_origin(depot, f"origin/{branche}", "0001")["links"]] == [URL_B]
    assert _lues(bord)["aaaaaaaa"]["etat"] == "pr-ouverte"


def test_une_reco_citee_qui_n_a_plus_le_lien_sur_main_n_est_pas_reecrite(depot, bord, pr_ouverte):
    _changer_sur_origin_seulement(depot, lambda r: _ecrire_reco(r, "0002"))
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    (branche,) = _branches(depot)
    assert _sur_origin(depot, f"origin/{branche}", "0002") == _sur_origin(depot, "origin/main", "0002")
    assert _lues(bord)["aaaaaaaa"]["etat"] == "pr-ouverte"


def test_un_fichier_des_clics_abime_pendant_le_passage_n_est_pas_ecrase_et_le_code_le_dit(depot, bord, pr_ouverte):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    def publier_puis_abimer(*args, **kwargs):
        resultat = bdc.publier_branche(*args, **kwargs)
        (bord / "actions-recues.json").write_text("{abîmé", encoding="utf-8")
        return resultat

    assert _appliquer(depot, publier=publier_puis_abimer) == 1
    assert (bord / "actions-recues.json").read_text(encoding="utf-8") == "{abîmé"


# --- Les autres actions --------------------------------------------------------------------------------------
def test_une_action_de_type_inconnu_est_refusee(depot, bord):
    _recues(bord, _clic("aaaaaaaa", "tout-supprimer", "x"))
    assert _appliquer(depot) == 0
    assert _lues(bord)["aaaaaaaa"]["etat"] == "refusee" and "inconnue" in _lues(bord)["aaaaaaaa"]["raison"]


def test_youtube_fait_coche_la_case_du_commentaire(depot, bord, monkeypatch):
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda _source: {"published": ["guid-1"]})
    _recues(bord, _clic("aaaaaaaa", "youtube-fait", "guid-1"))

    assert _appliquer(depot) == 0

    assert _lues(bord)["aaaaaaaa"]["etat"] == "appliquee"
    assert bord_reseaux.lire() == {"guid-1": {"youtube": MAINTENANT.isoformat(timespec="seconds")}}


def test_youtube_fait_sur_un_episode_hors_des_derniers_publies_est_refuse(depot, bord, monkeypatch):
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda _source: {"published": ["guid-1"]})
    _recues(bord, _clic("aaaaaaaa", "youtube-fait", "guid-2"))

    _appliquer(depot)

    assert _lues(bord)["aaaaaaaa"]["etat"] == "refusee" and bord_reseaux.lire() == {}


def test_youtube_fait_avec_un_etat_de_la_chaine_illisible_reste_a_faire_et_le_code_le_dit(depot, bord, monkeypatch):
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda _source: None)  # illisible : « inconnu » (F22)
    _recues(bord, _clic("aaaaaaaa", "youtube-fait", "guid-1"))

    assert _appliquer(depot) == 1

    assert _lues(bord)["aaaaaaaa"]["etat"] is None and bord_reseaux.lire() == {}


def test_youtube_fait_avec_un_fichier_de_cases_illisible_reste_a_faire_et_le_code_le_dit(depot, bord, monkeypatch):
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda _source: {"published": ["guid-1"]})
    (bord / "reseaux.json").write_text("{abîmé", encoding="utf-8")
    _recues(bord, _clic("aaaaaaaa", "youtube-fait", "guid-1"))

    assert _appliquer(depot) == 1

    assert _lues(bord)["aaaaaaaa"]["etat"] is None


def test_une_adresse_dont_aucune_reco_citee_n_est_trouvee_est_refusee(depot, bord, pr_ouverte):
    _liens_morts(bord, {URL_A: ["ubm-9999"]})  # l'id n'est celui d'aucune reco : ni retirable, ni raison à dire
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_A))

    assert _appliquer(depot) == 0

    fait = _lues(bord)["aaaaaaaa"]
    assert fait["etat"] == "refusee" and "introuvable" in fait["raison"] and _branches(depot) == []


# --- La même action reçue deux fois --------------------------------------------------------------------------
def test_une_action_deja_decidee_et_pas_encore_dite_n_est_pas_rejouee(depot, bord, pr_ouverte):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B, etat="pr-ouverte", pr=PR))

    assert _appliquer(depot) == 3  # rien à faire

    assert _branches(depot) == [] and _lues(bord)["aaaaaaaa"]["pr"] == PR


def test_un_clic_deja_dit_au_site_et_sans_issue_n_est_pas_applique(depot, bord, pr_ouverte):
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B, envoyee="2026-12-02T09:10:00+00:00"))
    assert _appliquer(depot) == 3 and _branches(depot) == []


def test_une_action_rendue_par_le_site_se_verifie_sur_l_etat_reel(depot, bord, pr_ouverte, monkeypatch):
    monkeypatch.setattr(review_render_page, "_pipeline_state", lambda _source: {"published": ["guid-1"]})
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B), _clic("bbbbbbbb", "youtube-fait", "guid-1"))
    _appliquer(depot)
    coche = bord_reseaux.lire()
    # La PR est fusionnée, le site (liste encore périmée) rend les mêmes clics : ils reviennent en attente.
    _git(depot, "fetch", "origin")
    branche = f"origin/{_branches(depot)[0]}"
    _git(depot, "merge", "--ff-only", branche)
    _git(depot, "push", "origin", "main")
    _recues(bord, _clic("aaaaaaaa", "retirer-lien", URL_B), _clic("bbbbbbbb", "youtube-fait", "guid-1"))

    assert ba.appliquer(depot, source=SOURCE, maintenant=MAINTENANT + timedelta(hours=1), env={}) == 0

    lues = _lues(bord)
    assert lues["aaaaaaaa"]["etat"] == "refusee" and "introuvable" in lues["aaaaaaaa"]["raison"]
    assert len(_branches(depot)) == 1  # aucune seconde branche
    assert lues["bbbbbbbb"]["etat"] == "appliquee" and bord_reseaux.lire() == coche  # la date de la case ne bouge pas


# --- Les entrées et leur fichier -----------------------------------------------------------------------------
def test_sans_action_a_faire_le_code_est_3(depot, bord):
    assert _appliquer(depot) == 3  # pas de fichier
    _recues(bord)
    assert _appliquer(depot) == 3


def test_un_fichier_de_clics_illisible_n_est_pas_touche(depot, bord):
    (bord / "actions-recues.json").write_text("{abîmé", encoding="utf-8")
    assert _appliquer(depot) == 1
    assert (bord / "actions-recues.json").read_text(encoding="utf-8") == "{abîmé"


# --- La fonction commune de retrait --------------------------------------------------------------------------
def test_retirer_lien_rend_une_reco_neuve_ou_rien():
    from review_routes_reco import retirer_lien
    reco = {"id": "0001", "links": [{"url": URL_A}, {"url": URL_B}], "linksRejected": [URL_A]}

    neuve = retirer_lien(reco, URL_A)

    assert neuve["links"] == [{"url": URL_B}] and neuve["linksRejected"] == [URL_A]  # pas de doublon
    assert reco["links"] == [{"url": URL_A}, {"url": URL_B}]  # l'entrée n'est pas modifiée
    assert retirer_lien(reco, "https://absent.example/x") is None
    assert retirer_lien({"id": "x"}, URL_A) is None
