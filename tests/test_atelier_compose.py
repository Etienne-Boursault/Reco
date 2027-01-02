"""CMP-1 à CMP-8, CMP-10, CMP-12 à CMP-15 : le `compose` de la V2, `deploy/venus-v2/compose.yml` (PR-ATELIER, plan du
25/11/2026, tranche B1a ; § 11, N-3 et T1-14).

Un test statique : PyYAML lit le fichier tel quel, sans interpolation, et ne lance jamais Docker. Chaque valeur
d'infrastructure y est donc encore une variable `${RECO_V2_…:?}` (ATELIER-D2), et le test la lit comme telle.
Ce que le test ne dit pas : que Docker accepte le fichier (`docker compose config`, à l'installation, § 9.1) ; que les
images existent (B1b) ; que les chemins du conteneur (`/cle`, `/tls`, `/jeton`, `/ecoute`) sont ceux que les scripts de
l'hôte (partie C) et le code de l'écran (partie D) attendront.
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

RACINE = Path(__file__).resolve().parents[1]
COMPOSE = RACINE / "deploy/venus-v2/compose.yml"
ENV = COMPOSE.parent / "env"

ETAPES = ("etape", "etape-publieur", "sonde-v1", "voix")  # `voix` : l'étape de la voix (PR-VOIX, C2) ; ses gardes propres sont dans test_atelier_compose_voix.py
PYTHON = ("etape", "etape-publieur", "sonde-v1", "voix", "review", "publication", "ecoute", "bord")  # `bord` : l'envoi du résumé au /bord (BV-4a, T10)
PUBLIEUR = ("publication", "ecoute", "etape-publieur")
LIENS = "liens"  # le contrôle hebdomadaire des liens morts (BV-4b-3, T4 de BV-4b-2) ; ses gardes propres sont dans test_atelier_compose_liens.py (CMP-LIENS)
VERIF = "verif-copie"  # PR-SAUVEGARDE, S5a : le conteneur de vérification d'une copie ; ses gardes propres sont dans test_sauvegarde_instantane_script.py (CMP-V)
TOUS = (*PYTHON, "site", "base", VERIF, LIENS)
RA = "${RECO_V2_RACINE:?}"
CLE = "${RECO_V2_CLE_DOSSIER:?}"
CLONE = "${RECO_V2_CLONE_V1:?}"
VERROU_V1 = "/verrous-v1/reco-tick.lock"
INTERPOLATION = re.compile(r"\$\{[^}]*\}")


@pytest.fixture(scope="module")
def texte() -> str:
    return COMPOSE.read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def doc(texte: str) -> dict[str, Any]:
    return yaml.safe_load(texte)


def services(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    assert set(doc["services"]) == set(TOUS)
    return doc["services"]


def montage(v: str | dict[str, Any]) -> dict[str, Any]:
    """Un montage, écrit en syntaxe courte ou longue : source, cible, lecture seule, création côté hôte."""
    if isinstance(v, dict):
        return {"source": v.get("source", ""), "cible": v["target"], "ro": bool(v.get("read_only")),
                "cree": v.get("bind", {}).get("create_host_path"), "longue": True}
    parties = INTERPOLATION.sub(lambda m: m.group(0).replace(":", "\0"), v).split(":")  # le `:?` d'une variable n'est pas un séparateur
    parties = [p.replace("\0", ":") for p in parties]
    return {"source": parties[0], "cible": parties[1], "ro": len(parties) > 2 and "ro" in parties[2].split(","),
            "cree": None, "longue": False}


def montes(doc: dict[str, Any], nom: str) -> list[dict[str, Any]]:
    return [montage(v) for v in services(doc)[nom].get("volumes", [])]


def carte(doc: dict[str, Any], nom: str) -> dict[str, tuple[str, bool]]:
    """cible → (source, lecture seule)"""
    return {m["cible"]: (m["source"], m["ro"]) for m in montes(doc, nom)}


def env(doc: dict[str, Any], nom: str) -> dict[str, str]:
    e = services(doc)[nom].get("environment", {})
    if isinstance(e, list):
        e = dict(x.split("=", 1) for x in e)
    return {k: str(v) for k, v in e.items()}


def fichiers_env(doc: dict[str, Any], nom: str) -> list[str]:
    e = services(doc)[nom].get("env_file", [])
    return [x["path"] if isinstance(x, dict) else x for x in ([e] if isinstance(e, str) else e)]


def secondes(duree: str) -> int:
    assert re.fullmatch(r"(\d+[hms])+", duree), duree
    return sum(int(n) * {"h": 3600, "m": 60, "s": 1}[u] for n, u in re.findall(r"(\d+)([hms])", duree))


def sans_commentaires(texte: str) -> str:
    return "\n".join(re.sub(r"(^|\s)#.*", "", ligne) for ligne in texte.splitlines())


def test_cmp1_le_projet_s_appelle_reco_v2_et_aucun_conteneur_ne_prend_un_nom_de_la_v1(doc: dict[str, Any]) -> None:
    assert doc["name"] == "reco-v2"
    noms = [s["container_name"] for s in services(doc).values() if "container_name" in s]
    assert all(n.startswith("reco-v2-") for n in noms), noms  # ni `reco-review` ni `reco-pipeline`, ni aucun nom de la V1


def test_cmp2_tout_montage_issu_de_la_v1_est_en_lecture_seule(doc: dict[str, Any]) -> None:
    v1 = [(n, m) for n in TOUS for m in montes(doc, n)
          if any(x in m["source"] for x in ("RECO_V2_CLONE_V1", "RECO_V2_VERROU_V1", "/docker/reco/", "/tmp/reco-tick.lock"))]
    assert len(v1) >= 10, v1  # le contenu et le verrou de la sonde ; le contenu, le dépôt Git et le verrou de deux étapes ; la relecture
    assert [(n, m["cible"]) for n, m in v1 if not m["ro"]] == []


def test_cmp2_le_verrou_de_la_v1_est_un_fichier_monte_sans_creation_cote_hote(doc: dict[str, Any]) -> None:
    for n in ETAPES:
        verrou = [m for m in montes(doc, n) if m["cible"] == VERROU_V1]
        assert len(verrou) == 1, n
        v = verrou[0]
        # Docker créerait un dossier à la place d'un fichier absent, et le `exec 9>` de la V1 échouerait (§ 2.1).
        assert (v["longue"], v["source"], v["ro"], v["cree"]) == (True, "${RECO_V2_VERROU_V1:?}", True, False), n


def test_cmp3_la_cle_de_venus_n_est_montee_que_dans_trois_services_en_lecture_seule(doc: dict[str, Any]) -> None:
    portent = {n: [m for m in montes(doc, n) if m["cible"] == "/cle" or "RECO_V2_CLE_DOSSIER" in m["source"]] for n in TOUS}
    assert {n for n, ms in portent.items() if ms} == set(PUBLIEUR)
    for n in PUBLIEUR:
        assert [(m["cible"], m["source"], m["ro"]) for m in portent[n]] == [("/cle", CLE, True)], n  # hors de `${RECO_V2_RACINE:?}` (D23)
        e = env(doc, n)
        assert e["RECO_PUBLICATION_PHRASE_FICHIER"].startswith("/cle/") and e["RECO_PUBLICATION_CLE_FICHIER"].startswith("/cle/"), n


def test_cmp4_aucun_port_n_est_publie_hors_de_la_base_qui_n_ecoute_que_sur_la_boucle_locale(doc: dict[str, Any]) -> None:
    assert [n for n, s in services(doc).items() if "ports" in s and n != "base"] == []
    ports = services(doc)["base"].get("ports", [])
    assert ports and all(str(p).startswith("127.0.0.1:") for p in ports), ports


def test_cmp4_tout_est_sur_le_reseau_de_l_hote_sauf_la_base_dont_le_sous_reseau_est_fixe(doc: dict[str, Any]) -> None:
    assert [n for n, s in services(doc).items() if n not in ("base", VERIF, "voix") and s.get("network_mode") != "host"] == []
    assert services(doc)[VERIF]["network_mode"] == "none"  # les deux exceptions, nommées : la vérification d'une copie n'a pas de réseau (SAUV-D5), ni la voix (PR-VOIX, plan du 14/12/2026, § 3 : le modèle est dans le cache)
    assert services(doc)["voix"]["network_mode"] == "none"
    base = services(doc)["base"]
    assert "network_mode" not in base and base.get("networks")
    reseaux = doc.get("networks", {})
    sous = [c.get("subnet") for n in base["networks"] for c in reseaux.get(n, {}).get("ipam", {}).get("config", [])]
    assert sous == ["${RECO_V2_SOUS_RESEAU:?}"]


def test_cmp5_toute_variable_est_obligatoire_et_sans_valeur_par_defaut(texte: str) -> None:
    trouvees = INTERPOLATION.findall(sans_commentaires(texte))
    assert trouvees
    # `:-` laisserait un oubli passer sans bruit (D2). Une seule exception, voulue : `RECO_V2_SITE_URL`, que seul le service `liens` exige, et que
    # `liens-conteneur.sh` refuse vide (BV-4b-3, revue, tour 1, constat 2 : un `:?` ferait échouer tout `docker compose` sans elle).
    assert [v for v in trouvees if not re.fullmatch(r"\$\{[A-Z0-9_]+:\?\}", v)] == ["${RECO_V2_SITE_URL:-}"]


def test_cmp5_aucun_chemin_d_hote_en_dur_et_tout_nom_de_volume_est_declare(doc: dict[str, Any]) -> None:
    for n in TOUS:
        for m in montes(doc, n):
            if m["source"][:1] in "/.~$":
                assert m["source"].startswith("${RECO_V2_"), (n, m)
            else:
                assert m["source"] in doc.get("volumes", {}), (n, m)
        for f in fichiers_env(doc, n):
            assert f.startswith(RA + "/env/"), (n, f)


def test_cmp5_aucun_port_n_est_ecrit_en_dur(doc: dict[str, Any]) -> None:
    for n, s in services(doc).items():
        assert all("${" in str(p) for p in s.get("ports", [])), n
        assert [k for k, v in env(doc, n).items() if k.endswith("PORT") and "${" not in v] == [], n
        for argv in (s.get("command"), s.get("healthcheck", {}).get("test")):
            if isinstance(argv, list) and "--port" in argv:
                assert "${" in argv[argv.index("--port") + 1], n


def test_cmp5_aucune_adresse_ni_chemin_de_la_machine_dans_le_fichier(texte: str) -> None:
    adresses = re.findall(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", texte)
    # La boucle locale, et « toutes les interfaces » de la relecture : on LIT ces valeurs, on ne les ouvre pas.
    assert [a for a in adresses if a not in ("127.0.0.1", "0.0.0.0")] == []  # noqa: S104
    assert "/home/" not in texte and "/mnt/" not in texte


def test_cmp6_les_services_d_etape_ont_l_entree_pour_entrypoint_et_montent_les_verrous(doc: dict[str, Any]) -> None:
    for n in ETAPES:
        ep = services(doc)[n].get("entrypoint")
        assert isinstance(ep, list) and ep[-1].endswith("/deploy/venus-v2/entree.sh"), n
        c = carte(doc, n)
        assert c.get("/verrous") == (RA + "/verrous", False), n  # L2 et L3 : le dossier, en écriture (L3 s'ouvre en ajout)
        assert VERROU_V1 in c, n


def test_cmp6_les_autres_services_ne_prennent_aucun_verrou(doc: dict[str, Any]) -> None:
    for n in set(TOUS) - set(ETAPES):
        ep = services(doc)[n].get("entrypoint") or []
        assert not any("entree.sh" in x for x in ep), n
        assert not {"/verrous", VERROU_V1} & set(carte(doc, n)), n  # D12 : ni L1, ni L2, ni L3 hors du tour


def test_cmp6_t1_14_les_conteneurs_d_etape_ne_se_gardent_pas_vivants(doc: dict[str, Any]) -> None:
    # Le verrou de la V1 est un fichier monté : un conteneur resté vivant garderait l'ancien inode si /tmp était vidé.
    for n in (*ETAPES, "publication"):
        s = services(doc)[n]
        assert s.get("profiles") == ["outils"], n  # `up -d` ne les lance pas ; `run --rm` les lance quand même
        assert s.get("restart", "no") == "no" and "depends_on" not in s, n


def test_cmp7_la_garde_et_les_deux_reglages_de_l_atelier_sont_poses_dans_le_compose(doc: dict[str, Any]) -> None:
    for n in PYTHON:
        assert env(doc, n).get("RECO_GARDE_ECRITURE") == "1", n
    for n in TOUS:
        assert env(doc, n).get("RECO_PUBLICATION_PAR_GIT") == ("0" if n in ("etape", "review") else None), n
        assert env(doc, n).get("RECO_SERVEUR_ESSAI") == ("1" if n == "site" else None), n


def test_cmp8_la_sonde_de_sante_de_la_relecture_vise_son_port_depuis_le_dossier_de_la_chaine(doc: dict[str, Any]) -> None:
    review = services(doc)["review"]
    assert review["healthcheck"]["test"] == ["CMD", "python", "sonde_relecture.py", "--port", "${RECO_V2_PORT_RELECTURE:?}"]
    assert review["working_dir"] == "/app/tools"
    autorite = env(doc, "review")["RECO_RELECTURE_AUTORITE"]
    assert autorite.startswith("/tls/") and carte(doc, "review")["/tls"] == (RA + "/tls", True)  # D24


def test_cmp8_les_bornes_de_la_sonde_couvrent_une_etape_longue(doc: dict[str, Any]) -> None:
    h = services(doc)["review"]["healthcheck"]
    assert secondes(h["timeout"]) >= 30
    assert secondes(h["interval"]) * h["retries"] >= 16 * 60  # T1-4 : la relecture est arrêtée pendant les étapes


def test_cmp8_aucune_etiquette_de_redemarrage_automatique_sur_la_relecture(doc: dict[str, Any]) -> None:
    etiquettes = services(doc)["review"].get("labels", {})
    etiquettes = dict(x.split("=", 1) for x in etiquettes) if isinstance(etiquettes, list) else etiquettes
    assert [k for k, v in etiquettes.items() if re.search(r"heal|restart", f"{k}{v}", re.IGNORECASE)] == []


def test_cmp10_editorial_output_et_vignettes_sont_montes_sur_les_chemins_de_l_application(doc: dict[str, Any]) -> None:
    for n in ("etape", "review", *PUBLIEUR):
        c = carte(doc, n)
        assert c["/app/src/content"] == (RA + "/editorial", False), n
        assert c["/app/tools/output"] == (RA + "/output", False), n
        assert c["/app/public/vignettes"] == (RA + "/vignettes", False), n


SOUS_DOSSIERS_DU_SITE = ("audience", "clicks", "reports", "bord-site")  # ce que le site écrit sous `tools/output` (revue de site-output, constat 1)


def test_cmp10_le_site_monte_en_ecriture_ses_quatre_dossiers_de_sortie_et_jamais_output_entier(doc: dict[str, Any]) -> None:
    # ADR 0064 (BV-2) : le site écrit le résumé du /bord, l'audience, les clics et les signalements sous `tools/output` ; sans montage, EACCES
    # (vu au déploiement du 10/12/2026). Mais un serveur web exposé ne reçoit pas les données de la chaîne ni la purge qui tourne dessus.
    c = carte(doc, "site")
    for d in SOUS_DOSSIERS_DU_SITE:
        assert c.get(f"/app/tools/output/{d}") == (f"{RA}/output/{d}", False), d
    assert "/app/tools/output" not in c
    assert [s for s, _ in c.values() if s == RA + "/output"] == []
    assert sorted(x for x in c if x.startswith("/app/tools/output")) == sorted(f"/app/tools/output/{d}" for d in SOUS_DOSSIERS_DU_SITE)


def test_cmp10_du_clone_de_la_v1_seuls_le_contenu_et_git_sont_montes_en_lecture_seule(doc: dict[str, Any]) -> None:
    lisent = ("etape", "etape-publieur", "review")
    for n in TOUS:
        c = carte(doc, n)
        if n in lisent:
            assert c["/v1/src/content"] == (CLONE + "/src/content", True), n
            assert c["/v1/.git"] == (CLONE + "/.git", True), n
            assert env(doc, n)["RECO_V1_CONTENU"] == "/v1/src/content", n
        else:
            assert not [x for x in c if x.startswith("/v1")] and "RECO_V1_CONTENU" not in env(doc, n), n
        assert [x for x, (s, _) in c.items() if s == CLONE] == [], n  # jamais le clone entier (remarque 30)


def test_cmp10_la_sonde_de_la_v1_ne_voit_que_son_contenu_et_ecrit_dans_un_tmpfs(doc: dict[str, Any]) -> None:
    c = carte(doc, "sonde-v1")
    assert c["/app/src/content"] == (CLONE + "/src/content", True)  # D8
    assert not [s for s, _ in c.values() if "editorial" in s or s.endswith("/.git")]
    assert [t for t in services(doc)["sonde-v1"]["tmpfs"] if t.startswith("/app/tools/output")]


def test_cmp10_les_arbitrages_sont_poses_dans_le_publieur_en_lecture_seule(doc: dict[str, Any]) -> None:
    for n in TOUS:
        voulu = n in PUBLIEUR
        assert env(doc, n).get("RECO_ARBITRAGES") == ("/arbitrages" if voulu else None), n
        assert carte(doc, n).get("/arbitrages") == ((RA + "/arbitrages", True) if voulu else None), n


def noms_du_modele(chemin: Path) -> list[str]:
    lignes = [x for x in chemin.read_text(encoding="utf-8").splitlines() if x.strip() and not x.startswith("#")]
    assert all(re.fullmatch(r"[A-Z][A-Z0-9_]*=", x) for x in lignes), chemin.name  # des noms seuls, jamais une valeur
    return [x[:-1] for x in lignes]


def test_cmp12_les_modeles_d_environnement_ne_portent_que_des_noms() -> None:
    modeles = sorted(ENV.glob("*.exemple"))
    assert len(modeles) >= 6
    tous = {m.name: noms_du_modele(m) for m in modeles}
    assert [m for m, noms in tous.items() if noms == []] == []
    assert "RECO_PUBLICATION_MOT_DE_PASSE" in tous["relecture.exemple"]
    assert [m for m, noms in tous.items() if m != "relecture.exemple" and "RECO_PUBLICATION_MOT_DE_PASSE" in noms] == []  # S-7
    assert [m for m, noms in tous.items() if "RECO_PUBLICATION_ECOUTE_PORT" in noms] == []  # S-2 : la socket, pas le port


def test_cmp12_chaque_fichier_d_environnement_du_compose_a_son_modele_et_inversement(doc: dict[str, Any]) -> None:
    cites = {Path(f).name for n in TOUS for f in fichiers_env(doc, n)}
    assert {f.replace(".env", ".exemple") for f in cites} == {m.name for m in ENV.glob("*.exemple")}


def test_cmp12_aucun_nom_n_est_pose_deux_fois_dans_un_service(doc: dict[str, Any]) -> None:
    for n in TOUS:
        modele = {nom for f in fichiers_env(doc, n) for nom in noms_du_modele(ENV / (Path(f).stem + ".exemple"))}
        assert not modele & set(env(doc, n)), n  # le compose l'emporterait en silence sur le fichier de venus


# 04 § 6, ligne « `.env` de la V2 sur venus » : les interrupteurs de la V2 lus par les outils Python (F6 : écrits en dur,
# lus dans 04, jamais calculés depuis le compose).
REGISTRE_IDS = "RECO_REGISTRE_IDS"  # exigé à 1 par `registre_chaine.consolider` : le compose le pose
AU_CHOIX_D_ETIENNE = ("RECO_LIENS_REGLES", "RECO_OEUVRE_RELECTURE", "RECO_RATTACHEMENT", "RECO_REQUALIF_SYNC",
                      "RECO_BANDEAUX", "RECO_BORD_CLICS", "RECO_VOIX")  # « toi, une à une » ; RECO_BANDEAUX : JUMELLE-B, B5, 2/12/2026 ; RECO_BORD_CLICS : BV-4b-1, T3 ; RECO_VOIX : PR-VOIX, C2
#: Lue par le service `bord` seul (`rappel_dimanche.py`, lancé par `bord-v2.sh`) : son modèle est `env/bord.exemple`, jamais celui de la chaîne
#: (BV-4b-2, revue du tour 2, constat 9 : `chaine.exemple` disait de la poser dans les deux fichiers, et une valeur posée là ne servait à rien).
LUE_PAR_LE_BORD_SEUL = ("RECO_RAPPEL_DIMANCHE",)
LISENT_LE_REGISTRE = ("etape", "etape-publieur", "review")


def test_cmp7_t1_2_le_registre_des_identifiants_est_pose_a_1_dans_les_services_qui_le_lisent(doc: dict[str, Any]) -> None:
    # Sans lui, `consolider` lève `Arret` (« RECO_REGISTRE_IDS ne vaut pas 1 ») à chaque tour.
    for n in TOUS:
        assert env(doc, n).get(REGISTRE_IDS) == ("1" if n in LISENT_LE_REGISTRE else None), n


def test_cmp12_t1_2_les_interrupteurs_au_choix_d_etienne_sont_dans_le_modele_de_la_chaine_et_pas_dans_le_compose(
        doc: dict[str, Any]) -> None:
    modele = noms_du_modele(ENV / "chaine.exemple")
    assert [v for v in AU_CHOIX_D_ETIENNE if v not in modele] == []  # `etape` et `review` lisent `env/chaine.env`
    assert [n for n in TOUS if set(AU_CHOIX_D_ETIENNE) & set(env(doc, n))] == []  # coupés tant qu'il ne les pose pas


def test_cmp12_bv4b2_une_variable_lue_par_le_bord_seul_est_dans_son_modele_et_ni_dans_celui_de_la_chaine_ni_dans_le_compose(
        doc: dict[str, Any]) -> None:
    assert [v for v in LUE_PAR_LE_BORD_SEUL if v not in noms_du_modele(ENV / "bord.exemple")] == []
    assert [v for v in LUE_PAR_LE_BORD_SEUL if v in noms_du_modele(ENV / "chaine.exemple")] == []  # aucun service de la chaîne ne la lit
    assert [n for n in TOUS if set(LUE_PAR_LE_BORD_SEUL) & set(env(doc, n))] == []  # coupée tant qu'Étienne ne la pose pas
    lignes = (ENV / "bord.exemple").read_text(encoding="utf-8").splitlines()
    i = lignes.index("RECO_RAPPEL_DIMANCHE=")
    debut = i
    while debut > 0 and lignes[debut - 1].startswith("#"):
        debut -= 1
    assert "chaine.env" not in " ".join(lignes[debut:i])  # son commentaire ne renvoie plus à un fichier où la valeur ne sert à rien


def test_cmp12_pr_extraction_t0_les_modeles_de_l_extraction_sont_dans_le_modele_de_la_chaine_et_pas_dans_le_compose(
        doc: dict[str, Any]) -> None:
    # PR-EXTRACTION, T0 (« même modèle que la V1 ») : `etape` lit `env/chaine.env` ; le nom seul, la valeur se pose hors dépôt.
    voulus = ("RECO_MODELE_EXTRACTION", "RECO_MODELE_SECOURS")
    modele = noms_du_modele(ENV / "chaine.exemple")
    assert [v for v in voulus if v not in modele] == []
    assert [n for n in TOUS if set(voulus) & set(env(doc, n))] == []  # le compose l'emporterait sur le fichier de venus


def test_cmp12_liens_sources_t3_la_cle_youtube_est_dans_le_modele_de_la_chaine_sans_valeur_et_pas_dans_le_compose(
        doc: dict[str, Any]) -> None:
    # « CLEYT A » (14/12/2026) : la clé n'existe que sur venus, que `env/chaine.env` alimente ; le modèle ne porte que son nom.
    # Test neuf : celui de l'extraction, voisin, promet par son nom « les modèles de l'extraction ».
    assert "RECO_YOUTUBE_CLE" in noms_du_modele(ENV / "chaine.exemple")
    assert "RECO_YOUTUBE_CLE=\n" in (ENV / "chaine.exemple").read_text(encoding="utf-8")
    assert [n for n in TOUS if "RECO_YOUTUBE_CLE" in env(doc, n)] == []  # le compose l'emporterait sur le fichier de venus
    assert "RECO_YOUTUBE_CLE" not in noms_du_modele(ENV / "bord.exemple")  # aucun appel YouTube côté bord


def test_cmp13_le_jeton_et_la_socket_de_l_ecoute_ne_sont_vus_que_de_la_relecture_et_de_l_ecoute(doc: dict[str, Any]) -> None:
    for n in TOUS:
        cibles = set(carte(doc, n))
        voulu = n in ("review", "ecoute")
        assert ("/ecoute" in cibles) == voulu and ("/jeton" in cibles) == voulu, n
        assert carte(doc, n).get("/jeton") == ((RA + "/jeton", True) if voulu else None), n
        assert env(doc, n).get("RECO_PUBLICATION_ECOUTE_SOCKET", "").startswith("/ecoute/") == voulu, n
    assert carte(doc, "review")["/ecoute"] == carte(doc, "ecoute")["/ecoute"]
    assert carte(doc, "review")["/ecoute"][0] in doc["volumes"]  # un volume nommé (D16)


def test_cmp13_le_dossier_de_l_ecran_et_les_fichiers_tls_ne_sont_montes_que_dans_la_relecture(doc: dict[str, Any]) -> None:
    for n in TOUS:
        c = carte(doc, n)
        assert c.get("/ecran") == ((RA + "/ecran", False) if n == "review" else None), n
        assert c.get("/tls") == ((RA + "/tls", True) if n == "review" else None), n
    assert env(doc, "review")["RECO_PUBLICATION_SESSIONS"].startswith("/ecran/")


def test_cmp13_le_mot_de_passe_de_l_ecran_n_entre_que_par_le_fichier_de_la_relecture(doc: dict[str, Any]) -> None:
    for n in TOUS:
        assert (RA + "/env/relecture.env" in fichiers_env(doc, n)) == (n == "review"), n


def test_cmp13_l_ecran_est_ferme_par_defaut(doc: dict[str, Any]) -> None:
    assert services(doc)["ecoute"].get("profiles") == ["ecran"]  # fermée, elle sortirait en 0 et `restart` la relancerait sans fin
    for n in TOUS:  # l'ouverture est dans `env/*.env` (I2) : une valeur ici l'ouvrirait à l'insu de l'installation
        assert not {"RECO_PUBLICATION_UI", "RECO_PUBLICATION_ECOUTE_PORT"} & set(env(doc, n)), n


def test_cmp14_le_publieur_a_l_image_de_la_chaine_et_le_meme_dossier_output(doc: dict[str, Any]) -> None:
    for n in TOUS:
        image = services(doc)[n]["image"]
        attendue = "reco-v2-publieur" if n in (*PUBLIEUR, VERIF, LIENS) else "reco-v2-site" if n == "site" else "reco-v2-voix" if n == "voix" else None  # `voix` : l'image à part, avec torch (PR-VOIX) ; VERIF : le code du publieur (SAUV-D5)
        if n == "base":
            assert image.startswith("mariadb:10.11.")
        else:
            assert image == f"{attendue or 'reco-v2-chaine'}:${{RECO_V2_VERSION:?}}", n
    for n in PUBLIEUR:
        assert carte(doc, n)["/app/tools/output"] == (RA + "/output", False), n
        assert "RECO_PYTHON" not in env(doc, n), n  # le `python3` de l'image
    assert env(doc, "ecoute")["RECO_PUBLICATION_ECOUTE_SORTIE_CHAINE"] == "/app/tools/output"


def test_cmp15_chaque_service_qui_lit_le_blocage_de_recuperation_monte_publication_et_a_la_variable(doc: dict[str, Any]) -> None:
    for n in PYTHON:
        assert env(doc, n)["RECO_PUBLICATION_DOSSIER"] == "/publication", n  # absolue (N-3)
    for n in ("etape", "review", "etape-publieur"):  # `consolider`, `registre_operations`, `reconcilier`
        assert carte(doc, n)["/publication"][0] == RA + "/publication", n
    for n in PUBLIEUR:
        assert carte(doc, n)["/publication"][1] is False, n
    for n in ("etape", "review"):
        assert carte(doc, n)["/publication"][1] is True, n  # N-3 : en lecture seule là où l'écriture n'a pas lieu d'être


# --- CMP-BORD : le service `bord`, l'envoi du résumé au /bord du site (BV-4a, T10 ; plan du 8/12/2026, § 4 ; R-1, R-2) ---

def test_cmp_bord_le_service_garde_l_ecriture_sans_entree_ni_verrou_et_ne_se_lance_qu_a_la_demande(doc: dict[str, Any]) -> None:
    s = services(doc)["bord"]
    assert s.get("profiles") == ["outils"] and s.get("restart", "no") == "no" and "depends_on" not in s  # `run --rm` seulement
    assert "entrypoint" not in s  # R-2 : la garde d'écriture reste active, il n'y a pas d'entrée qui l'ôte, ni de L1, L2, L3
    assert env(doc, "bord")["RECO_GARDE_ECRITURE"] == "1"
    assert not {"/verrous", VERROU_V1} & set(carte(doc, "bord"))
    assert fichiers_env(doc, "bord") == [RA + "/env/bord.env"]  # pas `chaine.env` : le bord n'a pas les clés des services extérieurs


def test_cmp_bord_son_fichier_d_environnement_peut_manquer_sans_empecher_le_deploiement_des_autres_services(doc: dict[str, Any]) -> None:
    # Revue de BV-4a, dernier tour, constat 1 : `env/bord.env` ne se pose qu'à I1 ; Compose refuse de charger un `env_file` absent, et
    # `deployer-v2.sh` (`docker compose up -d`) ne relancerait plus ni le site ni le publieur. Absent, le service rend le code 3
    # (clé absente, `bord_envoi.py`), que `bord-v2.sh` journalise sans alerte d'échec.
    entree = services(doc)["bord"]["env_file"]
    assert entree == [{"path": RA + "/env/bord.env", "required": False}]
    sans = [n for n in TOUS if n != "bord" and any(isinstance(x, dict) and x.get("required") is False for x in services(doc)[n].get("env_file", []))]
    assert sans == []  # les secrets des autres services restent exigés : un oubli doit refuser, non partir sans clé


def test_cmp_bord_recoit_l_adresse_du_site_et_l_essai_http_est_pose(doc: dict[str, Any]) -> None:
    e = env(doc, "bord")
    assert e["RECO_BORD_URL"] == "${RECO_V2_ADRESSE_SITE:?}"
    assert e["RECO_BORD_ESSAI_HTTP"] == "1"  # à retirer au jour J, avec l'adresse du vrai site (04 § 6)
    assert [n for n in TOUS if n != "bord" and {"RECO_BORD_URL", "RECO_BORD_ESSAI_HTTP"} & set(env(doc, n))] == []


def test_cmp_bord_ne_voit_que_ce_qu_il_lit_la_sortie_en_ecriture_le_corpus_et_le_publieur_en_lecture_seule(doc: dict[str, Any]) -> None:
    c = carte(doc, "bord")
    assert c == {"/app/tools/output": (RA + "/output", False), "/app/src/content": (RA + "/editorial", True),
                 "/publication": (RA + "/publication", True), "/app/tools/data": (RA + "/donnees-outils", True)}  # ni la clé (D23), ni les vignettes, ni le clone de la V1
    assert "RECO_V1_CONTENU" not in env(doc, "bord") and "RECO_REGISTRE_IDS" not in env(doc, "bord")


# Revue de BV-4a, tour 1, constats 1 et 10 : `RECO_BANDEAUX` manquait au service `bord`, que `bord_episode._attente` lit par
# `bandeaux_v2.attente` ; l'attente des bandeaux restait donc toujours inconnue sur le /bord. Table en dur (F6) de ce que lit
# le bord, relevée en jouant `bord_resume.construire` avec un espion sur `os.environ`.
LUES_PAR_LE_BORD = {
    "RECO_AUDIENCE_KEY": "env/bord.env",  # la clé du site, pour GET /api/bord et POST /api/bord/resume
    "RECO_BANDEAUX": "env/bord.env",  # bloc « épisode » : l'attente des bandeaux (`bandeaux_v2.attente`)
    "RECO_MODELE_EXTRACTION": "env/bord.env",  # bloc « modèles » ; absente, `modeles_llm` retombe sur le modèle par défaut
    "RECO_MODELE_SECOURS": "env/bord.env",
    "RECO_BORD_CLICS": "env/bord.env",  # l'interrupteur des clics (BV-4b-1, T3) : le résumé joint les rapports, l'envoi écrit `remises.json`
    "RECO_RAPPEL_DIMANCHE": "env/bord.env",  # le rappel du dimanche (BV-4b-2, T3) : `rappel_dimanche.py texte`, lancé par `bord-v2.sh` ; coupé par défaut
    "TMDB_API_KEY": "env/bord.env",  # les sorties TMDB du /bord (BV-4b-2, T2) : `sorties_tmdb.py`, lancé par `bord-v2.sh` après l'envoi
    "RECO_BORD_URL": "compose",
    "RECO_BORD_ESSAI_HTTP": "compose",
    "RECO_BORD_PASSAGE": "compose",  # constat 8 du dernier tour : l'identifiant du passage, donné par `bord-v2.sh` ; sans lui, `envoi.json` n'a pas `passage`
    "RECO_GARDE_ECRITURE": "compose",
    "RECO_PUBLICATION_DOSSIER": "compose",
}
# Lues, mais sans effet sur le bord si elles manquent : la raison de chacune.
FACULTATIVES_DU_BORD = {
    "RECO_BORD_DIR": "défaut `output/bord`, qui est le montage ; un essai le déplace",
    "RECO_METRICS_DB": "défaut `output/telemetry/reco_metrics.sqlite`, qui est le montage",
    "RECO_PUBLICATION_PAR_GIT": "lue à l'import de `publication.py` ; le bord n'écrit rien dans le dépôt de publication",
}


def test_cmp_bord_chaque_variable_que_lit_le_bord_est_posee_par_le_compose_ou_par_son_fichier_d_environnement(
        doc: dict[str, Any]) -> None:
    modele, pose = noms_du_modele(ENV / "bord.exemple"), env(doc, "bord")
    manquantes = [v for v, ou in LUES_PAR_LE_BORD.items() if v not in (pose if ou == "compose" else modele)]
    assert manquantes == []


def test_cmp_bord_aucune_variable_lue_par_les_modules_du_bord_n_est_absente_de_la_table() -> None:
    # Garde de dérive : un module du bord (ou ce qu'il appelle pour l'attente et les modèles) qui lit une variable de plus
    # oblige à la ranger ici, donc à la poser au service.
    sources = [*(RACINE / "tools").glob("bord_*.py"), RACINE / "tools/bandeaux_v2.py", RACINE / "tools/modeles_llm.py",
               RACINE / "tools/rappel_dimanche.py"]
    lues = {v for s in sources for v in re.findall(r"RECO_[A-Z0-9_]+", s.read_text(encoding="utf-8"))}
    assert sorted(lues - set(LUES_PAR_LE_BORD) - set(FACULTATIVES_DU_BORD)) == []


def test_cmp_bord_son_fichier_d_environnement_ne_nomme_que_la_cle_et_des_variables_de_la_chaine() -> None:
    # Le bord lit les mêmes interrupteurs et modèles que la chaîne : un nom de plus dans `bord.exemple` doit exister dans
    # `chaine.exemple`, sinon les deux fichiers dérivent (constat 10).
    bord, chaine = noms_du_modele(ENV / "bord.exemple"), noms_du_modele(ENV / "chaine.exemple")
    # Exceptions : la clé du site, et ce que le bord seul lit (`LUE_PAR_LE_BORD_SEUL`, qui n'a pas de place dans la chaîne).
    assert [v for v in bord if v != "RECO_AUDIENCE_KEY" and v not in LUE_PAR_LE_BORD_SEUL and v not in chaine] == []
