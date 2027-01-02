/**
 * Les purges des journaux de la publication (`04` § 4 ; plan PR-07 § 4.4.4, la table P0 à P8 du
 * § 19.3.1 ; PR07-D25, D109 à D111) : `envois` et `refus_par_heure` après 30 jours, `quarantaine`
 * après 7 ; `publications` n'est jamais purgée (DV-06 B). `lancement.ts` les crée avec une
 * publication configurée, et les arrête avec elle.
 *
 * Choix qui peuvent surprendre (PR-07-4, 18/11) :
 * - PR07-D109 : le premier tour part dès la création, par la minuterie ; il ne purge que si
 *   `publicationsPermises()` (les migrations faites : au premier déploiement, les tables
 *   n'existent pas encore), sinon il revient dans 30 s (`NOUVEL_ESSAI`), sans ligne de journal ;
 *   un tour fait, réussi ou non, fixe le suivant à 24 h ; chaque tour se replanifie à sa fin,
 *   jamais pendant ;
 * - PR07-D110 : par lots, `DELETE … WHERE <date> < ? ORDER BY <clé> LIMIT n`, chacun validé seul
 *   (autocommit), tant qu'un lot est plein, 1 000 lots au plus par table et par tour : sans index
 *   sur `le`, un seul `DELETE` verrouillerait toute la table pendant sa durée, et `noter`,
 *   `verser` et la quarantaine l'attendraient ; la borne compare par `<` strict ;
 * - PR07-D129 (revue 1 de 07-4, R-3) : `envois` et `quarantaine` n'ont pas d'index sur `le`, et un
 *   lot qui trouve moins de `n` lignes parcourrait toute la clé sous verrou (REPEATABLE READ) : leur
 *   plus grand `id` sous la borne se lit d'abord, sans verrou (`SELECT MAX(id)`, une lecture
 *   cohérente), et chaque lot est un intervalle de la clé, `id <= m AND le < ?` ; `le < ?` reste, si
 *   bien qu'une ligne récente d'`id` plus petit (deux `noter` croisés, une horloge qui recule) ne
 *   part jamais. Rien sous la borne : aucun `DELETE`. `refus_par_heure` est déjà bornée par sa clé ;
 * - PR07-D130 (R-5) : après 1 000 lots pleins, une sonde (`SELECT 1 … LIMIT 1`, sans verrou) dit
 *   s'il reste une ligne ; le plafond ne se dit que dans ce cas ;
 * - PR07-D111 : une table en échec se dit au journal (la table, le motif d'une `ErreurBase`), les
 *   autres sont purgées quand même, et le tour ne rejette jamais ; la ligne des comptes (les
 *   sommes des lignes retirées) n'est écrite que si au moins une ligne est partie ; un journal
 *   qui lève passe la main à la console (`signaler`, F2).
 */
import { avecConnexion, ErreurBase, horodatage } from '../bdd/connexion.ts';
import type { Base } from '../bdd/connexion.ts';
import { NOUVEL_ESSAI } from '../catalogue/service.ts';
import type { Journal, Minuteries } from '../catalogue/service.ts';
import { signaler } from './routes.ts';

const JOUR = 24 * 3_600_000;
/** La période des purges, et le plafond de lots par table et par tour (PR07-D110). */
export const PERIODE_PURGES = JOUR;
export const LOTS_MAX = 1_000;
/**
 * Les tables purgées : la date comparée, l'ordre de la clé, la durée gardée, la taille d'un lot ; `parId`,
 * une table dont la date n'est pas indexée, ses lots bornés par son `id` (PR07-D129).
 */
const PURGES = [
  { table: 'envois', date: 'le', ordre: 'id', duree: 30 * JOUR, lot: 10_000, parId: true },
  { table: 'refus_par_heure', date: 'heure', ordre: 'heure, motif', duree: 30 * JOUR, lot: 10_000, parId: false },
  // Des LONGBLOB jusqu'à 8 Mio chacun : des lots de 100.
  { table: 'quarantaine', date: 'le', ordre: 'id', duree: 7 * JOUR, lot: 100, parId: true },
] as const;

export interface OptionsPurges {
  base: Base;
  service: { publicationsPermises(): boolean };
  maintenant: () => number;
  minuteries: Minuteries;
  journal: Journal;
}

export function planifierPurges(o: OptionsPurges): { arreter(): void } {
  let arrete = false;
  let annuler!: () => void;

  /** Une table, par lots ; rend les lignes retirées, celles des lots validés avant une erreur comprises. */
  async function purger(p: (typeof PURGES)[number]): Promise<number> {
    let lignes = 0;
    try {
      const borne = horodatage(new Date(o.maintenant() - p.duree));
      // Les noms viennent de PURGES, jamais d'une entrée ; les bornes passent par les `?`.
      await avecConnexion(o.base, async (s) => {
        let filtre = `${p.date} < ?`;
        let valeurs: unknown[] = [borne];
        if (p.parId) {
          const [l] = await s.requete(`SELECT MAX(id) AS m FROM ${p.table} WHERE ${p.date} < ?`, [borne]);
          if (l.m === null) return;
          filtre = `id <= ? AND ${p.date} < ?`;
          valeurs = [l.m, borne];
        }
        const sql = `DELETE FROM ${p.table} WHERE ${filtre} ORDER BY ${p.ordre} LIMIT ${p.lot}`;
        for (let lots = 1; ; lots += 1) {
          const n = await s.modifier(sql, valeurs);
          lignes += n;
          if (n < p.lot || arrete) return;
          if (lots === LOTS_MAX) {
            const reste = await s.requete(`SELECT 1 AS reste FROM ${p.table} WHERE ${filtre} LIMIT 1`, valeurs);
            if (reste.length > 0) signaler(o.journal, `[publication] purge de ${p.table} : plafond de ${LOTS_MAX} lots atteint, la suite au tour suivant`, { lignes });
            return;
          }
        }
      });
    } catch (e) {
      const quoi = e instanceof ErreurBase ? `la base refuse (${e.motif}) ; les lots validés restent, la suite au tour suivant` : 'erreur inattendue';
      signaler(o.journal, `[publication] purge de ${p.table} : ${quoi}`, e);
    }
    return lignes;
  }

  /** Un tour (§ 19.3.1) : le délai du suivant. */
  async function tour(): Promise<number> {
    if (!o.service.publicationsPermises()) return NOUVEL_ESSAI;
    const comptes: string[] = [];
    let total = 0;
    for (const p of PURGES) {
      if (arrete) return PERIODE_PURGES;
      const n = await purger(p);
      comptes.push(`${n} ${p.table}`);
      total += n;
    }
    if (total > 0) {
      try {
        o.journal.info(`[publication] purges : ${comptes.join(', ')}`);
      } catch (e) {
        signaler(o.journal, `[publication] purges : la ligne des comptes ne s’écrit pas (${comptes.join(', ')})`, e);
      }
    }
    return PERIODE_PURGES;
  }

  const planifier = (ms: number): void => {
    annuler = o.minuteries.planifier(ms, async () => {
      let suivant = PERIODE_PURGES;
      try {
        suivant = await tour();
      } catch (e) {
        // Un rejet non tenu arrêterait le processus (PR07-D85) : le défaut au journal, le tour suivant dans 24 h.
        signaler(o.journal, '[publication] purges : erreur inattendue du tour', e);
      }
      if (!arrete) planifier(suivant);
    });
  };
  planifier(0);
  return {
    arreter() {
      arrete = true;
      annuler();
    },
  };
}
