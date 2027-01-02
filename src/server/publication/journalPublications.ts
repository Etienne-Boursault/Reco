/**
 * Les deux traces qu'`appliquer` écrit dans la base (`02` § 9, `04` § 4 ; plan PR-07 § 4.2.1) :
 * la ligne de `publications`, dans la transaction (étape 8) ; la quarantaine, après le ROLLBACK
 * d'un écart, dans une transaction à elle, sur la même connexion.
 *
 * Choix qui peuvent surprendre (PR-07-2, 17/11) : `contenu` est `compresser(octets décompressés du
 * corps)`, approbation et événements compris, et `octets` sa taille (PR07-D15) ; les comptes d'un
 * lot sont son `resume` vérifié, ceux d'un renvoi complet les lignes posées et retirées (PR07-D14) ;
 * `approbation_id` est `NULL` sans approbation (une remise) ; `source_id` est la source du site,
 * qu'`appliquer` a comparée à celle du corps à l'étape 0 (PR07-D68).
 */
import type { Buffer } from 'node:buffer';
import { compresser } from '../../lib/catalog/plafonds.ts';
import type { EnveloppeEnvoi } from '../../lib/catalog/enveloppe.ts';
import type { CorpsRecu } from '../../lib/catalog/schemaEnvoi.ts';
import { horodatage } from '../bdd/connexion.ts';
import type { Session } from '../bdd/connexion.ts';

export interface Comptes { ajouts: number; modifications: number; retraits: number }

/** La ligne de `publications` de l'envoi appliqué, sous la source du site, exactement les colonnes de `02` § 9. */
export async function ecrireJournal(
  s: Session, source: string, e: { enveloppe: EnveloppeEnvoi; corps: CorpsRecu; octets: Buffer }, comptes: Comptes, recuLe: Date,
): Promise<void> {
  const { enveloppe: env, corps } = e;
  const contenu = compresser(e.octets);
  await s.requete(
    'INSERT INTO publications (source_id, numero, type, motif, base_numero, base_empreinte, empreinte, cle_id, envoi_id, approbation_id, '
    + 'emis_le, recu_le, ajouts, modifications, retraits, octets, contenu) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      source, corps.apres.numero, corps.type, env.motif, corps.base.numero, corps.base.empreinte, corps.apres.empreinte, env.cleId,
      env.envoiId, corps.approbation?.approbationId ?? null, horodatage(new Date(env.emisLe)), horodatage(recuLe),
      comptes.ajouts, comptes.modifications, comptes.retraits, contenu.length, contenu,
    ],
  );
}

/** La quarantaine d'un envoi refusé pour écart ou règles, dans sa propre transaction. */
export async function ecrireQuarantaine(s: Session, motif: 'ecart' | 'regles', envoiId: string, octets: Buffer, le: Date): Promise<void> {
  await s.requete('START TRANSACTION');
  await s.requete('INSERT INTO quarantaine (le, motif, envoi_id, contenu) VALUES (?, ?, ?, ?)', [horodatage(le), motif, envoiId, compresser(octets)]);
  await s.requete('COMMIT');
}
