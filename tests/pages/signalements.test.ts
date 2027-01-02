/**
 * Le ⚠️ sur chaque type de page qui montre un créateur (PR-SIGNALEMENTS, tranche 4b, « SD-Q1 B »,
 * 1/1/2027), rendue sur le corpus d'exemple et sa liste **inventée**
 * (`tests/fixtures/corpus-exemple/creator-flags.json`) : l'œuvre signalée le porte, sa voisine non.
 * La page des listes est jouée par `tests/listes/test_composants.test.ts`.
 *
 * Les cartes de galerie et d'œuvre similaire sont des liens : elles donnent la situation en
 * info-bulle, sans lien vers la source, qui est sur la fiche et la carte de reco.
 */
import { describe, expect, it } from 'vitest';
import { instantaneExemple } from '../aides/instantaneExemple';
import { renderPage } from '../gallery/_render_page';

const SOURCE = 'veillees-du-phare';
const Livres = (await import('../../src/pages/[source]/livres.astro')).default;
const Musique = (await import('../../src/pages/[source]/musique.astro')).default;
const Fiche = (await import('../../src/pages/[source]/oeuvre/[itemId].astro')).default;
const Episode = (await import('../../src/pages/[source]/episode/[guid].astro')).default;
const Recos = (await import('../../src/pages/[source]/recos.astro')).default;
const Fragment = (await import('../../src/pages/[source]/recos-fragment.astro')).default;

const inst = instantaneExemple();
const rendre = (Page: unknown, params: Record<string, string> = {}): Promise<string> =>
  renderPage(Page, { params: { source: SOURCE, ...params }, locals: { catalogue: inst } });

const ACCUSATION = 'Situation inventée pour l’exemple : cette autrice imaginaire serait mise en cause pour un herbier emprunté.';
const CONDAMNATION = 'Situation inventée pour l’exemple : ce groupe imaginaire aurait été condamné pour tapage nocturne sur la jetée.';
const LIEN_HERBIER = 'href="https://example.org/signalements/herbier"';

/** Le ⚠️ d'une carte cliquable : gravité et situation, en un seul élément. */
const pastille = (severite: 'accusation' | 'condamnation', situation: string): RegExp =>
  new RegExp(`class="creator-flag-dot" data-severity="${severite}" role="img" aria-label="Créateur ${severite === 'condamnation' ? 'condamné' : 'mis en cause'} — voir la situation : ${situation}"`);
const SIGNALE = /class="creator-flag(-dot)?"/;

/** Le morceau de page de la carte qui porte ce titre ; `debut` ouvre chaque carte. */
function carte(html: string, debut: RegExp, titre: string): string {
  const trouvees = html.split(debut).slice(1).filter((c) => c.includes(titre));
  expect(trouvees, titre).toHaveLength(1);
  return trouvees[0];
}
const GALERIE = /(?=<a\b[^>]*\bclass="gcard[ "])/;
const SIMILAIRE = /(?=<a\b[^>]*\bclass="wcard")/;
const RECO = /(?=<li\b[^>]*\bclass="card\b)/;

describe('le signalement du créateur sur les pages', () => {
  it('galeries : la carte de l’œuvre signalée, pas sa voisine', async () => {
    const livres = await rendre(Livres);
    expect(carte(livres, GALERIE, 'L’Herbier des absents')).toMatch(pastille('accusation', ACCUSATION));
    expect(carte(livres, GALERIE, 'La Gouttière aux étoiles')).not.toMatch(SIGNALE);
    expect(carte(await rendre(Musique), GALERIE, 'Brisants')).toMatch(pastille('condamnation', CONDAMNATION));
  });

  it('fiche : situation et source de l’œuvre signalée, rien sur une autre', async () => {
    const herbier = await rendre(Fiche, { itemId: 'livre-herbier' });
    expect(herbier).toMatch(/<details class="creator-flag" data-severity="accusation"/);
    expect(herbier).toContain(ACCUSATION);
    expect(herbier).toContain(LIEN_HERBIER);
    expect(await rendre(Fiche, { itemId: 'bd-gouttiere' })).not.toMatch(SIGNALE);
  });

  it('fiche : aucun paragraphe ne contient le ⚠️, le navigateur le fermerait et jetterait le signe à la ligne', async () => {
    const avant = (await rendre(Fiche, { itemId: 'livre-herbier' })).split('<details class="creator-flag"')[0];
    expect(avant).toContain('Solveig Trémaudan');
    expect(avant.lastIndexOf('<p')).toBeLessThan(avant.lastIndexOf('</p>'));
  });

  it('fiche : la carte de l’œuvre similaire porte son signalement', async () => {
    const page = await rendre(Fiche, { itemId: 'album-brisants' });
    expect(carte(page, SIMILAIRE, 'Ressac à minuit')).toMatch(pastille('condamnation', CONDAMNATION));
  });

  it.each([
    ['page d’épisode', Episode, { guid: 'veillee-02' }],
    ['/recos', Recos, {}],
    ['fragment des recos', Fragment, {}],
  ])('%s : la carte de reco de l’œuvre signalée a la situation et la source, pas la voisine', async (_nom, Page, params) => {
    const page = await rendre(Page, params);
    const herbier = carte(page, RECO, 'L’Herbier des absents');
    expect(herbier).toMatch(/<details class="creator-flag" data-severity="accusation"/);
    expect(herbier).toContain(ACCUSATION);
    expect(herbier).toContain(LIEN_HERBIER);
    // Le titre des Marées a deux cartes sur /recos : la première suffit.
    const marees = page.split(RECO).slice(1).find((c) => c.includes('Les Marées de verre'));
    expect(marees).toBeDefined();
    expect(marees).not.toMatch(SIGNALE);
  });
});
