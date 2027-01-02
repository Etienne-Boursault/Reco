/**
 * Le publieur lancé sous le verrou par le tour (PR-ATELIER, tranche C2a, plan § 3.5 T-PUBLIEUR) :
 * - PUB-H2b : `filsDe(...).argv` commence par `prefixeVerrou(...)`, la même liste, et elle suit le dossier ;
 * - PUB-H2 : `scripts/publieur-sous-verrou.ts` lance exactement `filsDe(...).argv` et rend le code du fils, 75 compris ;
 *   avec `--python`, `prefixeVerrou(...)` suivi de `python3` et des arguments, tels quels, sans shell ;
 * - T1-4 (revue de la partie A) : dans un tour, le fils reçoit les descripteurs 7 et 9 (H15 fausse), par la liste de
 *   `optionsDescripteursDuTour`, que ces tests ne recopient pas (ses cas sont jugés dans `ecrivainPython.test.ts`).
 * Les attendus viennent de `filsDe` et de `prefixeVerrou` eux-mêmes ; seule la liste de descripteurs est écrite en dur.
 * `flock` n'existe pas sur le poste : le lancement est un faux, la chaîne réelle se joue dans GAR-9 (Linux).
 */
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { filsDe, prefixeVerrou } from '../../src/publieur/lanceur.ts';
import { lancerSousVerrou } from '../../src/publieur/sousVerrou.ts';

const DOSSIER = '/publication';
const SOURCE = 'un-bon-moment';
const ENV = { PATH: '/bin', RECO_PUBLICATION_DOSSIER: DOSSIER };
const SCRIPT = fileURLToPath(new URL('../../scripts/publieur-sous-verrou.ts', import.meta.url));

type Appel = { commande: string; args: readonly string[]; options: { env?: unknown; stdio?: unknown } };

/** Un faux lancement qui note l'appel et rend `rendu`. */
const faux = (appels: Appel[], rendu: Partial<SpawnSyncReturns<Buffer>>) =>
  ((commande: string, args: readonly string[], options: Appel['options']) => { appels.push({ commande, args, options }); return rendu; }) as never;

/** `fichier` dit si 7 et 9 sont des fichiers ordinaires (ce qu'est un tour). */
function jouer(args: readonly string[], rendu: Partial<SpawnSyncReturns<Buffer>> = { status: 0 }, env: Record<string, string | undefined> = ENV, fichier = false) {
  const appels: Appel[] = [];
  const erreurs: string[] = [];
  const code = lancerSousVerrou(args, env, { lancer: faux(appels, rendu), erreur: (t) => void erreurs.push(t), fichier: () => fichier });
  return { code, appels, erreurs };
}
const argvDe = (a: Appel): string[] => [a.commande, ...a.args];

describe('PUB-H2b : le préfixe du verrou n’existe qu’une fois', () => {
  it('`filsDe(...).argv` commence par `prefixeVerrou(dossier)`, pour deux dossiers différents', () => {
    for (const dossier of ['/publication', '/ailleurs/publication']) {
      const prefixe = prefixeVerrou(dossier);
      expect(prefixe.length).toBeGreaterThan(0);
      expect(filsDe({ dossier, source: SOURCE, jeton: '' }, 'recuperer', [], {}).argv.slice(0, prefixe.length)).toEqual(prefixe);
    }
    expect(prefixeVerrou('/publication')).not.toEqual(prefixeVerrou('/ailleurs/publication'));
  });
});

