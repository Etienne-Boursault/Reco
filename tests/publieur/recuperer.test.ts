/**
 * L'import d'une publication faite ailleurs, par `recuperer` (plan PR-07v § 4.6.4, § 7.8 ; DV-07v-4 A ; PR07v-D23,
 * D43, D54 ; la table de l'import IM1 à IM11 au journal du plan, § 23.2.0) : RECUP-12 (l'écrivain qui refuse), le
 * conflit avant toute écriture (RECUP-2), le retour sans écriture (RECUP-5), « importée » en dernier (RECUP-1), la
 * reprise (RECUP-7), une publication de venus perdue et le journal local (RECUP-14), les liens (RECUP-8), deux
 * publications à la suite. L'écrivain est celui de 07v-5b (il refuse) ou un écrivain de test qui note ses appels ; la
 * projection `W` est donnée (`travailDe`, plan § 7.8) ; les dossiers et le journal du site sont écrits à la main (F6).
 * Le contrôle final et la fin de `recuperer` : 07v-5c (`recupererFin.test.ts`) ; ici, leurs effets sur les cas de l'import.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import { calculerLot } from '../../src/lib/catalog/lot.ts';
import { TABLES } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { ecrivainNonLivre } from '../../src/publieur/recuperer.ts';
import type { EcrivainDeTravail } from '../../src/publieur/recuperer.ts';
import { lireApprobations, lirePublications } from '../../src/publieur/registres.ts';
import { poserMarque } from '../../src/publieur/retraits.ts';
import { complet, iso, L, lot, lotBrut, point, T0 } from '../bdd/aidesAppliquer.ts';
import { citationL, episodeL, lienL, lignes, oeuvreL } from '../catalog/lignesFixture.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, siteDuJournal, travailDe } from './aidesRecuperer.ts';
import type { LigneDuJournal, TravailDeTest } from './aidesRecuperer.ts';

const POSTE = { approbation: { methode: 'poste' } };
const VENUS = { approbation: { methode: 'ui' } };
const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}${l.importee === true ? ' importee' : ''}`);
const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();
const plan = (d: string, n: number): Record<string, unknown> & { verdicts: Record<string, unknown>[] } => JSON.parse(readFileSync(join(d, 'imports', `${n}.json`), 'utf8'));
const arbre = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((n) => n.replaceAll('\\', '/')).sort();
const lire = (d: string, nom: string): string => readFileSync(join(d, nom), 'utf8');
/** Le registre des identifiants où `z` est vivant (K8, 07v-6b), écrit à côté du dossier, où `travailDe` le cherche. */
const REGISTRE_Z = '{"schemaVersion":1,"source":"un","ids":{"z":{"etat":"vivant","cles":[["wikidata","Q5"]]}}}\n';
/** Un écrivain de test qui accepte tout ; `vu` note les lignes du registre à chaque appel (« importée » doit venir après) ; `W` : il y écrit le plan (`ecrivainSur`), pour que le contrôle final de 07v-5c passe. */
const accepte = (d: string, vu: string[][] = [], W?: Lignes): EcrivainDeTravail => ({
  ecrire: (plan) => (vu.push(resultats(d)), W === undefined ? { fait: true, texte: 'écrit' } : ecrivainSur(W).ecrire(plan)),
  identifiants: () => (vu.push(resultats(d)), { fait: true, texte: 'rejoués' }),
});
/** L(0) dont l'épisode `g` a d'autres champs. */
const avecEpisode = (g: string, plus: Record<string, unknown>): Lignes => lignes({ episodes: lignes().episodes.map((e) => (e.guid === g ? episodeL(g, plus) : e)) });

async function lancer(d: string, publications: LigneDuJournal[], travail: TravailDeTest | null = travailDe(d)) {
  const site = siteDuJournal(() => publications);
  const ctx = contexteDe(d, site, travail);
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues, appels: site.appels };
}

describe('RECUP-12, IM6r : l’écrivain de 07v-5b refuse', () => {
  it('RECUP-12 : un lot du poste qui crée deux entités : le plan écrit, l’écrivain appelé, il refuse : BLOQUE-RECUPERATION, l’alerte, rien d’autre', async () => {
    const d = dossierAvecC();
    const t = travailDe(d);
    const { r, vues } = await lancer(d, [enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE))], t);
    expect([r.fait, resultats(d), blocages(d), t.appels, existsSync(join(d, 'exports', '42.export.gz'))]).toEqual([true, ['41 applique'], ['BLOQUE-RECUPERATION'], ['ecrire 42'], false]);
    expect(vues).toEqual(['import : recuperer : la publication n° 42 (J3, du poste ; un lot) : écriture des données de travail non livrée (07v-6) : BLOQUE-RECUPERATION posé ; le plan imports/42.json reste, la publication n’est pas notée importée']);
    expect(plan(d, 42).verdicts.map((v) => `${v.table} ${v.cle} ${v.ligne} ${v.quoi}`)).toEqual(['episodes e5 C9 creer', 'citations c5 C9 creer']);
    expect(r.texte).toBe(`recuperer : ${vues[0].slice('import : recuperer : '.length)}`);
  });

  it('RECUP-12 (R1) : le recuperer suivant, sous ce blocage, n’appelle plus l’écrivain et n’écrit rien', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE));
    await lancer(d, [ligne]);
    const avant = arbre(d);
    const t = travailDe(d);
    const { r, vues } = await lancer(d, [ligne], t);
    expect([arbre(d), t.appels, t.etats, vues]).toEqual([avant, [], [], []]);
    expect(r.texte).toMatch(/sous BLOQUE-RECUPERATION.*n° 42/);
  });

  it('sans travail, hors de la vérification, devant une publication à importer : arrêt (F4), rien d’écrit', async () => {
    const d = dossierAvecC();
    const avant = arbre(d);
    await expect(lancer(d, [enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE))], null)).rejects.toThrow('recuperer : la publication n° 42 est à importer, et la commande n’a pas reçu les données de travail');
    expect(arbre(d)).toEqual(avant);
  });
});

