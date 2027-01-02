/**
 * VERIF-3 (plan PR-07v § 4.4.4, § 7.6 et § 20.0 ; PR07v-D20, D22, D142, PR07-D105 ; `03` § 3.4, § 4.4) :
 * les alertes sans action de la vérification, chacune dite une fois à son apparition et une fois à sa
 * disparition (`conditions.json`), et redite si son alerte ne s'est pas écrite (F4, F8). Les réponses
 * d'`etat` sont écrites ici à la main (F6), sans base de test.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { annoncer, conditionsDe, lireConditions } from '../../src/publieur/alertes.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import type { EtatLu } from '../../src/publieur/reponses.ts';
import { portsDeTest } from './portsDeTest.ts';

const h = (c: string): string => c.repeat(64);
const LIM = 8_388_608;
function etat(plus: Partial<EtatLu> = {}, paquetMax: number | null = 2 * LIM): EtatLu {
  return SCHEMA_ETAT.parse({
    v: 1, source: 'un', modele: 1, catalogueFerme: false, publicationsPermises: true, aDepasser: 41, baseEnRetard: false,
    base: { statut: 'lue', numero: 41, empreinteEnregistree: h('a'), empreinteRecalculee: h('a'), modele: 1, publieLe: 'x', paquetMax },
    colonnesEnDesaccord: { nombre: 0, exemples: [] }, instantane: null, copie: { classe: 'lue', numero: 41, empreinte: h('a') },
    temoin: { classe: 'absent' }, service: { etat: 'ok', causes: [] },
    limites: { compresse: LIM, decompresse: 4 * LIM, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false, ...plus,
  });
}
const C = { numero: 41, tailles: { compresse: 100, decompresse: 400 } };

let d: string;
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'conditions-'));
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('VERIF-3 : les alertes sans action', () => {
  it('VERIF-3 : un site sans écart n’a aucune condition ; chaque écart du § 4.4.4 a la sienne, avec sa cause et son texte', () => {
    expect(conditionsDe(etat(), C)).toEqual({});
    const tout = etat({
      colonnesEnDesaccord: { nombre: 2, exemples: [{ table: 'oeuvres', cle: 'k', colonne: 'titre' }, { table: 'episodes', cle: 'k', colonne: 'date' }] },
      copie: { classe: 'illisible' }, service: { etat: 'degrade', causes: [{ cause: 'copie', motif: 'écriture refusée' }] },
      limites: { compresse: LIM, decompresse: 4 * LIM, mesure: { compresse: 40, decompresse: 400 }, mesureMalFormee: true }, buildIdVide: true,
    }, 2 * LIM - 1);
    expect(conditionsDe(tout, C)).toEqual({
      colonnes: { cause: 'colonnes', texte: '2 colonne(s) de lecture modifiée(s) à la main dans la base (oeuvres.titre, episodes.date) : aucune remise (03 § 4.4) ; le prochain renvoi complet les réécrit' },
      copie: { cause: 'copie', texte: 'la copie locale du site est illisible : la publication suivante la réécrit' },
      'service:copie': { cause: 'service', texte: 'le service du site signale « copie » : écriture refusée' },
      paquet: { cause: 'paquet', texte: `le max_allowed_packet de la base du site (${2 * LIM - 1} octets) est sous deux fois la limite compressée (${2 * LIM}) : le régler chez l’hébergeur (PR07-D105)` },
      mesure: { cause: 'mesure', texte: 'l’export de la publication n° 41 dépasse deux fois la mesure du site : refaire la mesure (03 § 3.4)' },
      'mesure-mal-formee': { cause: 'mesure', texte: 'la mesure du site (RECO_PUBLICATION_MESURE) est mal formée : le site applique les plafonds seuls ; la corriger dans le Manager' },
      'build-id-vide': { cause: 'build', texte: 'le buildId du site est vide : à corriger au prochain déploiement' },
    });
  });

  it('VERIF-3 : paquetMax à 2 × limite − 1 : alerte ; à 2 × limite : non ; la copie en retard sur la base ; l’export de C illisible ; sans C, ni mesure ni export', () => {
    expect(Object.keys(conditionsDe(etat({}, 2 * LIM - 1), C))).toEqual(['paquet']);
    expect(conditionsDe(etat({}, 2 * LIM), C)).toEqual({});
    expect(conditionsDe(etat({ copie: { classe: 'lue', numero: 40, empreinte: h('b') } }), C).copie).toEqual({ cause: 'copie', texte: 'la copie locale du site est au n° 40, sous sa base (n° 41) : la publication suivante la réécrit' });
    expect(conditionsDe(etat(), { numero: 41 })).toEqual({ export: { cause: 'export', texte: 'exports/41.export.gz absent, illisible ou d’une autre empreinte : la remise de la publication n° 41 ne pourrait pas partir' } });
    expect(conditionsDe(etat({ limites: { compresse: LIM, decompresse: 4 * LIM, mesure: { compresse: 1, decompresse: 1 }, mesureMalFormee: false } }))).toEqual({});
  });

  it('VERIF-3 (D20) : une condition dite à son apparition, pas à la vérification suivante, et dite « terminé » à sa disparition ; un texte changé se redit ; conditions.json garde celles qui sont dites', () => {
    const p = portsDeTest();
    const une = conditionsDe(etat({}, 2 * LIM - 1), C);
    annoncer(d, p.alertes, lireConditions(d), une);
    annoncer(d, p.alertes, lireConditions(d), une);
    expect(p.vues).toEqual([`paquet : ${une.paquet.texte}`]);
    expect(JSON.parse(readFileSync(join(d, 'conditions.json'), 'utf8'))).toEqual({ v: 1, conditions: une });
    const autre = conditionsDe(etat({}, LIM), C);
    annoncer(d, p.alertes, lireConditions(d), autre);
    annoncer(d, p.alertes, lireConditions(d), {});
    annoncer(d, p.alertes, lireConditions(d), {});
    expect(p.vues.slice(1)).toEqual([`paquet : ${autre.paquet.texte}`, `paquet : terminé : ${autre.paquet.texte}`]);
    expect(lireConditions(d)).toEqual({});
  });

  it('VERIF-3 (F4, F8) : une alerte qui ne s’écrit pas n’est pas notée dite : l’apparition se redit ; la disparition aussi, la condition gardée', () => {
    const vues: string[] = [];
    let ecrit = false;
    const port = { signaler: (cause: string, texte: string) => (vues.push(`${cause} : ${texte}`), ecrit) };
    const une = conditionsDe(etat({ buildIdVide: true }), C);
    annoncer(d, port, lireConditions(d), une);
    expect(lireConditions(d)).toEqual({});
    ecrit = true;
    annoncer(d, port, lireConditions(d), une);
    expect([vues.length, lireConditions(d)]).toEqual([2, une]);
    ecrit = false;
    annoncer(d, port, lireConditions(d), {});
    expect([vues.length, lireConditions(d)]).toEqual([3, une]);
  });

  it('F17-R4 : conditions.json hors schéma : lireConditions arrête en le nommant (F4) ; absent : aucune', () => {
    expect(lireConditions(d)).toEqual({});
    writeFileSync(join(d, 'conditions.json'), '{"v":2}\n');
    expect(() => lireConditions(d)).toThrow(/^conditions\.json : illisible ou hors de son schéma$/);
  });

  it('VERIF-3 (R-3, PR07v-D150) : la base en erreur : les colonnes, la copie sous la base et paquetMax ne se jugent pas : dites, elles restent dites, sans alerte ni « terminé » ; la base relue sans défaut : « terminé »', () => {
    const p = portsDeTest();
    const dites = conditionsDe(etat({ colonnesEnDesaccord: { nombre: 1, exemples: [{ table: 'oeuvres', cle: 'k', colonne: 'titre' }] }, copie: { classe: 'lue', numero: 40, empreinte: h('b') } }, 2 * LIM - 1), C);
    annoncer(d, p.alertes, lireConditions(d), dites);
    expect(Object.keys(dites).sort()).toEqual(['colonnes', 'copie', 'paquet']);
    const fichier = readFileSync(join(d, 'conditions.json'));
    const enErreur = etat({ base: { statut: 'erreur', motif: 'injoignable' }, colonnesEnDesaccord: null, copie: { classe: 'lue', numero: 40, empreinte: h('b') } });
    expect(conditionsDe(enErreur, C)).toEqual({});
    annoncer(d, p.alertes, lireConditions(d), conditionsDe(enErreur, C, lireConditions(d)));
    expect([p.vues.length, readFileSync(join(d, 'conditions.json')).equals(fichier)]).toEqual([3, true]);
    annoncer(d, p.alertes, lireConditions(d), conditionsDe(etat(), C, lireConditions(d)));
    expect(p.vues.slice(3).sort()).toEqual([`colonnes : terminé : ${dites.colonnes.texte}`, `copie : terminé : ${dites.copie.texte}`, `paquet : terminé : ${dites.paquet.texte}`]);
    // La copie illisible se juge sans la base : sous une base en erreur, elle se dit.
    expect(conditionsDe({ ...enErreur, copie: { classe: 'illisible' } }, C, dites)).toEqual({ copie: { cause: 'copie', texte: 'la copie locale du site est illisible : la publication suivante la réécrit' }, colonnes: dites.colonnes, paquet: dites.paquet });
  });

  it('VERIF-3 : la base en erreur : ni la copie sous la base, ni paquetMax ne se jugent ; un texte changé dont l’alerte ne s’écrit pas garde l’ancien, et se redit', () => {
    expect(conditionsDe(etat({ base: { statut: 'erreur', motif: 'injoignable' } }), C)).toEqual({});
    const vues: string[] = [];
    let ecrit = true;
    const port = { signaler: (cause: string, texte: string) => (vues.push(texte), ecrit) };
    const un = conditionsDe(etat({}, 2 * LIM - 1), C);
    annoncer(d, port, lireConditions(d), un);
    ecrit = false;
    const deux = conditionsDe(etat({}, 2 * LIM - 2), C);
    annoncer(d, port, lireConditions(d), deux);
    expect(lireConditions(d)).toEqual(un);
    ecrit = true;
    annoncer(d, port, lireConditions(d), deux);
    expect([vues.length, lireConditions(d)]).toEqual([3, deux]);
  });
});

/**
 * MENAGE-D1 (P-1, 25/11/2026 ; plan PR-MENAGE-IMPORT § 3.3, une ligne par cas) : la condition `magasin` n'est redite que si
 * le nombre de vignettes manquantes dépasse le plus haut déjà dit, ou si la sorte change (manque, illisible) ; une sorte
 * illisible n'écrit jamais `nombre`. Chaque passage relit `conditions.json` par `lireConditions`, comme la vérification.
 */
