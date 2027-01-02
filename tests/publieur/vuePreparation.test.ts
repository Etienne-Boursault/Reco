/**
 * La vue d'une préparation (plan PR-07b § 1.5 et § 5.5, VUE-1 à VUE-4 et VUE-CAP ; PR07b-D21, D39 ;
 * `03` § 5). Les préparations sont déposées à la main (`deposerPreparation`), jamais par le code
 * testé (F6) ; chaque attendu est écrit en dur.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { EnvoiImpossible } from '../../src/publieur/envoi.ts';
import { ecrirePreparation, lirePreparation } from '../../src/publieur/registres.ts';
import { vuePreparation as vueDe } from '../../src/publieur/vuePreparation.ts';
import { L, lotBrut, point } from '../bdd/aidesAppliquer.ts';
import { completLibre, episodeL, lienL, lignes, oeuvreL, vignette } from '../catalog/lignesFixture.ts';
import { deposerPreparation } from './aidesEnvoi.ts';

type Json = Record<string, unknown>;
const LE = '2026-11-17T12:00:00.000Z';
/** La vue de la source `un`, à l'heure injectée du banc (la vue ne lit pas l'horloge, PAGE-9). */
const vuePreparation = (dossier: string, nom: string, source = 'un'): ReturnType<typeof vueDe> => vueDe(dossier, nom, source, () => Date.parse(LE));
let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'vue-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** L'export de la publication confirmée n° `n` (le départ de la préparation). */
function exporter(n: number, l: Lignes): void {
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(n), ecrireExport(l).compresse);
}
/** Un lot de l'export n° 41 à `arrivee`, déposé. */
function deposerLot(depart: Lignes, arrivee: Lignes, evenements: unknown[] = []): string {
  exporter(41, depart);
  return deposerPreparation(d, lotBrut(depart, arrivee, point(41, depart), evenements, { approbation: false }), arrivee);
}

/** Les entités sans les champs d'un ajout ou d'un retrait, que VUE-5 juge à part. */
const sansChampsSeuls = (v: ReturnType<typeof vueDe>): unknown[] => v.entites.map((e) => (e.op === 'modification' ? e : { table: e.table, cle: e.cle, op: e.op }));

