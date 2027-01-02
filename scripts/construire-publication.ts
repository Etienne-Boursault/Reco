#!/usr/bin/env node
/**
 * Le constructeur des publications de la V2 (PR-03c, `05` § 4 ; plan
 * `pr-03-constructeur.md` § 6.7 ; `annexes/constructeur.md` § 7). Ce n'est
 * pas la publication de la V1 par Git (`tools/publication.py`) : il ne publie
 * rien, n'envoie rien, n'écrit ni dans le corpus ni dans les données de
 * travail. Il calcule ce que venus enverra au site, et l'écrit dans
 * `--sortie`, un dossier absent ou vide :
 * - `export.gz`, l'export complet de l'arrivée (`<numero>.export.gz` sur venus,
 *   PR03-D15) ;
 * - pour un lot, `lot.json` (le corps canonique, sans l'approbation) et
 *   `lot.lotSha256` (le `lotSha256` du corps, 64 hex et un saut de ligne, M11) ;
 *   pour un renvoi complet, `complet.json` et `complet.lotSha256` ;
 * - `rapport.json`, en dernier : comptes, tailles, limites, signalements,
 *   options, durées. Le seul fichier qui porte une durée.
 * `--verifier-seulement` (PR03-D14, pour la copie de sauvegarde) n'écrit rien.
 * Les options et leurs modes : `construire-publication-options.ts`.
 *
 * Codes de sortie : 0 fait ; 1 bloquant (règle, fichier illisible, plafond,
 * écart à l'attendu, écriture qui échoue) ; 2 erreur d'usage ou de
 * configuration (`--arbitrages`, `RECO_ARBITRAGES`) ; 3 vecteurs en écart au
 * démarrage (PR03-D6). Une exception inattendue remonte avec sa pile, et Node
 * sort en 1 : jamais un code 0 sur une exception (F4).
 *
 * Choix qui peuvent surprendre (PR-03c, 16/11 ; `annexes/constructeur.md` § 7.7) :
 * - PR03-D40 : sur un bloquant, rien n'est écrit, pas même `rapport.json` : le
 *   rapport est affiché (`--json` le donne en JSON), les bloquants de toutes les
 *   étapes triés ensemble (`trierBloquants`). Un rapport présent dit que tous
 *   les fichiers qu'il nomme sont écrits ;
 * - PR03-D39 : `--registre` recoupe les œuvres absentes du départ (`lot.ts`) ;
 *   PR03-D41 : les mesures de l'annexe (§ 7.6) sont prises sur une copie du
 *   corpus sans gels, l'ordre des types de la fiche remis sur la carte ;
 * - seule une `ErreurDecisionsLot5` devient une erreur de configuration
 *   (code 2) ; toute autre exception d'`arbitragesDe` (la règle commune, qui appelle `decisionsDuLot5`) remonte (F4) ;
 * - chaque fichier est d'abord écrit en provisoire, puis renommé ; une
 *   écriture qui échoue efface les provisoires, et le message nomme les
 *   fichiers finals déjà renommés ;
 * - `export.gz` n'est pas un envoi : ses tailles sont rapportées, avec
 *   `refaireLaMesure`, et ne bloquent jamais (M10) ;
 * - `--amorcage` tire l'état « tout le corpus est public » du corpus lu
 *   (`etatAmorcageDuCorpus`, la règle que reprend le rendu en local,
 *   PR04-D56) : il ne sert qu'à la première publication (PR03-D9).
 *
 * PR-07v-3b (19/11 ; plan PR-07v § 4.3.3) : PR07v-D41, `Dependances.rapporter`
 * reçoit le rapport en objet, bloquants compris, sur un succès comme sur un
 * refus, **au lieu** de la console : le publieur (`preparer`) le lit sans
 * artifice ; PR07v-D56, l'écriture des fichiers (`ecrireSortie`, provisoires,
 * renommages, provisoires effacés sur un échec) est exportée, pour que
 * `preparer` écrive un retour par elle, et son refus (`Refus`) avec elle.
 *
 * PR-SAUVEGARDE (S1, 25/11 ; plan `pr-sauvegarde.md` § 2) : `--verifier-seulement` donne aussi son rapport à
 * `rapporter`, sur un succès (`bloquants` vides) comme sur un refus, au lieu de la console : `verifier-copie.ts`
 * juge ainsi une copie sans lire un texte affiché.
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { canonique } from '../src/lib/catalog/canonique.ts';
import { construireCatalogue } from '../src/lib/catalog/catalogue.ts';
import { lotSha256 } from '../src/lib/catalog/evenements.ts';
import { ecrireExport, lireExport } from '../src/lib/catalog/exportComplet.ts';
import type { ExportLu } from '../src/lib/catalog/exportComplet.ts';
import type { Corpus } from '../src/lib/catalog/invariants.ts';
import { calculerComplet, calculerLot, controlerTaille } from '../src/lib/catalog/lot.ts';
import type { CorpsComplet, CorpsLot } from '../src/lib/catalog/lot.ts';
import { doitRefaireLaMesure, ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX, limitesAppliquees } from '../src/lib/catalog/plafonds.ts';
import { etatAmorcageDuCorpus } from '../src/lib/catalog/publication.ts';
import type { EtatPublication } from '../src/lib/catalog/publication.ts';
import { trierBloquants } from '../src/lib/catalog/reglesPublication.ts';
import type { Bloquant, Lignes } from '../src/lib/catalog/reglesPublication.ts';
import { lireEtat, lireRegistre, problemesDuCorps } from '../src/lib/catalog/schemaEnvoi.ts';
import type { Registre } from '../src/lib/catalog/schemaEnvoi.ts';
import { rejouerVecteurs } from '../src/lib/catalog/vecteurs.ts';
import { arbitragesDe, decisionsDuLot5, ErreurDecisionsLot5 } from '../src/lib/catalog/vuePages.ts';
import { cheminReel, ErreurUsage, lireOptions, USAGE } from './construire-publication-options.ts';
import type { Options } from './construire-publication-options.ts';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface Dependances {
  rejouer?: () => string[];
  renommer?: (de: string, vers: string) => void;
  ecrireFichier?: (chemin: string, contenu: Buffer | string) => void;
  env?: Readonly<Record<string, string | undefined>>;
  /** D41 : le rapport rendu en objet (bloquants compris), au lieu d'être affiché. */
  rapporter?: (rapport: Record<string, unknown>) => void;
}

