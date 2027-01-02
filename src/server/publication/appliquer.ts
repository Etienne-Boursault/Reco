/**
 * L'application d'un envoi reçu (`03` § 4.1, étapes 0 à 10 ; plan PR-07 § 4.2 ; annexe
 * `publication-site.md`) : le corps lu par `lireCorps`, puis le résultat 200 ou le `Refus` de la
 * table fermée ; la route `routes.ts` (PR-07-3) l'appelle, et pose `Retry-After` sur `base`.
 * L'étape 0 hors connexion, puis un seul `avecConnexion` de 60 s (PR07-D36) : le verrou `FOR
 * UPDATE`, première lecture de la transaction (les lectures simples qui suivent voient le dernier
 * COMMIT concurrent, vérifié sur MariaDB 10.11.19 le 17/11), la table 2 bis, le journal, le départ,
 * l'approbation, les événements, les écritures, la relecture (6 bis), l'état, le journal, le
 * témoin, le COMMIT ; enfin la copie et le rechargement.
 *
 * Choix qui peuvent surprendre (PR-07-2, 17/11) :
 * - PR07-D44 (amendée par D54) : une `ErreurBase` se range par motif et par étape : indisponible
 *   avant le COMMIT, 503 `base` ; données à l'étape 5, quarantaine et 409 `ecart` ; au COMMIT,
 *   503 `commit-incertain` ; toute autre (le doublon impossible de l'étape 8), 500 `interne` ;
 *   PR07-D96 (PR-07-4, 18/11) : un interblocage (1213) est indisponible, 503 `base` sans
 *   quarantaine : la base a annulé la transaction, venus renvoie le même envoi ;
 * - PR07-D45 : moins de `DELAI_REQUETE` avant la fin du délai, sur l'horloge du contexte, et le
 *   témoin ne s'écrit pas : 503 `base` ;
 * - PR07-D11 : la relecture passe les règles avant le témoin (`schema`, `regles` : 409 `regles`) ;
 * - PR07-D56 : sur un `deja-applique` (BR1), une copie d'en-tête plus bas que la base se réécrit
 *   à l'état de la base lu sous le verrou ; PR07-D61 : la file saute une copie plus ancienne que la
 *   dernière écrite, et la réponse dit `copie: "inchangee"` ;
 * - PR07-D33 : `crochet(n)` (les tests) est appelé au début des étapes 1 à 6, 8, 9 et 10 ;
 * - PR10-D6 (24/11/2026) : les vignettes désignées (les épisodes posés d'un `lot`, toutes les
 *   lignes d'un `complet`) se lisent à l'étape 0, hors connexion ; s'il en manque, le 409
 *   `vignettes-absentes` se rend juste avant l'étape 5, après « déjà appliqué » (un envoi en
 *   ligne reste un 200, E14), le départ et l'approbation, qui n'est pas consommée ;
 * - PR10-D7 (24/11/2026) : un nom sous deux SHA-256 dans l'arrivée relue, à l'étape 6 après les
 *   règles (un écart d'empreinte passe avant) : ROLLBACK et 409 `vignette-ambigue`, les noms en
 *   `detail`, sans quarantaine (le défaut vient de l'envoi, pas d'une ligne illisible).
 *
 * Revue 1 de 07-2 (17/11) : PR07-D68, un envoi d'une autre source que celle du site, 400 `source`
 * à l'étape 0, la seule comparaison de la source (F2) ; PR07-D67, un témoin remplacé dont le
 * dossier n'est pas forcé sur le disque (`RemplaceNonForce`) : ROLLBACK et 503 `commit-incertain`,
 * le témoin pouvant dépasser la base ; un écart des étapes 4 ter et 5 dit au journal l'étape, la
 * table et la contrainte, jamais une valeur (F4).
 *
 * PR-07-3 (17/11) : PR07-D81, un paquet au-delà de `max_allowed_packet` (1153, le motif `paquet`)
 * à toute étape avant le COMMIT est un 413 `trop-gros` sans `limite` (le site ne la connaît pas) et
 * sans quarantaine (elle écrirait le même contenu, refusé de même) ; le journal dit l'étape. Vu à
 * l'étape 0 sur MariaDB 10.11.19 (`--max-allowed-packet=1M`, un `LONGBLOB` de 2 Mio) : mysql2 rend
 * 1153, puis la connexion est fermée par le serveur ; `avecConnexion` la détruit.
 *
 * PR-07-3b (17/11) : la copie est datée (`v: 2`, PR07-D16, D82, D83). Après un COMMIT, `publieLe`
 * est l'heure de l'étape 8, lue une fois, celle que `poserLigneEtat` écrit dans `mis_a_jour`
 * (`DATETIME(3)`, la milliseconde gardée) ; sur le chemin D56, c'est `mis_a_jour` lu par le `FOR
 * UPDATE` de l'étape 2 ; illisible, la copie n'est pas réécrite (`copie: "echec"`, une ligne de
 * journal, comme D63), jamais datée de l'horloge.
 */
