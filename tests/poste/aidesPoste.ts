/**
 * Le banc des tests du poste qui parlent au site (publication, reprise, `etat`) : une clé jetable, le vrai client
 * scellé, et un faux `fetch` qui répond dans les formes du site (`SCHEMA_ETAT` par `etatA`, les refus par leur code).
 * Sorti de `publication.test.ts` pour que `reprise.test.ts` joue sur le même site (F2).
 */
import { Buffer } from 'node:buffer';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterAll, expect } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../../src/lib/catalog/plafonds.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { corriger } from '../../src/poste/corriger.ts';
import { ecrirePoste, fichiersDuPoste } from '../../src/poste/dossier.ts';
import { clientDuPoste } from '../../src/poste/lecture.ts';
import { approuverSurLePoste, contexteDuPoste, envoyerSurLePoste, preparer } from '../../src/poste/publication.ts';
import type { Demande, Preparee, Saisie } from '../../src/poste/publication.ts';
import { QUESTION_SOLDER } from '../../src/poste/reprise.ts';
import { QUESTION_HUIT } from '../../src/poste/revenir.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import type { Point } from '../../src/publieur/registres.ts';
import type { EtatLu, JournalLu } from '../../src/publieur/reponses.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';
import { etatA } from '../publieur/aidesRecuperer.ts';
import { portsDeTest } from '../publieur/portsDeTest.ts';
import { ecrireCle, PHRASE } from '../publieur/siteDeTest.ts';

const racine = mkdtempSync(join(tmpdir(), 'poste-site-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
const cle = ecrireCle(racine, 'jetable').fichier;
let rang = 0;

export const POSTE = { url: 'http://poste.test', cleId: 'poste-2026-11', source: 'un' };
export const LIMITES = { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX, mesure: null, mesureMalFormee: false };
export const JOUR = 86_400_000;

export function etatDe(p: Point, plus: Partial<EtatLu> = {}): EtatLu {
  const v = (etatA(0, L(0)) as { valeur: EtatLu }).valeur;
  const base = { ...v.base, numero: p.numero, empreinteEnregistree: p.empreinte, empreinteRecalculee: p.empreinte } as EtatLu['base'];
  return { ...v, base, instantane: { numero: p.numero, empreinte: p.empreinte, origine: 'base', publieLe: null }, limites: LIMITES, ...plus };
}

/**
 * Le faux site : `etat` au point courant ; un envoi appliqué le fait avancer, sauf si `reponse` en décide autrement.
 * `etat` et `journal` remplacent la réponse de ces routes ; `journal` reçoit la requête (son `depuis` est dans
 * l'enveloppe) et rend par défaut une page vide et finie. `export` sert, parmi `lignes`, celles du point courant, ou une
 * panne si aucune n'y correspond.
 */
export function siteDeTest(depart: Point) {
  const s = {
    point: depart, plus: {} as Partial<EtatLu>, envois: 0, etats: 0, exports: 0, lignes: [L(0), L(1)] as Lignes[],
    reponse: undefined as undefined | (() => Response), etat: undefined as undefined | (() => Response), journal: undefined as undefined | ((init: RequestInit) => Response),
    export: undefined as undefined | (() => Response),
  };
  const f = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/etat')) {
      s.etats += 1;
      return s.etat?.() ?? Response.json(etatDe(s.point, s.plus));
    }
    if (url.endsWith('/export')) {
      s.exports += 1;
      const l = s.lignes.find((x) => empreinte(x) === s.point.empreinte);
      return s.export?.() ?? (l === undefined ? panne() : new Response(ecrireExport(l).compresse, {
        headers: { 'content-type': 'application/gzip', 'x-reco-numero': String(s.point.numero), 'x-reco-empreinte': s.point.empreinte },
      }));
    }
    if (url.endsWith('/journal')) return s.journal?.(init) ?? Response.json({ v: 1, suite: false, publications: [] });
    s.envois += 1;
    if (s.reponse !== undefined) return s.reponse();
    const env = JSON.parse(Buffer.from((init.headers as Record<string, string>)['X-Reco-Enveloppe'], 'base64url').toString('utf8')) as { apres: Point };
    s.point = env.apres;
    return Response.json({ resultat: 'applique', numero: env.apres.numero, empreinte: env.apres.empreinte, copie: 'ecrite', instantane: 'servi' });
  }) as unknown as typeof fetch;
  return { s, fetch: f };
}
export const panne = (): Response => new Response('indisponible', { status: 503 });
export const refusDuSite = (status: number, erreur: string, plus: Record<string, unknown> = {}) => (): Response =>
  Response.json({ erreur, message: 'message du site \u001b[2J', ...plus }, { status });

