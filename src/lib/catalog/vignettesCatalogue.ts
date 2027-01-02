/**
 * Les vignettes que le catalogue public désigne sur la ligne d'un épisode
 * (PR03-D11, M5 ; `02` § 2.3) : `vignettes: { mq?, hq? }`, chacune
 * `{ nom, sha256 }`, pour les seuls fichiers présents dans le dossier des
 * vignettes, le nom donné par `nomVignette` (celui de
 * `tools/vignettes_episodes.py`), le SHA-256 calculé sur les octets.
 *
 * Choix qui peuvent surprendre (plan du 15/11 et revue 1 de PR-03b, 16/11) :
 * - un fichier absent n'est pas désigné (la page n'a pas d'image) ; toute autre
 *   erreur de lecture est bloquante (F4) ;
 * - le fichier a au plus 2 Mio et commence par la signature d'un WebP, d'un
 *   JPEG ou d'un PNG (`IMAGE_MAX`, DV-07) : `typeImage`, la règle que le
 *   dépôt et le service du site appliquent aussi (PR-10, 24/11/2026) ;
 * - `nomVignette` est appelé dans un `try` : une erreur donne un seul bloquant,
 *   qui nomme le champ qui l'a causée (`youtubeUrl` ou `imageUrl`), jamais une
 *   exception ni un nom deviné. Le catalogue ne l'appelle que sur une ligne dont
 *   les adresses passent le schéma : le `try` garde la règle C si ce contrôle
 *   venait à manquer.
 * Le nom d'une vignette comparé entre deux publications (VIGN) est à PR-03c.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nomVignette } from '../../utils/vignettes.ts';
import { IMAGE_MAX } from './plafonds.ts';
import type { Bloquant } from './reglesPublication.ts';
import { typeImage } from './vignettesPublication.ts';

type Json = Record<string, unknown>;
type Adresses = { youtubeUrl?: string; imageUrl?: string };

/** Un fichier absent (`null`), ou ses octets contrôlés ; une autre erreur est rendue. */
function lireVignette(chemin: string): { octets?: Buffer; erreur?: string } | null {
  let octets: Buffer;
  try {
    octets = readFileSync(chemin);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return { erreur: `illisible : ${(e as Error).message}` };
  }
  if (octets.length > IMAGE_MAX) return { erreur: `${octets.length} octets, au-delà de ${IMAGE_MAX}` };
  if (typeImage(octets) === undefined) return { erreur: 'ni WebP, ni JPEG, ni PNG à ses premiers octets' };
  return { octets };
}

/** Le nom d'une vignette, ou l'erreur de `nomVignette` et le champ qui l'a causée, au lieu de la lever (M5). */
export function nommerVignette(ligne: Json, taille: 'mq' | 'hq'): { nom?: string; erreur?: string; champ?: 'youtubeUrl' | 'imageUrl' } {
  try {
    return { nom: nomVignette(ligne as Adresses, taille) ?? undefined };
  } catch (err) {
    let champ: 'youtubeUrl' | 'imageUrl' = 'imageUrl';
    try {
      nomVignette({ youtubeUrl: (ligne as Adresses).youtubeUrl }, taille);
    } catch {
      champ = 'youtubeUrl';
    }
    return { erreur: (err as Error).message, champ };
  }
}

/**
 * Les vignettes d'une ligne d'épisode valide ; `trouvee` dit si au moins un
 * fichier de cet épisode est dans le dossier (le contrôle `vignettes-introuvables`).
 */
export function designerVignettes(ligne: Json, guid: string, dossier: string, bloquants: Bloquant[]): { vignettes?: Json; trouvee: boolean } {
  const vignettes: Json = {};
  let trouvee = false;
  for (const taille of ['mq', 'hq'] as const) {
    const { nom, erreur, champ } = nommerVignette(ligne, taille);
    if (erreur !== undefined) {
      bloquants.push({ regle: 'VIGN', table: 'episodes', cle: guid, champ, message: `nom de vignette impossible : ${erreur}` });
      break;
    }
    if (nom === undefined) continue;
    const lu = lireVignette(join(dossier, nom));
    if (lu === null) continue;
    trouvee = true;
    if (lu.octets === undefined) bloquants.push({ regle: 'VIGN', table: 'episodes', cle: guid, champ: `vignettes.${taille}`, message: `${nom} : ${lu.erreur}` });
    else vignettes[taille] = { nom, sha256: createHash('sha256').update(lu.octets).digest('hex') };
  }
  return Object.keys(vignettes).length > 0 ? { vignettes, trouvee } : { trouvee };
}
