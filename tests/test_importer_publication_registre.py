"""L'écrivain de la récupération, suite : les identifiants rejoués dans le registre (étape 5 ; IMP-P3, IMP-P4) et la
ligne de commande que le port TypeScript lancera (plan PR-07v § 4.6.4, § 7.9 ; PR-07v-6, tranche 1).

La table ID0 à ID5 est au journal du plan, § 25.1.0. Le registre est un fichier à la forme de `Registre.en_json`
(`02` § 7.2), que l'écrivain réécrit en LF (F13) ; les attendus sont écrits à la main (F6).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import importer_publication as ip
from domain.registre_oeuvres import Entree, Registre
from test_importer_publication import SRC, construire_corpus, ecrire, imp, lire, plan


@pytest.fixture
def corpus(tmp_path, monkeypatch, role_pipeline):
    return construire_corpus(tmp_path, monkeypatch)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "publieur"
VECTEURS_TRANSITIONS = Path(__file__).resolve().parents[1] / "src" / "lib" / "catalog" / "vecteurs-transitions.json"


def registre(tmp_path: Path, ids: dict | None = None) -> Path:
    r = tmp_path / "registre-oeuvres.json"
    r.write_bytes((json.dumps({"schemaVersion": 1, "source": SRC, "ids": ids or {}, "jusqua": 0}, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))
    return r


EN_SERVICE = {"RECO_REGISTRE_IDS": "1"}


def rejouer(p: dict, r: Path, environ: dict | None = None) -> dict:
    """L'étape 5 sur le registre `r` (`<contenu>/registre-oeuvres.json`, B1c) ; le journal de la V2 à côté, absent par défaut."""
    return ip.rejouer_identifiants(p, contenu=r.parent, source=SRC, journal=r.parent / "journal.jsonl",
                                   environ=EN_SERVICE if environ is None else environ)


def emettre(rang: int, i: str, titre: str) -> dict:
    return {"rang": rang, "type": "emettre", "id": i, "cles": [[titre, ""]]}


VIVANTE = {"etat": "vivant", "cles": [["avant", ""]]}


# ===== IMP-P3 : émis ou supprimé après la sauvegarde ==============================================

def test_imp_p3_un_identifiant_emis_apres_la_sauvegarde_entre_au_registre_et_n_est_jamais_redonne(tmp_path):
    r = registre(tmp_path, {"vieux": VIVANTE})
    res = rejouer(plan(evenements=[emettre(0, "neuf", "titre neuf"), {"rang": 1, "type": "supprimer", "id": "vieux"},
                                                   {"rang": 2, "type": "retirerEpisode", "guid": "e1"}]), r)
    ids = lire(r)["ids"]
    assert ids == {"neuf": {"etat": "vivant", "cles": [["titre neuf", ""]]}, "vieux": {"etat": "supprime", "cles": [["avant", ""]]}}
    assert res["rejoues"] == ["emettre neuf", "supprimer vieux"]
    reg = Registre(SRC, {i: Entree(e["etat"], [tuple(c) for c in e["cles"]]) for i, e in ids.items()})
    assert reg.emettre("titre neuf", None) not in ("neuf", "vieux")
    assert r.read_bytes().endswith(b"}\n") and b"\r" not in r.read_bytes()


def test_imp_p3_un_identifiant_emis_pour_une_autre_entite_est_un_conflit_rien_n_est_ecrit(tmp_path):
    r = registre(tmp_path, {"neuf": VIVANTE})
    avant = r.read_bytes()
    with pytest.raises(ip.Arret, match="emettre neuf : émis pour une autre entité"):
        rejouer(plan(evenements=[{"rang": 0, "type": "supprimer", "id": "autre"}, emettre(1, "neuf", "titre neuf")]),
                                r)
    assert r.read_bytes() == avant


