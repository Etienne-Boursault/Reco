/**
 * Les aides des tests du classement et de `recuperer` (plan PR-07v § 4.6.2 et § 7.7 ; journal du plan, § 22.2.0) :
 * la ligne du journal du site d'un corps, un site simulé qui rend le journal, un dossier `publication/` dont C est
 * au n° 41 (L(0)), et un envoi de venus écrit à la main où la table d'un envoi le met (EV2, EV4, EV-R, EV-R3). Tout
 * est écrit ici, jamais par le code testé (F6) : les corps par les aides du catalogue, les exports par
 * `ecrireExport`, les registres par leurs écrivains.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import type { Contexte } from '../../src/publieur/envoi.ts';
import { ecrivainNonLivre } from '../../src/publieur/recuperer.ts';
import type { EcrivainDeTravail, PlanImport, Travail } from '../../src/publieur/recuperer.ts';
import type { ContexteRecuperer } from '../../src/publieur/classer.ts';
import { CLE } from '../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import { ajouterApprobation, ajouterPublication } from '../../src/publieur/registres.ts';
import type { LigneApprobation, Point } from '../../src/publieur/registres.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import type { EtatLu, Issue, JournalLu } from '../../src/publieur/reponses.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { iso, L, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { portsDeTest } from './portsDeTest.ts';
import type { PortsDeTest } from './portsDeTest.ts';
import { CLE_VENUS } from './siteDeTest.ts';

type Json = Record<string, unknown>;
export type LigneDuJournal = JournalLu['publications'][number];
const JOUR = 24 * 3_600_000;

/** La ligne du journal d'un corps, telle que le site la sert : le corps canonique compressé, en base64. */
export function enLigne(corps: Json, o: { envoiId?: string; contenu?: string; plus?: Partial<LigneDuJournal> } = {}): LigneDuJournal {
  const a = corps.approbation as Json | undefined;
  const apres = corps.apres as Point;
  return {
    numero: apres.numero, type: corps.type as 'lot' | 'complet', motif: corps.type === 'lot' ? 'publication' : (corps.motif as string),
    base: corps.base as Point, apres, cleId: CLE_VENUS, envoiId: o.envoiId ?? nouvelId('E'), ...(a === undefined ? {} : { approbationId: a.approbationId as string }),
    emisLe: iso(T0), recuLe: iso(T0), ajouts: 0, modifications: 0, retraits: 0,
    contenu: o.contenu ?? gzipSync(Buffer.from(canonique(corps), 'utf8')).toString('base64'),
    ...o.plus,
  };
}

/** Un site simulé qui rend le journal après `depuis` en une page (`page` lignes au plus, sinon toutes) ; `panne` remplace chaque réponse ; `appels` note les `depuis`. */
export function siteDuJournal(lignes: () => LigneDuJournal[], panne?: Issue<JournalLu>, page?: number) {
  const appels: number[] = [];
  return {
    appels,
    source: SRC,
    async journal(depuis: number): Promise<Issue<JournalLu>> {
      appels.push(depuis);
      if (panne !== undefined) return panne;
      const reste = lignes().filter((l) => l.numero > depuis);
      const rendues = page === undefined ? reste : reste.slice(0, page);
      return { conduite: 'confirmer', valeur: { v: 1, publications: rendues, suite: reste.length > rendues.length } };
    },
  };
}

/**
 * Un dossier `publication/` neuf, C au n° 41 (L(0)) : sa ligne confirmée et son export ; sans C si `sansC`. 07v-5b :
 * `retraits-episodes.json` vide (comme l'amorçage le crée) et, à côté, la sortie de la chaîne (`../output`), sans
 * épisode finalisé, que l'import lit pour l'état assemblé. `d` : le dossier à garnir (PR-07c, celui du banc de
 * `bancEnvoi`, pour que l'atelier publie et récupère dans le même dossier).
 */
