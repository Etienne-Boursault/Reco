#!/usr/bin/env node
/**
 * La commande d'amorçage de la V2 (plan PR-IMPORT, § 4.1 ; tranche A6b, 24/11/2026) : les options, la
 * table AM (§ 4.1.1), puis les étapes 1 à 3 (§ 4.1.2) jusqu'au plan, et le rapport. Les lectures sont
 * celles de `amorcer-lecture.ts` (A6a) ; l'écriture (étapes 4 à 8, la reprise d'AM-6) est `Ecriture`.
 * Lancée directement, la commande a celle de `amorcer-ecriture.ts` (les étapes 4 à 8 ; l'étape 5, les contrôles
 * d'`amorcer-controles.ts`, IMP-C4 à C6 depuis A7b, puis IMP-C7 à C9 d'`amorcer-adresses.ts` depuis A7c, 24/11/2026) ;
 * `principal` sans `ecriture` est **à blanc** : il dit ce qu'il écrirait et n'écrit rien.
 *
 *     node scripts/amorcer.ts --depot-v1 <clone> --commit <40 hex> --source <id> --contenu <dossier> \
 *         --publication <dossier> --sortie-chaine <dossier> --vignettes <dossier> --arbitrages <dossier> \
 *         [--journaux <dossier>]
 *
 * Codes (la table AM fait foi, A6a bis) : 0 fait ou déjà fait ; 1 refus nommé ; 2 usage ou configuration.
 * Toute autre exception remonte avec sa pile, et Node sort en 1 : jamais un 0 sur une exception (F4).
 *
 * Choix qui peuvent surprendre :
 * - A6b : `--sortie-chaine`, absente de la liste du § 4.1, est exigée : AM-2 y lit
 *   `publication/evenements-identifiants.jsonl` (`cheminIdentifiants`), et c'est le dossier du verrou (PRIMP-D25) ;
 * - AM-1 se juge avant toute lecture (`rev-parse --is-shallow-repository`) : le clone superficiel sort en 2,
 *   jamais le 1 que rendrait le fils du registre (A6a bis) ;
 * - A6b : « même empreinte » d'AM-3, AM-4, AM-6 et AM-7 se juge sur ce qui la donne, avant toute
 *   construction : le commit, la source et le SHA-256 du fichier de décisions du lot 5 (`Cle`) ; l'empreinte
 *   de l'export, calculée à l'étape 5, n'est connue qu'après ;
 * - A6c-1 (24/11/2026) : le verrou de la chaîne (`Ecriture.verrou`) est pris avant AM-2, la première lecture que
 *   la chaîne peut changer, et avant toute écriture, l'effacement d'AM-7 compris ; il est rendu dans un `finally` ;
 * - AM-5 se juge avant l'effacement d'AM-7 : un refus laisse `.amorcage/` tel quel. Une entrée de
 *   l'amorçage sans `PRET` ni `AMORCAGE.json` (un cas que la table ne nomme pas) est une destination non vide ;
 * - AM-8 et AM-9 jugent `--publication` et `--vignettes` contre le commit lu (étape 1), avant les fils Python ;
 * - PRIMP-D6 : l'état des liens tiré des journaux entre dans le plan ; la normalisation est faite une fois,
 *   pour `etatDesLiens` et pour `planAmorcage` (A4 bis) ;
 * - PRIMP-D25 (24/11/2026) : avant toute lecture, `--sortie-chaine` doit être, chemins résolus, le `tools/output` du
 *   dépôt qui lance la commande, où `acquire_pipeline_lock` prend le verrou (`SORTIE_DU_VERROU`) : sinon la commande
 *   tiendrait un verrou que la chaîne visée ne regarde pas. Code 2 ;
 * - A6c-2a (F2, F17) : `rejouerAvantEtape7` rejoue AM-2, AM-5, AM-8 et AM-9 par les fonctions mêmes de la table ;
 * - A6c-2b (24/11/2026) : AM-6 refait les étapes 1 à 3 en mémoire (`calculer`) avant la reprise ; la `Cle` de `PRET` est
 *   celle que `ligneDuContenu` vient de comparer. La relecture du manifeste (AM-3) ignore `.amorcage/` : un arrêt entre
 *   l'écriture d'`AMORCAGE.json` et son effacement le laisse, et l'amorçage est fait (§ 4.1.2 : le commit est `AMORCAGE.json`).
 * - T1-1 (tour 1 de la partie A, 24/11/2026) : en reprise (AM-6), `--vignettes` est jugée comme un sous-ensemble du commit, chaque
 *   fichier égal au SHA-256 près, les provisoires d'`ecrireAtomique` laissés par un processus tué ne comptant pas (`destinationsLibres`) ;
 * - T1-2 : `Cle.journaux` (SHA-256 de `adresses.jsonl`, `'absent'`, ou `null`) entre dans l'empreinte, car les journaux changent le plan ;
 * - T1-9 : l'effacement d'AM-7 n'est plus ici : `ligneDuContenu` ne fait que juger, l'écriture réelle efface sous le verrou ;
 * - T1-13 : les décisions du lot 5 lues pour `Cle.decisions` voyagent dans `Calcul.decisionsLiens`, qu'IMP-C7 n'a plus à relire ;
 * - A-6, A-7 (PR-MENAGE-IMPORT, 25/11/2026) : hors reprise, AM-9 et `autreAmorcage` disent de retirer ce qu'un amorçage arrêté a
 *   écrit sous --publication et --vignettes (table du § 3.1 du plan) ; un `PRET` tronqué se dit illisible, pas « d'une autre clé ».
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, type Dirent } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planAmorcage, type PlanAmorcage } from '../src/lib/catalog/amorcage.ts';
import { canonique } from '../src/lib/catalog/canonique.ts';
import { etatDesLiens } from '../src/lib/catalog/etatDesLiens.ts';
import { FORMATS } from '../src/lib/catalog/formes.ts';
import { COLLECTIONS, type Corpus } from '../src/lib/catalog/invariants.ts';
import { FICHIER_REDIRECTIONS } from '../src/lib/catalog/lireCorpus.ts';
import type { Registre } from '../src/lib/catalog/schemaEnvoi.ts';
import { arbitragesDe, ErreurDecisionsLot5, normaliserCommeLesPages } from '../src/lib/catalog/vuePages.ts';
import { chemins } from '../src/publieur/dossier.ts';
import { cheminIdentifiants } from '../src/publieur/retraits.ts';
import { cheminReel } from './construire-publication-options.ts';
import { A7C } from './amorcer-adresses.ts';
import { controlesEtape5 } from './amorcer-controles.ts';
import { ecritureReelle } from './amorcer-ecriture.ts';
import { type ComptesRegistre, git, lireCommit, lireJournaux, lireRegistreDuFils, RefusAmorcage, type CommitLu, type OptionsFils } from './amorcer-lecture.ts';

export const USAGE = `Usage :
  node scripts/amorcer.ts --depot-v1 <clone> --commit <40 hex> --source <id> --contenu <dossier>
       --publication <dossier> --sortie-chaine <dossier> --vignettes <dossier> --arbitrages <dossier> [--journaux <dossier>]
Codes : 0 fait ou déjà fait ; 1 refus nommé ; 2 usage ou configuration.`;
const EXIGEES = ['--depot-v1', '--commit', '--source', '--contenu', '--publication', '--sortie-chaine', '--vignettes', '--arbitrages'];
const OPTIONS = [...EXIGEES, '--journaux'];
export const AMORCAGE = 'AMORCAGE.json';
export const PROVISOIRE = '.amorcage';
/** Les entrées que l'étape 8 déplace dans `<contenu>` : seules admises à côté d'un `.amorcage/PRET` (AM-6). */
export const ENTREES = new Set<string>([...COLLECTIONS, FICHIER_REDIRECTIONS, 'registre-oeuvres.json']);
const RIEN = ' ; rien n’est écrit';
/** A-7 (PR-MENAGE-IMPORT, 25/11/2026) : AM-9 hors reprise ; ce qu'un amorçage arrêté a laissé sous --publication et --vignettes se retire. */
const ARRETE = `${RIEN} : si ces fichiers viennent d’un amorçage arrêté, les retirer, puis relancer la commande`;
/** N-4 : un écart « en moins » ne se retire pas ; c'est ce que l'amorçage arrêté a écrit qui se vide. */
const ARRETE_EN_MOINS = `${RIEN} : si ces vignettes viennent d’un amorçage arrêté, vider --vignettes de ce qu’il y a écrit, puis relancer la commande`;
/** T1-F4 : un écart « en moins » sous --vignettes avec d'autres écarts : les fichiers nommés se retirent, --vignettes se vide. */
const ARRETE_EN_MOINS_ET_FICHIERS = `${RIEN} : si ces fichiers et ces vignettes viennent d’un amorçage arrêté, retirer les fichiers nommés et vider --vignettes de ce qu’il y a écrit, puis relancer la commande`;
/** A-7 : un arrêt dans l'étape 8 a aussi écrit --publication et --vignettes (étape 7), que le lancement suivant refuserait (AM-9). */
const VIDER = 'avec ce qui est nommé et retirer ce que son étape 7 a écrit sous --publication et --vignettes, puis relancer la commande';
/** N2-5 : un `PRET` d'une autre clé ; `raison` nomme la partie qui diffère (commit, source, décisions, journaux), comme AM-3. */
const autreAmorcage = (raison: string): string => ` ; .amorcage/ est d’un autre amorçage (${raison}) : ${raison === DIFFERE_JOURNAUX
  ? 'relancer avec les mêmes --journaux qu’au premier lancement (sans l’option s’il n’y en avait pas), ou le vider'
  : 'le vider'} ${VIDER}`;
