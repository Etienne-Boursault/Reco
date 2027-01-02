/**
 * Une copie du corpus réel sans les gels de PR03-Q1 qui y restent (PR03-D30,
 * PR03-D41), 8 au plus : les 4 créateurs suspects retirés des fiches (levés à
 * la source depuis a2899360, voir plus bas), et l'ordre des types de la
 * fiche remis sur les 4 cartes (la règle C1 de l'option A). Partagée par les
 * tests de l'outil (`catalogueReel.test.ts`) et PLAF-2
 * (`tests/donnees-reelles/plafond.test.ts`) : une seule copie de la règle
 * (F2, PR-04a, 16/11).
 *
 * Depuis le corpus de la V1 à a2899360 (PR Reco #212, 26/11/2026), les 4
 * créateurs sont retirés à la source : sur ce corpus, `sansGels` ne trouve plus
 * de créateur à retirer, et ne lève en fait que les 4 ordres de types.
 * `remettreCreateur` refait un gel de créateur dans une copie, pour qu'un test
 * vérifie que le refus joue encore.
 */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = 'un-bon-moment';
/** Les 4 mentions dont la fiche porte un créateur suspect. */
export const GELS_CREATEUR = ['ubm-0294', 'ubm-2528', 'ubm-2592', 'ubm-2692'] as const;
/** Les 4 mentions dont la carte n'a pas l'ordre des types de sa fiche. */
export const GELS_TYPES = ['ubm-0332', 'ubm-0565', 'ubm-1047', 'ubm-2110'] as const;

const lire = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
const ficheDe = (contenu: string, id: string) => join(contenu, 'items', SOURCE, `${lire(join(contenu, 'mentions', SOURCE, `${id}.json`)).itemId as string}.json`);
const carteDe = (contenu: string, id: string) => join(contenu, 'recos', SOURCE, `${id.slice(4)}.json`);

/** Copie `contenu` dans `dossier/content`, gels levés, et rend le chemin de la copie. */
export function sansGels(contenu: string, dossier: string): string {
  const copie = join(dossier, 'content');
  cpSync(contenu, copie, { recursive: true });
  const ecrire = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v));
  for (const id of [...GELS_CREATEUR, ...GELS_TYPES]) {
    const fiche = ficheDe(copie, id);
    const item = lire(fiche);
    if ((GELS_CREATEUR as readonly string[]).includes(id)) {
      delete item.creator;
      ecrire(fiche, item);
    } else {
      const carte = carteDe(copie, id);
      ecrire(carte, { ...lire(carte), types: item.types });
    }
  }
  return copie;
}

/** Copie `contenu` dans `dossier/content` avec `creator` remis sur la fiche de la mention `id` (un gel de créateur), et rend le chemin de la copie. */
export function remettreCreateur(contenu: string, dossier: string, id: string, creator: string): string {
  const copie = join(dossier, 'content');
  cpSync(contenu, copie, { recursive: true });
  const fiche = ficheDe(copie, id);
  writeFileSync(fiche, JSON.stringify({ ...lire(fiche), creator }));
  return copie;
}
