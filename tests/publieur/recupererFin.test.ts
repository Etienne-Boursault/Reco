/**
 * La fin de `recuperer` et la sortie du blocage (plan PR-07v § 4.6.6, R1 à R6 ; § 4.6.5 ; D50, D53, D24 ; DV-07v-1 A,
 * DV-07v-3 A ; la table FR au journal du plan, § 24.0) : RECUP-R (chaque ligne, et le contrôle refait après une levée),
 * RECUP-6 (un champ oublié), RECUP-10 (une J4 bis : BLOQUE-APRES-RESTAURATION), RECUP-11 (l'alerte compte les
 * publications), l'alerte de D24 (un retour importé) et `imports/controle.json`. L'écrivain de test écrit le plan dans la
 * projection `W` (`ecrivainSur`, plan § 7.8) ; les dossiers et le journal du site sont écrits à la main (F6).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { lever } from '../../src/publieur/blocages.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import { terminer } from '../../src/publieur/controle.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { complet, iso, L, lot, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { episodeL, lignes } from '../catalog/lignesFixture.ts';
import { contexteDe, dossierAvecC, ecrivainSur, enLigne, envoiDeVenus, siteDuJournal, travailDe, verifierSur } from './aidesRecuperer.ts';
import type { LigneDuJournal, TravailDeTest } from './aidesRecuperer.ts';
import { portsDeTest } from './portsDeTest.ts';

const POSTE = { approbation: { methode: 'poste' } };
const VENUS = { approbation: { methode: 'ui' } };
const ATTENTE = 'RECUPERATION-EN-ATTENTE';
const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();
const controle = (d: string): string | undefined => (existsSync(join(d, 'imports', 'controle.json')) ? readFileSync(join(d, 'imports', 'controle.json'), 'utf8') : undefined);
const arbre = (d: string): string[] => (readdirSync(d, { recursive: true }) as string[]).map((n) => n.replaceAll('\\', '/')).sort();
/** Le nom et le contenu de chaque fichier du dossier, hors les deux caches qu'`assemblerEtat` réécrit (R-12, F6 : un contenu réécrit se voit). */
const CACHES = ['deja-publies.json', 'retraits-episodes.json'];
const contenus = (d: string): Record<string, string | null> => Object.fromEntries(arbre(d).filter((n) => !CACHES.includes(n)).map((n) => [n, statSync(join(d, n)).isFile() ? readFileSync(join(d, n), 'utf8') : null]));
const enAttente = (d: string): void => writeFileSync(join(d, ATTENTE), '{"le":"2026-11-19T06:00:00.000Z","motif":"V3","v":1}\n');
/** L(0) dont l'épisode `g` a d'autres champs ; une copie neuve (l'écrivain de test écrit dedans). */
const avecEpisode = (g: string, plus: Record<string, unknown>, l: Lignes = L(0)): Lignes => ({ ...l, episodes: l.episodes.map((e) => (e.guid === g ? episodeL(g, plus) : e)) });
const copie = (l: Lignes): Lignes => JSON.parse(JSON.stringify(l)) as Lignes;
/** Le lot du poste au n° 42 qui change le titre de e1. */
const titre42 = (): LigneDuJournal => enLigne(lot(L(0), avecEpisode('e1', { title: 'Du poste' }), point(41, L(0)), [], POSTE));

async function lancer(d: string, publications: LigneDuJournal[], travail: TravailDeTest | null = travailDe(d)) {
  const ctx = contexteDe(d, siteDuJournal(() => publications), travail);
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues };
}
/** Le travail dont l'écrivain écrit dans W ; `oublier` : RECUP-6. */
const ecrivant = (d: string, W: Lignes = copie(L(0)), o: { oublier?: string; Wo?: Lignes } = {}): TravailDeTest => travailDe(d, { W, ecrivain: ecrivainSur(W, o), ...(o.Wo === undefined ? {} : { Wo: o.Wo }) });

