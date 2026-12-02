/**
 * Ce que les pages `/bord` lisent sur le disque : le dernier résumé reçu de la
 * chaîne et les clics d'Étienne (décision du 2026-12-01, tableau de bord sur le
 * site ; ADR 0056).
 *
 * Aucune lecture n'est refaite ici : `lireResumeGarde` (revalide le résumé) et
 * `lire` (les clics) sont celles que les adresses d'envoi et de clic utilisent.
 * Ce module ne fait qu'y ajouter ce que la page doit dire.
 *
 * F22 : un fichier absent ou illisible se dit « inconnu », jamais « vide » ni
 * « aucun » ; la page ne peut donc pas confondre « rien reçu » avec « rien à
 * faire ».
 *
 * PÉRIMÉ : au-delà de 2 h 30 sans nouvel envoi (la chaîne passe toutes les 2 h
 * au plus), les données restent affichées mais la page les dit périmées.
 */
import { ONGLETS } from '../../server/bord-action.mjs';
import { lire as lireActions } from './actions.mjs';
import { lireResumeGarde } from './resume-garde.mjs';

/** Âge au-delà duquel un résumé est dit périmé. */
export const PERIME_APRES_MS = 150 * 60 * 1000;

/** Les cinq onglets, dans l'ordre d'affichage : clé, adresse (celle des clics) et nom. */
export const ONGLETS_BORD: { cle: string; chemin: string; libelle: string }[] = [
  { cle: 'general', libelle: 'Général' },
  { cle: 'audience', libelle: 'Audience' },
  { cle: 'a-faire', libelle: 'À faire' },
  { cle: 'episode', libelle: 'Épisode et réseaux' },
  { cle: 'marche', libelle: 'Marche' },
].map((o) => ({ ...o, chemin: ONGLETS[o.cle as keyof typeof ONGLETS] }));

/** L'onglet d'un morceau d'adresse (`undefined` = `/bord`), ou `null` s'il n'existe pas. */
export function ongletDe(morceau: string | undefined) {
  const chemin = morceau ? `/bord/${morceau}` : '/bord';
  return ONGLETS_BORD.find((o) => o.chemin === chemin) ?? null;
}

/** Le résumé reçu : jamais « vide ». `raison` distingue « rien reçu » de « illisible ». */
export type EtatResume =
  | { etat: 'inconnu'; raison: 'absent' | 'illisible' }
  | { etat: 'recu'; resume: any; genere: string; perime: boolean };

export function lireTableau(racine: string, maintenant: Date = new Date()) {
  const garde = lireResumeGarde(racine);
  let resume: EtatResume;
  if (garde.etat === 'ok' && garde.resume) {
    const { genere } = garde.resume as { genere: string };
    resume = { etat: 'recu', resume: garde.resume, genere, perime: maintenant.getTime() - Date.parse(genere) > PERIME_APRES_MS };
  } else {
    resume = { etat: 'inconnu', raison: garde.etat === 'absent' ? 'absent' : 'illisible' };
  }
  return { resume, actions: lireActions(racine) };
}
