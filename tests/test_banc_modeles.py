"""Tests de tools/banc_modeles.py — mesurer un modele sur des episodes relus.

Le client est un double : il repond la meme liste de recos a chaque morceau,
et compte les jetons. Rien n'est facture, rien n'est ecrit dans le corpus.
"""
from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

import banc_modeles as bm

SOURCE = "demo-source"


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common
    for name, sub in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"),
                      ("RECOS_DIR", "recos"), ("OUTPUT_DIR", "output"),
                      ("TRANSCRIPTS_DIR", "output/transcripts")):
        monkeypatch.setattr(common, name, tmp_path / sub)
    (tmp_path / "sources").mkdir()
    (tmp_path / "sources" / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": "Démo", "hosts": ["A"]}), encoding="utf-8")
    return tmp_path


def _episode(racine, guid, date, recos, transcrit=True):
    import common
    dossier = racine / "episodes" / SOURCE
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / f"{guid}.json").write_text(json.dumps(
        {"sourceId": SOURCE, "guid": guid, "title": f"Titre {guid}", "date": date}),
        encoding="utf-8")
    recos_dir = racine / "recos" / SOURCE
    recos_dir.mkdir(parents=True, exist_ok=True)
    for i, (titre, statut) in enumerate(recos):
        (recos_dir / f"{guid}-{i}.json").write_text(json.dumps(
            {"id": f"{guid}-{i}", "episodeGuid": guid, "title": titre, "status": statut}),
            encoding="utf-8")
    if transcrit:
        t = common.transcript_path_for(SOURCE, guid)
        t.parent.mkdir(parents=True, exist_ok=True)
        t.write_text("[00:00:01] bonjour\n", encoding="utf-8")


class Client:
    def __init__(self, titres):
        self.titres = titres
        self.modeles = []
        self.messages = SimpleNamespace(create=self._creer)
        self.models = SimpleNamespace()  # pas de capacites : regle du nom

    def _creer(self, **params):
        self.modeles.append(params["model"])
        recos = [{"title": t, "type": "film", "quote": "q", "timestamp": "00:00:01"}
                 for t in self.titres]
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=json.dumps({"recos": recos}))],
            usage=SimpleNamespace(input_tokens=100_000, output_tokens=10_000))


def test_meme_titre_tolere_accents_casse_et_petites_fautes():
    # La règle vit dans `titres` (PR-BANDEAUX, B1) ; ses cas sont dans `tests/test_titres.py`.
    assert bm.meme_titre("Les Piliers de la Terre", "les piliers de la terre")
    assert not bm.meme_titre("Alien", "Aliens vs Predator : Requiem")


def test_seuls_les_episodes_entierement_relus_et_transcrits_comptent(corpus):
    _episode(corpus, "yt-ancien", "2026-01-01", [("A", "validated")])
    _episode(corpus, "yt-recent", "2026-03-01", [("B", "validated"), ("C", "discarded")])
    _episode(corpus, "yt-en-cours", "2026-04-01", [("D", "draft"), ("E", "validated")])
    _episode(corpus, "yt-sans-texte", "2026-05-01", [("F", "validated")], transcrit=False)
    _episode(corpus, "yt-tout-ecarte", "2026-06-01", [("G", "discarded")])

    assert [e["guid"] for e in bm.episodes_relus(SOURCE, 5)] == ["yt-recent", "yt-ancien"]
    assert [e["guid"] for e in bm.episodes_relus(SOURCE, 1)] == ["yt-recent"]


def test_le_banc_compare_a_la_relecture_et_chiffre_le_cout(corpus):
    _episode(corpus, "yt-1", "2026-03-01",
             [("Fleabag", "validated"), ("Kaamelott", "validated"), ("Alien", "discarded")])
    client = Client(["Fleabag", "Alien", "Inconnu au corpus"])
    episodes = bm.episodes_relus(SOURCE, 3)
    ticks = iter([0.0, 12.5])

    (r,) = bm.mesurer(client, SOURCE, ["claude-opus-5"], episodes, horloge=lambda: next(ticks))

    assert client.modeles == ["claude-opus-5"]
    assert (r.candidats, r.retrouvees, r.a_retrouver) == (3, 1, 2)
    assert (r.ecartees_reproposees, r.autres) == (1, 1)
    assert r.manquees == ["Kaamelott"]
    assert r.cout == pytest.approx(0.75)  # 0,1 M x 5 $ + 0,01 M x 25 $
    assert r.secondes == 12.5
    assert "| claude-opus-5 | 0.75 | 3 | 1 / 2 | 1 | 1 | 0 |" in bm.tableau([r])


