"""PR-SANS-DONNEES, tranche 3b (31/12/2026) : le dossier `donnees-outils` de l'hôte, monté sur `/app/tools/data`.

Ici : la liste des fichiers attendus (`deploy/venus-v2/donnees-outils.liste`, F2), les montages du compose, et
`donnees-outils.sh prendre|remettre` (table d'états en tête du script ; une ligne de test par état). Les tests du script
demandent Linux (vrai `flock`) ; la liste et le compose se jouent partout. Attendus en dur (F6). Le contrôle au
déploiement est dans `test_atelier_deployer_donnees.py`.
"""
from __future__ import annotations

import hashlib
import io
import subprocess
import tarfile
from pathlib import Path

import pytest

from atelier_linux import exiger_linux
from atelier_tour_banc import verrou_tenu
from test_atelier_commun import DELAI, HOTE
from test_atelier_compose import (  # noqa: F401 (`doc` et `texte` : fixtures reprises)
    TOUS,
    doc,
    montes,
    texte,
)

RACINE_DEPOT = Path(__file__).resolve().parents[1]
LISTE = HOTE / "donnees-outils.liste"
SCRIPT = HOTE / "donnees-outils.sh"
NOMS = ("creator-flags.json", "creators_exclusions.txt", "divergences-connues.json", "liens_plateformes.json",
        "playlists_deezer.json", "playlists_spotify.json", "reseaux_publies.json", "senscritique.json", "types_alignes.json")
HEURE = "2026-12-31T12:00:00+01:00"
DATE = "20261231-110000"  # l'heure ci-dessus en UTC


# --- la liste et le compose -------------------------------------------------------------------------------------------

def test_la_liste_est_en_lf_et_nomme_les_fichiers_attendus() -> None:
    # Les données ne sont plus suivies par Git (PR sans données, tranche 11) : la liste fait seule foi.
    assert LISTE.read_bytes() == "".join(f"{n}\n" for n in NOMS).encode()


def test_git_extrait_en_lf_les_fichiers_que_le_remede_du_deploiement_envoie() -> None:
    # `deployer-v2.sh` propose d'envoyer `tools/data` par `tar` : extraits en CRLF sous Windows, `remettre` les refusait.
    if not (RACINE_DEPOT / ".git").exists():
        pytest.skip("arbre sans dépôt Git (envoyé par archive) : les attributs se lisent dans un clone")
    chemins = [f"tools/data/{n}" for n in NOMS]
    lus = subprocess.run(["git", "check-attr", "eol", "--", *chemins], cwd=RACINE_DEPOT, capture_output=True, text=True, check=True).stdout
    assert lus.splitlines() == [f"{c}: eol: lf" for c in chemins]


def test_les_services_qui_lisent_tools_data_montent_donnees_outils_en_lecture_seule_sans_creation(doc) -> None:  # noqa: F811
    # Voisin : `test_cmp2_le_verrou_de_la_v1…` (test_atelier_compose.py, à 495 lignes : pas de place pour l'étendre).
    montages = {n: [m for m in montes(doc, n) if m["cible"] == "/app/tools/data"] for n in TOUS}
    assert {n for n, m in montages.items() if m} == {"etape", "etape-publieur", "publication", "review", "ecoute", "bord"}
    for n, m in montages.items():
        if m:
            assert [(x["longue"], x["source"], x["ro"], x["cree"]) for x in m] == [(True, "${RECO_V2_RACINE:?}/donnees-outils", True, False)], n


# --- donnees-outils.sh ------------------------------------------------------------------------------------------------

def contenu(mot: str) -> dict[str, bytes]:
    return {n: f'{{"{mot}": "{n}"}}\n'.encode() for n in NOMS}


def empreintes(fichiers: dict[str, bytes]) -> bytes:
    return "".join(f"{hashlib.sha256(o).hexdigest()}  {n}\n" for n, o in sorted(fichiers.items())).encode()


