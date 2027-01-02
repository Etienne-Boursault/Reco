/**
 * @vitest-environment happy-dom
 *
 * Tests de `src/utils/finDeVisite.ts` (BORD B, AUD-1 A, 2026-12-01) : le signal
 * de fin de visite, une fois par document, avec la tranche de temps de page
 * visible et le oui/non « a interagi ».
 *
 * Les dépendances du navigateur et l'horloge sont injectées : aucun test ne
 * touche au vrai `navigator`, ni au réseau, ni à l'heure.
 */
import { describe, expect, it, vi } from 'vitest';

import { cablerFinDeVisite, tranche } from '../../src/utils/finDeVisite';

type Option = Record<string, unknown>;

function monde(options: Option = {}) {
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    prerendering: false,
    querySelector: () => null as unknown,
  });
  const window = new EventTarget();
  const navigator = { sendBeacon: vi.fn(() => true) as unknown, webdriver: false };
  const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  const mesure = { etat: vi.fn(() => 'active') };
  let t = 1_000_000;
  const horloge = { avancer: (ms: number) => { t += ms; } };
  const deps = {
    navigator, document, window, location: { pathname: '/a-propos' }, fetch, mesure,
    maintenant: () => t,
  };
  Object.assign(deps.navigator, options.navigator);
  Object.assign(deps.document, options.document);
  if (options.location) deps.location = options.location as never;
  if (options.mesure) deps.mesure = options.mesure as never;
  return { deps: deps as never, navigator, document, window, fetch, mesure, horloge };
}

type Monde = ReturnType<typeof monde>;
const balise = (m: Monde) => m.navigator.sendBeacon as ReturnType<typeof vi.fn>;
const appels = (m: Monde) => balise(m).mock.calls.length + m.fetch.mock.calls.length;
const cacher = (m: Monde) => {
  m.document.visibilityState = 'hidden';
  m.document.dispatchEvent(new Event('visibilitychange'));
};
const montrer = (m: Monde) => {
  m.document.visibilityState = 'visible';
  m.document.dispatchEvent(new Event('visibilitychange'));
};
const corps = (m: Monde) => JSON.parse(balise(m).mock.calls[0][1] as string);

describe('tranche', () => {
  it.each([
    [0, 'moins-10s'],
    [9_999, 'moins-10s'],
    [10_000, '10s-1min'],
    [59_999, '10s-1min'],
    [60_000, '1-5min'],
    [299_999, '1-5min'],
    [300_000, 'plus-5min'],
    [3_600_000, 'plus-5min'],
  ])('%i ms -> %s', (ms, attendu) => {
    expect(tranche(ms)).toBe(attendu);
  });
});

