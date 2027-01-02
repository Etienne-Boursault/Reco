/**
 * Garde de la famille F31 (`docs/capitalisation-constats.md`) : une liste coupée de /bord dit « + 1 autre
 * page », jamais « + 1 autres pages ». La faute est revenue deux fois (le 2/12/2026, sur les liens morts puis
 * sur les pages les plus vues), chaque fois dans une phrase écrite à la main : toute phrase « + N autres »
 * passe par `plusDAutres`, qui accorde « autre » et le nom avec le nombre.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { plusDAutres } from '../../src/lib/bord/lecture';

const DOSSIER = join(process.cwd(), 'src', 'components', 'bord');
// « + {n} autres », « + ${n} autres » : un nombre suivi d'« autres » écrit en dur, sans accord.
const EN_DUR = /\+ \$?\{[^}]+\} autres/;

describe('« + N autres » dans les onglets de /bord', () => {
  it('aucune phrase écrite à la main : toutes passent par plusDAutres', () => {
    // raccourci : les composants arrivent aux tranches T6 à T10 de BV-3 ; sans le dossier, il n'y a rien à garder, la garde joue dès qu'il existe.
    const fautes = (existsSync(DOSSIER) ? readdirSync(DOSSIER) : [])
      .filter((nom) => nom.endsWith('.astro'))
      .flatMap((nom) =>
        readFileSync(join(DOSSIER, nom), 'utf8')
          .split('\n')
          .map((ligne, i) => ({ ligne, ou: `${nom}:${i + 1}` }))
          .filter(({ ligne }) => EN_DUR.test(ligne))
          .map(({ ou }) => ou),
      );
    expect(fautes).toEqual([]);
  });

  it('le motif voit bien les deux formes en dur', () => {
    expect(EN_DUR.test('<span>+ {coupees} autres lignes</span>')).toBe(true);
    expect(EN_DUR.test('` + ${n - m} autres fiches`')).toBe(true);
    expect(EN_DUR.test("{plusDAutres(n, 'page', 'pages')}")).toBe(false);
  });

  it('plusDAutres accorde au singulier et au pluriel', () => {
    expect(plusDAutres(1, 'page', 'pages')).toBe('+ 1 autre page');
    expect(plusDAutres(2, 'page', 'pages')).toBe('+ 2 autres pages');
    expect(plusDAutres(1)).toBe('+ 1 autre');
  });
});