describe('vuePreparation : ce qui change, entité par entité (D21)', () => {
  it('VUE-1 : deux ajouts, une modification de deux champs, un retrait : quatre entrées, deux champs ; les comptes (2, 1, 1) diffèrent des deux tables touchées (F8)', () => {
    const depart = lignes();
    const arrivee = lignes({
      oeuvres: [oeuvreL('a', { title: 'Nouveau', year: 1999 }), ...['b', 'c', 'd', 'e', 'f'].map((id) => oeuvreL(id))],
      citations: depart.citations.slice(0, 3),
    });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    expect(v.incomplet).toEqual([]);
    expect(sansChampsSeuls(v)).toEqual([
      { table: 'oeuvres', cle: 'a', op: 'modification', champs: [{ champ: 'title', avant: 'Œuvre a', apres: 'Nouveau' }, { champ: 'year', apres: 1999 }] },
      { table: 'oeuvres', cle: 'e', op: 'ajout' },
      { table: 'oeuvres', cle: 'f', op: 'ajout' },
      { table: 'citations', cle: 'c4', op: 'retrait' },
    ]);
    expect(v.comptes.oeuvres).toEqual({ ajout: 2, modification: 1, retrait: 0 });
    expect(v.comptes.citations).toEqual({ ajout: 0, modification: 0, retrait: 1 });
    expect(v.comptes.episodes).toEqual({ ajout: 0, modification: 0, retrait: 0 });
    expect(v.enPlus).toEqual([]);
    expect([v.type, v.motif, v.depart.numero, v.arrivee.numero]).toEqual(['lot', 'publication', 41, 42]);
    // S-8 (PR07bR-D12) : les comptes non nuls, dans l'ordre des tables et des opérations.
    expect(v.resume).toBe('lot publication, du n° 41 au n° 42 ; oeuvres : ajout 2, modification 1 ; citations : retrait 1');
    // D22 (`pagesTouchees`) : cinq pages pour quatre entités, la citation retirée touche sa fiche et son épisode.
    expect(v.pages).toEqual(['/un/episode/e4/', '/un/oeuvre/a/', '/un/oeuvre/d/', '/un/oeuvre/e/', '/un/oeuvre/f/']);
  });

  it('VUE-2 : un renvoi complet (migration) : les différences entre l’export de C et construit/export.gz', () => {
    const depart = lignes();
    const arrivee = lignes({ episodes: [...depart.episodes, episodeL('e5')], redirections: [] });
    exporter(41, depart);
    const v = vuePreparation(d, deposerPreparation(d, completLibre(arrivee, 'migration', point(41, depart), 42) as unknown as Json, arrivee));
    expect(sansChampsSeuls(v)).toEqual([{ table: 'episodes', cle: 'e5', op: 'ajout' }, { table: 'redirections', cle: 'vieille', op: 'retrait' }]);
    expect(v.resume).toBe('complet migration, du n° 41 au n° 42 ; episodes : ajout 1 ; redirections : retrait 1');
    expect(v.evenements).toEqual([]);
  });

  it('VUE-3 : un retrait d’épisode et une fusion, sans page touchée : les deux événements', () => {
    const evenements = [{ rang: 0, type: 'retirerEpisode', guid: 'e9' }, { rang: 1, type: 'fusionner', id: 'x', vers: 'a' }];
    const v = vuePreparation(d, deposerLot(lignes(), lignes(), evenements));
    expect(v.entites).toEqual([]);
    expect(v.evenements).toEqual(evenements);
  });

  it('VUE-4 : une carte qui change de lien, une vignette manquante : les deux alertes', () => {
    const depart = lignes();
    const yt = { youtubeUrl: 'https://www.youtube.com/watch?v=abcdefghijk', vignettes: { mq: vignette('yt-abcdefghijk-mq.jpg', '1') } };
    const arrivee = lignes({
      episodes: [episodeL('e1', yt), episodeL('e2'), episodeL('e3'), episodeL('e4', { youtubeUrl: 'https://www.youtube.com/watch?v=zyxwvutsrqp', vignettes: { mq: vignette('yt-zyxwvutsrqp-mq.jpg', '2'), hq: vignette('yt-zyxwvutsrqp-hq.jpg', '3') } })],
      liens: [lienL('a', 0, 'https://exemple.fr/1'), lienL('a', 1, 'https://exemple.fr/3'), lienL('b', 0, 'https://exemple.fr/4')],
    });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    expect(v.alertes.vignettes).toEqual([{ guid: 'e1', manquantes: ['hq : yt-abcdefghijk-hq.jpg'] }]);
    expect(v.alertes.liens).toEqual([{ avant: 'https://exemple.fr/2', apres: 'https://exemple.fr/3', plateforme: 'exemple.fr', occurrences: 1, exemple: 'oeuvre a lien[1]' }]);
  });
});

