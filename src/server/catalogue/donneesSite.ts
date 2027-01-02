/**
 * Le dossier de données du site, son témoin de validation et sa copie locale
 * (`03` § 8.2 ; plan PR-04 § 5.12, PR04-D11 ; `annexes/instantane-base.md`
 * § 1 à § 3). PR-04b-1 les lit et livre leur écriture ; `appliquer` (PR-07-2)
 * écrit le témoin sous le verrou de la publication, et la copie après le
 * COMMIT ; il lit la copie par son seul en-tête (`lireEnteteCopie`, PR07-D52).
 *
 * - Les chemins : `<RECO_DONNEES_DIR>/publication/temoin-<source>.json` et
 *   `…/copie-<source>.gz`, `reco-donnees` par défaut, résolus depuis
 *   `process.cwd()` au moment de l'appel, jamais au chargement du module.
 * - Le témoin : le JSON canonique de `{ empreinte, envoiId, numero, source,
 *   v: 1 }`, suivi d'un saut de ligne ; `numero` de 1 à 2⁵³ − 1, `envoiId`
 *   de 22 caractères base64url (`03` § 3.2), `source` celle du site.
 * - La copie : un gzip dont le contenu est une ligne d'en-tête,
 *   `copie TAB <JSON canonique de { empreinte, numero, publieLe, source, v: 2 }> LF`,
 *   suivie de l'export complet de PR-03c, octet pour octet. `publieLe` est la
 *   date de la publication (`mis_a_jour` de la ligne d'état), un instant ISO
 *   canonique (PR07-D16, D82, D83, PR-07-3b, 17/11) : l'écriture ne fait que
 *   `v: 2` ; la lecture prend aussi `v: 1`, l'en-tête d'avant PR-07-3b, sans
 *   date, dont l'instant est alors l'heure du chargement (`temps.ts`). Elle se
 *   décompresse par `decompresserBorne` et se relit par `lireOctetsExport`
 *   (`exportComplet.ts`, F2) ; elle n'est lue que si l'empreinte du reste égale
 *   celle de l'en-tête.
 *
 * Choix qui peuvent surprendre (PR-04b-1, 16/11) :
 * - REGLE-C et F5 : `ENOENT` seul vaut « absent » ; toute autre erreur (un
 *   dossier à la place du fichier, un droit refusé, un parent qui n'est pas un
 *   dossier), un contenu tronqué, vide, en UTF-16 ou hors du schéma vaut
 *   « illisible », avec son motif, jamais un témoin à 0 ni une absence : pour
 *   `03` § 8.2, un témoin illisible à côté d'une copie vaut un témoin plus
 *   récent. PR04-D62 : sous Windows, un chemin sous un fichier rend `ENOENT`,
 *   et vaut donc « absent » ; sous Linux, la production, `ENOTDIR` le
 *   distingue ;
 * - PR04-D57 : la copie lue n'est pas encore « intègre » au sens de la table
 *   de démarrage : le service (04b-2) passe ses lignes à
 *   `construireInstantane`, dont un refus (règles) la rend illisible ;
 * - la source est contrôlée par `FORMATS.source` avant de former un chemin :
 *   elle ne peut pas sortir du dossier ; PR04-D67 : `RECO_DONNEES_DIR` vide
 *   lève, jamais le dossier par défaut ;
 * - PR04-D63 : la seule suppression est celle du provisoire d'une écriture qui
 *   échoue, admise par la garde R-ID-8 (`tests/test_registre_oeuvres.py`) ;
 * - l'écriture est atomique : un provisoire voisin (`.<nom>.<pid>.<aléa>`),
 *   écrit en entier, `fsync`, renommé sur le nom final, puis `fsync` du
 *   dossier, sauf sous Windows, où un dossier ne s'ouvre pas pour `fsync`
 *   (F13 ; la production est sous Linux). Une erreur avant le renommage
 *   supprime le provisoire et lève ; si la suppression échoue aussi, les deux
 *   erreurs remontent ensemble (F4). PR07-D67 (revue 1 de 07-2, 17/11) : un
 *   `fsync` du dossier en échec après le renommage lève `RemplaceNonForce`,
 *   car le fichier est déjà remplacé (`appliquer` ne dit pas alors « le
 *   témoin n'a pas changé ») ;
 * - un témoin ou un en-tête à écrire hors du schéma lève, comme une copie
 *   au-delà de la borne de relecture ou que `lireOctetsExport` refuserait : le
 *   site n'écrit jamais ce qu'il refuserait de relire (revue 1, item 6) ;
 * - `sync` puis `close` en échec rendent les deux erreurs ensemble
 *   (`AggregateError`) ; quand `mkdir` vient de créer le dossier, chaque
 *   dossier qui a reçu une entrée nouvelle est forcé sur le disque, sauf sous
 *   Windows (revue 1, items 4 et 5).
 */
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { constants as zlibConstants, gunzipSync } from 'node:zlib';
import { z } from 'astro/zod';
import { canonique, ErreurCanonique, verifierCorps } from '../../lib/catalog/canonique.ts';
import { decompresserBorne, ecrireExport, lireOctetsExport } from '../../lib/catalog/exportComplet.ts';
import { FORMATS } from '../../lib/catalog/formes.ts';
import { instantIso } from '../../lib/catalog/schemaPublication.ts';
import { compresser, ENVOI_DECOMPRESSE_MAX } from '../../lib/catalog/plafonds.ts';
import type { Lignes } from '../../lib/catalog/reglesPublication.ts';
import { POINT } from '../../lib/catalog/schemaEnvoi.ts';