describe('IM4 : le conflit et les impossibles, avant toute écriture (RECUP-2)', () => {
  it('RECUP-2 : un champ que la publication change et que venus a changé autrement : BLOQUE-RECUPERATION, l’alerte qui nomme l’entité et le champ ; ni plan ni appel', async () => {
    const d = dossierAvecC();
    const A = lignes({ episodes: avecEpisode('e1', { title: 'Du poste' }).episodes.map((e) => (e.guid === 'e2' ? episodeL('e2', { title: 'Aussi du poste' }) : e)) });
    const t = travailDe(d, { W: avecEpisode('e1', { title: 'De venus' }) });
    const { vues } = await lancer(d, [enLigne(lot(L(0), A, point(41, L(0)), [], POSTE))], t);
    expect([blocages(d), t.appels, readdirSync(join(d, 'imports')), resultats(d)]).toEqual([['BLOQUE-RECUPERATION'], [], ['42.conflit.json'], ['41 applique']]);
    expect(vues).toEqual(['import : recuperer : la publication n° 42 (J3, du poste ; un lot) : conflit avec les données de travail : episodes e1 (C2) : title : BLOQUE-RECUPERATION posé ; rien n’est écrit dans les données de travail ; le détail est dans imports/42.conflit.json']);
  });

  it('I2 : une entité de la projection absente des données de travail : impossible, nommée ; ni plan ni appel, son seul fichier est celui du conflit', async () => {
    const d = dossierAvecC();
    const t = travailDe(d, { W: avecEpisode('e1', { title: 'De venus' }), donnees: [] });
    const { vues } = await lancer(d, [enLigne(lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE))], t);
    expect([blocages(d), t.appels, readdirSync(join(d, 'imports'))]).toEqual([['BLOQUE-RECUPERATION'], [], ['42.conflit.json']]);
    // R-10 : une incohérence entre W et la présence n'est pas un champ modifié sur venus : l'alerte ne l'annonce pas comme un conflit.
    expect(vues[0]).toContain('incohérence des données de travail : episodes e1 : dans la projection W, absente des données de travail : BLOQUE-RECUPERATION posé ; rien n’est écrit dans les données de travail ; le détail est dans imports/42.conflit.json');
    expect(vues[0]).not.toContain('conflit avec');
  });

  it('RECUP-2 (V2-02) : un autre champ de la même entité changé sur venus : importé (C1), l’écrivain reçoit le seul champ changé, « importée » vient après lui', async () => {
    const d = dossierAvecC();
    const vu: string[][] = [];
    const W = avecEpisode('e1', { date: '2022-01-01T00:00:00.000Z' });
    const t = travailDe(d, { W, ecrivain: accepte(d, vu, W) });
    const corps = lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE);
    const { r } = await lancer(d, [enLigne(corps)], t);
    expect([blocages(d), t.appels, vu, resultats(d)]).toEqual([[], ['ecrire 42'], [['41 applique']], ['41 applique', '42 applique importee']]);
    expect(plan(d, 42).verdicts).toStrictEqual([{ table: 'episodes', cle: 'e1', ligne: 'C1', quoi: 'importer', champs: [{ champ: 'title', avant: 'Épisode e1', apres: 'Du poste' }], dejaFaits: [], marquer: false }]);
    expect(r.texte).toMatch(/^recuperer : publication n° 42 importée \(J3, un lot\) ; contrôle final passé/);
  });
});

