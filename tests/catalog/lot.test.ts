/**
 * Le calcul d'un lot et d'un renvoi complet (PR-03c, `03` § 2.3) : les
 * changements, et les gardes PR03-D10 (un épisode ne sort que par une
 * commande), PR03-D22 (aucune vague de retraits), VIGN (un nom, un fichier),
 * EVT et le recoupement avec le registre (PR03-D36). Lignes écrites à la main
 * (`lignesFixture.ts`) ; attendus en dur.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cleLien, empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Table } from '../../src/lib/catalog/empreinte.ts';
import { appliquer, calculerComplet, calculerLot, controlerTaille, differences } from '../../src/lib/catalog/lot.ts';
import type { CorpsLot, EntreeLot } from '../../src/lib/catalog/lot.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { Registre } from '../../src/lib/catalog/schemaEnvoi.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL, SRC, vignette } from './lignesFixture.ts';

const sans = (l: Lignes, t: Table, ...cles: string[]): Lignes => ({ ...l, [t]: l[t].filter((x) => !cles.includes(String(x.guid ?? x.id ?? x.de))) });
/** L'arrivée sans l'épisode e4, sa citation c4 et son œuvre d. */
const sansE4 = (): Lignes => sans(sans(sans(lignes(), 'episodes', 'e4'), 'citations', 'c4'), 'oeuvres', 'd');
const etat = (retires: string[] = []) => ({ retires: new Set(retires), dejaPublies: new Set<string>(), finalises: new Set<string>() });
const entree = (plus: Partial<EntreeLot> = {}): EntreeLot => ({
  depart: lignes(), arrivee: lignes(), etat: etat(), evenements: [], base: { numero: 4, empreinte: empreinte(lignes()) }, source: SRC, ...plus,
});
const regles = (r: { bloquants: { regle: string; cle?: string }[] }): string[] => r.bloquants.map((b) => `${b.regle} ${b.cle ?? ''}`.trim());
const retrait = (guid: string, rang = 0) => ({ rang, type: 'retirerEpisode', guid });

describe('les changements', () => {
  it('l’ajout d’un épisode pose l’épisode, sa citation, son œuvre neuve et ses liens', () => {
    const arrivee = lignes({ liens: [...lignes().liens, lienL('d', 0, 'https://exemple.fr/d')] });
    const d = differences(sansE4(), arrivee);
    expect(d.changements).toEqual([
      { table: 'episodes', op: 'poser', donnees: episodeL('e4') },
      { table: 'oeuvres', op: 'poser', donnees: oeuvreL('d') },
      { table: 'liens', op: 'poser', donnees: lienL('d', 0, 'https://exemple.fr/d') },
      { table: 'citations', op: 'poser', donnees: citationL('c4', 'd', 'e4') },
    ]);
    expect(d.resume).toEqual({ ajouts: 4, modifications: 0, retraits: 0 });
  });

  it('un titre corrigé et deux rangs échangés sont des modifications, pas des ajouts', () => {
    const l = lignes();
    const [l0, l1] = l.liens;
    const arrivee = lignes({ oeuvres: [oeuvreL('a', { title: 'Corrigé' }), ...l.oeuvres.slice(1)], liens: [{ ...l0, rang: 1 }, { ...l1, rang: 0 }] });
    const d = differences(l, arrivee);
    expect(d.resume).toEqual({ ajouts: 0, modifications: 3, retraits: 0 });
    expect(d.changements.map((c) => `${c.table} ${c.op}`)).toEqual(['oeuvres poser', 'liens poser', 'liens poser']);
  });

  it('une œuvre qui sort du public est retirée par sa clé, avec sa citation', () => {
    const d = differences(lignes(), sans(sans(lignes(), 'citations', 'c4'), 'oeuvres', 'd'));
    expect(d.changements).toEqual([{ table: 'oeuvres', op: 'retirer', cle: 'd' }, { table: 'citations', op: 'retirer', cle: 'c4' }]);
    expect(d.resume).toEqual({ ajouts: 0, modifications: 0, retraits: 2 });
  });

  it('appliquer le lot au départ redonne l’arrivée (même empreinte)', () => {
    const arrivee = lignes({ oeuvres: [oeuvreL('a', { title: 'Corrigé' }), oeuvreL('b'), oeuvreL('c')], citations: lignes().citations.slice(0, 3) });
    expect(empreinte(appliquer(lignes(), differences(lignes(), arrivee).changements))).toBe(empreinte(arrivee));
  });
});

