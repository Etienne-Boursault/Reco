/**
 * Tests de `src/lib/bord/actions.mjs` : le magasin des clics d'Étienne sur le
 * tableau de bord du site (décision du 2026-12-01). Chaque cas a été vu rouge
 * avant le module (import absent), puis vert.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  MAX_ACTIONS,
  ajouter,
  acquitter,
  annuler,
  cheminActions,
  lire,
  purger,
  remettre,
  // @ts-expect-error — module `.mjs` sans déclaration de types
} from '../../src/lib/bord/actions.mjs';

const T0 = new Date('2026-12-01T10:00:00Z');
let racine: string;

beforeEach(() => { racine = mkdtempSync(path.join(tmpdir(), 'reco-actions-')); });
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const fichier = () => cheminActions(racine);
const brut = () => readFileSync(fichier(), 'utf8');

function ecrire(contenu: string) {
  mkdirSync(path.dirname(fichier()), { recursive: true });
  writeFileSync(fichier(), contenu, 'utf8');
}

const lien = (n: number) => `https://exemple.test/page-${n}`;

describe('lire', () => {
  it('un fichier absent est une liste vide, sans rien écrire', () => {
    expect(lire(racine)).toEqual({ etat: 'ok', actions: [] });
    expect(existsSync(fichier())).toBe(false);
  });

  it('un fichier qui n\'est pas du JSON est « inconnu », jamais une liste vide', () => {
    ecrire('{ tronqué');
    expect(lire(racine).etat).toBe('inconnu');
  });

  it.each([
    ['une liste au lieu d\'un objet', '[]'],
    ['sans liste d\'actions', '{"version":1}'],
    ['une version inconnue', '{"version":2,"actions":[]}'],
    ['une action sans identifiant', '{"version":1,"actions":[{"type":"youtube-fait"}]}'],
    ['un type inconnu', JSON.stringify({ version: 1, actions: [{ id: 'abcdef12', type: 'effacer', cible: 'x', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null }] })],
    ['un état inconnu', JSON.stringify({ version: 1, actions: [{ id: 'abcdef12', type: 'youtube-fait', cible: 'x', heure: T0.toISOString(), etat: 'peut-etre', raison: null, acquittee: null }] })],
    ['une heure illisible', JSON.stringify({ version: 1, actions: [{ id: 'abcdef12', type: 'youtube-fait', cible: 'x', heure: 'hier', etat: 'demandee', raison: null, acquittee: null }] })],
  ])('une mauvaise forme est « inconnu » : %s', (_nom, contenu) => {
    ecrire(contenu as string);
    expect(lire(racine).etat).toBe('inconnu');
  });

  it('un fichier de plus de 200 actions est « inconnu »', () => {
    const actions = Array.from({ length: MAX_ACTIONS + 1 }, (_, i) => ({
      id: i.toString(16).padStart(8, '0'), type: 'youtube-fait', cible: `g${i}`,
      heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null,
    }));
    ecrire(JSON.stringify({ version: 1, actions }));
    expect(lire(racine).etat).toBe('inconnu');
  });
});

describe('ajouter', () => {
  it('écrit une action demandée, avec son heure, sans adresse IP ni agent', () => {
    const r = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);

    expect(r.ok).toBe(true);
    expect(r.action).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{16}$/),
      type: 'youtube-fait',
      cible: 'guid-1',
      heure: '2026-12-01T10:00:00.000Z',
      etat: 'demandee',
      raison: null,
      acquittee: null,
      remise: null,
    });
    expect(lire(racine).actions).toEqual([r.action]);
    expect(brut()).toMatch(/\n$/);
  });

  it('un double clic n\'ajoute rien et dit « déjà demandée »', () => {
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    const avant = brut();

    const r = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, new Date('2026-12-01T10:00:02Z'));

    expect(r).toEqual({ ok: false, raison: 'deja-demandee' });
    expect(brut()).toBe(avant);
  });

  it('une cible qui a déjà une action d\'un autre type ne reçoit pas de seconde action', () => {
    ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, T0);

    // Le même texte comme cible d'un autre type : la cible est prise.
    const r = ajouter(racine, { type: 'youtube-fait', cible: lien(1) }, T0);

    expect(r).toEqual({ ok: false, raison: 'deja-demandee' });
    expect(lire(racine).actions).toHaveLength(1);
  });

  it('une action déjà « faite » dont la cible est encore proposée se redemande : elle est remplacée, jamais doublée', () => {
    const a = ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, T0);
    acquitter(racine, [{ id: a.action.id, etat: 'pr-ouverte', raison: null }], T0);
    expect(lire(racine).actions[0].etat).toBe('faite');

    const r = ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, new Date('2026-12-02T10:00:00Z'));

    expect(r.ok).toBe(true);
    expect(lire(racine).actions).toEqual([{
      id: a.action.id, type: 'retirer-lien', cible: lien(1), heure: '2026-12-02T10:00:00.000Z',
      etat: 'demandee', raison: null, acquittee: null, remise: null,
    }]);
  });

  it('seule une action « demandee » compte comme doublon, même quand une « faite » existe pour la cible', () => {
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    const id = lire(racine).actions[0].id;
    acquitter(racine, [{ id, etat: 'appliquee', raison: null }], T0);
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0); // redemandée
    const r = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0); // double clic
    expect(r).toEqual({ ok: false, raison: 'deja-demandee' });
    expect(lire(racine).actions).toHaveLength(1);
  });

  it('deux cibles différentes donnent deux identifiants différents', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    const b = ajouter(racine, { type: 'youtube-fait', cible: 'guid-2' }, T0);

    expect(a.action.id).not.toBe(b.action.id);
    expect(lire(racine).actions).toHaveLength(2);
  });

  it('refuse un type inconnu et une cible qui ne convient pas, sans écrire', () => {
    expect(ajouter(racine, { type: 'effacer-tout', cible: 'x' }, T0)).toEqual({ ok: false, raison: 'type-inconnu' });
    expect(ajouter(racine, { type: 'youtube-fait', cible: '' }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, { type: 'youtube-fait', cible: 'a\nb' }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, { type: 'youtube-fait', cible: 'x'.repeat(501) }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, { type: 'youtube-fait', cible: 12 }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, { type: 'retirer-lien', cible: 'pas une adresse' }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, { type: 'retirer-lien', cible: 'javascript:alert(1)' }, T0)).toEqual({ ok: false, raison: 'cible-invalide' });
    expect(ajouter(racine, undefined, T0)).toEqual({ ok: false, raison: 'type-inconnu' });
    expect(existsSync(fichier())).toBe(false);
  });

  it('refuse clairement la 201e action, sans rien évincer', () => {
    for (let i = 0; i < MAX_ACTIONS; i += 1) {
      expect(ajouter(racine, { type: 'retirer-lien', cible: lien(i) }, T0).ok).toBe(true);
    }
    const avant = brut();

    const r = ajouter(racine, { type: 'retirer-lien', cible: lien(MAX_ACTIONS) }, T0);

    expect(r).toEqual({ ok: false, raison: 'trop-d-actions' });
    expect(brut()).toBe(avant);
    expect(lire(racine).actions).toHaveLength(MAX_ACTIONS);
  });

  it('un fichier illisible n\'est jamais réécrit et la réponse dit « inconnu »', () => {
    ecrire('{ tronqué');

    const r = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);

    expect(r).toEqual({ ok: false, raison: 'inconnu' });
    expect(brut()).toBe('{ tronqué');
  });

  it('une action échouée peut être redemandée : elle est remplacée, sans doublon', () => {
    const premiere = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    acquitter(racine, [{ id: premiere.action.id, etat: 'refusee', raison: 'introuvable' }], T0);

    const r = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, new Date('2026-12-02T08:00:00Z'));

    expect(r.ok).toBe(true);
    const { actions } = lire(racine);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ id: premiere.action.id, etat: 'demandee', raison: null, acquittee: null });
  });

  it('ne laisse aucun fichier temporaire et n\'écrit que sous la racine donnée', () => {
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);

    expect(readdirSync(path.dirname(fichier()))).toEqual(['actions.json']);
    expect(fichier().startsWith(racine)).toBe(true);
    expect(path.relative(racine, fichier()).split(path.sep)).toEqual(['tools', 'output', 'bord-site', 'actions.json']);
    // Rien d'autre sous la racine que l'arborescence du fichier.
    expect(readdirSync(racine)).toEqual(['tools']);
  });
});

describe('acquitter', () => {
  it('une action appliquée passe à « faite », une refusée à « échouée » avec sa raison', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    const b = ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, T0).action;
    const c = ajouter(racine, { type: 'retirer-lien', cible: lien(2) }, T0).action;
    const instant = new Date('2026-12-01T11:00:00Z');

    const r = acquitter(racine, [
      { id: a.id, etat: 'appliquee', raison: null, pr: null },
      { id: b.id, etat: 'refusee', raison: 'lien introuvable', pr: null },
      { id: c.id, etat: 'pr-ouverte', raison: null, pr: 'https://exemple.test/pr/1' },
    ], instant);

    expect(r).toEqual({ ok: true, acquittees: 3 });
    const lu = Object.fromEntries(lire(racine).actions.map((x: { id: string }) => [x.id, x]));
    expect(lu[a.id]).toMatchObject({ etat: 'faite', raison: null, acquittee: '2026-12-01T11:00:00.000Z' });
    expect(lu[b.id]).toMatchObject({ etat: 'echouee', raison: 'lien introuvable', acquittee: '2026-12-01T11:00:00.000Z' });
    expect(lu[c.id]).toMatchObject({ etat: 'faite', acquittee: '2026-12-01T11:00:00.000Z' });
  });

  it('ne change pas une action déjà acquittée ni un identifiant inconnu, et n\'écrit rien alors', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    acquitter(racine, [{ id: a.id, etat: 'appliquee', raison: null }], T0);
    const avant = brut();

    const r = acquitter(racine, [
      { id: a.id, etat: 'refusee', raison: 'trop tard' },
      { id: 'ffffffffffffffff', etat: 'appliquee', raison: null },
    ], new Date('2026-12-05T00:00:00Z'));

    expect(r).toEqual({ ok: true, acquittees: 0 });
    expect(brut()).toBe(avant);
  });

  it('une raison trop longue est coupée à 120 signes, celle d\'un état inconnu est ignorée', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    const b = ajouter(racine, { type: 'youtube-fait', cible: 'guid-2' }, T0).action;

    const r = acquitter(racine, [
      { id: a.id, etat: 'refusee', raison: 'x'.repeat(300) },
      { id: b.id, etat: 'bizarre', raison: null },
    ], T0);

    expect(r).toEqual({ ok: true, acquittees: 1 });
    const lu = lire(racine).actions;
    expect(lu.find((x: { id: string }) => x.id === a.id).raison).toHaveLength(120);
    expect(lu.find((x: { id: string }) => x.id === b.id).etat).toBe('demandee');
  });

  it('un fichier illisible n\'est jamais réécrit et la réponse dit « inconnu »', () => {
    ecrire('{ tronqué');

    expect(acquitter(racine, [{ id: 'abcdef12abcdef12', etat: 'appliquee', raison: null }], T0)).toEqual({ ok: false, raison: 'inconnu' });
    expect(brut()).toBe('{ tronqué');
  });

  it('sans fichier, rien à acquitter et rien d\'écrit', () => {
    expect(acquitter(racine, [{ id: 'abcdef12abcdef12', etat: 'appliquee', raison: null }], T0)).toEqual({ ok: true, acquittees: 0 });
    expect(existsSync(fichier())).toBe(false);
  });
});

describe('remise et annuler (la ligne disparaît tout de suite, l’annulation s’arrête à la remise)', () => {
  const T1 = new Date('2026-12-01T10:05:00Z');

  it('un fichier écrit avant le champ `remise` reste valide : l’absence vaut « pas remise », donc annulable', () => {
    const ancienne = { id: 'abcdef12abcdef12', type: 'youtube-fait', cible: 'g', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null };
    ecrire(JSON.stringify({ version: 1, actions: [ancienne] }));

    expect(lire(racine).actions[0]).toMatchObject({ remise: null });
    expect(annuler(racine, 'abcdef12abcdef12')).toEqual({ ok: true });
    expect(lire(racine).actions).toEqual([]);
  });

  it('une `remise` illisible rend le fichier « inconnu »', () => {
    const a = { id: 'abcdef12abcdef12', type: 'youtube-fait', cible: 'g', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null, remise: 'hier' };
    ecrire(JSON.stringify({ version: 1, actions: [a] }));
    expect(lire(racine).etat).toBe('inconnu');
  });

  it('remettre note l’heure des seules actions demandées citées, garde la première remise, n’écrit rien sinon', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'g1' }, T0).action;
    const b = ajouter(racine, { type: 'youtube-fait', cible: 'g2' }, T0).action;

    expect(remettre(racine, [a.id], T1)).toEqual({ ok: true });
    expect(lire(racine).actions.map((x: any) => x.remise)).toEqual([T1.toISOString(), null]);

    const avant = brut();
    expect(remettre(racine, [a.id, 'inconnu'], new Date('2026-12-01T12:00:00Z'))).toEqual({ ok: true });
    expect(brut()).toBe(avant);
    expect(b.id).toBeDefined();
  });

  it('remettre n’écrit pas dans un fichier illisible', () => {
    ecrire('{ tronqué');
    expect(remettre(racine, ['x'], T1)).toEqual({ ok: false, raison: 'inconnu' });
    expect(brut()).toBe('{ tronqué');
  });

  it('annuler retire une action demandée et non remise, et laisse les autres', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'g1' }, T0).action;
    const b = ajouter(racine, { type: 'youtube-fait', cible: 'g2' }, T0).action;

    expect(annuler(racine, a.id)).toEqual({ ok: true });
    expect(lire(racine).actions.map((x: any) => x.id)).toEqual([b.id]);
  });

  it('annuler refuse une action déjà remise à la chaîne, et ne change rien', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'g1' }, T0).action;
    remettre(racine, [a.id], T1);
    const avant = brut();

    expect(annuler(racine, a.id)).toEqual({ ok: false, raison: 'prise' });
    expect(brut()).toBe(avant);
  });

  it('annuler refuse une action déjà acquittée (traitée, pas « prise »), un identifiant inconnu et un fichier illisible', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'g1' }, T0).action;
    acquitter(racine, [{ id: a.id, etat: 'appliquee', raison: null }], T1);

    expect(annuler(racine, a.id)).toEqual({ ok: false, raison: 'traitee' });
    expect(annuler(racine, '0123456789abcdef')).toEqual({ ok: false, raison: 'introuvable' });
    ecrire('{ tronqué');
    expect(annuler(racine, a.id)).toEqual({ ok: false, raison: 'inconnu' });
    expect(brut()).toBe('{ tronqué');
  });
});

describe('purger', () => {
  const j = (jours: number) => new Date(T0.getTime() - jours * 86_400_000);

  it('retire les actions acquittées depuis plus de 90 jours, garde le reste', () => {
    const vieille = ajouter(racine, { type: 'youtube-fait', cible: 'vieille' }, j(200)).action;
    const recente = ajouter(racine, { type: 'youtube-fait', cible: 'recente' }, j(200)).action;
    const limite = ajouter(racine, { type: 'youtube-fait', cible: 'limite' }, j(200)).action;
    const attente = ajouter(racine, { type: 'youtube-fait', cible: 'attente' }, j(200)).action;
    acquitter(racine, [{ id: vieille.id, etat: 'appliquee', raison: null }], j(91));
    acquitter(racine, [{ id: recente.id, etat: 'refusee', raison: 'x' }], j(10));
    acquitter(racine, [{ id: limite.id, etat: 'appliquee', raison: null }], j(90));

    expect(purger(racine, T0)).toEqual({ ok: true, purgees: 1 });

    // Une action demandée mais jamais acquittée reste, même ancienne.
    expect(lire(racine).actions.map((x: { cible: string }) => x.cible).sort()).toEqual(['attente', 'limite', 'recente']);
    expect(attente.id).toBeDefined();
  });

  it('n\'écrit rien quand rien n\'est à purger', () => {
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    const avant = brut();

    expect(purger(racine, T0)).toEqual({ ok: true, purgees: 0 });
    expect(brut()).toBe(avant);
  });

  it('sans fichier : rien à purger, rien d\'écrit', () => {
    expect(purger(racine, T0)).toEqual({ ok: true, purgees: 0 });
    expect(existsSync(fichier())).toBe(false);
  });

  it('un fichier illisible n\'est jamais réécrit et la réponse dit « inconnu »', () => {
    ecrire('{ tronqué');

    expect(purger(racine, T0)).toEqual({ ok: false, raison: 'inconnu' });
    expect(brut()).toBe('{ tronqué');
  });
});
