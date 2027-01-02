"""Le rendu de l'écran « Publier » (PR-07b-6, tranche 6.2, 23/11 ; plan PR-07b § 1.6 et § 5.6 ;
décisions PR07b-D17, D27, D31, D35, D39).

- PAGE-1 : l'état, le compte rendu et la vue, chaque texte venu de l'écoute échappé, attributs
  compris (un champ `<script>` sort échappé).
- PAGE-2 : le bouton « Approuver et publier » ne paraît que pour une vue de départ C et d'arrivée
  différente ; jamais sous un blocage ni pendant un envoi.
- PAGE-3 (le formulaire rendu) : le nom, le `lotSha256` complet et l'arrivée de la vue affichée,
  le résumé composé des comptes entiers (D27, D39), le champ du mot de passe (D31).
- Le script d'actualisation n'est rendu que sur demande (D35) ; une vue hors de sa forme rend
  « réponse de l'écoute illisible », journalisée, sans bouton (F4).

Données : `ecoute/ecran-200.json`, et une vue dérivée écrite ici ; les attendus sont en dur (F6).
"""
from __future__ import annotations

import copy
import json
import logging
from html.parser import HTMLParser
from pathlib import Path

import pytest

from client_publieur import ILLISIBLE, Reponse
from review_render_publier import OPERATIONS, page_connexion, page_ecran, rendre_ecran

ETAT = json.loads((Path(__file__).parent / "fixtures" / "ecoute" / "ecran-200.json").read_bytes())
DEPART = {"numero": 41, "empreinte": "04cefc9fc20e7f65959991933d975559136eb712e4fceba13f25f332a087f9e6"}
ARRIVEE = {"numero": 42, "empreinte": "cb107301c2e76413a4280277ea4576c229bc93b0f95574d68cd8472fe66b731c"}
LOT = "ab" * 32
VIDE = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
C = {"numero": 41, "type": "lot", "motif": "publication", "base": {"numero": 40, "empreinte": "1" * 64}, "apres": DEPART,
     "envoiId": "e-41", "approbationId": "a-41", "cleId": "k1", "resultat": "importee", "dureeMs": 5, "le": "2026-11-16T10:00:00.000Z"}
TABLES = ("sources", "episodes", "oeuvres", "liens", "citations", "redirections")


def comptes() -> dict:
    c = {t: {"ajout": 0, "modification": 0, "retrait": 0} for t in TABLES}
    c["oeuvres"].update(ajout=2, modification=1)
    c["liens"]["retrait"] = 201
    return c


VUE = {
    "preparation": "41-abababababab", "type": "lot", "motif": "publication", "depart": DEPART, "arrivee": ARRIVEE, "lotSha256": LOT,
    "pages": ["/oeuvres/o1/"],
    "enTete": {"caduques": ["rétablissement de g9 sans objet depuis le retour n° 30"],
               "reapparitions": [{"table": "oeuvres", "cle": "o7", "message": "œuvre supprimée au registre que le retour fait revenir"}],
               "renouvellement": ["g3 renouvelé"], "enAttente": []},
    "journal": {"lignes": 0, "bouge": False, "partiront": 0, "caducs": 0},
    "incomplet": [],
    "resume": "lot publication, du n° 41 au n° 42 ; oeuvres : ajout 2, modification 1 ; liens : retrait 201",
    "comptes": comptes(),
    "entites": [{"table": "oeuvres", "cle": "o1", "op": "ajout", "champs": [{"champ": "titre", "apres": "A"}]},
                {"table": "oeuvres", "cle": "o2", "op": "modification",
                 "champs": [{"champ": "titre", "avant": "A", "apres": "B"}, {"champ": "annee", "apres": 1999}]}],
    "enPlus": [{"table": "liens", "op": "retrait", "nombre": 1, "texte": "et 1 de plus"}],
    "evenements": [{"rang": 0, "type": "retirerEpisode", "guid": "g4"}],
    "alertes": {"signalements": [], "vignettes": [{"guid": "g1", "manquantes": ["mq : g1.jpg"]}], "magasin": [],
                "liens": [{"avant": "https://a.example/1", "apres": "https://b.example/1", "plateforme": "youtube", "occurrences": 2, "exemple": "oeuvre o1 liens[0]"}],
                "adresses": {"lignes": [], "groupes": []}},
}


