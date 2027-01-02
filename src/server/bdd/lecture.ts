/**
 * La lecture cohérente d'une publication (LECTURE-COHERENTE, `03` § 8.1 ;
 * plan PR-04, § 5.4) : la ligne d'état et toutes les lignes de la source,
 * dans une seule transaction `START TRANSACTION WITH CONSISTENT SNAPSHOT,
 * READ ONLY`, sous l'isolation `REPEATABLE READ` que pose `avecConnexion`
 * (PR04-D28) : sans elle, l'instantané de la transaction serait sans effet.
 *
 * Choix qui peuvent surprendre (PR-04a, 16/11) :
 * - aucun `ORDER BY` : l'ordre de l'empreinte se calcule dans le code
 *   (`02` § 9), et la lecture ne compare rien : `construireInstantane`
 *   (04b-1) recalcule l'empreinte, pour que la base et la copie passent par
 *   la même vérification ;
 * - REGLE-C : une ligne d'état absente, un numéro hors des entiers sûrs, une
 *   empreinte qui n'est pas 64 hexadécimaux, un modèle illisible, une date
 *   `mis_a_jour` illisible (`date-illisible`, PR06-D46) ou un `donnees` qui
 *   n'est pas du texte rendent `invalide`, avec le motif ;
 * - PR06-D3 : `mis_a_jour` est lu dans la même transaction que les lignes, et
 *   rendu en ISO UTC (`publieLe`, par `depuisHorodatage`) : c'est la date que
 *   montrent les projections (`/stats`, `generatedAt` ; le sitemap de la V2
 *   suivra, PR06-D51) ;
 * - l'ensemble a un délai, 30 s par défaut (PR04-D33) ; en cas d'erreur, la
 *   connexion est détruite, ce qui annule la transaction ;
 * - deux crochets ne servent qu'aux tests, où une autre connexion valide une
 *   publication : `apresDebut`, juste après `START TRANSACTION` et avant toute
 *   lecture (LEC-1 bis : sans `WITH CONSISTENT SNAPSHOT`, l'instantané ne se
 *   prendrait qu'à la première lecture, et la publication serait vue ; revue 1
 *   de PR-04a, M1), et `entreLesLectures`, entre la ligne d'état et les lignes
 *   (LEC-1) ;
 * - le numéro et l'empreinte suivent la forme d'un point des envois (`POINT`
 *   de `schemaEnvoi.ts`, F2).
 *
 * PR-07-4 (18/11, PR07-D103) : `lireColonnes` lit, dans la transaction de la
 * route `etat`, toutes les colonnes de `COLONNES` (les noms viennent de
 * `lignes.ts`, jamais d'une entrée), triées par clé primaire ; la clause de
 * la source (`colonneSource`) et la lecture de la ligne d'état
 * (`LIRE_LIGNE_ETAT`) sont partagées avec `lirePublication` (F2).
 */
import { TABLES } from '../../lib/catalog/empreinte.ts';
import type { Table } from '../../lib/catalog/empreinte.ts';
import { FORMATS } from '../../lib/catalog/formes.ts';
import { POINT } from '../../lib/catalog/schemaEnvoi.ts';
import { avecConnexion, depuisHorodatage, ErreurBase } from './connexion.ts';
import type { Base, LigneBrute, Session } from './connexion.ts';
import { colonneSource, COLONNES, PRIMAIRE } from './lignes.ts';

export type MotifLecture = 'sans-ligne-d-etat' | 'numero-illisible' | 'empreinte-illisible' | 'modele-illisible' | 'date-illisible' | 'donnees-non-texte';
export type Lecture =
  | { statut: 'lue'; numero: number; empreinteEnregistree: string; modele: number; publieLe: string; textes: Record<Table, string[]> }
  | { statut: 'invalide'; motif: MotifLecture; table?: Table };

export const DELAI_LECTURE = 30_000;
/** La ligne d'état de la source (`?`), telle que `analyserLecture` la juge. */
export const LIRE_LIGNE_ETAT = 'SELECT numero, empreinte, modele, mis_a_jour FROM publication_etat WHERE source_id = ?';