describe('MENAGE-D1 : la condition magasin, la règle du plus haut nombre et de la sorte', () => {
  const SUITE = 'la publication servie par le site ou un envoi en cours en a besoin, et rien ne part sans elles (une remise attend sans fin, même celle d’une publication préparée avant PR-10, dont le magasin n’a jamais eu les octets)';
  const R_MANQUE = 'le fichier manque dans le dossier des vignettes, ne s’y lit pas (droits), n’a pas les octets de la publication ou n’est pas une image : le recopier (ou le ranger sous publication/vignettes/<sha256>) ; la reprise suivante (la vérification ou publier) le range au magasin, puis le dépose au site';
  const R_MAGASIN = 'les droits ou le disque du magasin de venus sont à réparer à la main, recopier le fichier n’y change rien';
  const R_DOSSIER = 'les droits ou le disque du dossier des vignettes sont à réparer à la main';
  const manque = (n: number, noms: string): { texte: string; nombre: number } => ({ texte: `le magasin des vignettes de venus n’a pas ${n} vignette(s) intacte(s) : ${noms}`, nombre: n });
  const magasinIllisible = (m: string): { texte: string } => ({ texte: `le magasin des vignettes de venus ne se lit pas (${m})` });
  const dossierIllisible = (m: string): { texte: string } => ({ texte: `le dossier des vignettes ne se lit pas (${m})` });
  const dite = (m: { texte: string }, remede: string): string => `${m.texte} : ${SUITE} : ${remede}`;

  let p: ReturnType<typeof portsDeTest>;
  beforeEach(() => {
    p = portsDeTest();
  });
  /** Une vérification : les conditions relues, jugées avec `m`, annoncées ; rend les alertes de ce passage. */
  function passe(m?: { texte: string; nombre?: number }): string[] {
    const avant = p.vues.length;
    const dites = lireConditions(d);
    annoncer(d, p.alertes, dites, conditionsDe(etat(), C, dites, m));
    return p.vues.slice(avant);
  }
  const ecrite = (): unknown => lireConditions(d).magasin;

  it('ligne 1 : jamais dite, rien ne manque : rien', () => {
    expect([passe(), ecrite()]).toEqual([[], undefined]);
  });

  it('ligne 2 : jamais dite, il en manque 3 : dite, nombre 3', () => {
    expect(passe(manque(3, 'a, b, c'))).toEqual([`magasin : ${dite(manque(3, 'a, b, c'), R_MANQUE)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(manque(3, 'a, b, c'), R_MANQUE), nombre: 3 });
  });

  it('ligne 3 : dite à 3, il en manque 2 ou 3 d’une autre liste : gardée telle quelle, pas redite', () => {
    passe(manque(3, 'a, b, c'));
    expect(passe(manque(2, 'b, c'))).toEqual([]);
    expect(passe(manque(3, 'b, c, d'))).toEqual([]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(manque(3, 'a, b, c'), R_MANQUE), nombre: 3 });
  });

  it('ligne 4 : dite à 3, il en manque 4 : redite, nombre 4', () => {
    passe(manque(3, 'a, b, c'));
    expect(passe(manque(4, 'a, b, c, d'))).toEqual([`magasin : ${dite(manque(4, 'a, b, c, d'), R_MANQUE)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(manque(4, 'a, b, c, d'), R_MANQUE), nombre: 4 });
  });

  it('ligne 5 : dite à 3, le magasin illisible : redite, sans nombre ; conditions.json se relit sans lever', () => {
    passe(manque(3, 'a, b, c'));
    expect(passe(magasinIllisible('EIO'))).toEqual([`magasin : ${dite(magasinIllisible('EIO'), R_MAGASIN)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(magasinIllisible('EIO'), R_MAGASIN) });
  });

  it('ligne 5 (P-8) : dite à 3, le dossier des vignettes illisible : redite, sans nombre, avec son remède', () => {
    passe(manque(3, 'a, b, c'));
    expect(passe(dossierIllisible('EIO'))).toEqual([`magasin : ${dite(dossierIllisible('EIO'), R_DOSSIER)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(dossierIllisible('EIO'), R_DOSSIER) });
  });

  it('ligne 5 (T1-M1) : dite magasin illisible, puis dossier illisible : redite avec le remède du dossier, et l’inverse', () => {
    passe(magasinIllisible('EIO'));
    expect(passe(dossierIllisible('EIO'))).toEqual([`magasin : ${dite(dossierIllisible('EIO'), R_DOSSIER)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(dossierIllisible('EIO'), R_DOSSIER) });
    expect(passe(magasinIllisible('EIO'))).toEqual([`magasin : ${dite(magasinIllisible('EIO'), R_MAGASIN)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(magasinIllisible('EIO'), R_MAGASIN) });
  });

  it('ligne 6 : dite illisible, illisible d’un autre message : gardée, sans nombre', () => {
    passe(magasinIllisible('EIO'));
    expect(passe(magasinIllisible('EACCES'))).toEqual([]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(magasinIllisible('EIO'), R_MAGASIN) });
  });

  it('ligne 7 : dite illisible, il en manque 2 : redite, nombre 2', () => {
    passe(magasinIllisible('EIO'));
    expect(passe(manque(2, 'a, b'))).toEqual([`magasin : ${dite(manque(2, 'a, b'), R_MANQUE)}`]);
    expect(ecrite()).toStrictEqual({ cause: 'magasin', texte: dite(manque(2, 'a, b'), R_MANQUE), nombre: 2 });
  });

  it('ligne 8 (N-10) : dite avant la PR, sans nombre : redite une fois, puis la règle ; une illisible d’avant la PR se reconnaît à son texte', () => {
    const avant = (texte: string): void => writeFileSync(join(d, 'conditions.json'), `${JSON.stringify({ v: 1, conditions: { magasin: { cause: 'magasin', texte } } })}\n`);
    avant(dite(manque(5, 'a, b, c, d, e'), R_MANQUE));
    expect(passe(manque(1, 'a'))).toEqual([`magasin : ${dite(manque(1, 'a'), R_MANQUE)}`]);
    expect(passe(manque(1, 'b'))).toEqual([]);
    avant(dite(magasinIllisible('EIO'), R_MAGASIN));
    expect(passe(magasinIllisible('EACCES'))).toEqual([]);
  });

  it('ligne 9 : dite (manque ou illisible), rien ne manque : « terminé », la condition retirée', () => {
    passe(manque(3, 'a, b, c'));
    expect(passe()).toEqual([`magasin : terminé : ${dite(manque(3, 'a, b, c'), R_MANQUE)}`]);
    passe(dossierIllisible('EIO'));
    expect(passe()).toEqual([`magasin : terminé : ${dite(dossierIllisible('EIO'), R_DOSSIER)}`]);
    expect(ecrite()).toBeUndefined();
  });
});
