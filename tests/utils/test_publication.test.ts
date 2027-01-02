// @vitest-environment happy-dom
/**
 * Le rechargement côté page (plan PR-06 § 5.6, § 9.2 : PAGE-P1 à PAGE-P3 ;
 * PR06-D23) : `src/utils/publication.ts`, sous happy-dom, avec un faux `fetch`,
 * un faux stockage et un faux rechargement. PAGE-P4 (les messages dans la
 * palette, `/recherche` et l'onglet des recos) : `test_charger_fragment.test.ts`
 * et `chargerJsonAvecPublication` ci-dessous.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lireP } from '../../src/server/catalogue/publication.mjs';
import {
  adresseAvecPublication, chargerAvecPublication, chargerJsonAvecPublication, MESSAGE_MAJ_RECHERCHE, MESSAGE_MAJ_RECOS, MiseAJourDuSite, messageDe,
} from '../../src/utils/publication';

const P = '7-abcdef01.0123456789ab';
const poser = (p?: string) => {
  if (p === undefined) delete document.documentElement.dataset.publication;
  else document.documentElement.dataset.publication = p;
};
afterEach(() => poser());

/** Un faux stockage, qui peut lever en lecture ou en écriture. */
function stockage(o: { leveEnLecture?: boolean; leveEnEcriture?: boolean } = {}) {
  const t = new Map<string, string>();
  return {
    t,
    s: {
      getItem: (k: string) => { if (o.leveEnLecture) throw new Error('SecurityError'); return t.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (o.leveEnEcriture) throw new Error('QuotaExceededError'); t.set(k, v); },
    } as unknown as Storage,
  };
}
const reponse = (status: number, corps = '{}') => new Response(corps, { status });

describe('PAGE-P1 : adresseAvecPublication', () => {
  it('sans data-publication (la V1) : la base telle quelle', () => {
    expect(adresseAvecPublication('/search.json')).toBe('/search.json');
    expect(adresseAvecPublication('/ubm/recos-fragment?x=1')).toBe('/ubm/recos-fragment?x=1');
  });

  it('avec : une seule chaîne ?p=<p>, même si la base en portait une ou un fragment ; la forme exacte que lireP accepte (F2)', () => {
    poser(P);
    for (const base of ['/search.json', '/search.json?x=1', '/ubm/recos-fragment', '/ubm/recos-fragment#a', `${location.origin}/search.json?p=autre`]) {
      const a = adresseAvecPublication(base);
      expect(a.split('?').length, base).toBe(2);
      expect(a.endsWith(`?p=${P}`), base).toBe(true);
      expect(lireP(a), base).toEqual({ numero: 7, empreinte8: 'abcdef01', buildId: '0123456789ab' });
    }
    expect(adresseAvecPublication('/search.json')).toBe(`/search.json?p=${P}`);
    poser('8-01234567.');
    expect(lireP(adresseAvecPublication('/search.json'))).toEqual({ numero: 8, empreinte8: '01234567', buildId: '' });
  });
});

describe('PAGE-P2, PAGE-P3 : chargerAvecPublication, la garde par sessionStorage et par valeur de p', () => {
  it('200 : la réponse, rien de plus ; la requête porte le p de la page', async () => {
    poser(P);
    const recuperer = vi.fn(async () => reponse(200));
    const recharger = vi.fn();
    const r = await chargerAvecPublication('/search.json', { recuperer, stockage: () => stockage().s, recharger });
    expect([(r as Response).status, recuperer.mock.calls[0][0], recharger.mock.calls.length]).toEqual([200, `/search.json?p=${P}`, 0]);
  });

  it('410 et clé absente : une marque pour ce p, un rechargement, « recharge » ; la page rechargée (autre p) se charge ; 410 et clé présente : « indisponible »', async () => {
    const { s, t } = stockage();
    const recharger = vi.fn();
    poser(P);
    expect(await chargerAvecPublication('/search.json', { recuperer: async () => reponse(410), stockage: () => s, recharger })).toBe('recharge');
    expect([[...t.keys()], recharger.mock.calls.length]).toEqual([[`reco-recharge:${P}`], 1]);
    poser('8-01234567.0123456789ab');
    expect(((await chargerAvecPublication('/search.json', { recuperer: async () => reponse(200), stockage: () => s, recharger })) as Response).status).toBe(200);
    poser(P);
    expect(await chargerAvecPublication('/search.json', { recuperer: async () => reponse(410), stockage: () => s, recharger })).toBe('indisponible');
    expect(recharger.mock.calls.length).toBe(1);
    poser('9-01234567.0123456789ab');
    expect(await chargerAvecPublication('/search.json', { recuperer: async () => reponse(410), stockage: () => s, recharger })).toBe('recharge');
    expect(recharger.mock.calls.length).toBe(2);
  });

  it('PAGE-P3 : un stockage qui lève, en lecture, en écriture ou à l’accès : « indisponible », aucun rechargement (F4), et le journal le dit', async () => {
    poser(P);
    const recharger = vi.fn();
    const journal = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const acces of [() => stockage({ leveEnLecture: true }).s, () => stockage({ leveEnEcriture: true }).s, () => { throw new Error('SecurityError'); }]) {
      expect(await chargerAvecPublication('/search.json', { recuperer: async () => reponse(410), stockage: acces, recharger })).toBe('indisponible');
    }
    expect([recharger.mock.calls.length, journal.mock.calls.length]).toEqual([0, 3]);
    journal.mockRestore();
  });

  it('par défaut : fetch, sessionStorage et location.reload du navigateur', async () => {
    poser(P);
    const recuperer = vi.spyOn(globalThis, 'fetch').mockResolvedValue(reponse(410));
    sessionStorage.setItem(`reco-recharge:${P}`, '1');
    expect(await chargerAvecPublication('/search.json')).toBe('indisponible');
    expect(recuperer).toHaveBeenCalledWith(`/search.json?p=${P}`);
    recuperer.mockRestore();
    sessionStorage.clear();
  });
});

