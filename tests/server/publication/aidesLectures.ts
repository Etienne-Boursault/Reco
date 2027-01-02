/**
 * Les aides des tests des lectures (PR-07-4, plan PR-07 § 19) : le contexte
 * d'`etat` sur un banc d'`appliquer` (son dossier de données, son faux
 * service), avec ce que le service rend en plus (`courant()`, `etat()`) et le
 * contexte des lectures (catalogue fermé, `buildId`, la mesure) ; et un
 * instantané construit par la vraie règle (`construireInstantane`).
 */
import { empreinte } from '../../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../../src/lib/catalog/reglesPublication.ts';
import { construireInstantane } from '../../../src/server/catalogue/instantane.ts';
import type { Instantane } from '../../../src/server/catalogue/instantane.ts';
import type { Etat } from '../../../src/server/catalogue/service.ts';
import type { ContexteEtat, ContexteLecture } from '../../../src/server/publication/etat.ts';
import type { Banc } from '../../bdd/aidesAppliquer.ts';
import { SRC } from '../../catalog/lignesFixture.ts';
import { contexte } from './aidesGuichet.ts';

/** Ce que le faux service rend en plus de celui du banc. */
export interface ServiceLu { courant: Instantane | null; etat: Etat }

export const LECTURE: ContexteLecture = { ferme: false, buildId: '0123456789ab', mesure: null, mesureMalFormee: false };

/** Le contexte d'`etat` sur le banc `b` ; `vu` se change d'un appel à l'autre. */
export function contexteEtat(b: Banc, plus: Partial<ContexteEtat> = {}, vu: ServiceLu = { courant: null, etat: { etat: 'ok', causes: [] } }): ContexteEtat {
  return {
    base: b.ctx.base, source: b.ctx.source, modele: b.ctx.modele, donnees: b.ctx.donnees, limites: contexte().limites, lecture: LECTURE, journal: b.ctx.journal,
    service: { ...b.ctx.service, courant: () => vu.courant, etat: () => vu.etat },
    ...plus,
  };
}

/** L'instantané de `l` au numéro voulu, construit par la règle du service. */
export function instantaneDe(l: Lignes, numero: number, origine: 'base' | 'copie' = 'base'): Instantane {
  const c = construireInstantane(origine, { source: SRC, numero, empreinte: empreinte(l) }, { lignes: l }, { maintenant: () => 0, publieLe: '2026-11-17T11:00:00.000Z' });
  if (c.statut !== 'construit') throw new Error(`instantaneDe : refusé (${c.motif})`);
  return c.instantane;
}
