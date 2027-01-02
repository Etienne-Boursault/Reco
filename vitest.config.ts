import { getViteConfig } from 'astro/config';
import { seuilsCouverture } from './tests/couverture-seuils.ts';

/**
 * Configuration vitest pour les tests SEO/OG du site Astro.
 *
 * Champ d'application : `tests/seo/` + `tests/og/` (côté frontend uniquement).
 * Les tests Python du pipeline (tests/test_*.py) restent gérés par pytest.
 *
 * On délègue à `getViteConfig` (`astro/config`) qui injecte le plugin
 * Vite Astro — indispensable pour tester `MetaTags.astro` via l'Astro
 * Container API (cf. `test_meta_tags_unit.test.ts`).
 *
 * Couverture : ≥ 95 % sur les quatre métriques (lignes, instructions,
 * fonctions, branches), mesurées sur TOUT `src/` — cf. le bloc `coverage`
 * plus bas pour l'historique de ce choix. Les seuils sont calculés par
 * `seuilsCouverture(process.env)` (`tests/couverture-seuils.ts`) : 100 % pour
 * les fichiers `.ts` de `src/server/`, le code de la base, seulement avec la base de test
 * (`RECO_BDD_TEST_EXIGEE=1`, que pose `scripts/avant-fusion.sh` ; PR04-D36).
 */
export default getViteConfig({
  test: {
    include: [
      'tests/seo/**/*.test.ts',
      'tests/og/**/*.test.ts',
      'tests/gallery/**/*.test.ts',
      'tests/work/**/*.test.ts',
      'tests/catalog/**/*.test.ts',
      'tests/reports/**/*.test.ts',
      'tests/audio/**/*.test.ts',
      'tests/search-frontend/**/*.test.ts',
      'tests/about/**/*.test.ts',
      'tests/registry/**/*.test.ts',
      'tests/meta/**/*.test.ts',
      'tests/tracking/**/*.test.ts',
      'tests/api/**/*.test.ts',
      'tests/stats/**/*.test.ts',
      'tests/components/**/*.test.ts',
      'tests/merchants/**/*.test.ts',
      'tests/i18n/**/*.test.ts',
      'tests/episode/**/*.test.ts',
      'tests/utils/**/*.test.ts',
      'tests/js/**/*.test.ts',
      'tests/server/**/*.test.ts',
      'tests/audience/**/*.test.ts',
      // Le tableau de bord sur le site (BV-1, T1 ; ses tests arrivent avec BV-2).
      'tests/bord/**/*.test.ts',
      'tests/build/**/*.test.ts',
      'tests/listes/**/*.test.ts',
      // Les pages sans props (PR-05a, PR05-D39).
      'tests/pages/**/*.test.ts',
      // La base de la V2 (PR-04a) : sautés sans base de test déclarée.
      'tests/bdd/**/*.test.ts',
      // Le publieur de venus (PR-07v-1, PR07v-D26) : ses tests du site sautés sans base de test.
      'tests/publieur/**/*.test.ts',
      // L'outil du poste (PR-07c).
      'tests/poste/**/*.test.ts',
    ],
    environment: 'node',
    globals: false,
    // Satori + resvg sont natifs ; on autorise des binaires longs au démarrage.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // TOUT `src/`, sans liste blanche.
      //
      // Historique : ce champ était une liste blanche curée, agrandie fichier
      // par fichier. Elle produisait un chiffre flatteur — 80 % sur le
      // périmètre choisi — pendant que le dépôt RÉEL était à 67 % de lignes et
      // 61 % de branches, avec 41 fichiers sur 97 jamais exécutés, dont 32
      // `.astro`. Un seuil qui ne s'applique qu'à ce qu'on a bien voulu y
      // mettre ne mesure rien : il enregistre une intention.
      //
      // Le glob large avait été explicitement écarté au motif qu'il « ferait
      // chuter le seuil global ». C'est exact, et c'était précisément
      // l'information à ne pas masquer.
      // `src/server/*.mjs` : le serveur de PRODUCTION. Il est arrivé dans le
      // dépôt sans un seul test parce que ce glob ne le voyait pas — un
      // fichier qui sert chaque visiteur, hors de toute mesure. Ajouté ici
      // pour que l'oubli ne puisse pas se reproduire en silence.
      // BV-1, T1 : les modules de mesure de l'audience, du suivi des clics et du bord (V1 : AU-1 A,
      // 2026-11-27, `src/lib/audience/*.mjs` n'était pas mesuré ; 2026-12-01 pour `bord`). Sans cette
      // ligne, un `.mjs` de ces dossiers n'entrerait jamais dans le chiffre.
      include: [
        'src/**/*.ts',
        'src/**/*.astro',
        'src/server/**/*.mjs',
        'src/lib/audience/**/*.mjs',
        'src/lib/bord/**/*.mjs',
        'src/lib/tracking/**/*.mjs',
      ],
      // NB : v8 n'instrumente pas les `<script>` client des `.astro` — ils ne
      // comptent ni au numérateur ni au dénominateur. La logique client qui
      // mérite d'être testée doit donc être extraite dans un module `.ts`
      // (cf. `src/utils/gridFilter.ts`, `src/utils/search.ts`), sans quoi elle
      // échappe à la mesure sans que le chiffre bronche.
      thresholds: seuilsCouverture(process.env),
    },
  },
});
