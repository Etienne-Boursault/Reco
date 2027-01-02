"""Bloc « Liens » de la carte et route /retirer-lien (page de relecture)."""
from __future__ import annotations

import json
import logging

import pytest

import review_render as rr
from _html_helpers import parse
from test_review_server import (  # noqa: F401 — fixtures et doublure partagées
    _clear_review_server_caches,
    _FakeHandler,
    fake_source,
)

DEEZER = {"ethics": "neutral", "kind": "streaming", "label": "Deezer",
          "url": "https://www.deezer.com/track/1"}
PRIME = {"ethics": "avoid", "kind": "streaming", "label": "Prime Video",
         "url": "https://www.primevideo.com/x"}


def test_render_liens_shows_each_link_with_a_remove_button():
    out = rr.render_liens({"id": "r-1", "links": [DEEZER, PRIME, {"label": "x"},
                                                  {"label": "<js>", "url": "javascript:alert(1)"}]})
    soup = parse(out)
    liens = soup.select(".liens li")
    assert len(liens) == 3  # le lien sans URL est ignoré
    assert liens[0].a["href"] == DEEZER["url"] and liens[0].a["rel"] == ["noopener", "noreferrer"]
    assert "lien-avoid" in liens[1].a["class"]
    assert liens[2].a is None and "&lt;js&gt;" in out  # URL dangereuse : texte seul
    forms = soup.select("form.lien-retirer")
    assert {f.select_one("[name=url]")["value"] for f in forms} >= {DEEZER["url"]}
    assert all(f["action"] == "/retirer-lien" for f in forms)


def test_render_liens_says_when_there_is_none():
    assert "aucun pour l’instant" in rr.render_liens({"id": "r-1"})


def test_card_contains_the_links_block(fake_source):  # noqa: F811
    soup = parse(rr._reco_card({"id": "x", "title": "T", "links": [DEEZER]},
                               {"guid": "g", "title": "Ep"}, [], fake_source))
    assert soup.select_one("li.row .liens a")["href"] == DEEZER["url"]


def _reco_path(source):
    import common
    return common.recos_dir_for(source) / "ubm-001.json"


def _poster(source, body, accept="application/json"):
    h = _FakeHandler(source, "/retirer-lien", body.encode(), accept=accept)
    h.do_POST()
    return h


def test_retirer_lien_removes_it_and_remembers_it(fake_source):  # noqa: F811
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["links"] = [DEEZER, PRIME]
    path.write_text(json.dumps(doc), encoding="utf-8")

    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx")

    assert h._status == 200
    payload = json.loads(h.wfile.getvalue().decode("utf-8"))
    assert payload["kind"] == "success" and "primevideo" not in payload["card_html"]
    doc = json.loads(path.read_text(encoding="utf-8"))
    assert doc["links"] == [DEEZER] and doc["linksRejected"] == [PRIME["url"]]
    # Une seconde fois : plus rien à retirer, aucune écriture.
    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx")
    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "warning"


def test_retirer_lien_refuses_bad_requests(fake_source):  # noqa: F811
    for body in ("id=../x&url=https%3A%2F%2Fa", "id=ubm-001&url=", "id=ubm-999&url=https%3A%2F%2Fa"):
        h = _poster(fake_source, body)
        assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "error"


def test_retirer_lien_already_rejected_is_not_listed_twice(fake_source):  # noqa: F811
    """Une passe a reposé un lien déjà rejeté : on le retire, sans doublon."""
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc.update(links=[PRIME], linksRejected=[PRIME["url"]])
    path.write_text(json.dumps(doc), encoding="utf-8")

    _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx", accept="")

    doc = json.loads(path.read_text(encoding="utf-8"))
    assert doc["links"] == [] and doc["linksRejected"] == [PRIME["url"]]


def test_retirer_lien_retire_aussi_les_formes_equivalentes(fake_source):  # noqa: F811
    """BV-4b-1, T1 (constat 3) : l'adresse demandée est en forme fixe, la carte la porte en forme brute."""
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["links"] = [{**DEEZER, "url": "https://www.deezer.com/fr/album/4"}, PRIME]
    path.write_text(json.dumps(doc), encoding="utf-8")

    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.deezer.com%2Falbum%2F4")

    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "success"
    doc = json.loads(path.read_text(encoding="utf-8"))
    assert doc["links"] == [PRIME] and doc["linksRejected"] == ["https://www.deezer.com/album/4"]


