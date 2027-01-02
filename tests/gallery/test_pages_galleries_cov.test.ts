/**
 * tests/gallery/test_pages_galleries_cov.test.ts
 *
 * Les cinq pages galerie de `src/pages/[source]/` — `chaines`, `films`,
 * `livres`, `musique`, `series` — partagent exactement le même squelette :
 * une page par source, filtrage mentions → items, appel à
 * `selectByType` avec une liste de types propre à chaque galerie, puis rendu
 * `Layout` + `GalleryGrid` + JSON-LD (ItemList + BreadcrumbList).
 *
 * On les teste donc **en table** : un seul corps de test par comportement,
 * paramétré par la galerie. Les rares différences (liste de types, libellés,
 * `emptyHint` présent uniquement sur `films`) sont des colonnes de la table.
 *
 * Les rendus se font à la demande, sur l'instantané d'exemple ou une variante
 * (PR sans données, tranche 2) : les collections y lèvent si elles sont lues.
 * Elles ne restent simulées que pour une seconde source, qu'un instantané ne
 * porte pas.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderPage, visibleText, TEST_SITE } from './_render_page';
import { instantaneExemple } from '../aides/instantaneExemple';
import type { Lignes } from '../../src/lib/catalog/reglesPublication';

const getCollection = vi.fn();
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

import Chaines from '../../src/pages/[source]/chaines.astro';
import Films from '../../src/pages/[source]/films.astro';
import Livres from '../../src/pages/[source]/livres.astro';
import Musique from '../../src/pages/[source]/musique.astro';
import Series from '../../src/pages/[source]/series.astro';

interface GallerySpec {
  /** Segment d'URL de la galerie (`films`, `livres`, …). */
  slug: string;
  Page: unknown;
  /** `<h1>` attendu (i18n `gallery.<x>.title`). */
  heading: string;
  /** Libellé du compteur rendu par `GalleryGrid`, au singulier (0 et 1). */
  countLabelOne: string;
  /** Le même, au pluriel (n >= 2). */
  countLabelMany: string;
  /** Les œuvres de l'exemple que la galerie montre : identifiant et titre. */
  gardees: [string, string][];
  /** Le titre d'une œuvre de l'exemple qu'elle NE doit PAS montrer. */
  ecartee: string;
  /** Faute de deux œuvres dans l'exemple : celle qu'on retype pour le pluriel. */
  retypee?: [string, string];
  /** Message d'état vide. */
  emptyMessage: string;
}

const GALLERIES: GallerySpec[] = [
  {
    slug: 'chaines',
    Page: Chaines,
    heading: 'Toutes les chaînes YouTube',
    countLabelOne: 'chaîne YouTube citée',
    countLabelMany: 'chaînes YouTube citées',
    gardees: [['chaine-loupiote', 'Loupiote']],
    ecartee: 'Nœuds marins pour débutants',
    retypee: ['video-noeuds', 'chaine'],
    emptyMessage: "Aucune chaîne YouTube recommandée pour l'instant.",
  },
  {
    slug: 'films',
    Page: Films,
    heading: 'Tous les films',
    countLabelOne: 'film cité',
    countLabelMany: 'films cités',
    gardees: [['film-marees', 'Les Marées de verre']],
    ecartee: 'L’Herbier des absents',
    retypee: ['video-noeuds', 'film'],
    emptyMessage: "Aucun film recommandé pour l'instant.",
  },
  {
    slug: 'livres',
    Page: Livres,
    heading: 'Tous les livres',
    countLabelOne: 'livre ou BD cité',
    countLabelMany: 'livres et BD cités',
    gardees: [['livre-herbier', 'L’Herbier des absents'], ['bd-gouttiere', 'La Gouttière aux étoiles']],
    ecartee: 'Les Marées de verre',
    emptyMessage: "Aucun livre recommandé pour l'instant.",
  },
  {
    slug: 'musique',
    Page: Musique,
    heading: 'Toute la musique',
    countLabelOne: 'œuvre musicale citée',
    countLabelMany: 'œuvres musicales citées',
    gardees: [['musique-ressac', 'Ressac à minuit'], ['album-brisants', 'Brisants']],
    ecartee: 'Les Marées de verre',
    emptyMessage: "Aucune œuvre musicale recommandée pour l'instant.",
  },
  {
    slug: 'series',
    Page: Series,
    heading: 'Toutes les séries',
    countLabelOne: 'série citée',
    countLabelMany: 'séries citées',
    gardees: [['serie-lanterne', 'La Lanterne à rebours']],
    ecartee: 'Les Marées de verre',
    retypee: ['video-noeuds', 'serie'],
    emptyMessage: "Aucune série recommandée pour l'instant.",
  },
];

const SOURCE_ID = 'veillees-du-phare';

type Retouche = (lignes: Lignes) => void;

