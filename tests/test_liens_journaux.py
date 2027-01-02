"""Les journaux des liens (`tools/liens_journaux.py`, plan 2c-2 § 5 et § 6.4 E ; `04` § 4).

`retraits.jsonl` (R-L2) et `adresses.jsonl` (R-L5) : schéma fermé, ajout
seul en un tampon, `fsync`, dédoublonnage (D11), lignes illisibles sautées.
La fixture automatique `_journaux_des_liens` du `conftest` redirige le dossier
sous `tmp_path` et contrôle au démontage les lignes écrites.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import UTC, datetime, timedelta

import pytest

import _liens_journaux_controle as controle
import common
import liens_journaux as lj

MAINTENANT = datetime(2026, 11, 13, 7, 30, 0, 123456, tzinfo=UTC)
LE = "2026-11-13T07:30:00.123Z"
RETRAIT = {"etape": "chercher-liens", "regle": "R-L2", "sourceId": "demo", "carte": "ubm-1",
           "plateforme": "deezer.com", "url": "https://www.deezer.com/search/x",
           "cle": "https://www.deezer.com/search/x", "label": "Deezer", "direct": "https://www.deezer.com/album/1"}
ADRESSE = {"etape": "chercher-liens", "sourceId": "demo", "carte": "ubm-1", "cle": "https://www.themoviedb.org/movie/1",
           "url": "https://www.themoviedb.org/movie/1", "etat": "non-verifie",
           "avant": "https://www.themoviedb.org/movie/1-slug"}


def _chemin(journal):
    return lj.dossier() / journal


def _lignes(journal):
    return [json.loads(x) for x in _chemin(journal).read_bytes().split(b"\n") if x]


# --- Le schéma fermé -----------------------------------------------------------------------

def test_r_l2_et_r_l5_les_lignes_valides_passent():
    lj.valider(lj.RETRAITS, {**RETRAIT, "le": LE})
    lj.valider(lj.RETRAITS, {**RETRAIT, "le": LE, "region": "FR", "etape": "reunion"})
    lj.valider(lj.RETRAITS, {**{k: v for k, v in RETRAIT.items() if k != "carte"}, "oeuvre": "o1", "le": LE})
    lj.valider(lj.ADRESSES, {**ADRESSE, "le": LE, "region": "FR"})
    for etat in ("ok", "mort", "douteux"):
        lj.valider(lj.ADRESSES, {**{k: v for k, v in ADRESSE.items() if k != "avant"}, "etat": etat, "le": LE})
    lj.valider(lj.RETRAITS, {**RETRAIT, "le": LE, "label": ""})  # A3 : `lire_lien` admet un libellé vide


def _sans(ligne, *cles):
    return {k: v for k, v in ligne.items() if k not in cles}


REFUS = [
    ("clé de trop", lj.RETRAITS, {**RETRAIT, "le": LE, "note": "x"}),
    ("requise absente", lj.RETRAITS, _sans({**RETRAIT, "le": LE}, "direct")),
    ("le absent", lj.ADRESSES, ADRESSE),
    ("type faux", lj.RETRAITS, {**RETRAIT, "le": LE, "label": 3}),
    ("région non textuelle", lj.ADRESSES, {**ADRESSE, "le": LE, "region": None}),
    ("carte et oeuvre", lj.RETRAITS, {**RETRAIT, "le": LE, "oeuvre": "o1"}),
    ("ni carte ni oeuvre", lj.ADRESSES, _sans({**ADRESSE, "le": LE}, "carte")),
    ("etape hors liste", lj.RETRAITS, {**RETRAIT, "le": LE, "etape": "finaliser"}),
    ("regle hors liste", lj.RETRAITS, {**RETRAIT, "le": LE, "regle": "R-L5"}),
    ("etat hors liste", lj.ADRESSES, {**ADRESSE, "le": LE, "etat": "vivant"}),
    ("avant avec ok", lj.ADRESSES, {**ADRESSE, "le": LE, "etat": "ok"}),
    ("le sans millisecondes", lj.ADRESSES, {**ADRESSE, "le": "2026-11-13T07:30:00Z"}),
    ("le sans Z", lj.ADRESSES, {**ADRESSE, "le": "2026-11-13T07:30:00.123+00:00"}),
    ("le suivi d'un saut de ligne", lj.ADRESSES, {**ADRESSE, "le": LE + "\n"}),
    ("A3 : sourceId vide", lj.RETRAITS, {**RETRAIT, "le": LE, "sourceId": ""}),
    ("A3 : région vide", lj.ADRESSES, {**ADRESSE, "le": LE, "region": ""}),
    ("A3 : le au mois 13", lj.ADRESSES, {**ADRESSE, "le": "2026-13-13T07:30:00.123Z"}),
    ("A3 : le à 25 h", lj.RETRAITS, {**RETRAIT, "le": "2026-11-13T25:30:00.123Z"}),
    ("journal inconnu", "autre.jsonl", {**ADRESSE, "le": LE}),
    ("pas un objet", lj.ADRESSES, [ADRESSE]),
]


@pytest.mark.parametrize(("journal", "ligne"), [(j, l) for _n, j, l in REFUS], ids=[n for n, _j, _l in REFUS])
def test_04_4_le_schema_ferme_refuse(journal, ligne):
    with pytest.raises(ValueError):
        lj.valider(journal, ligne)


@pytest.mark.parametrize(("ecrire", "ligne"), [
    (lj.ajouter_retraits, {**RETRAIT, "note": "x"}),
    (lj.ajouter_retraits, {**RETRAIT, "regle": "R-L5"}),
    (lj.ajouter_adresses, {**ADRESSE, "etat": "ok"}),
    (lj.ajouter_adresses, {**ADRESSE, "etape": "relecture"}),
])
def test_04_4_une_ligne_fausse_et_rien_n_est_ecrit(ecrire, ligne):
    bonne = RETRAIT if ecrire is lj.ajouter_retraits else ADRESSE
    with pytest.raises(ValueError):
        ecrire([bonne, ligne], maintenant=MAINTENANT)
    assert not lj.dossier().exists()
    assert lj._TRACE == []


def test_lire_ne_rend_que_les_objets_valides(caplog):
    lj.dossier().mkdir(parents=True)
    bonne = json.dumps({**ADRESSE, "le": LE}).encode()
    _chemin(lj.ADRESSES).write_bytes(b"\n".join([
        bonne, b"{pas du json", b"[1]", json.dumps({**ADRESSE, "le": LE, "etat": "x"}).encode(),
        b"\xff\xfe", b"", bonne]) + b"\n")
    with caplog.at_level(logging.WARNING, logger="reco"):
        lues, autres = lj.lire(lj.ADRESSES)
    assert lues == [{**ADRESSE, "le": LE}] * 2
    assert autres == 5
    assert [r.args[:2] for r in caplog.records] == [("adresses.jsonl", n) for n in (2, 3, 4, 5, 6)]


def test_lire_un_journal_inconnu():
    with pytest.raises(ValueError):
        lj.lire("autre.jsonl")


# --- L'ajout seul ----------------------------------------------------------------------------

def test_l_ecriture_cree_liens_avec_ses_parents_et_le_horodatage(monkeypatch, tmp_path):
    monkeypatch.setattr(lj, "DOSSIER", tmp_path / "a" / "b" / "liens")
    assert lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT) == 1
    assert _lignes(lj.RETRAITS) == [{**RETRAIT, "le": LE}]
    octets = _chemin(lj.RETRAITS).read_bytes()
    assert b"\r" not in octets
    assert octets == (json.dumps({**RETRAIT, "le": LE}, ensure_ascii=False, sort_keys=True,
                                 separators=(",", ":")) + "\n").encode()
    assert lj._TRACE == [(_chemin(lj.RETRAITS), 0, len(octets))]


def test_l_horloge_par_defaut_est_l_instant_utc():
    avant = datetime.now(UTC)
    lj.ajouter_adresses([ADRESSE])
    le = datetime.strptime(_lignes(lj.ADRESSES)[0]["le"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=UTC)
    assert avant - timedelta(seconds=1) <= le <= datetime.now(UTC)


def test_les_octets_d_avant_restent_un_prefixe_et_la_ligne_tronquee_est_reparee(caplog):
    lj.dossier().mkdir(parents=True)
    avant = json.dumps({**RETRAIT, "le": LE}).encode() + b"\n" + b'{"le": "2026-11'
    _chemin(lj.RETRAITS).write_bytes(avant)
    with caplog.at_level(logging.WARNING, logger="reco"):
        assert lj.lire(lj.RETRAITS)[1] == 1
    ecrits = []
    vrai = os.write
    espion = pytest.MonkeyPatch()  # à part : défaire `monkeypatch` déferait aussi le conftest
    espion.setattr(lj.os, "write", lambda fd, b: ecrits.append(bytes(b)) or vrai(fd, b))
    try:
        assert lj.ajouter_retraits([{**RETRAIT, "carte": "ubm-2"}], maintenant=MAINTENANT) == 1
    finally:
        espion.undo()
    octets = _chemin(lj.RETRAITS).read_bytes()
    assert octets.startswith(avant)
    assert len(ecrits) == 1 and ecrits[0].startswith(b"\n{")  # un seul tampon, réparation comprise
    assert octets == avant + ecrits[0]
    lues, autres = lj.lire(lj.RETRAITS)
    assert [l["carte"] for l in lues] == ["ubm-1", "ubm-2"] and autres == 1
    chemin, debut, fin = lj._TRACE[0]
    assert (debut, fin) == (len(avant) + 1, len(octets))


@pytest.mark.parametrize(("ecrire", "journal", "ligne", "autre"), [
    (lj.ajouter_retraits, lj.RETRAITS, RETRAIT, {**RETRAIT, "carte": "ubm-2"}),
    (lj.ajouter_adresses, lj.ADRESSES, ADRESSE, {**ADRESSE, "carte": "ubm-2"}),
])
def test_une_derniere_ligne_complete_sans_saut_compte_et_n_est_pas_doublee(ecrire, journal, ligne, autre):
    """Revue 1 de 2c-2a : une panne avant le dernier octet laisse une ligne complète sans `\\n` ;
    elle compte pour le dédoublonnage, et la réparation ne lui ajoute que le saut."""
    vrai, appels = os.write, []

    def tout_sauf_le_dernier_octet(fd, b):
        appels.append(len(b))
        if len(appels) > 1:
            raise OSError("disque arraché")
        return vrai(fd, bytes(b[:-1]))

    panne = pytest.MonkeyPatch()  # à part : défaire `monkeypatch` déferait aussi le conftest
    panne.setattr(lj.os, "write", tout_sauf_le_dernier_octet)
    try:
        with pytest.raises(OSError, match="arraché"):
            ecrire([ligne], maintenant=MAINTENANT)
    finally:
        panne.undo()
    assert not _chemin(journal).read_bytes().endswith(b"\n")
    assert lj.lire(journal) == ([{**ligne, "le": LE}], 0)
    assert ecrire([ligne], maintenant=MAINTENANT) == 0  # déjà là : pas de double
    assert ecrire([autre], maintenant=MAINTENANT) == 1
    lues, autres = lj.lire(journal)
    assert [l["carte"] for l in lues] == ["ubm-1", "ubm-2"] and autres == 0
    assert b"\n\n" not in _chemin(journal).read_bytes()


def test_un_fichier_qui_finit_par_un_saut_n_est_pas_repare():
    lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT)
    lj.ajouter_retraits([{**RETRAIT, "carte": "ubm-2"}], maintenant=MAINTENANT)
    assert b"\n\n" not in _chemin(lj.RETRAITS).read_bytes()
    assert lj.lire(lj.RETRAITS)[1] == 0


def test_os_write_par_morceaux_puis_zero_octet(monkeypatch):
    vrai = os.write
    monkeypatch.setattr(lj.os, "write", lambda fd, b: vrai(fd, bytes(b[:7])))
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT) == 1
    assert _lignes(lj.ADRESSES) == [{**ADRESSE, "le": LE}]
    assert len(lj._TRACE) == 1
    monkeypatch.setattr(lj.os, "write", lambda _fd, _b: 0)
    with pytest.raises(OSError):
        lj.ajouter_adresses([{**ADRESSE, "carte": "ubm-2"}], maintenant=MAINTENANT)
    assert len(lj._TRACE) == 1  # l'écriture qui échoue n'y laisse rien


class _Disque:
    """Doublures d'`os.open` et d'`os.fsync` : un dossier s'« ouvre » sur un fichier témoin."""

    def __init__(self, tmp_path):
        self.temoin = tmp_path / "temoin"
        self.temoin.write_bytes(b"")
        self.chemins, self.dossiers, self.synchronises = {}, set(), []
        self.vrai_open, self.vrai_fsync = os.open, os.fsync

    def open(self, chemin, flags, *args):
        dossier = os.path.isdir(chemin)
        fd = self.vrai_open(self.temoin if dossier else chemin, flags, *args)
        self.chemins[fd] = os.fspath(chemin)
        if dossier:
            self.dossiers.add(fd)
        return fd

    def fsync(self, fd):
        self.synchronises.append(os.path.basename(self.chemins[fd]))
        if fd not in self.dossiers:  # Windows refuse `fsync` sur un descripteur en lecture seule
            self.vrai_fsync(fd)