def envoi(fichiers: dict[str, bytes], *, en_plus: tuple[tarfile.TarInfo, ...] = ()) -> bytes:
    tampon = io.BytesIO()
    with tarfile.open(fileobj=tampon, mode="w") as tar:
        for nom, octets in fichiers.items():
            info = tarfile.TarInfo(nom)
            info.size, info.mode = len(octets), 0o644
            tar.addfile(info, io.BytesIO(octets))
        for info in en_plus:
            tar.addfile(info)
    return tampon.getvalue()


class Hote:
    def __init__(self, dossier: Path) -> None:
        exiger_linux("flock", "sha256sum", "tar", "python3")
        self.d = dossier
        self.racine = dossier / "racine"
        (self.racine / "verrous").mkdir(parents=True)
        self.dossier, self.avant = self.racine / "donnees-outils", self.racine / "donnees-outils.avant"

    def poser(self, fichiers: dict[str, bytes]) -> None:
        self.dossier.mkdir(exist_ok=True)
        for nom, octets in fichiers.items():
            (self.dossier / nom).write_bytes(octets)

    def etat(self) -> dict[str, bytes]:
        return {p.name: p.read_bytes() for p in self.dossier.iterdir()} if self.dossier.exists() else {}

    def env(self, **plus: str) -> dict[str, str]:
        return {"PATH": "/usr/bin:/bin", "RECO_V2_RACINE": str(self.racine), "RECO_HORAIRE_MAINTENANT": HEURE, **plus}

    def lancer(self, *args: str, entree: bytes = b"", **plus: str) -> subprocess.CompletedProcess[bytes]:
        return subprocess.run(["sh", str(SCRIPT), *args], input=entree, env=self.env(**plus), capture_output=True, timeout=DELAI, check=False)

    def remettre(self, fichiers: dict[str, bytes], **plus: str) -> subprocess.CompletedProcess[bytes]:
        return self.lancer("remettre", entree=envoi(fichiers), **plus)

    def restes(self) -> list[str]:
        """Ce qui traîne à côté du dossier : ni envoi provisoire, ni rien d'autre."""
        return sorted(p.name for p in self.racine.iterdir() if p.name not in ("verrous", "donnees-outils", "donnees-outils.avant"))


@pytest.fixture
def hote(tmp_path: Path) -> Hote:
    return Hote(tmp_path)


def refuse(h: Hote, r: subprocess.CompletedProcess[bytes], avant: dict[str, bytes], dit: str, code: int = 3) -> None:
    assert (r.returncode, dit in r.stderr.decode()) == (code, True), (r.returncode, r.stderr.decode())
    assert h.etat() == avant and not h.avant.exists() and h.restes() == []


@pytest.mark.parametrize("args", [(), ("copier",), ("prendre", "x"), ("remettre", "x")])
def test_un_appel_faux_rend_2(hote: Hote, args: tuple[str, ...]) -> None:
    r = hote.lancer(*args)
    assert (r.returncode, b"usage" in r.stderr) == (2, True), r.stderr
    assert not hote.dossier.exists()


@pytest.mark.parametrize("deja", [None, {}, {"notes.txt": b"a moi\n"}], ids=["absent", "vide", "sans-fichier-de-la-liste"])
def test_premier_remplissage_sans_empreintes_est_accepte(hote: Hote, deja: dict[str, bytes] | None) -> None:
    if deja is not None:
        hote.poser(deja)
    r = hote.remettre(contenu("neuf"))
    assert r.returncode == 0, r.stderr.decode()
    assert hote.etat() == {**(deja or {}), **contenu("neuf")}
    assert not hote.avant.exists() and hote.restes() == []


def test_empreintes_sans_original_sur_l_hote_est_refuse(hote: Hote) -> None:
    r = hote.remettre({**contenu("neuf"), "EMPREINTES": empreintes(contenu("vieux"))})
    refuse(hote, r, {}, "l'original a disparu depuis la prise")
    assert not hote.dossier.exists()


def test_un_original_present_sans_empreintes_dans_l_envoi_est_refuse(hote: Hote) -> None:
    hote.poser(contenu("vieux"))
    refuse(hote, hote.remettre(contenu("neuf")), contenu("vieux"), "l'envoi n'a pas d'EMPREINTES")


