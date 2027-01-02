/**
 * REJEU (`03` § 2.1, PR03-D6, M9) : `rejouerVecteurs` sur les fichiers du
 * dépôt, puis sur des copies abîmées, une par cas ; et le script
 * `rejouer-vecteurs.ts` lancé sous Node seul, hors de vitest et d'Astro.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { NOMBRE_ATTENDU, rejouerVecteurs } from '../../src/lib/catalog/vecteurs.ts';

const SOURCE = {
  canonique: readFileSync(new URL('../../src/lib/catalog/vecteurs-canonique.json', import.meta.url), 'utf8'),
  lot: readFileSync(new URL('../../src/lib/catalog/vecteurs-lot.json', import.meta.url), 'utf8'),
};
const DOSSIER = mkdtempSync(join(tmpdir(), 'rejeu-vecteurs-'));
afterAll(() => rmSync(DOSSIER, { recursive: true, force: true }));

let compteur = 0;
/** Deux fichiers écrits dans un dossier temporaire ; `null` laisse un fichier absent. */
function copies(canonique: string | null, lot: string | null = SOURCE.lot): { canonique: string; lot: string } {
  compteur += 1;
  const chemins = { canonique: join(DOSSIER, `c${compteur}.json`), lot: join(DOSSIER, `l${compteur}.json`) };
  if (canonique !== null) writeFileSync(chemins.canonique, canonique);
  if (lot !== null) writeFileSync(chemins.lot, lot);
  return chemins;
}
type V = Record<string, unknown>;
const liste = (texte: string): V[] => JSON.parse(texte) as V[];
const modifier = (texte: string, f: (vs: V[]) => V[]): string => JSON.stringify(f(liste(texte)));
const changer = (id: string, champs: V) => (vs: V[]): V[] => vs.map((v) => (v.id === id ? { ...v, ...champs } : v));

