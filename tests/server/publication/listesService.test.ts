/**
 * Le service des listes que le site sert (plan PR-LISTES, L-6 et la table du démarrage au § 4 ;
 * 31/12/2026) : la base simulée, les minuteries de test (F15), un vrai dossier de données. Le dépôt
 * par la route : `routes.test.ts` ; la page et l'ETag : `../catalogue/capture.test.ts` ; la vraie
 * base : `tests/bdd/routesBase.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deposerListes } from '../../../src/server/publication/depot.ts';
import type { Recu } from '../../../src/server/publication/guichet.ts';
import { creerServiceListes } from '../../../src/server/publication/listes.ts';
import type { ServiceListes } from '../../../src/server/publication/listes.ts';
import { fausseBase, requetes } from '../../bdd/fauxPool.ts';
import { horlogeDeTest } from '../catalogue/serviceAides.ts';
import { listesEssai, sha256 } from './aidesGuichet.ts';

/** Des listes d'essai sous le nom `nom` : le texte reçu, son SHA-256, l'objet. */
const version = (nom: string) => {
  const listes = listesEssai();
  listes.toutes.nom = nom;
  const texte = JSON.stringify(listes);
  return { listes, texte, sha256: sha256(Buffer.from(texte)) };
};
type Version = ReturnType<typeof version>;
const [A, B, C] = [version('A'), version('B'), version('C')];
const court = (v: Version): string => v.sha256.slice(0, 8);
const ligne = (v: Version) => ({ sha256: v.sha256, contenu: v.texte });
const copieDe = (v: { sha256: string; texte: string }): string => JSON.stringify({ sha256: v.sha256, contenu: v.texte });
const SHA = 'SELECT IF(SHA2(contenu, 256) = sha256, sha256, NULL) AS sha256 FROM listes WHERE source_id = ?';
const CONTENU = 'SELECT sha256, contenu FROM listes WHERE source_id = ?';
const coupee = (): Error => Object.assign(new Error('coupée'), { code: 'ECONNREFUSED' });
/** Laisse finir tout ce qui n'attend ni la base ni le disque. */
const microtaches = () => new Promise((r) => setImmediate(r));

let dossier: string;
let arreter: (() => void) | undefined;
beforeEach(() => { dossier = mkdtempSync(join(tmpdir(), 'reco-listes-')); });
afterEach(() => {
  arreter?.();
  arreter = undefined;
  rmSync(dossier, { recursive: true, force: true });
});
const chemin = (): string => join(dossier, 'listes.json');
const copie = (): string | undefined => (existsSync(chemin()) ? readFileSync(chemin(), 'utf8') : undefined);

/** Une porte : `demandee` dit que la requête est partie, `ouvrir` la laisse répondre. */
function porte() {
  let ouvrir!: () => void;
  let partie!: () => void;
  const ouverte = new Promise<void>((r) => { ouvrir = r; });
  const demandee = new Promise<void>((r) => { partie = r; });
  return { ouvrir, partie, ouverte, demandee };
}

function monter(o: { ligne?: { sha256: string; contenu: string }; copie?: string; permises?: boolean; renommer?: typeof rename } = {}) {
  if (o.copie !== undefined) writeFileSync(chemin(), o.copie);
  const table = { ligne: o.ligne, permises: o.permises ?? true, retenir: undefined as { sql: string; porte: ReturnType<typeof porte> } | undefined, reponse: undefined as unknown[] | undefined };
  const h = horlogeDeTest();
  const { base, pool } = fausseBase((sql, valeurs) => {
    if (sql.startsWith('SET ')) return [];
    if ((sql !== SHA && sql !== CONTENU) || valeurs[0] !== 'un') return new Error(`requête inattendue : ${sql}`);
    if (table.reponse) return table.reponse;
    const l = table.ligne;
    const lignes = l === undefined ? [] : sql === SHA ? [{ sha256: sha256(Buffer.from(l.contenu)) === l.sha256 ? l.sha256 : null }] : [l];
    if (table.retenir?.sql !== sql) return lignes;
    // La relecture lente : ce qu'elle a lu part d'ici, sa réponse arrive à l'ouverture.
    const p = table.retenir.porte;
    table.retenir = undefined;
    p.partie();
    return p.ouverte.then(() => lignes);
  });
  const journal = { infos: [] as string[], erreurs: [] as string[], lever: false };
  const service = creerServiceListes({
    base, source: 'un', donnees: { env: { RECO_DONNEES_DIR: dossier }, fs: o.renommer && { rename: o.renommer } },
    service: { publicationsPermises: () => table.permises }, minuteries: h.minuteries,
    journal: {
      info: (m) => {
        if (journal.lever) throw new TypeError('le journal lève');
        journal.infos.push(m);
      },
      erreur: (m, e) => void journal.erreurs.push(`${m} | ${(e as Error).message}`),
    },
  });
  arreter = () => service.arreter();
  return { h, pool, table, journal, service, servie: () => service.capture()?.sha256 ?? null };
}