import type { Buffer } from 'node:buffer';
import { TABLES } from '../../lib/catalog/empreinte.ts';
import type { Table } from '../../lib/catalog/empreinte.ts';
import type { EnveloppeEnvoi } from '../../lib/catalog/enveloppe.ts';
import { lireEnSequence, lotSha256 } from '../../lib/catalog/evenements.ts';
import type { Evenement } from '../../lib/catalog/evenements.ts';
import { appliquer as appliquerLot } from '../../lib/catalog/lot.ts';
import type { Lignes } from '../../lib/catalog/reglesPublication.ts';
import { POINT } from '../../lib/catalog/schemaEnvoi.ts';
import { vignettesDuCorps } from '../../lib/catalog/vignettesPublication.ts';
import type { CorpsRecu } from '../../lib/catalog/schemaEnvoi.ts';
import { avecConnexion, DELAI_REQUETE, depuisHorodatage, ErreurBase } from '../bdd/connexion.ts';
import type { Base, Session } from '../bdd/connexion.ts';
import { lireTextes } from '../bdd/lecture.ts';
import { colonnesDeLecture, ErreurLigne, poserLigneEtat, poserLignes, retirerLignes, viderLignes } from '../bdd/lignes.ts';
import type { Valeur } from '../bdd/lignes.ts';
import { dossierVignettes, ecrireCopie, ecrireTemoin, lireEnteteCopie, lireTemoin, RemplaceNonForce } from '../catalogue/donneesSite.ts';
import type { OptionsDonnees } from '../catalogue/donneesSite.ts';
import { construireInstantane } from '../catalogue/instantane.ts';
import type { Rechargement } from '../catalogue/service.ts';
import { decider } from './baseEnRetard.ts';
import { ecrireJournal, ecrireQuarantaine } from './journalPublications.ts';
import type { Comptes } from './journalPublications.ts';
import { Refus } from './refus.ts';
import type { CodeRefus } from './refus.ts';
import { absentes } from './vignettesPresentes.ts';

/** Le délai d'ensemble de la transaction (PR07-D36). */
export const DELAI_ENSEMBLE = 60_000;
const VINGT_QUATRE_HEURES = 24 * 3_600_000;
const CINQ_MINUTES = 5 * 60_000;
const INDISPONIBLE = new Set(['injoignable', 'delai', 'verrou-attente', 'interblocage', 'acces-refuse', 'base-inconnue', 'configuration', 'mode-strict-absent', 'isolation']);
const DONNEES = new Set(['parent-absent', 'enfant-present', 'doublon', 'check', 'trop-long', 'valeur-incorrecte', 'hors-plage']);

type Point = { numero: number; empreinte: string };
export type EtatCopie = 'ecrite' | 'echec' | 'inchangee';
export type Resultat =
  | { resultat: 'applique'; numero: number; empreinte: string; copie: EtatCopie; instantane: 'servi' | 'refuse' }
  | { resultat: 'deja-applique'; numero: number; empreinte: string; copie: EtatCopie };
/** L'envoi lu par `lireCorps` : `octets`, ses octets décompressés canoniques (`CorpsLu.octets`). */
export interface Envoi { enveloppe: EnveloppeEnvoi; corps: CorpsRecu; octets: Buffer }
/** `publieLe` : la date de la publication copiée, un instant ISO (PR07-D83). */
export interface FileCopie { ecrire(numero: number, lignes: Lignes, publieLe: string): Promise<'ecrite' | 'inchangee'> }
export interface ContexteApplication {
  base: Base;
  source: string;
  /** Le modèle du site, la dernière version de ses migrations (PR07-D41). */
  modele: number;
  service: { numeroServiMax(): number; publicationsPermises(): boolean; recharger(c: Point): Promise<Rechargement> };
  donnees: OptionsDonnees;
  file: FileCopie;
  maintenant: () => number;
  journal: { info(m: string): void; erreur(m: string, e: unknown): void };
  crochet?: (etape: number) => unknown;
}

