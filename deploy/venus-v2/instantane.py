"""La copie de sauvegarde de la V2 sur l'hôte : la table, la télémétrie, le résumé, le manifeste, la rotation et le ménage (PR-SAUVEGARDE, plan du 25/11/2026).

SAUV-D4 : la table des chemins vit ici, une seule fois (F2). `instantane-v2.sh` la lit pour copier, et
`restaurer-v2.sh remettre` pour remettre chaque chemin à sa place ; la copie reproduit les chemins de la racine
(`<copie>/editorial/`, `<copie>/output/pipeline/`…). Le sort de chaque chemin de `output/` a été relevé dans le code qui
l'écrit, et le test IP-0 échoue sur un chemin écrit par `tools/`, `deploy/venus-v2/` ou `src/` que la table ne nomme pas.
`output/audience` (visites de la V1, `src/lib/audience`) et `output/lint` (rapports de `tools/lint_dataset.py`, lancé à
la main) s'y ajoutent, en archive brute : le relevé de S3a les a trouvés, le plan ne les listait pas. Bibliothèque standard seule, Python 3.9 et plus, comme `horaire.py`.

Ligne de commande, pour les scripts `sh` de l'hôte : `python3 instantane.py <sous-commande>`.

- `table` : un chemin par ligne, `<sort>\\t<chemin>` (code 0). Les sorts : `copie` (copié par `rsync` ; absent, il fait
  échouer la copie), `facultatif` (copié s'il existe ; absent, il est noté dans `RESUME.json`, jamais créé à la source),
  `sqlite` (copié par `telemetrie`), `brut` (l'archive brute de `backup-venus-local.sh` le garde, pas la copie), `non`
  (ni l'un ni l'autre : verrous, secrets et code, base et copie du site, qu'un renvoi complet refait).
- `telemetrie <source> <destination>` : copie la base SQLite de la télémétrie, qui s'écrit à chaud. Affiche `copiee`
  (code 0), ou `absente` (code 0 : rien n'est créé, ni à la source ni à la destination). Une base abîmée est refusée
  (code 1, la raison sur la sortie d'erreur, aucune copie laissée). Code 2 : appel faux.

Seconde moitié (tranche S3b). Chaque sous-commande rend 0 (rien à dire, ou ses lignes sur la sortie standard), 1 (refus,
la raison sur la sortie d'erreur, une ligne par chemin refusé) ou 2 (appel faux). L'heure est `RECO_HORAIRE_MAINTENANT`,
sinon l'horloge, en UTC. Ordre d'appel du script `sh` : la télémétrie (E5, sous les verrous, avec son contrôle d'intégrité), `ensemble <copie>`
(E7), la vérification (E9), `resume` (E10), puis `manifeste` (E11) et `ensemble --manifeste` après `sha256sum -c --strict`, `nom`, `mv`,
`rotation` (E13) ; `derniere` n'est appelée que par l'alerte d'un échec.

- `ensemble <copie> [--manifeste]` : refuse (nommés) un lien symbolique, un fichier spécial, un nom à échapper
  (saut de ligne, barre oblique inverse), un segment `data` et un nom en `.tar.gz` ; avec `--manifeste`, la copie n'a rien
  de plus ni de moins que `MANIFESTE.sha256`.
- `resume <copie> <verification.json> <version>` : écrit `RESUME.json` (`v`, `le`, `version`, `numero`, `empreinte`, `comptes`
  de fichiers par chemin, `absents`, `bloquants`) d'après la ligne de `verifier-copie.ts`, refusée si elle n'est ni
  `saine` ni `gardee` ; un chemin « copié » absent de la copie est refusé (E10 avant E11, qui le couvre : O-04).
- `manifeste <copie>` : écrit `MANIFESTE.sha256` (format `sha256sum`, trié, LF, sans lui-même) ; il refuse comme `ensemble`.
- `nom <dossier>` : affiche `AAAAMMJJ-HHMM` ; 1 s'il existe déjà.
- `rotation <dossier> <nom>` : garde la nouvelle et la précédente. Une ligne `<genre>\\t<détail>` par fait : `efface` (la copie
  est d'abord renommée `.a-effacer-<nom>`), `futur` (une copie datée de plus de 10 min dans le futur n'est ni comptée ni
  effacée), `garde` (le `numero` recule, ou est illisible : rien n'est effacé).
- `derniere <dossier>` (T1-10) : affiche le nom de la plus récente des copies que la rotation compte (pas celles datées de plus de 10 min
  dans le futur) ; rien si le dossier est absent ou n'en a aucune. N'efface rien.
- `menage <dossier>` : efface les `.en-cours-*` et `.a-effacer-*` (un `efface\\t<nom>` par reste), et rien d'autre.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

UTC = timezone.utc  # noqa: UP017 : `datetime.UTC` n'existe qu'à partir de Python 3.11
MANIFESTE, RESUME, FORMAT_NOM = "MANIFESTE.sha256", "RESUME.json", "%Y%m%d-%H%M"
LIGNE, FORME = re.compile(r"([0-9a-f]{64})  (.+)"), re.compile(r"[0-9]{8}-[0-9]{4}")


def maintenant() -> datetime:
    """L'heure en UTC : `RECO_HORAIRE_MAINTENANT` quand elle est posée (F15), par la fonction de `horaire.py` (F2)."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from horaire import maintenant as heure
    return heure()