/** Un fichier d'entrée illisible, ou une écriture qui échoue : la raison, pour un code 1. */
export class Refus extends Error {}
/** Une configuration illisible (le dossier des décisions du lot 5, § 16 m8) : code 2, sans l'usage. */
class ErreurConfiguration extends Error {}

function lire(option: string, chemin: string): string {
  try {
    return readFileSync(chemin, 'utf8');
  } catch (e) {
    throw new Refus(`${option} ${chemin} : illisible, ${(e as Error).message}`);
  }
}

function lireExportDe(option: string, chemin: string): ExportLu {
  let octets: Buffer;
  try {
    octets = readFileSync(chemin);
  } catch (e) {
    throw new Refus(`${option} ${chemin} : illisible, ${(e as Error).message}`);
  }
  return lireExport(octets);
}

function lireEtatDe(chemin: string): EtatPublication {
  const lu = lireEtat(lire('--etat', chemin));
  if (lu.etat === undefined) throw new Refus(`--etat ${chemin} : hors schéma, ${lu.problemes.join(' ; ')} (jamais un état vide par défaut, PR03-D9)`);
  return lu.etat;
}

const afficherBloquant = (b: Bloquant): string => `  ✗ ${[b.regle, b.table, b.cle, b.champ].filter((x) => x !== undefined).join(' ')} — ${b.message}`;

