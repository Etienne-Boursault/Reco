/**
 * IMP-T2 : `planAmorcage` (PRIMP-D2, 24/11/2026). La V1 à l'octet, plus `links`
 * sur chaque fiche citée, pris du modèle des pages avec les décisions du lot 5 ;
 * une fiche qui ne changerait pas n'est pas réécrite ; une œuvre en attente du
 * lot 5 arrête, sans rien à écrire.
 * A-3 (PR-MENAGE-IMPORT, 25/11/2026) : une fiche qui perd une adresse de la V1
 * est nommée dans `liensPerdus`, les adresses comparées par `cleSure` (F11).
 */
import { describe, expect, it } from 'vitest';
import { planAmorcage } from '../../src/lib/catalog/amorcage.ts';
import type { Corpus, Entree, Json } from '../../src/lib/catalog/invariants.ts';
import type { DecisionAttributLien } from '../../src/lib/catalog/liensOeuvre.ts';
import { normaliserCommeLesPages } from '../../src/lib/catalog/vuePages.ts';

const e = (chemin: string, donnees: Json): Entree => ({ chemin, donnees });
const TMDB = 'https://www.themoviedb.org/movie/1/watch';
const LIEN = { label: 'TMDB — où regarder', url: TMDB, kind: 'streaming', ethics: 'neutral' };

const fiche = (id: string, plus: Json = {}): Json => ({ id, title: 'Titre', creator: 'Autrice', types: ['film'], schemaVersion: 1, ...plus });
const carte = (id: string, plus: Json = {}): Json => ({
  id, sourceId: 's', episodeGuid: 'e1', title: 'Titre', creator: 'Autrice', types: ['film'], status: 'validated', kind: 'reco',
  quote: 'Q', timestamp: '00:01:00', transcriptSource: 'youtube', recommendedBy: 'Kyan', extractors: ['anthropic'], links: [LIEN], ...plus,
});
const mention = (id: string): Json => ({
  id, itemId: 'i1', sourceRef: { sourceId: 's', episodeGuid: 'e1', timestamp: '00:01:00', transcriptSource: 'youtube' },
  quote: 'Q', recommendedBy: 'Kyan', kind: 'reco', status: 'validated', extractors: ['anthropic'], schemaVersion: 1,
});

/** Le plan, la normalisation calculée une fois comme le fait `scripts/amorcer.ts` (A4 bis). */
const plan = (c: Corpus, d: ReadonlyMap<string, readonly DecisionAttributLien[]>, posee: boolean, etats = new Map()) => planAmorcage(c, normaliserCommeLesPages(c, d), posee, etats);

/** La fiche i1, citée par les cartes données ; la fiche i2, citée par aucune. */
function corpus(cartes: Json[], i1: Json = fiche('i1')): Corpus {
  return {
    sources: [e('sources/s.json', { id: 's' })],
    episodes: [e('episodes/s/e1.json', { guid: 'e1', date: '2026-01-01T00:00:00Z' })],
    items: [e('items/s/i1.json', i1), e('items/s/i2.json', fiche('i2'))],
    recos: cartes.map((c) => e(`recos/s/${String(c.id)}.json`, c)),
    mentions: cartes.map((c) => e(`mentions/s/${String(c.id)}.json`, mention(String(c.id)))),
    redirections: {},
  };
}

