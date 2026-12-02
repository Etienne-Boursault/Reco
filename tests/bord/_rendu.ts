/**
 * Aide des tests de rendu des onglets de `/bord` : la page rendue par le
 * conteneur Astro sur un dossier jetable (résumé, clics et autres fichiers
 * écrits à la demande), jamais dans le vrai `tools/output/`.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach } from 'vitest';

import Page from '../../src/routes/bord/[...onglet].astro';

export const CLE = 'cle-de-test-de-vingt-huit-signes';
export const temoin = (): any => structuredClone(JSON.parse(readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8')));

/** À appeler en tête d'un fichier de test : pose la clé de `/audience`, puis la remet. */
export function poserLaCle() {
  let initiale: string | undefined;
  beforeEach(() => {
    initiale = process.env.RECO_AUDIENCE_KEY;
    process.env.RECO_AUDIENCE_KEY = CLE;
  });
  afterEach(() => {
    if (initiale === undefined) delete process.env.RECO_AUDIENCE_KEY;
    else process.env.RECO_AUDIENCE_KEY = initiale;
  });
}

/** Une action du fichier des clics (`actions.json`), avec ses valeurs par défaut. */
export const action = (modif: Record<string, unknown>) => ({
  id: 'a1b2c3d4e5f60718', type: 'youtube-fait', cible: 'yt-exemple12345', heure: '2026-12-02T10:00:00.000Z',
  etat: 'demandee', raison: null, acquittee: null, ...modif,
});
export const fichierActions = (actions: unknown[]) => JSON.stringify({ version: 1, actions });

/** Rend un onglet sur un dossier jetable portant ce résumé (texte brut ou objet, `null` = absent) et ces fichiers. */
export async function rendre(resume: unknown, onglet?: string, fichiers: Record<string, string> = {}): Promise<string> {
  const avant = process.cwd();
  const racine = mkdtempSync(path.join(tmpdir(), 'reco-page-onglets-'));
  try {
    const ecrire = (relatif: string, texte: string) => {
      mkdirSync(path.dirname(path.join(racine, relatif)), { recursive: true });
      writeFileSync(path.join(racine, relatif), texte, 'utf8');
    };
    if (resume !== null) ecrire('tools/output/bord-site/resume.json', typeof resume === 'string' ? resume : JSON.stringify(resume));
    for (const [nom, texte] of Object.entries(fichiers)) ecrire(nom, texte);
    process.chdir(racine);
    const container = await AstroContainer.create();
    const chemin = onglet === undefined ? '/bord' : `/bord/${onglet}`;
    const reponse = await container.renderToResponse(Page, {
      request: new Request(`https://exemple.test${chemin}?cle=${CLE}`),
      params: { onglet },
    });
    return await reponse.text();
  } finally {
    process.chdir(avant);
    rmSync(racine, { recursive: true, force: true });
  }
}

/** Le texte visible d'une page : balises ôtées, entités lues, espaces ramenés à un. */
export const texte = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ');

/** Les `href` d'une page, tels qu'écrits. */
export const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
