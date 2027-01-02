/**
 * Les lignes du catalogue dans la base (`02` § 9 ; plan PR-04, § 5.3) :
 * `colonnesDeLecture`, la seule règle qui tire les colonnes de `donnees` (F2 :
 * l'insertion et la route `etat`, PR-07-4, s'en servent), puis l'insertion, le
 * vidage d'une source et la ligne d'état. Les écritures sur une `Session`
 * servent `appliquer` (PR-07-2), dans sa transaction ; celles de PR-04, qui
 * ouvrent leur connexion, s'écrivent dessus (F2). PR07-D59 (17/11) : elles
 * vivent ici, pas dans un `ecriture.ts` qui importerait `COLONNES` et
 * `PRIMAIRE` d'ici pendant qu'ici l'importerait ; PR07-D60 : `viderLignes`
 * compte les lignes retirées par `Session.modifier` (`affectedRows`).
 *
 * Choix qui peuvent surprendre (PR-04a, 16/11) :
 * - une clé (`CLE(n)`) n'est jamais tronquée : hors de son format, ou en
 *   désaccord avec la publication (une source, une clé de lien recalculée),
 *   la ligne est refusée avant tout SQL (CLE-ASCII, L-05) ;
 * - une colonne de lecture ne bloque jamais (LECTURE-TRONQUEE, PR04-D22) : un
 *   texte est tronqué par points de code à la taille de sa colonne, un nombre
 *   hors de sa plage ou absent devient `NULL` là où la colonne l'admet.
 *   `liens.rang`, indexé et `NOT NULL`, est borné à [0, 32 767] : les pages
 *   rangent par le `rang` de `donnees`, jamais par la colonne (PR04-D38
 *   révisée par le coordinateur à la revue 1, 16/11 : `02` § 9) ;
 * - `source_id` des œuvres, des liens et des redirections est la source de la
 *   publication : leur `donnees` ne la porte pas (`02` § 9, précision du
 *   16/11) ;
 * - `donnees` est le JSON canonique de la ligne, écrit tel quel ;
 * - les lignes passent `problemesDeLigne` (la liste fermée de PR-03) avant
 *   les formats : une ligne refusée n'émet aucune requête ;
 * - « poser » est un `INSERT … ON DUPLICATE KEY UPDATE`, jamais un `REPLACE`
 *   (`02` § 9), parents puis enfants dans l'ordre de `TABLES`, par paquets ;
 *   le vidage retire les enfants d'abord.
 */
import { canonique, ErreurCanonique } from '../../lib/catalog/canonique.ts';
import { cleLien, TABLES } from '../../lib/catalog/empreinte.ts';
import type { Table } from '../../lib/catalog/empreinte.ts';
import { FORMATS } from '../../lib/catalog/formes.ts';
import { plateforme } from '../../lib/catalog/plateforme.ts';
import { POINT } from '../../lib/catalog/schemaEnvoi.ts';
import { instantIso, problemesDeLigne } from '../../lib/catalog/schemaPublication.ts';
import { avecConnexion, horodatage } from './connexion.ts';
import type { Base, Session } from './connexion.ts';

export class ErreurLigne extends Error {
  readonly table: string;
  readonly champ: string;
  readonly raison: string;
  constructor(table: string, champ: string, raison: string) {
    super(`${table} : ${champ} ${raison}`);
    this.name = 'ErreurLigne';
    this.table = table;
    this.champ = champ;
    this.raison = raison;
  }
}

type Json = Record<string, unknown>;
export type Valeur = string | number | boolean | null;
interface Colonne {
  nom: string;
  valeur(d: Json, source: string, table: Table): Valeur;
  /** Le format d'une clé (`cle`), que `etat` juge aussi sur la clé lue (PR-07-4, § 19.3.3, F2). */
  format?: RegExp;
}

/** Un texte tronqué par points de code ; une autre forme donne le texte vide. */
const tronque = (v: unknown, n: number): string => (typeof v === 'string' ? [...v].slice(0, n).join('') : '');
const texte = (nom: string, champ: string, n: number): Colonne => ({ nom, valeur: (d) => tronque(d[champ], n) });
const texteNul = (nom: string, champ: string, n: number): Colonne => ({ nom, valeur: (d) => (typeof d[champ] === 'string' ? tronque(d[champ], n) : null) });
const petitEntier = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= -32_768 && (v as number) <= 32_767 ? (v as number) : null);
const entierNul = (nom: string, champ: string): Colonne => ({ nom, valeur: (d) => petitEntier(d[champ]) });

