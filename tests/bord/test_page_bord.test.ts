/**
 * Tests de rendu de la page `/bord/[...onglet]` (conteneur Astro, comme `/audience`), BV-3, T12 : l'accès, les
 * en-têtes, l'absence de script, le squelette (lien d'évitement, un seul `h1`, `lang`), la barre d'onglets et
 * sa pastille, ce que la page dit du résumé reçu, la redirection de `/bord/marche` et la feuille « sombre
 * seulement ». Le contenu des onglets a ses propres tests (`_rendu.ts`).
 *
 * La page lit `process.cwd()` et l'horloge : `process.cwd` pointe un dossier jetable et `Date` est simulée
 * (F15), jamais l'heure réelle ni `process.chdir`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Page from '../../src/routes/bord/[...onglet].astro';
import { CLE, temoin, texte } from './_rendu';

const ONGLETS = [undefined, 'audience', 'a-faire', 'episode', 'coulisses'];
/** L'instant de la page quand un test n'en demande pas un autre : une minute après le résumé témoin. */
const APRES_LE_TEMOIN = new Date(Date.parse(temoin().genere) + 60_000);
let cleInitiale: string | undefined;
let dossier: string;

beforeEach(() => {
  cleInitiale = process.env.RECO_AUDIENCE_KEY;
  process.env.RECO_AUDIENCE_KEY = CLE;
  dossier = mkdtempSync(path.join(tmpdir(), 'reco-page-bord-'));
  vi.spyOn(process, 'cwd').mockReturnValue(dossier);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(APRES_LE_TEMOIN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dossier, { recursive: true, force: true });
  if (cleInitiale === undefined) delete process.env.RECO_AUDIENCE_KEY;
  else process.env.RECO_AUDIENCE_KEY = cleInitiale;
});

/** Pose le résumé gardé (texte brut ou objet) ; un dossier à la place du fichier simule une panne du disque. */
function poser(resume: unknown, panne = false) {
  const fichier = path.join(dossier, 'tools', 'output', 'bord-site', 'resume.json');
  mkdirSync(panne ? fichier : path.dirname(fichier), { recursive: true });
  if (!panne) writeFileSync(fichier, typeof resume === 'string' ? resume : JSON.stringify(resume), 'utf8');
}

async function rendre(onglet: string | undefined, query = `?cle=${CLE}`) {
  const container = await AstroContainer.create();
  return container.renderToResponse(Page, {
    request: new Request(`https://exemple.test${onglet === undefined ? '/bord' : `/bord/${onglet}`}${query}`),
    params: { onglet },
  });
}
const html = async (onglet?: string) => (await rendre(onglet)).text();

describe('accès', () => {
  it.each([...ONGLETS, 'marche'])('répond 404 sans clé (%s)', async (onglet) => {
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
    for (const onglet of ONGLETS) expect((await rendre(onglet)).status, String(onglet)).toBe(200);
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
    for (const onglet of ONGLETS) expect(await html(onglet)).not.toMatch(/<script/i);
  });

  it('est en français, a un seul h1, un lien d’évitement vers le contenu et un noindex', async () => {
    for (const onglet of ONGLETS) {
      const page = await html(onglet);
      expect(page, String(onglet)).toContain('<html lang="fr">');
      expect(page.match(/<h1[ >]/g), String(onglet)).toHaveLength(1);
      expect(page).toContain('<a href="#main" class="skip-link">');
      expect(page.match(/id="main"/g)).toHaveLength(1);
      expect(page).toContain('<meta name="robots" content="noindex, nofollow"');
    }
  });

  it('marque l’onglet courant et garde la clé dans chaque lien', async () => {
    const page = await html('a-faire');
    expect(page.match(/aria-current="page"/g)).toHaveLength(1);
    expect(page).toMatch(/href="\/bord\/a-faire\?cle=[^"]+"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/bord\/a-faire\?cle=/);
    for (const chemin of ['/bord', '/bord/audience', '/bord/a-faire', '/bord/episode', '/bord/coulisses']) {
      expect(page).toContain(`href="${chemin}?cle=${CLE}"`);
    }
  });

  it('met dans chaque onglet son composant, dans un panneau de sa classe', async () => {
    poser(temoin());
    for (const [onglet, classe, mot] of [
      [undefined, 'p-general', 'Audience'], ['audience', 'p-audience', 'Humains confirmés'], ['a-faire', 'p-a-faire', 'À faire'],
      ['episode', 'p-episode', 'Épisode'], ['coulisses', 'p-coulisses', 'Dernier passage'],
    ]) {
      const page = await html(onglet);
      expect(page, String(onglet)).toContain(`class="panneau ${classe}"`);
      expect(texte(page), String(onglet)).toContain(mot);
    }
  });
});

