/**
 * Le fichier des identifiants de la base de test (PR04-D4,
 * `scripts/bdd-test-identifiants.mjs`) : tiré de l'exemple du dépôt, un seul
 * mot de passe pour les deux lignes vides, jamais affiché. Tout s'écrit dans
 * un dossier temporaire, jamais dans le vrai profil.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { nomsManquants, principal, remplir } from '../../scripts/bdd-test-identifiants.mjs';

const EXEMPLE = fileURLToPath(new URL('./bdd-test.env.example', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../scripts/bdd-test-identifiants.mjs', import.meta.url));
const dossier = mkdtempSync(join(tmpdir(), 'bdd-identifiants-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

describe('PR04-D4 : le fichier des identifiants de la base de test', () => {
  it('l’exemple du dépôt porte les noms, et aucune valeur de mot de passe', () => {
    const texte = readFileSync(EXEMPLE, 'utf8');
    expect(texte).toMatch(/^MARIADB_PASSWORD=$/m);
    expect(texte).toMatch(/^RECO_BDD_TEST_MOT_DE_PASSE=$/m);
    expect(texte).not.toMatch(/^RECO_BDD_(?!TEST_)/m);
    expect(texte.includes('\r')).toBe(false);
  });

  it('remplir met le même mot de passe sur les deux lignes vides, et rien d’autre ne change', () => {
    const exemple = 'A=1\nMARIADB_PASSWORD=\n# commentaire\nRECO_BDD_TEST_MOT_DE_PASSE=\n';
    expect(remplir(exemple, 'xyz')).toBe('A=1\nMARIADB_PASSWORD=xyz\n# commentaire\nRECO_BDD_TEST_MOT_DE_PASSE=xyz\n');
    expect(() => remplir('A=1\nMARIADB_PASSWORD=x\nRECO_BDD_TEST_MOT_DE_PASSE=\n', 'xyz')).toThrow(/MARIADB_PASSWORD=/);
    expect(() => remplir('MARIADB_PASSWORD=\n', 'xyz')).toThrow(/RECO_BDD_TEST_MOT_DE_PASSE=/);
  });

  it('nomsManquants donne les noms de l’exemple absents du fichier réel', () => {
    expect(nomsManquants('A=\n# B=\nC=1\n', 'A=x\r\n')).toEqual(['C']);
    expect(nomsManquants('A=\n', 'A=x\nZ=1\n')).toEqual([]);
  });

  it('le script écrit le fichier une fois, 32 caractères base64url, et ne l’affiche jamais', () => {
    const fichier = join(dossier, 'identifiants.env');
    const r = spawnSync(process.execPath, [SCRIPT, EXEMPLE, fichier], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    const reel = readFileSync(fichier, 'utf8');
    const mdp = /^MARIADB_PASSWORD=(.*)$/m.exec(reel)?.[1] as string;
    expect(mdp).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(/^RECO_BDD_TEST_MOT_DE_PASSE=(.*)$/m.exec(reel)?.[1]).toBe(mdp);
    expect(`${r.stdout}${r.stderr}`).not.toContain(mdp);
    // Un second appel garde le fichier tel quel.
    expect(spawnSync(process.execPath, [SCRIPT, EXEMPLE, fichier], { encoding: 'utf8' }).status).toBe(0);
    expect(readFileSync(fichier, 'utf8')).toBe(reel);
  });

  // Revue 1 de PR-04a (item 14), comme F9 de PR-03a : lancé par un lien (une jonction sous Windows),
  // Node donne à import.meta.url le chemin réel, et une comparaison de textes avec process.argv[1] ne
  // reconnaissait pas le script, qui sortait en 0 sans rien écrire.
  it('lancé par un lien vers son dossier, le script se reconnaît et écrit le fichier', () => {
    const lien = join(dossier, 'scripts-lien');
    symlinkSync(dirname(SCRIPT), lien, 'junction');
    const fichier = join(dossier, 'lien.env');
    expect(spawnSync(process.execPath, [join(lien, basename(SCRIPT)), EXEMPLE, fichier], { encoding: 'utf8' }).status).toBe(0);
    expect(readFileSync(fichier, 'utf8')).toMatch(/^MARIADB_PASSWORD=[A-Za-z0-9_-]{32}$/m);
  });

  it('un nom de l’exemple absent du fichier réel : code 1, les noms dits, aucune valeur', () => {
    const fichier = join(dossier, 'ancien.env');
    writeFileSync(fichier, 'MARIADB_USER=reco_test\nMARIADB_PASSWORD=ancien-secret\n');
    const messages: string[] = [];
    expect(principal([EXEMPLE, fichier], (m: string) => messages.push(m))).toBe(1);
    expect(messages.join('\n')).toMatch(/il manque MARIADB_RANDOM_ROOT_PASSWORD, RECO_BDD_TEST_HOTE, .*RECO_BDD_TEST_MOT_DE_PASSE/);
    expect(messages.join('\n')).not.toContain('ancien-secret');
    expect(principal([EXEMPLE], () => undefined)).toBe(2);
  });
});
