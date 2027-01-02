/**
 * L'étape 8 de l'amorçage et sa reprise (`scripts/amorcer-ecriture.ts`, PR-IMPORT A6c-2b, 24/11/2026) : `AMORCAGE.json`
 * et son manifeste, relus par AM-3 et AM-4 (IMP-T7) ; un arrêt simulé à chaque renommage des étapes 7 et 8, puis la
 * relance (AM-6, IMP-T6) ; le refus de l'étape 8 qui laisse `PRET` (§ 4.1.2). L'arrêt s'injecte par le renommage (F15).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { arretAu, CONTENU_AMORCE, DEJA, DEUX, dossierDeVerrou, FAIT, FAIT2, fichiersDe, json, latin1, LOT5, PNG, reelle, RETRAITS, scene, sha, VIGNETTE, type Scene } from './aidesAmorcer.ts';

const AMORCAGE = join('contenu', 'AMORCAGE.json');
/** L'arbre relevé sous la racine, les durées d'`AMORCAGE.json` ôtées après avoir vérifié leur forme : seules à varier. */
function sansDurees(s: Scene): [string, string][] {
  return s.releve().map(([c, v]) => {
    if (c !== AMORCAGE) return [c, v];
    const { durees, ...reste } = JSON.parse(v);
    expect(durees).toEqual({ ecriture: expect.any(Number) });
    return [c, JSON.stringify(reste)];
  });
}
let temoin: [string, string][] | undefined;
/** L'arbre d'un amorçage sans arrêt, fait une fois. */
function arbreTemoin(): [string, string][] {
  if (temoin === undefined) {
    const s = scene();
    expect(s.lancer(s.args(), reelle(dossierDeVerrou()))).toEqual({ code: 0, texte: FAIT });
    temoin = sansDurees(s);
  }
  return temoin;
}
const CHEMINS = ['episodes/s/e1.json', 'episodes/s/e2.json', 'items/s/i1.json', 'items/s/i2.json', 'items/s/i3.json', 'mentions/s/ubm-1.json',
  'mentions/s/ubm-2.json', 'recos/s/ubm-1.json', 'recos/s/ubm-2.json', 'registre-oeuvres.json', 'sources/s.json'];
const reprise = (deja: string): string => `reprise de l’amorçage arrêté (AM-6), déjà écrits avant elle : ${deja} ; ${FAIT}`;

