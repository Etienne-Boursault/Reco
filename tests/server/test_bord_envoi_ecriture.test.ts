/**
 * Tests de `src/server/bord-envoi.mjs` côté écriture (décision du 2026-12-07,
 * écarts à la V1) : une panne du disque répond 503 (la chaîne renvoie), un
 * défaut du code 500, et le renvoi du MÊME résumé retombe chaque fois sur un
 * état juste. Un cas par point d'échec de l'envoi : ① l'acquittement
 * (`actions.json`), ② l'écriture du résumé (`resume.json`), ④ la remise
 * (`actions.json` encore). La panne se fabrique avec un dossier à la place du
 * fichier temporaire : `writeFileSync` lève une vraie erreur de `node:fs`.
 * Un `actions.json` illisible n'est jamais réécrit, et le journal le dit.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — module `.mjs` sans déclaration de types
import { ajouter, cheminActions, remettre } from '../../src/lib/bord/actions.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cheminResume } from '../../src/lib/bord/resume-garde.mjs';
// @ts-expect-error — module `.mjs` sans déclaration de types
import { creerEnvoi } from '../../src/server/bord-envoi.mjs';
import { CLE, ENV, appeler, journalMuet, racineTemporaire, resumeTemoin } from './_bord_aide';

const T0 = Date.parse('2026-12-04T10:31:00Z');
const AVEC_CLE = { 'x-reco-cle': CLE };
let racine: string;
let maintenant: number;

beforeEach(() => {
  racine = racineTemporaire();
  maintenant = T0;
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const monter = (extra: Record<string, unknown> = {}) => {
  const journal = journalMuet();
  const envoyer = creerEnvoi({ racine, env: ENV, horloge: () => maintenant, journal, ...extra });
  return { envoyer, journal };
};
const instant = (decalageMs: number) => new Date(T0 + decalageMs).toISOString();
const poster = (envoyer: any, corps: string) => appeler(envoyer, { entetes: AVEC_CLE, corps });
/** Le résumé que la chaîne envoie, avec ses acquittements éventuels. */
const corpsAvec = (genere: string, acquittements: { id: string; etat: string }[] = []) => {
  const resume = resumeTemoin({ genere });
  resume.actions = { liste: acquittements.map((a) => ({ ...a, raison: null, pr: null })), total: acquittements.length };
  return JSON.stringify(resume);
};
const clic = (cible: string) => ajouter(racine, { type: 'youtube-fait', cible }, new Date(T0)).action;
/** Un clic que la chaîne a déjà reçu : seul celui-là s'acquitte. */
const clicRendu = (cible: string) => {
  const a = clic(cible);
  remettre(racine, [a.id], new Date(T0), new Date(T0 - 60_000)); // partie dans la réponse à un résumé d'une minute plus tôt
  return a;
};
const lireActions = () => JSON.parse(readFileSync(cheminActions(racine), 'utf8')).actions;
const obstacle = (chemin: string) => mkdirSync(`${chemin}.tmp`, { recursive: true });
const leverObstacle = (chemin: string) => rmSync(`${chemin}.tmp`, { recursive: true });

describe('point d’échec ① : l’acquittement (ou le dossier du résumé)', () => {
  it('un fichier à la place du dossier `bord-site` : 503, rien d’écrit, et le renvoi passe', async () => {
    const dossier = path.dirname(cheminResume(racine));
    mkdirSync(path.dirname(dossier), { recursive: true });
    writeFileSync(dossier, 'un fichier à la place du dossier');
    const { envoyer, journal } = monter();
    const corps = corpsAvec(instant(0));
    const r = await poster(envoyer, corps);
    expect(r.statut).toBe(503);
    expect(r.json).toEqual({ erreur: 'écriture impossible' });
    expect(readFileSync(dossier, 'utf8')).toBe('un fichier à la place du dossier');
    expect(journal.error).toHaveBeenCalledWith(expect.stringMatching(/écriture impossible \(\w+, (open|mkdir)\)/)); // Linux : la lecture échoue d'abord (ENOTDIR) ; Windows : la création du dossier
    rmSync(dossier);
    const renvoi = await poster(envoyer, corps);
    expect(renvoi.statut).toBe(200);
    expect(existsSync(cheminResume(racine))).toBe(true);
  });

  it('un acquittement qui ne s’écrit pas : 503, actions.json identique, résumé non gardé ; le renvoi acquitte', async () => {
    const a = clicRendu('https://exemple.test/mort');
    const avant = readFileSync(cheminActions(racine), 'utf8');
    obstacle(cheminActions(racine));
    const { envoyer } = monter();
    const corps = corpsAvec(instant(0), [{ id: a.id, etat: 'pr-ouverte' }]);
    expect((await poster(envoyer, corps)).statut).toBe(503);
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
    expect(existsSync(cheminResume(racine))).toBe(false); // sinon le renvoi recevrait 409
    leverObstacle(cheminActions(racine));
    const renvoi = await poster(envoyer, corps);
    expect(renvoi.statut).toBe(200);
    expect(lireActions()[0]).toMatchObject({ id: a.id, etat: 'faite' });
    expect(existsSync(cheminResume(racine))).toBe(true);
  });
});