describe('PUB-H2 : une commande du publieur', () => {
  it('lance exactement `filsDe(...).argv` : `recuperer` avec sa sortie de chaîne', () => {
    const { code, appels, erreurs } = jouer(['recuperer', '--source', SOURCE, '--sortie-chaine', '/app/tools/output']);
    expect(appels).toHaveLength(1);
    expect(argvDe(appels[0]!)).toEqual(filsDe({ dossier: DOSSIER, source: SOURCE, jeton: '' }, 'recuperer', ['--sortie-chaine', '/app/tools/output'], ENV).argv);
    expect([code, erreurs]).toEqual([0, []]);
  });

  it('lance exactement `filsDe(...).argv` : `preparer` garde l’argument après `--` à sa place', () => {
    const { appels } = jouer(['preparer', '--source', SOURCE, '--sortie-chaine', '/app/tools/output', '--', 'lot']);
    expect(argvDe(appels[0]!)).toEqual(filsDe({ dossier: DOSSIER, source: SOURCE, jeton: '' }, 'preparer', ['--sortie-chaine', '/app/tools/output', '--', 'lot'], ENV).argv);
  });

  it('la source lue est celle de la ligne, le dossier celui de l’environnement', () => {
    const { appels } = jouer(['verifier', '--source', 'autre'], { status: 0 }, { RECO_PUBLICATION_DOSSIER: '/ailleurs' });
    expect(argvDe(appels[0]!)).toEqual(filsDe({ dossier: '/ailleurs', source: 'autre', jeton: '' }, 'verifier', [], {}).argv);
  });

  it('le fils reçoit l’environnement du tour (sortie lisible, pas le JSON de l’écoute)', () => {
    const { appels } = jouer(['recuperer', '--source', SOURCE]);
    expect(appels[0]!.options.env).toEqual(ENV);
    const lisible = { ...ENV, RECO_PUBLICATION_SORTIE: 'texte' };
    expect(jouer(['recuperer', '--source', SOURCE], { status: 0 }, lisible).appels[0]!.options.env).toEqual(lisible);
  });

  it('T1-13 : le jeton de l’écran n’arrive à aucune commande du tour, sauf `publier-ecran` (la règle de `filsDe`)', () => {
    const avecJeton = { ...ENV, RECO_PUBLICATION_ECRAN_JETON: 'jeton-secret' };
    for (const args of [['recuperer', '--source', SOURCE], ['verifier', '--source', SOURCE], ['--python', 'tools/reconcilier_identifiants.py', '--source', SOURCE]]) {
      const env = jouer(args, { status: 0 }, avecJeton).appels[0]!.options.env as Record<string, string | undefined>;
      expect(env.RECO_PUBLICATION_ECRAN_JETON, args[0]).toBeUndefined();
      expect(env.PATH).toBe('/bin');
    }
    const ecran = jouer(['publier-ecran', '--source', SOURCE], { status: 0 }, avecJeton).appels[0]!.options.env as Record<string, string | undefined>;
    expect(ecran.RECO_PUBLICATION_ECRAN_JETON).toBe(filsDe({ dossier: DOSSIER, source: SOURCE, jeton: '' }, 'publier-ecran', [], avecJeton).env.RECO_PUBLICATION_ECRAN_JETON);
  });

  it.each([75, 0, 1, 4, 2])('rend le code du fils : %i (75 : le verrou de la chaîne est tenu)', (status) => {
    expect(jouer(['verifier', '--source', SOURCE], { status }).code).toBe(status);
  });

  it('un fils tué par un signal rend 128 plus son numéro', () => {
    expect(jouer(['verifier', '--source', SOURCE], { status: null, signal: 'SIGKILL' }).code).toBe(137);
  });

  it('ni code ni signal : 128, jamais 0', () => {
    expect(jouer(['verifier', '--source', SOURCE], { status: null, signal: null }).code).toBe(128);
  });

  it('un fils qui ne se lance pas rend 71 et le dit', () => {
    const { code, erreurs } = jouer(['verifier', '--source', SOURCE], { status: null, error: new Error('spawn flock ENOENT') });
    expect([code, erreurs]).toEqual([71, ['publieur-sous-verrou : le publieur ne se lance pas : spawn flock ENOENT']]);
  });
});

describe('PUB-H2 : `--python <outil> <arguments…>`', () => {
  const PYTHON = process.platform === 'win32' ? 'python' : 'python3'; // attendu écrit en dur (F6), non `commandePython`

  it('lance `prefixeVerrou(dossier)`, l’interpréteur Python et les arguments, tels quels, sans shell', () => {
    const args = ['tools/reconcilier_identifiants.py', '--source', SOURCE, '--', 'a b', '$HOME', '"q"', ''];
    const { code, appels } = jouer(['--python', ...args], { status: 75 });
    expect(argvDe(appels[0]!)).toEqual([...prefixeVerrou(DOSSIER), PYTHON, ...args]);
    expect(code).toBe(75);
  });

  it('T1-13 : `RECO_PYTHON` désigne l’interpréteur, comme pour l’écrivain Python (`commandePython`)', () => {
    const { appels } = jouer(['--python', 'x.py'], { status: 0 }, { ...ENV, RECO_PYTHON: '/opt/py/bin/python3.12' });
    expect(argvDe(appels[0]!)).toEqual([...prefixeVerrou(DOSSIER), '/opt/py/bin/python3.12', 'x.py']);
  });

  it('le dossier de l’environnement donne le verrou', () => {
    const { appels } = jouer(['--python', 'x.py'], { status: 0 }, { RECO_PUBLICATION_DOSSIER: '/ailleurs' });
    expect(argvDe(appels[0]!)).toEqual([...prefixeVerrou('/ailleurs'), PYTHON, 'x.py']);
  });
});

