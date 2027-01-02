/**
 * Les migrations de la base de la V2 (`03` § 4.5 ; plan PR-04, § 5.2) :
 * `migrer(base, migrations, source)`, au démarrage du serveur.
 *
 * - MIG-VERROU : tout se fait sous `GET_LOCK`, un verrou par base
 *   (`reco-migrations:` suivi du nom de la base, PR04-D29) : `GET_LOCK` vaut
 *   pour tout le serveur, et deux bases ne doivent pas s'attendre. Un nom de
 *   base de plus de 48 caractères est refusé avant l'appel : le nom du verrou
 *   passerait 64 caractères, la limite de MySQL (§ 16 du plan, point 6).
 *   MariaDB 10.11.19 accepte un nom de 65 caractères et refuse celui de 200
 *   (1059), vu sur la base de test le 16/11 : la borne de 48 reste, portable.
 * - MIG-REJOUABLE : chaque étape se rejoue sans erreur (`IF NOT EXISTS`, ou un
 *   `ALTER` précédé d'une vérification dans `information_schema`, filtrée par
 *   `TABLE_SCHEMA = DATABASE()`) ; le journal (`modele_migrations`) n'est
 *   écrit qu'après la dernière étape : une migration à moitié faite se rejoue
 *   en entier (MariaDB valide chaque DDL tout de suite).
 * - Le modèle est la version de la dernière migration ; un test le garde égal
 *   à `MODELE` de `schemaEnvoi.ts` (PR04-D8, MOD-7). Une base dont le journal
 *   porte une version que le code ne connaît pas est « en avance » : rien
 *   n'est appliqué, la lecture reste possible, le service refuse les
 *   publications (PR04-D8).
 * - Après les migrations, sous le verrou : la vérification du schéma, par une
 *   liste exacte de couples (table, colonne), dans la seule base courante
 *   (PR04-D39), puis la ligne d'état de la source, numéro 0, l'empreinte du
 *   catalogue vide, par `INSERT … ON DUPLICATE KEY UPDATE`, jamais `INSERT
 *   IGNORE`, qui changerait toute erreur en avertissement (PR04-D7, D40).
 * - MIG-DEGRADE : toute erreur de la base, ou d'une étape, sort en
 *   `ErreurMigration`, qui nomme l'étape ; le service (04b-2) en tire le mode
 *   dégradé. Une erreur qui ne vient ni de la base ni de `migrer` (une faute
 *   de programmation) passe telle quelle, avec sa pile, pour être journalisée
 *   et jamais confondue avec une base en panne (F4). Une connexion en erreur est
 *   détruite par `avecConnexion`, ce qui rend le verrou ; il n'est relâché par
 *   `RELEASE_LOCK` que sur le chemin réussi.
 */
import { EMPREINTE_VIDE } from '../../../lib/catalog/empreinte.ts';
import { FORMATS } from '../../../lib/catalog/formes.ts';
import { avecConnexion, ErreurBase, horodatage } from '../../bdd/connexion.ts';
import type { Base, LigneBrute, Session } from '../../bdd/connexion.ts';
import { MIGRATION_1 } from './m0001-tables.ts';
import { MIGRATION_2, SCHEMA_2 } from './m0002-listes.ts';

/**
 * Une colonne ajoutée : l'instruction ne se joue que si `information_schema`,
 * dans la base courante, ne connaît pas encore la colonne (`03` § 4.5).
 */
export interface EtapeColonne {
  colonne: readonly [string, string];
  sql: string;
}
export interface Migration {
  version: number;
  nom: string;
  /** Une instruction par étape, sans aucune valeur collée. */
  etapes: readonly (string | EtapeColonne)[];
}
export interface SchemaAttendu {
  tables: readonly string[];
  colonnesCle: readonly (readonly [string, string])[];
}
export interface ResultatMigration {
  statut: 'ok' | 'base-en-avance';
  /** La plus grande version du journal, après coup. */
  version: number;
}

/** Les migrations du code, dans l'ordre. */
export const MIGRATIONS: readonly Migration[] = [MIGRATION_1, MIGRATION_2];
/** La ligne d'état posée si elle manque, jamais changée sinon (PR04-D40 : pas `INSERT IGNORE`). */
export const SQL_LIGNE_ETAT = 'INSERT INTO publication_etat (source_id, numero, empreinte, modele, mis_a_jour) VALUES (?, 0, ?, ?, ?) '
  + 'ON DUPLICATE KEY UPDATE source_id = source_id';
