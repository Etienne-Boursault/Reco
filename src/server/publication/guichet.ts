/**
 * Le guichet des routes de publication : les étapes 1 à 5 de `03` § 3.3,
 * avant de lire ou de décompresser le corps (plan PR-07 § 4.1.1). Rien ici
 * ne touche la base ; aucune donnée non scellée n'est décompressée, et
 * aucune allocation ne dépasse une limite connue. La route `routes.ts`
 * (PR-07-3) l'appelle pour `lot` et `complet`.
 *
 * PR-10 (24/11/2026), le dépôt d'une `vignette` : PR10-D4, seule une clé de
 * `RECO_PUBLICATION_REMISE` dépose (403 `depot-refuse` à l'étape 2 ter) ;
 * PR10-D2, son plafond est `IMAGE_MAX` aux étapes 4 et 5, et non la limite de
 * la mesure, et son corps est `brut` (400 `corps-forme` à l'étape 4, avant de
 * lire : une image ne gagne rien au gzip, et la bombe de décompression naîtrait).
 * PR-LISTES (L-1, L-3, 31/12/2026), le dépôt des `listes` : les trois mêmes
 * règles, au plafond `LISTES_MAX` (`DEPOTS` porte le plafond de chaque dépôt).
 *
 * L'ordre : 1 l'en-tête (au plus 4 Kio, base64url strict, JSON canonique de
 * profondeur 4) ; 1 bis la structure de l'enveloppe et son action ; 2 le
 * sceau ; 2 bis le rythme (`rythme.ts`, PR07-D55) ; 2 ter la remise ; 3 les expressions et la fenêtre de 5 minutes ;
 * 4 `Content-Length` ; 5 le corps lu en flux, compté et haché.
 *
 * Choix qui peuvent surprendre (PR-07-1, 17/11) :
 * - PR07-D7 : une remise scellée par une clé absente de
 *   `RECO_PUBLICATION_REMISE` se refuse dès l'enveloppe (403), corps non lu ;
 * - le base64url strict est `base64urlStrict` (PR07-D72). Node joint deux
 *   en-têtes `x-` par « , », ce qui rend le texte non base64url ;
 * - PR07-D20 : un corps `brut` est borné par la limite compressée, comme un
 *   `gzip` ; PR07-D53 : pour les trois lectures, l'étape 4 ne juge que la
 *   forme de `Content-Length`, l'étape 5 ne lit rien, l'étape 6 juge le vide ;
 * - PR07-D57 : le flux se lit par son itérateur, sans `for await` : sortir
 *   d'un `for await` détruirait la requête, donc la connexion, avant que la
 *   route ait écrit son 413 (PR07-D49 : répondre d'abord, fermer ensuite) ;
 * - la fenêtre se mesure sur l'horloge du contexte (F15), et la limite ne
 *   dépend que de la mesure, jamais de la base du moment (`limitesDepuis`,
 *   PLAF-1, constat M-02).
 *
 * PR-07-3 (17/11) : PR07-D71, un refus d'après le sceau porte l'enveloppe ;
 * PR07-D69, un corps coupé par le client (le flux rejette) rend 400
 * `longueur` scellé, et non une exception ; PR07-D70, le motif d'une mesure
 * mal formée ne cite pas la valeur (`04` § 4 : le journal ne porte aucune
 * valeur de configuration).
 *
 * Revue 1 de 07-3a (17/11, f2) : seul le rejet de `flux.next()` devient ce
 * 400, comme D69 le dit ; une exception de la boucle elle-même remonte (un
 * 500 `interne` de la route), et le refus garde le code de l'erreur du flux
 * (`codeSur`, jamais son message), que la route écrit au journal.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { ErreurCanonique, verifierCorps } from '../../lib/catalog/canonique.ts';
import { base64urlStrict, estAction, estLecture, expressionsValides, structureDe, verifierSceau } from '../../lib/catalog/enveloppe.ts';
import type { Action, Enveloppe } from '../../lib/catalog/enveloppe.ts';
import { estObjet } from '../../lib/catalog/formes.ts';
import { codeSur } from '../bdd/connexion.ts';
import { EN_TETE_MAX, IMAGE_MAX, LISTES_MAX, limitesAppliquees, lireMesure } from '../../lib/catalog/plafonds.ts';
import type { Tailles } from '../../lib/catalog/plafonds.ts';
import { Refus } from './refus.ts';
import type { CodeRefus } from './refus.ts';
import type { Rythme } from './rythme.ts';

export interface ContexteGuichet {
  /** Les clés publiques, par `cleId` (`RECO_PUBLICATION_CLES`). */
  cles: ReadonlyMap<string, KeyObject>;
  /** Les `cleId` qui peuvent sceller une remise (`RECO_PUBLICATION_REMISE`). */
  remise: ReadonlySet<string>;
  /** Les limites appliquées, calculées une fois au démarrage (`limitesDepuis`). */
  limites: Tailles;
  /** Le modèle du site : la dernière version de ses migrations (PR07-D41). */
  modele: number;
  maintenant: () => number;
  /** L'étape 2 bis, une file pour tout le site (PR07-D21). */
  rythme: Rythme;
}

