"""Le rattachement à la relecture (PR-MC-outils-2, 2b) : le bloc de chaque carte
(`review_rattachement.render_rattachement`) et `POST /rattachement`.

Le dépôt Git temporaire et ses aides viennent de `test_rattachement_relecture.py`.
"""
# ruff: noqa: F811 (la fixture `depot` vient du fichier d'aides)
from __future__ import annotations

import io
import urllib.parse

import rattachement_relecture as rr
import review_render as rr_render
import review_server as rs
from review_lock import acquire_server_lock
from review_rattachement import render_rattachement
from test_rattachement_relecture import (  # noqa: F401
    SOURCE,
    carte,
    commiter,
    depot,
    fiche,
    lire,
    mention,
)


class _Requete(rs.Handler):
    """Le Handler sans socket, comme dans `test_requalif_appelants.py`."""

    def __init__(self, path: str, body: bytes):
        self.source_id = SOURCE
        self.path = path
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.headers = {"Content-Length": str(len(body)), "Accept": "", "X-Reco-CSRF": "1",
                        "Referer": "http://127.0.0.1:8000/ep"}
        self.client_address = ("127.0.0.1", 0)
        self._status = None
        self._sent_headers: dict[str, str] = {}

    def send_response(self, code, *a, **kw):
        self._status = code

    def send_header(self, k, v):
        self._sent_headers[k] = v

    def end_headers(self):
        pass


def poster(**champs) -> _Requete:
    rs._RECO_PATH_CACHE.clear()
    rr_render._clear_groups_cache()
    r = _Requete("/rattachement", urllib.parse.urlencode(champs).encode("utf-8"))
    with acquire_server_lock():
        r.do_POST()
    return r


def flash(r: _Requete) -> str:
    return urllib.parse.unquote(r._sent_headers.get("Location", ""))


def test_le_bloc_montre_la_fiche_proposee_les_autres_et_l_ecart(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002", createur="Autre")
    mention(depot, "ubm-1", "aaaa0001")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", titre="Mr Nobody")), SOURCE)
    assert "Rattachée à « Mr. Nobody », Jaco Van Dormael — aaaa0001, 1 épisode publié" in bloc
    assert 'value="aaaa0001" checked' in bloc and 'value="aaaa0002"' in bloc and 'value="nouvelle"' in bloc
    assert "« Mr Nobody » (la carte)" in bloc and 'name="titre" value="carte" checked' in bloc


def test_le_bloc_reprend_le_choix_enregistre_y_compris_une_fiche_hors_liste(depot):
    fiche(depot, "aaaa0001")
    fiche(depot, "cccc0003", titre="Tout autre chose", createur=None)
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9", rattachement={"oeuvre": "cccc0003"})), SOURCE)
    assert 'value="autre" checked' in bloc and 'name="autre" value="cccc0003"' in bloc


def test_le_bloc_d_une_oeuvre_nouvelle_et_d_un_cas_ambigu(depot):
    fiche(depot, "zzzz0009", titre="Sans rapport", createur=None)
    commiter(depot)
    assert "Nouvelle œuvre : aucune fiche" in render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)
    fiche(depot, "aaaa0001")
    fiche(depot, "aaaa0002")
    commiter(depot)
    ambigu = render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)
    assert "Plusieurs fiches possibles" in ambigu
    assert " checked" not in ambigu.split("Rattacher à")[1].split('value="autre"')[0]


def test_le_bloc_d_une_fiche_fusionnee_nomme_la_fiche_absorbee(depot):
    import json

    fiche(depot, "aaaa0001", titre="Le grand film", createur=None)
    perdante = fiche(depot, "aaaa0002")
    commiter(depot)
    perdante.unlink()
    (depot / "redirections-oeuvres.json").write_text(json.dumps({
        f"/{SOURCE}/oeuvre/aaaa0002": f"/{SOURCE}/oeuvre/aaaa0001"}), encoding="utf-8")
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)
    assert "Rattachée à « Le grand film » — aaaa0001" in bloc and "qui a absorbé aaaa0002" in bloc


def test_rien_sans_la_variable_ou_pour_une_carte_publiee(depot, monkeypatch):
    fiche(depot, "aaaa0001")
    mention(depot, "ubm-9", "aaaa0001")
    commiter(depot)
    assert render_rattachement(lire(carte(depot, "ubm-9")), SOURCE) == ""
    monkeypatch.delenv(rr.VARIABLE)
    assert render_rattachement(lire(carte(depot, "ubm-8")), SOURCE) == ""


def test_un_registre_incalculable_le_dit(depot, monkeypatch):
    monkeypatch.delenv("RECO_REGISTRE_IDS")
    assert "Rattachement indisponible : RECO_RATTACHEMENT=1 exige" in render_rattachement(
        lire(carte(depot, "ubm-9")), SOURCE)


def test_la_carte_affiche_le_bloc(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    html = rr_render._reco_card(lire(carte(depot, "ubm-9")), {"guid": "g-neuf", "title": "Épisode"}, [], SOURCE)
    assert 'action="/rattachement"' in html


def test_poster_un_choix_l_ecrit_sur_la_carte(depot):
    fiche(depot, "aaaa0001")
    commiter(depot)
    p = carte(depot, "ubm-9")
    assert "Rattachement enregistré" in flash(poster(id="ubm-9", choix="aaaa0001", retenue="aaaa0001", titre="fiche"))
    assert lire(p)[rr.CHAMP] == {"oeuvre": "aaaa0001", "titre": "fiche", "createur": "carte",
                                 "pour": ["mr nobody", "jaco van dormael"]}
    poster(id="ubm-9", choix="autre", autre=" aaaa0001 ")
    assert lire(p)[rr.CHAMP]["oeuvre"] == "aaaa0001"


def test_un_choix_refuse_n_ecrit_rien(depot):
    p = carte(depot, "ubm-9")
    avant = p.read_text(encoding="utf-8")
    assert "Rattachement non enregistré : la fiche bbbb0001 n'existe pas" in flash(poster(id="ubm-9", choix="bbbb0001"))
    assert p.read_text(encoding="utf-8") == avant
    assert "Carte introuvable" in flash(poster(id="ubm-404", choix="nouvelle")) or poster(id="ubm-404")._status == 303


def test_sans_la_variable_la_route_n_existe_pas(depot, monkeypatch):
    monkeypatch.delenv(rr.VARIABLE)
    carte(depot, "ubm-9")
    assert poster(id="ubm-9", choix="nouvelle")._status == 404


def test_le_bloc_d_une_fiche_retiree_le_signale(depot):
    perdue = fiche(depot, "aaaa0002")
    commiter(depot)
    perdue.unlink()
    fiche(depot, "zzzz0009", titre="Sans rapport", createur=None)
    commiter(depot)
    bloc = render_rattachement(lire(carte(depot, "ubm-9")), SOURCE)
    assert "une fiche retirée les portait (aaaa0002)" in bloc
