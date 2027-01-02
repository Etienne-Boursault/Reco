"""Tests de la passe groupée « Podcasts et YouTube » (T2 de la PR « liens à la source », plan § 3 et § 6).

Le disque est réel (`tmp_path`), les sources sont des doubles qui notent leurs appels : aucun réseau. Aucun test
voisin à étendre : `test_passe_liens.py` éprouve la boucle, pas le groupement, le précédent ni la panne. L'horloge
est injectée (F15) ; les attendus sont écrits en dur (F6).
"""
from __future__ import annotations

import contextlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import sources_liens as sl
import wikidata_matching as wm
from _liens_fakes import ecrire_reco, lire

JOUR = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)
PODCAST = "https://podcasts.apple.com/fr/podcast/pause/id1"


def lien(url: str = PODCAST) -> wm.Lien:
    return wm.Lien("apple-podcasts", "streaming", "neutral", "Apple Podcasts", url)


class Double:
    """Une source qui répond selon le titre, et note ses appels : (titre, créateur, type)."""

    def __init__(self, reponses: dict[str, wm.Resolution], defaut: wm.Resolution | None = None):
        self.reponses, self.appels, self.defaut = reponses, [], defaut

    def __call__(self, _session, titre, createur, type_, _externes=None):
        self.appels.append((titre, createur, type_))
        return self.reponses.get(titre) or self.defaut or wm.Resolution((), wm.RAISON_NO_ENTITY)


def source(double: Double, nom: str = "Apple Podcasts", types=("podcast",),
           plateforme: str = "podcasts.apple.com") -> sl.Source:
    return sl.Source(nom, types, plateforme, double, {types[0]: f"aucun {types[0]} sûr"})


def carte(rid: str, titre: str, *, types=("podcast",), createur: str | None = "Alexandre Mars", links=()) -> dict:
    return {"id": rid, "title": titre, "creator": createur, "types": list(types), "status": "validated",
            "links": list(links)}


@pytest.fixture()
def racine(tmp_path: Path) -> Path:
    return tmp_path / "recos"


def jouer(racine: Path, sources, tmp_path: Path, *, quand: datetime = JOUR, apply: bool = True,
          ids: set[str] | None = None):
    return sl.run(root=racine, session=object(), source="src", ids=ids or set(), apply=apply, sources=sources,
                  precedent=tmp_path / "precedents.json", maintenant=lambda: quand)


def test_une_carte_visee_est_cherchee_avec_son_titre_son_createur_et_son_type_et_recoit_le_lien(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "PAUSE"))
    double = Double({"PAUSE": wm.Resolution((lien(),), wm.RAISON_OK, "titre+auteur")})

    rapport = jouer(racine, [source(double)], tmp_path)

    assert double.appels == [("PAUSE", "Alexandre Mars", "podcast")]
    assert rapport.servies == {"p-1"} and rapport.liens_poses == 1
    assert [x["url"] for x in lire(racine / "src" / "p-1.json")["links"]] == [PODCAST]


def test_la_recherche_ne_prend_pas_pour_contexte_une_chaine_que_l_editeur_a_rejetee(racine, tmp_path):
    """Revue, dernier tour (14/12) : la purge garde l'identifiant d'une chaîne rejetée par `/channel/<id>` (il porte
    le rejet) ; la recherche de vidéo ne s'en sert pas. Une chaîne non rejetée reste le contexte."""
    ident = "UC" + "b" * 22
    vus: dict[str, object] = {}

    def chercher(_session, titre, _createur, _type, externes=None):
        vus[titre] = externes
        return wm.Resolution((), wm.RAISON_NO_ENTITY)

    for rid, titre, rejets in (("v-1", "Rejetée", ["https://www.youtube.com/channel/" + ident]),
                               ("v-2", "Gardée", ["https://www.youtube.com/@autre"])):
        ecrire_reco(racine, "src", {**carte(rid, titre, types=("video",)), "linksRejected": rejets,
                                    "externalIds": {"youtubeChannelId": ident, "tmdb": 7}})

    jouer(racine, [source(chercher, "YouTube", ("video",), "youtube.com")], tmp_path)

    assert vus == {"Rejetée": {"tmdb": 7}, "Gardée": {"youtubeChannelId": ident, "tmdb": 7}}