/** Écrit chaque fichier en provisoire, puis le renomme ; rend les noms écrits, ou lève avec ceux déjà renommés (D56). */
export function ecrireSortie(sortie: string, fichiers: [string, Buffer | string][], dep: Dependances): string[] {
  const renommer = dep.renommer ?? renameSync;
  const ecrireFichier = dep.ecrireFichier ?? writeFileSync;
  const provisoire = (nom: string): string => join(sortie, `.${nom}.provisoire`);
  const ecrits: string[] = [];
  try {
    mkdirSync(sortie, { recursive: true });
    for (const [nom, contenu] of fichiers) ecrireFichier(provisoire(nom), contenu);
    for (const [nom] of fichiers) {
      renommer(provisoire(nom), join(sortie, nom));
      ecrits.push(nom);
    }
  } catch (e) {
    for (const [nom] of fichiers) rmSync(provisoire(nom), { force: true });
    const deja = ecrits.length > 0 ? `déjà écrits : ${ecrits.join(', ')}` : 'aucun fichier final écrit';
    throw new Refus(`écriture dans ${sortie} impossible (${(e as Error).message}) ; provisoires effacés ; ${deja}`);
  }
  return ecrits;
}

/** Le constructeur ; rend le code de sortie. */
export function principal(args: readonly string[], dep: Dependances = {}): number {
  const debut = performance.now();
  const durees: Record<string, number> = {};
  let top = debut;
  const chrono = (etape: string): void => {
    const t = performance.now();
    durees[etape] = Math.round(t - top);
    top = t;
  };
  try {
    const ecarts = (dep.rejouer ?? rejouerVecteurs)();
    chrono('rejeu');
    if (ecarts.length > 0) {
      console.error(`${ecarts.length} écart(s) dans les vecteurs, sous Node ${process.version} : rien n'est calculé ni écrit`);
      for (const e of ecarts) console.error(`  ${e}`);
      return 3;
    }
    const env = dep.env ?? process.env;
    const o = lireOptions(args, env, RACINE);
    let arbitrages: ReturnType<typeof arbitragesDe>;
    try {
      arbitrages = arbitragesDe(o.arbitrages, env); // R-3 de 07v-5b : la règle est celle de la vue de l'import
    } catch (e) {
      if (!(e instanceof ErreurDecisionsLot5)) throw e;
      throw new ErreurConfiguration(e.message);
    }
    return construire(o, arbitrages.decisionsLiens, arbitrages.variablePosee, dep, chrono, durees, debut);
  } catch (e) {
    if (!(e instanceof ErreurUsage || e instanceof ErreurConfiguration || e instanceof Refus)) throw e;
    console.error(e.message);
    if (e instanceof ErreurUsage) console.error(USAGE);
    return e instanceof Refus ? 1 : 2;
  }
}