/** Une clé : son format, et l'égalité qu'elle doit tenir ; jamais tronquée. */
function cle(nom: string, format: RegExp, lire: (d: Json, source: string) => unknown, egale?: (d: Json, source: string) => unknown): Colonne {
  return {
    nom,
    format,
    valeur(d, source, table) {
      const v = lire(d, source);
      if (typeof v !== 'string' || !format.test(v)) throw new ErreurLigne(table, nom, 'hors de son format');
      if (egale !== undefined && v !== egale(d, source)) throw new ErreurLigne(table, nom, 'ne correspond pas à sa ligne');
      return v;
    },
  };
}
const champ = (c: string) => (d: Json): unknown => d[c];
const laSource = (_d: Json, source: string): string => source;
const SOURCE_ID = cle('source_id', FORMATS.source, laSource);
const DONNEES: Colonne = {
  nom: 'donnees',
  valeur(d, _source, table) {
    try {
      return canonique(d);
    } catch {
      throw new ErreurLigne(table, 'donnees', 'ne se met pas en JSON canonique');
    }
  },
};
const LISTES = /^(lien|perso|diffuseur)$/;

/**
 * La clé recalculée d'un lien, ou `undefined` si ses champs n'ont pas la forme
 * voulue ; un champ qui ne se met pas en JSON canonique (une substitution
 * isolée) est une `ErreurLigne`, jamais une `ErreurCanonique` (revue 1) ; toute
 * autre erreur passe telle quelle (F4, tour 2 de la revue).
 */
function clePropre(d: Json): string | undefined {
  const { oeuvreId, liste, url, region } = d;
  if (typeof oeuvreId !== 'string' || typeof liste !== 'string' || typeof url !== 'string') return undefined;
  if (region !== undefined && typeof region !== 'string') return undefined;
  try {
    return cleLien({ oeuvreId, liste, url, region });
  } catch (e) {
    if (!(e instanceof ErreurCanonique)) throw e;
    throw new ErreurLigne('liens', 'id', 'ne se met pas en JSON canonique');
  }
}
/** PR04-D38 révisée (revue 1, 16/11) : la colonne est bornée à [0, 32 767] ; un rang qui n'est pas un entier vaut 0. */
const rangBorne = (v: unknown): number => (Number.isInteger(v) ? Math.min(Math.max(v as number, 0), 32_767) : 0);

/** Les colonnes de chaque table, dans l'ordre de la migration 1 (`02` § 9 ; table du § 5.3 du plan). */
export const COLONNES: Readonly<Record<Table, readonly Colonne[]>> = {
  sources: [cle('id', FORMATS.source, champ('id'), laSource), texte('titre', 'title', 300), DONNEES],
  episodes: [
    cle('source_id', FORMATS.source, champ('sourceId'), laSource), cle('guid', FORMATS.episode, champ('guid')),
    texte('titre', 'title', 500),
    { nom: 'publie_le', valeur: (d) => instantIso(d.date)?.slice(0, 19).replace('T', ' ') ?? null },
    entierNul('saison', 'season'), DONNEES,
  ],
  oeuvres: [
    SOURCE_ID, cle('id', FORMATS.oeuvre, champ('id')), texte('titre', 'title', 500), texteNul('createur', 'creator', 500),
    { nom: 'types', valeur: (d) => tronque(Array.isArray(d.types) ? d.types.filter((t) => typeof t === 'string').join(', ') : '', 200) },
    entierNul('annee', 'year'), DONNEES,
  ],
  liens: [
    SOURCE_ID, cle('id', FORMATS.lien, champ('id'), clePropre), cle('oeuvre_id', FORMATS.oeuvre, champ('oeuvreId')),
    cle('liste', LISTES, champ('liste')),
    { nom: 'rang', valeur: (d) => rangBorne(d.rang) },
    { nom: 'plateforme', valeur: (d) => tronque(plateforme(d.url) ?? '', 100) },
    { nom: 'libelle', valeur: (d) => tronque(d.liste === 'diffuseur' ? d.name : d.label, 300) },
    texte('url', 'url', 2048), DONNEES,
  ],
  citations: [
    cle('source_id', FORMATS.source, champ('sourceId'), laSource), cle('id', FORMATS.citation, champ('id')),
    cle('oeuvre_id', FORMATS.oeuvre, champ('itemId')), cle('episode_guid', FORMATS.episode, champ('episodeGuid')),
    texteNul('minutage', 'timestamp', 16), texte('nature', 'kind', 16),
    { nom: 'leur_oeuvre', valeur: (d) => d.guestWork === true }, texteNul('recommande_par', 'recommendedBy', 300), DONNEES,
  ],
  redirections: [SOURCE_ID, cle('de_id', FORMATS.oeuvre, champ('de')), cle('vers_id', FORMATS.oeuvre, champ('vers')), DONNEES],
};
/** Les colonnes de la clé primaire, que `ON DUPLICATE KEY UPDATE` ne réécrit pas ; `etat` lit dans leur ordre. */
export const PRIMAIRE: Readonly<Record<Table, readonly string[]>> = {
  sources: ['id'], episodes: ['source_id', 'guid'], oeuvres: ['source_id', 'id'], liens: ['source_id', 'id'],
  citations: ['source_id', 'id'], redirections: ['source_id', 'de_id'],
};