@pytest.mark.parametrize("ids, evenement, message", [
    ({"x": {"etat": "fusionne", "vers": "y", "cles": []}}, {"type": "fusionner", "id": "x", "vers": "z"}, "fusionner x : fusionné vers y"),
    ({"x": {"etat": "supprime", "cles": []}}, {"type": "fusionner", "id": "x", "vers": "z"}, "fusionner x : supprimé"),
    ({"x": {"etat": "supprime", "cles": []}}, {"type": "scinder", "id": "x", "depuis": "z"}, "scinder x : supprimé"),
    ({"x": {"etat": "fusionne", "vers": "y", "cles": []}}, {"type": "supprimer", "id": "x"}, "supprimer x : fusionné vers y"),
], ids=["fusion-ailleurs", "fusion-supprimee", "scission-supprimee", "suppression-fusionnee"])
def test_imp_p3_un_evenement_que_l_etat_du_registre_refuse_est_un_conflit(tmp_path, ids, evenement, message):
    r = registre(tmp_path, ids)
    with pytest.raises(ip.Arret, match=message):
        rejouer(plan(evenements=[{"rang": 0, **evenement}]), r)


# ===== IMP-P4 : rejoué deux fois, sans effet ======================================================

def test_imp_p4_emission_fusion_et_scission_rejouees_deux_fois_sans_effet(tmp_path):
    r = registre(tmp_path, {"a": VIVANTE, "b": VIVANTE, "c": VIVANTE, "d": {"etat": "fusionne", "vers": "a", "cles": []}})
    evenements = [emettre(0, "neuf", "n"), {"rang": 1, "type": "fusionner", "id": "a", "vers": "b"}, {"rang": 2, "type": "scinder", "id": "a", "depuis": "b"},
                  {"rang": 3, "type": "fusionner", "id": "a", "vers": "c"}, {"rang": 4, "type": "scinder", "id": "d", "depuis": "b"}]
    premier = rejouer(plan(evenements=evenements), r)
    apres = r.read_bytes()
    second = rejouer(plan(evenements=evenements), r)
    assert r.read_bytes() == apres and second["rejoues"] == [] and len(second["dejaFaits"]) == 3
    ids = lire(r)["ids"]
    assert ([*ids], ids["a"], ids["d"]) == (["a", "b", "c", "d", "neuf"], {"etat": "fusionne", "vers": "c", "cles": [["avant", ""]]}, {"etat": "vivant", "cles": []})
    assert premier["rejoues"] == ["emettre neuf", "fusionner a", "scinder a", "fusionner a", "scinder d"]


def test_un_evenement_sans_effet_au_milieu_d_une_suite_a_rejouer(tmp_path):
    """ID1 et ID2 hors d'ID0 : `a` porte déjà la clé émise, `b` est déjà fusionnée dans `c` ; la suite continue."""
    r = registre(tmp_path, {"a": VIVANTE, "b": {"etat": "fusionne", "vers": "c", "cles": []}})
    res = rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "a", "cles": [["avant", ""]]},
                                                   {"rang": 1, "type": "supprimer", "id": "a"},
                                                   {"rang": 2, "type": "fusionner", "id": "b", "vers": "c"},
                                                   {"rang": 3, "type": "scinder", "id": "b", "depuis": "c"}]), r)
    assert res["rejoues"] == ["supprimer a", "scinder b"]
    assert lire(r)["ids"] == {"a": {"etat": "supprime", "cles": [["avant", ""]]}, "b": {"etat": "vivant", "cles": []}}


@pytest.mark.parametrize("contenu, message", [
    (None, "absent et .* registre faux, amorcer d’abord"), ("{", "registre illisible"), ('{"schemaVersion": 1, "source": "autre", "ids": {}}', "registre d’une autre source"),
    ('{"schemaVersion": 2, "source": "un", "ids": {}}', "registre illisible"), ('{"schemaVersion": 1, "source": "un", "ids": {"x": {"etat": "vivant"}}}', "registre illisible"),
], ids=["absent", "json", "source", "version", "entree"])
def test_un_registre_absent_illisible_ou_d_une_autre_source_arrete(tmp_path, contenu, message):
    r = tmp_path / "registre-oeuvres.json"
    if contenu is not None:
        r.write_text(contenu, encoding="utf-8")
    with pytest.raises(ip.PlanIllisible, match=message):
        rejouer(plan(evenements=[emettre(0, "neuf", "n")]), r)