describe('point d’échec ② : l’écriture du résumé', () => {
  it('les acquittements restent, le résumé ancien aussi ; le renvoi (plus récent que le gardé) écrit sans réacquitter', async () => {
    const { envoyer } = monter();
    expect((await poster(envoyer, corpsAvec(instant(-60_000)))).statut).toBe(200);
    const ancien = readFileSync(cheminResume(racine), 'utf8');
    const a = clicRendu('https://exemple.test/mort');
    obstacle(cheminResume(racine));
    const corps = corpsAvec(instant(0), [{ id: a.id, etat: 'pr-ouverte' }]);
    expect((await poster(envoyer, corps)).statut).toBe(503);
    expect(lireActions()[0]).toMatchObject({ etat: 'faite', acquittee: instant(0) }); // l'acquittement reste
    expect(readFileSync(cheminResume(racine), 'utf8')).toBe(ancien);
    leverObstacle(cheminResume(racine));
    maintenant = T0 + 5000;
    const renvoi = await poster(envoyer, corps);
    expect(renvoi.statut).toBe(200);
    expect(lireActions()[0]).toMatchObject({ etat: 'faite', acquittee: instant(0) }); // ignoré au renvoi
    expect(JSON.parse(readFileSync(cheminResume(racine), 'utf8')).genere).toBe(instant(0));
  });

  it('un clic redemandé entre le 503 et le renvoi n’est pas passé à « faite » : la chaîne ne l’a jamais reçu', async () => {
    const { envoyer } = monter();
    const cible = 'https://exemple.test/mort';
    const x = clic(cible);
    maintenant = T0 - 120_000;
    expect((await poster(envoyer, corpsAvec(instant(-120_000)))).json.actions).toHaveLength(1); // X remis à la chaîne
    maintenant = T0 - 60_000;
    const corps = corpsAvec(instant(-60_000), [{ id: x.id, etat: 'pr-ouverte' }]);
    obstacle(cheminResume(racine));
    expect((await poster(envoyer, corps)).statut).toBe(503); // X acquitté, résumé non écrit
    leverObstacle(cheminResume(racine));
    const redemande = ajouter(racine, { type: 'youtube-fait', cible }, new Date(T0 - 30_000)).action;
    expect(redemande.id).toBe(x.id); // même identifiant : l'empreinte du type et de la cible
    const renvoi = await poster(envoyer, corps);
    expect(renvoi.statut).toBe(200);
    expect(lireActions()).toEqual([expect.objectContaining({ id: x.id, etat: 'demandee', raison: null, acquittee: null })]);
    expect(renvoi.json.actions).toEqual([{ id: x.id, type: 'youtube-fait', cible }]); // la chaîne le recevra
  });
});

describe('un rapport ne peut acquitter qu’une remise antérieure à son résumé', () => {
  const cible = 'https://exemple.test/mort';
  const rapport = (id: string) => corpsAvec(instant(30_000), [{ id, etat: 'pr-ouverte' }]);

  it('cas normal : remise au passage N, rapport dans le résumé suivant, acquitté', async () => {
    const { envoyer } = monter();
    const x = clic(cible);
    expect((await poster(envoyer, corpsAvec(instant(0)))).json.actions).toHaveLength(1); // remise à T0
    maintenant = T0 + 60_000;
    const suivant = await poster(envoyer, rapport(x.id));
    expect(suivant.statut).toBe(200);
    expect(lireActions()).toEqual([expect.objectContaining({ id: x.id, etat: 'faite', acquittee: instant(60_000) })]);
    expect(suivant.json.actions).toEqual([]);
  });

  it('deux réponses perdues de suite : la nouvelle demande n’est pas passée à « faite » par le vieux rapport', async () => {
    const { envoyer } = monter();
    const x = clic(cible);
    await poster(envoyer, corpsAvec(instant(0))); // X rendu à la chaîne, remise à T0
    maintenant = T0 + 60_000;
    const corps = rapport(x.id);
    await poster(envoyer, corps); // X acquitté ; la réponse se perd
    maintenant = T0 + 70_000;
    ajouter(racine, { type: 'youtube-fait', cible }, new Date(maintenant)); // l'éditeur reclique : même identifiant
    maintenant = T0 + 80_000;
    await poster(envoyer, corps); // renvoi : X sans remise, ignoré, puis remis ; la réponse se perd aussi
    expect(lireActions()[0]).toMatchObject({ etat: 'demandee', remise: instant(80_000), remiseGenere: instant(30_000) });
    maintenant = T0 + 90_000;
    const renvoi = await poster(envoyer, corps); // la chaîne renvoie encore le même résumé
    expect(renvoi.statut).toBe(200);
    expect(lireActions()).toEqual([expect.objectContaining({ id: x.id, etat: 'demandee', raison: null, acquittee: null, remise: instant(80_000) })]);
    expect(renvoi.json.actions).toEqual([{ id: x.id, type: 'youtube-fait', cible }]); // la chaîne la recevra enfin
  });
});

