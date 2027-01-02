"""La relecture écrit l'œuvre (PR-MC-outils-2, 2a), variable `RECO_OEUVRE_RELECTURE`
active et désactivée.

Désactivée, « Corriger » n'écrit que la carte, comme avant. Active, une carte
publiée corrigée écrit sa fiche, puis les autres cartes de l'œuvre (O2-2) ;
un brouillon garde ses valeurs jusqu'à la finalisation ; « ↩ Annuler » rétablit
aussi la fiche et les cartes.

Tout vit dans `tmp_path`.
"""
from __future__ import annotations

import io
import json
import urllib.parse
from pathlib import Path

import pytest

import ecrire_oeuvre as eo
import review_edit
import review_render as rr
import review_server as rs
import review_undo
from review_lock import acquire_server_lock

SOURCE = "demo-source"


@pytest.fixture
def corpus(tmp_path, monkeypatch):
    import common

    content = tmp_path / "content"
    for sub in ("mentions", "recos", "items", "episodes"):
        (content / sub / SOURCE).mkdir(parents=True)
    monkeypatch.setattr(common, "CONTENT_DIR", content)
    monkeypatch.setattr(common, "ITEMS_DIR", content / "items")
    monkeypatch.setattr(common, "MENTIONS_DIR", content / "mentions")
    monkeypatch.setattr(common, "RECOS_DIR", content / "recos")
    monkeypatch.setattr(common, "EPISODES_DIR", content / "episodes")
    monkeypatch.setattr(review_undo, "_UNDO_ROOT", tmp_path / "review-undo")
    rs._RECO_PATH_CACHE.clear()
    rr._clear_groups_cache()
    yield content
    rs._RECO_PATH_CACHE.clear()
    rr._clear_groups_cache()


@pytest.fixture
def oeuvre(monkeypatch):
    monkeypatch.setenv(eo.VARIABLE, "1")


def ecrire(p: Path, doc: dict) -> Path:
    p.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return p


def lire(p: Path) -> dict:
    return json.loads(p.read_text(encoding="utf-8"))


def poser(content: Path, n: int, *, publiee: bool = True, guid: str = "g1", **plus) -> Path:
    rid = f"ubm-{n}"
    if publiee:
        ecrire(content / "mentions" / SOURCE / f"{rid}.json", {
            "id": rid, "itemId": "abc12345", "kind": "reco", "status": "validated", "schemaVersion": 1,
            "sourceRef": {"sourceId": SOURCE, "episodeGuid": guid}})
    return ecrire(content / "recos" / SOURCE / f"{n:04d}.json", {
        "id": rid, "sourceId": SOURCE, "episodeGuid": guid, "title": "Mr. Nobody", "types": ["film"],
        "kind": "reco", "status": "validated" if publiee else "draft", **plus})


def fiche(content: Path) -> Path:
    return ecrire(content / "items" / SOURCE / "abc12345.json", {
        "id": "abc12345", "schemaVersion": 1, "title": "Mr. Nobody", "types": ["film"]})


class _Requete(rs.Handler):
    """Le Handler sans socket, comme dans `test_requalif_appelants.py`."""

    def __init__(self, path: str, body: bytes, referer: str | None = None):
        self.source_id = SOURCE
        self.path = path
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.headers = {"Content-Length": str(len(body)), "Accept": "", "X-Reco-CSRF": "1"}
        if referer:
            self.headers["Referer"] = referer
        self.client_address = ("127.0.0.1", 0)
        self._status = None
        self._sent_headers: dict[str, str] = {}

    def send_response(self, code, *a, **kw):
        self._status = code

    def send_header(self, k, v):
        self._sent_headers[k] = v

    def end_headers(self):
        pass


def corriger(rid: str, referer: str = "http://127.0.0.1:8000/doutes", **champs) -> _Requete:
    body = urllib.parse.urlencode({"id": rid, "types": "film", **champs}, doseq=True).encode("utf-8")
    requete = _Requete("/edit", body, referer)
    requete.do_POST()
    return requete


