"""Les ajouts facultatifs de PR-MC aux schémas Python (`02` § 2.2, § 4.2, § 4.6 de la V2).

Les identifiants que seules les recos portaient (`deezer`, `imdb`, `website`,
`youtube`), les liens de l'œuvre et les attributs de ses liens personnels, la
note de la citation : tous facultatifs, absents du JSON quand ils sont vides,
pour que le corpus actuel se relise et se réécrive à l'identique.
"""
from __future__ import annotations

import pytest

from domain.item import CustomLink, ExternalIds, Item, ItemType, Link, est_adresse
from domain.mention import Mention, SourceRef
from repository.serialization.item_codec import item_from_dict, item_to_dict
from repository.serialization.mention_codec import mention_from_dict, mention_to_dict

_OEUVRE = {"id": "i1", "types": ["album"], "title": "T", "schemaVersion": 1}


def test_une_oeuvre_sans_les_ajouts_se_relit_et_se_reecrit_a_l_identique():
    assert item_to_dict(item_from_dict(dict(_OEUVRE))) == _OEUVRE


def test_les_identifiants_ajoutes_font_l_aller_retour():
    ids = {"deezer": "https://www.deezer.com/album/1", "imdb": "tt1",
           "website": "https://site.fr", "youtube": "abc"}
    d = item_to_dict(item_from_dict({**_OEUVRE, "externalIds": ids}))
    assert d["externalIds"] == ids


def test_les_liens_de_l_oeuvre_et_leurs_attributs_font_l_aller_retour():
    lien = {"label": "Deezer", "url": "https://www.deezer.com/album/1"}
    complet = {**lien, "kind": "streaming", "ethics": "indie",
               "logoUrl": "https://x.fr/l.png", "region": "FR"}
    d = item_to_dict(item_from_dict({**_OEUVRE, "links": [lien, complet],
                                     "customLinks": [complet]}))
    assert d["links"] == [lien, complet]
    assert d["customLinks"] == [complet]


def test_aucun_lien_n_ecrit_pas_de_cle_links():
    assert "links" not in item_to_dict(Item(id="i1", types=(ItemType.ALBUM,), title="T"))


@pytest.mark.parametrize("cls", [CustomLink, Link])
@pytest.mark.parametrize("attribut", ["kind", "ethics"])
def test_un_attribut_de_lien_hors_de_sa_liste_est_refuse(cls, attribut):
    with pytest.raises(ValueError, match=attribut):
        cls(label="A", url="https://a.fr", **{attribut: "billet"})


@pytest.mark.parametrize("url", ["", "  ", 3])
def test_un_lien_sans_adresse_est_refuse(url):
    with pytest.raises(ValueError):
        Link(label="A", url=url)


def test_un_libelle_de_lien_qui_n_est_pas_du_texte_est_refuse():
    with pytest.raises(ValueError):
        Link(label=3, url="https://a.fr")  # type: ignore[arg-type]


@pytest.mark.parametrize("liens", [[Link(label="A", url="https://a.fr")], ("pas un lien",)])
def test_item_links_doit_etre_un_tuple_de_link(liens):
    with pytest.raises(ValueError, match="links"):
        Item(id="i1", types=(ItemType.ALBUM,), title="T", links=liens)  # type: ignore[arg-type]


def test_externalids_garde_ses_nouveaux_champs_facultatifs():
    assert ExternalIds().deezer is None
    assert ExternalIds.from_partial(deezer="https://www.deezer.com/album/1", imdb=None).deezer


def _mention(**plus) -> Mention:
    return Mention(id="ubm-1", item_id="i1", source_ref=SourceRef(source_id="s"), **plus)


def test_la_note_de_la_citation_fait_l_aller_retour():
    d = mention_to_dict(_mention(note="n"))
    assert d["note"] == "n"
    assert mention_from_dict(d).note == "n"
    assert "note" not in mention_to_dict(_mention())


def test_une_note_vide_est_acceptee_comme_dans_zod_r_v6():
    assert mention_to_dict(_mention(note=""))["note"] == ""


@pytest.mark.parametrize("note", [3, ["n"]])
def test_une_note_qui_n_est_pas_du_texte_est_refusee(note):
    with pytest.raises(ValueError, match="note"):
        _mention(note=note)


#: `z.string().url()` de Zod 4.6.7 sur ces valeurs, relevé le 4/11 : la même
#: table est rejouée contre le vrai schéma par `tests/catalog/schemasModele.test.ts`.
ADRESSES_ZOD = {
    "sp": False, "https://x": True, "https://x.fr/a": True, "mailto:a@b": True,
    "x:y": True, "http://": False, "https://a b.fr": False, "ftp://h/p": True,
    "https://localhost": True, "javascript:alert(1)": True, "//x.fr": False,
}


@pytest.mark.parametrize(("valeur", "attendu"), sorted(ADRESSES_ZOD.items()))
def test_est_adresse_dit_comme_zod(valeur, attendu):
    assert est_adresse(valeur) is attendu


@pytest.mark.parametrize("cle", ["deezer", "website"])
@pytest.mark.parametrize("valeur", ["sp", "", " https://a.fr", 3])
def test_deezer_et_website_doivent_etre_des_adresses_regle_c(cle, valeur):
    with pytest.raises(ValueError, match=cle):
        ExternalIds(**{cle: valeur})
