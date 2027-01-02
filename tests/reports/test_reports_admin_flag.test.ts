/**
 * Les signalements ne sortent jamais par une page publique.
 *
 * Un signalement porte le nom, l'ADRESSE E-MAIL et le texte libre d'un
 * visiteur. La file d'administration `/[source]/reports` était une page du
 * site : elle est supprimée. Les signalements se lisent au tableau de bord
 * (route injectée, derrière son accès) et par `tools/manage_reports.py`.
 *
 * `/<source>/reports/` tombe sur `[source]/[galerie].astro`, qui ne connaît
 * pas de galerie de ce nom : c'est un 404.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { donneesDeGalerie } from '../../src/lib/pages/galerie';
import { fauxLecteur, source } from '../pages/aides';

const PAGES = join(process.cwd(), 'src', 'pages');

describe('les signalements hors des pages publiques', () => {
  it('aucune page de src/pages ne lit les signalements enregistrés', () => {
    const lectrices = (readdirSync(PAGES, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.astro'))
      .filter((f) => /reports\/storage/.test(readFileSync(join(PAGES, f), 'utf-8')));
    expect(lectrices).toEqual([]);
  });

  it('« reports » n’est le nom d’aucune galerie : l’adresse rend un 404', async () => {
    const l = fauxLecteur({ sources: [source('un')] });
    expect(await donneesDeGalerie(l, { source: 'un', galerie: 'reports' })).toBeNull();
  });
});