def test_le_banc_envoie_les_noms_valides_des_seuls_episodes_plus_anciens(corpus):
    # Le banc mesure la consigne de la chaîne (« PISTES A », 26/12/2026), sans fuite des réponses.
    _episode(corpus, "yt-1", "2026-03-01", [("Kyan Khojandi", "validated")])
    _episode(corpus, "yt-2", "2026-04-01", [("Navo Futur", "validated")])
    for chemin in (corpus / "recos" / SOURCE).glob("*.json"):
        reco = json.loads(chemin.read_text(encoding="utf-8"))
        chemin.write_text(json.dumps({**reco, "types": ["artiste"]}), encoding="utf-8")
    client = Client([])
    envoyes = []
    creer = client.messages.create
    client.messages = SimpleNamespace(
        create=lambda **params: envoyes.append(params["messages"][0]["content"]) or creer(**params))
    (plus_recent,) = [e for e in bm.episodes_relus(SOURCE, 3) if e["guid"] == "yt-2"]

    bm.mesurer(client, SOURCE, ["claude-opus-5"], [plus_recent], horloge=lambda: 0.0)

    assert "Noms : Kyan Khojandi." in envoyes[0]
    assert "Navo Futur" not in envoyes[0]


def test_un_modele_sans_tarif_affiche_un_cout_inconnu():
    r = bm.Resultat("modele-inconnu", episodes=1)
    assert "| modele-inconnu | inconnu |" in bm.tableau([r])


def test_le_plan_n_appelle_rien(corpus, monkeypatch):
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.delenv("RECO_MODELE_EXTRACTION", raising=False)
    monkeypatch.delenv("RECO_MODELE_SECOURS", raising=False)

    assert bm.main(["--source", SOURCE, "--plan"]) == 0


def test_sans_episode_relu_le_banc_refuse(corpus):
    assert bm.main(["--source", SOURCE, "--plan"]) == 1


def test_le_rapport_est_ecrit_hors_du_corpus(corpus, monkeypatch, capsys):
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Client(["Fleabag"]))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-sonnet-5-5"]) == 0

    (rapport,) = (corpus / "output" / "banc_modeles").glob("*.json")
    donnees = json.loads(rapport.read_text(encoding="utf-8"))
    assert donnees["episodes"] == ["yt-1"]
    assert donnees["resultats"][0]["retrouvees"] == 1
    assert "claude-sonnet-5-5" in capsys.readouterr().out


def _rapport(corpus):
    (rapport,) = (corpus / "output" / "banc_modeles").glob("*.json")
    return json.loads(rapport.read_text(encoding="utf-8"))


