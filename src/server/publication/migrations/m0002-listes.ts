/**
 * La migration 2 : la table `listes` (plan PR-LISTES, choix L-4, 31/12/2026).
 * Les listes de lecture et SensCritique que venus dépose, hors de la
 * publication (PR06-Q1) : une ligne par source, remplacée à chaque dépôt ;
 * `sha256` est celui du corps reçu, pour le comparer à celui que venus calcule.
 *
 * Une migration à part, et non une table de plus dans la migration 1, déjà
 * notée dans la base d'essai, qui ne la rejouerait pas.
 */
import type { Migration, SchemaAttendu } from './index.ts';
import { SCHEMA_1 } from './m0001-tables.ts';

export const MIGRATION_2: Migration = {
  version: 2,
  nom: 'les listes (PR-LISTES)',
  etapes: [
    `CREATE TABLE IF NOT EXISTS listes (
  source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  sha256    CHAR(64)    NOT NULL,
  contenu   LONGTEXT    NOT NULL,
  recu_le   DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  ],
};

/** Ce que la vérification du schéma attend après la migration 2 : la base entière d'aujourd'hui. */
export const SCHEMA_2: SchemaAttendu = {
  tables: [...SCHEMA_1.tables, 'listes'],
  colonnesCle: [...SCHEMA_1.colonnesCle, ['listes', 'source_id']],
};
