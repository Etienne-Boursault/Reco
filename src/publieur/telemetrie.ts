/**
 * La télémétrie du publieur de venus, `publication/telemetrie.jsonl` (plan PR-07v § 4.2.1 et § 7.6, TELEM-1 ;
 * `04` § 4 ; PR07v-D25) : une ligne par commande des trois étapes de la télémétrie (`build_publication` pour
 * `preparer`, `envoi_publication` pour `publier` et `renvoyer`, `verification_publication` pour `verifier`), au
 * schéma fermé ; `tools/telemetry/publication.py` la verse dans la base de télémétrie (ADR 0054), par
 * `metrics_report.py verser-publication` (F1 : la fixture `tests/fixtures/publieur/telemetrie.jsonl`).
 *
 * Choix qui peuvent surprendre (PR-07v-4c, 19/11, PR07v-D165) :
 * - `issue` vient du code de sortie : 0 `fait`, 1 `refus` (un refus ou un arrêt nommé), 2, 3 ou une exception
 *   `erreur` ; `numero` est celui de la dernière publication confirmée du registre à la fin de la commande, `null`
 *   sans elle : la ligne ne demande rien aux commandes ;
 * - `lever`, `retirer-episode` et `retablir-episode` n'ont pas d'étape et n'écrivent rien ; une commande coupée, une
 *   faute d'usage ou l'absence du verrou non plus (D4, D57 : rien n'est écrit) ;
 * - une ligne qui ne s'écrit pas (une dernière ligne coupée, un disque plein) va au journal d'erreurs, et la commande
 *   garde son code (F4), comme une alerte ; une horloge revenue en arrière donne `dureeMs` 0 ;
 * - revue 1 de 07v-4c (PR07v-D171, R-9) : un registre des publications illisible ne fait perdre que `numero` : la ligne
 *   s'écrit avec `numero` nul, et le journal d'erreurs dit pourquoi (la ligne est surtout utile quand la commande échoue).
 */
import { z } from 'astro/zod';
import { FORMATS } from '../lib/catalog/formes.ts';
import { SCHEMA_APPROBATION } from '../lib/catalog/schemaEnvoi.ts';
import { ajouterLigne, chemins } from './dossier.ts';
import { derniereConfirmee, lirePublications } from './registres.ts';

const ETAPES = ['build_publication', 'envoi_publication', 'verification_publication'] as const;
export type Etape = (typeof ETAPES)[number];
/** L'étape de chaque commande qui en a une (D165). */
// PR-07b-4 (23/11) : `publier-ecran` envoie comme `publier` ; sans étape, une publication par l'écran ne laisserait aucune ligne.
export const ETAPE_DE: Readonly<Record<string, Etape>> = { preparer: 'build_publication', publier: 'envoi_publication', 'publier-ecran': 'envoi_publication', renvoyer: 'envoi_publication', verifier: 'verification_publication' };

export const SCHEMA_TELEMETRIE = z.strictObject({
  v: z.literal(1), etape: z.enum(ETAPES), source: z.string().regex(FORMATS.source), debut: SCHEMA_APPROBATION.shape.le, fin: SCHEMA_APPROBATION.shape.le,
  dureeMs: z.number().int().nonnegative(), issue: z.enum(['fait', 'refus', 'erreur']), numero: z.number().int().nonnegative().nullable(),
});
const REMEDE = 'retirer cette ligne pas finie, elle seule';

/** Ajoute la ligne de la commande ; `code` absent : une exception. Ne lève jamais : un échec va à `ecrire` (F4). */
export function noterTelemetrie(d: string, m: { etape: Etape; source: string; debut: number; fin: number; code?: number }, ecrire: (ligne: string) => void): void {
  // R-9 : seul `numero` dépend du registre ; illisible, il reste vide, et la ligne s'écrit quand même (F4 : le journal dit pourquoi).
  let numero: number | null = null;
  try {
    numero = derniereConfirmee(lirePublications(d))?.numero ?? null;
  } catch (e) {
    ecrire(`[publieur] télémétrie : numéro de la publication non lu (${(e as Error).message}), laissé vide : ${m.etape}`);
  }
  try {
    const issue = m.code === 0 ? 'fait' : m.code === 1 ? 'refus' : 'erreur';
    const ligne = { v: 1, etape: m.etape, source: m.source, debut: new Date(m.debut).toISOString(), fin: new Date(m.fin).toISOString(), dureeMs: Math.max(0, m.fin - m.debut), issue, numero };
    ajouterLigne(chemins(d).telemetrie, SCHEMA_TELEMETRIE.parse(ligne), { remede: REMEDE });
  } catch (e) {
    ecrire(`[publieur] télémétrie non écrite dans telemetrie.jsonl (${(e as Error).message}) : ${m.etape}`);
  }
}