/** Avant chacun des prochains envois, une autre publication (`suite`, dans l'ordre) passe, et l'envoi prend un 409 `code`. */
export function devance(b: Banc, suite: Lignes[], code = 'depart'): void {
  b.site.s.reponse = () => {
    const l = suite.shift() as Lignes;
    if (suite.length === 0) b.site.s.reponse = undefined;
    b.site.s.point = point(b.site.s.point.numero + 1, l);
    b.site.s.lignes.push(l);
    return refusDuSite(409, code)();
  };
}

/** Un dossier du poste avec sa clé, le site au départ, et la demande de `corriger` (lot) ou de `revenir` (retour). */
export function banc(type: 'lot' | 'complet' = 'lot') {
  rang += 1;
  const d = join(racine, `d${rang}`);
  mkdirSync(d, { recursive: true });
  copyFileSync(cle, fichiersDuPoste(d).cle);
  const depart = type === 'lot' ? point(43, L(0)) : point(44, L(1));
  const site = siteDeTest(depart);
  const horloge = { t: T0 };
  const o = { dossier: d, poste: POSTE, ports: portsDeTest(), horloge: () => horloge.t, fetch: site.fetch };
  const ctx = contexteDuPoste(o, clientDuPoste({ ...o, phrase: PHRASE }));
  const etat = etatDe(depart);
  const demande: Demande = type === 'lot'
    ? { type, etat, depart, resume: 'corriger : 1 modification', lignesDepart: L(0), arrivee: L(1) }
    : { type, etat, depart, resume: 'revenir au n° 43', arrivee: L(0), numero: 45 };
  return { d, o, ctx, demande, site, horloge };
}
export type Banc = ReturnType<typeof banc>;

/** Un clavier de terminal qui a déjà reçu `phrase` ; `ecrit` garde ce que la commande écrit. */
export function saisie(mot = 'publier', phrase = PHRASE): Saisie & { demandes: number; ecrit: string[] } {
  const entree = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode: () => entree });
  entree.write(`${phrase}\r`);
  const ecrit: string[] = [];
  const s = { demandes: 0, ecrit, entree, ecrire: (t: string) => void ecrit.push(t), terminal: { estTerminal: true, demander: async () => ((s.demandes += 1), mot) } };
  return s;
}
export const prepare = (b: Banc): Extract<Preparee, { issue: 'preparee' }> => preparer(b.ctx, b.demande) as Extract<Preparee, { issue: 'preparee' }>;
export async function approuve(b: Banc) {
  const r = await approuverSurLePoste(b.o, prepare(b), saisie());
  if (r.issue !== 'approuvee') throw new Error(`attendu approuvée : ${JSON.stringify(r)}`);
  return r;
}

/** Un envoi du n° 44 laissé en suspens par une coupure après `etape` ; rend aussi son identifiant et son `envois/<id>`. */
export async function enSuspens(etape: Etape, type: 'lot' | 'complet' = 'lot') {
  const b = banc(type);
  const r = await approuve(b);
  const apres = (x: Etape): void => { if (x === etape) throw new Error('coupure du test'); };
  await expect(envoyerSurLePoste({ ...r.ctx, apres }, r.approbation)).rejects.toThrow('coupure du test');
  const id = r.approbation.envoiId;
  return { ...b, r, id, envoi: (s: string) => join(chemins(b.d).envois, `${id}${s}`) };
}