function construire(
  o: Options, decisionsLiens: ReturnType<typeof decisionsDuLot5>, variablePosee: boolean, dep: Dependances,
  chrono: (e: string) => void, durees: Record<string, number>, debut: number,
): number {
  // `--amorcage` : l'état se tire du corpus que lit le catalogue, une fois les chemins vérifiés (PR03-D21).
  let etat: EtatPublication | undefined = o.amorcage ? undefined : lireEtatDe(o.etat as string);
  const amorcer = (corpus: Corpus): EtatPublication => (etat = etatAmorcageDuCorpus(corpus));
  const evenements: unknown = o.evenements === undefined ? [] : lireJson('--evenements', o.evenements);
  let registre: Registre | undefined;
  if (o.registre !== undefined) {
    const lu = lireRegistre(lire('--registre', o.registre), o.source);
    if (lu.registre === undefined) throw new Refus(`--registre ${o.registre} : ${lu.problemes.join(' ; ')}`);
    registre = lu.registre;
  }
  chrono('entrees');
  const r = construireCatalogue(o.contenu, etat ?? amorcer, {
    source: o.source, vignettes: o.vignettes, reference: o.reference, creatorFlags: o.creatorFlags, decisionsLiens, variablePosee,
    avecDepart: o.mode === 'lot' || o.mode === 'migration',
  });
  chrono('catalogue');
  const bloquants = [...r.bloquants];
  const rapport: Record<string, unknown> = { v: 1, mode: o.mode, source: o.source, node: process.version, comptes: r.comptes, corrections: r.corrections };

  let depart: ExportLu | undefined;
  if (o.depuis !== undefined || o.export !== undefined) {
    depart = lireExportDe(o.depuis === undefined ? '--export' : '--depuis', (o.depuis ?? o.export) as string);
    for (const p of depart.problemes) bloquants.push({ regle: 'export', message: `${o.depuis ?? o.export} : ${p} (l’export est faux, un envoi calculé dessus le serait aussi)` });
    if (o.empreinteDepart !== undefined && depart.empreinte !== undefined && depart.empreinte !== o.empreinteDepart) {
      bloquants.push({ regle: 'empreinte-depart', message: `l’export de départ a l’empreinte ${depart.empreinte}, et non ${o.empreinteDepart} : ce n’est pas la publication attendue` });
    }
    chrono('depart');
  }

  if (o.mode === 'verifier') return verifier(o, r.lignes, depart, bloquants, rapport, dep);

  let corps: CorpsLot | CorpsComplet | undefined;
  if (bloquants.length === 0) {
    const commun = { arrivee: r.lignes, etat: etat as EtatPublication, source: o.source, retraitsMassifs: o.retraitsMassifs };
    const base = { numero: o.numero as number, empreinte: depart?.empreinte as string };
    const calcul = o.mode === 'lot'
      ? calculerLot({ ...commun, depart: depart?.lignes as Lignes, evenements, base, registre })
      : o.mode === 'migration' ? calculerComplet({ ...commun, motif: 'migration', depart: depart?.lignes as Lignes, base }) : calculerComplet({ ...commun, motif: 'premiere' });
    bloquants.push(...calcul.bloquants);
    corps = calcul.corps;
    chrono('calcul');
  }
  const limites = limitesAppliquees(o.mesure);
  let envoi: ReturnType<typeof controlerTaille> | undefined;
  if (corps !== undefined) {
    for (const m of problemesDuCorps(JSON.parse(canonique(corps)))) bloquants.push({ regle: 'ENVOI', message: m });
    envoi = controlerTaille(corps, limites, { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX });
    bloquants.push(...envoi.bloquants);
  }
  rapport.signalements = r.signalements;
  if (bloquants.length > 0) return refuser(o, bloquants, rapport, dep);

  const ex = ecrireExport(r.lignes);
  chrono('export');
  const c = corps as CorpsLot | CorpsComplet;
  const e = envoi as NonNullable<typeof envoi>;
  const nom = c.type === 'lot' ? 'lot' : 'complet';
  Object.assign(rapport, {
    base: c.base, apres: c.apres, ...(c.type === 'lot' ? { resume: c.resume, evenements: c.evenements.length } : { motif: c.motif }),
    tailles: { export: ex.tailles, envoi: { brut: e.octets.length, compresse: e.compresse.length } }, ...(o.mesure === undefined ? {} : { mesure: o.mesure }),
    limites, refaireLaMesure: doitRefaireLaMesure(o.mesure, { compresse: ex.tailles.compresse, decompresse: ex.tailles.brut }),
    options: {
      amorcage: o.amorcage, evenements: o.evenements !== undefined, registre: o.registre !== undefined, retraitsMassifs: [...o.retraitsMassifs].sort(),
      ...(o.empreinteDepart === undefined ? {} : { empreinteDepart: o.empreinteDepart }), ...(o.arbitrages === undefined ? {} : { arbitrages: o.arbitrages }),
    },
    bloquants: [], ecrits: ['export.gz', `${nom}.json`, `${nom}.lotSha256`, 'rapport.json'],
  });
  const fichiers: [string, Buffer | string][] = [['export.gz', ex.compresse], [`${nom}.json`, e.octets], [`${nom}.lotSha256`, `${lotSha256(c)}\n`]];
  rapport.durees = { ...durees, total: Math.round(performance.now() - debut) };
  fichiers.push(['rapport.json', `${JSON.stringify(rapport, null, 2)}\n`]);
  ecrireSortie(o.sortie as string, fichiers, dep);
  if (dep.rapporter !== undefined) dep.rapporter(rapport);
  else if (o.json) console.log(JSON.stringify(rapport, null, 2));
  else {
    console.log(`${o.source} : publication ${c.base.numero} → ${c.apres.numero}, empreinte ${c.apres.empreinte}`);
    console.log(`export : ${ex.tailles.brut} octets, ${ex.tailles.compresse} compressés ; ${nom} : ${e.octets.length} octets, ${e.compresse.length} compressés`);
    if (rapport.refaireLaMesure === true) console.log('l’export dépasse deux fois --mesure : refaire la mesure (03 § 3.4)');
    console.log(`écrits dans ${o.sortie} : ${(rapport.ecrits as string[]).join(', ')}`);
  }
  return 0;
}

