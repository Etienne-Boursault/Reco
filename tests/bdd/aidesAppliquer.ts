/**
 * Les aides des tests d'`appliquer` (PR-07-2, plan § 5.2) : un banc (le
 * contexte, son horloge injectée, un faux service, le journal gardé, un
 * dossier de données neuf), la remise à zéro de la base, et la fabrique des
 * envois, passés par le vrai guichet (`controlerRequete` puis `lireCorps`,
 * scellés par `crypto.sign` dans `aidesGuichet.ts`, jamais par le code testé).
 *
 * Les lots se calculent par `calculerLot`, les renvois complets par
 * `completLibre` ; l'attendu d'une arrivée est l'empreinte de ses lignes,
 * écrites dans le test (F6). Aucune horloge réelle (F15).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import mysql from 'mysql2/promise';
import { empreinte, TABLES } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { calculerLot, differences } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { vignettesDesignees } from '../../src/lib/catalog/vignettesPublication.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lireTextes } from '../../src/server/bdd/lecture.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { dossierVignettes } from '../../src/server/catalogue/donneesSite.ts';
import type { OptionsDonnees } from '../../src/server/catalogue/donneesSite.ts';
import type { Rechargement } from '../../src/server/catalogue/service.ts';
import { appliquer, creerFileCopie } from '../../src/server/publication/appliquer.ts';
import type { ContexteApplication, Envoi, Resultat } from '../../src/server/publication/appliquer.ts';
import { Refus } from '../../src/server/publication/refus.ts';
import type { BaseDeTest } from './base.ts';
import { citationL, completLibre, episodeL, lignes, SRC } from '../catalog/lignesFixture.ts';
import { avecCorps, contexte, recevoir, VENUS } from '../server/publication/aidesGuichet.ts';
import type { Simulee } from '../server/publication/aidesGuichet.ts';

type Json = Record<string, unknown>;
export type Point = { numero: number; empreinte: string };
export const T0 = Date.parse('2026-11-17T12:00:00.000Z');
export const iso = (t: number): string => new Date(t).toISOString();
export const point = (numero: number, l: Lignes): Point => ({ numero, empreinte: empreinte(l) });

/** Le catalogue de base, plus `k` épisodes cités (e5, e6…) : L(0) à 41, L(1) à 42, L(2) à 43 dans les tests. */
export function L(k: number): Lignes {
  const base = lignes();
  const plus = Array.from({ length: k }, (_, i) => `e${i + 5}`);
  return lignes({
    episodes: [...base.episodes, ...plus.map((g) => episodeL(g))],
    citations: [...base.citations, ...plus.map((g, i) => citationL(`c${i + 5}`, 'b', g))],
  });
}

let rang = 0;
/** Un identifiant d'envoi ou d'approbation neuf, canonique (22 caractères, le dernier `A`). */
export function nouvelId(prefixe = 'E'): string {
  rang += 1;
  const n = String(rang);
  return `${prefixe.padEnd(21 - n.length, 'x')}${n}A`;
}

export interface Banc {
  ctx: ContexteApplication;
  horloge: { t: number };
  service: { servi: number; permises: boolean; rechargement: Rechargement | Error; recharges: Point[] };
  journal: { infos: string[]; erreurs: string[] };
  o: OptionsDonnees;
  dossier: string;
  fermer(): void;
}

/** Le contexte d'`appliquer` sur `base` : horloge à `T0`, un faux service, un dossier de données neuf. */
export function banc(base: Base, plus: Partial<ContexteApplication> = {}, source = SRC): Banc {
  const dossier = mkdtempSync(join(tmpdir(), 'appliquer-'));
  const o: OptionsDonnees = { env: { RECO_DONNEES_DIR: dossier } };
  const horloge = { t: T0 };
  const service: Banc['service'] = { servi: 0, permises: true, rechargement: { statut: 'refuse', motif: 'faux service' }, recharges: [] };
  const journal = { infos: [] as string[], erreurs: [] as string[] };
  const ctx: ContexteApplication = {
    base, source, modele: MODELE, donnees: o, file: creerFileCopie(source, o), maintenant: () => horloge.t,
    service: {
      numeroServiMax: () => service.servi,
      publicationsPermises: () => service.permises,
      async recharger(c) {
        service.recharges.push(c);
        if (service.rechargement instanceof Error) throw service.rechargement;
        return service.rechargement;
      },
    },
    journal: { info: (m) => void journal.infos.push(m), erreur: (m, e) => void journal.erreurs.push(`${m} : ${String(e)}`) },
    ...plus,
  };
  return { ctx, horloge, service, journal, o, dossier, fermer: () => rmSync(dossier, { recursive: true, force: true }) };
}

