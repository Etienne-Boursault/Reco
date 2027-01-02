/**
 * Les options de `scripts/construire-publication.ts` et leurs erreurs d'usage
 * (code 2), lues avant tout calcul (PR-03c ; plan `pr-03-constructeur.md`
 * § 6.7). Quatre modes, exclusifs :
 * - un lot : `--depuis <export.gz> --numero <n> --etat <fichier>`, avec
 *   `[--evenements <fichier>] [--registre <fichier>] [--empreinte-depart <hex>]
 *   [--retraits-massifs <table>]…` ;
 * - `--complet premiere --amorcage` : la première publication (PR03-D9, D27) ;
 * - `--complet migration --depuis <export.gz> --numero <n> --etat <fichier>`,
 *   avec `[--empreinte-depart <hex>] [--retraits-massifs <table>]…` ;
 * - `--verifier-seulement --etat <fichier> [--export <export.gz>]
 *   [--attendu <hex>]` (PR03-D14), qui n'écrit rien.
 * Les trois premiers exigent `--sortie <dossier absent ou vide>` (PR03-D31)
 * et admettent `--mesure <c>,<d>` (PR03-D13).
 *
 * Choix qui peuvent surprendre (décisions du plan, 15/11, et de PR-03c, 16/11) :
 * - une option donnée deux fois, ou une option qu'un mode n'emploie pas, est
 *   une erreur d'usage, jamais ignorée (F4) ; `--retraits-massifs` seul se
 *   répète, une fois par table ;
 * - PR03-D35 : les chemins se résolvent au moment de l'appel, depuis le
 *   dossier courant ; les défauts de `--vignettes`, `--reference` et
 *   `--creator-flags` se tirent de l'emplacement du script (§ 16, m8). « `--sortie` dans
 *   `--contenu` » se compare sur les chemins réels (liens résolus, et le plus
 *   proche parent existant de `--sortie`), sans la casse sous Windows ;
 * - PR03-D28 : `--arbitrages` et `RECO_ARBITRAGES` ensemble sont refusés, pour
 *   qu'aucun ne masque l'autre ;
 * - `--numero` est le numéro de la publication en ligne (la base) : un entier
 *   ≥ 0 dont le suivant reste sous 2⁵³ − 1 (M11).
 */
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cheminsParDefaut } from '../src/lib/catalog/catalogue.ts';
import { TABLES } from '../src/lib/catalog/empreinte.ts';
import type { Table } from '../src/lib/catalog/empreinte.ts';
import { FORMATS } from '../src/lib/catalog/formes.ts';
import { lireMesure } from '../src/lib/catalog/plafonds.ts';
import type { Tailles } from '../src/lib/catalog/plafonds.ts';
import { VARIABLE_ARBITRAGES } from '../src/lib/catalog/vuePages.ts';

export class ErreurUsage extends Error {}

export type Mode = 'lot' | 'premiere' | 'migration' | 'verifier';
export interface Options {
  mode: Mode;
  contenu: string;
  source: string;
  vignettes: string;
  reference: string;
  creatorFlags: string;
  arbitrages?: string;
  json: boolean;
  sortie?: string;
  depuis?: string;
  numero?: number;
  etat?: string;
  amorcage: boolean;
  evenements?: string;
  registre?: string;
  empreinteDepart?: string;
  retraitsMassifs: Table[];
  mesure?: Tailles;
  export?: string;
  attendu?: string;
}

export const USAGE = `Usage :
  node scripts/construire-publication.ts --contenu <dossier> --source <id> [--vignettes <dossier>]
       [--arbitrages <dossier>] [--reference <fichier>] [--creator-flags <fichier>] [--json]
       ( --sortie <dossier vide> ( --depuis <export.gz> --numero <n> --etat <fichier> [--evenements <fichier>]
                                     [--registre <fichier>] [--empreinte-depart <hex>] [--retraits-massifs <table>]…
                                 | --complet premiere --amorcage
                                 | --complet migration --depuis <export.gz> --numero <n> --etat <fichier>
                                     [--empreinte-depart <hex>] [--retraits-massifs <table>]… ) [--mesure <c>,<d>]
       | --verifier-seulement --etat <fichier> [--export <export.gz>] [--attendu <hex>] )
Codes : 0 fait ; 1 bloquant ; 2 erreur d'usage ou de configuration ; 3 vecteurs en écart au démarrage.`;

