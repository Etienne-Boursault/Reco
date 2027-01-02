/**
 * Les observations de venus, `publication/observations.jsonl` (plan PR-07v § 4.4.2 et § 19.0 ;
 * `03` § 10, « le témoin » ; PR07v-D16) : une ligne par `etat` qui répond à la vérification, avec
 * l'origine du site et la classe de la ligne de décision ; et l'observation récente, qui seule
 * permet une remise (priorité 5 contre 5 bis).
 *
 * Choix qui peuvent surprendre (PR-07v-4a, 19/11) :
 * - PR07v-D16 (écart E3 de `03` § 10) : récente veut dire la dernière `conforme` **de la même
 *   origine**, de 30 minutes au plus, sans `avance` de cette origine après elle ; une `anomalie` ne
 *   l'efface pas (sinon une première remise ratée interdirait la seconde) ;
 * - F11 : l'origine se compare normalisée (`new URL(…).origin`), jamais par le texte de l'adresse :
 *   le jour J, les observations de l'essai, d'une autre origine, ne comptent pas ;
 * - PR07v-D126 : une `conforme` datée dans l'avenir (l'horloge de venus revenue en arrière) n'est
 *   pas récente : un écart négatif n'est pas « 30 minutes au plus », et le doute empêche la remise ;
 * - la ligne passe son schéma avant l'ajout, comme les registres (F17) ; le fichier se lit en entier
 *   à chaque vérification (une ligne toutes les 10 minutes : F12, mesuré au plan § 19).
 *
 * Revue 1 de 07v-4a (19/11, R-4, PR07v-D134) : `lireAvantAjout` juge aussi la dernière ligne, avant la
 * reprise : une ligne coupée arrête la vérification avant qu'elle écrive quoi que ce soit, et le
 * message dit le remède (la retirer, elle seule).
 */
import { z } from 'astro/zod';
import { SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import type { Classe } from './decision.ts';
import { ajouterLigne, chemins, exigerFinie, lireLignes } from './dossier.ts';
import type { EtatLu } from './reponses.ts';

const HEX = z.string().regex(/^[0-9a-f]{64}$/);
export const SCHEMA_OBSERVATION = z.strictObject({
  le: SCHEMA_APPROBATION.shape.le, origine: z.string().min(1), numero: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  empreinteEnregistree: HEX.nullable(), empreinteRecalculee: HEX.nullable(), classe: z.enum(['conforme', 'avance', 'anomalie', 'base-en-erreur']),
});
export type Observation = z.infer<typeof SCHEMA_OBSERVATION>;
const TRENTE_MINUTES = 30 * 60_000;
const fichier = (d: string): string => chemins(d).observations;

/** L'origine normalisée d'une adresse : schéma, hôte en minuscules, port sans sa valeur par défaut (F11). */
export const origineDe = (url: string): string => new URL(url).origin;

export const lireObservations = (d: string): Observation[] => lireLignes(fichier(d), SCHEMA_OBSERVATION);

/**
 * Le remède d'une dernière ligne coupée (T2-3, PR07v-D143) : la perte d'une `avance` rendrait récente une
 * `conforme` d'avant elle, et permettrait une remise ; le JSON canonique commence par sa classe.
 */
const REMEDE = 'retirer cette ligne pas finie, elle seule ; si sa classe ne se lit pas ou vaut « avance » ({"classe":"avance"…), poser aussi un fichier BLOQUE-REMISE-INCERTAINE : sa perte rendrait récente une observation conforme d’avant elle (T2-3)';

/** Les observations, et la dernière ligne finie : ce qu'il faut pour en ajouter une, jugé avant la reprise (F17, D134). */
export function lireAvantAjout(d: string): Observation[] {
  const obs = lireObservations(d);
  exigerFinie(fichier(d), REMEDE);
  return obs;
}

/** Ajoute l'observation d'un `etat` lu, de la classe de sa ligne de décision. */
export function observer(d: string, o: { le: number; url: string; lu: EtatLu; classe: Classe }): void {
  const b = o.lu.base;
  const lue = b.statut === 'lue' ? b : undefined;
  ajouterLigne(fichier(d), SCHEMA_OBSERVATION.parse({
    le: new Date(o.le).toISOString(), origine: origineDe(o.url), numero: lue?.numero ?? null,
    empreinteEnregistree: lue?.empreinteEnregistree ?? null, empreinteRecalculee: lue?.empreinteRecalculee ?? null, classe: o.classe,
  }), { remede: REMEDE });
}

/** Une observation récente du site d'adresse `url` à l'heure `maintenant` (§ 4.4.2). */
export function observationRecente(obs: readonly Observation[], maintenant: number, url: string): boolean {
  const siennes = obs.filter((o) => o.origine === origineDe(url));
  const i = siennes.findLastIndex((o) => o.classe === 'conforme');
  if (i < 0 || siennes.slice(i + 1).some((o) => o.classe === 'avance')) return false;
  const age = maintenant - Date.parse(siennes[i].le);
  return age >= 0 && age <= TRENTE_MINUTES;
}