def test_une_carte_deja_pourvue_ou_d_un_autre_type_n_est_pas_visee_et_ne_compte_pas(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "Déjà", links=[{"url": "https://podcasts.apple.com/fr/podcast/x/id9"}]))
    ecrire_reco(racine, "src", carte("l-1", "Un livre", types=("livre",)))
    double = Double({})

    rapport = jouer(racine, [source(double)], tmp_path)

    assert double.appels == [] and rapport.vues == 0 and rapport.cas == []


def test_une_carte_refusee_n_est_pas_cherchee_pendant_30_jours_puis_l_est_de_nouveau(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "Encore"))
    double = Double({})

    premier = jouer(racine, [source(double)], tmp_path)
    second = jouer(racine, [source(double)], tmp_path, quand=JOUR + timedelta(days=29))
    assert len(double.appels) == 1  # le précédent tient, et le fichier garde la raison
    assert premier.cherchees == {("podcast", "p-1")} and second.cherchees == frozenset()  # R3 : passée sur un précédent = pas cherchée
    brut = (tmp_path / "precedents.json").read_bytes()
    assert b"\r" not in brut  # F13 : écrit en LF, sur Windows comme sur Linux
    assert json.loads(brut)["Apple Podcasts|p-1"]["raison"] == "no-entity"

    jouer(racine, [source(double)], tmp_path, quand=JOUR + timedelta(days=31))
    assert len(double.appels) == 2


@pytest.mark.parametrize("champ,valeur", [("title", "Encore, corrigé"), ("creator", "Un autre"),
                                          ("types", ["podcast", "autre"]), ("quote", "Le live à Montreux"),
                                          ("externalIds", {"youtubeChannelId": "UC" + "a" * 22})])  # R2 : l'id aussi
def test_une_carte_corrigee_par_l_editeur_est_cherchee_malgre_le_precedent(racine, tmp_path, champ, valeur):
    chemin = ecrire_reco(racine, "src", carte("p-1", "Encore"))
    double = Double({})
    jouer(racine, [source(double)], tmp_path)

    doc = lire(chemin)
    doc[champ] = valeur
    chemin.write_text(json.dumps(doc), encoding="utf-8")
    jouer(racine, [source(double)], tmp_path)

    assert len(double.appels) == 2


@pytest.mark.parametrize("raison", [wm.RAISON_HTTP_ERROR, wm.RAISON_UNREADABLE])
def test_une_panne_ou_une_reponse_illisible_n_est_jamais_retenue_au_precedent(racine, tmp_path, raison):
    ecrire_reco(racine, "src", carte("p-0", "Refusé"))  # un refus avant : le fichier existe, la panne n'y entre pas
    ecrire_reco(racine, "src", carte("p-1", "Encore"))
    double = Double({"Refusé": wm.Resolution((), wm.RAISON_NO_ENTITY)},
                    defaut=wm.Resolution((), raison, detail="iTunes Search n'a pas répondu"))

    for _ in range(2):
        with contextlib.suppress(sl.PanneDeSource):
            jouer(racine, [source(double)], tmp_path)

    assert [a[0] for a in double.appels] == ["Refusé", "Encore", "Encore"]
    assert list(json.loads((tmp_path / "precedents.json").read_text(encoding="utf-8"))) == ["Apple Podcasts|p-0"]


def test_une_panne_arrete_sa_source_garde_les_liens_et_les_refus_et_dit_le_compte(racine, tmp_path):
    for rid, titre in (("p-1", "Refusé"), ("p-2", "Posé"), ("p-3", "Panne"), ("p-4", "Jamais cherché")):
        ecrire_reco(racine, "src", carte(rid, titre))
    double = Double({"Posé": wm.Resolution((lien(),), wm.RAISON_OK, "titre"),
                     "Panne": wm.Resolution((), wm.RAISON_HTTP_ERROR, detail="iTunes Search n'a pas répondu")})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(racine, [source(double)], tmp_path)

    assert str(exc.value) == "Apple Podcasts : iTunes Search n'a pas répondu ; 1 lien(s) posé(s) avant"
    assert exc.value.cherchees == {("podcast", "p-1"), ("podcast", "p-2")}  # R3 : la carte en panne n'a pas été cherchée, ni « Jamais cherché »
    assert [a[0] for a in double.appels] == ["Refusé", "Posé", "Panne"]  # « Jamais cherché » : source arrêtée
    assert [x["url"] for x in lire(racine / "src" / "p-2.json")["links"]] == [PODCAST]
    assert list(json.loads((tmp_path / "precedents.json").read_text(encoding="utf-8"))) == ["Apple Podcasts|p-1"]


