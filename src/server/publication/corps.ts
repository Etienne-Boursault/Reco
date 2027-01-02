/**
 * Le corps reçu : les étapes 6 et 7 de `03` § 3.3, après le guichet (plan
 * PR-07 § 4.1.1, § 4.1.4). Pour `lot` et `complet` : la décompression
 * bornée, le JSON canonique de profondeur 32, le modèle, le schéma du corps
 * et de son approbation, le compte des lignes, puis l'accord avec
 * l'enveloppe. Pour les trois lectures : la forme du corps vide. La route
 * `routes.ts` (PR-07-3) l'appelle après le guichet ; `appliquer` reçoit le corps typé.
 *
 * Choix qui peuvent surprendre (PR-07-1, 17/11) :
 * - PR07-D6 : le modèle se lit avant le schéma strict ; un corps d'un autre
 *   modèle que celui du site (le contexte, PR07-D41) reçoit 409, même s'il
 *   porte des champs que le modèle du site ne connaît pas ;
 * - PR07-D8 : une approbation absente passe ici, l'enveloppe n'ayant pas
 *   d'`approbationId` non plus : le refus (409) vient de l'étape 4 bis ;
 * - PR07-D53 : un `Content-Length` ou un `corps.octets` non nul, un `gzip` ou
 *   un SHA-256 autre que celui du vide, pour une lecture : 400 `corps-forme`,
 *   et la connexion se ferme si un corps est annoncé (PR07-D49) ;
 * - PR07-D19 : `decompresserBorne` dit `trop` à la borne (413), sinon le gzip
 *   est faux (400) : on ne compare jamais le texte du message ;
 * - PR07-D58 : le détail d'un refus `schema` donne les lieux (le début d'un
 *   problème, s'il a la forme d'un lieu : la racine, un champ, un changement
 *   et sa clé, une ligne), sans doublon, vingt au plus, chacun de 128
 *   caractères au plus ; un problème sans lieu reconnu devient « (corps) ».
 *   Aucune valeur lue n'y figure, sauf la clé d'une ligne (revue 1, f1, f2) ;
 * - « un lot de motif retour » ne vient jamais ici : la structure de
 *   l'enveloppe exige `publication` pour un lot (étape 1 bis, PR07-D48).
 */
import { Buffer } from 'node:buffer';
import { ErreurCanonique, verifierCorps } from '../../lib/catalog/canonique.ts';
import { corpsEnAccord } from '../../lib/catalog/accordCorps.ts';
import { estLecture } from '../../lib/catalog/enveloppe.ts';
import type { Enveloppe, EnveloppeEnvoi } from '../../lib/catalog/enveloppe.ts';
import { decompresserBorne } from '../../lib/catalog/exportComplet.ts';
import { LIGNES_MAX } from '../../lib/catalog/plafonds.ts';
import { modeleDe, problemesDuCorpsRecu } from '../../lib/catalog/schemaEnvoi.ts';
import type { CorpsRecu } from '../../lib/catalog/schemaEnvoi.ts';
import type { ContexteGuichet, Recu } from './guichet.ts';
import { Refus } from './refus.ts';
import type { CodeRefus } from './refus.ts';

/** Ce que le site garde d'un envoi reçu : l'enveloppe ; pour `lot` et `complet`, le corps et ses octets décompressés. */
export interface CorpsLu {
  enveloppe: Enveloppe;
  corps?: CorpsRecu;
  octets?: Buffer;
}

/** Le SHA-256 du corps vide (`03` § 3.1). */
const VIDE = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const DETAIL_MAX = 20;
/**
 * La longueur d'un lieu, « … » compris (unités UTF-16) : la clé d'une ligne n'a pas de borne
 * (`retirer`), et vingt clés de 1 Mio feraient une réponse de 20 Mio (revue 1 de 07-1, f1).
 */
