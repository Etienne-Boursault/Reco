/**
 * tests/gallery/test_pages_galerie_dynamique_cov.test.ts
 *
 * Les deux pages nées de la relecture du 2026-08-19 — « je souhaitais avoir un
 * accès par types comme /series mais pour chacun des types » :
 *
 *  - `/[source]/[galerie]` : la route dynamique qui sert les dix galeries sans
 *    fichier dédié (artistes, albums, BD, spectacles, vidéos, podcasts, jeux,
 *    lieux, applications, autres) ;
 *  - `/[source]/galeries` : leur sommaire, `noindex`.
 *
 * Ni l'une ni l'autre n'était exercée. La CI l'a vu par la couverture des
 * fonctions, tombée à 92,24 % contre un seuil de 95 %.
 *
 * CE QUE CES TESTS PROTÈGENT
 * --------------------------
 * Deux invariants que le corpus réel ne montre qu'après coup. D'abord, une
 * galerie dont AUCUNE œuvre ne porte le type ne doit pas être construite —
 * sinon `application` produirait une page vide et indexée. Ensuite, le
 * sommaire doit compter par la même fonction que les pages : il annonçait 450
 * films là où la page en montrait 198, faute d'écarter les mentions écartées.
 *
 * Les rendus se font à la demande, sur l'instantané d'exemple ou une variante
 * (PR sans données, tranche 2) : les collections y lèvent si elles sont lues.
 * Elles ne restent simulées que pour les adresses des pages, plusieurs sources et les mentions écartées, qu'un instantané ne porte pas.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderPage, renderPageResponse, visibleText } from './_render_page';
import { instantaneExemple } from '../aides/instantaneExemple';
import type { Lignes } from '../../src/lib/catalog/reglesPublication';
import { lecteur } from '../../src/lib/catalog/reader';
import { donneesDeGalerie, parametresDeGalerie } from '../../src/lib/pages/galerie';
import { parametresDeSource } from '../../src/lib/pages/parametres';

const getCollection = vi.fn();
vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), (nom) => getCollection(nom)));

import Galerie from '../../src/pages/[source]/[galerie].astro';
import Sommaire from '../../src/pages/[source]/galeries.astro';

const SOURCE = {
  id: 'ubm',
  data: { id: 'ubm', title: 'Un Bon Moment', hosts: ['Adèle'] },
};
const SOURCE_EXEMPLE = 'veillees-du-phare';

interface Entry { id?: string; data: Record<string, unknown> }

/** Le build statique : les collections simulées. */
function seed(map: Partial<Record<'sources' | 'mentions' | 'items', Entry[]>>): void {
  getCollection.mockImplementation(async (name: string) => map[name as never] ?? []);
}

/** Item + mention appariés. `status` permet de tester le cas « écartée ». */
function pair(
  id: string, title: string, types: string[],
  { sourceId = 'ubm', status = 'validated' } = {},
) {
  return {
    item: { data: { id, title, types, creator: 'Un Auteur', year: 2020 } },
    mention: {
      data: { itemId: id, sourceRef: { sourceId }, kind: 'reco', status },
    },
  };
}

function seedPairs(entries: ReturnType<typeof pair>[], sources: Entry[] = [SOURCE]): void {
  seed({
    sources,
    items: entries.map((e) => e.item),
    mentions: entries.map((e) => e.mention),
  });
}

type Retouche = (lignes: Lignes) => void;

/** La variante où cette œuvre n'est plus citée. */
const sansCitations = (id: string): Retouche => (l) => {
  l.citations = l.citations.filter((c) => c.itemId !== id);
};

/** Change les types d'une œuvre de l'exemple. */
const typer = (id: string, types: string[]): Retouche => (l) => {
  const oeuvre = l.oeuvres.find((o) => o.id === id);
  if (oeuvre === undefined) throw new Error(`œuvre absente de l'exemple : ${id}`);
  oeuvre.types = types;
};

/** Ce qu'il faut à une page pour être rendue à la demande. */
function aLaDemande(params: Record<string, string>, chemin: string, retouche?: Retouche) {
  return { params, path: chemin, locals: { catalogue: instantaneExemple(retouche) } };
}

interface Chemin {
  params: { source: string; galerie: string };
}

beforeEach(() => {
  getCollection.mockReset();
  getCollection.mockImplementation(() => {
    throw new Error('collections lues pour un rendu à la demande');
  });
});