describe('IM3, IM7, IM10 : ce qui s’importe sans écrire les données de travail', () => {
  it('RECUP-5 (DV-07v-4 A) : un retour du poste qui fait revenir e5, retiré : ni projection ni écrivain, le retrait renouvelé, le plan, l’export, l’approbation, la ligne importée', async () => {
    const d = dossierAvecC();
    writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{"e5":{"etat":"retire","le":"${iso(T0)}","motif":"doublon"}},"jusqua":0,"source":"un","v":1}\n`);
    const t = travailDe(d);
    const corps = complet(L(1), 'retour', point(41, L(0)), 42, POSTE);
    const { r, vues, appels } = await lancer(d, [enLigne(corps)], t);
    // 07v-5c : la projection n'est calculée qu'une fois, par le contrôle final (l'import d'un retour n'en demande aucune).
    expect([blocages(d), t.appels, t.etats.length, vues, appels, resultats(d)]).toEqual([[], [], 1, ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; le retour n° 42 : les données de travail gardent ce qu’il retire (D24)'], [41, 42], ['41 applique', '42 applique importee']]);
    expect(lire(d, 'evenements-episodes.jsonl')).toBe(`{"guid":"e5","le":"${iso(T0)}","motif":"retrait renouvelé après le retour n° 42","renouvele":42,"type":"retirerEpisode"}\n`);
    expect(plan(d, 42)).toMatchObject({ v: 1, numero: 42, genre: 'retour', classe: 'J3', type: 'complet', motif: 'retour', verdicts: [], evenements: [], basculent: ['e5'] });
    expect(lireApprobations(d).map((a) => `${a.approbationId === (corps.approbation as { approbationId: string }).approbationId} ${a.decision} ${a.methode}`)).toEqual(['true importee poste']);
    expect(existsSync(join(d, 'exports', '42.export.gz'))).toBe(true);
    expect(r.texte).toBe(`recuperer : publication n° 42 importée (J3, un renvoi complet retour) ; ${vues[0].slice('import : recuperer : '.length)}`);
  });

  it('IM7 : chaque champ déjà fait (C1), une ligne retirée par un lot de venus perdu (C5b) : l’écrivain n’est pas appelé, la publication est importée', async () => {
    const d = dossierAvecC();
    const A = lignes({ episodes: avecEpisode('e1', { title: 'Déjà' }).episodes, liens: [lignes().liens[0]] });
    const t = travailDe(d, { W: A });
    const { r } = await lancer(d, [enLigne(lot(L(0), A, point(41, L(0)), [], VENUS))], t);
    // 07v-5c : une J4 bis importée pose BLOQUE-APRES-RESTAURATION (R5).
    expect([blocages(d), t.appels, resultats(d)]).toEqual([['BLOQUE-APRES-RESTAURATION'], [], ['41 applique', '42 applique importee']]);
    expect(plan(d, 42).verdicts.map((v) => `${v.table} ${v.ligne} ${v.quoi}`)).toEqual(['episodes C1 importer', 'liens C5b sans-effet']);
    expect(r.texte).toMatch(/publication n° 42 importée \(J4 bis, un lot\)/);
  });

  it('RECUP-8 (DV-07v-5 B) : un lien retiré par un lot du poste est à écrire (C5c) : l’écrivain est appelé, et refuse', async () => {
    const d = dossierAvecC();
    const t = travailDe(d);
    const { vues } = await lancer(d, [enLigne(lot(L(0), lignes({ liens: [lignes().liens[0]] }), point(41, L(0)), [], POSTE))], t);
    expect([t.appels, blocages(d)]).toEqual([['ecrire 42'], ['BLOQUE-RECUPERATION']]);
    expect(plan(d, 42).verdicts).toMatchObject([{ table: 'liens', ligne: 'C5c', quoi: 'retirer-lien' }]);
    expect(vues[0]).toContain('écriture des données de travail non livrée');
  });
});

describe('IM10 : l’étape 6, l’heure et la remise', () => {
  it('D190 : l’heure du retrait renouvelé est celle de l’émission ; sans elle, celle de la réception ; sans l’une ni l’autre, celle de la commande', async () => {
    const RECU = '2026-11-18T09:00:00.000Z';
    const vus: string[] = [];
    for (const plus of [{ emisLe: null, recuLe: RECU }, { emisLe: null, recuLe: null }]) {
      const d = dossierAvecC();
      writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{"e5":{"etat":"retire","le":"${iso(T0)}","motif":"doublon"}},"jusqua":0,"source":"un","v":1}
`);
      await lancer(d, [enLigne(complet(L(1), 'retour', point(41, L(0)), 42, POSTE), { plus })]);
      vus.push((JSON.parse(lire(d, 'evenements-episodes.jsonl')) as { le: string }).le);
    }
    expect(vus).toEqual([RECU, iso(T0)]);
  });

  it('une remise de venus inconnue, de base L (J4 bis) : rien à juger ni à écrire, importée sans ligne d’approbation ni marque, sa ligne sans approbationId', async () => {
    const d = dossierAvecC();
    const t = travailDe(d);
    const { r } = await lancer(d, [enLigne(complet(L(0), 'remise', point(41, L(0)), 42))], t);
    expect([resultats(d), lireApprobations(d), t.appels, plan(d, 42).verdicts, lirePublications(d)[1].approbationId, existsSync(join(d, 'evenements-publies.jsonl'))]).toEqual([['41 applique', '42 applique importee'], [], [], [], undefined, false]);
    expect(r.texte).toMatch(/^recuperer : publication n° 42 importée \(J4 bis, un renvoi complet remise\)/);
  });

  it('l’écrivain de 07v-5b refuse aussi les identifiants', () => {
    expect(ecrivainNonLivre.identifiants({} as never)).toEqual({ fait: false, texte: 'écriture des données de travail non livrée (07v-6)' });
  });
});

