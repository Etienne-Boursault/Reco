/**
 * Le fichier de correction du poste (plan PR-07c § 3.3, § 4.3 C2 et C10, § 4.4 pour les champs ; PR07c-D7, D9, D12, D18,
 * 24/11/2026). Les attendus sont écrits à la main (F6). Le passage par le vrai importeur est dans
 * `correctionImporteur.test.ts` et `tests/test_importer_poste.py`.
 */
import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { appliquerChamps, decisionDuFichier, jugerChamps, lireCorrection, visible } from '../../src/poste/correction.ts';
import type { Jugee, LigneChamp } from '../../src/poste/correction.ts';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import { citationL, episodeL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';

// F4 : seule `ErreurCanonique` devient un refus ; une autre exception est un défaut du code et doit remonter.
const panne = vi.hoisted(() => ({ active: false }));
vi.mock('../../src/lib/catalog/canonique.ts', async (original) => {
  const m = await original<typeof import('../../src/lib/catalog/canonique.ts')>();
  return { ...m, canonique: (...a: Parameters<typeof m.canonique>) => {
    if (panne.active) throw new TypeError('panne imprévue');
    return m.canonique(...a);
  } };
});

/** Un diffuseur : les listes `lien` et `perso` sont refusées en C2 (PR07c-D24, `correctionLiens.test.ts`). */
const diffuseurL = (url: string) => ({ id: cleLien({ oeuvreId: 'a', liste: 'diffuseur', url }), oeuvreId: 'a', liste: 'diffuseur', url, name: 'D' });
const titre = (avant: unknown = 'Avant', apres: unknown = 'Après', id = 'a') => ({ table: 'oeuvres', id, champ: 'title', avant, apres });
const fichier = (...l: unknown[]): Buffer => Buffer.from(`${l.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n')}\n`);
const refus = (...l: unknown[]): string => {
  const r = lireCorrection(fichier(...l));
  if (r.ok) throw new Error('le fichier devait être refusé');
  return r.texte;
};
const lues = (o: Buffer) => {
  const r = lireCorrection(o);
  if (!r.ok) throw new Error(r.texte);
  return r.lignes;
};
const champ = (n: number, table: LigneChamp['table'], id: string, c: string, avant: LigneChamp['avant'], apres: LigneChamp['apres']): LigneChamp => ({ n, table, id, champ: c, avant, apres });
const site = () => lignes({
  oeuvres: [oeuvreL('a', { title: 'En ligne', year: 1999 }), oeuvreL('b')],
  citations: [citationL('c1', 'a', 'e1', { quote: 'Q' })],
  episodes: [episodeL('e1', { guests: ['Une'] })],
});

describe('C2 : ce que le fichier peut dire', () => {
  it('lit un champ et un lien, avec le numéro de leur ligne dans le fichier', () => {
    const l = diffuseurL('https://exemple.fr/1');
    const lien = { table: 'liens', id: l.id, avant: null, apres: l };
    expect(lues(fichier(titre(), '', lien))).toEqual([
      { n: 1, table: 'oeuvres', id: 'a', champ: 'title', avant: 'Avant', apres: 'Après' },
      { n: 3, table: 'liens', id: l.id, avant: null, apres: l },
    ]);
  });

  it('F13 : un fichier en CRLF, ligne vide comprise, donne le même résultat qu’en LF', () => {
    const lf = `${JSON.stringify(titre())}\n\n${JSON.stringify(titre('X', 'Y', 'b'))}\n`;
    expect(lues(Buffer.from(lf.replaceAll('\n', '\r\n')))).toEqual(lues(Buffer.from(lf)));
    expect(lues(Buffer.from(lf.replaceAll('\n', '\r\n')))).toHaveLength(2);
  });

  it('admet la marque d’ordre d’un éditeur Windows', () => {
    expect(lues(Buffer.from(`\ufeff${JSON.stringify(titre())}\n`))).toHaveLength(1);
  });

  it('un champ à `null` d’un côté est un retrait ou un ajout de la valeur', () => {
    expect(lues(fichier({ table: 'oeuvres', id: 'a', champ: 'year', avant: 1999, apres: null }))[0]).toMatchObject({ avant: 1999, apres: null });
    expect(lues(fichier({ table: 'oeuvres', id: 'a', champ: 'year', avant: null, apres: 1999 }))[0]).toMatchObject({ avant: null, apres: 1999 });
  });

  it.each([
    ['oeuvres', 'créer une œuvre est refusé : l’identité des œuvres reste à l’atelier'],
    ['citations', 'créer une citation est refusé : l’identité des citations reste à l’atelier'],
    ['episodes', 'créer un épisode est refusé : l’identité des épisodes reste à l’atelier'],
  ])('refuse de créer dans %s, ligne nommée', (table, texte) => {
    expect(refus(titre(), { table, id: 'n', avant: null, apres: { title: 'Neuf' } })).toBe(`ligne 2 : ${texte}`);
  });

  it.each([
    ['oeuvres', 'retirer une œuvre est refusé : l’identité des œuvres reste à l’atelier'],
    ['citations', 'retirer une citation est refusé : l’identité des citations reste à l’atelier'],
    ['episodes', 'retirer un épisode est refusé : l’identité des épisodes reste à l’atelier'],
  ])('refuse de retirer dans %s, ligne nommée', (table, texte) => {
    expect(refus({ table, id: 'n', avant: { title: 'Là' }, apres: null })).toBe(`ligne 1 : ${texte}`);
  });

  it.each(['redirections', 'sources'])('refuse toute la table %s', (table) => {
    expect(refus({ table, id: 'x', champ: 'vers', avant: 'a', apres: 'b' })).toBe(`ligne 1 : la table ${table} ne se corrige pas depuis le poste`);
    expect(refus({ table, id: 'x', avant: null, apres: { vers: 'b' } })).toBe(`ligne 1 : la table ${table} ne se corrige pas depuis le poste`);
  });

  it.each([
    ['oeuvres', 'id', 'd’une œuvre'],
    ['citations', 'id', 'd’une citation'],
    ['citations', 'itemId', 'd’une citation'],
    ['citations', 'sourceId', 'd’une citation'],
    ['citations', 'episodeGuid', 'd’une citation'],
    ['citations', 'status', 'd’une citation'],
    ['citations', 'extractors', 'd’une citation'],
    ['episodes', 'guid', 'd’un épisode'],
    ['episodes', 'sourceId', 'd’un épisode'],
    ['episodes', 'vignettes', 'd’un épisode'],
  ])('D7 : refuse %s.%s, en le nommant', (table, c, de) => {
    expect(refus({ table, id: 'x', champ: c, avant: 'a', apres: 'b' })).toBe(`ligne 1 : le champ ${c} ${de} ne se corrige pas depuis le poste`);
  });

  it('un champ inconnu ou hostile n’est jamais recopié', () => {
    const t = refus({ table: 'oeuvres', id: 'a', champ: '\u001b[2Jtitre', avant: 'a', apres: 'b' });
    expect(t).toBe('ligne 1 : le champ inconnu d’une œuvre ne se corrige pas depuis le poste');
  });

  it('une table inconnue n’est jamais recopiée, même héritée d’Object', () => {
    for (const table of ['\u001b[2J', 'toString', '__proto__']) expect(refus({ table, id: 'a', champ: 'title', avant: 'a', apres: 'b' })).toBe('ligne 1 : table inconnue');
  });

  it('un champ manque sur une entité, sans création ni retrait', () => {
    expect(refus({ table: 'oeuvres', id: 'a', avant: { t: 1 }, apres: { t: 2 } })).toBe('ligne 1 : il manque le champ à corriger');
    expect(refus({ table: 'oeuvres', id: 'a', avant: null, apres: null })).toBe('ligne 1 : il manque le champ à corriger');
  });

  it('D12 : refuse une seconde modification du même couple, et la première ligne est nommée', () => {
    expect(refus(titre(), titre('X', 'Y', 'b'), titre('Z', 'W'))).toBe('ligne 3 : même modification qu’à la ligne 1');
    const l = diffuseurL('https://exemple.fr/1');
    const lien = { table: 'liens', id: l.id, avant: null, apres: l };
    expect(refus(lien, { ...lien, avant: { ...l, name: 'M' }, apres: null })).toBe('ligne 2 : même modification qu’à la ligne 1');
  });

  it('D12 : le même id sur deux champs ou deux tables n’est pas un doublon', () => {
    expect(lues(fichier(titre(), { table: 'oeuvres', id: 'a', champ: 'year', avant: 1, apres: 2 }, { table: 'citations', id: 'a', champ: 'quote', avant: 'x', apres: 'y' }, { table: 'episodes', id: 'a', champ: 'title', avant: 'x', apres: 'y' }))).toHaveLength(4);
  });

  it('avant = apres est refusé dès C2, à l’ordre des clés près', () => {
    expect(refus(titre('Même', 'Même'))).toBe('ligne 1 : avant et apres sont identiques');
    expect(refus({ table: 'oeuvres', id: 'a', champ: 'externalIds', avant: { isbn: '1', imdb: '2' }, apres: { imdb: '2', isbn: '1' } })).toBe('ligne 1 : avant et apres sont identiques');
    expect(refus({ table: 'liens', id: 'k', avant: null, apres: null })).toBe('ligne 1 : avant et apres sont identiques');
  });

  it.each([
    ['du texte', 'pas du json'],
    ['une ligne coupée', '{"table":"oeuvres"'],
  ])('refuse %s, sans le recopier', (_nom, brut) => {
    expect(refus(titre(), brut)).toBe('ligne 2 : JSON illisible');
  });

  const FORME = 'ligne 1 : forme inattendue : table, id, avant et apres, plus champ hors des liens';
  it.each([
    ['une liste', [1]],
    ['un nombre', 3],
    ['null', 'null'],
    ['une clé en trop', { ...titre(), note: 'x' }],
    ['sans table', { id: 'a', champ: 'title', avant: 'a', apres: 'b' }],
    ['table non texte', { ...titre(), table: 3 }],
    ['sans id', { table: 'oeuvres', champ: 'title', avant: 'a', apres: 'b' }],
    ['id vide', { ...titre(), id: '' }],
    ['id non texte', { ...titre(), id: 7 }],
    ['sans avant', { table: 'oeuvres', id: 'a', champ: 'title', apres: 'b' }],
    ['sans apres', { table: 'oeuvres', id: 'a', champ: 'title', avant: 'a' }],
    ['champ non texte', { ...titre(), champ: 3 }],
    ['rang hors des liens', { ...titre(), rang: 1 }],
    ['clé __proto__', '{"table":"oeuvres","id":"a","champ":"title","avant":"a","apres":"b","__proto__":{}}'],
  ])('refuse la forme : %s', (_nom, ligne) => {
    expect(refus(ligne)).toBe(FORME);
  });

  it.each([
    ['nombre à virgule', { ...titre(), apres: 1.5 }],
    ['nombre hors plage', '{"table":"oeuvres","id":"a","champ":"year","avant":1,"apres":9007199254740992}'],
    ['substitution isolée', '{"table":"oeuvres","id":"a","champ":"title","avant":"a","apres":"\\ud800"}'],
  ])('refuse une valeur que le JSON canonique ne sait pas écrire : %s', (_nom, ligne) => {
    expect(refus(ligne)).toBe('ligne 1 : valeur refusée (nombre non entier, texte mal formé ou plus de 32 niveaux)');
  });

  it('F4 : une panne imprévue du JSON canonique remonte, sans se déguiser en refus du fichier', () => {
    panne.active = true;
    try {
      expect(() => lireCorrection(fichier(titre()))).toThrow('panne imprévue');
    } finally {
      panne.active = false;
    }
  });

  it('D12 : 32 niveaux passent, 33 sont refusés, et 200 000 crochets ne font pas déborder la pile', () => {
    const niche = (k: number) => `${'['.repeat(k)}1${']'.repeat(k)}`;
    const ligne = (k: number) => `{"table":"oeuvres","id":"a","champ":"title","avant":"a","apres":${niche(k)}}`;
    expect(lues(fichier(ligne(31)))).toHaveLength(1);
    expect(refus(ligne(32))).toBe('ligne 1 : valeur refusée (nombre non entier, texte mal formé ou plus de 32 niveaux)');
    expect(refus(ligne(200_000))).toMatch(/^ligne 1 : (valeur refusée|JSON illisible)/);
  });

  it('D12 : 1 Mio passe, un octet de plus est refusé, avec le vrai compte', () => {
    const debut = `${JSON.stringify(titre())}\n`;
    const juste = Buffer.from(debut + '\n'.repeat(1_048_576 - Buffer.byteLength(debut)));
    expect(juste.length).toBe(1_048_576);
    expect(lues(juste)).toHaveLength(1);
    const trop = Buffer.concat([juste, Buffer.from('\n')]);
    expect(lireCorrection(trop)).toEqual({ ok: false, texte: 'fichier : 1048577 octets, au plus 1048576' });
  });

  it('D12 : 500 modifications passent, 501 sont refusées, avec le vrai compte', () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => titre('a', 'b', `o${i}`));
    expect(lues(fichier(...n(500)))).toHaveLength(500);
    expect(refus(...n(501))).toBe('fichier : 501 modifications, au plus 500');
    expect(refus(...n(502))).toBe('fichier : 502 modifications, au plus 500');
  });

  it('refuse un fichier qui n’est pas en UTF-8', () => {
    expect(lireCorrection(Buffer.from([0x7b, 0xff, 0x7d, 0x0a]))).toEqual({ ok: false, texte: 'fichier : pas en UTF-8' });
  });

  it('refuse un fichier sans aucune modification', () => {
    for (const vide of ['', '\n', '\r\n\r\n']) expect(lireCorrection(Buffer.from(vide))).toEqual({ ok: false, texte: 'fichier : aucune modification' });
  });

  it('D16 : refuse un rang, à la racine, dans avant ou dans apres d’un lien', () => {
    const texte = 'ligne 1 : un lien se décrit sans son rang : l’outil le calcule';
    const l = { url: 'https://exemple.fr/1', label: 'L' };
    expect(refus({ table: 'liens', id: 'k', rang: 1, avant: null, apres: l })).toBe(texte);
    expect(refus({ table: 'liens', id: 'k', avant: { ...l, rang: 0 }, apres: null })).toBe(texte);
    expect(refus({ table: 'liens', id: 'k', avant: null, apres: { ...l, rang: 0 } })).toBe(texte);
  });

  it('D12 : une ligne `liens` n’a pas de champ', () => {
    expect(refus({ table: 'liens', id: 'k', champ: 'label', avant: 'a', apres: 'b' })).toBe('ligne 1 : une ligne liens n’a pas de champ');
  });

  it.each([
    ['avant', { table: 'liens', id: 'k', avant: 'texte', apres: null }],
    ['apres', { table: 'liens', id: 'k', avant: null, apres: [1] }],
  ])('un lien se décrit par un objet ou null : %s', (_nom, ligne) => {
    expect(refus(ligne)).toBe('ligne 1 : un lien se décrit par un objet, ou par null');
  });

  it('dit toutes les lignes refusées, dans l’ordre du fichier', () => {
    expect(refus('x', titre(), { table: 'sources', id: 's', champ: 'title', avant: 'a', apres: 'b' })).toBe('ligne 1 : JSON illisible\nligne 3 : la table sources ne se corrige pas depuis le poste');
  });
});