def etat(c=C, blocages=(), envois=(), vue=VUE, issue_vue="lu") -> dict:
    """`ecran-200.json`, avec C, les blocages et les envois donnés, et la ligne `vue` de `vue`."""
    e = copy.deepcopy(ETAT)
    e["ecran"]["donnees"].update(c=copy.deepcopy(c), blocages=list(blocages), envois=list(envois))
    ligne = {"v": 1, "commande": "vue", "code": 0, "issue": "lu", "texte": "préparation 41-abababababab : lot publication, du n° 41 au n° 42", "donnees": copy.deepcopy(vue)}
    if issue_vue != "lu":
        ligne = {"v": 1, "commande": "vue", "code": 1, "issue": issue_vue, "texte": "préparation 41-abababababab absente"}
    e["vue"] = ligne
    return e


class Champs(HTMLParser):
    """Les champs (nom, valeur, type) du formulaire d'action `action`."""

    def __init__(self, action: str):
        super().__init__()
        self.action, self.dedans, self.champs = action, False, {}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "form":
            self.dedans = a.get("action") == self.action
        elif tag == "input" and self.dedans:
            self.champs[a["name"]] = (a.get("value"), a.get("type"))

    def handle_endtag(self, tag):
        if tag == "form":
            self.dedans = False


def formulaire(page: str, action: str = "/publier/publier") -> dict:
    p = Champs(action)
    p.feed(page)
    return p.champs


# PAGE-1 : l'état et le compte rendu de la fixture, sans vue ni bouton.
def test_page1_etat_et_compte_rendu_de_la_fixture():
    page = page_ecran(ETAT)
    for attendu in ("C : aucune publication confirmée", "envoi en cours : aucun", "blocages : aucun", "retraits : en ordre",
                    "2026-11-17T12:00:00.000Z : attendre : la publication n° 42 attend le prochain tour de la chaîne ; aucune publication de venus n’est possible avant",
                    "<li>recuperer : attend-tour — la publication n° 42 attend le tour de la chaîne</li>"):
        assert attendu in page
    assert "Approuver et publier" not in page and "<script" not in page


def test_page1_sans_actualisation_pas_de_compte_rendu():
    e = etat()
    e["actualisation"] = None
    page = page_ecran(e)
    assert "Dernière actualisation" not in page and "<h2>Préparation 41-abababababab</h2>" in page


def test_page1_etat_avec_c_envoi_blocage_et_retraits_en_defaut():
    e = etat(blocages=[{"nom": "BLOQUE-ENVOI", "le": "2026-11-16T11:00:00.000Z", "motif": "envoi refusé"}],
             envois=[{"envoiId": "e-42", "arrivee": ARRIVEE}, {"envoiId": "e-43", "arrivee": None}])
    e["ecran"]["donnees"]["retraits"] = {"erreur": "journal des retraits illisible"}
    page = page_ecran(e)
    for attendu in ("C : n° 41 du 2026-11-16T10:00:00.000Z (k1)", "envoi en cours : e-42 vers le n° 42, e-43 (illisible)",
                    "blocages : BLOQUE-ENVOI (envoi refusé)", "retraits : journal des retraits illisible"):
        assert attendu in page


def test_page1_la_vue_nommee():
    page = page_ecran(etat())
    for attendu in ("<h2>Préparation 41-abababababab</h2>", "lot publication, du n° 41 au n° 42", f"<code>{LOT}</code>",
                    "<tr><th>oeuvres</th><td>2</td><td>1</td><td>0</td></tr>", "<tr><th>liens</th><td>0</td><td>0</td><td>201</td></tr>",
                    "<li>oeuvres o1 : ajout ; titre : (absent) → &quot;A&quot;</li>", "<li>oeuvres o2 : modification ; titre : &quot;A&quot; → &quot;B&quot; ; annee : (absent) → 1999</li>",
                    "<li>liens retrait : et 1 de plus</li>", "<li>/oeuvres/o1/</li>", "<li>retirer l’épisode g4</li>",
                    "<li>rétablissement de g9 sans objet depuis le retour n° 30</li>", "<li>œuvre supprimée au registre que le retour fait revenir (o7)</li>",
                    "<li>g3 renouvelé</li>", "<li>g1 : mq : g1.jpg</li>",
                    "<li>youtube : https://a.example/1 → https://b.example/1 (2 ; par exemple oeuvre o1 liens[0])</li>"):
        assert attendu in page
    assert "<th>sources</th>" not in page  # une table sans changement n'a pas de ligne