/** Ce que le guichet lit d'une requête : ses en-têtes et son corps en flux (`IncomingMessage` en service). */
export interface Requete extends AsyncIterable<Uint8Array> {
  headers: Record<string, string | string[] | undefined>;
}

/** Une requête passée par le guichet : l'enveloppe, les octets reçus du corps, sa longueur annoncée. */
export interface Recu {
  enveloppe: Enveloppe;
  octets: Buffer;
  longueur: number;
}

const FENETRE_MS = 5 * 60_000;
/** La forme d'un `Content-Length` admis (l'étape 4), que le journal `envois` relit aussi (F2). */
export const LONGUEUR = /^(0|[1-9][0-9]*)$/;
const MESURE_FAUSSE = 'RECO_PUBLICATION_MESURE mal formée : attendu deux entiers positifs <compressé>,<décompressé> ; les plafonds s’appliquent seuls';

/**
 * Les limites de la mesure `RECO_PUBLICATION_MESURE` et la mesure lue, que `etat` rend (PR07-D106) ;
 * mal formée, les plafonds et un motif sans sa valeur (PR07-D70).
 */
export function limitesDepuis(mesure: string | undefined): { limites: Tailles; mesure?: Tailles; motif?: string } {
  const lu = lireMesure(mesure);
  const limites = limitesAppliquees(lu.mesure);
  if (lu.motif !== undefined) return { limites, motif: MESURE_FAUSSE };
  return lu.mesure === undefined ? { limites } : { limites, mesure: lu.mesure };
}

/** Un refus d'avant le sceau : non scellé, rendu avant la fin du corps. */
const avant = (code: CodeRefus): Refus => new Refus(code, {}, { scelle: false, fermer: true });
/** Un refus d'après le sceau, qui porte l'enveloppe scellée (PR07-D71). */
const apres = (env: Enveloppe, code: CodeRefus, champs: Record<string, unknown> = {}, fermer = true, cause?: string): Refus =>
  new Refus(code, champs, { scelle: true, fermer, enveloppe: env, cause });

/** L'étape 1 : les octets de l'en-tête et l'enveloppe lue, ou le refus. */
function lireEnTete(entete: string | string[] | undefined): { octets: Buffer; valeur: unknown } | Refus {
  const octets = typeof entete === 'string' && entete.length <= EN_TETE_MAX ? base64urlStrict(entete) : undefined;
  if (octets === undefined) return avant('enveloppe-illisible');
  try {
    return { octets, valeur: verifierCorps(octets, { profondeurMax: 4 }) };
  } catch (e) {
    if (!(e instanceof ErreurCanonique)) throw e;
    if (e.code === 'PROFONDEUR') return avant('enveloppe-profonde');
    return avant(e.detail === 'utf8' || e.detail === 'json' ? 'enveloppe-illisible' : 'enveloppe-non-canonique');
  }
}