describe('point d’échec ④ : la remise', () => {
  it('résumé écrit, aucune remise ; le renvoi (même `genere`) saute le résumé et marque la remise', async () => {
    const a = clic('https://exemple.test/a-faire');
    obstacle(cheminActions(racine));
    const { envoyer } = monter();
    const corps = corpsAvec(instant(0));
    expect((await poster(envoyer, corps)).statut).toBe(503);
    expect(JSON.parse(readFileSync(cheminResume(racine), 'utf8')).genere).toBe(instant(0)); // écrit
    expect(lireActions()[0]).toMatchObject({ id: a.id, etat: 'demandee', remise: null }); // aucune remise
    leverObstacle(cheminActions(racine));
    obstacle(cheminResume(racine)); // si le renvoi réécrivait le résumé, il échouerait ici
    const renvoi = await poster(envoyer, corps);
    expect(renvoi.statut).toBe(200);
    expect(renvoi.json.actions).toEqual([{ id: a.id, type: 'youtube-fait', cible: 'https://exemple.test/a-faire' }]);
    expect(lireActions()[0].remise).toBe(instant(0));
  });
});

describe('une erreur passagère de lecture n’est pas un fichier abîmé : 503, la chaîne renvoie', () => {
  it('actions.json que le système ne sait pas lire : 503, aucun résumé gardé, le renvoi passe quand ça revient', async () => {
    mkdirSync(cheminActions(racine), { recursive: true }); // EISDIR à la lecture : une vraie erreur de `node:fs`
    const { envoyer, journal } = monter();
    const corps = corpsAvec(instant(0));
    const r = await poster(envoyer, corps);
    expect(r.statut).toBe(503);
    expect(r.json).toEqual({ erreur: 'écriture impossible' });
    expect(existsSync(cheminResume(racine))).toBe(false); // sinon le renvoi recevrait 409
    expect(journal.error).toHaveBeenCalledWith(expect.stringMatching(/\(EISDIR, \w+\)/));
    rmSync(cheminActions(racine), { recursive: true });
    expect((await poster(envoyer, corps)).statut).toBe(200);
  });

  it('resume.json que le système ne sait pas lire : 503, actions.json n’est pas touché', async () => {
    const a = clicRendu('https://exemple.test/mort');
    const avant = readFileSync(cheminActions(racine), 'utf8');
    mkdirSync(cheminResume(racine), { recursive: true });
    const { envoyer } = monter();
    const r = await poster(envoyer, corpsAvec(instant(0), [{ id: a.id, etat: 'pr-ouverte' }]));
    expect(r.statut).toBe(503);
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe(avant);
  });
});

describe('le tri 503 / 500 et le journal', () => {
  it('une panne du disque : le journal garde le code et l’appel système, jamais le contenu du résumé', async () => {
    obstacle(cheminResume(racine));
    const { envoyer, journal } = monter();
    const corps = corpsAvec(instant(0));
    expect((await poster(envoyer, corps)).statut).toBe(503);
    const ecrit = journal.error.mock.calls.flat().join(' ');
    expect(ecrit).toMatch(/\(\w+, open\)/);
    expect(ecrit).not.toContain(instant(0));
  });

  it('un défaut du code (une `TypeError`, même avec un `code` mais sans `syscall`) : 500, pas 503', async () => {
    const { envoyer, journal } = monter({ racine: 42 }); // `path.join` lève ERR_INVALID_ARG_TYPE
    const r = await poster(envoyer, corpsAvec(instant(0)));
    expect(r.statut).toBe(500);
    expect(r.json).toEqual({ erreur: 'erreur du serveur' });
    expect(journal.error).toHaveBeenCalledWith(expect.stringContaining('erreur inattendue'), expect.any(String));
  });
});

describe('actions.json illisible : jamais réécrit', () => {
  it('le résumé est écrit, la réponse dit « inconnu », le fichier reste identique, et le journal le dit', async () => {
    mkdirSync(path.dirname(cheminActions(racine)), { recursive: true });
    writeFileSync(cheminActions(racine), '{ tronqué');
    const { envoyer, journal } = monter();
    const r = await poster(envoyer, corpsAvec(instant(0), [{ id: '0123456789abcdef', etat: 'pr-ouverte' }]));
    expect(r.statut).toBe(200);
    expect(r.json).toEqual({ ok: true, actions: null, total: null });
    expect(readFileSync(cheminActions(racine), 'utf8')).toBe('{ tronqué');
    expect(existsSync(cheminResume(racine))).toBe(true);
    expect(journal.warn).toHaveBeenCalledWith(expect.stringContaining('actions.json illisible'));
  });
});