/** L'attente du verrou, en secondes. */
export const ATTENTE_VERROU = 60;

export class ErreurMigration extends Error {
  readonly etape: string;
  readonly motif: string;
  constructor(etape: string, motif: string) {
    super(`migrations, ${etape} : ${motif}`);
    this.name = 'ErreurMigration';
    this.etape = etape;
    this.motif = motif;
  }
}

const texteNonVide = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const etapeBienFormee = (e: unknown): boolean => {
  if (texteNonVide(e)) return true;
  const c = (e ?? {}) as Partial<EtapeColonne>;
  return Array.isArray(c.colonne) && c.colonne.length === 2 && c.colonne.every(texteNonVide) && texteNonVide(c.sql);
};

/** Joue une étape ; une colonne déjà là n'est pas rajoutée (MIG-REJOUABLE). */
async function jouerEtape(s: Session, etape: string | EtapeColonne): Promise<void> {
  if (typeof etape === 'string') {
    await s.requete(etape);
    return;
  }
  const [l] = await s.requete(
    'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    etape.colonne,
  );
  const n = l?.n;
  if (n === 0) await s.requete(etape.sql);
  else if (n !== 1) throw new ErreurMigration(`colonne ${etape.colonne.join('.')}`, 'sa présence ne se lit pas dans information_schema');
}

/** La liste des migrations : versions 1, 2, 3… sans trou, chaque étape un texte non vide ou une colonne. */
export function verifierListe(migrations: unknown): readonly Migration[] {
  if (!Array.isArray(migrations) || migrations.length === 0) throw new ErreurMigration('liste', 'aucune migration');
  migrations.forEach((m: unknown, i) => {
    const v = (m ?? {}) as Partial<Migration>;
    if (v.version !== i + 1) throw new ErreurMigration('liste', `la migration de rang ${i + 1} porte la version ${String(v.version)}`);
    if (typeof v.nom !== 'string' || !Array.isArray(v.etapes) || v.etapes.length === 0 || !v.etapes.every(etapeBienFormee)) {
      throw new ErreurMigration('liste', `la migration ${i + 1} est mal formée`);
    }
  });
  return migrations as readonly Migration[];
}

/** Le nom du verrou d'une base (PR04-D29) ; un nom absent ou de plus de 48 caractères est refusé. */
export function nomDuVerrou(nomBase: unknown): string {
  if (typeof nomBase !== 'string' || nomBase === '' || nomBase.length > 48) {
    throw new ErreurMigration('verrou', 'le nom de la base est absent ou dépasse 48 caractères');
  }
  return `reco-migrations:${nomBase}`;
}

const texte = (v: unknown): string => (typeof v === 'string' ? v : String(v));

/**
 * Les écarts du schéma lu dans `information_schema` avec le schéma attendu ;
 * aucun s'il est bon. Chaque table et chaque couple doit avoir exactement une
 * ligne : deux lignes ou plus (le filtre par base retiré, ou une autre base
 * qui se verrait) sont un écart « en double », jamais le premier venu (revue 1
 * de PR-04a, M2).
 */
export function ecartsDuSchema(attendu: SchemaAttendu, tables: readonly LigneBrute[], colonnes: readonly LigneBrute[]): string[] {
  const ecarts: string[] = [];
  const une = (lignes: LigneBrute[], nom: string): LigneBrute | undefined => {
    if (lignes.length === 0) ecarts.push(`${nom} absente`);
    else if (lignes.length > 1) ecarts.push(`${nom} en double`);
    return lignes.length === 1 ? lignes[0] : undefined;
  };
  for (const nom of attendu.tables) {
    const t = une(tables.filter((l) => l.t === nom), `table ${nom}`);
    if (t !== undefined && (t.moteur !== 'InnoDB' || t.collation !== 'utf8mb4_bin')) ecarts.push(`table ${nom} en ${texte(t.moteur)}, ${texte(t.collation)}`);
  }
  for (const [table, colonne] of attendu.colonnesCle) {
    const c = une(colonnes.filter((l) => l.t === table && l.c === colonne), `colonne ${table}.${colonne}`);
    if (c !== undefined && (c.jeu !== 'ascii' || c.collation !== 'ascii_bin')) ecarts.push(`colonne ${table}.${colonne} en ${texte(c.jeu)}, ${texte(c.collation)}`);
  }
  return ecarts;
}

