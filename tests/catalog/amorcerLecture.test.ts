/**
 * La lecture de l'amorçage (`scripts/amorcer-lecture.ts`, PR-IMPORT A6a, PRIMP-D7 du 24/11/2026) :
 * le commit de la V1 lu sans être extrait (IMP-V1 à V3), les lignes des journaux (IMP-V5) et le
 * registre (IMP-V6) rendus par les fils Python. Chaque test bâtit un vrai petit dépôt git, objet
 * par objet (`hash-object`, `update-index --cacheinfo`, `commit-tree`) : un lien symbolique ou un
 * sous-module s'y écrit sans toucher au disque, sous Windows comme sous Linux (F13).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { IMAGE_MAX } from '../../src/lib/catalog/plafonds.ts';
import type { Lancement, Lancer } from '../../src/publieur/ecrivainPython.ts';
import { cheminSur, lireCommit, lireJournaux, lireRegistreDuFils, RefusAmorcage } from '../../scripts/amorcer-lecture.ts';
import { depot, json, PNG } from './aidesAmorcer.ts';

/** Le refus levé par `f`, ou l'échec du test. */
function refus(f: () => unknown): RefusAmorcage {
  try {
    f();
  } catch (e) {
    if (e instanceof RefusAmorcage) return e;
    throw e;
  }
  throw new Error('aucun refus');
}

const CORPUS: Record<string, string | Buffer> = {
  'src/content/sources/s.json': json({ id: 's', name: 'Émission' }),
  'src/content/sources/README.md': '# pas du corpus\n',
  'src/content/episodes/s/e1.json': json({ guid: 'e1', sourceId: 's' }),
  'src/content/recos/s/r1.json': json({ id: 'r1', episodeGuid: 'e1' }),
  'src/content/mentions/s/m1.json': json({ id: 'm1', itemId: 'i1' }),
  // CRLF et accents : rendus à l'octet (F13) ; `a/b.json` avant `a.json`, comme le parcours de `lireCorpus`.
  'src/content/items/s/a.json': '{"id":"i1",\r\n"title":"Été"}\r\n',
  'src/content/items/s/a/b.json': json({ id: 'i2', title: 'B' }),
  'src/content/items/__cross_stack_fixture__/x.json': json({ id: 'fixture' }),
  'src/content/mentions/s/__cross_stack_fixture__/y.json': json({ id: 'fixture' }),
  'src/content/redirections-oeuvres.json': json({ '/s/oeuvre/i9': '/s/oeuvre/i1' }),
  'public/vignettes/ep-0123456789ab.png': PNG,
};

