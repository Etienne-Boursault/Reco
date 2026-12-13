# Fork guide — adapter Reco à votre podcast

Ce kit est conçu pour être dupliqué. Cette page liste les points
d'adaptation et les filets de sécurité à exécuter avant de déployer.

## 0. Démarrage rapide — wizard `reco init` (recommandé)

Depuis P3.19 (ADR 0038), un wizard CLI génère `src/content/sources/<slug>.json`
en posant quelques questions :

```bash
# Mode interactif (FR)
npx reco init
# ou (équivalent)
node bin/reco init
# ou (Python direct)
python -m tools.reco_init

# Mode non-interactif (CI, scripts) — flags requis : --slug, --name, --rss-url
python -m tools.reco_init --ci \
  --slug=mon-podcast --name="Mon Podcast" \
  --rss-url=https://example.com/rss.xml \
  --hosts="Alice,Bob" --accent=#ffd23f
```

Flags utiles : `--dry-run` (affiche le JSON sans écrire), `--force`
(écrase un fichier existant), `--output-dir <path>` (autre que
`src/content/sources`).

Le wizard valide slug / URL / hex / prefix AVANT écriture et écrit
atomiquement. Les champs optionnels du schéma (tagline, description,
youtubeChannel, avoidBrands, extractionAnchorPatterns, etc.) sont à
compléter manuellement après coup — voir §1 ci-dessous.

## 1. Identité de la source (manuel ou complément du wizard)

1. Créer `src/content/sources/<mon-slug>.json` en copiant
   `un-bon-moment.json` comme base — OU laisser `reco init` (§0) le
   générer puis compléter.
2. Renseigner : `id`, `title`, `tagline`, `hosts`, `description`,
   `rssUrl`, `youtubeChannel`, `recoPrefix`.

## 2. Couleurs (theme.colors)

Le bloc `theme.colors` pilote toute l'identité visuelle (variables CSS
injectées par `<Layout>`). Modifier les 6 valeurs hex :

```json
"theme": {
  "colors": {
    "bg":         "#0e0e10",
    "surface":    "#17171c",
    "text":       "#f6f4ee",
    "muted":      "#9a99a3",
    "accent":     "#ffd23f",
    "accentText": "#0e0e10"
  }
}
```

⚠️ **Obligatoire** : faire tourner le check de contraste après modification.

```bash
npm run test:contrast
```

La commande boucle sur toutes les sources de `src/content/sources/*.json`
et valide WCAG AA pour chacune (cf. ADR 0030). Tant que ça ne passe pas
au vert, le déploiement est bloqué.

## 3. Locale & i18n (optionnel)

Si votre podcast est en anglais (ou autre) :

1. Copier `src/i18n/fr.ts` en `src/i18n/<lang>.ts` (ex. `en.ts`).
2. Traduire les valeurs.
3. Enregistrer la locale dans `src/i18n/index.ts` (ajouter à l'objet
   `locales`).
4. Passer `lang="en"` au `<Layout>` (ou ajouter un champ optionnel
   `lang` à la source et le lire dans les pages).

Cf. ADR 0025.

## 4. Validation a11y avant déploiement

### Commandes obligatoires

```bash
# Build statique
npm run build

# Scan HTML (skip-link, alt, headings, ARIA, etc.)
npm run test:a11y

# Contraste WCAG AA (palette par défaut + chaque source)
npm run test:contrast

# Tout en un :
npm run test:a11y:all
```

Ces trois commandes tournent aussi en CI (`.github/workflows/a11y.yml`),
mais elles doivent être vertes en local AVANT de pousser un fork.

### Checklist Lighthouse (manuelle, recommandée par release majeure)

Sur ces 3 pages, viser **score a11y ≥ 95** :

