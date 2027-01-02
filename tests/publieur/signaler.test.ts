/**
 * La commande `signaler connexion --source <id>` (plan PR-07b § 1.7 et § 5.7 ; PR-07b-7, tranche 7.1, 23/11 ; PR07b-D10, D32) :
 * SIGNAL-1, côté publieur : l'alerte écrite dans `alertes.jsonl` par le port réel, de texte fixe, sans adresse ni navigateur
 * (D10), et partie au salon ; hors de l'interrupteur (comme `lever`) ; une alerte qui ne s'écrit pas est un refus dit, au
 * journal d'erreurs comme à la ligne de sortie, jamais un succès muet (F4). Les attendus sont écrits en dur (F6).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { principal } from '../../src/publieur/principal.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { T0 } from '../bdd/aidesAppliquer.ts';

const TEXTE = 'trop de mots de passe faux : l’écran « Publier » a fermé une adresse pour un temps ; elle n’est notée nulle part ; si ce n’était pas toi, change le mot de passe de l’écran';
let d: string;
let sortie: string[];
let erreur: string[];
beforeEach(() => {
  d = join(mkdtempSync(join(tmpdir(), 'signaler-')), 'publication');
  mkdirSync(d);
  sortie = [];
  erreur = [];
});
afterEach(() => rmSync(join(d, '..'), { recursive: true, force: true }));

/** `signaler <cause>`, publication coupée (hors de l'interrupteur), sous la ligne de sortie ; `salon` reçoit les envois au salon. */
async function signaler(cause: string, salon: string[] = [], panne: boolean | Error | Response = false, ports?: Parameters<typeof principal>[1]['ports']): Promise<number> {
  const fetch = (async (_url: string, init: { body: string }) => {
    if (panne instanceof Response) return panne;
    if (panne) throw panne === true ? new Error('le salon ne répond pas') : panne;
    return (salon.push((JSON.parse(init.body) as { body: string }).body), new Response('{"event_id":"$e"}'));
  }) as unknown as typeof globalThis.fetch;
  return principal(['signaler', cause, '--source', 'un'], {
    env: {
      RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_VERROU: '1', RECO_PUBLICATION_SORTIE: 'json',
      RECO_MATRIX_HOMESERVER: 'https://matrix.invalid', RECO_MATRIX_TOKEN: 'jeton', RECO_MATRIX_ROOM: '!salon:invalid',
    },
    sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => T0, fetch, ports,
  });
}
const ligne = () => SCHEMA_SORTIE.parse(JSON.parse(sortie[0]));

describe('SIGNAL-1 (côté publieur) : l’alerte des connexions, de texte fixe (D10)', () => {
  it('écrite dans alertes.jsonl et partie au salon, hors de l’interrupteur ; ni adresse ni navigateur dans le texte', async () => {
    const salon: string[] = [];
    expect(await signaler('connexion', salon)).toBe(0);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8').split('\n').map((l) => (l === '' ? l : JSON.parse(l)))).toEqual([{ le: '2026-11-17T12:00:00.000Z', cause: 'connexion', texte: TEXTE }, '']);
    expect(salon).toEqual([`Publication — connexion : ${TEXTE}`]);
    expect([sortie.length, ligne().issue, ligne().texte, erreur]).toEqual([1, 'fait', 'alerte connexion écrite dans alertes.jsonl', []]);
    // D10 : ni une adresse IPv4 ou IPv6, ni un navigateur.
    expect(TEXTE).not.toMatch(/\d+\.\d+\.\d+\.\d+|[0-9a-f]*:[0-9a-f]*:|mozilla|chrome|safari|firefox|navigateur/i);
  });

  it('une alerte qui ne s’écrit pas (alertes.jsonl est un dossier) : refus (1), dit au journal d’erreurs et à la ligne (F4)', async () => {
    mkdirSync(join(d, 'alertes.jsonl'));
    const salon: string[] = [];
    expect(await signaler('connexion', salon)).toBe(1);
    expect([ligne().issue, ligne().texte]).toEqual(['refus', 'alerte connexion non écrite dans alertes.jsonl : la raison est au journal d’erreurs']);
    expect(erreur).toEqual([expect.stringMatching(/^\[publieur\] alerte non écrite dans alertes\.jsonl \(.+\) : connexion : trop de mots de passe faux/)]);
    expect(salon).toEqual([]);
  });

  it('T1-2 : le salon en panne : refus (1) qui le dit, la ligne d’alertes.jsonl reste écrite, la raison au journal d’erreurs (F8)', async () => {
    expect(await signaler('connexion', [], true)).toBe(1);
    expect([ligne().issue, ligne().texte]).toEqual(['refus', 'alerte connexion écrite dans alertes.jsonl, non envoyée au salon : la raison est au journal d’erreurs']);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8').split('\n').filter((l) => l !== '')).toHaveLength(1);
    expect(erreur.some((l) => l.includes('alerte non envoyée au salon Matrix'))).toBe(true);
  });

  const INCERTAINE = 'alerte connexion écrite dans alertes.jsonl ; l’envoi au salon n’est pas confirmé : elle a peut-être été reçue, la raison est au journal d’erreurs';
  const coupure = (code: string): TypeError => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code }) });

  it.each<[string, Error]>([
    ['S5, la borne de 10 s', new DOMException('délai', 'TimeoutError')],
    ['S6, une connexion coupée', coupure('ECONNRESET')],
  ])('R2.3b, %s : issue « incertaine » (1), sans dire ni reçue ni perdue ; la ligne reste écrite (F8)', async (_nom, panne) => {
    expect(await signaler('connexion', [], panne)).toBe(1);
    expect([ligne().issue, ligne().texte]).toEqual(['incertaine', INCERTAINE]);
    expect(readFileSync(join(d, 'alertes.jsonl'), 'utf8').split('\n').filter((l) => l !== '')).toHaveLength(1);
    expect(erreur.some((l) => l.includes('non envoyée'))).toBe(false);
    expect(erreur.some((l) => l.includes('alerte non confirmée au salon Matrix'))).toBe(true);
  });

  it.each<[string, Error | Response]>([
    ['S3, un refus net du salon', new Response('{}', { status: 403 })],
    ['S4, une connexion refusée', coupure('ECONNREFUSED')],
  ])('R2.3b, %s : reste « refus », non envoyée', async (_nom, panne) => {
    expect(await signaler('connexion', [], panne)).toBe(1);
    expect([ligne().issue, ligne().texte]).toEqual(['refus', 'alerte connexion écrite dans alertes.jsonl, non envoyée au salon : la raison est au journal d’erreurs']);
  });

  it('un port qui écrit sans rien envoyer au salon (aucun envoi à suivre) : fait', async () => {
    const ports = { alertes: { signaler: () => true }, compteurs: { monter: () => 1, remettre: () => undefined, causes: () => [] } };
    expect(await signaler('connexion', [], false, ports)).toBe(0);
    expect(ligne().issue).toBe('fait');
  });

  it('une autre cause : faute d’usage (2), rien d’écrit', async () => {
    expect(await signaler('autre')).toBe(2);
    expect(ligne().issue).toBe('usage');
    expect(() => readFileSync(join(d, 'alertes.jsonl'))).toThrow(/ENOENT/);
  });
});
