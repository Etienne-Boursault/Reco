/**
 * Les plafonds d'un envoi et la règle des quatre fois (PLAF, QUATRE-FOIS,
 * `03` § 3.4, DV-07 A ; PR03-D12). Une seule version pour l'outil qui produit
 * la mesure et pour le site qui la lit (PR-07) ; le détail est dans
 * `annexes/constructeur.md` § 5.
 *
 * Choix qui peuvent surprendre (PR-03a, 15/11) :
 * - `RECO_PUBLICATION_MESURE` s'écrit `<octets compressés>,<octets
 *   décompressés>`, deux entiers positifs sans signe ni zéro de tête, au plus
 *   2⁵³ − 1. Une valeur mal formée vaut absente, et `lireMesure` rend son motif
 *   pour qu'il soit journalisé (F4) : le site applique alors les plafonds seuls
 *   (une faute de frappe dans le Manager ne doit pas couper les publications).
 *   En ligne de commande, l'outil en fait une erreur d'usage (PR03-D13, 03c) ;
 * - sans mesure, `doitRefaireLaMesure` est faux : il n'y a rien à refaire, la
 *   mesure manque : le site le dit au journal à la création de ses routes
 *   (PR-07-3), et l'alerte est à PR-07v ;
 * - `compresser` fixe l'octet « système » de l'en-tête gzip à 0xff
 *   (« inconnu », RFC 1952) : zlib y écrit 0x0a sous Windows et 0x03 sous
 *   Linux (M6). Le corps compressé dépend de la version de zlib : on ne
 *   compare jamais des octets compressés d'une machine à l'autre.
 */
import { Buffer } from 'node:buffer';
import { gzipSync } from 'node:zlib';

const KIO = 1024;
const MIO = 1024 * KIO;

/** En-tête d'enveloppe, contrôlé avant `JSON.parse` [P]. */
export const EN_TETE_MAX = 4 * KIO;
/** Un envoi compressé [D DV-07]. */
export const ENVOI_COMPRESSE_MAX = 8 * MIO;
/** Un envoi décompressé (`maxOutputLength`) [D DV-07]. */
export const ENVOI_DECOMPRESSE_MAX = 32 * MIO;
/** Profondeur JSON [P] : la règle est appliquée par `canonique`, qui la définit. */
export { PROFONDEUR_MAX } from './canonique.ts';
/** Lignes par envoi [P]. */
export const LIGNES_MAX = 100_000;
/** Une image, et ses types [D DV-07] : sa taille ne dépend pas du catalogue, la règle des quatre fois ne s'y applique pas. */
export const IMAGE_MAX = 2 * MIO;
export const IMAGE_TYPES = ['webp', 'jpeg', 'png'] as const;
/** Les listes d'une source, envoyées entières (PR-LISTES L-3, 31/12/2026) : taille fixe, hors du catalogue, comme une image. */
export const LISTES_MAX = 256 * KIO;
/** Vignettes absentes listées par un refus ou par `etat` [P] (PR10-D6, 24/11/2026) : le site en liste au plus autant, venus et le poste refusent une liste plus longue. */
export const ABSENTES_MAX = 500;
/** Envois scellés par minute, comptés par processus [D DV-07]. */
export const ENVOIS_PAR_MINUTE = 120;

export interface Tailles {
  compresse: number;
  decompresse: number;
}

const ENTIER_POSITIF = /^[1-9][0-9]*$/;

/** La mesure de `RECO_PUBLICATION_MESURE`, ou rien ; une valeur mal formée rend son motif. */
export function lireMesure(texte: string | undefined): { mesure?: Tailles; motif?: string } {
  if (texte === undefined) return {};
  const morceaux = texte.split(',');
  const nombres = morceaux.map((m) => (ENTIER_POSITIF.test(m) ? Number(m) : Number.NaN));
  if (morceaux.length !== 2 || !nombres.every((n) => Number.isSafeInteger(n))) {
    return { motif: `RECO_PUBLICATION_MESURE mal formée, « ${texte} » : attendu deux entiers positifs <compressé>,<décompressé> ; les plafonds s'appliquent seuls` };
  }
  return { mesure: { compresse: nombres[0], decompresse: nombres[1] } };
}

/** Pour chaque taille, le plus bas entre le plafond et quatre fois la mesure ; sans mesure, les plafonds. */
export function limitesAppliquees(mesure: Tailles | undefined): Tailles {
  return {
    compresse: Math.min(ENVOI_COMPRESSE_MAX, mesure === undefined ? Infinity : 4 * mesure.compresse),
    decompresse: Math.min(ENVOI_DECOMPRESSE_MAX, mesure === undefined ? Infinity : 4 * mesure.decompresse),
  };
}

/** Vrai quand l'export dépasse strictement deux fois la mesure, l'une ou l'autre taille. */
export function doitRefaireLaMesure(mesure: Tailles | undefined, tailles: Tailles): boolean {
  if (mesure === undefined) return false;
  return tailles.compresse > 2 * mesure.compresse || tailles.decompresse > 2 * mesure.decompresse;
}

/** gzip niveau 9, la seule compression de la mesure et des envois, l'octet système fixé à 0xff. */
export function compresser(octets: Uint8Array): Buffer {
  const sortie = gzipSync(octets, { level: 9 });
  sortie[9] = 0xff;
  return Buffer.from(sortie);
}