describe('PR-LISTES L-6 : le démarrage, ligne à ligne', () => {
  it('LSV-1 : base et ligne : servies et copiées après la migration, figées, une seule valeur ; le contenu relu seulement quand le SHA diffère, une ligne de journal par changement', async () => {
    const m = monter({ ligne: ligne(A) });
    expect([m.service.capture(), m.h.enAttente()]).toEqual([null, [0]]);
    await m.h.avancer(0);
    const vue = m.service.capture();
    expect(vue).toEqual({ listes: A.listes, sha256: A.sha256 });
    expect([Object.isFrozen(vue), Object.isFrozen(vue?.listes.toutes)]).toEqual([true, true]);
    expect([copie(), m.h.enAttente()]).toEqual([copieDe(A), [60_000]]);
    await m.h.avancer(60_000);
    expect(m.service.capture()).toBe(vue);
    expect(requetes(m.pool).filter((s) => s.includes('listes'))).toEqual([SHA, CONTENU, SHA]);
    expect(m.journal.infos).toEqual([`[listes] lues dans la base ; servies : ${court(A)}`]);
    m.table.ligne = ligne(B);
    await m.h.avancer(60_000);
    expect([m.servie(), copie()]).toEqual([B.sha256, copieDe(B)]);
    expect(m.journal.infos.slice(1)).toEqual([`[listes] lues dans la base ; servies : ${court(B)}`]);
  });

  it('LSV-2 : la copie est servie dès la création, puis la ligne de la base l’emporte et la copie est refaite', async () => {
    const m = monter({ ligne: ligne(B), copie: copieDe(A) });
    expect(m.servie()).toBe(A.sha256);
    await m.h.avancer(0);
    expect([m.servie(), copie()]).toEqual([B.sha256, copieDe(B)]);
    expect(m.journal.infos).toEqual([`[listes] copie locale servie : ${court(A)}`, `[listes] lues dans la base ; servies : ${court(B)}`]);
    // La copie abîmée en marche : refaite à la relecture suivante.
    writeFileSync(chemin(), 'abîmée');
    await m.h.avancer(60_000);
    expect(copie()).toBe(copieDe(B));
  });

  it('LSV-3 : base jointe sans ligne : la copie, ou ce qui est servi, reste ; rien n’est écrit en base', async () => {
    const m = monter({ copie: copieDe(A) });
    await m.h.avancer(120_000);
    expect([m.servie(), copie()]).toEqual([A.sha256, copieDe(A)]);
    expect(requetes(m.pool).filter((s) => s.includes('listes'))).toEqual([SHA, SHA, SHA]);
    expect(m.journal.infos).toEqual([`[listes] copie locale servie : ${court(A)}`, `[listes] aucune ligne dans la base ; servies : ${court(A)}`]);
    m.table.ligne = ligne(B);
    await m.h.avancer(60_000);
    m.table.ligne = undefined;
    await m.h.avancer(60_000);
    expect([m.servie(), copie()]).toEqual([B.sha256, copieDe(B)]);
  });

  it('LSV-4 : base injoignable : la copie, un nouvel essai toutes les 30 s, une seule ligne ; revenue, ses listes', async () => {
    const m = monter({ ligne: ligne(B), copie: copieDe(A) });
    m.pool.echecPrise = coupee();
    await m.h.avancer(0);
    expect([m.servie(), m.h.enAttente()]).toEqual([A.sha256, [30_000]]);
    await m.h.avancer(60_000);
    expect(m.journal.infos.slice(1)).toEqual([`[listes] la base ne se lit pas (base : injoignable (ECONNREFUSED)) ; servies : ${court(A)}`]);
    m.pool.echecPrise = undefined;
    await m.h.avancer(30_000);
    expect([m.servie(), m.h.enAttente()]).toEqual([B.sha256, [60_000]]);
  });

  it('LSV-5 : la base pas encore prête (migration non faite) : la copie, aucune requête, un essai toutes les 30 s ; prête, ses listes', async () => {
    const m = monter({ ligne: ligne(B), copie: copieDe(A), permises: false });
    await m.h.avancer(60_000);
    expect([m.servie(), requetes(m.pool), m.h.enAttente()]).toEqual([A.sha256, [], [30_000]]);
    expect(m.journal.infos.slice(1)).toEqual([`[listes] la base n’est pas encore prête ; servies : ${court(A)}`]);
    m.table.permises = true;
    await m.h.avancer(30_000);
    expect(m.servie()).toBe(B.sha256);
  });

  it.each([
    ['pas de copie', undefined, []],
    ['pas du JSON', '{ abîmée', ['[listes] copie locale illisible (pas du JSON)']],
    ['un SHA-256 qui n’est pas le sien', copieDe({ sha256: A.sha256, texte: B.texte }), ['[listes] copie locale illisible (sha256)']],
    ['un contenu hors schéma', copieDe({ sha256: sha256(Buffer.from('{}')), texte: '{}' }), ['[listes] copie locale illisible (schema)']],
    ['null', 'null', ['[listes] copie locale illisible (pas du JSON)']],
    ['un dossier à sa place', null, ['[listes] copie locale illisible (EISDIR)']],
  ])('LSV-6 : ni base ni copie lisible (%s) : aucune liste, et le journal le dit', async (_nom, contenu, lignes) => {
    if (contenu === null) mkdirSync(chemin());
    const m = monter({ copie: contenu ?? undefined });
    m.pool.echecPrise = coupee();
    await m.h.avancer(0);
    expect(m.service.capture()).toBeNull();
    expect(m.journal.infos).toEqual([...lignes, '[listes] la base ne se lit pas (base : injoignable (ECONNREFUSED)) ; aucune liste servie']);
  });

  it('LSV-7 : une ligne de la base au SHA-256 faux ou hors schéma n’est jamais servie ni copiée, et se dit une fois', async () => {
    const m = monter({ ligne: { sha256: B.sha256, contenu: `${B.texte} ` }, copie: copieDe(A) });
    await m.h.avancer(60_000);
    expect([m.servie(), copie()]).toEqual([A.sha256, copieDe(A)]);
    m.table.ligne = { sha256: sha256(Buffer.from('{}')), contenu: '{}' };
    await m.h.avancer(120_000);
    expect([m.servie(), copie()]).toEqual([A.sha256, copieDe(A)]);
    expect(m.journal.infos.slice(1)).toEqual([
      `[listes] ligne de la base refusée (sha256) ; servies : ${court(A)}`,
      `[listes] ligne de la base refusée (schema) ; servies : ${court(A)}`,
    ]);
  });
});