const AVEC_VALEUR = ['--contenu', '--source', '--vignettes', '--arbitrages', '--reference', '--creator-flags', '--sortie', '--depuis', '--numero', '--etat', '--evenements', '--registre', '--empreinte-depart', '--retraits-massifs', '--mesure', '--export', '--attendu', '--complet'];
const DRAPEAUX = ['--json', '--amorcage', '--verifier-seulement'];
const COMMUNES = ['--contenu', '--source', '--vignettes', '--arbitrages', '--reference', '--creator-flags', '--json'];
/** Les options que chaque mode exige, puis celles qu'il admet en plus (les autres sont refusées). */
const MODES: Record<Mode, { exigees: string[]; admises: string[] }> = {
  lot: { exigees: ['--sortie', '--depuis', '--numero', '--etat'], admises: ['--evenements', '--registre', '--empreinte-depart', '--retraits-massifs', '--mesure'] },
  premiere: { exigees: ['--sortie', '--complet', '--amorcage'], admises: ['--mesure'] },
  migration: { exigees: ['--sortie', '--complet', '--depuis', '--numero', '--etat'], admises: ['--empreinte-depart', '--retraits-massifs', '--mesure'] },
  verifier: { exigees: ['--verifier-seulement', '--etat'], admises: ['--export', '--attendu'] },
};
const HEX64 = /^[0-9a-f]{64}$/;
const NUMERO = /^(0|[1-9][0-9]*)$/;

/** Le chemin réel d'un chemin peut-être absent : celui de son plus proche parent existant, suivi du reste. */
export function cheminReel(chemin: string): string {
  try {
    return realpathSync.native(chemin);
  } catch {
    const parent = dirname(chemin);
    return parent === chemin ? chemin : join(cheminReel(parent), basename(chemin));
  }
}

/**
 * `dedans` est-il `dossier` ou sous lui, chemins réels comparés ? Sous Windows,
 * `path.relative` compare sans la casse, comme le système de fichiers.
 */
