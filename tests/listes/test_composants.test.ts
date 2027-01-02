/**
 * Composants des listes : bandeau des pages par type, ligne d'épisode,
 * cartes de la page, carte de l'onglet « Par type », lien du pied de page,
 * et la page `/[source]/listes` elle-même.
 *
 * Le lecteur du catalogue est mocké. Les listes viennent soit d'une prop des
 * composants, soit de `locals.listes`, comme le serveur les pose (PR-LISTES L-7,
 * 31/12/2026). Le dossier courant des tests est le faux dépôt de
 * `tests/fixtures/listes-exemple/` : un repli sur ses fichiers, retiré en
 * PR-SANS-DONNEES (tranche 9c), se verrait.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { figer } from '../../src/lib/catalog/gel';
import { LISTES_EXEMPLE, listesExemple } from '../aides/listesExemple';

const getCollection = vi.fn();
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

const { experimental_AstroContainer: AstroContainer } = await import('astro/container');
const ListesBandeau = (await import('../../src/components/ListesBandeau.astro')).default;
const ListesEpisode = (await import('../../src/components/ListesEpisode.astro')).default;
const ListesCarteMusique = (await import('../../src/components/ListesCarteMusique.astro')).default;
const ListesCarteSensCritique = (await import('../../src/components/ListesCarteSensCritique.astro')).default;
const GalleryIndex = (await import('../../src/components/GalleryIndex.astro')).default;
const SiteFooter = (await import('../../src/components/SiteFooter.astro')).default;
const WorkCard = (await import('../../src/components/WorkCard.astro')).default;
const { renderPage, renderPageResponse, visibleText } = await import('../gallery/_render_page');
const PageListes = (await import('../../src/pages/[source]/listes.astro')).default;
const pageListes = await import('../../src/pages/[source]/listes.astro');
import { type Listes, type Playlist } from '../../src/lib/listes/donnees';
import { lecteur } from '../../src/lib/catalog/reader';
import { parametresDeListes } from '../../src/lib/pages/galerie';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rendre(Composant: any, props: Record<string, unknown>, locals?: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Composant, { props, locals });
}

/** Ce que le serveur pose pour un site sur base : ses listes (ou `null`) et la source du site. */
const surBase = (listes: Listes | null, source = 'src') => ({ listes, catalogue: { source } });
/** Le serveur d'`un-bon-moment` avec les listes d'exemple. */
const servies = () => surBase(listesExemple(), 'un-bon-moment');

