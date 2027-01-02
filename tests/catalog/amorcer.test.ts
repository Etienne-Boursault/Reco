/**
 * IMP-T4 : la commande d'amorçage (`scripts/amorcer.ts`, PR-IMPORT A6b, 24/11/2026), une ligne de la table AM
 * (§ 4.1.1) par test, sur un vrai petit dépôt Git ; codes, messages, et les destinations relues après chaque
 * refus (F10). La commande s'arrête après le plan et le rapport : l'écriture (A6c) est remplacée par un espion.
 * A6c-1 (24/11/2026) : l'étape 4, la vraie écriture de `scripts/amorcer-ecriture.ts`, sous le verrou de la chaîne
 * tenu dans un dossier temporaire (`verrouIsole.py`) ; la moitié d'IMP-T7, et les refus qui effacent `.amorcage/`.
 * A6c-2a (24/11/2026) : PRIMP-D25 (`--sortie-chaine` est le dossier du verrou, injecté ici par `sortieDuVerrou`),
 * les étapes 6 et 7, les règles de la table rejouées avant l'étape 7 (F17), et le remède du message de `retraits.ts` (F8).
 * A6c-2b (24/11/2026) : l'étape 8 livrée, la commande finit en 0 ; ses tests (IMP-T6, IMP-T7) sont dans `amorcerReprise.test.ts`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Lancer } from '../../src/publieur/ecrivainPython.ts';
import { cheminIdentifiants, etatDesRetraits } from '../../src/publieur/retraits.ts';
import { principal, rapport, type Calcul, type Dependances } from '../../scripts/amorcer.ts';
import { verrouDeLaChaine, type Etape5 } from '../../scripts/amorcer-ecriture.ts';
import { RefusAmorcage } from '../../scripts/amorcer-lecture.ts';
import {
  A_BLANC, arretAu, carte, CONTENU_AMORCE, CORPUS, DEJA, DU_COMMIT, dossierDeVerrou, FAIT, fiche, fichiersDe, json, latin1, LIEN, LOT5, PNG,
  poserDestinations, reelle, RETRAITS, scene, sha, TMDB, VERROU_ISOLE, VIGNETTE,
} from './aidesAmorcer.ts';

/** A-7 (PR-MENAGE-IMPORT) : le remède d'AM-9 hors reprise, et celui d'un écart « en moins » (N-4) ; joués dans `amorcerArrete.test.ts`. */
const RETIRER = ' ; rien n’est écrit : si ces fichiers viennent d’un amorçage arrêté, les retirer, puis relancer la commande';
const VIDER_VIGNETTES = ' ; rien n’est écrit : si ces vignettes viennent d’un amorçage arrêté, vider --vignettes de ce qu’il y a écrit, puis relancer la commande';

/** Lance, et vérifie que rien n'a changé sous la racine. */
function refuse(s: ReturnType<typeof scene>, a = s.args(), dep: Dependances = {}): { code: number; texte: string } {
  const avant = s.releve();
  const r = s.lancer(a, dep);
  expect(s.releve()).toEqual(avant);
  return r;
}

/** L'écriture de A6c remplacée : rend ce qu'elle reçoit. */
function espion(): { dep: Dependances; recu: Calcul[]; repris: number[] } {
  const recu: Calcul[] = [];
  const repris: number[] = [];
  return {
    recu, repris,
    dep: { ecriture: { ecrire: (_o, c) => (recu.push(c), { code: 0, texte: 'écrit' }), reprendre: () => (repris.push(1), { code: 0, texte: 'repris' }) } },
  };
}


