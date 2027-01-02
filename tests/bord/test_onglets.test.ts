/**
 * Rend `Onglets.astro` : la barre des cinq onglets de `/bord`, des liens sans script qui portent la clé
 * dans leur adresse (pas de cookie), et la pastille « À faire » (décision du 2026-12-01). Les adresses
 * sont celles d'`ONGLETS` (Q2 A, 7/12/2026) : écrites en dur ici, pour qu'une dérive rougisse.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import Onglets from '../../src/components/bord/Onglets.astro';

const rendre = async (props: Record<string, unknown>): Promise<string> =>
  (await AstroContainer.create()).renderToString(Onglets as any, { props });

/** Chaque lien : adresse, texte sans la pastille, `aria-current`. */
const liens = (html: string) =>
  [...html.matchAll(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    href: m[1],
    courant: /aria-current="page"/.test(m[2]),
    texte: m[3].replace(/<span[\s\S]*?<\/span>/g, '').trim(),
    pastille: /class="compte"/.test(m[3]),
  }));
const pastille = (html: string) => /<span class="compte">([^<]*)<\/span>/.exec(html)?.[1] ?? null;

describe('Onglets', () => {
  it('rend les cinq onglets dans l’ordre, chacun à son adresse, avec la clé', async () => {
    const l = liens(await rendre({ courant: 'general', cle: 'abc' }));

    expect(l.map((x) => [x.href, x.texte])).toEqual([
      ['/bord?cle=abc', 'Général'],
      ['/bord/audience?cle=abc', 'Audience'],
      ['/bord/a-faire?cle=abc', 'À faire'],
      ['/bord/episode?cle=abc', 'Épisode et réseaux'],
      ['/bord/coulisses?cle=abc', 'Coulisses'],
    ]);
  });

  it('encode la clé dans l’adresse', async () => {
    const l = liens(await rendre({ courant: 'general', cle: 'a b&c' }));

    expect(new Set(l.map((x) => x.href.split('?')[1]))).toEqual(new Set(['cle=a%20b%26c']));
  });

  it.each(['general', 'audience', 'a-faire', 'episode', 'coulisses'])('marque seul l’onglet courant « %s »', async (courant) => {
    const l = liens(await rendre({ courant, cle: 'k' }));

    expect(l.filter((x) => x.courant)).toHaveLength(1);
    expect(l.findIndex((x) => x.courant)).toBe(['general', 'audience', 'a-faire', 'episode', 'coulisses'].indexOf(courant));
  });

  it.each([
    ['sans compteur', undefined, null],
    ['un nombre sûr', { total: 3, auMoins: false, inconnu: false }, '3'],
    ['un plancher', { total: 3, auMoins: true, inconnu: false }, '3+'],
    ['rien de sûr compté', { total: 0, auMoins: true, inconnu: true }, '?'],
    ['un total nul à lire', { total: null, auMoins: false, inconnu: false }, '?'],
    ['rien à faire et tout lu', { total: 0, auMoins: false, inconnu: false }, null],
  ])('pastille : %s', async (_, compteur, attendu) => {
    expect(pastille(await rendre({ courant: 'general', cle: 'k', compteur }))).toBe(attendu);
  });

  it('ne pose la pastille que sur « À faire »', async () => {
    const html = await rendre({ courant: 'general', cle: 'k', compteur: { total: 2, auMoins: false, inconnu: false } });

    expect(liens(html).map((x) => [x.texte, x.pastille])).toEqual([['Général', false], ['Audience', false], ['À faire', true], ['Épisode et réseaux', false], ['Coulisses', false]]);
  });
});