/** Des octets rangés sous leur SHA-256 dans le dossier des vignettes du site, comme un dépôt (PR10-D5) ; rend le SHA-256. */
export function ranger(o: OptionsDonnees, octets: Buffer): string {
  const sha256 = createHash('sha256').update(octets).digest('hex');
  mkdirSync(dossierVignettes(o.env), { recursive: true });
  writeFileSync(join(dossierVignettes(o.env), sha256), octets);
  return sha256;
}

/** Les vignettes que désigne `l`, lues sous leur nom dans `depuis` et rangées pour le site : sans elles, un envoi est refusé (PR10-D6). */
export function rangerVignettes(o: OptionsDonnees, l: Lignes, depuis: string): void {
  for (const v of vignettesDesignees(l.episodes)) ranger(o, readFileSync(join(depuis, v.nom)));
}

/** La base remise à `l` au numéro `numero`, journaux vidés. */
export async function remettre(base: Base, l: Lignes, numero: number): Promise<void> {
  await viderSource(base, SRC);
  await insererLignes(base, SRC, l);
  await poserEtat(base, SRC, { numero, empreinte: empreinte(l), modele: 1 }, new Date(T0 - 3_600_000));
  await avecConnexion(base, async (s) => {
    await s.requete('DELETE FROM publications');
    await s.requete('DELETE FROM quarantaine');
  });
}

/** La ligne d'état, et les comptes des journaux. */
export async function etatDeLaBase(base: Base): Promise<{ etat: Point & { mis_a_jour: string; modele: number }; publications: number; quarantaine: number }> {
  return avecConnexion(base, async (s) => {
    const [e] = await s.requete('SELECT numero, empreinte, modele, mis_a_jour FROM publication_etat WHERE source_id = ?', [SRC]);
    const [p] = await s.requete('SELECT COUNT(*) AS n FROM publications');
    const [q] = await s.requete('SELECT COUNT(*) AS n FROM quarantaine');
    return { etat: e as Point & { mis_a_jour: string; modele: number }, publications: p.n as number, quarantaine: q.n as number };
  });
}

/** Les lignes de quarantaine, leur contenu décompressé en texte. */
export async function quarantaines(base: Base): Promise<{ motif: string; envoi_id: string; contenu: string }[]> {
  const lignes = await avecConnexion(base, (s) => s.requete('SELECT motif, envoi_id, contenu FROM quarantaine ORDER BY id'));
  return lignes.map((l) => ({ motif: l.motif as string, envoi_id: l.envoi_id as string, contenu: gunzipSync(l.contenu as Buffer).toString('utf8') }));
}

export interface OptionsEnvoi {
  envoiId?: string;
  /** L'approbation : jointe par défaut, à l'heure `le` ; `false` la retire ; un objet la remplace en partie. */
  approbation?: boolean | Json;
  le?: number;
  cle?: string;
  emisLe?: number;
  /** La source du corps et de l'enveloppe (`SRC` par défaut). */
  source?: string;
}

/** L'approbation d'un corps, liée à ses deux points et à son `lotSha256`. */
export function approuver(corps: Json, o: OptionsEnvoi = {}): Json {
  const a = { approbationId: nouvelId('A'), le: iso(o.le ?? T0), methode: 'cli', base: corps.base, apres: corps.apres, lotSha256: lotSha256(corps as never), resume: 'Un envoi.' };
  return { ...corps, approbation: { ...a, ...(typeof o.approbation === 'object' ? o.approbation : {}) } };
}

/** Le lot de `depart` à `arrivee`, parti de `base`, approuvé sauf demande contraire. */
export function lot(depart: Lignes, arrivee: Lignes, base: Point, evenements: unknown[] = [], o: OptionsEnvoi = {}): Json {
  // Toutes les tables ouvertes aux retraits massifs : les petits catalogues des tests perdent vite 25 % (PR03-D22).
  const r = calculerLot({ depart, arrivee, etat: { retires: new Set(), dejaPublies: new Set(), finalises: new Set() }, evenements, base, source: SRC, retraitsMassifs: [...TABLES] });
  if (r.corps === undefined) throw new Error(`lot : des bloquants (${r.bloquants.map((b) => `${b.regle} ${b.message}`).join(' ; ')})`);
  return o.approbation === false ? (r.corps as unknown as Json) : approuver(r.corps as unknown as Json, o);
}

/**
 * Un lot assemblé de `differences`, sans les gardes du constructeur (le registre, les sorties
 * d'épisodes) : les événements hostiles qu'il refuserait, et qu'il faut porter jusqu'au site.
 */