/** La variante où ces œuvres ne sont plus citées. */
const sansCitations = (...ids: string[]): Retouche => (l) => {
  l.citations = l.citations.filter((c) => !ids.includes(c.itemId as string));
};

/** Change les types d'une œuvre de l'exemple. */
function typer(lignes: Lignes, id: string, types: string[]): void {
  const oeuvre = lignes.oeuvres.find((o) => o.id === id);
  if (oeuvre === undefined) throw new Error(`œuvre absente de l'exemple : ${id}`);
  oeuvre.types = types;
}

/** La page rendue à la demande, sur l'exemple ou une variante. */
function rendre(Page: unknown, slug: string, retouche?: Retouche): Promise<string> {
  return renderPage(Page, {
    params: { source: SOURCE_ID },
    path: `/${SOURCE_ID}/${slug}`,
    locals: { catalogue: instantaneExemple(retouche) },
  });
}

interface Entry {
  id?: string;
  data: Record<string, unknown>;
}

/** Les collections simulées, pour une seconde source. */
function seed(map: Partial<Record<'sources' | 'mentions' | 'items', Entry[]>>): void {
  getCollection.mockImplementation(async (name: string) => map[name as never] ?? []);
}

/** Extrait les blocs JSON-LD (`<script type="application/ld+json">`). */
function jsonLdOf(html: string): Record<string, unknown>[] {
  const m = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  if (!m) return [];
  const parsed = JSON.parse(m[1]);
  return Array.isArray(parsed) ? parsed : [parsed];
}

beforeEach(() => {
  getCollection.mockReset();
  getCollection.mockImplementation(() => {
    throw new Error('collections lues pour un rendu à la demande');
  });
});

describe.each(GALLERIES)(
  'Page galerie /[source]/$slug',
  ({
    slug, Page, heading,countLabelOne, countLabelMany,
    gardees, ecartee, retypee, emptyMessage,
  }) => {
    const ids = gardees.map(([id]) => id);
    const titres = gardees.map(([, titre]) => titre);
    const deux: Retouche = (l) => {
      if (retypee) typer(l, retypee[0], [retypee[1]]);
    };

    it('rend le h1 de la galerie et le lien de retour vers la source', async () => {
      const html = await rendre(Page, slug);

      expect(html).toMatch(new RegExp(`<h1[^>]*>${heading}</h1>`));
      expect(html).toContain(`href="/${SOURCE_ID}"`);
      expect(visibleText(html)).toContain('retour au podcast Les Veillées du Phare');
    });

    it('ne retient que les items du/des type(s) de la galerie', async () => {
      const html = await rendre(Page, slug);

      for (const titre of titres) expect(html).toContain(titre);
      expect(html).not.toContain(ecartee);
    });

    it('accorde le compteur au singulier pour une seule entrée', async () => {
      const html = await rendre(Page, slug, sansCitations(...ids.slice(1)));

      expect(visibleText(html)).toContain(`1 ${countLabelOne}`);
    });

    it('accorde le compteur au pluriel dès deux entrées', async () => {
      const html = await rendre(Page, slug, deux);

      expect(visibleText(html)).toContain(`2 ${countLabelMany}`);
    });

    it('ignore les mentions rattachées à une AUTRE source (build statique)', async () => {
      const type = { chaines: 'chaine', films: 'film', livres: 'livre', musique: 'album', series: 'serie' }[slug]!;
      const item = (id: string, title: string) => ({ data: { id, title, types: [type] } });
      const mention = (itemId: string, sourceId: string) => ({
        data: { itemId, sourceRef: { sourceId }, kind: 'reco', status: 'validated' },
      });
      seed({
        sources: [{ id: 'ubm', data: { id: 'ubm', title: 'Un Bon Moment', hosts: [] } }],
        items: [item('w1', 'Chez nous'), item('w2', 'Chez eux')],
        mentions: [mention('w1', 'ubm'), mention('w2', 'autre-podcast')],
      });
      const html = await renderPage(Page, { params: { source: 'ubm' }, path: `/ubm/${slug}` });

      expect(html).toContain('Chez nous');
      expect(html).not.toContain('Chez eux');
    });

    it('écarte un item du bon type mais sans aucune mention', async () => {
      const html = await rendre(Page, slug, sansCitations(...ids));

      for (const titre of titres) expect(html).not.toContain(titre);
      expect(visibleText(html)).toContain(emptyMessage);
    });

    it('affiche l’état vide (0 entrée) avec le message dédié', async () => {
      const text = visibleText(await rendre(Page, slug, sansCitations(...ids)));

      // En français, 0 prend le SINGULIER (cf. src/utils/plural.ts).
      expect(text).toContain(`0 ${countLabelOne}`);
      expect(text).not.toContain(`0 ${countLabelMany}`);
      expect(text).toContain(emptyMessage);
    });

    it('la description meta annonce le nombre d’entrées et la source', async () => {
      const html = await rendre(Page, slug, deux);

      expect(html).toMatch(
        /<meta name="description" content="2 [^"]*Les Veillées du Phare\.">/,
      );
    });

    it('émet un ItemList + un BreadcrumbList à 3 niveaux, en URLs absolues', async () => {
      const html = await rendre(Page, slug, sansCitations(...ids.slice(1)));
      const blocks = jsonLdOf(html);

      const itemList = blocks.find((b) => b['@type'] === 'ItemList');
      expect(itemList).toBeDefined();
      expect(itemList!.name).toBe(heading);
      expect(itemList!.numberOfItems).toBe(1);

      const crumb = blocks.find((b) => b['@type'] === 'BreadcrumbList') as {
        itemListElement: Array<{ position: number; name: string; item: string }>;
      };
      expect(crumb.itemListElement.map((e) => e.item)).toEqual([
        `${TEST_SITE}/`,
        `${TEST_SITE}/${SOURCE_ID}`,
        `${TEST_SITE}/${SOURCE_ID}/${slug}`,
      ]);
      expect(crumb.itemListElement[1].name).toBe('Les Veillées du Phare');
      expect(crumb.itemListElement[2].name).toBe(heading);
    });

    it('transmet le thème de la source et l’ogSlug au Layout', async () => {
      const html = await rendre(Page, slug);

      // theme.colors → variables CSS inline sur <html>.
      expect(html).toContain('--accent:#ffb454');
      // La galerie a SA carte « Étiquette » (audit d'interface du 2026-10-07).
      expect(html).toContain(`content="${TEST_SITE}/og/${SOURCE_ID}/galerie/${slug}.png"`);
      // La canonique a la forme du build, barre finale comprise, quelle que soit l'adresse demandée (PR05-D30).
      expect(html).toContain(`<link rel="canonical" href="${TEST_SITE}/${SOURCE_ID}/${slug}/">`);
    });

    it('les cartes pointent vers la fiche œuvre de la source', async () => {
      const html = await rendre(Page, slug);

      for (const id of ids) expect(html).toContain(`/${SOURCE_ID}/oeuvre/${id}`);
    });
  },
);