describe('PR-LISTES L-6 : le dépôt, la base puis la mémoire puis la copie', () => {
  it('LSV-8 : l’ordre ; une base qui refuse laisse la mémoire et la copie', async () => {
    const vus: unknown[] = [];
    const m = monter({ ligne: ligne(A), renommer: async (de, vers) => { vus.push(['copie', m.servie()]); await rename(de, vers); } });
    await m.h.avancer(0);
    vus.length = 0;
    await expect(m.service.deposer(async () => { throw new TypeError('la base refuse'); }, B)).rejects.toThrow('la base refuse');
    expect([m.servie(), copie(), vus]).toEqual([A.sha256, copieDe(A), []]);
    const rendu = await m.service.deposer(async () => { vus.push(['base', m.servie(), copie() === copieDe(A)]); return 'écrit'; }, B);
    expect(rendu).toBe('écrit');
    expect(vus).toEqual([['base', A.sha256, true], ['copie', B.sha256]]);
    expect([m.servie(), copie()]).toEqual([B.sha256, copieDe(B)]);
  });

  it('LSV-9 : une copie qui ne s’écrit pas : le dépôt réussit, une ligne au journal, refaite à la relecture suivante', async () => {
    let panne = false;
    const m = monter({ ligne: ligne(A), renommer: async (de, vers) => { if (panne) throw new Error('EACCES'); await rename(de, vers); } });
    await m.h.avancer(0);
    panne = true;
    await m.service.deposer(async () => { m.table.ligne = ligne(B); }, B);
    await m.h.avancer(60_000);
    expect([m.servie(), copie()]).toEqual([B.sha256, copieDe(A)]);
    expect(m.journal.erreurs).toEqual(['[listes] la copie locale ne s’écrit pas | EACCES']);
    panne = false;
    await m.h.avancer(60_000);
    expect(copie()).toBe(copieDe(B));
    // Une nouvelle panne se redit.
    panne = true;
    await m.service.deposer(async () => undefined, C);
    expect(m.journal.erreurs).toHaveLength(2);
  });

  it('LSV-10 : un dépôt pendant une relecture lente : la relecture commencée avant ne remet jamais l’ancienne valeur', async () => {
    const m = monter({ ligne: ligne(A) });
    await m.h.avancer(0);
    m.table.ligne = ligne(B);
    const lente = porte();
    m.table.retenir = { sql: CONTENU, porte: lente };
    const tour = m.h.avancer(60_000);
    await lente.demandee;
    const depot = m.service.deposer(async () => { m.table.ligne = ligne(C); }, C);
    await microtaches();
    lente.ouvrir();
    await Promise.all([tour, depot]);
    expect([m.servie(), copie()]).toEqual([C.sha256, copieDe(C)]);
  });
});

