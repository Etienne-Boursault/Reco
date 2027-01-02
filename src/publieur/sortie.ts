/**
 * La ligne de sortie du publieur (plan PR-07b § 1.3 et § 3.6 T-SORTIE ; `03` § 5) : sous `RECO_PUBLICATION_SORTIE=json`,
 * que pose l'écoute, `principal` écrit une ligne et une seule, `SCHEMA_SORTIE`, et l'écoute la rend telle quelle à l'écran.
 *
 * Choix qui peuvent surprendre (PR-07b-3, 22/11) :
 * - PR07b-D32 : l'écran lit une issue fermée, jamais une phrase ; une commande sans issue propre la tire de son code
 *   (`fait` 0, `refus` 1, `configuration` 2, `vecteurs` 3) ; `usage` et `coupee` sont dites par `principal`, sans `apres` ;
 *   l'issue est fermée par commande : `preparer` rend `preparee`, jamais `fait` ; un code sans issue (4) ne fait pas de
 *   ligne : `ligneDe` lève, et l'écoute rend 500 `fils` (E9) ;
 * - PR-07b-4 (23/11, T-SORTIE, PR07b-4.2a-a) : `publier-ecran` a ses issues propres, `publiee` et `deja-publiee` (0),
 *   `en-cours` (1 : rien n'est encore confirmé) ; `principal` les passe, avec `donnees: { numero }` ; un arrêt nommé
 *   sans issue (code 1) est un `refus`, jamais `en-cours` ;
 * - PR-07b-5a (23/11, T-SORTIE) : `ecran` et `vue`, des lectures, rendent `lu` (0) et leurs données, ou `refus` (1) ;
 * - PR-07b-7, tranche 7.1 (23/11, T-SORTIE) : `historique` de même ; `signaler` a les issues communes (`fait`, `refus`) ;
 * - PR-07b-5b (23/11, T-SORTIE, PR07b-D18) : `recuperer` rend l'issue de sa sortie, jamais `fait` : `rien`, `conclu` (le
 *   contrôle final a passé), `attend-tour` (l'écrivain trouve le verrou de la chaîne, D226), `attend-envoi` (D9),
 *   `sous-blocage` (R1), `bloque` (`BLOQUE-RECUPERATION` posé), toutes de code 0, ou `sans-reponse` (1) ;
 * - `apres` est l'état relu après la commande (C, les blocages, l'envoi en cours) par les lectures du publieur (F2) ; un
 *   état qui ne se lit pas est `{ illisible }`, jamais un état vide (F4).
 */
import { z } from 'astro/zod';
import { blocagePresent } from './dossier.ts';
import { enCours } from './envoi.ts';
import { derniereConfirmee, lirePublications } from './registres.ts';

/** Le code de chaque issue (T-SORTIE). */
export const CODE_DE = {
  preparee: 0, publiee: 0, 'deja-publiee': 0, 'en-cours': 1, lu: 0, rien: 0, conclu: 0, 'attend-tour': 0, 'attend-envoi': 0, 'sous-blocage': 0, bloque: 0, 'sans-reponse': 1,
  fait: 0, incertaine: 1, refus: 1, usage: 2, configuration: 2, vecteurs: 3, coupee: 0,
} as const;
export type Issue = keyof typeof CODE_DE;
const ISSUES = Object.keys(CODE_DE) as [Issue, ...Issue[]];
/** Les issues de `recuperer`, une par sortie de `classer.ts` (PR-07b-5b). */
const DE_RECUPERER = ['rien', 'conclu', 'attend-tour', 'attend-envoi', 'sous-blocage', 'bloque', 'sans-reponse'] as const;
export type IssueRecuperer = (typeof DE_RECUPERER)[number];
/** Les issues propres d'une commande, qui remplacent `fait` ; une issue propre de code 1 n'est jamais tirée du code (`ligneDe`). */
const PROPRES: Readonly<Record<string, readonly Issue[]>> = { preparer: ['preparee'], 'publier-ecran': ['publiee', 'deja-publiee', 'en-cours'], ecran: ['lu'], vue: ['lu'], historique: ['lu'], recuperer: DE_RECUPERER, signaler: ['fait', 'incertaine'] };
const COMMUNES = 5; // refus, usage, configuration, vecteurs, coupee : celles de toute commande
/** Exportée pour la fixture `issues.json`, que le client Python de l'écran joue (PR-07b-6, T1-3, F2). */
export const issuesDe = (commande: string): readonly Issue[] =>
  [...(Object.hasOwn(PROPRES, commande) ? PROPRES[commande] : ['fait' as const]), 'refus', 'usage', 'configuration', 'vecteurs', 'coupee'];

const APRES = z.union([
  z.strictObject({ c: z.number().int().nonnegative().nullable(), blocages: z.array(z.string()), envoiEnCours: z.boolean() }),
  z.strictObject({ illisible: z.string() }),
]);
export type Apres = z.infer<typeof APRES>;

export const SCHEMA_SORTIE = z.strictObject({
  v: z.literal(1), commande: z.string(), code: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), issue: z.enum(ISSUES),
  texte: z.string(), apres: APRES.optional(), donnees: z.unknown().optional(),
}).refine((l) => issuesDe(l.commande).includes(l.issue) && CODE_DE[l.issue] === l.code, 'issue hors de sa commande ou de son code')
  .refine((l) => (l.issue !== 'usage' && l.issue !== 'coupee') || l.apres === undefined, 'usage et coupee sans apres');

/** L'état après la commande, lu dans son dossier. */
export function etatApres(d: string): Apres {
  try {
    return { c: derniereConfirmee(lirePublications(d))?.numero ?? null, blocages: blocagePresent(d), envoiEnCours: enCours(d).length > 0 };
  } catch (e) {
    return { illisible: (e as Error).message };
  }
}

/** La ligne, jugée par `SCHEMA_SORTIE` avant d'être écrite ; sans `issue`, celle que donne le code : 0 la première issue propre, sinon la commune. */
export function ligneDe(l: { commande: string; code: number; issue?: Issue; texte: string; apres?: Apres; donnees?: unknown }): string {
  // PR-07b-5b, T1-3 (F4) : une commande à plusieurs issues propres de code 0 (`recuperer`, `publier-ecran`) dit la sienne ; sans elle, pas de ligne (E9), jamais la première par défaut.
  if (l.issue === undefined && l.code === 0 && issuesDe(l.commande).length - COMMUNES > 1) throw new Error(`${l.commande} : un code 0 sans issue, alors que la commande en a plusieurs`);
  const issue = l.issue ?? (l.code === 0 ? issuesDe(l.commande)[0] : (['refus', 'configuration', 'vecteurs'] as const).find((i) => CODE_DE[i] === l.code));
  const ligne = { v: 1, commande: l.commande, code: l.code, issue, texte: l.texte, apres: l.apres, donnees: l.donnees };
  SCHEMA_SORTIE.parse(ligne);
  return JSON.stringify(ligne);
}
