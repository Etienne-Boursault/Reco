/**
 * Les deux dépôts du site : une vignette, `POST /api/_publication/vignette` (plan
 * PR-10 § 4.1, étapes V1 à V4 ; 24/11/2026), et les listes d'une source,
 * `POST /api/_publication/listes` (plan PR-LISTES § 4 ; 31/12/2026). `routes.ts`
 * les appelle après le guichet, qui a déjà jugé la clé de remise (2 ter,
 * PR10-D4), le plafond et l'encodage `brut` (PR10-D2), pour une vignette `nom` =
 * `corps.sha256`, et lu le flux contre son SHA-256.
 *
 * Les listes (L-2, L-4) : le corps est du JSON en UTF-8, sans BOM, au schéma
 * strict partagé avec venus (400 `corps-forme` avant toute écriture) ; la table
 * `listes` garde une ligne par source, le texte reçu tel quel et son SHA-256 ;
 * le même SHA-256, au contenu intact, rend `deja-deposee` sans écrire ; la base en panne, 503 `base`.
 *
 * Choix d'une vignette qui peuvent surprendre :
 * - PR10-D3 : le type se lit dans les octets (`typeImage`), jamais dans
 *   l'extension ni un `Content-Type` ; rien de reconnu, corps vide compris :
 *   400 `image-type` ;
 * - PR10-D5 : le dépôt est idempotent. Un fichier `<sha256>` intègre rend 200
 *   `deja-deposee` sans rien écrire ; abîmé, il est réécrit, et le journal le dit ;
 * - PR10-D4 : le dossier a un quota, provisoires compris, jugé avant d'écrire :
 *   507 `dossier-plein`. Le fichier qu'on réécrit n'y compte pas, puisqu'il est remplacé ;
 * - PR10-D16 : le dépôt n'écrit pas dans la base ; la route écrit sa ligne
 *   d'`envois` et sa ligne `[publication]` ;
 * - une écriture en panne lève : la route en fait un 500 `interne`, et
 *   `ecrireAtomique` a retiré le provisoire. Aucune suppression ici (garde R-ID-8).
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { typeImage } from '../../lib/catalog/vignettesPublication.ts';
import { LISTES } from '../../lib/listes/schema.ts';
import type { Listes } from '../../lib/listes/schema.ts';
import { avecConnexion, ErreurBase, horodatage } from '../bdd/connexion.ts';
import { dossierVignettes, ecrireAtomique } from '../catalogue/donneesSite.ts';
import type { ContexteApplication } from './appliquer.ts';
import type { Recu } from './guichet.ts';
import type { ServiceListes } from './listes.ts';
import { Refus } from './refus.ts';
import type { CodeRefus } from './refus.ts';
import { vignetteIntegre } from './vignettesPresentes.ts';

export interface ResultatDepot { resultat: 'deposee' | 'deja-deposee'; sha256: string }
export type ContexteDepot = Pick<ContexteApplication, 'donnees' | 'journal'>;

/** PR10-D4 [P] : 4 096 fichiers et 256 Mio, pour 239 vignettes le 26/11/2026. */
export const QUOTA = { fichiers: 4_096, octets: 256 * 1024 * 1024 };

const refus = (code: CodeRefus): Refus => new Refus(code, {}, { scelle: true, fermer: false });
const absent = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** Les fichiers du dossier et leurs octets, provisoires compris, hors `exclu`. */
async function occupation(dossier: string, exclu: string): Promise<{ fichiers: number; octets: number }> {
  let noms: string[];
  try {
    noms = await readdir(dossier);
  } catch (e) {
    if (absent(e)) return { fichiers: 0, octets: 0 };
    throw e;
  }
  const o = { fichiers: 0, octets: 0 };
  for (const nom of noms.filter((n) => n !== exclu)) {
    try {
      o.octets += (await stat(join(dossier, nom))).size;
      o.fichiers += 1;
    } catch (e) {
      // Un provisoire renommé ou retiré entre la liste et sa taille : il n'occupe plus rien sous ce nom.
      if (!absent(e)) throw e;
    }
  }
  return o;
}

