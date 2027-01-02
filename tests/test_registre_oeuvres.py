"""Registre des identifiants d'œuvre (PR-ID, `02` § 7) : dérivation, R-ID-1 à R-ID-8, F8."""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

import domain.registre_oeuvres as registre
from domain.registre_oeuvres import (
    FUSIONNE,
    SUPPRIME,
    VIVANT,
    ClonePartiel,
    Entree,
    Registre,
    actif,
    cle,
    deriver,
    fusionner_fiche,
    resolveur,
    revivre,
    supprimer_fiche,
)
from domain.services.identity import canonical_key, generate_item_id

SOURCE = "s"
TOOLS = Path(__file__).resolve().parent.parent / "tools"


class Depot:
    """Un dépôt Git jetable, avec `src/content/items/<source>/` et sa table de redirections."""

    def __init__(self, racine: Path) -> None:
        self.racine = racine
        self.items = racine / "src" / "content" / "items" / SOURCE
        self.mentions = racine / "src" / "content" / "mentions" / SOURCE
        self.items.mkdir(parents=True)
        self.mentions.mkdir(parents=True)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.email", "t@t")
        self.git("config", "user.name", "t")
        self.git("config", "core.autocrlf", "false")

    def git(self, *args: str) -> str:
        return subprocess.run(["git", "-C", str(self.racine), *args], check=True,
                              capture_output=True, text=True).stdout

    def fiche(self, identifiant: str, titre: str, createur: str | None = None, **autres) -> Path:
        chemin = self.items / f"{identifiant}.json"
        chemin.write_text(json.dumps({"id": identifiant, "title": titre, "creator": createur,
                                      "types": ["film"], **autres}), encoding="utf-8")
        return chemin

    def mention(self, identifiant: str, item_id: str) -> Path:
        chemin = self.mentions / f"{identifiant}.json"
        chemin.write_text(json.dumps({"id": identifiant, "itemId": item_id}), encoding="utf-8")
        return chemin

    def rediriger(self, de: str, vers: str) -> None:
        fichier = self.racine / "src" / "content" / "redirections-oeuvres.json"
        table = json.loads(fichier.read_text(encoding="utf-8")) if fichier.exists() else {}
        table[f"/{SOURCE}/oeuvre/{de}"] = f"/{SOURCE}/oeuvre/{vers}"
        fichier.write_text(json.dumps(table), encoding="utf-8")

    def commit(self, message: str = "c") -> None:
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message)


@pytest.fixture
def depot(tmp_path: Path) -> Depot:
    return Depot(tmp_path / "depot")


def _f8(depot: Depot) -> Depot:
    """F8 : X garde, Y fusionnée dans X, Z supprimée ; leurs clés restent connues."""
    depot.fiche("aaaa0001", "Le Garde", "Auteur")
    depot.fiche("aaaa0002", "La Fusionnée", "Autre")
    z = generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset())
    depot.fiche(z, "La Supprimée", "Tiers")
    depot.commit("trois fiches")
    (depot.items / "aaaa0002.json").unlink()
    depot.rediriger("aaaa0002", "aaaa0001")
    (depot.items / f"{z}.json").unlink()
    depot.commit("fusion et suppression")
    return depot


# --- Dérivation --------------------------------------------------------------------------

def test_deriver_classe_vivants_fusionnes_et_supprimes(depot):
    _f8(depot)
    r = deriver(depot.racine, SOURCE)
    z = generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset())
    assert r.comptes() == {"vivants": 1, "fusionnes": 1, "supprimes": 1, "retires": 2}
    assert r.ids["aaaa0002"].etat == FUSIONNE and r.ids["aaaa0002"].vers == "aaaa0001"
    assert r.ids[z].etat == SUPPRIME and r.ids[z].cles == [cle("La Supprimée", "Tiers")]


def test_deriver_compte_un_identifiant_renomme_comme_retire(depot):
    # Le 26/07, 229 fiches ont changé d'identifiant : Git y voit des renommages,
    # mais l'ancien identifiant a été émis et ne doit jamais revenir (R-ID-1).
    depot.fiche("bbbb0001", "Même contenu", "Auteur", aliases=["a", "b", "c"])
    depot.commit()
    depot.git("mv", "src/content/items/s/bbbb0001.json", "src/content/items/s/bbbb0002.json")
    depot.commit("renommage")
    r = deriver(depot.racine, SOURCE)
    assert r.ids["bbbb0001"].etat == SUPPRIME
    assert r.ids["bbbb0002"].etat == VIVANT