describe('vuePreparation : les valeurs montrées (T-VALEUR, PR07bR-D14)', () => {
  it('VUE-5 : un ajout porte ses champs côté « après », un retrait côté « avant », triés', () => {
    const depart = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z', { year: 1999 })] });
    const arrivee = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('e')] });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    expect(v.entites).toEqual([
      { table: 'oeuvres', cle: 'e', op: 'ajout', champs: [{ champ: 'id', apres: 'e' }, { champ: 'title', apres: 'Œuvre e' }, { champ: 'types', apres: ['film'] }] },
      { table: 'oeuvres', cle: 'z', op: 'retrait', champs: [{ champ: 'id', avant: 'z' }, { champ: 'title', avant: 'Œuvre z' }, { champ: 'types', avant: ['film'] }, { champ: 'year', avant: 1999 }] },
    ]);
    expect(v.incomplet).toEqual([]);
  });

  it('VUE-6 : V3 : deux champs d’écart trop grand, sur deux œuvres : une phrase chacun, qui nomme la table, la clé et le champ (F8)', () => {
    const depart = lignes({ oeuvres: [oeuvreL('a', { title: 'x'.repeat(5000) }), oeuvreL('b', { title: 'p'.repeat(4000) }), oeuvreL('c'), oeuvreL('d')] });
    const arrivee = lignes({ oeuvres: [oeuvreL('a', { title: 'y'.repeat(5000) }), oeuvreL('b', { title: 'q'.repeat(4001) }), oeuvreL('c'), oeuvreL('d')] });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    expect(v.incomplet).toEqual([
      'oeuvres a, champ title : un écart de 5000 caractères, trop long pour se montrer en entier',
      'oeuvres b, champ title : un écart de 4001 caractères, trop long pour se montrer en entier',
    ]);
  });

  it('VUE-7 : V2 : un écart court dans un long texte se montre, et ne retire pas le bouton', () => {
    const texte = (c: string): string => `${'a'.repeat(4000)}${c}${'b'.repeat(999)}`;
    const depart = lignes({ oeuvres: [oeuvreL('a', { title: texte('X') }), oeuvreL('b'), oeuvreL('c'), oeuvreL('d')] });
    const arrivee = lignes({ oeuvres: [oeuvreL('a', { title: texte('Y') }), oeuvreL('b'), oeuvreL('c'), oeuvreL('d')] });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    expect(v.incomplet).toEqual([]);
    expect(v.entites[0].champs?.[0].coupe).toEqual({ avant: [3900, 899], apres: [3900, 899] });
    expect(v.entites[0].champs?.[0].apres).toContain(`${'a'.repeat(100)}Y${'b'.repeat(100)}`);
  });
});

describe('vuePreparation : le plafond (D39)', () => {
  it('VUE-CAP : 201 ajouts d’une table (une premiere) : 200 entrées, « et 1 de plus », le compte vaut 201', () => {
    const autres = Array.from({ length: 197 }, (_, i) => oeuvreL(`o${String(i + 1).padStart(3, '0')}`));
    const arrivee = lignes({ oeuvres: [...['a', 'b', 'c', 'd'].map((id) => oeuvreL(id)), ...autres] });
    const v = vuePreparation(d, deposerPreparation(d, completLibre(arrivee, 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1) as unknown as Json, arrivee));
    const oeuvres = v.entites.filter((e) => e.table === 'oeuvres');
    expect([oeuvres.length, oeuvres[199].cle, v.comptes.oeuvres.ajout]).toEqual([200, 'o196', 201]);
    expect(v.enPlus).toEqual([{ table: 'oeuvres', op: 'ajout', nombre: 1, texte: 'et 1 de plus' }]);
    expect(v.entites).toHaveLength(212);
  });

  it('VUE-8 (B-V2) : 200 ajouts montrés, chacun de 18 000 octets de JSON pour 3 000 caractères de contrôle : le budget coupe leurs champs, le bouton reste', () => {
    const titre = '\u0001'.repeat(3_000);
    const autres = Array.from({ length: 197 }, (_, i) => oeuvreL(`o${String(i + 1).padStart(3, '0')}`, { title: titre }));
    const arrivee = lignes({ oeuvres: [...['a', 'b', 'c', 'd'].map((id) => oeuvreL(id, { title: titre })), ...autres] });
    const v = vuePreparation(d, deposerPreparation(d, completLibre(arrivee, 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 1) as unknown as Json, arrivee));
    expect(Buffer.byteLength(JSON.stringify(v), 'utf8')).toBeLessThanOrEqual(3 * 1024 * 1024);
    const coupees = v.entites.filter((e) => e.champsCoupes === true);
    expect(coupees.length).toBeGreaterThan(0);
    expect(coupees[0].champs).toEqual([]);
    expect(v.incomplet).toEqual([]);
  });
});

