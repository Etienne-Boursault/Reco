/**
 * Les aides communes des pages sans props (plan PR-05 § 9.1) : PAGE-3 pour
 * `donneesDeSource` (une source inconnue rend `null`), PAGE-4 pour
 * `memoParLecteur` (un calcul par version et par clé, deux sources, deux
 * versions gardées), et `pasTrouve` (PR05-D38).
 */
import { describe, expect, it } from 'vitest';
import {
  donneesDeSource, memoParLecteur, parametresDeSource, pasTrouve, trouverSource, VERSIONS_GARDEES,
} from '../../src/lib/pages/parametres';
import { fauxLecteur, source } from './aides';

describe('pasTrouve (PR05-D38)', () => {
  it('rend un 404 sans corps', async () => {
    const r = pasTrouve();
    expect(r.status).toBe(404);
    expect(await r.text()).toBe('');
  });
});

describe('PAGE-3 et PAGE-1 : la source de l’adresse', () => {
  const lecteur = fauxLecteur({ sources: [source('un'), source('deux')] });

  it('les paramètres : une page par source', async () => {
    expect(await parametresDeSource(lecteur)).toEqual([{ params: { source: 'un' } }, { params: { source: 'deux' } }]);
  });

  it('une source connue rend la source ; inconnue, absente ou hostile, null', async () => {
    expect((await donneesDeSource(lecteur, { source: 'deux' }))?.source.id).toBe('deux');
    for (const id of [undefined, 'trois', '%', '..%2f', '\u0000', 'x'.repeat(10_000), 'un/deux']) {
      expect(await donneesDeSource(lecteur, { source: id })).toBeNull();
    }
    expect(trouverSource([], 'un')).toBeUndefined();
  });
});

describe('PAGE-4 : memoParLecteur', () => {
  it('un calcul par version et par clé, sur deux sources', async () => {
    const lecteur = fauxLecteur({});
    let calculs = 0;
    const agregat = (id: string) => memoParLecteur(lecteur, `agregat:${id}`, async () => { calculs++; return `de ${id}`; });
    expect(await agregat('un')).toBe('de un');
    expect(await agregat('deux')).toBe('de deux');
    expect(await agregat('un')).toBe('de un');
    expect(await agregat('deux')).toBe('de deux');
    expect(calculs).toBe(2);
  });

  it('deux appels simultanés ne calculent qu’une fois', async () => {
    const lecteur = fauxLecteur({});
    let calculs = 0;
    const calcul = async () => { calculs++; return 1; };
    await Promise.all([memoParLecteur(lecteur, 'k', calcul), memoParLecteur(lecteur, 'k', calcul)]);
    expect(calculs).toBe(1);
  });

  it('une version neuve recalcule, sur le même lecteur', async () => {
    const lecteur = fauxLecteur({});
    let calculs = 0;
    const lire = () => memoParLecteur(lecteur, 'k', async () => ++calculs);
    expect(await lire()).toBe(1);
    lecteur.versionner('v-suivante');
    expect(await lire()).toBe(2);
    expect(await lire()).toBe(2);
  });

  it('deux versions sont gardées ; une troisième fait partir la plus ancienne', async () => {
    expect(VERSIONS_GARDEES).toBe(2);
    const lecteur = fauxLecteur({});
    let calculs = 0;
    const lire = (v: string) => { lecteur.versionner(v); return memoParLecteur(lecteur, 'k', async () => ++calculs); };
    await lire('garde-a');
    await lire('garde-b');
    expect(await lire('garde-a')).toBe(1);
    expect(await lire('garde-b')).toBe(2);
    await lire('garde-c');
    expect(await lire('garde-b')).toBe(2);
    expect(await lire('garde-a')).toBe(4);
  });

  it('un calcul qui échoue n’est pas gardé : l’erreur remonte, l’appel suivant recalcule', async () => {
    const lecteur = fauxLecteur({});
    let essais = 0;
    const calcul = async () => { essais++; if (essais === 1) throw new Error('panne'); return 'ok'; };
    await expect(memoParLecteur(lecteur, 'k', calcul)).rejects.toThrow('panne');
    expect(await memoParLecteur(lecteur, 'k', calcul)).toBe('ok');
    expect(essais).toBe(2);
  });
});