const pl = (saison: number | null, n = 3): Playlist => ({
  nom: saison ? `Saison ${saison}` : 'Toutes les recos musicales',
  saison,
  spotify: `https://open.spotify.com/playlist/s${saison ?? 'T'}`,
  deezer: `https://www.deezer.com/fr/playlist/${saison ?? 0}`,
  titres: { spotify: n, deezer: n },
});
const sc = (genre: 'film' | 'serie' | 'livre' | 'bd', n: number) => ({
  genre,
  url: `https://www.senscritique.com/liste/${genre}/1`,
  oeuvres: Array.from({ length: n }, (_, i) => `${genre}${i}`),
});
const LISTES: Listes = {
  toutes: pl(null, 298),
  saisons: [pl(6, 18), pl(5, 85)],
  senscritique: [sc('film', 122), sc('serie', 5), sc('livre', 51), sc('bd', 14)],
};
const ITEM = { id: 'abc', title: 'Marie Jay', types: ['artiste'], creator: null };
const SOURCE = (id: string) => ({
  id,
  data: { id, title: 'Un Bon Moment', theme: { colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#999', accent: '#fc0' } } },
});
const GALERIES = [{ slug: 'films', court: 'Films', types: ['film'], titre: 'Tous les films', unGe: '', plusieurs: '', vide: '', n: 3, apercu: ['A'] }];

/** Un épisode `ep1` de la source `source`, avec une reco musicale liée à `liens`. */
function corpus(liens: { url: string }[], source = 'src') {
  getCollection.mockImplementation(async (nom: string) => ({
    sources: [SOURCE(source)],
    items: [{ id: `${source}/m`, data: { id: 'm', title: 'M', types: ['musique'] } }, { id: 'autre/z', data: { id: 'z', title: 'Z', types: ['musique'] } }],
    mentions: [
      { data: { id: 'r', itemId: 'm', status: 'validated', kind: 'reco', sourceRef: { sourceId: source, episodeGuid: 'ep1' } } },
      { data: { id: 'q', itemId: 'z', status: 'validated', kind: 'reco', sourceRef: { sourceId: 'autre', episodeGuid: 'ep1' } } },
    ],
    recos: [{ data: { id: 'r', sourceId: { id: source }, links: liens } }, { data: { id: 'q', sourceId: { id: 'autre' }, links: liens } }],
  })[nom] ?? []);
}

beforeEach(() => {
  getCollection.mockReset();
  getCollection.mockResolvedValue([]);
  vi.spyOn(process, 'cwd').mockReturnValue(LISTES_EXEMPLE);
});

afterEach(() => vi.mocked(process.cwd).mockRestore());

describe('ListesBandeau', () => {
  it('musique : playlist cumulée, nombre réel, lien vers les saisons', async () => {
    const html = await rendre(ListesBandeau, { sourceId: 'un-bon-moment', genres: 'musique' }, servies());
    expect(visibleText(html)).toContain('À écouter d’une traite : 5 titres en playlist');
    expect(html).toContain('aria-label="Écouter la playlist « Toutes les recos musicales » sur Spotify (nouvel onglet)"');
    expect(html).toContain('href="/un-bon-moment/listes"');
    expect(html).not.toMatch(/<iframe|<img|<script/);
  });

  it('films : une liste, une phrase qui ne prétend pas tout contenir', async () => {
    const html = await rendre(ListesBandeau, { sourceId: 'x', genres: ['film'], listes: LISTES });
    expect(visibleText(html)).toContain('rassemble 122 des films recommandés ici. Voir la liste ↗ Toutes les listes →');
    expect(html).toContain('href="https://www.senscritique.com/liste/film/1"');
  });

  it('livres : deux listes, deux boutons nommés', async () => {
    const html = await rendre(ListesBandeau, { sourceId: 'x', genres: ['livre', 'bd'], listes: LISTES });
    expect(visibleText(html)).toContain('51 des livres et 14 des BD recommandés ici. Livres recommandés ↗ BD recommandées ↗');
    expect(html).toContain('aria-label="Liste SensCritique : BD recommandées (nouvel onglet)"');
  });

  it('films avec la liste des évoqués : les deux listes, nommées', async () => {
    const listes = { ...LISTES, senscritique: [{ ...sc('film', 123), evoquees: { url: 'https://www.senscritique.com/liste/ev/9', oeuvres: Array(75).fill('e') } }] };
    const html = await rendre(ListesBandeau, { sourceId: 'x', genres: ['film'], listes });
    expect(visibleText(html)).toContain(
      'Deux listes à suivre sur SensCritique rassemblent 123 des films recommandés ici, et 75 films seulement évoqués. Films recommandés ↗ Films évoqués ↗',
    );
    expect(html).toContain('href="https://www.senscritique.com/liste/ev/9"');
  });

  it('rien sans listes, sans la liste du genre, ou sans playlist cumulée', async () => {
    expect(await rendre(ListesBandeau, { sourceId: 'autre', genres: 'musique' })).not.toContain('lst-bandeau');
    expect(await rendre(ListesBandeau, { sourceId: 'x', genres: ['film'], listes: null })).not.toContain('lst-bandeau');
    const sansFilm = { ...LISTES, toutes: null, senscritique: [sc('bd', 1)] };
    expect(await rendre(ListesBandeau, { sourceId: 'x', genres: ['film'], listes: sansFilm })).not.toContain('lst-bandeau');
    expect(await rendre(ListesBandeau, { sourceId: 'x', genres: 'musique', listes: sansFilm })).not.toContain('lst-bandeau');
  });
});

describe('ListesEpisode', () => {
  it('épisode musical : la playlist de sa saison, en fin de page', async () => {
    corpus([{ url: 'https://open.spotify.com/track/1' }]);
    const html = await rendre(ListesEpisode, { sourceId: 'src', episodeGuid: 'ep1', season: 6, listes: LISTES });
    expect(visibleText(html)).toContain('La musique de cet épisode est dans la playlist Saison 6 : Spotify ↗ Deezer ↗ Toutes les listes →');
    expect(html).toContain('href="https://www.deezer.com/fr/playlist/6"');
  });

  it('hors-série sans saison : la playlist qui cumule tout', async () => {
    corpus([{ url: 'https://open.spotify.com/track/1' }]);
    const html = await rendre(ListesEpisode, { sourceId: 'src', episodeGuid: 'ep1', listes: LISTES });
    expect(visibleText(html)).toContain('dans la playlist Toutes les recos musicales :');
  });

  it('aucune ligne sans reco musicale entrée en playlist, ni sans listes', async () => {
    corpus([{ url: 'https://www.deezer.com/track/1' }]);
    expect(await rendre(ListesEpisode, { sourceId: 'src', episodeGuid: 'ep1', season: 6, listes: LISTES })).not.toContain('lst-episode');
    expect(await rendre(ListesEpisode, { sourceId: 'src', episodeGuid: 'ep1', season: 6, listes: null })).not.toContain('lst-episode');
    expect(await rendre(ListesEpisode, { sourceId: 'autre-source', episodeGuid: 'ep1' })).not.toContain('lst-episode');
  });
});

describe('Cartes de la page', () => {
  it('carte musique complète', async () => {
    const html = await rendre(ListesCarteMusique, {
      sourceId: 'src',
      toutes: LISTES.toutes,
      saisons: LISTES.saisons,
      ajouts: [{ item: ITEM, detail: 'S6·E7' }],
    });
    const texte = visibleText(html);
    expect(texte).toContain('Toutes les recos musicales 298 titres sur Spotify et Deezer');
    expect(texte).toContain('Marie Jay S6·E7');
    expect(texte).toContain('Par saison S6 Saison 6 · 18 titres Spotify Deezer');
    expect(html).toContain('href="/src/oeuvre/abc"');
    expect(html).toContain('aria-label="Écouter la playlist « Saison 5 » sur Deezer (nouvel onglet)"');
  });

  it('carte musique sans playlist cumulée ni ajouts', async () => {
    const html = await rendre(ListesCarteMusique, { sourceId: 'src', toutes: null, saisons: [pl(2)], ajouts: [] });
    expect(html).toMatch(/<h2[^>]*>Par saison<\/h2>/);
    expect(html).not.toContain('Derniers ajouts');
  });

  it('carte musique sans saisons', async () => {
    const html = await rendre(ListesCarteMusique, { sourceId: 'src', toutes: LISTES.toutes, saisons: [], ajouts: [] });
    expect(html).not.toContain('Par saison');
  });

  it('carte SensCritique', async () => {
    const avec = await rendre(ListesCarteSensCritique, { sourceId: 'src', liste: sc('bd', 14), ajouts: [{ item: ITEM, detail: '' }] });
    expect(visibleText(avec)).toContain('Bandes dessinées 14 œuvres recommandées sur SensCritique Voir la liste ↗ Derniers ajouts');
    expect(avec).not.toContain('seulement évoqu');
    const evoq = await rendre(ListesCarteSensCritique, {
      sourceId: 'src',
      liste: { ...sc('film', 123), evoquees: { url: 'https://www.senscritique.com/liste/ev/9', oeuvres: Array(75).fill('e') } },
      ajouts: [{ item: ITEM, detail: 'S6·E7' }],
    });
    expect(visibleText(evoq)).toContain('Marie Jay S6·E7 Aussi : 75 films seulement évoqués ↗');
    expect(evoq).toContain('aria-label="Aussi : 75 films seulement évoqués, liste SensCritique (nouvel onglet)"');
    const sans = await rendre(ListesCarteSensCritique, { sourceId: 'src', liste: sc('film', 1), ajouts: [] });
    expect(visibleText(sans)).toContain('1 œuvre recommandée sur SensCritique');
    expect(sans).not.toContain('Derniers ajouts');
  });

  it('WorkCard : le détail remplace l’année', async () => {
    const html = await rendre(WorkCard, { sourceId: 'src', item: { ...ITEM, year: 1999 }, detail: 'S6·E7' });
    expect(html).toContain('S6·E7');
    expect(html).not.toContain('1999');
  });
});

describe('Accès depuis l’accueil et le pied de page', () => {
  it('« Par type » : la carte des listes vient après les galeries', async () => {
    const html = await rendre(GalleryIndex, { sourceId: 'un-bon-moment', galeries: GALERIES }, servies());
    expect(html.indexOf('/un-bon-moment/films')).toBeLessThan(html.indexOf('/un-bon-moment/listes'));
    expect(visibleText(html)).toContain('8 listes Listes et playlists Toutes les recos musicales · 5 titres Une playlist par saison Films, séries, livres et BD sur SensCritique Voir les listes →');
    const ailleurs = await rendre(GalleryIndex, { sourceId: 'autre', galeries: GALERIES }, servies());
    expect(ailleurs).not.toContain('/listes');
  });

  it('pied de page : le lien n’existe que pour une source qui a des listes', async () => {
    getCollection.mockResolvedValue([{ id: 'un-bon-moment', data: {} }]);
    const avec = await rendre(SiteFooter, {}, servies());
    expect(avec).toContain('href="/un-bon-moment/listes"');
    expect(avec.indexOf('/stats')).toBeLessThan(avec.indexOf('/un-bon-moment/listes'));
    getCollection.mockResolvedValue([{ id: 'autre', data: {} }]);
    expect(await rendre(SiteFooter, {}, servies())).not.toContain('/listes');
  });
});

describe('Page /[source]/listes', () => {
  it('n’est générée que pour une source qui a des listes', async () => {
    getCollection.mockResolvedValue([SOURCE('un-bon-moment'), SOURCE('autre')]);
    const chemins = (await parametresDeListes(lecteur(), { locals: servies() })) as { params: { source: string } }[];
    expect(chemins.map((c) => c.params.source)).toEqual(['un-bon-moment']);
  });

  it('rend les cartes, les derniers ajouts et les métadonnées', async () => {
    const SIGNALEMENT = { situation: 'Situation inventée.', source: 'https://exemple.test/s', severity: 'accusation' };
    const COLLECTIONS: Record<string, unknown[]> = {
      items: [{ id: 'src/m', data: { id: 'm', title: 'Morceau', types: ['musique'] } }, { id: 'src/f', data: { id: 'f', title: 'Le Film', types: ['film'], creator: 'X', creatorFlag: SIGNALEMENT } }],
      mentions: [
        { data: { id: 'r', itemId: 'm', status: 'validated', kind: 'reco', sourceRef: { sourceId: 'src', episodeGuid: 'e' } } },
        { data: { id: 's', itemId: 'f', status: 'validated', kind: 'reco', sourceRef: { sourceId: 'src', episodeGuid: 'e' } } },
      ],
      recos: [{ data: { id: 'r', sourceId: { id: 'src' }, links: [{ url: 'https://open.spotify.com/track/1' }] } }],
      episodes: [{ data: { guid: 'e', sourceId: { id: 'src' }, season: 6, number: 7, date: new Date('2026-10-30') } }],
    };
    const listes = { ...LISTES, senscritique: [{ ...sc('film', 1), oeuvres: ['f'] }] };
    getCollection.mockImplementation(async (nom: string) => ({ sources: [SOURCE('src')], ...COLLECTIONS })[nom] ?? []);
    const html = await renderPage(PageListes, { params: { source: 'src' }, path: '/src/listes', locals: surBase(listes) });
    // SIG-D9 : la copie des fiches que fait la page garde le signalement, que sa carte montre (une seule fois).
    expect(html.match(/class="creator-flag-dot"[^>]*aria-label="[^"]*"/g)).toEqual([
      expect.stringContaining('aria-label="Créateur mis en cause — voir la situation : Situation inventée."'),
    ]);
    const texte = visibleText(html);
    expect(html).toMatch(/<h1[^>]*>Listes et playlists<\/h1>/);
    expect(texte).toContain('Les recos du podcast Un Bon Moment , rangées dans des playlists');
    expect(texte).toContain('Morceau S6·E7');
    expect(texte).toContain('Films 1 œuvre recommandée sur SensCritique Voir la liste ↗ Derniers ajouts Film Le Film X ⚠️ S6·E7');
    expect(html).toContain('<title>Listes et playlists — Un Bon Moment');
    expect(texte).not.toContain('deux listes par type');
    expect(html).toContain('/src/listes');
  });

  it('avec des listes « évoqués », une phrase distingue les deux familles', async () => {
    const listes = { ...LISTES, senscritique: [{ ...sc('film', 0), evoquees: { url: 'https://www.senscritique.com/liste/ev/9', oeuvres: ['z'] } }] };
    getCollection.mockImplementation(async (nom: string) => (nom === 'sources' ? [SOURCE('src')] : []));
    const html = await renderPage(PageListes, { params: { source: 'src' }, path: '/src/listes', locals: surBase(listes) });
    expect(visibleText(html)).toContain(
      'Sur SensCritique, deux listes par type : les œuvres recommandées, que quelqu’un conseille dans l’émission, et celles seulement évoquées, citées en passant. Films 0 œuvre recommandée',
    );
    expect(visibleText(html)).toContain('Aussi : 1 film seulement évoqué ↗');
  });

  it('sans playlist ni liste SensCritique, aucune carte vide', async () => {
    getCollection.mockImplementation(async (nom: string) => (nom === 'sources' ? [SOURCE('src')] : []));
    const html = await renderPage(PageListes, { params: { source: 'src' }, path: '/src/listes', locals: surBase({ toutes: null, saisons: [], senscritique: [] }) });
    expect(html).not.toContain('lst-bloc');
  });
});

describe('Les listes reçues de la base, `locals.listes` (PR-LISTES L-7)', () => {
  /** Ce que chacun des cinq appelants montre des listes, pour la source `source`. */
  async function appelants(source: string, locals: Record<string, unknown>) {
    corpus([{ url: 'https://open.spotify.com/track/1' }], source);
    const page = await renderPageResponse(PageListes, { params: { source }, path: `/${source}/listes`, locals });
    return {
      bandeau: await rendre(ListesBandeau, { sourceId: source, genres: 'musique' }, locals),
      episode: await rendre(ListesEpisode, { sourceId: source, episodeGuid: 'ep1', season: 6 }, locals),
      galeries: await rendre(GalleryIndex, { sourceId: source, galeries: GALERIES }, locals),
      pied: await rendre(SiteFooter, {}, locals),
      statut: page.status,
      page: await page.text(),
    };
  }

  function aucuneListe(vu: Awaited<ReturnType<typeof appelants>>) {
    expect(vu.bandeau).not.toContain('lst-bandeau');
    expect(vu.episode).not.toContain('lst-episode');
    expect(vu.galeries).not.toContain('/listes');
    expect(vu.pied).not.toContain('/listes');
    expect(vu.statut).toBe(404);
  }

  it('les cinq appelants montrent les listes de `locals`, sans jamais modifier l’objet figé', async () => {
    // Saisons dans le désordre : un tri sur place se verrait, et lève sur un objet figé.
    const recues = figer(structuredClone({ ...LISTES, saisons: [pl(5, 85), pl(6, 18)] }));
    const vu = await appelants('src', surBase(recues));
    expect(visibleText(vu.bandeau)).toContain('298 titres en playlist');
    expect(vu.episode).toContain('href="https://www.deezer.com/fr/playlist/6"');
    expect(visibleText(vu.galeries)).toContain('Toutes les recos musicales · 298 titres');
    expect(vu.pied).toContain('href="/src/listes"');
    expect(vu.statut).toBe(200);
    expect(visibleText(vu.page)).toContain('298 titres sur Spotify et Deezer');
    expect(recues.saisons.map((s) => s.saison)).toEqual([5, 6]);
  });

  it('`null` : aucune liste nulle part, même si les fichiers en ont', async () => {
    aucuneListe(await appelants('un-bon-moment', surBase(null, 'un-bon-moment')));
  });

  it('les listes du site ne passent pas sous une autre source, et celle-ci ne retombe pas sur ses fichiers', async () => {
    aucuneListe(await appelants('autre', surBase(LISTES)));
    aucuneListe(await appelants('un-bon-moment', surBase(LISTES)));
  });

  it('sans la clé `listes` (service des listes pas créé) : aucune liste, même si les fichiers en ont', async () => {
    aucuneListe(await appelants('un-bon-moment', { catalogue: { source: 'un-bon-moment' } }));
  });

  it('des listes vides ne sont pas une absence : la page et ses accès restent, sans bandeau ni ligne', async () => {
    const vu = await appelants('un-bon-moment', surBase({ toutes: null, saisons: [], senscritique: [] }, 'un-bon-moment'));
    expect(vu.bandeau).not.toContain('lst-bandeau');
    expect(vu.episode).not.toContain('lst-episode');
    expect(vu.galeries).toContain('/un-bon-moment/listes');
    expect(vu.pied).toContain('/un-bon-moment/listes');
    expect(vu.statut).toBe(200);
    expect(vu.page).not.toContain('lst-bloc');
  });
});
