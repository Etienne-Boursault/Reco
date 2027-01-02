/**
 * L'enveloppe d'un envoi et son sceau (`03` § 3.2 ; plan PR-07 § 4.1.2) :
 * un seul module, qui écrit et vérifie, pour le site, le publieur de venus et
 * l'outil du poste (PR07-D3, « les mêmes modules que le site », `03` § 7.2).
 *
 * L'enveloppe est du JSON canonique ; son texte, dans `X-Reco-Enveloppe`, est
 * en base64url ; le sceau Ed25519 porte sur ses octets exacts, jamais sur le
 * texte base64url : `X-Reco-Sceau: <cleId>:<86 caractères base64url>`.
 *
 * Choix qui peuvent surprendre (PR-07-1, 17/11) :
 * - PR07-D48 : la structure (`structureDe` : les champs admis et exigés par
 *   action, leurs types, les listes fermées) se juge avant le sceau, les
 *   expressions (`expressionsValides` : formats, canonicité, 64 hex, instants)
 *   après lui. Un tiers sans clé ne fait donc pas lire au site une enveloppe
 *   de forme inconnue, et un refus de forme scellé se journalise (`envois`) ;
 * - PR07-D53 : `encodage` admet `gzip` et `brut` pour toute action ; la forme
 *   du corps vide des trois lectures se juge à l'étape 6 (`corps.ts`) ;
 * - PR07-D9 : `depuis` (journal) est un entier, et non le texte que montrait
 *   `03` § 3.2 ; une remise ne porte pas d'`approbationId` ;
 * - PR10-D2 (24/11/2026), qui remplace PR07-D27 : `vignette` est une action, le dépôt d'un fichier, avec
 *   `nom`, que `expressionsValides` veut égal à `corps.sha256` (un fichier par contenu, jamais un nom
 *   lisible venu du réseau) ;
 * - PR07-D47 : un identifiant d'envoi ou d'approbation doit être canonique ;
 * - PR07-D72 (PR-07-3, 17/11) : `base64urlStrict` est la seule lecture du
 *   base64url, pour l'en-tête, le sceau et les clés de `RECO_PUBLICATION_CLES`.
 * - PR07v-D11 (PR-07v-1, 18/11 ; f4 de la revue 1 de 07-1) : `sceller` juge l'enveloppe par les
 *   règles du site (`structureDe`, puis `expressionsValides`) et lève une `ErreurSceau` avant de
 *   signer : une enveloppe fausse ne part jamais, au lieu d'un refus du site après un aller-retour.
 *   Le site ne scelle rien : ses aides de test signent par `crypto.sign`. Une clé posée à
 *   `undefined` est refusée d'abord (R-14 de la revue de 07v-1) : Zod l'admet pour un champ
 *   facultatif, et `canonique` lèverait une autre erreur ; seule la racine a un champ facultatif.
 */
