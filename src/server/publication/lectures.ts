/**
 * Les lectures `journal` et `export` (`03` § 7.3 ; plan PR-07 § 4.4.2, § 4.4.3 ; annexe
 * `publication-site.md` § 7) ; `etat` vit dans `etat.ts`. La route (`routes.ts`) les sert.
 *
 * Choix qui peuvent surprendre (PR-07-4, 18/11) :
 * - PR07-D97 : `depuis` ne vient que de l'enveloppe scellée ; aucune chaîne de requête ;
 * - PR07-D107 : `journal` lit en deux temps, dans une transaction `CONSISTENT SNAPSHOT, READ
 *   ONLY` : les métadonnées des 101 suivantes (`octets`, la taille de `contenu`, PR07-D15), la
 *   coupe (100 au plus ; celle qui ferait passer le cumul au-delà de la borne n'est pas rendue,
 *   sauf la première ; un cumul égal à la borne passe), puis les seuls `contenu` retenus.
 *   `LIMIT 101` avec `contenu` lirait jusqu'à ≈ 800 Mio pour en rendre 8. `suite` est vrai s'il
 *   reste une publication après la coupe, par le nombre ou par la taille. Une `ErreurBase` : 503
 *   `base` ;
 * - PR07-D108 : `export` recompresse les lignes de l'instantané servi par `ecrireExport` (F2) et
 *   compare son empreinte à celle de l'instantané : une différence, impossible, lève (le 500
 *   `interne` de la route, sa pile au journal) ; sans instantané, 503 `rien-a-servir`.
 */
import type { Buffer } from 'node:buffer';
import { ecrireExport } from '../../lib/catalog/exportComplet.ts';
import { ENVOI_COMPRESSE_MAX } from '../../lib/catalog/plafonds.ts';
import { avecConnexion, depuisHorodatage, ErreurBase } from '../bdd/connexion.ts';
import type { Base, LigneBrute } from '../bdd/connexion.ts';
import { DELAI_LECTURE } from '../bdd/lecture.ts';
import type { Instantane } from '../catalogue/instantane.ts';
import type { Journal } from '../catalogue/service.ts';
import { Refus } from './refus.ts';

/** Le nombre de publications d'une réponse de `journal` (`03` § 7.3). */
export const PUBLICATIONS_MAX = 100;
const META = 'SELECT numero, type, motif, base_numero, base_empreinte, empreinte, cle_id, envoi_id, approbation_id, emis_le, recu_le, '
  + `ajouts, modifications, retraits, octets FROM publications WHERE source_id = ? AND numero > ? ORDER BY numero LIMIT ${PUBLICATIONS_MAX + 1}`;
const CONTENUS = 'SELECT numero, contenu FROM publications WHERE source_id = ? AND numero > ? AND numero <= ? ORDER BY numero';

export interface PublicationLue {
  numero: number; type: string; motif: string; base: { numero: number; empreinte: string }; apres: { numero: number; empreinte: string };
  cleId: string; envoiId: string; approbationId?: string; emisLe: string | null; recuLe: string | null;
  ajouts: number; modifications: number; retraits: number; contenu: string;
}
export interface JournalLu { v: 1; publications: PublicationLue[]; suite: boolean }
export interface ExportLu { octets: Buffer; numero: number; empreinte: string }

const refus = (code: 'base' | 'rien-a-servir'): Refus => new Refus(code, {}, { scelle: true, fermer: false });

/** Les métadonnées retenues : 100 au plus, le cumul de `octets` sous `borne`, la première toujours. */
function couper(metas: readonly LigneBrute[], borne: number): LigneBrute[] {
  const retenues: LigneBrute[] = [];
  let cumul = 0;
  for (const m of metas.slice(0, PUBLICATIONS_MAX)) {
    const octets = m.octets as number;
    if (retenues.length > 0 && cumul + octets > borne) break;
    retenues.push(m);
    cumul += octets;
  }
  return retenues;
}

const enPublication = (m: LigneBrute, contenus: ReadonlyMap<unknown, Buffer>): PublicationLue => {
  const contenu = contenus.get(m.numero);
  // Impossible dans un même instantané : un défaut, jamais une publication rendue sans son contenu (F4).
  if (contenu === undefined) throw new Error(`journal : le contenu de la n° ${String(m.numero)} manque à la seconde lecture`);
  return {
  numero: m.numero as number, type: m.type as string, motif: m.motif as string,
  base: { numero: m.base_numero as number, empreinte: m.base_empreinte as string }, apres: { numero: m.numero as number, empreinte: m.empreinte as string },
  cleId: m.cle_id as string, envoiId: m.envoi_id as string, ...(m.approbation_id === null ? {} : { approbationId: m.approbation_id as string }),
  emisLe: depuisHorodatage(m.emis_le), recuLe: depuisHorodatage(m.recu_le),
  ajouts: m.ajouts as number, modifications: m.modifications as number, retraits: m.retraits as number, contenu: contenu.toString('base64'),
  };
};

/** Les publications de numéro plus grand que `depuis` (`03` § 7.3), ou 503 `base`. */
export async function lireJournal(ctx: { base: Base; source: string; journal: Pick<Journal, 'info'> }, depuis: number, o: { borne?: number } = {}): Promise<JournalLu | Refus> {
  try {
    return await avecConnexion(ctx.base, async (s) => {
      await s.requete('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const metas = await s.requete(META, [ctx.source, depuis]);
      const retenues = couper(metas, o.borne ?? ENVOI_COMPRESSE_MAX);
      const dernier = retenues.at(-1)?.numero;
      const contenus = new Map<unknown, Buffer>();
      if (dernier !== undefined) for (const l of await s.requete(CONTENUS, [ctx.source, depuis, dernier])) contenus.set(l.numero, l.contenu as Buffer);
      await s.requete('COMMIT');
      return { v: 1 as const, publications: retenues.map((m) => enPublication(m, contenus)), suite: metas.length > retenues.length };
    }, { delai: DELAI_LECTURE });
  } catch (e) {
    if (!(e instanceof ErreurBase)) throw e;
    // Le message d'une `ErreurBase` ne porte que le motif, le numéro et le code (`connexion.ts`).
    ctx.journal.info(`[publication] journal depuis ${depuis} : la base ne se lit pas (${e.message}) : 503`);
    return refus('base');
  }
}

/** L'export de l'instantané servi (`03` § 7.3, PR07-D31), ou 503 `rien-a-servir`. */
export function lireExport(ctx: { service: { courant(): Instantane | null } }): ExportLu | Refus {
  const c = ctx.service.courant();
  if (c === null) return refus('rien-a-servir');
  const x = ecrireExport(c.lignes);
  if (x.empreinte !== c.empreinte) throw new Error(`export : l’empreinte des lignes de l’instantané n° ${c.numero} ne correspond pas à la sienne`);
  return { octets: x.compresse, numero: c.numero, empreinte: c.empreinte };
}