describe('D7 : les valeurs que le schéma admet et que l’atelier ne saurait pas écrire ou relire', () => {
  const VIDE = (c: string) => `ligne 1 : le champ ${c} ne peut pas être vide : pour le retirer, mets null`;
  const valeur = (table: string, c: string, avant: unknown, apres: unknown) => ({ table, id: 'x', champ: c, avant, apres });

  it.each([
    ['oeuvres', 'title', 'T', '   '], ['oeuvres', 'creator', null, ''], ['oeuvres', 'creator', null, ' \t'],
    ['citations', 'quote', null, ''], ['citations', 'quote', 'Q', '  '], ['citations', 'recommendedBy', null, ''], ['citations', 'recommendedBy', 'R', '\u00a0'],
    ['oeuvres', 'externalIds', { isbn: '1' }, {}],
  ])('%s.%s vide est refusé', (table, c, avant, apres) => {
    expect(refus(valeur(table, c, avant, apres))).toBe(VIDE(c));
  });

  it('un blanc que seul Python retire compte pour vide', () => {
    expect(refus(valeur('oeuvres', 'creator', null, '\u001c\u0085'))).toBe(VIDE('creator'));
  });

  // Tranche 5d : la vue réunit à `linkOverrides` les surcharges des cartes, que le poste ne voit pas (banc : `correctionLiensAtelier.test.ts`).
  it.each([
    ['pose', null, { L: 'https://exemple.fr/l' }], ['modification', { L: 'https://exemple.fr/l' }, { L: 'https://exemple.fr/m' }], ['retrait', { L: 'https://exemple.fr/l' }, null],
  ])('linkOverrides : une %s est refusée', (_cas, avant, apres) => {
    expect(refus(valeur('oeuvres', 'linkOverrides', avant, apres))).toBe('ligne 1 : le champ linkOverrides peut porter des surcharges venues des épisodes de l’œuvre, que le poste ne voit pas : corrige-le depuis l’atelier');
  });

  it.each([[0], [-1], ['12']])('tmdb %j est refusé', (tmdb) => {
    expect(refus(valeur('oeuvres', 'externalIds', null, { tmdb }))).toBe('ligne 1 : l’identifiant tmdb doit être un entier positif');
  });

  it('tmdb positif passe', () => {
    expect(lues(fichier(valeur('oeuvres', 'externalIds', null, { tmdb: 1 })))).toHaveLength(1);
  });

  it.each(['00:60:00', '00:00:60', '99:99:99'])('un minutage %s, que `Mention` refuserait, est refusé', (t) => {
    expect(refus(valeur('citations', 'timestamp', null, t))).toBe('ligne 1 : le champ timestamp a des minutes ou des secondes au-delà de 59');
  });

  it.each(['00:59:59', '99:59:59'])('un minutage %s passe', (t) => {
    expect(lues(fichier(valeur('citations', 'timestamp', null, t)))).toHaveLength(1);
  });

  it('un type en double est refusé', () => {
    expect(refus(valeur('oeuvres', 'types', ['film'], ['film', 'film']))).toBe('ligne 1 : le champ types porte deux fois le même type');
  });

  it.each([
    [['film', 'livre'], ['livre', 'film']],
    [['film', 'livre'], ['bd', 'film', 'livre']],
    [['film', 'livre', 'bd'], ['bd', 'livre']],
    [['film'], ['livre', 'bd']],
    [['film', 'livre', 'bd'], ['film', 'bd', 'jeu', 'album']],
  ])('types : %j vers %j change l’ordre, refusé', (avant, apres) => {
    expect(refus(valeur('oeuvres', 'types', avant, apres))).toBe('ligne 1 : le champ types ne change pas d’ordre : l’atelier garde l’ordre des types gardés et ajoute les nouveaux à la fin, triés');
  });

  it.each([
    [['film'], ['film', 'livre']],
    [['film', 'livre'], ['livre']],
    [['film', 'livre'], ['livre', 'bd']],
    [['film'], ['bd', 'livre']],
    [['film', 'livre', 'bd'], ['film', 'bd', 'album', 'jeu']],
  ])('types : %j vers %j garde l’ordre, admis', (avant, apres) => {
    expect(lues(fichier(valeur('oeuvres', 'types', avant, apres)))).toHaveLength(1);
  });

  it('types sans liste d’avant : la comparaison à la ligne en ligne tranchera (C10)', () => {
    expect(lues(fichier(valeur('oeuvres', 'types', null, ['film', 'livre'])))).toHaveLength(1);
  });

  it('retirer un champ facultatif (null) n’est pas une valeur vide', () => {
    for (const [c, avant] of [['creator', 'X'], ['externalIds', { isbn: '1' }]] as const) {
      expect(lues(fichier(valeur('oeuvres', c, avant, null)))).toHaveLength(1);
    }
  });

  it('une valeur refusée n’est jamais recopiée', () => {
    expect(refus(valeur('oeuvres', 'types', null, ['\u001b[2J', '\u001b[2J']))).not.toContain('\u001b');
  });
});