describe('ce que la page dit du résumé', () => {
  it('sans résumé, chaque onglet dit « inconnu : la chaîne n’a encore rien envoyé », avec « ? » sur la pastille et aucun bouton de la chaîne (fusion seule, plan § 8)', async () => {
    for (const onglet of ONGLETS) {
      const page = await html(onglet);
      expect(texte(page), String(onglet)).toContain('Inconnu : la chaîne n’a encore rien envoyé.');
      expect(page, String(onglet)).toMatch(/<span class="compte">\?<\/span>/);
      expect(page, String(onglet)).not.toContain('<button');
    }
  });

  it('dit « illisible » pour un résumé cassé', async () => {
    poser('{ cassé');
    expect(texte(await html())).toContain('Inconnu : le résumé gardé est illisible.');
  });

  it('dit « ne se lit pas » et journalise quand le disque ne répond pas, sans 500', async () => {
    poser(null, true);
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reponse = await rendre(undefined);
    expect(reponse.status).toBe(200);
    expect(texte(await reponse.text())).toContain('Inconnu : le résumé gardé ne se lit pas.');
    expect(journal.mock.calls.map((c) => String(c[0]))).toContainEqual(expect.stringContaining('[bord] résumé gardé : lecture impossible'));
  });

  it('dit l’heure du résumé reçu, puis « Périmé » au-delà de 2 h 30', async () => {
    poser(temoin());
    const frais = texte(await html('coulisses'));
    expect(frais).toContain('Résumé de la chaîne reçu le 4/12 à 11 h 30.');
    expect(frais).not.toContain('Périmé');
    vi.setSystemTime(new Date(Date.parse(temoin().genere) + 3 * 3_600_000));
    const vieux = await html('coulisses');
    expect(texte(vieux)).toContain('Périmé : la chaîne n’a rien envoyé depuis plus de 2 h 30');
    expect(vieux).toMatch(/class="avis ko"/);
  });

  it('montre en tête la chaîne et le site : dernier passage, déploiement ; « inconnu » sans résumé', async () => {
    poser(temoin());
    const t = texte(await html());
    expect(t).toContain('Chaîne · ✓ passage du 4/12 à 11 h 04');
    expect(t).toContain('Site · ✓ déployé le 4/12 à 10 h 10');
    rmSync(path.join(dossier, 'tools'), { recursive: true });
    expect(texte(await html())).toContain('Chaîne · inconnu');
  });

  it('un déploiement annulé, sauté ou neutre n’est pas un échec : dit pour ce qu’il est dans l’en-tête', async () => {
    for (const [conclusion, dit] of [['cancelled', 'annulé'], ['skipped', 'sauté'], ['neutral', 'neutre']]) {
      const r = temoin();
      r.systeme.github.deploiement.conclusion = conclusion;
      poser(r);
      const t = texte(await html('coulisses'));
      expect(t).toContain(`– déploiement ${dit}`);
      expect(t).not.toContain('déploiement en échec');
    }
  });

  it('un déploiement en échec se dit en échec dans l’en-tête', async () => {
    const r = temoin();
    r.systeme.github.deploiement.conclusion = 'failure';
    poser(r);
    expect(texte(await html())).toContain('✕ déploiement en échec');
  });

  it('la pastille de « À faire » compte les cinq lignes du témoin, sur ce seul onglet', async () => {
    poser(temoin());
    const page = await html('audience');
    expect(page.match(/<span class="compte">/g)).toHaveLength(1);
    expect(page).toMatch(/<span class="compte">5<\/span>/);
  });
});

describe('Coulisses (ancien onglet Marche)', () => {
  it('s’appelle Coulisses dans la barre, le titre et le panneau', async () => {
    const page = await html('coulisses');
    expect(page).toContain('<title>Coulisses — tableau de bord</title>');
    expect(page).toContain('class="panneau p-coulisses"');
    expect(page).toMatch(/aria-current="page"[^>]*>\s*Coulisses/);
    expect(page).not.toContain('>Marche<');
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

  it('chaque classe du squelette de la page a sa règle (T11 : skip-link, ecran, haut, etat, avis, panneau)', () => {
    const css = readFileSync('src/styles/bord.css', 'utf8');
    for (const classe of ['skip-link', 'ecran', 'haut', 'etat', 'avis', 'panneau', 'p-general', 'p-audience', 'p-a-faire', 'p-episode', 'p-coulisses']) {
      expect(css, classe).toContain(`.${classe}`);
    }
  });
});
