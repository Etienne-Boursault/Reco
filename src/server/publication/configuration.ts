/**
 * La configuration des routes de publication (`03` § 7.1 ; plan PR-07 § 4.3.1,
 * PR07-D23) : les trois variables, lues à la création de la publication, jamais
 * au chargement du module (CONF-3 : une clé retirée prend effet au redémarrage).
 *
 * - `RECO_PUBLICATION_CLES` : absente, aucune route (`absente`) ; sinon
 *   `nom=clé;nom=clé`, sans espace, le nom au format d'une source, la clé le
 *   `x` JWK d'une clé Ed25519 (43 caractères base64url stricts, 32 octets),
 *   ni nom ni clé en double ;
 * - `RECO_PUBLICATION_REMISE` : absente, aucune clé ne remet (un
 *   avertissement) ; vide, ou un nom absent des clés, une erreur ;
 * - `RECO_PUBLICATION_MESURE` : par `limitesDepuis` ; absente ou mal formée,
 *   les plafonds seuls et un avertissement. La mesure lue, ou `null`, et
 *   `mesureMalFormee` sont gardées pour la route `etat` (PR07-D106, PR-07-4).
 *
 * Choix qui peuvent surprendre (PR-07-3, 17/11) :
 * - une erreur nomme la variable et le rang de l'entrée (à partir de 1),
 *   jamais la valeur (`04` § 4) ; la route en fait une publication en panne,
 *   503 `configuration` (PR07-D73) ;
 * - PR07-D72 : le base64url strict est celui du sceau (`base64urlStrict`) ;
 * - `createPublicKey` ne vérifie pas que 32 octets sont un point de la
 *   courbe (vu sous Node 22.18 le 17/11) : une telle clé ne vérifie aucun
 *   sceau, et l'envoi reçoit 401 `sceau`.
 */
import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { base64urlStrict } from '../../lib/catalog/enveloppe.ts';
import { FORMATS } from '../../lib/catalog/formes.ts';
import type { Tailles } from '../../lib/catalog/plafonds.ts';
import { limitesDepuis } from './guichet.ts';

export type Erreur = { statut: 'erreur'; variable: string; rang?: number; motif: string };
export type ConfigurationPublication =
  | { statut: 'absente' }
  | { statut: 'ok'; cles: Map<string, KeyObject>; remise: Set<string>; limites: Tailles; mesure: Tailles | null; mesureMalFormee: boolean; avertissements: string[] }
  | Erreur;
type Env = Readonly<Record<string, string | undefined>>;

const CLES = 'RECO_PUBLICATION_CLES';
const REMISE = 'RECO_PUBLICATION_REMISE';
const MESURE = 'RECO_PUBLICATION_MESURE';
const ENTREE = /^([^=\s]+)=([^=\s]+)$/;

const erreur = (variable: string, motif: string, rang?: number): Erreur =>
  (rang === undefined ? { statut: 'erreur', variable, motif } : { statut: 'erreur', variable, rang, motif });

export function lireCles(texte: string): Map<string, KeyObject> | Erreur {
  if (texte === '') return erreur(CLES, 'vide');
  const cles = new Map<string, KeyObject>();
  const vues = new Set<string>();
  for (const [i, entree] of texte.split(';').entries()) {
    const m = ENTREE.exec(entree);
    if (m === null) return erreur(CLES, 'attendu nom=clé, sans espace', i + 1);
    const [, nom, x] = m;
    if (!FORMATS.source.test(nom)) return erreur(CLES, 'le nom n’a pas la forme d’un identifiant (minuscules, chiffres, tirets ; 64 au plus)', i + 1);
    if (x.length !== 43 || base64urlStrict(x) === undefined) return erreur(CLES, 'la clé n’est pas 43 caractères base64url stricts (32 octets)', i + 1);
    if (cles.has(nom)) return erreur(CLES, 'nom en double', i + 1);
    if (vues.has(x)) return erreur(CLES, 'clé en double', i + 1);
    vues.add(x);
    cles.set(nom, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }));
  }
  return cles;
}

function lireRemise(texte: string, cles: ReadonlyMap<string, KeyObject>): Set<string> | Erreur {
  if (texte === '') return erreur(REMISE, 'vide');
  const remise = new Set<string>();
  for (const [i, nom] of texte.split(';').entries()) {
    if (!cles.has(nom)) return erreur(REMISE, `nom absent de ${CLES}`, i + 1);
    remise.add(nom);
  }
  return remise;
}

/** La configuration des routes, lue dans `env` à chaque appel. */
export function lirePublication(env: Env): ConfigurationPublication {
  const texte = env[CLES];
  if (texte === undefined) return { statut: 'absente' };
  const cles = lireCles(texte);
  if (!(cles instanceof Map)) return cles;
  const avertissements: string[] = [];
  let remise = new Set<string>();
  const r = env[REMISE];
  if (r === undefined) avertissements.push(`${REMISE} absente : aucune clé ne peut sceller une remise`);
  else {
    const lue = lireRemise(r, cles);
    if (!(lue instanceof Set)) return lue;
    remise = lue;
  }
  const { limites, mesure, motif } = limitesDepuis(env[MESURE]);
  if (env[MESURE] === undefined) avertissements.push(`${MESURE} absente : les plafonds s’appliquent seuls`);
  else if (motif !== undefined) avertissements.push(motif);
  return { statut: 'ok', cles, remise, limites, mesure: mesure ?? null, mesureMalFormee: motif !== undefined, avertissements };
}
