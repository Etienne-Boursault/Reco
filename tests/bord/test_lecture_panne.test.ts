/**
 * `src/lib/bord/lecture.ts` quand le disque ne répond pas (BV-3, T4 ; § 3 du plan, A1 et « lecture de la page »).
 * `lireResumeGarde` et `lire` relancent une erreur de `node:fs` : la page la dit « inconnu » avec une ligne de
 * journal (F4) et n'écrit rien ; un défaut du code, lui, remonte (500). Un dossier à la place du fichier
 * (EISDIR) joue la panne sans droit particulier. Racine toujours jetable.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lireAudienceCourte, lireSignalementsEnAttente, lireTableau, sourceDesPages } from '../../src/lib/bord/lecture';

// Un défaut du code (pas une erreur de `node:fs`) que le test fait lever à la place de la vraie lecture.
const defaut = vi.hoisted(() => ({ resume: null as Error | null, actions: null as Error | null }));
vi.mock('../../src/lib/bord/resume-garde.mjs', async (origine) => {
  const m: any = await origine();
  return { ...m, lireResumeGarde: (r: string) => { if (defaut.resume) throw defaut.resume; return m.lireResumeGarde(r); } };
});
vi.mock('../../src/lib/bord/actions.mjs', async (origine) => {
  const m: any = await origine();
  return { ...m, lire: (r: string) => { if (defaut.actions) throw defaut.actions; return m.lire(r); } };
});

const temoin = readFileSync('tests/fixtures/bord/resume-exemple.json', 'utf8');
let racine: string;
let journal: ReturnType<typeof vi.spyOn>;

const dossier = () => path.join(racine, 'tools', 'output', 'bord-site');
const ecrire = (nom: string, texte: string) => {
  mkdirSync(dossier(), { recursive: true });
  writeFileSync(path.join(dossier(), nom), texte, 'utf8');
};
/** Un dossier à la place du fichier : la lecture échoue en EISDIR, une erreur de `node:fs`. */
const dossierAlaPlace = (nom: string) => mkdirSync(path.join(dossier(), nom), { recursive: true });
const lignes = () => journal.mock.calls.map((c) => String(c[0]));
const arbre = () => readdirSync(racine, { recursive: true }).map(String).sort();

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'reco-lecture-panne-'));
  journal = vi.spyOn(console, 'error').mockImplementation(() => {});
  defaut.resume = null;
  defaut.actions = null;
});
afterEach(() => {
  journal.mockRestore();
  rmSync(racine, { recursive: true, force: true });
});

describe('le résumé gardé ne se lit pas', () => {
  it('un dossier à la place de resume.json : « inconnu », le journal dit quoi, rien n’est écrit', () => {
    dossierAlaPlace('resume.json');
    const avant = arbre();
    expect(lireTableau(racine).resume).toEqual({ etat: 'inconnu', raison: 'panne' });
    expect(lignes()).toEqual(['[bord] résumé gardé : lecture impossible (EISDIR, read)']);
    expect(arbre()).toEqual(avant);
  });

  it('le journal ne dit ni le chemin ni le contenu', () => {
    dossierAlaPlace('resume.json');
    lireTableau(racine);
    expect(JSON.stringify(journal.mock.calls)).not.toContain(racine);
  });

  it('un défaut du code n’est pas une panne du disque : il remonte (500), sans journal', () => {
    defaut.resume = new TypeError('défaut du validateur');
    expect(() => lireTableau(racine)).toThrow('défaut du validateur');
    expect(lignes()).toEqual([]);
  });

  it('absent et illisible ne journalisent rien : ce ne sont pas des pannes', () => {
    lireTableau(racine);
    ecrire('resume.json', '{ pas du json');
    lireTableau(racine);
    expect(lignes()).toEqual([]);
  });
});

describe('les clics ne se lisent pas', () => {
  it('un dossier à la place d’actions.json : « inconnu », le journal dit quoi, le résumé se lit, rien n’est écrit', () => {
    ecrire('resume.json', temoin);
    dossierAlaPlace('actions.json');
    const avant = arbre();
    const { resume, actions } = lireTableau(racine);
    expect(actions).toEqual({ etat: 'inconnu' });
    expect(resume.etat).toBe('recu');
    expect(lignes()).toEqual(['[bord] clics : lecture impossible (EISDIR, read)']);
    expect(arbre()).toEqual(avant);
  });

  it('les deux en panne : deux lignes, une par fichier', () => {
    dossierAlaPlace('resume.json');
    dossierAlaPlace('actions.json');
    const { resume, actions } = lireTableau(racine);
    expect([resume.etat, actions.etat]).toEqual(['inconnu', 'inconnu']);
    expect(lignes()).toEqual([
      '[bord] résumé gardé : lecture impossible (EISDIR, read)',
      '[bord] clics : lecture impossible (EISDIR, read)',
    ]);
  });

  it('un défaut du code remonte (500)', () => {
    defaut.actions = new TypeError('défaut de lire');
    expect(() => lireTableau(racine)).toThrow('défaut de lire');
  });
});

describe('les lectures du site en panne se disent « inconnu », avec leur journal', () => {
  // Un fichier à la place du dossier des mesures : `readdirSync` lève ENOTDIR.
  const mesuresAbimees = () => {
    mkdirSync(path.join(racine, 'tools', 'output'), { recursive: true });
    writeFileSync(path.join(racine, 'tools', 'output', 'audience'), 'pas un dossier', 'utf8');
  };

  it('audience : inconnu et journal', () => {
    mesuresAbimees();
    expect(lireAudienceCourte(racine, 'exemple.test', new Date('2026-12-02T12:00:00Z'))).toEqual({ etat: 'inconnu' });
    expect(lignes()).toEqual(['[bord] audience illisible :']);
  });

  it('source des pages : aucune, et journal (jamais un repli muet)', () => {
    mesuresAbimees();
    expect(sourceDesPages(racine)).toBeNull();
    expect(lignes()).toEqual(['[bord] sources des pages illisibles :']);
  });

  it('signalements : un fichier à la place du dossier des signalements : inconnu et journal', () => {
    mkdirSync(path.join(racine, 'tools', 'output'), { recursive: true });
    writeFileSync(path.join(racine, 'tools', 'output', 'reports'), 'pas un dossier', 'utf8');
    expect(lireSignalementsEnAttente(racine)).toEqual({ etat: 'inconnu' });
    expect(lignes()).toEqual(['[bord] signalements illisibles :']);
  });

  it('signalements : un fichier sauté rend « inconnu », jamais « aucun »', () => {
    const reports = path.join(racine, 'tools', 'output', 'reports');
    mkdirSync(path.join(reports, 'un-bon-moment'), { recursive: true });
    mkdirSync(path.join(reports, 'un-bon-moment', 'rep-1.json')); // EISDIR : le fichier est sauté
    expect(lireSignalementsEnAttente(racine)).toEqual({ etat: 'inconnu' });
  });
});
