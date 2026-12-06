# Reco — Claude Code

## Rules

- Do what has been asked; nothing more, nothing less
- NEVER create files unless absolutely necessary — prefer editing existing files
- NEVER create documentation files unless explicitly requested
- NEVER save working files or tests to root — use `/src`, `/tests`, `/docs`, `/config`, `/scripts`
- ALWAYS read a file before editing it
- NEVER commit secrets, credentials, or .env files
- Keep files under 500 lines
- Validate input at system boundaries
- Une liste coupée à l'affichage (`[:N]`) l'est selon un ordre voulu (date, gravité), jamais selon l'ordre d'un dictionnaire, et dit combien d'éléments restent (« + N autres ») : famille F23 de `docs/capitalisation-constats.md`
- Une lecture ratée (fichier illisible, dossier absent, fichier sauté) se dit « inconnu », jamais « vide » ni « aucun » : un lecteur qui saute un fichier le compte et le fait remonter. Famille F22 de `docs/capitalisation-constats.md`
- `titres.py`, `bandeaux.py`, `cadres_bandeaux.py`, `lire_bandeaux.py`, `review_bandeaux.py`, `cartes_bandeaux.py`, `caler_citations.py`, `review_bandeaux_v1.py`, `rapprochement_traitement.py` et la constante `INDICATION_REECOUTE` de `consigne_extraction.py` sont des copies de la V2, identiques ; `nouvelle_reco.py`, `reecoute_bandeaux.py` et `rapprochement_bandeaux.py` y sont des copies adaptées (la V2 les garde avec une table de remplacements déclarés). Une correction se porte dans les deux dépôts, et les deux empreintes changent ensemble (`tests/test_copies_v2.py`, famille F2 de `docs/capitalisation-constats.md`)
- Le test du vrai Tesseract (`tests/test_lire_bandeaux_tesseract.py`) saute sans Tesseract et échoue si `RECO_EXIGE_TESSERACT` est posée : seul le job `test-tesseract` de la CI la pose. Aucune image réelle de l'émission dans le dépôt : les bandes de test sont dessinées (`tests/fixtures/bandeaux/fabriquer_bandes_cadres.py`)
- Un `--apercu` n'écrit aucun fichier et n'appelle aucun réseau : son test compare le dossier d'état avant et après, et la documentation ne le dit inerte que s'il l'est. Famille F19 de `docs/capitalisation-constats.md`
- Une réponse lue sous une borne de taille (API, cache) ne transporte que ce qui s'affiche : couper à la source et envoyer le total à part, jamais toute la liste. Famille F25 de `docs/capitalisation-constats.md`
- Un processus détaché lancé depuis un affichage a un plafond (marqueur de lancement, horloge qui recule ou avance comprise) et un test qui prouve qu'un second affichage ne relance rien. Famille F26 de `docs/capitalisation-constats.md`
- Une reco se retrouve par l'id lu dans son JSON (`bord_contenu.recos_par_id`), jamais par `<id>.json` : `3401.json` porte `ubm-3401`. Les données d'essai donnent à leurs fichiers un nom différent de l'id, sinon le test passe sur le défaut. Famille F30 de `docs/capitalisation-constats.md`

- Couverture (« COV A », 2026-12-04) : 100 % des branches, fichier par fichier, sur les modules critiques ; 90 % au total ailleurs, sur chaque métrique. Modules critiques côté Python (`CRITIQUES` de `scripts/check_coverage.py`, que la CI applique) : `publication.py`, `branche_de_contenu.py`, `bord_envoi.py`, `bord_actions.py`, `commentaire_youtube.py`, `youtube_autoriser.py`, `poll_rss.py`, `notify/*.py` (écriture chez GitHub, YouTube ou le site, envoi de messages). Côté site (`vitest.config.ts`, déjà à 100 %) : `src/server/**/*.mjs`, `src/lib/bord/**/*.mjs`. Une entrée se change aux deux endroits ; les mutations ne portent que sur ces modules

## Build & Test

- ALWAYS run tests after code changes
- ALWAYS verify build succeeds before committing

```bash
npm run build          # astro build
npm run test:seo       # vitest run
npm run test:a11y:all  # build + a11y + contraste
npm run test:og        # vitest run tests/og
```
