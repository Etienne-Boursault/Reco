/**
 * Les pages touchées par une préparation (plan PR-07b § 1.5 et § 5.5, PAGES-T et PAGES-1 ;
 * PR07b-D22 ; `03` § 5). Les changements viennent de `differences` (`lot.ts`), comme dans la vue ;
 * chaque attendu est écrit en dur (F6).
 */
import { describe, expect, it } from 'vitest';
import { TABLES } from '../../src/lib/catalog/empreinte.ts';
import { differences } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { PAGES_PAR_TABLE, pagesTouchees } from '../../src/publieur/pagesTouchees.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL, sourceL } from '../catalog/lignesFixture.ts';

const touchees = (depart: Lignes, arrivee: Lignes): string[] => pagesTouchees('un', depart, differences(depart, arrivee).changements);

describe('pagesTouchees (D22)', () => {
  it('PAGES-T : PAGES_PAR_TABLE a une règle pour chaque table de TABLES, et rien d’autre (F10)', () => {
    expect(Object.keys(PAGES_PAR_TABLE).sort()).toEqual([...TABLES].sort());
  });

  it('PAGES-1 : une œuvre ajoutée, un épisode retiré, une citation modifiée qui change d’épisode', () => {
    const depart = lignes();
    const arrivee = lignes({
      oeuvres: ['a', 'b', 'c', 'd', 'neuve'].map((id) => oeuvreL(id)),
      episodes: ['e2', 'e3', 'e4'].map((g) => episodeL(g)),
      citations: [citationL('c2', 'b', 'e2'), citationL('c3', 'c', 'e4'), citationL('c4', 'd', 'e4')],
    });
    // c1 (œuvre a, épisode e1) part avec son épisode ; c3 passe de e3 à e4 : ses deux épisodes sont touchés.
    expect(touchees(depart, arrivee)).toEqual([
      '/un/episode/e1/', '/un/episode/e3/', '/un/episode/e4/', '/un/oeuvre/a/', '/un/oeuvre/c/', '/un/oeuvre/neuve/',
    ]);
  });

  it('les autres tables : la source, un lien, une redirection ; une citation sans épisode ; une adresse encodée comme Astro', () => {
    const depart = lignes({ citations: [] });
    const arrivee = lignes({
      sources: [sourceL({ title: 'Un, renommé' })],
      liens: [lienL('a', 0, 'https://exemple.fr/1'), lienL('a', 1, 'https://exemple.fr/2'), lienL('b', 0, 'https://exemple.fr/3')],
      redirections: [{ de: 'vieille', vers: 'b' }],
      oeuvres: ['a', 'b', 'c', 'd', 'x#1'].map((id) => oeuvreL(id)),
      citations: [Object.fromEntries(Object.entries(citationL('c9', 'c', 'e1')).filter(([k]) => k !== 'episodeGuid'))],
    });
    expect(touchees(depart, arrivee)).toEqual(['/un/', '/un/oeuvre/b/', '/un/oeuvre/c/', '/un/oeuvre/vieille/', '/un/oeuvre/x%231/']);
  });

  it('rien ne change : aucune page', () => {
    expect(touchees(lignes(), lignes())).toEqual([]);
  });
});
