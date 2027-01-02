/**
 * Le magasin des vignettes de venus (plan PR-10 § 4.5 ; PR10-D17, D19, 24/11/2026) : `publication/vignettes/<sha256>`,
 * un fichier par contenu, pour redonner au site les octets d'une publication même après un renommage ou un
 * changement du fichier dans le dossier des vignettes.
 *
 * - `remplir` (D17), à la fin d'une préparation réussie : chaque vignette désignée qui n'est pas au magasin, intacte,
 *   y est copiée depuis le dossier des vignettes de venus (D19 : celui du constructeur, que l'appelant donne), si son
 *   fichier a le SHA-256 de la ligne et la signature d'une image ; sinon elle est rendue, pour que la préparation la
 *   nomme. Un fichier abîmé au magasin est réécrit par les bons octets s'ils sont au dossier. Rien n'est effacé
 *   (garde R-ID-8) : l'écriture est `ecrireAtomique`.
 * - `lire` revérifie le SHA-256 : un fichier abîmé lève (F4), un absent rend `undefined`.
 * - `manquantes` (D11, D20, 24/11/2026) : celles que le magasin n'a pas intactes, pour le contrôle d'avant marquage et
 *   d'avant remise ; une erreur de lecture (droits, EISDIR) remonte, jamais rangée en absente (F4).
 * - Un nom ou un SHA-256 hors de sa forme lève avant tout accès au disque (`../x` ne sort pas du dossier).
 * - P-8 (PR-MENAGE-IMPORT, 25/11/2026, F4) : dans `remplir`, seuls `ENOENT`, `EISDIR`, `EACCES` et `EPERM` du dossier des
 *   vignettes comptent le fichier non rangé ; toute autre erreur lève `DossierVignettesIllisible`, qui n'est pas une
 *   erreur du magasin : `controleDuMagasin` la dit par `DOSSIER_ILLISIBLE`, et `sorteDuMagasin` reconnaît les trois sortes.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORMAT_NOM_VIGNETTE, typeImage } from '../lib/catalog/vignettesPublication.ts';
import type { VignetteDesignee } from '../lib/catalog/vignettesPublication.ts';
import { ecrireAtomique, ErreurDossier } from './dossier.ts';

const SHA256 = /^[0-9a-f]{64}$/;
const empreinte = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
const magasin = (d: string): string => join(d, 'vignettes');

function exiger(valeur: string, motif: RegExp, quoi: string): void {
  if (!motif.test(valeur)) throw new Error(`magasin des vignettes : ${quoi} ${JSON.stringify(valeur)} hors de sa forme`);
}

/** Les octets de `chemin`, ou `undefined` s'il n'existe pas ; toute autre erreur remonte (F4). */
function octets(chemin: string): Buffer | undefined {
  try {
    return readFileSync(chemin);
  } catch (e) {
    if ((e as { code?: unknown }).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Les octets du fichier `sha256` du magasin de `d`, et s'ils ont ce SHA-256 : la règle de `lire`, de `manquantes` et de `remplir` (F2). */
function auMagasin(d: string, sha256: string): { o: Buffer | undefined; intact: boolean } {
  exiger(sha256, SHA256, 'SHA-256');
  const o = octets(join(magasin(d), sha256));
  return { o, intact: o !== undefined && empreinte(o) === sha256 };
}

/** Le fichier `sha256` du magasin de `d` (`publication/`), revérifié ; `undefined` s'il n'y est pas. */
export function lire(d: string, sha256: string): Buffer | undefined {
  const { o, intact } = auMagasin(d, sha256);
  if (o !== undefined && !intact) throw new Error(`magasin des vignettes : ${sha256} abîmé (ses octets ont le SHA-256 ${empreinte(o)})`);
  return o;
}

/** R1.4 : le début du texte d'un magasin qui ne se lit pas, que `controleDuMagasin` écrit et que `remedeDuMagasin` reconnaît (F2). */
export const MAGASIN_ILLISIBLE = 'le magasin des vignettes de venus ne se lit pas';
/** P-8 : le début du texte d'un dossier des vignettes qui ne se lit pas (`DossierVignettesIllisible`). */
export const DOSSIER_ILLISIBLE = 'le dossier des vignettes ne se lit pas';

/** Ce que dit `controleDuMagasin` (MENAGE-D1) : `nombre`, les manquantes, n'existe que pour un manque, jamais pour un texte illisible. */
export interface ManqueDuMagasin { texte: string; nombre?: number }

/** MENAGE-D1, N-10, T1-M1 : la sorte d'un texte de `controleDuMagasin`, ou d'une condition `magasin` qui commence par lui : un manque, un magasin illisible ou un dossier illisible, trois remèdes (F2). */
export const sorteDuMagasin = (texte: string): 'manque' | 'magasin' | 'dossier' => (texte.startsWith(DOSSIER_ILLISIBLE) ? 'dossier' : texte.startsWith(MAGASIN_ILLISIBLE) ? 'magasin' : 'manque');

/** P-8 : une lecture du dossier des vignettes en échec imprévu ; son message commence par `DOSSIER_ILLISIBLE`. */
export class DossierVignettesIllisible extends ErreurDossier {} // T1-M2 : `preparer` et `principal` ne rattrapent que `ErreurDossier`
/** P-8 : les erreurs de lecture du dossier des vignettes qui comptent le fichier non rangé, comme un absent (R2.1). */
const NON_RANGE = new Set(['ENOENT', 'EISDIR', 'EACCES', 'EPERM']);

/** R1.1, R1.4, P-8 : le remède d'un texte de `controleDuMagasin` : un fichier manquant se recopie, un magasin ou un dossier illisible se répare à la main. */
export const remedeDuMagasin = (manque: string): string => ({
  dossier: 'les droits ou le disque du dossier des vignettes sont à réparer à la main',
  magasin: 'les droits ou le disque du magasin de venus sont à réparer à la main, recopier le fichier n’y change rien',
  manque: 'le fichier manque dans le dossier des vignettes, ne s’y lit pas (droits), n’a pas les octets de la publication ou n’est pas une image : le recopier (ou le ranger sous publication/vignettes/<sha256>) ; la reprise suivante (la vérification ou publier) le range au magasin, puis le dépose au site',
})[sorteDuMagasin(manque)];

/** Celles des `designees` que le magasin de `d` n'a pas intactes (absentes ou abîmées), dans l'ordre (D11, D20) ; une erreur de lecture remonte (F4). */
export function manquantes(d: string, designees: readonly VignetteDesignee[]): VignetteDesignee[] {
  return designees.filter((v) => !auMagasin(d, v.sha256).intact);
}

/** Copie au magasin de `d` les vignettes `designees` lues dans `dossierVignettes` ; rend celles qui n'y sont pas et n'ont pu y être copiées. */
export function remplir(d: string, dossierVignettes: string, designees: readonly VignetteDesignee[]): VignetteDesignee[] {
  for (const v of designees) {
    exiger(v.nom, FORMAT_NOM_VIGNETTE, 'nom');
    exiger(v.sha256, SHA256, 'SHA-256');
  }
  return designees.filter((v) => {
    if (auMagasin(d, v.sha256).intact) return false;
    // R2.1 (tour 2) : un fichier source qui ne se lit pas (droits, dossier) compte non rangé, comme un absent : le remède de `remedeDuMagasin` le dit ; P-8 : toute autre erreur lève.
    let o: Buffer | undefined;
    try {
      o = readFileSync(join(dossierVignettes, v.nom));
    } catch (e) {
      if (!NON_RANGE.has((e as { code?: string }).code ?? '')) throw new DossierVignettesIllisible(`${DOSSIER_ILLISIBLE} (${dossierVignettes}, ${v.nom} : ${(e as Error).message})`);
      o = undefined;
    }
    if (o === undefined || empreinte(o) !== v.sha256 || typeImage(o) === undefined) return true;
    ecrireAtomique(join(magasin(d), v.sha256), o);
    return false;
  });
}
