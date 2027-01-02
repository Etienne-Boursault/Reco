"""La demande que la réécoute des bandeaux envoie au modèle, figée (PR-BANDEAUX-JUMELLE, B1, relecture 1 du plan, R-5).

Décision d'Étienne du 1/12/2026 (« R1 A » : la V2 reçoit la méthode de la V1). La consigne de la V2 (v5) garde la règle
« version » de la carte A du 30/11/2026, que la consigne de la V1 n'a pas : la réponse du modèle n'est donc pas garantie
identique à celle de la V1 (plan § 6.3). Ce test écrit en dur ce que le modèle reçoit, pour qu'un changement de la consigne
ou de l'indication se voie ici. Attendus recopiés à la main, jamais lus dans `consigne_extraction`. Client doublé : aucun
appel réel.
"""
from __future__ import annotations

import pytest

from _reecoute_fakes import (
    CITATION_FOLAMOUR,
    FOLAMOUR,
    INDICATION_FOLAMOUR,
    MODELE,
    Client,
    _bandeaux,
    _extrait,
    _reco,
    _reecouter,
    monter_depot,
)

depot = pytest.fixture(monter_depot)

SYSTEME = ("Tu es un assistant d'édition pour un site qui recense les œuvres recommandées dans des podcasts. "
           "Tu extrais UNIQUEMENT les recommandations réelles présentes dans la transcription fournie. Tu ne dois JAMAIS "
           "inventer d'information : si un champ est incertain ou absent, OMETS-le. Tu réponds exclusivement en JSON "
           "valide, sans texte autour.")
REGLE_VERSION = ("Une version précise d'une œuvre (une lecture à\nvoix haute, une reprise, une mise en scène) qu'un "
                 "intervenant conseille pour\nelle-même est une reco à part, attribuée à son interprète.")


def test_la_demande_de_la_reecoute_porte_le_systeme_la_regle_version_et_l_extrait_avec_son_indication(depot):
    _bandeaux(FOLAMOUR)
    client = Client([_reco("Docteur Folamour", CITATION_FOLAMOUR)])

    _reecouter(client)

    demande = client.appels[0]
    assert demande["model"] == MODELE
    assert demande["system"] == SYSTEME
    utilisateur = demande["messages"][0]
    assert utilisateur["role"] == "user" and len(demande["messages"]) == 1
    texte = utilisateur["content"]
    assert texte.startswith("Voici un extrait de transcription d'un épisode du podcast « Un Bon Moment ».\n"
                            "Les intervenants sont : ")
    assert REGLE_VERSION in texte  # R-5 : la V1 n'a pas cette règle, la V2 la garde
    assert 'Réponds avec un objet JSON de la forme : {"recos": [ ... ]} et RIEN d\'autre.' in texte
    # l'indication de l'écran est la première ligne de l'extrait, hors de la consigne : le reste est de la transcription
    assert _extrait(client)[0] == INDICATION_FOLAMOUR
    assert texte.count("[Indication, pas dans l'audio]") == 1
    assert texte.endswith("\n--- FIN DE L'EXTRAIT ---\n")
