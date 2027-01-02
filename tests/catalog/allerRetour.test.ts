/**
 * Aller-retour fidèle (`02` § 11) sur le corpus d'exemple :
 * `vueReco(normaliser(V1))` égale la reco que le schéma Zod donne aux pages.
 * PR sans données, tranche 6a (31/12/2026) : le vrai corpus quitte Git ; la
 * publication garde sur lui le refus d'un champ sans écart (`refusDeLaVue`).
 * Le corpus d'exemple n'a ni gel ni `null` : `retoucher` en ajoute un de
 * chaque, en mémoire, pour qu'aucune boucle ne passe à vide.
 *
 * - Chaque reco validée sans écart : sa vue, sans gel, passée au vrai schéma
 *   Zod, égale la reco d'origine passée au même schéma, sur les champs de la
 *   vue (`02` § 11).
 * - Toute reco validée : sa vue, gels compris, égale l'origine, sauf les
 *   champs qu'un écart appliqué change ; ces cartes sont comptées par classe.
 * - Aucun champ ne diffère sans écart pour l'expliquer (`inexpliques`).
 * - L'émulation Zod de `formeReco` dit la même chose que le vrai schéma, reco
 *   par reco (règle C de `05` § 0).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SCHEMAS } from '../../src/lib/catalog/schemas.ts';
import { accordIsbn, ensembleIsbn } from '../../src/lib/catalog/accordIsbn.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { CHAMPS_VUE_RECO, champsDifferents, formeReco, stable, vueReco } from '../../src/lib/catalog/modele.ts';
import type { Json } from '../../src/lib/catalog/modele.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import { cheminsNull } from '../../src/lib/catalog/valeurs.ts';

type Schema = { safeParse: (v: unknown) => { success: boolean; data?: Json; error?: unknown } };
const schemaRecos = SCHEMAS.recos as unknown as Schema;

/** La sortie Zod d'une reco, réduite aux champs de la vue, `sourceId` ramené à son identifiant. */
function sortieZod(r: Json): Json {
  const res = schemaRecos.safeParse(r);
  if (!res.success) throw new Error(`Zod refuse ${String(r.id)} : ${JSON.stringify(res.error).slice(0, 300)}`);
  const d = res.data as Json;
  const sourceId = typeof d.sourceId === 'object' && d.sourceId !== null ? (d.sourceId as Json).id : d.sourceId;
  return Object.fromEntries(CHAMPS_VUE_RECO.filter((c) => d[c] !== undefined).map((c) => [c, c === 'sourceId' ? sourceId : d[c]]));
}

const CONTENU = fileURLToPath(new URL('../fixtures/corpus-exemple', import.meta.url));
const corpus = retoucher(lireCorpus(CONTENU));
const res = normaliser(corpus);

/** Un gel (le créateur d'une carte diffère de sa fiche : C3 en attente) et un `null` (R-V2) sur une autre fiche. */
function retoucher(c: ReturnType<typeof lireCorpus>): ReturnType<typeof lireCorpus> {
  (c.recos.find((e) => e.donnees?.id === 'vdp-0003')!.donnees as Json).creator = 'Autre Plume';
  (c.items.find((e) => e.donnees?.id === 'film-marees')!.donnees as Json).externalIds = null;
  return c;
}

const recos = new Map(corpus.recos.filter((e) => e.donnees).map((e) => [String(e.donnees?.id), e.donnees as Json]));
const oeuvresLues = new Map(corpus.items.filter((e) => e.donnees).map((e) => [String(e.donnees?.id), e.donnees as Json]));
const isbnDe = (x: Json | undefined): string[] => {
  const ids = (x?.externalIds ?? {}) as Json;
  return ensembleIsbn(ids.isbn, ids.isbns);
};

