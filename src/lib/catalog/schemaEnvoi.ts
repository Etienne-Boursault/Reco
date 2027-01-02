/**
 * Le schéma des envois du constructeur, sans l'approbation (PR-03c, `03`
 * § 2.3 ; plan `pr-03-constructeur.md` § 6.6), et celui des deux fichiers
 * qu'il reçoit : l'état de publication (`--etat`, PR03-D9) et le registre des
 * identifiants (`--registre`, `02` § 7.2, PR03-D36). Le site juge ce qu'il
 * reçoit par `problemesDuCorpsRecu` : le corps sans l'approbation passe
 * `problemesDuCorps`, l'approbation son schéma (PR-07-1, PR07-D8).
 *
 * Choix qui peuvent surprendre (PR-03c, 16/11) :
 * - `problemesDuCorps` tient ce que `lotSha256` ne vérifie pas (`annexes/
 *   constructeur.md` § 3) : les changements triés par table, dans l'ordre de
 *   l'empreinte, puis par clé (unités UTF-16), une ligne au plus une fois ;
 *   les lignes d'un renvoi complet triées par clé ; chaque ligne posée au
 *   schéma strict de sa table ; les événements à EVT-1 et EVT-2. Le
 *   constructeur l'applique à chaque corps avant de l'écrire ;
 * - les schémas des deux fichiers d'entrée vivent ici et non dans
 *   `schemaPublication.ts` (décision de PR-03c : 03c ne touche pas les modules
 *   de 03b) ; ils sont stricts, et un fichier mal formé n'est jamais lu comme
 *   un état vide (PR03-D9 : un état vide rendrait tous les épisodes non
 *   publics, et le lot suivant les retirerait tous) ;
 * - le registre est celui qu'écrit `tools/domain/registre_oeuvres.py`
 *   (`Registre.en_json`) ; une fiche fusionnée porte sa cible.
 *
 * Choix de PR-07-1 (17/11) :
 * - PR07-D41 : les deux schémas du corps se fabriquent pour un modèle donné
 *   (`schemasDuCorps`) ; le site juge un envoi au modèle de ses migrations,
 *   porté par son contexte, et le constructeur garde `MODELE` par défaut ;
 * - PR07-D6 : `modeleDe` lit le modèle avant le schéma strict, pour qu'un
 *   corps d'un autre modèle reçoive 409 `modele` et non 400 ;
 * - PR07-D8 : l'approbation a son schéma strict, et `resume` au plus 1 000
 *   caractères (unités UTF-16, comme toute longueur de Zod).
 *
 * Aucun module virtuel `astro:*` : le site l'importe tel quel (PR-07).
 */
import { z } from 'astro/zod';
import { CLE, TABLES } from './empreinte.ts';
import type { Table } from './empreinte.ts';
import { controlerEvenements } from './evenements.ts';
import { envoiIdCanonique, estObjet, FORMATS, MOTIFS_COMPLET } from './formes.ts';
import type { EtatPublication } from './publication.ts';
import { instantIso, problemesDeLigne } from './schemaPublication.ts';

/** La version du modèle publié, que porte chaque envoi (`03` § 4.5). */
export const MODELE = 2;

const compte = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/**
 * Un point de publication : un numéro entier sûr ≥ 0 et une empreinte de 64
 * hexadécimaux minuscules. Exporté pour la base de la V2 (`src/server/bdd/`),
 * qui lit et pose la ligne d'état avec la même forme (F2, revue 1 de PR-04a).
 */
export const POINT = z.strictObject({ numero: compte, empreinte: z.string().regex(/^[0-9a-f]{64}$/) });
const point = POINT;
const table = z.enum(TABLES);
const objet = z.record(z.string(), z.unknown());
const CHANGEMENT = z.discriminatedUnion('op', [
  z.strictObject({ table, op: z.literal('poser'), donnees: objet }),
  z.strictObject({ table, op: z.literal('retirer'), cle: z.string().min(1) }),
]);
const LIGNES = z.strictObject(Object.fromEntries(TABLES.map((t) => [t, z.array(objet)])) as Record<Table, z.ZodArray<typeof objet>>);
const RESUME = z.strictObject({ ajouts: compte, modifications: compte, retraits: compte, retraitsMassifs: z.array(table).min(1).optional() });