describe('IMP-T4 : la table AM de la commande d’amorçage (§ 4.1.1)', () => {
  it('AM-0 : une option manque, est en double ou inconnue, un chemin relatif, un commit abrégé : 2, rien lu', () => {
    const s = scene();
    const a = s.args();
    const cas: [string[], RegExp][] = [
      [[], /^--depot-v1 manque/],
      [a.slice(2), /^--depot-v1 manque/],
      [[...a, '--source', 's'], /^--source donnée deux fois/],
      [[...a, '--inconnue', 'x'], /^option inconnue : --inconnue/],
      [[...a.slice(0, -1)], /^--arbitrages : une valeur est attendue/],
      [s.args({ '--contenu': 'contenu' }), /^--contenu : un chemin absolu est attendu, pas « contenu »/],
      [s.args({ '--commit': 'HEAD' }), /^--commit : 40 hexadécimaux attendus, pas « HEAD »/],
      [s.args({ '--source': 'S majuscule' }), /^--source : « S majuscule » n’est pas un identifiant de source/],
    ];
    for (const [args, message] of cas) {
      const r = refuse(s, args);
      expect([r.code, r.texte]).toEqual([2, expect.stringMatching(message)]);
      expect(r.texte).toMatch(/\nUsage :\n {2}node scripts\/amorcer\.ts /);
    }
  });

  it('AM-1 : clone superficiel, commit absent du clone : 2, rien lu', () => {
    const s = scene(CORPUS, true);
    s.d.commit({ 'src/content/sources/s.json': json({ id: 's' }) }); // un second commit, pour que --depth 1 coupe l'historique
    const clone = join(mkdtempSync(join(tmpdir(), 'amorcer-clone-')), 'c');
    execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(s.d.dir).href, clone], { stdio: 'pipe' });
    const superficiel = refuse(s, s.args({ '--depot-v1': clone }));
    expect([superficiel.code, superficiel.texte]).toEqual([2, `${clone} est un clone superficiel : l’amorçage lit tout l’historique (ClonePartiel) ; rien n’est lu`]);
    const absent = refuse(s, s.args({ '--commit': 'f'.repeat(40) }));
    expect([absent.code, absent.texte]).toEqual([2, `commit ${'f'.repeat(40)} absent de ${s.d.dir} ; rien n’est lu`]);
  });

  it('IMP-V4 : le dossier des décisions sans fichier du lot 5 : 2, rien lu', () => {
    const s = scene();
    const vide = mkdtempSync(join(tmpdir(), 'amorcer-arb-'));
    const r = refuse(s, s.args({ '--arbitrages': vide }));
    expect([r.code, r.texte]).toEqual([2, `RECO_ARBITRAGES (${vide}) : un seul fichier lot5-decisions-*.json est attendu, 0 trouvé(s)`]);
  });

  it('N2-3 : adresses.jsonl illisible (un dossier) : 2, le chemin et la cause nommés, pas de trace de pile', () => {
    const s = scene();
    const journaux = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    mkdirSync(join(journaux, 'adresses.jsonl'));
    const r = refuse(s, s.args({ '--journaux': journaux }));
    expect(r.code).toBe(2);
    expect(r.texte.startsWith(`${join(journaux, 'adresses.jsonl')} : illisible, EISDIR`)).toBe(true);
  });

  it('AM-2 : la V2 a vécu, chacune des cinq traces : 1, nommée, rien d’écrit', () => {
    const traces: [string, (s: ReturnType<typeof scene>) => void][] = [
      ['evenements-identifiants.jsonl non vide', (s) => s.ecrire(join(s.p.sortie, 'publication', 'evenements-identifiants.jsonl'), '{}\n')],
      ['registre/publications.jsonl présent', (s) => s.ecrire(join(s.p.publication, 'registre', 'publications.jsonl'), '')],
      ['un export sous exports/', (s) => s.ecrire(join(s.p.publication, 'exports', '1.export.gz'), 'x')],
      ['un retrait dans retraits-episodes.json', (s) => s.ecrire(join(s.p.publication, 'retraits-episodes.json'), json({ v: 1, source: 's', jusqua: 1, episodes: { e1: {} } }))],
      ['deja-publies.json au-delà du n° 0', (s) => s.ecrire(join(s.p.publication, 'deja-publies.json'), json({ v: 1, source: 's', jusqua: 3, guids: [] }))],
    ];
    for (const [cause, poser] of traces) {
      const s = scene();
      poser(s);
      const r = refuse(s);
      expect([r.code, r.texte]).toEqual([1, `la V2 a déjà vécu (${cause}) : suivre § 4.1.3 du plan PR-IMPORT pour refaire l’amorçage ; rien n’est écrit`]);
    }
  });

  /** `<contenu>` amorcé : une fiche et le manifeste qui la nomme. */
  function amorce(s: ReturnType<typeof scene>, plus: Record<string, unknown> = {}): void {
    s.ecrire(join(s.p.contenu, 'items', 's', 'i2.json'), json(fiche('i2')));
    s.ecrire(join(s.p.contenu, 'AMORCAGE.json'), json({ ...s.cle, manifeste: [{ chemin: 'items/s/i2.json', sha256: sha(json(fiche('i2'))) }], ...plus }));
  }

  it('AM-3 : AMORCAGE.json du même commit, de la même source, des mêmes décisions, manifeste relu : 0 « déjà amorcé », rien d’écrit', () => {
    const s = scene();
    amorce(s);
    const r = refuse(s);
    expect([r.code, r.texte]).toEqual([0, `déjà amorcé depuis ${s.commit} (source s) : rien n’est écrit`]);
  });

  it('AM-4 : AMORCAGE.json d’un autre commit, d’une autre source, d’autres décisions, illisible, ou un manifeste qui ne se relit pas : 1', () => {
    const cas: [(s: ReturnType<typeof scene>) => void, (s: ReturnType<typeof scene>) => string][] = [
      [(s) => amorce(s, { commit: '0'.repeat(40) }), () => `amorcé depuis ${'0'.repeat(40)} (un autre commit)`],
      [(s) => amorce(s, { source: 't' }), (s) => `amorcé depuis ${s.commit} (une autre source)`],
      [(s) => amorce(s, { decisions: 'a'.repeat(64) }), (s) => `amorcé depuis ${s.commit} (d’autres décisions du lot 5)`],
      [(s) => amorce(s, { journaux: 'a'.repeat(64) }), (s) => `amorcé depuis ${s.commit} (d’autres journaux)`],
      [(s) => (amorce(s), s.ecrire(join(s.p.contenu, 'AMORCAGE.json'), '{')), () => 'amorcé depuis ? (AMORCAGE.json illisible)'],
      [(s) => (amorce(s), s.ecrire(join(s.p.contenu, 'items', 's', 'i2.json'), '{}')), (s) => `amorcé depuis ${s.commit} (items/s/i2.json ne se relit pas)`],
      [(s) => (amorce(s), s.ecrire(join(s.p.contenu, 'intrus.json'), '{}')), (s) => `amorcé depuis ${s.commit} (intrus.json ne se relit pas)`],
      [(s) => amorce(s, { manifeste: [{ chemin: 'items/s/i2.json', sha256: sha(json(fiche('i2'))) }, { chemin: 'items/s/i9.json', sha256: '0' }] }), (s) => `amorcé depuis ${s.commit} (items/s/i9.json manque)`],
      [(s) => amorce(s, { manifeste: 'rien' }), (s) => `amorcé depuis ${s.commit} (manifeste illisible)`],
    ];
    for (const [poser, debut] of cas) {
      const s = scene();
      poser(s);
      const r = refuse(s);
      expect([r.code, r.texte]).toEqual([1, `${s.p.contenu} est ${debut(s)} : suivre § 4.1.3 du plan PR-IMPORT ; rien n’est écrit`]);
    }
  });

  it('AM-5 : <contenu> porte autre chose sans AMORCAGE.json, ou une entrée de l’amorçage sans PRET : 1, nommée, .amorcage/ gardé', () => {
    const reprendre = ' ; rien de plus n’est écrit : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)'; // N2-6 : PRET de la même clé
    const cas: [(s: ReturnType<typeof scene>) => void, string, string?][] = [
      [(s) => s.ecrire(join(s.p.contenu, 'x.txt'), 'x'), 'x.txt'],
      [(s) => (s.ecrire(join(s.p.contenu, 'x.txt'), 'x'), s.ecrire(join(s.p.contenu, '.amorcage', 'items', 'a.json'), '{}')), 'x.txt'],
      [(s) => s.ecrire(join(s.p.contenu, 'items', 's', 'i1.json'), '{}'), 'items'],
      [(s) => (s.ecrire(join(s.p.contenu, 'b'), ''), s.ecrire(join(s.p.contenu, 'items', 's', 'i1.json'), '{}'), s.ecrire(join(s.p.contenu, '.amorcage', 'PRET'), json(s.cle))), 'b', reprendre],
    ];
    for (const [poser, noms, suite] of cas) {
      const s = scene();
      poser(s);
      const r = refuse(s);
      expect([r.code, r.texte]).toEqual([1, `destination non vide : ${s.p.contenu} porte ${noms} sans AMORCAGE.json${suite ?? ' ; rien n’est écrit'}`]);
    }
  });

  it('AM-6 : .amorcage/PRET du même commit, une partie des entrées déplacées : la reprise est appelée, à blanc rien n’est écrit', () => {
    const s = scene();
    s.ecrire(join(s.p.contenu, '.amorcage', 'PRET'), json({ ...s.cle, empreinte: 'e'.repeat(64) }));
    s.ecrire(join(s.p.contenu, 'items', 's', 'i1.json'), '{}');
    const r = refuse(s);
    expect([r.code, r.texte]).toEqual([0, 'à blanc : un amorçage du même commit est prêt (.amorcage/PRET) ; sa reprise à l’étape 7 n’est pas faite, rien n’est écrit']);
    const e = espion();
    expect(refuse(s, s.args(), e.dep)).toEqual({ code: 0, texte: 'repris' });
    expect([e.repris, e.recu]).toEqual([[1], []]);
  });

  it('AM-7 : .amorcage/ sans PRET, ou un PRET d’un autre commit : .amorcage/ effacé, puis AM-8', () => {
    for (const pret of [undefined, json({ commit: '0'.repeat(40), source: 's', decisions: sha(LOT5) })]) {
      const s = scene();
      s.ecrire(join(s.p.contenu, '.amorcage', 'items', 'a.json'), '{}');
      if (pret !== undefined) s.ecrire(join(s.p.contenu, '.amorcage', 'PRET'), pret);
      expect(s.lancer()).toEqual({ code: 0, texte: A_BLANC });
      expect(readdirSync(s.p.contenu)).toEqual(['.amorcage']); // T1-9 : à blanc, n'écrit rien, n'efface rien
      expect(s.lancer(s.args(), reelle(dossierDeVerrou())).code).toBe(0); // l'écriture réelle l'efface, sous le verrou, puis amorce
      expect(existsSync(join(s.p.contenu, '.amorcage'))).toBe(false);
    }
  });

  it('AM-8 : destinations absentes ; le plan, le registre et les fichiers de publication vont à l’écriture, le rapport compte', () => {
    const s = scene();
    const journaux = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    const ligne = { le: '2026-11-20T10:00:01.000Z', etape: 'reunion', sourceId: 's', etat: 'ok' };
    writeFileSync(join(journaux, 'adresses.jsonl'), [{ ...ligne, cle: TMDB, url: TMDB, oeuvre: 'i1' }, { ...ligne, cle: 'https://a.example/x', url: 'https://a.example/x', oeuvre: 'i3' }].map(json).join(''));
    const r = refuse(s, s.args({ '--journaux': journaux }));
    expect(r).toEqual({ code: 0, texte: `${A_BLANC} ; journaux : 2 lignes, dont 1 sans lien de l’œuvre, 0 ligne coupée` });
    const e = espion();
    expect(refuse(s, s.args({ '--journaux': journaux }), e.dep)).toEqual({ code: 0, texte: 'écrit' });
    const [c] = e.recu;
    expect([...c.plan.apres]).toEqual([['items/s/i1.json', { ...(fiche('i1') as object), links: [{ ...LIEN, etat: 'ok', verifieLe: '2026-11-20T10:00:01.000Z' }] }]]);
    expect(c.publication).toEqual([[join(s.p.publication, 'retraits-episodes.json'), RETRAITS], [join(s.p.publication, 'deja-publies.json'), DEJA]]);
    expect([[...c.registre.registre.ids.keys()], c.cle]).toEqual([['i1', 'i2', 'i3'], { ...s.cle, journaux: sha(readFileSync(join(journaux, 'adresses.jsonl'))) }]);
  });

  it('A-3 (N-3) : le rapport nomme les œuvres qui perdent un lien de la V1, dix au plus, et se tait sans perte', () => {
    const s = scene();
    const e = espion();
    refuse(s, s.args(), e.dep);
    const [c] = e.recu;
    expect(c.plan.liensPerdus).toEqual([]);
    expect(rapport(c)).toBe(A_BLANC);
    const avec = (liensPerdus: string[]) => rapport({ ...c, plan: { ...c.plan, liensPerdus } });
    expect(avec(['i1'])).toBe(A_BLANC.replace(' liens ; 2 citations', ' liens ; 1 œuvre perd un lien de la V1 (décision du lot 5 ou lien que le modèle écarte) : i1 ; 2 citations'));
    expect(avec(Array.from({ length: 11 }, (_, i) => `o${i + 1}`))).toContain(
      ' liens ; 11 œuvres perdent un lien de la V1 (décision du lot 5 ou lien que le modèle écarte) : o1, o2, o3, o4, o5, o6, o7, o8, o9, o10 ; 2 citations',
    );
  });

  it('AM-8 : <contenu> vide, fichiers de publication égaux à l’octet, mêmes vignettes, journal des identifiants vide : 0', () => {
    const s = scene();
    mkdirSync(s.p.contenu);
    s.ecrire(join(s.p.publication, 'retraits-episodes.json'), RETRAITS);
    s.ecrire(join(s.p.publication, 'deja-publies.json'), DEJA);
    s.ecrire(join(s.p.vignettes, VIGNETTE), PNG);
    s.ecrire(join(s.p.sortie, 'publication', 'evenements-identifiants.jsonl'), '');
    expect(refuse(s)).toEqual({ code: 0, texte: A_BLANC });
  });

  it('AM-9 : un fichier de --publication différent, une vignette en plus, en moins ou autre : 1, nommé, rien d’écrit, avec le remède d’A-7', () => {
    const cas: [(s: ReturnType<typeof scene>) => void, (s: ReturnType<typeof scene>) => string][] = [
      [(s) => s.ecrire(join(s.p.publication, 'retraits-episodes.json'), json({ v: 1, source: 's', jusqua: 0, episodes: {} })), (s) => `${join(s.p.publication, 'retraits-episodes.json')} : diffère de ce que l’amorçage écrit${RETIRER}`],
      [(s) => s.ecrire(join(s.p.publication, 'deja-publies.json'), json({ v: 1, source: 's', jusqua: 0, guids: [] })), (s) => `${join(s.p.publication, 'deja-publies.json')} : diffère de ce que l’amorçage écrit${RETIRER}`],
      [(s) => (s.ecrire(join(s.p.vignettes, VIGNETTE), PNG), s.ecrire(join(s.p.vignettes, 'autre.png'), PNG)), (s) => `${s.p.vignettes} : en plus autre.png${RETIRER}`],
      [(s) => s.ecrire(join(s.p.vignettes, 'autre.png'), PNG), (s) => `${s.p.vignettes} : en plus autre.png ; en moins ${VIGNETTE}${VIDER_VIGNETTES}`],
      [(s) => s.ecrire(join(s.p.vignettes, VIGNETTE), Buffer.from('x')), (s) => `${s.p.vignettes} : autre contenu ${VIGNETTE}${RETIRER}`],
    ];
    for (const [poser, message] of cas) {
      const s = scene();
      poser(s);
      const r = refuse(s);
      expect([r.code, r.texte]).toEqual([1, message(s)]);
    }
  });

  it('IMP-C1 et C2 : un refus de la vue, un registre qui ne compte pas les fiches : 1, rien d’écrit', () => {
    const conflit = scene({ ...CORPUS, 'src/content/recos/s/ubm-2.json': json(carte('ubm-2', { links: [{ ...LIEN, ethics: 'indie' }] })) });
    const vue = refuse(conflit);
    expect([vue.code, vue.texte]).toEqual([1, expect.stringMatching(/^le plan refuse : liens à trancher \(lot 5\) sur i1 : .* ; rien n’est écrit$/)]);
    const s = scene();
    const registre = (ids: string[]): Lancer => (_c, args) => {
      const dossier = args[args.indexOf('--contenu') + 1];
      writeFileSync(join(dossier, 'registre-oeuvres.json'), json({ schemaVersion: 1, source: 's', jusqua: 0, ids: Object.fromEntries(ids.map((i) => [i, { etat: 'vivant', cles: [] }])) }));
      return { status: 0, signal: null, stdout: '{"vivants":2,"fusionnes":0,"supprimes":0,"retires":0}\n', stderr: '' };
    };
    const r = refuse(s, s.args(), { fils: { lancer: registre(['i1', 'i2', 'i9']) } });
    expect([r.code, r.texte]).toEqual([1, 'le registre ne compte pas les fiches du commit : vivants sans fiche : i9 ; fiches sans vivant : i3 ; rien n’est écrit']);
  });
});


