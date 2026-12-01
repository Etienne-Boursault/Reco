"""
Tests de `tools/consigne_extraction.py` : la consigne de l'extraction vit dans son propre module,
sans avoir changé d'un octet. Les empreintes ci-dessous ont été calculées sur le code d'avant le
déplacement (quand la consigne vivait dans `extract_recos.py`) et écrites en dur : elles ne
sortent jamais du code testé. Aucun test ne joue un modèle ni le réseau.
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
EMPREINTE_GABARITS = "dca04b7f6484b6445afbf9894fe543ae3fdc09773354479eba1a64dd85071bcc"
# Ce qui part vraiment : [système, utilisateur] rendus pour ("Démo", "A, B", "le chunk"), en JSON.
EMPREINTE_ENVOYE_ANTHROPIC = "c2944f7d09ec2265fee4ff19ada1f08d954a3c040a2bffaae97ca57ed7fe4498"
# Les `messages` de l'adaptateur OpenAI (système puis utilisateur), pour les mêmes arguments.
EMPREINTE_ENVOYE_OPENAI = "ef00730df13483efd9fb295e13eca47ce1eb17d136b4a1342795e11b22bf706f"
# Le (système, utilisateur) du banc local, préfixe `/no_think` et suffixe du système compris.
EMPREINTE_ENVOYE_BANC_LOCAL = "e41bbb4f7a8984c0b25750b72e2e340e3b6aa6774ee8449ad7e6d086f61300f9"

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


def test_les_gabarits_ont_la_meme_empreinte_qu_avant_le_deplacement():
    assert llm.prompt_sha256(ce.SYSTEM_PROMPT, ce.USER_TEMPLATE) == EMPREINTE_GABARITS
    assert extraction_mesures.empreinte_prompt() == EMPREINTE_GABARITS


def test_la_version_reste_la_v1():
    assert ce.version() == "recos-extraction-v1"
    config = extraction_mesures.configuration("anthropic", "claude-opus-5", "sync")
    assert config["prompt_version"] == "recos-extraction-v1"
    assert extraction_mesures.champs_etape("anthropic", "claude-opus-5", "sync")[
        "prompt_version"] == "recos-extraction-v1"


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


# ===== le paragraphe des bandeaux (PR-BANDEAUX-V1, B4b) ======================
# Règle de calcul, la même dans les deux dépôts : le texte du paragraphe tel qu'il figure dans le gabarit
# (de « Une ligne « [À L'ÉCRAN] » » à « …jamais une ligne « [À L'ÉCRAN] ». », six lignes séparées par « \n », sans
# saut de ligne final), encodé en UTF-8, haché en SHA-256. Valeur calculée sur le gabarit de la V2.
EMPREINTE_PARAGRAPHE_BANDEAUX = "97dce534d6cab7311a29c44b6898d8d5216d04df2a217fa4c162f291dc84b50e"
LIGNE_ECRAN = "[00:00:15] [À L'ÉCRAN] Fiascorama — DISPONIBLE SUR TV"


def test_le_paragraphe_des_bandeaux_est_celui_de_la_v2():
    paragraphe = ce.PARAGRAPHE_BANDEAUX
    assert hashlib.sha256(paragraphe.encode("utf-8")).hexdigest() == EMPREINTE_PARAGRAPHE_BANDEAUX
    assert paragraphe.count("\n") == 5 and not paragraphe.endswith("\n")


def test_le_paragraphe_n_est_pose_que_pour_un_extrait_qui_porte_un_bandeau():
    sans = ce.consigne(*ARGS, extract_recos.VALID_TYPES)[1]
    avec = ce.consigne("Démo", "A, B", "le chunk " + LIGNE_ECRAN, extract_recos.VALID_TYPES)[1]
    assert ce.PARAGRAPHE_BANDEAUX not in sans and "[À L'ÉCRAN]" not in sans
    assert ce.PARAGRAPHE_BANDEAUX in avec
    # Entre la règle des coquilles et le format du podcast, comme dans la V2 ; rien d'autre ne change.
    assert avec.index("FORME OFFICIELLE correcte") < avec.index(ce.PARAGRAPHE_BANDEAUX) < avec.index("FORMAT du podcast")
    assert avec.replace(ce.PARAGRAPHE_BANDEAUX + "\n\n", "") == sans.replace("le chunk", "le chunk " + LIGNE_ECRAN)


def test_les_trois_appelants_posent_le_paragraphe_pour_un_extrait_a_bandeau():
    chunk = f"[00:00:10] dix\n{LIGNE_ECRAN}"
    params = extract_recos._request_params("claude-opus-5", "Démo", "A, B", chunk)
    assert ce.PARAGRAPHE_BANDEAUX in params["messages"][0]["content"]
    client = MagicMock()
    client.chat.completions.create.return_value = _reponse_openai()
    extract_recos._OpenAIExtractor(client).extract("gpt-4o-mini", "Démo", "A, B", chunk)
    assert ce.PARAGRAPHE_BANDEAUX in client.chat.completions.create.call_args.kwargs["messages"][1]["content"]


def test_la_version_et_l_empreinte_suivent_les_bandeaux_joints():
    assert ce.version() == ce.version(False) == "recos-extraction-v1"
    assert ce.version(True) == "recos-extraction-v2"
    assert extraction_mesures.empreinte_prompt(True) != EMPREINTE_GABARITS
    assert extraction_mesures.empreinte_prompt(True) == llm.prompt_sha256(ce.SYSTEM_PROMPT, ce.gabarit(True))
    for fabrique in (extraction_mesures.champs_etape, extraction_mesures.configuration):
        sans = fabrique("anthropic", "claude-opus-5", "sync")
        avec = fabrique("anthropic", "claude-opus-5", "sync", True)
        assert (sans["prompt_version"], sans["prompt_sha256"]) == ("recos-extraction-v1", EMPREINTE_GABARITS)
        assert avec["prompt_version"] == "recos-extraction-v2"
        assert avec["prompt_sha256"] == extraction_mesures.empreinte_prompt(True)