describe('T1-4 : les descripteurs du tour', () => {
  const COMMANDE = ['recuperer', '--source', SOURCE];
  const TOUR = { ...ENV, RECO_TOUR_VERROU: '1' };

  it('dans un tour (RECO_TOUR_VERROU=1, 7 et 9 des fichiers) : 0 à 2 hérités, 7 et 9 passés aux mêmes numéros', () => {
    const attendu = ['inherit', 'inherit', 'inherit', 'ignore', 'ignore', 'ignore', 'ignore', 7, 'ignore', 9];
    expect(jouer(COMMANDE, { status: 0 }, TOUR, true).appels[0]!.options.stdio).toEqual(attendu);
    expect(jouer(['--python', 'x.py'], { status: 0 }, TOUR, true).appels[0]!.options.stdio).toEqual(attendu);
  });

  it('hors d’un tour, ou 7 et 9 pas des fichiers : tout est hérité', () => {
    expect(jouer(COMMANDE, { status: 0 }, ENV, true).appels[0]!.options.stdio).toBe('inherit');
    expect(jouer(COMMANDE, { status: 0 }, TOUR, false).appels[0]!.options.stdio).toBe('inherit');
  });

  it('le `fstat` réel par défaut ne lève pas, que 7 et 9 soient ouverts ou non', () => {
    const appels: Appel[] = [];
    expect(lancerSousVerrou(COMMANDE, TOUR, { lancer: faux(appels, { status: 0 }), erreur: () => {} })).toBe(0);
    expect(appels).toHaveLength(1);
  });
});

// La chaîne réelle (Linux, `flock` et `python3` présents) : une coquille ouvre 7 et 9 comme `entree.sh`, puis le script, `flock`,
// `env` et un Python qui vérifie que 7 et 9 sont arrivés. Sans les descripteurs passés (H15), le Python lève `EBADF`.
const outil = (nom: string, arg: string): boolean => spawnSync(nom, [arg], { stdio: 'ignore' }).status === 0;
const LINUX = process.platform === 'linux' && outil('flock', '--version') && outil('python3', '--version');

describe.skipIf(!LINUX)('T1-4 : la chaîne réelle, de la coquille d’un tour au Python sous `flock`', () => {
  const COQUILLE = 'exec 7>>"$1"; exec 9<"$2"; exec "$3" "$4" --python -c "$5"';
  const juge = "import os, stat\nfor fd in (7, 9):\n    assert stat.S_ISREG(os.fstat(fd).st_mode)\nprint('7 et 9 reçus')";
  const lancer = (tour: string | undefined) => {
    const dir = mkdtempSync(join(tmpdir(), 'sous-verrou-'));
    const [sept, neuf] = [join(dir, 'sept'), join(dir, 'neuf')];
    writeFileSync(sept, '');
    writeFileSync(neuf, '');
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', RECO_PUBLICATION_DOSSIER: dir };
    if (tour !== undefined) env.RECO_TOUR_VERROU = tour;
    return spawnSync('sh', ['-c', COQUILLE, 'sh', sept, neuf, process.execPath, SCRIPT, juge], { env, encoding: 'utf8', timeout: 60_000 });
  };

  it('dans un tour, le Python lancé sous le verrou reçoit 7 et 9 : code 0, rien sur la sortie d’erreur', () => {
    const r = lancer('1');
    expect([r.status, r.stdout, r.stderr]).toEqual([0, '7 et 9 reçus\n', '']);
  });

  it('hors d’un tour (variable absente), rien n’est passé : le Python rend 1 (le témoin du test d’au-dessus)', () => {
    const r = lancer(undefined);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('OSError');
  });
});

describe('PUB-H2 : un appel faux ne lance rien et rend 2', () => {
  const USAGE = 'usage : publieur-sous-verrou';
  const DOSSIER_FAUX = 'RECO_PUBLICATION_DOSSIER : attendu un chemin absolu';
  const REFUS: [string, readonly string[], Record<string, string | undefined>, string][] = [
    ['aucun argument', [], ENV, USAGE],
    ['pas de source', ['recuperer'], ENV, USAGE],
    ['la source n’est pas juste après la commande', ['recuperer', '--sortie-chaine', 'x', '--source', SOURCE], ENV, USAGE],
    ['une source sans valeur', ['recuperer', '--source'], ENV, USAGE],
    ['`--python` sans outil', ['--python'], ENV, USAGE],
    ['dossier absent', ['recuperer', '--source', SOURCE], { PATH: '/bin' }, DOSSIER_FAUX],
    ['dossier vide', ['recuperer', '--source', SOURCE], { RECO_PUBLICATION_DOSSIER: '' }, DOSSIER_FAUX],
    ['dossier relatif, `--python`', ['--python', 'x.py'], { RECO_PUBLICATION_DOSSIER: 'valeur-relative' }, DOSSIER_FAUX],
  ];
  it.each(REFUS)('%s', (_nom, args, env, message) => {
    const { code, appels, erreurs } = jouer(args, { status: 0 }, env);
    expect([code, appels]).toEqual([2, []]);
    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]).toContain(message);
    expect(erreurs[0]).not.toContain('valeur-relative'); // le nom de la variable, jamais sa valeur
  });

  it('le script rend ce code et écrit l’usage sur la sortie d’erreur', () => {
    const r = spawnSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8', timeout: 60_000 });
    expect([r.status, r.stdout]).toEqual([2, '']);
    expect(r.stderr).toContain('usage : publieur-sous-verrou');
  });
});