export function dossierAvecC(sansC = false, ids?: { envoi: string; approbation: string }, c: Lignes = L(0), d = join(mkdtempSync(join(tmpdir(), 'recuperer-')), 'publication')): string {
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{},"jusqua":0,"source":"${SRC}","v":1}\n`);
  mkdirSync(join(d, '..', 'output', 'pipeline'), { recursive: true });
  writeFileSync(join(d, '..', 'output', 'pipeline', `${SRC}.json`), '{"finalized":[]}\n');
  if (sansC) return d;
  ajouterPublication(d, {
    numero: 41, type: 'complet', motif: 'premiere', base: { numero: 0, empreinte: EMPREINTE_VIDE }, apres: point(41, c), envoiId: ids?.envoi ?? nouvelId('E'),
    approbationId: ids?.approbation ?? nouvelId('A'), cleId: CLE_VENUS, resultat: 'applique', dureeMs: 0, le: iso(T0 - JOUR),
  });
  writeFileSync(join(d, 'exports', '41.export.gz'), ecrireExport(c).compresse);
  return d;
}

/** Le travail de test (07v-5b) et ce qu'il a vu : les appels de l'écrivain (« ecrire 42 », « identifiants 42 ») et les états reçus par la vue. */
export interface TravailDeTest extends Travail { appels: string[]; etats: unknown[] }
/**
 * Le travail de l'import pour les tests (plan § 7.8) : la vue rend `W` (L(0) par défaut, C du dossier) et la présence
 * d'une entité (projetée dans `W` au moment de l'appel, ou nommée dans `presentes`, « table cle » ; `donnees` remplace le
 * tout) ; `Wo` : ce qu'elle rend pour un état dont `retires` est vide (W°, 07v-5c) ; l'écrivain est celui qui refuse
 * (07v-5b), ou celui donné (`ecrivainSur(W)` écrit dans `W`) ; `couper` lève après l'étape nommée (un arrêt de l'import).
 */
export function travailDe(d: string, o: { W?: Lignes; Wo?: Lignes; presentes?: string[]; donnees?: string[]; ecrivain?: EcrivainDeTravail; couper?: string } = {}): TravailDeTest {
  const W = o.W ?? L(0);
  const nommees = new Set(o.donnees ?? o.presentes ?? []);
  const presente = (t: Table, cle: string): boolean => nommees.has(`${t} ${cle}`) || (o.donnees === undefined && W[t].some((l) => l[CLE[t]] === cle));
  const appels: string[] = [];
  const etats: unknown[] = [];
  const ecrivain = o.ecrivain ?? ecrivainNonLivre;
  return {
    appels, etats, sortieChaine: join(d, '..', 'output'), registre: join(d, '..', 'registre-oeuvres.json'), ecrire: () => undefined, liste: () => undefined,
    vue: (etat) => (etats.push(etat), { W: etat.retires.size === 0 && o.Wo !== undefined ? o.Wo : W, presente }),
    ecrivain: {
      ecrire: (plan: PlanImport) => (appels.push(`ecrire ${plan.numero}`), ecrivain.ecrire(plan)),
      identifiants: (plan: PlanImport) => (appels.push(`identifiants ${plan.numero}`), ecrivain.identifiants(plan)),
    },
    apres: (etape) => {
      if (etape === o.couper) throw new Error(`coupé après ${etape}`);
    },
  };
}

/**
 * Un écrivain de test qui écrit le plan dans `W` (plan § 7.8 : le corpus de fixture), comme l'écrivain de 07v-6 l'écrira
 * dans les données : les liens retirés, les champs (l'après, ou le champ ôté), les entités créées ; une entité des
 * données qui n'est pas projetée n'est pas dans `W` : rien n'y change. `oublier` : un champ qu'il n'écrit pas (RECUP-6).
 */
export function ecrivainSur(W: Lignes, o: { oublier?: string } = {}): EcrivainDeTravail {
  return {
    ecrire(plan: PlanImport) {
      for (const v of plan.verdicts) {
        const t = W[v.table];
        const i = t.findIndex((l) => l[CLE[v.table]] === v.cle);
        if (v.quoi === 'retirer-lien' && i >= 0) t.splice(i, 1);
        if (v.quoi === 'creer' && i < 0) t.push({ ...v.creer });
        if (v.quoi !== 'importer' || i < 0) continue;
        const l = { ...t[i] };
        for (const c of v.champs.filter((x) => x.champ !== o.oublier)) {
          if ('apres' in c) l[c.champ] = c.apres;
          else delete l[c.champ];
        }
        t[i] = l;
      }
      return { fait: true, texte: 'écrit dans W' };
    },
    identifiants: () => ({ fait: true, texte: 'rejoués' }),
  };
}

/** Le contexte de `recuperer` sur `d` : le client simulé, des ports de test, l'horloge à T0, le travail de test (`travailDe` par défaut ; `null` : aucun). */
export function contexteDe(d: string, client: Pick<Contexte['client'], 'journal' | 'source'>, travail: Travail | null = travailDe(d)): ContexteRecuperer & { ports: PortsDeTest } {
  return { dossier: d, client: client as Contexte['client'], ports: portsDeTest(), cleId: CLE_VENUS, horloge: () => T0, ...(travail === null ? {} : { travail }) };
}

export interface EnvoiDeTest { envoiId: string; corps: Json; ligne: LigneDuJournal }
/**
 * Un envoi de venus pour `plein` (le corps, son approbation jointe s'il en a une), écrit où la table d'un envoi le
 * met : `envois/` (EV2, EV-R) ou `envois/faits/` avec une ligne de refus (EV4, EV-R3) ; `arrivee`, les lignes de son
 * export ; `refus`, le code de la ligne de refus (avec `lieu: 'envois'`, EV2r).
 */
export function envoiDeVenus(d: string, plein: Json, arrivee: Lignes, o: { lieu?: 'envois' | 'faits'; refus?: string; remet?: number } = {}): EnvoiDeTest {
  const envoiId = nouvelId('E');
  const { approbation, ...corps } = plein as Json & { approbation?: Json };
  const remise = approbation === undefined;
  const lieu = o.lieu ?? 'envois';
  const ou = lieu === 'envois' ? join(d, 'envois') : join(d, 'envois', 'faits');
  mkdirSync(ou, { recursive: true });
  const motif = corps.type === 'lot' ? 'publication' : (corps.motif as string);
  if (!remise) {
    const a = approbation as Json;
    const ligne = {
      approbationId: a.approbationId, le: a.le, methode: a.methode, base: a.base, apres: a.apres, lotSha256: lotSha256(corps as never), resume: a.resume,
      type: corps.type, motif, envoiId, decision: 'utilisee', expireLe: iso(Date.parse(a.le as string) + JOUR),
    };
    ajouterApprobation(d, ligne as LigneApprobation);
  }
  const gz = gzipSync(Buffer.from(canonique(plein), 'utf8'));
  writeFileSync(join(ou, `${envoiId}.corps.gz`), gz);
  writeFileSync(join(ou, `${envoiId}.export.gz`), ecrireExport(arrivee).compresse);
  writeFileSync(join(ou, `${envoiId}.json`), `${canonique({
    v: 1, action: corps.type, motif, base: corps.base, apres: corps.apres, envoiId, corps: { octets: gz.length, sha256: createHash('sha256').update(gz).digest('hex') },
    rangs: { episodes: 0, identifiants: 0 },
    ...(remise ? { remet: o.remet ?? 41 } : { approbationId: (approbation as Json).approbationId, preparation: `${(corps.base as Point).numero}-${lotSha256(corps as never).slice(0, 12)}` }),
  })}\n`);
  if (o.refus !== undefined || lieu === 'faits') {
    ajouterPublication(d, {
      numero: (corps.apres as Point).numero, type: corps.type as 'lot', motif: motif as 'publication', base: corps.base as Point, apres: corps.apres as Point, envoiId,
      ...(remise ? {} : { approbationId: (approbation as Json).approbationId as string }), cleId: CLE_VENUS, resultat: o.refus ?? 'base-en-retard', dureeMs: 1, le: iso(T0 - 60_000),
    });
  }
  return { envoiId, corps: plein, ligne: enLigne(plein, { envoiId }) };
}

/** `etat` d'un site à `n` (`l`), cohérent, sa copie, son instantané et son témoin au même point. */
export function etatA(n: number, l: ReturnType<typeof L>): Issue<EtatLu> {
  const e = point(n, l).empreinte;
  return {
    conduite: 'confirmer',
    valeur: SCHEMA_ETAT.parse({
      v: 1, source: 'un', modele: MODELE, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
      base: { statut: 'lue', numero: n, empreinteEnregistree: e, empreinteRecalculee: e, modele: 1, publieLe: '2026-11-17T12:00:00.000Z', paquetMax: null },
      colonnesEnDesaccord: null, instantane: { numero: n, empreinte: e, origine: 'base', publieLe: null }, copie: { classe: 'lue', numero: n, empreinte: e },
      temoin: { classe: 'lu', numero: n, empreinte: e, envoiId: 'Txxxxxxxxxxxxxxxxxxx1A' }, service: { etat: 'ok', causes: [] },
      limites: { compresse: 1, decompresse: 1, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false,
    }),
  };
}

export async function verifierSur(d: string, lignes: LigneDuJournal[], nB: [number, ReturnType<typeof L>], panne?: Issue<JournalLu>) {
  const site = siteDuJournal(() => lignes, panne);
  const client = { ...site, etat: async () => etatA(...nB), envoyer: async () => { throw new Error('aucun envoi attendu'); } };
  const ctx = contexteDe(d, client as never);
  const r = await verifier({ ...ctx, url: 'http://127.0.0.1:9', ecrire: () => undefined });
  return { r, vues: ctx.ports.vues, salon: ctx.ports.salon, comptes: ctx.ports.comptes, appels: site.appels };
}

/** Un identifiant de la forme de `nouvelId`, au rang fixe `n` : les octets d'une fixture ne dépendent pas de l'ordre des tests (PR-07b-6, T1-1). */
export const idFixe = (p: string, n: number): string => `${p.padEnd(21 - String(n).length, 'x')}${n}A`;

/**
 * PR-07b-7, tranche 7.1 (HISTO-1, et la fixture `ecoute/historique-200.json`) : 35 publications confirmées, n° 41 à 75, dans `d` ;
 * la n° 43 est une remise (sans approbation), la n° 42 vient du poste (importée, sa clé, son approbation `importee`) ; la n° 45
 * est refusée, puis confirmée sous le même envoi (D45 : la dernière fait foi) ; la n° 76, refusée, ne l'est jamais.
 */
export function deposerHistorique(d: string): void {
  const pt = (n: number): Point => ({ numero: n, empreinte: n.toString(16).padStart(64, '0') });
  for (let n = 41; n <= 76; n += 1) {
    const remise = n === 43;
    const poste = n === 42;
    const [envoiId, approbationId, le] = [idFixe('E', n), idFixe('A', n), iso(T0 + n * 60_000)];
    const type = remise ? ('complet' as const) : ('lot' as const);
    const motif = remise ? ('remise' as const) : ('publication' as const);
    if (!remise) {
      ajouterApprobation(d, {
        approbationId, le, methode: poste ? 'poste' : 'ui', base: pt(n - 1), apres: pt(n), lotSha256: pt(n + 1000).empreinte, resume: poste ? `lot du poste n° ${n}` : `lot n° ${n}`,
        type, motif, envoiId, decision: poste ? 'importee' : 'utilisee', expireLe: le,
      });
    }
    const ligne = { numero: n, type, motif, base: pt(n - 1), apres: pt(n), envoiId, ...(remise ? {} : { approbationId }), cleId: poste ? 'poste-2026-11' : CLE_VENUS, dureeMs: 1, le, ...(poste ? { importee: true as const } : {}) };
    if (n === 45 || n === 76) ajouterPublication(d, { ...ligne, resultat: 'base-en-retard' });
    if (n !== 76) ajouterPublication(d, { ...ligne, resultat: 'applique' });
  }
}

/**
 * PR-07b-7, tranche 7.1 (RETOUR-1, et les fixtures `ecoute/retour-*.json`) : C au n° 42 (L(0)), après la n° 41 (L(1)), leurs exports ;
 * e5, en ligne à la 41 et retiré depuis (`retraits-episodes.json`) : un retour à la 41 le fait revenir, et le retire de nouveau.
 */
export function dossierDeRetour(): string {
  const d = dossierAvecC(true);
  const vide = { numero: 0, empreinte: EMPREINTE_VIDE };
  for (const [n, l, base] of [[41, L(1), vide], [42, L(0), point(41, L(1))]] as const) {
    ajouterPublication(d, {
      numero: n, type: n === 41 ? 'complet' : 'lot', motif: n === 41 ? 'premiere' : 'publication', base, apres: point(n, l), envoiId: idFixe('E', n), approbationId: idFixe('A', n),
      cleId: CLE_VENUS, resultat: 'applique', dureeMs: 0, le: iso(T0 - (50 - n) * 60_000),
    });
    writeFileSync(join(d, 'exports', `${n}.export.gz`), ecrireExport(l).compresse);
  }
  writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{"e5":{"etat":"retire","le":"${iso(T0 - JOUR)}","motif":"doublon"}},"jusqua":0,"source":"${SRC}","v":1}\n`);
  return d;
}

/** Un `fetch` du site qui ne sert qu'`etat`, au n° `n` (`l`) : la préparation d'un retour ne demande rien d'autre au site. */
export const fetchEtat = (n: number, l: Lignes): typeof fetch => (async (url: string | URL | Request) => {
  if (!String(url).endsWith('/etat')) throw new TypeError('fetch failed');
  return new Response(JSON.stringify((etatA(n, l) as { valeur: EtatLu }).valeur), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