describe('aller-retour sur le corpus d’exemple', () => {
  it('ne laisse aucun champ différent sans écart pour l’expliquer', () => {
    expect(res.inexpliques).toEqual([]);
  });

  it('émule le schéma Zod des recos sans écart, reco par reco (règle C)', () => {
    const differentes: string[] = [];
    let comparees = 0;
    for (const [id, r] of recos) {
      if (!schemaRecos.safeParse(r).success) continue;
      comparees += 1;
      if (champsDifferents(formeReco(r), sortieZod(r)).length > 0) differentes.push(id);
    }
    expect(differentes).toEqual([]);
    expect(comparees).toBe(19);
  });

  it('R4 B (27/11) : `releaseDate`, hors de la vue (`champsDifferents` ne le compare pas), est gardé par Zod et par son émulation, et la vue le rend', () => {
    const [id, r] = [...recos].find(([i, x]) => res.modele.citations.has(i) && schemaRecos.safeParse(x).success)!;
    const datee = { ...r, releaseDate: '2026-12-07' };
    expect((schemaRecos.safeParse(datee).data as Json).releaseDate).toBe('2026-12-07');
    expect(formeReco(datee).releaseDate).toBe('2026-12-07');
    expect(CHAMPS_VUE_RECO).not.toContain('releaseDate');
    const c = res.modele.citations.get(id)!;
    const o = { ...res.modele.oeuvres.get(c.itemId)!, releaseDate: '2026-12-07' };
    expect(formeReco(vueReco(c, o)).releaseDate).toBe('2026-12-07');
  });

  it('PR-SIGNALEMENTS, SIG-D1 : la vue rend le signalement de l’œuvre, et l’émulation le garde, hors des champs comparés', () => {
    const creatorFlag = { situation: 'Situation inventée.', source: 'https://exemple.fr/s', severity: 'accusation' as const };
    const [id, c] = [...res.modele.citations][0];
    const o = res.modele.oeuvres.get(c.itemId)!;
    expect(vueReco(c, { ...o, creatorFlag }).creatorFlag).toEqual(creatorFlag);
    expect(formeReco({ ...recos.get(id)!, creatorFlag }).creatorFlag).toEqual(creatorFlag);
    expect(vueReco(c, o)).not.toHaveProperty('creatorFlag');
    expect(CHAMPS_VUE_RECO).not.toContain('creatorFlag');
  });

  it('rend, pour chaque reco validée sans écart, la reco d’origine telle que Zod la donne', () => {
    let sansEcart = 0;
    const differentes: string[] = [];
    const representationSeule: string[] = [];
    for (const [id, c] of res.modele.citations) {
      const r = recos.get(id);
      if (r === undefined || r.status !== 'validated' || c.status !== 'validated') continue;
      if (res.modele.gels.has(id) || res.ecarts.some((e) => e.cartesChangees.includes(id))) continue;
      sansEcart += 1;
      const vue = sortieZod(vueReco(c, res.modele.oeuvres.get(c.itemId)!));
      const origine = sortieZod(r);
      if (champsDifferents(vue, origine).length > 0) differentes.push(id);
      // Égales octet pour octet, ou seulement aux C1 de représentation près
      // (`externalIds: {}` lu comme absent, R-V4) : compté pour le rapport.
      else if (stable(vue) !== stable(origine)) representationSeule.push(id);
    }
    expect(differentes).toEqual([]);
    expect(representationSeule).toEqual([]);
    expect(sansEcart).toBe(15);
  });

  it('rend toute reco validée, gels compris, sauf les cartes qu’un écart appliqué change', () => {
    const changees = new Set(res.ecarts.flatMap((e) => e.cartesChangees));
    const differentes: string[] = [];
    for (const [id, gel] of res.modele.gels) {
      if (changees.has(id)) continue;
      const c = res.modele.citations.get(id)!;
      const vue = vueReco(c, res.modele.oeuvres.get(c.itemId)!, gel);
      if (champsDifferents(sortieZod(vue), sortieZod(recos.get(id)!)).length > 0) differentes.push(id);
    }
    expect(differentes).toEqual([]);
    expect([...res.modele.gels]).toEqual([['vdp-0003', { creator: 'Autre Plume' }]]);
  });

  /** Chaque carte comparée : sa vue, gels compris, passe le vrai schéma, et ne diffère que par les écarts appliqués qui la listent. */
  function cartesValides(r: ReturnType<typeof normaliser>): { comparees: number; horsEcart: string[] } {
    const parCarte = new Map<string, Set<string>>();
    for (const e of r.ecarts) {
      for (const id of e.cartesChangees) parCarte.set(id, (parCarte.get(id) ?? new Set()).add(e.champ === 'types.ordre' ? 'types' : e.champ));
    }
    let comparees = 0;
    const horsEcart: string[] = [];
    for (const [id, c] of r.modele.citations) {
      const origine = recos.get(id);
      if (origine?.status !== 'validated' || c.status !== 'validated') continue;
      comparees += 1;
      const vue = sortieZod(vueReco(c, r.modele.oeuvres.get(c.itemId)!, r.modele.gels.get(id)));
      // ISBN-MULTI A (14/12/2026) : une carte sans ISBN, ou qui partage le sien avec sa fiche, reçoit celui de la fiche
      // sans écart (première carte du corpus dans ce cas : ubm-3396, 31/12/2026). La fiche se lit ici dans le corpus.
      const accordee = accordIsbn(isbnDe(origine), isbnDe(oeuvresLues.get(c.itemId))) === 'aucun';
      for (const champ of champsDifferents(vue, sortieZod(origine))) {
        if (champ === 'externalIds.isbn' && accordee) continue;
        if (!parCarte.get(id)?.has(champ)) horsEcart.push(`${id} ${champ}`);
      }
    }
    return { comparees, horsEcart };
  }

  it('passe par Zod les cartes changées aussi : chacune est valide, et ne change que par un écart appliqué', () => {
    const { comparees, horsEcart } = cartesValides(res);
    expect(horsEcart).toEqual([]);
    expect(comparees).toBe(res.comptes.recosValidees);
  });

  it('en simulation aussi, toute carte reste valide pour le schéma des recos', () => {
    expect(cartesValides(normaliser(corpus, { mode: 'simulation' })).horsEcart).toEqual([]);
  });

  it('ne publie aucun null dans le modèle (R-V1)', () => {
    const avecNull = [...res.modele.oeuvres.values(), ...res.modele.citations.values()].flatMap((x) => cheminsNull(x));
    expect(avecNull).toEqual([]);
  });

  it('compte l’aller-retour : un écart appliqué (les liens d’un album) et le gel du test', () => {
    expect(res.comptes).toMatchObject({ recosValidees: 17, sansEcart: 15, changees: 1, gelees: 1 });
    expect(res.ecarts.map((e) => [e.cle, e.classe, e.appliquee])).toEqual([['album-brisants|links', 'C1', true], ['livre-herbier|creator', 'C3', false]]);
    expect(res.corrections['R-V2']).toBe(1);
  });
});