describe('le corps du lot (PR03-D5)', () => {
  it('base, apres, changements, événements rangés, résumé ; lotSha256 sur les octets écrits à la main', () => {
    const r = calculerLot(entree({ arrivee: sansE4(), etat: etat(['e4']), evenements: [retrait('e4')] }));
    expect(r.bloquants).toEqual([]);
    expect(r.corps).toMatchObject({ v: 1, type: 'lot', modele: 2, source: SRC, base: { numero: 4 }, apres: { numero: 5, empreinte: empreinte(sansE4()) }, resume: { ajouts: 0, modifications: 0, retraits: 3 } });
    const texte = '{"changements":[{"cle":"e4","op":"retirer","table":"episodes"},{"cle":"d","op":"retirer","table":"oeuvres"},{"cle":"c4","op":"retirer","table":"citations"}],"evenements":[{"guid":"e4","rang":0,"type":"retirerEpisode"}]}';
    const attendu = createHash('sha256').update(texte, 'utf8').digest('hex');
    expect(lotSha256(r.corps as CorpsLot)).toBe(attendu);
  });

  it('les événements sont rangés par rang ; sans fichier, la liste est vide et présente', () => {
    const r = calculerLot(entree({ evenements: [{ rang: 1, type: 'retablirEpisode', guid: 'e9' }, retrait('e9', 0)] }));
    expect(r.corps?.evenements.map((e) => e.rang)).toEqual([0, 1]);
    expect(calculerLot(entree()).corps?.evenements).toEqual([]);
  });

  it('un événement contradictoire, ou des événements qui ne sont pas une liste, bloquent', () => {
    expect(regles(calculerLot(entree({ evenements: [retrait('e9'), retrait('e9', 1)] })))).toEqual(['EVT-3 e9', 'retrait-hors-etat e9']);
    expect(regles(calculerLot(entree({ evenements: {} })))).toEqual(['EVT-1']);
  });
});