def test_la_panne_d_une_source_laisse_les_autres_aller_au_bout_et_leurs_liens_comptent(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "Panne"))
    ecrire_reco(racine, "src", carte("v-1", "Une vidéo", types=("video",)))
    en_panne = Double({}, defaut=wm.Resolution((), wm.RAISON_HTTP_ERROR, detail="quota épuisé"))
    youtube = Double({"Une vidéo": wm.Resolution((lien("https://www.youtube.com/watch?v=a"),), wm.RAISON_OK, "x")})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(racine, [source(en_panne), source(youtube, "YouTube", ("video",), "youtube.com")], tmp_path)

    assert str(exc.value) == "Apple Podcasts : quota épuisé ; 1 lien(s) posé(s) avant"
    assert len(youtube.appels) == 1


def test_une_carte_de_deux_types_n_est_cherchee_que_pour_le_type_de_la_source_qui_l_a_vue(racine, tmp_path):
    """Revue du tour 2 (14/12) : `cherchees` ne portait que l'identifiant ; une carte podcast et vidéo cherchée par
    YouTube seul, Apple en panne, passait pour cherchée sur Apple (« aucun podcast sûr »). Le type est porté."""
    ecrire_reco(racine, "src", carte("pv-1", "Les deux", types=("podcast", "video")))
    en_panne = Double({}, defaut=wm.Resolution((), wm.RAISON_HTTP_ERROR, detail="quota épuisé"))
    youtube = Double({})

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(racine, [source(en_panne), source(youtube, "YouTube", ("video",), "youtube.com")], tmp_path)

    assert exc.value.cherchees == {("video", "pv-1")}


def test_le_texte_d_une_panne_tient_en_120_caracteres_et_garde_son_compte(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "Panne"))
    double = Double({}, defaut=wm.Resolution((), wm.RAISON_HTTP_ERROR, detail="x" * 300))

    with pytest.raises(sl.PanneDeSource) as exc:
        jouer(racine, [source(double)], tmp_path)

    assert len(str(exc.value)) == 120 and str(exc.value).endswith(" ; 0 lien(s) posé(s) avant")


def test_en_simulation_rien_n_est_ecrit_ni_retenu(racine, tmp_path):
    """Une carte trouvée et une refusée : le refus aurait un précédent à écrire, la simulation n'en écrit aucun."""
    chemin = ecrire_reco(racine, "src", carte("p-1", "PAUSE"))
    ecrire_reco(racine, "src", carte("p-2", "INTROUVABLE"))
    avant = chemin.read_bytes()
    double = Double({"PAUSE": wm.Resolution((lien(),), wm.RAISON_OK, "titre")})

    jouer(racine, [source(double)], tmp_path, apply=False)

    assert sorted(a[0] for a in double.appels) == ["INTROUVABLE", "PAUSE"]
    assert chemin.read_bytes() == avant and not (tmp_path / "precedents.json").exists()


def test_un_fichier_de_precedents_illisible_est_dit_au_journal_et_la_passe_continue(racine, tmp_path, caplog):
    ecrire_reco(racine, "src", carte("p-1", "Encore"))
    (tmp_path / "precedents.json").write_text("pas du json", encoding="utf-8")
    double = Double({})

    with caplog.at_level("WARNING"):
        jouer(racine, [source(double)], tmp_path)

    assert len(double.appels) == 1 and "illisibles" in caplog.text


def test_les_ids_de_l_episode_bornent_chaque_source(racine, tmp_path):
    ecrire_reco(racine, "src", carte("p-1", "De l'épisode"))
    ecrire_reco(racine, "src", carte("p-2", "D'un autre"))
    double, seconde = Double({}), Double({})

    # un itérateur, deux sources : la seconde doit relire les mêmes identifiants
    jouer(racine, [source(double), source(seconde, "Autre", plateforme="autre.example")], tmp_path,
          ids=iter(["p-1"]))

    assert [a[0] for a in double.appels] == ["De l'épisode"]
    assert [a[0] for a in seconde.appels] == ["De l'épisode"]


