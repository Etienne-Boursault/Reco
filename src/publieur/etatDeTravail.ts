/**
 * L'état de publication assemblé (plan PR-07v § 4.3.1 ; `02` § 6 ; PR03-D9 ; PR07v-D40) : les trois
 * ensembles que le constructeur reçoit par `--etat`, chacun lu à sa source, jamais un ensemble vide
 * par défaut :
 * - `retires` : `retraits-episodes.json`, après le rejeu (`etatDesRetraits`, D38), les GUID à `retire` ;
 * - `dejaPublies` : `deja-publies.json`, les épisodes passés par au moins une publication ;
 * - `finalises` : `finalized` de l'état de la chaîne, `<sortie de la chaîne>/pipeline/<source>.json`.
 *
 * Choix qui peuvent surprendre (PR-07v-3a, 19/11) :
 * - PR07v-D40 : `dejaPublies` est l'union des épisodes de chaque export confirmé ou importé, tenue
 *   dans `deja-publies.json` jusqu'au numéro `jusqua`, et complétée des seuls exports au-delà :
 *   relire tous les exports à chaque préparation grandirait sans fin (F12). Absent, il se
 *   reconstruit depuis tous les exports, et le journal le dit (F4) ; un export du registre absent,
 *   illisible ou d'une autre empreinte arrête (`exportDe`) ;
 * - `finalized`, jamais `published`, qui est la publication de la V1 par Git ; le schéma n'exige
 *   que `finalized`, et laisse les autres clés de la chaîne. Le chemin suit `state_path` de
 *   `traiter_nouveaux_episodes.py` : `slugify` est l'identité sur une source qui passe
 *   `FORMATS.source`, que `--source` exige. Là où `load_state` rendrait une liste vide pour un
 *   fichier absent, ici, arrêt ;
 * - PR07v-D94 : la sortie de la chaîne (`sortieChaine`, le `<output>` de Python) est un paramètre :
 *   `preparer` (07v-3b) la recevra ; 07v-3a n'ajoute aucune variable ;
 * - PR07v-D89 : `save_state` écrit en mode texte, donc en CRLF sous Windows : la lecture admet les
 *   deux fins de ligne (`JSON.parse` les tient pour des blancs) ;
 * - l'état assemblé passe `lireEtat` du catalogue (F2) avant d'être rendu : un GUID qu'il refuse
 *   arrête l'assemblage, et le constructeur reçoit le texte même qui a été jugé (`texte`) ;
 * - PR-SAUVEGARDE (S1, 25/11, SAUV-D6) : l'option `essai` rejoue les deux caches en mémoire et n'écrit rien, pour que
 *   `verifier-copie.ts` juge une copie en lecture seule : elle est passée à `dejaPublies` **et** à `etatDesRetraits`.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { FORMATS } from '../lib/catalog/formes.ts';
import type { EtatPublication } from '../lib/catalog/publication.ts';
import { lireEtat } from '../lib/catalog/schemaEnvoi.ts';
import { chemins, ecrireJson, ErreurDossier, lireJson } from './dossier.ts';
import { exportDe, lirePublications, numerosConnus } from './registres.ts';
import { etatDesRetraits } from './retraits.ts';

const SCHEMA_CHAINE = z.object({ finalized: z.array(z.string()) });
const SCHEMA_DEJA_PUBLIES = z.strictObject({
  v: z.literal(1), source: z.string().regex(FORMATS.source), jusqua: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), guids: z.array(z.string().regex(FORMATS.episode)),
});

/** `finalized` de `<sortieChaine>/pipeline/<source>.json`. */
export function finalises(sortieChaine: string, source: string): string[] {
  return lireJson(join(sortieChaine, 'pipeline', `${source}.json`), SCHEMA_CHAINE, `état de la chaîne pipeline/${source}.json`).finalized;
}

/** Les épisodes passés par au moins une publication ; `deja-publies.json` complété, puis réécrit s'il a changé (D40), sauf en `essai`. */
export function dejaPublies(d: string, source: string, ecrire: (ligne: string) => void, o: { essai?: boolean } = {}): string[] {
  const c = chemins(d).dejaPublies;
  const absent = !existsSync(c);
  const tenu = absent ? { v: 1 as const, source, jusqua: 0, guids: [] } : lireJson(c, SCHEMA_DEJA_PUBLIES, 'deja-publies.json');
  if (tenu.source !== source) throw new ErreurDossier(`deja-publies.json : d’une autre source (${tenu.source}), pas de ${source}`);
  const connus = [...numerosConnus(lirePublications(d))].filter(([n]) => n > tenu.jusqua).sort(([a], [b]) => a - b);
  const guids = new Set(tenu.guids);
  for (const [n, empreinte] of connus) for (const e of exportDe(d, n, empreinte).episodes) guids.add(e.guid as string); // `lireExport` a jugé chaque ligne : un épisode a son GUID
  const jusqua = Math.max(tenu.jusqua, ...connus.map(([n]) => n));
  if (absent) ecrire(`[publieur] deja-publies.json absent : reconstruit depuis ${connus.length} exports (jusqu’au n° ${jusqua})`);
  const tries = [...guids].sort();
  if (o.essai !== true && (absent || jusqua !== tenu.jusqua)) ecrireJson(c, { v: 1, source, jusqua, guids: tries });
  return tries;
}

/**
 * L'état assemblé, jugé par `lireEtat` (F2), et le texte jugé, pour `--etat`. `essai` (PR-SAUVEGARDE, S1, 25/11) :
 * rien n'est réécrit, ni `deja-publies.json` ni `retraits-episodes.json`, pour juger une copie en lecture seule.
 */
export function assemblerEtat(d: string, source: string, sortieChaine: string, ecrire: (ligne: string) => void, o: { essai?: boolean } = {}): { etat: EtatPublication; texte: string } {
  const episodes = etatDesRetraits(d, source, o).episodes;
  const retires = Object.keys(episodes).filter((g) => episodes[g].etat === 'retire').sort();
  const texte = `${canonique({ retires, dejaPublies: dejaPublies(d, source, ecrire, o), finalises: [...finalises(sortieChaine, source)].sort() })}\n`;
  const lu = lireEtat(texte);
  if (lu.etat === undefined) throw new ErreurDossier(`l’état assemblé ne passe pas lireEtat : ${lu.problemes.slice(0, 3).join(' ; ')}`);
  return { etat: lu.etat, texte };
}