@pytest.mark.parametrize(("posix", "attendu"), [
    (True, [["adresses.jsonl", "liens", "output"], ["adresses.jsonl"], ["retraits.jsonl", "liens"]]),
    (False, [["adresses.jsonl"], ["adresses.jsonl"], ["retraits.jsonl"]]),
])
def test_les_fsync_du_fichier_de_liens_et_d_output(monkeypatch, tmp_path, posix, attendu):
    disque = _Disque(tmp_path)
    monkeypatch.setattr(lj, "DOSSIER", tmp_path / "output" / "liens")
    monkeypatch.setattr(lj, "_POSIX", posix)
    monkeypatch.setattr(lj.os, "open", disque.open)
    monkeypatch.setattr(lj.os, "fsync", disque.fsync)
    vus = []
    for ecrire, ligne in ((lj.ajouter_adresses, ADRESSE), (lj.ajouter_adresses, {**ADRESSE, "carte": "ubm-2"}),
                          (lj.ajouter_retraits, RETRAIT)):
        disque.synchronises = []
        ecrire([ligne], maintenant=MAINTENANT)
        vus.append(disque.synchronises)
    assert vus == attendu


# --- Le dédoublonnage ------------------------------------------------------------------------

def test_r_l2_une_ligne_de_retrait_par_jour_et_par_region():
    assert lj.ajouter_retraits([RETRAIT, RETRAIT], maintenant=MAINTENANT) == 1
    assert lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT + timedelta(hours=1)) == 0
    assert lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT + timedelta(days=1)) == 1
    assert lj.ajouter_retraits([{**RETRAIT, "region": "FR"}, {**RETRAIT, "region": "BE"}],
                               maintenant=MAINTENANT) == 2
    oeuvre = {**_sans(RETRAIT, "carte"), "oeuvre": "ubm-1"}  # une œuvre n'est pas la carte de même nom
    assert lj.ajouter_retraits([oeuvre], maintenant=MAINTENANT) == 1
    assert len(_lignes(lj.RETRAITS)) == 5