describe('PR03-D10 : un épisode ne sort du public que par une commande', () => {
  it('sorti avec son retirerEpisode et dans etat.retires : accepté', () => {
    expect(calculerLot(entree({ arrivee: sansE4(), etat: etat(['e4']), evenements: [retrait('e4')] })).bloquants).toEqual([]);
  });

  it('sorti avec l’événement seul, avec etat.retires seul, ou sans rien : un seul bloquant chacun (F8)', () => {
    const avec = (retires: string[], evenements: unknown[]) => calculerLot(entree({ arrivee: sansE4(), etat: etat(retires), evenements })).bloquants;
    expect(avec([], [retrait('e4')])).toEqual([{ regle: 'episode-sorti-sans-retrait', table: 'episodes', cle: 'e4', message: 'absent de etat.retires (PR03-D10)' }]);
    expect(avec(['e4'], [])).toEqual([{ regle: 'episode-sorti-sans-retrait', table: 'episodes', cle: 'e4', message: 'sans retirerEpisode dans le lot (PR03-D10)' }]);
    expect(avec([], []).map((b) => b.message)).toEqual(['sans retirerEpisode dans le lot ; absent de etat.retires (PR03-D10)']);
  });

  it('un retirerEpisode sans etat.retires, ou un retablirEpisode avec : bloquant', () => {
    expect(regles(calculerLot(entree({ evenements: [retrait('e9')] })))).toEqual(['retrait-hors-etat e9']);
    expect(regles(calculerLot(entree({ etat: etat(['e9']), evenements: [{ rang: 0, type: 'retablirEpisode', guid: 'e9' }] })))).toEqual(['retabli-dans-retires e9']);
  });

  it('un retrait dont l’épisode reste dans l’arrivée : un bloquant, les deux EVT-4 repris dedans', () => {
    expect(regles(calculerLot(entree({ evenements: [retrait('e1')] })))).toEqual(['retrait-hors-etat e1']);
  });

  it('sorti, retiré puis rétabli par le lot, et encore dans etat.retires : un bloquant qui dit les deux', () => {
    const r = calculerLot(entree({ arrivee: sansE4(), etat: etat(['e4']), evenements: [retrait('e4'), { rang: 1, type: 'retablirEpisode', guid: 'e4' }] }));
    expect(r.bloquants.map((b) => b.message)).toEqual(['sans retirerEpisode dans le lot ; rétabli, et pourtant dans etat.retires (PR03-D10)']);
  });

  it('F5 : un EVT-4 sur une œuvre de même identifiant qu’un épisode bloqué n’est pas repris', () => {
    const evts = [retrait('b'), { rang: 1, type: 'supprimer', id: 'b' }];
    expect(regles(calculerLot(entree({ evenements: evts })))).toEqual(['EVT-4 b', 'retrait-hors-etat b']);
  });

  it('F9 : les bloquants sont triés (table, clé, règle), quel que soit l’ordre des gardes', () => {
    const arrivee = sans(sans(lignes(), 'episodes', 'e4'), 'citations', 'c3', 'c4');
    expect(regles(calculerLot(entree({ arrivee, retraitsMassifs: ['oeuvres'] })))).toEqual(['VAGUE', 'episode-sorti-sans-retrait e4']);
  });

  it('un épisode du départ dans etat.retires sans événement : désaccord entre --etat et --evenements', () => {
    expect(regles(calculerLot(entree({ etat: etat(['e1']) })))).toEqual(['desaccord-etat-evenements e1']);
  });

  it('un épisode qui sort par un renvoi complet migration : bloquant, même dans etat.retires', () => {
    const r = calculerComplet({ motif: 'migration', depart: lignes(), base: { numero: 4, empreinte: empreinte(lignes()) }, arrivee: sansE4(), etat: etat(['e4']), source: SRC });
    expect(r.bloquants.map((b) => b.message)).toEqual(['un renvoi complet ne retire aucun épisode : passer par un lot (PR03-D10)']);
  });
});

describe('PR03-D22 : aucune vague de retraits sans option explicite', () => {
  const redir = (n: number) => Array.from({ length: n }, (_, i) => ({ de: `r${String(i).padStart(3, '0')}`, vers: 'a' }));
  const avecRedir = (depart: number, arrivee: number, massifs?: Table[]) =>
    calculerLot(entree({ depart: lignes({ redirections: redir(depart) }), arrivee: lignes({ redirections: redir(arrivee) }), retraitsMassifs: massifs }));

  it('25 % de retraits passent, 26 % bloquent', () => {
    expect(avecRedir(100, 75).bloquants).toEqual([]);
    expect(avecRedir(100, 74).bloquants).toEqual([{ regle: 'VAGUE', table: 'redirections', message: '26 retrait(s) sur 100 lignes de départ (26,0 %), au-delà de 25 % : --retraits-massifs redirections pour le vouloir (PR03-D22)' }]);
  });

  it('F4 : la part s’écrit avec une décimale, jamais arrondie sous le seuil', () => {
    const r = calculerLot(entree({ depart: lignes({ redirections: Array.from({ length: 1000 }, (_, i) => ({ de: `r${i}`, vers: 'a' })) }), arrivee: lignes({ redirections: Array.from({ length: 746 }, (_, i) => ({ de: `r${i}`, vers: 'a' })) }) }));
    expect(r.bloquants.map((b) => b.message)).toEqual(['254 retrait(s) sur 1000 lignes de départ (25,4 %), au-delà de 25 % : --retraits-massifs redirections pour le vouloir (PR03-D22)']);
  });

  it('une table vidée bloque', () => {
    expect(calculerLot(entree({ arrivee: lignes({ liens: [] }) })).bloquants.map((b) => b.message)).toEqual(['table vidée, au-delà de 25 % : --retraits-massifs liens pour le vouloir (PR03-D22)']);
  });

  it('l’option ouvre sa seule table, et se note au résumé', () => {
    const r = avecRedir(100, 74, ['redirections']);
    expect(r.bloquants).toEqual([]);
    expect(r.corps?.resume).toEqual({ ajouts: 0, modifications: 0, retraits: 26, retraitsMassifs: ['redirections'] });
    expect(regles(avecRedir(100, 74, ['liens']))).toEqual(['VAGUE']);
  });

  it('les changements de vignettes comptent comme des retraits des épisodes (§ 16, m1)', () => {
    const v = (g: string, c: string) => episodeL(g, { vignettes: { mq: vignette(`yt-${g}-mq.jpg`, c) } });
    const depart = lignes({ episodes: ['e1', 'e2', 'e3', 'e4'].map((g) => v(g, '1')) });
    const un = lignes({ episodes: [episodeL('e1'), v('e2', '1'), v('e3', '1'), v('e4', '1')] });
    const deux = lignes({ episodes: [episodeL('e1'), episodeL('e2'), v('e3', '1'), v('e4', '1')] });
    expect(calculerLot(entree({ depart, arrivee: un })).bloquants).toEqual([]);
    expect(calculerLot(entree({ depart, arrivee: deux })).bloquants.map((b) => b.message)).toEqual([
      '0 retrait(s) et 2 changement(s) de vignettes sur 4 lignes de départ (50,0 %), au-delà de 25 % : --retraits-massifs episodes pour le vouloir (PR03-D22)',
    ]);
  });
});