describe('PR-LISTES L-6 : l’arrêt et les défauts', () => {
  it('LSV-11 : arreter avant le premier tour retire la minuterie', () => {
    const m = monter({ ligne: ligne(A) });
    m.service.arreter();
    expect(m.h.enAttente()).toEqual([]);
  });

  it('LSV-12 : arreter pendant une relecture : rien n’est adopté, copié ni replanifié', async () => {
    const m = monter({ ligne: ligne(A) });
    const lente = porte();
    m.table.retenir = { sql: SHA, porte: lente };
    const tour = m.h.avancer(0);
    await lente.demandee;
    m.service.arreter();
    lente.ouvrir();
    await tour;
    expect([m.service.capture(), copie(), m.h.enAttente(), m.journal.infos]).toEqual([null, undefined, [], []]);
  });

  it('LSV-13 : une base fermée par l’arrêt pendant la prise : aucune ligne de journal', async () => {
    const m = monter();
    const lente = porte();
    m.pool.attentePrise = lente.ouverte;
    m.pool.echecPrise = coupee();
    const tour = m.h.avancer(0);
    await microtaches();
    m.service.arreter();
    lente.ouvrir();
    await tour;
    expect([m.journal.infos, m.h.enAttente()]).toEqual([[], []]);
  });

  it('LSV-14 : un défaut inattendu d’un tour ne rejette rien, se dit une fois, et la relecture continue', async () => {
    const m = monter({ ligne: ligne(A) });
    m.journal.lever = true;
    await m.h.avancer(0);
    m.table.ligne = ligne(B);
    await m.h.avancer(60_000);
    expect(m.h.enAttente()).toEqual([60_000]);
    expect(m.journal.erreurs).toEqual(['[listes] erreur inattendue de la relecture | le journal lève']);
    // Une erreur qui n'est pas de la base, levée pendant la lecture : dite comme telle, pas comme une base injoignable.
    m.journal.lever = false;
    await m.h.avancer(60_000);
    m.table.reponse = Object.defineProperty([], 0, { get: () => { throw new TypeError('la réponse lève'); } });
    await m.h.avancer(60_000);
    expect(m.journal.erreurs.slice(1)).toEqual(['[listes] erreur inattendue de la relecture | la réponse lève']);
    expect([m.servie(), m.h.enAttente()]).toEqual([B.sha256, [60_000]]);
  });

  it('LSV-15 : un dépôt qu’une erreur étrangère à la base arrête : elle remonte, jamais dite comme un refus de la base', async () => {
    const { base } = fausseBase(() => []);
    const infos: string[] = [];
    const recu = { enveloppe: { corps: { sha256: A.sha256 } }, octets: Buffer.from(A.texte), longueur: Buffer.byteLength(A.texte) } as unknown as Recu;
    const listes = { deposer: async () => { throw new TypeError('le service lève'); } } as unknown as ServiceListes;
    const ctx = { base, source: 'un', maintenant: () => 0, journal: { info: (m: string) => void infos.push(m), erreur: () => undefined }, listes };
    await expect(deposerListes(recu, ctx)).rejects.toThrow('le service lève');
    expect(infos).toEqual([]);
  });
});