export type Page = { suite: boolean; publications: unknown[] };
/** Une ligne du journal du site ; son contenu n'est pas du base64 : la table S ne le décode pas. */
export const duJournal = (numero: number, envoiId: string, apres: Point = point(numero, L(1))) => ({
  numero, type: 'lot', motif: 'publication', base: point(numero - 1, L(0)), apres, cleId: 'atelier', envoiId,
  emisLe: null, recuLe: null, ajouts: 0, modifications: 0, retraits: 0, contenu: 'pas du base64 !',
});
/** Un envoi du n° 44 en suspens, le site à `ou`, et son journal : la page de chaque `depuis` (une absente : panne). */
export async function depasse(ou: Point, pages: Record<number, Page | ((b: { id: string; d: string }) => Page)>) {
  const b = await enSuspens('marque');
  b.site.s.point = ou;
  const depuis: number[] = [];
  b.site.s.journal = (init) => {
    const n = depuisDe(init);
    depuis.push(n);
    const p = pages[n];
    return p === undefined ? panne() : Response.json({ v: 1, ...(typeof p === 'function' ? p(b) : p) });
  };
  return { ...b, depuis };
}
/** Le `depuis` d'une requête `journal`, lu dans son enveloppe. */
const depuisDe = (init: RequestInit): number =>
  (JSON.parse(Buffer.from((init.headers as Record<string, string>)['X-Reco-Enveloppe'], 'base64url').toString('utf8')) as { depuis: number }).depuis;

type LigneJournal = JournalLu['publications'][number];
/** La ligne du journal d'un corps (`lot`, `complet` des aides du catalogue), compressé et encodé ici, jamais par le code testé (F6). */
export function auJournal(corps: Record<string, unknown>, plus: Partial<LigneJournal> = {}): LigneJournal {
  const apres = corps.apres as Point;
  const a = corps.approbation as { approbationId: string } | undefined;
  return {
    numero: apres.numero, type: corps.type as 'lot' | 'complet', motif: corps.type === 'lot' ? 'publication' : (corps.motif as string), base: corps.base as Point, apres,
    cleId: 'atelier', envoiId: `envoi-${apres.numero}`, ...(a === undefined ? {} : { approbationId: a.approbationId }), emisLe: null, recuLe: null,
    ajouts: 0, modifications: 0, retraits: 0, contenu: gzipSync(Buffer.from(canonique(corps), 'utf8')).toString('base64'), ...plus,
  };
}
/** Le journal du site : les lignes de numéro plus grand que `depuis`, `taille` par page ; rend la liste des `depuis` demandés. */
export function servirJournal(b: Banc, lignes: LigneJournal[], taille = 100): number[] {
  const depuis: number[] = [];
  b.site.s.journal = (init) => {
    const n = depuisDe(init);
    depuis.push(n);
    const reste = lignes.filter((l) => l.numero > n);
    return Response.json({ v: 1, suite: reste.length > taille, publications: reste.slice(0, taille) });
  };
  return depuis;
}

export type Mots = { publier?: string; solder?: string; huit?: string; phrase2?: string; aPublier?: () => void | Promise<void> };
type Commande = (o: Omit<Banc['o'], 'poste'>, s: Saisie) => Promise<number>;
/** `corriger` sur `b` avec ce fichier ; le terminal répond `mots`, et met la seconde phrase au clavier avant « publier ». */
export async function lancer(b: Pick<Banc, 'd' | 'o'>, fichier: unknown[] | string, mots: Mots = {}, phrase = PHRASE) {
  const chemin = join(b.d, 'corrections.jsonl');
  if (typeof fichier !== 'string') writeFileSync(chemin, `${fichier.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return lancerCommande(b, (o, s) => corriger(typeof fichier === 'string' ? fichier : chemin, o, s), mots, phrase);
}
/** Une commande du poste (`corriger`, `revenir`) sur `b`, au terminal de `lancer` ; `poste.json` est `b.o.poste`. */
export async function lancerCommande(b: Pick<Banc, 'd' | 'o'>, commande: Commande, mots: Mots = {}, phrase = PHRASE) {
  ecrirePoste(b.d, b.o.poste);
  const s = saisie('publier', phrase);
  const questions: string[] = [];
  s.terminal = {
    estTerminal: true,
    demander: async (q: string) => {
      questions.push(q);
      // Une boucle sans fin de la commande (une mutation) échoue ici, pas sur le délai du test.
      if (questions.length > 8) throw new Error('borne du test : la commande redemande sans fin');
      if (q === QUESTION_SOLDER) return mots.solder;
      if (q === QUESTION_HUIT) return mots.huit;
      await mots.aPublier?.();
      s.entree.write(`${mots.phrase2 ?? PHRASE}\r`);
      return mots.publier ?? 'publier';
    },
  };
  const { poste: _p, ...o } = b.o;
  const code = await commande(o, s);
  return { code, questions, texte: s.ecrit.join(''), lignes: s.ecrit.join('').trimEnd().split('\n') };
}
