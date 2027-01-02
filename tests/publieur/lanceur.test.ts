/**
 * Le lanceur du fils de l'écoute (plan PR-07b § 1.3 et § 5.3 ; PR07b-D2, D34, D25) :
 * - LANCEUR-1 : l'argv sous `flock -F -E 75 -w 60`, `--source` de l'écoute ; le jeton de l'écran jamais dans l'argv, dans
 *   l'environnement de `publier-ecran` seule ; `RECO_PUBLICATION_SORTIE=json` dans tous ;
 * - LANCEUR-3 : la borne (1 s, marge de 10 s : F15), qui tue le groupe du fils, petit-fils compris (Linux seul) ; la sortie
 *   standard bornée à 4 Mio ; un lancement qui échoue ; la sortie d'erreur au journal.
 * `flock` n'existe pas sur le poste (Git Bash) : LANCEUR-1 juge l'argv sans le lancer, et LANCEUR-3 lance un faux fils
 * (`process.execPath -e …`) sans `flock` ; le vrai fils se joue en 3.3 (LANCEUR-2), le vrai verrou sur venus.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filsDe, lancerFils } from '../../src/publieur/lanceur.ts';
import type { Fils } from '../../src/publieur/lanceur.ts';

const SCRIPT = fileURLToPath(new URL('../../scripts/publieur.ts', import.meta.url));
const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const CONF = { dossier: '/publication', source: 'venus', jeton: JETON };
const DOSSIER = mkdtempSync(join(tmpdir(), 'lanceur-'));

describe('LANCEUR-1 (PR07b-D34) : l’argv et l’environnement du fils', () => {
  it('lever : flock -F -E 75 -w 60 sur le verrou du dossier, env RECO_PUBLICATION_VERROU=1, Node sur scripts/publieur.ts, la commande, --source avant les arguments (un argument après -- peut commencer par --)', () => {
    const f = filsDe(CONF, 'lever', ['--', 'BLOQUE-ECHECS-REMISE'], { PATH: '/bin', RECO_PUBLICATION_ECRAN_JETON: 'hérité' });
    expect(f.argv).toEqual([
      'flock', '-F', '-E', '75', '-w', '60', join('/publication', '.publication.lock'),
      'env', 'RECO_PUBLICATION_VERROU=1', process.execPath, SCRIPT, 'lever', '--source', 'venus', '--', 'BLOQUE-ECHECS-REMISE',
    ]);
    // Un jeton de l'écran hérité ne passe jamais à une autre commande que publier-ecran.
    expect(f.env).toEqual({ PATH: '/bin', RECO_PUBLICATION_SORTIE: 'json' });
  });

  it('publier-ecran : le jeton dans l’environnement, jamais dans un élément de l’argv', () => {
    const f = filsDe(CONF, 'publier-ecran', ['prep-1', '--lot', 'abc'], { PATH: '/bin' });
    expect(f.env).toEqual({ PATH: '/bin', RECO_PUBLICATION_SORTIE: 'json', RECO_PUBLICATION_ECRAN_JETON: JETON });
    expect(f.argv.filter((a) => a.includes(JETON))).toEqual([]);
    expect(f.argv.slice(11)).toEqual(['publier-ecran', '--source', 'venus', 'prep-1', '--lot', 'abc']);
  });
});

/** Un faux fils : Node sur un script court, sans `flock`. */
const faux = (script: string, env: Record<string, string | undefined> = {}): Fils => ({ argv: [process.execPath, '-e', script], env: { ...process.env, ...env } });

