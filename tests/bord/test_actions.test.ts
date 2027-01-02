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
  cibleProposee,
  cibleValide,
  lire,
  typeConnu,
  purger,
  remettre,
  // @ts-expect-error — module `.mjs` sans déclaration de types
} from '../../src/lib/bord/actions.mjs';

const T0 = new Date('2026-12-01T10:00:00Z');
const T1 = new Date('2026-12-01T10:05:00Z');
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

describe('cibleValide', () => {
  it.each(['inconnu', 'constructor', 'toString', '__proto__'])('un type inconnu (« %s ») rend `false`, sans lever', (type) => {
    expect(cibleValide(type, 'guid-1')).toBe(false);
  });

  it('un type connu juge sa cible', () => {
    expect(cibleValide('youtube-fait', 'guid-1')).toBe(true);
    expect(cibleValide('retirer-lien', 'ftp://exemple.test/x')).toBe(false);
  });
});

describe('cibleProposee : la cible du résumé ET acceptée par le magasin (une seule règle)', () => {
  const resume = (url: string, guid = 'guid-1') => ({
    reseaux: { episodes: [{ guid, youtube: { etat: 'a-faire' } }, { guid: 'fait-1', youtube: { etat: 'fait' } }] },
    liensMorts: { liste: [{ url, retirable: true }, { url: 'https://exemple.test/b', retirable: false }] },
  });

  it('une cible listée avec son bouton, de forme valide, est proposée', () => {
    const r = resume('https://exemple.test/a');
    expect([cibleProposee(r, 'retirer-lien', 'https://exemple.test/a'), cibleProposee(r, 'youtube-fait', 'guid-1')]).toEqual([true, true]);
  });

  it.each(['exemple.test/a', 'ftp://exemple.test/a', 'https://exemple.test/a\u0007'])(
    'un lien « retirable » dont l’adresse est « %s » n’est pas proposé : le magasin le refuserait',
    (url) => expect(cibleProposee(resume(url), 'retirer-lien', url)).toBe(false),
  );

  it('ni un guid à caractère de contrôle, ni un lien sans bouton, ni un épisode fait, ni un bloc inconnu', () => {
    expect(cibleProposee(resume('https://exemple.test/a', 'g\u0000'), 'youtube-fait', 'g\u0000')).toBe(false);
    expect(cibleProposee(resume('https://exemple.test/a'), 'retirer-lien', 'https://exemple.test/b')).toBe(false);
    expect(cibleProposee(resume('https://exemple.test/a'), 'youtube-fait', 'fait-1')).toBe(false);
    expect(cibleProposee({ reseaux: null, liensMorts: null }, 'youtube-fait', 'guid-1')).toBe(false);
  });

  it.each(['constructor', '__proto__', undefined, 3])('un type « %s » n’est pas connu', (type) => {
    expect(typeConnu(type) || cibleProposee(resume('https://exemple.test/a'), type, 'guid-1')).toBe(false);
  });
});

