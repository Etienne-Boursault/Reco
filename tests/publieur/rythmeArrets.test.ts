/**
 * Les alertes qui se redisent tant que leur cause reste passent par le rythme (plan PR-07v § 3 ; PR07v-D161, D167,
 * D170 ; journal § 21.5.0) : « vérification arrêtée » (un fichier d'état abîmé, famille `arret`), « vecteurs » et les
 * défauts du client (famille `client`) partent au salon à leur apparition, à un texte changé, puis au plus une fois par
 * 24 h, quand la commande est `verifier` (la seule qui se répète toutes les 10 minutes) ; `alertes.jsonl` les garde
 * toutes. Par `principal`, le salon et le site sont des `fetch` injectés, l'horloge est injectée (F15), les attendus
 * sont écrits à la main (F6).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { principal } from '../../src/publieur/principal.ts';
import { ecrireCle } from './siteDeTest.ts';

const T = Date.parse('2026-11-19T12:00:00.000Z');
const MIN = 60_000;
const JOUR = 24 * 60 * MIN;
const MATRIX = { RECO_MATRIX_HOMESERVER: 'https://matrix.exemple.invalid', RECO_MATRIX_TOKEN: 'jeton-de-test', RECO_MATRIX_ROOM: '!salon:exemple.invalid' };

let racine: string;
let d: string;
let salon: string[];
let erreurs: string[];
beforeEach(() => {
  racine = mkdtempSync(join(tmpdir(), 'rythme-arrets-'));
  d = join(racine, 'publication');
  salon = [];
  erreurs = [];
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

function active(): Record<string, string | undefined> {
  const cle = ecrireCle(racine, 'venus');
  return {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(racine, 'editorial'), RECO_PUBLICATION_VERROU: '1', ...MATRIX,
  };
}
/** `principal` à l'instant `t` ; le salon répond 200 et garde ce qu'il reçoit, le site est injoignable sauf si `site` répond. */
function lancer(args: string[], t: number, plus: { site?: () => Response; vecteurs?: { canonique: string; lot: string } } = {}): Promise<number> {
  return principal(args, {
    env: active(), sortie: () => undefined, erreur: (l) => void erreurs.push(l), horloge: () => t, vecteurs: plus.vecteurs,
    fetch: (async (u: string, init?: RequestInit) => {
      if (u.startsWith('https://matrix.exemple.invalid/')) return (salon.push(JSON.parse(init?.body as string).body), new Response('{}'));
      if (plus.site !== undefined) return plus.site();
      throw new TypeError('fetch failed');
    }) as typeof fetch,
  });
}
const verifierA = (t: number, plus: Parameters<typeof lancer>[2] = {}): Promise<number> => lancer(['verifier', '--source', 'un'], t, plus);
const lignesAlertes = (): string[] => (existsSync(join(d, 'alertes.jsonl')) ? readFileSync(join(d, 'alertes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).texte) : []);
const rythme = (): unknown => JSON.parse(readFileSync(join(d, 'rythme.json'), 'utf8'));
function ecart(): { canonique: string; lot: string } {
  mkdirSync(join(racine, 'v'), { recursive: true });
  writeFileSync(join(racine, 'v', 'c.json'), '[]');
  return { canonique: join(racine, 'v', 'c.json'), lot: join(racine, 'v', 'c.json') };
}

describe('R-1 (D167) : « vérification arrêtée » part au salon à son apparition, puis au plus une fois par 24 h', () => {
  const ARRET = 'verification : vérification arrêtée : compteurs.json : illisible ou hors de son schéma';

  it('R-1 : compteurs.json abîmé, trois vérifications de suite : un seul message au salon, trois lignes dans alertes.jsonl, le code 1 chaque fois ; 24 h après, un second ; rythme.json garde la clé arret', async () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'compteurs.json'), 'x');
    for (const t of [T, T + 10 * MIN, T + 20 * MIN]) expect(await verifierA(t)).toBe(1);
    expect([salon, lignesAlertes().length]).toEqual([[`Publication — ${ARRET}`], 3]);
    expect(rythme()).toEqual({ v: 1, envoyees: { 'arret:verification': { texte: 'vérification arrêtée : compteurs.json : illisible ou hors de son schéma', le: T } } });
    expect(await verifierA(T + JOUR - 1)).toBe(1);
    expect(salon).toHaveLength(1);
    expect(await verifierA(T + JOUR)).toBe(1);
    expect(salon).toEqual([`Publication — ${ARRET}`, `Publication — ${ARRET}`]);
  });

  it('R-1 : un arrêt n’efface pas le rythme des autres alertes (garder) ; l’arrêt fini, sa clé s’efface, et un arrêt nouveau repart', async () => {
    mkdirSync(d, { recursive: true });
    const autre = { v: 1, envoyees: { 'ligne:temoin': { texte: 'vérification (V2b) : le témoin', le: T - 3_600_000 } } };
    writeFileSync(join(d, 'rythme.json'), `${JSON.stringify(autre)}\n`);
    writeFileSync(join(d, 'compteurs.json'), 'x');
    expect(await verifierA(T)).toBe(1);
    expect(Object.keys((rythme() as { envoyees: object }).envoyees).sort()).toEqual(['arret:verification', 'ligne:temoin']);
    writeFileSync(join(d, 'compteurs.json'), '{"comptes":{},"v":1}\n');
    expect(await verifierA(T + 10 * MIN)).toBe(0);
    // Le site est injoignable : aucune ligne n'est jugée, la clé de la ligne reste (garder) ; l'arrêt fini, la sienne s'efface.
    expect(rythme()).toEqual({ v: 1, envoyees: autre.envoyees });
    writeFileSync(join(d, 'compteurs.json'), 'x');
    expect(await verifierA(T + 20 * MIN)).toBe(1);
    expect(salon).toHaveLength(2);
  });

  it('R-1, R-14 : rythme.json abîmé : la vérification s’arrête, l’alerte dit le remède et part une fois ; le fichier est recréé, la vérification suivante repart et se tait', async () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'rythme.json'), '{"v":2}\n');
    expect(await verifierA(T)).toBe(1);
    const texte = 'vérification arrêtée : rythme.json : illisible ou hors de son schéma : l’effacer (la vérification le recrée, et chaque alerte qui dure repart alors une fois)';
    expect([salon, erreurs, rythme()]).toEqual([[`Publication — verification : ${texte}`], [`[publieur] rythme.json : illisible ou hors de son schéma : l’effacer (la vérification le recrée, et chaque alerte qui dure repart alors une fois)`], { v: 1, envoyees: { 'arret:verification': { texte, le: T } } }]);
    expect(await verifierA(T + 10 * MIN)).toBe(0);
    expect(salon).toHaveLength(1);
  });

  it('R-1 (D164) : le salon en panne quand l’arrêt apparaît : rien noté, l’arrêt est renvoyé à la vérification suivante, pas 24 h plus tard', async () => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'compteurs.json'), 'x');
    let panne = true;
    const f = (async (u: string, init?: RequestInit) => {
      if (!u.startsWith('https://matrix.exemple.invalid/')) throw new TypeError('fetch failed');
      if (panne) return new Response('{}', { status: 500 });
      salon.push(JSON.parse(init?.body as string).body);
      return new Response('{}');
    }) as typeof fetch;
    const tour = (t: number): Promise<number> => principal(['verifier', '--source', 'un'], { env: active(), sortie: () => undefined, erreur: (l) => void erreurs.push(l), horloge: () => t, fetch: f });
    await tour(T);
    expect([salon, existsSync(join(d, 'rythme.json'))]).toEqual([[], false]);
    panne = false;
    await tour(T + 10 * MIN);
    await tour(T + 20 * MIN);
    expect(salon).toEqual([`Publication — ${ARRET}`]);
  });
});