describe('VIGN : un nom de vignette ne désigne qu’un fichier', () => {
  const avec = (...vs: [string, string, string][]) => lignes({ episodes: vs.map(([g, nom, c]) => episodeL(g, { vignettes: { mq: vignette(nom, c) } })) });

  it('un nom dont les octets changent entre le départ et l’arrivée : bloquant', () => {
    const autres: [string, string, string][] = [['e2', 'b.jpg', '3'], ['e3', 'c.jpg', '4'], ['e4', 'd.jpg', '5']];
    const r = calculerLot(entree({ depart: avec(['e1', 'v.jpg', '1'], ...autres), arrivee: avec(['e1', 'v.jpg', '2'], ...autres) }));
    expect(r.bloquants).toEqual([{ regle: 'VIGN', table: 'episodes', cle: 'v.jpg', champ: 'vignettes', message: 'v.jpg a changé d’octets depuis le départ (111111111111… → 222222222222…) : le site garderait deux fichiers sous un nom' }]);
  });

  it('deux noms pour les mêmes octets : accepté ; un nom pour deux fichiers dans l’arrivée : bloquant', () => {
    expect(calculerComplet({ motif: 'premiere', arrivee: avec(['e1', 'a.jpg', '1'], ['e2', 'b.jpg', '1']), etat: etat(), source: SRC }).bloquants).toEqual([]);
    expect(regles(calculerComplet({ motif: 'premiere', arrivee: avec(['e1', 'a.jpg', '1'], ['e2', 'a.jpg', '2']), etat: etat(), source: SRC }))).toEqual(['VIGN a.jpg']);
  });

  it('F10 : un nom qui désigne trois fichiers, et un autre qu’au départ, ne donne qu’un bloquant', () => {
    const depart = avec(['e1', 'a.jpg', '9'], ['e2', 'b.jpg', '3'], ['e3', 'c.jpg', '4'], ['e4', 'd.jpg', '5']);
    const arrivee = avec(['e1', 'a.jpg', '1'], ['e2', 'a.jpg', '2'], ['e3', 'a.jpg', '7'], ['e4', 'd.jpg', '5']);
    expect(calculerLot(entree({ depart, arrivee, retraitsMassifs: ['episodes'] })).bloquants).toEqual([
      { regle: 'VIGN', table: 'episodes', cle: 'a.jpg', champ: 'vignettes', message: 'a.jpg désigne 3 fichiers dans l’arrivée (épisodes e1, e2, e3)' },
    ]);
  });
});