def test_d11_seul_non_verifie_se_dedoublonne():
    ok = {**_sans(ADRESSE, "avant"), "etat": "ok"}
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT) == 1
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT + timedelta(days=3)) == 0
    assert lj.ajouter_adresses([ok, ok], maintenant=MAINTENANT) == 2
    assert lj.ajouter_adresses([ADRESSE, ADRESSE], maintenant=MAINTENANT) == 1  # après ok, de nouveau à vérifier
    assert lj.ajouter_adresses([{**ADRESSE, "region": "FR"}], maintenant=MAINTENANT) == 1
    assert [l["etat"] for l in _lignes(lj.ADRESSES)] == ["non-verifie", "ok", "ok", "non-verifie", "non-verifie"]


def test_une_ligne_illisible_ne_compte_pas_pour_le_dedoublonnage():
    lj.dossier().mkdir(parents=True)
    _chemin(lj.ADRESSES).write_bytes(json.dumps({**ADRESSE, "le": "mauvais"}).encode() + b"\n")
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT) == 1


# --- L'état lu une fois par épisode (2c-2b, remarque 15 de la relecture ciblée) -------------

def _compter_lectures(monkeypatch):
    lectures = []
    vraie = lj.lire

    def comptee(journal):
        lectures.append(journal)
        return vraie(journal)

    monkeypatch.setattr(lj, "lire", comptee)
    return lectures