TABLE: dict[str, tuple[str, ...]] = {
    "copie": ("editorial", "publication", "vignettes", "arbitrages", "donnees-outils", "output/pipeline", "output/transcripts"),
    # `output/bandeaux` (PR-BANDEAUX, B3b, 30/11/2026) : la lecture des bandeaux de l'écran ; elle se recalcule en relisant
    # la vidéo, d'où facultatif (un épisode non lu n'a pas de fichier).
    # `output/rapprochement` (PR-BANDEAUX-JUMELLE, B5, 2/12/2026) : les marques du rapprochement, un fichier par épisode inscrit.
    # Facultatif comme `output/bandeaux` ; sans elles, un épisode non inscrit n'est plus rapproché (aucun appel payant).
    # `output/graphies` (R6 A, 27/11/2026, repris en R6-T1 ; facultatif depuis R6, revue, tour 1, RV1-1) : le registre des graphies
    # corrigées ; ce qu'on a appris ne se recalcule pas, mais le dossier n'existe qu'après la première extraction ou la première
    # écriture au registre : sur un hôte neuf, un `copie` absent ferait échouer la sauvegarde de chaque nuit.
    "facultatif": ("output/liens", "output/curation", "output/youtube", "output/reconciliation", "output/bandeaux", "output/rapprochement",
                    "output/graphies", "output/voix",  # `output/voix` (PR-VOIX, 15/12/2026) : facultatif, le dossier n'existe qu'après le premier calcul
                    # Constaté le 31/12/2026 : ces chemins n'existent qu'après leur première écriture ; obligatoires, ils faisaient échouer
                    # chaque sauvegarde d'un hôte neuf. `output/publication` est le journal des identifiants.
                    "output/types_proposes.json", "output/rss", "output/review-undo", "output/dedup-backup", "output/match_audit",
                    "output/enrich_audit", "output/publication"),
    "sqlite": ("output/telemetry/reco_metrics.sqlite",),
    # `output/bord-site` (BV-2, 7/12/2026, ADR 0064) : écrit par le serveur du site, comme `output/reports` ; le résumé
    # gardé se refait au prochain envoi de la chaîne, et les clics de l'éditeur suivent le sort des signalements.
    # `output/bord` (BV-4a, T7, 8/12/2026, R-12) : écrit par la chaîne (`distant.json`, `envoi.json`, `alertes/`…) ; tout
    # se refait au prochain envoi, et aucun clic n'y est gardé (R-16).
    "brut": ("output/tour", "output/audio", "output/cache", "output/meta", "output/stats", "output/embeddings",
             "output/similar_works", "output/clicks", "output/audience", "output/tmdb_cache", "output/http_cache.sqlite",
             "output/http_cache_meta.sqlite", "output/youtube_channels_cache.json", "output/logs",
             "output/banc_modeles", "output/compare", "output/eval", "output/local_llm_eval", "output/whisper-cmp",
             "output/reports", "output/publier", "output/lint", "output/bord-site", "output/bord"),
    "non": ("output/.review_*.lock", "data", "ecran", "tls", "jeton", "env", "hote", "journaux"),
}