# ===== La ligne de commande (ce que la tranche 2 appelle) =========================================

def lancer(capsys, *args: str) -> tuple[int, dict]:
    code = ip.main(list(args))
    sortie = capsys.readouterr().out.strip().splitlines()
    assert len(sortie) == 1
    return code, json.loads(sortie[0])


def test_main_champs_rend_0_et_le_resume_puis_0_sans_rien_ecrire(corpus, tmp_path, capsys):
    p = ecrire(tmp_path / "imports" / "42.json", lire(FIXTURES / "plan-import.json"))
    base = ["--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output")]
    code, r = lancer(capsys, "--etape", "champs", *base)
    assert (code, r["fait"], r["texte"]) == (0, True, "publication n° 42 : 3 champs écrits, 1 entité créée, 1 lien retiré, 0 épisode marqué")
    code, r = lancer(capsys, "--etape", "champs", *base)
    assert (code, r["texte"]) == (0, "publication n° 42 : rien à écrire, 5 déjà faits")


def test_main_un_conflit_ne_depuis_le_plan_rend_1(corpus, tmp_path, capsys):
    p = ecrire(tmp_path / "42.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "X", "apres": "Y"})))
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert (code, r["fait"]) == (1, False) and "oeuvres b title : ni l’avant ni l’après" in r["texte"]


def test_main_identifiants_rend_0_puis_2_sans_registre(tmp_path, capsys, monkeypatch):
    monkeypatch.setenv("RECO_REGISTRE_IDS", "1")
    p = ecrire(tmp_path / "42.json", plan(evenements=[emettre(0, "neuf", "n")]))
    r = registre(tmp_path)
    code, sortie = lancer(capsys, "--etape", "identifiants", "--plan", str(p), "--contenu", str(tmp_path), "--source", SRC, "--registre", str(r),
                          "--sortie-chaine", str(tmp_path / "output"))
    assert (code, sortie["texte"]) == (0, "publication n° 42 : 1 événement d’identifiant rejoué, 0 déjà fait")
    code, sortie = lancer(capsys, "--etape", "identifiants", "--plan", str(p), "--contenu", str(tmp_path), "--source", SRC,
                          "--sortie-chaine", str(tmp_path / "output"))
    assert (code, sortie["fait"]) == (2, False) and "--registre" in sortie["texte"]


@pytest.mark.parametrize("args", [["--etape", "autre"], ["--etape", "champs"]], ids=["etape", "sans-plan"])
def test_main_des_options_refusees_rendent_2(capsys, args):
    code, r = lancer(capsys, *args)
    assert (code, r["fait"]) == (2, False)


def test_main_des_donnees_de_travail_illisibles_rendent_2(corpus, tmp_path, capsys):
    (corpus / "items" / SRC / "b.json").write_text("{", encoding="utf-8")
    p = ecrire(tmp_path / "42.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"})))
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert (code, r["fait"]) == (2, False) and r["texte"].startswith("données de travail illisibles : fiche b illisible")


def test_main_un_plan_illisible_rend_2_et_le_verrou_tenu_ailleurs_4(corpus, tmp_path, capsys, monkeypatch):
    p = tmp_path / "42.json"
    p.write_text("{", encoding="utf-8")
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert (code, r["fait"]) == (2, False) and "42.json" in r["texte"]
    import review_lock

    def occupe(**_):
        raise review_lock.PipelineLockBusy("un autre script tient le verrou")
    monkeypatch.setattr(ip, "acquire_pipeline_lock", occupe)
    p = ecrire(tmp_path / "43.json", plan())
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert (code, r["fait"], r["texte"]) == (4, False, "un autre script tient le verrou")  # D226 : « attendre », pas une donnée illisible

    def serveur(**_):
        raise review_lock.ServerLockBusy("la page de validation tourne")
    monkeypatch.setattr(ip, "acquire_pipeline_lock", serveur)
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert (code, r["texte"]) == (4, "la page de validation tourne")


