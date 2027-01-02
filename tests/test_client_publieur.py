"""Le client Python de l'écoute du publieur (PR-07b-6, tranche 6.1, 23/11 ; décisions PR07b-D3,
D24, D25, D30, D33 ; tables T-ECOUTE et T-REPONSE du plan).

- CLIENT-F1 : chaque fixture de `tests/fixtures/ecoute/` est lue par le client ; la même avec un
  champ en plus, à la racine ou plus bas, lève `ReponseIllisible` (F1).
- CLIENT-1 : le jeton est envoyé dans l'en-tête, et n'est ni dans le texte rendu ni au journal,
  quel que soit le cas joué (une écoute qui rend 500 `lancement` compris).
- JETON-PY : `lire_jeton` joue la table commune `jeton-ecoute.json`, que le TypeScript joue aussi (F2).
- REPONSE-T : T-REPONSE ligne par ligne, sur une vraie écoute d'essai (un fil, un port libre) ;
  la connexion refusée sur un port fermé.
- PAGE-BORNE (au niveau du client) : une écoute qui ne répond pas avant la borne (1 s ; elle
  attend 10 s) donne « l'état se relit à l'actualisation ».

Les fixtures se lisent en octets (F13). Aucun test ne dépend de l'horloge (F15) : la seule durée
vraie est la borne de PAGE-BORNE, avec 10 s de marge.
"""
from __future__ import annotations

import json
import logging
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

import client_publieur as cp

FIXTURES = Path(__file__).parent / "fixtures"
ECOUTE = FIXTURES / "ecoute"
CAS_JETON = json.loads((FIXTURES / "jeton-ecoute.json").read_bytes())["cas"]
JETON = CAS_JETON[0]["jeton"]
SOURCE = "un"  # la source de `ecran-200.json`
WIN32 = "win32"  # ATELIER-D16 (25/11) : seule la plateforme `win32` garde le port ; la socket est jouée par `test_client_publieur_socket.py`


def octets(nom: str) -> bytes:
    return (ECOUTE / nom).read_bytes()


def fixture(nom: str):
    return json.loads(octets(nom))


class Ecoute:
    """Une écoute d'essai sur `127.0.0.1`, port libre, dans un fil : elle rend `statut` et `corps`
    à chaque POST, ou attend `retenue` (au plus 10 s) avant de répondre."""

    def __init__(self):
        self.statut, self.corps = 200, octets("lever-fait.json")
        self.recues: list[tuple[str, str | None, bytes]] = []
        self.retenue: threading.Event | None = None
        ecoute = self

        class Gestion(BaseHTTPRequestHandler):
            def do_POST(self):
                corps = self.rfile.read(int(self.headers["Content-Length"]))
                ecoute.recues.append((self.path, self.headers.get("Authorization"), corps))
                if ecoute.retenue is not None:
                    ecoute.retenue.wait(10)
                self.send_response(ecoute.statut)
                self.send_header("Content-Length", str(len(ecoute.corps)))
                self.end_headers()
                self.wfile.write(ecoute.corps)

            def log_message(self, *args):
                pass

        self.serveur = ThreadingHTTPServer(("127.0.0.1", 0), Gestion)
        self.port = self.serveur.server_address[1]
        self.fil = threading.Thread(target=self.serveur.serve_forever, daemon=True)
        self.fil.start()

    def fermer(self):
        if self.retenue is not None:
            self.retenue.set()
        self.serveur.shutdown()
        self.serveur.server_close()
        self.fil.join(5)


@pytest.fixture
def ecoute():
    e = Ecoute()
    yield e
    e.fermer()


@pytest.fixture
def environ(tmp_path, ecoute):
    f = tmp_path / "jeton"
    f.write_bytes(CAS_JETON[1]["contenu"].encode("utf-8"))  # une fin de ligne LF, retirée
    return {cp.VAR_PORT: str(ecoute.port), cp.VAR_JETON: str(f), cp.VAR_SOURCE: SOURCE}


@pytest.fixture
def journal(caplog):
    caplog.set_level(logging.DEBUG)
    return caplog