/** Les dépôts et leur plafond : clé de remise, corps `brut`, et la mesure des envois ne les borne pas (PR10-D2, D4 ; PR-LISTES L-1, L-3). */
const DEPOTS: Partial<Record<Action, number>> = { vignette: IMAGE_MAX, listes: LISTES_MAX };

/** Les étapes 1 à 5 sur la requête de l'action `action` (le chemin) : ce qui est reçu, ou le refus. */
export async function controlerRequete(req: Requete, action: string, ctx: ContexteGuichet): Promise<Recu | Refus> {
  if (!estAction(action)) return avant('inconnue');
  const lu = lireEnTete(req.headers['x-reco-enveloppe']);
  if (lu instanceof Refus) return lu;
  if (estObjet(lu.valeur) && typeof lu.valeur.action === 'string' && lu.valeur.action !== action) return avant('desaccord');
  const env = structureDe(action, lu.valeur);
  if (env === undefined) return avant('enveloppe-schema');
  const sceau = verifierSceau(lu.octets, req.headers['x-reco-sceau'], env.cleId, ctx.cles);
  if (sceau !== undefined) return avant(sceau);
  if (!ctx.rythme.accepter()) return apres(env, 'rythme');
  if (env.action === 'complet' && env.motif === 'remise' && !ctx.remise.has(env.cleId)) return apres(env, 'remise-refusee');
  const depot = DEPOTS[env.action];
  if (depot !== undefined && !ctx.remise.has(env.cleId)) return apres(env, 'depot-refuse');
  if (!expressionsValides(env)) return apres(env, 'formats');
  if (Math.abs(ctx.maintenant() - Date.parse(env.emisLe)) > FENETRE_MS) return apres(env, 'fenetre');
  const texte = req.headers['content-length'];
  if (texte === undefined) return apres(env, 'longueur-requise');
  if (typeof texte !== 'string' || !LONGUEUR.test(texte) || !Number.isSafeInteger(Number(texte))) return apres(env, 'longueur');
  const longueur = Number(texte);
  if (estLecture(env.action)) return { enveloppe: env, octets: Buffer.alloc(0), longueur };
  const limite = depot ?? ctx.limites.compresse;
  if (longueur > limite) return apres(env, 'trop-gros', { limite });
  if (longueur !== env.corps.octets) return apres(env, 'longueur');
  if (depot !== undefined && env.corps.encodage !== 'brut') return apres(env, 'corps-forme');
  return lireFlux(req, env, longueur, limite);
}

/**
 * L'étape 5 : le corps lu en flux, arrêté au-delà de la limite, compté et haché. Un flux qui
 * rejette (le client a coupé : `ECONNRESET`, « aborted », sous Node 22 et 24) a livré moins
 * d'octets que l'enveloppe n'en annonce : 400 `longueur` (PR07-D69), que personne ne lira ; le
 * refus porte le code de l'erreur (`cause`). Seul `flux.next()` est attrapé (revue 1, f2).
 */
async function lireFlux(req: Requete, env: Enveloppe, longueur: number, limite: number): Promise<Recu | Refus> {
  const flux = req[Symbol.asyncIterator]();
  const hache = createHash('sha256');
  const morceaux: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let m: IteratorResult<Uint8Array>;
    try {
      m = await flux.next();
    } catch (e) {
      // Le client est parti : la route journalise « corps coupé » et ce code, sans pile.
      return apres(env, 'longueur', {}, false, codeSur(e) ?? 'sans code');
    }
    if (m.done === true) break;
    total += m.value.length;
    if (total > limite) return apres(env, 'trop-gros', { limite });
    hache.update(m.value);
    morceaux.push(m.value);
  }
  if (total !== env.corps.octets) return apres(env, 'longueur', {}, false);
  if (hache.digest('hex') !== env.corps.sha256) return apres(env, 'sha256', {}, false);
  return { enveloppe: env, octets: Buffer.concat(morceaux, total), longueur };
}