type Env = Readonly<Record<string, string | undefined>>;

export const VARIABLE_DONNEES = 'RECO_DONNEES_DIR';
export const DOSSIER_PAR_DEFAUT = 'reco-donnees';
/** L'identifiant d'un envoi : 128 bits en base64url, 22 caractères (`03` § 3.2) ; l'alias de `FORMATS.envoi` (PR07-D47). */
export const ENVOI_ID = FORMATS.envoi;
const PREFIXE_COPIE = Buffer.from('copie\t', 'utf8');

const NUMERO = POINT.shape.numero.min(1);
const SOURCE = z.string().regex(FORMATS.source);
export const SCHEMA_TEMOIN = z.strictObject({ v: z.literal(1), numero: NUMERO, empreinte: POINT.shape.empreinte, envoiId: z.string().regex(ENVOI_ID), source: SOURCE });
const EN_TETE_V1 = z.strictObject({ v: z.literal(1), numero: NUMERO, empreinte: POINT.shape.empreinte, source: SOURCE });
/** La date d'une copie `v: 2` : un instant canonique, la forme que rend `depuisHorodatage` (PR07-D83 ; F2 : `instantIso`). */
const EN_TETE_V2 = EN_TETE_V1.extend({ v: z.literal(2), publieLe: z.string().refine((d) => instantIso(d) === d) });
export const SCHEMA_EN_TETE = z.discriminatedUnion('v', [EN_TETE_V1, EN_TETE_V2]);

export type TemoinLu =
  | { classe: 'absent' }
  | { classe: 'illisible'; motif: string }
  | { classe: 'lu'; numero: number; empreinte: string; envoiId: string };
export type CopieLue =
  | { classe: 'absente' }
  | { classe: 'illisible'; motif: string }
  | { classe: 'lue'; numero: number; empreinte: string; publieLe?: string; lignes: Lignes };
export type EnteteCopieLu = { classe: 'absente' } | { classe: 'illisible'; motif: string } | { classe: 'lue'; numero: number; empreinte: string };

/** Les opérations de fichier, remplaçables par les tests (une panne injectée, TEM-3). */
export interface Operations {
  readFile: (chemin: string) => Promise<Buffer>;
  /** Rend le premier dossier créé, ou `undefined` s'il existait (`fs.mkdir` récursif). */
  mkdir: (chemin: string, options: { recursive: true }) => Promise<string | undefined>;
  open: (chemin: string, drapeaux: string) => Promise<{ writeFile(o: Uint8Array): Promise<void>; sync(): Promise<void>; close(): Promise<void> }>;
  rename: (de: string, vers: string) => Promise<void>;
  /** La seule suppression du module : le provisoire d'une écriture qui échoue (R-ID-8, `tests/test_registre_oeuvres.py`). */
  rm: (chemin: string, options: { force: true }) => Promise<void>;
}
const OPERATIONS: Operations = { readFile: fsp.readFile, mkdir: fsp.mkdir, open: fsp.open, rename: fsp.rename, rm: fsp.rm };

export interface OptionsDonnees {
  env?: Env;
  fs?: Partial<Operations>;
  /** `process.platform` par défaut : `win32` saute le `fsync` du dossier. */
  plateforme?: string;
  /** La borne de décompression de la copie, `ENVOI_DECOMPRESSE_MAX` par défaut. */
  borne?: number;
}

/** Le dossier de données, résolu depuis `process.cwd()` à l'appel ; une valeur vide est une erreur, jamais le défaut. */
export function dossierDonnees(env: Env = process.env): string {
  const valeur = env[VARIABLE_DONNEES];
  if (valeur === '') throw new TypeError(`${VARIABLE_DONNEES} est vide : un dossier est attendu, ou la variable absente`);
  return resolve(process.cwd(), valeur ?? DOSSIER_PAR_DEFAUT);
}