describe('A6c-2b : l’étape 8 (§ 4.1.2) et la reprise d’AM-6', () => {
  it('IMP-T7 : deux amorçages du même commit dans deux dossiers, arbres égaux à l’octet hors des durées ; AMORCAGE.json relu par AM-3 et AM-4', () => {
    const [a, b] = [scene(), scene()];
    for (const s of [a, b]) expect(s.lancer(s.args(), reelle(dossierDeVerrou()))).toEqual({ code: 0, texte: FAIT });
    expect(sansDurees(a)).toEqual(sansDurees(b));
    const registre = readFileSync(join(a.p.contenu, 'registre-oeuvres.json'));
    const octets = (c: string): Buffer => (c === 'registre-oeuvres.json' ? registre : Buffer.from(CONTENU_AMORCE[c], 'latin1'));
    expect(JSON.parse(readFileSync(join(a.p.contenu, 'AMORCAGE.json'), 'utf8'))).toEqual({
      commit: a.commit, source: 's', decisions: sha(LOT5), journaux: null, empreinte: null, durees: { ecriture: expect.any(Number) },
      comptes: { fiches: 3, fichesChangees: 1, recos: 2, mentions: 2, episodes: 2, sources: 1, redirections: 0, vignettes: 1, identifiants: 3 },
      manifeste: CHEMINS.map((chemin) => ({ chemin, sha256: sha(octets(chemin)) })),
    });
    expect([readdirSync(a.p.contenu).sort(), fichiersDe(a.p.publication), fichiersDe(a.p.vignettes)]).toEqual([
      ['AMORCAGE.json', 'episodes', 'items', 'mentions', 'recos', 'registre-oeuvres.json', 'sources'],
      { 'deja-publies.json': DEJA, 'retraits-episodes.json': RETRAITS }, { [VIGNETTE]: latin1(PNG) },
    ]);
    const deja = { code: 0, texte: `déjà amorcé depuis ${a.commit} (source s) : rien n’est écrit` };
    expect(a.lancer(a.args(), reelle(dossierDeVerrou()))).toEqual(deja);
    a.ecrire(join(a.p.contenu, '.amorcage', 'PRET'), 'x'); // un arrêt entre AMORCAGE.json et l'effacement de .amorcage/
    expect(a.lancer(a.args(), reelle(dossierDeVerrou()))).toEqual(deja);
    writeFileSync(join(a.p.contenu, 'items', 's', 'i2.json'), '{}\n');
    expect(a.lancer(a.args(), reelle(dossierDeVerrou()))).toEqual({ code: 1, texte: `${a.p.contenu} est amorcé depuis ${a.commit} (items/s/i2.json ne se relit pas) : suivre § 4.1.3 du plan PR-IMPORT ; rien n’est écrit` });
  });

  it('IMP-T6 : un arrêt à chacun des dix renommages des étapes 7 et 8, puis la relance (AM-6) : le même arbre que sans arrêt', () => {
    const attendu = arbreTemoin();
    for (let n = 1; n <= 10; n++) {
      const s = scene();
      expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(n)))).toThrow(`arrêt simulé au renommage n° ${n}`);
      expect([n, existsSync(join(s.p.contenu, '.amorcage', 'PRET'))]).toEqual([n, true]);
      expect([n, s.lancer(s.args(), reelle(dossierDeVerrou())).code, sansDurees(s)]).toEqual([n, 0, attendu]);
    }
    const s = scene();
    expect(s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(11)))).toEqual({ code: 0, texte: FAIT }); // dix renommages, pas un de plus
  });

  it('F8 : le message de la reprise dit ce qui était déjà écrit, dans l’état où l’arrêt l’a laissé', () => {
    const cas: [number, string][] = [
      [2, '1 fichier de --publication, 0 vignette, aucune entrée déplacée dans <contenu>'],
      [6, '2 fichiers de --publication, 1 vignette, déplacées dans <contenu> : episodes, items'],
    ];
    for (const [n, deja] of cas) {
      const s = scene();
      expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(n)))).toThrow('arrêt simulé');
      expect([n, s.lancer(s.args(), reelle(dossierDeVerrou()))]).toEqual([n, { code: 0, texte: reprise(deja) }]);
      expect(sansDurees(s)).toEqual(arbreTemoin());
    }
  });

  it('un refus à l’étape 8 (une entrée apparue dans <contenu> après l’étape 7) : 1, PRET reste, le message le dit ; la relance après le retrait de l’intrus finit', () => {
    const s = scene();
    const intrus = join(s.p.contenu, 'intrus.txt');
    let i = 0;
    const renommer = (de: string, vers: string): void => { // l'intrus, posé après le dernier renommage de l'étape 7
      renameSync(de, vers);
      if (++i === 3) writeFileSync(intrus, 'x');
    };
    const r = s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, renommer));
    const pret = join(s.p.contenu, '.amorcage', 'PRET');
    expect(r).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte intrus.txt sans AMORCAGE.json ; --publication et --vignettes sont écrits, et ${pret} reste : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)` });
    expect([existsSync(pret), readdirSync(s.p.contenu).sort(), fichiersDe(s.p.publication), fichiersDe(s.p.vignettes)])
      .toEqual([true, ['.amorcage', 'intrus.txt'], { 'deja-publies.json': DEJA, 'retraits-episodes.json': RETRAITS }, { [VIGNETTE]: latin1(PNG) }]);
    rmSync(intrus);
    expect(s.lancer(s.args(), reelle(dossierDeVerrou()))).toEqual({ code: 0, texte: reprise('2 fichiers de --publication, 1 vignette, aucune entrée déplacée dans <contenu>') });
    expect(sansDurees(s)).toEqual(arbreTemoin());
  });
});

/** T1-1, T1-2 (tour 1 de PR-IMPORT A) : la reprise d'AM-6 après un arrêt qui laisse l'étape 7 ou 8 à moitié faite. */
const SUITE = ' ; rien de plus n’est écrit : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)';
const arreter = (s: Scene, n: number): void => void expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(n)))).toThrow('arrêt simulé');
const relancer = (s: Scene, plus: Record<string, string> = {}): { code: number; texte: string } => s.lancer(s.args(plus), reelle(dossierDeVerrou()));
let temoin2: [string, string][] | undefined;
function arbreTemoin2(): [string, string][] {
  if (temoin2 === undefined) {
    const s = scene(DEUX);
    expect(s.lancer(s.args(), reelle(dossierDeVerrou()))).toEqual({ code: 0, texte: FAIT2 });
    temoin2 = sansDurees(s);
  }
  return temoin2;
}
const ecrites = (s: Scene): string[] => readdirSync(s.p.vignettes).filter((n) => !n.startsWith('.'));

describe('T1-1 : la reprise admet une partie des vignettes déjà écrites, et efface les provisoires résiduels', () => {
  it('un arrêt après la première de deux vignettes, un provisoire d’un vrai arrêt sous --vignettes et sous --publication : la relance finit, même arbre que sans arrêt', () => {
    const s = scene(DEUX);
    arreter(s, 4); // deux renommages de --publication, la première vignette, puis l'arrêt avant la seconde
    expect(ecrites(s)).toHaveLength(1);
    s.ecrire(join(s.p.vignettes, '.ep-ba9876543210.png.4242.0123456789ab'), 'x'); // le provisoire qu'un processus tué laisse
    s.ecrire(join(s.p.publication, '.deja-publies.json.4242.0123456789ab'), 'x');
    expect(relancer(s)).toEqual({ code: 0, texte: `reprise de l’amorçage arrêté (AM-6), déjà écrits avant elle : 2 fichiers de --publication, 1 vignette, aucune entrée déplacée dans <contenu> ; ${FAIT2}` });
    expect(sansDurees(s)).toEqual(arbreTemoin2());
  });

  it('un nom en plus, un autre contenu, un provisoire d’un autre fichier, ou un fichier de --publication différent : refus nommé avec son remède, rien de plus écrit', () => {
    const cas: [(s: Scene) => void, (s: Scene) => string][] = [
      [(s) => s.ecrire(join(s.p.vignettes, 'zz.png'), 'x'), (s) => `${s.p.vignettes} : en plus zz.png`],
      [(s) => s.ecrire(join(s.p.vignettes, '.zz.png.1.0123456789ab'), 'x'), (s) => `${s.p.vignettes} : en plus .zz.png.1.0123456789ab`],
      [(s) => s.ecrire(join(s.p.vignettes, ecrites(s)[0]), 'x'), (s) => `${s.p.vignettes} : autre contenu ${ecrites(s)[0]}`],
      [(s) => s.ecrire(join(s.p.publication, 'deja-publies.json'), 'x'), (s) => `${join(s.p.publication, 'deja-publies.json')} : diffère de ce que l’amorçage écrit`],
    ];
    for (const [poser, debut] of cas) {
      const s = scene(DEUX);
      arreter(s, 4);
      poser(s);
      expect(relancer(s)).toEqual({ code: 1, texte: `${debut(s)}${SUITE}` });
      expect(existsSync(join(s.p.contenu, 'AMORCAGE.json'))).toBe(false);
    }
  });
});

describe('T1-2 : la reprise ne finit que sur l’arbre que le calcul décrit', () => {
  const entree = (s: Scene, c: string): string => join(s.p.contenu, c);
  it('une entrée posée dans <contenu> alors qu’elle est encore dans .amorcage/ : refus nommé avant tout renommage, le fichier posé reste', () => {
    const s = scene();
    arreter(s, 6); // episodes et items déplacés
    s.ecrire(entree(s, 'registre-oeuvres.json'), 'à moi');
    const pret = join(s.p.contenu, '.amorcage', 'PRET');
    expect(relancer(s)).toEqual({ code: 1, texte: `registre-oeuvres.json est à la fois dans ${s.p.contenu} et dans ${join(s.p.contenu, '.amorcage')} : retirer celui de ${s.p.contenu}, puis relancer la commande, qui reprend (AM-6) ; rien de plus n’est écrit` });
    expect([readFileSync(entree(s, 'registre-oeuvres.json'), 'utf8'), existsSync(pret), readdirSync(s.p.contenu).sort(), existsSync(entree(s, 'mentions'))])
      .toEqual(['à moi', true, ['.amorcage', 'episodes', 'items', 'registre-oeuvres.json'], false]);
  });

  it('une entrée déplacée puis effacée, remplacée ou grossie : refus nommé avant AMORCAGE.json, PRET reste', () => {
    const cas: [number, (s: Scene) => void, string][] = [
      [6, (s) => rmSync(entree(s, 'items'), { recursive: true }), 'manque items/s/i1.json, items/s/i2.json, items/s/i3.json'],
      [10, (s) => s.ecrire(entree(s, 'registre-oeuvres.json'), 'à moi'), 'autre contenu registre-oeuvres.json'],
      [10, (s) => s.ecrire(entree(s, 'items/s/i9.json'), '{}'), 'en plus items/s/i9.json'],
    ];
    for (const [n, casser, ecart] of cas) {
      const s = scene();
      arreter(s, n);
      casser(s);
      expect(relancer(s)).toEqual({ code: 1, texte: `${s.p.contenu} : l’arbre ne répond pas à ce que l’amorçage écrit : ${ecart} ; AMORCAGE.json n’est pas écrit : vider ${s.p.contenu}, puis relancer la commande, qui repart de l’étape 1` });
      expect([n, existsSync(entree(s, 'AMORCAGE.json')), existsSync(join(s.p.contenu, '.amorcage', 'PRET'))]).toEqual([n, false, true]);
    }
  });

  it('les journaux entrent dans la clé : un PRET d’avec d’autres journaux (ou sans) n’est pas repris, AM-7 puis AM-5 refusent avec leur remède', () => {
    const journaux = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    writeFileSync(join(journaux, 'adresses.jsonl'), '');
    for (const [avec, sans] of [[{ '--journaux': journaux }, {}], [{}, { '--journaux': journaux }]]) {
      const s = scene();
      expect(() => s.lancer(s.args(avec), reelle(dossierDeVerrou(), undefined, arretAu(6)))).toThrow('arrêt simulé');
      expect(relancer(s, sans)).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte episodes, items sans AMORCAGE.json ; .amorcage/ est d’un autre amorçage (d’autres journaux) : relancer avec les mêmes --journaux qu’au premier lancement (sans l’option s’il n’y en avait pas), ou le vider avec ce qui est nommé et retirer ce que son étape 7 a écrit sous --publication et --vignettes, puis relancer la commande` });
      expect(relancer(s, avec).code).toBe(0); // N2-5 (F8) : le remède nommé finit la reprise
    }
  });

  it('N2-5 : un PRET d’une autre clé nomme la partie qui diffère (commit, source, décisions)', () => {
    for (const [cle, partie] of [[{ commit: 'a'.repeat(40) }, 'un autre commit'], [{ source: 'autre' }, 'une autre source'], [{ decisions: 'b'.repeat(64) }, 'd’autres décisions du lot 5']] as const) {
      const s = scene();
      expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(6)))).toThrow('arrêt simulé');
      writeFileSync(join(s.p.contenu, '.amorcage', 'PRET'), json({ ...s.cle, ...cle, empreinte: 'e'.repeat(64) }));
      expect(relancer(s)).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte episodes, items sans AMORCAGE.json ; .amorcage/ est d’un autre amorçage (${partie}) : le vider avec ce qui est nommé et retirer ce que son étape 7 a écrit sous --publication et --vignettes, puis relancer la commande` });
    }
  });

  it('N2-6 : un intrus dans <contenu> à côté d’un PRET de la même clé : le remède de la reprise, et le suivre la finit', () => {
    const s = scene();
    expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), undefined, arretAu(6)))).toThrow('arrêt simulé');
    const intrus = join(s.p.contenu, 'intrus.txt');
    writeFileSync(intrus, 'x');
    expect(relancer(s)).toEqual({ code: 1, texte: `destination non vide : ${s.p.contenu} porte intrus.txt sans AMORCAGE.json ; rien de plus n’est écrit : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)` });
    rmSync(intrus);
    expect(relancer(s).code).toBe(0);
  });
});
