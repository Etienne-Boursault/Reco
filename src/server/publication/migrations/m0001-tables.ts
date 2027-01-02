/**
 * La migration 1 : les onze tables de `02` § 9, dans l'ordre parents puis
 * enfants, chacune écrite en entier (`CLE(n)` développé en `VARCHAR(n)
 * CHARACTER SET ascii COLLATE ascii_bin NOT NULL`, CLE-ASCII, L-05), et la
 * liste exacte des colonnes attendues en `ascii_bin` (PR04-D39).
 *
 * Choix qui peuvent surprendre (PR-04a, 16/11) :
 * - le texte SQL est une suite de constantes, sans aucune interpolation ;
 *   chaque étape est un `CREATE TABLE IF NOT EXISTS`, rejouable
 *   (MIG-REJOUABLE, `03` § 4.5) ;
 * - `modele_migrations` n'est pas ici : `migrer` la crée avant toute
 *   migration, pour pouvoir lire le journal (plan § 5.2, étape 2) ;
 * - `envois.cle_id`, `envois.envoi_id` et `quarantaine.envoi_id` sont créées
 *   telles que `02` § 9 les déclare, sans `ascii_bin` : l'écart avec le texte
 *   de `02` § 9 est tranché par PR07-D26 (des traces, jamais comparées) ;
 * - la ligne d'état n'est pas posée ici : `migrer` la pose après les
 *   migrations, pour la source servie (PR04-D7).
 */
import type { Migration, SchemaAttendu } from './index.ts';

const FIN = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

export const MIGRATION_1: Migration = {
  version: 1,
  nom: 'les tables de 02 § 9',
  etapes: [
    `CREATE TABLE IF NOT EXISTS sources (
  id        VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  titre     VARCHAR(300) NOT NULL,
  donnees   LONGTEXT     NOT NULL,
  CHECK (id REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$')
)` + FIN,
    `CREATE TABLE IF NOT EXISTS episodes (
  source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  guid      VARCHAR(300) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  titre     VARCHAR(500) NOT NULL,
  publie_le DATETIME     NULL,
  saison    SMALLINT     NULL,
  donnees   LONGTEXT     NOT NULL,
  PRIMARY KEY (source_id, guid),
  CHECK (guid REGEXP '^[A-Za-z0-9._~-]{1,300}$')
)` + FIN,
    `CREATE TABLE IF NOT EXISTS oeuvres (
  source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id        VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  titre     VARCHAR(500) NOT NULL,
  createur  VARCHAR(500) NULL,
  types     VARCHAR(200) NOT NULL,
  annee     SMALLINT     NULL,
  donnees   LONGTEXT     NOT NULL,
  PRIMARY KEY (source_id, id),
  CHECK (id REGEXP '^[a-z0-9-]{1,64}$')
)` + FIN,
    `CREATE TABLE IF NOT EXISTS liens (
  source_id  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id         VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  oeuvre_id  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  liste      VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  rang       SMALLINT      NOT NULL,
  plateforme VARCHAR(100)  NOT NULL,
  libelle    VARCHAR(300)  NOT NULL,
  url        VARCHAR(2048) NOT NULL,
  donnees    LONGTEXT      NOT NULL,
  PRIMARY KEY (source_id, id),
  KEY (source_id, oeuvre_id, liste, rang),
  FOREIGN KEY (source_id, oeuvre_id) REFERENCES oeuvres (source_id, id),
  CHECK (id REGEXP '^[0-9a-f]{16}$')
)` + FIN,
    `CREATE TABLE IF NOT EXISTS citations (
  source_id      VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id             VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  oeuvre_id      VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  episode_guid   VARCHAR(300) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  minutage       VARCHAR(16)  NULL,
  nature         VARCHAR(16)  NOT NULL,
  leur_oeuvre    BOOLEAN      NOT NULL,
  recommande_par VARCHAR(300) NULL,
  donnees        LONGTEXT     NOT NULL,
  PRIMARY KEY (source_id, id),
  FOREIGN KEY (source_id, oeuvre_id) REFERENCES oeuvres (source_id, id),
  FOREIGN KEY (source_id, episode_guid) REFERENCES episodes (source_id, guid),
  CHECK (id REGEXP '^[a-z0-9-]{1,64}$')
)` + FIN,
    `CREATE TABLE IF NOT EXISTS redirections (
  source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  de_id     VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  vers_id   VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  donnees   LONGTEXT    NOT NULL,
  PRIMARY KEY (source_id, de_id)
)` + FIN,
    `CREATE TABLE IF NOT EXISTS publication_etat (
  source_id  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  numero     BIGINT UNSIGNED   NOT NULL,
  empreinte  CHAR(64)          NOT NULL,
  modele     SMALLINT UNSIGNED NOT NULL,
  mis_a_jour DATETIME(3)       NOT NULL
)` + FIN,
    `CREATE TABLE IF NOT EXISTS publications (
  source_id      VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  numero         BIGINT UNSIGNED NOT NULL,
  type           VARCHAR(16)     NOT NULL,
  motif          VARCHAR(16)     NOT NULL,
  base_numero    BIGINT UNSIGNED NOT NULL,
  base_empreinte CHAR(64)        NOT NULL,
  empreinte      CHAR(64)        NOT NULL,
  cle_id         VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  envoi_id       VARCHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  approbation_id VARCHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
  emis_le        DATETIME(3)     NOT NULL,
  recu_le        DATETIME(3)     NOT NULL,
  ajouts         INT NOT NULL,
  modifications  INT NOT NULL,
  retraits       INT NOT NULL,
  octets         INT NOT NULL,
  contenu        LONGBLOB        NOT NULL,
  PRIMARY KEY (source_id, numero),
  UNIQUE KEY (envoi_id),
  UNIQUE KEY (approbation_id)
)` + FIN,
    `CREATE TABLE IF NOT EXISTS envois (
  id       BIGINT AUTO_INCREMENT PRIMARY KEY,
  le       DATETIME(3) NOT NULL,
  action   VARCHAR(16) NOT NULL,
  issue    VARCHAR(8)  NOT NULL,
  motif    VARCHAR(32) NOT NULL,
  cle_id   VARCHAR(64) NULL,
  envoi_id CHAR(22)    NULL,
  octets   INT         NULL
)` + FIN,
    `CREATE TABLE IF NOT EXISTS refus_par_heure (
  heure  DATETIME    NOT NULL,
  motif  VARCHAR(32) NOT NULL,
  nombre INT         NOT NULL,
  PRIMARY KEY (heure, motif)
)` + FIN,
    `CREATE TABLE IF NOT EXISTS quarantaine (
  id       BIGINT AUTO_INCREMENT PRIMARY KEY,
  le       DATETIME(3) NOT NULL,
  motif    VARCHAR(32) NOT NULL,
  envoi_id CHAR(22)    NOT NULL,
  contenu  LONGBLOB    NOT NULL
)` + FIN,
  ],
};

