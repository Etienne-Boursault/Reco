/**
 * La liste fermée de `03` § 8.5 et sa garde (plan PR-05 § 9.2 : GAR-1 à GAR-4,
 * et la part de ROU-3 qui juge un chemin) : `src/server/catalogue/listeFermee.mjs`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { estListeFermee, fichiersSous, gardeListeFermee, relatifA } from '../../src/server/catalogue/listeFermee.mjs';

describe('GAR-2 : la liste, exactement', () => {
  it('accepte un fichier sous _astro/, credits/, icons/, vignettes/, et favicon.svg et robots.txt', () => {
    for (const ok of ['_astro/a.css', 'credits/tmdb.svg', 'icons/x/y.png', 'vignettes/yt-abc-mq.jpg', 'favicon.svg', 'robots.txt']) expect(estListeFermee(ok), ok).toBe(true);
  });

  it('refuse un préfixe voisin, un préfixe seul, favicon.svg pris comme dossier, une page, un JSON du catalogue, version.txt (PR05-D9)', () => {
    for (const non of ['iconsx/a.png', 'icons/', '_astro', 'favicon.svg/x', 'favicon.svgz', 'robots.txt.bak', 'index.html', 'un-bon-moment/films/index.html',
      'search.json', '404.html', 'version.txt', 'sitemap-index.xml', 'a/icons/b.png']) expect(estListeFermee(non), non).toBe(false);
  });

  it('ROU-3b (PR05-D37) : juge le chemin résolu ; les séparateurs de Windows sont ramenés à « / » (F13)', () => {
    expect(estListeFermee('icons\\a.png')).toBe(true);
    expect(relatifA(join('C:', 'dist', 'client'), join('C:', 'dist', 'client', 'un-bon-moment', 'oeuvre', 'x', 'index.html'))).toBe('un-bon-moment/oeuvre/x/index.html');
  });
});

describe('GAR-1 et GAR-3 : la garde', () => {
  it('ne dit rien quand chaque fichier est dans la liste', () => {
    expect(() => gardeListeFermee(['_astro/a.js', 'robots.txt'])).not.toThrow();
  });

  it('refuse chaque fichier hors liste, quel que soit son type, et les nomme', () => {
    expect(() => gardeListeFermee(['_astro/a.js', 'search.json', 'og/un/x.png', 'un/index.html'])).toThrow(
      '3 fichier(s) hors de la liste fermée de 03 § 8.5 (une page du catalogue doit être rendue à la demande) : og/un/x.png, search.json, un/index.html',
    );
  });

  it('cite dix fautifs au plus, triés, puis le total (12 fautifs, 10 cités, « 12 »)', () => {
    const fautifs = Array.from({ length: 12 }, (_, i) => `p${String(11 - i).padStart(2, '0')}/index.html`);
    let message = '';
    try {
      gardeListeFermee(fautifs);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('a écrit 12 fichier(s)');
    expect(message.endsWith('p00/index.html, p01/index.html, p02/index.html, p03/index.html, p04/index.html, p05/index.html, p06/index.html, p07/index.html, p08/index.html, p09/index.html, …')).toBe(true);
    expect(message).not.toContain('p10/');
  });

  it('fichiersSous : tous les fichiers d’un dossier, relatifs, aux séparateurs « / »', () => {
    const d = mkdtempSync(join(tmpdir(), 'garde-'));
    try {
      mkdirSync(join(d, 'icons', 'x'), { recursive: true });
      writeFileSync(join(d, 'icons', 'x', 'a.png'), '');
      writeFileSync(join(d, 'robots.txt'), '');
      expect(fichiersSous(d).sort()).toEqual(['icons/x/a.png', 'robots.txt']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('GAR-4 : une seule liste, importée par le serveur et par la garde du build', () => {
  it('serveur.mjs et routesDuBuild.mjs importent estListeFermee ou gardeListeFermee de listeFermee.mjs, et aucun ne recopie un préfixe', () => {
    for (const f of ['src/server/serveur.mjs', 'src/server/catalogue/routesDuBuild.mjs']) {
      const texte = readFileSync(f, 'utf8');
      expect(texte, f).toMatch(/from '\.\/(catalogue\/)?listeFermee\.mjs'/);
      expect(texte, f).not.toMatch(/'(credits|vignettes)\//);
    }
  });
});
