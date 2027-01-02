/**
 * L'instantané (plan PR-04 § 5.7 et § 7.2 : INS-1, INS-2, LEC-10) : la même
 * vérification pour la base et la copie (empreinte recalculée,
 * schéma, règles), les index, le gel. LEC-10 joue, sur la base de test, une
 * ligne réécrite à la main avec l'empreinte enregistrée recalculée (N-04).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { empreinte, empreinteDeTextes, TABLES } from '../../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../../src/lib/catalog/empreinte.ts';
import { avecConnexion } from '../../../src/server/bdd/connexion.ts';
import type { Base } from '../../../src/server/bdd/connexion.ts';
import { lirePublication } from '../../../src/server/bdd/lecture.ts';
import { insererLignes, poserEtat, viderSource } from '../../../src/server/bdd/lignes.ts';
import { construireInstantane, MapFigee } from '../../../src/server/catalogue/instantane.ts';
import type { Construction, Instantane } from '../../../src/server/catalogue/instantane.ts';
import { migrer, MIGRATIONS } from '../../../src/server/publication/migrations/index.ts';
import { cibleDe } from '../../../src/server/redirections.mjs';
import { BASE, creerBaseDeTest } from '../../bdd/base.ts';
import type { BaseDeTest } from '../../bdd/base.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL, SRC } from '../../catalog/lignesFixture.ts';

type Json = Record<string, unknown>;
const textesDe = (l: ReturnType<typeof lignes>): Record<Table, string[]> =>
  Object.fromEntries(TABLES.map((t) => [t, l[t].map((x) => canonique(x))])) as Record<Table, string[]>;
const attendu = (l: ReturnType<typeof lignes>, numero = 7) => ({ source: SRC, numero, empreinte: empreinte(l) });
const construit = (c: Construction): Instantane => {
  if (c.statut !== 'construit') throw new Error(`refusé : ${c.motif} ${c.detail}`);
  return c.instantane;
};

describe('INS-1 : construireInstantane refuse, en nommant, ce que la source ne dit pas d’elle-même', () => {
  it('INS-1 : une empreinte fausse → « empreinte » (la base ne dit pas ce qu’elle contient)', () => {
    const l = lignes();
    expect(construireInstantane('base', { ...attendu(l), empreinte: '0'.repeat(64) }, { textes: textesDe(l) })).toEqual({
      statut: 'refuse', motif: 'empreinte', detail: `empreinte recalculée ${empreinte(l)}, attendue ${'0'.repeat(64)}`,
    });
  });

  it('INS-1 (PR04-D14) : une ligne hors schéma, empreinte comprise → « schéma », qui cite table, clé et champ, jamais la valeur', () => {
    const l = lignes({ episodes: [episodeL('e1', { audioUrl: 'https://secret.example/a.mp3' }), episodeL('e2'), episodeL('e3'), episodeL('e4')] });
    const r = construireInstantane('base', attendu(l), { textes: textesDe(l) });
    expect(r).toEqual({ statut: 'refuse', motif: 'schema', detail: 'episodes e1 champ inconnu' });
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('INS-1 : plus de cinq problèmes, cinq exemples et le compte', () => {
    const l = lignes({ episodes: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'].map((g) => episodeL(g, { x: 1 })), citations: [] });
    const r = construireInstantane('base', attendu(l), { lignes: l });
    expect(r).toMatchObject({ statut: 'refuse', motif: 'schema', detail: 'episodes e1 champ inconnu ; episodes e2 champ inconnu ; episodes e3 champ inconnu ; episodes e4 champ inconnu ; episodes e5 champ inconnu ; et 2 de plus' });
  });

  it('INS-1 (PR04-D34) : une citation dont l’œuvre manque → « règles », qui cite la règle et la clé', () => {
    const l = lignes({ citations: [citationL('c1', 'zz', 'e1')] });
    expect(construireInstantane('base', attendu(l), { textes: textesDe(l) })).toEqual({ statut: 'refuse', motif: 'regles', detail: 'CLE-ETRANGERE citations c1 itemId' });
  });

  it('INS-1 : une autre source que celle du site → « règles » (SOURCE)', () => {
    const l = lignes();
    const r = construireInstantane('base', { ...attendu(l), source: 'deux' }, { textes: textesDe(l) });
    expect(r.statut === 'refuse' && [r.motif, r.detail.split(' ; ')[0]]).toEqual(['regles', 'SOURCE episodes e1 sourceId']);
  });

  it('la copie a déjà passé le schéma (lireOctetsExport) : ses lignes ne le repassent pas, les règles si', () => {
    const l = lignes({ episodes: [episodeL('e1', { x: 1 }), episodeL('e2'), episodeL('e3'), episodeL('e4')] });
    expect(construireInstantane('copie', attendu(l), { lignes: l, empreinte: empreinte(l) })).toEqual({ statut: 'refuse', motif: 'regles', detail: 'LISTE-FERMEE episodes e1 champ inconnu' });
  });

  it('des textes illisibles, une table qui n’est pas une liste → « lignes illisibles » ; une autre exception remonte (F4)', () => {
    const l = lignes();
    const textes = { ...textesDe(l), oeuvres: ['{"id":'] };
    expect(construireInstantane('base', attendu(l), { textes })).toMatchObject({ statut: 'refuse', motif: 'lignes-illisibles' });
    expect(construireInstantane('base', attendu(l), { lignes: { ...l, liens: 3 as never } })).toEqual({
      statut: 'refuse', motif: 'lignes-illisibles', detail: 'table liens : ses lignes ne sont pas une liste',
    });
    const panne = { get sources(): never { throw new Error('défaut du code'); } };
    expect(() => construireInstantane('base', attendu(l), { textes: panne as never })).toThrow('défaut du code');
  });

  it('F5 (revue 1) : un texte de la base à nombre décimal ou à substitution isolée → « lignes illisibles », jamais une exception', () => {
    const l = lignes();
    for (const [texte, code] of [['{"id":"a","title":"Œuvre a","types":["film"],"year":1.5}', 'NOMBRE_NON_ENTIER'], ['{"id":"a","title":"\\ud800","types":["film"]}', 'CHAINE_INVALIDE']]) {
      expect(construireInstantane('base', attendu(l), { textes: { ...textesDe(l), oeuvres: [texte] } })).toEqual({
        statut: 'refuse', motif: 'lignes-illisibles', detail: `table oeuvres : le texte 0 hors de la règle canonique (${code})`,
      });
    }
  });

  it('D60 (revue 1) : un texte illisible ne recopie rien de la donnée dans le refus', () => {
    const l = lignes();
    const r = construireInstantane('base', attendu(l), { textes: { ...textesDe(l), oeuvres: ['{"id":"secret-de-la-ligne'] } });
    expect(r).toEqual({ statut: 'refuse', motif: 'lignes-illisibles', detail: 'table oeuvres : le texte 0 n’est pas du JSON' });
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('PR04-D68 (revue 1) : une base au numéro 0 dont le catalogue n’est pas vide est refusée ; vide, elle se construit', () => {
    const l = lignes();
    expect(construireInstantane('base', attendu(l, 0), { textes: textesDe(l) })).toEqual({
      statut: 'refuse', motif: 'numero-zero-non-vide', detail: `numéro 0 et empreinte ${empreinte(l)}, qui n’est pas celle du catalogue vide`,
    });
    const vide = construireInstantane('base', { source: SRC, numero: 0, empreinte: empreinte({}) }, { textes: {} });
    expect(vide.statut === 'construit' && [vide.instantane.numero, vide.instantane.lignes.oeuvres.length]).toEqual([0, 0]);
    // La règle ne vise que la base : la copie au numéro 0, non vide, se construit.
    expect(construireInstantane('copie', attendu(l, 0), { lignes: lignes(), empreinte: empreinte(l) }).statut).toBe('construit');
  });

  it('un attendu mal formé est un défaut du code : TypeError', () => {
    const l = lignes();
    for (const a of [{ ...attendu(l), source: 'Un' }, { ...attendu(l), numero: -1 }, { ...attendu(l), numero: 1.5 }, { ...attendu(l), empreinte: 'a'.repeat(63) }]) {
      expect(() => construireInstantane('base', a, { textes: textesDe(l) })).toThrow(TypeError);
    }
  });
});

describe('INS-1 : un instantané sain', () => {
  // La clé du lien de rang 1 (14a0…) passe avant celle du rang 0 (291f…) : un tri par clé se verrait.
  const l = lignes({ liens: [lienL('a', 1, 'https://exemple.fr/3'), lienL('a', 0, 'https://exemple.fr/1')] });
  const i = construit(construireInstantane('base', attendu(l), { textes: textesDe(l) }, { maintenant: () => 1234 }));

  it('porte la source, le numéro, l’empreinte recalculée, l’origine et l’heure de chargement', () => {
    expect([i.source, i.numero, i.empreinte, i.origine, i.chargeLe]).toEqual([SRC, 7, empreinte(l), 'base', 1234]);
  });

  it('est figé en profondeur : une écriture dans une ligne, une liste ou une Map de l’index lève', () => {
    expect(() => { (i.lignes.oeuvres[0] as Json).title = 'autre'; }).toThrow(TypeError);
    expect(() => { (i.lignes.oeuvres as Json[]).push({}); }).toThrow(TypeError);
    expect(() => { (i as { numero: number }).numero = 8; }).toThrow(TypeError);
    expect(() => (i.index.oeuvres as Map<string, Json>).set('x', {})).toThrow('instantané figé');
    expect(() => (i.index.oeuvres as Map<string, Json>).delete('a')).toThrow('instantané figé');
    expect(() => (i.index.redirections as Map<string, string>).clear()).toThrow('instantané figé');
    expect(() => { (i.index.liensParOeuvre.get('a')?.lien as Json[]).push({}); }).toThrow(TypeError);
    expect(() => { ((i.index.citationsParEpisode.get('e1') as Json[])[0]).status = 'draft'; }).toThrow(TypeError);
    expect(i.index.oeuvres).toBeInstanceOf(Map);
  });

  it('ses index rendent les liens de chaque œuvre triés par rang, les citations par épisode et par œuvre', () => {
    expect(i.index.liensParOeuvre.get('a')?.lien.map((x) => [x.rang, x.url])).toEqual([[0, 'https://exemple.fr/1'], [1, 'https://exemple.fr/3']]);
    expect(i.lignes.liens.map((x) => x.rang)).toEqual([1, 0]);
    expect(i.index.liensParOeuvre.get('a')).toMatchObject({ perso: [], diffuseur: [] });
    expect(i.index.liensParOeuvre.has('b')).toBe(false);
    expect(i.index.citationsParEpisode.get('e2')?.map((c) => c.id)).toEqual(['c2']);
    expect(i.index.citationsParOeuvre.get('a')?.map((c) => c.id)).toEqual(['c1']);
    expect([...i.index.episodes.keys()]).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect([i.index.sources.get(SRC)?.title, i.index.oeuvres.get('d')?.title, i.index.citations.get('c3')?.itemId]).toEqual(['Un', 'Œuvre d', 'c']);
  });

  it('F12 (revue 1) : plusieurs citations d’un même épisode ou d’une même œuvre s’ajoutent à sa liste, dans l’ordre des clés', () => {
    const avec = lignes({ citations: [citationL('c1', 'a', 'e1'), citationL('c2', 'b', 'e1'), citationL('c3', 'a', 'e3'), citationL('c4', 'd', 'e4')] });
    const x = construit(construireInstantane('copie', attendu(avec), { lignes: avec }));
    expect(x.index.citationsParEpisode.get('e1')?.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(x.index.citationsParOeuvre.get('a')?.map((c) => c.id)).toEqual(['c1', 'c3']);
  });

  it('les lignes sont rangées par leur clé, quel que soit l’ordre de la base ; une table absente des textes est vide', () => {
    const t = textesDe(l);
    const desordre = construit(construireInstantane('base', attendu(l), { textes: { ...t, episodes: [...t.episodes].reverse() } }));
    expect(desordre.lignes.episodes.map((e) => e.guid)).toEqual(['e1', 'e2', 'e3', 'e4']);
    const sansRedir = lignes({ redirections: [] });
    const { redirections: _r, ...partiels } = textesDe(sansRedir);
    expect(construit(construireInstantane('base', attendu(sansRedir), { textes: partiels })).lignes.redirections).toEqual([]);
  });

  it('les deux origines passent par la même vérification : base et copie donnent le même index', () => {
    const copie = construit(construireInstantane('copie', attendu(l), { lignes: lignes({ liens: l.liens }), empreinte: empreinte(l) }));
    expect([...copie.index.liensParOeuvre.get('a')?.lien ?? []]).toEqual([...i.index.liensParOeuvre.get('a')?.lien ?? []]);
    expect([copie.origine, copie.numero]).toEqual(['copie', 7]);
  });
});

describe('INS-2 : les redirections de l’instantané ont la forme que lit rediriger', () => {
  it('INS-2 : chemin → chemin, rangé par la clé, et cibleDe les lit', () => {
    const l = lignes({ redirections: [{ de: 'vieille', vers: 'a' }, { de: 'autre', vers: 'b' }] });
    const i = construit(construireInstantane('base', attendu(l), { textes: textesDe(l) }));
    expect([...i.index.redirections]).toEqual([['/un/oeuvre/autre', '/un/oeuvre/b'], ['/un/oeuvre/vieille', '/un/oeuvre/a']]);
    expect(cibleDe(i.index.redirections, '/un/oeuvre/vieille/?x=1')).toBe('/un/oeuvre/a?x=1');
  });

  it('MapFigee est une Map en lecture : get, has, size, parcours', () => {
    const m = new MapFigee([['a', 1], ['b', 2]] as const);
    expect([m.get('a'), m.has('b'), m.size, [...m.keys()]]).toEqual([1, true, 2, ['a', 'b']]);
    expect(Object.isFrozen(m)).toBe(true);
  });
});

describe('PR10-D7 : l’index des vignettes de l’instantané', () => {
  it('un nom, un SHA-256 dans l’index ; un nom sous deux SHA-256 en sort, nommé à part, et l’instantané se construit', () => {
    const v = (nom: string, c: string): Json => ({ nom, sha256: c.repeat(64) });
    const l = lignes({ episodes: [
      episodeL('e1', { vignettes: { mq: v('yt-aaaaaaaaaaa-mq.jpg', '1'), hq: v('yt-aaaaaaaaaaa-hq.jpg', '2') } }),
      episodeL('e2', { vignettes: { mq: v('yt-aaaaaaaaaaa-mq.jpg', '3') } }),
      episodeL('e3'), episodeL('e4'),
    ] });
    const i = construit(construireInstantane('base', attendu(l), { textes: textesDe(l) }));
    expect([...i.index.vignettes]).toEqual([['yt-aaaaaaaaaaa-hq.jpg', '2'.repeat(64)]]);
    expect(i.vignettesAmbigues).toEqual(['yt-aaaaaaaaaaa-mq.jpg']);
    expect(i.index.vignettes).toBeInstanceOf(MapFigee);
  });
});

describe.runIf(BASE)('LEC-10, sur la base de test : une main qui réécrit une ligne et l’empreinte enregistrée (N-04)', () => {
  let bt: BaseDeTest;
  let base: Base;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });

  /** Publie le jeu de base, réécrit une ligne à la main, recalcule l'empreinte enregistrée, puis relit. */
  async function reecrire(table: Table, cle: string, donnees: Json): Promise<Construction> {
    const l = lignes();
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    await avecConnexion(base, (s) => s.requete(`UPDATE ${table} SET donnees = ? WHERE source_id = ? AND id = ?`, [canonique(donnees), SRC, cle]));
    const avant = await lirePublication(base, SRC);
    if (avant.statut !== 'lue') throw new Error('lecture invalide');
    await poserEtat(base, SRC, { numero: 3, empreinte: empreinteDeTextes(avant.textes), modele: 1 });
    const lue = await lirePublication(base, SRC);
    if (lue.statut !== 'lue') throw new Error('lecture invalide');
    return construireInstantane('base', { source: SRC, numero: lue.numero, empreinte: lue.empreinteEnregistree }, { textes: lue.textes });
  }

  it('LEC-10 : le jeu de base, publié tel quel, se construit', async () => {
    const l = lignes();
    await viderSource(base, SRC);
    await insererLignes(base, SRC, l);
    await poserEtat(base, SRC, { numero: 2, empreinte: empreinte(l), modele: 1 });
    const lue = await lirePublication(base, SRC);
    if (lue.statut !== 'lue') throw new Error('lecture invalide');
    const i = construit(construireInstantane('base', { source: SRC, numero: lue.numero, empreinte: lue.empreinteEnregistree }, { textes: lue.textes }));
    expect([i.numero, i.empreinte, i.lignes.citations.length]).toEqual([2, empreinte(l), 4]);
  });

  it('LEC-10 (PR04-D14) : une œuvre réécrite avec un champ hors de la liste fermée, empreinte recalculée : refusée par le schéma', async () => {
    expect(await reecrire('oeuvres', 'a', oeuvreL('a', { audioUrl: 'https://x.fr/a.mp3' }))).toEqual({ statut: 'refuse', motif: 'schema', detail: 'oeuvres a champ inconnu' });
  });

  it('LEC-10 (PR04-D34) : une citation réécrite vers une œuvre absente, empreinte recalculée : refusée par les règles', async () => {
    expect(await reecrire('citations', 'c1', citationL('c1', 'zz', 'e1'))).toEqual({ statut: 'refuse', motif: 'regles', detail: 'CLE-ETRANGERE citations c1 itemId' });
  });
});