/** A-6 : un `PRET` tronqué n'a pas de clé à nommer ; le remède est celui d'une autre clé. */
const PRET_ILLISIBLE = ` ; .amorcage/PRET est illisible : vider .amorcage/ ${VIDER}`;
/** La suite d'un refus de la reprise (AM-6) : ce qui est déjà écrit reste. */
const SUITE_REPRISE = ' ; rien de plus n’est écrit : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)';
/** Le provisoire d'`ecrireAtomique` : `.<nom>.<pid>.<12 hex>`. */
const PROVISOIRE_ATOMIQUE = /^\.(.+)\.\d+\.[0-9a-f]{12}$/;
/** PRIMP-D25 : le dossier du verrou de la chaîne, `OUTPUT_DIR` de `tools/common.py`, que `review_lock` lit en dur. */
export const SORTIE_DU_VERROU = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'output');

export interface Options { depotV1: string; commit: string; source: string; contenu: string; publication: string; sortieChaine: string; vignettes: string; arbitrages: string; journaux?: string }
/** Ce qui donne l'empreinte, connu avant toute construction ; `AMORCAGE.json` et `PRET` le portent. */
/** `journaux` : le SHA-256 de `adresses.jsonl`, `'absent'` s'il manque, `null` sans `--journaux` (T1-2 : ils changent le plan). */
export interface Cle { commit: string; source: string; decisions: string; journaux: string | null }
/** Ce que l'étape 3 rend à l'écriture (A6c). */
export interface Calcul {
  cle: Cle;
  /** T1-13 : les décisions du lot 5 lues pour `Cle.decisions`, que `amorcer-adresses.ts` ne relit pas. */
  decisionsLiens: ReturnType<typeof arbitragesDe>['decisionsLiens'];
  lu: CommitLu;
  plan: PlanAmorcage;
  registre: { registre: Registre; octets: Buffer; comptes: ComptesRegistre };
  /** Chemin → texte des deux fichiers de `--publication` (PRIMP-D8). */
  publication: [string, string][];
  journaux?: { lignes: number; ignorees: number; sautees: 0 | 1 };
}
export interface Rendu { code: 0 | 1 | 2; texte: string }
/** L'écriture, livrée par A6c : les étapes 4 à 8 (AM-8), la reprise à l'étape 7 (AM-6). */
export interface Ecriture {
  /** Prend le verrou de la chaîne, ou lève un `RefusAmorcage` ; rend la fonction qui le rend (A6c-1). */
  verrou?(): () => void;
  ecrire(o: Options, c: Calcul): Rendu;
  reprendre(o: Options, c: Calcul): Rendu;
}
/** `sortieDuVerrou` : `SORTIE_DU_VERROU` par défaut ; un test, qui isole le verrou, donne le sien. */
export interface Dependances { dire?: (texte: string, code: number) => void; fils?: OptionsFils; ecriture?: Ecriture; sortieDuVerrou?: string }

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
export const pluriel = (n: number, mot: string, motPluriel = `${mot}s`): string => `${n} ${n > 1 ? motPluriel : mot}`;
const usage = (raison: string): RefusAmorcage => new RefusAmorcage(`${raison}\n${USAGE}`, 2);