def test_retirer_lien_avec_des_rejets_illisibles_n_ecrit_rien(fake_source):  # noqa: F811
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc.update(links=[PRIME], linksRejected="oups")
    texte = json.dumps(doc)
    path.write_text(texte, encoding="utf-8")

    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx")

    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "error"
    assert path.read_text(encoding="utf-8") == texte


# --- Revue de BV-4b-1, tour 1, constat 6 : la relecture juge dans le contexte de l'œuvre, comme la construction --------

CHAINE = "UCabcdefghijklmnopqrstuv"


def _oeuvre_avec_fiche_de_chaine(source, monkeypatch, tmp_path):
    """`ubm-001` et `ubm-002` sont deux cartes prises de l'œuvre `it-1`, dont la fiche porte l'identifiant de chaîne ; les deux citent la poignée."""
    import common
    monkeypatch.setattr(common, "MENTIONS_DIR", tmp_path / "mentions")
    monkeypatch.setattr(common, "ITEMS_DIR", tmp_path / "items")
    poignee = {"label": "YouTube", "url": "https://www.youtube.com/@Handle"}
    for reco in ("ubm-001", "ubm-002"):
        chemin = common.recos_dir_for(source) / f"{reco}.json"
        carte = json.loads(chemin.read_text(encoding="utf-8")) if chemin.exists() else {"id": reco, "episodeGuid": "ep-001"}
        chemin.write_text(json.dumps({**carte, "status": "validated", "links": [poignee]}), encoding="utf-8")
        (tmp_path / "mentions" / source).mkdir(parents=True, exist_ok=True)
        (tmp_path / "mentions" / source / f"{reco}.json").write_text(json.dumps(
            {"id": reco, "itemId": "it-1", "status": "validated", "sourceRef": {"episodeGuid": "ep-001", "sourceId": source}}), encoding="utf-8")
    (tmp_path / "items" / source).mkdir(parents=True, exist_ok=True)
    (tmp_path / "items" / source / "it-1.json").write_text(json.dumps({"id": "it-1", "externalIds": {"youtubeChannelId": CHAINE}}), encoding="utf-8")
    return common.recos_dir_for(source) / "ubm-002.json"


def test_constat_6_la_relecture_retire_la_poignee_demandee_sous_sa_forme_chaine_connue_par_la_fiche(fake_source, monkeypatch, tmp_path):  # noqa: F811
    """Sans l'œuvre ni la fiche, la poignée n'était pas la même clé que l'adresse en forme chaîne : « Ce lien n'est plus sur la reco »."""
    autre = _oeuvre_avec_fiche_de_chaine(fake_source, monkeypatch, tmp_path)
    avant = autre.read_bytes()

    h = _poster(fake_source, "id=ubm-001&url=" + "https%3A%2F%2Fwww.youtube.com%2Fchannel%2F" + CHAINE)

    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "success"
    doc = json.loads(_reco_path(fake_source).read_text(encoding="utf-8"))
    assert doc["links"] == [] and doc["linksRejected"] == ["https://www.youtube.com/channel/" + CHAINE]
    assert autre.read_bytes() == avant  # la relecture n'écrit que la carte ouverte


def test_constat_6_une_carte_sans_mention_se_juge_seule_comme_avant(fake_source, monkeypatch, tmp_path):  # noqa: F811
    import common
    monkeypatch.setattr(common, "MENTIONS_DIR", tmp_path / "mentions")  # aucune mention : un brouillon
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(json.dumps({**doc, "links": [PRIME]}), encoding="utf-8")
    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx")
    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "success"


# --- Revue de BV-4b-1, tour 2, constat 3 : un fichier illisible du dossier ne bloque pas tous les retraits -------------------

