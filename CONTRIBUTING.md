# Contribuer à Reco

Merci de l'intérêt que vous portez au projet. Reco est un kit
open-source FR-first pour publier un catalogue de recommandations
issues de podcasts. Toute contribution (code, doc, design, retours)
est bienvenue.

Avant de contribuer, merci de lire et respecter notre
[Code of Conduct](./CODE_OF_CONDUCT.md).

## Sommaire

1. [Démarrage rapide](#démarrage-rapide)
2. [Forker pour ajouter un podcast](#forker-pour-ajouter-un-podcast)
3. [Lancer les tests](#lancer-les-tests)
4. [Stratégie de branches](#stratégie-de-branches)
5. [Convention de commits](#convention-de-commits)
6. [Processus ADR](#processus-adr)
7. [Checklist PR](#checklist-pr)
8. [Style de code](#style-de-code)
9. [Signaler un bug / proposer une feature](#signaler-un-bug--proposer-une-feature)
10. [Vulnérabilité de sécurité](#vulnérabilité-de-sécurité)

## Démarrage rapide

### Option Docker (recommandée pour reviewers)

```bash
cp .env.example .env   # y écrire le slug de la source : RECO_SOURCE=<slug>
docker compose up
# serveur de relecture sur http://localhost:8000
```

L'image ne sert pas le site : pour le voir, prendre l'option locale.

### Option locale (Node 24 + Python 3.12)

```bash
# Frontend
npm ci
npm run rendu                            # construit le site, écrit les pages d'exemple dans rendu/
python -m http.server -d rendu 8000      # les montre sur http://localhost:8000

# Pipeline Python
python -m venv .venv
source .venv/bin/activate   # Windows : .venv\Scripts\activate
pip install -r tools/requirements.txt
```

## Forker pour ajouter un podcast

Voir [`docs/fork-guide.md`](./docs/fork-guide.md) — guide pas-à-pas
pour héberger votre propre instance avec un autre podcast (RSS Acast,
YouTube, etc.).

Points clés :
- Décrire la source dans `src/content/sources/<slug>.json` (SSOT, voir ADR 0001). Le dossier
  `src/content/` n'est pas suivi par Git : vos données restent chez vous.
- Lancer `tools/reco_init.py` (assistant interactif).
- Respecter [`docs/manifeste-ethique.md`](./docs/manifeste-ethique.md).

## Lancer les tests

```bash
# Python
pytest tests/

# JS / Vitest (toute la suite, malgré son nom)
npm run rendu   # d'abord : des tests et l'a11y lisent les pages rendues dans rendu/
npm run test:seo

# A11y (pages rendues + contraste WCAG AA)
npm run test:a11y
npm run test:contrast

# Construction de production (les pages se rendent à la demande ; la CI nomme encore ce job « Build SSG »)
SITE_URL=https://example.com npm run build
```

La CI publique (cf. `.github/workflows/ci.yml`) rejoue ces étapes
sur chaque PR.

Les tests de la base de la V2 (`tests/bdd/`) demandent une base MariaDB de
test, en conteneur sur le poste (Docker) :

```bash
sh scripts/bdd-test.sh demarrer          # identifiants tirés dans ~/.reco-v2-bdd-test.env
set -a; . ~/.reco-v2-bdd-test.env; set +a
npx vitest run tests/bdd/lignes.test.ts
sh scripts/bdd-test.sh arreter           # la base et ses données s'effacent
```

Sans base déclarée (`RECO_BDD_TEST_HOTE`), ces suites sont sautées ; avec
`RECO_BDD_TEST_EXIGEE=1`, que pose `scripts/avant-fusion.sh`, leur absence est
une erreur.

### Le contrôle des vraies données

La suite ordinaire se joue sur un corpus d'exemple. `npm run controle:donnees`
juge les vraies données : cohérence du corpus, fichiers figés, vignettes,
contraste des sources. Deux réglages :

- `RECO_DONNEES_REELLES` : la racine du dossier qui contient `src/content`
  (et `public/vignettes`, `tools/data`) ;
- `RECO_ARBITRAGES` : le **dossier** qui contient le fichier de décisions
  `lot5-decisions-*.json`, pas le fichier lui-même.

Il demande aussi la base de test ci-dessus. `npm run controle:donnees --
--sans-base` s'en passe : le contrôle du plafond (PLAF-2) n'est alors pas joué,
et la dernière ligne le dit. Code de sortie : 0, tout est vert ; 1, une étape
échoue (un cas sauté, ou aucun cas joué, est un échec) ; 2, un réglage manque ou
un argument est inconnu, rien n'est lancé.

À lancer avant de fusionner une PR qui touche le constructeur du catalogue ou les
règles du corpus, avant la répétition de la bascule, et le jour de la bascule.

## Stratégie de branches

- `main` est protégée — pas de push direct, tout passe par PR.
- Une branche par feature/fix : `feat/<slug>`, `fix/<slug>`,
  `docs/<slug>`, `chore/<slug>`.
- Versionning : [SemVer](https://semver.org/lang/fr/) (`vMAJOR.MINOR.PATCH`).
  Bascule de majeure réservée aux ruptures (cf. ADR concernée).

## Convention de commits

[Conventional Commits](https://www.conventionalcommits.org/fr/) :

```
type(scope): résumé court à l'impératif

Corps optionnel : pourquoi, et pas seulement quoi.

ADR-0039
```

Types : `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`,
`a11y`, `seo`, `ci`.

Footer `ADR-XXXX` si le commit met en œuvre une décision
architecturale enregistrée.

## Processus ADR

Toute décision structurelle (techno, schéma, contrat d'API, ruptures
de compat) passe par un ADR dans `docs/adr/`. Voir
`docs/adr/template.md` et les ADR 0001-0036 pour le style.

Une PR qui change un comportement structurel **doit** inclure son ADR.

## Checklist PR

Avant de demander une review, vérifier :

- [ ] Tests Python verts (`pytest tests/`).
- [ ] Tests JS / Vitest verts (`npm test`).
- [ ] A11y : `npm run test:a11y` + `npm run test:contrast` verts.
- [ ] Construction de production OK (`npm run build`).
- [ ] Docs à jour (README, fork-guide si impact public).
- [ ] ADR ajouté si décision structurelle.
- [ ] Pas de secret commité (`tools/.env`, clés API…).
- [ ] Breaking change ? Mentionné explicitement dans la description PR.

Le template `.github/PULL_REQUEST_TEMPLATE.md` reprend cette checklist.

## Style de code

### Python

- Cible Python 3.12.
- `ruff` pour le lint (config dans `pyproject.toml` à terme).
- `black` pour le formatage (line-length 100).
- Type-hints sur les fonctions publiques.

### TypeScript / Astro

- Prettier (config par défaut, 2 espaces).
- Pas de `any` injustifié.
- Composants Astro `< 500 lignes` (règle projet).

## Signaler un bug / proposer une feature

Utiliser les templates d'issues dans `.github/ISSUE_TEMPLATE/` :

- `bug_report` — un bug reproductible.
- `feature_request` — une idée d'évolution.
- `documentation` — une coquille ou un manque dans la doc.
- `fork_help` — vous tentez de forker pour votre podcast et bloquez.

## Vulnérabilité de sécurité

**Ne pas** ouvrir d'issue publique pour une faille de sécurité.
Suivre la procédure dans [`SECURITY.md`](./SECURITY.md).
