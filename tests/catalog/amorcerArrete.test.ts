/**
 * A-6 et A-7 (PR-MENAGE-IMPORT, 25/11/2026 ; table du § 3.1 du plan) : un amorçage arrêté, puis un lancement d'un autre
 * commit. Le refus nomme son remède, et ce remède, joué tel qu'il est écrit, mène au succès (F8) : AM-9 hors reprise
 * (« les retirer », ou, pour un écart « en moins », « vider --vignettes »), `autreAmorcage` (« retirer ce que son étape 7
 * a écrit »), et un `PRET` illisible, qui n'est plus « d'un autre amorçage (illisible) ». L'arrêt s'injecte par le
 * renommage (F15). Le commit de l'autre lancement a d'autres `guids` ou d'autres vignettes : sans cela, les fichiers de
 * l'étape 7 seraient égaux, et le refus n'aurait pas lieu.
 */
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cheminIdentifiants } from '../../src/publieur/retraits.ts';
import { arretAu, CORPUS, DEUX, dossierDeVerrou, json, PNG, reelle, scene, VIGNETTE, VIGNETTE2, type Scene } from './aidesAmorcer.ts';

/** Le corpus de l'autre lancement : l'épisode e2 devient e3 (`deja-publies.json` diffère), la seule vignette du premier reste. */
const AUTRES_GUIDS: Record<string, string | Buffer> = { ...CORPUS, 'src/content/episodes/s/e2.json': json({ guid: 'e3', date: '2026-01-02T00:00:00Z' }) };
/** N-4 (a2) : la première vignette de DEUX reste égale, une autre la suit ; rien d'autre ne change. */
const VIGNETTE3 = 'ep-aaaaaaaaaaaa.png';
const RECOUVRE: Record<string, string | Buffer> = { ...CORPUS, [`public/vignettes/${VIGNETTE3}`]: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 5, 5]) };

const ETAPE7 = 'avec ce qui est nommé et retirer ce que son étape 7 a écrit sous --publication et --vignettes, puis relancer la commande';
/** Le premier amorçage, de DEUX, arrêté au renommage n° `n`, puis un second commit dans le même dépôt ; `lancer` joue ce second commit. */
function arreteePuisAutre(n: number, autre: Record<string, string | Buffer>): { s: Scene; lancer: () => { code: number; texte: string } } {
  const s = scene(DEUX, true);
  expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(n)))).toThrow(`arrêt simulé au renommage n° ${n}`);
  const commit = s.d.commit(autre);
  return { s, lancer: () => s.lancer(s.args({ '--commit': commit }), reelle(dossierDeVerrou())) };
}
const vider = (d: string): void => {
  for (const e of readdirSync(d)) rmSync(join(d, e), { recursive: true });
};