describe('vuePreparation : les adresses nouvelles (T-LIENS-NOUVEAUX, S-1)', () => {
  it('VUE-9 : une ligne de `liens` ajoutée avec une adresse inconnue : l’alerte montre son domaine', () => {
    const depart = lignes();
    const piege = lienL('b', 0, 'https://piege.example/page');
    const v = vuePreparation(d, deposerLot(depart, lignes({ liens: [...depart.liens, piege] })));
    expect(v.alertes.adresses).toEqual({
      lignes: [{ adresse: 'https://piege.example/page', domaine: 'piege.example', domaineNouveau: true, occurrences: 1, exemple: `liens ${piege.id as string} url` }],
      groupes: [],
    });
    expect(v.incomplet).toEqual([]);
  });

  it('VUE-10 : une adresse sur la 201e œuvre ajoutée, que le plafond ne montre pas, est dite quand même', () => {
    const depart = lignes();
    const autres = Array.from({ length: 201 }, (_, i) => oeuvreL(`o${String(i).padStart(3, '0')}`, i === 200 ? { creator: 'voir https://cachee.example/p' } : {}));
    const v = vuePreparation(d, deposerLot(depart, lignes({ oeuvres: [...depart.oeuvres, ...autres] })));
    expect(v.enPlus.map((e) => e.nombre)).toEqual([1]);
    expect(v.entites.some((e) => e.cle === 'o200')).toBe(false);
    expect(v.alertes.adresses.lignes.map((l) => [l.domaine, l.exemple])).toEqual([['cachee.example', 'oeuvres o200 creator']]);
  });
});

describe('vuePreparation : l’en-tête d’un retour, les caduques d’un lot', () => {
  it('un retour : l’épisode retiré qu’il fait revenir, retiré de nouveau (le renouvellement) ; aucune réapparition sans registre', () => {
    writeFileSync(chemins(d).retraits, `{"episodes":{"e5":{"etat":"retire","le":"${LE}","motif":"m"}},"jusqua":0,"source":"un","v":1}\n`);
    exporter(42, L(0));
    const v = vuePreparation(d, deposerPreparation(d, completLibre(L(1), 'retour', point(42, L(0)), 43) as unknown as Json, L(1)));
    expect(v.enTete).toEqual({
      caduques: [], reapparitions: [], renouvellement: ['épisode e5 retiré que le retour n° 43 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)'], enAttente: [],
    });
  });

  it('un lot qui saute un rétablissement caduc : la ligne nommée par la préparation, et elle seule', () => {
    const nom = deposerLot(lignes(), lignes());
    writeFileSync(chemins(d).episodes, [
      { type: 'retablirEpisode', guid: 'e2', le: LE }, { type: 'caduque', guid: 'e2', rang: 0, motif: 'rendu sans objet', le: LE, renouvele: 43 },
      { type: 'retablirEpisode', guid: 'e3', le: LE }, { type: 'caduque', guid: 'e3', rang: 2, motif: 'rendu sans objet', le: LE, renouvele: 44 },
    ].map((l) => `${JSON.stringify(l)}\n`).join(''));
    ecrirePreparation(d, nom, { ...lirePreparation(d, nom), caduques: [0] });
    expect(vuePreparation(d, nom).enTete).toEqual({ caduques: ['rétablissement de e2 sans objet depuis le retour n° 43'], reapparitions: [], renouvellement: [], enAttente: [] });
  });
});

/**
 * PR10-D17, tranche 12b (24/11/2026) : la vue nomme les vignettes du corps (`vignettesDuCorps`, la règle de D11) que le
 * magasin de venus n'a pas intactes. Le magasin est rangé à la main, sous le SHA-256 que le test calcule, jamais par `remplir`.
 */