def test_guid_vise_un_episode_meme_s_il_n_est_pas_le_plus_recent(corpus, monkeypatch):
    # Rejeu de S6-E11 (PR-EXTRACTION, 30/11/2026) : l'épisode visé, pas les plus récents relus.
    import common
    _episode(corpus, "yt-vise", "2026-01-01", [("Fleabag", "validated")])
    _episode(corpus, "yt-recent", "2026-03-01", [("Alien", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Client(["Fleabag"]))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-vise"]) == 0

    assert _rapport(corpus)["episodes"] == ["yt-vise"]


def test_guid_inconnu_ou_sans_transcription_refuse_sans_rien_appeler(corpus, monkeypatch):
    import common
    _episode(corpus, "yt-sans-texte", "2026-01-01", [("Fleabag", "validated")], transcrit=False)
    monkeypatch.setattr(common, "make_anthropic_client", lambda: pytest.fail("aucun appel attendu"))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-absent"]) == 1
    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-sans-texte"]) == 1


def test_le_rapport_garde_chaque_proposition_avec_son_episode(corpus, monkeypatch):
    # Le rejeu juge des cibles absentes du corpus (« House of Dynamite ») : il lui faut les titres proposés.
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Client(["Fleabag", "House of Dynamite"]))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1"]) == 0

    (resultat,) = _rapport(corpus)["resultats"]
    assert [(p["episode"], p["title"], p["timestamp"], p["quote"]) for p in resultat["propositions"]] == [
        ("yt-1", "Fleabag", "00:00:01", "q"), ("yt-1", "House of Dynamite", "00:00:01", "q")]


class ClientBrut(Client):
    """Répond des recos complètes, une réponse par appel, et la raison d'arrêt donnée."""

    def __init__(self, reponses, arret="end_turn"):
        super().__init__([])
        self.reponses, self.arret = list(reponses), arret

    def _creer(self, **params):
        self.modeles.append(params["model"])
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=json.dumps({"recos": self.reponses.pop(0)}))],
            usage=SimpleNamespace(input_tokens=1000, output_tokens=100), stop_reason=self.arret)


def test_le_rapport_garde_aussi_les_candidates_d_avant_la_fusion(corpus, monkeypatch):
    # Revue du banc, MOY-1 : un album « Karma » sans créateur se fond dans le film ; le rejeu doit voir
    # que le modèle l'a proposé, sinon T3a écrirait une consigne inutile.
    import common
    _episode(corpus, "yt-1", "2026-03-01", [])
    karma = [{"title": "Karma", "type": "film", "creator": "Guillaume Canet", "quote": "q1",
              "timestamp": "00:00:37", "year": 2025},
             {"title": "Karma", "type": "album", "quote": "q2", "timestamp": "00:00:26"}]
    monkeypatch.setattr(common, "make_anthropic_client", lambda: ClientBrut([karma]))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1"]) == 0

    (resultat,) = _rapport(corpus)["resultats"]
    assert [(p["title"], p["types"], p.get("creator"), p.get("year")) for p in resultat["propositions"]] == [
        ("Karma", ["film"], "Guillaume Canet", 2025)]
    assert [(b["episode"], b["morceau"], b["types"], b["timestamp"]) for b in resultat["brutes"]] == [
        ("yt-1", 0, ["film"], "00:00:37"), ("yt-1", 0, ["album"], "00:00:26")]


def test_un_episode_sans_carte_relue_est_rejoue_quand_il_est_vise(corpus, monkeypatch):
    # Revue du banc, FAI-1 : « relus ou non ».
    import common
    _episode(corpus, "yt-brouillon", "2026-03-01", [("Fleabag", "draft")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Client(["Fleabag"]))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-brouillon"]) == 0

    (resultat,) = _rapport(corpus)["resultats"]
    assert (len(resultat["propositions"]), resultat["a_retrouver"]) == (1, 0)


@pytest.mark.parametrize("guids", [["yt-1", "yt-absent"], ["yt-1", "yt-1"]])
def test_un_guid_manquant_ou_repete_refuse_tout_sans_rien_appeler(corpus, monkeypatch, guids):
    # Revue du banc, FAI-2 (pas de passage partiel facturé) et FAI-3 (deux passages mêlés).
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: pytest.fail("aucun appel attendu"))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", *guids]) == 1


def test_un_modele_en_panne_ne_perd_pas_le_rapport_du_precedent(corpus, monkeypatch):
    # Revue du banc, MOY-2 : Opus payé, puis Fable refusé ; le rapport d'Opus reste.
    import common

    class Panne(Client):
        def _creer(self, **params):
            if params["model"] == "claude-fable-5-2":
                raise RuntimeError("refus de l'API")
            return super()._creer(**params)

    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Panne(["Fleabag"]))

    with pytest.raises(RuntimeError):
        bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "claude-fable-5-2", "--guid", "yt-1"])

    assert [r["modele"] for r in _rapport(corpus)["resultats"]] == ["claude-opus-5-5"]