/** AM-0 : chaque option une fois, avec sa valeur ; les chemins absolus ; le commit en entier. */
export function lireOptions(args: readonly string[]): Options {
  const lu = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const [nom, valeur] = [args[i], args[i + 1]];
    if (!OPTIONS.includes(nom)) throw usage(`option inconnue : ${nom}`);
    if (lu.has(nom)) throw usage(`${nom} donnée deux fois`);
    if (valeur === undefined || valeur.startsWith('--')) throw usage(`${nom} : une valeur est attendue`);
    lu.set(nom, valeur);
  }
  for (const nom of EXIGEES) if (!lu.has(nom)) throw usage(`${nom} manque`);
  for (const [nom, v] of lu) if (!['--commit', '--source'].includes(nom) && !isAbsolute(v)) throw usage(`${nom} : un chemin absolu est attendu, pas « ${v} »`);
  const v = (nom: string): string => lu.get(nom)!;
  if (!/^[0-9a-f]{40}$/.test(v('--commit'))) throw usage(`--commit : 40 hexadécimaux attendus, pas « ${v('--commit')} »`);
  if (!FORMATS.source.test(v('--source'))) throw usage(`--source : « ${v('--source')} » n’est pas un identifiant de source`);
  return {
    depotV1: v('--depot-v1'), commit: v('--commit'), source: v('--source'), contenu: v('--contenu'), publication: v('--publication'),
    sortieChaine: v('--sortie-chaine'), vignettes: v('--vignettes'), arbitrages: v('--arbitrages'), journaux: lu.get('--journaux'),
  };
}

