/**
 * Tests de rendu des pages `/bord` (conteneur Astro, comme `/audience`) : le
 * garde d'accès, les en-têtes, l'absence de script, la barre d'onglets et ce
 * que la page dit du résumé reçu. Le contenu des onglets a ses propres tests.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Page from '../../src/routes/bord/[...onglet].astro';

const CLE = 'cle-de-test-de-vingt-huit-signes';
const temoin = JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8'));
let cleInitiale: string | undefined;

beforeEach(() => {
  cleInitiale = process.env.RECO_AUDIENCE_KEY;
  process.env.RECO_AUDIENCE_KEY = CLE;
});
afterEach(() => {
  if (cleInitiale === undefined) delete process.env.RECO_AUDIENCE_KEY;
  else process.env.RECO_AUDIENCE_KEY = cleInitiale;
});

async function rendre(onglet: string | undefined, query = `?cle=${CLE}`) {
  const container = await AstroContainer.create();
  const chemin = onglet === undefined ? '/bord' : `/bord/${onglet}`;
  return container.renderToResponse(Page, {
    request: new Request(`https://exemple.test${chemin}${query}`),
    params: { onglet },
  });
}

/** Rend la page avec `process.cwd()` sur un dossier jetable portant (ou non) un résumé. */
async function rendreSur(resume: string | null, onglet?: string) {
  const avant = process.cwd();
  const racine = mkdtempSync(path.join(tmpdir(), 'reco-page-bord-'));
  try {
    if (resume !== null) {
      mkdirSync(path.join(racine, 'tools', 'output', 'bord-site'), { recursive: true });
      writeFileSync(path.join(racine, 'tools', 'output', 'bord-site', 'resume.json'), resume, 'utf8');
    }
    process.chdir(racine);
    return await (await rendre(onglet)).text();
  } finally {
    process.chdir(avant);
    rmSync(racine, { recursive: true, force: true });
  }
}

describe('accès', () => {
  it.each([undefined, 'audience', 'a-faire', 'episode', 'coulisses', 'marche'])('répond 404 sans clé (%s)', async (onglet) => {
    const reponse = await rendre(onglet, '');
    expect(reponse.status).toBe(404);
    expect(await reponse.text()).toBe('Page introuvable');
  });

  it('répond 404 sur une mauvaise clé, comme /audience', async () => {
    expect((await rendre(undefined, '?cle=mauvaise-cle-de-la-bonne-taille')).status).toBe(404);
  });

  it('n’existe pas quand aucune clé n’est configurée', async () => {
    delete process.env.RECO_AUDIENCE_KEY;
    expect((await rendre(undefined)).status).toBe(404);
  });

  it('répond 404 pour un onglet inconnu, même avec la bonne clé', async () => {
    for (const inconnu of ['nimporte', 'audience/x', '__proto__']) {
      const reponse = await rendre(inconnu);
      expect(reponse.status).toBe(404);
      expect(await reponse.text()).toBe('Page introuvable');
    }
  });

  it('ouvre chaque onglet avec la bonne clé', async () => {
    for (const onglet of [undefined, 'audience', 'a-faire', 'episode', 'coulisses']) {
      expect((await rendre(onglet)).status).toBe(200);
    }
  });
});

describe('en-têtes', () => {
  it('sont privés : rien en cache, référent limité au site, pas d’indexation ni de cadre', async () => {
    const h = (await rendre(undefined)).headers;
    expect(h.get('cache-control')).toBe('no-store');
    expect(h.get('referrer-policy')).toBe('same-origin');
    expect(h.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(h.get('content-security-policy')).toBe("frame-ancestors 'none'");
  });
});

describe('le document', () => {
  it('ne contient aucun script', async () => {
    for (const onglet of [undefined, 'audience', 'a-faire', 'episode', 'coulisses']) {
      expect(await (await rendre(onglet)).text()).not.toMatch(/<script/i);
    }
  });

  it('marque l’onglet courant et garde la clé dans chaque lien', async () => {
    const html = await (await rendre('a-faire')).text();
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/href="\/bord\/a-faire\?cle=[^"]+"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/bord\/a-faire\?cle=/);
    for (const chemin of ['/bord', '/bord/audience', '/bord/a-faire', '/bord/episode', '/bord/coulisses']) {
      expect(html).toContain(`href="${chemin}?cle=${CLE}"`);
    }
  });

  it('dit « inconnu » quand rien n’a été reçu, et quand le résumé est illisible', async () => {
    expect(await rendreSur(null)).toContain('la chaîne n’a encore rien envoyé');
    expect(await rendreSur('{ cassé')).toContain('illisible');
  });

  it('dit l’heure du résumé reçu, et périmé au-delà de 2 h 30', async () => {
    const il_y_a = (ms: number) => JSON.stringify({ ...temoin, genere: new Date(Date.now() - ms).toISOString() });
    const frais = await rendreSur(il_y_a(60_000));
    expect(frais).toContain('Résumé de la chaîne reçu le');
    expect(frais).not.toContain('Périmé');
    expect(await rendreSur(il_y_a(3 * 3_600_000))).toContain('Périmé');
  });
});

describe('Coulisses (ancien onglet Marche)', () => {
  it('s’appelle Coulisses dans la barre, le titre et le panneau', async () => {
    const html = await (await rendre('coulisses')).text();
    expect(html).toContain('<title>Coulisses — tableau de bord</title>');
    expect(html).toContain('class="panneau p-coulisses"');
    expect(html).toMatch(/aria-current="page"[^>]*>\s*Coulisses/);
    expect(html).not.toContain('>Marche<');
  });

  it('/bord/marche renvoie (302) vers /bord/coulisses avec la clé, et `qui` quand il est donné', async () => {
    const simple = await rendre('marche');
    expect(simple.status).toBe(302);
    expect(simple.headers.get('location')).toBe(`/bord/coulisses?cle=${CLE}`);
    const avecQui = await rendre('marche', `?cle=${CLE}&qui=tout`);
    expect(avecQui.status).toBe(302);
    expect(avecQui.headers.get('location')).toBe(`/bord/coulisses?cle=${CLE}&qui=tout`);
  });

  it('la redirection de /bord/marche porte les en-têtes privés : l’adresse a la clé, rien en cache ni dans les moteurs', async () => {
    const reponse = await rendre('marche');
    expect(reponse.status).toBe(302);
    expect(reponse.headers.get('cache-control')).toBe('no-store');
    expect(reponse.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(reponse.headers.get('referrer-policy')).toBe('same-origin');
  });

  it('/bord/marche répond la même 404 sans clé ou avec une fausse clé : l’ancienne adresse n’apprend rien', async () => {
    for (const query of ['', '?cle=fausse-cle-de-la-bonne-taille-ici&qui=tout']) {
      const reponse = await rendre('marche', query);
      expect(reponse.status).toBe(404);
      expect(reponse.headers.get('location')).toBeNull();
      expect(await reponse.text()).toBe('Page introuvable');
    }
  });
});

describe('la feuille de style', () => {
  it('est sombre seulement : aucun prefers-color-scheme, color-scheme: dark', () => {
    const css = readFileSync('src/styles/bord.css', 'utf8');
    expect(css).not.toContain('prefers-color-scheme');
    expect(css).toContain('color-scheme: dark');
  });
});
