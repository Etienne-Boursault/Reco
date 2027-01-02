/**
 * Famille F18 (PR-07b-R2, tranche R2.1b, 23/11) : trois tours de revue ont trouvé, chacun, une forme d'adresse que l'alerte ne
 * nommait pas. Cette grille, sans hasard, joue la règle sur des valeurs entières. L'oracle est le seul `URL.parse` : si le
 * navigateur y lit un hôte en `http(s)` autre que l'adresse connue du départ, une ligne doit nommer cet hôte (F6).
 */
import { describe, expect, it } from 'vitest';
import type { Changement } from '../../src/lib/catalog/lot.ts';
import { adressesNouvelles } from '../../src/publieur/vueLiens.ts';
import type { LigneAdresse } from '../../src/publieur/vueLiens.ts';
import { lignes, oeuvreL } from '../catalog/lignesFixture.ts';

const CONNU = 'connu.example';
// Un départ réduit à l'adresse connue : la grille le relit à chaque valeur.
const depart = lignes({ sources: [], episodes: [], oeuvres: [oeuvreL('a', { description: `https://${CONNU} http://${CONNU}` })], liens: [], citations: [], redirections: [] });

const SCHEMAS = ['http', 'https', 'HTTP', 'HTTPS'];
const SUITES = ['://', ':/', ':', ':\\\\', ':/\\'];
const INSERES = ['\t', '\n', '\r'];
const PREFIXES = ['', CONNU, `${CONNU}'`, `${CONNU}"`, `${CONNU}<`, 'http:', 'https:', 'user:pass'];
const SEPARATEURS = ['', '@', '\\@', '\t', '\n', "'@", '"@', '<@'];
const HOTES = ['piege.example', 'https', 'http'];
const FINS = ['', '/x', '?q', '#f'];

/** Chaque suite, puis la même avec un blanc de contrôle inséré à chaque position. */
const suites = [...new Set(SUITES.flatMap((s) => [s, ...INSERES.flatMap((c) => [...Array(s.length + 1).keys()].map((p) => s.slice(0, p) + c + s.slice(p)))]))];

const grille = (): string[] => {
  const valeurs: string[] = [];
  for (const schema of SCHEMAS) for (const suite of suites) for (const prefixe of PREFIXES) for (const sep of SEPARATEURS) for (const hote of HOTES) for (const fin of FINS) {
    valeurs.push(schema + suite + prefixe + sep + hote + fin);
  }
  return valeurs;
};

/** Une ligne nomme `h` par son domaine, par la forme courte `…@h`, ou parce que le navigateur lit `h` dans son texte. */
const nomme = (l: LigneAdresse, h: string): boolean => l.domaine === h || l.adresse.endsWith(`…@${h}`) || URL.parse(l.adresse)?.host === h;

const changements = (v: string): Changement[][] => [
  [{ table: 'oeuvres', op: 'poser', donnees: { id: 'a', description: v } }],
  [{ table: 'liens', op: 'poser', donnees: { id: 'l', url: v } }],
];

