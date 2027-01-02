/**
 * Les vecteurs figés du JSON canonique, de l'empreinte, de la clé d'un lien et
 * de `lotSha256` (`annexes/vecteurs-json-canonique.md`), copiés dans le dépôt
 * par PR-03a (PR03-D3, D4), et Git qui ne touche pas à leurs octets (PR03-D29).
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fichier = (nom: string): string => fileURLToPath(new URL(`../../src/lib/catalog/${nom}`, import.meta.url));
const sha256 = (chemin: string): string => createHash('sha256').update(readFileSync(chemin)).digest('hex');

describe('VECTEURS : les fichiers du dépôt', () => {
  // Relevés sur `annexes/mesures-l/vecteurs.json` et `vecteurs-lot.json` au moment de la copie, le 15/11.
  it('VECTEURS : vecteurs-canonique.json est la copie octet pour octet de l’annexe', () => {
    expect(sha256(fichier('vecteurs-canonique.json'))).toBe('65a947a32aa32da65c0c2ab50a3159aeed08515566e1c49c7838a8e827e786c6');
  });

  it('VECTEURS : vecteurs-lot.json est la copie octet pour octet de l’annexe', () => {
    expect(sha256(fichier('vecteurs-lot.json'))).toBe('ee7d91ea00d5a3d1b9d41be5225159ecd50ef0f4b4ada20e57dbd8c54a91b3a0');
  });

  it('PR03-D29 : Git ne convertit pas les fins de ligne des deux fichiers (text: unset)', () => {
    const r = spawnSync('git', ['check-attr', 'text', '--', 'src/lib/catalog/vecteurs-canonique.json',
      'src/lib/catalog/vecteurs-lot.json'], { cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual([
      'src/lib/catalog/vecteurs-canonique.json: text: unset',
      'src/lib/catalog/vecteurs-lot.json: text: unset',
    ]);
  });
});