/** Les schémas du lot et du renvoi complet pour le modèle `modele` : la seule fabrique (PR07-D41, F2). */
function fabriquer(modele: number) {
  const entete = { v: z.literal(1), modele: z.literal(modele), source: z.string().regex(FORMATS.source), base: point, apres: point };
  return {
    lot: z.strictObject({ ...entete, type: z.literal('lot'), changements: z.array(CHANGEMENT), evenements: z.array(z.unknown()), resume: RESUME }),
    complet: z.strictObject({ ...entete, type: z.literal('complet'), motif: z.enum(MOTIFS_COMPLET), lignes: LIGNES }),
  };
}
const SCHEMAS = new Map<number, ReturnType<typeof fabriquer>>();
export function schemasDuCorps(modele: number): ReturnType<typeof fabriquer> {
  let s = SCHEMAS.get(modele);
  if (s === undefined) SCHEMAS.set(modele, (s = fabriquer(modele)));
  return s;
}
export const SCHEMA_LOT = schemasDuCorps(MODELE).lot;
export const SCHEMA_COMPLET = schemasDuCorps(MODELE).complet;

/** L'approbation jointe au corps reçu (`03` § 5 ; plan PR-07 § 4.1.5, D8, D47). */
export const SCHEMA_APPROBATION = z.strictObject({
  approbationId: z.string().refine(envoiIdCanonique, 'pas un identifiant de 128 bits canonique'),
  le: z.string().refine((d) => instantIso(d) === d, 'pas un instant AAAA-MM-JJTHH:MM:SS.sssZ'),
  methode: z.enum(['ui', 'cli', 'poste']), base: point, apres: point,
  lotSha256: z.string().regex(/^[0-9a-f]{64}$/), resume: z.string().min(1).max(1000),
});
export type Approbation = z.infer<typeof SCHEMA_APPROBATION>;
export type CorpsRecu = (z.infer<typeof SCHEMA_LOT> | z.infer<typeof SCHEMA_COMPLET>) & { approbation?: Approbation };

/** Le modèle d'un corps, lu avant le schéma : un entier sûr, sinon rien (PR07-D6). */
export const modeleDe = (corps: unknown): number | undefined =>
  estObjet(corps) && Number.isSafeInteger(corps.modele) ? (corps.modele as number) : undefined;

const guids = z.array(z.string().regex(FORMATS.episode, 'GUID hors du format de l’épisode'));
const SCHEMA_ETAT = z.strictObject({ retires: guids, dejaPublies: guids, finalises: guids });
const idOeuvre = z.string().regex(FORMATS.oeuvre, 'identifiant hors du format de l’œuvre');
// PRIMP-D10 (PR-IMPORT, 24/11/2026) : `jusqua`, les lignes du journal des identifiants que le registre fichier reflète ;
// facultatif, pour le registre d'avant l'amorçage. Il n'est lu ici que pour sa forme.
const SCHEMA_REGISTRE = z.strictObject({
  schemaVersion: z.literal(1), source: z.string(), jusqua: z.number().int().nonnegative().optional(),
  ids: z.record(idOeuvre, z.strictObject({
    etat: z.enum(['vivant', 'fusionne', 'supprime']), vers: idOeuvre.optional(), le: z.string().optional(),
    cles: z.array(z.tuple([z.string(), z.string()])),
  }).refine((e) => (e.etat === 'fusionne') === (e.vers !== undefined), 'une fiche fusionnée, et elle seule, porte sa cible « vers »')),
});

export type EtatRegistre = 'vivant' | 'fusionne' | 'supprime';
export interface Registre {
  source: string;
  ids: ReadonlyMap<string, { etat: EtatRegistre; vers?: string; cles: readonly (readonly [string, string])[] }>;
}

interface Issue {
  path: PropertyKey[];
  message: string;
  code?: string;
  keys?: string[];
}
const messages = (issues: readonly Issue[]): string[] =>
  issues.flatMap((i) => {
    const chemin = i.path.map(String).join('.') || '(racine)';
    return i.code === 'unrecognized_keys' ? (i.keys as string[]).map((k) => `${chemin} : champ inconnu « ${k} »`) : [`${chemin} : ${i.message}`];
  });

/** Le texte JSON lu, ou son problème. */
function json(texte: string): { valeur?: unknown; probleme?: string } {
  try {
    return { valeur: JSON.parse(texte) as unknown };
  } catch (e) {
    return { probleme: `JSON illisible : ${(e as Error).message}` };
  }
}

/** Le fichier `--etat` : les trois ensembles, ou ses problèmes ; jamais un état vide par défaut. */
export function lireEtat(texte: string): { etat?: EtatPublication; problemes: string[] } {
  const { valeur, probleme } = json(texte);
  if (probleme !== undefined) return { problemes: [probleme] };
  const r = SCHEMA_ETAT.safeParse(valeur);
  if (!r.success) return { problemes: messages(r.error.issues as Issue[]) };
  return { etat: { retires: new Set(r.data.retires), dejaPublies: new Set(r.data.dejaPublies), finalises: new Set(r.data.finalises) }, problemes: [] };
}