describe('R4 (FR9) : rien à importer ni à contrôler', () => {
  it('rien après C : RECUPERATION-EN-ATTENTE levé, sans alerte, et le texte le dit', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const { r, vues } = await lancer(d, []);
    expect([blocages(d), vues, controle(d), r.texte]).toEqual([[], [], undefined, 'recuperer : rien à récupérer après le n° 41 ; rien à importer ni à contrôler : RECUPERATION-EN-ATTENTE levé']);
  });

  it('une J2 confirmée seule : levé aussi ; sans RECUPERATION-EN-ATTENTE, rien à lever et le texte ne le promet pas', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const e = envoiDeVenus(d, lot(L(0), L(1), point(41, L(0))), L(1));
    const { r } = await lancer(d, [e.ligne]);
    expect([blocages(d), r.texte]).toEqual([[], 'recuperer : 1 publication de venus confirmée (n° 42) ; rien à importer ni à contrôler : RECUPERATION-EN-ATTENTE levé']);
    const autre = dossierAvecC();
    expect((await lancer(autre, [])).r.texte).toBe('recuperer : rien à récupérer après le n° 41 ; rien à importer ni à contrôler');
  });

  it('R1 (FR3b) : sous BLOQUE-RECUPERATION, rien d’importé ni de contrôlé, RECUPERATION-EN-ATTENTE reste', async () => {
    const d = dossierAvecC();
    enAttente(d);
    writeFileSync(join(d, 'BLOQUE-RECUPERATION'), '{}\n');
    const { r, vues } = await lancer(d, []);
    expect([blocages(d), vues, r.texte]).toEqual([['BLOQUE-RECUPERATION', ATTENTE], [], 'recuperer : rien à récupérer après le n° 41 ; sous BLOQUE-RECUPERATION, rien n’est importé ni contrôlé (R1) ; RECUPERATION-EN-ATTENTE, s’il est posé, reste']);
  });

  it('D197 (FR2) : sous V3, la vérification ne contrôle ni ne lève : RECUPERATION-EN-ATTENTE reste, le texte renvoie à la commande', async () => {
    const d = dossierAvecC();
    const { r, vues } = await verifierSur(d, [], [42, L(1)]);
    expect([blocages(d), r.texte]).toEqual([[ATTENTE], expect.stringContaining('rien à importer ; RECUPERATION-EN-ATTENTE reste : la commande recuperer le lève si le contrôle final passe')]);
    // R-5 (PR07v-D203) : l'alerte de V3 dit ce que fait recuperer, et que lever à la main tient les imports pour contrôlés sans les contrôler.
    expect(vues[0]).toBe('recuperation : vérification (V3) : le site est au n° 42, au-delà de la publication confirmée n° 41 : RECUPERATION-EN-ATTENTE posé ; lancer recuperer, qui le lève quand le contrôle final passe ; le lever à la main tient les imports pour contrôlés sans les contrôler (D53)');
  });
});