describe('lireCommit (IMP-V1 à V3)', () => {
  it('lit le commit nommé, pas l’arbre de travail, à l’octet, et rend le corpus que lireCorpus lirait de ses fichiers', () => {
    const d = depot();
    const commit = d.commit(CORPUS);
    d.commit({ 'src/content/sources/s.json': json({ id: 's', name: 'Après' }) }); // un commit plus récent n'est pas lu
    const lu = lireCommit(d.dir, commit);
    const attendus = Object.entries(CORPUS).filter(([c]) => c.startsWith('src/content/') && c.endsWith('.json') && !c.includes('__cross_stack_fixture__'));
    expect([...lu.contenu.keys()].sort()).toEqual(attendus.map(([c]) => c.slice('src/content/'.length)).sort());
    for (const [c, v] of attendus) expect(lu.contenu.get(c.slice('src/content/'.length))).toEqual(Buffer.from(v));
    expect([...lu.vignettes]).toEqual([['ep-0123456789ab.png', PNG]]);
    expect(lu.ignores).toEqual(['src/content/sources/README.md']);
    // PRIMP-D20 : les fixtures écartées sont rendues, pour que le rapport les compte.
    expect(lu.exclus).toEqual(['src/content/items/__cross_stack_fixture__/x.json', 'src/content/mentions/s/__cross_stack_fixture__/y.json']);
    // F2 : le même corpus que `lireCorpus` sur les mêmes fichiers, ordre compris.
    const ici = mkdtempSync(join(tmpdir(), 'amorcer-lecture-disque-'));
    for (const [c, v] of Object.entries(CORPUS)) {
      if (!c.startsWith('src/content/')) continue;
      mkdirSync(dirname(join(ici, c)), { recursive: true });
      writeFileSync(join(ici, c), v);
    }
    expect(lu.corpus).toEqual(lireCorpus(join(ici, 'src', 'content')));
  });

  it('refuse un lien symbolique ou un sous-module, le chemin nommé', () => {
    const d = depot();
    for (const [mode, chemin] of [['120000', 'src/content/items/s/lien.json'], ['160000', 'src/content/items/s/module'], ['100755', 'public/vignettes/ep-0123456789ab.png']]) {
      const r = refus(() => lireCommit(d.dir, d.commit({ 'src/content/sources/s.json': json({ id: 's' }) }, [[mode, chemin]])));
      expect([r.code, r.message]).toEqual([1, `${chemin} : mode ${mode}, seul 100644 est lu`]);
    }
  });

  it('refuse un chemin hors de la liste, et neutralise un caractère de contrôle dans le message', () => {
    const d = depot();
    for (const chemin of ['src/content/autre/x.json', 'src/content/x.json', 'public/vignettes/d/ep-0123456789ab.png']) {
      const r = refus(() => lireCommit(d.dir, d.commit({ [chemin]: json({ id: 'x' }) })));
      expect([r.code, r.message]).toEqual([1, `${chemin} : chemin hors de ceux que l’amorçage copie`]);
    }
    const r = refus(() => lireCommit(d.dir, d.commit({ 'src/content/items/s/a\tb\u001b.json': json({ id: 'x' }) })));
    expect([r.code, r.message]).toEqual([1, 'src/content/items/s/a?b?.json : chemin non sûr']);
    const blob = execFileSync('git', ['-C', d.dir, 'hash-object', '-w', '--stdin'], { input: '{}', encoding: 'utf8' }).trim();
    const brut = Buffer.concat([Buffer.from(`100644 ${blob}\tsrc/content/items/s/`), Buffer.from([0xff]), Buffer.from('.json\n')]);
    const u = refus(() => lireCommit(d.dir, d.commit({}, [], brut)));
    expect([u.code, u.message]).toEqual([1, 'un chemin du commit n’est pas de l’UTF-8']);
  });

  it('cheminSur refuse « .. », un chemin absolu, un caractère de contrôle', () => {
    expect(['src/content/items/s/a.json', 'public/vignettes/ep-0123456789ab.png'].map(cheminSur)).toEqual([true, true]);
    expect(['src/content/../x.json', '/src/content/a.json', 'C:/a.json', 'src/content/a\u007f.json', 'src//a.json'].map(cheminSur)).toEqual([false, false, false, false, false]);
  });

  it('refuse une vignette au nom hors format, au-delà d’IMAGE_MAX, ou qui n’est pas une image', () => {
    const d = depot();
    const cas: [string, Buffer, string][] = [
      ['vignette.png', PNG, 'nom hors du format des vignettes'],
      ['ep-0123456789ab.png', Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX + 1 - PNG.length)]), `${IMAGE_MAX + 1} octets, au-delà de ${IMAGE_MAX}`],
      ['ep-0123456789ab.png', Buffer.from('<svg/>'), 'ni WebP, ni JPEG, ni PNG à ses premiers octets'],
    ];
    for (const [nom, octets, motif] of cas) {
      const r = refus(() => lireCommit(d.dir, d.commit({ [`public/vignettes/${nom}`]: octets })));
      expect([r.code, r.message]).toEqual([1, `public/vignettes/${nom} : ${motif}`]);
    }
  });

  it('refuse un fichier illisible, au-delà d’1 Mio, sans identifiant, en double ou hors format, par les règles de lecture d’analyser', () => {
    const d = depot();
    const cas: [Record<string, string>, string][] = [
      [{ 'src/content/sources/s.json': '{"id":' }, 'sources : fichier illisible : sources/s.json'],
      [{ 'src/content/sources/s.json': json({ id: 's', name: 'x'.repeat(1024 * 1024) }) }, 'sources : fichier illisible : sources/s.json'],
      [{ 'src/content/sources/s.json': json({ name: 's' }) }, 'sources : fichier sans identifiant : sources/s.json'],
      [{ 'src/content/sources/s.json': json({ id: 's' }), 'src/content/sources/t.json': json({ id: 's' }) }, 'sources : identifiant porté par plusieurs fichiers : s'],
      [{ 'src/content/sources/s.json': json({ id: 'S S' }) }, 'sources : identifiant hors de son format fermé : S S'],
    ];
    for (const [fichiers, message] of cas) {
      const r = refus(() => lireCommit(d.dir, d.commit(fichiers)));
      expect([r.code, r.message]).toEqual([1, message]);
    }
  });

  it('rend 2 pour un commit abrégé, HEAD, ou absent du clone, sans rien lire', () => {
    const d = depot();
    const commit = d.commit({ 'src/content/sources/s.json': json({ id: 's' }) });
    for (const c of ['HEAD', commit.slice(0, 12), `--output=${commit}`]) expect([refus(() => lireCommit(d.dir, c)).code, refus(() => lireCommit(d.dir, c)).message]).toEqual([2, `commit : 40 hexadécimaux attendus, pas « ${c} »`]);
    const r = refus(() => lireCommit(d.dir, 'f'.repeat(40)));
    expect(r.code).toBe(2);
    expect(r.message).toMatch(/^git ls-tree : /);
  });
});

const LIGNE = { cle: 'https://a.example/x', etape: 'reunion', etat: 'ok', le: '2026-11-20T10:00:01.000Z', oeuvre: 'i1', sourceId: 's', url: 'https://a.example/x' };
const faux = (p: Partial<Lancement>): Lancer => () => ({ status: 0, signal: null, stdout: '', stderr: '', ...p });

