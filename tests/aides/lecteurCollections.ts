/**
 * Des collections simulées pour les tests de pages, à la place d'`astro:content` (PR sans données, tranche 8,
 * 31/12/2026), rangées comme une publication les range : les recos portent leur vue (`vuePages.ts`), les fiches
 * l'année de l'œuvre du modèle, les mentions l'étoile « leur œuvre » de leur reco, et les épisodes suivent
 * `comparerEpisodes`.
 */
import { createHash } from 'node:crypto';
import type { CatalogReader, ContexteDeLecture } from '../../src/lib/catalog/reader';
import type { Entree, NomCollection } from '../../src/lib/catalog/schemas.ts';
import { comparerEpisodes } from '../../src/lib/catalog/ordreEpisodes';
import { appliquerVue, calculerVuePages, corpusDesEntrees, decisionsDuLot5, VARIABLE_ARBITRAGES } from '../../src/lib/catalog/vuePages';
import type { CollectionsLues, VuePages } from '../../src/lib/catalog/vuePages';

const NOMS_DE_LA_VUE = ['episodes', 'recos', 'items', 'mentions'] as const;

function empreinte(c: CollectionsLues): string {
  return NOMS_DE_LA_VUE.map((nom) => `${nom}:${c[nom].map((e) => `${e.id}@${(e as { digest?: string }).digest ?? JSON.stringify(e.data)}`).join('|')}`).join('\n');
}

function cleDeLaVue(c: CollectionsLues): { cle: string; decisions: ReturnType<typeof decisionsDuLot5>; variable: string } {
  const decisions = decisionsDuLot5(process.env);
  const variable = process.env[VARIABLE_ARBITRAGES] ?? '';
  return { cle: [process.cwd(), variable, JSON.stringify([...decisions]), empreinte(c)].join('\n'), decisions, variable };
}

const parEpisode = comparerEpisodes((e: Entree<'episodes'>) => ({ saison: e.data.season, numero: e.data.number, guid: e.data.guid }));

/** Le lecteur des collections que rend `getCollection`, le plus souvent un `vi.fn()` du test. */
export function lecteurCollections(getCollection: (nom: NomCollection) => unknown): CatalogReader {
  let derniere: { cle: string; vue?: VuePages; refus?: unknown } | undefined;
  const lire = async <C extends NomCollection>(nom: C): Promise<Entree<C>[]> => (await getCollection(nom)) as Entree<C>[];

  async function collectionsDeLaVue(): Promise<CollectionsLues> {
    const [episodes, recos, items, mentions] = await Promise.all(NOMS_DE_LA_VUE.map((nom) => lire(nom)));
    return { episodes, recos, items, mentions } as unknown as CollectionsLues;
  }

  async function vuePages(): Promise<{ vue: VuePages; recos: Entree<'recos'>[] }> {
    const c = await collectionsDeLaVue();
    const { recos } = c;
    const { cle, decisions, variable } = cleDeLaVue(c);
    if (derniere?.cle !== cle) {
      try {
        derniere = { cle, vue: calculerVuePages(corpusDesEntrees(c, process.cwd()), decisions, variable !== '') };
      } catch (refus) {
        derniere = { cle, refus };
      }
    }
    if (derniere.vue === undefined) throw derniere.refus;
    return { vue: derniere.vue, recos: recos as Entree<'recos'>[] };
  }

  async function itemsDeLaVue(): Promise<Entree<'items'>[]> {
    const { vue } = await vuePages();
    const items = await lire('items');
    return items.map((e) => {
      const o = vue.oeuvres.get(e.data.id);
      if (o === undefined || o.year === e.data.year) return e;
      const { year: _ancienne, ...reste } = e.data;
      return { ...e, data: o.year === undefined ? reste : { ...reste, year: o.year } };
    }) as Entree<'items'>[];
  }

  async function mentionsDeLaVue(): Promise<Entree<'mentions'>[]> {
    const { vue } = await vuePages();
    const mentions = await lire('mentions');
    return mentions.map((e) => (vue.recos.get(e.data.id)?.guestWork === true && e.data.guestWork !== true ? { ...e, data: { ...e.data, guestWork: true } } : e));
  }

  return {
    collection: async (nom) => {
      if (nom === 'episodes') return [...(await lire('episodes'))].sort(parEpisode) as Entree<typeof nom>[];
      if (nom === 'items') return itemsDeLaVue() as Promise<Entree<typeof nom>[]>;
      if (nom === 'mentions') return mentionsDeLaVue() as Promise<Entree<typeof nom>[]>;
      if (nom !== 'recos') return lire(nom);
      const { vue, recos } = await vuePages();
      return recos.map((e) => {
        const v = vue.recos.get(e.data.id);
        return v === undefined ? e : { ...e, data: appliquerVue(e.data, v) };
      }) as Entree<typeof nom>[];
    },
    oeuvres: async () => (await vuePages()).vue.oeuvres,
    version: async () => {
      const [c, sources] = await Promise.all([collectionsDeLaVue(), lire('sources')]);
      const lues = sources.map((e) => `${e.id}@${(e as { digest?: string }).digest ?? JSON.stringify(e.data)}`).join('|');
      return createHash('sha256').update(`${cleDeLaVue(c).cle}\nsources:${lues}`).digest('hex');
    },
    // L'instant de la publication simulée : un test le pose par `vi.stubEnv` ; sans lui, l'horloge.
    instantFixe: () => process.env.TEST_INSTANT_PUBLICATION || null,
  };
}

/**
 * Le module `reader.ts` d'un test de page : une requête qui porte un instantané (`locals.catalogue`, reconnu à
 * ses `lignes`) le lit par le vrai lecteur, les autres lisent les collections de `getCollection`. Un test des
 * listes pose un `catalogue` réduit à sa source, qui n'est pas un instantané.
 */
export function simulerLecteur(original: unknown, getCollection: (nom: NomCollection) => unknown) {
  const vrai = original as typeof import('../../src/lib/catalog/reader');
  const collections = lecteurCollections(getCollection);
  return {
    ...vrai,
    lecteur: (contexte?: ContexteDeLecture): CatalogReader =>
      ((contexte?.locals as { catalogue?: { lignes?: unknown } } | undefined)?.catalogue?.lignes === undefined ? collections : vrai.lecteur(contexte)),
  };
}
