"""
Tests de `tools/consigne_extraction.py` (PR-EXTRACTION, T3a) : la règle « version » (carte A,
30/11/2026), l'absence de tout texte de S6-E11 dans la consigne, le gabarit rendu et la
construction unique (P11). Aucun test ne joue un modèle ni le réseau.
"""

from __future__ import annotations

import json
import re
from types import SimpleNamespace
from unittest.mock import MagicMock

import consigne_extraction as ce
import eval_local_llm as ell
import extract_recos
import extraction_mesures
from telemetry import llm

TYPES = {"film", "livre", "autre"}


def _rendu(chunk: str = "texte") -> tuple[str, str]:
    return ce.consigne("Un Bon Moment", "Alice, Bob", chunk, TYPES)


def test_la_regle_version_est_dans_la_consigne():
    _, user = _rendu()
    assert "version précise" in user
    assert "interprète" in user
    assert "une reco à part" in user
    # La règle est exactement la phrase mesurée le 30/11 (5/5), sans exemple : l'exemple d'un livre audio
    # n'a pas été mesuré et décrit presque la cible manquée de S6-E11 (revue du tour 1, F-9 ; risque P8).
    phrase = ("Une version précise d'une œuvre (une lecture à voix haute, une reprise, une mise en "
              "scène) qu'un intervenant conseille pour elle-même est une reco à part, attribuée à "
              "son interprète.")
    assert phrase in " ".join(user.split())
    assert "Exemple" not in user
    # La règle prolonge la définition d'une reco, elle ne vit pas ailleurs dans le gabarit.
    assert user.index("invite à découvrir/suivre.") < user.index("version précise") < user.index("Types possibles")


def test_aucun_nom_des_episodes_de_rejeu_dans_la_consigne():
    # Les noms et les tournures de S6-E11 (servi au rejeu ; La Veillée y est proposée) et de S6-E07 (la validée
    # perdue Luke Littler, d'après quoi la v4 a été écrite) : la règle doit être générale. Un autre épisode n'est
    # pas gardé.
    systeme, user = _rendu()
    tout = (systeme + user + ce.USER_TEMPLATE).lower()
    # Les noms se cherchent en mots entiers (F-8 : « beaucoup » ou « beauté » ne sont pas « Beau »),
    # les tournures de plusieurs mots telles quelles.
    noms = ["Babel", "Borges", "Baud", "Beau", "Karma", "streamer", "Littler", "Veillée"]
    tournures = ["Histoires de nuit", "allez voir", "en mieux"]
    trouves = [n for n in noms if re.search(rf"\b{re.escape(n.lower())}\b", tout)]
    trouves += [t for t in tournures if t.lower() in tout]
    assert trouves == []


def test_les_accolades_du_gabarit_sont_rendues_et_aucun_champ_ne_reste():
    _, user = _rendu("le chunk")
    assert '{"recos": [ ... ]}' in user and '{{' not in user
    assert "Un Bon Moment" in user and "Alice, Bob" in user and "le chunk" in user
    assert "un parmi autre, film, livre." in user  # types triés
    for champ in ("{chunk}", "{hosts}", "{podcast_title}", "{types}", "{noms}"):
        assert champ not in user


def test_la_v6_demande_citations_strictes_appels_a_agir_et_kind():
    # « PISTES A » et « CITATIONS B » (26/12/2026), mesurées dans la V1 sur S6-E08 à S6-E13 (PR V1 #295).
    _, user = _rendu()
    assert "CITATIONS" in user and "simple référence" in user and "En cas de doute" in user
    assert "APPELS À AGIR" in user and "listes électorales" in user
    assert '"kind"' in user and "NOMS DÉJÀ VALIDÉS" in user
    assert user.index("CITATIONS") < user.index("Pour CHAQUE reco")


def test_les_noms_valides_arrivent_dans_la_consigne_et_sans_liste_elle_le_dit():
    noms = "Noms : Pierre Hillairet ; {pas un champ}."
    avec = ce.consigne("Démo", "A, B", "le chunk", TYPES, noms=noms)[1]
    assert noms in avec and "pas de liste" not in avec
    assert "pas de liste" in ce.consigne("Démo", "A, B", "le chunk", TYPES)[1]