def test_page1_chaque_texte_de_l_ecoute_est_echappe():
    x = '"><script>x</script>'
    v = copy.deepcopy(VUE)
    v.update(preparation=x, pages=[x], evenements=[x])
    v["entites"][0]["cle"] = x
    v["alertes"]["signalements"] = [{"id": x, "titre": x, "etat": "pose", "avant": None, "passage": x,
                                     "apres": {"createur": x, "signalement": {"severity": x, "situation": x, "source": x}}}]
    e = etat(c={**C, "cleId": x}, vue=v)
    e["ecran"]["donnees"]["retraits"] = {"erreur": x}
    e["actualisation"]["texte"] = x
    e["actualisation"]["etapes"][0]["texte"] = x
    page = page_ecran(e, Reponse("erreur", x))
    assert "<script>x" not in page
    # avis, C, retraits, compte rendu (2), titre de la vue, entité, page, événement (en JSON), champ caché du nom
    # puis les 7 d'un signalement : identifiant, titre, créateur, gravité, situation, source, passage
    assert page.count("&lt;script&gt;x") == 17
    assert formulaire(page)["preparation"][0] == x


# PAGE-2 : le bouton, cas par cas.
@pytest.mark.parametrize(("cas", "e", "bouton"), [
    ("départ C, arrivée différente", etat(), True),
    ("sous un blocage", etat(blocages=[{"nom": "BLOQUE-X", "le": None, "motif": "illisible"}]), False),
    ("pendant un envoi", etat(envois=[{"envoiId": "e-42", "arrivee": ARRIVEE}]), False),
    ("départ autre que C", etat(c={**C, "apres": {"numero": 41, "empreinte": "2" * 64}}), False),
    ("arrivée égale au départ", etat(vue={**VUE, "arrivee": {"numero": 42, "empreinte": DEPART["empreinte"]}}), False),
    ("premiere sans C, départ vide", etat(c=None, vue={**VUE, "depart": {"numero": 0, "empreinte": VIDE}}), True),
    ("sans C, départ non vide", etat(c=None), False),
    ("vue refusée", etat(issue_vue="refus"), False),
])
def test_page2_le_bouton(cas, e, bouton):
    page = page_ecran(e)
    assert ("Approuver et publier" in page) is bouton, cas
    assert ("/publier/publier" in page) is bouton, cas


def test_page2_vue_refusee_dit_son_texte():
    assert "préparation 41-abababababab absente" in page_ecran(etat(issue_vue="refus"))


def test_page2_ecran_refuse_sans_donnees():
    e = etat()
    e["ecran"] = {"v": 1, "commande": "ecran", "code": 1, "issue": "refus", "texte": "dossier de publication absent"}
    page = page_ecran(e)
    assert "dossier de publication absent" in page and "Approuver et publier" not in page


# PAGE-3 : le formulaire rendu.
def test_page3_le_formulaire_porte_la_vue_affichee():
    assert formulaire(page_ecran(etat())) == {
        "preparation": ("41-abababababab", "hidden"),
        "lot": (LOT, "hidden"),
        "arrivee": (ARRIVEE["empreinte"], "hidden"),
        "journal": ("0", "hidden"),
        "resume": ("lot publication, du n° 41 au n° 42 ; oeuvres : ajout 2, modification 1 ; liens : retrait 201", "hidden"),
        "mot_de_passe": (None, "password"),
    }


def test_page3_mot_de_passe_faux_seulement_sur_demande():
    assert "Mot de passe faux" not in page_ecran(etat())
    page = page_ecran(etat(), mot_de_passe_faux=True)
    # T1-4 : dit en tête de page, hors du formulaire, une seule fois
    assert page.count("Mot de passe faux : rien n’est publié.") == 1
    assert page.index("Mot de passe faux : rien n’est publié.") < page.index('action="/publier/publier"')