describe('A6c-1 : l’étape 4 (§ 4.1.2), sous le verrou de la chaîne', () => {
  it('A6c-1 : la commande se lance directement par Node, sans compilation (usage : 2)', () => {
    const commande = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'amorcer.ts');
    const r = spawnSync(process.execPath, [commande], { encoding: 'utf8' });
    expect([r.status, r.stderr.split(/\r?\n/)[0]]).toEqual([2, '--depot-v1 manque']);
  });

  it('IMP-T7, moitié : l’étape 4 sur le même commit dans deux dossiers écrit deux .amorcage/ égaux à l’octet, et <tmp>/commit/ tel quel', () => {
    const [s, t] = [scene(), scene()];
    const commits: Record<string, string>[] = [];
    const tmps: string[] = [];
    const provisoires: Record<string, string>[] = [];
    const dep = reelle(dossierDeVerrou(), (_o, _c, l) => void (commits.push(fichiersDe(join(l.tmp, 'commit'))), tmps.push(l.tmp), provisoires.push(fichiersDe(l.provisoire))));
    expect([s.lancer(s.args(), dep), t.lancer(t.args(), dep)]).toEqual([{ code: 0, texte: FAIT }, { code: 0, texte: FAIT }]);
    const [avant, apres] = provisoires;
    expect(apres).toEqual(avant);
    const { 'registre-oeuvres.json': registre, ...corpus } = apres;
    expect(corpus).toEqual(CONTENU_AMORCE);
    expect(JSON.parse(registre)).toMatchObject({ jusqua: 0, ids: { i1: { etat: 'vivant' }, i2: { etat: 'vivant' }, i3: { etat: 'vivant' } } });
    const commit = { ...Object.fromEntries(Object.entries(DU_COMMIT).map(([c, v]) => [`content/${c}`, v])), [`vignettes/${VIGNETTE}`]: latin1(PNG) };
    expect(commits).toEqual([commit, commit]);
    expect([tmps.length, tmps.some(existsSync)]).toEqual([2, false]);
  });

  it('A6c-1 : le verrou de la chaîne tenu ailleurs : 1, rien d’écrit, pas même l’effacement d’AM-7', () => {
    const s = scene();
    poserDestinations(s);
    s.ecrire(join(s.p.contenu, '.amorcage', 'items', 's', 'i1.json'), 'ancien provisoire, sans PRET');
    const verrou = dossierDeVerrou();
    const rendre = verrouDeLaChaine({ script: [VERROU_ISOLE, verrou] })();
    try {
      const r = refuse(s, s.args(), reelle(verrou));
      expect([r.code, r.texte]).toEqual([1, expect.stringMatching(/^le verrou de la chaîne est tenu ailleurs \(Un autre script pipeline tourne déjà .*\) : attendre que la chaîne ou la relecture finisse ; rien n’est écrit$/)]);
    } finally {
      rendre();
    }
  });

  it('A6c-1, IMP-C3 (F17) : une fiche qui ne se réécrirait pas à l’identique : 1, avant toute écriture', () => {
    const s = scene({ ...CORPUS, 'src/content/items/s/i1.json': json(fiche('i1')).replace('{', '{ ') }, true);
    const r = refuse(s, s.args(), reelle(dossierDeVerrou()));
    expect([r.code, r.texte]).toEqual([1, 'IMP-C3 : 1 fiche ne se réécrirait pas à l’identique (format inattendu) : items/s/i1.json ; rien n’est écrit']);
  });

  it('A6c-1 : un refus après l’écriture de .amorcage/ (l’étape 5) l’efface, efface <tmp>, et laisse <contenu>, --publication et --vignettes intacts', () => {
    const s = scene();
    poserDestinations(s);
    const vus: boolean[] = [];
    let tmp = '';
    const rouge: Etape5 = (_o, _c, l) => {
      vus.push(existsSync(join(l.provisoire, 'registre-oeuvres.json')), existsSync(join(l.tmp, 'commit', 'content', 'items', 's', 'i1.json')));
      tmp = l.tmp;
      throw new RefusAmorcage('IMP-C4 : les deux exports diffèrent', 1);
    };
    expect(refuse(s, s.args(), reelle(dossierDeVerrou(), rouge))).toEqual({ code: 1, texte: 'IMP-C4 : les deux exports diffèrent' });
    expect([vus, existsSync(tmp)]).toEqual([[true, true], false]);
  });
});

