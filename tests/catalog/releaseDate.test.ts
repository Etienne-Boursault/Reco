/**
 * `releaseDate` dans le catalogue (R4 B, 27/11 ; « Q1 A », 7/12/2026, plan § 3) : la fiche en est
 * propriétaire, la carte n'en porte qu'un miroir. `oeuvreDeFiche` la lit, la vue des pages la rend,
 * et un miroir qui diffère ne crée ni écart, ni « champ de vue sans écart », ni refus de `vuePages`.
 */
import { describe, expect, it } from 'vitest';
import type { Json } from '../../src/lib/catalog/invariants.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import { oeuvreDeFiche } from '../../src/lib/catalog/normaliserOeuvre.ts';
import { calculerVuePages, corpusDesEntrees } from '../../src/lib/catalog/vuePages.ts';
import type { EntreeLue } from '../../src/lib/catalog/vuePages.ts';
import { nouveauJournal } from '../../src/lib/catalog/valeurs.ts';

const en = (id: string, data: Json): EntreeLue => ({ id, data });
const carte = (id: string, plus: Json = {}): Json => ({
  id, sourceId: 's', episodeGuid: 'e1', title: 'Rebelle', types: ['film'], status: 'validated', kind: 'reco', ...plus,
});
const mention = (id: string): Json => ({ id, itemId: 'a', status: 'validated', kind: 'reco', sourceRef: { sourceId: 's', episodeGuid: 'e1' } });
/** Une fiche et deux cartes ; `miroirs` donne le `releaseDate` de chaque carte (absent si `undefined`). */
function corpus(fiche: Json, miroirs: [string | undefined, string | undefined]) {
  return corpusDesEntrees({
    episodes: [en('s/e1', { guid: 'e1' })],
    items: [en('s/a', { id: 'a', title: 'Rebelle', types: ['film'], ...fiche })],
    recos: miroirs.map((d, i) => en(`s/${i + 1}`, carte(`ubm-${i + 1}`, d === undefined ? {} : { releaseDate: d }))),
    mentions: [en('s/ubm-1', mention('ubm-1')), en('s/ubm-2', mention('ubm-2'))],
  }, '');
}

describe('oeuvreDeFiche et releaseDate', () => {
  const lue = (fiche: Json) => {
    const journal = nouveauJournal();
    return { o: oeuvreDeFiche({ id: 'a', title: 'Rebelle', types: ['film'], ...fiche }, 'a', journal), journal };
  };
  it('reprend la date de la fiche, et n’ajoute aucune clé à une fiche sans date', () => {
    expect(lue({ releaseDate: '2026-12-07' }).o.releaseDate).toBe('2026-12-07');
    const sans = lue({});
    expect('releaseDate' in sans.o).toBe(false);
    expect(sans.journal.signalements).toEqual([]);
  });
  // Revue de R4a, tour 1 (RV1-1, 7/12) : un mois ou un jour hors calendrier fait lever `toISOString()` (RangeError) au lieu d'aller au journal.
  // « 2026 » et « 2026-12 » (mutations de R4a, 7/12) : `new Date` les lit et `toISOString()` commence par eux ; seul le
  // motif AAAA-MM-JJ les refuse.
  it.each([['2026-02-30'], ['2026-13-01'], ['2026-00-10'], ['bientôt'], ['2026-12-7'], ['2026'], ['2026-12'], [20261207], [true]])('journalise « %s » (type-champ) et ne le reprend pas', (v) => {
    const { o, journal } = lue({ releaseDate: v });
    expect('releaseDate' in o).toBe(false);
    expect(journal.signalements.map((s) => `${s.regle} ${s.entite} ${s.detail.split(' : ')[0]}`)).toEqual(['type-champ a releaseDate']);
  });
});

describe('une carte dont le miroir de date diffère de la fiche', () => {
  const FICHE = { releaseDate: '2026-12-07' };
  const MIROIRS: [string | undefined, string | undefined] = ['2026-01-15', undefined];

  it('ne crée ni écart ni champ de vue sans écart : la fiche seule date l’œuvre', () => {
    const n = normaliser(corpus(FICHE, MIROIRS), { formeFixe: true });
    expect(n.ecarts).toEqual([]);
    expect(n.inexpliques).toEqual([]);
    expect(n.modele.oeuvres.get('a')?.releaseDate).toBe('2026-12-07');
  });
  it('ne fait pas refuser vuePages, et chaque carte publique rend la date de la fiche', () => {
    const v = calculerVuePages(corpus(FICHE, MIROIRS), new Map(), false);
    expect([...v.recos.keys()]).toEqual(['ubm-1', 'ubm-2']);
    expect(v.recos.get('ubm-1')?.releaseDate).toBe('2026-12-07');
    expect(v.recos.get('ubm-2')?.releaseDate).toBe('2026-12-07');
    expect(v.oeuvres.get('a')?.releaseDate).toBe('2026-12-07');
  });
  it('une date sur la seule carte ne date pas l’œuvre : ni écart, ni date dans la vue', () => {
    const c = corpus({}, MIROIRS);
    const n = normaliser(c, { formeFixe: true });
    expect(n.ecarts).toEqual([]);
    expect(n.inexpliques).toEqual([]);
    const v = calculerVuePages(c, new Map(), false);
    expect(v.oeuvres.get('a')).not.toHaveProperty('releaseDate');
    expect(v.recos.get('ubm-1')).not.toHaveProperty('releaseDate');
  });
});
