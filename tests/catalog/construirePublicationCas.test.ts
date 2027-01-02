/**
 * La ligne de commande du constructeur, suite (PR-03c, plan § 6.7 et § 7.3) :
 * le renvoi complet `migration`, le registre, les défauts tirés de
 * l'emplacement du script (M12), les messages des chemins rares, et le
 * lancement direct.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { estSous } from '../../scripts/construire-publication-options.ts';
import { verifierCorps } from '../../src/lib/catalog/canonique.ts';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import { E1, E2, episode, item, nettoyerDossiers, SOURCE } from './catalogueFixture.ts';
import { avecE3, E3, etatPublie, fichier, lancer, premiere, surDisque } from './constructeurOutil.ts';

afterAll(nettoyerDossiers);
const SCRIPT = fileURLToPath(new URL('../../scripts/construire-publication.ts', import.meta.url));
const REFERENCE = fileURLToPath(new URL('../fixtures/corpus-exemple/divergences-connues.json', import.meta.url));
const lireJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

describe('--complet migration (PR03-D27)', () => {
  it('depuis l’export en ligne : base n et son empreinte, apres n + 1, motif migration', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const suite = surDisque(avecE3());
    const sortie = join(racine, 'm');
    const r = lancer([...suite.communes, '--sortie', sortie, '--complet', 'migration', '--depuis', depart, '--numero', '6', '--etat', etatPublie(racine, [E3])]);
    expect(r.code, r.err).toBe(0);
    const corps = verifierCorps(readFileSync(join(sortie, 'complet.json')));
    expect(corps).toMatchObject({ type: 'complet', motif: 'migration', base: { numero: 6, empreinte: lireExport(readFileSync(depart)).empreinte }, apres: { numero: 7 } });
  });
});

describe('--registre (PR03-D36)', () => {
  const registre = (ids: Record<string, unknown>) => ({ schemaVersion: 1, source: SOURCE, ids });

  it('une suppression d’une œuvre absente du départ, d’accord avec le registre : acceptée ; sans --registre : bloquée', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const evts = fichier(racine, 'evts.json', [{ rang: 0, type: 'supprimer', id: 'zz' }]);
    const reg = fichier(racine, 'registre.json', registre({ zz: { etat: 'supprime', cles: [] } }));
    const avec = (n: string, ...x: string[]) => lancer([...communes, '--sortie', join(racine, n), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--evenements', evts, ...x]);
    expect(avec('a', '--registre', reg).code).toBe(0);
    const sans = avec('b');
    expect([sans.code, sans.err.split('\n')[1]]).toEqual([1, '  ✗ registre-requis oeuvres — les événements de zz, absentes du départ, se recoupent avec le registre : --registre manque (PR03-D36, D39)']);
  });

  it('un registre hors schéma, ou d’une autre source : code 1, le fichier et la raison', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const reg = fichier(racine, 'autre.json', { ...registre({}), source: 'autre' });
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--registre', reg]);
    expect([r.code, r.err]).toEqual([1, `--registre ${reg} : le registre est celui de la source « autre », pas de « ${SOURCE} »`]);
  });
});

describe('M12 : les défauts se tirent de l’emplacement du script, jamais du dossier courant', () => {
  it('lancé depuis un autre dossier, ni ses vignettes ni sa référence ne sont lues', () => {
    const m = { episodes: [episode(E1, { youtubeUrl: 'https://www.youtube.com/watch?v=exemple0001' }), episode(E2)] };
    const { racine, contenu } = surDisque(m);
    // Le dossier courant : une vignette et une référence illisible, à ne pas prendre.
    const ailleurs = join(racine, 'ailleurs');
    mkdirSync(join(ailleurs, 'public', 'vignettes'), { recursive: true });
    mkdirSync(join(ailleurs, 'tools', 'data'), { recursive: true });
    writeFileSync(join(ailleurs, 'public', 'vignettes', 'yt-exemple0001-mq.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
    writeFileSync(join(ailleurs, 'tools', 'data', 'divergences-connues.json'), 'pas du JSON');
    const depuis = (sortie: string, ...plus: string[]) => spawnSync(process.execPath,
      [SCRIPT, '--contenu', contenu, '--source', SOURCE, '--sortie', join(racine, sortie), '--complet', 'premiere', '--amorcage', ...plus], { cwd: ailleurs, encoding: 'utf8' });
    // La référence par défaut : avec les vraies données le constructeur sort 0, sans elles il nomme son propre dépôt.
    expect(depuis('defauts').stderr).not.toContain('ailleurs');
    // Les vignettes par défaut : avec les vraies données la construction aboutit sans la vignette du dossier courant ;
    // sans elles, le dossier de son dépôt n'existe pas et elle bloque.
    const r = depuis('vignettes', '--reference', REFERENCE);
    const complet = join(racine, 'vignettes', 'complet.json');
    if (r.status === 0) expect(readFileSync(complet, 'utf8')).not.toContain('yt-exemple0001');
    else expect(r.stderr).toContain('source-manquante');
  });
});

describe('--verifier-seulement rendu à `rapporter` (PR-SAUVEGARDE, S1 ; D41)', () => {
  it('CP-1 : le rapport est reçu en objet sur un succès (bloquants vides) et sur un refus (bloquants triés), et rien ne s’affiche', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const etat = etatPublie(racine);
    const vraie = lireExport(readFileSync(depart)).empreinte as string;
    const recus: Record<string, unknown>[] = [];
    const rapporter = (r: Record<string, unknown>): void => void recus.push(r);

    const ok = lancer([...communes, '--verifier-seulement', '--etat', etat, '--export', depart, '--attendu', vraie], { rapporter });
    expect([ok.code, ok.out, ok.err]).toEqual([0, '', '']);
    expect(recus).toHaveLength(1);
    expect(recus[0]).toMatchObject({ v: 1, mode: 'verifier', source: SOURCE, bloquants: [], empreinteExport: vraie });

    const faux = lancer([...communes, '--verifier-seulement', '--etat', etat, '--export', depart, '--attendu', '2'.repeat(64)], { rapporter });
    expect([faux.code, faux.out, faux.err]).toEqual([1, '', '']);
    expect(recus).toHaveLength(2);
    expect(recus[1]).toMatchObject({ mode: 'verifier', bloquants: [{ regle: 'attendu', message: `l’empreinte de l’export est ${vraie}, et non ${'2'.repeat(64)}` }] });
  });
});

describe('les messages des chemins rares', () => {
  it('--evenements qui n’est pas du JSON ; --json sur un bloquant ; --attendu faux contre l’export', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const etat = etatPublie(racine);
    const mauvais = fichier(racine, 'mauvais.json', '[');
    expect(lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etat, '--evenements', mauvais]).err).toMatch(/^--evenements .*mauvais\.json : JSON illisible, /);
    const contre = fichier(racine, 'contre.json', [{ rang: 0, type: 'retablirEpisode', guid: E1 }]);
    const json = lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etat, '--evenements', contre, '--json']);
    expect(JSON.parse(json.out)).toMatchObject({ mode: 'lot', bloquants: [{ regle: 'EVT-3', cle: E1 }] });
    const faux = lancer([...communes, '--verifier-seulement', '--etat', etat, '--export', depart, '--attendu', '2'.repeat(64)]);
    expect(faux.err).toContain(`✗ attendu — l’empreinte de l’export est ${lireExport(readFileSync(depart)).empreinte}, et non ${'2'.repeat(64)}`);
  });

  it('le texte dit de refaire la mesure quand l’export dépasse deux fois --mesure', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--mesure', '100,500']);
    expect(r.out.split('\n')[2]).toBe('l’export dépasse deux fois --mesure : refaire la mesure (03 § 3.4)');
  });

  it('un --sortie de plus de dix fichiers ; un --sortie illisible ; --verifier-seulement sans --etat', () => {
    const { racine, communes } = surDisque();
    const plein = join(racine, 'plein');
    mkdirSync(plein);
    for (let i = 0; i < 12; i += 1) writeFileSync(join(plein, `f${String(i).padStart(2, '0')}`), '');
    const args = (s: string) => [...communes, '--sortie', s, '--complet', 'premiere', '--amorcage'];
    expect(lancer(args(plein)).err.split('\n')[0]).toBe(`--sortie ${plein} n’est pas vide (f00, f01, f02, f03, f04, f05, f06, f07, f08, f09… (12 en tout)) : le vider, ou en donner un autre ; rien n’a été écrit`);
    expect(lancer(args(join(racine, 'a\u0000b'))).err.split('\n')[0]).toMatch(/^--sortie .* : illisible \(/);
    expect(lancer([...communes, '--verifier-seulement']).err.split('\n')[0]).toBe('--etat est exigée avec --verifier-seulement');
  });

  it('--amorcage sur un épisode sans GUID : il n’entre pas dans l’état, et sans-id bloque', () => {
    const { racine, communes } = surDisque({ episodes: [episode(E1), episode(E2), { sourceId: SOURCE, title: 'Sans GUID' }] });
    const r = lancer([...communes, '--sortie', join(racine, 's'), '--complet', 'premiere', '--amorcage']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/✗ sans-id /);
  });

  it('F7 : un --sortie sous un fichier est une erreur d’usage, sous Windows comme sous Linux', () => {
    const { racine, communes } = surDisque();
    const f = fichier(racine, 'f.txt', 'x');
    const r = lancer([...communes, '--sortie', join(f, 'a', 'b'), '--complet', 'premiere', '--amorcage']);
    expect([r.code, r.err.split('\n')[0]]).toEqual([2, `--sortie ${join(f, 'a', 'b')} : ${f} est un fichier, pas un dossier : en donner un autre`]);
    expect(readFileSync(f, 'utf8')).toBe('x');
  });

  // Une jonction sous Windows (sans droit particulier), un lien symbolique sous Linux : `type` n'y compte pas.
  it('E-1 : --sortie sur un lien cassé, ou sous lui : erreur d’usage avant le calcul, jamais une erreur tardive à l’écriture', () => {
    const { racine, communes } = surDisque();
    const lien = join(racine, 'lien-casse');
    symlinkSync(join(racine, 'absent'), lien, 'junction');
    for (const sortie of [lien, join(lien, 'a')]) {
      const r = lancer([...communes, '--sortie', sortie, '--complet', 'premiere', '--amorcage']);
      expect([r.code, r.err.split('\n')[0]]).toEqual([2, `--sortie ${sortie} : ${lien} est un lien cassé ou illisible : en donner un autre`]);
    }
  });

  it('F7 : ENOTDIR, ce que répond Linux sous un fichier, suit le chemin d’ENOENT (mutation : retirer ENOTDIR de sortieLibre)', async () => {
    const { racine, communes } = surDisque();
    const f = fichier(racine, 'f.txt', 'x');
    const sortie = join(f, 'a', 'b');
    vi.doMock('node:fs', async (importOriginal) => {
      const vrai = await importOriginal<typeof import('node:fs')>();
      const statSync = ((...a: Parameters<typeof vrai.statSync>) => {
        if (String(a[0]).startsWith(`${f}${sep}`)) throw Object.assign(new Error('ENOTDIR (simulé)'), { code: 'ENOTDIR' });
        return vrai.statSync(...a);
      }) as typeof vrai.statSync;
      return { ...vrai, default: { ...vrai, statSync }, statSync };
    });
    try {
      vi.resetModules();
      const { ErreurUsage, lireOptions } = await import('../../scripts/construire-publication-options.ts');
      const lire = () => lireOptions([...communes, '--sortie', sortie, '--complet', 'premiere', '--amorcage'], {}, racine);
      expect(lire).toThrow(ErreurUsage);
      expect(lire).toThrow(`--sortie ${sortie} : ${f} est un fichier, pas un dossier : en donner un autre`);
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
  });

  it('F9 : l’usage dit le code 2 des erreurs de configuration ; les bloquants de toutes les étapes sont triés', () => {
    const { racine, communes } = surDisque();
    expect(lancer([...communes, '--inconnue']).err).toContain('2 erreur d\'usage ou de configuration');
    const depart = premiere(racine, communes);
    const abime = surDisque({ items: [item('a', { year: 'deux mille' }), item('b')] });
    const r = lancer([...abime.communes, '--sortie', join(racine, 's'), '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--empreinte-depart', '0'.repeat(64)]);
    expect(r.err.split('\n').slice(1).map((l) => l.split(' — ')[0])).toEqual(['  ✗ empreinte-depart', '  ✗ ecart-nouveau ubm-1 year', '  ✗ ecart-nouveau ubm-3 year', '  ✗ type-champ oeuvres a year']);
  });

  it('F8 : le rapport note --empreinte-depart et --arbitrages parmi les options employées', () => {
    const { racine, communes } = surDisque();
    const depart = premiere(racine, communes);
    const arbitrages = join(racine, 'arbitrages');
    mkdirSync(arbitrages);
    writeFileSync(join(arbitrages, 'lot5-decisions-2026-11-09.json'), JSON.stringify({ lot: 5, regle: 'C3', champ: 'links', decidePar: 'editeur', le: '2026-11-09', entites: [] }));
    const vraie = lireExport(readFileSync(depart)).empreinte as string;
    const sortie = join(racine, 's');
    const r = lancer([...communes, '--sortie', sortie, '--depuis', depart, '--numero', '1', '--etat', etatPublie(racine), '--empreinte-depart', vraie, '--arbitrages', arbitrages]);
    expect(r.code, r.err).toBe(0);
    expect(lireJson(join(sortie, 'rapport.json')).options).toEqual({ amorcage: false, evenements: false, registre: false, retraitsMassifs: [], empreinteDepart: vraie, arbitrages });
  });
});

describe('estSous : « --sortie dans --contenu » sur les chemins réels', () => {
  it('un dossier voisin n’est pas dedans ; un chemin absent se lit par son plus proche parent', () => {
    const d = surDisque().racine;
    expect(estSous(join(d, 'b'), join(d, 'a'))).toBe(false);
    expect(estSous(join(d, 'a', 'x', 'y'), join(d, 'a'))).toBe(true);
    expect(estSous(join(d, 'a'), join(d, 'a'))).toBe(true);
  });

  it.runIf(process.platform === 'win32')('un lecteur absent : le plus proche parent existant est la racine elle-même', () => {
    expect(estSous('Q:\\nulle\\part', 'Q:\\nulle')).toBe(true);
    const { communes } = surDisque();
    expect(lancer([...communes, '--sortie', 'Q:\\nulle\\part', '--complet', 'premiere', '--amorcage']).err.split('\n')[0]).toBe('--sortie Q:\\nulle\\part : aucun de ses dossiers parents n\'existe');
  });
});

describe('le lancement direct', () => {
  it('process.argv[1] est le script : le code de principal devient le code de sortie', async () => {
    const argv = process.argv;
    const code = process.exitCode;
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.argv = [argv[0], SCRIPT, '--inconnue'];
    try {
      vi.resetModules();
      await import('../../scripts/construire-publication.ts');
      expect(process.exitCode).toBe(2);
    } finally {
      process.argv = argv;
      process.exitCode = code;
      erreur.mockRestore();
    }
  });
});

describe('les chemins par défaut du constructeur (revue 1 de PR-04b-1, F2)', () => {
  it('sans --vignettes, --reference ni --creator-flags : leurs chemins sous la racine du dépôt ; --creator-flags donné l’emporte', async () => {
    const { lireOptions } = await import('../../scripts/construire-publication-options.ts');
    const racine = join(tmpdir(), 'depot');
    const args = ['--contenu', 'c', '--source', 'un', '--sortie', 's', '--complet', 'premiere', '--amorcage'];
    const o = lireOptions(args, {}, racine);
    expect([o.vignettes, o.reference, o.creatorFlags]).toEqual([
      join(racine, 'public', 'vignettes'), join(racine, 'tools', 'data', 'divergences-connues.json'), join(racine, 'tools', 'data', 'creator-flags.json'),
    ]);
    expect(lireOptions([...args, '--creator-flags', join(racine, 'f.json')], {}, racine).creatorFlags).toBe(join(racine, 'f.json'));
  });
});
