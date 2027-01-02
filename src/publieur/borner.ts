/**
 * T-VALEUR (plan PR-07b-R § 3.2 ; PR07bR-D14, 23/11, constats S-1 et L-1) : une modification montre toujours son écart, sinon
 * pas de bouton, dans la limite des 200 entités par table et par opération (D39). Tête et fin à 500 caractères rendaient invisible un mot changé au milieu d'un texte.
 *
 * - La forme d'une valeur est son texte, ou `canonique(x)` si elle n'est pas textuelle ; absente, la chaîne vide. L'écart est
 *   ce qui reste de chaque côté, une fois retirés le début et la fin communs aux deux formes.
 * - V1 : deux formes d'au plus `ENTIER_MAX` caractères, valeurs entières, type gardé. V2 : au-delà, l'écart entier (au plus
 *   `ECART_MAX` de chaque côté) et `CONTEXTE` caractères autour. V3 : écart plus grand, son début et une `phrase`, que la vue
 *   met dans `incomplet` et qui retire le bouton. V4 et V5 : un ajout ou un retrait, entier jusqu'à `ENTIER_MAX`, puis tête et
 *   fin de `TETE_FIN`, avec le bouton (D14).
 * - Écart au plan, 23/11 : un texte devenu valeur non textuelle (ou l'inverse) de même forme n'a aucun écart à montrer, et
 *   compte en V3 : la table ne prévoyait pas ce cas.
 * - Une coupe ne tombe jamais dans une paire de substituts (`rangSur`) : un demi-caractère ne s'encode pas en UTF-8 (T2-3 de 07b-8).
 */
import { canonique } from '../lib/catalog/canonique.ts';

const ENTIER_MAX = 3000;
const ECART_MAX = 1000;
const CONTEXTE = 100;
const TETE_FIN = 500;

/** `avant` et `apres` : les caractères coupés à gauche et à droite de l'extrait ; `milieu` : ceux coupés entre tête et fin. */
type Coupe = { avant: [number, number]; apres: [number, number] } | { milieu: number };
export interface ChampVue { champ: string; avant?: unknown; apres?: unknown; coupe?: Coupe }

const forme = (x: unknown): string => (typeof x === 'string' ? x : x === undefined ? '' : canonique(x));
const marque = (n: number): string => ` … ${n} caractères coupés … `;

/** `i`, ou le rang d'avant s'il tombe entre les deux moitiés d'une paire de substituts. */
export function rangSur(s: string, i: number): number {
  const haut = s.charCodeAt(i - 1);
  const bas = s.charCodeAt(i);
  return haut >= 0xd800 && haut <= 0xdbff && bas >= 0xdc00 && bas <= 0xdfff ? i - 1 : i;
}

/** Les longueurs du début et de la fin communs aux deux formes, sans chevauchement et sans couper une paire. */
function communs(a: string, b: string): { debut: number; fin: number } {
  const court = Math.min(a.length, b.length);
  let debut = 0;
  while (debut < court && a[debut] === b[debut]) debut++;
  debut = Math.min(rangSur(a, debut), rangSur(b, debut));
  let fin = 0;
  while (fin < court - debut && a[a.length - 1 - fin] === b[b.length - 1 - fin]) fin++;
  if (fin > 0 && (rangSur(a, a.length - fin) !== a.length - fin || rangSur(b, b.length - fin) !== b.length - fin)) fin--;
  return { debut, fin };
}

/** L'extrait de `f` : `CONTEXTE`, puis l'écart (son début s'il dépasse `ECART_MAX`), puis `CONTEXTE`, et ce qui en est coupé. */
function extrait(f: string, debut: number, fin: number): { texte: string; coupe: [number, number] } {
  const g = rangSur(f, Math.max(0, debut - CONTEXTE));
  const d = rangSur(f, Math.min(f.length, Math.min(f.length - fin, debut + ECART_MAX) + CONTEXTE));
  return { texte: `${g > 0 ? marque(g) : ''}${f.slice(g, d)}${d < f.length ? marque(f.length - d) : ''}`, coupe: [g, f.length - d] };
}

/** V1 à V3 : un champ modifié, et la phrase qui retire le bouton si son écart ne peut pas se montrer. */
export function montrerModification(champ: string, a: unknown, b: unknown): { champ: ChampVue; phrase?: string } {
  const [fa, fb] = [forme(a), forme(b)];
  if (fa.length <= ENTIER_MAX && fb.length <= ENTIER_MAX) return { champ: { champ, avant: a, apres: b } };
  const { debut, fin } = communs(fa, fb);
  const [ea, eb] = [extrait(fa, debut, fin), extrait(fb, debut, fin)];
  const vu: ChampVue = { champ, ...(a === undefined ? {} : { avant: ea.texte }), ...(b === undefined ? {} : { apres: eb.texte }), coupe: { avant: ea.coupe, apres: eb.coupe } };
  if (a !== undefined && b !== undefined && (typeof a === 'string') !== (typeof b === 'string')) {
    return { champ: vu, phrase: `champ ${champ} : sa valeur change de nature (texte ou non), ce que l’extrait ne montre pas` };
  }
  const ecart = Math.max(fa.length, fb.length) - debut - fin;
  return ecart <= ECART_MAX ? { champ: vu } : { champ: vu, phrase: `champ ${champ} : un écart de ${ecart} caractères, trop long pour se montrer en entier` };
}

/** V4 et V5 : un champ d'un ajout (`apres`) ou d'un retrait (`avant`). */
export function montrerSeul(champ: string, cote: 'avant' | 'apres', x: unknown): ChampVue {
  const f = forme(x);
  if (f.length <= ENTIER_MAX) return { champ, [cote]: x };
  const tete = rangSur(f, TETE_FIN);
  const debutFin = rangSur(f, f.length - TETE_FIN);
  return { champ, [cote]: `${f.slice(0, tete)}${marque(debutFin - tete)}${f.slice(debutFin)}`, coupe: { milieu: debutFin - tete } };
}