def test_r_id_4_une_correction_de_titre_garde_l_ancienne_cle(depot):
    depot.fiche("cccc0001", "Titre fautif", "Auteur")
    depot.commit()
    depot.fiche("cccc0001", "Titre juste", "Auteur", aliases=["Alias"])
    depot.commit("correction")
    cles = deriver(depot.racine, SOURCE).ids["cccc0001"].cles
    assert cles[0] == cle("Titre juste", "Auteur")
    assert {cle("Titre fautif", "Auteur"), cle("Alias", "Auteur"), cle("Alias", None)} <= set(cles)


def test_deriver_une_fiche_supprimee_puis_recreee_est_vivante(depot):
    depot.fiche("dddd0001", "Revenante")
    depot.commit()
    (depot.items / "dddd0001.json").unlink()
    depot.commit("suppression")
    depot.fiche("dddd0001", "Revenante")
    depot.commit("retour")
    assert deriver(depot.racine, SOURCE).ids["dddd0001"].etat == VIVANT


def test_deriver_signale_une_redirection_qui_part_d_une_fiche_vivante(depot):
    depot.fiche("eeee0001", "Vivante")
    depot.fiche("eeee0002", "Cible")
    depot.rediriger("eeee0001", "eeee0002")
    depot.commit()
    assert deriver(depot.racine, SOURCE).sources_vivantes == ["eeee0001"]


def test_deriver_refuse_un_clone_superficiel(depot, tmp_path):
    depot.fiche("ffff0001", "Une")
    depot.commit("1")
    depot.fiche("ffff0002", "Deux")
    depot.commit("2")
    clone = tmp_path / "clone"
    subprocess.run(["git", "clone", "-q", "--depth", "1", f"file://{depot.racine.as_posix()}", str(clone)], check=True)
    with pytest.raises(ClonePartiel):
        deriver(clone, SOURCE)


# --- R-ID-1 à R-ID-3, F8 --------------------------------------------------------------------

def test_r_id_1_un_identifiant_retire_n_est_jamais_redonne(depot):
    _f8(depot)
    r = deriver(depot.racine, SOURCE)
    z = generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset())
    # Le générateur seul, qui ne connaît que les fiches vivantes, rendrait Z.
    assert generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset(["aaaa0001"])) == z
    neuf = r.emettre("La Supprimée", "Tiers")
    assert neuf != z and neuf not in {"aaaa0001", "aaaa0002"}
    assert r.emettre("La Supprimée", "Tiers", autres=[f"{z}-1"]) not in {z, f"{z}-1", neuf}


def test_f8_et_r_id_2_rattachement_avant_emission(depot):
    _f8(depot)
    r = deriver(depot.racine, SOURCE)
    z = generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset())
    types = {"aaaa0001": ["film"]}
    assert r.rattacher("Le Garde", "Auteur", ["film"], types).id == "aaaa0001"
    # Fiche vivante, mais aucun type commun : pas de rattachement.
    assert r.rattacher("Le Garde", "Auteur", ["livre"], types).action == "emettre"
    fusion = r.rattacher("La Fusionnée", "Autre", ["film"], types)
    assert (fusion.action, fusion.id, fusion.depuis) == ("rattacher-fusionnee", "aaaa0001", "aaaa0002")
    supprimee = r.rattacher("La Supprimée", "Tiers", ["film"], types)
    assert (supprimee.action, supprimee.depuis) == ("emettre-signale", z)


def test_r_id_2_une_chaine_de_fusions_mene_a_la_fiche_gardee():
    r = Registre(SOURCE, {
        "a": Entree(FUSIONNE, [cle("T", None)], vers="b"),
        "b": Entree(FUSIONNE, vers="c"),
        "c": Entree(VIVANT),
    })
    assert r.rattacher("T", None, [], {}).id == "c"


def test_r_id_3_une_cle_ambigue_est_signalee_sans_trancher_par_l_ordre():
    r = Registre(SOURCE, {"b": Entree(VIVANT, [cle("Vice", None)]), "a": Entree(VIVANT, [cle("Vice", None)])})
    resultat = r.rattacher("Vice", None, ["film"], {"a": ["film"], "b": ["film"]})
    assert (resultat.action, resultat.candidats) == ("ambigu", ["a", "b"])


