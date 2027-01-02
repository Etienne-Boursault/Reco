/**
 * MOD-10 (plan PR-04 § 7.4, le volet « collections égales » de MOD-5 ; `05`
 * § 4, « Modèle ») : une migration additive sur une base pleine, puis le
 * renvoi complet de PR-07, joué ici par `viderSource` et `insererLignes` du
 * même catalogue (§ 4.3, point 7) : les cinq collections du lecteur des pages
 * et `oeuvres()` sont celles d'avant, champ pour champ.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { cleLien, empreinte } from '../../src/lib/catalog/empreinte.ts';
import { COLLECTIONS_LECTEUR, entreesDe, oeuvresDe } from '../../src/lib/catalog/lecteurInstantane.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { lirePublication } from '../../src/server/bdd/lecture.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { construireInstantane } from '../../src/server/catalogue/instantane.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { citationL, episodeL, lienL, lignes, sourceL, SRC } from '../catalog/lignesFixture.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';

/** Un catalogue où chaque collection porte des champs facultatifs, que l'aller-retour par la base doit garder. */
function catalogue(): Lignes {
  return lignes({
    sources: [sourceL({ hosts: ['Kyan', 'Navo'], tagline: 'Des recos', support: [{ platform: 'kofi', url: 'https://ko-fi.com/x' }] })],
    episodes: ['e1', 'e2', 'e3', 'e4'].map((g, i) => episodeL(g, { season: 1, number: i + 1, guests: ['Invité'], youtubeDuration: 3600 })),
    liens: [
      lienL('a', 0, 'https://exemple.fr/1'),
      { ...lienL('a', 1, 'https://exemple.fr/2'), id: cleLien({ oeuvreId: 'a', liste: 'lien', url: 'https://exemple.fr/2', region: 'FR' }), kind: 'buy', ethics: 'indie', region: 'FR' },
      { id: cleLien({ oeuvreId: 'b', liste: 'diffuseur', url: 'https://exemple.fr/d' }), oeuvreId: 'b', liste: 'diffuseur', rang: 0, url: 'https://exemple.fr/d', name: 'D', ethics: 'avoid' },
    ],
    citations: [
      citationL('c1', 'a', 'e1', { quote: 'Une citation', timestamp: '00:10:00', transcriptSource: 'youtube', note: 'n', guestWork: true, extractors: ['anthropic'] }),
      citationL('c2', 'b', 'e2', { kind: 'citation', recommendedBy: 'Kyan' }),
      citationL('c3', 'c', 'e3'),
      citationL('c4', 'd', 'e4'),
    ],
  });
}

const ouvertes: Base[] = [];
const creees: BaseDeTest[] = [];
afterAll(async () => {
  for (const b of ouvertes) await b.fermer();
  for (const bt of creees) await bt.supprimer();
});

/** Les cinq collections et les œuvres du lecteur, sur l'instantané lu dans la base. */
async function collections(base: Base): Promise<Record<string, unknown>> {
  const lue = await lirePublication(base, SRC);
  if (lue.statut !== 'lue') throw new Error(`lecture ${lue.motif}`);
  const c = construireInstantane('base', { source: SRC, numero: lue.numero, empreinte: lue.empreinteEnregistree }, { textes: lue.textes });
  if (c.statut !== 'construit') throw new Error(`instantané refusé : ${c.motif} ${c.detail}`);
  return { ...Object.fromEntries(COLLECTIONS_LECTEUR.map((n) => [n, entreesDe(c.instantane, n)])), oeuvres: Object.fromEntries(oeuvresDe(c.instantane)) };
}

describe.runIf(BASE)('MOD-10, sur la base de test', () => {
  it('MOD-10 : après la migration additive, le vidage et la réinsertion du même catalogue, les collections du lecteur sont celles d’avant', async () => {
    const bt = await creerBaseDeTest();
    creees.push(bt);
    const base = bt.ouvrir();
    ouvertes.push(base);
    await migrer(base, MIGRATIONS, SRC);
    const l = catalogue();
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero: 1, empreinte: empreinte(l), modele: 1 });
    const avant = await collections(base);
    const ajout = [...MIGRATIONS, { version: 3, nom: 'essai', etapes: [{ colonne: ['oeuvres', 'note'] as [string, string], sql: 'ALTER TABLE oeuvres ADD COLUMN note VARCHAR(10) NULL' }] }];
    expect(await migrer(base, ajout, SRC)).toEqual({ statut: 'ok', version: 3 });
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    expect(await collections(base)).toEqual(avant);
    // Le cas n'a de sens que si les champs facultatifs sont bien rendus.
    const items = avant.items as { data: Record<string, unknown> }[];
    expect(items.find((e) => e.data.id === 'a')?.data.links).toHaveLength(2);
    expect((avant.recos as { data: Record<string, unknown> }[]).find((e) => e.data.id === 'c1')?.data).toMatchObject({ guestWork: true, note: 'n', extractors: ['anthropic'] });
  });
});