def appeler(ecoute, environ, journal, route, statut, corps, envoye=None):
    ecoute.statut, ecoute.corps = statut, corps
    r = cp.appeler(route, envoye if envoye is not None else {}, environ, WIN32)
    # CLIENT-1, à chaque cas : le jeton ne sort jamais.
    assert JETON not in r.texte and JETON not in journal.text
    return r


# --- JETON-PY ------------------------------------------------------------------------------------


@pytest.mark.parametrize("cas", CAS_JETON, ids=[c["nom"] for c in CAS_JETON])
def test_jeton_py_la_table_commune(tmp_path, cas):
    f = tmp_path / "jeton"
    f.write_bytes(cas["contenu"].encode("utf-8"))
    assert cp.lire_jeton(str(f)) == cas["jeton"]


def test_jeton_py_absent_ou_pas_utf8(tmp_path):
    assert cp.lire_jeton(None) is None
    assert cp.lire_jeton(str(tmp_path / "absent")) is None
    f = tmp_path / "jeton"
    f.write_bytes(b"\xff" + JETON[1:].encode())
    assert cp.lire_jeton(str(f)) is None


# --- CLIENT-F1 -----------------------------------------------------------------------------------

LIGNES = ["lever-fait.json", "lever-refus.json", "lever-usage.json", "lever-configuration.json", "lever-apres-illisible.json", "verifier-coupee.json", "publier-publiee.json"]


@pytest.mark.parametrize("nom", LIGNES)
def test_client_f1_chaque_ligne_se_lit(nom):
    ligne = fixture(nom)
    cp.forme_ligne(ligne, ligne["commande"])


def test_client_f1_ecran_et_actualiser_se_lisent():
    cp.forme("/ecran", fixture("ecran-200.json"))
    cp.forme("/actualiser", fixture("actualiser-200.json"))


def _plus(o, *chemin):
    for c in chemin:
        o = o[c]
    o["intrus"] = 1


EN_PLUS = [
    ("/lever", "lever-fait.json", ()),
    ("/lever", "lever-fait.json", ("apres",)),
    ("/lever", "lever-apres-illisible.json", ("apres",)),
    ("/ecran", "ecran-200.json", ()),
    ("/ecran", "ecran-200.json", ("ecran",)),
    ("/ecran", "ecran-200.json", ("actualisation",)),
    ("/ecran", "ecran-200.json", ("actualisation", "etapes", 0)),
    ("/actualiser", "actualiser-200.json", ()),
    ("/actualiser", "actualiser-200.json", ("etapes", 0)),
]


@pytest.mark.parametrize(("route", "nom", "chemin"), EN_PLUS)
def test_client_f1_un_champ_en_plus_leve(route, nom, chemin):
    o = fixture(nom)
    _plus(o, *chemin)
    with pytest.raises(cp.ReponseIllisible):
        cp.forme(route, o)


def _avec(nom, **champs):
    o = fixture(nom)
    o.update(champs)
    return o


HORS_FORME = [
    ("/lever", "pas un objet", []),
    ("/lever", "v vrai", _avec("lever-fait.json", v=True)),
    ("/lever", "code booléen", _avec("lever-fait.json", code=False)),
    ("/lever", "issue inconnue", _avec("lever-fait.json", issue="partie")),
    ("/lever", "issue non texte", _avec("lever-fait.json", issue=["fait"])),
    ("/lever", "apres nombre", _avec("lever-fait.json", apres=3)),
    ("/lever", "issue d'un autre code", _avec("lever-fait.json", code=1)),
    ("/lever", "texte absent", {k: v for k, v in fixture("lever-fait.json").items() if k != "texte"}),
    ("/lever", "autre commande", _avec("lever-fait.json", commande="verifier")),
    ("/lever", "usage avec apres", _avec("lever-usage.json", apres={"illisible": "x"})),
    ("/lever", "C négatif", _avec("lever-fait.json", apres={"c": -1, "blocages": [], "envoiEnCours": False})),
    ("/lever", "blocage non texte", _avec("lever-fait.json", apres={"c": 3, "blocages": [1], "envoiEnCours": False})),
    ("/lever", "envoi non booléen", _avec("lever-fait.json", apres={"c": None, "blocages": [], "envoiEnCours": 0})),
    ("/lever", "illisible non texte", _avec("lever-fait.json", apres={"illisible": None})),
    ("/ecran", "ecran lu sans source", {**fixture("ecran-200.json"), "ecran": _avec("lever-fait.json", commande="ecran", issue="lu", donnees={})}),
    ("/ecran", "vue d'une autre commande", {**fixture("ecran-200.json"), "vue": fixture("lever-fait.json")}),
    ("/actualiser", "vue non texte", _avec("actualiser-200.json", vue=3)),
    ("/actualiser", "étapes pas une liste", _avec("actualiser-200.json", etapes={})),
]