describe('LANCEUR-3 (PR07b-D34) : la borne, la sortie bornée, le lancement', () => {
  it('un fils fini : son code, sa sortie standard entière, sa sortie d’erreur au journal ; il reçoit l’environnement donné', async () => {
    const journal: string[] = [];
    const r = await lancerFils(faux('process.stdout.write(process.env.ESSAI + "\\n"); process.stderr.write("panne é\\n"); process.exitCode = 3', { ESSAI: '{"a":1}' }), { borneMs: 60_000, journal: (t) => void journal.push(t) });
    expect(r).toEqual({ etat: 'fini', code: 3, signal: null, stdout: '{"a":1}\n' });
    expect(journal.join('')).toBe('panne é\n');
  });

  it('un fils qui dépasse sa borne (1 s) est tué : etat borne, bien avant la marge de 10 s', async () => {
    const r = await lancerFils(faux('setInterval(() => {}, 1000)'), { borneMs: 1000, journal: () => {} });
    expect(r).toEqual({ etat: 'borne' });
  }, 11_000);

  describe('la borne quand le groupe ne peut pas être tué (T1-3, T1-8)', () => {
    afterEach(() => void vi.restoreAllMocks());

    it('T1-3 : le repli sur le fils seul écrit une ligne au journal (le code de l’erreur), le fils meurt quand même', async () => {
      vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      });
      const journal: string[] = [];
      const r = await lancerFils(faux('setInterval(() => {}, 1000)'), { borneMs: 1000, journal: (t) => void journal.push(t) });
      expect([r, journal]).toEqual([{ etat: 'borne' }, ['[ecoute] le groupe du fils n’a pas pu être tué (EPERM) : le fils seul l’est']]);
    }, 11_000);

    it('T1-8 : un `error` synchrone de enfant.kill (EPERM) ne change pas etat borne en lancement', async () => {
      vi.spyOn(process, 'kill').mockImplementation(() => {
        throw new Error('pas de groupe');
      });
      const vrai = ChildProcess.prototype.kill;
      vi.spyOn(ChildProcess.prototype, 'kill').mockImplementation(function (this: ChildProcess, ...a) {
        this.emit('error', Object.assign(new Error('EPERM'), { code: 'EPERM' }));
        return vrai.apply(this, a);
      });
      expect(await lancerFils(faux('setInterval(() => {}, 1000)'), { borneMs: 1000, journal: () => {} })).toEqual({ etat: 'borne' });
    }, 11_000);

    it('D-4 : les morceaux qui suivent le dépassement ne tuent pas une seconde fois : une seule ligne au journal', async () => {
      vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      });
      let ferme: Promise<unknown> | undefined;
      // Le fils n'est pas tué pour de bon : il finit d'écrire, et le reste de sa sortie arrive après le dépassement.
      const tuer = vi.spyOn(ChildProcess.prototype, 'kill').mockImplementation(function (this: ChildProcess) {
        ferme ??= new Promise((r) => this.once('close', r));
        return true;
      });
      const journal: string[] = [];
      const r = await lancerFils(faux(`process.stdout.write(Buffer.alloc(${5 * 1024 * 1024}, 97))`), { borneMs: 20_000, journal: (t) => void journal.push(t) });
      await ferme;
      expect([r, journal, tuer.mock.calls.length]).toEqual([{ etat: 'sortie' }, ['[ecoute] le groupe du fils n’a pas pu être tué (EPERM) : le fils seul l’est'], 1]);
    }, 30_000);
  });

  it.skipIf(process.platform === 'win32')('après la borne, le petit-fils du fils est mort aussi : la borne tue le groupe (Windows n’a pas de groupe de processus POSIX)', async () => {
    const fichier = join(DOSSIER, 'petit-fils.pid');
    const script = `const { spawn } = require('node:child_process'); const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(fichier)}, String(p.pid)); setInterval(() => {}, 1000)`;
    const r = await lancerFils(faux(script), { borneMs: 1000, journal: () => {} });
    expect(r).toEqual({ etat: 'borne' });
    const pid = Number(readFileSync(fichier, 'utf8'));
    const vivant = (): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
    try {
      await vi.waitFor(() => expect(vivant()).toBe(false), { timeout: 10_000, interval: 100 });
    } finally {
      if (vivant()) process.kill(pid, 'SIGKILL');
    }
  }, 22_000);

  it('une sortie standard de 4 Mio passe entière ; de 4 Mio + 1 octet, le fils est arrêté : etat sortie', async () => {
    const ecrire = (n: number): string => `process.stdout.write(Buffer.alloc(${n}, 97))`;
    const juste = await lancerFils(faux(ecrire(4 * 1024 * 1024)), { borneMs: 60_000, journal: () => {} });
    expect(juste.etat === 'fini' && juste.stdout.length).toBe(4 * 1024 * 1024);
    expect(await lancerFils(faux(`${ecrire(4 * 1024 * 1024 + 1)}; setInterval(() => {}, 1000)`), { borneMs: 20_000, journal: () => {} })).toEqual({ etat: 'sortie' });
  }, 30_000);

  it('E10 : un fils qui ne se lance pas (ENOENT) : etat lancement, l’erreur nommée', async () => {
    const r = await lancerFils({ argv: [join(DOSSIER, 'absent-flock'), '-F'], env: {} }, { borneMs: 60_000, journal: () => {} });
    expect(r).toMatchObject({ etat: 'lancement', erreur: expect.stringContaining('ENOENT') });
  });
});