def test_page3_mot_de_passe_faux_se_dit_sans_vue_approuvable():
    """T1-4 : sans état, ou sous un blocage (donc sans bouton), le message est là aussi."""
    assert "Mot de passe faux : rien n’est publié." in page_ecran(None, Reponse("attendre", "réessaie dans une minute"), mot_de_passe_faux=True)
    page = page_ecran(etat(blocages=[{"nom": "BLOQUE-X", "le": None, "motif": "illisible"}]), mot_de_passe_faux=True)
    assert "Mot de passe faux : rien n’est publié." in page and "Approuver et publier" not in page


# D35 : le script d'actualisation, sur demande seulement.
def test_le_script_d_actualisation_sur_demande():
    assert "<script" not in page_ecran(ETAT)
    page = page_ecran(ETAT, actualiser=True)
    assert page.count("<script>") == 1
    assert '<form id="actualiser" method="post" action="/publier/actualiser">' in page
    assert 'document.getElementById("actualiser").submit()' in page
    # T1-8 : l'entrée d'historique est remplacée avant l'envoi, pour que « Précédent » ne relance rien
    assert page.index('history.replaceState(null, "", "/publier?actualise=1")') < page.index('document.getElementById("actualiser").submit()')


def test_t1_5_un_etat_illisible_n_a_pas_le_script_et_se_dit_non_lisible():
    page, lisible = rendre_ecran({"ecran": {"issue": "lu"}, "vue": None, "actualisation": None}, actualiser=True)
    assert lisible is False and ILLISIBLE in page and "<script" not in page
    assert rendre_ecran(ETAT, actualiser=True)[1] is True


@pytest.mark.parametrize(("conduite", "classe"), [("erreur", "flash-error"), ("attendre", "flash-warning"), ("rien", "flash-info"), ("suite", "flash-info")])
def test_l_avis_du_client(conduite, classe):
    page = page_ecran(None, Reponse(conduite, "l’écoute ne répond pas"))
    assert f'<p class="flash {classe}" role="alert">l’écoute ne répond pas</p>' in page
    assert "<h2>" not in page  # sans état, rien d'autre que l'avis et les deux boutons


def test_page_connexion():
    assert '<p class="flash flash-error" role="alert">&lt;b&gt;refusé</p>' in page_connexion("<b>refusé")
    assert "role=\"alert\"" not in page_connexion()


@pytest.mark.parametrize("casse", [
    lambda v: v.pop("comptes"),
    lambda v: v["alertes"].pop("signalements"),  # SIG-D7 : sans la liste, jamais un bouton
    lambda v: v["alertes"].update(signalements=[{"etat": "inconnu", "titre": "T", "id": "a", "avant": None, "apres": None, "passage": None}]),
])
def test_une_vue_hors_de_sa_forme_est_illisible_et_journalisee(casse, caplog):
    v = copy.deepcopy(VUE)
    casse(v)
    caplog.set_level(logging.ERROR)
    page = page_ecran(etat(vue=v))
    assert "réponse de l’écoute illisible" in page and "Approuver et publier" not in page
    assert "illisible au rendu (KeyError" in caplog.text


def test_s8_le_champ_cache_est_le_resume_de_la_vue_sans_recalcul():
    """S-8 (PR07bR-D12) : mutation vue rouge : recomposer le résumé depuis les comptes."""
    v = copy.deepcopy(VUE) | {"resume": "résumé rendu par la vue"}
    assert formulaire(page_ecran(etat(vue=v)))["resume"] == ("résumé rendu par la vue", "hidden")


@pytest.mark.parametrize("casse", [lambda v: v.pop("resume"), lambda v: v.update(resume=42), lambda v: v.update(resume=None)])
def test_s8_un_resume_hors_de_sa_forme_est_illisible_sans_bouton(casse):
    v = copy.deepcopy(VUE)
    casse(v)
    page = page_ecran(etat(vue=v))
    assert "réponse de l’écoute illisible" in page and "Approuver et publier" not in page


# --- T1-1 (F1, F2) : la vue, l'écran et la ligne de `publier-ecran` produits par le TypeScript ----
# Les fixtures sont écrites par `tests/publieur/sortie.test.ts` (FIXT-ECOUTE) : une vraie préparation, C au n° 41.

ECOUTE = Path(__file__).parent / "fixtures" / "ecoute"
REELLE = json.loads((ECOUTE / "ecran-vue-200.json").read_bytes())
BLOQUEE = json.loads((ECOUTE / "ecran-bloque-200.json").read_bytes())
NOM_REEL = REELLE["vue"]["donnees"]["preparation"]