describe('R-7, T2-2 : la ligne de publication de l’étape 6, jugée par son schéma avant toute écriture', () => {
  it('une ligne de publication qui ne passerait pas son schéma (cleId vide) : arrêt nommé, rien d’écrit : ni plan, ni champs, ni identifiants, ni export, ni ligne', async () => {
    const d = dossierAvecC();
    const vu: string[][] = [];
    const ligne = enLigne(lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE), { plus: { cleId: '' } });
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d, vu) }))).rejects.toThrow(/^publication n° 42 : la ligne de publications\.jsonl ne passerait pas son schéma \(cleId\) : rien n’est écrit ; aucun plan/);
    expect([vu, resultats(d), existsSync(join(d, 'exports', '42.export.gz')), existsSync(join(d, 'imports', '42.json'))]).toEqual([[], ['41 applique'], false, false]);
  });
});

describe('IM2, IM1, IM11 : la reprise (RECUP-7, D43)', () => {
  const lot42 = (): Record<string, unknown> => lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE);

  it('un arrêt après le plan : la reprise reprend le plan tel quel, sans refaire le conflit (la projection n’est pas recalculée)', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot42());
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d), couper: 'plan' }))).rejects.toThrow('coupé après plan');
    const fait = lire(d, 'imports/42.json');
    const W = avecEpisode('e1', { title: 'Une troisième' });
    const t = travailDe(d, { W, ecrivain: accepte(d, [], W) });
    await lancer(d, [ligne], t);
    // Une seule projection : celle du contrôle final (07v-5c) ; le conflit n'est pas refait.
    expect([t.etats.length, t.appels, lire(d, 'imports/42.json') === fait, resultats(d), blocages(d)]).toEqual([1, ['ecrire 42'], true, ['41 applique', '42 applique importee'], []]);
  });

  it('un arrêt entre la ligne d’approbation et celle de la publication : l’approbation importée sans ligne se relit inconnue, la reprise finit, sans seconde approbation', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot42());
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d), couper: 'approbation' }))).rejects.toThrow('coupé après approbation');
    expect([resultats(d), lireApprobations(d).map((a) => a.decision)]).toEqual([['41 applique'], ['importee']]);
    const W = L(0);
    const { vues } = await lancer(d, [ligne], travailDe(d, { W, ecrivain: accepte(d, [], W) }));
    expect([resultats(d), lireApprobations(d).map((a) => a.decision), blocages(d), vues]).toEqual([['41 applique', '42 applique importee'], ['importee'], [], ['import : recuperer : contrôle final passé : 1 publication importée (n° 42)']]);
  });

  it('IM1 : un plan d’une autre publication au même numéro : arrêt nommé, rien n’est écrit', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot42());
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d), couper: 'plan' }))).rejects.toThrow('coupé après plan');
    writeFileSync(join(d, 'imports', '42.json'), lire(d, 'imports/42.json').replace(/"lotSha256":"[0-9a-f]{64}"/, `"lotSha256":"${'0'.repeat(64)}"`));
    const avant = arbre(d);
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow(/^imports\/42\.json : le plan d’une autre publication \(lotSha256 000000000000…\), pas de celle que le site porte au n° 42 : le retirer après vérification ; rien n’est écrit$/);
    expect(arbre(d)).toEqual(avant);
  });

  it('R-8 (F4) : un plan relu dont un verdict ne porte pas ses champs (corrigé à la main) est hors de son schéma : arrêt nommé, jamais une TypeError', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot42());
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d), couper: 'plan' }))).rejects.toThrow('coupé après plan');
    const p = plan(d, 42);
    expect(p.verdicts[0]).toMatchObject({ quoi: 'importer' });
    delete p.verdicts[0].champs;
    writeFileSync(join(d, 'imports', '42.json'), `${JSON.stringify(p)}\n`);
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow(ErreurDossier);
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow('imports/42.json : illisible ou hors de son schéma');
  });

  it('IM11 : un plan illisible arrête et le nomme (F4)', async () => {
    const d = dossierAvecC();
    const ligne = enLigne(lot42());
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d), couper: 'plan' }))).rejects.toThrow('coupé après plan');
    writeFileSync(join(d, 'imports', '42.json'), '{"v":1}\n');
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow(ErreurDossier);
    await expect(lancer(d, [ligne], travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow('imports/42.json : illisible ou hors de son schéma');
  });
});

