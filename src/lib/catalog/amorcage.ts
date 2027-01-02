/**
 * Le plan de l'amorçage de la V2 (PR-IMPORT, partie A) : ce que deviennent les
 * fiches d'œuvre d'un commit de la V1, calculé en mémoire, sans rien écrire.
 *
 * PRIMP-D2 (24/11/2026) : la V1 à l'octet, plus `links` sur chaque fiche citée,
 * pris du modèle que lisent les pages (`normaliserCommeLesPages`, avec les
 * décisions du lot 5). Une fiche dont les liens ne changeraient pas n'est pas
 * réécrite. Un refus de la vue (une œuvre en attente du lot 5, par exemple) ou
 * une fiche illisible arrête (IMP-C1) : le plan ne propose alors rien à écrire.
 * L'écriture (`ecrireEtRelire`) et les contrôles sont ceux de `scripts/amorcer*.ts`.
 *
 * A6b (24/11/2026) : la normalisation est reçue, calculée une fois par la commande pour le plan et
 * pour `etatDesLiens` (A4 bis) ; les liens d'une œuvre qui ont un état (PRIMP-D6) sont pris de `etats`.
 *
 * A-3 (PR-MENAGE-IMPORT, 25/11/2026) : remplacer `links` peut perdre une adresse de la V1 (décision du
 * lot 5, lien que le modèle écarte) ; l'œuvre est nommée dans `liensPerdus`, hors de `comptes`, que porte
 * `AMORCAGE.json`. Les adresses se comparent par `cleSure` (F11), et une forme réécrite (R-L5) n'est pas perdue.
 */
import type { Corpus, Json } from './invariants.ts';
import { contexteDeLOeuvre, type EtatDesLiens } from './etatDesLiens.ts';
import { cleSure } from './liensCommuns.ts';
import { stable } from './modele.ts';
import type { ResultatNormalisation } from './normaliser.ts';
import { refusDeLaVue } from './vuePages.ts';

export interface PlanAmorcage {
  /** Chemin de la fiche (relatif au contenu) → ses données d'après ; vide dès qu'un refus est rendu. */
  apres: Map<string, Json>;
  comptes: { fiches: number; fichesChangees: number; recos: number; mentions: number; episodes: number; sources: number; redirections: number };
  /** Ce qui interdit l'amorçage : les refus de la vue, puis les fiches illisibles. */
  refus: string[];
  /** Les œuvres dont une adresse de la V1 n'est plus dans `links`, une fois chacune (A-3). */
  liensPerdus: string[];
}

export function planAmorcage(corpus: Corpus, n: ResultatNormalisation, variablePosee: boolean, etats: EtatDesLiens['liens']): PlanAmorcage {
  const refus = refusDeLaVue(n, variablePosee);
  const apres = new Map<string, Json>();
  const liensPerdus: string[] = [];
  const formesParOeuvre = Map.groupBy(n.formesReecrites, (f) => f.oeuvre);
  for (const { chemin, donnees } of corpus.items) {
    if (donnees === undefined || typeof donnees.id !== 'string') {
      refus.push(`fiche illisible ou sans identifiant : ${chemin}`);
      continue;
    }
    const links = etats.get(donnees.id) ?? n.modele.oeuvres.get(donnees.id)?.links;
    if (stable(links ?? null) === stable(donnees.links ?? null)) continue;
    const cle = (url: unknown) => cleSure(url, contexteDeLOeuvre(n, donnees.id as string));
    // T1-F3, T2-F1, T2-F2 (25/11/2026) : un lien se désigne par sa clé et sa région (comme `etatDesLiens`), une région non textuelle comptant pour absente (comme le modèle), des deux côtés et pour les formes réécrites (R-L5).
    const designe = (url: unknown, region: unknown) => `${cle(url)}\0${typeof region === 'string' ? region : ''}`;
    const gardees = new Set((links ?? []).map((l) => designe(l.url, l.region)));
    const reecrites = new Set((formesParOeuvre.get(donnees.id) ?? []).map((f) => designe(f.avant, f.region)));
    const v1 = Array.isArray(donnees.links) ? donnees.links : [];
    if (v1.some((l) => { const x = (l ?? {}) as { url?: unknown; region?: unknown }; const d = designe(x.url, x.region); return cle(x.url) !== undefined && !reecrites.has(d) && !gardees.has(d); })) liensPerdus.push(donnees.id);
    const d: Json = { ...donnees, links };
    if (links === undefined) delete d.links;
    apres.set(chemin, d);
  }
  if (refus.length > 0) apres.clear();
  return {
    apres,
    comptes: {
      fiches: corpus.items.length, fichesChangees: apres.size, recos: corpus.recos.length, mentions: corpus.mentions.length,
      episodes: corpus.episodes.length, sources: corpus.sources.length, redirections: Object.keys(corpus.redirections).length,
    },
    refus,
    liensPerdus,
  };
}