/** Les douze tables de la base, `modele_migrations` comprise. */
export const TABLES_BASE = [
  'sources', 'episodes', 'oeuvres', 'liens', 'citations', 'redirections', 'publication_etat', 'publications', 'envois',
  'refus_par_heure', 'quarantaine', 'modele_migrations',
] as const;

/**
 * COLONNES_CLE (PR04-D39) : chaque colonne `CLE(n)` de `02` § 9, et
 * `approbation_id`. N'y sont pas, comme `02` § 9 les déclare : `envois.id` et
 * `quarantaine.id` (`BIGINT`), `envois.cle_id`, `envois.envoi_id` et
 * `quarantaine.envoi_id` (au jeu de leur table).
 */
export const COLONNES_CLE: readonly (readonly [string, string])[] = [
  ['sources', 'id'],
  ['episodes', 'source_id'], ['episodes', 'guid'],
  ['oeuvres', 'source_id'], ['oeuvres', 'id'],
  ['liens', 'source_id'], ['liens', 'id'], ['liens', 'oeuvre_id'], ['liens', 'liste'],
  ['citations', 'source_id'], ['citations', 'id'], ['citations', 'oeuvre_id'], ['citations', 'episode_guid'],
  ['redirections', 'source_id'], ['redirections', 'de_id'], ['redirections', 'vers_id'],
  ['publication_etat', 'source_id'],
  ['publications', 'source_id'], ['publications', 'cle_id'], ['publications', 'envoi_id'], ['publications', 'approbation_id'],
];

/** Ce que la vérification du schéma attend après la migration 1. */
export const SCHEMA_1: SchemaAttendu = { tables: TABLES_BASE, colonnesCle: COLONNES_CLE };