@pytest.mark.parametrize(("route", "cas", "o"), HORS_FORME, ids=[c for _, c, _ in HORS_FORME])
def test_client_f1_hors_de_sa_forme_leve(route, cas, o):
    with pytest.raises(cp.ReponseIllisible):
        cp.forme(route, o)


def test_client_f1_une_vue_lue_sans_apres_et_un_ecran_refuse_se_lisent():
    vue = _avec("lever-fait.json", commande="vue", issue="lu", donnees={"type": "lot"})
    del vue["apres"]  # `apres` est facultatif (`SCHEMA_SORTIE`)
    cp.forme("/ecran", {**fixture("ecran-200.json"), "vue": vue})
    refus = _avec("lever-refus.json", commande="ecran")
    cp.forme("/ecran", {"ecran": refus, "vue": None, "actualisation": None})


# --- REPONSE-T et CLIENT-1 -----------------------------------------------------------------------

ACCORD = "l’écran et l’écoute ne s’accordent pas"
RELIRE = "l’état se relit à l’actualisation"


def test_reponse_t_l_appel_porte_le_jeton_dans_l_en_tete(ecoute, environ, journal):
    appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"), {"blocage": "B"})
    assert ecoute.recues == [("/lever", f"Bearer {JETON}", b'{"blocage": "B"}')]


@pytest.mark.parametrize(("statut", "erreur"), [(e["statut"], e["erreur"]) for e in fixture("erreurs.json")])
def test_reponse_t_chaque_refus_de_l_ecoute(ecoute, environ, journal, statut, erreur):
    corps = json.dumps({"erreur": erreur}).encode()
    r = appeler(ecoute, environ, journal, "/lever", statut, corps)
    attendu = {
        "jeton": ("erreur", ACCORD, True),
        "route": ("erreur", ACCORD, True),
        "corps": ("erreur", ACCORD, True),
        "occupe": ("attendre", "une opération est en cours : actualise dans un moment", False),
        "publication-coupee": ("rien", "publication coupée", False),
        "verrou": ("attendre", "la vérification ou la copie de nuit tient le verrou ; réessaie dans une minute", False),
        "lancement": ("erreur", "l’écoute n’a pas pu lancer la commande ; rien n’est parti", True),
        "borne": ("attendre", RELIRE, False),
        "fils": ("attendre", RELIRE, False),
    }[erreur]
    assert (r.conduite, r.texte, bool(journal.records)) == attendu
    assert r.corps is None
    assert r.retentable is (erreur in ("occupe", "verrou"))  # R1.8 (PR07bR-D8) : rien d'autre ne se retente


def test_reponse_t_connexion_refusee_sur_un_port_ferme(environ, journal):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        environ[cp.VAR_PORT] = str(s.getsockname()[1])
    r = cp.appeler("/lever", {}, environ, WIN32)
    assert (r.conduite, r.texte, r.retentable) == ("attendre", "l’écoute ne répond pas : elle redémarre, ou elle est arrêtée", True)
    assert "connexion refusée" in journal.text