describe('A-7 : un amorçage arrêté, puis un autre commit : le refus nomme son remède, et le suivre finit', () => {
  it('(a) arrêt dans l’étape 7 : AM-9 refuse, avec « les retirer » ; le fichier nommé retiré, la relance rend 0', () => {
    const { s, lancer } = arreteePuisAutre(4, AUTRES_GUIDS); // --publication écrit, la première vignette, l'arrêt avant la seconde
    expect(readdirSync(s.p.contenu)).toEqual(['.amorcage']);
    const deja = join(s.p.publication, 'deja-publies.json');
    expect(lancer()).toEqual({ code: 1, texte: `${deja} : diffère de ce que l’amorçage écrit ; rien n’est écrit : si ces fichiers viennent d’un amorçage arrêté, les retirer, puis relancer la commande` });
    rmSync(deja);
    expect(lancer().code).toBe(0);
  });

  it('(a2, N-4) arrêt dans l’étape 7, un autre commit dont les vignettes recouvrent en partie celles écrites : « en moins », et vider --vignettes finit', () => {
    const { s, lancer } = arreteePuisAutre(4, RECOUVRE);
    expect(readdirSync(s.p.vignettes)).toEqual([VIGNETTE]); // l'écrite, que le second commit porte aussi, à l'octet
    expect(lancer()).toEqual({ code: 1, texte: `${s.p.vignettes} : en moins ${VIGNETTE3} ; rien n’est écrit : si ces vignettes viennent d’un amorçage arrêté, vider --vignettes de ce qu’il y a écrit, puis relancer la commande` });
    vider(s.p.vignettes);
    expect(lancer().code).toBe(0);
  });

  it('(a3, T1-F4) l’autre commit diffère par ses guids et par une vignette : un seul refus nomme les deux, et le remède, suivi tel qu’écrit, finit', () => {
    const { s, lancer } = arreteePuisAutre(4, { ...AUTRES_GUIDS, [`public/vignettes/${VIGNETTE}`]: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]) });
    const deja = join(s.p.publication, 'deja-publies.json');
    expect(lancer()).toEqual({ code: 1, texte: `${deja} : diffère de ce que l’amorçage écrit ; ${s.p.vignettes} : autre contenu ${VIGNETTE} ; rien n’est écrit : si ces fichiers viennent d’un amorçage arrêté, les retirer, puis relancer la commande` });
    rmSync(deja);
    rmSync(join(s.p.vignettes, VIGNETTE));
    expect(lancer().code).toBe(0);
  });

  it('(a4, T1-F4) un fichier de --publication qui diffère et une vignette « en moins » : le remède dit de retirer les fichiers et de vider --vignettes, et finit', () => {
    const { s, lancer } = arreteePuisAutre(4, { ...AUTRES_GUIDS, [`public/vignettes/${VIGNETTE3}`]: RECOUVRE[`public/vignettes/${VIGNETTE3}`] });
    const deja = join(s.p.publication, 'deja-publies.json');
    expect(lancer()).toEqual({ code: 1, texte: `${deja} : diffère de ce que l’amorçage écrit ; ${s.p.vignettes} : en moins ${VIGNETTE3} ; rien n’est écrit : si ces fichiers et ces vignettes viennent d’un amorçage arrêté, retirer les fichiers nommés et vider --vignettes de ce qu’il y a écrit, puis relancer la commande` });
    rmSync(deja);
    vider(s.p.vignettes);
    expect(lancer().code).toBe(0);
  });

  it('(a5, T2-F4) deux fichiers de --publication qui diffèrent, sans « en moins » : le remède est de retirer les fichiers, pas de vider --vignettes', () => {
    const { s, lancer } = arreteePuisAutre(4, AUTRES_GUIDS);
    const deja = join(s.p.publication, 'deja-publies.json');
    const retraits = join(s.p.publication, 'retraits-episodes.json');
    writeFileSync(retraits, '{}\n');
    expect(lancer()).toEqual({ code: 1, texte: `${retraits} : diffère de ce que l’amorçage écrit ; ${deja} : diffère de ce que l’amorçage écrit ; rien n’est écrit : si ces fichiers viennent d’un amorçage arrêté, les retirer, puis relancer la commande` });
    rmSync(deja);
    rmSync(retraits);
    expect(lancer().code).toBe(0);
  });

  it('(b) arrêt dans l’étape 8, une entrée déplacée : autreAmorcage dit aussi de retirer ce que l’étape 7 a écrit ; sans ce retrait AM-9 refuse, avec lui la relance rend 0', () => {
    const { s, lancer } = arreteePuisAutre(6, AUTRES_GUIDS);
    expect(readdirSync(s.p.contenu).sort()).toEqual(['.amorcage', 'episodes']);
    expect(lancer()).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte episodes sans AMORCAGE.json ; .amorcage/ est d’un autre amorçage (un autre commit) : le vider ${ETAPE7}` });
    vider(s.p.contenu);
    expect(lancer().code).toBe(1); // la moitié du remède : ce que l'étape 7 a écrit refuse encore (AM-9)
    vider(s.p.publication);
    vider(s.p.vignettes);
    expect([readdirSync(s.p.vignettes), lancer().code]).toEqual([[], 0]);
  });

  it('(c) une trace de vie : AM-2 refuse avant, sans ce remède', () => {
    const { s, lancer } = arreteePuisAutre(6, AUTRES_GUIDS);
    s.ecrire(cheminIdentifiants(s.p.sortie), '{}\n');
    expect(lancer()).toEqual({ code: 1, texte: 'la V2 a déjà vécu (evenements-identifiants.jsonl non vide) : suivre § 4.1.3 du plan PR-IMPORT pour refaire l’amorçage ; rien n’est écrit' });
  });
});

describe('A-6 : un PRET illisible n’est pas « d’un autre amorçage »', () => {
  it('PRET tronqué à 3 octets, une entrée déplacée dans <contenu> : « .amorcage/PRET est illisible », le remède de la ligne « autre clé », et le suivre finit', () => {
    const s = scene(DEUX, true);
    expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(6)))).toThrow('arrêt simulé');
    writeFileSync(join(s.p.contenu, '.amorcage', 'PRET'), '{"c');
    const relancer = (): { code: number; texte: string } => s.lancer(s.args(), reelle(dossierDeVerrou()));
    expect(relancer()).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte episodes sans AMORCAGE.json ; .amorcage/PRET est illisible : vider .amorcage/ ${ETAPE7}` });
    for (const d of [s.p.contenu, s.p.publication, s.p.vignettes]) vider(d);
    expect(relancer().code).toBe(0);
    expect(readdirSync(s.p.vignettes).sort()).toEqual([VIGNETTE, VIGNETTE2]);
  });
});