def _comparer(propositions, relues):
    r = bm.Resultat("m")
    bm.comparer([{"title": t} for t in propositions],
                [{"title": t, "status": s} for t, s in relues], r)
    return r


def test_une_proposition_ne_retrouve_qu_une_carte_validee():
    # T3b (30/11/2026) : l'album et le film « Karma » ne sont pas retrouvés par une seule proposition.
    validees = [("Karma", "validated"), ("Karma", "validated")]
    un = _comparer(["Karma"], validees)
    assert (un.retrouvees, un.a_retrouver, un.manquees) == (1, 2, ["Karma"])
    deux = _comparer(["Karma", "Karma"], validees)
    assert (deux.retrouvees, deux.a_retrouver, deux.manquees) == (2, 2, [])


def test_une_proposition_appariee_a_une_validee_n_est_comptee_nulle_part_ailleurs():
    # Une validée et une écartée « Karma » : la première proposition retrouve la validée, la seconde
    # est la reproposition de l'écartée ; une proposition de trop n'est ni l'une ni l'autre.
    relues = [("Karma", "validated"), ("Karma", "discarded")]
    seule = _comparer(["Karma"], relues)
    assert (seule.retrouvees, seule.ecartees_reproposees, seule.autres) == (1, 0, 0)
    double = _comparer(["Karma", "Karma"], relues)
    assert (double.retrouvees, double.ecartees_reproposees, double.autres) == (1, 1, 0)
    inconnue = _comparer(["Karma", "Autre"], relues)
    assert (inconnue.retrouvees, inconnue.ecartees_reproposees, inconnue.autres) == (1, 0, 1)


def test_l_appariement_est_maximal_meme_quand_un_titre_large_prend_la_proposition_d_une_autre():
    # Ménage de PR-EXTRACTION : « Karma » accepte aussi « Karma Police » (inclusion de mots) ; pris dans
    # l'ordre, il la prenait et laissait « Karma Police » sans proposition (1 sur 2 au lieu de 2 sur 2).
    r = _comparer(["Karma Police", "Karma X"], [("Karma", "validated"), ("Karma Police", "validated")])
    assert (r.retrouvees, r.a_retrouver, r.manquees, r.autres) == (2, 2, [], 0)


def test_une_proposition_en_double_d_une_validee_n_est_pas_un_autre():
    # Deux « Karma » proposés pour une seule validée : le second n'est ni une découverte ni une écartée,
    # mais il reste visible dans « doublons » (revue du ménage, M-1).
    r = _comparer(["Karma", "Karma"], [("Karma", "validated")])
    assert (r.retrouvees, r.ecartees_reproposees, r.autres, r.doublons) == (1, 0, 0, ["Karma"])


def test_l_album_et_le_film_karma_proposes_pour_une_seule_validee_ne_disparaissent_pas():
    # Revue du ménage, M-1 : la fusion garde deux œuvres, la relecture n'en a validé qu'une. Le film ne doit
    # être dans aucune colonne par oubli : retrouvées + écartées + autres + doublons = candidats.
    r = bm.Resultat("m")
    bm.comparer([{"title": "Karma", "types": ["album"], "creator": "Bigflo & Oli"},
                 {"title": "Karma", "types": ["film"], "creator": "Guillaume Canet"}],
                [{"title": "Karma", "status": "validated"}], r)
    assert (r.retrouvees, r.autres, r.doublons) == (1, 0, ["Karma"])
    assert r.candidats == r.retrouvees + r.ecartees_reproposees + r.autres + len(r.doublons)


def test_la_manquee_est_celle_qui_n_a_pas_de_proposition_au_titre_exact():
    # Revue du ménage, F-1 : « Karma » prenait « Karma Police », et le rapport nommait « Karma Police »
    # manquée alors que ce titre exact était proposé.
    r = _comparer(["Karma Police"], [("Karma", "validated"), ("Karma Police", "validated")])
    assert (r.retrouvees, r.manquees) == (1, ["Karma"])


