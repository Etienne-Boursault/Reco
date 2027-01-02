/**
 * Les vraies listes d'écoute et SensCritique (`tools/data/` des vraies
 * données) : cas sortis de `tests/listes/test_donnees.test.ts` et de
 * `tests/publieur/verifierListes.test.ts` (PR sans données, tranche 6a,
 * 31/12/2026).
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listeDuGenre, listesAEnvoyer } from '../../src/lib/listes/donnees';
import type { Listes } from '../../src/lib/listes/donnees';
import { texteDesListes } from '../../src/server/publication/depot';
import { racineDesDonnees } from './racine';

describe('les vraies listes', () => {
  const fichier = (nom: string) => JSON.parse(readFileSync(join(racineDesDonnees(), 'tools', 'data', nom), 'utf-8'));
  const envoyees = () => (listesAEnvoyer('un-bon-moment', racineDesDonnees()) as { listes: Listes }).listes;

  it('les nombres envoyés sont ceux des fichiers', () => {
    const l = envoyees();
    const brut = fichier('playlists_spotify.json');
    const sc = fichier('senscritique.json');
    expect(l.toutes?.titres.spotify).toBe(brut.playlists['Toutes les recos musicales'].titres.length);
    expect(listeDuGenre(l, 'film')?.oeuvres.length).toBe(sc.listes.film.ajoutees.length);
    expect(listeDuGenre(l, 'film')?.evoquees?.oeuvres.length).toBe(sc.evoquees?.film?.ajoutees?.length);
  });

  it('prêtes à l’envoi, elles tiennent sous le plafond et passent le schéma du site', () => {
    const octets = Buffer.from(JSON.stringify(envoyees()));
    expect(octets.length).toBeLessThanOrEqual(262_144);
    expect(texteDesListes(octets)).toBeDefined();
  });
});