def test_empreintes_egales_remplacent_fichier_par_fichier_et_gardent_l_etat_d_avant(hote: Hote) -> None:
    hote.poser(contenu("vieux"))
    inode = hote.dossier.stat().st_ino
    r = hote.remettre({**contenu("neuf"), "EMPREINTES": empreintes(contenu("vieux"))})
    assert r.returncode == 0, r.stderr.decode()
    assert hote.etat() == contenu("neuf")
    assert hote.dossier.stat().st_ino == inode  # un conteneur en marche garde le dossier qu'il a monté
    assert {p.name: p.read_bytes() for p in (hote.avant / DATE).iterdir()} == contenu("vieux")
    assert [p.name for p in hote.avant.iterdir()] == [DATE] and hote.restes() == []


@pytest.mark.parametrize("cas", ["change", "fichier-en-plus", "fichier-en-moins"])
def test_un_original_change_depuis_la_prise_est_refuse(hote: Hote, cas: str) -> None:
    prise = contenu("vieux")
    sur_place = dict(prise)
    if cas == "change":
        sur_place["senscritique.json"] = b'{"ecrit": "entre-temps"}\n'
    elif cas == "fichier-en-plus":
        del prise["senscritique.json"]
    else:
        del sur_place["senscritique.json"]
    hote.poser(sur_place)
    r = hote.remettre({**contenu("neuf"), "EMPREINTES": empreintes(prise)})
    refuse(hote, r, sur_place, "l'original a changé depuis la prise")


def sans(nom: str) -> dict[str, bytes]:
    return {n: o for n, o in contenu("neuf").items() if n != nom}


def special(nom: str, genre: bytes, cible: str = "") -> tarfile.TarInfo:
    info = tarfile.TarInfo(nom)
    info.type, info.linkname = genre, cible
    return info


MAUVAIS = [
    ("manquant", sans("senscritique.json"), (), "manque ou est vide : senscritique.json"),
    ("vide", {**contenu("neuf"), "senscritique.json": b""}, (), "manque ou est vide : senscritique.json"),
    ("json-illisible", {**contenu("neuf"), "senscritique.json": b"{\n"}, (), "JSON illisible : senscritique.json"),
    ("retour-chariot", {**contenu("neuf"), "senscritique.json": b'{}\r\n'}, (), "retour chariot : senscritique.json"),
    ("hors-liste", {**contenu("neuf"), "autre.json": b"{}\n"}, (), "hors de la liste : autre.json"),
    ("sous-dossier", {**contenu("neuf"), "a/senscritique.json": b"{}\n"}, (), "hors de la liste : a/senscritique.json"),
    ("lien", sans("senscritique.json"), (special("senscritique.json", tarfile.SYMTYPE, "types_alignes.json"),), "fichiers ordinaires"),
    ("dossier", contenu("neuf"), (special("d", tarfile.DIRTYPE),), "fichiers ordinaires"),
    ("en-double", contenu("neuf"), (special("senscritique.json", tarfile.REGTYPE),), "en double : senscritique.json"),
]


@pytest.mark.parametrize(("fichiers", "en_plus", "dit"), [c[1:] for c in MAUVAIS], ids=[c[0] for c in MAUVAIS])
def test_un_envoi_mauvais_est_refuse_avant_toute_ecriture(hote: Hote, fichiers: dict[str, bytes], en_plus: tuple, dit: str) -> None:
    hote.poser(contenu("vieux"))  # les empreintes sont bonnes : seul le défaut de l'envoi peut faire refuser
    octets = envoi({**fichiers, "EMPREINTES": empreintes(contenu("vieux"))}, en_plus=en_plus)
    refuse(hote, hote.lancer("remettre", entree=octets), contenu("vieux"), dit)


@pytest.mark.parametrize("octets", [b"pas un tar\n", b""], ids=["illisible", "rien"])
def test_une_entree_qui_n_est_pas_un_envoi_est_refusee(hote: Hote, octets: bytes) -> None:
    hote.poser(contenu("vieux"))
    r = hote.lancer("remettre", entree=octets)
    assert r.returncode == 3, r.stderr.decode()
    assert hote.etat() == contenu("vieux") and not hote.avant.exists() and hote.restes() == []