SYSTEME_ESSAI = "SYSTEME D'ESSAI"
GABARIT_ESSAI = "Podcast {podcast_title} :: {chunk}"
EMPREINTE_ESSAI = "1abb9728f36e041561557c9d8733879b78bf0c2eef25881b222d8cdeca367328"


class Espion(Client):
    """Garde les paramètres de chaque appel."""

    def __init__(self, titres):
        super().__init__(titres)
        self.appels = []

    def _creer(self, **params):
        self.appels.append(params)
        return super()._creer(**params)


def _fichier_consigne(corpus, contenu):
    chemin = corpus / "consigne.json"
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu), encoding="utf-8")
    return chemin


def _empreintes_d_etape(monkeypatch):
    """Les `prompt_sha256` que le banc donne à ses étapes de télémétrie."""
    vues = []
    ouvrir = bm.telemetry.stage

    def espion(*args, **champs):
        vues.append((champs["prompt_sha256"], champs["config"]["prompt_sha256"]))
        return ouvrir(*args, **champs)

    monkeypatch.setattr(bm.telemetry, "stage", espion)
    return vues


def _versions_d_etape(monkeypatch):
    """Les `prompt_version` que le banc donne à ses étapes, hors config puis dans la config."""
    vues = []
    ouvrir = bm.telemetry.stage

    def espion(*args, **champs):
        vues.append((champs["prompt_version"], champs["config"]["prompt_version"]))
        return ouvrir(*args, **champs)

    monkeypatch.setattr(bm.telemetry, "stage", espion)
    return vues


def test_une_consigne_de_remplacement_porte_sa_propre_version(corpus, monkeypatch):
    # Revue du tour 1, M1 : avec `--consigne`, seule l'empreinte changeait ; une analyse par version
    # mêlait le rejeu de l'ancienne consigne aux passages de la nouvelle.
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: Espion(["Fleabag"]))
    versions = _versions_d_etape(monkeypatch)
    fichier = _fichier_consigne(corpus, {"systeme": SYSTEME_ESSAI, "gabarit": GABARIT_ESSAI})
    base = ["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1"]

    assert bm.main(base + ["--consigne", str(fichier)]) == 0
    assert versions == [("banc-consigne", "banc-consigne")]
    assert _rapport(corpus)["consigne"]["prompt_version"] == "banc-consigne"

    for rapport in (corpus / "output" / "banc_modeles").glob("*.json"):
        rapport.unlink()
    versions.clear()
    assert bm.main(base) == 0
    assert versions == [("recos-extraction-v6", "recos-extraction-v6")]
    assert _rapport(corpus)["consigne"]["prompt_version"] == "recos-extraction-v6"


def test_consigne_remplace_le_systeme_le_gabarit_et_l_empreinte(corpus, monkeypatch):
    # « carte A » et « ok, enchaîne » (30/11/2026), PR-EXTRACTION § 6, T3b : rejouer l'ancienne consigne.
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    client = Espion(["Fleabag"])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    empreintes = _empreintes_d_etape(monkeypatch)
    fichier = _fichier_consigne(corpus, {"systeme": SYSTEME_ESSAI, "gabarit": GABARIT_ESSAI})

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1",
                    "--consigne", str(fichier)]) == 0

    (appel,) = client.appels
    assert appel["system"] == SYSTEME_ESSAI
    assert appel["messages"] == [{"role": "user", "content": "Podcast Démo :: [00:00:01] bonjour\n"}]
    assert empreintes == [(EMPREINTE_ESSAI, EMPREINTE_ESSAI)]
    assert _rapport(corpus)["consigne"] == {"chemin": str(fichier), "sha256": EMPREINTE_ESSAI,
                                            "prompt_version": "banc-consigne"}


