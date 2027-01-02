/**
 * La saisie du poste (plan PR-07c § 5 ; PR07c-D3, D4, D14) : la phrase sans écho, le mot « publier ». Le terminal est un
 * faux, injecté : aucune vraie phrase. Le délai se joue sur une horloge simulée (F15).
 */
import { Buffer } from 'node:buffer';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmerPublier, exigerTerminal, lirePhrase, SaisieInterrompue } from '../../src/poste/saisie.ts';
import { DELAI_SAISIE_MS } from '../../src/publieur/secours.ts';
import type { Terminal } from '../../src/publieur/secours.ts';

type Faux = PassThrough & { isTTY?: boolean; isRaw: boolean; modes: boolean[]; setRawMode?: (m: boolean) => unknown };

function faux(o: { brut?: boolean; panneRaw?: 'entree' | 'sortie' } = {}): Faux {
  const f = new PassThrough() as Faux;
  f.isTTY = true;
  f.isRaw = o.brut ?? false;
  f.modes = [];
  f.setRawMode = (m) => {
    if (o.panneRaw === (m ? 'entree' : 'sortie')) throw Object.assign(new Error('refus du terminal'), { code: 'EIO' });
    f.modes.push(m);
    f.isRaw = m;
    return f;
  };
  return f;
}

const ecoutes = (f: Faux): number => f.listenerCount('data') + f.listenerCount('end') + f.listenerCount('error');
const QUESTION = 'Phrase secrète : ';

afterEach(() => { vi.useRealTimers(); });

describe('sans vrai terminal (PR07c-D14)', () => {
  it.each([
    ['une entrée redirigée', () => { const f = faux(); f.isTTY = undefined; return f; }],
    ['isTTY faux', () => { const f = faux(); f.isTTY = false; return f; }],
    ['un terminal sans mode brut', () => { const f = faux(); f.setRawMode = undefined; return f; }],
  ])('%s : sortie 2, sans rien lire ni demander', async (_nom, fabrique) => {
    const f = fabrique();
    const lire = vi.spyOn(f, 'read');
    const reprendre = vi.spyOn(f, 'resume');
    f.write('ne-doit-pas-etre-lu\n');
    const ecrit: string[] = [];
    expect(() => exigerTerminal(f)).toThrow(SaisieInterrompue);
    const e = await lirePhrase(f, (t) => ecrit.push(t), QUESTION).catch((x: unknown) => x) as SaisieInterrompue;
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(e.sortie).toBe(2);
    expect(e.message).toContain('PowerShell');
    expect(ecrit).toEqual([]);
    expect(lire).not.toHaveBeenCalled();
    expect(reprendre).not.toHaveBeenCalled();
    expect(f.readableLength).toBe('ne-doit-pas-etre-lu\n'.length);
  });

  it('un vrai terminal passe', () => {
    expect(() => exigerTerminal(faux())).not.toThrow();
  });
});

describe('la phrase', () => {
  it('n’écrit à l’écran que la question, jamais un signe tapé', async () => {
    const f = faux();
    const ecrit: string[] = [];
    const p = lirePhrase(f, (t) => ecrit.push(t), QUESTION);
    for (const s of 'abc') f.write(s);
    f.write('\r');
    await expect(p).resolves.toBe('abc');
    expect(ecrit).toEqual([QUESTION]);
    expect(f.modes).toEqual([true, false]);
  });

  it('un collage en un seul bloc est lu entier', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('Un-Collage-De-Vingt-Signes-é\r\n');
    await expect(p).resolves.toBe('Un-Collage-De-Vingt-Signes-é');
  });

  it('un signe de plusieurs octets coupé entre deux blocs reste entier', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    const octets = Buffer.from('é', 'utf8');
    f.write(octets.subarray(0, 1));
    await new Promise((r) => { setImmediate(r); });
    f.write(octets.subarray(1));
    f.write('\r');
    await expect(p).resolves.toBe('é');
  });

  it('la touche retour efface un signe entier, émoji compris', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('ab😀\x7f\x7fc\bd\r');
    await expect(p).resolves.toBe('ad');
  });

  it('les flèches et les autres signes de commande n’entrent pas dans la phrase', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('a\x1b[Db\x1bOAc\x01\x1b[3~d\r');
    await expect(p).resolves.toBe('abcd');
  });

  it('s’arrête à la première fin de ligne : la suite du bloc n’est pas prise', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('avant\raprès\r');
    await expect(p).resolves.toBe('avant');
  });

  it('rend le terminal à son état d’avant, et cesse d’écouter', async () => {
    const f = faux({ brut: true });
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('a\r');
    await p;
    expect(f.modes).toEqual([true, true]);
    expect(ecoutes(f)).toBe(0);
    expect(f.isPaused()).toBe(true);
  });
});