describe('lireJournaux (IMP-V5)', () => {
  it('rend les lignes de la source, validées par le fils Python', () => {
    const dossier = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    writeFileSync(join(dossier, 'adresses.jsonl'), [LIGNE, { ...LIGNE, sourceId: 't' }].map(json).join('') + '{"coupée');
    expect(lireJournaux(dossier, 's')).toEqual({ lignes: [LIGNE], sautees: 1 });
  });

  it('une ligne invalide refuse par son numéro, jamais son contenu', () => {
    const dossier = mkdtempSync(join(tmpdir(), 'amorcer-journaux-'));
    writeFileSync(join(dossier, 'adresses.jsonl'), json({ ...LIGNE, etat: 'secret-du-journal' }) + json(LIGNE));
    const r = refus(() => lireJournaux(dossier, 's'));
    expect([r.code, r.message]).toEqual([1, 'les journaux de liens : adresses.jsonl, ligne 1 : hors du schéma']);
  });

  it('une sortie hors schéma ou d’une autre source lève 1 sans la citer ; un fils en panne lève 2', () => {
    const cas: [Partial<Lancement>, number, string][] = [
      [{ stdout: json({ lignes: [{ ...LIGNE, sourceId: 't', url: 'https://secret.example' }], sautees: 0 }) }, 1, 'les journaux de liens : sortie hors du schéma attendu'],
      [{ stdout: json({ lignes: [{ ...LIGNE, url: 'https://secret.example', autre: 1 }], sautees: 0 }) }, 1, 'les journaux de liens : sortie hors du schéma attendu'],
      [{ stdout: 'https://secret.example' }, 1, 'les journaux de liens : sortie hors du schéma attendu'],
      [{ status: 2, stderr: 'trace\ndossier des journaux absent : d\n' }, 2, 'les journaux de liens : dossier des journaux absent : d'],
      [{ status: null, signal: 'SIGKILL' }, 2, 'les journaux de liens : arrêté (SIGKILL)'],
      [{ status: null, error: new Error('spawn python ENOENT') }, 2, 'les journaux de liens : ne se lance pas ou ne finit pas : spawn python ENOENT'],
      [{ status: 3, stdout: 'https://secret.example' }, 2, 'les journaux de liens : code 3 inconnu'],
    ];
    for (const [p, code, message] of cas) {
      const r = refus(() => lireJournaux('d', 's', { lancer: faux(p) }));
      expect([r.code, r.message]).toEqual([code, message]);
    }
  });
});

describe('lireRegistreDuFils (IMP-V6)', () => {
  it('rend le registre écrit par le fils Python, lu par lireRegistre, et ses octets', () => {
    const d = depot();
    const commit = d.commit({ 'src/content/items/s/i1.json': json({ id: 'i1', title: 'Un', type: 'film' }) });
    const dossier = mkdtempSync(join(tmpdir(), 'amorcer-registre-'));
    const lu = lireRegistreDuFils({ depot: d.dir, source: 's', commit, dossier });
    expect(lu.registre.source).toBe('s');
    expect([...lu.registre.ids.keys()]).toEqual(['i1']);
    expect(lu.registre.ids.get('i1')?.etat).toBe('vivant');
    expect(lu.comptes).toEqual({ vivants: 1, fusionnes: 0, supprimes: 0, retires: 0 });
    expect(lu.octets).toEqual(readFileSync(join(dossier, 'registre-oeuvres.json')));
  });

  it('un registre d’une autre source, un refus du fils ou un fichier absent lève', () => {
    const dossier = mkdtempSync(join(tmpdir(), 'amorcer-registre-'));
    const ecrit = (texte: string): Lancer => () => {
      writeFileSync(join(dossier, 'registre-oeuvres.json'), texte);
      return { status: 0, signal: null, stdout: '{"vivants":0,"fusionnes":0,"supprimes":0,"retires":0}\n', stderr: '' };
    };
    const o = { depot: 'd', source: 's', commit: 'f'.repeat(40), dossier };
    const autre = refus(() => lireRegistreDuFils({ ...o, lancer: ecrit(json({ schemaVersion: 1, source: 't', ids: {}, jusqua: 0 })) }));
    expect([autre.code, autre.message]).toEqual([1, 'le registre des identifiants : le registre est celui de la source « t », pas de « s »']);
    const horsSchema = refus(() => lireRegistreDuFils({ ...o, lancer: () => { writeFileSync(join(dossier, 'registre-oeuvres.json'), json({ schemaVersion: 1, source: 's', ids: {}, jusqua: 0 })); return { status: 0, signal: null, stdout: '{"vivants":"x"}\n', stderr: '' }; } }));
    expect([horsSchema.code, horsSchema.message]).toEqual([1, 'le registre des identifiants : les comptes du fils sont hors du schéma attendu']);
    const clone = refus(() => lireRegistreDuFils({ ...o, lancer: faux({ status: 1, stderr: 'd est un clone superficiel : le registre refuse de se calculer\n' }) }));
    expect([clone.code, clone.message]).toEqual([1, 'le registre des identifiants : d est un clone superficiel : le registre refuse de se calculer']);
    const absent = refus(() => lireRegistreDuFils({ ...o, dossier: join(dossier, 'absent'), lancer: faux({}) }));
    expect(absent.code).toBe(2);
    expect(absent.message).toMatch(/^le registre des identifiants : registre-oeuvres\.json illisible après le fils : /);
  });
});
