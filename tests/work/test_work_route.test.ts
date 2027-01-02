/**
 * Tests post-build de la route `/<source>/oeuvre/<itemId>` — vérifie qu'au
 * moins une page d'œuvre a été émise et contient les blocs attendus
 * (h1, timeline, JSON-LD, canonical, OG), sur le corpus d'exemple lu dans
 * `rendu/` (`npm run rendu`).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { distRoot } from '../helpers/distRoot';

const oeuvreDir = join(distRoot(), 'veillees-du-phare', 'oeuvre');

describe('work canonical page — post-build', () => {
  const subdirs = readdirSync(oeuvreDir).sort();
  const lire = (id: string): string => readFileSync(join(oeuvreDir, id, 'index.html'), 'utf-8');
  const html = lire('album-brisants');

  it('génère une page par œuvre citée', () => {
    expect(subdirs.length).toBe(15);
  });

  it('contient un <h1> unique pour le titre œuvre', () => {
    const h1s = html.match(/<h1[^>]*>/g) ?? [];
    expect(h1s.length).toBe(1);
  });

  it('contient <main id="main"> + skip-link', () => {
    expect(html).toContain('id="main"');
    expect(html).toContain('class="skip-link"');
  });

  it('contient une balise canonical vers /<source>/oeuvre/<id>', () => {
    expect(html).toMatch(
      /<link rel="canonical" href="https?:\/\/[^"]+\/veillees-du-phare\/oeuvre\/album-brisants\/?"/,
    );
  });

  it('contient un JSON-LD schema.org typé', () => {
    expect(html).toMatch(/<script type="application\/ld\+json"/);
    expect(html).toContain('https://schema.org');
  });

  it('contient une <time datetime=...> pour au moins une mention datée', () => {
    // Beaucoup d'épisodes ont une date — on s'attend à au moins une page
    // dont la timeline contient un <time>. On ne fail pas si la première
    // page sondée tombe sur un item orphelin de date (rare mais possible).
    expect(subdirs.slice(0, 20).map(lire).some((h) => /<time[^>]*\sdatetime="/.test(h))).toBe(true);
  });

  it('ne propose aucune œuvre du même créateur SANS page', () => {
    // « Le lien est une page introuvable » (relecture du 2026-08-19, depuis
    // la fiche de Kaamelott qui pointait « Kaamelott, Livre 6 »). La section
    // listait toutes les œuvres du créateur, alors qu'une page n'est émise
    // que pour celles qui sont mentionnées : 337 liens morts sur 230 fiches.
    const proposees: string[] = [];
    for (const id of subdirs) {
      const page = lire(id);
      const debut = page.indexOf('similar-grid');
      if (debut < 0) continue;
      const bloc = page.slice(debut, debut + 4000);
      for (const m of bloc.matchAll(/href="\/veillees-du-phare\/oeuvre\/([^"/]+)"/g)) proposees.push(`${id} -> ${m[1]}`);
    }
    // Les deux œuvres du même groupe se proposent l'une l'autre : le contrôle porte sur des liens réels.
    expect(proposees).toEqual(['album-brisants -> musique-ressac', 'musique-ressac -> album-brisants']);
    expect(proposees.filter((p) => !subdirs.includes(p.split(' -> ')[1]))).toEqual([]);
  });

  it('affiche les liens de l’œuvre, et pas ceux qui sont refusés', () => {
    // « Quand je clique sur une œuvre, j'aimerais aussi voir les liens ».
    // Seule « Brisants » a des liens dans le corpus d'exemple.
    expect(subdirs.filter((id) => lire(id).includes('work-links'))).toEqual(['album-brisants']);
    expect(html).toContain('href="https://boutique.example.org/album/brisants"');
    expect(html).not.toContain('https://boutique.example.org/album/refuse');
  });
});
