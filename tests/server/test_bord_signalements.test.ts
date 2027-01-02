/**
 * Tests de « Traité » et « Écarté » sur un signalement de visiteur : le
 * gestionnaire `POST /bord/action` et `src/lib/bord/signalements.mjs`
 * (décision du 2026-12-02 : les signalements se traitent depuis l'onglet À faire).
 *
 * Tout va dans un dossier temporaire qui joue la racine du dépôt. Aucune
 * donnée réelle : noms et adresses de visiteurs inventés (`exemple.invalid`).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerAction } from '../../src/server/bord-action.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminActions } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { resoudre } from '../../src/lib/bord/signalements.mjs';
import { listSourcesWithReports } from '../../src/lib/reports/storage';
import { CLE, ENV, HOTE, appeler, journalMuet, racineTemporaire } from './_bord_aide';

const ID = 'rep-0c1d2e3f-4a5b-4c6d-8e7f-0123456789ab';
const SOURCE = 'un-bon-moment';
const MOMENT = new Date('2026-12-02T10:30:00.000Z');

let racine: string;
beforeEach(() => { racine = racineTemporaire(); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const dossier = (source = SOURCE) => path.join(racine, 'tools', 'output', 'reports', source);
const fichier = (id = ID, source = SOURCE) => path.join(dossier(source), `${id}.json`);
const signalement = (modif: Record<string, unknown> = {}) => ({
  id: ID, sourceId: SOURCE, recoId: 'ubm-0001', category: 'error', details: 'Mauvais lien.',
  submitter: { name: 'Visiteur Exemple', email: 'visiteur@exemple.invalid', wantCredit: false },
  submittedAt: '2026-12-01T08:00:00.000Z', status: 'pending', resolvedAt: null, resolvedBy: null, notes: null,
  ...modif,
});
const poser = (modif: Record<string, unknown> = {}, id = ID, source = SOURCE) => {
  mkdirSync(dossier(source), { recursive: true });
  writeFileSync(fichier(id, source), `${JSON.stringify(signalement({ id, ...modif }), null, 2)}\n`, 'utf8');
};
const lire = (id = ID) => JSON.parse(readFileSync(fichier(id), 'utf8'));

const monter = () => creerAction({ racine, env: ENV, journal: journalMuet(), horloge: () => MOMENT.getTime() });
const clic = (champs: Record<string, string>, entetes: Record<string, string> = HOTE, agir = monter()) =>
  appeler(agir, { entetes, corps: new URLSearchParams({ cle: CLE, onglet: 'a-faire', ...champs }).toString() });

describe('traité et écarté : le bon statut, rien d’autre ne bouge', () => {
  it.each([['traite', 'resolved'], ['ecarte', 'dismissed']])('%s écrit le statut « %s », l’heure et « tableau-de-bord »', async (type, statut) => {
    poser();
    const avant = lire();
    const r = await clic({ type, source: SOURCE, id: ID });
    expect(r.statut).toBe(303);
    expect(r.entetes.Location).toBe(`/bord/a-faire?cle=${CLE}`);
    expect(lire()).toEqual({ ...avant, status: statut, resolvedAt: MOMENT.toISOString(), resolvedBy: 'tableau-de-bord' });
  });

  it('ne laisse aucun fichier .tmp et ne touche pas aux clics (`actions.json`)', async () => {
    poser();
    await clic({ type: 'traite', source: SOURCE, id: ID });
    expect(readdirSync(dossier())).toEqual([`${ID}.json`]);
    expect(existsSync(cheminActions(racine))).toBe(false);
  });

  it('ne demande pas le résumé gardé : il n’y en a pas ici et le clic réussit', async () => {
    poser();
    expect((await clic({ type: 'ecarte', source: SOURCE, id: ID })).statut).toBe(303);
  });

  it('garde les notes déjà écrites par le script en ligne de commande', async () => {
    poser({ notes: 'vu avec l’éditeur' });
    await clic({ type: 'traite', source: SOURCE, id: ID });
    expect(lire().notes).toBe('vu avec l’éditeur');
  });
});

describe('la clé et l’origine, comme les autres clics', () => {
  it('sans la bonne clé : 404, rien n’est écrit', async () => {
    poser();
    const r = await appeler(monter(), { entetes: HOTE, corps: new URLSearchParams({ cle: 'fausse', type: 'traite', source: SOURCE, id: ID }).toString() });
    expect(r.statut).toBe(404);
    expect(lire().status).toBe('pending');
  });

  it('d’une autre origine : 403, rien n’est écrit', async () => {
    poser();
    const r = await clic({ type: 'traite', source: SOURCE, id: ID }, { host: HOTE.host, origin: 'https://autre.invalid' });
    expect(r.statut).toBe(403);
    expect(lire().status).toBe('pending');
  });
});

describe('saisie invalide : 400, jamais 500, rien d’écrit', () => {
  it.each([
    ['traversée de chemin dans la source', { source: '..', id: ID }],
    ['source avec des barres', { source: `${SOURCE}/../x`, id: ID }],
    ['source inconnue', { source: 'autre-source', id: ID }],
    ['source absente', { id: ID }],
    ['id avec traversée de chemin', { source: SOURCE, id: '../rep-0c1d2e3f-4a5b-4c6d-8e7f-0123456789ab' }],
    ['id sans le préfixe', { source: SOURCE, id: '0c1d2e3f-4a5b-4c6d-8e7f-0123456789ab' }],
    ['id en majuscules', { source: SOURCE, id: ID.toUpperCase() }],
    ['id trop court', { source: SOURCE, id: 'rep-1234' }],
    ['id absent', { source: SOURCE }],
  ])('%s', async (_nom, champs) => {
    poser();
    const r = await clic({ type: 'traite', ...champs });
    expect(r.statut).toBe(400);
    expect(lire().status).toBe('pending');
  });
});

describe('une source dont le dossier n’a pas un nom de slug : ni lue par `/api/bord`, ni acceptée au clic', () => {
  it('« archive.2025 » : 400 « Source inconnue », le signalement garde son état, et `/api/bord` ne la liste pas', async () => {
    poser({ sourceId: 'archive.2025' }, ID, 'archive.2025');
    const avant = readFileSync(fichier(ID, 'archive.2025'), 'utf8');
    const r = await clic({ type: 'traite', source: 'archive.2025', id: ID });
    expect(r.statut).toBe(400);
    expect(r.texte).toContain('Source inconnue');
    expect(readFileSync(fichier(ID, 'archive.2025'), 'utf8')).toBe(avant);
    expect(listSourcesWithReports(racine)).toEqual([]);
  });
});

describe('un signalement qui n’est plus à traiter : 409, fichier inchangé', () => {
  const inchange = (avant: string) => expect(readFileSync(fichier(), 'utf8')).toBe(avant);

  it.each(['resolved', 'dismissed'])('déjà « %s »', async (status) => {
    poser({ status, resolvedAt: '2026-11-30T00:00:00.000Z', resolvedBy: 'etienne' });
    const avant = readFileSync(fichier(), 'utf8');
    const r = await clic({ type: 'traite', source: SOURCE, id: ID });
    expect(r.statut).toBe(409);
    inchange(avant);
  });

  it('absent', async () => {
    mkdirSync(dossier(), { recursive: true });
    const r = await clic({ type: 'traite', source: SOURCE, id: ID });
    expect(r.statut).toBe(409);
    expect(readdirSync(dossier())).toEqual([]);
  });

  it.each([['du JSON cassé', '{ cassé'], ['du JSON qui n’est pas un objet', 'null'], ['un fichier vide', '']])('illisible : %s', async (_nom, contenu) => {
    mkdirSync(dossier(), { recursive: true });
    writeFileSync(fichier(), contenu, 'utf8');
    const r = await clic({ type: 'ecarte', source: SOURCE, id: ID });
    expect(r.statut).toBe(409);
    inchange(contenu);
  });

  it('dont l’id lu dans le fichier n’est pas celui du nom', async () => {
    poser({ id: 'rep-ffffffff-4a5b-4c6d-8e7f-0123456789ab' }, ID); // le `modif` l'emporte sur l'id du nom
    const avant = readFileSync(fichier(), 'utf8');
    expect((await clic({ type: 'traite', source: SOURCE, id: ID })).statut).toBe(409);
    inchange(avant);
  });

  it('un double clic : le second est refusé, le premier reste', async () => {
    poser();
    expect((await clic({ type: 'traite', source: SOURCE, id: ID })).statut).toBe(303);
    const apres = readFileSync(fichier(), 'utf8');
    expect((await clic({ type: 'ecarte', source: SOURCE, id: ID })).statut).toBe(409);
    inchange(apres);
    expect(lire().status).toBe('resolved');
  });
});

describe('une erreur passagère de lecture n’est pas un signalement abîmé : 503, aucune ligne « illisible »', () => {
  it('un fichier que le système ne sait pas lire (EISDIR) : 503 et non 409, rien d’écrit, le journal garde le code', async () => {
    mkdirSync(fichier(), { recursive: true }); // un dossier à la place du fichier : une vraie erreur de `node:fs`, pas ENOENT
    const journal = journalMuet();
    const agir = creerAction({ racine, env: ENV, journal, horloge: () => MOMENT.getTime() });
    const r = await clic({ type: 'traite', source: SOURCE, id: ID }, HOTE, agir);
    expect(r.statut).toBe(503);
    expect(readdirSync(dossier())).toEqual([`${ID}.json`]); // ni .tmp ni fichier créé
    expect(journal.warn).not.toHaveBeenCalled(); // aucune ligne « signalement illisible »
    expect(journal.error.mock.calls[0].join(' ')).toMatch(/\(EISDIR, \w+\)/);
    rmSync(fichier(), { recursive: true });
    poser();
    expect((await clic({ type: 'traite', source: SOURCE, id: ID }, HOTE, agir)).statut).toBe(303); // le renvoi passe quand ça revient
  });

  it('resoudre relance l’erreur du disque, sans la prendre pour un fichier abîmé', () => {
    mkdirSync(fichier(), { recursive: true });
    const journal = journalMuet();
    expect(() => resoudre(racine, { source: SOURCE, id: ID, type: 'traite' }, MOMENT, journal)).toThrow(/EISDIR/);
    expect(journal.warn).not.toHaveBeenCalled();
  });
});

describe('resoudre, appelé directement', () => {
  it('refuse un type inconnu sans rien écrire', () => {
    poser();
    expect(resoudre(racine, { source: SOURCE, id: ID, type: 'supprimer' }, MOMENT)).toEqual({ ok: false, raison: 'type-inconnu' });
    expect(lire().status).toBe('pending');
  });

  it('un dossier de signalements absent : source inconnue, pas d’erreur', () => {
    expect(resoudre(racine, { source: SOURCE, id: ID, type: 'traite' }, MOMENT)).toEqual({ ok: false, raison: 'source-inconnue' });
  });

  it('un fichier posé à la place d’un dossier de source n’est pas une source', () => {
    mkdirSync(path.join(racine, 'tools', 'output', 'reports'), { recursive: true });
    writeFileSync(path.join(racine, 'tools', 'output', 'reports', SOURCE), 'x', 'utf8');
    expect(resoudre(racine, { source: SOURCE, id: ID, type: 'traite' }, MOMENT).ok).toBe(false);
  });

  it('une écriture impossible lève, et le signalement garde son état', () => {
    poser();
    mkdirSync(`${fichier()}.tmp`); // un dossier à la place du .tmp : l'ouverture échoue
    expect(() => resoudre(racine, { source: SOURCE, id: ID, type: 'traite' }, MOMENT)).toThrow();
    expect(lire().status).toBe('pending');
  });

  // Les liens symboliques de dossier ne se créent pas sans droits sous Windows.
  it.skipIf(process.platform !== 'linux')('une source sous un lien symbolique est listée par `/api/bord` et se traite au clic', () => {
    const racineReports = path.join(racine, 'tools', 'output', 'reports');
    mkdirSync(path.join(racine, 'ailleurs'), { recursive: true });
    mkdirSync(racineReports, { recursive: true });
    symlinkSync(path.join(racine, 'ailleurs'), path.join(racineReports, 'source-liee'), 'dir');
    poser({ sourceId: 'source-liee' }, ID, 'source-liee');

    expect(listSourcesWithReports(racine)).toEqual(['source-liee']);
    expect(resoudre(racine, { source: 'source-liee', id: ID, type: 'traite' }, MOMENT)).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(fichier(ID, 'source-liee'), 'utf8')).status).toBe('resolved');
  });
});