describe('IM5, IM8b, IM9 : une publication de venus perdue (J4 bis) et le journal local (RECUP-14, D54)', () => {
  const RETIRE_E5 = `{"guid":"e5","le":"${iso(T0)}","motif":"doublon","type":"retirerEpisode"}\n`;
  /** C au n° 41 (L(0)) ; le poste au n° 42 (L(0) → L(1), avec e5) ; venus, perdue, au n° 43, qui retire e5 ; le retrait de e5 en attente sur venus. */
  function chaine(d: string, ligneLocale = RETIRE_E5): LigneDuJournal[] {
    writeFileSync(join(d, 'evenements-episodes.jsonl'), ligneLocale);
    return [
      enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE)),
      enLigne(lotBrut(L(1), L(0), point(42, L(1)), [{ rang: 0, type: 'retirerEpisode', guid: 'e5' }], VENUS)),
    ];
  }

  it('deux publications de suite, importées dans l’ordre par une seule commande : la ligne locale correspond, la marque importee avance, l’état est celui de la ligne', async () => {
    const d = dossierAvecC();
    const publications = chaine(d);
    const W = L(0);
    const t = travailDe(d, { W, ecrivain: accepte(d, [], W) });
    const { appels, vues } = await lancer(d, publications, t);
    expect([resultats(d), t.appels, appels, blocages(d)]).toEqual([['41 applique', '42 applique importee', '43 applique importee'], ['ecrire 42'], [41, 42, 43], ['BLOQUE-APRES-RESTAURATION']]);
    // R-10 (PR07v-D205) : e5 et c5, créées au n° 42 puis hors de S au n° 43, ne se complètent plus ; c5 n'est nommée qu'une fois.
    expect(vues).toEqual(['import : recuperer : contrôle final passé : 2 publications importées (n° 42, 43) ; sorties sans effet (C5b), gardées dans les données de travail : citations c5 ; BLOQUE-APRES-RESTAURATION posé : la publication de venus n° 43 lui était inconnue (venus restaurée en retard) : vérifier la restauration, puis le lever']);
    expect(plan(d, 43)).toMatchObject({ classe: 'J4 bis', genre: 'conflit', correspondance: { episodes: 1, identifiants: 0, perdus: [] } });
    expect(plan(d, 43).verdicts.map((v) => `${v.table} ${v.cle} ${v.ligne}`)).toEqual(['episodes e5 C5a', 'citations c5 C5b']);
    expect(lire(d, 'evenements-publies.jsonl')).toBe(`{"envoiId":"${publications[1].envoiId}","episodes":1,"identifiants":0,"importee":true,"numero":43}\n`);
    expect(lire(d, 'retraits-episodes.json')).toBe(`{"episodes":{"e5":{"etat":"retire","le":"${iso(T0)}","motif":"doublon"}},"jusqua":1,"source":"un","v":1}\n`);
  });

  it('IM5, cas 12 : la ligne locale en attente n’est pas l’événement de la publication : BLOQUE-RECUPERATION, « en désaccord », ni plan ni marque', async () => {
    const d = dossierAvecC();
    const publications = chaine(d, `{"guid":"e4","le":"${iso(T0)}","motif":"doublon","type":"retirerEpisode"}\n`);
    const { vues } = await lancer(d, publications, travailDe(d, { ecrivain: accepte(d) }));
    expect([resultats(d), blocages(d), existsSync(join(d, 'imports', '43.json')), existsSync(join(d, 'evenements-publies.jsonl'))]).toEqual([['41 applique', '42 applique importee'], ['BLOQUE-RECUPERATION'], false, false]);
    expect(vues).toEqual(['import : recuperer : la publication n° 43 (J4 bis, de venus, inconnue d’elle : venus a été restaurée en retard ; un lot) : journal local et publication de venus en désaccord : evenements-episodes.jsonl, rang 0 (retirerEpisode e4) : la publication porte à sa place retirerEpisode e5 (son rang 0) : BLOQUE-RECUPERATION posé ; rien n’est écrit dans les données de travail ni dans imports/']);
  });

  it('R-2 (F4, F17) : une heure du site qui n’est pas un instant canonique (sans millisecondes) arrête avant toute écriture de la publication : l’état des retraits reste lisible', async () => {
    for (const [plus, champ] of [[{ emisLe: '2026-11-19T09:00:00Z' }, 'emisLe'], [{ emisLe: null, recuLe: '2026-11-19T09:00:00Z' }, 'recuLe']] as const) {
      const d = dossierAvecC();
      const publications = chaine(d);
      publications[1] = { ...publications[1], ...plus };
      // R-7 : la publication n° 42, importée par la même commande, reste dite dans l'erreur de la n° 43.
      await expect(lancer(d, publications, travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow(new RegExp(`^recuperer : publication n° 42 importée \\(J3, un lot\\) ; publication n° 43 : ${champ} `));
      // La publication n° 42 est importée ; la n° 43 n'a rien écrit : l'état d'après le n° 42 reste lisible.
      const apres42 = lire(d, 'retraits-episodes.json');
      await expect(lancer(d, publications, travailDe(d, { ecrivain: accepte(d) }))).rejects.toThrow(new RegExp(`^publication n° 43 : ${champ} 2026-11-19T09:00:00Z n’est pas un instant canonique.*rien n’est écrit`));
      expect([resultats(d), existsSync(join(d, 'imports', '43.json')), lire(d, 'retraits-episodes.json'), existsSync(join(d, 'evenements-publies.jsonl'))]).toEqual([['41 applique', '42 applique importee'], false, apres42, false]);
    }
  });

  it('IM9 : une publication de venus qui émet un identifiant : les champs écrits, l’étape 4 faite, puis l’écrivain refuse les identifiants : BLOQUE-RECUPERATION, pas « importée »', async () => {
    const d = dossierAvecC();
    const A = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')] });
    const corps = lotBrut(L(0), A, point(41, L(0)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS);
    const ecrivain: EcrivainDeTravail = { ecrire: () => ({ fait: true, texte: 'écrit' }), identifiants: () => ({ fait: false, texte: 'identifiants non rejoués (07v-6)' }) };
    const t = travailDe(d, { ecrivain });
    const { vues } = await lancer(d, [enLigne(corps)], t);
    expect([t.appels, resultats(d), blocages(d)]).toEqual([['ecrire 42', 'identifiants 42'], ['41 applique'], ['BLOQUE-RECUPERATION']]);
    expect(lire(d, 'evenements-publies.jsonl')).toMatch(/"episodes":0,"identifiants":0,"importee":true,"numero":42/);
    expect(vues[0]).toMatch(/la publication n° 42 \(J4 bis, .*\) : identifiants non rejoués \(07v-6\) : BLOQUE-RECUPERATION posé ; le plan imports\/42\.json reste, la publication n’est pas notée importée$/);
  });

  it('IM9 : l’écrivain qui accepte les identifiants : la publication de venus qui émet un identifiant est importée', async () => {
    const d = dossierAvecC();
    const A = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')] });
    const corps = lotBrut(L(0), A, point(41, L(0)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS);
    writeFileSync(join(d, '..', 'registre-oeuvres.json'), REGISTRE_Z); // ce que l'écrivain aurait rejoué : K8 passe
    const W = L(0);
    const t = travailDe(d, { W, ecrivain: accepte(d, [], W) });
    await lancer(d, [enLigne(corps)], t);
    expect([t.appels, resultats(d), blocages(d)]).toEqual([['ecrire 42', 'identifiants 42'], ['41 applique', '42 applique importee'], ['BLOQUE-APRES-RESTAURATION']]);
  });

  it.each([
    ['K8-1 : absent', null, 'absent'],
    ['K8-2 : pas du JSON', 'nul', 'illisible : JSON illisible : '],
    ['K8-2 : d’une autre source', REGISTRE_Z.replace('"un"', '"deux"'), 'illisible : le registre est celui de la source « deux », pas de « un »'],
    ['K8-2 : hors schéma', REGISTRE_Z.replace('"vivant"', '"mort"'), 'illisible : ids.z.etat : '],
    ['K8-2 : un dossier (lecture refusée)', 'dossier', 'illisible : E'],
  ])('%s : le registre des données de travail, lu par le contrôle final après l’import : R6, le défaut le nomme, jamais lu comme vide', async (_nom, contenu, dit) => {
    const d = dossierAvecC();
    const A = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')] });
    const corps = lotBrut(L(0), A, point(41, L(0)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS);
    const f = join(d, '..', 'registre-oeuvres.json');
    if (contenu === 'dossier') mkdirSync(f);
    else if (contenu !== null) writeFileSync(f, contenu);
    const W = L(0);
    const t = travailDe(d, { W, ecrivain: accepte(d, [], W) });
    const { vues } = await lancer(d, [enLigne(corps)], t);
    expect([resultats(d), blocages(d)]).toEqual([['41 applique', '42 applique importee'], ['BLOQUE-APRES-RESTAURATION', 'BLOQUE-RECUPERATION', 'RECUPERATION-EN-ATTENTE']]);
    expect(vues[0]).toContain(`controle : recuperer : contrôle final des publications importées n° 42 : en défaut : identifiants : registre-oeuvres.json ${dit}`);
  });
});

describe('D226 : l’écrivain qui attend (le verrou de la chaîne tenu ailleurs ; table 2 de 07v-6b, RE2, RE5, RE8)', () => {
  const attend: ReturnType<EcrivainDeTravail['ecrire']> = { fait: false, attendre: true, texte: 'Un autre script pipeline tourne déjà' };
  it('RE2 : à l’étape 3, rien n’est posé ni signalé ; le plan reste, la commande a fini ; le recuperer suivant reprend le plan et importe', async () => {
    const d = dossierAvecC();
    const W = L(0);
    let tour = 0;
    const ecrivain: EcrivainDeTravail = { ecrire: (p) => ((tour += 1) === 1 ? attend : ecrivainSur(W).ecrire(p)), identifiants: () => ({ fait: true, texte: 'rejoués' }) };
    const ligne = enLigne(lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE));
    const t = travailDe(d, { W, ecrivain });
    const { r, vues } = await lancer(d, [ligne], t);
    expect([r.fait, resultats(d), blocages(d), vues, existsSync(join(d, 'imports', '42.json'))]).toEqual([true, ['41 applique'], [], [], true]);
    expect(r.texte).toBe('recuperer : la publication n° 42 (J3, du poste ; un lot) attend : Un autre script pipeline tourne déjà ; rien n’est posé, le recuperer suivant reprend son plan imports/42.json');
    const avant = readFileSync(join(d, 'imports', '42.json'));
    await lancer(d, [ligne], t);
    expect([t.appels, resultats(d), blocages(d), readFileSync(join(d, 'imports', '42.json')).equals(avant)]).toEqual([['ecrire 42', 'ecrire 42'], ['41 applique', '42 applique importee'], [], true]);
  });

  it('RE5, RE8 : à l’étape 5, les champs écrits : rien n’est posé, la publication n’est pas notée ; la reprise rejoue les champs et l’étape 4 sans effet, puis importe', async () => {
    const d = dossierAvecC();
    const A = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')] });
    const corps = lotBrut(L(0), A, point(41, L(0)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS);
    // Le registre que l'écrivain aurait rejoué (`travailDe` : `../registre-oeuvres.json`), pour K8 du contrôle final (D199, tranche 3).
    writeFileSync(join(d, '..', 'registre-oeuvres.json'), '{"schemaVersion":1,"source":"un","ids":{"z":{"etat":"vivant","cles":[["wikidata","Q5"]]}}}\n');
    const W = L(0);
    let tour = 0;
    const ecrivain: EcrivainDeTravail = { ecrire: (p) => ecrivainSur(W).ecrire(p), identifiants: () => ((tour += 1) === 1 ? attend : { fait: true, texte: 'rejoués' }) };
    const t = travailDe(d, { W, ecrivain });
    const ligne = enLigne(corps); // la même ligne du site aux deux passages (son envoiId)
    const { r, vues } = await lancer(d, [ligne], t);
    expect([resultats(d), blocages(d), vues, lire(d, 'evenements-publies.jsonl')]).toEqual([['41 applique'], [], [], expect.stringMatching(/"importee":true,"numero":42/)]);
    expect(r.texte).toMatch(/^recuperer : la publication n° 42 \(J4 bis, .*\) attend : Un autre script pipeline tourne déjà ; rien n’est posé/);
    const marque = lire(d, 'evenements-publies.jsonl');
    await lancer(d, [ligne], t);
    expect([t.appels, resultats(d), blocages(d), lire(d, 'evenements-publies.jsonl')]).toEqual([['ecrire 42', 'identifiants 42', 'ecrire 42', 'identifiants 42'], ['41 applique', '42 applique importee'], ['BLOQUE-APRES-RESTAURATION'], marque]);
  });

  it('RE2, T1-4 : la publication n° 42 est importée dans la commande, la n° 43 attend à l’étape 5 : le texte dit la n° 42 importée avant l’attente de la n° 43 ; rien n’est posé, le contrôle de la n° 42 attend le recuperer suivant (D198)', async () => {
    const d = dossierAvecC();
    const A = lignes({ oeuvres: [...L(1).oeuvres, oeuvreL('z')] });
    const publications = [
      enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE)),
      enLigne(lotBrut(L(1), A, point(42, L(1)), [{ rang: 0, type: 'emettre', id: 'z', cles: [['wikidata', 'Q5']] }], VENUS)),
    ];
    const W = L(0);
    const ecrivain: EcrivainDeTravail = { ecrire: (p) => ecrivainSur(W).ecrire(p), identifiants: () => attend };
    const t = travailDe(d, { W, ecrivain });
    const { r, vues } = await lancer(d, publications, t);
    expect([resultats(d), blocages(d), vues]).toEqual([['41 applique', '42 applique importee'], [], []]);
    expect(r.texte).toMatch(/^recuperer : publication n° 42 importée \(J3, un lot\) ; la publication n° 43 \(J4 bis, .*\) attend : Un autre script pipeline tourne déjà ; rien n’est posé/);
  });
});

describe('IMP-T17, R-18 (plan PR-IMPORT § 4.2) : une œuvre retirée ici, en attente d’envoi, n’est recréée ni par C4 ni par C9', () => {
  const LE = '2026-11-24T10:00:00.000Z';
  const RETRAIT = { supprimer: `{"type":"supprimer","id":"z","le":"${LE}"}`, fusionner: `{"type":"fusionner","id":"z","vers":"a","le":"${LE}"}` };
  const Z = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')] });
  const Z2 = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z', { title: 'Autre titre' })] });
  /** C9 : le poste crée `z` (L sans elle) ; C4 : le poste la change (L l'a). Venus l'a retirée sans l'envoyer : ni dans W ni dans les données. */
  const CAS = { C9: { C: L(0), A: Z }, C4: { C: Z, A: Z2 } };
  function importer(cas: keyof typeof CAS, journal: string[], marque?: number, W = L(0)) {
    const { C, A } = CAS[cas];
    const d = dossierAvecC(false, undefined, C);
    mkdirSync(join(d, '..', 'output', 'publication'), { recursive: true });
    writeFileSync(join(d, '..', 'output', 'publication', 'evenements-identifiants.jsonl'), journal.map((l) => `${l}\n`).join(''));
    if (marque !== undefined) poserMarque(d, { envoiId: `${'F'.repeat(21)}A`, numero: 41, episodes: 0, identifiants: marque });
    const t = travailDe(d, { W, ecrivain: accepte(d) });
    return { d, t, lancement: lancer(d, [enLigne(lot(C, A, point(41, C), [], POSTE))], t) };
  }
  const deZ = (d: string): string[] => plan(d, 42).verdicts.filter((v) => v.cle === 'z').map((v) => `${v.ligne} ${v.quoi}`);

  it.each([['supprimer', 'C9'], ['supprimer', 'C4'], ['fusionner', 'C9'], ['fusionner', 'C4']] as const)('%s en attente, sous %s : C10, rien recréé, l’écrivain pas appelé, la publication importée', async (type, cas) => {
    // Une fusion faite ici a écrit sa redirection dans les données de travail.
    const W = type === 'fusionner' ? lignes({ redirections: [...lignes().redirections, { de: 'z', vers: 'a' }] }) : L(0);
    const { d, t, lancement } = importer(cas, [RETRAIT[type]], undefined, W);
    const { vues } = await lancement;
    // K7 passe : le lot suivant de venus (départ S, qui a `z` ; arrivée W, sans elle) porte le retrait en attente.
    expect([deZ(d), t.appels, resultats(d), blocages(d), vues]).toEqual([['C10 rien'], [], ['41 applique', '42 applique importee'], [],
      ['import : recuperer : contrôle final passé : 1 publication importée (n° 42)']]);
  });

  describe('T1-B4 : l’œuvre a un lien et une citation créés par le poste', () => {
    const AVEC = lignes({ oeuvres: [...lignes().oeuvres, oeuvreL('z')], liens: [...lignes().liens, lienL('z', 0, 'https://exemple.fr/z')], citations: [...lignes().citations, citationL('cz', 'z', 'e1')] });
    const lancerAvecZ = (type: 'supprimer' | 'fusionner') => {
      const d = dossierAvecC();
      mkdirSync(join(d, '..', 'output', 'publication'), { recursive: true });
      writeFileSync(join(d, '..', 'output', 'publication', 'evenements-identifiants.jsonl'), `${RETRAIT[type]}\n`);
      const W = type === 'fusionner' ? lignes({ redirections: [...lignes().redirections, { de: 'z', vers: 'a' }] }) : L(0);
      const t = travailDe(d, { W, ecrivain: accepte(d, [], W) });
      return { d, t, W, lancement: lancer(d, [enLigne(lot(L(0), AVEC, point(41, L(0)), [], POSTE))], t) };
    };
    const deZ = (d: string): string[] => plan(d, 42).verdicts.filter((v) => ['z', 'cz', lienL('z', 0, 'https://exemple.fr/z').id].includes(v.cle as string)).map((v) => `${v.table} ${v.ligne} ${v.quoi}${v.creer === undefined ? '' : ` ${(v.creer as { itemId?: string }).itemId ?? ''}`}`.trim());

    it('fusionnée en attente : l’œuvre et son lien C10, la citation créée vers la gardée (le bout de la chaîne) ; l’écrivain ne reçoit que la citation ; importée', async () => {
      const { d, t, W, lancement } = lancerAvecZ('fusionner');
      const { vues } = await lancement;
      expect([deZ(d), t.appels, resultats(d), blocages(d), vues]).toEqual([
        ['oeuvres C10 rien', 'liens C10 rien', 'citations C9 creer a'], ['ecrire 42'], ['41 applique', '42 applique importee'], [],
        ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; créées depuis leur ligne publique, à compléter dans l’atelier (DV-07v-3 A) : citations cz']]);
      expect([W.oeuvres.some((o) => o.id === 'z'), W.liens.some((l) => l.oeuvreId === 'z'), W.citations.find((c) => c.id === 'cz')?.itemId]).toEqual([false, false, 'a']);
    });

    it('supprimée en attente : l’œuvre, son lien et sa citation C10, rien d’écrit pour la citation, l’écrivain pas appelé ; importée, contrôle final passé (T2-N2)', async () => {
      const { d, t, lancement } = lancerAvecZ('supprimer');
      const { vues } = await lancement;
      expect([deZ(d), t.appels, resultats(d), blocages(d), vues]).toEqual([
        ['oeuvres C10 rien', 'liens C10 rien', 'citations C10 rien'], [], ['41 applique', '42 applique importee'], [],
        ['import : recuperer : contrôle final passé : 1 publication importée (n° 42)']]);
      // B-4 : la promesse de T2-N2 ; le lot suivant de venus (départ : la n° 42 importée, arrivée W, le journal `supprimer z`) retire `cz` du site.
      const depart = lireExport(readFileSync(join(d, 'exports', '42.export.gz'))).lignes as Lignes;
      const suivant = calculerLot({ depart, arrivee: L(0), etat: { retires: new Set(), dejaPublies: new Set(), finalises: new Set() }, evenements: [{ rang: 0, type: 'supprimer', id: 'z' }], base: point(42, depart), source: 'un', retraitsMassifs: [...TABLES] });
      expect([suivant.bloquants, suivant.corps?.changements.map((c) => `${c.table} ${c.op} ${c.op === 'retirer' ? c.cle : ''}`)]).toEqual([[], ['oeuvres retirer z', 'liens retirer 8505c4e5228c63b9', 'citations retirer cz']]);
    });
  });

  it.each(['C9', 'C4'] as const)('%s : le retrait déjà envoyé (sous la marque), ou suivi d’une scission qui la fait revivre : l’œuvre se crée, comme avant', async (cas) => {
    const envoye = importer(cas, [RETRAIT.supprimer], 1);
    await envoye.lancement;
    const revit = importer(cas, [RETRAIT.fusionner, `{"type":"scinder","id":"z","depuis":"a","le":"${LE}"}`]);
    await revit.lancement;
    expect([deZ(envoye.d), envoye.t.appels, deZ(revit.d), revit.t.appels]).toEqual([[`${cas} creer`], ['ecrire 42'], [`${cas} creer`], ['ecrire 42']]);
  });
});