// ---------------------------------------------------------------------------
// Différences assumées entre galeries (la table ci-dessus les gomme).
// ---------------------------------------------------------------------------
describe('Galeries — particularités par page', () => {
  it('livres englobe les BD (types livre ET bd)', async () => {
    const html = await rendre(Livres, 'livres');

    expect(html).toContain('L’Herbier des absents');
    expect(html).toContain('La Gouttière aux étoiles');
    expect(visibleText(html)).toContain('2 livres et BD cités');
  });

  it('musique englobe morceaux et albums, PAS les artistes tout court', async () => {
    // `artiste` a ete retire de ce filtre le 2026-08-19 : il est generique, et
    // Albert Dupontel comme Hakim Jemili le portent — ils se retrouvaient dans
    // la galerie musicale aux cotes d'Orelsan. Signale a la relecture.
    const html = await rendre(Musique, 'musique');

    expect(html).toContain('Ressac à minuit');
    expect(html).toContain('Brisants');
    expect(html).not.toContain('Violette Aubrac');
    expect(visibleText(html)).toContain('2 œuvres musicales citées');
  });

  it('musique garde les artistes MUSICAUX', async () => {
    // Ils portent `musique` en plus d'`artiste`, pose par
    // `marquer_artistes_musicaux.py` d'apres les liens d'ecoute de leurs
    // recos. C'est ce qui distingue Orelsan d'Albert Dupontel.
    const html = await rendre(Musique, 'musique', (l) => {
      typer(l, 'artiste-violette', ['artiste', 'musique']);
      typer(l, 'autre-boussole', ['artiste']);
    });

    expect(html).toContain('Violette Aubrac');
    expect(html).not.toContain('La Boussole de poche');
  });

  it('films est la seule galerie à afficher un `emptyHint` (pipeline)', async () => {
    const filmsText = visibleText(await rendre(Films, 'films', sansCitations('film-marees')));
    const seriesText = visibleText(await rendre(Series, 'series', sansCitations('serie-lanterne')));

    expect(filmsText).toContain("Lance le pipeline d'extraction");
    expect(seriesText).not.toContain("Lance le pipeline d'extraction");
  });

  it('chaines ne retient pas les vidéos (type `video` ≠ `chaine`)', async () => {
    const html = await rendre(Chaines, 'chaines');

    expect(html).toContain('Loupiote');
    expect(html).not.toContain('Nœuds marins pour débutants');
  });

  it('un item multi-types apparaît dans chaque galerie concernée', async () => {
    const adaptation: Retouche = (l) => typer(l, 'film-marees', ['film', 'livre']);
    const filmsHtml = await rendre(Films, 'films', adaptation);
    const livresHtml = await rendre(Livres, 'livres', adaptation);

    expect(filmsHtml).toContain('Les Marées de verre');
    expect(livresHtml).toContain('Les Marées de verre');
  });
});
