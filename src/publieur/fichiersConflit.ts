/**
 * Les deux fichiers qui décrivent `BLOQUE-RECUPERATION` à l'écran, `imports/<n>.conflit.json` et `imports/defauts.json`
 * (PR-07b-8, tranches 8.1 et 8.2, 23/11 ; plan PR-07b § 1.8, T-FICHIERS § 3.16 ; PR07b-D19, D36, D40) : leurs schémas et
 * leur seul écrivain. Écriture atomique, JSON canonique et LF ; un effacement d'un fichier absent ne fait rien ; un échec
 * lève et nomme le fichier (F4), sauf sous `noterFichiers`, qui le rend en texte : il ne retient ni une pose ni une levée.
 *
 * Choix qui peut surprendre (D40) : `classer.ts` importe `controle.ts`, et tous deux écrivent ces fichiers ; ce module
 * n'importe du publieur que `dossier.ts`, qui n'en importe aucun : pas de cycle, et l'écriture atomique n'est pas recopiée (F2).
 *
 * PR-07b-R2, tranche R2.2 (23/11, T2-4, PR07bR-D13) : les deux bornes de la lecture par l'écran. Le fichier s'écrit toujours entier.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { TABLES } from '../lib/catalog/empreinte.ts';
import { ecrireJson, effacerFichier, ErreurDossier, raisonDe } from './dossier.ts';

const entite = { table: z.enum(TABLES), cle: z.string() };
const SCHEMA_CHAMP = z.strictObject({ champ: z.string(), avant: z.json(), publiee: z.json(), venus: z.json() });
const SCHEMA_ENTITE = z.discriminatedUnion('ligne', [
  z.strictObject({ ...entite, ligne: z.enum(['C2', 'C5d', 'C7']), champs: z.array(SCHEMA_CHAMP).min(1) }),
  z.strictObject({ ...entite, ligne: z.enum(['I1', 'I2']), raison: z.string() }),
]);
/** `imports/<n>.conflit.json` (D19) : `avant` vient de L, `publiee` de A, `venus` de W ; `null` quand la ligne manque. */
export const SCHEMA_CONFLIT = z.strictObject({ v: z.literal(1), numero: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), entites: z.array(SCHEMA_ENTITE).min(1) });
/** `imports/defauts.json` (D36) : les phrases de `controleFinal`, telles quelles. */
export const SCHEMA_DEFAUTS = z.strictObject({ v: z.literal(1), defauts: z.array(z.string()).min(1) });
export type EntiteConflit = z.infer<typeof SCHEMA_ENTITE>;
export type ValeurConflit = z.infer<typeof SCHEMA_CHAMP>['avant'];

export const FICHIER_DEFAUTS = 'defauts.json';
export const SUFFIXE_CONFLIT = '.conflit.json';
/** T2-4 : au-delà, `defauts.json` n'est pas lu (K6) ; la longueur au plus d'un défaut montré, marque de coupe comprise. */
export const DEFAUTS_OCTETS_MAX = 1024 * 1024;
export const DEFAUT_MAX = 500;

function surFichier(nom: string, quoi: string, faire: () => void): void {
  try {
    faire();
  } catch (e) {
    throw new ErreurDossier(`imports/${nom} : ${quoi} échoue (${raisonDe(e)})`);
  }
}

function ecrire(d: string, nom: string, schema: z.ZodType, valeur: unknown): void {
  const r = schema.safeParse(valeur);
  if (!r.success) throw new ErreurDossier(`imports/${nom} : hors de son schéma, non écrit`);
  surFichier(nom, 'l’écriture', () => ecrireJson(join(d, 'imports', nom), r.data));
}

const effacer = (d: string, nom: string): void => surFichier(nom, 'l’effacement', () => effacerFichier(join(d, 'imports', nom)));

export const ecrireConflit = (d: string, numero: number, entites: EntiteConflit[]): void => ecrire(d, `${numero}${SUFFIXE_CONFLIT}`, SCHEMA_CONFLIT, { v: 1, numero, entites });

/** Efface tous les `*.conflit.json`, sauf celui du numéro `sauf` s'il est donné. */
export function effacerConflit(d: string, sauf?: number): void {
  const dossier = join(d, 'imports');
  const noms: string[] = [];
  surFichier(`*${SUFFIXE_CONFLIT}`, 'la lecture du dossier', () => {
    if (existsSync(dossier)) noms.push(...readdirSync(dossier));
  });
  for (const nom of noms) if (nom.endsWith(SUFFIXE_CONFLIT) && nom !== `${sauf}${SUFFIXE_CONFLIT}`) effacer(d, nom);
}

export const ecrireDefauts = (d: string, defauts: string[]): void => ecrire(d, FICHIER_DEFAUTS, SCHEMA_DEFAUTS, { v: 1, defauts });
export const effacerDefauts = (d: string): void => effacer(d, FICHIER_DEFAUTS);

/**
 * « Un seul fichier vaut à la fois » (§ 1.8) : écrit celui que `decrit` donne et efface l'autre ; sans `decrit`, efface les
 * deux (X1, X2, X5, X6, X9). Rend ce que le texte de la sortie doit dire d'une panne (K4, F8), vide s'il n'y en a pas.
 */
export function noterFichiers(d: string, decrit?: { numero: number; entites: EntiteConflit[] } | { defauts: string[] }): string {
  const pannes: string[] = [];
  const essayer = (faire: () => void): boolean => {
    try {
      faire();
      return true;
    } catch (e) {
      pannes.push((e as Error).message);
      return false;
    }
  };
  const ecrit = decrit !== undefined && essayer(() => ('numero' in decrit ? ecrireConflit(d, decrit.numero, decrit.entites) : ecrireDefauts(d, decrit.defauts)));
  // Non écrit : l'ancien fichier du même nom s'efface aussi, l'écran lira le motif (K4).
  essayer(() => effacerConflit(d, ecrit && 'numero' in decrit ? decrit.numero : undefined));
  if (!(ecrit && 'defauts' in decrit)) essayer(() => effacerDefauts(d));
  if (pannes.length === 0) return '';
  const quoi = decrit === undefined || ecrit ? 'ancien fichier non effacé' : 'numero' in decrit ? 'conflit non écrit' : 'défauts non écrits';
  return ` ; ${quoi} : ${pannes.join(' ; ')}`;
}