export function estSous(dedans: string, dossier: string): boolean {
  const r = relative(cheminReel(dossier), cheminReel(dedans));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

/** Le plus proche parent existant d'un chemin, un lien cassé compris (E-1, PR-07b-R2, 23/11) ; aucun, sur un lecteur absent. */
function parentExistant(chemin: string): string | undefined {
  try {
    lstatSync(chemin);
    return chemin;
  } catch {
    return dirname(chemin) === chemin ? undefined : parentExistant(dirname(chemin));
  }
}

/** PR03-D31 : `--sortie` absent ou vide ; sinon l'usage nomme ce qu'il contient (§ 16, m9). ENOTDIR vaut ENOENT (portabilité Linux, 2026-11-23). */
function sortieLibre(sortie: string): void {
  let dossier: boolean;
  try {
    dossier = statSync(sortie).isDirectory();
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new ErreurUsage(`--sortie ${sortie} : illisible (${(e as Error).message})`);
    // Sous Windows, un chemin sous un fichier répond ENOENT, sous Linux ENOTDIR : le plus proche parent
    // existant doit être un dossier, pour un code 2 partout (revue 1 de PR-03c, F7).
    const parent = parentExistant(sortie);
    if (parent === undefined) throw new ErreurUsage(`--sortie ${sortie} : aucun de ses dossiers parents n'existe`);
    let parentDossier: boolean;
    try {
      parentDossier = statSync(parent).isDirectory();
    } catch {
      // E-1 (PR-07b-R2, 23/11) : `mkdir` échouerait après tout le calcul, avec un code 1.
      throw new ErreurUsage(`--sortie ${sortie} : ${parent} est un lien cassé ou illisible : en donner un autre`);
    }
    if (!parentDossier) throw new ErreurUsage(`--sortie ${sortie} : ${parent} est un fichier, pas un dossier : en donner un autre`);
    return;
  }
  if (!dossier) throw new ErreurUsage(`--sortie ${sortie} est un fichier, pas un dossier : en donner un autre`);
  const noms = readdirSync(sortie).sort();
  if (noms.length === 0) return;
  const liste = noms.length > 10 ? `${noms.slice(0, 10).join(', ')}… (${noms.length} en tout)` : noms.join(', ');
  throw new ErreurUsage(`--sortie ${sortie} n’est pas vide (${liste}) : le vider, ou en donner un autre ; rien n’a été écrit`);
}

/** Les options lues ; lève `ErreurUsage` sur une erreur d'usage. */
export function lireOptions(args: readonly string[], env: Readonly<Record<string, string | undefined>>, racine: string): Options {
  const vues = new Map<string, string[]>();
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (DRAPEAUX.includes(a)) vues.set(a, [...(vues.get(a) ?? []), '']);
    else if (AVEC_VALEUR.includes(a)) {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) throw new ErreurUsage(`${a} attend une valeur`);
      vues.set(a, [...(vues.get(a) ?? []), v]);
      i += 1;
    } else throw new ErreurUsage(`option inconnue : ${a}`);
  }
  for (const [a, vs] of vues) if (vs.length > 1 && a !== '--retraits-massifs') throw new ErreurUsage(`${a} est donnée ${vs.length} fois`);
  const un = (a: string): string | undefined => vues.get(a)?.[0];

  const complet = un('--complet');
  if (complet === 'retour' || complet === 'remise') throw new ErreurUsage(`--complet ${complet} part d'un export, et non du corpus : il est construit par le publieur, preparer ou renvoyer (PR03-D27, PR07v-D15)`);
  if (complet !== undefined && complet !== 'premiere' && complet !== 'migration') throw new ErreurUsage(`--complet ${complet} : premiere ou migration`);
  const mode: Mode = vues.has('--verifier-seulement') ? 'verifier' : (complet as Mode | undefined) ?? 'lot';
  const { exigees, admises } = MODES[mode];
  for (const a of exigees) if (!vues.has(a)) throw new ErreurUsage(`${a} est exigée ${mode === 'lot' ? 'pour un lot' : `avec ${mode === 'verifier' ? '--verifier-seulement' : `--complet ${mode}`}`}`);
  for (const a of vues.keys()) {
    if (![...COMMUNES, ...exigees, ...admises].includes(a)) {
      const ou = a === '--amorcage' ? ' (seulement avec --complet premiere, PR03-D9)' : '';
      throw new ErreurUsage(`${a} ne s'emploie pas ${mode === 'lot' ? 'pour un lot' : `avec ${mode === 'verifier' ? '--verifier-seulement' : `--complet ${mode}`}`}${ou}`);
    }
  }
  for (const a of ['--contenu', '--source']) if (!vues.has(a)) throw new ErreurUsage(`${a} est exigée`);
  const source = un('--source') as string;
  if (!FORMATS.source.test(source)) throw new ErreurUsage(`--source ${source} : hors du format d'une source`);
  const arbitrages = un('--arbitrages');
  if (arbitrages !== undefined && (env[VARIABLE_ARBITRAGES] ?? '') !== '') throw new ErreurUsage(`--arbitrages et ${VARIABLE_ARBITRAGES} sont posées ensemble : n'en garder qu'une (PR03-D28)`);

  const o: Options = {
    mode, source, json: vues.has('--json'), amorcage: vues.has('--amorcage'),
    contenu: resolve(un('--contenu') as string),
    vignettes: resolve(un('--vignettes') ?? cheminsParDefaut(racine).vignettes),
    reference: resolve(un('--reference') ?? cheminsParDefaut(racine).reference),
    creatorFlags: resolve(un('--creator-flags') ?? cheminsParDefaut(racine).creatorFlags),
    retraitsMassifs: [],
  };
  if (arbitrages !== undefined) o.arbitrages = resolve(arbitrages);
  for (const [a, cle] of [['--depuis', 'depuis'], ['--etat', 'etat'], ['--evenements', 'evenements'], ['--registre', 'registre'], ['--export', 'export']] as const) {
    const v = un(a);
    if (v !== undefined) o[cle] = resolve(v);
  }
  for (const [a, cle] of [['--empreinte-depart', 'empreinteDepart'], ['--attendu', 'attendu']] as const) {
    const v = un(a);
    if (v !== undefined && !HEX64.test(v)) throw new ErreurUsage(`${a} ${v} : 64 caractères hexadécimaux en minuscules`);
    if (v !== undefined) o[cle] = v;
  }
  const numero = un('--numero');
  if (numero !== undefined) {
    if (!NUMERO.test(numero) || !Number.isSafeInteger(Number(numero) + 1)) throw new ErreurUsage(`--numero ${numero} : un entier ≥ 0 dont le suivant reste sous 2⁵³ − 1`);
    o.numero = Number(numero);
  }
  for (const t of vues.get('--retraits-massifs') ?? []) {
    if (!(TABLES as readonly string[]).includes(t)) throw new ErreurUsage(`--retraits-massifs ${t} : l'une des tables ${TABLES.join(', ')}`);
    if (o.retraitsMassifs.includes(t as Table)) throw new ErreurUsage(`--retraits-massifs ${t} est donnée deux fois`);
    o.retraitsMassifs.push(t as Table);
  }
  const mesure = un('--mesure');
  if (mesure !== undefined) {
    const lu = lireMesure(mesure);
    if (lu.mesure === undefined) throw new ErreurUsage(`--mesure ${mesure} : deux entiers positifs <compressé>,<décompressé> (PR03-D13)`);
    o.mesure = lu.mesure;
  }
  const sortie = un('--sortie');
  if (sortie !== undefined) {
    o.sortie = resolve(sortie);
    if (estSous(o.sortie, o.contenu)) throw new ErreurUsage(`--sortie ${o.sortie} est dans --contenu ${o.contenu} : rien ne s'écrit dans le corpus`);
    sortieLibre(o.sortie);
  }
  return o;
}