describe('R5 (FR13, FR14) : le contrôle passe', () => {
  it('RECUP-13 : un lot du poste importé, le travail en attente sur venus (un épisode finalisé non publié, un autre champ corrigé) ne bloque pas : jusqua, la levée, l’alerte', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const W = copie(avecEpisode('e1', { date: '2022-01-01T00:00:00.000Z' }));
    W.episodes.push(episodeL('e9'));
    const { r, vues } = await lancer(d, [titre42()], ecrivant(d, W));
    expect([blocages(d), controle(d), vues]).toEqual([[], '{"jusqua":42,"v":1}\n', ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé']]);
    expect(r.texte).toBe('recuperer : publication n° 42 importée (J3, un lot) ; contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé');
  });

  it('RECUP-11 (F8) : deux publications qui touchent cinq entités disent « 2 » ; l’alerte nomme les entités créées, à compléter dans l’atelier (DV-07v-3 A)', async () => {
    const d = dossierAvecC();
    const A43 = avecEpisode('e2', { title: 'b' }, avecEpisode('e1', { title: 'a' }, L(1)));
    const publications = [enLigne(lot(L(0), L(1), point(41, L(0)), [], POSTE)), enLigne(lot(L(1), A43, point(42, L(1)), [], POSTE))];
    const { vues } = await lancer(d, publications, ecrivant(d));
    expect(vues).toEqual(['import : recuperer : contrôle final passé : 2 publications importées (n° 42, 43) ; créées depuis leur ligne publique, à compléter dans l’atelier (DV-07v-3 A) : episodes e5, citations c5']);
    expect([blocages(d), controle(d)]).toEqual([[], '{"jusqua":43,"v":1}\n']);
  });

  it('RECUP-10 : une publication de venus inconnue d’elle (J4 bis), importée : BLOQUE-APRES-RESTAURATION, posé avant l’alerte qui le dit ; ses lignes sorties sans effet nommées', async () => {
    const d = dossierAvecC();
    const A = lignes({ episodes: avecEpisode('e1', { title: 'Déjà' }).episodes, liens: [lignes().liens[0]] });
    const ctx = contexteDe(d, siteDuJournal(() => [enLigne(lot(L(0), A, point(41, L(0)), [], VENUS))]), travailDe(d, { W: copie(A) }));
    const vus: string[][] = [];
    ctx.ports.alertes = { signaler: (cause, texte) => (vus.push(blocages(d)), ctx.ports.vues.push(`${cause} : ${texte}`), true) };
    await recuperer(ctx);
    const lien = lignes().liens[1].id as string;
    expect([blocages(d), vus]).toEqual([['BLOQUE-APRES-RESTAURATION'], [['BLOQUE-APRES-RESTAURATION']]]);
    expect(ctx.ports.vues).toEqual([`import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; sorties sans effet (C5b), gardées dans les données de travail : liens ${lien} ; BLOQUE-APRES-RESTAURATION posé : la publication de venus n° 42 lui était inconnue (venus restaurée en retard) : vérifier la restauration, puis le lever`]);
    expect(readFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), 'utf8')).toMatch(/"motif":"la publication de venus n° 42 lui était inconnue/);
  });

  it('RECUP-10 : BLOQUE-APRES-RESTAURATION déjà posé (une restauration) : gardé tel quel, l’alerte dit « toujours posé »', async () => {
    const d = dossierAvecC();
    writeFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), '{"le":"2026-11-19T06:00:00.000Z","motif":"restauration","v":1}\n');
    const A = avecEpisode('e1', { title: 'Déjà' });
    const { vues } = await lancer(d, [enLigne(lot(L(0), A, point(41, L(0)), [], VENUS))], travailDe(d, { W: copie(A) }));
    expect(vues).toEqual(['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; BLOQUE-APRES-RESTAURATION toujours posé : la publication de venus n° 42 lui était inconnue (venus restaurée en retard) : vérifier la restauration, puis le lever']);
    expect(readFileSync(join(d, 'BLOQUE-APRES-RESTAURATION'), 'utf8')).toMatch(/"motif":"restauration"/);
  });

  it('D24, RECUP-5 : un retour du poste importé : le contrôle passe (e5 reste retiré), l’alerte dit que les données de travail gardent ce qu’il retire', async () => {
    const d = dossierAvecC();
    writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{"e5":{"etat":"retire","le":"${iso(T0)}","motif":"doublon"}},"jusqua":0,"source":"un","v":1}\n`);
    const { vues } = await lancer(d, [enLigne(complet(L(1), 'retour', point(41, L(0)), 42, POSTE))]);
    expect([blocages(d), vues]).toEqual([[], ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; le retour n° 42 : les données de travail gardent ce qu’il retire (D24)']]);
  });
});

describe('R6 (FR12) et la sortie du blocage (RECUP-R, D53, V2-12)', () => {
  it('RECUP-6 : l’écrivain oublie un champ : BLOQUE-RECUPERATION, posé avant l’alerte qui nomme l’entité et le champ ; jusqua et RECUPERATION-EN-ATTENTE restent', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const { r, vues } = await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    const texte = `contrôle final des publications importées n° 42 : en défaut : episodes e1 : title : ${POSES_DEJA} ; ${SORTIES}`;
    expect([blocages(d), controle(d), vues, r.texte]).toEqual([['BLOQUE-RECUPERATION', ATTENTE], undefined, [`controle : recuperer : ${texte}`], `recuperer : publication n° 42 importée (J3, un lot) ; ${texte}`]);
    expect(lirePublications(d).map((l) => l.numero)).toEqual([41, 42]);
    expect(readFileSync(join(d, ATTENTE), 'utf8')).toContain('"motif":"V3"'); // T2-1 : posé par V3, R6 le garde tel quel (le lever avant le contrôle le ferait reposer avec le motif de R6)
  });

  it('V2-12 : BLOQUE-RECUPERATION levé, le champ corrigé sur venus : le recuperer suivant refait le contrôle sur l’import de la commande précédente, et l’alerte le compte', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const W = copie(L(0));
    await lancer(d, [titre42()], ecrivant(d, W, { oublier: 'title' }));
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    W.episodes[0] = episodeL('e1', { title: 'Du poste' });
    const { r, vues } = await lancer(d, [titre42()], travailDe(d, { W }));
    expect([blocages(d), controle(d), vues]).toEqual([[], '{"jusqua":42,"v":1}\n', ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé']]);
    expect(r.texte).toBe('recuperer : rien à récupérer après le n° 42 ; contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé');
  });

  it('D53 : après R6, lever RECUPERATION-EN-ATTENTE tient l’import pour contrôlé ; BLOQUE-RECUPERATION levé, le suivant ne contrôle plus rien (R4)', async () => {
    const d = dossierAvecC();
    enAttente(d);
    await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    const p = portsDeTest();
    expect(lever(d, ATTENTE, p.alertes)).toEqual({ fait: true, texte: `${ATTENTE} levé` });
    expect([p.vues, controle(d)]).toEqual([[`leve : ${ATTENTE} levé par toi : imports jusqu’au n° 42 tenus pour contrôlés par toi`], '{"jusqua":42,"v":1}\n']);
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    const { r, vues } = await lancer(d, [titre42()], travailDe(d));
    expect([vues, r.texte]).toEqual([[], 'recuperer : rien à récupérer après le n° 42 ; rien à importer ni à contrôler']);
  });

  it('FR10 (F4) : des imports non contrôlés, sans les données de travail : arrêt qui le dit, rien d’écrit', async () => {
    const d = dossierAvecC();
    await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    const avant = contenus(d);
    await expect(lancer(d, [titre42()], null)).rejects.toThrow('recuperer : rien à récupérer après le n° 42 ; le contrôle final des publications importées n° 42 demande les données de travail, que la commande n’a pas reçues');
    expect(contenus(d)).toEqual(avant);
  });

  it('FR11 (F4, F17) : le plan d’un import non contrôlé absent : arrêt nommé, rien d’écrit', async () => {
    const d = dossierAvecC();
    enAttente(d);
    await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    rmSync(join(d, 'imports', '42.json'));
    const avant = contenus(d);
    await expect(lancer(d, [titre42()])).rejects.toThrow(ErreurDossier);
    // R-7 (F8) : l'arrêt garde ce que la commande a déjà dit.
    await expect(lancer(d, [titre42()])).rejects.toThrow(/^recuperer : rien à récupérer après le n° 42 ; imports\/42\.json : absent, alors que la publication n° 42 est notée importée : le contrôle final ne peut pas la juger ; rien n’est écrit$/);
    expect(contenus(d)).toEqual(avant);
  });

  it('FR11 (F4) : une panne pendant le contrôle (la vue lève une autre erreur qu’un arrêt nommé) remonte telle quelle, rien d’écrit', async () => {
    const d = dossierAvecC();
    await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    const avant = contenus(d);
    const panne = { ...travailDe(d), vue: () => { throw new Error('panne du disque'); } };
    await expect(lancer(d, [titre42()], panne)).rejects.toThrow(/^panne du disque$/);
    expect(contenus(d)).toEqual(avant);
  });

  it('K2 par la commande (V2-01) : e1, retiré sur venus, dont le poste change le titre : jugé sur W° (retires vidé) ; le titre oublié y est vu', async () => {
    const vu: string[][] = [];
    for (const oublier of [undefined, 'title']) {
      const d = dossierAvecC();
      writeFileSync(join(d, 'retraits-episodes.json'), `{"episodes":{"e1":{"etat":"retire","le":"${iso(T0)}","motif":"doublon"}},"jusqua":0,"source":"un","v":1}\n`);
      const Wo = copie(L(0));
      const W = lignes({ episodes: L(0).episodes.filter((e) => e.guid !== 'e1'), citations: L(0).citations.filter((c) => c.episodeGuid !== 'e1') });
      const t = travailDe(d, { W, Wo, presentes: ['episodes e1', 'citations c1'], ecrivain: ecrivainSur(Wo, oublier === undefined ? {} : { oublier }) });
      vu.push((await lancer(d, [titre42()], t)).vues);
    }
    expect(vu).toEqual([
      ['import : recuperer : contrôle final passé : 1 publication importée (n° 42)'],
      [`controle : recuperer : contrôle final des publications importées n° 42 : en défaut : episodes e1 (W°) : title : ${POSES} ; ${SORTIES}`],
    ]);
  });
});

/** Ce que dit R6 après les défauts (PR07v-D201, R-3, R-8) : les deux blocages, et les deux sorties. */
const POSES = 'BLOQUE-RECUPERATION posé, RECUPERATION-EN-ATTENTE posé';
const POSES_DEJA = 'BLOQUE-RECUPERATION posé, RECUPERATION-EN-ATTENTE déjà posé';
const SORTIES = 'corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer (le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart) ; ou accepter l’écart : lever RECUPERATION-EN-ATTENTE tient les imports pour contrôlés sans les contrôler (D53)';

describe('R6 (D201, D202) : les deux blocages, la J4 bis, l’alerte qui ne s’écrit pas', () => {
  it('R-1 (F10) : une J4 bis dont le contrôle échoue : BLOQUE-APRES-RESTAURATION posé aussi, avant l’alerte ; l’écart accepté (lever RECUPERATION-EN-ATTENTE, puis BLOQUE-RECUPERATION), il reste posé', async () => {
    const d = dossierAvecC();
    const A = avecEpisode('e1', { title: 'Déjà' });
    const ctx = contexteDe(d, siteDuJournal(() => [enLigne(lot(L(0), A, point(41, L(0)), [], VENUS))]), ecrivant(d, copie(L(0)), { oublier: 'title' }));
    const vus: string[][] = [];
    ctx.ports.alertes = { signaler: (cause, texte) => (vus.push(blocages(d)), ctx.ports.vues.push(`${cause} : ${texte}`), true) };
    await recuperer(ctx);
    const motif = 'la publication de venus n° 42 lui était inconnue (venus restaurée en retard) : vérifier la restauration, puis le lever';
    expect([blocages(d), vus, controle(d)]).toEqual([['BLOQUE-APRES-RESTAURATION', 'BLOQUE-RECUPERATION', ATTENTE], [['BLOQUE-APRES-RESTAURATION', 'BLOQUE-RECUPERATION', ATTENTE]], undefined]);
    expect(ctx.ports.vues).toEqual([`controle : recuperer : contrôle final des publications importées n° 42 : en défaut : episodes e1 : title : ${POSES} ; BLOQUE-APRES-RESTAURATION posé : ${motif} ; ${SORTIES}`]);
    const p = portsDeTest();
    expect(lever(d, ATTENTE, p.alertes).fait).toBe(true);
    expect(lever(d, 'BLOQUE-RECUPERATION', p.alertes).fait).toBe(true);
    const { r } = await lancer(d, [enLigne(lot(L(0), A, point(41, L(0)), [], VENUS))], travailDe(d));
    expect([blocages(d), r.texte]).toEqual([['BLOQUE-APRES-RESTAURATION'], 'recuperer : rien à récupérer après le n° 42 ; rien à importer ni à contrôler']);
  });

  it('R-3 (F10) : R6 sans RECUPERATION-EN-ATTENTE posé (la commande lancée à la main) : il est posé, et le dire est la sortie « accepter l’écart » ; levé, le suivant ne contrôle plus', async () => {
    const d = dossierAvecC();
    const { r } = await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    expect(blocages(d)).toEqual(['BLOQUE-RECUPERATION', ATTENTE]);
    expect(r.texte).toContain(`${POSES} ; ${SORTIES}`);
    const p = portsDeTest();
    expect(lever(d, ATTENTE, p.alertes)).toEqual({ fait: true, texte: `${ATTENTE} levé` });
    expect(controle(d)).toBe('{"jusqua":42,"v":1}\n');
    rmSync(join(d, 'BLOQUE-RECUPERATION'));
    expect((await lancer(d, [titre42()], travailDe(d))).r.texte).toBe('recuperer : rien à récupérer après le n° 42 ; rien à importer ni à contrôler');
  });

  it('T2-6 (F8) : RECUPERATION-EN-ATTENTE est un dossier en R6 : le texte dit qu’il n’est pas un fichier, et ne propose plus de le lever pour accepter l’écart', async () => {
    const d = dossierAvecC();
    mkdirSync(join(d, ATTENTE));
    const { r } = await lancer(d, [titre42()], ecrivant(d, copie(L(0)), { oublier: 'title' }));
    expect(r.texte).toMatch(/ : BLOQUE-RECUPERATION posé, RECUPERATION-EN-ATTENTE est là, mais n’est pas un fichier : le retirer à la main ; corriger, lever BLOQUE-RECUPERATION, puis relancer recuperer \(le contrôle se refait ; un champ corrigé depuis l’import compte comme un écart\)$/);
  });

  it('T2-4 (F4, F8) : la pose des blocages échoue en R6 (horloge qui rend une date impossible) : l’arrêt garde ce que la commande a dit et les défauts, et le remède ; aucune alerte', async () => {
    const d = dossierAvecC();
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d, copie(L(0)), { oublier: 'title' }));
    let appels = 0;
    ctx.horloge = () => (++appels > 1 ? Number.NaN : T0); // le registre des imports lit l’horloge une fois ; la pose de R6, ensuite
    await expect(recuperer(ctx)).rejects.toThrow(new Error('recuperer : publication n° 42 importée (J3, un lot) ; contrôle final des publications importées n° 42 : en défaut : episodes e1 : title ; la pose des blocages échoue (Invalid time value) : certains peuvent manquer ; réparer le dossier, puis relancer recuperer, qui refera le contrôle'));
    expect([blocages(d), ctx.ports.vues]).toEqual([[], []]);
  });

  it('R-2, R-13 (F8) : l’alerte de R6 qui ne s’écrit pas : les blocages restent posés (leur fichier porte le motif), le texte dit qu’elle manque', async () => {
    const d = dossierAvecC();
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d, copie(L(0)), { oublier: 'title' }));
    ctx.ports.alertes = { signaler: () => false };
    const r = await recuperer(ctx);
    expect(blocages(d)).toEqual(['BLOQUE-RECUPERATION', ATTENTE]);
    expect(r.texte).toMatch(/ ; l’alerte « controle » ne s’écrit pas \(voir le journal d’erreurs\) ; les blocages restent posés$/);
    expect(readFileSync(join(d, 'BLOQUE-RECUPERATION'), 'utf8')).toContain('episodes e1 : title');
  });
});

describe('R5 (D202, D203, D205) : l’alerte qui ne s’écrit pas, les arrêts nommés, ce que l’alerte nomme', () => {
  it('R-2, R-13 (F8) : l’alerte de R5 qui ne s’écrit pas : ni jusqua ni la levée, le texte dit de réparer alertes.jsonl ; réparée, le recuperer suivant refait le contrôle et redit l’alerte', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const W = copie(L(0));
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d, W));
    ctx.ports.alertes = { signaler: () => false };
    const r = await recuperer(ctx);
    expect([blocages(d), controle(d)]).toEqual([[ATTENTE], undefined]);
    expect(r.texte).toBe('recuperer : publication n° 42 importée (J3, un lot) ; contrôle final passé : 1 publication importée (n° 42) ; l’alerte « import » ne s’écrit pas (voir le journal d’erreurs) : jusqua n’avance pas et RECUPERATION-EN-ATTENTE reste posé ; réparer alertes.jsonl, puis relancer recuperer, qui refera le contrôle');
    const { vues } = await lancer(d, [titre42()], travailDe(d, { W }));
    expect([blocages(d), controle(d), vues]).toEqual([[], '{"jusqua":42,"v":1}\n', ['import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé']]);
  });

  it('R-2 (F8) : l’alerte de R5 qui ne s’écrit pas, sans RECUPERATION-EN-ATTENTE posé : le texte ne parle pas d’un blocage qui n’existe pas', async () => {
    const d = dossierAvecC();
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d));
    ctx.ports.alertes = { signaler: () => false };
    const r = await recuperer(ctx);
    expect([blocages(d), controle(d)]).toEqual([[], undefined]);
    expect(r.texte).toMatch(/ \(voir le journal d’erreurs\) : jusqua n’avance pas ; réparer alertes\.jsonl, puis relancer recuperer, qui refera le contrôle$/);
  });

  it('R-4 (F4, F8) : imports/controle.json illisible : l’arrêt garde ce que la commande a dit et le remède (le retirer fait tout recontrôler) ; rien n’est écrit par la fin', async () => {
    const d = dossierAvecC();
    mkdirSync(join(d, 'imports'));
    writeFileSync(join(d, 'imports', 'controle.json'), 'pas du json');
    enAttente(d);
    await expect(lancer(d, [titre42()], ecrivant(d))).rejects.toThrow(/^recuperer : publication n° 42 importée \(J3, un lot\) ; imports\/controle\.json : illisible ou hors de son schéma ; le retirer fait tout recontrôler, et un champ corrigé depuis son import compte alors comme un écart ; l’accepter, une fois le fichier retiré : lever RECUPERATION-EN-ATTENTE$/);
    expect([blocages(d), controle(d)]).toEqual([[ATTENTE], 'pas du json']);
  });

  /** Rompt le dossier à la première alerte « import » (celle de R5, écrite avant `jusqua` et la levée) : `casser` s'exécute une fois (T2-4, F8 : l'effet annoncé n'a pas lieu). */
  const casserApresAlerte = (ctx: ReturnType<typeof contexteDe>, casser: () => void): void => {
    const signaler = ctx.ports.alertes.signaler;
    let fait = false;
    ctx.ports.alertes = { signaler: (cause, texte) => { const ok = signaler(cause, texte); if (cause === 'import' && !fait) (fait = true, casser()); return ok; } };
  };

  it('T2-4 (F4, F8) : l’écriture de imports/controle.json échoue en R5, après l’alerte : l’arrêt garde ce que la commande a dit et le remède, l’alerte est corrigée, ni jusqua ni la levée', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d));
    casserApresAlerte(ctx, () => (rmSync(join(d, 'imports'), { recursive: true }), writeFileSync(join(d, 'imports'), 'un fichier à la place du dossier')));
    const debut = 'recuperer : publication n° 42 importée (J3, un lot) ; contrôle final passé : 1 publication importée (n° 42)';
    await expect(recuperer(ctx)).rejects.toThrow(new Error(`${debut} ; l’écriture de imports/controle.json échoue (EEXIST) : jusqua n’avance pas et rien n’est levé ; réparer imports, puis relancer recuperer, qui refera le contrôle`));
    expect(blocages(d)).toEqual([ATTENTE]);
    expect(ctx.ports.vues).toEqual([`import : recuperer : contrôle final passé : 1 publication importée (n° 42) ; RECUPERATION-EN-ATTENTE levé`, 'import : recuperer : l’écriture de imports/controle.json échoue (EEXIST) : jusqua n’avance pas et rien n’est levé']);
  });

  it('T2-4 (F4, F8) : l’effacement de RECUPERATION-EN-ATTENTE échoue en R5, après jusqua : l’arrêt le dit, l’alerte est corrigée, le blocage reste', async () => {
    const d = dossierAvecC();
    enAttente(d);
    const ctx = contexteDe(d, siteDuJournal(() => [titre42()]), ecrivant(d));
    casserApresAlerte(ctx, () => (rmSync(join(d, ATTENTE)), mkdirSync(join(d, ATTENTE))));
    await expect(recuperer(ctx)).rejects.toThrow(/^recuperer : publication n° 42 importée \(J3, un lot\) ; contrôle final passé : 1 publication importée \(n° 42\) ; son effacement échoue \(ERR_FS_EISDIR\) : jusqua est avancé, RECUPERATION-EN-ATTENTE reste posé ; le retirer à la main$/);
    expect([blocages(d), controle(d), ctx.ports.vues[1]]).toEqual([[ATTENTE], '{"jusqua":42,"v":1}\n', 'import : recuperer : son effacement échoue (ERR_FS_EISDIR) : jusqua est avancé, RECUPERATION-EN-ATTENTE reste posé']);
  });

  it('R-7 (D204, F2, F4) : RECUPERATION-EN-ATTENTE est un dossier : R4 et R5 s’arrêtent en le disant, avant toute alerte, tout jusqua et toute levée', async () => {
    const d = dossierAvecC();
    mkdirSync(join(d, ATTENTE));
    await expect(lancer(d, [], travailDe(d))).rejects.toThrow(/^recuperer : rien à récupérer après le n° 41 ; RECUPERATION-EN-ATTENTE n’est pas un fichier : le retirer à la main$/);
    const e = dossierAvecC();
    mkdirSync(join(e, ATTENTE));
    const ctx = contexteDe(e, siteDuJournal(() => [titre42()]), ecrivant(e));
    await expect(recuperer(ctx)).rejects.toThrow(/RECUPERATION-EN-ATTENTE n’est pas un fichier : le retirer à la main$/);
    expect([ctx.ports.vues, controle(e), blocages(e)]).toEqual([[], undefined, [ATTENTE]]);
  });

  /** Deux imports notés (n° 42, 43), leurs plans écrits à la main, C au n° 43 = L(1) (S) ; avec W = L(1), le contrôle passe. */
  function importes(d: string, v42: unknown[], v43: unknown[], classe = 'J3'): void {
    mkdirSync(join(d, 'imports'), { recursive: true });
    for (const [n, verdicts] of [[42, v42], [43, v43]] as const) {
      writeFileSync(join(d, 'imports', `${n}.json`), JSON.stringify({ v: 1, numero: n, envoiId: nouvelId('E'), lotSha256: '0'.repeat(64), type: 'lot', motif: 'publication', classe: n === 42 ? classe : 'J3', genre: 'conflit', verdicts, evenements: [], basculent: [] }));
      ajouterPublication(d, { numero: n, type: 'lot', motif: 'publication', base: point(n - 1, n === 42 ? L(0) : L(1)), apres: point(n, L(1)), envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(T0), importee: true });
    }
    for (const n of [42, 43]) writeFileSync(join(d, 'exports', `${n}.export.gz`), ecrireExport(L(1)).compresse); // `dejaPublies` relit chaque export
  }
  const creerE = (cle: string) => ({ table: 'episodes', cle, ligne: 'C9', quoi: 'creer', creer: episodeL(cle), marquer: true });
  const sortie = (table: string, cle: string) => ({ table, cle, ligne: 'C5b', quoi: 'sans-effet', horsCorriger: true });

  it('R-10 (F8) : l’alerte nomme chaque entité une fois : une créée deux fois, une créée que S n’a plus, une sortie déjà nommée créée, une sortie vue deux fois', () => {
    const d = dossierAvecC();
    importes(d, [creerE('e5'), sortie('citations', 'c1')], [creerE('e5'), creerE('e8'), sortie('episodes', 'e5'), sortie('citations', 'c1')]);
    const ctx = contexteDe(d, siteDuJournal(() => []), travailDe(d, { W: copie(L(1)) }));
    expect(terminer(ctx, '').texte).toBe('contrôle final passé : 2 publications importées (n° 42, 43) ; créées depuis leur ligne publique, à compléter dans l’atelier (DV-07v-3 A) : episodes e5 ; sorties sans effet (C5b), gardées dans les données de travail : citations c1');
  });

  it('R-13 (F8) : BLOQUE-APRES-RESTAURATION est un dossier (un blocage déjà là, quel qu’il soit) : l’alerte dit « toujours posé », rien n’y est écrit', () => {
    const d = dossierAvecC();
    importes(d, [creerE('e5')], [], 'J4 bis');
    mkdirSync(join(d, 'BLOQUE-APRES-RESTAURATION'));
    const ctx = contexteDe(d, siteDuJournal(() => []), travailDe(d, { W: copie(L(1)) }));
    expect(terminer(ctx, '').texte).toContain('BLOQUE-APRES-RESTAURATION toujours posé : la publication de venus n° 42 lui était inconnue');
    expect(statSync(join(d, 'BLOQUE-APRES-RESTAURATION')).isDirectory()).toBe(true);
  });
});
