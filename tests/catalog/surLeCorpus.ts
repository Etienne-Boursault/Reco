/**
 * Deux propriétés d'un corpus, jugées sur le corpus d'exemple par la suite et sur
 * les vraies données par `tests/donnees-reelles/liens.test.ts` (PR sans données,
 * tranche 6b) : une seule écriture de chaque règle (F2).
 */
import { adressesDuCorpus } from '../../src/lib/catalog/fideliteLiens.ts';
import type { Corpus } from '../../src/lib/catalog/invariants.ts';
import { cleSure } from '../../src/lib/catalog/liensCommuns.ts';
import { stable } from '../../src/lib/catalog/modele.ts';
import type { normaliser } from '../../src/lib/catalog/normaliser.ts';

/**
 * C6 (ménage de 2c-1, 15/11) : ce qu'aucune adresse du corpus ne doit être. Une adresse illisible a une clé sûre
 * qui ne vaut qu'elle-même (`\u0000…`) et passait la couverture sans être signalée ; une entrée de `links` dont
 * `url` n'est pas un texte fait lever `liens_meme_oeuvre` sans `RECO_LIENS_REGLES` (E5, issue).
 */
export function adressesFautives(corpus: Corpus): string[] {
  const illisibles = [...adressesDuCorpus(corpus).keys()].filter((url) => cleSure(url)?.startsWith('\u0000'));
  const nonTextes: string[] = [];
  const parcourir = (v: unknown, chemin: string): void => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => parcourir(x, `${chemin}[${i}]`));
      return;
    }
    if (v === null || typeof v !== 'object') return;
    for (const [cle, x] of Object.entries(v)) {
      if (cle === 'links' && Array.isArray(x)) {
        x.forEach((l: unknown, i) => {
          if (l !== null && typeof l === 'object' && 'url' in l && typeof l.url !== 'string') nonTextes.push(`${chemin}.links[${i}]`);
        });
      }
      parcourir(x, `${chemin}.${cle}`);
    }
  };
  for (const collection of [corpus.sources, corpus.episodes, corpus.recos, corpus.items, corpus.mentions]) {
    for (const e of collection) parcourir(e.donnees, e.chemin);
  }
  return [...illisibles, ...nonTextes];
}

/** D27 : les œuvres dont la fiche du modèle n'est pas la liste réunie, alors que rien n'attend. */
export function d27Fausses(r: ReturnType<typeof normaliser>): string[] {
  const fausses: string[] = [];
  for (const [id, f] of r.fusionsDesOeuvres) {
    const liens = r.modele.oeuvres.get(id)?.links ?? [];
    const ecart = r.ecarts.find((x) => x.cle === `${id}|links`);
    if (f.enAttente ? ecart?.appliquee !== false : stable(liens) !== stable(f.fusion.liens)) fausses.push(id);
  }
  return fausses;
}
