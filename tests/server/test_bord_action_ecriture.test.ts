/**
 * Tests de `src/server/bord-action.mjs` côté écriture (décision du 2026-12-07,
 * écarts à la V1) : une panne du disque répond 503 (le clic n'est pas
 * enregistré, l'éditeur peut recliquer), un défaut du code 500, et le fichier
 * gardé (`actions.json` ou le signalement) reste identique à l'octet. Un
 * signalement présent mais illisible écrit une ligne de journal et n'est pas
 * réécrit. La panne se fabrique avec un dossier à la place du fichier
 * temporaire : `writeFileSync` et `openSync` lèvent une vraie erreur de
 * `node:fs`, qui porte `code` et `syscall`.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { ajouter, cheminActions } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { ecrireResume } from '../../src/lib/bord/resume-garde.mjs';
import { CLE, ENV, HOTE, appeler, journalMuet, racineTemporaire, resumeTemoin } from './_bord_aide';

const GUID = 'yt-exemple12345'; // épisode du témoin dont le commentaire YouTube est « a-faire »
const ID = 'rep-0c1d2e3f-4a5b-4c6d-8e7f-0123456789ab';
const SOURCE = 'un-bon-moment';
const MOMENT = new Date('2026-12-02T10:30:00.000Z');

let racine: string;
beforeEach(() => { racine = racineTemporaire(); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const monter = (extra: Record<string, unknown> = {}) => {
  const journal = journalMuet();
  return { agir: creerAction({ racine, env: ENV, journal, horloge: () => MOMENT.getTime(), ...extra }), journal };
};
const clic = (agir: any, champs: Record<string, string>) =>
  appeler(agir, { entetes: HOTE, corps: new URLSearchParams({ cle: CLE, ...champs }).toString() });
const octets = (chemin: string) => readFileSync(chemin, 'utf8');
const obstacle = (chemin: string) => mkdirSync(`${chemin}.tmp`, { recursive: true });

const dossier = () => path.join(racine, 'tools', 'output', 'reports', SOURCE);
const fichier = () => path.join(dossier(), `${ID}.json`);
const poserSignalement = (contenu?: string) => {
  mkdirSync(dossier(), { recursive: true });
  const defaut = { id: ID, sourceId: SOURCE, status: 'pending', resolvedAt: null, resolvedBy: null, details: 'Mauvais lien.' };
  writeFileSync(fichier(), contenu ?? `${JSON.stringify(defaut, null, 2)}\n`, 'utf8');
};
const traiter = (agir: any) => clic(agir, { type: 'traite', source: SOURCE, id: ID });

describe('une panne du disque : 503, le fichier gardé est intact, le clic repasse ensuite', () => {
  it('un clic sur un lien ou un épisode : actions.json identique, journal sans le contenu', async () => {
    ecrireResume(racine, resumeTemoin());
    ajouter(racine, { type: 'retirer-lien', cible: 'https://exemple.invalid/film/mort' }, MOMENT);
    const avant = octets(cheminActions(racine));
    obstacle(cheminActions(racine));
    const { agir, journal } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(503);
    expect(r.texte).not.toContain(racine);
    expect(octets(cheminActions(racine))).toBe(avant);
    expect(journal.error).toHaveBeenCalledTimes(1);
    const ligne = journal.error.mock.calls[0].join(' ');
    expect(ligne).toMatch(/écriture impossible \([A-Z]+, \w+\)/);
    expect(ligne).not.toContain(GUID);
    expect(ligne).not.toContain(racine);
    // le disque revient : le même clic passe
    rmSync(`${cheminActions(racine)}.tmp`, { recursive: true });
    expect((await clic(agir, { type: 'youtube-fait', cible: GUID })).statut).toBe(303);
    expect(JSON.parse(octets(cheminActions(racine))).actions).toHaveLength(2);
  });

  it('un « Annuler » : 503, actions.json identique', async () => {
    const { id } = ajouter(racine, { type: 'youtube-fait', cible: GUID }, MOMENT).action;
    const avant = octets(cheminActions(racine));
    obstacle(cheminActions(racine));
    const { agir } = monter();
    expect((await clic(agir, { type: 'annuler', id })).statut).toBe(503);
    expect(octets(cheminActions(racine))).toBe(avant);
  });

  it('un « Traité » : 503, le signalement garde son état, à l’octet', async () => {
    poserSignalement();
    const avant = octets(fichier());
    obstacle(fichier());
    const { agir, journal } = monter();
    const r = await traiter(agir);
    expect(r.statut).toBe(503);
    expect(octets(fichier())).toBe(avant);
    expect(journal.error.mock.calls[0].join(' ')).toMatch(/écriture impossible/);
    rmSync(`${fichier()}.tmp`, { recursive: true });
    expect((await traiter(agir)).statut).toBe(303);
    expect(JSON.parse(octets(fichier())).status).toBe('resolved');
  });
});

describe('une erreur passagère de lecture n’est pas un fichier abîmé : 503, rien n’est écrit', () => {
  it('resume.json que le système ne sait pas lire : 503 (et non 409), actions.json absent', async () => {
    mkdirSync(path.join(racine, 'tools', 'output', 'bord-site', 'resume.json'), { recursive: true });
    const { agir, journal } = monter();
    const r = await clic(agir, { type: 'youtube-fait', cible: GUID });
    expect(r.statut).toBe(503);
    expect(journal.error.mock.calls[0].join(' ')).toMatch(/\(EISDIR, \w+\)/);
    expect(() => readFileSync(cheminActions(racine))).toThrow(/ENOENT/);
  });

  it('actions.json que le système ne sait pas lire : 503 pour un clic comme pour « Annuler », rien d’écrit', async () => {
    ecrireResume(racine, resumeTemoin());
    mkdirSync(cheminActions(racine), { recursive: true });
    const { agir, journal } = monter();
    expect((await clic(agir, { type: 'youtube-fait', cible: GUID })).statut).toBe(503);
    expect((await clic(agir, { type: 'annuler', id: '0123456789abcdef' })).statut).toBe(503);
    expect(journal.error).toHaveBeenCalledTimes(2);
    expect(readdirSync(path.dirname(cheminActions(racine))).sort()).toEqual(['actions.json', 'resume.json']); // ni `.tmp` ni autre
  });
});

describe('un défaut du code : 500, journalisé, sans détail dans la réponse', () => {
  it('une racine qui n’est pas un chemin (TypeError, sans `syscall`)', async () => {
    const { agir, journal } = monter({ racine: 42 });
    const r = await traiter(agir);
    expect(r.statut).toBe(500);
    expect(r.texte).not.toMatch(/TypeError|argument/);
    expect(journal.error.mock.calls[0][0]).toMatch(/erreur inattendue/);
  });
});

describe('un signalement illisible : 409, journal, jamais réécrit', () => {
  it.each([
    ['du JSON cassé', '{ cassé'],
    ['du JSON qui n’est pas un objet', 'null'],
    ['un fichier vide', ''],
    ['un id lu qui n’est pas celui du nom', JSON.stringify({ id: 'rep-ffffffff-4a5b-4c6d-8e7f-0123456789ab', status: 'pending' })],
  ])('%s', async (_nom, contenu) => {
    poserSignalement(contenu);
    const { agir, journal } = monter();
    const r = await traiter(agir);
    expect(r.statut).toBe(409);
    expect(octets(fichier())).toBe(contenu);
    expect(journal.warn).toHaveBeenCalledTimes(1);
    const ligne = journal.warn.mock.calls[0].join(' ');
    expect(ligne).toContain(`${SOURCE}/${ID}`);
    expect(ligne).not.toContain('cassé');
  });

  it('un signalement absent ne dit rien au journal', async () => {
    mkdirSync(dossier(), { recursive: true });
    const { agir, journal } = monter();
    expect((await traiter(agir)).statut).toBe(409);
    expect(journal.warn).not.toHaveBeenCalled();
  });
});
