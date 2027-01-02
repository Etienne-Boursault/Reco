/**
 * Le dernier résumé reçu de la chaîne : `tools/output/bord-site/resume.json`
 * (décision du 2026-12-01, tableau de bord sur le site).
 *
 * Le fichier est écrit par `POST /api/bord/resume` (`server/bord-envoi.mjs`) et
 * relu par les clics (`server/bord-action.mjs`, qui n'accepte qu'une cible que
 * ce résumé liste) et par les pages. Le chemin se calcule sous une RACINE
 * passée en paramètre : rien n'est codé en dur, et les tests donnent un
 * dossier temporaire, jamais le vrai.
 *
 * LECTURE
 * -------
 * Trois états, jamais confondus : `absent` (aucun envoi encore reçu),
 * `ok` (le résumé, REVALIDÉ par `validerResume` : un fichier édité à la main
 * ou écrit par une version plus ancienne du contrat n'est pas cru sur parole)
 * et `inconnu` (son JSON est invalide ou il ne passe plus la validation).
 * L'appelant décide : l'envoi remplace un gardé illisible, un clic refuse.
 * Une erreur de lecture du système de fichiers (autre que « absent ») n'est
 * pas `inconnu` : elle est relancée, et les gestionnaires répondent 503.
 *
 * ÉCRITURE
 * --------
 * Atomique : fichier temporaire, `fsync`, puis renommage (`ecriture.mjs`), pour qu'une coupure ne laisse
 * jamais un résumé tronqué que les pages liraient. raccourci : un seul
 * processus Node sert le site (comme `actions.mjs`) ; sans verrou, deux
 * envois simultanés se suivraient dans l'ordre de leur écriture.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ecrireAtomique } from './ecriture.mjs';
import { validerResume } from './resume-recu.mjs';

/** Le chemin du fichier sous la racine. */
export const cheminResume = (racine) => join(racine, 'tools', 'output', 'bord-site', 'resume.json');

/**
 * `{ etat: 'absent' }`, `{ etat: 'ok', resume }` ou `{ etat: 'inconnu' }` (JSON invalide ou résumé refusé).
 * Une erreur de lecture du système de fichiers autre que « absent » (EIO, EMFILE, EBUSY…) est une panne
 * passagère, pas un fichier abîmé : elle est relancée, et l'appelant la range avec les pannes du disque (503).
 * Un défaut du validateur (une erreur autre qu'un refus) est relancé aussi : l'appelant répond 500.
 */
export function lireResumeGarde(racine) {
  let texte;
  try {
    texte = readFileSync(cheminResume(racine), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { etat: 'absent' };
    throw err;
  }
  let brut;
  try {
    brut = JSON.parse(texte);
  } catch {
    return { etat: 'inconnu' };
  }
  // `validerResume` rend `ok: false` pour un résumé refusé et lève pour un défaut du code : celui-là remonte (500), il n'est pas un fichier illisible.
  const valide = validerResume(brut);
  return valide.ok ? { etat: 'ok', resume: valide.resume } : { etat: 'inconnu' };
}

/** Écrit le résumé (déjà validé) de façon atomique. */
export const ecrireResume = (racine, resume) =>
  ecrireAtomique(cheminResume(racine), `${JSON.stringify(resume, null, 2)}\n`);
