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
 * LECTURE (F22)
 * -------------
 * Trois états, jamais confondus : `absent` (aucun envoi encore reçu),
 * `ok` (le résumé, REVALIDÉ par `validerResume` : un fichier édité à la main
 * ou écrit par une version plus ancienne du contrat n'est pas cru sur parole)
 * et `inconnu` (le fichier ne se lit pas ou ne passe plus la validation).
 * L'appelant décide : l'envoi remplace un gardé illisible, un clic refuse.
 *
 * ÉCRITURE
 * --------
 * Atomique : fichier temporaire puis renommage, pour qu'une coupure ne laisse
 * jamais un résumé tronqué que les pages liraient. shortcut : un seul
 * processus Node sert le site (comme `actions.mjs`) ; sans verrou, deux
 * envois simultanés se suivraient dans l'ordre de leur écriture.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { validerResume } from './resume-recu.mjs';

/** Le chemin du fichier sous la racine. */
export const cheminResume = (racine) => join(racine, 'tools', 'output', 'bord-site', 'resume.json');

/** `{ etat: 'absent' }`, `{ etat: 'ok', resume }` ou `{ etat: 'inconnu' }`. */
export function lireResumeGarde(racine) {
  const chemin = cheminResume(racine);
  if (!existsSync(chemin)) return { etat: 'absent' };
  try {
    const valide = validerResume(JSON.parse(readFileSync(chemin, 'utf8')));
    return valide.ok ? { etat: 'ok', resume: valide.resume } : { etat: 'inconnu' };
  } catch {
    return { etat: 'inconnu' };
  }
}

/** Écrit le résumé (déjà validé) de façon atomique. */
export function ecrireResume(racine, resume) {
  const chemin = cheminResume(racine);
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(`${chemin}.tmp`, `${JSON.stringify(resume, null, 2)}\n`, 'utf8');
  renameSync(`${chemin}.tmp`, chemin);
}
