/**
 * Les pages de source à règle d'existence (plan PR-05 § 9.1) : PAGE-1 à
 * PAGE-3 pour les galeries par type, les listes et les cartes de partage, et
 * PAGE-10 pour l'index de la source (la source vérifiée avant le 301 du
 * mono-source, PR05-D36). Lecteur simulé, fixture à deux sources.
 */
import { describe, expect, it, vi } from 'vitest';
import { listesExemple } from '../aides/listesExemple';
import { donneesDeCarte } from '../../src/lib/pages/cartes';
import { cartesDuSite } from '../../src/lib/og/cartes';
import {
  donneesDeGalerie, donneesDeLIndexDeSource, donneesDeListes, parametresDeGalerie, parametresDeListes,
} from '../../src/lib/pages/galerie';
import { fauxLecteur, source } from './aides';
import { deuxSources, item } from './fixturePages';

// Le registre des cartes, espionné sans le remplacer : sa liste est celle des adresses que la route sert.
vi.mock('../../src/lib/og/cartes', async (original) => {
  const module = await original<typeof import('../../src/lib/og/cartes')>();
  return { ...module, cartesDuSite: vi.fn(module.cartesDuSite) };
});

const HOSTILES = ['%','%2e%2e', '..', '\u0000', 'x'.repeat(10_000), 'constructor', '__proto__'];

describe('PAGE-10 : l’index de la source', () => {
  it('une source inconnue rend null, même quand le site n’a qu’une source', async () => {
    const mono = fauxLecteur({ sources: [source('un')] });
    for (const id of ['nulle-part', 'favicon.ico', undefined, ...HOSTILES]) {
      expect(await donneesDeLIndexDeSource(mono, { source: id })).toBeNull();
    }
  });

  it('la source connue, et si le site n’en a qu’une (le 301 vers /)', async () => {
    expect(await donneesDeLIndexDeSource(fauxLecteur({ sources: [source('un')] }), { source: 'un' }))
      .toMatchObject({ source: { id: 'un' }, monoSource: true });
    expect(await donneesDeLIndexDeSource(fauxLecteur(deuxSources()), { source: 'deux' }))
      .toMatchObject({ source: { id: 'deux' }, monoSource: false });
  });
});

describe('les galeries par type', () => {
  it('PAGE-1 : une galerie par type porté par une œuvre publique de la source', async () => {
    // `un` a un jeu (mention visible) ; ses films ont leur page dédiée, pas une galerie par type.
    expect(await parametresDeGalerie(fauxLecteur(deuxSources()))).toEqual([{ params: { source: 'un', galerie: 'jeux' } }]);
  });

  it('PAGE-2 et PAGE-3 : la galerie et sa source ; vide, inconnue, d’une autre source ou hostile : null', async () => {
    const l = fauxLecteur(deuxSources());
    expect(await donneesDeGalerie(l, { source: 'un', galerie: 'jeux' })).toMatchObject({ source: { id: 'un' }, galerie: { slug: 'jeux', types: ['jeu'] } });
    for (const params of [{ source: 'un', galerie: 'spectacles' }, { source: 'deux', galerie: 'jeux' }, { source: 'trois', galerie: 'jeux' }, { source: 'un' }, ...HOSTILES.map((galerie) => ({ source: 'un', galerie }))]) {
      expect(await donneesDeGalerie(l, params)).toBeNull();
    }
  });

  it('une œuvre sans type ne fait pas de galerie', async () => {
    const c = deuxSources();
    c.items = c.items!.map((i) => (i.id === 'un/j' ? { ...i, data: { ...i.data, types: undefined } } : i));
    expect(await parametresDeGalerie(fauxLecteur(c))).toEqual([]);
  });

  it('PAGE-3 : un type porté seulement par une mention écartée ne fait pas de galerie', async () => {
    const c = deuxSources();
    c.mentions = c.mentions!.map((m) => (m.data.itemId === 'j' ? { ...m, data: { ...m.data, status: 'discarded' } } : m));
    expect(await parametresDeGalerie(fauxLecteur(c))).toEqual([]);
  });
});

describe('les listes', () => {
  const l = fauxLecteur({ sources: [source('un-bon-moment'), source('autre')] });
  // Le serveur d'`un-bon-moment` avec les listes d'exemple : ce qu'il pose dans `locals`.
  const servi = { locals: { listes: listesExemple(), catalogue: { source: 'un-bon-moment' } } };

  it('PAGE-1 : une page pour la seule source qui a des listes', async () => {
    expect(await parametresDeListes(l, servi)).toEqual([{ params: { source: 'un-bon-moment' } }]);
  });

  it('PAGE-2 et PAGE-3 : ses listes ; une source sans listes, inconnue ou hostile : null', async () => {
    const d = await donneesDeListes(l, { source: 'un-bon-moment' }, servi);
    expect(d?.source.id).toBe('un-bon-moment');
    expect(d?.listes?.toutes?.titres).toEqual({ spotify: 5, deezer: 5 });
    for (const id of ['autre', 'trois', undefined, ...HOSTILES]) expect(await donneesDeListes(l, { source: id }, servi)).toBeNull();
  });
});

describe('les cartes de partage', () => {
  it('PAGE-1 : chaque carte du site a son adresse, source par source', async () => {
    const l = fauxLecteur(deuxSources());
    // Une carte d'œuvre dès une mention visible (`oeuvreAUneCarte`, MENTIONS_MIN_CARTE_OEUVRE = 1).
    const adresses = [
      'default', 'un', 'un/episode/e1', 'un/galerie/films', 'un/galerie/jeux', 'un/oeuvre/a', 'un/oeuvre/j',
      'deux', 'deux/episode/d1', 'deux/galerie/films', 'deux/oeuvre/a', 'deux/oeuvre/k',
    ];
    for (const slug of adresses) expect(await donneesDeCarte(l, { slug }), slug).not.toBeNull();
    // Et il n'en existe aucune autre.
    expect(vi.mocked(cartesDuSite).mock.results.at(-1)!.value.map((c: { slug: string }) => c.slug).sort()).toEqual([...adresses].sort());
    // Mention écartée, aucune mention, ou œuvre et galerie de l'autre source : pas de carte.
    for (const slug of ['un/oeuvre/b', 'un/oeuvre/c', 'un/oeuvre/k', 'deux/galerie/jeux', 'deux/oeuvre/j']) {
      expect(await donneesDeCarte(l, { slug }), slug).toBeNull();
    }
  });

  it('PAGE-2 et PAGE-3 : la carte de l’adresse ; inconnue, absente ou hostile : null', async () => {
    const l = fauxLecteur(deuxSources());
    expect(await donneesDeCarte(l, { slug: 'un/episode/e1' })).toMatchObject({ gabarit: 'etiquette', chiffre: 2 });
    for (const slug of ['un/episode/e2', 'trois', undefined, ...HOSTILES]) expect(await donneesDeCarte(l, { slug })).toBeNull();
  });

  it('SIG-D9 : la carte d’une œuvre signalée nomme son créateur et ne publie pas le signalement', async () => {
    const c = deuxSources();
    c.items = [item('a', 'un', {
      creator: 'Nom Inventé',
      creatorFlag: { situation: 'Situation inventée.', source: 'https://exemple.test/s', severity: 'accusation' },
    })];
    const carte = await donneesDeCarte(fauxLecteur(c), { slug: 'un/oeuvre/a' });
    expect(carte).toMatchObject({ sousTitre: 'Nom Inventé' });
    expect(JSON.stringify(carte)).not.toMatch(/Situation inventée|exemple\.test|creatorFlag|accusation/);
  });
});
