/**
 * Tests post-build SEO : vérifie que les pages de `rendu/` (`npm run rendu`)
 * contiennent bien les balises attendues (canonical, OG, JSON-LD optionnel, hreflang).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { distRoot } from '../helpers/distRoot';
// `og:site_name` vaut `siteName`, que chaque déploiement de ce kit redéfinit.
import { siteConfig } from '../../src/config/site';

const DIST = distRoot();
const indexPath = join(DIST, 'index.html');

describe('build output — meta tags', () => {
  const html = readFileSync(indexPath, 'utf-8');

  it('contient une balise canonical absolue', () => {
    expect(html).toMatch(/<link rel="canonical" href="https?:\/\/[^"]+"/);
  });

  it('contient og:site_name = siteName', () => {
    expect(html).toContain(`property="og:site_name" content="${siteConfig.siteName}"`);
  });

  it('contient hreflang fr et x-default', () => {
    expect(html).toContain('hreflang="fr"');
    expect(html).toContain('hreflang="x-default"');
  });

  it('contient og:image pointant vers une OG card générée (/og/...png)', () => {
    expect(html).toMatch(/property="og:image" content="[^"]*\/og\/[^"]+\.png"/);
  });

  it('contient twitter:card=summary_large_image', () => {
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });

  it('contient og:locale fr_FR', () => {
    expect(html).toContain('property="og:locale" content="fr_FR"');
  });

  it('ne fuit pas reco.example', () => {
    // Le rendu pose toujours SITE_URL : aucune URL ne doit pointer vers
    // le placeholder de dev (`https://reco.example`).
    expect(html).not.toContain('reco.example');
  });

  it('og:image existe physiquement dans rendu/og/', () => {
    // Anti-404 : la carte OG référencée par l'accueil a bien été servie (CR archi P1-A).
    const m = html.match(/property="og:image" content="[^"]*\/og\/([^"]+\.png)"/);
    expect(m?.[1]).toBe('veillees-du-phare.png');
    const ogPath = join(DIST, 'og', m![1]);
    expect(existsSync(ogPath), `og:image manquant : ${ogPath}`).toBe(true);
  });
});