def test_sans_consigne_le_banc_garde_celle_du_module(corpus, monkeypatch):
    import common
    import consigne_extraction
    from telemetry import llm
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    client = Espion(["Fleabag"])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: client)
    empreintes = _empreintes_d_etape(monkeypatch)

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1"]) == 0

    (appel,) = client.appels
    assert appel["system"].startswith("Tu es un assistant d'édition pour un site")
    assert appel["messages"][0]["content"].startswith(
        "Voici un extrait de transcription d'un épisode du podcast « Démo ».")
    # L'attendu est lu dans la source (revue du tour 1, F-7), pas rendu par le code testé.
    module = llm.prompt_sha256(consigne_extraction.SYSTEM_PROMPT, consigne_extraction.USER_TEMPLATE)
    assert module != EMPREINTE_ESSAI
    assert empreintes == [(module, module)]
    assert _rapport(corpus)["consigne"] == {"chemin": None, "sha256": module,
                                            "prompt_version": "recos-extraction-v6"}


@pytest.mark.parametrize("contenu, message", [
    ("{pas du json", "JSON"),
    ('["systeme", "gabarit"]', "objet"),
    ({"gabarit": GABARIT_ESSAI}, "systeme"),
    ({"systeme": SYSTEME_ESSAI}, "gabarit"),
    ({"systeme": "", "gabarit": GABARIT_ESSAI}, "systeme"),
    ({"systeme": SYSTEME_ESSAI, "gabarit": 3}, "gabarit"),
    ({"systeme": SYSTEME_ESSAI, "gabarit": "Podcast {podcast_title}"}, "{chunk}"),
    ({"systeme": SYSTEME_ESSAI, "gabarit": "{chunk} {inconnu}"}, "inconnu"),
    ({"systeme": SYSTEME_ESSAI, "gabarit": "{chunk} {"}, "gabarit"),
    # Revue du tour 1, F-1 : un accès d'attribut ou d'index sur le morceau levait AttributeError ou
    # TypeError, non captées : une trace à la place du message promis.
    ({"systeme": SYSTEME_ESSAI, "gabarit": "{chunk} {chunk.x}"}, "ne se formate pas"),
    ({"systeme": SYSTEME_ESSAI, "gabarit": "{chunk} {chunk[x]}"}, "ne se formate pas"),
])
def test_un_fichier_de_consigne_invalide_refuse_sans_rien_appeler(corpus, monkeypatch, caplog,
                                                                   contenu, message):
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: pytest.fail("aucun appel attendu"))
    fichier = _fichier_consigne(corpus, contenu)

    assert bm.main(["--source", SOURCE, "--modeles", "claude-opus-5-5", "--guid", "yt-1",
                    "--consigne", str(fichier)]) == 1

    assert message in caplog.text


def test_un_fichier_de_consigne_ecrit_avec_une_marque_d_ordre_des_octets_est_lu(corpus):
    # Revue du tour 1, F-2 : PowerShell 5.1 écrit un JSON en UTF-8 avec BOM ; `utf-8` seul le refusait.
    chemin = corpus / "consigne-bom.json"
    chemin.write_bytes(b"\xef\xbb\xbf" + json.dumps(
        {"systeme": SYSTEME_ESSAI, "gabarit": GABARIT_ESSAI}).encode("utf-8"))

    assert bm.charger_consigne(chemin) == {"systeme": SYSTEME_ESSAI, "gabarit": GABARIT_ESSAI}


def test_un_fichier_de_consigne_absent_refuse_sans_rien_appeler(corpus, monkeypatch, caplog):
    import common
    _episode(corpus, "yt-1", "2026-03-01", [("Fleabag", "validated")])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: pytest.fail("aucun appel attendu"))

    assert bm.main(["--source", SOURCE, "--guid", "yt-1",
                    "--consigne", str(corpus / "absent.json")]) == 1

    assert "absent.json" in caplog.text


def test_une_reponse_coupee_est_comptee_dans_le_rapport(corpus, monkeypatch):
    # Revue du banc, FAI-5 : une réponse coupée par le plafond ne doit pas passer pour « rien proposé ».
    import common
    _episode(corpus, "yt-1", "2026-03-01", [])
    monkeypatch.setattr(common, "make_anthropic_client", lambda: ClientBrut([[]], arret="max_tokens"))

    assert bm.main(["--source", SOURCE, "--modeles", "claude-fable-5-2", "--guid", "yt-1"]) == 0

    (resultat,) = _rapport(corpus)["resultats"]
    assert resultat["arrets"] == {"max_tokens": 1}