describe('vuePreparation : les vignettes absentes du magasin (PR10-D17)', () => {
  const ranger = (o: Buffer, sous = createHash('sha256').update(o).digest('hex')): string => {
    mkdirSync(join(d, 'vignettes'), { recursive: true });
    writeFileSync(join(d, 'vignettes', sous), o);
    return sous;
  };
  const avecVignettes = (guid: string, v: Json): Json => episodeL(guid, { youtubeUrl: 'https://www.youtube.com/watch?v=abcdefghijk', vignettes: v });

  it('VUE-11 : un lot : l’absente et l’abîmée d’un épisode posé, dans l’ordre ; ni l’intacte, ni celle d’un épisode qui ne change pas', () => {
    const intacte = ranger(Buffer.from('intacte'));
    ranger(Buffer.from('autres octets'), '2'.repeat(64));
    const fixe = avecVignettes('e3', { mq: vignette('ep-000000000009.jpg', '9') });
    const depart = lignes({ episodes: [episodeL('e1'), episodeL('e2'), fixe, episodeL('e4')] });
    const arrivee = lignes({ episodes: [avecVignettes('e1', { mq: vignette('ep-00000000000a.jpg', '1'), hq: vignette('ep-00000000000b.jpg', '2') }), avecVignettes('e2', { mq: { nom: 'ep-00000000000c.jpg', sha256: intacte } }), fixe, episodeL('e4')] });
    expect(vuePreparation(d, deposerLot(depart, arrivee)).alertes.magasin).toEqual([{ nom: 'ep-00000000000b.jpg', sha256: '2'.repeat(64) }, { nom: 'ep-00000000000a.jpg', sha256: '1'.repeat(64) }]); // hq avant mq : l'ordre de la ligne canonique
  });

  it('VUE-12 : un renvoi complet : celle d’un épisode qui ne change pas aussi ; un magasin illisible arrête et se nomme (F4)', () => {
    const arrivee = lignes({ episodes: [avecVignettes('e1', { mq: vignette('ep-000000000009.jpg', '9') })] });
    exporter(41, arrivee);
    const nom = deposerPreparation(d, completLibre(arrivee, 'migration', point(41, arrivee), 42) as unknown as Json, arrivee);
    expect(vuePreparation(d, nom).alertes.magasin).toEqual([{ nom: 'ep-000000000009.jpg', sha256: '9'.repeat(64) }]);
    mkdirSync(join(d, 'vignettes', '9'.repeat(64)), { recursive: true });
    expect(() => vuePreparation(d, nom)).toThrow(ErreurDossier);
    expect(() => vuePreparation(d, nom)).toThrow(new RegExp(`^préparation ${nom} : le magasin des vignettes ne se lit pas \\(EISDIR`));
  });
});

/**
 * SIG-D7 (PR-SIGNALEMENTS, décision « SD-Q1 B » du 1/1/2027) : l'approbation est le seul moment où ces accusations se
 * voient. Noms inventés.
 */