/** La source de la publication, à son format. */
function exigerSource(table: string, source: unknown): void {
  if (typeof source !== 'string' || !FORMATS.source.test(source)) throw new ErreurLigne(table, 'source', 'hors de son format');
}

/** Les valeurs des colonnes de `table`, dans leur ordre ; lève `ErreurLigne` sur une clé fausse. */
export function colonnesDeLecture(table: Table, donnees: unknown, source: string): Valeur[] {
  exigerSource(table, source);
  if (donnees === null || typeof donnees !== 'object' || Array.isArray(donnees)) throw new ErreurLigne(table, 'donnees', "n'est pas un objet");
  return COLONNES[table].map((c) => c.valeur(donnees as Json, source, table));
}

export type LignesParTable = Readonly<Partial<Record<Table, readonly unknown[]>>>;
const PAQUET = 200;

/** Contrôle chaque ligne puis la pose dans une transaction ; rend le nombre de lignes posées par table. */
export async function insererLignes(base: Base, source: string, lignes: LignesParTable): Promise<Record<Table, number>> {
  exigerSource('sources', source);
  for (const nom of Object.keys(lignes)) if (!(TABLES as readonly string[]).includes(nom)) throw new ErreurLigne(nom, 'table', 'inconnue');
  const valeurs = {} as Record<Table, Valeur[][]>;
  for (const table of TABLES) {
    const liste = lignes[table] ?? [];
    if (!Array.isArray(liste)) throw new ErreurLigne(table, 'lignes', "ne sont pas une liste");
    valeurs[table] = liste.map((ligne: unknown, i) => {
      const probleme = problemesDeLigne(table, ligne)[0];
      if (probleme !== undefined) throw new ErreurLigne(table, `ligne ${i}, ${probleme.champ || 'la ligne'}`, `hors du schéma (${probleme.message})`);
      try {
        return colonnesDeLecture(table, ligne, source);
      } catch (e) {
        if (!(e instanceof ErreurLigne)) throw e;
        throw new ErreurLigne(table, `ligne ${i}, ${e.champ}`, e.raison);
      }
    });
  }
  await avecConnexion(base, async (s) => {
    await s.requete('START TRANSACTION');
    for (const table of TABLES) await poserLignes(s, table, valeurs[table]);
    await s.requete('COMMIT');
  });
  return Object.fromEntries(TABLES.map((t) => [t, valeurs[t].length])) as Record<Table, number>;
}

