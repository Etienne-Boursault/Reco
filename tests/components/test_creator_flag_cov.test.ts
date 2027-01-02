/**
 * Tests `CreatorFlag.astro` — info-bulle « situation du créateur ».
 *
 * Règle produit : le composant n'invente RIEN. Il n'affiche que le signalement
 * qu'on lui donne (le champ publié de l'œuvre, SIG-D1), et reste totalement
 * muet sans lui. Les signalements sont les entrées inventées de la table
 * commune : aucun test ne nomme une personne. La recherche par nom se teste
 * dans `tests/catalog/creatorFlags.test.ts`.
 *
 * Deux rendus mutuellement exclusifs :
 *  - `interactive` (défaut) : `<details>` avec la source cliquable ;
 *  - `interactive={false}` : simple `<span title>` — un `<details>`/`<a>`
 *    serait illégal à l'intérieur d'une carte-lien (WorkCard, GalleryCard).
 */
import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import CreatorFlag from '../../src/components/CreatorFlag.astro';
import table from '../fixtures/creator-flags-cas.json';

const signalement = (severite: string) => table.exemple.flags.find((f) => f.severity === severite)!;
const MIS_EN_CAUSE = signalement('accusation');
const CONDAMNE = signalement('condamnation');

async function render(props: Record<string, unknown> = {}): Promise<string> {
  const container = await AstroContainer.create();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return container.renderToString(CreatorFlag as any, { props });
}

describe('CreatorFlag — silence par défaut', () => {
  it('flag null → rendu vide', async () => {
    expect((await render({ flag: null })).trim()).toBe('');
  });

  it('reste vide même en mode non-interactif', async () => {
    expect((await render({ flag: null, interactive: false })).trim()).toBe('');
  });
});

describe('CreatorFlag — rendu interactif (<details>)', () => {
  it('accusation : summary « mis en cause » + texte factuel + source', async () => {
    const html = await render({ flag: MIS_EN_CAUSE });
    expect(html).toMatch(/<details class="creator-flag" data-severity="accusation"/);
    expect(html).toContain('Créateur mis en cause — voir la situation');
    expect(html).toContain('Visé par une accusation inventée pour les essais.');
    expect(html).toContain('href="https://exemple.test/accusation"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toMatch(/<div class="creator-flag-panel" role="note"/);
  });

  it('condamnation : libellé et data-severity distincts', async () => {
    const html = await render({ flag: CONDAMNE });
    expect(html).toContain('data-severity="condamnation"');
    expect(html).toContain('Créateur condamné — voir la situation');
  });

  it('interactive=true explicite donne le même rendu que le défaut', async () => {
    const parDefaut = await render({ flag: CONDAMNE });
    const explicite = await render({ flag: CONDAMNE, interactive: true });
    expect(explicite).toBe(parDefaut);
  });

  it('le ⚠️ du summary est décoratif, le nom accessible vient de aria-label', async () => {
    const html = await render({ flag: MIS_EN_CAUSE });
    expect(html).toMatch(/<span aria-hidden="true"[^>]*>⚠️<\/span>/);
    expect(html).toMatch(/<summary aria-label="[^"]+" title="[^"]+"/);
  });

  it('sans source (donnée incomplète) : aucun lien « Source ↗ », jamais un lien vide', async () => {
    const html = await render({ flag: { situation: 'Situation sans source.', severity: 'accusation' } });
    expect(html).toContain('Situation sans source.');
    expect(html).not.toContain('creator-flag-src');
    expect(html).not.toContain('Source ↗');
  });
});

describe('CreatorFlag — rendu non-interactif (pastille)', () => {
  it('rend un <span role="img"> sans <details> ni <a>', async () => {
    const html = await render({ flag: CONDAMNE, interactive: false });
    expect(html).toMatch(/<span class="creator-flag-dot" data-severity="condamnation" role="img"/);
    expect(html).not.toContain('<details');
    expect(html).not.toContain('<a ');
  });

  it('le nom accessible concatène le libellé de gravité et la situation', async () => {
    const html = await render({ flag: CONDAMNE, interactive: false });
    expect(html).toMatch(/aria-label="Créateur condamné — voir la situation : Condamnée dans une affaire inventée/);
  });

  it('la situation est aussi en title (info-bulle souris)', async () => {
    const html = await render({ flag: MIS_EN_CAUSE, interactive: false });
    expect(html).toMatch(/title="Créateur mis en cause — voir la situation : /);
  });
});
