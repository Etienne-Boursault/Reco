"""
Tests de `tools/consigne_extraction.py` : la consigne de l'extraction vit dans son propre module.
Les empreintes ci-dessous sont écrites en dur : elles ne sortent jamais du code testé, et un
changement de la consigne les fait échouer. Calculées sur la consigne v1 lors de son déplacement
(1/12/2026), puis recalculées pour la v3 (26/12/2026, « PISTES A » et « CITATIONS B »), dont le
contenu est vérifié à part. Aucun test ne joue un modèle ni le réseau.
"""

from __future__ import annotations

import hashlib
import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import banc_modeles
import consigne_extraction as ce
import eval_local_llm as ell
import extract_recos
import extraction_mesures
from telemetry import llm

# Gabarit système + gabarit utilisateur, tels que la télémétrie les empreint (`llm.prompt_sha256`).
EMPREINTE_GABARITS = "2454d8ebff64b6489f715d20061b9c116ed79d2e30988632f2a3281ad7e94daa"
# Ce qui part vraiment : [système, utilisateur] rendus pour ("Démo", "A, B", "le chunk"), en JSON.
EMPREINTE_ENVOYE_ANTHROPIC = "2197044f5d27d7b5f16969ed8587c93a698074dbdb3a6f927b30cd1853faf1ac"
# Les `messages` de l'adaptateur OpenAI (système puis utilisateur), pour les mêmes arguments.
EMPREINTE_ENVOYE_OPENAI = "d5d819628d925f10c5a41977bfc66ddd92b5e2fb1da18b8a5fb98d87fb95c771"
# Le (système, utilisateur) du banc local, préfixe `/no_think` et suffixe du système compris.
EMPREINTE_ENVOYE_BANC_LOCAL = "2ed8517957f34b2e2eef324b1e0dde4539279e78bf1bd9943806cde96898d8f5"

ARGS = ("Démo", "A, B", "le chunk")


def _sha(valeur) -> str:
    return hashlib.sha256(json.dumps(valeur, ensure_ascii=False).encode()).hexdigest()


def _reponse_openai():
    choix = SimpleNamespace(message=SimpleNamespace(content=json.dumps({"recos": []})))
    return SimpleNamespace(choices=[choix])


def _messages_openai():
    client = MagicMock()
    client.chat.completions.create.return_value = _reponse_openai()
    extract_recos._OpenAIExtractor(client).extract("gpt-4o-mini", *ARGS)
    return client.chat.completions.create.call_args.kwargs["messages"]


def _envoye_banc_local(monkeypatch):
    envoyes = []
    monkeypatch.setattr(ell, "_chat_completion",
                        lambda *a, **k: (envoyes.append(a), json.dumps({"recos": []}))[1])
    ell._extract_chunk("http://x/v1", "m", *ARGS, 5, 100)
    return envoyes[0][2:4]  # (système, utilisateur)


def test_les_gabarits_gardent_leur_empreinte():
    assert llm.prompt_sha256(ce.SYSTEM_PROMPT, ce.USER_TEMPLATE) == EMPREINTE_GABARITS
    assert extraction_mesures.empreinte_prompt() == EMPREINTE_GABARITS


def test_la_version_passe_a_la_v3():
    assert ce.version() == "recos-extraction-v3"
    config = extraction_mesures.configuration("anthropic", "claude-opus-5", "sync")
    assert config["prompt_version"] == "recos-extraction-v3"
    assert extraction_mesures.champs_etape("anthropic", "claude-opus-5", "sync")[
        "prompt_version"] == "recos-extraction-v3"


def test_la_v3_demande_citations_strictes_appels_a_agir_et_kind():
    """« PISTES A » et « CITATIONS B » (26/12/2026) : mesurées sur S6-E08 à S6-E13."""
    user = ce.consigne(*ARGS, extract_recos.VALID_TYPES)[1]
    assert "CITATIONS" in user and "simple référence" in user and "En cas de doute" in user
    assert "APPELS À AGIR" in user and "listes électorales" in user
    assert '"kind"' in user and "NOMS DÉJÀ VALIDÉS" in user
    assert user.index("CITATIONS") < user.index("Pour CHAQUE reco")