def copier_telemetrie(source: Path | str, destination: Path | str) -> str:
    """`copiee` ou `absente` ; lève `sqlite3.Error` sur une base abîmée, sans laisser de copie."""
    try:  # `mode=ro` : SQLite ne crée rien à la source, une base absente n'est pas créée
        origine = sqlite3.connect(Path(source).resolve().as_uri() + "?mode=ro", uri=True)
    except sqlite3.OperationalError:
        if Path(source).exists():  # illisible, pas absente
            raise
        return "absente"
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    copie = sqlite3.connect(destination)
    try:
        try:
            origine.backup(copie)
            reste = copie.execute("PRAGMA integrity_check").fetchall()
            if reste != [("ok",)]:
                raise sqlite3.DatabaseError("; ".join(ligne[0] for ligne in reste))
        finally:
            copie.close()
            origine.close()
    except sqlite3.Error:
        destination.unlink(missing_ok=True)
        raise
    return "copiee"


def refus_de_nom(relatif: str) -> str | None:
    """Pourquoi un chemin relatif de la copie est refusé (le manifeste et l'archive ne le tiendraient pas), ou `None`."""
    if "\n" in relatif or "\\" in relatif:  # `sha256sum` les écrit échappés
        return "nom à échapper"
    if "data" in relatif.split("/"):  # l'archive de l'hôte exclut `data` : la copie en perdrait la moitié
        return "segment data"
    return "nom en .tar.gz" if relatif.endswith(".tar.gz") else None


def parcourir(dossier: Path):
    """Chaque entrée sous `dossier`, sans suivre un lien symbolique ; une erreur de lecture remonte (F4)."""
    with os.scandir(dossier) as it:
        entrees = sorted(it, key=lambda e: e.name)
    for e in entrees:
        yield e
        if e.is_dir(follow_symlinks=False):
            yield from parcourir(e.path)


def inventaire(copie: Path) -> tuple[set[str], list[str]]:
    """Les fichiers ordinaires de la copie, et un problème par entrée refusée (lien, nom, fichier spécial)."""
    fichiers, problemes = set(), []
    for e in parcourir(copie):
        relatif = Path(e.path).relative_to(copie).as_posix()
        raison = "lien symbolique" if e.is_symlink() else refus_de_nom(relatif)
        if raison is None and not (e.is_dir(follow_symlinks=False) or e.is_file(follow_symlinks=False)):
            raison = "ni fichier ni dossier"
        if raison:
            problemes.append(f"{relatif!r} : {raison}")
        elif e.is_file(follow_symlinks=False):
            fichiers.add(relatif)
    return fichiers, problemes


def ensemble(copie: Path, avec_manifeste: bool) -> list[str]:
    """Les refus d'ensemble ; avec `avec_manifeste`, la copie n'a rien de plus ni de moins que `MANIFESTE.sha256`."""
    fichiers, problemes = inventaire(copie)
    if not avec_manifeste:
        return problemes
    if MANIFESTE not in fichiers:
        return [*problemes, f"{MANIFESTE} absent"]
    fichiers.discard(MANIFESTE)
    nommes = set()
    for ligne in (copie / MANIFESTE).read_text(encoding="utf-8").splitlines():
        m = LIGNE.fullmatch(ligne)
        if m is None:
            problemes.append(f"{MANIFESTE} : ligne illisible {ligne!r}")
        else:
            nommes.add(m[2])
    return [*problemes, *(f"{c!r} : absent du manifeste" for c in sorted(fichiers - nommes)),
            *(f"{c!r} : dans le manifeste, absent de la copie" for c in sorted(nommes - fichiers))]