/** Le registre des identifiants de la source `source`, ou ses problèmes. */
export function lireRegistre(texte: string, source: string): { registre?: Registre; problemes: string[] } {
  const { valeur, probleme } = json(texte);
  if (probleme !== undefined) return { problemes: [probleme] };
  const r = SCHEMA_REGISTRE.safeParse(valeur);
  if (!r.success) return { problemes: messages(r.error.issues as Issue[]) };
  if (r.data.source !== source) return { problemes: [`le registre est celui de la source « ${r.data.source} », pas de « ${source} »`] };
  const ids = new Map(Object.entries(r.data.ids).map(([id, e]) => [id, e.vers === undefined ? { etat: e.etat, cles: e.cles } : { etat: e.etat, vers: e.vers, cles: e.cles }]));
  return { registre: { source, ids }, problemes: [] };
}

/** La clé d'une ligne, ou `undefined` si elle n'en porte pas de textuelle. */
const cleDe = (t: Table, l: Record<string, unknown>): string | undefined => (typeof l[CLE[t]] === 'string' ? (l[CLE[t]] as string) : undefined);

/** Les problèmes d'un corps d'envoi ; aucun pour un corps que le site accepterait sur sa forme. */
export function problemesDuCorps(corps: unknown, modele: number = MODELE): string[] {
  const { lot: SCHEMA_LOT, complet: SCHEMA_COMPLET } = schemasDuCorps(modele);
  const type = estObjet(corps) ? corps.type : undefined;
  if (type !== 'lot' && type !== 'complet') return [`type d’envoi inconnu « ${String(type)} »`];
  const problemes: string[] = [];
  if (type === 'lot') {
    const r = SCHEMA_LOT.safeParse(corps);
    if (!r.success) return messages(r.error.issues as Issue[]);
    const { base, apres, changements, evenements } = r.data;
    if (apres.numero !== base.numero + 1) problemes.push(`apres.numero vaut ${apres.numero} au lieu de ${base.numero + 1}`);
    let avant: [number, string] | undefined;
    changements.forEach((c, i) => {
      const cle = c.op === 'retirer' ? c.cle : cleDe(c.table, c.donnees);
      if (cle === undefined) return void problemes.push(`changement ${i} (${c.table}) : sans clé « ${CLE[c.table]} » textuelle`);
      const ici: [number, string] = [TABLES.indexOf(c.table), cle];
      if (avant !== undefined && !(avant[0] < ici[0] || (avant[0] === ici[0] && avant[1] < ici[1]))) {
        problemes.push(`changement ${i} (${c.table} ${cle}) : hors d’ordre ou en double`);
      }
      avant = ici;
      if (c.op === 'poser') for (const p of problemesDeLigne(c.table, c.donnees)) problemes.push(`changement ${i} (${c.table} ${cle}) : ${p.champ} : ${p.message}`);
    });
    for (const p of controlerEvenements(evenements).problemes) problemes.push(`événements : ${p.message}`);
    return problemes;
  }
  const r = SCHEMA_COMPLET.safeParse(corps);
  if (!r.success) return messages(r.error.issues as Issue[]);
  const { base, apres, lignes } = r.data;
  if (apres.numero <= base.numero) problemes.push(`apres.numero vaut ${apres.numero}, pas plus que base.numero ${base.numero}`);
  for (const t of TABLES) {
    let avant: string | undefined;
    lignes[t].forEach((l, i) => {
      const cle = cleDe(t, l);
      const ou = `lignes.${t}[${i}] (${cle ?? '?'})`;
      if (cle === undefined) return void problemes.push(`${ou} : sans clé « ${CLE[t]} » textuelle`);
      if (avant !== undefined && !(avant < cle)) problemes.push(`${ou} : hors d’ordre ou en double`);
      avant = cle;
      for (const p of problemesDeLigne(t, l)) problemes.push(`${ou} : ${p.champ} : ${p.message}`);
    });
  }
  return problemes;
}

/** Les problèmes d'un corps reçu par le site : le corps sans l'approbation, puis l'approbation (PR07-D8). */
export function problemesDuCorpsRecu(corps: unknown, modele: number): string[] {
  if (!estObjet(corps) || !('approbation' in corps)) return problemesDuCorps(corps, modele);
  const { approbation, ...reste } = corps;
  const r = SCHEMA_APPROBATION.safeParse(approbation);
  const issues = r.success ? [] : (r.error.issues as Issue[]).map((i) => ({ ...i, path: ['approbation', ...i.path] }));
  return [...problemesDuCorps(reste, modele), ...messages(issues)];
}