def test_main_une_panne_apres_une_premiere_ecriture_rend_3_et_la_reprise_finit(corpus, tmp_path, capsys, monkeypatch):
    p = ecrire(tmp_path / "42.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"}),
                                          imp("episodes", "e1", {"champ": "title", "avant": "Épisode e1", "apres": "Un"})))
    args = ["--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output")]
    import common
    vrai = common.write_json_if_changed

    def panne(chemin, doc):
        if chemin.name == "e1.json":
            raise OSError("disque plein")
        return vrai(chemin, doc)
    monkeypatch.setattr(common, "write_json_if_changed", panne)
    code, r = lancer(capsys, *args)
    assert (code, r["fait"]) == (3, False) and "rejouer suffit" in r["texte"] and "disque plein" in r["texte"]
    assert lire(corpus / "items" / SRC / "b.json")["title"] == "B"
    monkeypatch.setattr(common, "write_json_if_changed", vrai)
    code, r = lancer(capsys, *args)
    assert (code, r["texte"]) == (0, "publication n° 42 : 1 champ écrit, 0 entité créée, 0 lien retiré, 0 épisode marqué")
    assert lire(corpus / "episodes" / SRC / "e1.json")["title"] == "Un"


# ===== R-6, R-7 : l'émission qui complète les clés, la table commune avec le TypeScript ============

def test_r6_un_emettre_dont_une_cle_est_au_registre_ajoute_les_autres_et_se_compte(tmp_path):
    """ID1 : une clé commune suffit à reconnaître l'identifiant, et les clés qui manquent s'ajoutent (`rattacher` les trouvera)."""
    r = registre(tmp_path, {"x": {"etat": "vivant", "cles": [["k1", ""]]}})
    e = {"rang": 0, "type": "emettre", "id": "x", "cles": [["k1", ""], ["k2", ""]]}
    res = rejouer(plan(evenements=[e]), r)
    assert lire(r)["ids"]["x"]["cles"] == [["k1", ""], ["k2", ""]] and res == {"rejoues": ["emettre x"], "dejaFaits": []}
    res = rejouer(plan(evenements=[e]), r)
    assert res == {"rejoues": [], "dejaFaits": ["x"]}


@pytest.mark.parametrize("ids, message", [
    ({"x": {"etat": "vivant", "cles": [["k1", ""]]}, "y": {"etat": "vivant", "cles": [["k2", ""]]}}, "emettre x : la clé « k2 » est déjà celle de y"),
    ({"x": {"etat": "supprime", "cles": [["k1", ""]]}}, "emettre x : supprimé : ses clés ne s’ajoutent pas"),
    ({"x": {"etat": "fusionne", "vers": "z", "cles": [["k1", ""]]}, "z": VIVANTE}, "emettre x : fusionné vers z : ses clés ne s’ajoutent pas"),
], ids=["cle-d-un-vivant", "entree-supprimee", "entree-fusionnee"])
def test_t2_7_un_emettre_n_ajoute_pas_une_cle_d_un_autre_identifiant_ni_a_une_entree_morte(tmp_path, ids, message):
    """ID1, P-03 : une clé commune reconnaît l'identifiant, mais les clés qui s'ajoutent ne sont à aucun autre identifiant, et
    l'entrée est vivante ; autrement l'émission est pour une autre entité (ou pour une entrée qui n'existe plus)."""
    r = registre(tmp_path, ids)
    avant = r.read_bytes()
    with pytest.raises(ip.Arret, match=message):
        rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "x", "cles": [["k1", ""], ["k2", ""]]}]), r)
    assert r.read_bytes() == avant


