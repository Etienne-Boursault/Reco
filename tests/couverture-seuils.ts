/**
 * Les seuils de couverture de vitest (`vitest.config.ts`), calculés selon
 * l'environnement (PR04-D36, plan PR-04, § 6 ; `05` § 0).
 *
 * - Toujours : ≥ 95 % sur les quatre métriques, sur tout `src/` ; 100 % pour
 *   `src/data/merchants.ts`, pour `src/server/**\/*.mjs`, le serveur de
 *   production, et pour `src/lib/bord/**\/*.mjs` (BV-1, T1).
 * - Avec `RECO_BDD_TEST_EXIGEE=1`, que pose `scripts/avant-fusion.sh` avec la
 *   base de test : 100 % aussi pour `src/server/**\/*.ts`, le code de la base,
 *   et pour `src/publieur/**\/*.ts`, le publieur de venus (PR07v-D26).
 *   Sans base, ses suites sont sautées, et ce seuil ferait échouer
 *   `test:coverage` sur tout poste sans Docker ; exclure ces fichiers de la
 *   mesure cacherait un trou.
 */
const CENT = { lines: 100, functions: 100, statements: 100, branches: 100 } as const;

export function seuilsCouverture(env: Readonly<Record<string, string | undefined>>): Record<string, unknown> {
  const seuils: Record<string, unknown> = {
    // Exigence produit : ≥ 95 % sur les QUATRE métriques. Les seuils de
    // vitest s'appliquent bien métrique par métrique (contrairement au
    // `fail_under` de coverage.py, qui porte sur un total combiné).
    lines: 95,
    functions: 95,
    statements: 95,
    branches: 95,
    // merchants.ts est couvert exhaustivement (11 résolveurs + gardes) :
    // on verrouille 100 % pour détecter toute régression de couverture.
    'src/data/merchants.ts': CENT,
    // Le serveur de production : chaque visiteur passe par ces fichiers.
    // Verrouillé à 100 % parce que les chemins qui comptent le plus y sont les
    // moins visibles — la garde contre la traversée de répertoire, et les
    // écouteurs d'erreur sans lesquels une lecture en échec arrête le processus.
    'src/server/**/*.mjs': CENT,
    // BV-1, T1 (décision du 2026-12-01 de la V1) : le tableau de bord sur le site. La lecture du corps,
    // le contrôle de l'origine et la validation du résumé reçu sont, comme le serveur, la porte d'entrée
    // d'une écriture privée. Les fichiers arrivent avec BV-2 : sans eux, ce seuil ne vise encore rien.
    'src/lib/bord/**/*.mjs': CENT,
  };
  if (env.RECO_BDD_TEST_EXIGEE === '1') {
    seuils['src/server/**/*.ts'] = CENT;
    // PR07v-D26 (PR-07v-1, 18/11) : le publieur de venus, dont les tests parlent au site de test.
    seuils['src/publieur/**/*.ts'] = CENT;
  }
  return seuils;
}
