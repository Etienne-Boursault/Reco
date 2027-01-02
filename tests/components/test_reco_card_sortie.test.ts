/**
 * RecoCard — la mention « Sortie annoncée le … » (R4 B, 27/11/2026 ; R4a-T7, Q1 A, 7/12/2026).
 *
 * Adapté du test de la V1. La V1 prenait l'heure du rendu ; la V2 prend l'instant de la
 * publication servie (`instantDuLecteur`, MO-2) : la page d'un même `p` ne change jamais, quel que
 * soit le jour où elle est rendue (l'ETag ne change pas avec l'horloge). Ici l'instant de la
 * publication est celui du lecteur simulé (`TEST_INSTANT_PUBLICATION`) ; l'horloge réelle est
 * simulée (F15) pour le cas « la veille et le lendemain de la date ».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { baseReco, parse, render } from './_reco_card';

// La carte lit l'instant de la publication par le lecteur, sans autre collection.
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), () => []));

const album = { ...baseReco, types: ['album'], releaseDate: '2026-03-20' };

/** Pose l'instant de la publication servie (les pages le lisent par `instantDuLecteur`). */
function publieLe(iso: string): void {
  vi.stubEnv('TEST_INSTANT_PUBLICATION', iso);
}

async function mention(reco: Record<string, unknown>): Promise<string | undefined> {
  return parse(await render(reco)).querySelector('.sortie')?.textContent?.trim();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('RecoCard — sortie annoncée', () => {
  it('affiche la date en toutes lettres tant qu’elle n’est pas passée', async () => {
    publieLe('2026-03-10T12:00:00Z');
    const doc = parse(await render(album));
    const m = doc.querySelector('.sortie');
    expect(m?.textContent?.trim()).toBe('Sortie annoncée le 20 mars 2026');
    expect(m?.tagName).toBe('P');
  });

  it('l’affiche encore le jour même de la date, plus le lendemain', async () => {
    publieLe('2026-03-20T12:00:00Z');
    expect(await mention(album)).toBe('Sortie annoncée le 20 mars 2026');
    publieLe('2026-03-21T12:00:00Z');
    expect(await mention(album)).toBeUndefined();
  });

  it('n’affiche rien sans date', async () => {
    publieLe('2026-03-10T12:00:00Z');
    expect(await mention({ ...album, releaseDate: undefined })).toBeUndefined();
  });

  it('n’affiche rien pour un type que la relance ne sert pas (ceinture, PR #227)', async () => {
    publieLe('2026-03-10T12:00:00Z');
    expect(await mention({ ...album, types: ['film'] })).toBeUndefined();
  });

  it('rend la même page la veille et le lendemain de la date quand la publication servie est la même (MO-2)', async () => {
    publieLe('2026-03-10T12:00:00Z');
    vi.setSystemTime(new Date('2026-03-19T12:00:00Z'));
    const veille = await render(album);
    vi.setSystemTime(new Date('2026-03-21T12:00:00Z'));
    const lendemain = await render(album);
    expect(lendemain).toBe(veille);
    expect(veille).toContain('Sortie annoncée le 20 mars 2026');
  });
});