import { Buffer } from 'node:buffer';
import { sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { z } from 'astro/zod';
import { canonique } from './canonique.ts';
import { envoiIdCanonique, FORMATS, MOTIFS_COMPLET } from './formes.ts';
import { instantIso } from './schemaPublication.ts';

/** Les actions de `03` § 3.1 que le site reconnaît. */
export const ACTIONS = ['lot', 'complet', 'etat', 'journal', 'export', 'vignette', 'listes'] as const;
export type Action = (typeof ACTIONS)[number];
export const estAction = (a: string): a is Action => (ACTIONS as readonly string[]).includes(a);
/** Les trois lectures, dont le corps est vide (`03` § 3.1). */
export const estLecture = (a: Action): a is 'etat' | 'journal' | 'export' => a === 'etat' || a === 'journal' || a === 'export';

const compte = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const point = z.strictObject({ numero: compte, empreinte: z.string() });
const commun = {
  v: z.literal(1), source: z.string(), envoiId: z.string(), emisLe: z.string(), cleId: z.string().min(1),
  corps: z.strictObject({ octets: compte, sha256: z.string(), encodage: z.enum(['gzip', 'brut']) }),
};
const publier = { base: point, apres: point, approbationId: z.string().optional() };
const STRUCTURES = {
  lot: z.strictObject({ ...commun, ...publier, action: z.literal('lot'), motif: z.literal('publication') }),
  complet: z.strictObject({ ...commun, ...publier, action: z.literal('complet'), motif: z.enum(MOTIFS_COMPLET) })
    .refine((e) => e.motif !== 'remise' || e.approbationId === undefined, 'une remise ne porte pas d’approbation'),
  etat: z.strictObject({ ...commun, action: z.literal('etat') }),
  journal: z.strictObject({ ...commun, action: z.literal('journal'), depuis: compte }),
  export: z.strictObject({ ...commun, action: z.literal('export') }),
  vignette: z.strictObject({ ...commun, action: z.literal('vignette'), nom: z.string() }),
  listes: z.strictObject({ ...commun, action: z.literal('listes') }),
};
export type Enveloppe = z.infer<(typeof STRUCTURES)[Action]>;
export type EnveloppeEnvoi = z.infer<(typeof STRUCTURES)['lot' | 'complet']>;

/** L'enveloppe de l'action, si elle en a la structure (étape 1 bis, PR07-D48). */
export function structureDe(action: Action, valeur: unknown): Enveloppe | undefined {
  const r = STRUCTURES[action].safeParse(valeur);
  return r.success ? r.data : undefined;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Vrai si chaque champ a son expression (étape 3, PR07-D48) : la source, l'instant, les identifiants, les empreintes. */
export function expressionsValides(e: Enveloppe): boolean {
  const ids = [e.envoiId];
  const empreintes = [e.corps.sha256];
  if (e.action === 'lot' || e.action === 'complet') {
    if (e.approbationId !== undefined) ids.push(e.approbationId);
    empreintes.push(e.base.empreinte, e.apres.empreinte);
  }
  if (e.action === 'vignette' && e.nom !== e.corps.sha256) return false;
  return FORMATS.source.test(e.source) && instantIso(e.emisLe) === e.emisLe && ids.every(envoiIdCanonique) && empreintes.every((x) => HEX64.test(x));
}

/** Une enveloppe que `sceller` refuse : le message nomme l'action, jamais une valeur. */
export class ErreurSceau extends Error {}

/** Les deux en-têtes d'une enveloppe scellée par `clePrivee` (Ed25519), sous son `cleId` ; lève avant de signer une enveloppe fausse. */
export function sceller(enveloppe: Record<string, unknown> & { cleId: string }, clePrivee: KeyObject): { enveloppe: string; sceau: string } {
  const action = String(enveloppe.action);
  if (!estAction(action)) throw new ErreurSceau('sceller : l’action de l’enveloppe est inconnue');
  if (Object.values(enveloppe).includes(undefined)) throw new ErreurSceau(`sceller : un champ de l’enveloppe vaut undefined (action ${action})`);
  const e = structureDe(action, enveloppe);
  if (e === undefined) throw new ErreurSceau(`sceller : l’enveloppe n’a pas la structure de l’action ${action}`);
  if (!expressionsValides(e)) throw new ErreurSceau(`sceller : un champ de l’enveloppe n’a pas sa forme (action ${action})`);
  const octets = Buffer.from(canonique(enveloppe), 'utf8');
  return { enveloppe: octets.toString('base64url'), sceau: `${enveloppe.cleId}:${sign(null, octets, clePrivee).toString('base64url')}` };
}

const SCEAU = /^(.+):([A-Za-z0-9_-]{86})$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * Les octets d'un texte base64url strict, ou rien : `Buffer.from(…, 'base64url')` ignore les
 * caractères faux et les bits de fin ; le texte doit passer le motif, puis se réencoder à
 * l'identique (vérifié sous Node 22.18 et 24.11, PR-07-1).
 */
export function base64urlStrict(texte: string): Buffer | undefined {
  if (!BASE64URL.test(texte)) return undefined;
  const octets = Buffer.from(texte, 'base64url');
  return octets.toString('base64url') === texte ? octets : undefined;
}

/**
 * Le sceau des octets exacts de l'enveloppe, scellée sous `cleId` : rien s'il est juste, sinon le
 * motif du refus. Le `cleId` du sceau doit être celui de l'enveloppe, la signature en base64url
 * canonique (86 caractères, 64 octets), la clé dans la liste.
 */
export function verifierSceau(octets: Uint8Array, sceau: unknown, cleId: string, cles: ReadonlyMap<string, KeyObject>): 'cle-inconnue' | 'sceau' | undefined {
  const m = typeof sceau === 'string' ? SCEAU.exec(sceau) : null;
  if (m === null || m[1] !== cleId) return 'sceau';
  const signature = base64urlStrict(m[2]);
  if (signature === undefined) return 'sceau';
  const cle = cles.get(cleId);
  if (cle === undefined) return 'cle-inconnue';
  return verify(null, octets, cle, signature) ? undefined : 'sceau';
}