const refus = (code: CodeRefus, champs: Record<string, unknown> = {}): Refus => new Refus(code, champs, { scelle: true, fermer: false });
/**
 * PR07-D68 : la seule comparaison d'une source à celle du site (F2) : l'étape 0 d'`appliquer`, et les
 * lectures dans `routes.ts` (revue 1 de 07-4, R-1 : une lecture d'une autre source rend 400 `source`).
 */
export const autreSource = (source: string, ctx: { source: string }): Refus | undefined => (source === ctx.source ? undefined : refus('source'));
const meme = (a: Point, b: Point): boolean => a.numero === b.numero && a.empreinte === b.empreinte;
const parTable = <T>(): Record<Table, T[]> => Object.fromEntries(TABLES.map((t) => [t, []])) as unknown as Record<Table, T[]>;

/**
 * La file de la copie, une par processus (PR07-D17) : une écriture à la fois, et jamais à un
 * numéro plus petit que la dernière écrite (`inchangee`, PR07-D61). L'échec d'une écriture
 * remonte à son appelant ; la file, elle, continue.
 */
export function creerFileCopie(source: string, donnees: OptionsDonnees): FileCopie {
  let file: Promise<unknown> = Promise.resolve();
  let derniere = 0;
  return {
    ecrire(numero, lignes, publieLe) {
      const tour = file.then(async () => {
        if (numero < derniere) return 'inchangee' as const;
        await ecrireCopie(source, numero, lignes, publieLe, donnees);
        derniere = numero;
        return 'ecrite' as const;
      });
      // L'erreur est rendue à l'appelant par `tour`, qui la journalise ; la suite de la file n'en dépend pas.
      file = tour.catch(() => undefined);
      return tour;
    },
  };
}

/** Étape 0 : les colonnes de chaque ligne posée (la clé d'un lien recalculée), et le `resume` d'un lot (PR07-D14). */
function preparer(corps: CorpsRecu, source: string): { poses: Record<Table, Valeur[][]>; retraits: Record<Table, string[]>; comptes: Comptes } | Refus {
  const poses = parTable<Valeur[]>();
  const retraits = parTable<string>();
  try {
    if (corps.type === 'lot') for (const c of corps.changements) {
      if (c.op === 'poser') poses[c.table].push(colonnesDeLecture(c.table, c.donnees, source));
      else retraits[c.table].push(c.cle);
    } else for (const t of TABLES) for (const l of corps.lignes[t]) poses[t].push(colonnesDeLecture(t, l, source));
  } catch (e) {
    if (!(e instanceof ErreurLigne)) throw e;
    return refus(e.table === 'liens' && e.champ === 'id' ? 'cle-lien' : 'ligne');
  }
  const n = (x: Record<Table, unknown[]>): number => TABLES.reduce((k, t) => k + x[t].length, 0);
  if (corps.type === 'complet') return { poses, retraits, comptes: { ajouts: n(poses), modifications: 0, retraits: 0 } };
  const { ajouts, modifications, retraits: r } = corps.resume;
  if (ajouts + modifications !== n(poses) || r !== n(retraits)) return refus('resume');
  return { poses, retraits, comptes: { ajouts, modifications, retraits: r } };
}

/** L'étape 4 bis, la table du § 4.2.3 (A1 à A8) ; A5 interroge la base. */
async function approbation(s: Session, corps: CorpsRecu, maintenant: number): Promise<Refus | undefined> {
  if (corps.type === 'complet' && corps.motif === 'remise') return undefined;
  const a = corps.approbation;
  if (a === undefined || !meme(a.base, corps.base) || !meme(a.apres, corps.apres) || a.lotSha256 !== lotSha256(corps)) return refus('approbation-perimee');
  if ((await s.requete('SELECT 1 AS n FROM publications WHERE approbation_id = ?', [a.approbationId])).length > 0) return refus('approbation-perimee');
  const le = Date.parse(a.le);
  if (le - maintenant > CINQ_MINUTES) return refus('approbation-perimee');
  if (maintenant - le > VINGT_QUATRE_HEURES) return refus('approbation-expiree');
  return undefined;
}

/** Des `donnees` lues en lignes ; ou la table d'une ligne qui n'est pas un texte JSON (une base altérée). */
function enLignes(textes: Record<Table, unknown[]>): { lignes: Lignes } | { illisible: Table } {
  const lignes = parTable<Record<string, unknown>>();
  for (const t of TABLES) {
    try {
      lignes[t] = textes[t].map((x) => JSON.parse(x as string) as Record<string, unknown>);
    } catch {
      // Le message de JSON.parse cite le texte lu : l'appelant ne dit que la table (aucune valeur au journal).
      return { illisible: t };
    }
  }
  return { lignes: lignes as unknown as Lignes };
}