def test_sans_la_variable_corriger_n_ecrit_que_la_carte(corpus):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    avant = (p_f.read_text(encoding="utf-8"), p_2.read_text(encoding="utf-8"))
    with acquire_server_lock():
        corriger("ubm-1", title="Mister Nobody")
    assert lire(p_1)["title"] == "Mister Nobody"
    assert (p_f.read_text(encoding="utf-8"), p_2.read_text(encoding="utf-8")) == avant


def test_une_carte_publiee_corrigee_ecrit_sa_fiche_et_ses_autres_cartes(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2, guid="g2")
    with acquire_server_lock():
        r = corriger("ubm-1", title="Mister Nobody")
    assert r._status == 303
    assert lire(p_f)["title"] == lire(p_1)["title"] == lire(p_2)["title"] == "Mister Nobody"
    assert lire(p_f)["aliases"] == ["Mr. Nobody"]


def test_un_brouillon_corrige_garde_ses_valeurs_jusqu_a_la_finalisation(corpus, oeuvre):
    p_f = fiche(corpus)
    p_b = poser(corpus, 3, publiee=False)
    avant = p_f.read_text(encoding="utf-8")
    with acquire_server_lock():
        corriger("ubm-3", title="Autre titre")
    assert lire(p_b)["title"] == "Autre titre"
    assert p_f.read_text(encoding="utf-8") == avant


