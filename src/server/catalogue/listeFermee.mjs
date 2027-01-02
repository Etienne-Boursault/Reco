/**
 * La liste fermée de `03` § 8.5 : les seuls fichiers qu'un serveur de la V2
 * sert depuis le disque (plan PR-05 § 5.1 et § 5.3, PR05-D21, PR05-D37,
 * PR05-D39).
 *
 * Pour la V2, une page du catalogue ne vient jamais d'un fichier : un fichier
 * de la V1 resté sur le disque masquerait la page rendue sur la publication
 * (L-10). Seuls se servent depuis le dossier client du build `_astro/…`,
 * `credits/…`, `icons/…`, `vignettes/…`, `favicon.svg` et `robots.txt`.
 *
 * Une seule liste, deux usages (F2, GAR-4) :
 * - `estListeFermee`, par `traiter` (`serveur.mjs`), sur le chemin RÉSOLU du
 *   fichier, relatif au dossier client (PR05-D37) : `/icons/%2e%2e/x/` passe
 *   le préfixe brut, mais se résout hors de `icons/`, et n'est pas servi ;
 * - `gardeListeFermee`, à la fin d'un build de la V2 (`astro:build:done`,
 *   `routesDuBuild.mjs`) : « ce build échoue s'il écrit l'un d'eux en
 *   fichier » (`03` § 8.5). Le message nomme les fautifs, triés, dix au plus,
 *   puis leur nombre.
 *
 * Choix qui peuvent surprendre :
 * - PR05-D9 : `version.txt`, écrit par la commande de build de l'hébergeur
 *   après la garde, n'est pas dans la liste : il n'est jamais servi ;
 * - un préfixe seul (`icons/`) n'est pas un fichier : il faut un nom après lui ;
 * - `vignettes/` n'y est que pour la garde du build, qui copie encore
 *   `public/vignettes/` : `fichierPour` n'en sert rien (31/12/2026).
 */
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Les dossiers de la liste fermée, relatifs au dossier client. */
export const DOSSIERS_LISTE_FERMEE = Object.freeze(['_astro/', 'credits/', 'icons/', 'vignettes/']);
/** Les fichiers de la liste fermée, relatifs au dossier client. */
export const FICHIERS_LISTE_FERMEE = Object.freeze(['favicon.svg', 'robots.txt']);
/** Le nombre de fautifs que le message de la garde cite (GAR-3). */
export const FAUTIFS_CITES = 10;

/** Un chemin relatif aux séparateurs ramenés à `/` (F13). */
export const versBarres = (chemin) => String(chemin).split(sep).join('/').split('\\').join('/');

/** Vrai si `cheminRelatif` (relatif au dossier client) est dans la liste fermée. */
export function estListeFermee(cheminRelatif) {
  const c = versBarres(cheminRelatif);
  if (FICHIERS_LISTE_FERMEE.includes(c)) return true;
  return DOSSIERS_LISTE_FERMEE.some((d) => c.startsWith(d) && c.length > d.length);
}

/** Le chemin d'un fichier résolu, relatif à `racine`, aux séparateurs `/`. */
export const relatifA = (racine, chemin) => versBarres(relative(racine, chemin));

/** Tous les fichiers sous `dossier`, relatifs à lui, aux séparateurs `/`. */
export function fichiersSous(dossier) {
  return readdirSync(dossier, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relatifA(dossier, join(e.parentPath, e.name)));
}

/** Lève si un fichier hors de la liste fermée est dans `fichiers` ; le message les nomme. */
export function gardeListeFermee(fichiers) {
  const fautifs = fichiers.map(versBarres).filter((f) => !estListeFermee(f)).sort();
  if (fautifs.length === 0) return;
  const cites = fautifs.slice(0, FAUTIFS_CITES).join(', ');
  const suite = fautifs.length > FAUTIFS_CITES ? ', …' : '';
  throw new Error(`[liste fermée] le build de la V2 a écrit ${fautifs.length} fichier(s) hors de la liste fermée de 03 § 8.5 (une page du catalogue doit être rendue à la demande) : ${cites}${suite}`);
}