def empreinte(chemin: Path) -> str:
    h = hashlib.sha256()
    with open(chemin, "rb") as f:
        for bloc in iter(lambda: f.read(1 << 20), b""):
            h.update(bloc)
    return h.hexdigest()


def ecrire_manifeste(copie: Path) -> None:
    """Format de `sha256sum`, trié, en LF, sans lui-même ; refusé (rien d'écrit) si un nom l'est (F17)."""
    fichiers, problemes = inventaire(copie)
    if problemes:
        raise ValueError("\n".join(problemes))
    with open(copie / MANIFESTE, "w", encoding="utf-8", newline="\n") as f:
        f.writelines(f"{empreinte(copie / c)}  {c}\n" for c in sorted(fichiers - {MANIFESTE}))


def ecrire_resume(copie: Path, verification: Path, version: str, le: datetime) -> None:
    """`RESUME.json` : la ligne de `verifier-copie.ts` (saine ou gardée seulement) et ce que la copie contient."""
    ligne = json.loads(verification.read_text(encoding="utf-8"))
    if not isinstance(ligne, dict) or ligne.get("statut") not in ("saine", "gardee") or type(ligne.get("numero")) is not int:
        raise ValueError(f"verification {verification} : ni saine ni gardée, ou sans numero")
    comptes, absents = {}, []
    for sort in ("copie", "facultatif", "sqlite"):
        for chemin in TABLE[sort]:
            cible = copie / chemin
            if cible.is_file():
                comptes[chemin] = 1
            elif cible.is_dir():
                comptes[chemin] = sum(e.is_file(follow_symlinks=False) for e in parcourir(cible))
            elif sort == "copie":
                raise ValueError(f"{chemin} manque dans la copie")
            else:
                absents.append(chemin)
    resume = {"v": 1, "le": le.isoformat(), "version": version, "numero": ligne["numero"],
              "empreinte": ligne.get("empreinte"), "comptes": comptes, "absents": absents,
              "bloquants": ligne.get("gardes", [])}
    with open(copie / RESUME, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(resume, ensure_ascii=False, indent=2, sort_keys=True) + "\n")


def nom_de_copie(dossier: Path, heure: datetime) -> str:
    """`AAAAMMJJ-HHMM` en UTC ; refusé s'il existe déjà (E12 : jamais d'écrasement)."""
    nom = heure.strftime(FORMAT_NOM)
    if os.path.lexists(dossier / nom):
        raise FileExistsError(f"{nom} existe déjà dans {dossier}")
    return nom


def date_du_nom(nom: str) -> datetime | None:
    try:
        return datetime.strptime(nom, FORMAT_NOM).replace(tzinfo=UTC) if FORME.fullmatch(nom) else None
    except ValueError:  # 20261301-0000 : la forme y est, pas la date
        return None