def forme_de(o):
    """Les noms de champs d'une donnée, récursivement ; une liste vide n'a pas de forme à comparer."""
    if isinstance(o, dict):
        return {k: forme_de(v) for k, v in o.items()}
    if isinstance(o, list):
        return [forme_de(o[0])] if o else []
    return type(o).__name__


def meme_forme(ecrite, produite, chemin="") -> list[str]:
    """Les écarts entre la forme écrite à la main et celle du code : un champ de moins, de trop, ou d'un autre type."""
    if isinstance(ecrite, dict) and isinstance(produite, dict):
        ecarts = [f"{chemin}/{k} : absent de la forme écrite" for k in produite.keys() - ecrite.keys()]
        ecarts += [f"{chemin}/{k} : absent du code" for k in ecrite.keys() - produite.keys()]
        for k in produite.keys() & ecrite.keys():
            ecarts += meme_forme(ecrite[k], produite[k], f"{chemin}/{k}")
        return ecarts
    if isinstance(ecrite, list) and isinstance(produite, list):
        return meme_forme(ecrite[0], produite[0], chemin + "[]") if ecrite and produite else []
    return [] if ecrite is None or produite is None or type(ecrite) is type(produite) else [f"{chemin} : {type(ecrite).__name__} contre {type(produite).__name__}"]


def test_t1_1_la_vue_ecrite_a_la_main_a_la_forme_de_celle_du_code():
    assert meme_forme(VUE, REELLE["vue"]["donnees"]) == []
    assert meme_forme(C, REELLE["ecran"]["donnees"]["c"]) == []
    assert meme_forme(etat()["ecran"]["donnees"], REELLE["ecran"]["donnees"]) == []


def test_t1_1_meme_forme_voit_un_champ_renomme_ou_retire():
    renomme = copy.deepcopy(VUE)
    renomme["enTete"]["caduque"] = renomme["enTete"].pop("caduques")
    assert sorted(meme_forme(renomme, REELLE["vue"]["donnees"])) == ["/enTete/caduque : absent du code", "/enTete/caduques : absent de la forme écrite"]


def test_t1_1_la_vue_du_code_se_rend_avec_son_bouton():
    d = REELLE["vue"]["donnees"]
    page = page_ecran(REELLE)
    for attendu in (f"<h2>Préparation {NOM_REEL}</h2>", "lot publication, du n° 41 au n° 42", f"<code>{d['lotSha256']}</code>",
                    "<tr><th>episodes</th><td>1</td><td>0</td><td>0</td></tr>", "<tr><th>citations</th><td>1</td><td>0</td><td>0</td></tr>",
                    "<li>episodes e5 : ajout ; date : (absent) → &quot;2021-02-14T00:00:00.000Z&quot; ; guid : (absent) → &quot;e5&quot;", "<li>citations c5 : ajout ; episodeGuid : (absent) → &quot;e5&quot;", "<li>/un/episode/e5/</li>", "C : n° 41 du 2026-11-16T12:00:00.000Z (venus-2026-11)"):
        assert attendu in page
    assert formulaire(page) == {
        "preparation": (NOM_REEL, "hidden"), "lot": (d["lotSha256"], "hidden"), "arrivee": (d["arrivee"]["empreinte"], "hidden"),
        "journal": ("0", "hidden"),
        "resume": ("lot publication, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1", "hidden"), "mot_de_passe": (None, "password"),
    }


def test_t1_1_sous_un_blocage_et_pendant_un_envoi_du_code_pas_de_bouton():
    page = page_ecran(BLOQUEE)
    assert "blocages : BLOQUE-ECHECS-REMISE (échecs de remise)" in page and "envoi en cours : Exxxxxxxxxxxxxxxxxxx1A vers le n° 42" in page
    assert "Approuver et publier" not in page
    seul = copy.deepcopy(BLOQUEE)
    seul["ecran"]["donnees"]["blocages"] = []
    assert "Approuver et publier" not in page_ecran(seul)  # l'envoi en cours suffit
    seul["ecran"]["donnees"]["envois"] = []
    assert "Approuver et publier" in page_ecran(seul)


def test_t1_9_les_operations_sont_celles_des_comptes_du_code():
    assert OPERATIONS == tuple(REELLE["vue"]["donnees"]["comptes"]["sources"])