describe('IMP-T2 : planAmorcage', () => {
  it('seule la fiche citée change, par links seul ; la fiche sans carte ne change pas', () => {
    const p = plan(corpus([carte('ubm-1')]), new Map(), false);
    expect(p.refus).toEqual([]);
    expect([...p.apres.keys()]).toEqual(['items/s/i1.json']);
    expect(p.apres.get('items/s/i1.json')).toEqual({ ...fiche('i1'), links: [LIEN] });
    expect(p.comptes).toEqual({ fiches: 2, fichesChangees: 1, recos: 1, mentions: 1, episodes: 1, sources: 1, redirections: 0 });
    expect(p.liensPerdus).toEqual([]);
  });

  it('une fiche qui porte déjà les liens du modèle n’est pas réécrite', () => {
    const p = plan(corpus([carte('ubm-1')], fiche('i1', { links: [LIEN] })), new Map(), false);
    expect(p.refus).toEqual([]);
    expect(p.apres.size).toBe(0);
    expect(p.comptes.fichesChangees).toBe(0);
  });

  it('deux valeurs d’un attribut : sans décision, l’œuvre attend le lot 5 et rien n’est à écrire', () => {
    const p = plan(corpus([carte('ubm-1'), carte('ubm-2', { links: [{ ...LIEN, ethics: 'indie' }] })]), new Map(), true);
    expect(p.refus).toHaveLength(1);
    expect(p.refus[0]).toMatch(/^liens à trancher \(lot 5\) sur i1 /);
    expect(p.apres.size).toBe(0);
  });

  it('la décision du lot 5 joue sur les liens écrits', () => {
    const decisions = new Map([['i1', [{ url: TMDB, attribut: 'ethics' as const, valeur: 'indie', vues: ['indie', 'neutral'] }]]]);
    const p = plan(corpus([carte('ubm-1'), carte('ubm-2', { links: [{ ...LIEN, ethics: 'indie' }] })]), decisions, true);
    expect(p.refus).toEqual([]);
    expect(p.apres.get('items/s/i1.json')).toEqual({ ...fiche('i1'), links: [{ ...LIEN, ethics: 'indie' }] });
  });

  it('un lien de fiche que le modèle écarte (sans libellé) n’est pas recopié : la fiche perd links', () => {
    const c = corpus([carte('ubm-1')]);
    c.items[1] = e('items/s/i2.json', fiche('i2', { links: [{ url: 'https://a.example/b' }] }));
    const p = plan(c, new Map(), false);
    expect(p.apres.get('items/s/i2.json')).toEqual(fiche('i2'));
    expect(p.liensPerdus).toEqual(['i2']); // A-3 : la perte est nommée
  });

  it('A-3, F8 : deux liens perdus sur une seule fiche comptent une œuvre', () => {
    const c = corpus([carte('ubm-1')]);
    c.items[1] = e('items/s/i2.json', fiche('i2', { links: [{ url: 'https://a.example/b' }, { url: 'https://a.example/c' }] }));
    expect(plan(c, new Map(), false).liensPerdus).toEqual(['i2']);
  });

  it('T1-F3 : la V1 a {X, FR} et {X, BE}, le modèle ne garde que BE : l’œuvre est nommée perdante (un lien se désigne par sa clé et sa région)', () => {
    const c = corpus([carte('ubm-1', { links: [{ ...LIEN, region: 'BE' }] })], fiche('i1', { links: [{ url: TMDB, region: 'FR' }, { url: TMDB, region: 'BE' }] }));
    const p = plan(c, new Map(), false);
    expect(p.apres.get('items/s/i1.json')).toEqual({ ...fiche('i1'), links: [{ ...LIEN, region: 'BE' }] });
    expect(p.liensPerdus).toEqual(['i1']);
  });

  it('T2-F1 : la V1 a {X, FR} et {X, BE}, X réécrit pour FR seulement, le modèle écarte BE : BE est nommé perdant', () => {
    const c = corpus([carte('ubm-1', { links: [] })], fiche('i1', { links: [{ url: TMDB, region: 'FR' }, { url: TMDB, region: 'BE' }] }));
    const n = normaliserCommeLesPages(c, new Map());
    n.formesReecrites = [{ oeuvre: 'i1', avant: TMDB, apres: 'https://www.themoviedb.org/movie/1', region: 'FR' }];
    expect(planAmorcage(c, n, false, new Map()).liensPerdus).toEqual(['i1']);
    n.formesReecrites = [{ oeuvre: 'i1', avant: TMDB, apres: 'https://www.themoviedb.org/movie/1', region: 'FR' }, { oeuvre: 'i1', avant: TMDB, apres: 'https://www.themoviedb.org/movie/1', region: 'BE' }];
    expect(planAmorcage(c, n, false, new Map()).liensPerdus).toEqual([]);
  });

  it('T2-F2 : une région de la V1 qui n’est pas un texte compte pour absente, comme dans le modèle : pas de perte', () => {
    const c = corpus([carte('ubm-1')], fiche('i1', { links: [{ ...LIEN, region: 5 }] }));
    expect(plan(c, new Map(), false).liensPerdus).toEqual([]);
  });

  it('A-3 : une entrée de la V1 sans adresse (nulle, sans url) n’est pas un lien perdu', () => {
    const c = corpus([carte('ubm-1')]);
    c.items[1] = e('items/s/i2.json', fiche('i2', { links: [null, { label: 'sans adresse' }] }));
    const p = plan(c, new Map(), false);
    expect(p.apres.get('items/s/i2.json')).toEqual(fiche('i2'));
    expect(p.liensPerdus).toEqual([]);
  });

  it('A-3 : une adresse de la V1 que le modèle réécrit (R-L5) n’est pas perdue', () => {
    const ecrite = 'https://www.themoviedb.org/movie/1-titre';
    const c = corpus([carte('ubm-1', { links: [{ ...LIEN, url: ecrite }] })], fiche('i1', { links: [{ ...LIEN, url: ecrite }] }));
    const n = normaliserCommeLesPages(c, new Map());
    expect(n.formesReecrites).toEqual([{ oeuvre: 'i1', avant: ecrite, apres: 'https://www.themoviedb.org/movie/1' }]);
    const p = planAmorcage(c, n, false, new Map());
    expect(p.apres.get('items/s/i1.json')).toEqual({ ...fiche('i1'), links: [{ ...LIEN, url: 'https://www.themoviedb.org/movie/1' }] });
    expect(p.liensPerdus).toEqual([]);
  });

  it('A-3 : une adresse de la V1 de même clé que celle du modèle, écrite autrement (sans www.), n’est pas perdue', () => {
    // Sans libellé, le lien de la fiche est écarté avant la fusion : le modèle garde l'écriture de la carte, sans réécriture.
    const c = corpus([carte('ubm-1')], fiche('i1', { links: [{ url: 'https://themoviedb.org/movie/1/watch' }] }));
    const n = normaliserCommeLesPages(c, new Map());
    expect(n.formesReecrites).toEqual([]); // N-6 : la clé seule les rapproche, aucune réécriture
    const p = planAmorcage(c, n, false, new Map());
    expect(p.apres.get('items/s/i1.json')).toEqual({ ...fiche('i1'), links: [LIEN] });
    expect(p.liensPerdus).toEqual([]);
  });

  it('PRIMP-D6 : l’état des liens tiré des journaux est écrit, même sur une fiche qui porte déjà les liens du modèle', () => {
    const etat = { ...LIEN, etat: 'ok', verifieLe: '2026-11-20T10:00:00Z' };
    const p = plan(corpus([carte('ubm-1')], fiche('i1', { links: [LIEN] })), new Map(), false, new Map([['i1', [etat]]]));
    expect([...p.apres]).toEqual([['items/s/i1.json', { ...fiche('i1'), links: [etat] }]]);
  });

  it('une fiche illisible arrête, nommée', () => {
    const c = corpus([carte('ubm-1')]);
    c.items.push({ chemin: 'items/s/i3.json', erreur: 'JSON invalide' });
    const p = plan(c, new Map(), false);
    expect(p.refus).toContain('fiche illisible ou sans identifiant : items/s/i3.json');
    expect(p.apres.size).toBe(0);
  });
});