describe('F18 : la grille des adresses, jugée par le navigateur', () => {
  it('chaque hôte que lit le navigateur sur la valeur entière est nommé, en `description` et en `liens.url`', () => {
    const valeurs = grille();
    const fautives: string[] = [];
    let jugees = 0;
    for (const v of valeurs) {
      const u = URL.parse(v);
      if (u === null || !/^https?:$/.test(u.protocol) || u.host === CONNU) continue;
      jugees += 1;
      for (const c of changements(v)) {
        if (!adressesNouvelles(depart, c, []).some((l) => nomme(l, u.host))) fautives.push(`${c[0].table} ${JSON.stringify(v)} -> ${u.host}`);
      }
    }
    expect(fautives.slice(0, 20)).toEqual([]);
    // Écrits en dur : une grille vidée par mégarde ne passerait pas pour verte.
    expect([valeurs.length, jugees]).toEqual([172_032, 131_712]);
  }, 120_000);

  // R2T1-1 (revue 07b-R2, 24/11) : l'hôte connu ne suffit pas, le `href` entier que lit le navigateur doit être nommé.
  it('R2T1-1 : un hôte connu, un chemin que l’expression coupe : une ligne nomme le `href` entier', () => {
    const CHEMINS = ['\\', '/\t', '/\n', '/\r', "/'", '/\\', '//'];
    const fautives: string[] = [];
    let jugees = 0;
    for (const schema of SCHEMAS) for (const chemin of CHEMINS) for (const fin of ['a/b', 'a?q=1#f', '.x']) {
      const v = `${schema}://${CONNU}${chemin}${fin}`;
      const href = URL.parse(v)?.href as string;
      jugees += 1;
      for (const c of changements(v)) if (!adressesNouvelles(depart, c, []).some((l) => URL.parse(l.adresse)?.href === href)) fautives.push(`${c[0].table} ${JSON.stringify(v)} -> ${href}`);
    }
    expect(fautives.slice(0, 20)).toEqual([]);
    expect(jugees).toBe(84);
  });

  // R2T2-1 (revue 07b-R2, tour 2, 24/11 ; PR07bR-2.T2-a) : une espace ne retire pas la valeur du jugement sur son `href`.
  const aEspaces = (s: string): string[] => [
    ` ${s}://${CONNU}\\a/b`, `  ${s}://${CONNU}/a/b`, // en tête
    `${s}://${CONNU}\\a/b `, `${s}://${CONNU}/a/b  `, // en queue
    `${s}://${CONNU}\\a/b c`, `${s}://${CONNU}/ a`, `${s}://${CONNU}/a b/c`, // dans le chemin
    `${s}://${CONNU}/ /../a/b`, `${s}://${CONNU}/ /%2e%2e/a`, // un segment que le navigateur réécrit
  ];

  it('R2T2-1 : une valeur à espaces que le navigateur lit comme un lien : une ligne nomme son `href`', () => {
    const fautives: string[] = [];
    let jugees = 0;
    for (const v of SCHEMAS.flatMap(aEspaces)) {
      const href = URL.parse(v)?.href as string;
      jugees += 1;
      for (const c of changements(v)) if (!adressesNouvelles(depart, c, []).some((l) => URL.parse(l.adresse)?.href === href)) fautives.push(`${c[0].table} ${JSON.stringify(v)} -> ${href}`);
    }
    expect(fautives.slice(0, 20)).toEqual([]);
    expect(jugees).toBe(36);
  });

  it('R2T2-1 : la même valeur à espaces au départ et à l’arrivée ne donne aucune ligne', () => {
    for (const v of SCHEMAS.flatMap(aEspaces)) {
      const meme = lignes({ sources: [], episodes: [], oeuvres: [oeuvreL('a', { description: v })], liens: [], citations: [], redirections: [] });
      for (const c of changements(v)) expect(adressesNouvelles(meme, c, [])).toEqual([]);
    }
  });

  it('R2T2-1 : un `href` trop long se montre en court mais se juge entier : une fin changée sonne, la même valeur non', () => {
    const v = `https://${CONNU}/x ${'mot '.repeat(80)}`;
    const avecV = lignes({ sources: [], episodes: [], oeuvres: [oeuvreL('a', { description: v })], liens: [], citations: [], redirections: [] });
    for (const c of changements(`${v}fin`)) expect(adressesNouvelles(avecV, c, []).map((l) => l.adresse.endsWith(`…@${CONNU}`))).toEqual([true]);
    for (const c of changements(v)) expect(adressesNouvelles(avecV, c, [])).toEqual([]);
  });

  it.each([' https://connu.example', 'https://connu.example ', '  https://connu.example  '])('R2T2-1 : %j, l’adresse connue entre des espaces, ne sonne pas', (v) => {
    for (const c of changements(v)) expect(adressesNouvelles(depart, c, [])).toEqual([]);
  });

  it.each(['http://\thttps://piege.example/x', 'http://\\https://piege.example/x', 'http://\rhttps://piege.example/x', 'http://\thttps:'])('T3-1 : %j nomme l’hôte `https`', (v) => {
    for (const c of changements(v)) expect(adressesNouvelles(depart, c, []).some((l) => nomme(l, 'https'))).toBe(true);
  });

  it.each(['Site : https://connu.example\n\nSuite', 'Site : https://connu.example\tSuite', 'voir https://connu.example\r\nSuite'])('T3-2 : %j, texte qu’aucun navigateur ne suit, ne sonne pas', (v) => {
    for (const c of changements(v)) expect(adressesNouvelles(depart, c, [])).toEqual([]);
  });

  it.each([
    ['https://connu.example\n\nSuite', 'connu.examplesuite'],
    ['https://connu.example\tSuite', 'connu.examplesuite'],
    ['https://connu.example,', 'connu.example,'],
    ["https://connu.example'", "connu.example'"],
  ])('T3-2, limite : %j est lue entière par le navigateur sur %s, l’alerte gagne', (v, h) => {
    for (const c of changements(v)) expect(adressesNouvelles(depart, c, []).some((l) => nomme(l, h))).toBe(true);
  });

  it.each(["Site : https://connu.example\t'@piege.example/", 'Site : https://connu.example\n@piege.example/'])('T3-2 : %j, un `@` après le blanc garde l’alerte', (v) => {
    for (const c of changements(v)) expect(adressesNouvelles(depart, c, []).some((l) => l.adresse.includes('@piege.example'))).toBe(true);
  });

  // R2T3-1 (revue 07b-R2, tour 3, 24/11) : le filet d'une valeur sans `//` se montre court mais se juge sur le `href` entier.
  it('R2T3-1 : sans `//`, plus de 64 signes de même début, fin changée : une ligne ; la valeur inchangée : aucune', () => {
    const debut = 'a'.repeat(50);
    const formes: [string, string, string][] = [
      [`https:/${CONNU}/${debut}/ok`, `https:/${CONNU}/${debut}/../../attacker/malware`, `https://${CONNU}/attacker/malware`],
      [`https:\\\\${CONNU}\\${debut}\\ok`, `https:\\\\${CONNU}\\${debut}\\..\\..\\attacker\\malware`, `https://${CONNU}/attacker/malware`],
    ];
    for (const [avant, apres, href] of formes) {
      expect(URL.parse(apres)?.href).toBe(href);
      const hDepart = lignes({ sources: [], episodes: [], oeuvres: [oeuvreL('a', { description: avant })], liens: [], citations: [], redirections: [] });
      for (const c of changements(apres)) {
        const l = adressesNouvelles(hDepart, c, []);
        expect(l.map((x) => x.adresse.endsWith(`…@${CONNU}`))).toEqual([true]);
      }
      for (const c of changements(avant)) expect(adressesNouvelles(hDepart, c, [])).toEqual([]);
    }
  }, 20_000);
});