- [ ] `/` (homepage des podcasts)
- [ ] `/<slug>/` (catalogue d'une source)
- [ ] `/<slug>/episode/<guid>/` (page épisode)

Si le score descend < 90, ne pas merger (cf. ADR 0022).

### Audit dynamique (optionnel mais conseillé)

```bash
# Sert le build local
npx http-server dist -p 4321 &
# Lance pa11y-ci
npx pa11y-ci \
  http://localhost:4321/ \
  http://localhost:4321/<slug>/ \
  http://localhost:4321/<slug>/episode/<guid>/
```

## 5. Note réglementaire EAA (2025+)

La **European Accessibility Act** s'applique depuis juin 2025 à tous les
sites B2C accessibles en Europe — y compris un kit duplicable comme
celui-ci. WCAG 2.1 AA est le minimum légal. Le projet vise WCAG 2.1 AA
+ critère 2.5.8 de WCAG 2.2 (tactile ≥ 24×24 CSS px).

Cf. ADR 0022 pour le détail des critères couverts.

## 6. Liens utiles

- ADR 0022 — Accessibilité WCAG AA
- ADR 0030 — Design tokens & theming multi-source
- ADR 0024 — CI quality gates
- ADR 0025 — Stratégie i18n
- `tests/a11y/check_a11y.mjs` — règles statiques
- `tests/a11y/check_contrast.mjs` — règles contraste
- `src/styles/tokens.ts` — palette SSOT
- `src/i18n/fr.ts` — strings UI

## 7. FAQ rapide

**Q : J'ajoute une 4e couleur dans `theme.colors`. Que faire ?**
A : Étendre `ThemeColors` dans `src/styles/tokens.ts` et le schema Zod
dans `src/content.config.ts`. Ajouter les cas de contraste pertinents
dans `contrastCases`.

**Q : Mon nouveau accent est sombre, le focus ring est invisible.**
A : Le halo `box-shadow` du focus est dimensionné pour rester ≥ 3:1 sur
n'importe quel fond grâce à `color-mix(in oklab, var(--bg) 80%, transparent)`.
Si la palette inverse l'usage (bg clair, accent sombre), inverser le mix.
Vérifier avec `npm run test:contrast` qui couvre ce cas.

**Q : J'ai un texte qui contient des mots étrangers.**
A : Wrapper-les dans `<span lang="en">…</span>` à la main. La détection
automatique n'est pas en place (ADR 0022, limite assumée).

## 8. Variables d'environnement

### Obligatoires en production

- `SITE_URL` (ex. `https://mon-podcast.fr`) — base URL du déploiement.
  Fail-fast si absent en prod (P2.13).

### Requises pour les signalements visiteurs (P2.16, ADR 0034)

- `REPORTS_SECRET` (≥ 16 caractères aléatoires) — HMAC pour signer les
  captcha tokens.
- `REPORTS_REQUIRE_SECRET=1` — force la levée d'exception si
  `REPORTS_SECRET` absent (mode strict opt-in).
- `REPORTS_IP_SALT` (≥ 16 chars) — salt pour hash IP rate-limit.
- `TRUSTED_PROXIES` (CSV d'IPs reverse proxy) — autorise la lecture de
  `x-forwarded-for` côté handler.

### Requises pour l'extraction des recommandations

Le cœur du pipeline. Sans au moins l'une des deux, il n'y a rien à relire.

- `ANTHROPIC_API_KEY` — extraction principale.
- `OPENAI_API_KEY` — second modèle. Les recommandations trouvées par **les
  deux** sont marquées ⭐ et remontent en tête de la pile de relecture ; c'est
  tout l'intérêt de la double passe.

Une seule des deux suffit pour démarrer : vous perdez le croisement, pas
l'extraction. Et il existe une voie sans clé du tout — des agents pilotés au
prompt, qui ont produit l'essentiel des corrections de ce corpus. Cf. §8 ter.

### Requises pour les enrichissements (P2.17, P1.7, P1.8)

- `TMDB_API_KEY` — clé v3 TMDB pour films/séries.
- `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` — ⚠️ **actuellement
  inutilisable** : le jeton s'obtient, puis tous les endpoints répondent 403
  (voir [`pieges-et-echecs.md`](pieges-et-echecs.md)). N'en dépendez pas.
  Sans abonnement, `RECO_SPOTIFY=0` coupe l'API sans retirer les identifiants.
- `RECO_QUIET=1` — réduit la verbosité des CLIs (optionnel).

### Mesure d'audience sans tracker tiers (`/audience`)

Depuis AU-2 B (27/11/2026), le navigateur garde une entrée de stockage local
(`reco.mesure`, 13 mois sans prolongation) et n'envoie que trois oui/non ; un refus en un
clic dans le pied de page, GPC et DNT coupent l'envoi. Depuis le 1/12/2026 le navigateur
envoie aussi, au premier passage de la page en arrière-plan, un signal de fin
(`src/utils/finDeVisite.ts` : tranche de durée parmi quatre, jamais la durée exacte, et un
oui/non « a interagi »), et la ligne de visite porte l'appareil (téléphone, tablette,
ordinateur) et le système (ADR 0055). **Si vous forkez, adaptez vos
mentions légales** : `src/pages/mentions-legales.astro` décrit chaque champ écrit et son
test (`tests/about/test_mentions_legales.test.ts`) le relit contre le code. Crédits à
conserver : X4BNet `lists_vpn` (MIT) et DB-IP IP to ASN Lite (CC BY 4.0, https://db-ip.com).

À poser au **runtime** (chez Infomaniak : en préfixe de la commande
d'exécution, l'hébergeur n'a pas d'écran de variables). Sans elles, la page
répond 404 et la mesure ne distingue pas les visiteurs.

- `RECO_AUDIENCE_KEY` (≥ 16 caractères) — ouvre `/audience?cle=…`.
- `RECO_AUDIENCE_SALT` (≥ 16 caractères) — sale l'empreinte quotidienne du
  visiteur ; l'adresse IP n'est jamais écrite.
- `RECO_SOURCES` (CSV de slugs) — rattache chaque chemin à sa source.
- `RECO_AUDIENCE_EXCLURE` (CSV de noms d'hôte et d'adresses IP) — adresses à ne
  pas mesurer (les vôtres). Les noms sont résolus au démarrage puis toutes les
  5 minutes ; une requête venue d'une adresse listée n'écrit ni visite, ni
  signal, ni clic. Les plages (`203.0.113.0/24`) ne sont pas prises en charge :
  une entrée avec `/` est refusée et signalée dans le journal. Vide ou absente :
  rien n'est exclu.

Les fichiers de mesure sont supprimés au bout de 13 mois par le serveur
(`src/server/retention.mjs`, ADR 0052).

### Tableau de bord de l'éditeur (ADR 0056)

Le serveur reçoit deux adresses pour le tableau de bord : `POST /api/bord/resume`
(la chaîne de traitement y envoie son résumé, clé dans l'en-tête `X-Reco-Cle`) et
`POST /bord/action` (les clics de l'éditeur, formulaires HTML sans script, clé dans un
champ caché). **Un fork n'a rien de plus à configurer que `RECO_AUDIENCE_KEY`**, la
variable de la clé de `/audience` : sans elle, les deux adresses répondent 404, comme
`/audience`. Elles écrivent deux fichiers sous `tools/output/bord-site/` : `resume.json`
(le dernier résumé reçu) et `actions.json` (les clics, 200 au plus, purgés 90 jours après
leur acquittement). Les clics ne retirent jamais un lien
eux-mêmes : la chaîne le fait dans une branche de contenu.

**Les pages `/bord`.** Cinq adresses, une par onglet : `/bord` (Général), `/bord/audience`,
`/bord/a-faire`, `/bord/episode` (Épisode et réseaux) et `/bord/coulisses` (l'ancienne
`/bord/marche` renvoie ici, 302, avec la clé). Elles ne sont pas dans
`src/pages/` : `astro.config.mjs` injecte la route `/bord/[...onglet]` seulement avec
`RECO_SSR=1`, comme `/audience`. Même clé, dans `?cle=` ; sans clé, avec une fausse, ou pour un
onglet qui n'existe pas, la même 404 en texte. Chaque page est faite par le serveur, sans script,
avec `noindex`, `Cache-Control: no-store`, `frame-ancestors 'none'` et `Referrer-Policy:
same-origin` (sous `no-referrer`, le navigateur enverrait `Origin: null` pour un clic et le
serveur le refuserait). `/bord` et ses onglets ne comptent pas comme des visites.

- **Audience** lit les mesures du site lui-même : les humains confirmés par défaut, et deux liens
  (`?qui=incertains`, `?qui=tout`) pour ajouter les incertains puis les robots. Une mesure qui
  n'existe pas encore se dit « pas encore mesuré », jamais 0. La barre de provenance compte des
  arrivées (la provenance de la première page du jour de chaque visiteur), sous un nom lisible
  (« Google », « Instagram »). **Un fork adapte la liste `NOS_DOMAINES`** de
  `src/lib/audience/agregat.ts` à ses propres noms de domaine : les visites venues de ces
  domaines ne sont pas des provenances extérieures.
- **À faire** montre le commentaire YouTube à poster à la main (bouton « C'est fait »), chaque lien
  mort avec « Supprimer le lien » quand la chaîne peut le retirer (sinon la raison : « à corriger à
  la main », « lien de TMDB », « sans page »), les autres lignes de la chaîne et les signalements
  des visiteurs, que le site lit lui-même. Le nombre de choses à faire est sur l'onglet. Les clics
  sont des formulaires `POST /bord/action` (champs `cle`, `type`, `cible`, `onglet`) : après un
  clic, la ligne quitte la liste et les compteurs et va dans la section repliée « En cours :
  appliqué au prochain passage », d'où « Annuler » (type `annuler`, champ `id`) la retire tant que
  la chaîne ne l'a pas prise ; une action refusée revient dans la liste avec sa raison.
- **Épisode et réseaux** montre l'épisode de la semaine et ses étapes, les sorties à venir (« aucune
  sortie » seulement si la liste est lue et vide ; « N fiches non vérifiées » dès qu'il y en a) et,
  pour les trois derniers épisodes, les liens des posts Instagram et Threads (« pas encore
  enregistré » tant qu'ils ne le sont pas).
- **Général** et **Coulisses** disent le résumé reçu : dernier passage, contrôles du code, déploiement,
  coût des modèles, graphies, issue du dernier envoi.

**Ce que la chaîne doit envoyer.** Le résumé de la version 1, dont la forme exacte est le fichier
témoin `tests/fixtures/bord/resume-exemple.json` (le validateur du site et le constructeur de la
chaîne sont testés sur lui). Il est reçu en liste blanche : un lien affiché doit être en `https:`,
aucun texte écrit par la chaîne ne peut décrire une machine, une liste trop longue est refusée.
Tant que la chaîne n'a rien envoyé, ou si le résumé gardé est illisible, les pages le disent
(« inconnu ») ; un résumé de plus de 2 h 30 s'affiche « périmé ». Un fork sans chaîne a donc un
onglet Audience qui marche et un onglet À faire qui ne montre que les signalements.

**Les liens des pages `/bord`.** Le texte d'un lien mort ne va jamais dans un `href` : il
s'affiche comme texte. L'adresse d'une PR ou d'un post ne devient un lien que si elle commence par
le préfixe attendu (`https://github.com/`, `https://www.instagram.com/`,
`https://www.threads.com/`) ; sinon elle s'affiche en texte. La page d'une reco se fait de son
identifiant, seulement s'il a la forme d'un identifiant de reco et que la source du site est
connue ; aucun `set:html` n'est utilisé.

**Les signalements des visiteurs dans `/bord`.** Un signalement envoyé depuis une fiche est un
fichier `tools/output/reports/<source>/rep-<uuid>.json` sur le serveur (rien dans le dépôt). Avant
le 2/12/2026, seule la ligne de commande (`python tools/manage_reports.py --list`) ou une page
d'administration construite avec `RECO_ADMIN=1` les montrait. Désormais l'onglet **À faire** de
`/bord` liste ceux qui sont en attente, du plus récent au plus ancien : catégorie, titre de l'œuvre
(lien vers sa fiche d'œuvre, ou à défaut vers la page de l'épisode), date et message du visiteur.
Les titres se lisent dans la collection `recos` d'Astro, pour cet onglet seulement. Au plus dix
sont listés ; une ligne dit combien
d'autres attendent, et ils s'affichent quand les premiers sont traités. Ils comptent dans la
pastille de l'onglet et dans Général. Le nom et l'adresse e-mail laissés par le visiteur ne sont
jamais lus par la page. Si un fichier de signalement est illisible, la page dit « inconnu » pour
l'ensemble plutôt que de montrer une liste partielle.

Deux boutons par ligne : **Traité** et **Écarté**. Ils appellent `POST /bord/action` (champs `cle`,
`type` = `traite` ou `ecarte`, `source`, `id`, `onglet`) avec la même clé et le même contrôle
d'origine que les autres clics, mais sans passer par la chaîne : le site réécrit le fichier tout de
suite (`status` devient `resolved` ou `dismissed`, `resolvedAt` prend l'heure, `resolvedBy` vaut
`tableau-de-bord`, le reste est conservé), comme `tools/manage_reports.py --resolve` ou
`--dismiss`. Un signalement déjà traité, absent ou illisible est refusé sans rien écrire, et un
identifiant ou une source qui n'a pas la bonne forme reçoit un 400.

**Les liens des playlists et des listes (facultatif).** Le bloc `reseaux` du résumé peut porter
`playlists: { saison, spotify, deezer, deezerTout, senscritique: { film, serie, livre, bd } }` :
`saison` est un texte court (« Saison 6 »), chaque autre valeur une adresse `https:` ou `null`.
Le champ est **facultatif** : un résumé qui ne l'a pas (chaîne plus ancienne, fork sans chaîne)
reste valide et l'onglet Épisode n'affiche simplement aucun de ces liens. C'est la chaîne qui le
remplit. L'onglet ne rend un lien que sur sa plateforme (`https://open.spotify.com/`,
`https://www.deezer.com/`, `https://www.senscritique.com/liste/`) ; une autre adresse est
acceptée par le validateur mais pas affichée. `playlists: null` veut dire que la chaîne n'a pas
pu lire ses tables : l'onglet dit « inconnu », alors qu'un champ absent n'affiche rien.

### Modèle d'extraction (chaîne venus)

- `RECO_MODELE_EXTRACTION` — modèle utilisé par la chaîne (défaut :
  `claude-opus-5`). À changer **après** un passage au banc d'essai
  (`tools/banc_modeles.py`), qui compare un modèle à vos épisodes déjà relus :
  un autre modèle change ce que la chaîne trouve.
- `RECO_MODELE_SECOURS` — modèle de repli quand le fournisseur ne connaît plus
  le modèle configuré (défaut : `claude-opus-5-5` ; `aucun` le coupe).

L'étape `veiller-modeles` prévient chaque semaine d'un modèle disparu, d'un
retrait annoncé par le fournisseur ou d'un plus récent dans la même famille.
Procédure : `deploy/venus/README.md`.

### Métriques du pipeline (actives par défaut)

Chaque exécution (transcription, extraction, finalisation…) et chaque décision
de relecture est mesurée dans `tools/output/telemetry/reco_metrics.sqlite`,
hors du catalogue : rien à commiter. Contrat et limites :
[`workflow-metrics.md`](workflow-metrics.md), ADR 0054.

- `RECO_METRICS_ENABLED` — `0` coupe la mesure (défaut : active).
- `RECO_METRICS_DB` — autre emplacement pour la base.
- `RECO_METRICS_STRICT` — `1` : une mesure impossible à écrire arrête
  l'exécution (calibrations) ; sinon elle est comptée perdue, jamais en zéro.
- `RECO_METRICS_JOURNAL=delete` — si `tools/output` est sur un disque réseau.
- `RECO_RUN_INTENT` — raison d'une exécution lancée à la main
  (`experiment`, `source_migration`…), comme l'option `--intent` des CLI.

Lire les mesures : `python tools/metrics_report.py coverage|cohort|summary|export
--source <votre-source>`. Le coût des appels suit `tools/telemetry/tarifs.json`
(tarifs datés) : à compléter pour un fournisseur ou un modèle qui n'y est pas,
sinon le coût reste inconnu.

### Commentaire YouTube des recos (chaîne venus, optionnel)

Inerte par défaut. Procédure complète dans `deploy/venus/README.md`.

- `RECO_YT_COMMENTAIRES=1` — active l'étape.
- `RECO_YT_CLIENT_ID`, `RECO_YT_CLIENT_SECRET`, `RECO_YT_REFRESH_TOKEN` —
  obtenus une fois avec `tools/youtube_autoriser.py` (écran de consentement
  Google **publié**, sinon le jeton expire en 7 jours).
- `RECO_YT_COMMENTAIRES_DEPUIS` (AAAA-MM-JJ) — seuls les épisodes sortis
  depuis cette date sont commentés.

### Mentions légales — à réécrire pour votre instance

`src/pages/mentions-legales.astro` décrit **cette** instance : éditeur
anonyme, hébergement Infomaniak, données mesurées. Remplacez l'éditeur et
l'hébergeur par les vôtres. Les durées de conservation, elles, viennent de
`src/server/retention.mjs` : changez-les là, la page suit. Toute ressource
tierce ajoutée (image, police, script) doit y être déclarée — par défaut,
afficher une page ne contacte aucun autre service (ADR 0052).

`src/pages/contact.astro` (lié dans le pied de page) lit l'adresse dans
`siteConfig.contactEmail` et précise que le site n'est pas celui du podcast :
gardez cette phrase, sinon les messages destinés à l'émission arrivent chez
vous.

## 8 bis. Ce que ça demande vraiment

Chiffres relevés sur l'instance de référence — **110 épisodes, 165 heures
d'audio**, qui ont produit 3 017 mentions candidates, ramenées à 1 217
publiées après relecture.

### Temps machine

| Étape | Ordre de grandeur |
|---|---|
| Transcription, CPU | ~10 min par heure d'audio |
| Transcription, GPU CUDA | ~1 min par heure d'audio |
| Transcription, Mac (mlx, Apple Silicon) | 5 à 12 × le temps réel |
| Transcription, vieux GPU 4 Go | ~1,9 × le temps réel |

Pour 165 heures d'audio, comptez une nuit sur GPU correct, plusieurs jours sur
CPU. C'est l'étape la plus longue et **elle ne se parallélise pas** sur une
seule machine : un GPU de 4 Go n'accueille qu'un seul modèle à la fois.

### Temps humain — le vrai coût

**La relecture domine tout le reste.** 3 017 mentions candidates ont dû être
examinées une par une pour en publier 1 217 : plus de la moitié sont écartées
(mentions instrumentales, doublons, faux positifs). Aucun modèle ne fait ce tri
à votre place de façon fiable — c'est un travail éditorial, pas technique.

Prévoyez cette étape dans votre planning avant de lancer quoi que ce soit. Un
podcast de 100 épisodes, c'est plusieurs semaines de relecture par intermittence.

### Coût monétaire

**Il n'a pas été mesuré sur ce projet**, et nous préférons ne pas avancer un
chiffre inventé. Pour l'estimer avant de vous lancer :

1. transcrivez **un** épisode représentatif ;
2. lancez l'extraction dessus, relevez les tokens consommés sur les tableaux de
   bord Anthropic et OpenAI ;
3. multipliez par votre nombre d'épisodes, et par deux si vous gardez la double
   passe.

La transcription, elle, est gratuite : Whisper tourne en local.

## 8 ter. L'autre voie : des agents plutôt que des clés d'API

`extract_recos.py` appelle les API d'Anthropic et d'OpenAI, et facture au
token. Ce n'est pas la seule manière de faire, ni celle qui a produit le plus
de travail sur ce projet.

**Une grande partie du corpus a été corrigée par des agents pilotés au prompt**
— Claude Code en l'occurrence — plutôt que par des appels programmatiques :
attribution des recommandations, pose de 1 998 liens, réconciliation des types,
fusion des doublons, audit de cohérence. Aucune clé d'API n'a servi à ça.

### Quand chaque voie convient

| | API programmatique | Agents au prompt |
|---|---|---|
| **Bon pour** | le volume répétitif : extraire N épisodes avec le même prompt | le travail de jugement : arbitrer un doublon, vérifier une attribution, décider d'un type |
| **Coût** | au token, proportionnel au volume | l'abonnement, quel que soit le volume |
| **Rythme** | non surveillé, parallélisable à l'infini | quelqu'un doit lire les rapports et arbitrer |
| **Traçabilité** | le code dit ce qui a été fait | il faut exiger des rapports, sinon rien ne reste |

Les deux se combinent : l'API défriche en masse, les agents reprennent ce qui
demande un arbitrage.

### Trois règles apprises à nos dépens

**Aucun agent n'écrit dans le corpus.** Ils rendent des candidats sourcés, et
la vérification a lieu avant écriture. Sur une seule campagne — vingt-trois
agents en parallèle — cette règle a intercepté un lien Deezer menant à un autre
podcast de la même animatrice, et un jeu télévisé canadien de 1974 sur le point
d'être posé sur une série de stand-up française, au seul motif d'un titre
identique.

**Une consigne est un vœu ; un garde-fou refuse.** Ce qui doit être vrai se
met dans le code, pas dans le prompt. Le plafond de six liens par carte est
appliqué à l'écriture : aucune fiche ne le dépasse. Ce qui n'était que demandé
a régulièrement été contourné.

**Faites-les douter à voix haute.** Chaque incertitude va dans un champ dédié
(`agentReview.flags` + `agentReview.note`), relu ensuite en une passe groupée.
Un agent qui tranche seul une attribution incertaine produit une erreur
silencieuse ; un agent qui la signale produit une décision à prendre.

### Ce que ça donne quand ça marche

La vérification ne fait pas que rattraper les agents — elle corrige aussi
l'éditeur. Un lien que j'avais rejeté était en réalité bon : l'émission avait
été renommée, et un agent l'a prouvé avec l'identifiant Apple déjà présent
dans le corpus.

Et ils trouvent ce qu'on ne cherchait pas : le mur anti-robot d'IMDb, une
sortie réseau non française qui faussait les vérifications, un `channelId`
YouTube qui désignait une chaîne recommandée et non celle consultée. Trois
pièges d'outillage établis avec témoin, qu'aucune passe automatique n'aurait
signalés.

### Écrire la politique AVANT de déléguer

Les décisions éditoriales ne s'improvisent pas agent par agent. Sur ce projet,
dix règles ont été fixées après un test à l'aveugle — l'agent d'un côté,
l'éditeur de l'autre, sur les mêmes épisodes — puis comparées. Par exemple :
une mention instrumentale (un indice de jeu, une comparaison en passant) est
écartée ; l'auto-promotion d'un invité est retenue, c'est une recommandation
de fait ; une attribution incertaine laisse le champ **vide** plutôt que de
deviner.

Sans cette politique écrite, deux agents rendent deux corpus incohérents, et
le désaccord ne se voit qu'au moment de publier.

## 9. Modules Phase 2

### Signalements visiteurs (P2.16, ADR 0034)

- Endpoint `/api/report` est statique par défaut : sans adapter SSR,
  le POST renvoie 405.
- Pour activer le POST en prod : construire avec `RECO_SSR=1` (cf. §10).
  L'adaptateur est déjà installé et la configuration s'en charge seule.
  Le marqueur `export const prerender = false;` est déjà présent dans
  `src/pages/api/report.ts` (P0-2 final Phase 2) — Astro 5 émet un
  warning au build static mais ne casse pas.
- Sans adapter : le `ReportForm` détecte le 405 (ou network error) et
  révèle un bouton "Envoyer par email" qui construit un `mailto:`
  pré-rempli vers `siteConfig.contactEmail` (à configurer dans
  `src/config/site.ts`). Un fallback `<noscript>` est aussi exposé.

### Recherche client-side (P2.9, ADR 0035)

- `dist/search.json` (~471 KB pour une source de 2651 items) est
  régénéré à chaque `npm run build`.
- MiniSearch BM25 côté client, palette `Cmd+K` / `Ctrl+K` / `/` montée
  globalement par `<SearchPalette />` dans `Layout.astro` (P0-1).
- Critère de bascule : si `search.json` dépasse 5 MB, splitter par
  source ou basculer sur Algolia DocSearch.

### Galeries (P2.10, ADR 0031)

- Routes auto-générées : `/[source]/films`, `/livres`, `/musique`,
  `/series`, `/invite/[name]`.
- ItemList JSON-LD émis. A11y WCAG AA validée.

### Page œuvre canonique (P2.11, ADR 0032)

- Routes `/[source]/oeuvre/[itemId]` (2622 par source `un-bon-moment`).
- Critère de bascule documenté ADR 0032 §Critères : `noindex` des items
  mono-mention si le build dépasse 5 min.

### Embeddings sémantiques (P2.15, ADR 0033)

- `tools/embeddings/` (package) + CLI `tools/embed_items.py`.
- Dépend de `fastembed` (lazy-import, ~80 MB modèle BGE-small).
- DB séparée `tools/output/embeddings/embeddings.sqlite` (~6 MB pour
  2651 items).
- Multi-source via `--source all`.

### Embed audio extrait (P2.12, ADR 0036)

- YouTube `nocookie` iframe lazy-reveal au clic (RGPD-safe : aucune
  requête tierce avant interaction).
- Composant `<AudioExcerpt />` câblé automatiquement dans
  `MentionsTimeline.astro`.
- Prop `audio` optionnelle dans `<RecoCard />` (slot opt-in).

## 10. SSR — recevoir les signalements

Le kit est livré **statique** : `npm run build` produit des fichiers, et
n'importe quel hébergeur les sert. Le SSR n'est nécessaire que pour **recevoir**
les signalements des visiteurs.

### Activer le SSR

Rien à installer ni à modifier : `@astrojs/node` est déjà là et
`astro.config.mjs` l'active tout seul quand la variable est posée.

```bash
RECO_SSR=1 SITE_URL=https://mon-podcast.fr npm run build
npm start        # node --env-file-if-exists=.env ./server.mjs
```

Sans `RECO_SSR=1`, aucun adaptateur n'est chargé : la CI et les hébergeurs
statiques ne paient rien pour une fonctionnalité qu'ils n'utilisent pas.

Puis définir `REPORTS_SECRET`, `REPORTS_IP_SALT` et `TRUSTED_PROXIES` (cf. §8)
côté hébergeur.

### Deux choix à ne pas défaire

**`mode: 'middleware'`, pas `'standalone'`.** En standalone, Astro démarre son
propre serveur HTTP et plus rien ne peut s'insérer devant — or `@astrojs/node`
ne compresse pas. Mesuré sur l'instance de référence : **2 599 Ko envoyés à
chaque visiteur au lieu de 199**. En middleware, l'entrée exporte un
gestionnaire que `server.mjs` monte derrière sa propre couche de compression.
C'est `server.mjs` que lance `npm start`.

**Le `prerender` doit être un littéral.** Astro n'honore pas un
`export const prerender` *calculé*. Les endpoints restaient donc pré-rendus, et
leur fichier statique — un 405 figé — court-circuitait le gestionnaire
dynamique : le POST ne l'atteignait jamais. D'où le hook `astro:route:setup`
dans `astro.config.mjs`, qui fixe `route.prerender` de façon fiable au build.

### Rester en statique (repli e-mail)

1. Définir `siteConfig.contactEmail` dans `src/config/site.ts`.
2. Le `ReportForm` active automatiquement le bouton « Envoyer par e-mail » si
   le POST échoue (405) ou s'il n'y a pas de JS.

## 11. Pipelines multi-source

Tous les CLIs Python supportent `--source all` (boucle sur les
sources de `src/content/sources/*.json`) :

```bash
python -m tools.build_cache         --source all   # cache SQLite + FTS5
python -m tools.embed_items         --source all   # embeddings BGE
python -m tools.refresh_enrichment  --source all   # TMDB / Music
python -m tools.lint_dataset        --source all   # audit dataset
python -m tools.audit_tmdb          --source all   # audit enrichments
python -m tools.audit_yt_acast      --source all   # audit match YT/Acast
```

Cf. ADR 0001 (sources SSOT) pour la structure des fichiers source.

## 12. Docker — démarrage en une commande

Cf. ADR 0037. Le kit livre un `docker-compose.yml` à la racine pour qui
préfère ne pas installer Node + Python 3.12 + toolchain C++ en local.

### Quickstart

```bash
cp .env.example .env          # remplir TMDB_API_KEY etc. (tout est optionnel)
docker compose up             # build + review_server (8000) + site (4321)
```

Ou via `make` si dispo :

```bash
make build && make up         # idem
make ps                       # statut
make logs                     # tail
make down                     # arrêt
```

### Services

| Service | Port | Rôle |
|---------|------|------|
| `reco-review` | 8000 | `review_server.py` — relecture locale des recos |
| `reco-site`   | 4321 | site statique Astro builé (`dist/`) |
| `reco-pipeline` | — | pipeline (build_cache + lints + audits), profile opt-in |

### Pipeline (job ponctuel)

```bash
docker compose --profile pipeline run --rm reco-pipeline
# ou : make pipeline
```

### Volumes persistés

- `./src/content` ↔ `/app/src/content` : recos JSON (éditables à chaud).
- `./tools/output` ↔ `/app/tools/output` : caches SQLite, embeddings,
  audits — re-générables mais coûteux. **Ne pas effacer** sauf si tu veux
  repartir d'une base vide.

### Secrets

Le `.env` est mounté via `env_file`, jamais copié dans l'image. Le
`.dockerignore` exclut `.env`, `tools/.env`, `.env.*` (sauf
`.env.example`).

### Limites connues

- Image runtime ~600 MB (slim + venv pipeline). À monitorer si on ajoute
  `torch`/CUDA un jour.
- Le conteneur tourne en root (volumes mountés UID arbitraire). À
  rebasculer non-root si on publie l'image en registry.
- Pas de rebuild Astro depuis l'image runtime (Node absent). Pour
  régénérer `dist/` : `docker compose build` ou `./docker/build-static.sh`
  en local puis `make up`.

## 13. Poll RSS hebdomadaire + notification (P3.23, ADR 0042)

Le kit détecte automatiquement les nouveaux épisodes via le workflow
`.github/workflows/cron-rss.yml` (cron lundi 06:00 UTC) et notifie
Discord par défaut. Pour activer :

1. **Créer un webhook Discord** dans ton serveur : Paramètres du serveur
   → Intégrations → Webhooks → Nouveau webhook. Copie l'URL.
2. **Ajouter le secret** dans GitHub : Settings → Secrets and variables
   → Actions → New repository secret → `RECO_DISCORD_WEBHOOK` = URL copiée.
3. **Lancer manuellement une première fois** (workflow_dispatch) pour
   amorcer l'état hebdo et vérifier que la chaîne fonctionne.

### Tester en local (sans rien envoyer)

```bash
python tools/poll_rss.py --source un-bon-moment --dry-run --notify none --json
```

Le `--dry-run` parse le flux et affiche les nouveautés sans rien écrire
ni notifier. Le `--json` produit un résumé parseable.

### Forker vers Slack ou email

- **Slack** : créer un webhook incoming sur api.slack.com/apps. Secret
  `RECO_SLACK_WEBHOOK`. Changer `--notify` dans `cron-rss.yml`.
- **Email** : secrets `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`,
  `SMTP_FROM`, `SMTP_TO`. Changer `--notify email`.

### Comment ça marche

- Le sidecar `tools/output/rss/<source>/state.json` (gitignored) garde
  `seenGuids` (LRU borné à 10 000) + `lastEtag`/`lastModified` pour
  envoyer du conditional GET.
- Le workflow restaure cet état via `actions/cache@v4` entre runs CI.
- Idempotent : re-run sans nouveauté = aucune notification.
- Premier run sur un podcast à 300+ épisodes : `--limit-new=5` cap les
  notifs pour éviter le déluge ; les 295 autres sont quand même marqués
  vus.
- `--dispatch-event` poste un `repository_dispatch reco-new-episode`
  vers GitHub qui peut déclencher le pipeline complet (à câbler dans
  un workflow dédié — non livré).

### Critère de bascule

Si tu héberges 100+ sources, le cache GHA peut devenir limitant : passer
sur un store léger (Redis Upstash gratuit, ou commit auto dans une
branche `state/`). Cf. ADR 0042 §Critères de bascule.

## 14. Méta-mode opt-in (P4 item #24, ADR 0045)

Le « méta-site » (annuaire de podcasts Reco façon source-internet.fr)
n'est PAS un mode forké — c'est un build opt-in du kit qui agrège
plusieurs registres publics `/.well-known/reco-registry.json`. Si tu
forkes pour publier UN podcast, ignore cette section.

### Variables d'environnement

| Variable | Rôle | Défaut |
|----------|------|--------|
| `META_MODE` | `1` active le build du méta-site et expose `/meta/*` | `0` (off) |
| `META_REGISTRIES_FILE` | Chemin du fichier listant les registres à crawler | `tools/meta/registries.txt` |
| `META_BUILD_OUTPUT` | Dossier où sont écrits les snapshots agrégés | `tools/output/meta/` |

### Comportement

- `META_MODE=0` (défaut) : les routes `/meta/*` ne sont pas générées,
  zéro impact sur le fork classique. La frontière est documentée en
  ADR 0028 (boundary fork-vs-meta).
- `META_MODE=1` : crawl + build du sitemap d'annuaire + cartes podcast.
  Toutes les pages sont taguées `noindex` côté podcast indexé (le
  méta-site lui-même reste indexable).
- `/.well-known/reco-registry.json` est servi par chaque fork (kit
  exposeur) : pas besoin de `META_MODE` côté fork. Seul l'agrégateur
  active le mode.

## 15. Tracking clics sortants (P4 item #25, ADR 0046)

Mesure agrégée et anonyme des clics sortants vers TMDB, Spotify, IMDB,
YouTube, librairies indépendantes. Aucun cookie, aucun tiers — beacon
posté vers `/api/click` (SSR opt-in). Depuis AU-2 B (27/11/2026) le clic porte
trois oui/non (déjà venu, a vu un épisode, a vu une fiche le jour même), tirés de
l'entrée `reco.mesure` du navigateur, et aucun identifiant ; `Sec-GPC: 1` et
`DNT: 1` donnent un 204 sans écriture.

### Variables d'environnement

| Variable | Rôle | Requis |
|----------|------|--------|
| `TRACKING_IP_SALT` (≥ 16 chars) | Salt HMAC pour hash IP (rate-limit) | si SSR actif |
| `TRUSTED_PROXIES` (CSV d'IPs) | Reverse proxies autorisés à fournir `x-forwarded-for` | si derrière CDN |

### Activation

1. SSR requis (`/api/click`) : suit la même procédure que `/api/report`
   (cf. §10 — construire avec `RECO_SSR=1`).
2. Si SSR non activé : le beacon échoue silencieusement, le clic suit
   son cours normal (UX intacte).
3. Côté script global (`Layout.astro`) : le tracking est désactivé
   automatiquement sur les pages `noindex` (admin, manifeste, `/meta/*`)
   et quand `navigator.globalPrivacyControl === true`.

### Cold-start serverless (caveat)

Le rate-limit (cf. ADR 0046) utilise un cache mémoire process-local.
Sur Vercel/Netlify functions, chaque cold-start réinitialise ce cache —
un attaquant qui force des cold-starts peut contourner la limite. Pour
un usage anti-spam basique c'est acceptable ; pour un durcissement,
brancher Redis/KV (TODO documenté ADR 0046).

### Agrégation

```bash
python -m tools.aggregate_clicks --window 7d
# émet tools/output/clicks/agg-YYYY-WW.json
```

Le sidecar JSON est repris par `/stats` (cf. §16) — pas de lecture
directe en page.

## 16. Stats publiques globales (P4 item #26, ADR 0047)

Page `/stats` (globale, tous podcasts agrégés) + `/[source]/stats`
(par source). 100 % build-time, aucun JS visiteur.

### Build

```bash
# Une source
python -m tools.build_stats --source un-bon-moment
# Toutes les sources (= page /stats globale)
python -m tools.build_stats --source all
```

Sortie : `tools/output/stats/<source>.json` + `global.json`. Repris
par les pages Astro au build (import statique).

### Variables d'environnement

Aucune. Les stats sont calculées depuis le contenu local
(`src/content/`) + le cache SQLite (`tools/output/cache/`). Pas de
clé API requise.

### Comportement

- `prerender = true` (statique, cf. §17 ci-dessous).
- Si `tools/output/stats/global.json` absent au build : la page
  affiche un état vide (`stats.empty.*`).
- Couplage léger avec §15 : la colonne « clics » apparaît uniquement
  si `tools/output/clicks/*.json` existe.

## 17. `prerender` sur chaque route API/JSON

Le kit cible `output: 'static'` par défaut. Quelques routes sont
hybrides et exportent explicitement leur mode :

| Route | `prerender` | Raison |
|-------|-------------|--------|
| `src/pages/api/report.ts` | `false` | POST visiteur (SSR opt-in) |
| `src/pages/api/click.ts` | `false` | Beacon tracking (SSR opt-in) |
| `src/pages/.well-known/reco-registry.json.ts` | `true` | Manifeste public statique |
| `src/pages/meta/*` | `true` | Build conditionné `META_MODE` |
| `src/pages/stats.astro` | `true` | Build-time, sidecar JSON |
| `src/pages/[source]/stats.astro` | `true` | Build-time, sidecar JSON |

Règle d'or : toute nouvelle route API/JSON DOIT exporter `prerender`
explicitement (cf. ADR 0034, ADR 0046, ADR 0045, ADR 0047). Astro 5
warn au build static si un endpoint n'a pas de `prerender = false`
mais qu'il utilise des features SSR.