const LIEU_MAX = 128;
/**
 * Les lieux que `problemesDuCorps` écrit avant « : » : `(racine)`, un chemin de champs et
 * d'indices (`apres.numero`, `changements.3.op`), `événements`, `changement 3 (oeuvres la-cle)`,
 * `lignes.oeuvres[2] (la-cle)`. Le motif s'arrête au premier « ) : » après la clé, pour qu'une
 * clé qui contient « : » reste entière ; un problème qui ne commence pas par l'un d'eux (« type
 * d'envoi inconnu « x : y » ») devient `(corps)`, au lieu d'en garder le début (revue 1, f2).
 */
const LIEU = /^(\(racine\)|événements|[A-Za-z][A-Za-z0-9]*(?:\.(?:[A-Za-z][A-Za-z0-9]*|\d+))*|changement \d+ \([a-z]+(?: [\s\S]*?)?\)|lignes\.[a-z]+\[\d+\] \([\s\S]*?\)) : /;

const refus = (code: CodeRefus, champs: Record<string, unknown> = {}, fermer = false): Refus => new Refus(code, champs, { scelle: true, fermer });
const lieu = (probleme: string): string => {
  const l = LIEU.exec(probleme)?.[1] ?? '(corps)';
  return l.length > LIEU_MAX ? `${l.slice(0, LIEU_MAX - 1)}…` : l;
};

/** Les étapes 6 et 7 : le corps lu et en accord avec l'enveloppe, ou le refus. */
export function lireCorps(recu: Recu, ctx: ContexteGuichet): CorpsLu | Refus {
  const { enveloppe: env, octets, longueur } = recu;
  if (estLecture(env.action)) {
    const vide = longueur === 0 && env.corps.octets === 0 && env.corps.encodage === 'brut' && env.corps.sha256 === VIDE;
    return vide ? { enveloppe: env } : refus('corps-forme', {}, longueur !== 0);
  }
  let brut = octets;
  if (env.corps.encodage === 'gzip') {
    const d = decompresserBorne(octets, ctx.limites.decompresse, 'le corps');
    if (d.octets === undefined) return d.trop === true ? refus('trop-gros', { limite: ctx.limites.decompresse }) : refus('gzip');
    brut = d.octets;
  }
  let corps: unknown;
  try {
    corps = verifierCorps(brut);
  } catch (e) {
    if (!(e instanceof ErreurCanonique)) throw e;
    return refus(e.code === 'PROFONDEUR' ? 'profondeur' : 'corps-non-canonique');
  }
  const modele = modeleDe(corps);
  if (modele !== undefined && modele !== ctx.modele) return refus('modele', { modele: ctx.modele });
  const problemes = problemesDuCorpsRecu(corps, ctx.modele);
  if (problemes.length > 0) return refus('schema', { detail: [...new Set(problemes.map(lieu))].slice(0, DETAIL_MAX) });
  const c = corps as CorpsRecu;
  const lignes = c.type === 'lot' ? c.changements.length : Object.values(c.lignes).reduce((n, l) => n + l.length, 0);
  if (lignes > LIGNES_MAX) return refus('trop-gros', { limite: LIGNES_MAX });
  return accord(env as EnveloppeEnvoi, c, ctx) ?? { enveloppe: env, corps: c, octets: brut };
}

/** L'étape 7 (`03` § 3.3, § 2.3) : le type, la source, les deux points, le motif, l'approbation ; les événements. */
function accord(env: EnveloppeEnvoi, c: CorpsRecu, ctx: ContexteGuichet): Refus | undefined {
  // PR07v-D183 (R-9, F2) : la règle d'accord est celle que venus applique à la ligne du journal (`accordCorps.ts`).
  const memes = c.source === env.source && corpsEnAccord(c, { type: env.action, motif: env.motif, base: env.base, apres: env.apres, approbationId: env.approbationId });
  if (!memes) return refus('desaccord');
  if (c.type === 'lot' && c.evenements.length > 0 && !ctx.remise.has(env.cleId)) return refus('evenements-interdits');
  return undefined;
}
