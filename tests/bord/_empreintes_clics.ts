/**
 * La table de cas de l'identifiant d'un clic du `/bord` et de la forme de sa cible, et la fixture qu'elle produit
 * (BV-4b-1, T2, constat 8 de la relecture du plan, 9/12/2026 ; F1, F13).
 *
 * `empreinte` et `cibleValide` de `src/lib/bord/actions.mjs` décident de ce que le site accepte : `tools/bord_clics.py`
 * doit rendre les mêmes identifiants (sinon le site ne reconnaît aucun rapport de la chaîne) et refuser ce que le clic
 * refuse. Les valeurs de la fixture sont donc rendues par le vrai code du site, jamais écrites à la main.
 * `fixture()` rend le texte exact de `tests/fixtures/bord/empreintes-clics.json` ; `empreinteClic.test.ts` l'écrit
 * (`RECO_FIXTURES_ECRIRE=1`) ou le compare, octet pour octet.
 *
 * Ce fichier n'importe pas vitest : un script le lance seul pour obtenir la fixture.
 */
// @ts-expect-error — module `.mjs` sans déclaration de types
import { cibleValide, empreinte } from '../../src/lib/bord/actions.mjs';

/** Deux couples dont la concaténation est la même (« a »+« bc », « ab »+« c ») : seul le séparateur les distingue. */
export const EMPREINTES: Array<{ nom: string; type: string; cible: string }> = [
  { nom: 'guid ordinaire', type: 'youtube-fait', cible: 'episode-42' },
  { nom: 'adresse', type: 'retirer-lien', cible: 'https://example.org/a' },
  { nom: 'séparateur : a + bc', type: 'a', cible: 'bc' },
  { nom: 'séparateur : ab + c', type: 'ab', cible: 'c' },
  { nom: 'cible vide', type: 'youtube-fait', cible: '' },
  { nom: 'accents', type: 'youtube-fait', cible: 'épisode « é » à la une' },
  { nom: 'emoji (paire de substitution)', type: 'youtube-fait', cible: '😀 épisode' },
  { nom: 'cible longue', type: 'retirer-lien', cible: `https://example.org/${'a'.repeat(480)}` },
];

export const CIBLES: Array<{ nom: string; type: string; cible: string }> = [
  { nom: 'guid ordinaire', type: 'youtube-fait', cible: 'episode-42' },
  { nom: 'guid de 120 unités', type: 'youtube-fait', cible: 'g'.repeat(120) },
  { nom: 'guid de 121 unités', type: 'youtube-fait', cible: 'g'.repeat(121) },
  { nom: 'guid de 60 emoji (120 unités UTF-16)', type: 'youtube-fait', cible: '😀'.repeat(60) },
  { nom: 'guid de 61 emoji (122 unités UTF-16)', type: 'youtube-fait', cible: '😀'.repeat(61) },
  { nom: 'guid vide', type: 'youtube-fait', cible: '' },
  { nom: 'guid avec caractère de contrôle', type: 'youtube-fait', cible: 'a\u0001b' },
  { nom: 'guid avec DEL', type: 'youtube-fait', cible: 'a\u007fb' },
  { nom: 'adresse https', type: 'retirer-lien', cible: 'https://example.org/a' },
  { nom: 'adresse http', type: 'retirer-lien', cible: 'http://example.org/a' },
  { nom: 'adresse en majuscules', type: 'retirer-lien', cible: 'HTTPS://EXAMPLE.ORG/A' },
  { nom: 'adresse ftp', type: 'retirer-lien', cible: 'ftp://example.org/a' },
  { nom: 'adresse sans schéma', type: 'retirer-lien', cible: 'example.org/a' },
  { nom: 'adresse javascript', type: 'retirer-lien', cible: 'javascript:alert(1)' },
  { nom: 'schéma seul', type: 'retirer-lien', cible: 'https://' },
  { nom: 'adresse de 500 unités', type: 'retirer-lien', cible: `https://example.org/${'a'.repeat(480)}` },
  { nom: 'adresse de 501 unités', type: 'retirer-lien', cible: `https://example.org/${'a'.repeat(481)}` },
  { nom: 'adresse avec caractère de contrôle', type: 'retirer-lien', cible: 'https://example.org/a\u0001' },
  { nom: 'type inconnu', type: 'autre', cible: 'x' },
];

/** Le texte exact de `tests/fixtures/bord/empreintes-clics.json` : valeurs rendues par le code du site, non ASCII échappé. */
export function fixture(): string {
  const empreintes = EMPREINTES.map((c) => ({ ...c, empreinte: empreinte(c.type, c.cible) as string }));
  const cibles = CIBLES.map((c) => ({ ...c, valide: cibleValide(c.type, c.cible) as boolean }));
  const brut = JSON.stringify({ empreintes, cibles }, null, 2);
  return `${brut.replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;
}
