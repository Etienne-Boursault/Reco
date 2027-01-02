# Tutorial 1 — Premier déploiement (5 min)

> **Objectif** : voir en local le site (podcast d'exemple) et le serveur de relecture en
> moins de 5 minutes. Aucune clé API requise pour cette étape.

## Prérequis

Choisir **une** des deux options. Seule l'option B montre le site : l'image Docker ne porte que
les outils Python (relecture, pipeline).

### Option A — Docker (relecture et pipeline)

- Docker Desktop ≥ 24 (ou Docker Engine + Compose v2 sous Linux).
- 4 Go RAM libre.

### Option B — Local (Node + Python)

- Node.js 24, la version de la CI (Astro 7 exige au moins 22.22), + npm ≥ 10.
- Python ≥ 3.12.
- Git.

---

## Les 5 minutes

### 1. Cloner

```bash
git clone https://github.com/Etienne-Boursault/Reco.git
cd Reco
```

### 2. Configurer l'environnement

```bash
cp .env.example .env
```

Avec Docker, y écrire le slug de ta source (celui donné à `npx reco init`) :
`RECO_SOURCE=mon-podcast`. Sans lui, `docker compose` refuse de démarrer. Le reste peut
rester vide : les clés API ne sont nécessaires qu'au pipeline.

### 3a. Lancer la relecture (Docker)

```bash
docker compose up
```

Docker ne sert pas le site : pour le voir, lancer les trois premières commandes de 3b.

Au premier lancement, le build de l'image prend ~3 minutes.
Les fois suivantes : 5 secondes.

### 3b. Lancer (local)

```bash
npm install
npm run rendu                          # construit le site, écrit les pages d'exemple dans rendu/
python -m http.server -d rendu 4321    # → http://localhost:4321

# Dans un autre terminal — review server Python
python -m venv tools/.venv
tools/.venv/Scripts/activate            # Windows
# source tools/.venv/bin/activate       # Linux/Mac
pip install -r tools/requirements.txt
python tools/review_server.py --source <slug>
```

La relecture lit vos données (`src/content/`), que le dépôt ne porte pas : créez d'abord votre
source ([tutoriel 2](02-add-podcast.md)).

Le site montre un podcast inventé, « Les veillées du phare ». Un vrai catalogue vient d'une base
MariaDB que remplit une publication ([fonctionnement](../fonctionnement.md#cloud), « Cloud ») : sans elle, `npm run dev` ne montre
que les pages sans catalogue, comme les mentions légales ; les autres répondent 500.

**La relecture en HTTPS** (PR-07b-1, 22/11 ; décisions PR07b-D5, D6). Sans variable, elle sert en
HTTP, comme ci-dessus. Avec `RECO_RELECTURE_CERTIFICAT` (la chaîne en PEM : le certificat de la
machine, puis l'autorité) et `RECO_RELECTURE_CLE_TLS` (sa clé), elle sert en HTTPS, et le journal du
démarrage dit `https://`. Une seule des deux, un fichier illisible, une clé d'un autre certificat ou
une clé chiffrée par une phrase (la relecture ne peut pas la demander ; refaire la clé sans phrase,
`-noenc`) : elle refuse de démarrer (code 1) et nomme la variable, jamais son contenu. Une connexion
muette est coupée après 10 s de silence (chaque lecture, pas la durée totale), pour ne pas bloquer
la relecture, qui ne sert qu'une requête à la fois.

`GET /sante` répond `ok` sans lire le corpus. La sonde le vérifie en HTTPS, le certificat contrôlé
par l'autorité, et rougit un mois avant la fin du certificat :
`RECO_RELECTURE_AUTORITE=<autorité.pem> python tools/sonde_relecture.py --port 8000` (0 : en
service, et le nombre de jours restants ; 1 : panne, ou moins de 30 jours).

Le certificat et son autorité se font **sur le poste**, jamais sur la machine qui sert (décision
PR07b-D7), par `deploy/venus/certificat-relecture.sh` (Git Bash ou Linux, `openssl` 3) :

```sh
bash deploy/venus/certificat-relecture.sh autorite ~/autorite-relecture venus.example 192.0.2.10
bash deploy/venus/certificat-relecture.sh certificat ~/autorite-relecture ~/certificat-relecture venus.example 192.0.2.10
```

`autorite` fait une autorité de 10 ans, **contrainte aux noms donnés** (plus `localhost` et
`127.0.0.1`) : qui volerait sa clé ne pourrait signer pour aucun autre site. Les noms passés doivent
inclure l'hôte de l'écran « Publier » : une autorité refaite plus tard obligerait à la réinstaller sur
chaque appareil. **Sa clé est chiffrée par une phrase** (S-11, ATELIER-D19, 25/11) : `openssl` la demande au
terminal, à `autorite` puis à chaque `certificat` (sous Git Bash, `winpty openssl` si l'invite ne s'affiche
pas), et le script ne la génère ni ne l'affiche. La clé de la machine reste en clair, la relecture ne
pouvant pas en demander une. (`RECO_CERT_PHRASE_FICHIER`, qui lit la phrase dans un fichier, est réservé
aux tests : le script le dit sur la sortie d'erreur.) Il refuse d'écraser une
autorité existante et affiche son empreinte SHA-256, à comparer sur chaque appareil où on l'installe.
`certificat` fait le certificat de la machine (825 jours, à refaire environ tous les deux ans sans
rien réinstaller sur les appareils), le vérifie par `openssl verify` et n'écrit rien si un nom sort
de l'autorité (le message nomme la contrainte de noms). Il écrit les trois seuls fichiers qui vont
sur la machine : `relecture.pem` (`RECO_RELECTURE_CERTIFICAT`), `relecture-cle.pem`
(`RECO_RELECTURE_CLE_TLS`) et `autorite.pem` (`RECO_RELECTURE_AUTORITE`). `autorite-cle.pem` reste
sur le poste, avec sa phrase gardée dans le gestionnaire de mots de passe. Fichiers en `0600` sous Linux ; sous Git Bash (Windows), `umask` ne change pas les
droits NTFS : ceux du dossier de l'utilisateur s'appliquent.

**L'écran « Publier »** (PR-07b-2, 22/11 ; décisions PR07b-D4, D8 à D10). Il vit sous `/publier` de
la relecture et reste fermé (404 sur toute route `/publier…`) tant que `RECO_PUBLICATION_UI` ne vaut
pas exactement `1`. Ouvert, il exige le HTTPS (503 sinon) et `RECO_PUBLICATION_MOT_DE_PASSE`, faite
par `python tools/mot_de_passe_publier.py` (absente ou mal formée : 503 qui la nomme). On se
connecte sur `/publier/connexion` ; la session dure 8 h (cookie `reco_publier`, `Secure`,
`HttpOnly`, `SameSite=Strict`), elle est gardée dans `tools/output/publier/sessions.json` et survit à
un redémarrage, mais **pas à un changement de mot de passe** : un nouveau mot de passe ferme toutes
les sessions d'avant (PR-07b-R2, décision PR07bR-D11). Cinq mots de passe faux d'un même appareil
en 15 min le ferment 15 min (429, avec l'heure de réouverture) ; les autres appareils ne sont pas
touchés. Une adresse qui n'est pas admise (ni la machine elle-même, ni, en mode réseau local, une
adresse privée) reçoit 403 sur toute méthode, avant toute lecture ; écran fermé, tout reçoit 404.
L'écran est livré : il montre l'état de la publication en ligne, ce que la préparation changerait
(avec les adresses à vérifier), le bouton « Approuver et publier » (qui redemande le mot de passe),
l'historique et « Revenir à la n° n », « Retirer » et « Rétablir » un épisode, « Lever » un blocage
et le conflit de la récupération ; chaque cas sans bouton de publication dit sa raison. Détail :
`_shared/docs/reco-v2/03-publication.md`, § 5. Il n'a été joué que par les tests : un vrai
navigateur reste à essayer à PR-ATELIER.

### 4. Ouvrir

- Site (3b) : <http://localhost:4321>
- Review : <http://localhost:8000>

---

## Validation — checklist

- [ ] `npm run rendu` finit sans erreur.
- [ ] <http://localhost:4321> affiche le catalogue d'exemple.
- [ ] <http://localhost:4321/veillees-du-phare/> liste des recos.
- [ ] <http://localhost:8000> affiche la galerie de relecture.
- [ ] Avec vos données, la galerie montre vos épisodes et leurs recos `draft`.

---

## Troubleshooting

### Port 4321 ou 8000 déjà occupé

```bash
# Docker (relecture) — dans docker-compose.yml, changer le port de gauche : "8001:8000"
# Local — les pages d'exemple :
python -m http.server -d rendu 5321
```

### `python: command not found`

Sous Windows, Python s'installe via le Store ou python.org. Vérifier :

```bash
python --version    # ≥ 3.12
```

### `Cannot find module 'astro'`

```bash
rm -rf node_modules package-lock.json
npm install
```

### Docker daemon non démarré

Lancer Docker Desktop. Sous Linux : `sudo systemctl start docker`.

### `ModuleNotFoundError: No module named 'feedparser'`

Le venv n'est pas activé. Réactiver :

```bash
tools/.venv/Scripts/activate     # Windows
source tools/.venv/bin/activate  # Linux/Mac
```

---

## Étape suivante

Maintenant que le site tourne : [Tutorial 2 — ajouter ton podcast](02-add-podcast.md).