def numero_de(copie: Path) -> int | None:
    try:
        resume = json.loads((copie / RESUME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    numero = resume.get("numero") if isinstance(resume, dict) else None
    return numero if type(numero) is int else None


def copies_de(dossier: Path) -> dict[str, datetime]:
    return {e.name: d for e in dossier.iterdir() if e.is_dir() and not e.is_symlink() and (d := date_du_nom(e.name))}


def est_future(date: datetime, heure: datetime) -> bool:
    """La règle de la rotation (IP-5) et de `derniere` : plus de 10 min dans le futur."""
    return date > heure + timedelta(minutes=10)


def derniere_copie(dossier: Path, heure: datetime) -> str:
    """T1-10 : la plus récente des copies que la rotation compte, `""` s'il n'y en a aucune ou pas de dossier."""
    if not dossier.is_dir():
        return ""
    return max((n for n, d in copies_de(dossier).items() if not est_future(d, heure)), default="")


def faire_rotation(dossier: Path, nom: str, heure: datetime) -> list[tuple[str, str]]:
    """E13 : la nouvelle `nom` et la précédente restent. Rend `("efface"|"garde"|"futur", détail)`, un par ligne."""
    copies = copies_de(dossier)
    if nom not in copies:
        raise FileNotFoundError(f"la nouvelle copie {nom} manque dans {dossier}")
    futures = sorted(n for n, d in copies.items() if est_future(d, heure) and n != nom)
    autres = sorted((n for n in copies if n != nom and n not in futures), reverse=True)
    sortie: list[tuple[str, str]] = []
    if autres:
        avant, apres = numero_de(dossier / autres[0]), numero_de(dossier / nom)
        if avant is None or apres is None:
            sortie.append(("garde", f"le numero de {autres[0] if avant is None else nom} est illisible"))
        elif apres < avant:
            sortie.append(("garde", f"le numero recule : {apres} après {avant}"))
        else:
            for ancienne in sorted(autres[1:]):
                os.rename(dossier / ancienne, dossier / f".a-effacer-{ancienne}")  # un signal ne laisse jamais une copie à moitié
                shutil.rmtree(dossier / f".a-effacer-{ancienne}")
                sortie.append(("efface", ancienne))
    return [*sortie, *(("futur", n) for n in futures)]


def faire_menage(dossier: Path) -> list[str]:
    """E0 : efface les `.en-cours-*` et `.a-effacer-*` laissés par un passage interrompu, et rien d'autre."""
    if not dossier.is_dir():
        return []
    faits = []
    for e in sorted(dossier.iterdir()):
        if e.name.startswith((".en-cours-", ".a-effacer-")):
            if e.is_dir() and not e.is_symlink():
                shutil.rmtree(e)
            else:
                e.unlink()
            faits.append(e.name)
    return faits


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="instantane.py", description="La copie de sauvegarde de la V2.")
    sous = p.add_subparsers(dest="commande", required=True)
    sous.add_parser("table")
    tele = sous.add_parser("telemetrie")
    tele.add_argument("source")
    tele.add_argument("destination")
    ens = sous.add_parser("ensemble")
    ens.add_argument("copie")
    ens.add_argument("--manifeste", action="store_true")
    res = sous.add_parser("resume")
    res.add_argument("copie")
    res.add_argument("verification")
    res.add_argument("version")
    for nom in ("manifeste", "nom", "menage", "derniere"):
        sous.add_parser(nom).add_argument("copie" if nom == "manifeste" else "dossier")
    rot = sous.add_parser("rotation")
    rot.add_argument("dossier")
    rot.add_argument("nom")
    a = p.parse_args(argv)
    if a.commande == "table":
        sys.stdout.writelines(f"{sort}\t{chemin}\n" for sort, chemins in TABLE.items() for chemin in chemins)
        return 0
    try:
        if a.commande == "telemetrie":
            sys.stdout.write(f"{copier_telemetrie(a.source, a.destination)}\n")
        elif a.commande == "ensemble":
            problemes = ensemble(Path(a.copie), a.manifeste)
            if problemes:
                raise ValueError("\n".join(problemes))
        elif a.commande == "resume":
            ecrire_resume(Path(a.copie), Path(a.verification), a.version, maintenant())
        elif a.commande == "manifeste":
            ecrire_manifeste(Path(a.copie))
        elif a.commande == "nom":
            sys.stdout.write(f"{nom_de_copie(Path(a.dossier), maintenant())}\n")
        elif a.commande == "derniere":
            sys.stdout.writelines(f"{n}\n" for n in [derniere_copie(Path(a.dossier), maintenant())] if n)
        elif a.commande == "rotation":
            sys.stdout.writelines(f"{genre}\t{detail}\n" for genre, detail in
                                  faire_rotation(Path(a.dossier), a.nom, maintenant()))
        else:
            sys.stdout.writelines(f"efface\t{nom}\n" for nom in faire_menage(Path(a.dossier)))
    except (sqlite3.Error, OSError, ValueError) as exc:
        sys.stderr.write(f"instantane : {a.commande} refusée : {exc}\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