def test_remarque_15_l_etat_des_journaux_se_lit_une_fois_et_suit_les_ecritures(monkeypatch):
    lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT)
    lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT)
    lectures = _compter_lectures(monkeypatch)
    etat = lj.etat_des_journaux()
    assert sorted(lectures) == [lj.ADRESSES, lj.RETRAITS]
    autre = {**RETRAIT, "carte": "ubm-2"}
    assert lj.ajouter_retraits([RETRAIT, autre], maintenant=MAINTENANT, etat=etat) == 1
    assert lj.ajouter_retraits([autre], maintenant=MAINTENANT, etat=etat) == 0  # l'état a suivi l'écriture
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT, etat=etat) == 0
    ok = {**_sans(ADRESSE, "avant"), "etat": "ok"}
    assert lj.ajouter_adresses([ok], maintenant=MAINTENANT, etat=etat) == 1
    assert lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT, etat=etat) == 1  # après ok, de nouveau
    assert len(lectures) == 2  # aucune relecture du fichier
    assert len(_lignes(lj.RETRAITS)) == 2 and len(_lignes(lj.ADRESSES)) == 3


def test_remarque_15_l_etat_ne_change_qu_apres_une_ecriture_reussie(monkeypatch):
    etat = lj.etat_des_journaux()

    def en_panne(*_a, **_k):
        raise OSError("disque plein")

    monkeypatch.setattr(lj, "_ecrire", en_panne)
    with pytest.raises(OSError):
        lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT, etat=etat)
    with pytest.raises(OSError):
        lj.ajouter_adresses([ADRESSE], maintenant=MAINTENANT, etat=etat)
    assert etat == lj.etat_des_journaux()
    assert not etat.retraits and not etat.adresses