describe('vuePreparation : les signalements ⚠️ posés, changés ou retirés (SIG-D7)', () => {
  const signale = (severity: 'accusation' | 'condamnation', situation = 'S1') => ({ situation, source: 'https://exemple.fr/source', severity });
  const o = (id: string, creator: string, creatorFlag?: Json, plus: Json = {}): Json => oeuvreL(id, { creator, ...(creatorFlag === undefined ? {} : { creatorFlag }), ...plus });

  it('posé, changé (gravité dans les deux sens, créateur seul), retiré (créateur, œuvre) ; le compte n’est ni celui des œuvres ni celui des modifications (F8)', () => {
    const depart = lignes({ oeuvres: [
      o('a', 'Personne A', signale('accusation')), o('b', 'Personne B', signale('condamnation')), o('c', 'Personne C', signale('accusation')), o('d', 'Personne D', signale('accusation')),
      o('e', 'Personne E', signale('accusation')), o('f', 'Personne F', signale('accusation')), o('h', 'Personne H'), o('i', 'Personne I', signale('accusation')), o('j', 'Personne J'),
    ] });
    const arrivee = lignes({ oeuvres: [
      o('a', 'Personne A', signale('condamnation', 'S2')), o('b', 'Personne B', signale('accusation')), o('c', 'Personne Z', signale('accusation')), o('d', 'Personne D'),
      o('f', 'Personne Y'), o('g', 'Personne G', signale('condamnation')), o('h', 'Personne H', signale('accusation')), o('i', 'Personne I', signale('accusation'), { title: 'Autre titre' }), o('j', 'Personne X'),
    ] });
    const v = vuePreparation(d, deposerLot(depart, arrivee));
    const cote = (createur: string, signalement: Json | null) => ({ createur, signalement });
    const s = (id: string, etat: string, avant: Json | null, apres: Json | null, passage: string | null = null) => ({ id, titre: `Œuvre ${id}`, etat, avant, apres, passage });
    expect(v.alertes.signalements).toEqual([
      s('a', 'change', cote('Personne A', signale('accusation')), cote('Personne A', signale('condamnation', 'S2')), 'passe d’une accusation à une condamnation'),
      s('b', 'change', cote('Personne B', signale('condamnation')), cote('Personne B', signale('accusation')), 'passe d’une condamnation à une simple accusation'),
      s('c', 'change', cote('Personne C', signale('accusation')), cote('Personne Z', signale('accusation'))),
      s('d', 'retire', cote('Personne D', signale('accusation')), cote('Personne D', null)),
      s('e', 'retire', cote('Personne E', signale('accusation')), null),
      s('f', 'retire', cote('Personne F', signale('accusation')), cote('Personne Y', null)),
      s('g', 'pose', null, cote('Personne G', signale('condamnation'))),
      s('h', 'pose', cote('Personne H', null), cote('Personne H', signale('accusation'))),
    ]);
    expect(v.resume).toBe('lot publication, du n° 41 au n° 42 ; oeuvres : ajout 1, modification 8, retrait 1 ; signalements : posés 2, changés 3, retirés 3');
  });

  it('F8 : deux personnes et cinq œuvres : le compte dit 5', () => {
    const depart = lignes();
    const v = vuePreparation(d, deposerLot(depart, lignes({ oeuvres: [...depart.oeuvres, ...['e', 'f', 'g', 'h', 'i'].map((id, i) => o(id, i < 2 ? 'Personne A' : 'Personne B', signale('accusation')))] })));
    expect(v.resume).toBe('lot publication, du n° 41 au n° 42 ; oeuvres : ajout 5 ; signalements : posés 5, changés 0, retirés 0');
  });

  it('201 œuvres signalées : toutes listées, quand les entités s’arrêtent à 200', () => {
    const depart = lignes();
    const neuves = Array.from({ length: 201 }, (_, i) => o(`s${String(i).padStart(3, '0')}`, 'Personne A', signale('accusation')));
    const v = vuePreparation(d, deposerLot(depart, lignes({ oeuvres: [...depart.oeuvres, ...neuves] })));
    expect([v.alertes.signalements.length, v.alertes.signalements[200].id, v.entites.length]).toEqual([201, 's200', 200]);
    expect(v.resume).toContain('signalements : posés 201, changés 0, retirés 0');
  });

  it('des signalements qui dépassent le budget : toute la vue est refusée, jamais une liste coupée', () => {
    const depart = lignes();
    const nom = deposerLot(depart, lignes({ oeuvres: [...depart.oeuvres, ...['e', 'f', 'g', 'h'].map((id) => o(id, 'Personne A', signale('accusation', 'x'.repeat(800_000))))] }));
    expect(() => vuePreparation(d, nom)).toThrow(new ErreurDossier(`préparation ${nom} : même sans champs ni listes, sa vue dépasse 3145728 octets`));
  });
});

describe('vuePreparation : refus avant toute lecture, et arrêts nommés (D38, F4)', () => {
  it('un nom hors de sa forme : refusé, sans rien lire', () => {
    expect(() => vuePreparation(d, '../41-abababababab')).toThrow(new ErreurDossier('un nom hors de sa forme (<départ>-<12 hex>) : rien n’est lu'));
  });

  it('un export de l’arrivée d’une autre empreinte que la préparation : arrêt qui le nomme', () => {
    const nom = deposerLot(lignes(), L(1));
    ecrirePreparation(d, nom, { ...lirePreparation(d, nom), arrivee: point(42, L(2)) });
    expect(() => vuePreparation(d, nom)).toThrow(new EnvoiImpossible(`préparation ${nom} : export d’une autre empreinte que l’arrivée`));
  });
});