@pytest.mark.parametrize("dossier", ["recos", "mentions", "fiche"])
def test_constat_3_un_fichier_illisible_ne_bloque_pas_le_retrait_la_carte_ouverte_se_juge_seule(
        fake_source, monkeypatch, tmp_path, caplog, dossier):  # noqa: F811
    """L'index lit tout le dossier : une carte, une mention ou la fiche illisible, même d'une autre œuvre, rendait « Carte illisible » à tout
    retrait. Le retrait se juge alors sur la carte ouverte seule, le journal dit pourquoi, et la carte ouverte reste le seul fichier écrit."""
    import common
    autre = _oeuvre_avec_fiche_de_chaine(fake_source, monkeypatch, tmp_path)
    casse = {"recos": common.recos_dir_for(fake_source) / "zzz-illisible.json",
             "mentions": tmp_path / "mentions" / fake_source / "zzz-illisible.json",
             "fiche": tmp_path / "items" / fake_source / "it-1.json"}[dossier]
    casse.write_text("{pas du json", encoding="utf-8")
    avant_autre, avant_casse = autre.read_bytes(), casse.read_bytes()
    with caplog.at_level(logging.WARNING, logger="reco"):
        h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.youtube.com%2F%40Handle")
    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "success"
    doc = json.loads(_reco_path(fake_source).read_text(encoding="utf-8"))
    assert doc["links"] == [] and doc["linksRejected"] == ["https://www.youtube.com/@Handle"]
    assert autre.read_bytes() == avant_autre and casse.read_bytes() == avant_casse  # seule la carte ouverte est écrite
    assert any("jugée seule" in m for m in caplog.messages)  # F4 : le repli dit pourquoi


def test_constat_3_une_carte_ouverte_illisible_reste_une_erreur(fake_source):  # noqa: F811
    """Le repli ne couvre pas la carte ouverte elle-même : `linksRejected` malformé reste « Carte illisible » (test du tour 1 conservé)."""
    path = _reco_path(fake_source)
    doc = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(json.dumps({**doc, "links": [PRIME], "linksRejected": "oups"}), encoding="utf-8")
    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.primevideo.com%2Fx")
    reponse = json.loads(h.wfile.getvalue().decode("utf-8"))
    assert reponse["kind"] == "error" and reponse["message"] == "Carte illisible : lien non retiré."  # P18 : jamais « Lien retiré. »


# --- BV-4b-1, mutations P13 et P17 (9/12/2026) : la carte ouverte et les cartes prises de l'œuvre ------------------------

def test_une_carte_ouverte_non_validee_se_juge_avec_les_cartes_prises_et_perd_son_lien(fake_source, monkeypatch, tmp_path):  # noqa: F811
    """P13 : la carte ouverte n'est pas « prise » (elle n'est pas validée) mais c'est elle qu'on ouvre : elle s'ajoute aux cartes jugées."""
    autre = _oeuvre_avec_fiche_de_chaine(fake_source, monkeypatch, tmp_path)  # `ubm-002` porte la poignée et est prise
    ouverte = _reco_path(fake_source)
    doc = json.loads(ouverte.read_text(encoding="utf-8"))
    ouverte.write_text(json.dumps({**doc, "status": "pending"}), encoding="utf-8")  # toujours rattachée à l'œuvre, plus prise
    avant_autre = autre.read_bytes()

    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.youtube.com%2F%40Handle")

    assert json.loads(h.wfile.getvalue().decode("utf-8"))["kind"] == "success"
    doc = json.loads(ouverte.read_text(encoding="utf-8"))
    assert doc["links"] == [] and doc["linksRejected"] == ["https://www.youtube.com/@Handle"]
    assert autre.read_bytes() == avant_autre


def test_un_lien_que_porte_une_autre_carte_de_l_oeuvre_seulement_n_est_pas_retire_de_la_carte_ouverte(fake_source, monkeypatch, tmp_path):  # noqa: F811
    """P17 : l'adresse est trouvée (sur `ubm-002`) mais pas sur la carte ouverte : « Ce lien n'est plus sur la reco », rien n'est écrit."""
    autre = _oeuvre_avec_fiche_de_chaine(fake_source, monkeypatch, tmp_path)
    ouverte = _reco_path(fake_source)
    doc = json.loads(ouverte.read_text(encoding="utf-8"))
    ouverte.write_text(json.dumps({**doc, "links": []}), encoding="utf-8")
    avant_ouverte, avant_autre = ouverte.read_bytes(), autre.read_bytes()

    h = _poster(fake_source, "id=ubm-001&url=https%3A%2F%2Fwww.youtube.com%2F%40Handle")

    reponse = json.loads(h.wfile.getvalue().decode("utf-8"))
    assert reponse["kind"] == "warning" and reponse["message"] == "Ce lien n'est plus sur la reco."
    assert ouverte.read_bytes() == avant_ouverte and autre.read_bytes() == avant_autre