/**
 * Le SHA-256 des listes d'une source : le dépôt le compare, `etat` le rend (L-9). `NULL` quand le contenu gardé ne l'a
 * plus : sans cela, venus croirait le site à jour et une ligne abîmée ne serait jamais redéposée (revue du 31/12/2026).
 */
export const LIRE_SHA_LISTES = 'SELECT IF(SHA2(contenu, 256) = sha256, sha256, NULL) AS sha256 FROM listes WHERE source_id = ?';
const POSER_LISTES =
  'INSERT INTO listes (source_id, sha256, contenu, recu_le) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE sha256 = VALUES(sha256), contenu = VALUES(contenu), recu_le = VALUES(recu_le)';

/** Le texte et les listes d'un corps JSON au schéma strict, ou `undefined` ; `listes.ts` y relit aussi la base et la copie. */
export function texteDesListes(octets: Uint8Array): { texte: string; listes: Listes } | undefined {
  try {
    // `ignoreBOM` garde la marque dans le texte, que `JSON.parse` refuse : le texte gardé reste celui que le SHA-256 couvre.
    const texte = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(octets);
    const lu = LISTES.safeParse(JSON.parse(texte));
    return lu.success ? { texte, listes: lu.data } : undefined;
  } catch {
    // Pas de l'UTF-8 ou pas du JSON : un 400 `corps-forme` de l'appelant ; le message citerait le contenu reçu.
    return undefined;
  }
}

export type ContexteDepotListes = Pick<ContexteApplication, 'base' | 'source' | 'maintenant' | 'journal'> & { listes?: ServiceListes };

export async function deposerListes(recu: Recu, ctx: ContexteDepotListes): Promise<ResultatDepot | Refus> {
  const sha256 = recu.enveloppe.corps.sha256;
  const lu = texteDesListes(recu.octets);
  if (lu === undefined) return refus('corps-forme');
  const ecrire = (): Promise<ResultatDepot> => avecConnexion(ctx.base, async (s): Promise<ResultatDepot> => {
    const [ligne] = await s.requete(LIRE_SHA_LISTES, [ctx.source]);
    if (ligne?.sha256 === sha256) return { resultat: 'deja-deposee', sha256 };
    await s.requete(POSER_LISTES, [ctx.source, sha256, lu.texte, horodatage(new Date(ctx.maintenant()))]);
    return { resultat: 'deposee', sha256 };
  });
  try {
    // PR-LISTES L-6 (31/12/2026) : la base, puis la mémoire et la copie du service ; un rejeu les répare.
    return await (ctx.listes ? ctx.listes.deposer(ecrire, { sha256, ...lu }) : ecrire());
  } catch (e) {
    if (!(e instanceof ErreurBase)) throw e;
    ctx.journal.info(`[publication] les listes ne s’écrivent pas : ${e.message}`);
    return refus('base');
  }
}

/** V1 à V4 : le type, la présence, le quota, puis l'écriture ; 200 `deposee`, `deja-deposee`, ou le refus. */
export async function deposerVignette(recu: Recu, ctx: ContexteDepot, quota = QUOTA): Promise<ResultatDepot | Refus> {
  const { octets } = recu;
  const sha256 = recu.enveloppe.corps.sha256;
  if (typeImage(octets) === undefined) return refus('image-type');
  const dossier = dossierVignettes(ctx.donnees.env);
  const lu = await vignetteIntegre(dossier, sha256, ctx.journal);
  if (lu.integre) return { resultat: 'deja-deposee', sha256 };
  const pris = await occupation(dossier, sha256);
  if (pris.fichiers + 1 > quota.fichiers || pris.octets + octets.length > quota.octets) return refus('dossier-plein');
  await ecrireAtomique(join(dossier, sha256), octets, ctx.donnees);
  if (lu.motif !== 'absente') ctx.journal.info(`[publication] vignette ${sha256.slice(0, 8)} présente mais abîmée (${lu.motif}) : réécrite`);
  return { resultat: 'deposee', sha256 };
}
