/**
 * L'outil `scripts/lot-valeurs.ts` sur un petit corpus écrit dans un dossier
 * temporaire : simulation, application avec la preuve de vérification,
 * rejeu, attributs conservés, refus (cible mal formée, autre lot, rapports
 * dans le corpus ou dans son dépôt Git, vérification absente ou incomplète,
 * fichier qui ne se réécrirait pas à l'identique).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { lireCsv, ligneCsv, serialiser } from '../../src/lib/catalog/lotControles.ts';
import { FICHIERS, nettoyer, surDisque } from './lotFixture.ts';

const SCRIPT = fileURLToPath(new URL('../../scripts/lot-valeurs.ts', import.meta.url));
const racines: string[] = [];
afterAll(() => nettoyer(racines));

const lancer = (contenu: string, sortie: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '1', '--sortie', sortie, ...args], { encoding: 'utf8' });
const lire = (contenu: string, chemin: string): string => readFileSync(join(contenu, chemin), 'utf8');

/** Simule, puis rend la liste des adresses avec la colonne `résultat` remplie comme dans un navigateur. */
function verifie(racine: string, contenu: string, resultat: (ligne: number) => string = () => 'bon'): string {
  const sortie = join(racine, 'simulation');
  expect(lancer(contenu, sortie).status).toBe(0);
  const [entete, ...lignes] = lireCsv(readFileSync(join(sortie, 'lot1-adresses-a-verifier.csv'), 'utf8'));
  const i = entete.indexOf('résultat');
  const fichier = join(racine, 'verifie.csv');
  writeFileSync(fichier, [ligneCsv(entete), ...lignes.map((l, n) => ligneCsv(l.map((c, j) => (j === i ? resultat(n) : c))))].join('\n') + '\n');
  return fichier;
}