@pytest.mark.parametrize("etat", [{"etat": "fusionne", "vers": "x"}, {"etat": "supprime"}], ids=["fusionne", "supprime"])
def test_t3_3_une_cle_d_une_entree_retiree_s_ajoute_a_un_vivant_car_le_registre_les_garde_par_conception(tmp_path, etat):
    """D225 : ID1 n'arrête que sur les propriétaires vivants d'une clé ; `deriver` garde les clés des entrées retirées (R-ID-4) et
    `rattacher` rend `emettre-signale` pour une clé commune avec une entrée retirée : le TS a émis cet événement."""
    r = registre(tmp_path, {"x": {"etat": "vivant", "cles": [["k1", ""]]}, "y": {**etat, "cles": [["k2", ""]]}})
    res = rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "x", "cles": [["k1", ""], ["k2", ""]]}]), r)
    assert lire(r)["ids"]["x"]["cles"] == [["k1", ""], ["k2", ""]] and res == {"rejoues": ["emettre x"], "dejaFaits": []}


def test_r6_chaque_identifiant_nomme_figure_dans_rejoues_ou_dans_deja_faits(tmp_path):
    r = registre(tmp_path, {"a": VIVANTE, "b": {"etat": "supprime", "cles": [["k", ""]]}, "c": {"etat": "fusionne", "vers": "a", "cles": []}})
    res = rejouer(plan(evenements=[emettre(0, "neuf", "n"), {"rang": 1, "type": "supprimer", "id": "b"},
                                                   {"rang": 2, "type": "fusionner", "id": "c", "vers": "a"}, {"rang": 3, "type": "emettre", "id": "a", "cles": [["avant", ""]]}]),
                                  r)
    assert res == {"rejoues": ["emettre neuf"], "dejaFaits": ["b", "c", "a"]}


def cas_transitions() -> list[dict]:
    return json.loads(VECTEURS_TRANSITIONS.read_text(encoding="utf-8"))["cas"]


def registre_de_transition(x: str, y: str | None) -> dict:
    ids = {"z": {"etat": "vivant", "cles": []}}
    pour = {"vivante": {"etat": "vivant", "cles": [["k", ""]]}, "vivante-autre-cle": {"etat": "vivant", "cles": [["autre", ""]]},
            "fusionnee": {"etat": "fusionne", "vers": "z", "cles": []}, "fusionnee-ici": {"etat": "fusionne", "vers": "y", "cles": []},
            "supprimee": {"etat": "supprime", "cles": [["k", ""]]}}
    for nom, etat in (("y", y), ("x", x)):
        if etat in pour:
            ids[nom] = {**pour[etat], "cles": pour[etat]["cles"] if nom == "x" else []}
    return ids


@pytest.mark.parametrize("cas", cas_transitions(), ids=lambda c: f"{c['evenement']}-x-{c['x']}-y-{c['y']}")
def test_r7_le_rejeu_du_registre_joue_la_table_de_transitions_du_typescript(tmp_path, cas):
    """F1, F2 : les mêmes cas que `tests/catalog/transitionsIdentifiants.test.ts` (accepté, refusé côté TS) ; ici `ecrit`, `rien`, `conflit`."""
    e = {"rang": 0, "type": cas["evenement"], "id": "x", **{"emettre": {"cles": [["k", ""]]}, "fusionner": {"vers": "y"}, "scinder": {"depuis": "y"}, "supprimer": {}}[cas["evenement"]]}
    r = registre(tmp_path, registre_de_transition(cas["x"], cas["y"]))
    avant = r.read_bytes()
    if cas["py"] == "conflit":
        with pytest.raises(ip.Arret, match=r"conflit|autre entité|entrée retirée n’est pas émise"):
            rejouer(plan(evenements=[e]), r)
        assert r.read_bytes() == avant
        return
    res = rejouer(plan(evenements=[e]), r)
    assert (res["rejoues"] == [f"{cas['evenement']} x"], res["dejaFaits"] == ["x"]) == ((True, False) if cas["py"] == "ecrit" else (False, True))
    assert (r.read_bytes() != avant) == (cas["py"] == "ecrit")


