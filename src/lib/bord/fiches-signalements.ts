/**
 * Le titre et la page de la reco que vise un signalement, pour l'onglet À faire (décision du 2026-12-02).
 *
 * Les fiches se lisent dans la collection `recos` d'Astro, jamais fichier par fichier : l'id d'une reco est
 * celui que porte son JSON (`data.id`), pas le nom de son fichier (`3401.json` porte `ubm-3401`, F30). La page
 * est la fiche de l'œuvre quand une mention visible la rattache à la reco (comme `RecoCard`, voir
 * `utils/oeuvreDesRecos.ts`), sinon la page de l'épisode ; jamais le formulaire de signalement.
 *
 * F22 : une collection qui ne se lit pas se dit « illisible » (et se journalise), une reco absente de la
 * collection se dit « absente » : l'une n'est pas l'autre. Astro lit les fiches une fois, à la construction :
 * une fiche au JSON invalide fait échouer la construction, elle n'arrive pas ici « introuvable ».
 */
import { getCollection } from 'astro:content';
import { lienOeuvre, oeuvreParReco } from '../../utils/oeuvreDesRecos';

export type Fiche = {
  titre: string | null;
  page: string | null;
  /** Pourquoi le titre manque : `absente` (aucune reco de cet id) ou `illisible` (la collection ne s'est pas lue). */
  manque: 'absente' | 'illisible' | null;
};

export type FicheDe = (source: string, recoId: string) => Fiche;

export async function lireLesFiches(): Promise<FicheDe> {
  try {
    const [recos, mentions]: any[][] = await Promise.all([getCollection('recos'), getCollection('mentions')]);
    const parId = new Map(recos.map((r) => [`${r.data.sourceId.id}/${r.data.id}`, r.data]));
    const oeuvres = new Map<string, ReadonlyMap<string, string>>();
    return (source, recoId) => {
      const reco = parId.get(`${source}/${recoId}`);
      if (!reco) return { titre: null, page: null, manque: 'absente' };
      if (!oeuvres.has(source)) oeuvres.set(source, oeuvreParReco(mentions.filter((m) => m.data.sourceRef.sourceId === source).map((m) => m.data)));
      return {
        titre: reco.title,
        page: lienOeuvre(oeuvres.get(source), source, recoId) ?? `/${source}/episode/${reco.episodeGuid}`,
        manque: null,
      };
    };
  } catch (e) {
    console.error('[bord] fiches des recos illisibles :', e);
    return () => ({ titre: null, page: null, manque: 'illisible' });
  }
}
