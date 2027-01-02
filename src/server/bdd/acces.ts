/**
 * Ce que le service du catalogue demande à la base (`AccesBase`,
 * `src/server/catalogue/service.ts`), par les seules portes de PR-04a :
 * `migrer`, `avecConnexion` et `lirePublication` (plan PR-04 § 5.2, § 5.4 et
 * § 5.6). Une panne attendue (`ErreurBase`, `ErreurMigration`) est rendue, avec
 * son motif ; toute autre exception est un défaut du code, et remonte (F4).
 *
 * Choix qui peuvent surprendre :
 * - la seconde ne lit que la ligne d'état, hors transaction :
 *   `SELECT numero, empreinte FROM publication_etat WHERE source_id = ?`
 *   (§ 5.6) ; un numéro ou une empreinte illisibles valent une erreur (R1,
 *   § 16, point 4), par la forme d'un point des envois (`POINT`, F2) ;
 * - PR04-D72 (16/11) : une migration qui échoue à l'étape « connexion »
 *   (prise de la connexion, session refusée) dit la base injoignable ; toute
 *   autre étape, la migration en échec ;
 * - ce module vit dans `bdd/`, hors des modules du catalogue, pour que
 *   ceux-ci ne tirent jamais `mysql2` (SQL-18, tour 2 de PR-04b-1).
 */
import { POINT } from '../../lib/catalog/schemaEnvoi.ts';
import type { AccesBase, LecturePublication, LigneEtat, ResultatMigrer } from '../catalogue/service.ts';
import { ErreurMigration, migrer, MIGRATIONS } from '../publication/migrations/index.ts';
import type { Migration } from '../publication/migrations/index.ts';
import { avecConnexion, ErreurBase } from './connexion.ts';
import type { Base } from './connexion.ts';
import { lirePublication } from './lecture.ts';

export const SQL_LIGNE_ETAT_SEULE = 'SELECT numero, empreinte FROM publication_etat WHERE source_id = ?';

/** La panne attendue rendue ; toute autre exception remonte. */
async function rendre<T>(p: Promise<T>, panne: (e: ErreurBase) => T): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (!(e instanceof ErreurBase)) throw e;
    return panne(e);
  }
}

/** L'accès du service à la base de `source`. */
export function accesBase(base: Base, source: string, migrations: readonly Migration[] = MIGRATIONS): AccesBase {
  return {
    async migrer(): Promise<ResultatMigrer> {
      try {
        return { statut: (await migrer(base, migrations, source)).statut };
      } catch (e) {
        if (!(e instanceof ErreurMigration)) throw e;
        return { statut: e.etape === 'connexion' ? 'injoignable' : 'echec', motif: e.message };
      }
    },
    lireEtat(): Promise<LigneEtat> {
      return rendre<LigneEtat>(avecConnexion(base, async (s): Promise<LigneEtat> => {
        const [l] = await s.requete(SQL_LIGNE_ETAT_SEULE, [source]);
        if (l === undefined) return { statut: 'aucune' };
        if (!POINT.shape.numero.safeParse(l.numero).success) return { statut: 'erreur', motif: 'ligne d’état illisible : numéro' };
        if (!POINT.shape.empreinte.safeParse(l.empreinte).success) return { statut: 'erreur', motif: 'ligne d’état illisible : empreinte' };
        return { statut: 'lue', numero: l.numero as number, empreinte: l.empreinte as string };
      }), (e) => ({ statut: 'erreur', motif: e.message }));
    },
    lirePublication(): Promise<LecturePublication> {
      return rendre<LecturePublication>(lirePublication(base, source), (e) => ({ statut: 'erreur', motif: e.message }));
    },
  };
}