def test_le_registre_s_ecrit_dans_la_forme_de_la_documentation(depot):
    _f8(depot)
    sortie = deriver(depot.racine, SOURCE).en_json()
    assert sortie["schemaVersion"] == 1 and sortie["source"] == SOURCE
    fusionnee = sortie["ids"]["aaaa0002"]
    assert fusionnee.pop("le")
    assert fusionnee == {"etat": FUSIONNE, "vers": "aaaa0001", "cles": [["la fusionnee", "autre"]]}


# --- Le résolveur de la chaîne --------------------------------------------------------------

def _existant(*fiches: tuple[str, str, str | None, tuple[str, ...]]) -> dict:
    return {i: (canonical_key(t, c), types) for i, t, c, types in fiches}


def test_resolveur_inactif_garde_la_politique_d_avant():
    existant = _existant(("aaaa0001", "Le Garde", "Auteur", ("film",)))
    resoudre, reutilises = resolveur(existant, environ={})
    assert resoudre(canonical_key("Le Garde", "Auteur"), "Auteur", ("film",)) == "aaaa0001"
    neuf = resoudre(canonical_key("Autre", None), None, ("film",))
    assert neuf == generate_item_id(canonical_key("Autre", None), frozenset(existant))
    assert reutilises == {"aaaa0001"}


def test_resolveur_actif_suit_le_registre_et_signale(depot):
    _f8(depot)
    depot.fiche("aaaa0009", "Pas encore commitée")
    existant = _existant(("aaaa0001", "Le Garde", "Auteur", ("film",)),
                         ("aaaa0009", "Pas encore commitée", None, ("film",)))
    signalements: list[str] = []
    resoudre, reutilises = resolveur(existant, depot=depot.racine, source=SOURCE,
                                     signaler=signalements.append, environ={registre.VARIABLE: "1"})
    z = generate_item_id(canonical_key("La Supprimée", "Tiers"), frozenset())
    assert resoudre(canonical_key("La Fusionnée", "Autre"), "Autre", ("film",)) == "aaaa0001"
    assert resoudre(canonical_key("Pas encore commitée", None), None, ("film",)) == "aaaa0009"
    neuf = resoudre(canonical_key("La Supprimée", "Tiers"), "Tiers", ("film",))
    assert neuf != z
    assert resoudre(canonical_key("La Supprimée", "Tiers"), "Tiers", ("film",)) == neuf
    assert reutilises == {"aaaa0001", "aaaa0009"}
    assert len(signalements) == 2 and "aaaa0002" in signalements[0] and z in signalements[1]


def test_resolveur_actif_voit_une_fusion_et_une_suppression_pas_encore_commitees(depot):
    # PR-01b : fusionnée ou supprimée sur le disque, une fiche ne se rattache plus,
    # même si HEAD la donne encore vivante.
    depot.fiche("aaaa0001", "Le Garde", "Auteur")
    depot.fiche("aaaa0002", "La Perdante", "Autre")
    depot.fiche("aaaa0003", "L'Effacée", "Tiers")
    depot.commit()
    (depot.items / "aaaa0002.json").unlink()
    depot.rediriger("aaaa0002", "aaaa0001")
    (depot.items / "aaaa0003.json").unlink()
    signalements: list[str] = []
    resoudre, _ = resolveur(_existant(("aaaa0001", "Le Garde", "Auteur", ("film",))), depot=depot.racine,
                            source=SOURCE, signaler=signalements.append, environ={registre.VARIABLE: "1"})
    assert resoudre(canonical_key("La Perdante", "Autre"), "Autre", ("film",)) == "aaaa0001"
    neuf = resoudre(canonical_key("L'Effacée", "Tiers"), "Tiers", ("film",))
    assert neuf not in {"aaaa0001", "aaaa0002", "aaaa0003"}
    assert len(signalements) == 2 and "aaaa0002" in signalements[0] and "aaaa0003" in signalements[1]


def test_resolveur_actif_refuse_une_cle_ambigue(depot):
    depot.fiche("aaaa0001", "Vice")
    depot.fiche("aaaa0002", "Vice")
    depot.commit()
    existant = _existant(("aaaa0001", "Vice", None, ("film",)), ("aaaa0002", "Vice", None, ("film",)))
    resoudre, _ = resolveur(existant, depot=depot.racine, source=SOURCE, environ={registre.VARIABLE: "1"})
    with pytest.raises(ValueError, match="la relecture choisit"):
        resoudre(canonical_key("Vice", None), None, ("film",))