def test_le_verrou_des_etapes_pris_rend_75_sans_rien_toucher(hote: Hote) -> None:
    hote.poser(contenu("vieux"))
    with verrou_tenu(hote.racine / "verrous/etape.lock"):
        r = hote.remettre({**contenu("neuf"), "EMPREINTES": empreintes(contenu("vieux"))})
    refuse(hote, r, contenu("vieux"), "verrou des étapes est pris", code=75)


def test_une_coupure_entre_deux_fichiers_puis_une_relance_refuse_et_l_etat_d_avant_reste(hote: Hote) -> None:
    hote.poser(contenu("vieux"))
    (hote.d / "bin").mkdir()
    cale = hote.d / "bin/mv"  # le premier renommage passe, puis le script est tué net
    cale.write_text('#!/bin/sh\n/bin/mv "$@"\nkill -9 "$PPID"\n', encoding="utf-8", newline="\n")
    cale.chmod(0o755)
    paquet = {**contenu("neuf"), "EMPREINTES": empreintes(contenu("vieux"))}
    r = hote.remettre(paquet, PATH=f"{hote.d / 'bin'}:/usr/bin:/bin")
    assert r.returncode == -9, (r.returncode, r.stderr.decode())
    melange = {**contenu("vieux"), NOMS[0]: contenu("neuf")[NOMS[0]]}  # le premier de la liste
    assert hote.etat() == melange
    assert {p.name: p.read_bytes() for p in (hote.avant / DATE).iterdir()} == contenu("vieux")
    r = hote.remettre(paquet)
    assert (r.returncode, "donnees-outils.avant" in r.stderr.decode()) == (3, True), r.stderr.decode()
    assert hote.etat() == melange and [p.name for p in hote.avant.iterdir()] == [DATE]


def test_une_copie_d_avant_de_la_meme_seconde_n_est_jamais_ecrasee(hote: Hote) -> None:
    hote.poser(contenu("vieux"))
    assert hote.remettre({**contenu("neuf"), "EMPREINTES": empreintes(contenu("vieux"))}).returncode == 0
    r = hote.remettre({**contenu("tiers"), "EMPREINTES": empreintes(contenu("neuf"))})
    assert r.returncode == 5, r.stderr.decode()
    assert hote.etat() == contenu("neuf")
    assert {p.name: p.read_bytes() for p in (hote.avant / DATE).iterdir()} == contenu("vieux")


def test_prendre_rend_les_fichiers_et_leurs_empreintes_que_remettre_accepte(hote: Hote) -> None:
    hote.poser({**contenu("vieux"), "notes.txt": b"a moi\n"})
    pris = hote.lancer("prendre")
    assert pris.returncode == 0, pris.stderr.decode()
    with tarfile.open(fileobj=io.BytesIO(pris.stdout)) as tar:
        recu = {m.name: tar.extractfile(m).read() for m in tar.getmembers()}
    assert sorted(recu) == sorted([*NOMS, "EMPREINTES"])
    assert recu == {**contenu("vieux"), "EMPREINTES": empreintes(contenu("vieux"))}
    r = hote.lancer("remettre", entree=pris.stdout)
    assert r.returncode == 0, r.stderr.decode()


def test_prendre_un_dossier_ou_il_manque_un_fichier_rend_les_autres_et_le_dit(hote: Hote) -> None:
    hote.poser({n: o for n, o in contenu("vieux").items() if n != "senscritique.json"})
    pris = hote.lancer("prendre")
    assert pris.returncode == 0 and "senscritique.json" in pris.stderr.decode(), pris.stderr.decode()
    with tarfile.open(fileobj=io.BytesIO(pris.stdout)) as tar:
        assert sorted(tar.getnames()) == sorted([n for n in NOMS if n != "senscritique.json"] + ["EMPREINTES"])


def test_prendre_sans_aucun_fichier_refuse(hote: Hote) -> None:
    r = hote.lancer("prendre")
    assert (r.returncode, r.stdout) == (3, b""), r.stderr.decode()