def test_f7_le_registre_garde_ses_cles_de_tete_s_ecrit_sans_fichier_provisoire_et_son_etat_est_controle(tmp_path, monkeypatch):
    r = registre(tmp_path, {"vieux": VIVANTE})
    doc = lire(r)
    r.write_bytes((json.dumps({**doc, "commentaire": "gardé"}, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))
    rejouer(plan(evenements=[emettre(0, "neuf", "n")]), r)
    assert lire(r)["commentaire"] == "gardé" and sorted(lire(r)["ids"]) == ["neuf", "vieux"] and not (tmp_path / "registre-oeuvres.json.tmp").exists()
    assert b"\r" not in r.read_bytes()
    import os

    def panne(*_a, **_k):
        raise OSError("disque plein")
    monkeypatch.setattr(os, "replace", panne)
    with pytest.raises(OSError, match="disque plein"):
        rejouer(plan(evenements=[emettre(0, "autre", "m")]), r)
    assert not (tmp_path / "registre-oeuvres.json.tmp").exists()
    monkeypatch.undo()
    r.write_text(json.dumps({"schemaVersion": 1, "source": SRC, "ids": {"x": {"etat": "inconnu", "cles": []}}}), encoding="utf-8")
    with pytest.raises(ip.PlanIllisible, match=r"registre illisible .*état"):
        rejouer(plan(evenements=[emettre(0, "neuf", "n")]), r)


def test_f1_une_exception_imprevue_sort_par_une_ligne_json_code_2_avant_l_ecriture_et_3_apres(corpus, tmp_path, capsys, monkeypatch):
    sortie = ["--sortie-chaine", str(tmp_path / "output")]
    p = ecrire(tmp_path / "42.json", plan({"table": "inconnue", "cle": "x", "ligne": "C1", "quoi": "importer", "champs": [], "dejaFaits": [], "marquer": False}))
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, *sortie)
    assert (code, r["fait"]) == (2, False) and "erreur imprévue avant l’écriture (AttributeError" in r["texte"]
    p = ecrire(tmp_path / "43.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"}), imp("episodes", "e1", {"champ": "title", "avant": "Épisode e1", "apres": "Un"})))
    import common
    vrai = common.write_json_if_changed

    def panne(chemin, doc):
        if chemin.name == "e1.json":
            raise TypeError("un type imprévu")
        return vrai(chemin, doc)
    monkeypatch.setattr(common, "write_json_if_changed", panne)
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, *sortie)
    assert (code, r["fait"]) == (3, False) and "TypeError : un type imprévu" in r["texte"] and "rejouer suffit" in r["texte"]


def test_f10_l_etape_champs_exige_sortie_chaine_et_ne_lit_l_etat_de_la_chaine_que_s_il_y_a_une_marque(corpus, tmp_path, capsys, monkeypatch):
    p = ecrire(tmp_path / "42.json", plan(imp("oeuvres", "b", {"champ": "title", "avant": "Œuvre b", "apres": "B"})))
    code, r = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC)
    assert (code, r["fait"]) == (2, False) and "--sortie-chaine" in r["texte"]
    import traiter_nouveaux_episodes as tne

    def interdit(*_a):
        raise AssertionError("load_state lu sans marque")
    monkeypatch.setattr(tne, "load_state", interdit)
    code, _ = lancer(capsys, "--etape", "champs", "--plan", str(p), "--contenu", str(corpus), "--source", SRC, "--sortie-chaine", str(tmp_path / "output"))
    assert code == 0


# ===== T1-1 (07v-6b, revue 1) : l'émission jugée avant l'écriture, comme K8 la juge après =====================