describe('R-1 (D167) : « vecteurs » et les défauts du client passent par le rythme de la commande verifier ; les autres commandes les disent chaque fois', () => {
  it('R-1 : verifier aux vecteurs en écart, trois fois : code 3, un seul message au salon, trois lignes ; rythme.json garde les clés d’avant et ajoute la clé du texte des vecteurs (D172) ; 24 h après, un second', async () => {
    mkdirSync(d, { recursive: true });
    const avant = { 'ligne:temoin': { texte: 'vérification (V2b) : le témoin', le: T - 3_600_000 } };
    writeFileSync(join(d, 'rythme.json'), `${JSON.stringify({ v: 1, envoyees: avant })}\n`);
    const vecteurs = ecart();
    for (const t of [T, T + 10 * MIN, T + 20 * MIN]) expect(await verifierA(t, { vecteurs })).toBe(3);
    expect(salon).toEqual([expect.stringMatching(/^Publication — vecteurs : \d+ écart\(s\) des vecteurs au démarrage : le publieur ne scelle rien$/)]);
    expect(lignesAlertes()).toHaveLength(3);
    const texte = salon[0].slice('Publication — vecteurs : '.length);
    expect(rythme()).toEqual({ v: 1, envoyees: { ...avant, [`client:vecteurs:${texte}`]: { texte, le: T } } });
    expect(await verifierA(T + JOUR, { vecteurs })).toBe(3);
    expect(salon).toHaveLength(2);
  });

  it('R-1 : le site qui répond hors de sa forme, trois vérifications de suite : un seul message au salon, trois lignes dans alertes.jsonl', async () => {
    for (const t of [T, T + 10 * MIN, T + 20 * MIN]) expect(await verifierA(t, { site: () => new Response('pas du json', { status: 200 }) }), String(t)).toBe(0);
    expect(salon).toHaveLength(1);
    expect(salon[0]).toMatch(/^Publication — defaut : etat : 200 non-json : /);
    expect(lignesAlertes().filter((l) => l.startsWith('etat : 200 '))).toHaveLength(3);
  });

  it('R-1, T2-2 : une autre commande que verifier (publier aux vecteurs en écart) le dit chaque fois, même quand rythme.json porte déjà ce texte à T - 1 h, et n’écrit pas rythme.json', async () => {
    const vecteurs = ecart();
    const publier = (t: number): Promise<number> => lancer(['publier', 'Axxxxxxxxxxxxxxxxxxx1A', '--source', 'un'], t, { vecteurs });
    expect(await publier(T)).toBe(3);
    const texte = /^Publication — vecteurs : (.*)$/.exec(salon[0])?.[1] ?? '';
    expect(texte).toMatch(/^\d+ écart\(s\) des vecteurs au démarrage : le publieur ne scelle rien$/);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'rythme.json'), `${JSON.stringify({ v: 1, envoyees: { [`client:vecteurs:${texte}`]: { texte, le: T - 3_600_000 } } })}\n`);
    const avant = readFileSync(join(d, 'rythme.json'), 'utf8');
    expect(await publier(T + 10 * MIN)).toBe(3);
    expect([salon.length, readFileSync(join(d, 'rythme.json'), 'utf8') === avant]).toEqual([2, true]);
  });

  it('T2-4 : rythme.json devenu un dossier, vecteurs en écart : le code 3 reste, l’alerte part, l’échec d’écriture va au journal d’erreurs avec l’arrêt', async () => {
    mkdirSync(join(d, 'rythme.json'), { recursive: true });
    expect(await verifierA(T, { vecteurs: ecart() })).toBe(3);
    expect(salon).toHaveLength(1);
    // Le texte de l’erreur d’écriture dépend du système (EPERM, EISDIR) : seule sa forme est jugée ; le code 3 et le message des vecteurs restent.
    expect(erreurs).toEqual([expect.stringMatching(/^\[publieur\] rythme\.json non écrit \(.+\) : les vecteurs ne se rejouent pas : /), expect.stringMatching(/^\[publieur\] les vecteurs ne se rejouent pas : /)]);
  });
});