describe('PR03-D36 : le registre recoupe les œuvres absentes du départ', () => {
  const registre = (ids: Record<string, { etat: 'vivant' | 'fusionne' | 'supprime'; vers?: string }>): Registre => ({ source: SRC, ids: new Map(Object.entries(ids).map(([k, v]) => [k, { ...v, cles: [] }])) });
  const avec = (evenements: unknown[], r?: Registre) => calculerLot(entree({ evenements, registre: r }));

  it('sans --registre, un événement à recouper bloque ; une œuvre du départ n’en a pas besoin', () => {
    expect(regles(avec([{ rang: 0, type: 'supprimer', id: 'z' }]))).toEqual(['registre-requis']);
    // F13 : une œuvre vivante du départ, `b`, supprimée avec sa ligne et sa citation.
    const arrivee = sans(sans(lignes(), 'oeuvres', 'b'), 'citations', 'c2');
    expect(calculerLot(entree({ arrivee, evenements: [{ rang: 0, type: 'supprimer', id: 'b' }] })).bloquants).toEqual([]);
  });

  it('M1 : une scission d’une œuvre absente se recoupe aussi : inconnue du registre, ou sans --registre', () => {
    const scinder = [{ rang: 0, type: 'scinder', id: 'z', depuis: 'a' }];
    expect(regles(avec(scinder, registre({})))).toEqual(['registre-inconnu z']);
    expect(regles(avec(scinder))).toEqual(['registre-requis']);
    expect(avec(scinder, registre({ z: { etat: 'vivant' } })).bloquants).toEqual([]);
  });

  it('F2 : la cible absente d’une fusion ou d’une scission se recoupe, et doit y être vivante', () => {
    const fusion = [{ rang: 0, type: 'fusionner', id: 'y', vers: 'w' }];
    const y = { y: { etat: 'fusionne' as const, vers: 'w' } };
    expect(regles(avec(fusion, registre(y)))).toEqual(['registre-inconnu w']);
    expect(avec(fusion, registre({ ...y, w: { etat: 'supprime' } })).bloquants.map((b) => b.message)).toEqual(['cible d’un événement du lot, le registre la dit « supprime » au lieu de « vivant » (PR03-D39)']);
    expect(avec(fusion, registre({ ...y, w: { etat: 'vivant' } })).bloquants).toEqual([]);
    const scission = [{ rang: 0, type: 'scinder', id: 'z', depuis: 'q' }];
    expect(avec(scission).bloquants.map((b) => b.message)).toEqual(['les événements de z et les cibles q, absentes du départ, se recoupent avec le registre : --registre manque (PR03-D36, D39)']);
    expect(regles(avec(scission, registre({ z: { etat: 'vivant' } })))).toEqual(['registre-inconnu q']);
    expect(avec([{ rang: 0, type: 'fusionner', id: 'vieille', vers: 'a' }, { rang: 1, type: 'scinder', id: 'b', depuis: 'w' }]).bloquants.filter((x) => x.regle === 'registre-requis').map((x) => x.message)).toEqual(['les cibles w, absentes du départ, se recoupent avec le registre : --registre manque (PR03-D36, D39)']);
  });

  it('un identifiant inconnu du registre, ou laissé dans un autre état : bloquant', () => {
    expect(regles(avec([{ rang: 0, type: 'supprimer', id: 'z' }], registre({})))).toEqual(['registre-inconnu z']);
    expect(avec([{ rang: 0, type: 'supprimer', id: 'z' }], registre({ z: { etat: 'vivant' } })).bloquants.map((b) => b.message)).toEqual(['le lot le laisse « supprime », le registre le dit « vivant » (PR03-D36)']);
    expect(avec([{ rang: 0, type: 'fusionner', id: 'z', vers: 'a' }], registre({ z: { etat: 'fusionne', vers: 'b' } })).bloquants.map((b) => b.message)).toEqual(['le lot le laisse « fusionne vers a », le registre le dit « fusionne vers b » (PR03-D36)']);
  });

  it('une émission, une suppression et une fusion d’accord avec le registre : acceptées', () => {
    const evts = [{ rang: 0, type: 'emettre', id: 'n', cles: [['n', '']] }, { rang: 1, type: 'supprimer', id: 'z' }, { rang: 2, type: 'fusionner', id: 'y', vers: 'a' }];
    expect(avec(evts, registre({ n: { etat: 'vivant' }, z: { etat: 'supprime' }, y: { etat: 'fusionne', vers: 'a' } })).bloquants).toEqual([]);
  });

  it('un événement refusé par EVT-3 ne se recoupe pas une seconde fois (F8)', () => {
    const evts = [{ rang: 0, type: 'supprimer', id: 'b' }, { rang: 1, type: 'fusionner', id: 'z', vers: 'b' }];
    const arrivee = sans(sans(lignes(), 'oeuvres', 'b'), 'citations', 'c2');
    expect(regles(calculerLot(entree({ arrivee, evenements: evts, registre: registre({}) })))).toEqual(['EVT-3 z']);
  });
});

