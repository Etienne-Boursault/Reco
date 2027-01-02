/**
 * Les journaux des routes de publication (`04` § 4 ; plan PR-07 § 4.3.4 ;
 * PR07-D24 ; annexe `publication-site.md` § 8) :
 * - `envois` : une ligne par requête scellée, écrite après la réponse, sur une
 *   connexion à elle ; aucune adresse, aucun en-tête, aucun corps ;
 * - `refus_par_heure` : chaque refus non scellé (étapes 1, 1 bis et 2) compte
 *   en mémoire par `(heure UTC tronquée, code)` ; chaque minute, les
 *   compteurs se versent par un `INSERT … ON DUPLICATE KEY UPDATE`, puis se
 *   retirent. Un versement en échec les garde pour la minute suivante.
 *
 * Choix qui peuvent surprendre (PR-07-3, 17/11) :
 * - S5 (v3 du plan) : `envoi_id` vaut `NULL` hors de `FORMATS.envoi` (la
 *   colonne est un `CHAR(22)`) et `octets` vaut `NULL` si `Content-Length`
 *   n'a pas la forme de l'étape 4 (`LONGUEUR`, F2) ou dépasse un `INT` signé :
 *   un refus `formats` ou `fenetre` porte des valeurs que rien n'a contrôlées,
 *   et l'insertion échouerait en mode strict ;
 * - F4 : un échec de l'un ou l'autre journal est une ligne du journal du
 *   serveur, jamais une erreur remontée à la réponse, déjà partie ; l'heure
 *   de la ligne d'`envois` se calcule dans la garde (revue 1 de 07-3a, f6 :
 *   une horloge qui rend `NaN` faisait lever `toISOString` hors du `try`) ;
 * - PR07-D88 : les compteurs vivent dans le processus ; `arreter` annule la
 *   minuterie sans dernier versement (un arrêt perd au plus une minute de
 *   comptes) ;
 * - l'heure s'écrit `AAAA-MM-JJ HH:00:00` dans un `DATETIME` sans fraction
 *   (vérifié en mode strict sur MariaDB 10.11.19, sans avertissement, le
 *   17/11) ; un refus compté pendant un versement reste pour le suivant.
 */
import { FORMATS } from '../../lib/catalog/formes.ts';
import { avecConnexion, horodatage } from '../bdd/connexion.ts';
import type { Base } from '../bdd/connexion.ts';
import type { Journal, Minuteries } from '../catalogue/service.ts';
import { LONGUEUR } from './guichet.ts';

/** Le pas du versement de `refus_par_heure`. */
export const VERSEMENT = 60_000;
const INT_MAX = 2_147_483_647;

/** Une requête scellée, telle que la route la journalise. */
export interface LigneEnvoi {
  action: string;
  issue: 'ok' | 'deja' | 'refus';
  /** Le code de la réponse : `applique`, `deja-applique` ou le code d'erreur. */
  motif: string;
  cleId: string;
  /** L'`envoiId` de l'enveloppe, tel que reçu (un refus `formats` ne l'a pas contrôlé). */
  envoiId: string;
  /** Le `Content-Length` reçu, tel quel. */
  octets: string | undefined;
}
export interface JournalEnvois {
  noter(ligne: LigneEnvoi): Promise<void>;
  compter(motif: string): void;
  verser(): Promise<void>;
  arreter(): void;
}
export interface OptionsJournalEnvois {
  base: Base;
  maintenant: () => number;
  minuteries: Minuteries;
  journal: Journal;
}

/** L'identifiant d'envoi s'il a sa forme, sinon `null` (S5). */
export const envoiIdSur = (texte: string): string | null => (FORMATS.envoi.test(texte) ? texte : null);
const octetsSurs = (texte: string | undefined): number | null =>
  (texte !== undefined && LONGUEUR.test(texte) && Number(texte) <= INT_MAX ? Number(texte) : null);

export function creerJournalEnvois(o: OptionsJournalEnvois): JournalEnvois {
  /** Les compteurs, par `AAAA-MM-JJ HH:00:00|code` (l'heure fait 19 caractères). */
  const comptes = new Map<string, number>();
  let arrete = false;
  let annuler!: () => void;

  async function verser(): Promise<void> {
    if (comptes.size === 0) return;
    const pris = [...comptes];
    const sql = `INSERT INTO refus_par_heure (heure, motif, nombre) VALUES ${pris.map(() => '(?, ?, ?)').join(', ')} ON DUPLICATE KEY UPDATE nombre = nombre + VALUES(nombre)`;
    try {
      await avecConnexion(o.base, (s) => s.requete(sql, pris.flatMap(([k, n]) => [k.slice(0, 19), k.slice(20), n])));
    } catch (e) {
      o.journal.erreur(`[publication] refus_par_heure : le versement de ${pris.length} compteur(s) échoue ; ils sont gardés pour la minute suivante`, e);
      return;
    }
    for (const [k, n] of pris) {
      const reste = (comptes.get(k) as number) - n;
      if (reste === 0) comptes.delete(k);
      else comptes.set(k, reste);
    }
  }
  const planifier = (): void => {
    annuler = o.minuteries.planifier(VERSEMENT, async () => {
      await verser();
      if (!arrete) planifier();
    });
  };
  planifier();

  return {
    async noter(l) {
      const envoiId = envoiIdSur(l.envoiId);
      try {
        const valeurs = [horodatage(new Date(o.maintenant())), l.action, l.issue, l.motif, l.cleId, envoiId, octetsSurs(l.octets)];
        await avecConnexion(o.base, (s) => s.requete('INSERT INTO envois (le, action, issue, motif, cle_id, envoi_id, octets) VALUES (?, ?, ?, ?, ?, ?, ?)', valeurs));
      } catch (e) {
        o.journal.erreur(`[publication] envois : la ligne de l’envoi ${envoiId ?? '(hors forme)'} (${l.action}, ${l.motif}) ne s’écrit pas`, e);
      }
    },
    compter(motif) {
      const cle = `${horodatage(new Date(o.maintenant())).slice(0, 13)}:00:00|${motif}`;
      comptes.set(cle, (comptes.get(cle) ?? 0) + 1);
    },
    verser,
    arreter() {
      arrete = true;
      annuler();
    },
  };
}