describe('REJEU : rejouerVecteurs', () => {
  it('REJEU : les fichiers du dépôt ne rendent aucun écart, 32 vecteurs attendus', () => {
    expect(rejouerVecteurs()).toEqual([]);
    expect(NOMBRE_ATTENDU).toBe(32);
  });

  it('REJEU : une copie dont un attendu est faux nomme le vecteur (V03)', () => {
    const e = rejouerVecteurs(copies(modifier(SOURCE.canonique, changer('V03', { sha256: '0'.repeat(64) }))));
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/^V03 : attendu octets .*, obtenu octets /);
  });

  it('REJEU : chaque genre se compare (un code d’erreur, une empreinte, une clé, un lot faux)', () => {
    const c = modifier(SOURCE.canonique, (vs) => changer('K02', { cle: 'x' })(changer('E01', { empreinte: 'x' })(changer('C01', { erreur: 'PROFONDEUR' })(vs))));
    const e = rejouerVecteurs(copies(c, modifier(SOURCE.lot, changer('L02', { sortie_hex: '00' }))));
    expect(e.map((x) => x.slice(0, 3))).toEqual(['C01', 'E01', 'K02', 'L02']);
    expect(e[0]).toBe('C01 : attendu erreur PROFONDEUR, obtenu erreur CORPS_NON_CANONIQUE');
  });

  const cas: [string, () => { canonique: string; lot: string }, RegExp[]][] = [
    ['un fichier absent', () => copies(null), [/^fichier absent : .*c\d+\.json$/]],
    ['un fichier vide', () => copies('  \n'), [/^fichier vide : /]],
    ['un fichier tronqué', () => copies(SOURCE.canonique.slice(0, 200)), [/^fichier illisible : .*JSON tronqué ou mal formé/]],
    ['un objet au lieu d’une liste', () => copies('{"V01": {}}'), [/^fichier mal formé : .*n’est pas une liste/]],
    ['un fichier illisible (un dossier)', () => {
      const c = copies('[]');
      rmSync(c.canonique);
      return { ...c, canonique: DOSSIER };
    }, [/^fichier illisible : /]],
    ['un vecteur de moins (L03)', () => copies(SOURCE.canonique, modifier(SOURCE.lot, (vs) => vs.slice(0, 2))), [/^L03 : vecteur manquant$/]],
    ['un vecteur en double', () => copies(SOURCE.canonique, modifier(SOURCE.lot, (vs) => [...vs, vs[0]])), [/^L01 : vecteur en double \(2 fois\)$/]],
    ['un identifiant inconnu', () => copies(modifier(SOURCE.canonique, (vs) => [...vs, { ...vs[0], id: 'V99' }])), [/^V99 : vecteur inconnu$/]],
    ['un vecteur du mauvais fichier', () => copies(SOURCE.canonique, modifier(SOURCE.lot, (vs) => [...vs, { ...vs[0], id: 'V01' }])), [/^V01 : vecteur inconnu$/]],
    ['un vecteur sans identifiant', () => copies(modifier(SOURCE.canonique, (vs) => [...vs, 'V01'])), [/^vecteur 29 mal formé : sans identifiant$/]],
    ['un vecteur sans entrée', () => copies(modifier(SOURCE.canonique, changer('V01', { entree: 1 }))), [/^V01 mal formé : champ « entree »/]],
    ['un vecteur sans attendu', () => copies(modifier(SOURCE.canonique, changer('V06', { erreur: undefined }))), [/^V06 mal formé : ni « erreur »/]],
    ['une empreinte sans attendu', () => copies(modifier(SOURCE.canonique, changer('E00', { empreinte: undefined }))), [/^E00 mal formé : champ « empreinte »/]],
    ['une clé sans attendu', () => copies(modifier(SOURCE.canonique, changer('K01', { cle: undefined }))), [/^K01 mal formé : champ « cle »/]],
    ['un lot sans attendu', () => copies(SOURCE.canonique, modifier(SOURCE.lot, changer('L01', { sha256: undefined }))), [/^L01 mal formé : champs « sortie_hex »/]],
    ['un genre inconnu', () => copies(modifier(SOURCE.canonique, changer('V01', { genre: 'autre' }))), [/^V01 mal formé : genre inconnu « autre »$/]],
    ['une valeur dont l’entrée ne se lit pas', () => copies(modifier(SOURCE.canonique, changer('V01', { entree: '{' }))), [/^V01 : exception SyntaxError/]],
    ['une entrée qui ne se lit pas', () => copies(modifier(SOURCE.canonique, changer('E01', { entree: '{' }))), [/^E01 : exception SyntaxError/]],
  ];
  for (const [nom, preparer, attendus] of cas) {
    it(`REJEU (M9) : ${nom} est un écart nommé`, () => {
      const e = rejouerVecteurs(preparer());
      expect(e).toHaveLength(attendus.length);
      attendus.forEach((motif, i) => expect(e[i]).toMatch(motif));
    });
  }

  it('REJEU (M9) : un fichier [] rend un écart par vecteur attendu, pas une liste vide', () => {
    const e = rejouerVecteurs(copies('[]', '[]'));
    expect(e).toHaveLength(32);
    expect(e[0]).toBe('V01 : vecteur manquant');
    expect(e[31]).toBe('L03 : vecteur manquant');
  });
});

describe('REJEU : le script, sous Node seul', () => {
  const SCRIPT = fileURLToPath(new URL('../../scripts/rejouer-vecteurs.ts', import.meta.url));
  const lancer = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

  it('REJEU : code 0 et « 32/32 » sur les fichiers du dépôt', () => {
    const r = lancer();
    expect([r.status, r.stderr]).toEqual([0, '']);
    expect(r.stdout).toMatch(/^32\/32 vecteurs identiques sous Node v\d+/);
  });

  it('REJEU (F8) : code 3, les écarts comptés et nommés, deux dans un même fichier', () => {
    const c = copies(modifier(SOURCE.canonique, (vs) => changer('V05', { sha256: 'x' })(changer('V03', { sha256: 'x' })(vs))));
    const r = lancer(c.canonique, c.lot);
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/^2 écart\(s\) dans les vecteurs, sous Node v/);
    expect(r.stderr).toContain('  V03 : attendu');
    expect(r.stderr).toContain('  V05 : attendu');
  });

  it('REJEU : un seul argument est une erreur d’usage, code 2', () => {
    const r = lancer('a.json');
    expect([r.status, r.stderr]).toEqual([2, expect.stringContaining('Usage')]);
  });

  it('REJEU (revue 1, F9) : lancé par un chemin qui passe par un lien, le script rejoue quand même', () => {
    const lien = join(DOSSIER, 'scripts-par-un-lien');
    symlinkSync(dirname(SCRIPT), lien, 'junction');
    const r = spawnSync(process.execPath, [join(lien, 'rejouer-vecteurs.ts')], { encoding: 'utf8' });
    expect([r.status, r.stdout]).toEqual([0, expect.stringMatching(/^32\/32 vecteurs identiques/)]);
  });
});