/** Le dossier des vignettes déposées, `<dossier de données>/vignettes`, un fichier par SHA-256 (PR10-D5, 24/11/2026). */
export const dossierVignettes = (env: Env = process.env): string => join(dossierDonnees(env), 'vignettes');

/** Les chemins du témoin et de la copie de `source`. */
export function cheminsPublication(source: string, env: Env = process.env): { temoin: string; copie: string } {
  if (typeof source !== 'string' || !FORMATS.source.test(source)) throw new TypeError('donneesSite : la source est hors de son format');
  const dossier = join(dossierDonnees(env), 'publication');
  return { temoin: join(dossier, `temoin-${source}.json`), copie: join(dossier, `copie-${source}.gz`) };
}

/** `ENOENT` seul vaut absent ; le reste est illisible, avec le code de l'erreur. */
async function lire(chemin: string, o: OptionsDonnees, quoi: string): Promise<{ octets?: Buffer; absent?: true; motif?: string }> {
  try {
    return { octets: await (o.fs?.readFile ?? OPERATIONS.readFile)(chemin) };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { absent: true };
    return { motif: `${quoi} ne se lit pas (${code ?? (e as Error).message})` };
  }
}

/** Un JSON canonique, vérifié par `verifierCorps`, puis par le schéma, puis la source du site. */
function lireCanonique<T extends z.ZodType>(octets: Uint8Array, schema: T, source: string, quoi: string): { valeur?: z.infer<T>; motif?: string } {
  let valeur: unknown;
  try {
    valeur = verifierCorps(octets);
  } catch (e) {
    if (!(e instanceof ErreurCanonique)) throw e;
    return { motif: `${quoi} n’est pas du JSON canonique (${e.code}${e.detail === undefined ? '' : `, ${e.detail}`})` };
  }
  const r = schema.safeParse(valeur);
  if (!r.success) {
    // Une clé inconnue est lue dans le fichier : « champ inconnu » à la place de son nom (PR04-D60, tour 2).
    const champs = r.error.issues.map((i) => ((i as { keys?: string[] }).keys !== undefined ? 'champ inconnu' : i.path.join('.') || '(entier)'));
    return { motif: `${quoi} hors de son schéma : ${[...new Set(champs)].join(', ')}` };
  }
  if ((r.data as { source: string }).source !== source) return { motif: `${quoi} est celui d’une autre source` };
  return { valeur: r.data };
}

/** Le témoin de validation de `source` : absent, illisible (avec son motif) ou lu. */
export async function lireTemoin(source: string, o: OptionsDonnees = {}): Promise<TemoinLu> {
  const { temoin } = cheminsPublication(source, o.env);
  const lu = await lire(temoin, o, 'le témoin');
  if (lu.absent) return { classe: 'absent' };
  if (lu.octets === undefined) return { classe: 'illisible', motif: lu.motif as string };
  if (lu.octets.at(-1) !== 0x0a) return { classe: 'illisible', motif: 'le témoin ne finit pas par un saut de ligne' };
  const { valeur, motif } = lireCanonique(lu.octets.subarray(0, -1), SCHEMA_TEMOIN, source, 'le témoin');
  if (valeur === undefined) return { classe: 'illisible', motif: motif as string };
  return { classe: 'lu', numero: valeur.numero, empreinte: valeur.empreinte, envoiId: valeur.envoiId };
}

/** La ligne d'en-tête des octets décompressés de la copie : sa valeur et sa fin, ou le motif (la seule lecture de l'en-tête, F2). */
function enTeteDe(octets: Buffer, source: string): { valeur?: z.infer<typeof SCHEMA_EN_TETE>; fin: number; motif?: string } {
  const fin = octets.indexOf(0x0a);
  if (fin < 0 || !octets.subarray(0, PREFIXE_COPIE.length).equals(PREFIXE_COPIE)) return { fin, motif: 'la copie n’a pas de ligne d’en-tête « copie », une tabulation, un JSON' };
  return { fin, ...lireCanonique(octets.subarray(PREFIXE_COPIE.length, fin), SCHEMA_EN_TETE, source, 'l’en-tête de la copie') };
}