describe('§ 4.4 : les trois états d’un champ (D9)', () => {
  it('L = avant : s’applique', () => {
    expect(jugerChamps([champ(4, 'oeuvres', 'a', 'title', 'En ligne', 'Neuf')], site())).toEqual([{ n: 4, etat: 'applique' }]);
  });

  it('L = apres : « déjà », même ligne nommée', () => {
    expect(jugerChamps([champ(2, 'oeuvres', 'a', 'title', 'Vieux', 'En ligne')], site())).toEqual([
      { n: 2, etat: 'deja', texte: 'ligne 2 : déjà à la valeur voulue : retire cette ligne du fichier' },
    ]);
  });

  it('troisième valeur : bloque, montre L, avant et apres', () => {
    expect(jugerChamps([champ(2, 'oeuvres', 'a', 'title', 'Y', 'Z')], site())).toEqual([
      { n: 2, etat: 'bloque', texte: 'ligne 2 : oeuvres a, title : en ligne « En ligne », ton fichier attendait « Y » pour écrire « Z » : rien n’est envoyé' },
    ]);
  });

  it('un champ absent vaut null : avant null s’applique, apres null est « déjà », une autre valeur bloque', () => {
    expect(jugerChamps([champ(1, 'oeuvres', 'b', 'creator', null, 'Une')], site())[0].etat).toBe('applique');
    expect(jugerChamps([champ(1, 'oeuvres', 'b', 'creator', 'Une', null)], site())[0].etat).toBe('deja');
    expect(jugerChamps([champ(1, 'oeuvres', 'b', 'creator', 'Une', 'Deux')], site())[0]).toEqual({
      n: 1, etat: 'bloque', texte: 'ligne 1 : oeuvres b, creator : en ligne absent, ton fichier attendait « Une » pour écrire « Deux » : rien n’est envoyé',
    });
    expect(jugerChamps([champ(1, 'oeuvres', 'a', 'year', null, 2000)], site())[0]).toEqual({
      n: 1, etat: 'bloque', texte: 'ligne 1 : oeuvres a, year : en ligne « 1999 », ton fichier attendait absent pour écrire « 2000 » : rien n’est envoyé',
    });
  });

  it('compare par `canonique` : l’ordre des clés ne compte pas, celui d’une liste compte', () => {
    const l = lignes({ oeuvres: [oeuvreL('a', { externalIds: { isbn: '1', imdb: '2' }, types: ['film', 'livre'] })] });
    expect(jugerChamps([champ(1, 'oeuvres', 'a', 'externalIds', { imdb: '2', isbn: '1' }, { imdb: '3' })], l)[0].etat).toBe('applique');
    expect(jugerChamps([champ(1, 'oeuvres', 'a', 'types', ['livre', 'film'], ['film'])], l)[0].etat).toBe('bloque');
  });

  it.each([
    ['oeuvres', 'zz', 'title'],
    ['citations', 'zz', 'quote'],
    ['episodes', 'zz', 'title'],
  ] as const)('entité absente de %s : bloque, « introuvable »', (table, id, c) => {
    expect(jugerChamps([champ(3, table, id, c, 'a', 'b')], site())).toEqual([
      { n: 3, etat: 'bloque', texte: `ligne 3 : ${table} zz : introuvable : créer est refusé` },
    ]);
  });

  it('PR-SIGNALEMENTS § 4.2 : `creator` d’une œuvre signalée : refusé ; d’une autre, ou un autre champ d’elle : accepté', () => {
    const creatorFlag = { situation: 'mis en cause', source: 'https://exemple.fr/s', severity: 'accusation' };
    const l = lignes({ oeuvres: [oeuvreL('a', { creator: 'Camille Factice', creatorFlag }), oeuvreL('b', { creator: 'Une' })] });
    expect(jugerChamps([
      champ(3, 'oeuvres', 'a', 'creator', 'Camille Factice', 'Autre'),
      champ(4, 'oeuvres', 'b', 'creator', 'Une', 'Deux'),
      champ(5, 'oeuvres', 'a', 'title', 'Œuvre a', 'Neuf'),
    ], l)).toEqual([
      { n: 3, etat: 'bloque', texte: 'ligne 3 : oeuvres a, creator : cette œuvre porte un signalement ⚠️, qui ne doit pas rester sous un autre nom : passe par venus : rien n’est envoyé' },
      { n: 4, etat: 'applique' },
      { n: 5, etat: 'applique' },
    ]);
  });

  it('cherche un épisode par son guid, une citation par son id', () => {
    expect(jugerChamps([champ(1, 'episodes', 'e1', 'guests', ['Une'], ['Deux'])], site())[0].etat).toBe('applique');
    expect(jugerChamps([champ(1, 'citations', 'c1', 'quote', 'Q', 'R')], site())[0].etat).toBe('applique');
  });

  it('une id hostile, ou une valeur en ligne hostile, sort neutralisée', () => {
    const hostile = 'x\u001b[2J';
    expect(jugerChamps([champ(1, 'oeuvres', hostile, 'title', 'a', 'b')], site())[0].texte).toBe('ligne 1 : oeuvres x\\u{1b}[2J : introuvable : créer est refusé');
    const l = lignes({ oeuvres: [oeuvreL('a', { title: 'T\u009b31m' })] });
    const t = jugerChamps([champ(1, 'oeuvres', 'a', 'title', 'A\u202eB', 'C\nD')], l)[0].texte!;
    expect(t).toBe('ligne 1 : oeuvres a, title : en ligne « T\\u{9b}31m », ton fichier attendait « A\\u{202e}B » pour écrire « C\\u{a}D » : rien n’est envoyé');
  });
});