describe('cablerFinDeVisite : envoi', () => {
  it('envoie au premier passage en arrière-plan : tranche du temps visible, sans interaction', () => {
    const m = monde();
    expect(cablerFinDeVisite(m.deps)).toBe(true);
    expect(appels(m)).toBe(0);
    m.horloge.avancer(75_000);
    cacher(m);
    expect(balise(m)).toHaveBeenCalledTimes(1);
    expect(balise(m).mock.calls[0][0]).toBe('/api/vue');
    expect(corps(m)).toEqual({ nature: 'fin', chemin: '/a-propos', tranche: '1-5min', interagi: false });
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it.each(['wheel', 'pointerdown', 'touchstart', 'keydown'])('%s : interagi vaut vrai', (type) => {
    const m = monde();
    cablerFinDeVisite(m.deps);
    m.window.dispatchEvent(new Event(type));
    m.horloge.avancer(3_000);
    cacher(m);
    expect(corps(m)).toMatchObject({ tranche: 'moins-10s', interagi: true });
  });

  it('un défilement sans geste (position rendue, ancre, lien d’évitement) ne compte pas comme interaction', () => {
    const m = monde();
    cablerFinDeVisite(m.deps);
    m.window.dispatchEvent(new Event('scroll'));
    m.horloge.avancer(3_000);
    cacher(m);
    expect(corps(m)).toMatchObject({ interagi: false });
  });

  it('écoute la molette, le clic, le toucher et la touche en mode passif', () => {
    const m = monde();
    const ajout = vi.spyOn(m.window, 'addEventListener');
    cablerFinDeVisite(m.deps);
    expect(ajout).not.toHaveBeenCalledWith('scroll', expect.anything(), expect.anything());
    for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      expect(ajout).toHaveBeenCalledWith(type, expect.any(Function), expect.objectContaining({ passive: true }));
    }
  });

  it('envoie aussi sur pagehide quand la page n’est jamais passée en arrière-plan', () => {
    const m = monde();
    cablerFinDeVisite(m.deps);
    m.horloge.avancer(400_000);
    m.window.dispatchEvent(new Event('pagehide'));
    expect(corps(m)).toMatchObject({ tranche: 'plus-5min' });
  });

  it('un seul envoi par document : onglet caché, revenu, caché de nouveau, puis pagehide', () => {
    const m = monde();
    cablerFinDeVisite(m.deps);
    m.horloge.avancer(20_000);
    cacher(m);
    montrer(m);
    m.horloge.avancer(120_000);
    cacher(m);
    m.window.dispatchEvent(new Event('pagehide'));
    expect(appels(m)).toBe(1);
    expect(corps(m).tranche).toBe('10s-1min');
  });

  it('replie sur fetch keepalive quand sendBeacon est absent ou refuse', () => {
    const m = monde({ navigator: { sendBeacon: undefined } });
    cablerFinDeVisite(m.deps);
    cacher(m);
    expect(m.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = m.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vue');
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
    expect(JSON.parse(init.body as string)).toMatchObject({ nature: 'fin' });

    const refus = monde({ navigator: { sendBeacon: vi.fn(() => false) } });
    cablerFinDeVisite(refus.deps);
    cacher(refus);
    expect(refus.fetch).toHaveBeenCalledTimes(1);
  });

  it('avale une erreur de beacon : la page n’en sait rien', () => {
    const m = monde({ navigator: { sendBeacon: vi.fn(() => { throw new Error('boum'); }) } });
    cablerFinDeVisite(m.deps);
    expect(() => cacher(m)).not.toThrow();
  });
});

describe('cablerFinDeVisite : le temps compte à partir de la page visible', () => {
  it('une page ouverte en arrière-plan puis quittée sans affichage n’envoie rien', () => {
    const m = monde({ document: { visibilityState: 'hidden' } });
    cablerFinDeVisite(m.deps);
    m.horloge.avancer(600_000);
    m.window.dispatchEvent(new Event('pagehide'));
    expect(appels(m)).toBe(0); // jamais affichée : pas de page vue, donc pas de fin
  });

  it('affichée tard : le temps part de l’affichage', () => {
    const m = monde({ document: { visibilityState: 'hidden' } });
    cablerFinDeVisite(m.deps);
    m.horloge.avancer(600_000);
    montrer(m);
    m.horloge.avancer(5_000);
    cacher(m);
    expect(corps(m).tranche).toBe('moins-10s');
  });

  it('prérendu : rien ne part, ni ne compte, avant l’activation', () => {
    const m = monde({ document: { prerendering: true } });
    cablerFinDeVisite(m.deps);
    m.horloge.avancer(600_000);
    m.window.dispatchEvent(new Event('pagehide'));
    expect(appels(m)).toBe(0);

    const m2 = monde({ document: { prerendering: true } });
    cablerFinDeVisite(m2.deps);
    m2.horloge.avancer(600_000);
    m2.document.dispatchEvent(new Event('prerenderingchange'));
    m2.horloge.avancer(2_000);
    cacher(m2);
    expect(corps(m2).tranche).toBe('moins-10s');
  });
});

describe('cablerFinDeVisite : les mêmes gardes que la page vue', () => {
  it('webdriver : rien n’est armé', () => {
    const m = monde({ navigator: { webdriver: true } });
    expect(cablerFinDeVisite(m.deps)).toBe(false);
    cacher(m);
    expect(appels(m)).toBe(0);
  });

  it.each([
    ['/meta', null],
    ['/meta/podcast/x', null],
    ['/a-propos', 'noindex'],
  ])('page non mesurable (%s, robots %s) : rien n’est armé', (pathname, robots) => {
    const m = monde({
      location: { pathname },
      document: { querySelector: () => (robots ? { getAttribute: () => robots } : null) },
    });
    expect(cablerFinDeVisite(m.deps)).toBe(false);
    cacher(m);
    expect(appels(m)).toBe(0);
  });

  it.each(['refusee', 'navigateur'])('mesure à l’état « %s » (lu à l’envoi) : rien ne part', (etat) => {
    const m = monde();
    cablerFinDeVisite(m.deps);
    m.mesure.etat.mockReturnValue(etat);
    cacher(m);
    expect(appels(m)).toBe(0);
  });

  it('stockage indisponible : la fin part quand même, comme la page vue', () => {
    const m = monde({ mesure: { etat: () => 'indisponible' } });
    cablerFinDeVisite(m.deps);
    cacher(m);
    expect(appels(m)).toBe(1);
  });
});