describe('le renvoi complet (PR03-D27) et les plafonds (PR03-D13)', () => {
  it('premiere : base 0 et l’empreinte du vide, apres 1, les lignes triées par clé', () => {
    const desordre = lignes();
    desordre.episodes.reverse();
    const r = calculerComplet({ motif: 'premiere', arrivee: desordre, etat: etat(), source: SRC });
    expect(r.corps).toMatchObject({ type: 'complet', motif: 'premiere', base: { numero: 0, empreinte: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' }, apres: { numero: 1, empreinte: empreinte(lignes()) } });
    expect(r.corps?.lignes.episodes.map((e) => e.guid)).toEqual(['e1', 'e2', 'e3', 'e4']);
  });

  it('migration : la base est le départ, apres le suivant ; la garde de vague s’y applique', () => {
    const base = { numero: 7, empreinte: empreinte(lignes()) };
    expect(calculerComplet({ motif: 'migration', depart: lignes(), base, arrivee: lignes(), etat: etat(), source: SRC }).corps).toMatchObject({ base, apres: { numero: 8 } });
    expect(regles(calculerComplet({ motif: 'migration', depart: lignes(), base, arrivee: lignes({ liens: [] }), etat: etat(), source: SRC }))).toEqual(['VAGUE']);
  });

  it('au-delà de 100 000 lignes, ou d’une limite : un bloquant qui nomme la limite, la taille et le plafond', () => {
    const corps = calculerLot(entree()).corps;
    if (corps === undefined) throw new Error('lot attendu');
    const gros = { ...corps, changements: Array.from({ length: 100_001 }, (_, i) => ({ table: 'liens' as const, op: 'retirer' as const, cle: cleLien({ oeuvreId: 'a', liste: 'lien', url: `https://x.fr/${i}` }) })) };
    expect(controlerTaille(gros, { compresse: 1e9, decompresse: 1e9 }, { compresse: 1e9, decompresse: 1e9 }).bloquants.map((b) => b.message)).toEqual(['lignes de l’envoi : 100001, au-delà de la limite 100000 (plafond 100000)']);
    const t = controlerTaille(corps, { compresse: 10, decompresse: 20 }, { compresse: 80, decompresse: 320 });
    expect(t.bloquants.map((b) => b.message)).toEqual([
      `octets décompressés : ${t.octets.length}, au-delà de la limite 20 (plafond 320, quatre fois --mesure)`,
      `octets compressés : ${t.compresse.length}, au-delà de la limite 10 (plafond 80, quatre fois --mesure)`,
    ]);
    expect(controlerTaille(corps, { compresse: t.compresse.length, decompresse: t.octets.length }, { compresse: 80, decompresse: 320 }).bloquants).toEqual([]);
    const complet = calculerComplet({ motif: 'premiere', arrivee: lignes(), etat: etat(), source: SRC }).corps;
    if (complet === undefined) throw new Error('renvoi complet attendu');
    expect(controlerTaille(complet, { compresse: 1e9, decompresse: 1e9 }, { compresse: 1e9, decompresse: 1e9 }).bloquants).toEqual([]);
    const lignesComplet = { ...complet, lignes: { ...complet.lignes, redirections: Array.from({ length: 99_986 }, (_, i) => ({ de: `r${i}`, vers: 'a' })) } };
    expect(controlerTaille(lignesComplet, { compresse: 1e9, decompresse: 1e9 }, { compresse: 1e9, decompresse: 1e9 }).bloquants.map((b) => b.message)).toEqual(['lignes de l’envoi : 100001, au-delà de la limite 100000 (plafond 100000)']);
  });
});