@pytest.mark.parametrize("etat", [{"etat": "fusionne", "vers": "y"}, {"etat": "supprime"}], ids=["fusionnee", "supprimee"])
def test_t1_1_un_emettre_sur_une_entree_retiree_arrete_meme_sans_cle_neuve_et_rien_n_est_ecrit(tmp_path, etat):
    """ID1 (07v-6b, T1-1, F17) : l'entrée retirée porte déjà la clé émise ; sans cette règle l'émission comptait « déjà faite »
    et K8 refusait ensuite, après l'écriture de l'approbation. L'arrêt vient de l'écrivain, avant toute écriture."""
    r = registre(tmp_path, {"x": {**etat, "cles": [["k", ""]]}, "y": VIVANTE})
    avant = r.read_bytes()
    with pytest.raises(ip.Arret, match=r"emettre x : .* : une entrée retirée n’est pas émise de nouveau"):
        rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "x", "cles": [["k", ""]]}]), r)
    assert r.read_bytes() == avant


def test_t1_1_un_emettre_d_un_identifiant_absent_dont_une_cle_est_a_un_vivant_arrete_et_rien_n_est_ecrit(tmp_path):
    """ID1 (07v-6b, T1-1, D221, D225) : la règle « une clé d'un autre identifiant vivant » vaut aussi quand l'entrée se crée."""
    r = registre(tmp_path, {"y": {"etat": "vivant", "cles": [["k", ""]]}})
    avant = r.read_bytes()
    with pytest.raises(ip.Arret, match="emettre x : la clé « k » est déjà celle de y"):
        rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "x", "cles": [["k", ""]]}]), r)
    assert r.read_bytes() == avant


def test_t1_1_un_emettre_d_un_identifiant_absent_dont_la_cle_est_a_une_entree_retiree_se_cree(tmp_path):
    """D225 : le registre garde les clés des entrées retirées, elles ne comptent pas."""
    r = registre(tmp_path, {"y": {"etat": "supprime", "cles": [["k", ""]]}})
    res = rejouer(plan(evenements=[{"rang": 0, "type": "emettre", "id": "x", "cles": [["k", ""]]}]), r)
    assert res == {"rejoues": ["emettre x"], "dejaFaits": []} and lire(r)["ids"]["x"] == {"etat": "vivant", "cles": [["k", ""]]}


# ===== T1-2 (07v-6b, revue 1) : le journal du dépôt ne passe jamais par la sortie standard de la commande =======

def test_t1_2_une_ligne_du_journal_pendant_l_ecriture_va_sur_la_sortie_d_erreur_et_la_sortie_reste_une_ligne_json(tmp_path):
    """F4 : le port lit une seule ligne JSON sur la sortie standard ; un `common.log.warning` (un champ inconnu de la config,
    un `log.info` futur) la rendrait illisible après une écriture faite. Lancé en vrai (le journal est branché à l'import)."""
    import os
    import subprocess
    import sys

    p = ecrire(tmp_path / "42.json", plan(evenements=[emettre(0, "neuf", "n")]))
    r = registre(tmp_path)
    code = (
        "import contextlib, sys, common, importer_publication as ip\n"
        "ip.acquire_pipeline_lock = contextlib.nullcontext\n"
        "vrai = ip.rejouer_identifiants\n"
        "def bruyant(*a, **k):\n"
        "    common.log.warning('ligne de journal')\n"
        "    return vrai(*a, **k)\n"
        "ip.rejouer_identifiants = bruyant\n"
        "sys.exit(ip.main(sys.argv[1:]))\n"
    )
    outils = Path(ip.__file__).resolve().parent
    fini = subprocess.run([sys.executable, "-c", code, "--etape", "identifiants", "--plan", str(p), "--contenu", str(tmp_path), "--source", SRC,
                           "--registre", str(r), "--sortie-chaine", str(tmp_path / "output")], cwd=outils, capture_output=True, text=True, encoding="utf-8", timeout=60, check=False,
                          env={**os.environ, "PYTHONIOENCODING": "utf-8", "RECO_REGISTRE_IDS": "1"})
    assert fini.returncode == 0 and len(fini.stdout.strip().splitlines()) == 1
    assert json.loads(fini.stdout)["fait"] is True
    assert "ligne de journal" in fini.stderr