/** Un refus ; un envoi déjà appliqué, avec la copie à réécrire (sans copie : la base ne s'est pas relue, ou sa date ne se lit pas) ; ou appliqué. */
type Copie = { lignes: Lignes; publieLe: string };
type Issue = Refus | { deja: Point; reecrire?: { numero: number; copie?: Copie } } | ({ apres: Point } & Copie);

/** Les étapes 1 à 9, dans la transaction ; `etape` dit où une exception a été levée. */
type Absentes = Awaited<ReturnType<typeof absentes>>;
async function transaction(s: Session, envoi: Envoi, ctx: ContexteApplication, ecr: Exclude<ReturnType<typeof preparer>, Refus>, manque: Absentes, suivi: { etape: number }, fin: number): Promise<Issue> {
  const { corps, enveloppe: env } = envoi;
  const pas = async (n: number): Promise<void> => {
    await ctx.crochet?.(n);
    suivi.etape = n;
  };
  const annuler = async (r: Refus, quarantaine?: 'ecart' | 'regles'): Promise<Refus> => {
    await s.requete('ROLLBACK');
    if (quarantaine === undefined) return r;
    try {
      await ecrireQuarantaine(s, quarantaine, env.envoiId, envoi.octets, new Date(ctx.maintenant()));
    } catch (e) {
      ctx.journal.erreur(`[publication] la quarantaine de l’envoi ${env.envoiId} ne s’écrit pas`, e);
    }
    return r;
  };
  await pas(1);
  await s.requete('START TRANSACTION');
  await pas(2);
  const [etat] = await s.requete('SELECT numero, empreinte, mis_a_jour FROM publication_etat WHERE source_id = ? FOR UPDATE', [ctx.source]);
  const lu = POINT.safeParse({ numero: etat?.numero, empreinte: etat?.empreinte });
  if (!lu.success) {
    ctx.journal.info(`[publication] la ligne d’état de ${ctx.source} manque ou n’a pas la forme d’un point : 503`);
    return annuler(refus('base'));
  }
  const B = lu.data;
  const temoin = await lireTemoin(ctx.source, ctx.donnees);
  const copie = await lireEnteteCopie(ctx.source, ctx.donnees);
  for (const [quoi, x] of [['le témoin', temoin], ['la copie', copie]] as const) {
    if (x.classe === 'illisible') ctx.journal.info(`[publication] ${quoi} est illisible et ne compte pas à l’étape 2 bis : ${x.motif}`);
  }
  const retard = decider({ base: B, temoin, copie, servi: ctx.service.numeroServiMax() }, { type: corps.type, envoiId: env.envoiId, apres: corps.apres });
  if (retard.ligne === 'BR3' || retard.ligne === 'BR5') return annuler(refus('base-en-retard', { etat: B, aDepasser: retard.aDepasser }));
  await pas(3);
  const [trouve] = await s.requete('SELECT numero, empreinte FROM publications WHERE envoi_id = ?', [env.envoiId]);
  if (trouve !== undefined) {
    if (!meme({ numero: trouve.numero as number, empreinte: trouve.empreinte as string }, corps.apres)) return annuler(refus('envoi-en-conflit'));
    // PR07-D56 : la copie en retard sur la base se réécrit à l'état de la base, lu sous le verrou, et à sa date (D82).
    if (retard.ligne !== 'BR1' || copie.classe !== 'lue' || copie.numero >= B.numero) {
      await s.requete('ROLLBACK');
      return { deja: corps.apres };
    }
    const publieLe = depuisHorodatage(etat.mis_a_jour);
    if (publieLe === null) {
      await s.requete('ROLLBACK');
      ctx.journal.info(`[publication] la date de la ligne d’état ne se lit pas : la copie n° ${B.numero} n’est pas réécrite (PR07-D82)`);
      return { deja: corps.apres, reecrire: { numero: B.numero } };
    }
    const c = construireInstantane('base', { source: ctx.source, ...B }, { textes: await lireTextes(s, ctx.source) as Record<Table, string[]> }, { maintenant: ctx.maintenant });
    await s.requete('ROLLBACK');
    if (c.statut === 'refuse') ctx.journal.info(`[publication] la base ne se relit pas pour réécrire la copie (${c.motif}) : ${c.detail}`);
    return { deja: corps.apres, reecrire: { numero: B.numero, ...(c.statut === 'construit' ? { copie: { lignes: c.instantane.lignes as Lignes, publieLe } } : {}) } };
  }
  await pas(4);
  if (!meme(B, corps.base)) return annuler(refus('depart', { etat: B }));
  const a = await approbation(s, corps, ctx.maintenant());
  if (a !== undefined) return annuler(a);
  if (corps.type === 'lot' && corps.evenements.length > 0) {
    const depart = enLignes(await lireTextes(s, ctx.source));
    if ('illisible' in depart) {
      ctx.journal.info(`[publication] l’envoi ${env.envoiId} : écart à l’étape 4 ter, une ligne du départ dans ${depart.illisible} n’est pas un texte JSON`);
      return annuler(refus('ecart'), 'ecart');
    }
    // Les événements ont passé EVT-1 et EVT-2 au schéma du corps (`problemesDuCorps`, 07-1).
    const { problemes } = lireEnSequence(corps.evenements as Evenement[], depart.lignes, appliquerLot(depart.lignes, corps.changements));
    if (problemes.length > 0) return annuler(refus('evenements', { detail: problemes.slice(0, 20).map((p) => `${p.regle} ${p.identifiant}`) }));
  }
  if (manque.nombre > 0) {
    ctx.journal.info(`[publication] l’envoi ${env.envoiId} : ${manque.nombre} vignette(s) absente(s) ou abîmée(s) du site : 409`);
    return annuler(refus('vignettes-absentes', manque));
  }
  await pas(5);
  let ou = 'le vidage de la source';
  try {
    if (corps.type === 'complet') ecr.comptes.retraits = await viderLignes(s, ctx.source);
    for (const t of TABLES) {
      ou = `la pose de ${t}`;
      await poserLignes(s, t, ecr.poses[t]);
    }
    for (const t of [...TABLES].reverse()) {
      ou = `le retrait de ${t}`;
      await retirerLignes(s, ctx.source, t, ecr.retraits[t]);
    }
  } catch (e) {
    if (!(e instanceof ErreurBase) || !DONNEES.has(e.motif)) throw e;
    // Le message d'une `ErreurBase` ne porte que le motif, le numéro et le code : ni SQL, ni valeur (`connexion.ts`).
    ctx.journal.info(`[publication] l’envoi ${env.envoiId} : écart à l’étape 5 (${ou}) : ${e.message}`);
    return annuler(refus('ecart'), 'ecart');
  }
  await pas(6);
  const textes = await lireTextes(s, ctx.source) as Record<Table, string[]>;
  const c = construireInstantane('base', { source: ctx.source, ...corps.apres }, { textes }, { maintenant: ctx.maintenant });
  if (c.statut === 'refuse') {
    if (c.motif === 'numero-zero-non-vide') throw new Error('appliquer : une arrivée de numéro 0, que problemesDuCorps refuse');
    ctx.journal.info(`[publication] l’arrivée de l’envoi ${env.envoiId} est refusée à la relecture (${c.motif}) : ${c.detail}`);
    return c.motif === 'schema' || c.motif === 'regles' ? annuler(refus('regles'), 'regles') : annuler(refus('ecart'), 'ecart');
  }
  if (c.instantane.vignettesAmbigues.length > 0) {
    ctx.journal.info(`[publication] l’envoi ${env.envoiId} : des noms de vignette sous plusieurs SHA-256 dans l’arrivée : ${c.instantane.vignettesAmbigues.join(', ')}`);
    return annuler(refus('vignette-ambigue', { detail: c.instantane.vignettesAmbigues.slice(0, 20) }));
  }
  await pas(8);
  const t = ctx.maintenant();
  await poserLigneEtat(s, ctx.source, { ...corps.apres, modele: ctx.modele }, new Date(t));
  await ecrireJournal(s, ctx.source, envoi, ecr.comptes, new Date(t));
  if (fin - ctx.maintenant() < DELAI_REQUETE) {
    ctx.journal.info(`[publication] l’envoi ${env.envoiId} n’a plus le temps d’un COMMIT : le témoin n’est pas écrit (PR07-D45)`);
    return annuler(refus('base'));
  }
  try {
    await ecrireTemoin(ctx.source, { ...corps.apres, envoiId: env.envoiId }, ctx.donnees);
  } catch (e) {
    if (e instanceof RemplaceNonForce) {
      // PR07-D67 : le témoin est en avance sur la base, qui reste au départ ; le renvoi du même envoi referme l'écart (BR2).
      ctx.journal.erreur(`[publication] le témoin de l’envoi ${env.envoiId} est remplacé, mais son dossier n’est pas forcé sur le disque : la base est annulée, 503 commit-incertain`, e);
      return annuler(refus('commit-incertain'));
    }
    ctx.journal.erreur(`[publication] le témoin de l’envoi ${env.envoiId} ne s’écrit pas`, e);
    return annuler(refus('temoin'));
  }
  await pas(9);
  await s.requete('COMMIT');
  suivi.etape = 10;
  return { apres: corps.apres, lignes: c.instantane.lignes as Lignes, publieLe: new Date(t).toISOString() };
}