describe('lire, une erreur de lecture du système de fichiers', () => {
  it('(ici un dossier à la place du fichier) n\'est pas « inconnu » : elle est relancée, et rien n\'est écrit', () => {
    mkdirSync(fichier(), { recursive: true });

    expect(() => lire(racine)).toThrow(expect.objectContaining({ code: 'EISDIR', syscall: expect.any(String) }));
    expect(() => ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0)).toThrow(/EISDIR/);
    expect(() => purger(racine, T0)).toThrow(/EISDIR/);
    expect(readdirSync(path.dirname(fichier()))).toEqual(['actions.json']); // toujours le dossier, sans `.tmp`
  });
});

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
      remiseGenere: null,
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

  it('une cible qui a déjà une action d\'un autre type reçoit la sienne : deux gestes différents ne se confondent pas (BV-3, revue)', () => {
    ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, T0);

    // Un guid qui est une URL, et un lien mort à la même URL : deux clics, deux actions.
    const r = ajouter(racine, { type: 'youtube-fait', cible: lien(1) }, T0);

    expect(r.ok).toBe(true);
    expect(lire(racine).actions).toHaveLength(2);
  });

  it('une action déjà « faite » dont la cible est encore proposée se redemande : elle est remplacée, jamais doublée', () => {
    const a = ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, T0);
    remettre(racine, [a.action.id], T0);
    acquitter(racine, [{ id: a.action.id, etat: 'pr-ouverte', raison: null }], T1);
    expect(lire(racine).actions[0].etat).toBe('faite');

    const r = ajouter(racine, { type: 'retirer-lien', cible: lien(1) }, new Date('2026-12-02T10:00:00Z'));

    expect(r.ok).toBe(true);
    expect(lire(racine).actions).toEqual([{
      id: a.action.id, type: 'retirer-lien', cible: lien(1), heure: '2026-12-02T10:00:00.000Z',
      etat: 'demandee', raison: null, acquittee: null, remise: null, remiseGenere: null,
    }]);
  });

  it('seule une action « demandee » compte comme doublon, même quand une « faite » existe pour la cible', () => {
    ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0);
    const id = lire(racine).actions[0].id;
    remettre(racine, [id], T0);
    acquitter(racine, [{ id, etat: 'appliquee', raison: null }], T1);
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
    remettre(racine, [premiere.action.id], T0);
    acquitter(racine, [{ id: premiere.action.id, etat: 'refusee', raison: 'introuvable' }], T1);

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
    remettre(racine, [a.id, b.id, c.id], T0);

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
    remettre(racine, [a.id], T0);
    acquitter(racine, [{ id: a.id, etat: 'appliquee', raison: null }], T1);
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
    remettre(racine, [a.id, b.id], T0);

    const r = acquitter(racine, [
      { id: a.id, etat: 'refusee', raison: 'x'.repeat(300) },
      { id: b.id, etat: 'bizarre', raison: null },
    ], T1);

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

  it('une action demandée mais jamais remise à la chaîne n\'est pas acquittée, et rien n\'est écrit', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    const avant = brut();

    const r = acquitter(racine, [{ id: a.id, etat: 'appliquee', raison: 'ancienne' }], T0);

    expect(r).toEqual({ ok: true, acquittees: 0 });
    expect(brut()).toBe(avant);
  });

  const rendu = (id: string) => [{ id, etat: 'appliquee', raison: null }];
  const G1 = new Date('2026-12-01T10:00:00Z'); // le résumé dans la réponse duquel l'action est partie

  it('un rapport porté par un résumé généré APRÈS celui de la remise acquitte', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    remettre(racine, [a.id], T1, G1);

    expect(acquitter(racine, rendu(a.id), T1, new Date(G1.getTime() + 1000))).toEqual({ ok: true, acquittees: 1 });
    expect(lire(racine).actions[0].etat).toBe('faite');
  });

  it('un rapport porté par le MÊME résumé que la remise (même `genere`) ou par un plus ancien est refusé, rien n\'est écrit', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, T0).action;
    remettre(racine, [a.id], T1, G1);
    const avant = brut();

    expect(acquitter(racine, rendu(a.id), T1, G1)).toEqual({ ok: true, acquittees: 0 });
    expect(acquitter(racine, rendu(a.id), T1, new Date(G1.getTime() - 1))).toEqual({ ok: true, acquittees: 0 });
    expect(brut()).toBe(avant);
  });

  // Le site et la chaîne n'ont pas la même horloge : `remise` (site) ne se compare jamais à `genere` (chaîne).
  // Temps réel en secondes depuis T0 ; la chaîne lit `t + décalage`, le site lit `t`.
  it.each([['à l\'heure', 0], ['en avance de 30 s', 30_000], ['en avance de 10 min', 600_000], ['en retard de 10 min', -600_000]])(
    'chaîne %s : le vieux rapport ne clôt pas la redemande, le vrai rapport la clôt',
    (_nom, decalage) => {
      const vrai = (s: number) => new Date(T0.getTime() + s * 1000); // l'heure du site
      const chaine = (s: number) => new Date(T0.getTime() + s * 1000 + (decalage as number)); // celle de la chaîne
      const a = ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, vrai(-3600)).action;
      remettre(racine, [a.id], vrai(-3590), chaine(-3591));
      acquitter(racine, rendu(a.id), vrai(-3000), chaine(-3000)); // premier cycle, « faite »
      expect(lire(racine).actions[0].etat).toBe('faite');

      ajouter(racine, { type: 'youtube-fait', cible: 'guid-1' }, vrai(-5)); // redemandée
      remettre(racine, [a.id], vrai(10), chaine(9)); // sa réponse se perd
      const avant = brut();
      // La chaîne renvoie un résumé généré avant la redemande, qui porte le vieux rapport.
      expect(acquitter(racine, rendu(a.id), vrai(11), chaine(0))).toEqual({ ok: true, acquittees: 0 });
      expect(brut()).toBe(avant);
      expect(lire(racine).actions[0]).toMatchObject({ etat: 'demandee', remiseGenere: chaine(9).toISOString() });

      // Le résumé suivant, généré 5 minutes plus tard, porte le vrai rapport.
      expect(acquitter(racine, rendu(a.id), vrai(310), chaine(300))).toEqual({ ok: true, acquittees: 1 });
    },
  );

  it('une action remise dans un fichier écrit avant `remiseGenere` n\'est pas acquittée par le rapport du même passage, et l\'est après la remise suivante', () => {
    const ancienne = { id: 'abcdef12abcdef12', type: 'youtube-fait', cible: 'g', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null, remise: T0.toISOString() };
    ecrire(JSON.stringify({ version: 1, actions: [ancienne] }));
    const apres = new Date(G1.getTime() + 1000);

    expect(lire(racine).actions[0]).toMatchObject({ remise: T0.toISOString(), remiseGenere: null });
    expect(acquitter(racine, rendu(ancienne.id), apres, apres)).toEqual({ ok: true, acquittees: 0 });

    remettre(racine, [ancienne.id], T1, G1); // la remise suivante note le `genere`, sans repousser la `remise`
    expect(lire(racine).actions[0]).toMatchObject({ remise: T0.toISOString(), remiseGenere: G1.toISOString() });
    expect(acquitter(racine, rendu(ancienne.id), apres, G1)).toEqual({ ok: true, acquittees: 0 });
    expect(acquitter(racine, rendu(ancienne.id), apres, apres)).toEqual({ ok: true, acquittees: 1 });
  });

  it('sans fichier, rien à acquitter et rien d\'écrit', () => {
    expect(acquitter(racine, [{ id: 'abcdef12abcdef12', etat: 'appliquee', raison: null }], T0)).toEqual({ ok: true, acquittees: 0 });
    expect(existsSync(fichier())).toBe(false);
  });
});

