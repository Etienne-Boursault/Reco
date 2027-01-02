/**
 * Les aides des tests du guichet (PR-07-1) : deux clés de test, un contexte,
 * des enveloppes de chaque action et une requête simulée qui compte les
 * octets que le code lui prend (le « flux espion » du plan, § 5.1).
 *
 * Les enveloppes se scellent ici par `crypto.sign`, jamais par `sceller` (le
 * code testé, F6, SCEAU-1) ; les attendus s'écrivent en dur.
 */
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { canonique } from '../../../src/lib/catalog/canonique.ts';
import { compresser, ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../../../src/lib/catalog/plafonds.ts';
import { MODELE } from '../../../src/lib/catalog/schemaEnvoi.ts';
import { lireCorps } from '../../../src/server/publication/corps.ts';
import type { CorpsLu } from '../../../src/server/publication/corps.ts';
import { controlerRequete } from '../../../src/server/publication/guichet.ts';
import type { ContexteGuichet } from '../../../src/server/publication/guichet.ts';
import { Refus } from '../../../src/server/publication/refus.ts';
import { creerRythme } from '../../../src/server/publication/rythme.ts';
import { citationL, episodeL, lignes, oeuvreL, SRC } from '../../catalog/lignesFixture.ts';

type Json = Record<string, unknown>;

export const VENUS = 'venus-2026-11';
export const POSTE = 'poste-2026-11';
const PAIRES: Record<string, { publicKey: KeyObject; privateKey: KeyObject }> = {
  [VENUS]: generateKeyPairSync('ed25519'),
  [POSTE]: generateKeyPairSync('ed25519'),
  inconnue: generateKeyPairSync('ed25519'),
};
export const MAINTENANT = Date.parse('2026-11-17T12:00:00.000Z');
export const EMIS = '2026-11-17T12:00:00.000Z';
/** Les quatre bits de fin nuls : le dernier caractère est `w` (D47). */
export const ENVOI = 'AbCdEfGhIjKlMnOpQrSt_w';
export const APPRO = 'ZyXwVuTsRqPoNmLkJiHg_A';
export const E = 'a'.repeat(64);
export const F = 'b'.repeat(64);
export const BASE = { numero: 4, empreinte: E };
export const APRES = { numero: 5, empreinte: F };
export const sha256 = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
export const VIDE = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** Des listes au schéma strict (PR-LISTES L-2), écrites en dur ; neuves à chaque appel, pour les muter. */
export const listesEssai = () => ({
  toutes: {
    nom: 'Toutes les recos musicales', saison: null, spotify: 'https://open.spotify.com/playlist/aT', deezer: 'https://www.deezer.com/fr/playlist/9',
    titres: { spotify: 9, deezer: 8 },
  },
  saisons: [{ nom: 'Saison 2', saison: 2, spotify: 'https://open.spotify.com/playlist/s2', deezer: 'https://www.deezer.com/fr/playlist/2', titres: { spotify: 4, deezer: 5 } }],
  senscritique: [{
    genre: 'film', url: 'https://www.senscritique.com/liste/films/1', oeuvres: ['a', 'b'],
    evoquees: { url: 'https://www.senscritique.com/liste/films_evoques/5', oeuvres: [] as string[] },
  }],
});

export function contexte(plus: Partial<ContexteGuichet> = {}): ContexteGuichet {
  return {
    cles: new Map([[VENUS, PAIRES[VENUS].publicKey], [POSTE, PAIRES[POSTE].publicKey]]),
    remise: new Set([VENUS]),
    limites: { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX },
    modele: MODELE,
    maintenant: () => MAINTENANT,
    rythme: creerRythme(() => MAINTENANT),
    ...plus,
  };
}

/** L'approbation du corps, au schéma (§ 4.1.5). */
export const approbation = (plus: Json = {}): Json => ({
  approbationId: APPRO, le: '2026-11-17T11:00:00.000Z', methode: 'ui', base: BASE, apres: APRES, lotSha256: 'c'.repeat(64), resume: 'Un lot.', ...plus,
});
/** Un lot qui passe `problemesDuCorps`, avec son approbation. */
export const corpsLot = (plus: Json = {}): Json => ({
  v: 1, type: 'lot', modele: MODELE, source: SRC, base: BASE, apres: APRES,
  changements: [{ table: 'episodes', op: 'poser', donnees: episodeL('e5') }, { table: 'citations', op: 'poser', donnees: citationL('c5', 'a', 'e5') }],
  evenements: [], resume: { ajouts: 2, modifications: 0, retraits: 0 }, approbation: approbation(), ...plus,
});
export const corpsComplet = (plus: Json = {}): Json => ({
  v: 1, type: 'complet', modele: MODELE, source: SRC, motif: 'retour', base: BASE, apres: APRES,
  lignes: lignes({ oeuvres: [oeuvreL('a'), oeuvreL('b')] }), approbation: approbation(), ...plus,
});

/** Les champs de l'enveloppe d'une action, pour un corps de ces octets (vide par défaut). */
export function enveloppe(action: string, corps: Uint8Array = Buffer.alloc(0), plus: Json = {}): Json {
  const commun = { v: 1, action, source: SRC, envoiId: ENVOI, emisLe: EMIS, cleId: VENUS, corps: { octets: corps.length, sha256: sha256(corps), encodage: 'brut' } };
  const parAction: Record<string, Json> = {
    lot: { base: BASE, apres: APRES, motif: 'publication', approbationId: APPRO },
    complet: { base: BASE, apres: APRES, motif: 'retour', approbationId: APPRO },
    journal: { depuis: 4 },
    vignette: { nom: sha256(corps) },
  };
  // Un champ de `plus` à `undefined` retire ce champ.
  return Object.fromEntries(Object.entries({ ...commun, ...(parAction[action] ?? {}), ...plus }).filter(([, v]) => v !== undefined));
}

export const texte = (env: unknown): string => Buffer.from(canonique(env), 'utf8').toString('base64url');
/** Le sceau des octets par la clé privée de `cle`, sous le nom `nom`. */
export const sceau = (octets: Uint8Array, cle: string, nom = cle): string => `${nom}:${sign(null, octets, PAIRES[cle].privateKey).toString('base64url')}`;

export interface Simulee {
  headers: Record<string, string | string[] | undefined>;
  /** Les octets du corps que le code a pris au flux. */
  lus: number;
  [Symbol.asyncIterator](): AsyncIterator<Buffer>;
}

/** Une requête simulée : ses en-têtes, et son corps en morceaux. */
export function requete(headers: Simulee['headers'], morceaux: readonly Buffer[] = []): Simulee {
  const r: Simulee = {
    headers,
    lus: 0,
    async *[Symbol.asyncIterator]() {
      for (const m of morceaux) {
        r.lus += m.length;
        yield m;
      }
    },
  };
  return r;
}

export interface Envoi {
  env?: Json;
  corps?: Buffer;
  cle?: string;
  entetes?: Simulee['headers'];
  morceaux?: Buffer[];
}

/** Une requête scellée de l'enveloppe `env` (par défaut celle de l'action), son corps en un morceau. */
export function scellee(action: string, o: Envoi = {}): Simulee {
  const corps = o.corps ?? Buffer.alloc(0);
  const env = o.env ?? enveloppe(action, corps);
  const octets = Buffer.from(canonique(env), 'utf8');
  return requete(
    { 'x-reco-enveloppe': octets.toString('base64url'), 'x-reco-sceau': sceau(octets, o.cle ?? VENUS), 'content-length': String(corps.length), ...o.entetes },
    o.morceaux ?? (corps.length > 0 ? [corps] : []),
  );
}

/** Le corps canonique, compressé ou brut. */
export const octetsDe = (corps: unknown, encodage: 'gzip' | 'brut' = 'gzip'): Buffer => {
  const brut = Buffer.from(canonique(corps), 'utf8');
  return encodage === 'gzip' ? compresser(brut) : brut;
};

/** Le refus, lu « statut code », ou « ok ». */
export const issue = (r: unknown): string => (r instanceof Refus ? `${r.statut} ${r.code}` : 'ok');

/** Le guichet puis le corps, comme les enchaînera la route (07-3). */
export async function recevoir(req: Simulee, action: string, ctx: ContexteGuichet): Promise<CorpsLu | Refus> {
  const recu = await controlerRequete(req, action, ctx);
  return recu instanceof Refus ? recu : lireCorps(recu, ctx);
}

/** Une requête scellée qui porte `corps` (encodé) sous l'enveloppe de l'action, modifiée par `plus`. */
export function avecCorps(action: string, corps: unknown, plus: Json = {}, encodage: 'gzip' | 'brut' = 'gzip', cle = VENUS): Simulee {
  const octets = octetsDe(corps, encodage);
  const env = enveloppe(action, octets, plus);
  (env.corps as Json).encodage = encodage;
  return scellee(action, { env, corps: octets, cle });
}