def test_sans_sources_la_passe_lit_SOURCES_a_l_appel_les_podcasts_d_abord_puis_youtube(
        racine, tmp_path, monkeypatch):
    assert [s.nom for s in sl.SOURCES] == ["Apple Podcasts", "YouTube", "Livres", "Spectacles"]  # PR 5, T3b : Spectacles en dernier
    assert sl.LIVRES.nom == "Livres"  # par son nom : `SOURCES[-1]` serait Spectacles (la passe des sorties annoncées en dépend)
    assert sl.RAISONS_PAR_TYPE == {"podcast": "aucun podcast sûr sur Apple Podcasts",
                                   "video": "aucune vidéo sûre sur YouTube",
                                   "chaine": "aucune chaîne sûre sur YouTube",
                                   "livre": "aucun livre sûr chez Leslibraires.fr",
                                   "spectacle": "aucune billetterie sûre trouvée"}
    ecrire_reco(racine, "src", carte("p-1", "PAUSE"))
    double = Double({})
    monkeypatch.setattr(sl, "SOURCES", (source(double),))

    sl.run(root=racine, session=object(), source="src", precedent=tmp_path / "p.json", maintenant=lambda: JOUR)

    assert len(double.appels) == 1


# PR 5, T3a (« VISEE A », « LIEN A », 16/12/2026) : la visée par famille lit `familles_manquantes`, le rejet est propre
# à la famille de la source. Voisin : les tests de visée ci-dessus ; ils posent la plateforme, pas la famille, d'où ces trois.
BILLET = "https://www.ticketac.com/spectacles/marine-1.html"
CAPTATION = "https://www.youtube.com/watch?v=abcdefghijk"
REJET = "lien de billetterie rejeté : à choisir à la main"


def source_billetterie(double: Double) -> sl.Source:
    return sl.Source("Spectacles", ("spectacle",), "ticketac.com", double, {"spectacle": "aucune billetterie sûre"},
                     famille="billetterie", rejet=REJET)


def spectacle(**champs) -> dict:
    return {**carte("s-1", "Marine", types=("spectacle",)), **champs}


def test_une_captation_en_ligne_couvre_la_billetterie_mais_une_captation_rejetee_la_laisse_visee(racine, tmp_path):
    """E1 et E2 : la règle du `/bord` (`familles_manquantes`) décide, pas l'hôte. Mutation : viser selon la famille
    seule (la captation `streaming` ne couvrirait rien : appel de trop) ; ou écarter pour tout rejet du spectacle
    (la captation rejetée bloquerait la billetterie : appel en moins)."""
    couverte = spectacle(id="s-1", links=[{"url": CAPTATION, "kind": "streaming"}])
    rejetee = spectacle(id="s-2", linksRejected=[CAPTATION])
    ecrire_reco(racine, "src", couverte)
    ecrire_reco(racine, "src", rejetee)
    double = Double({})

    jouer(racine, [source_billetterie(double)], tmp_path)

    assert double.appels == [("Marine", "Alexandre Mars", "spectacle")]  # une seule carte : s-2


def test_une_billetterie_rejetee_n_est_pas_cherchee_et_dit_sa_raison_propre(racine, tmp_path, monkeypatch):
    """La raison vient de la source (`Source.rejet`), pour `finalisation_message.restes`. Mutation : `raison_du_rejet`
    rend toujours « » (le message dirait « non cherchée »), ou ne regarde pas le type de la carte (un livre dirait
    la billetterie : dernier cas)."""
    ecrire_reco(racine, "src", spectacle(linksRejected=[BILLET]))
    double = Double({})
    monkeypatch.setattr(sl, "SOURCES", (source_billetterie(double),))

    jouer(racine, sl.SOURCES, tmp_path)

    assert double.appels == []
    assert sl.raison_du_rejet(lire(racine / "src" / "s-1.json")) == REJET
    assert sl.raison_du_rejet(carte("p-1", "PAUSE", links=[])) == ""
    assert sl.raison_du_rejet({**carte("l-1", "Titre", types=("livre",)), "linksRejected": [BILLET]}) == ""