export function lotBrut(depart: Lignes, arrivee: Lignes, base: Point, evenements: unknown[] = [], o: OptionsEnvoi = {}): Json {
  const d = differences(depart, arrivee);
  const corps = { v: 1, type: 'lot', modele: MODELE, source: SRC, base, apres: { numero: base.numero + 1, empreinte: empreinte(arrivee) }, changements: d.changements, evenements, resume: d.resume };
  return o.approbation === false ? corps : approuver(corps, o);
}

/** Le renvoi complet de `l` au motif, au départ et au numéro voulus ; approuvé sauf une remise. */
export function complet(l: Lignes, motif: 'premiere' | 'migration' | 'retour' | 'remise', base: Point, numero: number, o: OptionsEnvoi = {}): Json {
  const c = completLibre(l, motif, base, numero, o.source) as unknown as Json;
  return o.approbation === false || (motif === 'remise' && o.approbation === undefined) ? c : approuver(c, o);
}

/** La requête scellée qui porte `corps` compressé, l'enveloppe accordée au corps (les routes de PR-07-3 l'envoient aussi). */
export function scellerEnvoi(corps: Json, o: OptionsEnvoi = {}): Simulee {
  const a = corps.approbation as Json | undefined;
  const plus = {
    source: corps.source, base: corps.base, apres: corps.apres, motif: corps.type === 'lot' ? 'publication' : corps.motif,
    approbationId: a?.approbationId, envoiId: o.envoiId ?? nouvelId(), emisLe: iso(o.emisLe ?? T0),
    cleId: o.cle ?? VENUS,
  };
  return avecCorps(corps.type as string, corps, plus, 'gzip', o.cle ?? VENUS);
}

/** Le corps reçu par le vrai guichet : l'enveloppe accordée au corps, scellée, puis lue. */
export async function recu(corps: Json, o: OptionsEnvoi = {}): Promise<Envoi> {
  const emisLe = o.emisLe ?? T0;
  const r = await recevoir(scellerEnvoi(corps, o), corps.type as string, contexte({ maintenant: () => emisLe }));
  if (r instanceof Refus) throw new Error(`recu : le guichet refuse (${r.statut} ${r.code} ${JSON.stringify(r.champs)})`);
  return r as Envoi;
}

/** Le résultat lu « applique 42 ecrite servi », « deja-applique 42 inchangee », ou « 409 depart ». */
export function issue(r: Resultat | Refus): string {
  if (r instanceof Refus) return `${r.statut} ${r.code}`;
  return r.resultat === 'applique' ? `applique ${r.numero} ${r.copie} ${r.instantane}` : `deja-applique ${r.numero} ${r.copie}`;
}

/** Applique `corps` reçu sous `o` dans le banc. */
export async function publier(b: Banc, corps: Json, o: OptionsEnvoi = {}): Promise<{ envoi: Envoi; r: Resultat | Refus }> {
  const envoi = await recu(corps, o);
  return { envoi, r: await appliquer(envoi, b.ctx) };
}

/** Tout ce qu'un refus ne doit pas toucher : les lignes, la ligne d'état, les journaux, le témoin et la copie, en octets. */
export async function photo(base: Base, b: Banc): Promise<string> {
  const textes = await avecConnexion(base, (s) => lireTextes(s, SRC));
  const dossier = join(b.dossier, 'publication');
  const fichiers = existsSync(dossier) ? readdirSync(dossier).sort().map((f) => `${f}:${readFileSync(join(dossier, f)).toString('base64')}`) : [];
  return JSON.stringify({ textes: Object.fromEntries(Object.entries(textes).map(([t, l]) => [t, [...(l as string[])].sort()])), base: await etatDeLaBase(base), fichiers });
}

/** Le piège d'un pool : ce qu'une requête lève avant d'être envoyée, ou après avoir été exécutée. */
export interface Piege {
  avant?: (sql: string) => Error | undefined;
  apres?: (sql: string) => Error | undefined;
}

/** Une base de test dont le pool passe chaque requête par `piege` (PANNE-3, PANNE-4, PANNE-6). */
export function basePiegee(bt: BaseDeTest, piege: Piege): Base {
  return bt.ouvrir({
    creerPool: (options) => {
      const pool = mysql.createPool(options);
      return {
        async getConnection() {
          const cx = await pool.getConnection();
          return {
            connection: cx.connection,
            async query(o, valeurs) {
              const e = piege.avant?.(o.sql);
              if (e !== undefined) throw e;
              const r = await cx.query(o, valeurs as unknown[]);
              const e2 = piege.apres?.(o.sql);
              if (e2 !== undefined) throw e2;
              return r as unknown as readonly unknown[];
            },
            release: () => cx.release(),
            destroy: () => cx.destroy(),
          };
        },
        end: () => pool.end(),
      };
    },
  });
}