@pytest.mark.parametrize(
    ("route", "statut", "corps", "conduite"),
    [
        ("/lever", 200, b"pas du json", "attendre"),
        ("/lever", 200, octets("ecran-200.json"), "attendre"),
        ("/publier", 200, octets("lever-fait.json"), "attendre"),
        ("/actualiser", 200, b"\xff", "attendre"),
        ("/ecran", 200, octets("lever-fait.json"), "erreur"),
        ("/lever", 503, b'{"erreur":"occupe"}', "attendre"),
        ("/ecran", 418, b'{"erreur":"jeton"}', "erreur"),
        ("/ecran", 500, b'{"erreur":"lancement","plus":1}', "erreur"),
        ("/lever", 500, b'{"erreur":["fils"]}', "attendre"),
    ],
    ids=["pas-du-json", "ecran-sur-lever", "lever-sur-publier", "pas-utf8", "lever-sur-ecran", "statut-du-mauvais-refus", "statut-inconnu", "refus-avec-un-champ", "refus-non-texte"],
)
def test_reponse_t_hors_schema_erreur_ou_attendre_pour_une_action(ecoute, environ, journal, route, statut, corps, conduite):
    r = appeler(ecoute, environ, journal, route, statut, corps)
    assert (r.conduite, r.texte, r.corps) == (conduite, "réponse de l’écoute illisible", None)
    assert "illisible" in journal.text


def test_reponse_t_d33_une_autre_source(ecoute, environ, journal):
    environ[cp.VAR_SOURCE] = "deux"
    r = appeler(ecoute, environ, journal, "/ecran", 200, octets("ecran-200.json"))
    assert (r.conduite, r.texte, r.corps) == ("erreur", "l’écoute sert une autre source", None)
    assert "autre source" in journal.text and len(ecoute.recues) == 1


def test_reponse_t_ecran_de_la_bonne_source(ecoute, environ, journal):
    r = appeler(ecoute, environ, journal, "/ecran", 200, octets("ecran-200.json"), {"vue": None})
    assert (r.conduite, r.texte, r.corps) == ("suite", fixture("ecran-200.json")["ecran"]["texte"], fixture("ecran-200.json"))
    assert not journal.records


def test_reponse_t_ecran_refuse_sans_source_suit_son_issue(ecoute, environ, journal):
    corps = {"ecran": _avec("lever-refus.json", commande="ecran"), "vue": None, "actualisation": None}
    r = appeler(ecoute, environ, journal, "/ecran", 200, json.dumps(corps).encode())
    assert (r.conduite, r.texte) == ("suite", corps["ecran"]["texte"])


@pytest.mark.parametrize(
    ("nom", "conduite", "texte"),
    [
        ("lever-usage.json", "erreur", "erreur de configuration : " + fixture("lever-usage.json")["texte"]),
        ("lever-configuration.json", "erreur", "erreur de configuration : " + fixture("lever-configuration.json")["texte"]),
        ("lever-refus.json", "suite", fixture("lever-refus.json")["texte"]),
        ("lever-fait.json", "suite", fixture("lever-fait.json")["texte"]),
        (
            "lever-apres-illisible.json",
            "erreur",
            "état de publication illisible : BLOQUE-ECHECS-REMISE levé ; publications.jsonl, ligne 1 : illisible ou hors de son schéma",
        ),
    ],
)
def test_reponse_t_chaque_issue_d_une_ligne(ecoute, environ, journal, nom, conduite, texte):
    r = appeler(ecoute, environ, journal, "/lever", 200, octets(nom))
    assert (r.conduite, r.texte, r.corps) == (conduite, texte, fixture(nom))
    assert not journal.records


def test_reponse_t_vecteurs_et_coupee(ecoute, environ, journal):
    vecteurs = _avec("lever-configuration.json", code=3, issue="vecteurs", texte="v")
    r = appeler(ecoute, environ, journal, "/lever", 200, json.dumps(vecteurs).encode())
    assert (r.conduite, r.texte) == ("erreur", "erreur de configuration : v")
    coupee = _avec("verifier-coupee.json", commande="lever")
    r = appeler(ecoute, environ, journal, "/lever", 200, json.dumps(coupee).encode())
    assert (r.conduite, r.texte) == ("rien", "publication coupée")


def test_reponse_t_actualiser_suit_son_compte_rendu(ecoute, environ, journal):
    r = appeler(ecoute, environ, journal, "/actualiser", 200, octets("actualiser-200.json"))
    assert (r.conduite, r.texte, r.corps) == ("suite", fixture("actualiser-200.json")["texte"], fixture("actualiser-200.json"))


def test_reponse_t_publier_suit_sa_ligne(ecoute, environ, journal):
    publiee = _avec("lever-fait.json", commande="publier-ecran", issue="publiee", donnees={"numero": 42})
    r = appeler(ecoute, environ, journal, "/publier", 200, json.dumps(publiee).encode())
    assert (r.conduite, r.corps) == ("suite", publiee)