const sansProvisoire = (r: [string, string][]): [string, string][] => r.filter(([c]) => !c.startsWith(join('contenu', '.amorcage')));

describe('A6c-2a : PRIMP-D25, puis les étapes 6 et 7 (§ 4.1.2)', () => {
  it('PRIMP-D25 : un --sortie-chaine qui n’est pas le dossier du verrou de la chaîne : 2, avant toute lecture ; le même dossier écrit autrement est admis', () => {
    const s = scene();
    const ailleurs = join(dirname(s.p.sortie), 'ailleurs');
    const absent = join(dirname(s.p.sortie), 'absent'); // un clone absent : le refus vient avant AM-1, la première lecture
    const r = refuse(s, s.args({ '--sortie-chaine': ailleurs, '--depot-v1': absent }));
    expect([r.code, r.texte]).toEqual([2, `--sortie-chaine : ${ailleurs} n’est pas ${s.p.sortie}, le dossier du verrou de la chaîne (le tools/output du dépôt qui lance la commande, PRIMP-D25) : lancer la commande depuis le dépôt de la chaîne, avec ce dossier ; rien n’est lu`]);
    const outils = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'output');
    const dits: string[] = [];
    expect(principal(s.args({ '--depot-v1': absent }), { dire: (t) => dits.push(t) })).toBe(2); // sans injection : le tools/output du dépôt
    expect(dits).toEqual([expect.stringContaining(` n’est pas ${outils}, le dossier du verrou`)]);
    expect(s.lancer(s.args({ '--sortie-chaine': join(s.p.sortie, 'x', '..') })).code).toBe(0);
    // Un lien vers le dossier du verrou : les options arrivent résolues, seul le chemin réel le reconnaît.
    const t = scene();
    const lien = join(dirname(t.p.sortie), 'lien-vers-la-sortie');
    mkdirSync(t.p.sortie, { recursive: true }); // un lien vers un dossier absent ne se résout pas
    symlinkSync(t.p.sortie, lien, 'junction');
    expect(t.lancer(t.args({ '--sortie-chaine': lien })).code).toBe(0);
  });

  it('étapes 6 et 7 : PRET (commit, source, décisions, empreinte, œuvres de D27), puis --publication et --vignettes écrits, avant le premier déplacement de l’étape 8', () => {
    const s = scene();
    expect(() => s.lancer(s.args(), reelle(dossierDeVerrou(), () => ({ empreinte: 'f'.repeat(64), d27: ['i1'] }), arretAu(4)))).toThrow('arrêt simulé au renommage n° 4');
    expect(readFileSync(join(s.p.contenu, '.amorcage', 'PRET'), 'utf8')).toBe(`{"commit":"${s.commit}","d27":["i1"],"decisions":"${sha(LOT5)}","empreinte":"${'f'.repeat(64)}","journaux":null,"source":"s"}\n`);
    expect([fichiersDe(s.p.publication), fichiersDe(s.p.vignettes), readdirSync(s.p.contenu)])
      .toEqual([{ 'deja-publies.json': DEJA, 'retraits-episodes.json': RETRAITS }, { [VIGNETTE]: latin1(PNG) }, ['.amorcage']]);
    // L'empreinte de PRET passe à AMORCAGE.json par la reprise, qui ne rejoue pas l'étape 5.
    expect(s.lancer(s.args(), reelle(dossierDeVerrou())).texte).toMatch(new RegExp(` ; amorçage fait : .* ; rien de public ne change \\(empreinte ${'f'.repeat(64)}\\)$`));
    expect(JSON.parse(readFileSync(join(s.p.contenu, 'AMORCAGE.json'), 'utf8')).empreinte).toBe('f'.repeat(64));
  });

  it('F17 : AM-2, AM-5, AM-8 et AM-9 rejoués avant l’étape 7 ; un rejeu rouge efface .amorcage/ et n’écrit rien d’autre', () => {
    const cas: [string, (s: ReturnType<typeof scene>) => void, (s: ReturnType<typeof scene>) => string][] = [
      ['AM-2', (s) => s.ecrire(cheminIdentifiants(s.p.sortie), '{}\n'), () => 'la V2 a déjà vécu (evenements-identifiants.jsonl non vide) : suivre § 4.1.3 du plan PR-IMPORT pour refaire l’amorçage ; rien n’est écrit'],
      ['AM-5', (s) => s.ecrire(join(s.p.contenu, 'intrus.txt'), 'x'), (s) => `destination non vide : ${s.p.contenu} porte intrus.txt sans AMORCAGE.json ; rien n’est écrit : retirer ce qui est nommé, puis relancer la commande`],
      ['AM-9, publication', (s) => s.ecrire(join(s.p.publication, 'deja-publies.json'), DEJA.replace('e2', 'e3')), (s) => `${join(s.p.publication, 'deja-publies.json')} : diffère de ce que l’amorçage écrit${RETIRER}`],
      ['AM-9, vignettes', (s) => s.ecrire(join(s.p.vignettes, 'autre.png'), PNG), (s) => `${s.p.vignettes} : en plus autre.png ; en moins ${VIGNETTE}${VIDER_VIGNETTES}`],
    ];
    for (const [ligne, casser, texte] of cas) {
      const s = scene();
      let avant: [string, string][] = [];
      const r = s.lancer(s.args(), reelle(dossierDeVerrou(), () => (casser(s), avant = sansProvisoire(s.releve()), undefined)));
      expect([ligne, r]).toEqual([ligne, { code: 1, texte: texte(s) }]);
      expect([ligne, s.releve()]).toEqual([ligne, avant]);
    }
  });

  it('F8 : le remède du message de retraits.ts (« l’amorçage le crée ») : sans retraits-episodes.json, la commande le crée, et etatDesRetraits ne le dit plus', () => {
    const s = scene();
    expect(() => etatDesRetraits(s.p.publication, 's', { essai: true })).toThrow(/^retraits-episodes\.json : absent ; l’amorçage \(node scripts\/amorcer\.ts\) le crée/);
    expect(s.lancer(s.args(), reelle(dossierDeVerrou())).code).toBe(0);
    expect(etatDesRetraits(s.p.publication, 's', { essai: true })).toEqual({ v: 1, source: 's', jusqua: 0, episodes: {} });
  });
});
