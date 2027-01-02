/**
 * T-LIENS-NOUVEAUX (plan PR-07b-R § 3.2, LN1 à LN8 et B-V5 ; PR07bR-D14, 23/11, constats S-1, L-3) : toute adresse nouvelle,
 * dans n'importe quelle valeur d'une ligne ajoutée ou modifiée, est dite avant l'approbation. Attendus écrits en dur (F6).
 */
import { describe, expect, it, vi } from 'vitest';
import { differences } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { budgeterVue } from '../../src/publieur/budgetVue.ts';
import { ADRESSES_VIDES, adressesNouvelles, placerAdresses } from '../../src/publieur/vueLiens.ts';
import type { LigneAdresse } from '../../src/publieur/vueLiens.ts';
import type { Vue } from '../../src/publieur/vuePreparation.ts';
import { lienL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';

const octets = (x: unknown): number => Buffer.byteLength(JSON.stringify(x), 'utf8');
const juge = (avant: Lignes, apres: Lignes, alertes: readonly { apres: string }[] = []): LigneAdresse[] =>
  adressesNouvelles(avant, differences(avant, apres).changements, alertes);
/** L'œuvre `a` du jeu de base, avec ces champs en plus. */
const avecA = (plus: Record<string, unknown>): Lignes => lignes({ oeuvres: [oeuvreL('a', plus), ...['b', 'c', 'd'].map((id) => oeuvreL(id))] });
const texteSur = (url: string): Lignes => avecA({ description: `voir ${url} ici` });
const STEAM = 'https://store.steampowered.com/app/7/';

describe('T-LIENS-NOUVEAUX : ce qu’est une adresse', () => {
  it('S-1 : une ligne de `liens` ajoutée avec une adresse inconnue : une alerte qui montre son domaine', () => {
    const l = lienL('b', 0, 'https://piege.example/page');
    const depart = lignes();
    expect(juge(depart, lignes({ liens: [...depart.liens, l] }))).toEqual([
      { adresse: 'https://piege.example/page', domaine: 'piege.example', domaineNouveau: true, occurrences: 1, exemple: `liens ${l.id as string} url` },
    ]);
  });

  it('à toute profondeur, dans un texte libre, sans sa ponctuation finale', () => {
    const r = juge(lignes(), avecA({ fond: { x: [{ y: 'lire (https://fond.example/p).' }] } }));
    expect(r).toEqual([{ adresse: 'https://fond.example/p', domaine: 'fond.example', domaineNouveau: true, occurrences: 1, exemple: 'oeuvres a fond' }]);
  });

  it('`HTTPS://` et `HtTp://` sont des adresses, quelle que soit la casse du schéma', () => {
    const r = juge(lignes(), avecA({ description: 'voir HTTPS://un.example/p et HtTp://deux.example/q' }));
    expect(r.map((l) => [l.adresse, l.domaine])).toEqual([['HtTp://deux.example/q', 'deux.example'], ['HTTPS://un.example/p', 'un.example']]);
  });

  it('deux occurrences de la même adresse : une ligne, deux occurrences, le premier endroit en exemple', () => {
    const r = juge(lignes(), avecA({ description: 'https://a.example/p', resume: 'voir https://a.example/p et https://a.example/p?utm_source=x' }));
    expect(r).toEqual([{ adresse: 'https://a.example/p', domaine: 'a.example', domaineNouveau: true, occurrences: 3, exemple: 'oeuvres a description' }]);
  });

  it('un retrait n’apporte aucune adresse', () => {
    const depart = lignes();
    expect(juge(depart, lignes({ liens: depart.liens.slice(0, 1) }))).toEqual([]);
  });
});

describe('T-LIENS-NOUVEAUX : LN1 à LN5, la première qui convient', () => {
  it('LN1 : déjà `apres` d’une alerte, sous une autre forme de même clé : rien de plus', () => {
    const r = juge(lignes(), texteSur('https://store.steampowered.com/app/7/Nom/'), [{ apres: STEAM }]);
    expect(r).toEqual([]);
  });

  it('LN1 : une alerte en `https` ne tait pas la même clé en `http`', () => {
    const r = juge(lignes(), texteSur('http://store.steampowered.com/app/7/'), [{ apres: STEAM }]);
    expect(r.map((l) => l.adresse)).toEqual(['http://store.steampowered.com/app/7/']);
  });

  it('LN2 : clé connue, schéma déjà vu, sous une autre forme (F11) : rien', () => {
    const depart = texteSur(STEAM);
    const arrivee = lignes({ ...depart, liens: [...depart.liens, lienL('b', 0, 'https://store.steampowered.com/app/7/Nom/')] });
    expect(juge(depart, arrivee)).toEqual([]);
  });

  it('LN2 : une requête ajoutée à une adresse de clé connue : rien (dite au § 8 du plan)', () => {
    const depart = texteSur('https://exemple.fr/page');
    const arrivee = lignes({ ...depart, liens: [...depart.liens, lienL('b', 0, 'https://exemple.fr/page?utm_source=x')] });
    expect(juge(depart, arrivee)).toEqual([]);
  });

  it('LN2 : `HTTPS://` sur une clé connue en `https` : le même schéma, rien', () => {
    expect(juge(texteSur(STEAM), avecA({ description: 'HTTPS://store.steampowered.com/app/7/' }))).toEqual([]);
  });

  it('LN3 : Steam passe de `https` à `http` : même adresse, schéma changé', () => {
    const depart = texteSur(STEAM);
    const l = lienL('b', 0, 'http://store.steampowered.com/app/7/');
    expect(juge(depart, lignes({ ...depart, liens: [...depart.liens, l] }))).toEqual([
      { adresse: 'http://store.steampowered.com/app/7/', domaine: 'store.steampowered.com', schemaChange: true, occurrences: 1, exemple: `liens ${l.id as string} url` },
    ]);
  });

  it('LN3 : à la même place, l’alerte de forme la porte déjà (LN1)', () => {
    const depart = lignes({ liens: [lienL('a', 0, STEAM)] });
    const arrivee = lignes({ liens: [lienL('a', 0, 'http://store.steampowered.com/app/7/')] });
    expect(juge(depart, arrivee, [{ apres: 'http://store.steampowered.com/app/7/' }])).toEqual([]);
  });

  it('LN4 : clé inconnue : le domaine est dit nouveau ou non, et les lignes sont triées par domaine', () => {
    const r = juge(lignes(), avecA({ description: 'voir https://b.example/2 https://z.example/1 https://exemple.fr/9' }));
    expect(r.map((l) => [l.domaine, l.domaineNouveau])).toEqual([['b.example', true], ['exemple.fr', false], ['z.example', true]]);
  });

  it('LN5 : clé inconnue, illisible (un identifiant avant l’hôte) : `domaine: null`, jamais tue', () => {
    const r = juge(lignes(), texteSur('https://youtube.com@piege.example/p'));
    expect(r).toEqual([{ adresse: 'https://youtube.com@piege.example/p', domaine: null, occurrences: 1, exemple: 'oeuvres a description' }]);
  });

  it('LN5 : une adresse illisible se trie avant les domaines, et deux adresses d’un domaine par leur texte', () => {
    const r = juge(lignes(), avecA({ description: 'voir https://b.example/2 https://b.example/1 https://youtube.com@piege.example/p' }));
    expect(r.map((l) => l.adresse)).toEqual(['https://youtube.com@piege.example/p', 'https://b.example/1', 'https://b.example/2']);
  });

  it('LN5 : la même adresse illisible, déjà au départ : rien', () => {
    const depart = texteSur('https://youtube.com@piege.example/p');
    expect(juge(depart, avecA({ description: 'autre https://youtube.com@piege.example/p' }))).toEqual([]);
  });

  // R1.3r (23/11) : le domaine montré est celui où mène l'adresse ; `null` (LN5) n'en affirme aucun.
  it.each([
    ['https://youtube.com@piege.example/', null],
    ['https://youtube.com.piege.example/', 'youtube.com.piege.example'],
    ['https://piege.example/youtube.com', 'piege.example'],
    ['https://m.piege.example/', 'm.piege.example'],
    ['https://www.piege.example/', 'www.piege.example'],
    ['https://youtu.be/abc', 'youtu.be'],
    ['https://xn--youtub-cua.com/', null],
  ])('adresse trompeuse : %s montre le domaine %s', (url, domaine) => {
    expect(juge(lignes(), texteSur(url)).map((l) => [l.adresse, l.domaine])).toEqual([[url, domaine]]);
  });

  it('`m.piege.example` reste un domaine nouveau quand le départ ne connaît que `piege.example`', () => {
    const r = juge(texteSur('https://piege.example/a'), avecA({ description: 'voir https://piege.example/a https://m.piege.example/b' }));
    expect(r.map((l) => [l.domaine, l.domaineNouveau])).toEqual([['m.piege.example', true]]);
  });
});

const ligne = (n: number, domaine: string | null): LigneAdresse => ({
  adresse: `https://${domaine ?? 'x@y'}/page-${String(n).padStart(6, '0')}`, domaine, ...(domaine === null ? {} : { domaineNouveau: true }), occurrences: 1, exemple: `oeuvres o${n} description`,
});

const POINT = { numero: 1, empreinte: 'a'.repeat(64) };
const VUE = {
  preparation: 'p-1', type: 'lot', motif: 'publication', depart: POINT, arrivee: POINT, lotSha256: 'b'.repeat(64), pages: ['/un/'],
  enTete: { caduques: [], reapparitions: [], renouvellement: [], enAttente: [] }, journal: { lignes: 0, bouge: false, partiront: 0, caducs: 0 },
  incomplet: [], comptes: {}, entites: [], enPlus: [], evenements: [], alertes: { vignettes: [], liens: [], adresses: ADRESSES_VIDES },
} as unknown as Vue;

describe('T-LIENS-NOUVEAUX : T1-1 et T1-2, ce que le navigateur lit autrement que l’expression', () => {
  const depart = avecA({ description: 'https://connu.example https://connu.example/l https://connu.example/page https://connu.example?x=1' });
  const illisibles = (r: LigneAdresse[]): string[] => r.filter((l) => l.domaine === null).map((l) => l.adresse);

  it.each([["'"], ['\t'], ['\n'], ['"'], ['<']])('T1-1 : `https://connu.example<séparateur>@piege.example/` : une alerte « illisible », entière (LN5)', (sep) => {
    const piege = `https://connu.example${sep}@piege.example`;
    expect(illisibles(juge(depart, avecA({ description: `${piege}/` })))).toEqual([piege]);
    // PR07bR-2.T2-a : la valeur à espace en tête est un lien entier, son `href` est dit en plus de l'autorité.
    const phrase = ` ${piege}/ puis du texte`;
    expect(illisibles(juge(depart, avecA({ description: phrase }))).sort()).toEqual([piege, URL.parse(phrase)?.href as string].sort());
  });

  it('T1-1 : un piège en fin de texte, sans `/` après lui : même alerte', () => {
    expect(illisibles(juge(depart, avecA({ description: "https://connu.example'@piege.example" })))).toEqual(["https://connu.example'@piege.example"]);
  });

  it('T1-1 : un début inconnu garde son domaine, et le piège est dit aussi', () => {
    const r = juge(depart, avecA({ description: "https://inconnu.example'@piege.example/" }));
    expect(r.map((l) => [l.adresse, l.domaine])).toEqual([[`https://inconnu.example'@piege.example`, null], ['https://inconnu.example', 'inconnu.example']]);
  });

  it('T1-1 : une tabulation dans le nom d’hôte : l’hôte lu n’est pas celui du début, alerte « illisible »', () => {
    expect(illisibles(juge(depart, avecA({ description: 'https://connu.exa\tmple/page' })))).toEqual(['https://connu.exa\tmple']);
  });

  // T2-1, T2-2, T2-3 (revue 07b-R1, tour 2, 23/11) : la table du journal, § 27. Chaque ligne se joue en texte et en `liens.url`.
  const surLesDeux = (valeur: string): [string, string | null][][] => {
    const enLien = lienL('b', 0, valeur);
    return [juge(depart, avecA({ description: valeur })), juge(depart, lignes({ ...depart, liens: [...depart.liens, enLien] }))]
      .map((r) => r.map((l) => [l.adresse, l.domaine]));
  };
  const dit = (valeur: string, attendu: [string, string | null][]): void => {
    expect(surLesDeux(valeur)).toEqual([attendu, attendu]);
  };

  it.each([
    ['A1', 'https://\tpiege.example/x', 'https://\tpiege.example', 'https://piege.example/x'],
    ['A2', 'https://\npiege.example/x', 'https://\npiege.example', 'https://piege.example/x'],
    ['A3', 'https://\rpiege.example/x', 'https://\rpiege.example', 'https://piege.example/x'],
    ['A4', "https://'@piege.example/x", "https://'@piege.example", 'https://\'@piege.example/x'],
    ['A5', 'https://"@piege.example/x', 'https://"@piege.example', 'https://%22@piege.example/x'],
    ['A6', 'https://<@piege.example/x', 'https://<@piege.example', 'https://%3C@piege.example/x'],
    ['A7', 'https://\t@piege.example/x', 'https://\t@piege.example', 'https://piege.example/x'],
    ['A8', 'https://\\piege.example/x', 'https://\\piege.example', 'https://piege.example/x'],
    ['A9', 'https://\t/piege.example/x', 'https://\t/piege.example', 'https://piege.example/x'],
    ['B1', "https://connu.example'@piege.example/x", "https://connu.example'@piege.example", 'https://connu.example\'@piege.example/x'],
    ['B4', "https://connu.example'@connu.example:8443/", "https://connu.example'@connu.example:8443", null],
    ['E1', 'https://connu.example écrire à a@b.example', 'https://connu.example écrire à a@b.example', null],
  ])('T2-1 : %s, le navigateur va ailleurs que ce qu’a lu l’expression : une ligne « illisible »', (_n, valeur, autorite, href) => {
    // R2T1-1 (24/11) : le `href` que lit le navigateur est jugé aussi, quand il diffère de l'autorité dite.
    const lignes: [string, string | null][] = href === null ? [[autorite, null]] : [[autorite, null], [href, href.includes('@') ? null : 'piege.example']];
    dit(valeur, href !== null && href.includes('@') && href < autorite ? lignes.reverse() : lignes);
  });

  it('A10 : des barres de trop avant l’hôte : l’adresse lue est jugée, une seule ligne', () => {
    dit('https:///piege.example/x', [['https:///piege.example/x', null]]);
  });

  it('A1 en majuscules : le schéma se lit quelle que soit sa casse', () => {
    dit('HTTPS://\tpiege.example/x', [['HTTPS://\tpiege.example', null], ['https://piege.example/x', 'piege.example']]);
  });

  it('B2 : un début inconnu garde son domaine, et l’autorité est dite aussi', () => {
    dit("https://inconnu.example'@piege.example/", [["https://inconnu.example'@piege.example", null], ['https://inconnu.example', 'inconnu.example']]);
  });

  it('B3 : une tabulation dans le nom d’hôte : le début lu est jugé, et l’autorité que lit le navigateur est dite', () => {
    dit('https://connu.exa\tmple/page', [['https://connu.exa\tmple', null], ['https://connu.exa', 'connu.exa']]);
  });

  it.each([
    ['C1', 'Voir https://connu.example puis un autre texte'],
    ['C2', 'Site officiel : https://connu.example, voir aussi la fiche'],
    ['C3', 'Site : https://connu.example. Fin.'],
    ['C4', 'Lire (https://connu.example) pour plus'],
    ['C5', 'Site : https://connu.example.'],
    ['C6', 'Site : https://connu.example,'],
    ['C7', 'Lire https://connu.example)'],
    ['C8', 'Lire "https://connu.example"'],
    ['C9a', "Lire 'https://connu.example'"],
    ['C9b', 'Lire https://connu.example \n'],
    ['C9c', 'Lire https://connu.example, \n'],
    ['C10a', '(https://connu.example)'],
    ['C10b', '"https://connu.example"'],
    ['deux connues sans chemin', 'https://connu.example puis https://connu.example.'],
    ['F1', 'http://'],
    ['F1 avec un blanc', 'https:// suite'],
  ])('T2-2 : %s, un texte ordinaire : aucune fausse alerte', (_n, valeur) => {
    dit(valeur, []);
  });

  // PR07bR-2.T2-a (24/11) : le prix admis. Une phrase qui commence par une adresse est un lien pour le navigateur : une ligne
  // nomme son `href`. Précédée d'un mot, elle n'est plus un lien et ne donne rien.
  it.each([
    ['même hôte, chemin et texte', 'https://connu.example/page puis du texte', 'https://connu.example/page%20puis%20du%20texte'],
    ['même hôte, requête et texte', 'https://connu.example?x=1 puis du texte', 'https://connu.example/?x=1%20puis%20du%20texte'],
    ['deux connues séparées', 'https://connu.example/l https://connu.example/page', 'https://connu.example/l%20https://connu.example/page'],
  ])('PR07bR-2.T2-a : %s : une ligne de trop en tête de valeur, aucune après un mot', (_n, valeur, href) => {
    dit(valeur, [[href, 'connu.example']]);
    dit(`voir ${valeur}`, []);
  });

  it('R2T1-1 : même hôte, chemin dont l’apostrophe arrête l’expression : le `href` entier est dit', () => {
    dit("https://connu.example/l'ami", [["https://connu.example/l'ami", 'connu.example']]);
  });

  // R2T1-1 (revue 07b-R2, 24/11) : table de `chaqueAdresse` sur une valeur entière, lien `http(s)`, sans blanc. Le `href` que lit
  // le navigateur est jugé par sa clé ; une ligne par adresse, jamais deux pour la même (le filet de l'hôte passe d'abord).
  const HREF = 'https://connu.example/attacker/malware';
  const INVERSE = `https://connu.example${'\\'}attacker/malware`;
  it.each([
    ['simple, la forme lue égale le href', 'https://connu.example/page', []],
    ['sans barre finale', 'https://connu.example', []],
    ['hôte en majuscules, clé autre : une ligne, pas deux', 'https://CONNU.example/page', [['https://CONNU.example/page', 'connu.example']]],
    ['barre oblique inverse', INVERSE, [[HREF, 'connu.example']]],
    ['tabulation dans le chemin', 'https://connu.example/\tattacker/malware', [['https://connu.example/', 'connu.example'], [HREF, 'connu.example']]],
    ['saut de ligne dans le chemin', 'https://connu.example/\nattacker/malware', [['https://connu.example/', 'connu.example'], [HREF, 'connu.example']]],
    ['hôte inconnu, le filet seul', 'https:/piege.example/x', [['https:/piege.example/x…@piege.example', 'piege.example']]],
  ] as [string, string, [string, string | null][]][])('R2T1-1 : %s', (_n, valeur, attendu) => {
    dit(valeur, attendu);
  });

  it('R2T1-1 : une valeur déjà au départ ne donne aucune alerte, sous aucune de ses formes', () => {
    for (const v of [INVERSE, 'https://connu.example/\tattacker/malware', `https://connu.example${'\\'}${'a'.repeat(5000)}`]) {
      expect(juge(avecA({ description: depart.oeuvres[0].description, resume: v }), avecA({ description: depart.oeuvres[0].description, resume: v, notes: v }))).toEqual([]);
    }
  });

  it('R2T1-1 : le href déjà connu au départ sous sa forme propre : la forme à barre inverse ne dit rien de plus', () => {
    const d = depart.oeuvres[0].description;
    expect(juge(avecA({ description: d, resume: HREF }), avecA({ description: d, resume: HREF, notes: INVERSE }))).toEqual([]);
  });

  it('R2T1-1 : le href et l’adresse dite de même clé (paramètre de suivi coupé par l’apostrophe) : une ligne, une occurrence (F11)', () => {
    const [enTexte] = surLesDeux("https://neuf.example/p?utm_source=x'y");
    expect(enTexte).toEqual([['https://neuf.example/p?utm_source=x', 'neuf.example']]);
    // `occurrences` compte les adresses de même clé : un `href` redit aurait fait 2 (mutation : retirer le test de clé).
    expect(juge(depart, avecA({ description: depart.oeuvres[0].description, resume: "https://neuf.example/p?utm_source=x'y" }))[0].occurrences).toBe(1);
  });

  it('R2T1-1 : un href très long se dit par son début et son hôte, sans le recopier (F12)', () => {
    const [enTexte] = surLesDeux(`https://connu.example${'\\'}${'a'.repeat(5000)}`);
    expect(enTexte).toHaveLength(1);
    expect(enTexte[0][0].startsWith('https://connu.example/aaaa')).toBe(true);
    expect(enTexte[0][0].endsWith('…@connu.example')).toBe(true);
    expect(enTexte[0][0].length).toBeLessThan(400);
  });

  it('C11 : un port par défaut suivi d’un texte : seule l’adresse lue est jugée, sans le texte', () => {
    dit('https://CONNU.example:443 rien', [['https://CONNU.example:443', null]]);
  });

  it('D1 : deux adresses collées sans chemin : l’entière et la partie nouvelle, sans autorité inventée', () => {
    dit('https://connu.example,https://piege.example/z', [['https://connu.example,https://piege.example/z', null], ['https://piege.example/z', 'piege.example']]);
  });

  it('D2 : deux adresses séparées : seule la nouvelle', () => {
    dit('https://connu.example https://piege.example/z', [['https://piege.example/z', 'piege.example']]);
  });

  it('D3 : `@` juste avant le début suivant : le navigateur va sur l’hôte `https`, et cette autorité est dite', () => {
    const attendu: [string, string | null][] = [
      ['https://a@', null],
      ['https://a@https', null],
      ['https://a@https://piege.example/z', null],
      ['https://piege.example/z', 'piege.example'],
    ];
    dit('https://a@https://piege.example/z', attendu);
  });

  it('F2 : un blanc dans l’hôte : le navigateur lève, l’adresse lue est jugée normalement', () => {
    dit('https://a b.example', [['https://a', 'a']]);
  });

  const UN_MIO = ' texte'.repeat(180_000);

  it('G1 : 1 Mio de texte après une adresse connue : rien', () => {
    dit(`https://connu.example${UN_MIO}`, []);
  });

  it('G2 : 1 Mio de texte puis `@piege` : une ligne qui nomme l’hôte sans recopier le texte (LN7, B-V5)', () => {
    const [enTexte, enLien] = surLesDeux(`https://connu.example${UN_MIO}@piege.example/`);
    expect(enTexte).toEqual(enLien);
    // PR07bR-2.T2-a : l'autorité et le `href` (l'espace y est encodée), chacun sous sa forme courte, sans recopier le texte.
    expect(enTexte).toHaveLength(2);
    for (const [adresse, domaine] of enTexte) {
      expect(domaine).toBeNull();
      expect(adresse.endsWith('…@piege.example')).toBe(true);
      expect(adresse.startsWith('https://connu.example')).toBe(true);
      expect(adresse.length).toBeLessThan(400);
    }
  });

  it.each([
    ['débuts collés', 'http://a,'.repeat(20_000)],
    ['débuts séparés par un blanc', 'http://a '.repeat(20_000)],
    ['débuts sans hôte', 'http://'.repeat(20_000)],
    ['valeur entière dont aucun début ne nomme l’hôte (F18)', `http://\thttps:/${'http://a,'.repeat(20_000)}`],
  ])('F12 : le parcours reste linéaire sur %s : les textes lus par `new URL` ne se recouvrent pas', (_n, valeur) => {
    let lus = 0;
    const Vraie = URL;
    vi.stubGlobal('URL', class extends Vraie {
      constructor(u: string | URL, base?: string | URL) {
        lus += String(u).length;
        super(u, base);
      }
    });
    try {
      juge(lignes(), avecA({ description: valeur }));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(lus).toBeLessThan(8 * valeur.length);
  });

  // R2T3-2 (revue 07b-R2, tour 3, 24/11) : la clé du `href` entier se calcule une fois par valeur, pas une fois par adresse dite.
  it('R2T3-2 : un texte qui commence par une adresse et en contient beaucoup : le `href` entier est lu un nombre borné de fois', () => {
    const valeur = `https://connu.example/x ${'https://connu.example/y '.repeat(3000)}`;
    let lus = 0;
    const Vraie = URL;
    vi.stubGlobal('URL', class extends Vraie {
      constructor(u: string | URL, base?: string | URL) {
        lus += String(u).length;
        super(u, base);
      }
      static parse(u: string | URL, base?: string | URL) {
        lus += String(u).length;
        return Vraie.parse(u, base);
      }
    });
    try {
      juge(lignes(), avecA({ description: valeur }));
    } finally {
      vi.unstubAllGlobals();
    }
    // Le `href` entier (encodé, plus long que la valeur) est lu quelques fois (mesuré : 11 fois la valeur) ; une fois par adresse dite, 800 fois.
    expect(lus).toBeLessThan(20 * valeur.length);
  });

  it('T1-2 : une adresse nouvelle collée à une connue est nommée, au départ comme à l’arrivée', () => {
    const r = juge(depart, avecA({ description: 'https://connu.example/page,https://piege.example/z' }));
    expect(r.map((l) => [l.adresse, l.domaine, l.domaineNouveau])).toEqual([
      ['https://connu.example/page,https://piege.example/z', 'connu.example', false],
      ['https://piege.example/z', 'piege.example', true],
    ]);
  });

  it('T1-2 : la partie collée déjà au départ est connue : rien', () => {
    const collee = avecA({ description: 'https://connu.example/page,https://piege.example/z' });
    expect(juge(collee, avecA({ description: 'voir https://connu.example/page,https://piege.example/z et https://piege.example/z' }))).toEqual([]);
  });

  it('T1-2 : une adresse nouvelle sur 4 de connu.example, collée en dernier : piege.example reste dans la sortie regroupée (LN6)', () => {
    const quatre = [1, 2, 3, 4].map((i) => `https://connu.example/p${i}`).join(' ');
    const r = juge(depart, avecA({ description: `${quatre},https://piege.example/z` }));
    const sortie = placerAdresses(r, 300);
    expect(sortie.adresses.groupes.map((g) => g.domaine)).toEqual(['connu.example', 'piege.example']);
    expect(sortie.adresses.groupes[1]).toMatchObject({ domaineNouveau: true, adresses: ['https://piege.example/z'] });
  });
});

describe('T-LIENS-NOUVEAUX : LN6 à LN8, quand elles sont trop nombreuses', () => {
  it('des lignes qui tiennent se rendent entières, et ce qu’elles prennent est compté', () => {
    const l = [ligne(1, 'a.example')];
    const r = placerAdresses(l, 3 * 1024 * 1024);
    expect(r.adresses).toEqual({ lignes: l, groupes: [] });
    expect(r.phrase).toBeUndefined();
    expect(r.octets).toBe(octets(r.adresses) - octets(ADRESSES_VIDES));
  });

  it('LN6 : plus de 1 Mio de lignes : regroupées par domaine, tous gardés, avec leurs trois premières adresses et leur nombre', () => {
    const l = [...Array.from({ length: 10_000 }, (_, i) => ligne(i, 'a.example')), ligne(10_000, 'b.example'), ligne(10_001, null), { ...ligne(10_002, 'c.example'), domaineNouveau: undefined, schemaChange: true as const }];
    expect(octets(l)).toBeGreaterThan(1024 * 1024);
    const r = placerAdresses(l, 3 * 1024 * 1024);
    expect(r.phrase).toBeUndefined();
    expect(r.adresses.lignes).toEqual([]);
    expect(r.adresses.groupes).toEqual([
      { domaine: 'a.example', domaineNouveau: true, schemaChange: false, nombre: 10_000, adresses: [l[0].adresse, l[1].adresse, l[2].adresse] },
      { domaine: 'b.example', domaineNouveau: true, schemaChange: false, nombre: 1, adresses: [l[10_000].adresse] },
      { domaine: null, domaineNouveau: false, schemaChange: false, nombre: 1, adresses: [l[10_001].adresse] },
      { domaine: 'c.example', domaineNouveau: false, schemaChange: true, nombre: 1, adresses: [l[10_002].adresse] },
    ]);
    expect(r.octets).toBe(octets(r.adresses) - octets(ADRESSES_VIDES));
  });

  it('LN6 : la place manque pour une adresse : tous les domaines restent, sans elle', () => {
    const l = [ligne(0, 'a.example'), ligne(1, 'b.example')];
    const sansAdresses = octets({ lignes: [], groupes: ['a.example', 'b.example'].map((domaine) => ({ domaine, domaineNouveau: true, schemaChange: false, nombre: 1, adresses: [] })) }) - octets(ADRESSES_VIDES);
    const r = placerAdresses(l, sansAdresses + octets(l[0].adresse) + 1);
    expect(r.adresses.groupes.map((g) => [g.domaine, g.adresses])).toEqual([['a.example', [l[0].adresse]], ['b.example', []]]);
    expect(r.phrase).toBeUndefined();
  });

  it('LN6 : la virgule entre deux adresses compte : deux adresses qui ne tiennent qu’à un octet près, une seule est gardée', () => {
    const l = [ligne(0, 'a.example'), ligne(1, 'a.example')];
    const base = octets({ lignes: [], groupes: [{ domaine: 'a.example', domaineNouveau: true, schemaChange: false, nombre: 2, adresses: [] }] }) - octets(ADRESSES_VIDES);
    const reste = base + octets(l[0].adresse) + octets(l[1].adresse);
    const r = placerAdresses(l, reste);
    expect(r.adresses.groupes[0].adresses).toEqual([l[0].adresse]);
    expect(r.octets).toBeLessThanOrEqual(reste);
  });

  it('LN7 : les domaines seuls dépassent 1 Mio : la phrase, rien de placé', () => {
    const l = Array.from({ length: 12_000 }, (_, i) => ligne(i, `d${i}.example`));
    const r = placerAdresses(l, 3 * 1024 * 1024);
    expect(r).toEqual({ adresses: ADRESSES_VIDES, octets: 0, phrase: 'trop de domaines nouveaux pour les montrer' });
  });

  it('B-V5 : quel que soit ce qui reste, la liste en prend au plus autant', () => {
    const l = Array.from({ length: 50 }, (_, i) => ligne(i, `d${i % 7}.example`));
    for (const reste of [0, 1, 100, 500, 800, 1_000, 2_000, 5_000, octets(l)]) {
      const r = placerAdresses(l, reste);
      expect(r.octets).toBeLessThanOrEqual(reste);
      expect(octets(r.adresses) - octets(ADRESSES_VIDES)).toBe(r.octets);
    }
  });

  it('B-V5 : la forme vide de la liste compte dans le socle : l’étape reçoit d’autant moins', () => {
    const recu = (v: Vue): number => {
      let n = 0;
      budgeterVue(v, 10_000, (reste) => {
        n = reste;
        return { octets: 0 };
      });
      return n;
    };
    const sans = { ...VUE, alertes: { vignettes: [], liens: [] } } as unknown as Vue;
    expect(recu(sans) - recu(VUE)).toBe(',"adresses":{"lignes":[],"groupes":[]}'.length);
  });

  it('LN8 et B-V5 : par `budgeterVue`, la vue reste sous son budget, et LN7 retire le bouton', () => {
    const l = Array.from({ length: 2_000 }, (_, i) => ligne(i, `d${i}.example`));
    let adresses = ADRESSES_VIDES;
    const r = budgeterVue(VUE, 10_000, (reste) => {
      const p = placerAdresses(l, reste);
      adresses = p.adresses;
      return p;
    });
    expect(octets({ ...r, alertes: { ...r.alertes, adresses } })).toBeLessThanOrEqual(10_000);
    expect(r.incomplet).toEqual(['trop de domaines nouveaux pour les montrer']);
    expect(r.alertes.adresses).toEqual(ADRESSES_VIDES);
  });
});