// ===== La route dynamique ==================================================
describe('/[source]/[galerie] — ses adresses (parametresDeGalerie)', () => {
  it('ne construit QUE les galeries dont le corpus porte le type', async () => {
    seedPairs([pair('w1', 'Un spectacle', ['spectacle'])]);
    const paths = (await parametresDeGalerie(lecteur())) as Chemin[];

    expect(paths.map((p) => p.params.galerie)).toEqual(['spectacles']);
  });

  it('laisse de côté une galerie vide plutôt que de la construire', async () => {
    // « application » n'est porté par aucune œuvre ici : la page serait vide
    // et indexée. Elle apparaîtra quand une œuvre portera le type.
    seedPairs([pair('w1', 'Un jeu', ['jeu'])]);
    const slugs = ((await parametresDeGalerie(lecteur())) as Chemin[])
      .map((p) => p.params.galerie);

    expect(slugs).not.toContain('applications');
  });

  it('ne compte pas les mentions ÉCARTÉES', async () => {
    seedPairs([pair('w1', 'Refusée', ['jeu'], { status: 'discarded' })]);
    expect(await parametresDeGalerie(lecteur())).toEqual([]);
  });

  it('ne compte pas les mentions d’une AUTRE source', async () => {
    seedPairs(
      [pair('w1', 'Chez eux', ['jeu'], { sourceId: 'autre' })],
      [SOURCE, { id: 'autre', data: { id: 'autre', title: 'Autre', hosts: [] } }],
    );
    const paths = (await parametresDeGalerie(lecteur())) as Chemin[];

    expect(paths.map((p) => p.params.source)).toEqual(['autre']);
  });

  it('croise chaque source avec ses propres galeries', async () => {
    const mien = pair('w1', 'Mon jeu', ['jeu']);
    const leur = pair('w2', 'Leur spectacle', ['spectacle'], { sourceId: 'autre' });
    seedPairs(
      [mien, leur],
      [SOURCE, { id: 'autre', data: { id: 'autre', title: 'Autre', hosts: [] } }],
    );
    const paths = (await parametresDeGalerie(lecteur())) as Chemin[];

    expect(paths.map((p) => `${p.params.source}/${p.params.galerie}`))
      .toEqual(['ubm/jeux', 'autre/spectacles']);
  });

  it('la page retrouve la galerie et la source depuis les paramètres (PR05-D15)', async () => {
    seedPairs([pair('w1', 'Un jeu', ['jeu'])]);
    const d = await donneesDeGalerie(lecteur(), { source: 'ubm', galerie: 'jeux' });

    expect(d?.galerie.slug).toBe('jeux');
    expect(d?.source.id).toBe('ubm');
  });

  it('ne produit rien quand aucune source n’est déclarée', async () => {
    seed({ sources: [] });
    expect(await parametresDeGalerie(lecteur())).toEqual([]);
  });
});

describe('/[source]/[galerie] — rendu', () => {
  const rendre = (galerie = 'spectacles', retouche?: Retouche): Promise<string> =>
    renderPage(Galerie, aLaDemande({ source: SOURCE_EXEMPLE, galerie }, `/${SOURCE_EXEMPLE}/${galerie}`, retouche));

  it('rend le titre de la galerie et le retour vers la source', async () => {
    const html = await rendre();

    expect(html).toMatch(/<h1[^>]*>Tous les spectacles<\/h1>/);
    expect(html).toContain('href="/veillees-du-phare"');
    expect(visibleText(html)).toContain('retour au podcast Les Veillées du Phare');
  });

  it('ne retient que les œuvres du type de la galerie', async () => {
    const html = await rendre();

    expect(html).toContain('Deux voix dans le noir');
    expect(html).not.toContain('Les Gardiens du phare penché');
  });

  it('accorde le compteur au singulier à une entrée', async () => {
    expect(visibleText(await rendre())).toContain('1 spectacle cité');
  });

  it('accorde le compteur au pluriel dès deux entrées', async () => {
    const html = await rendre('spectacles', typer('video-noeuds', ['spectacle']));

    expect(visibleText(html)).toContain('2 spectacles cités');
  });

  it('une galerie vide n’a pas de page : le 404 (PR05-D18)', async () => {
    const r = await renderPageResponse(Galerie, aLaDemande(
      { source: SOURCE_EXEMPLE, galerie: 'spectacles' }, '/veillees-du-phare/spectacles',
      sansCitations('spectacle-deux-voix'),
    ));
    expect(r.status).toBe(404);
  });

  it('emploie le PLURIEL accordé dans la phrase d’en-tête', async () => {
    // « Les bandes dessinées citées dans …, recommandées ou seulement évoquées » : « Toutes les BD » ne
    // permettrait pas de recoller l'accord.
    const html = await rendre('bd');

    expect(visibleText(html)).toContain('Les bandes dessinées citées dans Les Veillées du Phare , recommandées ou seulement évoquées.');
  });

  it('émet un ItemList et un fil d’Ariane en JSON-LD', async () => {
    const html = await rendre('jeux');
    const bloc = html.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    );
    const jsonLd = JSON.parse(bloc![1]) as Record<string, unknown>[];

    expect(jsonLd.map((s) => s['@type'])).toEqual(['ItemList', 'BreadcrumbList']);
    expect(jsonLd[0].name).toBe('Tous les jeux');
  });
});