def test_les_noms_valides_passent_par_les_adaptateurs():
    noms = "Noms : Témoin."
    args = ("Démo", "A, B", "le chunk")
    params = extract_recos._request_params("claude-opus-5", *args, noms=noms)
    assert noms in params["messages"][0]["content"]
    client = MagicMock()
    client.chat.completions.create.return_value = _reponse_openai()
    extract_recos._OpenAIExtractor(client).extract("gpt-4o-mini", *args, noms=noms)
    assert noms in client.chat.completions.create.call_args.kwargs["messages"][1]["content"]
    anthropic = MagicMock(spec=["messages"])
    anthropic.messages.create.return_value = SimpleNamespace(
        content=[SimpleNamespace(type="text", text='{"recos": []}')],
        usage=SimpleNamespace(input_tokens=1, output_tokens=1))
    extract_recos._call_llm(anthropic, "claude-opus-5", *args, noms=noms)
    assert noms in anthropic.messages.create.call_args.kwargs["messages"][0]["content"]


def _reponse_openai():
    choix = SimpleNamespace(message=SimpleNamespace(content=json.dumps({"recos": []})))
    return SimpleNamespace(choices=[choix])


def test_une_seule_construction_pour_l_appel_et_l_adaptateur_openai():
    attendu_sys, attendu_user = ce.consigne("Démo", "A, B", "le chunk", extract_recos.VALID_TYPES)
    params = extract_recos._request_params("claude-opus-5", "Démo", "A, B", "le chunk")
    assert params["system"] == attendu_sys
    assert params["messages"] == [{"role": "user", "content": attendu_user}]

    client = MagicMock()
    client.chat.completions.create.return_value = _reponse_openai()
    extract_recos._OpenAIExtractor(client).extract("gpt-4o-mini", "Démo", "A, B", "le chunk")
    messages = client.chat.completions.create.call_args.kwargs["messages"]
    assert messages == [{"role": "system", "content": attendu_sys},
                        {"role": "user", "content": attendu_user}]


def test_une_consigne_modifiee_dans_le_module_atteint_les_appels_et_l_empreinte(monkeypatch):
    avant = extraction_mesures.empreinte_prompt()
    assert avant == llm.prompt_sha256(ce.SYSTEM_PROMPT, ce.USER_TEMPLATE)
    monkeypatch.setattr(ce, "USER_TEMPLATE", ce.USER_TEMPLATE + "\nNouvelle règle.")
    assert extraction_mesures.empreinte_prompt() != avant
    params = extract_recos._request_params("claude-opus-5", "Démo", "A, B", "x")
    assert "Nouvelle règle." in params["messages"][0]["content"]


def test_le_banc_local_passe_par_la_construction_unique(monkeypatch):
    # Revue du tour 1, F-6 : un `USER_TEMPLATE.format` local dans `eval_local_llm` laisserait la règle
    # de la consigne hors de ce banc sans rougir. Un faux `consigne` rend des textes que rien d'autre
    # ne produit ; sans faux, le texte envoyé est celui du module, préfixe `/no_think` compris.
    envoyes = []
    monkeypatch.setattr(ell, "_chat_completion",
                        lambda base_url, model, system, user, timeout, max_tokens:
                        envoyes.append((system, user)) or "{}")
    vus = []

    def faux(podcast_title, hosts, chunk, types, *a, **k):
        vus.append((podcast_title, hosts, chunk, set(types)))
        return "SYSTEME-FAUX", "UTILISATEUR-FAUX"

    with monkeypatch.context() as m:
        m.setattr(ell, "consigne", faux)
        ell._extract_chunk("http://x/v1", "m", "Démo", "A, B", "texte", 5, 10)
    assert vus == [("Démo", "A, B", "texte", set(extract_recos.VALID_TYPES))]
    assert envoyes[0][0].startswith("SYSTEME-FAUX")
    assert envoyes[0][1] == "/no_think\nUTILISATEUR-FAUX"

    ell._extract_chunk("http://x/v1", "m", "Démo", "A, B", "texte", 5, 10)
    attendu_sys, attendu_user = ce.consigne("Démo", "A, B", "texte", extract_recos.VALID_TYPES)
    assert envoyes[1][0].startswith(attendu_sys)
    assert envoyes[1][1] == "/no_think\n" + attendu_user