/** Les versions du journal, chacune un entier ≥ 1 (REGLE-C). */
function versionsDuJournal(lignes: readonly LigneBrute[]): Set<number> {
  const versions = new Set<number>();
  for (const l of lignes) {
    if (!Number.isSafeInteger(l.version) || (l.version as number) < 1) throw new ErreurMigration('journal', 'une version du journal est illisible');
    versions.add(l.version as number);
  }
  return versions;
}

async function prendreVerrou(s: Session, nom: string, attente: number): Promise<void> {
  const [l] = await s.requete('SELECT GET_LOCK(?, ?) AS pris', [nom, attente], { delai: (attente + 5) * 1_000 });
  const pris = l?.pris;
  if (pris === 1) return;
  throw new ErreurMigration('verrou', pris === 0 ? `verrou non obtenu en ${attente} s` : 'verrou refusé par la base');
}

export interface OptionsMigrer {
  schema?: SchemaAttendu;
  maintenant?: () => Date;
  /** L'attente du verrou, en secondes (60 par défaut). */
  attenteVerrou?: number;
}

/** Applique les migrations manquantes, vérifie le schéma et pose la ligne d'état de `source`. */
export async function migrer(base: Base, migrations: readonly Migration[], source: string, options: OptionsMigrer = {}): Promise<ResultatMigration> {
  const liste = verifierListe(migrations);
  if (typeof source !== 'string' || !FORMATS.source.test(source)) throw new ErreurMigration('source', 'la source est hors de son format');
  // Le schéma attendu est celui de la dernière migration du code, même pour une liste d'essai.
  const schema = options.schema ?? SCHEMA_2;
  const maintenant = options.maintenant ?? (() => new Date());
  const derniere = liste[liste.length - 1].version;
  let etape = 'connexion';
  try {
    return await avecConnexion(base, async (s) => {
      etape = 'verrou';
      const [b] = await s.requete('SELECT DATABASE() AS base');
      const verrou = nomDuVerrou(b?.base);
      await prendreVerrou(s, verrou, options.attenteVerrou ?? ATTENTE_VERROU);
      etape = 'journal';
      await s.requete(
        'CREATE TABLE IF NOT EXISTS modele_migrations (version SMALLINT UNSIGNED NOT NULL PRIMARY KEY, '
        + 'appliquee_le DATETIME(3) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
      );
      const versions = versionsDuJournal(await s.requete('SELECT version FROM modele_migrations'));
      const enAvance = [...versions].some((v) => v > derniere);
      if (!enAvance) {
        for (const m of liste.filter((x) => !versions.has(x.version))) {
          for (const [i, sql] of m.etapes.entries()) {
            etape = `migration ${m.version}, étape ${i + 1}`;
            await jouerEtape(s, sql);
          }
          etape = 'journal';
          await s.requete('INSERT INTO modele_migrations (version, appliquee_le) VALUES (?, ?)', [m.version, horodatage(maintenant())]);
          versions.add(m.version);
        }
      }
      etape = 'schéma';
      const tables = await s.requete(
        'SELECT TABLE_NAME AS t, ENGINE AS moteur, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
      );
      const colonnes = await s.requete(
        'SELECT TABLE_NAME AS t, COLUMN_NAME AS c, CHARACTER_SET_NAME AS jeu, COLLATION_NAME AS collation '
        + 'FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
      );
      const ecarts = ecartsDuSchema(schema, tables, colonnes);
      if (ecarts.length > 0) throw new ErreurMigration('schéma', ecarts.join(' ; '));
      etape = "ligne d'état";
      await s.requete(SQL_LIGNE_ETAT, [source, EMPREINTE_VIDE, derniere, horodatage(maintenant())]);
      etape = 'verrou';
      await s.requete('SELECT RELEASE_LOCK(?) AS rendu', [verrou]);
      return { statut: enAvance ? 'base-en-avance' : 'ok', version: Math.max(...versions) };
    });
  } catch (e) {
    if (e instanceof ErreurBase) throw new ErreurMigration(etape, e.message);
    throw e;
  }
}