@pytest.mark.parametrize(
    ("variable", "valeur"),
    [
        (cp.VAR_PORT, None), (cp.VAR_PORT, "0"), (cp.VAR_PORT, "65536"), (cp.VAR_PORT, "080"),
        (cp.VAR_JETON, None), (cp.VAR_JETON, "absent"), (cp.VAR_SOURCE, None), (cp.VAR_SOURCE, ""),
    ],
)
def test_reponse_t_configuration_de_l_ecran_fausse_rien_n_est_appele(ecoute, environ, journal, variable, valeur):
    if valeur is None:
        del environ[variable]
    else:
        environ[variable] = valeur
    r = appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    assert (r.conduite, r.texte) == ("erreur", f"écran mal configuré : {variable}")
    assert variable in journal.text and ecoute.recues == []
    if valeur:
        assert valeur not in r.texte


def test_reponse_t_jeton_hors_forme_ni_lu_ni_dit(ecoute, environ, journal):
    Path(environ[cp.VAR_JETON]).write_bytes(b"secret-trop-court")
    r = appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    assert (r.conduite, r.texte) == ("erreur", f"écran mal configuré : {cp.VAR_JETON}")
    assert "secret-trop-court" not in journal.text and ecoute.recues == []


def test_reponse_t_jeton_relu_a_chaque_appel(ecoute, environ, journal):
    appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    Path(environ[cp.VAR_JETON]).unlink()
    r = appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    assert r.conduite == "erreur" and len(ecoute.recues) == 1


def test_reponse_t_la_connexion_coupee_sans_reponse(ecoute, environ, journal):
    """Hors de la table : l'écoute ferme la connexion sans répondre (`res.destroy()`) ; comme une
    réponse qui ne vient pas (D30), l'état se relit, et le journal dit pourquoi (F4)."""

    class Coupe(BaseHTTPRequestHandler):
        def do_POST(self):
            self.connection.close()

    ecoute.serveur.RequestHandlerClass = Coupe
    r = cp.appeler("/lever", {}, environ, WIN32)
    assert (r.conduite, r.texte, r.retentable) == ("attendre", RELIRE, False)  # R1.8 : a pu partir, jamais rejoué
    assert "pas de réponse" in journal.text


# --- PAGE-BORNE ----------------------------------------------------------------------------------


def test_page_borne_pas_de_reponse_avant_la_borne(ecoute, environ, journal, monkeypatch):
    monkeypatch.setitem(cp.BORNES, "/lever", 1)
    ecoute.retenue = threading.Event()  # l'écoute répond au bout de 10 s, bien après la borne
    r = appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    assert (r.conduite, r.texte) == ("attendre", RELIRE)
    assert "pas de réponse" in journal.text


def test_page_borne_d24_chaque_route_une_minute_de_plus_que_l_ecoute():
    # T-ROUTES, écrites en dur (F6) : la borne de l'écoute, plus une minute.
    assert cp.BORNES == {
        "/lever": 180, "/retirer-episode": 180, "/retablir-episode": 180,
        "/publier": 660, "/ecran": 180, "/actualiser": 960,
        "/historique": 180, "/retour": 960, "/signaler": 180,
    }


# --- PR-07b-6, tour 1 : T1-1, T1-2, T1-3, T1-7, T1-9 ---------------------------------------------

@pytest.mark.parametrize("nom", ["ecran-vue-200.json", "ecran-bloque-200.json"])
def test_t1_1_l_ecran_avec_sa_vue_se_lit(nom):
    cp.forme("/ecran", fixture(nom))


def test_t1_3_t1_9_les_issues_et_les_codes_sont_ceux_du_typescript():
    """La table commune : `issues.json` est écrite par `sortie.ts` (`CODE_DE`, `issuesDe`)."""
    ts = fixture("issues.json")
    assert cp.CODE_DE == ts["codes"]
    for commande, issues in ts["issues"].items():
        assert list(cp.issues_de(commande)) == issues, commande
    assert list(cp.issues_de("une-autre")) == ["fait", "refus", "usage", "configuration", "vecteurs", "coupee"]


