/**
 * Racine du site que lisent les tests d'après construction : `rendu/`, écrit par
 * `npm run rendu` (PR sans données, tranche 4, 31/12/2026) — les pages que sert le
 * vrai serveur de la V2 sur le corpus d'exemple, et les fichiers du build.
 *
 * Ce qui peut surprendre : sans rendu, `distRoot` lève. Ces tests se sautaient
 * faute de build, et un contrôle sauté passait pour vert.
 *
 * raccourci : un rendu plus ancien que le code n'est pas détecté. Plafond : le
 * test juge alors les pages d'avant. Remède : relancer `npm run rendu`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function distRoot(racine: string = process.cwd()): string {
  const rendu = resolve(racine, 'rendu');
  if (existsSync(resolve(rendu, 'index.html'))) return rendu;
  throw new Error(`Aucun rendu dans ${rendu} : lancer « npm run rendu » avant les tests d’après construction.`);
}