/** Ce que disent la ligne d'état et les `donnees` lues, sans rien comparer. */
export function analyserLecture(etats: readonly LigneBrute[], donnees: Readonly<Record<Table, readonly unknown[]>>): Lecture {
  const etat = etats[0];
  if (etat === undefined) return { statut: 'invalide', motif: 'sans-ligne-d-etat' };
  const { numero, empreinte, modele, mis_a_jour: majLu } = etat;
  if (!POINT.shape.numero.safeParse(numero).success) return { statut: 'invalide', motif: 'numero-illisible' };
  if (!POINT.shape.empreinte.safeParse(empreinte).success) return { statut: 'invalide', motif: 'empreinte-illisible' };
  if (!Number.isInteger(modele) || (modele as number) < 1 || (modele as number) > 65_535) return { statut: 'invalide', motif: 'modele-illisible' };
  const publieLe = depuisHorodatage(majLu);
  if (publieLe === null) return { statut: 'invalide', motif: 'date-illisible' };
  const textes = {} as Record<Table, string[]>;
  for (const table of TABLES) {
    const liste = donnees[table];
    if (!liste.every((t): t is string => typeof t === 'string')) return { statut: 'invalide', motif: 'donnees-non-texte', table };
    textes[table] = [...liste];
  }
  return { statut: 'lue', numero: numero as number, empreinteEnregistree: empreinte as string, modele: modele as number, publieLe, textes };
}

export interface OptionsLecture {
  delai?: number;
  /** Les tests seulement : juste après START TRANSACTION, avant toute lecture. */
  apresDebut?: () => unknown;
  /** Les tests seulement : entre la ligne d'état et les lignes. */
  entreLesLectures?: () => unknown;
}

/** La publication de `source` telle que la base l'enregistre, lue d'un seul instantané. */
export async function lirePublication(base: Base, source: string, options: OptionsLecture = {}): Promise<Lecture> {
  if (typeof source !== 'string' || !FORMATS.source.test(source)) {
    throw new ErreurBase('configuration', 'lecture : la source est hors de son format', { variable: 'source' });
  }
  return avecConnexion(base, async (s) => {
    await s.requete('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    await options.apresDebut?.();
    const etats = await s.requete(LIRE_LIGNE_ETAT, [source]);
    await options.entreLesLectures?.();
    const donnees = await lireTextes(s, source);
    await s.requete('COMMIT');
    return analyserLecture(etats, donnees);
  }, { delai: options.delai ?? DELAI_LECTURE });
}

/**
 * Les `donnees` des six tables de `source`, telles que la base les rend, sur la session (et donc
 * dans sa transaction) : la lecture de `lirePublication`, et celle d'`appliquer` (PR-07-2, le
 * départ de l'étape 4 ter et l'arrivée relue de l'étape 6, F2). La route `etat` lit par
 * `lireColonnes`, qui rend aussi les autres colonnes.
 */
export async function lireTextes(s: Session, source: string): Promise<Record<Table, unknown[]>> {
  const donnees = {} as Record<Table, unknown[]>;
  for (const table of TABLES) {
    // Le nom de la table vient de TABLES, jamais d'une entrée.
    const lignes = await s.requete(`SELECT donnees FROM ${table} WHERE ${colonneSource(table)} = ?`, [source]);
    donnees[table] = lignes.map((l) => l.donnees);
  }
  return donnees;
}

/** Les lignes des six tables de `source`, toutes leurs colonnes (`COLONNES`), triées par clé primaire (PR07-D103). */
export async function lireColonnes(s: Session, source: string): Promise<Record<Table, LigneBrute[]>> {
  const lues = {} as Record<Table, LigneBrute[]>;
  for (const table of TABLES) {
    // Les noms viennent de TABLES, COLONNES et PRIMAIRE, jamais d'une entrée.
    const noms = COLONNES[table].map((c) => c.nom).join(', ');
    lues[table] = await s.requete(`SELECT ${noms} FROM ${table} WHERE ${colonneSource(table)} = ? ORDER BY ${PRIMAIRE[table].join(', ')}`, [source]);
  }
  return lues;
}