def test_annuler_retablit_aussi_la_fiche_et_les_autres_cartes(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    avant = (lire(p_f), lire(p_1), lire(p_2))
    with acquire_server_lock():
        corriger("ubm-1", title="Mister Nobody")
        assert lire(p_2)["title"] == "Mister Nobody"
        _Requete("/undo-save", b"", "http://127.0.0.1:8000/doutes").do_POST()
    assert (lire(p_f), lire(p_1), lire(p_2)) == avant


def test_une_fiche_absente_arrete_la_correction_avant_d_ecrire_la_carte(corpus, oeuvre):
    p_1 = poser(corpus, 1)
    avant = p_1.read_text(encoding="utf-8")
    with acquire_server_lock():
        r = corriger("ubm-1", title="Mister Nobody")
    assert p_1.read_text(encoding="utf-8") == avant
    assert "Rien n" in urllib.parse.unquote(r._sent_headers.get("Location", ""))


_WP = [{"ethics": "avoid", "label": "Canal+", "region": "FR", "url": "https://www.canalplus.com/x"},
       {"ethics": "indie", "label": "Canal+ bis", "url": "https://www.canalplus.com/x"}]
_FORM_WP = {"title": ["Mr. Nobody"], "types": ["film"],
            "wp_label_0": ["Canal Plus"], "wp_url_0": ["https://www.canalplus.com/x"],
            "wp_label_1": ["Canal Plus bis"], "wp_url_1": ["https://www.canalplus.com/x"],
            "wp_label_2": ["Arte"], "wp_url_2": ["https://www.arte.tv/y"]}


def test_un_refus_sur_une_carte_devenue_illisible_repond_quand_meme(corpus, oeuvre, monkeypatch):
    import review_routes_edit

    poser(corpus, 1)

    def illisible(path):
        raise ValueError("JSON tronqué")

    monkeypatch.setattr(review_routes_edit, "read_json", illisible)
    with acquire_server_lock():
        r = corriger("ubm-1", referer="http://127.0.0.1:8000/ep", title="Mister Nobody")
    # Sans épisode lisible, la réponse renvoie à l'accueil, comme toute correction refusée.
    assert r._status == 303 and r._sent_headers["Location"] == "/"


def test_un_diffuseur_garde_ses_attributs_quand_son_adresse_ne_change_pas(corpus, oeuvre):
    """Le formulaire ne montre que le libellé et l'adresse d'un diffuseur :
    `ethics` et `region` d'une adresse inchangée restent, dans l'ordre pour une
    adresse en double."""
    p_1 = poser(corpus, 1, publiee=False, watchProviders=[*_WP, "pas un diffuseur"])
    review_edit.apply_edit(p_1, _FORM_WP)
    assert lire(p_1)["watchProviders"] == [
        {"ethics": "avoid", "label": "Canal Plus", "region": "FR", "url": "https://www.canalplus.com/x"},
        {"ethics": "indie", "label": "Canal Plus bis", "url": "https://www.canalplus.com/x"},
        {"label": "Arte", "url": "https://www.arte.tv/y"},
    ]


def test_sans_la_variable_le_formulaire_reecrit_les_diffuseurs_comme_avant(corpus):
    p_1 = poser(corpus, 1, publiee=False, watchProviders=_WP)
    review_edit.apply_edit(p_1, _FORM_WP)
    assert all(set(w) == {"label", "url"} for w in lire(p_1)["watchProviders"])


def test_une_surcharge_sous_un_ancien_libelle_reste_editable(corpus, oeuvre, monkeypatch):
    surcharge = {"Ancien libellé": "https://www.exemple.fr/livre"}
    p_1 = poser(corpus, 1, publiee=False, linkOverrides=surcharge)
    review_edit.apply_edit(p_1, {"title": ["Mr. Nobody"], "types": ["film"],
                                 "lo_Ancien libellé": ["https://www.exemple.fr/livre"]})
    assert lire(p_1)["linkOverrides"] == surcharge
    monkeypatch.delenv(eo.VARIABLE)
    review_edit.apply_edit(p_1, {"title": ["Mr. Nobody"], "types": ["film"],
                                 "lo_Ancien libellé": ["https://www.exemple.fr/livre"]})
    assert "linkOverrides" not in lire(p_1)


def test_l_ordre_des_types_du_formulaire_ne_change_ni_la_fiche_ni_les_autres_cartes(corpus, oeuvre):
    p_f = fiche(corpus)
    ecrire(p_f, {**lire(p_f), "types": ["serie", "film"]})
    poser(corpus, 1, types=["serie", "film"])
    p_2 = poser(corpus, 2, types=["serie", "film"])
    avant = (p_f.read_text(encoding="utf-8"), p_2.read_text(encoding="utf-8"))
    with acquire_server_lock():
        corriger("ubm-1", types=["film", "serie"], who="Kyan")
    assert (p_f.read_text(encoding="utf-8"), p_2.read_text(encoding="utf-8")) == avant


def test_une_correction_partielle_le_dit_et_annuler_la_defait(corpus, oeuvre, monkeypatch):
    import review_requalif

    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    avant = (lire(p_f), lire(p_2))

    def panne(path, doc):
        raise OSError("disque plein")

    with acquire_server_lock():
        with monkeypatch.context() as m:
            m.setattr(review_requalif, "write_json_if_changed", panne)
            r = corriger("ubm-1", title="Mister Nobody")
        assert "Correction partielle" in urllib.parse.unquote(r._sent_headers["Location"])
        assert lire(p_2)["title"] == "Mister Nobody" and lire(p_1)["title"] == "Mr. Nobody"
        _Requete("/undo-save", b"", "http://127.0.0.1:8000/doutes").do_POST()
    assert (lire(p_f), lire(p_2)) == avant


def test_une_autre_carte_qui_ne_s_ecrit_pas_rend_aussi_la_correction_partielle(corpus, oeuvre, monkeypatch):
    import common

    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    ecrire_json = common.write_json_if_changed

    def panne_sur_2(path, doc):
        if Path(path) == p_2:
            raise OSError("disque plein")
        return ecrire_json(path, doc)

    monkeypatch.setattr(common, "write_json_if_changed", panne_sur_2)
    with acquire_server_lock():
        r = corriger("ubm-1", title="Mister Nobody")
    assert "Correction partielle" in urllib.parse.unquote(r._sent_headers["Location"])
    assert lire(p_f)["title"] == "Mister Nobody" and lire(p_1)["title"] == lire(p_2)["title"] == "Mr. Nobody"


def test_une_carte_en_brouillon_qui_ne_s_ecrit_pas_leve_l_erreur_d_origine(corpus, oeuvre, monkeypatch):
    import review_requalif

    p_b = poser(corpus, 3, publiee=False)
    monkeypatch.setattr(review_requalif, "write_json_if_changed",
                        lambda p, d: (_ for _ in ()).throw(OSError("disque plein")))
    with acquire_server_lock(), pytest.raises(OSError, match="disque plein") as erreur:
        review_requalif.ecrire_correction(SOURCE, p_b, {**lire(p_b), "title": "Autre"})
    assert not isinstance(erreur.value, eo.CorrectionPartielle)


def test_consolider_un_titre_ecrit_la_fiche_ou_s_arrete_sur_un_refus(corpus, oeuvre):
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    with acquire_server_lock():
        r = _Requete("/consolidate", urllib.parse.urlencode(
            {"member": ["ubm-1", "ubm-2"], "keep": "ubm-1", "title_ubm-1": "Mister Nobody"}, doseq=True).encode(),
            "http://127.0.0.1:8000/doublons")
        r.do_POST()
        assert "Consolid" in urllib.parse.unquote(r._sent_headers["Location"])
        assert lire(p_f)["title"] == lire(p_1)["title"] == "Mister Nobody"
        p_f.unlink()
        r = _Requete("/consolidate", urllib.parse.urlencode(
            {"member": "ubm-1", "keep": "ubm-1", "title_ubm-1": "Autre"}, doseq=True).encode(),
            "http://127.0.0.1:8000/doublons")
        r.do_POST()
    assert "Consolidation arrêtée sur ubm-1" in urllib.parse.unquote(r._sent_headers["Location"])
    assert lire(p_1)["title"] == "Mister Nobody" and lire(p_2)["status"] == "discarded"


def test_accepter_un_type_ecrit_la_fiche_ou_refuse(corpus, oeuvre, monkeypatch):
    import review_routes_table

    monkeypatch.setattr(review_routes_table, "load_type_proposals", lambda: {"ubm-1": {"types": ["film", "serie"]}})
    p_f = fiche(corpus)
    p_1, p_2 = poser(corpus, 1), poser(corpus, 2)
    with acquire_server_lock():
        _Requete("/accept-type", b"id=ubm-1", "http://127.0.0.1:8000/tableau").do_POST()
        assert lire(p_f)["types"] == lire(p_1)["types"] == lire(p_2)["types"] == ["film", "serie"]
        p_f.unlink()
        ecrire(p_1, {**lire(p_1), "types": ["film"]})
        r = _Requete("/accept-type", b"id=ubm-1", "http://127.0.0.1:8000/tableau")
        r.do_POST()
    assert "Type non mis à jour pour ubm-1" in urllib.parse.unquote(r._sent_headers["Location"])
    assert lire(p_1)["types"] == ["film"]


def test_le_formulaire_d_une_carte_publiee_dit_ce_qu_une_correction_changera(corpus, oeuvre):
    fiche(corpus)
    poser(corpus, 1)
    poser(corpus, 2, guid="g2")
    p_b = poser(corpus, 3, publiee=False)
    form = review_edit.render_edit_form(lire(corpus / "recos" / SOURCE / "0001.json"), {"guid": "g1"})
    assert "s’écrit sur sa fiche et sur ses 2 cartes, dans 2 épisodes." in form
    assert "oeuvre-impact" not in review_edit.render_edit_form(lire(p_b), {"guid": "g1"})


def test_sans_la_variable_le_formulaire_ne_parle_pas_de_la_fiche(corpus):
    fiche(corpus)
    poser(corpus, 1)
    assert "oeuvre-impact" not in review_edit.render_edit_form(lire(corpus / "recos" / SOURCE / "0001.json"), {"guid": "g1"})


def test_une_mention_illisible_n_empeche_pas_d_afficher_le_formulaire(corpus, oeuvre):
    p_1 = poser(corpus, 1)
    (corpus / "mentions" / SOURCE / "ubm-1.json").write_text("{", encoding="utf-8")
    assert "oeuvre-impact" not in review_edit.render_edit_form(lire(p_1), {"guid": "g1"})
