"""Doublures et aides des tests de la réécoute des bandeaux (`test_reecoute_bandeaux*.py`) : le client du modèle,
la source, l'épisode `yt-a`, les cartes. Aucun appel réel."""
from __future__ import annotations

import json
from types import SimpleNamespace

import bandeaux_v1
import common
import liens_avant_relecture
import reecoute_bandeaux as rb

SOURCE = "demo-source"
GUID = "yt-a"
MODELE = "claude-opus-5-5"
SECOURS = "claude-sonnet-5-5"

# S6-E11 : Docteur Folamour à 00:14:42, Rumours à 00:15:00, De Gaulle à 00:26:39 ; une phrase de Dune loin de tout.
TRANSCRIPTION = """\
[00:13:19] Je te le demande.
[00:14:21] Mais vous présentez le film Jupiter qui sort le 18 novembre au cinéma.
[00:14:42] Et là, on rentre dans un thriller, un huis clos un peu à la Docteur Strangelove, à Docteur Folamour justement,
[00:14:47] ce côté un peu bunker et il a des décisions à prendre.
[00:14:54] On est loin du président de Rumors.
[00:15:00] C'était la satire Rumors.
[00:15:01] C'était une satire sur un G7 Apocalypse.
[00:15:21] Dernière ligne de la fenêtre.
[00:15:22] Juste après la fenêtre.
[00:26:36] C'est génial. Et c'est aussi une continuité avec...
[00:26:39] Il y a eu le succès énorme de De Gaulle, là, en salle.
[00:26:42] Et c'est un héritage de ça aussi, depuis Yalta, depuis la seconde guerre mondiale,
[00:40:00] Dune, un film immense que j'ai adoré voir hier soir, vraiment.
"""
INDICATION_FOLAMOUR = (
    "[Indication, pas dans l'audio] L'écran affiche « DOCTEUR FOLAMOUR 7 » à 00:14:49. Cherche dans cet extrait "
    "l'œuvre que l'écran affiche, même si elle n'est que citée ou comparée ; elle peut être dite par son titre "
    "anglais ou par un titre approximatif. Donne son titre exact, en français s'il existe. La citation est la "
    "phrase où l'œuvre est nommée. Ajoute le champ « dit » : les mots exacts, copiés de la citation, par lesquels "
    "l'œuvre y est nommée (son titre anglais, ou un titre inexact).")
LIGNE_FOLAMOUR = ("[00:14:42] Et là, on rentre dans un thriller, un huis clos un peu à la Docteur Strangelove, "
                  "à Docteur Folamour justement,")
CITATION_FOLAMOUR = "un huis clos un peu à la Docteur Strangelove, à Docteur Folamour justement,"
CITATION_RUMOURS = "C'était la satire Rumors. C'était une satire sur un G7 Apocalypse."
CITATION_GAULLE = "Il y a eu le succès énorme de De Gaulle, là, en salle."
CITATION_DUNE = "Dune, un film immense que j'ai adoré voir hier soir, vraiment."

FOLAMOUR = {"debut": 889, "fin": 891, "titre": "DOCTEUR FOLAMOUR 7", "acces": "VOD"}
RUMOURS = {"debut": 898, "fin": 900, "titre": "RUMOURS, NUIT BLANCHE AU SOMMET", "acces": "VOD"}
GAULLE = {"debut": 1603, "fin": 1605, "titre": "LA BATAILLE DE GAULLE", "acces": "AU CINEMA"}


class Introuvable(Exception):
    status_code = 404


class Client:
    """Anthropic : une réponse par appel (liste de recos, texte brut ou exception) ; garde les paramètres reçus."""

    def __init__(self, *reponses):
        self.reponses = list(reponses)
        self.appels = []
        self.models = SimpleNamespace()
        self.messages = SimpleNamespace(create=self._creer)

    def _creer(self, **params):
        self.appels.append(params)
        reponse = self.reponses.pop(0)
        if isinstance(reponse, Exception):
            raise reponse
        texte = reponse if isinstance(reponse, str) else json.dumps({"recos": reponse})
        return SimpleNamespace(
            id="msg_1", content=[SimpleNamespace(type="text", text=texte)],
            usage=SimpleNamespace(input_tokens=100, output_tokens=10, cache_read_input_tokens=0,
                                  cache_creation_input_tokens=0))


def _reco(titre, citation, minutage="00:00:00", dit=None):
    return {"title": titre, "type": "film", "quote": citation, "timestamp": minutage, **({"dit": dit} if dit else {})}


def monter_depot(tmp_path, monkeypatch):
    """Un épisode `yt-a` transcrit, une source « Un Bon Moment », l'interrupteur mis, aucun bandeau ni carte."""
    monkeypatch.setenv(bandeaux_v1.VARIABLE, "1")
    monkeypatch.setattr(liens_avant_relecture, "_passes_par_defaut", list)  # aucun réseau pour les liens des cartes
    for nom, sous in (("SOURCES_DIR", "sources"), ("EPISODES_DIR", "episodes"), ("RECOS_DIR", "recos"),
                      ("OUTPUT_DIR", "output"), ("TRANSCRIPTS_DIR", "output/transcripts"),
                      ("AUDIO_DIR", "output/audio")):
        monkeypatch.setattr(common, nom, tmp_path / sous)
    _source("Un Bon Moment")
    (tmp_path / "episodes" / SOURCE).mkdir(parents=True)
    (tmp_path / "episodes" / SOURCE / f"{GUID}.json").write_text(json.dumps({
        "sourceId": SOURCE, "guid": GUID, "title": "Titre yt-a", "season": 6, "transcriptStatus": "auto",
        "transcriptSource": "youtube"}), encoding="utf-8")
    _transcription(TRANSCRIPTION)
    return tmp_path


def _source(titre):
    common.SOURCES_DIR.mkdir(parents=True, exist_ok=True)
    (common.SOURCES_DIR / f"{SOURCE}.json").write_text(
        json.dumps({"id": SOURCE, "title": titre, "recoPrefix": "ds", "hosts": ["Kyan", "Navo"]}), encoding="utf-8")


def _transcription(texte):
    chemin = common.transcript_path_for(SOURCE, GUID)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(texte, encoding="utf-8")


def _bandeaux(*lus):
    chemin = common.bandeaux_path_for(SOURCE, GUID)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps({"v": 1, "etat": "lu", "bandeaux": list(lus)}), encoding="utf-8")


def _carte(nom, rid, titre, minutage, **champs):
    dossier = common.recos_dir_for(SOURCE)
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / f"{nom}.json"
    chemin.write_text(json.dumps({"id": rid, "sourceId": SOURCE, "episodeGuid": GUID, "title": titre,
                                  "timestamp": minutage, "status": "draft", **champs}), encoding="utf-8")
    return chemin


def _fiches():
    return {p.name: json.loads(p.read_text(encoding="utf-8"))
            for p in sorted(common.recos_dir_for(SOURCE).glob("*.json"))}


def _reecouter(client, secours=None):
    return rb.reecouter_episode(SOURCE, GUID, client, MODELE, secours)


def _extrait(client, appel=0):
    contenu = client.appels[appel]["messages"][0]["content"]
    return contenu.split("--- TRANSCRIPTION (extrait) ---\n")[1].split("\n--- FIN DE L'EXTRAIT ---")[0].split("\n")
