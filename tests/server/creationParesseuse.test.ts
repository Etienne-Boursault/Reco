/**
 * `src/server/serveur.mjs` ne crée ni l'exclusion de l'éditeur ni le gestionnaire de `POST /api/vue` à
 * l'import (BV-1, revue, tour 1) : l'exclusion lance une résolution DNS et un minuteur, le signal une
 * table de limitation partagée. Ils naissent au premier usage d'un défaut, une fois par processus.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { creerExclusion, creerSignal } = vi.hoisted(() => ({
  creerExclusion: vi.fn(() => ({ exclut: () => false })),
  creerSignal: vi.fn((_options?: { exclut?: (ip: string) => boolean }): ((...a: unknown[]) => unknown) => () => undefined),
}));
vi.mock('../../src/lib/audience/exclusion.mjs', () => ({ creerExclusion }));
vi.mock('../../src/lib/audience/signal.mjs', () => ({ creerSignal }));
// Les deux gestionnaires du tableau de bord (BV-2, T8) : leur fenêtre de limitation et leur racine ne se créent pas à l'import.
const { creerEnvoi, creerAction } = vi.hoisted(() => ({
  creerEnvoi: vi.fn(() => vi.fn(() => 'envoi')),
  creerAction: vi.fn(() => vi.fn(() => 'clic')),
}));
vi.mock('../../src/server/bord-envoi.mjs', () => ({ creerEnvoi }));
vi.mock('../../src/server/bord-action.mjs', () => ({ creerAction }));

beforeEach(() => {
  vi.resetModules();
  creerExclusion.mockClear();
  creerSignal.mockClear();
  creerEnvoi.mockClear();
  creerAction.mockClear();
});

describe('création paresseuse des gestionnaires du tableau de bord', () => {
  it('importer le module, ou créer des serveurs, n’en crée aucun', async () => {
    const { creerServeur } = await import('../../src/server/serveur.mjs');
    creerServeur(() => undefined, '.', () => undefined);
    expect(creerEnvoi).not.toHaveBeenCalled();
    expect(creerAction).not.toHaveBeenCalled();
  });

  it('le premier envoi ou clic les crée, une seule fois pour le processus ; un `bord` injecté n’en crée aucun', async () => {
    const { traiter } = await import('../../src/server/serveur.mjs');
    const appeler = (url: string, bord?: unknown) => traiter(() => undefined, '.', { url, method: 'POST', headers: {} }, {}, () => undefined,
      undefined, () => undefined, () => false, bord as never);
    const injecte = { envoyer: () => 'mien', agir: () => 'sien' };
    expect(appeler('/api/bord/resume', injecte)).toBe('mien');
    expect(appeler('/bord/action?x=1', injecte)).toBe('sien');
    expect(creerEnvoi).not.toHaveBeenCalled();
    expect([appeler('/api/bord/resume'), appeler('/bord/action'), appeler('/api/bord/resume')]).toEqual(['envoi', 'clic', 'envoi']);
    expect([creerEnvoi.mock.calls.length, creerAction.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('création paresseuse de l’exclusion et du signal', () => {
  it('importer le module ne crée ni exclusion ni signal', async () => {
    await import('../../src/server/serveur.mjs');
    expect(creerExclusion).not.toHaveBeenCalled();
    expect(creerSignal).not.toHaveBeenCalled();
  });

  it('un serveur dont on injecte les deux n’en crée aucun', async () => {
    const { creerServeur } = await import('../../src/server/serveur.mjs');
    creerServeur(() => undefined, '.', () => undefined, undefined, () => undefined, () => false);
    expect(creerExclusion).not.toHaveBeenCalled();
    expect(creerSignal).not.toHaveBeenCalled();
  });

  it('un `exclut` injecté seul : le signal par défaut s’en sert, l’exclusion du processus n’est pas créée (BV-1, revue, tour 2)', async () => {
    // La doublure du signal écarte ce que l'`exclut` qu'elle reçoit écarte.
    creerSignal.mockImplementationOnce((o) => () => (o?.exclut?.('192.0.2.7') ? 'écarté' : 'écrit'));
    const { traiter } = await import('../../src/server/serveur.mjs');
    const exclut = (ip: string) => ip === '192.0.2.7';
    const req = { url: '/api/vue', method: 'POST', headers: {} };
    const appeler = () => traiter(() => undefined, '.', req, {}, () => undefined, undefined, undefined, exclut);
    expect(appeler()).toBe('écarté');
    expect(creerExclusion).not.toHaveBeenCalled();
    expect(creerSignal).toHaveBeenCalledTimes(1);
    expect(creerSignal.mock.calls[0][0]?.exclut).toBe(exclut);
    appeler();
    expect(creerSignal).toHaveBeenCalledTimes(1); // un par `exclut`, pas un par requête
  });

  it('les défauts se créent au premier serveur, une seule fois pour le processus', async () => {
    const { creerServeur } = await import('../../src/server/serveur.mjs');
    creerServeur(() => undefined, '.', () => undefined);
    creerServeur(() => undefined, '.', () => undefined);
    expect(creerExclusion).toHaveBeenCalledTimes(1);
    expect(creerSignal).toHaveBeenCalledTimes(1);
  });
});