# --- D-6, garde C-1 (PR-07b-R2, 23/11) : une clé renommée côté TS ne passe plus sous une liste vide ----------------------
# Ces deux vues sont écrites par `sortie.test.ts` ; `adresses.groupes` se joue dans `test_review_render_publier_liens.py`.


def test_d6_chaque_liste_d_un_lot_du_code_a_une_ligne_et_se_rend():
    pleine = json.loads((ECOUTE / "ecran-vue-pleine.json").read_bytes())
    v, a = pleine["vue"]["donnees"], pleine["vue"]["donnees"]["alertes"]
    assert all((v["pages"], v["entites"], v["enPlus"], v["evenements"], v["incomplet"], v["enTete"]["caduques"], a["signalements"], a["vignettes"], a["magasin"], a["liens"], a["adresses"]["lignes"]))
    page, lisible = rendre_ecran(pleine)
    assert lisible
    for attendu in (
        # SIG-D7 (« SD-Q1 B », 1/1/2027) : posé, changé et retiré en entier, avant tout le reste, le texte de la base échappé.
        ("<h3>Signalements ⚠️ posés, changés ou retirés</h3><ul>"
         "<li><strong>signalement changé</strong> : Œuvre a (œuvre a)<br>avant : créateur Personne a ; accusation ; S1 ; source : https://exemple.fr/s"
         "<br>après : créateur Personne a ; condamnation ; &lt;b&gt;S1&lt;/b&gt; ; source : https://exemple.fr/s"
         "<br><strong>passe d’une accusation à une condamnation</strong></li>"
         "<li><strong>signalement retiré</strong> : Œuvre b (œuvre b)<br>avant : créateur Personne b ; accusation ; S2 ; source : https://exemple.fr/s"
         "<br>après : créateur Personne b ; aucun signalement</li>"
         "<li><strong>signalement posé</strong> : Œuvre c (œuvre c)<br>avant : créateur sans créateur ; aucun signalement"
         "<br>après : créateur Personne c ; accusation ; S3 ; source : https://exemple.fr/s</li></ul><h3>En tête</h3>"),
        "episodes e1 : modification ; description : ",
        "redirections ajout : et 1 de plus",
        "<li>/un/episode/e5/</li>",
        "<li>retirer l’épisode e2</li>",
        "Publication impossible depuis cet écran : episodes e1, champ description : un écart de 3025 caractères, trop long pour se montrer en entier",
        "<li>rétablissement de e3 sans objet depuis le retour n° 40</li>",
        "<li>e5 : mq : ep-39dd3324b5ed.jpg, hq : ep-39dd3324b5ed.jpg</li>",
        # PR10-D17 (tranche 12b, 24/11/2026) : la vignette du corps que le magasin de venus n'a pas, et le remède, en texte.
        ("<h3>Vignettes absentes du magasin de venus</h3><p>La publication ne partira pas tant qu’elles manquent : recopier chaque fichier "
         "dans le dossier des vignettes ; la publication le range au magasin d’elle-même, sans préparer de nouveau.</p>"
         "<ul><li><code>ep-000000000006.jpg</code> (SHA-256 0123456789ab…)</li></ul>"),
        "exemple.fr : https://exemple.fr/1 → https://liens.example/nouveau (1 ; par exemple oeuvre a lien[0])",
        "<code>https://images.example/e5.jpg</code> : domaine nouveau images.example (1 ; par exemple episodes e5 imageUrl)",
    ):
        assert attendu in page, attendu


def test_d6_chaque_liste_de_tete_d_un_retour_du_code_a_une_ligne_et_se_rend():
    pleine = json.loads((ECOUTE / "ecran-vue-retour-pleine.json").read_bytes())
    t = pleine["vue"]["donnees"]["enTete"]
    assert all((t["reapparitions"], t["renouvellement"], t["enAttente"]))
    page, lisible = rendre_ecran(pleine)
    assert lisible
    for attendu in (
        "<li>œuvre supprimée au registre que le retour fait revenir (a)</li>",
        "<li>épisode e5 retiré que le retour n° 43 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)</li>",
        "<li>ce renvoi complet ne porte pas ce retrait ou ce rétablissement en attente : il partira avec le prochain lot publié</li>",
    ):
        assert attendu in page, attendu