def _ligne(commande, issue, code, **plus):
    return {"v": 1, "commande": commande, "code": code, "issue": issue, "texte": "x", **plus}


def test_r23b_d8_les_textes_d_attente_sont_ceux_du_typescript():
    """D-8 (F2) : `textes-attente.json` est écrite par `actualiser.ts` ; un mot changé d'un seul côté rougit."""
    ts = fixture("textes-attente.json")
    assert set(ts) == {"verrou", "borne", "fils"} and ts["borne"] == cp.RELIRE
    assert {e: cp.REFUS[e][2] for e in ts} == ts


@pytest.mark.parametrize("plus", [{}, {"apres": {"illisible": "état illisible"}}], ids=["etat-lu", "etat-illisible"])
def test_r23b_s5_s8_une_ligne_incertaine_attend_et_ne_se_retente_pas(plus):
    r = cp._juger("/signaler", 200, json.dumps(_ligne("signaler", "incertaine", 1, **plus)).encode(), "un")

    assert (r.conduite, r.texte, r.retentable, r.corps["issue"]) == ("attendre", "x", False, "incertaine")


@pytest.mark.parametrize(("commande", "issue", "code"), [
    ("publier-ecran", "fait", 0), ("publier-ecran", "lu", 0), ("publier-ecran", "preparee", 0), ("vue", "preparee", 0),
    ("lever", "publiee", 0), ("lever", "en-cours", 1), ("ecran", "fait", 0), ("recuperer", "fait", 0),
])
def test_t1_3_une_issue_qui_n_est_pas_celle_de_la_commande_est_illisible(commande, issue, code):
    with pytest.raises(cp.ReponseIllisible):
        cp.forme_ligne(_ligne(commande, issue, code), commande)


def test_t1_3_l_issue_d_une_autre_version_est_illisible_pour_publier_ecran(ecoute, environ, journal):
    corps = json.dumps(_ligne("publier-ecran", "fait", 0)).encode()
    r = appeler(ecoute, environ, journal, "/publier", 200, corps)
    assert (r.conduite, r.texte, r.corps) == ("attendre", cp.ILLISIBLE, None)


def test_t1_3_la_ligne_publiee_du_code_se_lit():
    cp.forme_ligne(fixture("publier-publiee.json"), "publier-ecran")


def test_t1_2_un_apres_null_est_illisible_comme_un_apres_absent(ecoute, environ, journal):
    ligne = fixture("lever-fait.json")
    ligne["apres"] = None
    with pytest.raises(cp.ReponseIllisible):
        cp.forme_ligne(ligne, "lever")
    r = appeler(ecoute, environ, journal, "/lever", 200, json.dumps(ligne).encode())
    assert (r.conduite, r.texte) == ("attendre", cp.ILLISIBLE)
    ligne.pop("apres")
    cp.forme_ligne(ligne, "lever")  # absent : permis


@pytest.mark.parametrize(("route", "conduite"), [("/ecran", "erreur"), ("/lever", "attendre"), ("/historique", "erreur"), ("/retour", "attendre")])
def test_t1_2_un_json_trop_imbrique_est_illisible_sans_lever(route, conduite, ecoute, environ, journal):
    r = appeler(ecoute, environ, journal, route, 200, b"[" * 200_000)
    assert (r.conduite, r.texte) == (conduite, cp.ILLISIBLE)
    assert "illisible" in journal.text


CAS_SOURCE = json.loads((FIXTURES / "source-ecoute.json").read_bytes())["cas"]


@pytest.mark.parametrize("cas", CAS_SOURCE, ids=[c["nom"] for c in CAS_SOURCE])
def test_t1_7_la_source_de_la_variable_joue_la_table_commune(cas, ecoute, environ, journal):
    environ[cp.VAR_SOURCE] = cas["source"]
    r = appeler(ecoute, environ, journal, "/lever", 200, octets("lever-fait.json"))
    if cas["valide"]:
        assert r.conduite == "suite" and len(ecoute.recues) == 1
    else:  # la variable est nommée, jamais sa valeur ; l'écoute n'est pas appelée
        assert (r.conduite, r.texte) == ("erreur", f"écran mal configuré : {cp.VAR_SOURCE}")
        assert ecoute.recues == []
