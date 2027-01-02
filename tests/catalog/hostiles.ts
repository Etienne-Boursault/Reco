/**
 * Règle C (`05`, 3 novembre) : la table des valeurs hostiles, passée dans
 * chaque champ lu (F5). Une seule table, lue partout (F2, PR03-D32 du 15/11) :
 * par `robustesse.test.ts`, par les tests du constructeur (PR-03b), et par
 * `tests/test_liens_hostiles.py`, qui relit la ligne ci-dessous
 * (`test_la_table_est_celle_du_ts`) : elle doit rester sur une ligne.
 */
export const HOSTILES: unknown[] = [3, 'texte', '', [], [1, null, 'x'], {}, { a: { b: 1 } }, null, true];