/** La copie locale de `source` : absente, illisible (avec son motif) ou lue, en-tête et reste concordants. */
export async function lireCopie(source: string, o: OptionsDonnees = {}): Promise<CopieLue> {
  const { copie } = cheminsPublication(source, o.env);
  const lu = await lire(copie, o, 'la copie');
  if (lu.absent) return { classe: 'absente' };
  if (lu.octets === undefined) return { classe: 'illisible', motif: lu.motif as string };
  const illisible = (motif: string): CopieLue => ({ classe: 'illisible', motif });
  const { octets, probleme } = decompresserBorne(lu.octets, o.borne ?? ENVOI_DECOMPRESSE_MAX, 'la copie');
  if (octets === undefined) return illisible(probleme as string);
  const entete = enTeteDe(octets, source);
  if (entete.valeur === undefined) return illisible(entete.motif as string);
  const reste = lireOctetsExport(octets.subarray(entete.fin + 1));
  // Les lieux, jamais les problèmes : ceux-ci citent un nom de table lu ou un message de Zod (PR04-D60).
  if (reste.lignes === undefined) return illisible(`l’export de la copie est faux : ${(reste.lieux as string[]).slice(0, 3).join(' ; ')}`);
  if (reste.empreinte !== entete.valeur.empreinte) return illisible('l’empreinte de l’export de la copie diffère de son en-tête');
  const date = entete.valeur.v === 2 ? { publieLe: entete.valeur.publieLe } : {};
  return { classe: 'lue', numero: entete.valeur.numero, empreinte: entete.valeur.empreinte, ...date, lignes: reste.lignes };
}

/**
 * Les octets compressés où se lit l'en-tête (PR07-D52, 17/11) : la première ligne de la copie,
 * décompressée sans exiger la fin du gzip. 1 Kio de deflate rend au plus ≈ 1 Mio (le rapport
 * maximal de deflate, ≈ 1 032 pour 1) : la lecture est bornée sans `maxOutputLength`.
 */
const EN_TETE_GZ = 1_024;

/**
 * L'en-tête seul de la copie (PR07-D52, 17/11) : sous le verrou de l'étape 2 bis, son numéro
 * compte, même si son export est abîmé (une publication de ce numéro a existé), sans relire ni
 * hacher l'export. `lireCopie` partage la lecture de l'en-tête, `enTeteDe`.
 */