def test_e3_l_etat_suit_les_ecritures_sans_etre_recopie():
    """Ménage de 2c-2b (E3) : un ajout complète les ensembles de l'état, il ne les recopie pas en entier."""
    etat = lj.etat_des_journaux()
    retraits, adresses = etat.retraits, etat.adresses
    assert lj.ajouter_retraits([RETRAIT, RETRAIT], maintenant=MAINTENANT, etat=etat) == 1
    assert lj.ajouter_adresses([ADRESSE, ADRESSE], maintenant=MAINTENANT, etat=etat) == 1
    assert etat.retraits is retraits and etat.adresses is adresses
    assert etat == lj.etat_des_journaux()


def test_rien_a_ecrire_n_ecrit_rien():
    assert lj.ajouter_retraits([], maintenant=MAINTENANT) == 0
    assert not lj.dossier().exists()


# --- Les chemins --------------------------------------------------------------------------

def test_fichier_absent_ou_vide():
    assert lj.lire(lj.RETRAITS) == ([], 0)
    lj.dossier().mkdir(parents=True)
    _chemin(lj.RETRAITS).write_bytes(b"")
    assert lj.lire(lj.RETRAITS) == ([], 0)
    lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT)
    assert _chemin(lj.RETRAITS).read_bytes().startswith(b"{")  # un fichier vide n'a rien à réparer


def test_le_dossier_se_resout_a_l_appel(monkeypatch, tmp_path):
    monkeypatch.setattr(lj, "DOSSIER", None)
    monkeypatch.setattr(common, "OUTPUT_DIR", tmp_path / "sortie")
    assert lj.dossier() == tmp_path / "sortie" / "liens"
    lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT)
    assert (tmp_path / "sortie" / "liens" / "retraits.jsonl").is_file()


# --- Le démontage et l'hygiène (`04` § 4) -----------------------------------------------

def test_le_demontage_ne_valide_que_les_lignes_de_l_ecrivain():
    lj.dossier().mkdir(parents=True)
    _chemin(lj.RETRAITS).write_bytes(b'{"faux": 1}\n')  # écrite à la main
    lj.ajouter_retraits([RETRAIT], maintenant=MAINTENANT)
    assert controle.verifier_trace() == 1
    lj._TRACE.append((_chemin(lj.RETRAITS), 0, 12))  # une plage qui couvrirait la ligne fausse
    with pytest.raises(ValueError):
        controle.verifier_trace()
    lj._TRACE.pop()


def test_le_demontage_controle_l_hygiene():
    lj.ajouter_retraits([{**RETRAIT, "label": "Bearer abc"}], maintenant=MAINTENANT)
    with pytest.raises(AssertionError, match="Bearer"):
        controle.verifier_trace()
    lj._TRACE.clear()


@pytest.mark.parametrize("valeur", ["Cookie: x", "Authorization", "Bearer x", "-----BEGIN KEY",
                                    "http://192.0.2.10:8080/", "10.0.0.1", "fe80::1", "https://[2001:db8::1]/",
                                    {"a": "127.0.0.1"}])
def test_hygiene_refuse(valeur):
    with pytest.raises(AssertionError):
        controle.hygiene({"le": LE, "url": valeur})


@pytest.mark.parametrize("valeur", ["https://www.deezer.com/album/1", "999.1.1.1", "1.2.3", "youtube:channel:UCab",
                                    "\x00youtube:@x", "https://store.steampowered.com/app/620/?l=french",
                                    "https://www.themoviedb.org/movie/123-x/watch?locale=FR", "ab:cd", 3])
def test_hygiene_accepte(valeur):
    controle.hygiene({"le": "2026-11-13T07:30:00.123Z", "url": valeur})