function lireJson(option: string, chemin: string): unknown {
  const texte = lire(option, chemin);
  try {
    return JSON.parse(texte);
  } catch (e) {
    throw new Refus(`${option} ${chemin} : JSON illisible, ${(e as Error).message}`);
  }
}

function refuser(o: Options, tous: Bloquant[], rapport: Record<string, unknown>, dep: Dependances = {}): number {
  const bloquants = trierBloquants(tous);
  if (dep.rapporter !== undefined) dep.rapporter({ ...rapport, bloquants });
  else if (o.json) console.log(JSON.stringify({ ...rapport, bloquants }, null, 2));
  else {
    console.error(`${bloquants.length} bloquant(s) : rien n'est écrit`);
    for (const b of bloquants) console.error(afficherBloquant(b));
  }
  return 1;
}

/** PR03-D14 : reconstruire, relire l'export, comparer à l'attendu ; rien n'est écrit, nulle part. */
function verifier(o: Options, lignes: Lignes, depart: ExportLu | undefined, bloquants: Bloquant[], rapport: Record<string, unknown>, dep: Dependances): number {
  const catalogue = ecrireExport(lignes).empreinte;
  const comparee = depart?.empreinte ?? (o.export === undefined ? catalogue : undefined);
  if (o.attendu !== undefined && comparee !== undefined && comparee !== o.attendu) {
    bloquants.push({ regle: 'attendu', message: `l’empreinte ${o.export === undefined ? 'du catalogue' : 'de l’export'} est ${comparee}, et non ${o.attendu}` });
  }
  if (bloquants.length > 0) return refuser(o, bloquants, rapport, dep);
  Object.assign(rapport, { empreinteCatalogue: catalogue, ...(depart === undefined ? {} : { empreinteExport: depart.empreinte }) });
  if (dep.rapporter !== undefined) dep.rapporter({ ...rapport, bloquants: [] });
  else if (o.json) console.log(JSON.stringify(rapport, null, 2));
  else {
    console.log(`catalogue reconstruit : empreinte ${catalogue}`);
    if (depart !== undefined) console.log(`export relu : SHA-256 ${depart.empreinte}`);
    console.log(o.attendu === undefined ? 'aucune empreinte attendue donnée' : `égale à l’attendue ${o.attendu}`);
  }
  return 0;
}

// Lancé directement : les deux côtés par leur chemin réel, comme `rejouer-vecteurs.ts` (F9).
const lanceDirectement = process.argv[1] !== undefined && cheminReel(process.argv[1]) === cheminReel(fileURLToPath(import.meta.url));
if (lanceDirectement) process.exitCode = principal(process.argv.slice(2));