/** La copie par la file ; un échec se dit, au journal et dans la réponse (PR07-D18). */
async function copier(ctx: ContexteApplication, envoiId: string, numero: number, c: Copie): Promise<EtatCopie> {
  try {
    return await ctx.file.ecrire(numero, c.lignes, c.publieLe);
  } catch (e) {
    ctx.journal.erreur(`[publication] l’envoi ${envoiId} : la copie n° ${numero} ne s’écrit pas`, e);
    return 'echec';
  }
}

/** `03` § 4.1, étapes 0 à 10 : le résultat 200, ou le refus de la table fermée. */
export async function appliquer(envoi: Envoi, ctx: ContexteApplication): Promise<Resultat | Refus> {
  const suivi = { etape: 0 };
  try {
    if (!ctx.service.publicationsPermises()) return refus('publications-refusees');
    const autre = autreSource(envoi.corps.source, ctx);
    if (autre !== undefined) return autre;
    const ecr = preparer(envoi.corps, ctx.source);
    if (ecr instanceof Refus) return ecr;
    const manque = await absentes(vignettesDuCorps(envoi.corps), dossierVignettes(ctx.donnees.env), ctx.journal);
    const fin = ctx.maintenant() + DELAI_ENSEMBLE;
    const issue = await avecConnexion(ctx.base, (s) => transaction(s, envoi, ctx, ecr, manque, suivi, fin), { delai: DELAI_ENSEMBLE });
    if (issue instanceof Refus) return issue;
    if ('deja' in issue) {
      const r = issue.reecrire;
      const copie = r === undefined ? 'inchangee' : r.copie === undefined ? 'echec' : await copier(ctx, envoi.enveloppe.envoiId, r.numero, r.copie);
      return { resultat: 'deja-applique', ...issue.deja, copie };
    }
    await ctx.crochet?.(10);
    const copie = await copier(ctx, envoi.enveloppe.envoiId, issue.apres.numero, issue);
    let instantane: 'servi' | 'refuse' = 'refuse';
    try {
      const r = await ctx.service.recharger(issue.apres);
      if (r.statut === 'servi') instantane = 'servi';
      else ctx.journal.info(`[publication] le rechargement de la n° ${issue.apres.numero} est refusé : ${r.motif}`);
    } catch (e) {
      ctx.journal.erreur(`[publication] le rechargement de la n° ${issue.apres.numero} a levé`, e);
    }
    return { resultat: 'applique', ...issue.apres, copie, instantane };
  } catch (e) {
    return sortieDErreur(e, suivi.etape, ctx, envoi.enveloppe.envoiId);
  }
}

/** La colonne « erreur de la base » du § 4.2.5 : le motif et l'étape. */
function sortieDErreur(e: unknown, etape: number, ctx: ContexteApplication, envoiId: string): Refus {
  if (etape === 9) {
    ctx.journal.erreur(`[publication] l’envoi ${envoiId} : le COMMIT a échoué : son issue est inconnue, le témoin reste`, e);
    return refus('commit-incertain');
  }
  if (e instanceof ErreurBase && e.motif === 'paquet') {
    ctx.journal.info(`[publication] l’envoi ${envoiId} : un paquet dépasse max_allowed_packet à l’étape ${etape} : 413 trop-gros`);
    return refus('trop-gros');
  }
  // Avant l'étape 1, seule la prise de la connexion peut lever une `ErreurBase` (une base injoignable).
  if (e instanceof ErreurBase && INDISPONIBLE.has(e.motif)) {
    ctx.journal.info(`[publication] l’envoi ${envoiId} : la base est indisponible à l’étape ${etape} (${e.motif}) : 503`);
    return refus('base');
  }
  ctx.journal.erreur(`[publication] l’envoi ${envoiId} : erreur inattendue à l’étape ${etape}`, e);
  return refus('interne');
}