def test_resolveur_actif_exige_le_depot():
    with pytest.raises(ValueError, match="dépôt"):
        resolveur({}, environ={registre.VARIABLE: "1"})


def test_la_commande_affiche_les_comptes_et_refuse_un_clone_superficiel(depot, tmp_path, capsys):
    _f8(depot)
    assert registre.main(["--source", SOURCE, "--depot", str(depot.racine)]) == 0
    assert "1 vivants, 1 fusionnés, 1 supprimés (2 retirés)" in capsys.readouterr().out
    assert registre.main(["--source", SOURCE, "--depot", str(depot.racine), "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["ids"]["aaaa0001"]["etat"] == VIVANT
    clone = tmp_path / "clone"
    subprocess.run(["git", "clone", "-q", "--depth", "1", f"file://{depot.racine.as_posix()}", str(clone)], check=True)
    assert registre.main(["--source", SOURCE, "--depot", str(clone)]) == 2


def test_r_id_2_une_fusion_menant_a_une_fiche_disparue_ou_d_un_autre_type_emet_et_signale():
    r = Registre(SOURCE, {
        "a": Entree(FUSIONNE, [cle("Dune", None)], vers="b"),
        "b": Entree(SUPPRIME),
        "c": Entree(FUSIONNE, [cle("Solaris", None)], vers="d"),
        "d": Entree(VIVANT),
    })
    disparue = r.rattacher("Dune", None, ["livre"], {})
    assert (disparue.action, disparue.depuis) == ("emettre-signale", "a")
    autre_type = r.rattacher("Solaris", None, ["livre"], {"d": ["film"]})
    assert (autre_type.action, autre_type.depuis) == ("emettre-signale", "c")
    assert r.rattacher("Solaris", None, ["film"], {"d": ["film"]}).id == "d"


def test_regle_c_des_alias_qui_ne_sont_pas_une_liste_de_textes_ne_donnent_aucune_cle():
    assert registre.cles_de_fiche({"title": "Dune", "aliases": "Dune"}) == [cle("Dune", None)]
    assert registre.cles_de_fiche({"title": "Dune", "aliases": ["D", 3, None]}) == [
        cle("Dune", None), cle("D", None)]


def test_r_id_1_une_fiche_vue_seulement_dans_une_branche_fusionnee_est_retiree(depot):
    depot.fiche("aaaa0001", "Socle")
    depot.commit("socle")
    depot.git("checkout", "-q", "-b", "cote")
    depot.fiche("aaaa0002", "Éphémère")
    depot.commit("ajout sur la branche")
    (depot.items / "aaaa0002.json").unlink()
    depot.commit("retrait sur la branche")
    depot.git("checkout", "-q", "main")
    depot.git("merge", "-q", "--no-ff", "-m", "fusion", "cote")
    r = deriver(depot.racine, SOURCE)
    assert r.ids["aaaa0002"].etat == SUPPRIME and r.ids["aaaa0002"].cles == [cle("Éphémère", None)]


def test_le_registre_date_chaque_retrait(depot):
    _f8(depot)
    jour = depot.git("log", "-1", "--format=%cs").strip()
    sortie = deriver(depot.racine, SOURCE).en_json()["ids"]
    assert sortie["aaaa0002"]["le"] == jour and "le" not in sortie["aaaa0001"]


def test_une_emission_evite_les_identifiants_pris_ailleurs(depot):
    _f8(depot)
    attendu = generate_item_id(canonical_key("Neuve", None), frozenset())
    resoudre, _ = resolveur({}, depot=depot.racine, source=SOURCE, pris_ailleurs=[attendu],
                            environ={registre.VARIABLE: "1"})
    assert resoudre(canonical_key("Neuve", None), None, ("film",)) not in {attendu, ""}


def test_deux_fiches_fusionnees_vers_deux_gardees_sont_ambigues():
    r = Registre(SOURCE, {
        "a": Entree(FUSIONNE, [cle("T", None)], vers="c"),
        "b": Entree(FUSIONNE, [cle("T", None)], vers="d"),
        "c": Entree(VIVANT), "d": Entree(VIVANT),
    })
    resultat = r.rattacher("T", None, [], {})
    assert (resultat.action, resultat.candidats) == ("ambigu", ["c", "d"])


def test_deriver_tolere_une_fiche_illisible_et_un_fichier_annexe(depot):
    (depot.items / "aaaa0001.json").write_text("{pas du json", encoding="utf-8")
    (depot.items / "LISEZMOI.txt").write_text("annexe", encoding="utf-8")
    depot.fiche("aaaa0002", "Lisible")
    depot.commit()
    r = deriver(depot.racine, SOURCE)
    assert r.ids["aaaa0001"] == Entree(VIVANT, []) and "LISEZMOI" not in "".join(r.ids)


def test_deriver_rapporte_une_erreur_git(depot):
    depot.fiche("aaaa0001", "Une")
    depot.commit()
    with pytest.raises(RuntimeError, match="git"):
        deriver(depot.racine, SOURCE, "inconnu")
    # Un objet absent (table de redirections inexistante) se lit comme vide.
    assert deriver(depot.racine, SOURCE).sources_vivantes == []


def test_une_mention_illisible_ne_bloque_pas_la_suppression(depot):
    chemin = depot.fiche("aaaa0001", "Une")
    (depot.mentions / "m-x.json").write_text("{illisible", encoding="utf-8")
    assert supprimer_fiche(chemin) is True


def test_actif_ne_vaut_que_pour_1():
    assert actif({registre.VARIABLE: "1"}) and not actif({registre.VARIABLE: "0"}) and not actif({})


# --- R-ID-5 à R-ID-7 : fusion, scission, suppression ---------------------------------------

def test_r_id_5_une_fusion_refuse_tant_qu_une_mention_cite_la_perdante(depot):
    perdante = depot.fiche("aaaa0002", "Perdante")
    depot.fiche("aaaa0001", "Gardée")
    mention = depot.mention("m-1", "aaaa0002")
    with pytest.raises(ValueError, match="R-ID-5"):
        fusionner_fiche(perdante, "aaaa0001")
    assert perdante.exists()
    mention.write_text(json.dumps({"id": "m-1", "itemId": "aaaa0001"}), encoding="utf-8")
    fusionner_fiche(perdante, "aaaa0001")
    assert not perdante.exists()
    table = json.loads((depot.racine / "src" / "content" / "redirections-oeuvres.json").read_text(encoding="utf-8"))
    assert table == {f"/{SOURCE}/oeuvre/aaaa0002": f"/{SOURCE}/oeuvre/aaaa0001"}


def test_r_id_6_une_fiche_qui_revit_perd_sa_redirection(depot):
    depot.rediriger("aaaa0002", "aaaa0001")
    dossier = depot.racine / "src" / "content" / "items"
    assert revivre(dossier, SOURCE, "aaaa0002") is True
    assert revivre(dossier, SOURCE, "aaaa0002") is False
    assert json.loads((depot.racine / "src" / "content" / "redirections-oeuvres.json").read_text(encoding="utf-8")) == {}


def test_r_id_7_une_suppression_sans_fusion(depot):
    chemin = depot.fiche("aaaa0003", "Seule")
    depot.mention("m-3", "aaaa0003")
    with pytest.raises(ValueError):
        supprimer_fiche(chemin)
    (depot.mentions / "m-3.json").unlink()
    assert supprimer_fiche(chemin) is True and not chemin.exists()
    assert supprimer_fiche(chemin) is False
    assert not (depot.racine / "src" / "content" / "redirections-oeuvres.json").exists()


# --- R-ID-8 : un seul module ------------------------------------------------------------------

#: Fichiers de `tools/` qui suppriment des fichiers, et pourquoi ce ne sont jamais des fiches d'œuvre ; un nouveau fichier qui supprime est classé ici, ou passe par le registre.
SUPPRESSIONS_HORS_FICHES = {
    "backfill_extraction_history.py": "fichier temporaire d'écriture atomique",
    "common.py": "fichier temporaire d'écriture atomique", "carrousel_episode.py": "les pages d'un rendu précédent du carrousel",
    "construire_table_pays.py": "fichier temporaire",
    "enrich_audit/flag_writer.py": "drapeaux d'audit",
    "extract_from_acast_backups.py": "transcriptions",
    "match_audit/cli_runner.py": "fichiers annexes de l'audit de rapprochement",
    "match_audit/sidecar.py": "fichiers annexes de l'audit de rapprochement",
    "publication.py": "copies locales déjà poussées, que la fusion de la PR ramène",
    "reco_dedup_merge.py": "recos en double, et son dossier de travail",
    "reconcilier_identifiants.py": "le blocage BLOQUE-IDENTIFIANTS du dossier du publieur, plus aucun conflit (BL-1)",
    "repository/mention_repo.py": "mentions",
    "review_lock.py": "fichiers de PID", "review_routes.py": "fichiers temporaires", "qobuz_obscura.py": "le dossier temporaire d'Obscura",
    "review_routes_reco.py": "recos", "nouvelle_reco.py": "fichier temporaire d'une carte neuve",
    "review_undo.py": "historique d'annulation", "rappel_dimanche.py": "le texte du rappel du dimanche (BV-4b-2, T3)",
    "transcribe.py": "audio téléchargé, règle commune de la chaîne et de l'étape voix (PR-VOIX C1)",
    "domain/registre_oeuvres.py": "le registre lui-même",
}
_SUPPRESSION = re.compile(r"\.unlink\(|\bos\.(remove|unlink)\(|\brmtree\(")


def _sources_python() -> list[tuple[str, str]]:
    return [(p.relative_to(TOOLS).as_posix(), p.read_text(encoding="utf-8"))
            for p in sorted(TOOLS.rglob("*.py")) if "cache" not in p.relative_to(TOOLS).parts[:1]]


def test_r_id_8_generate_item_id_n_est_appele_que_par_le_registre():
    appel = re.compile(r"\bgenerate_item_id\(")
    autorises = {"domain/services/identity.py", "domain/registre_oeuvres.py"}
    fautifs = [nom for nom, texte in _sources_python()
               if nom not in autorises and any(appel.search(l) and not l.lstrip().startswith(("#", "def "))
                                               for l in texte.splitlines())]
    assert fautifs == []


def test_r_id_8_aucune_fiche_n_est_supprimee_hors_du_registre():
    fautifs = sorted(nom for nom, texte in _sources_python()
                     if _SUPPRESSION.search(texte) and nom not in SUPPRESSIONS_HORS_FICHES)
    assert fautifs == []
    for nom in ("fusion_items_doublons.py", "fusionner_doublons_cures.py", "repository/item_repo.py"):  # la fusion passe par le registre
        assert not _SUPPRESSION.search((TOOLS / nom).read_text(encoding="utf-8")), nom


#: Les appels JS et TS qui suppriment un fichier, par fichier : ce qu'ils suppriment (jamais une fiche), et la forme exacte de l'appel admis ; tout autre est refusé.
SUPPRESSIONS_JS_HORS_FICHES = {
    "scripts/lot-valeurs.ts": ("la copie du fichier de décisions, dans --sortie", r"rmSync\(copie, \{ force: true \}\)"),
    "scripts/lot-redirection.ts": ("la copie du fichier de décisions, dans --sortie ; la fiche passe par fusionner_fiche.py", r"rmSync\(copie, \{ force: true \}\)"),
    "src/server/retention.mjs": ("les purges de rétention (mentions légales)", r"rmSync\(join\(dossier, nom\)\)"),
    "scripts/construire-publication.ts": ("les provisoires de --sortie, après une écriture qui échoue (PR-03c, 16/11 : jamais dans le corpus)", r"rmSync\(provisoire\(nom\)"),
    "src/server/catalogue/donneesSite.ts": ("le provisoire du témoin ou de la copie du site, PR-04b-1", r"rm\(provisoire, \{ force: true \}\)"),
    "src/lib/og/renderer.ts": ("le provisoire d'une carte du cache qui ne s'écrit pas, PR06-D42", r"rm\(provisoire, \{ force: true \}\)"),
    "src/publieur/dossier.ts": ("le provisoire de l'écriture atomique sous publication/, recopie de celle du site, PR07v-D69 ; un fichier de blocage que lever retire, PR-07v-4a ; les fichiers du conflit et des défauts sous imports/, PR07b-D40", r"rmSync\(provisoire, \{ force: true \}\)|rmSync\(join\(d, nom\)\)|rmSync\(chemin, \{ force: true \}\)"),
    "src/publieur/ecoute.ts": ("la socket Unix de l'écoute restée d'un arrêt brutal, que personne n'écoute, jamais un autre fichier (SOC-4, PR-ATELIER D2a)", r"rmSync\(socket, \{ force: true \}\)"),
    "src/publieur/preparer.ts": ("le provisoire d'une préparation, sous publication/preparations/, PR07v-D110", r"rmSync\(provisoire, \{ recursive: true, force: true \}\)"),
    "scripts/amorcer.ts": ("<contenu>/.amorcage/ sans PRET (AM-7), copie du commit jamais publiée, et le dossier temporaire du registre, hors du corpus (PR-IMPORT A6b)", r"rmSync\((?:provisoire|dossier), \{ recursive: true, force: true \}\)"),
    "scripts/rendre-catalogue.ts": ("le dossier de données temporaire du rendu, hors du dépôt (PR-SANS-DONNEES, tranche 4)", r"rmSync\(donnees, \{ recursive: true, force: true \}\)"),
    "scripts/rendu-aspiration.ts": ("le rendu précédent, reconnu à sa marque, et le rendu en cours après un échec : des pages, jamais une fiche (PR-SANS-DONNEES, tranche 4)", r"rmSync\((?:sortie|provisoire), \{ recursive: true, force: true \}\)"),
    "scripts/amorcer-ecriture.ts": ("<contenu>/.amorcage/ après un refus de l'étape 4 ou 5 ou vidé par l'étape 8 (A6c-2b), le <tmp> de la copie du commit, le dossier d'échange du verrou, hors du corpus (PR-IMPORT A6c-1), et les provisoires `.nom.pid.hex` d'un processus tué sous --publication et --vignettes (T1-1)", r"rmSync\((?:(?:provisoire|tmp|dossier), \{ recursive: true, force: true \}|p, \{ force: true \})\)"),
    "scripts/controle-donnees.mjs": ("le dossier temporaire du contrôle (fixtures croisées et rapports), hors du dépôt (tranche 6b)", r"rmSync\(dossier, \{ recursive: true, force: true \}\)"),
}
_SUPPRESSION_JS = re.compile(r"\b(?:rmSync|unlinkSync|rmdirSync|rm|unlink|rmdir)\([^)]*\)*")  # jusqu'aux parenthèses fermantes : `rmSync(join(a, b))` entier


def _suppressions_js(racine: Path) -> list[str]:
    """Chaque appel de suppression des scripts et du site qui n'est pas l'appel admis de son fichier."""
    fautifs = []
    for d in ("scripts", "src"):
        for p in sorted((racine / d).rglob("*")):
            if p.suffix not in {".ts", ".mts", ".js", ".mjs", ".cjs"} or "node_modules" in p.parts:
                continue
            nom = p.relative_to(racine).as_posix()
            admis = SUPPRESSIONS_JS_HORS_FICHES.get(nom, ("", None))[1]
            for m in _SUPPRESSION_JS.finditer(p.read_text(encoding="utf-8")):
                if admis is None or not re.fullmatch(admis, m.group(0)):
                    fautifs.append(f"{nom} : {m.group(0)}")
    return fautifs


def test_r_id_8_aucune_fiche_n_est_supprimee_par_un_script_js_ou_ts(tmp_path: Path):
    """Le lot 7 supprimait d'abord la fiche en TypeScript (23304346) sans qu'aucun test ne le voie ; le garde-fou voit aussi un appel de plus dans un fichier qui en a un d'admis."""
    assert _suppressions_js(TOOLS.parent) == []
    (tmp_path / "scripts").mkdir()
    (tmp_path / "scripts" / "lot-redirection.ts").write_text("rmSync(copie, { force: true });\nfor (const c of supprimes) rmSync(join(o.contenu, c));\n", encoding="utf-8")
    assert _suppressions_js(tmp_path) == ["scripts/lot-redirection.ts : rmSync(join(o.contenu, c))"]


def test_r_id_8_la_migration_refuse_apply_quand_le_registre_est_actif(monkeypatch, capsys):
    import migrate_reco_to_item_mention as migration

    monkeypatch.setenv(registre.VARIABLE, "1")
    args = migration._build_parser().parse_args(["--source", SOURCE, "--apply"])
    assert migration._run(args) == 2
    assert "R-ID-8" in capsys.readouterr().err