describe('visible', () => {
  it('garde le texte lisible, accents et guillemets compris', () => {
    expect(visible('Œuvre « é » 日本')).toBe('Œuvre « é » 日本');
  });

  it('écrit une valeur non textuelle en JSON canonique, sans ses contrôles', () => {
    expect(visible({ b: 1, a: ['\u0007'] })).toBe('{"a":["\\u0007"],"b":1}');
    expect(visible({ a: '\u009b' })).toBe('{"a":"\\u{9b}"}');
  });

  it.each([
    ['échappement', '\u001b'], ['DEL', '\u007f'], ['CSI sur 8 bits', '\u009b'], ['retour', '\r'], ['saut', '\n'],
    ['inversion bidi', '\u202e'], ['séparateur de ligne', '\u2028'], ['séparateur de paragraphe', '\u2029'],
  ])('neutralise : %s', (_nom, signe) => {
    expect(visible(`a${signe}b`)).toBe(`a\\u{${signe.codePointAt(0)!.toString(16)}}b`);
  });
});

describe('§ 4.4 : la décision du fichier entier', () => {
  const a: Jugee = { n: 1, etat: 'applique' };
  const d = (n: number): Jugee => ({ n, etat: 'deja', texte: `ligne ${n} : déjà à la valeur voulue : retire cette ligne du fichier` });
  const b = (n: number): Jugee => ({ n, etat: 'bloque', texte: `ligne ${n} : bloquée` });

  it('tout à appliquer : on applique', () => {
    expect(decisionDuFichier([a, { ...a, n: 2 }])).toEqual({ issue: 'appliquer' });
  });

  it('D18 : tout « déjà » sort en 0, rien à publier', () => {
    expect(decisionDuFichier([d(1), d(2)])).toEqual({ issue: 'rien', sortie: 0, texte: 'rien à publier : ton fichier est déjà en ligne' });
  });

  it('D9 : un mélange de « déjà » et de lignes à appliquer sort en 2, chaque « déjà » nommé', () => {
    expect(decisionDuFichier([a, d(2), d(3)])).toEqual({
      issue: 'refus', sortie: 2,
      texte: 'ligne 2 : déjà à la valeur voulue : retire cette ligne du fichier\nligne 3 : déjà à la valeur voulue : retire cette ligne du fichier',
    });
  });

  it('une ligne qui bloque sort en 2, même si toutes les autres sont « déjà »', () => {
    expect(decisionDuFichier([d(1), b(2)])).toEqual({ issue: 'refus', sortie: 2, texte: 'ligne 1 : déjà à la valeur voulue : retire cette ligne du fichier\nligne 2 : bloquée' });
    expect(decisionDuFichier([a, b(2)])).toEqual({ issue: 'refus', sortie: 2, texte: 'ligne 2 : bloquée' });
  });

  it('aucune ligne jugée n’est jamais « rien à publier »', () => {
    expect(() => decisionDuFichier([])).toThrow('aucune ligne jugée');
  });
});

describe('appliquerChamps', () => {
  it('pose et retire les champs, sans toucher au départ ni aux autres lignes', () => {
    const depart = site();
    const copie = JSON.stringify(depart);
    const arrivee = appliquerChamps(depart, [champ(1, 'oeuvres', 'a', 'title', 'En ligne', 'Neuf'), champ(2, 'oeuvres', 'a', 'year', 1999, null), champ(3, 'episodes', 'e1', 'number', null, 7)]);
    expect(arrivee.oeuvres[0]).toEqual({ id: 'a', title: 'Neuf', types: ['film'] });
    expect(arrivee.oeuvres[1]).toEqual(depart.oeuvres[1]);
    expect(arrivee.episodes[0].number).toBe(7);
    expect(JSON.stringify(depart)).toBe(copie);
  });

  it('une ligne introuvable est un défaut de l’appelant : elle lève', () => {
    expect(() => appliquerChamps(site(), [champ(1, 'oeuvres', 'zz', 'title', 'a', 'b')])).toThrow('oeuvres introuvable');
  });
});