export async function lireEnteteCopie(source: string, o: OptionsDonnees = {}): Promise<EnteteCopieLu> {
  const { copie } = cheminsPublication(source, o.env);
  const lu = await lire(copie, o, 'la copie');
  if (lu.absent) return { classe: 'absente' };
  if (lu.octets === undefined) return { classe: 'illisible', motif: lu.motif as string };
  let debut: Buffer;
  try {
    debut = gunzipSync(lu.octets.subarray(0, EN_TETE_GZ), { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  } catch (e) {
    return { classe: 'illisible', motif: `la copie ne se décompresse pas : ${(e as Error).message}` };
  }
  const entete = enTeteDe(debut, source);
  if (entete.valeur === undefined) return { classe: 'illisible', motif: entete.motif as string };
  return { classe: 'lue', numero: entete.valeur.numero, empreinte: entete.valeur.empreinte };
}

type Ouvert = Awaited<ReturnType<Operations['open']>>;

/** Le fichier est remplacé (le renommage a eu lieu), mais son dossier n'a pas pu être forcé sur le disque (PR07-D67). */
export class RemplaceNonForce extends Error {
  constructor(nom: string, cause: unknown) {
    super(`${nom} est remplacé, mais son dossier n’est pas forcé sur le disque`, { cause });
    this.name = 'RemplaceNonForce';
  }
}

/** Fait `action` sur le fichier ouvert, puis le ferme : deux échecs remontent ensemble, jamais l'un à la place de l'autre (F4). */
async function puisFermer(f: Ouvert, quoi: string, action: (f: Ouvert) => Promise<void>): Promise<void> {
  let echec: { erreur: unknown } | undefined;
  try {
    await action(f);
  } catch (erreur) {
    echec = { erreur };
  }
  try {
    await f.close();
  } catch (fermeture) {
    if (echec === undefined) throw fermeture;
    throw new AggregateError([echec.erreur, fermeture], `${quoi} : l’écriture, puis la fermeture, ont échoué`);
  }
  if (echec !== undefined) throw echec.erreur;
}

async function forcerDossier(fs: Operations, dossier: string): Promise<void> {
  await puisFermer(await fs.open(dossier, 'r'), `le dossier ${basename(dossier)}`, (d) => d.sync());
}

/**
 * Les dossiers qui ont reçu une entrée nouvelle quand `mkdir` a créé `cree`,
 * le premier dossier créé, et ses descendants jusqu'à `dossier` : du parent de
 * `dossier` au parent de `cree`. Le parcours s'arrête à la racine si `cree`
 * n'était pas un ancêtre (il ne peut pas tourner sans fin). Appelée hors de
 * Windows seulement : sous Windows, `mkdir` rend le chemin préfixé de `\\?\`
 * (vu le 16/11), et aucun dossier ne s'y force (tour 2 de la revue).
 */
export function parentsAForcer(dossier: string, cree: string): string[] {
  const parents: string[] = [];
  const arret = dirname(cree);
  for (let d = dossier; d !== arret && dirname(d) !== d;) {
    d = dirname(d);
    parents.push(d);
  }
  return parents;
}

/** L'écriture atomique d'un fichier ; le dépôt d'une vignette la partage (`depot.ts`, PR10-D5, 24/11/2026, F2). */
export async function ecrireAtomique(chemin: string, octets: Uint8Array, o: OptionsDonnees): Promise<void> {
  const fs: Operations = { ...OPERATIONS, ...o.fs };
  const windows = (o.plateforme ?? process.platform) === 'win32';
  const dossier = dirname(chemin);
  const cree = await fs.mkdir(dossier, { recursive: true });
  // Revue 1 de PR-04b-1, item 5 : un dossier créé n'est durable que si son parent l'est aussi.
  if (typeof cree === 'string' && !windows) for (const d of parentsAForcer(dossier, cree)) await forcerDossier(fs, d);
  const provisoire = join(dossier, `.${basename(chemin)}.${process.pid}.${randomBytes(6).toString('hex')}`);
  try {
    await puisFermer(await fs.open(provisoire, 'wx'), basename(provisoire), async (f) => {
      await f.writeFile(octets);
      await f.sync();
    });
    await fs.rename(provisoire, chemin);
  } catch (e) {
    try {
      await fs.rm(provisoire, { force: true });
    } catch (r) {
      throw new AggregateError([e, r], `écriture de ${basename(chemin)} en échec, et le provisoire ${basename(provisoire)} n’a pas pu être supprimé`);
    }
    throw e;
  }
  if (windows) return;
  try {
    await forcerDossier(fs, dossier);
  } catch (e) {
    throw new RemplaceNonForce(basename(chemin), e);
  }
}

/** Écrit le témoin de `source` (`appliquer` l'appelle avant le COMMIT, `03` § 4.1, étape 8, PR-07-2). */
export async function ecrireTemoin(source: string, temoin: { numero: number; empreinte: string; envoiId: string }, o: OptionsDonnees = {}): Promise<void> {
  const valeur = { empreinte: temoin.empreinte, envoiId: temoin.envoiId, numero: temoin.numero, source, v: 1 };
  if (!SCHEMA_TEMOIN.safeParse(valeur).success) throw new TypeError('ecrireTemoin : un témoin hors de son schéma ne s’écrit pas');
  await ecrireAtomique(cheminsPublication(source, o.env).temoin, Buffer.from(`${canonique(valeur)}\n`, 'utf8'), o);
}

/**
 * Écrit la copie de `source` au numéro `numero`, datée de `publieLe` (en `v: 2` seulement, PR07-D83) ;
 * rend son empreinte, celle de l'export des lignes.
 */
export async function ecrireCopie(source: string, numero: number, lignes: Lignes, publieLe: string, o: OptionsDonnees = {}): Promise<{ empreinte: string }> {
  const exp = ecrireExport(lignes);
  const entete = { empreinte: exp.empreinte, numero, publieLe, source, v: 2 };
  if (!EN_TETE_V2.safeParse(entete).success) throw new TypeError('ecrireCopie : un en-tête hors de son schéma ne s’écrit pas');
  const contenu = Buffer.concat([PREFIXE_COPIE, Buffer.from(`${canonique(entete)}\n`, 'utf8'), exp.octets]);
  // Revue 1 de PR-04b-1, item 6 : la relecture de l'export réel (1,68 Mo) coûte de l'ordre de 100 ms, mesurée le 16/11.
  const borne = o.borne ?? ENVOI_DECOMPRESSE_MAX;
  if (contenu.length > borne) throw new TypeError(`ecrireCopie : la copie ferait ${contenu.length} octets décompressés, au-delà de la borne de relecture (${borne})`);
  const relu = lireOctetsExport(exp.octets);
  if (relu.lignes === undefined) throw new TypeError(`ecrireCopie : la copie ne se relirait pas : ${(relu.lieux as string[]).slice(0, 3).join(' ; ')}`);
  await ecrireAtomique(cheminsPublication(source, o.env).copie, compresser(contenu), o);
  return { empreinte: exp.empreinte };
}