describe('une saisie interrompue rétablit le terminal et sort en 2', () => {
  const attendreRefus = async (f: Faux, p: Promise<string>, motif: string): Promise<void> => {
    const e = await p.catch((x: unknown) => x) as SaisieInterrompue;
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(e.sortie).toBe(2);
    expect(e.message).toContain(motif);
    expect(e.message).not.toContain('ne-pas-citer');
    expect(f.isRaw).toBe(false);
    expect(f.modes.at(-1)).toBe(false);
    expect(ecoutes(f)).toBe(0);
    expect(f.isPaused()).toBe(true);
  };

  it('Ctrl-C', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('ne-pas-citer\x03');
    await attendreRefus(f, p, 'interrompue');
  });

  it('Ctrl-D', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('ne-pas-citer\x04');
    await attendreRefus(f, p, 'interrompue');
  });

  it('la fin de l’entrée', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('ne-pas-citer');
    f.end();
    await attendreRefus(f, p, 'interrompue');
  });

  it('une panne de l’entrée, nommée par son code', async () => {
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.emit('error', Object.assign(new Error('ne-pas-citer'), { code: 'EIO' }));
    await attendreRefus(f, p, 'EIO');
  });

  it('le délai de 5 minutes', async () => {
    vi.useFakeTimers();
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    const issue = attendreRefus(f, p, 'délai');
    await vi.advanceTimersByTimeAsync(DELAI_SAISIE_MS - 1);
    expect(f.isRaw).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await issue;
  });

  it('une saisie finie ne laisse aucun délai armé', async () => {
    vi.useFakeTimers();
    const f = faux();
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('a\r');
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('un terminal qui refuse le mode sans écho : rien n’est lu, jamais de repli avec écho', async () => {
    const f = faux({ panneRaw: 'entree' });
    const ecrit: string[] = [];
    const lu = vi.spyOn(f, 'resume');
    const e = await lirePhrase(f, (t) => ecrit.push(t), QUESTION).catch((x: unknown) => x) as SaisieInterrompue;
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(e.sortie).toBe(2);
    expect(e.message).toContain('EIO');
    expect(lu).not.toHaveBeenCalled();
    expect(ecoutes(f)).toBe(0);
    expect(ecrit).toEqual([QUESTION]);
  });

  it('un terminal qui ne se rétablit pas : la phrase n’est pas rendue, et la panne se dit', async () => {
    const f = faux({ panneRaw: 'sortie' });
    const p = lirePhrase(f, () => {}, QUESTION);
    f.write('ne-pas-citer\r');
    const e = await p.catch((x: unknown) => x) as SaisieInterrompue;
    expect(e).toBeInstanceOf(SaisieInterrompue);
    expect(e.message).toContain('EIO');
    expect(e.message).not.toContain('ne-pas-citer');
    expect(ecoutes(f)).toBe(0);
  });
});

describe('le mot « publier »', () => {
  const terminal = (reponse: string | undefined, estTerminal = true): Terminal & { questions: string[] } => {
    const questions: string[] = [];
    return { estTerminal, questions, ecrire: () => {}, demander: async (q) => { questions.push(q); return reponse; } };
  };

  it('« publier » seul confirme, espaces autour admis', async () => {
    const t = terminal('  publier ');
    await expect(confirmerPublier(t)).resolves.toBe(true);
    expect(t.questions).toEqual(['Tape « publier » pour envoyer, autre chose pour abandonner : ']);
  });

  it.each([['oui'], ['Publier'], ['publier !'], [''], [undefined]])('%j ne confirme pas', async (r) => {
    await expect(confirmerPublier(terminal(r))).resolves.toBe(false);
  });

  it('sans terminal, rien n’est demandé', async () => {
    const t = terminal('publier', false);
    await expect(confirmerPublier(t)).resolves.toBe(false);
    expect(t.questions).toEqual([]);
  });
});