// ===== Le sommaire =========================================================
describe('/[source]/galeries', () => {
  const rendre = (retouche?: Retouche): Promise<string> =>
    renderPage(Sommaire, aLaDemande({ source: SOURCE_EXEMPLE }, `/${SOURCE_EXEMPLE}/galeries`, retouche));

  it('une page par source', async () => {
    seed({
      sources: [SOURCE, { id: 'autre', data: { id: 'autre', title: 'Autre', hosts: [] } }],
    });
    const paths = (await parametresDeSource(lecteur())) as Array<{
      params: { source: string };
    }>;

    expect(paths.map((p) => p.params.source)).toEqual(['ubm', 'autre']);
  });

  it('nomme le type seul, sans « Tous les… »', async () => {
    // « mets simplement le type » : quatorze entrées alignées répétaient un
    // article que la colonne rendait inutile.
    const texte = visibleText(await rendre());

    expect(texte).toContain('Films');
    expect(texte).not.toContain('Tous les films');
  });

  it('écarte les mentions écartées du compte annoncé (build statique)', async () => {
    // Le sommaire annonçait 450 films là où la page en montrait 198.
    seedPairs([
      pair('w1', 'Publiée', ['film']),
      pair('w2', 'Écartée', ['film'], { status: 'discarded' }),
    ]);
    const html = await renderPage(Sommaire, { params: { source: SOURCE.id }, path: '/ubm/galeries' });

    expect(visibleText(html)).toMatch(/Films\s*1\b/);
  });

  it('ne liste pas une galerie que le corpus ne porte pas', async () => {
    const html = await rendre(sansCitations('application-bigorneau'));
    expect(visibleText(html)).not.toContain('Applications');
  });

  it('classe les galeries de la plus fournie à la moins fournie', async () => {
    // Deux jeux contre un film.
    const texte = visibleText(await rendre(typer('video-noeuds', ['jeu'])));

    expect(texte.indexOf('Jeux')).toBeLessThan(texte.indexOf('Films'));
  });

  it('renvoie vers la page de chaque galerie', async () => {
    expect(await rendre()).toContain('href="/veillees-du-phare/jeux"');
  });

  it('est en noindex — c’est une page de relecture', async () => {
    expect(await rendre()).toMatch(/<meta[^>]+name="robots"[^>]+noindex/);
  });

  it('borne l’échantillon d’œuvres à vingt-quatre', async () => {
    // Les lister toutes ferait 1 092 liens, ce qui n'aiderait personne.
    // Trente jeux de plus, chacun cité comme celui de l'exemple.
    const ajoutes = Array.from({ length: 30 }, (_, i) => `jeu-ajoute-${String(i).padStart(2, '0')}`);
    const html = await rendre((l) => {
      const oeuvre = l.oeuvres.find((o) => o.id === 'jeu-phare')!;
      const citation = l.citations.find((c) => c.itemId === 'jeu-phare')!;
      ajoutes.forEach((id, i) => {
        l.oeuvres.push({ ...oeuvre, id, title: `Jeu ajouté ${i}` });
        l.citations.push({ ...citation, id: `vdp-${1000 + i}`, itemId: id });
      });
    });
    // L'exemple porte 15 œuvres citées, 45 avec les trente ajoutées.
    expect(html.match(/href="\/veillees-du-phare\/oeuvre\//g)).toHaveLength(24);
  });
});