def test_les_noms_valides_arrivent_dans_la_consigne_et_sans_liste_elle_le_dit():
    noms = "Noms : Pierre Hillairet ; {pas un champ}."
    user = ce.consigne(*ARGS, extract_recos.VALID_TYPES, noms=noms)[1]
    assert noms in user
    assert "pas de liste" in ce.consigne(*ARGS, extract_recos.VALID_TYPES)[1]


def test_les_noms_valides_passent_par_les_adaptateurs():
    noms = "Noms : Témoin."
    params = extract_recos._request_params("claude-opus-5", *ARGS, noms=noms)
    assert noms in params["messages"][0]["content"]
    client = MagicMock()
    client.chat.completions.create.return_value = _reponse_openai()
    extract_recos._OpenAIExtractor(client).extract("gpt-4o-mini", *ARGS, noms=noms)
    assert noms in client.chat.completions.create.call_args.kwargs["messages"][1]["content"]
    anthropic = MagicMock(spec=["messages"])
    anthropic.messages.create.return_value = SimpleNamespace(
        content=[SimpleNamespace(type="text", text='{"recos": []}')],
        usage=SimpleNamespace(input_tokens=1, output_tokens=1))
    extract_recos._call_llm(anthropic, "claude-opus-5", *ARGS, noms=noms)
    assert noms in anthropic.messages.create.call_args.kwargs["messages"][0]["content"]


def test_le_texte_envoye_a_anthropic_n_a_pas_change():
    params = extract_recos._request_params("claude-opus-5", *ARGS)
    assert _sha([params["system"], params["messages"][0]["content"]]) == EMPREINTE_ENVOYE_ANTHROPIC
    assert params["messages"][0]["role"] == "user"


def test_le_texte_envoye_a_openai_n_a_pas_change():
    assert _sha(_messages_openai()) == EMPREINTE_ENVOYE_OPENAI


def test_le_texte_envoye_par_le_banc_local_n_a_pas_change(monkeypatch):
    assert _sha(list(_envoye_banc_local(monkeypatch))) == EMPREINTE_ENVOYE_BANC_LOCAL


def test_consigne_rend_le_systeme_et_l_utilisateur_formates():
    systeme, user = ce.consigne(*ARGS, extract_recos.VALID_TYPES)
    assert systeme == ce.SYSTEM_PROMPT
    assert _sha([systeme, user]) == EMPREINTE_ENVOYE_ANTHROPIC
    for champ in ("{chunk}", "{hosts}", "{podcast_title}", "{types}"):
        assert champ not in user
    assert '{"recos": [ ... ]}' in user and "{{" not in user
    assert ("un parmi album, artiste, autre, bd, film, jeu, lieu, livre, musique, podcast, "
            "serie, spectacle, video.") in user  # types triés


def test_un_gabarit_modifie_atteint_les_quatre_appelants_et_l_empreinte(monkeypatch):
    monkeypatch.setattr(ce, "USER_TEMPLATE", ce.USER_TEMPLATE + "\nNouvelle règle.")
    assert extraction_mesures.empreinte_prompt() != EMPREINTE_GABARITS
    params = extract_recos._request_params("claude-opus-5", *ARGS)
    assert "Nouvelle règle." in params["messages"][0]["content"]
    assert "Nouvelle règle." in _messages_openai()[1]["content"]
    assert "Nouvelle règle." in _envoye_banc_local(monkeypatch)[1]


def test_request_params_garde_son_nom_et_le_banc_l_utilise_tel_quel():
    # Le README de l'hôte appelle `extract_recos._request_params` ; le banc le réimporte de là.
    assert banc_modeles._request_params is extract_recos._request_params
    params = extract_recos._request_params("claude-opus-5", *ARGS)
    assert set(params) >= {"model", "max_tokens", "system", "messages", "output_config"}


def test_une_ligne_de_bandeau_dans_l_extrait_ne_change_pas_la_consigne():
    """Décision du 1/12/2026 (14 h 38) : la consigne n'a plus de paragraphe pour les bandeaux de l'écran."""
    chunk = "le chunk [00:00:15] [À L'ÉCRAN] Fiascorama — DISPONIBLE SUR TV"
    assert (ce.consigne("Démo", "A, B", chunk, extract_recos.VALID_TYPES)[1]
            == ce.consigne(*ARGS, extract_recos.VALID_TYPES)[1].replace("le chunk", chunk))