/** AM-1 : un clone complet, qui porte le commit. */
function cloneComplet(o: Options): void {
  if (git(o.depotV1, ['rev-parse', '--is-shallow-repository']).toString().trim() === 'true') {
    throw new RefusAmorcage(`${o.depotV1} est un clone superficiel : l’amorçage lit tout l’historique (ClonePartiel) ; rien n’est lu`, 2);
  }
  try {
    git(o.depotV1, ['cat-file', '-e', `${o.commit}^{commit}`]);
  } catch {
    throw new RefusAmorcage(`commit ${o.commit} absent de ${o.depotV1} ; rien n’est lu`, 2); // `git` a levé un refus de code 2 : le message nomme la cause
  }
}

/** Le JSON objet de `chemin`, ou `undefined` (absent, illisible) : l'appelant le dit (AM-4, AM-7) ou le juge à l'octet (AM-9). */
function objetOuRien(chemin: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(readFileSync(chemin, 'utf8'));
    return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
const nonVide = (d: string): boolean => existsSync(d) && readdirSync(d).length > 0;
/** Ce qui sépare la clé lue (`AMORCAGE.json` ou `PRET`) de celle de la commande, en français ; `undefined` si elles sont égales (AM-3, N2-5). */
const DIFFERE_JOURNAUX = 'd’autres journaux';
const ecartDeCle = (v: Record<string, unknown> | undefined, c: Cle): string | undefined => v === undefined ? 'illisible'
  : v.commit !== c.commit ? 'un autre commit'
  : v.source !== c.source ? 'une autre source'
  : v.decisions !== c.decisions ? 'd’autres décisions du lot 5'
  : v.journaux !== c.journaux ? DIFFERE_JOURNAUX
  : undefined;

/** PRIMP-D25 : `--sortie-chaine` est le dossier du verrou ; `relative` compare sans la casse sous Windows, comme le disque. */
function sortieDuVerrou(o: Options, attendue: string): void {
  if (relative(cheminReel(attendue), cheminReel(o.sortieChaine)) === '') return;
  throw new RefusAmorcage(`--sortie-chaine : ${o.sortieChaine} n’est pas ${attendue}, le dossier du verrou de la chaîne (le tools/output du dépôt qui lance la commande, PRIMP-D25) : `
    + 'lancer la commande depuis le dépôt de la chaîne, avec ce dossier ; rien n’est lu', 2);
}

/** AM-2 : les traces d'une vie de la V2 (PRIMP-D19). */
function traceDeVie(o: Options): string | undefined {
  const c = chemins(o.publication);
  const identifiants = cheminIdentifiants(o.sortieChaine);
  if (existsSync(identifiants) && statSync(identifiants).size > 0) return 'evenements-identifiants.jsonl non vide';
  if (existsSync(c.publications)) return 'registre/publications.jsonl présent';
  if (nonVide(join(o.publication, 'exports'))) return 'un export sous exports/';
  const retraits = objetOuRien(c.retraits)?.episodes;
  if (retraits !== null && typeof retraits === 'object' && Object.keys(retraits).length > 0) return 'un retrait dans retraits-episodes.json';
  const jusqua = objetOuRien(c.dejaPublies)?.jusqua;
  if (typeof jusqua === 'number' && jusqua > 0) return 'deja-publies.json au-delà du n° 0';
  return undefined;
}
function vivante(o: Options): void {
  const vie = traceDeVie(o);
  if (vie !== undefined) throw new RefusAmorcage(`la V2 a déjà vécu (${vie}) : suivre § 4.1.3 du plan PR-IMPORT pour refaire l’amorçage${RIEN}`, 1);
}

/** Les fichiers de `<contenu>` que le manifeste nomme, chemins en `/`, triés : ni `AMORCAGE.json`, ni `.amorcage/`. */
export function fichiersDuContenu(contenu: string): string[] {
  return (readdirSync(contenu, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter((e) => e.isFile())
    .map((e) => relative(contenu, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter((c) => c !== AMORCAGE && !c.startsWith(`${PROVISOIRE}/`))
    .sort();
}

/** Ce qui sépare `<contenu>` du manifeste de son `AMORCAGE.json` : un fichier qui ne se relit pas, ou qui manque. */
function ecartAuManifeste(contenu: string, manifeste: unknown): string | undefined {
  if (!Array.isArray(manifeste)) return 'manifeste illisible';
  const attendus = new Map(manifeste.map((e: { chemin?: unknown; sha256?: unknown }) => [e?.chemin, e?.sha256]));
  const trouves = fichiersDuContenu(contenu);
  for (const c of trouves) if (attendus.get(c) !== sha256(readFileSync(join(contenu, c)))) return `${c} ne se relit pas`;
  for (const c of attendus.keys()) if (!trouves.includes(c as string)) return `${String(c)} manque`;
  return undefined;
}

/** AM-5 : `<contenu>` ne porte que `.amorcage/`, et, à côté d'un `PRET` de la même clé, les entrées de l'amorçage ; `suite` dit ce qui est écrit. */
export function contenuLibre(o: Options, pret: boolean, suite = RIEN): void {
  const autres = existsSync(o.contenu) ? readdirSync(o.contenu).filter((e) => e !== PROVISOIRE && !(pret && ENTREES.has(e))).sort() : [];
  if (autres.length > 0) throw new RefusAmorcage(`destination non vide : ${o.contenu} porte ${autres.join(', ')} sans AMORCAGE.json${suite}`, 1);
}

/** AM-3 à AM-7 sur `<contenu>` : la ligne trouvée, ou le refus ; AM-7 laisse `.amorcage/` à `Ecriture.ecrire` et rend AM-8. */
function ligneDuContenu(o: Options, cle: Cle): 'AM-3' | 'AM-6' | 'AM-8' {
  const amorce = join(o.contenu, AMORCAGE);
  if (existsSync(amorce)) {
    const v = objetOuRien(amorce);
    const raison = v === undefined ? 'AMORCAGE.json illisible' : ecartDeCle(v, cle) ?? ecartAuManifeste(o.contenu, v.manifeste);
    if (raison === undefined) return 'AM-3';
    throw new RefusAmorcage(`${o.contenu} est amorcé depuis ${typeof v?.commit === 'string' ? v.commit : '?'} (${raison}) : suivre § 4.1.3 du plan PR-IMPORT${RIEN}`, 1);
  }
  const provisoire = join(o.contenu, PROVISOIRE);
  const lu = existsSync(join(provisoire, 'PRET')) ? objetOuRien(join(provisoire, 'PRET')) : undefined;
  const pret = existsSync(provisoire) && lu !== undefined && ecartDeCle(lu, cle) === undefined;
  // N2-5, N2-6 : le refus nomme la partie de la clé qui diffère, ou, `PRET` de la même clé, le remède de la reprise
  // A-6 : `lu` défini et `pret` faux, la clé diffère, d'où le `!`
  contenuLibre(o, pret, pret ? SUITE_REPRISE : !existsSync(join(provisoire, 'PRET')) ? RIEN : lu === undefined ? PRET_ILLISIBLE : autreAmorcage(ecartDeCle(lu, cle)!));
  // AM-7 : un provisoire sans PRET, ou d'une autre clé, ne se reprend pas ; `Ecriture.ecrire` l'efface, sous le verrou (T1-9 : pas à blanc)
  return pret ? 'AM-6' : 'AM-8';
}

/** PRIMP-D8 : les deux fichiers que l'amorçage crée sous `--publication`, dans la forme d'`ecrireJson`. */
export function fichiersDePublication(o: Options, lu: CommitLu): [string, string][] {
  const guids = lu.corpus.episodes.map((e) => e.donnees?.guid).filter((g): g is string => typeof g === 'string').sort();
  const c = chemins(o.publication);
  return [
    [c.retraits, `${canonique({ v: 1, source: o.source, jusqua: 0, episodes: {} })}\n`],
    [c.dejaPublies, `${canonique({ v: 1, source: o.source, jusqua: 0, guids })}\n`],
  ];
}

/** Les provisoires qu'un processus tué laisse sous `--publication` et `--vignettes`, dont le nom visé est un fichier de l'amorçage (T1-1). */
export function provisoiresResiduels(o: Options, publication: [string, string][], vignettes: ReadonlyMap<string, Buffer>): string[] {
  const visees = new Map<string, Set<string>>();
  const viser = (dossier: string, nom: string): void => void visees.set(dossier, (visees.get(dossier) ?? new Set()).add(nom));
  for (const [chemin] of publication) viser(dirname(chemin), basename(chemin));
  for (const nom of vignettes.keys()) viser(o.vignettes, nom);
  return [...visees].flatMap(([d, noms]) => (existsSync(d) ? readdirSync(d).filter((n) => noms.has(PROVISOIRE_ATOMIQUE.exec(n)?.[1] ?? '')).map((n) => join(d, n)) : []));
}

/**
 * AM-8 ou AM-9 pour `--publication` et `--vignettes`, contre le commit lu. `reprise` (AM-6, T1-1) : un arrêt de l'étape 7 a pu
 * écrire une partie des vignettes, chacune égale au commit, et laisser un provisoire : ni « en moins » ni ce provisoire ne refusent.
 */
function destinationsLibres(o: Options, publication: [string, string][], vignettes: ReadonlyMap<string, Buffer>, reprise: boolean): void {
  const suite = reprise ? SUITE_REPRISE : ARRETE;
  // T1-F4 (F8) : tous les écarts de --publication et de --vignettes dans un seul refus, sinon le remède mène à un second refus.
  const refus = publication.filter(([chemin, texte]) => existsSync(chemin) && readFileSync(chemin, 'utf8') !== texte).map(([chemin]) => `${chemin} : diffère de ce que l’amorçage écrit`);
  const fichiers = refus.length > 0; // T2-F4 : le remède se choisit sur deux faits, pas sur le nombre de refus
  let enMoins = false;
  if (nonVide(o.vignettes)) {
    const residus = reprise ? provisoiresResiduels(o, publication, vignettes).map((p) => basename(p)) : [];
    const noms = readdirSync(o.vignettes).filter((n) => !residus.includes(n)).sort();
    const ecarts = [
      ['en plus', noms.filter((n) => !vignettes.has(n))],
      ['en moins', reprise ? [] : [...vignettes.keys()].filter((n) => !noms.includes(n)).sort()],
      ['autre contenu', noms.filter((n) => vignettes.has(n) && !readFileSync(join(o.vignettes, n)).equals(vignettes.get(n)!))],
    ].filter(([, l]) => l.length > 0).map(([quoi, l]) => `${quoi} ${(l as string[]).join(', ')}`);
    enMoins = ecarts.some((e) => e.startsWith('en moins'));
    if (ecarts.length > 0) refus.push(`${o.vignettes} : ${ecarts.join(' ; ')}`);
  }
  if (refus.length === 0) return;
  throw new RefusAmorcage(`${refus.join(' ; ')}${!enMoins ? suite : fichiers ? ARRETE_EN_MOINS_ET_FICHIERS : ARRETE_EN_MOINS}`, 1);
}

/** Avant l'étape 7, `.amorcage/PRET` posé : AM-2, AM-5 (les entrées admises à côté du PRET), AM-8 et AM-9, par les règles de la table ; `reprise` : AM-6. */
export function rejouerAvantEtape7(o: Options, c: Calcul, reprise = false): void {
  vivante(o);
  contenuLibre(o, true, reprise ? SUITE_REPRISE : `${RIEN} : retirer ce qui est nommé, puis relancer la commande`);
  destinationsLibres(o, c.publication, c.lu.vignettes, reprise);
}

/** Ce qui sépare les vivants du registre des fiches du corpus (vide s'ils sont égaux) ; l'étape 3 et IMP-C9 (F2). */
export function vivantsSansFiches(registre: Registre, corpus: Corpus): string {
  const fiches = new Set(corpus.items.map((e) => e.donnees?.id as string));
  const vivants = [...registre.ids].filter(([, e]) => e.etat === 'vivant').map(([id]) => id);
  return [['vivants sans fiche', vivants.filter((i) => !fiches.has(i))], ['fiches sans vivant', [...fiches].filter((i) => !vivants.includes(i))]]
    .filter(([, l]) => l.length > 0).map(([quoi, l]) => `${quoi} : ${(l as string[]).sort().join(', ')}`).join(' ; ');
}

/** Étapes 1 à 3 : le commit, les décisions, les journaux, le registre, puis le plan et ses contrôles (IMP-C1, C2). */
function calculer(o: Options, cle: Cle, decisions: ReturnType<typeof arbitragesDe>, fils: OptionsFils, reprise: boolean): Calcul {
  const lu = lireCommit(o.depotV1, o.commit);
  const publication = fichiersDePublication(o, lu);
  destinationsLibres(o, publication, lu.vignettes, reprise);
  const journaux = o.journaux === undefined ? undefined : lireJournaux(o.journaux, o.source, fils);
  const dossier = mkdtempSync(join(tmpdir(), 'amorcer-registre-'));
  let registre: Calcul['registre'];
  try {
    registre = lireRegistreDuFils({ ...fils, depot: o.depotV1, source: o.source, commit: o.commit, dossier });
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
  const n = normaliserCommeLesPages(lu.corpus, decisions.decisionsLiens);
  const etats = etatDesLiens(journaux?.lignes ?? [], lu.corpus, n);
  const plan = planAmorcage(lu.corpus, n, decisions.variablePosee, etats.liens);
  if (plan.refus.length > 0) throw new RefusAmorcage(`le plan refuse : ${plan.refus.join(' ; ')}${RIEN}`, 1);
  const ecarts = vivantsSansFiches(registre.registre, lu.corpus);
  if (ecarts !== '') throw new RefusAmorcage(`le registre ne compte pas les fiches du commit : ${ecarts}${RIEN}`, 1);
  return { cle, decisionsLiens: decisions.decisionsLiens, lu, plan, registre, publication, ...(journaux && { journaux: { lignes: journaux.lignes.length, ignorees: etats.ignorees, sautees: journaux.sautees } }) };
}

/** Le rapport de ce que l'écriture ferait (ou a fait, `tete`), en français. */
export function rapport(c: Calcul, tete = 'amorçage à blanc, rien n’est écrit'): string {
  const k = c.plan.comptes;
  const perdus = c.plan.liensPerdus;
  const morceaux = [
    `${pluriel(k.fiches, 'œuvre')}, dont ${k.fichesChangees} ${k.fichesChangees > 1 ? 'reçoivent leurs' : 'reçoit ses'} liens`,
    // A-3 (PR-MENAGE-IMPORT, 25/11/2026) : la perte d'une adresse de la V1 est nommée, dix identifiants au plus.
    ...(perdus.length === 0 ? [] : [`${pluriel(perdus.length, 'œuvre')} ${perdus.length > 1 ? 'perdent' : 'perd'} un lien de la V1 (décision du lot 5 ou lien que le modèle écarte) : ${perdus.slice(0, 10).join(', ')}`]),
    `${pluriel(k.recos, 'citation')}, ${pluriel(k.mentions, 'mention')}, ${pluriel(k.episodes, 'épisode')}, ${pluriel(k.sources, 'source')}, ${pluriel(k.redirections, 'redirection')}`,
    pluriel(c.lu.vignettes.size, 'vignette'),
    `registre de ${pluriel(c.registre.registre.ids.size, 'identifiant')}`,
    `${pluriel(c.lu.exclus.length, 'fichier de fixture écarté', 'fichiers de fixture écartés')} (PRIMP-D20)`,
    ...(c.lu.ignores.length === 0 ? [] : [`${c.lu.ignores.length > 1 ? 'non copiés' : 'non copié'} : ${c.lu.ignores.join(', ')}`]),
    ...(c.journaux === undefined ? [] : [`journaux : ${pluriel(c.journaux.lignes, 'ligne')}, dont ${c.journaux.ignorees} sans lien de l’œuvre, ${pluriel(c.journaux.sautees, 'ligne coupée', 'lignes coupées')}`]),
  ];
  return `${tete} : ${morceaux.join(' ; ')}`;
}

/** Sans A6c : rien n'est écrit, la commande dit ce qu'elle écrirait. */
export const A_BLANC: Ecriture = {
  ecrire: (_o, c) => ({ code: 0, texte: rapport(c) }),
  reprendre: () => ({ code: 0, texte: 'à blanc : un amorçage du même commit est prêt (.amorcage/PRET) ; sa reprise à l’étape 7 n’est pas faite, rien n’est écrit' }),
};

/** La commande ; rend le code de sortie. */
export function principal(args: readonly string[], dep: Dependances = {}): number {
  const dire = dep.dire ?? ((t: string, code: number) => (code === 0 ? console.log(t) : console.error(t)));
  const ecriture = dep.ecriture ?? A_BLANC;
  let r: Rendu;
  try {
    const o = lireOptions(args);
    sortieDuVerrou(o, dep.sortieDuVerrou ?? SORTIE_DU_VERROU);
    cloneComplet(o);
    let decisions: ReturnType<typeof arbitragesDe>;
    let octetsLot5 = Buffer.alloc(0); // N2-4 : les octets que `arbitragesDe` juge, hachés plus bas
    try {
      decisions = arbitragesDe(o.arbitrages, {}, (c) => (octetsLot5 = readFileSync(c))); // IMP-V4 : la règle du constructeur (F2)
    } catch (e) {
      if (!(e instanceof ErreurDecisionsLot5)) throw e;
      throw new RefusAmorcage(e.message, 2);
    }
    const adresses = o.journaux === undefined ? undefined : join(o.journaux, 'adresses.jsonl');
    let journaux: string | null = null;
    if (adresses !== undefined) {
      try {
        journaux = existsSync(adresses) ? sha256(readFileSync(adresses)) : 'absent';
      } catch (e) {
        throw new RefusAmorcage(`${adresses} : illisible, ${(e as Error).message} ; rien n’est lu`, 2); // N2-3 (F4)
      }
    }
    const cle: Cle = { commit: o.commit, source: o.source, decisions: sha256(octetsLot5), journaux };
    const rendre = ecriture.verrou?.() ?? (() => undefined);
    try {
      vivante(o);
      const ligne = ligneDuContenu(o, cle);
      const calcul = (reprise: boolean): Calcul => calculer(o, cle, decisions, dep.fils ?? {}, reprise);
      r = ligne === 'AM-3' ? { code: 0, texte: `déjà amorcé depuis ${o.commit} (source ${o.source}) : rien n’est écrit` }
        : ligne === 'AM-6' ? ecriture.reprendre(o, calcul(true))
        : ecriture.ecrire(o, calcul(false));
    } finally {
      rendre();
    }
  } catch (e) {
    if (!(e instanceof RefusAmorcage)) throw e;
    r = { code: e.code, texte: e.message };
  }
  dire(r.texte, r.code);
  return r.code;
}

const lanceDirectement = process.argv[1] !== undefined && cheminReel(process.argv[1]) === cheminReel(fileURLToPath(import.meta.url));
if (lanceDirectement) process.exitCode = principal(process.argv.slice(2), { ecriture: ecritureReelle({ etape5: controlesEtape5(A7C) }) });