/** Pose des lignes de `table`, leurs colonnes déjà tirées par `colonnesDeLecture`, par paquets. */
export async function poserLignes(s: Session, table: Table, lignes: readonly Valeur[][]): Promise<void> {
  const noms = COLONNES[table].map((c) => c.nom);
  const rang = `(${noms.map(() => '?').join(', ')})`;
  const maj = noms.filter((n) => !PRIMAIRE[table].includes(n)).map((n) => `${n} = VALUES(${n})`).join(', ');
  for (let i = 0; i < lignes.length; i += PAQUET) {
    const paquet = lignes.slice(i, i + PAQUET);
    // Les noms viennent de COLONNES, jamais d'une entrée ; les valeurs passent par les `?`.
    await s.requete(`INSERT INTO ${table} (${noms.join(', ')}) VALUES ${paquet.map(() => rang).join(', ')} ON DUPLICATE KEY UPDATE ${maj}`, paquet.flat());
  }
}

/** La colonne de la source dans `table` : `sources` est la source elle-même ; `lecture.ts` la lit aussi (F2). */
export const colonneSource = (table: Table): string => (table === 'sources' ? 'id' : 'source_id');

/**
 * Retire de `table` les lignes de `source` dont la clé est dans `cles`, par paquets ; les noms
 * viennent de `PRIMAIRE`, jamais d'une entrée. Pour `sources`, la clé doit aussi être la source.
 */
export async function retirerLignes(s: Session, source: string, table: Table, cles: readonly string[]): Promise<void> {
  const cle = PRIMAIRE[table][PRIMAIRE[table].length - 1];
  for (let i = 0; i < cles.length; i += PAQUET) {
    const paquet = cles.slice(i, i + PAQUET);
    await s.requete(`DELETE FROM ${table} WHERE ${colonneSource(table)} = ? AND ${cle} IN (${paquet.map(() => '?').join(', ')})`, [source, ...paquet]);
  }
}

/** Retire toutes les lignes du catalogue de `source`, les enfants d'abord ; rend leur nombre (PR07-D60). */
export async function viderLignes(s: Session, source: string): Promise<number> {
  exigerSource('sources', source);
  let n = 0;
  for (const table of [...TABLES].reverse()) n += await s.modifier(`DELETE FROM ${table} WHERE ${colonneSource(table)} = ?`, [source]);
  return n;
}

/** Retire toutes les lignes du catalogue de `source`, les enfants d'abord ; la ligne d'état reste. */
export async function viderSource(base: Base, source: string): Promise<void> {
  exigerSource('sources', source);
  await avecConnexion(base, async (s) => {
    await s.requete('START TRANSACTION');
    await viderLignes(s, source);
    await s.requete('COMMIT');
  });
}

export interface EtatAPoser {
  numero: number;
  empreinte: string;
  modele: number;
}

/** La ligne d'état à poser : sa source, la forme d'un point des envois (`POINT`, F2), son modèle. */
function exigerEtat(source: string, etat: EtatAPoser): void {
  exigerSource('publication_etat', source);
  if (!POINT.shape.numero.safeParse(etat.numero).success) throw new ErreurLigne('publication_etat', 'numero', "n'est pas un entier ≥ 0");
  if (!POINT.shape.empreinte.safeParse(etat.empreinte).success) throw new ErreurLigne('publication_etat', 'empreinte', "n'est pas 64 hexadécimaux");
  if (!Number.isInteger(etat.modele) || etat.modele < 1 || etat.modele > 65_535) throw new ErreurLigne('publication_etat', 'modele', "n'est pas un entier de 1 à 65 535");
}

/** Pose la ligne d'état de `source` sur la session, créée ou remplacée ; l'heure vient du code (PR04-D10). */
export async function poserLigneEtat(s: Session, source: string, etat: EtatAPoser, maintenant: Date): Promise<void> {
  exigerEtat(source, etat);
  await s.requete(
    'INSERT INTO publication_etat (source_id, numero, empreinte, modele, mis_a_jour) VALUES (?, ?, ?, ?, ?) '
    + 'ON DUPLICATE KEY UPDATE numero = VALUES(numero), empreinte = VALUES(empreinte), modele = VALUES(modele), mis_a_jour = VALUES(mis_a_jour)',
    [source, etat.numero, etat.empreinte, etat.modele, horodatage(maintenant)],
  );
}

/** Pose la ligne d'état de `source`, sur sa propre connexion (les tests, et BOUT-1). */
export async function poserEtat(base: Base, source: string, etat: EtatAPoser, maintenant: Date = new Date()): Promise<void> {
  exigerEtat(source, etat);
  await avecConnexion(base, (s) => poserLigneEtat(s, source, etat, maintenant));
}