describe('PAGE-P4 : le JSON des scripts de page et le message de la mise à jour', () => {
  it('chargerJsonAvecPublication : le JSON d’un 200 ; null quand la page se recharge ; une erreur HTTP ; MiseAJourDuSite et son message au second 410', async () => {
    poser(P);
    const { s } = stockage();
    const recharger = vi.fn();
    expect(await chargerJsonAvecPublication('/search.json', MESSAGE_MAJ_RECHERCHE, { recuperer: async () => reponse(200, '{"a":1}'), stockage: () => s, recharger })).toEqual({ a: 1 });
    await expect(chargerJsonAvecPublication('/search.json', MESSAGE_MAJ_RECHERCHE, { recuperer: async () => reponse(500), stockage: () => s, recharger })).rejects.toThrow('HTTP 500');
    expect(await chargerJsonAvecPublication('/search.json', MESSAGE_MAJ_RECHERCHE, { recuperer: async () => reponse(410), stockage: () => s, recharger })).toBeNull();
    const e = await chargerJsonAvecPublication('/search.json', MESSAGE_MAJ_RECHERCHE, { recuperer: async () => reponse(410), stockage: () => s, recharger }).catch((x: unknown) => x);
    expect([e instanceof MiseAJourDuSite, messageDe(e, 'défaut'), messageDe(new Error('réseau'), 'défaut')]).toEqual([true, MESSAGE_MAJ_RECHERCHE, 'défaut']);
  });

  it('les deux messages du plan (§ 5.6), écrits en dur', () => {
    expect(MESSAGE_MAJ_RECHERCHE).toBe('Le site vient d’être mis à jour. Rechargez la page pour chercher dans la dernière version.');
    expect(MESSAGE_MAJ_RECOS).toBe('Le site vient d’être mis à jour. Rechargez la page pour voir toutes les recommandations.');
  });
});

describe('PAGE-P4 : la palette et /recherche passent par chargerJsonAvecPublication et montrent le message (lu dans la source)', () => {
  it('ni fetch direct de /search.json, le message de la mise à jour par messageDe, le message d’erreur gardé pour le reste', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['src/components/SearchPalette.astro', 'src/pages/recherche.astro']) {
      const texte = readFileSync(f, 'utf8');
      expect(texte, f).toContain("chargerJsonAvecPublication<SearchIndexFile>('/search.json', MESSAGE_MAJ_RECHERCHE)");
      expect(texte, f).toMatch(/messageDe\(err, STRINGS\.error\)/);
      expect(texte, f).not.toContain("fetch('/search.json')");
    }
    expect(readFileSync('src/components/SearchPalette.astro', 'utf8')).toContain('role="status">${state.error}</p>');
  });
});

describe('PAGE-P2 : un 410 sur une page sans data-publication', () => {
  it('la clé sans p (un 410 n’arrive pas à une page de la V1, mais la garde tient)', async () => {
    const { s, t } = stockage();
    const recharger = vi.fn();
    expect(await chargerAvecPublication('/search.json', { recuperer: async () => reponse(410), stockage: () => s, recharger })).toBe('recharge');
    expect([...t.keys()]).toEqual(['reco-recharge:']);
  });
});
