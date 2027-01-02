/**
 * L'écriture atomique des fichiers du tableau de bord (`actions.json`,
 * `resume.json`) : fichier temporaire, `fsync`, puis renommage
 * (revue de BV-2, 2026-12-07). Sans `fsync` avant le renommage, une coupure de
 * courant peut laisser, après redémarrage, un fichier du bon nom mais vide ou
 * tronqué : le renommage est durable avant les données. Même façon de faire que
 * `signalements.mjs` et `reports/storage.ts`.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Écrit `texte` dans `chemin` : le dossier est créé au besoin, le fichier est entier ou absent. */
export function ecrireAtomique(chemin, texte) {
  mkdirSync(dirname(chemin), { recursive: true });
  const tmp = `${chemin}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, texte, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, chemin);
}