describe('remise et annuler (la ligne disparaît tout de suite, l’annulation s’arrête à la remise)', () => {
  it('un fichier écrit avant le champ `remise` reste valide : l’absence vaut « pas remise », donc annulable', () => {
    const ancienne = { id: 'abcdef12abcdef12', type: 'youtube-fait', cible: 'g', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null };
    ecrire(JSON.stringify({ version: 1, actions: [ancienne] }));

    expect(lire(racine).actions[0]).toMatchObject({ remise: null });
    expect(annuler(racine, 'abcdef12abcdef12')).toEqual({ ok: true });
    expect(lire(racine).actions).toEqual([]);
  });

  it.each([['remise'], ['remiseGenere']])('un champ `%s` illisible rend le fichier « inconnu »', (champ) => {
    const a = { id: 'abcdef12abcdef12', type: 'youtube-fait', cible: 'g', heure: T0.toISOString(), etat: 'demandee', raison: null, acquittee: null, [champ]: 'hier' };
    ecrire(JSON.stringify({ version: 1, actions: [a] }));
    expect(lire(racine).etat).toBe('inconnu');
  });

  it('remettre note l’heure des seules actions demandées citées, garde la première remise, n’écrit rien sinon', () => {
    const a = ajouter(racine, { type: 'youtube-fait', cible: 'g1' }, T0).action;
    const b = ajouter(racine, { type: 'youtube-fait', cible: 'g2' }, T0).action;

    const genere = new Date('2026-12-01T10:04:30Z');
    expect(remettre(racine, [a.id], T1, genere)).toEqual({ ok: true });
    expect(lire(racine).actions.map((x: any) => x.remise)).toEqual([T1.toISOString(), null]);
    expect(lire(racine).actions.map((x: any) => x.remiseGenere)).toEqual([genere.toISOString(), null]);

    const avant = brut();
    expect(remettre(racine, [a.id, 'inconnu'], new Date('2026-12-01T12:00:00Z'), new Date('2026-12-01T11:59:00Z'))).toEqual({ ok: true });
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
    remettre(racine, [a.id], T0);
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
    remettre(racine, [vieille.id, recente.id, limite.id], j(200));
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
