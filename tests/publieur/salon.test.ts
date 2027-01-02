/**
 * Les alertes du publieur au salon Matrix (plan PR-07v § 3 et § 7 ; PR07v-D20, D47, D161, D162) : ALERT-1 (la
 * ligne d'`alertes.jsonl` avant l'appel ; un appel en échec se journalise, la commande continue ; aucun appel
 * réseau, le `fetch` injecté), ALERT-2 (l'en-tête du publieur, que la purge des signalements ne rédige pas) et
 * RYTHME (la table du journal § 21.1.0 : une alerte qui dure part à son apparition, à un texte changé, puis au
 * plus une fois par 24 h, sur une horloge injectée, F15). Les textes attendus sont écrits à la main (F6).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireRythme, portAlertes, rythmer, salonMatrix } from '../../src/publieur/alertes.ts';
import { lever } from '../../src/publieur/blocages.ts';
import { ENTETE_SIGNALEMENT, estNotificationAEffacer } from '../../src/server/retention-matrix.mjs';

const ENV = { RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.invalid', RECO_MATRIX_TOKEN: 'jeton-de-test', RECO_MATRIX_ROOM: '!salon:exemple.invalid' };
const T = Date.parse('2026-11-19T12:00:00.000Z');
const H = 3_600_000;

let d: string;
let erreurs: string[];
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'salon-'));
  erreurs = [];
});
afterEach(() => rmSync(d, { recursive: true, force: true }));
const ecrire = (l: string): void => void erreurs.push(l);
const lignes = (): string[] => (existsSync(join(d, 'alertes.jsonl')) ? readFileSync(join(d, 'alertes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).texte) : []);

describe('ALERT-1 : la ligne d’abord, puis le salon ; un échec du salon se journalise', () => {
  it('ALERT-1 : au moment de l’appel, la ligne est dans alertes.jsonl ; le message est un m.notice du salon de RECO_MATRIX_ROOM ; fini attend l’appel', async () => {
    const vus: { url: string; corps: unknown; lignes: string[] }[] = [];
    const salon = salonMatrix(ENV, (async (url: string, init: RequestInit) => {
      vus.push({ url, corps: JSON.parse(init.body as string), lignes: lignes() });
      return new Response('{}', { status: 200 });
    }) as typeof fetch, ecrire);
    expect(portAlertes(d, () => T, ecrire, salon.envoyer).signaler('remise', 'la publication n° 41 remise')).toBe(true);
    await salon.fini();
    expect(vus).toEqual([{ url: expect.stringMatching(/^https:\/\/matrix\.exemple\.invalid\/_matrix\/client\/v3\/rooms\/!salon%3Aexemple\.invalid\/send\/m\.room\.message\//), corps: { msgtype: 'm.notice', body: 'Publication — remise : la publication n° 41 remise' }, lignes: ['la publication n° 41 remise'] }]);
    expect(erreurs).toEqual([]);
  });

  it('ALERT-1 (F4, F8) : une panne du réseau et un 500 : chacun au journal d’erreurs, avec sa raison et l’alerte ; signaler rend vrai, la ligne reste ; une alerte qui ne s’écrit pas ne part pas', async () => {
    let n = 0;
    // Le 500 d'abord : une réponse HTTP en erreur ne rend pas le salon muet (T2-8), la panne du réseau vient après.
    const salon = salonMatrix(ENV, (async () => {
      n += 1;
      if (n === 2) throw new TypeError('fetch failed');
      return new Response('{}', { status: 500 });
    }) as typeof fetch, ecrire);
    const port = portAlertes(d, () => T, ecrire, salon.envoyer);
    expect([port.signaler('remise', 'un'), port.signaler('leve', 'deux')]).toEqual([true, true]);
    expect(portAlertes(d, () => Number.NaN, ecrire, salon.envoyer).signaler('remise', 'trois')).toBe(false);
    await salon.fini();
    expect([n, lignes()]).toEqual([2, ['un', 'deux']]);
    expect(erreurs).toEqual([
      '[publieur] alerte non écrite dans alertes.jsonl (Invalid time value) : remise : trois',
      '[publieur] alerte non envoyée au salon Matrix (Matrix : HTTP 500) : Publication — remise : un',
      '[publieur] alerte non envoyée au salon Matrix (Matrix : le serveur ne répond pas, cause TypeError) : Publication — leve : deux',
    ]);
  });

  it('ALERT-1 : sans RECO_MATRIX_* complètes, aucun appel, rien au journal d’erreurs ; auSalon faux : la ligne seule', async () => {
    let n = 0;
    const compter = (async () => ((n += 1), new Response('{}'))) as typeof fetch;
    const sans = salonMatrix({ ...ENV, RECO_MATRIX_TOKEN: undefined }, compter, ecrire);
    portAlertes(d, () => T, ecrire, sans.envoyer).signaler('remise', 'un');
    await sans.fini();
    const avec = salonMatrix(ENV, compter, ecrire);
    portAlertes(d, () => T, ecrire, avec.envoyer).signaler('remise', 'deux', false);
    await avec.fini();
    expect([n, lignes(), erreurs]).toEqual([0, ['un', 'deux'], []]);
  });
});

describe('R-2 (D168) : les envois d’une commande partent l’un après l’autre, dans l’ordre de leur ligne', () => {
  const tours = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
  };

  it('R-2 : le salon répond au premier après plusieurs tours de boucle : le second ne part qu’à sa réponse ; chaque promesse reste celle de son envoi (D164) : le premier parti, le second refusé', async () => {
    const trace: string[] = [];
    let rang = 0;
    const salon = salonMatrix(ENV, (async (_u: string, init: RequestInit) => {
      const texte = JSON.parse(init.body as string).body as string;
      rang += 1;
      trace.push(`début ${texte}`);
      if (rang === 1) await tours(3);
      trace.push(`fin ${texte}`);
      return new Response('{}', { status: rang === 2 ? 500 : 200 });
    }) as typeof fetch, ecrire);
    const suivis: Promise<boolean | null>[] = [];
    const port = portAlertes(d, () => T, ecrire, salon.envoyer);
    port.signaler('remise', 'un', true, (p) => void suivis.push(p));
    port.signaler('remise', 'deux', true, (p) => void suivis.push(p));
    expect(await Promise.all(suivis)).toEqual([true, false]);
    await salon.fini();
    expect(trace).toEqual(['début Publication — remise : un', 'fin Publication — remise : un', 'début Publication — remise : deux', 'fin Publication — remise : deux']);
  });

  it('R2.3b, S5 et S7 : une borne dépassée rend null et dit « non confirmée », jamais « non envoyée » ; l’envoi suivant, lui, n’est pas parti', async () => {
    let appels = 0;
    const salon = salonMatrix(ENV, (async () => {
      appels += 1;
      throw new DOMException('délai', 'TimeoutError');
    }) as typeof fetch, ecrire);
    expect(await Promise.all([salon.envoyer('un'), salon.envoyer('deux')])).toEqual([null, false]);
    expect([appels, erreurs]).toEqual([1, [
      '[publieur] alerte non confirmée au salon Matrix, peut-être reçue (Matrix : le serveur ne répond pas, cause TimeoutError) : un',
      '[publieur] alerte non envoyée au salon Matrix (le salon ne répond pas : un envoi de cette commande a échoué) : deux',
    ]]);
  });

  it('R2.3b, D164 : pour le rythme, un envoi incertain ne compte pas comme parti : la vérification suivante le redit', async () => {
    const salon = salonMatrix(ENV, (async () => { throw new DOMException('délai', 'TimeoutError'); }) as typeof fetch, ecrire);
    const r = rythmer(d, portAlertes(d, () => T, ecrire, salon.envoyer), {}, T);
    r.port('defaut').signaler('remise', 'un');
    await r.clore();
    expect(lireRythme(d)).toEqual({});
  });

  it('R-2 (D138) : lever, l’effacement qui échoue : « levé par toi » arrive au salon avant sa correction, même quand le salon met plus de temps à répondre au premier', async () => {
    const recus: string[] = [];
    let rang = 0;
    const salon = salonMatrix(ENV, (async (_u: string, init: RequestInit) => {
      rang += 1;
      if (rang === 1) await tours(3);
      recus.push(JSON.parse(init.body as string).body);
      return new Response('{}');
    }) as typeof fetch, ecrire);
    const f = join(d, 'BLOQUE-RECUPERATION');
    writeFileSync(f, '');
    const reel = portAlertes(d, () => T, ecrire, salon.envoyer);
    // Le fichier devient un dossier entre l'alerte et l'effacement : celui-ci échoue, et sa correction suit l'alerte (blocages.test.ts, T2-5).
    const alertes = { signaler: (cause: string, texte: string) => (texte.endsWith('levé par toi') && (rmSync(f), mkdirSync(f)), reel.signaler(cause, texte)) };
    expect(lever(d, 'BLOQUE-RECUPERATION', alertes).fait).toBe(false);
    await salon.fini();
    expect(recus).toEqual(['Publication — leve : BLOQUE-RECUPERATION levé par toi', 'Publication — leve : BLOQUE-RECUPERATION n’est pas levé : son effacement échoue (ERR_FS_EISDIR) ; il reste posé']);
  });

  it('T2-8 (D173) : un salon muet (le réseau en panne) : cinq alertes, un seul appel ; les quatre autres comptent en échec, au journal, et leurs lignes restent', async () => {
    let appels = 0;
    const salon = salonMatrix(ENV, (async () => (appels += 1, Promise.reject(new TypeError('fetch failed')))) as typeof fetch, ecrire);
    const port = portAlertes(d, () => T, ecrire, salon.envoyer);
    const suivis: Promise<boolean | null>[] = [];
    for (const n of ['un', 'deux', 'trois', 'quatre', 'cinq']) port.signaler('remise', n, true, (p) => void suivis.push(p));
    expect(await Promise.all(suivis)).toEqual([false, false, false, false, false]);
    await salon.fini();
    expect([appels, lignes()]).toEqual([1, ['un', 'deux', 'trois', 'quatre', 'cinq']]);
    expect(erreurs).toEqual([
      '[publieur] alerte non envoyée au salon Matrix (Matrix : le serveur ne répond pas, cause TypeError) : Publication — remise : un',
      ...['deux', 'trois', 'quatre', 'cinq'].map((n) => `[publieur] alerte non envoyée au salon Matrix (le salon ne répond pas : un envoi de cette commande a échoué) : Publication — remise : ${n}`),
    ]);
  });

  it('T2-8 : une réponse HTTP en erreur n’est pas un salon muet : l’alerte suivante part', async () => {
    let appels = 0;
    const salon = salonMatrix(ENV, (async () => new Response('{}', { status: (appels += 1) === 1 ? 429 : 200 })) as typeof fetch, ecrire);
    expect(await Promise.all([salon.envoyer('un'), salon.envoyer('deux')])).toEqual([false, true]);
    expect(appels).toBe(2);
  });

  // R2T1-4 (revue 07b-R2, 24/11 ; PR07bR-2.T1-b) : un relais qui répond 502 ou 504 a pu remettre le message avant de répondre.
  it.each([502, 504])('PR07bR-2.T1-b : une réponse %i rend null, dit « non confirmée », et ne cite ni adresse ni salon', async (statut) => {
    const salon = salonMatrix(ENV, (async () => new Response('{}', { status: statut })) as typeof fetch, ecrire);
    expect(await salon.envoyer('un')).toBeNull();
    expect(erreurs).toEqual([`[publieur] alerte non confirmée au salon Matrix, peut-être reçue (Matrix : HTTP ${statut}) : un`]);
    expect(erreurs.join('')).not.toMatch(/matrix\.exemple|!salon|https?:/i);
  });

  // R2T2-2 (revue 07b-R2, tour 2, 24/11) : choix gardé, un relais en panne ne reçoit pas de rafale ; la vérification suivante reprend.
  it('R2T2-2 : après un 502, les envois suivants de la commande ne partent pas, comme après un délai', async () => {
    let appels = 0;
    const salon = salonMatrix(ENV, (async () => new Response('{}', { status: (appels += 1) === 1 ? 502 : 200 })) as typeof fetch, ecrire);
    expect(await Promise.all([salon.envoyer('un'), salon.envoyer('deux'), salon.envoyer('trois')])).toEqual([null, false, false]);
    expect(appels).toBe(1);
    expect(erreurs).toEqual([
      '[publieur] alerte non confirmée au salon Matrix, peut-être reçue (Matrix : HTTP 502) : un',
      ...['deux', 'trois'].map((n) => `[publieur] alerte non envoyée au salon Matrix (le salon ne répond pas : un envoi de cette commande a échoué) : ${n}`),
    ]);
  });

  it.each([500, 403, 503, 429])('PR07bR-2.T1-b : une réponse %i reste un refus net, « non envoyée »', async (statut) => {
    const salon = salonMatrix(ENV, (async () => new Response('{}', { status: statut })) as typeof fetch, ecrire);
    expect(await salon.envoyer('un')).toBe(false);
    expect(erreurs).toEqual([`[publieur] alerte non envoyée au salon Matrix (Matrix : HTTP ${statut}) : un`]);
  });
});

describe('ALERT-2 : l’en-tête du publieur (D47)', () => {
  it('ALERT-2 : chaque message commence par « Publication — », jamais par l’en-tête des signalements, et la purge ne le rédige pas, même avec « Par : » dans son texte', async () => {
    const corps: string[] = [];
    const salon = salonMatrix(ENV, (async (_u: string, init: RequestInit) => (corps.push(JSON.parse(init.body as string).body), new Response('{}'))) as typeof fetch, ecrire);
    portAlertes(d, () => T, ecrire, salon.envoyer).signaler('service', 'le service du site signale « copie » : un motif\nPar : quelqu’un');
    await salon.fini();
    expect(corps).toEqual(['Publication — service : le service du site signale « copie » : un motif\nPar : quelqu’un']);
    expect([corps[0].startsWith(ENTETE_SIGNALEMENT), estNotificationAEffacer({ body: corps[0] })]).toEqual([false, false]);
    // Le témoin de la garde : la même alerte sous l'en-tête des signalements serait rédigée.
    expect(estNotificationAEffacer({ body: `${ENTETE_SIGNALEMENT}${corps[0].slice('Publication'.length)}` })).toBe(true);
  });
});

describe('RYTHME (D161, D162) : une alerte qui dure part au salon à son apparition, à un texte changé, puis au plus une fois par 24 h', () => {
  /** Une vérification à `t` : les alertes `dites` (famille, cause, texte) passent par le rythme ; rend celles qui partent au salon. */
  async function verification(t: number, dites: [string, string, string][], o: { ecrite?: boolean; garder?: string } = {}): Promise<string[]> {
    const salon: string[] = [];
    const port = { signaler: (cause: string, texte: string, auSalon?: boolean) => (o.ecrite !== false && auSalon !== false && salon.push(`${cause} : ${texte}`), o.ecrite !== false) };
    const r = rythmer(d, port, lireRythme(d), t);
    for (const [famille, cause, texte] of dites) expect(r.port(famille).signaler(cause, texte)).toBe(o.ecrite !== false);
    if (o.garder !== undefined) r.garder(o.garder);
    await r.clore();
    return salon;
  }
  const V2B: [string, string, string] = ['ligne', 'temoin', 'vérification (V2b) : le témoin'];

  it('RYTHME : l’apparition part ; redite 10 min puis 23 h 59 plus tard, non ; à 24 h, oui ; le compte des 24 h repart de cet envoi', async () => {
    expect(await verification(T, [V2B])).toEqual(['temoin : vérification (V2b) : le témoin']);
    expect(await verification(T + H / 6, [V2B])).toEqual([]);
    expect(await verification(T + 24 * H - 1, [V2B])).toEqual([]);
    expect(await verification(T + 24 * H, [V2B])).toEqual(['temoin : vérification (V2b) : le témoin']);
    expect(await verification(T + 48 * H - 1, [V2B])).toEqual([]);
    expect(JSON.parse(readFileSync(join(d, 'rythme.json'), 'utf8'))).toEqual({ v: 1, envoyees: { 'ligne:temoin': { texte: 'vérification (V2b) : le témoin', le: T + 24 * H } } });
  });

  it('RYTHME : un texte changé part ; une vérification sans l’alerte la retire : sa réapparition part, même 10 min après', async () => {
    await verification(T, [V2B]);
    expect(await verification(T + H / 6, [['ligne', 'temoin', 'vérification (V2b) : un autre témoin']])).toEqual(['temoin : vérification (V2b) : un autre témoin']);
    expect(await verification(T + H / 3, [])).toEqual([]);
    expect(lireRythme(d)).toEqual({});
    expect(await verification(T + H / 2, [V2B])).toEqual(['temoin : vérification (V2b) : le témoin']);
  });

  it('RYTHME : les familles ne se mêlent pas (la même cause dans deux familles) ; garder(ligne) garde ses clés sans réponse d’etat, pas celles des autres familles', async () => {
    expect(await verification(T, [V2B, ['reprise', 'temoin', 'la reprise s’arrête']])).toEqual(['temoin : vérification (V2b) : le témoin', 'temoin : la reprise s’arrête']);
    expect(await verification(T + H / 6, [['compte', 'injoignable', 'le site est injoignable']], { garder: 'ligne' })).toEqual(['injoignable : le site est injoignable']);
    expect(Object.keys(lireRythme(d)).sort()).toEqual(['compte:injoignable', 'ligne:temoin']);
    expect(await verification(T + H / 3, [V2B])).toEqual([]);
  });

  it('RYTHME (F4, F8) : une alerte qui ne s’écrit pas ne part pas et n’est pas notée : nouvelle, elle part à la suivante ; déjà partie, elle garde son heure', async () => {
    expect(await verification(T, [V2B], { ecrite: false })).toEqual([]);
    expect(existsSync(join(d, 'rythme.json'))).toBe(false);
    expect(await verification(T + H / 6, [V2B])).toEqual(['temoin : vérification (V2b) : le témoin']);
    expect(await verification(T + 24 * H, [V2B], { ecrite: false })).toEqual([]);
    expect(lireRythme(d)).toEqual({ 'ligne:temoin': { texte: 'vérification (V2b) : le témoin', le: T + H / 6 } });
  });

  it('RYTHME (D163 retouchée, D164) : le salon en panne à l’apparition d’une alerte qui dure, puis revenu : elle part à la vérification suivante, pas 24 h plus tard ; son renvoi des 24 h en panne repart à la suivante', async () => {
    let panne = true;
    const recus: string[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      if (panne) throw new TypeError('fetch failed');
      recus.push(JSON.parse(init.body as string).body);
      return new Response('{}');
    }) as typeof fetch;
    /** Une vérification à `t` par les ports réels : la ligne, le rythme, le salon de `f`. */
    const tour = async (t: number): Promise<void> => {
      const salon = salonMatrix(ENV, f, ecrire);
      const r = rythmer(d, portAlertes(d, () => t, ecrire, salon.envoyer), lireRythme(d), t);
      r.port(V2B[0]).signaler(V2B[1], V2B[2]);
      await r.clore();
      await salon.fini();
    };
    const message = 'Publication — temoin : vérification (V2b) : le témoin';
    await tour(T);
    expect([recus, lireRythme(d), erreurs]).toEqual([[], {}, [`[publieur] alerte non envoyée au salon Matrix (Matrix : le serveur ne répond pas, cause TypeError) : ${message}`]]);
    panne = false;
    await tour(T + H / 6);
    await tour(T + H / 3);
    expect([recus, lireRythme(d)]).toEqual([[message], { 'ligne:temoin': { texte: V2B[2], le: T + H / 6 } }]);
    panne = true;
    await tour(T + H / 6 + 24 * H);
    expect(lireRythme(d)).toEqual({ 'ligne:temoin': { texte: V2B[2], le: T + H / 6 } });
    panne = false;
    await tour(T + H / 3 + 24 * H);
    expect(recus).toEqual([message, message]);
  });

  it('R-6 (D169) : sans les RECO_MATRIX_*, une alerte qui dure n’est pas notée partie : les variables posées en cours de route, elle part à la vérification suivante, pas 24 h plus tard', async () => {
    const recus: string[] = [];
    const f = (async (_u: string, init: RequestInit) => (recus.push(JSON.parse(init.body as string).body), new Response('{}'))) as typeof fetch;
    const tour = async (t: number, env: Record<string, string | undefined>): Promise<void> => {
      const salon = salonMatrix(env, f, ecrire);
      const r = rythmer(d, portAlertes(d, () => t, ecrire, salon.envoyer), lireRythme(d), t);
      r.port(V2B[0]).signaler(V2B[1], V2B[2]);
      await r.clore();
      await salon.fini();
    };
    await tour(T, { ...ENV, RECO_MATRIX_TOKEN: undefined });
    expect([recus, existsSync(join(d, 'rythme.json')), erreurs]).toEqual([[], false, []]);
    await tour(T + H / 6, ENV);
    expect([recus, lireRythme(d)]).toEqual([['Publication — temoin : vérification (V2b) : le témoin'], { 'ligne:temoin': { texte: V2B[2], le: T + H / 6 } }]);
  });

  it('T2-1 (D172) : deux défauts du client de même cause dans une vérification, trois vérifications : chacun part à son apparition, un défaut dit deux fois ne part qu’une fois, aucun ne repart avant 24 h', async () => {
    const A = 'etat : 400 hors-table : un';
    const B = 'lot : 400 hors-table : deux';
    const tour = async (t: number): Promise<string[]> => {
      const salon: string[] = [];
      const port = { signaler: (cause: string, texte: string, auSalon?: boolean) => (auSalon !== false && salon.push(`${cause} : ${texte}`), true) };
      const r = rythmer(d, port, lireRythme(d), t);
      for (const texte of [A, B, A]) expect(r.port('client', true).signaler('defaut', texte)).toBe(true);
      await r.clore();
      return salon;
    };
    expect(await tour(T)).toEqual([`defaut : ${A}`, `defaut : ${B}`]);
    expect(await tour(T + H / 6)).toEqual([]);
    expect(await tour(T + H / 3)).toEqual([]);
    expect(await tour(T + 24 * H)).toEqual([`defaut : ${A}`, `defaut : ${B}`]);
    expect(lireRythme(d)).toEqual({ [`client:defaut:${A}`]: { texte: A, le: T + 24 * H }, [`client:defaut:${B}`]: { texte: B, le: T + 24 * H } });
  });

  it('T2-1 : une alerte de famille ordinaire dite deux fois dans une vérification ne part qu’une fois ; la clé du texte d’un défaut qui n’est plus redit s’efface', async () => {
    expect(await verification(T, [V2B, V2B])).toEqual(['temoin : vérification (V2b) : le témoin']);
    const r = rythmer(d, { signaler: () => true }, lireRythme(d), T + H / 6);
    r.port('client', true).signaler('defaut', 'un');
    await r.clore();
    expect(Object.keys(lireRythme(d))).toEqual(['client:defaut:un']);
  });

  it('F17 : rythme.json hors schéma : lireRythme arrête en le nommant (F4) ; absent : aucun', () => {
    expect(lireRythme(d)).toEqual({});
    writeFileSync(join(d, 'rythme.json'), '{"v":1,"envoyees":{"ligne:x":{"texte":"t"}}}\n');
    expect(() => lireRythme(d)).toThrow(/^rythme\.json : illisible ou hors de son schéma$/);
  });
});