describe('scripts/lot-valeurs.ts', () => {
  it('simule par défaut : les rapports sont écrits, aucun fichier du corpus n’est touché', () => {
    const { contenu, sortie } = surDisque(racines);
    const avant = Object.keys(FICHIERS).map((c) => lire(contenu, c));
    const r = lancer(contenu, sortie);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Lot 1 (simulation)');
    expect(r.stdout).toContain('Cartes de la V1 qui perdent un lien affiché : 1 (1 lien(s))');
    expect(Object.keys(FICHIERS).map((c) => lire(contenu, c))).toEqual(avant);
    expect(readdirSync(sortie).sort()).toEqual(['lot1-adresses-a-verifier.csv', 'lot1-arbitrage.json', 'lot1-attributs.json', 'lot1-rapport.json']);
    const arbitrage = JSON.parse(readFileSync(join(sortie, 'lot1-arbitrage.json'), 'utf8'));
    expect(arbitrage.decidePar).toBe('editeur');
    expect(arbitrage.changements[0]).toEqual(expect.objectContaining({ fichier: expect.any(String), champ: expect.any(String), avant: expect.any(String), apres: expect.any(String), regle: expect.any(String) }));
    expect(readFileSync(join(sortie, 'lot1-adresses-a-verifier.csv'), 'utf8').split('\n')[0]).toBe('avant,après,plateforme,occurrences,exemple,résultat');
  });

  it('refuse --apply sans la preuve que chaque adresse a été vérifiée dans un navigateur, ou avec un couple qui n’est pas bon', () => {
    const { racine, contenu, sortie } = surDisque(racines);
    const avant = lire(contenu, 'recos/s/1.json');
    const sans = lancer(contenu, sortie, '--apply');
    expect(sans.status).toBe(1);
    expect(sans.stderr).toContain('--verifie <csv> est exigé');
    const mauvais = lancer(contenu, sortie, '--apply', '--verifie', verifie(racine, contenu, (n) => (n === 0 ? 'mauvais' : 'bon')));
    expect(mauvais.status).toBe(1);
    expect(mauvais.stderr).toContain('marquée « mauvais »');
    expect(lire(contenu, 'recos/s/1.json')).toBe(avant);
  });

  it('applique : chaque fichier garde son format, les autres ne bougent pas, et le rejeu ne change plus rien', () => {
    const { racine, contenu, sortie } = surDisque(racines);
    const intact = lire(contenu, 'items/s/i2.json');
    const r = lancer(contenu, sortie, '--apply', '--verifie', verifie(racine, contenu));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('rejeu : 0 changement(s)');
    expect(lire(contenu, 'items/s/i2.json')).toBe(intact);
    const reco1 = lire(contenu, 'recos/s/1.json');
    expect(reco1).toContain('\r\n  "links": [\r\n');
    expect(reco1.endsWith('}\r\n')).toBe(true);
    expect(lire(contenu, 'recos/s/4.json')).toContain('\n    "links": [\n');
    const d = JSON.parse(reco1);
    expect(Object.keys(d)).toEqual(Object.keys(FICHIERS['recos/s/1.json']));
    expect(d.links[1]).toEqual({ ethics: 'neutral', kind: 'streaming', label: 'TMDB — où regarder', url: 'https://www.themoviedb.org/tv/94801/watch?locale=FR', logoUrl: 'https://x.fr/l.png' });
    expect(d.linkOverrides).toEqual({ 'TMDB — où regarder': 'https://www.justwatch.com/fr/serie/mortel', YouTube: 'https://www.youtube.com/@x' });
    expect(JSON.parse(readFileSync(join(sortie, 'lot1-attributs.json'), 'utf8')).perdus).toEqual([]);
    expect(readdirSync(join(contenu, 'recos/s')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    // Plus aucune adresse à réécrire : le rejeu n'a rien à vérifier.
    const rejeu = lancer(contenu, join(racine, 'sortie2'), '--apply');
    expect(rejeu.status, rejeu.stderr).toBe(0);
    expect(rejeu.stdout).toContain('Lot 1 (application) : 0 changement(s) dans 0 fichier(s)');
    expect(lire(contenu, 'recos/s/1.json')).toBe(reco1);
  });

  it('refuse une cible mal formée, un autre lot, des rapports écrits dans le corpus ou dans son dépôt Git', () => {
    const { racine, contenu, sortie } = surDisque(racines);
    expect(lancer(join(contenu, 'recos'), sortie).status).toBe(2);
    expect(spawnSync(process.execPath, [SCRIPT, '--contenu', contenu, '--lot', '9', '--sortie', sortie], { encoding: 'utf8' }).status).toBe(2);
    expect(lancer(contenu, join(contenu, 'rapports')).status).toBe(2);
    // `..x` est un dossier du corpus, pas une remontée.
    expect(lancer(contenu, join(contenu, '..x')).status).toBe(2);
    mkdirSync(join(racine, '.git'));
    const depot = lancer(contenu, join(racine, 'rapports'));
    expect(depot.status).toBe(2);
    expect(depot.stderr).toContain('dépôt Git');
    expect(existsSync(join(racine, 'rapports'))).toBe(false);
  });

  it('refuse un corpus où deux fichiers portent le même identifiant', () => {
    const { contenu, sortie } = surDisque(racines);
    writeFileSync(join(contenu, 'recos/s/9.json'), '{"id": "ubm-1"}');
    const r = lancer(contenu, sortie, '--apply');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('déjà porté par');
  });

  it('refuse d’écrire un fichier qui ne se réécrirait pas à l’identique', () => {
    const { racine, contenu, sortie } = surDisque(racines);
    const preuve = verifie(racine, contenu);
    // Un caractère échappé (« ù » pour « ù ») ne se réécrirait pas tel quel.
    const echappe = lire(contenu, 'recos/s/1.json').replace(/ù/g, '\\u00f9');
    writeFileSync(join(contenu, 'recos/s/1.json'), echappe);
    const r = lancer(contenu, sortie, '--apply', '--verifie', preuve);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('recos/s/1.json');
    expect(lire(contenu, 'recos/s/1.json')).toBe(echappe);
    expect(lire(contenu, 'recos/s/2.json')).toBe(serialiser(FICHIERS['recos/s/2.json'], { indentation: '  ', finDeLigne: '\r\n', finale: true }));
  });
});
