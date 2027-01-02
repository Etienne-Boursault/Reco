/**
 * Les aides de BOUT-1 (`tests/ssr/bout1Aides.mjs`), sans build ni base : les
 * constats de la revue 1 de PR-04c (M1, F1 à F4, F6) que le script ne peut pas
 * montrer à chaque passage ; depuis PR-07-3b, BOUT-A : la fabrique des envois
 * scellés de BOUT-1, jugée par le vrai guichet, et la comparaison des corps de
 * COPIE-B, sans normalisation. Le temps est simulé (F15).
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AGE_SANS_PID, cheminMutation, cleDeTest, corpsDifferents, corpsLot, corpsPremiere, creerNettoyages, delierNodeModules, echangeEnContinu, ecrirePid,
  environnementBuild, estAbandonne, estFini, interroger, jugerCacheE, lierNodeModules, nomsInterdits, pidVivant, publicationsSuivantes, requeteScellee,
  retirerCopiesRestees, validerRegistre, verdictN1,
} from '../ssr/bout1Aides.mjs';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { lirePublication } from '../../src/server/publication/configuration.ts';
import type { Refus } from '../../src/server/publication/refus.ts';
import { citationL, episodeL, lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';
import { contexte, issue, recevoir, requete } from '../server/publication/aidesGuichet.ts';

const dossiers: string[] = [];
afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});
const temporaire = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'aides-bout1-'));
  dossiers.push(d);
  return d;
};

/** Une horloge simulée : `attendre` avance le temps et rend la main un tour de boucle ; `jusqua` attend un instant donné. */
function horloge() {
  let t = 0;
  const tour = () => new Promise<void>((fini) => setImmediate(fini));
  const jusqua = async (instant: number) => {
    while (t < instant) await tour();
  };
  return { maintenant: () => t, attendre: async (ms: number) => { t += ms; await tour(); }, jusqua };
}

describe('F3 : l’environnement du build, en liste blanche', () => {
  it('ne garde que les noms admis, sans la casse, et jamais MARIADB_* ni RECO_BDD_* ; le test ne lit aucune valeur', () => {
    const env = { Path: 'p', SystemRoot: 's', SITE_URL: 'u', RECO_ARBITRAGES: 'a', MARIADB_PASSWORD: 'x', RECO_BDD_TEST_MOT_DE_PASSE: 'x', RECO_BDD_HOTE: 'x', RECO_MATRIX_TOKEN: 'x', AUTRE: 'x' };
    const sortie = environnementBuild(env, { RECO_TEST_ROUTES: '1' });
    expect(Object.keys(sortie).sort()).toEqual(['Path', 'RECO_TEST_ROUTES', 'SITE_URL', 'SystemRoot']);
    expect(nomsInterdits(sortie)).toEqual([]);
    expect(nomsInterdits(env)).toEqual(['MARIADB_PASSWORD', 'RECO_BDD_HOTE', 'RECO_BDD_TEST_MOT_DE_PASSE']);
  });
});

describe('F1 et F6 : l’état de l’enfant, le verdict de la n+1', () => {
  it('un enfant tué par un signal est fini, même sans code de sortie', () => {
    expect([estFini({ exitCode: null, signalCode: 'SIGTERM' }), estFini({ exitCode: 0, signalCode: null }), estFini({ exitCode: null, signalCode: null })]).toEqual([true, true, false]);
  });

  it('distingue « vue à temps », « vue au-delà de 5 s » et « jamais vue »', () => {
    expect(verdictN1(1574, 5_000)).toEqual({ ok: true, message: 'n+1 vue 1574 ms après sa pose, sans redémarrage' });
    expect(verdictN1(6200, 5_000)).toEqual({ ok: false, message: 'n+1 vue après 6200 ms, au-delà de 5 s' });
    expect(verdictN1(undefined, 5_000)).toEqual({ ok: false, message: 'n+1 jamais vue en 5 s, sans redémarrage' });
  });
});

describe('M1 : la boucle des requêtes pendant la pose', () => {
  const base = { numeros: [7, 8], min: 40, delaiMax: 5_000, borne: 60_000 };

  it('une pose en panne arrête la boucle et relance son erreur, sans exception orpheline', async () => {
    const h = horloge();
    let appels = 0;
    const panne = new Error('la base est tombée pendant la pose');
    const issue = echangeEnContinu({ ...base, ...h, interroger: async () => { appels += 1; return { numero: 7 }; }, poser: async () => { await h.jusqua(100); throw panne; } });
    await expect(issue).rejects.toBe(panne);
    expect(appels).toBeGreaterThan(0);
    expect(h.maintenant()).toBeLessThan(1_000);
  });

  it('une pose qui ne finit jamais s’arrête à la borne absolue', async () => {
    const h = horloge();
    const issue = echangeEnContinu({ ...base, ...h, interroger: async () => ({ numero: 7 }), poser: () => new Promise(() => {}) });
    await expect(issue).rejects.toThrow("la n+1 n'est pas posée après 60 s");
    expect(h.maintenant()).toBe(60_000);
  });

  it('une n+1 vue : compte les réponses par numéro, les fautes, le délai depuis la pose', async () => {
    const h = horloge();
    const r = await echangeEnContinu({
      ...base, ...h, poser: () => h.jusqua(300),
      interroger: async () => (h.maintenant() >= 1_300 ? { numero: 8 } : h.maintenant() === 500 ? { faute: 'mélange' } : { numero: 7 }),
    });
    // Posée à 300 ; la première réponse sur 8 part à 1 300 et se lit au tour suivant, 50 ms plus tard.
    expect(r.premier).toBe(1_050);
    expect(r.fautes).toEqual(Array(10).fill('mélange'));
    expect(r.vus[7]).toBeGreaterThan(0);
    expect(r.vus[8]).toBeGreaterThan(0);
    expect(r.lancees).toBeGreaterThanOrEqual(40);
  });
});

describe('F4 : le correctif d’une mutation', () => {
  it('se résout depuis la racine du dépôt ; un chemin absolu reste le même', () => {
    const racine = temporaire();
    expect(cheminMutation(racine, 'a/b.patch')).toBe(join(racine, 'a', 'b.patch'));
    expect(cheminMutation(racine, join(racine, 'x.patch'))).toBe(join(racine, 'x.patch'));
  });
});

describe('F2 et M1 : le node_modules de la copie, et les copies restées', () => {
  function depotFactice(): string {
    const d = temporaire();
    mkdirSync(join(d, 'node_modules', 'paquet'), { recursive: true });
    writeFileSync(join(d, 'node_modules', 'paquet', 'index.js'), 'x');
    writeFileSync(join(d, 'node_modules', '.package-lock.json'), '{}');
    for (const cache of ['.astro', '.vite', '.vite-temp', '.vitest-cache', '.bin']) mkdirSync(join(d, 'node_modules', cache));
    writeFileSync(join(d, 'node_modules', '.astro', 'data-store.json'), 'du dépôt');
    return d;
  }

  it('lie chaque entrée sauf les cachées, .bin compris ; ce que la copie écrit dans ses caches ne touche pas le dépôt ; le retrait laisse le dépôt intact', () => {
    const depot = depotFactice();
    const copie = join(temporaire(), 'node_modules');
    lierNodeModules(join(depot, 'node_modules'), copie);
    expect(readdirSync(copie).sort()).toEqual(['.bin', 'paquet']);
    expect(lstatSync(join(copie, 'paquet')).isSymbolicLink()).toBe(true);
    mkdirSync(join(copie, '.astro'));
    writeFileSync(join(copie, '.astro', 'data-store.json'), 'de la copie');
    expect(readFileSync(join(depot, 'node_modules', '.astro', 'data-store.json'), 'utf8')).toBe('du dépôt');
    delierNodeModules(copie);
    expect(existsSync(copie)).toBe(false);
    expect(readFileSync(join(depot, 'node_modules', 'paquet', 'index.js'), 'utf8')).toBe('x');
  });

  /** Un dossier de passage : le nom, `depot/.git` en fichier, et un pid s'il est donné. */
  function passage(tmp: string, nom: string, pid?: number): string {
    const d = join(tmp, nom);
    mkdirSync(join(d, 'depot'), { recursive: true });
    writeFileSync(join(d, 'depot', '.git'), 'gitdir: ailleurs\n');
    if (pid !== undefined) ecrirePid(d, pid);
    return d;
  }
  const lancerFactice = (appels: string[][]) => (_c: string, args: string[]) => {
    appels.push(args);
    return { code: 0 };
  };

  it('retire la copie d’un passage fini, lien d’abord, puis demande à git de l’oublier ; le reste du dossier n’est pas touché', () => {
    const depot = depotFactice();
    const tmp = temporaire();
    const mort = passage(tmp, 'bout1-Abc123', 41);
    lierNodeModules(join(depot, 'node_modules'), join(mort, 'depot', 'node_modules'));
    mkdirSync(join(tmp, 'autre'));
    const appels: string[][] = [];
    const retires = retirerCopiesRestees(depot, tmp, lancerFactice(appels), { vivant: () => false });
    expect(retires).toEqual([mort]);
    expect(readdirSync(tmp)).toEqual(['autre']);
    expect(appels).toEqual([['worktree', 'remove', '--force', join(mort, 'depot')], ['worktree', 'prune']]);
    expect(readFileSync(join(depot, 'node_modules', 'paquet', 'index.js'), 'utf8')).toBe('x');
  });

  it('tour 2, point 1 : garde le passage vivant d’une autre session, un nom qui ressemble, un dossier sans copie, et un dossier récent sans pid', () => {
    const tmp = temporaire();
    const vivant = passage(tmp, 'bout1-Viv456', 42);
    const ressemble = passage(tmp, 'bout1-mes-notes', 41);
    const sansCopie = join(tmp, 'bout1-Sans78');
    mkdirSync(join(sansCopie, 'depot', '.git'), { recursive: true });
    const recent = passage(tmp, 'bout1-Rec901');
    const appels: string[][] = [];
    const options = { vivant: (pid: number) => pid === 42, maintenant: () => Date.now() };
    expect(retirerCopiesRestees(tmp, tmp, lancerFactice(appels), options)).toEqual([]);
    expect(readdirSync(tmp).sort()).toEqual([basename(ressemble), basename(recent), basename(sansCopie), basename(vivant)].sort());
    expect(estAbandonne(recent, { maintenant: () => Date.now() + AGE_SANS_PID + 60_000 })).toBe(true);
    expect(estAbandonne(join(tmp, 'absent-Xyz123'))).toBe(false);
    // Un `depot/.git` dossier n'est pas une copie de `git worktree` : gardé, même vieux.
    expect(estAbandonne(sansCopie, { maintenant: () => Date.now() + AGE_SANS_PID + 60_000 })).toBe(false);
  });

  it('pidVivant : le processus en cours vit ; un pid que personne n’a ne vit pas', () => {
    expect(pidVivant(process.pid)).toBe(true);
    expect(pidVivant(2 ** 30)).toBe(false);
    const leve = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
    expect([pidVivant(7, leve('EPERM')), pidVivant(7, leve('ESRCH'))]).toEqual([true, false]);
  });
});

describe('tour 2, point 3 : les nettoyages', () => {
  it('du dernier posé au premier, une fois ; une ressource posée après le début du nettoyage est nettoyée aussitôt ; une erreur n’arrête pas les suivants', async () => {
    const faits: string[] = [];
    const journal: string[] = [];
    const n = creerNettoyages((m: string) => journal.push(m));
    n.poser(() => { faits.push('a'); });
    n.poser(() => { throw new Error('panne'); });
    n.poser(async () => { faits.push('c'); n.poser(() => { faits.push('posé pendant'); }); });
    const un = n.nettoyer();
    expect(n.nettoyer()).toBe(un);
    await un;
    n.poser(() => { faits.push('posé après'); });
    await n.nettoyer();
    // Posée pendant le nettoyage, la ressource est la plus récente : elle passe avant celles d'avant elle.
    expect(faits).toEqual(['c', 'posé pendant', 'a', 'posé après']);
    expect(journal).toEqual(['[BOUT-1] nettoyage : panne']);
  });
});

describe('tour 2, point 4 : interroger', () => {
  const corps = (numero: number) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ numero, vus: ['7-e'], comptes: { a: 1 } }) });
  const attendus = [{ numero: 7, empreinte: 'e', comptes: { a: 1 } }];

  it('passe un signal de coupure à fetch ; un fetch coupé rejette avec son message, que la boucle compte en faute sans s’arrêter', async () => {
    let signal: unknown;
    const r = await interroger('http://x', attendus, { collections: ['a'], fetchImpl: async (_u: string, o: { signal: unknown }) => { signal = o.signal; return corps(7) as never; } });
    expect(r).toEqual({ numero: 7 });
    expect(signal).toBeInstanceOf(AbortSignal);
    const coupe = interroger('http://x', attendus, { collections: ['a'], fetchImpl: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); } });
    await expect(coupe).rejects.toThrow('timeout');
    const h = horloge();
    let i = 0;
    const res = await echangeEnContinu({
      numeros: [7, 8], min: 40, delaiMax: 5_000, borne: 60_000, ...h, poser: () => h.jusqua(100),
      interroger: () => {
        i += 1;
        return i === 3 ? Promise.reject(new Error('The operation was aborted due to timeout')) : Promise.resolve({ numero: h.maintenant() >= 500 ? 8 : 7 });
      },
    });
    expect(res.fautes).toEqual(['The operation was aborted due to timeout']);
    expect(res.vus[8]).toBeGreaterThan(0);
  });
});

describe('tour 2, point 5 : F6 de bout en bout de la boucle', () => {
  it('une première réponse de n+1 arrivée après delaiMax donne « vue après X ms, au-delà de 5 s »', async () => {
    const h = horloge();
    const r = await echangeEnContinu({
      numeros: [7, 8], min: 40, delaiMax: 5_000, borne: 60_000, ...h, poser: () => h.jusqua(300),
      // La requête partie à 5 250 (4 950 ms après la pose) répond n+1, mais 400 ms plus tard.
      interroger: async () => {
        if (h.maintenant() !== 5_250) return { numero: 7 };
        await h.attendre(400);
        return { numero: 8 };
      },
    });
    expect(r.premier).toBeGreaterThan(5_000);
    expect(verdictN1(r.premier, 5_000)).toEqual({ ok: false, message: `n+1 vue après ${r.premier} ms, au-delà de 5 s` });
  });
});

describe('CACHE-E (plan PR-06 § 6.4, F16) : les publications n+2 et n+3, et le jugement d’un /search.json?p=', () => {
  it('publicationsSuivantes : chacune un épisode de plus que la précédente, sur le schéma de la n+1, numéros et empreintes distincts', () => {
    const n1 = { numero: 8, lignes: lignes({ episodes: [...lignes().episodes, episodeL('e5')] }) };
    const [n2, n3] = publicationsSuivantes(n1);
    expect([n2.numero, n3.numero]).toEqual([9, 10]);
    expect([n2.lignes.episodes.length - n1.lignes.episodes.length, n3.lignes.episodes.length - n2.lignes.episodes.length]).toEqual([1, 1]);
    expect(n3.lignes.episodes.at(-1).guid).toBe('suite-10');
    expect(new Set([empreinte(n1.lignes), n2.empreinte, n3.empreinte]).size).toBe(3);
    expect(n2.empreinte).toBe(empreinte(n2.lignes));
  });

  it('publicationsSuivantes (PR-07-3b, H17) : après une n+1 au numéro 2, les épisodes ajoutés ne reprennent la clé d’aucun épisode de la fixture', () => {
    const [, n3] = publicationsSuivantes({ numero: 2, lignes: lignes({ episodes: [...lignes().episodes, episodeL('e5')] }) });
    const guids = n3.lignes.episodes.map((e: { guid: string }) => e.guid);
    expect(new Set(guids).size).toBe(guids.length);
  });

  it('jugerCacheE : 200 immutable, le p du corps, avec ou sans e5 ; 410 no-store qui nomme la courante ; chaque écart dit', () => {
    const pub = { numero: 7, empreinte: 'abcdef01'.padEnd(64, '0'), buildId: '' };
    const corps = (p: string, e5: boolean) => Buffer.from(JSON.stringify({ publication: p, docs: e5 ? [{ url: '/un/episode/e5' }] : [] }));
    const ok = { statut: 200, cache: 'public, max-age=31536000, immutable', corps: corps('7-abcdef01.', false) };
    expect(jugerCacheE(ok, { publication: pub, avecE5: false })).toBeNull();
    expect(jugerCacheE({ ...ok, corps: corps('7-abcdef01.', true) }, { publication: pub, avecE5: false })).toMatch(/e5/);
    expect(jugerCacheE(ok, { publication: pub, avecE5: true })).toMatch(/e5/);
    expect(jugerCacheE({ ...ok, cache: 'public, max-age=0, must-revalidate' }, { publication: pub, avecE5: false })).toMatch(/immutable/);
    expect(jugerCacheE({ ...ok, corps: corps('8-01234567.', false) }, { publication: pub, avecE5: false })).toMatch(/publication/);
    const gone = { statut: 410, cache: 'no-store', corps: Buffer.from('{"erreur":"publication-indisponible","courante":"7-abcdef01."}') };
    expect(jugerCacheE(gone, { courante: pub })).toBeNull();
    expect(jugerCacheE({ ...gone, cache: null }, { courante: pub })).toMatch(/410/);
    expect(jugerCacheE(ok, { courante: pub })).toMatch(/410/);
  });
});

describe('BOUT-A (plan PR-07 § 4.3.5, § 18.6 ; PR07-D29, PR-07-3b) : la fabrique des envois scellés et la comparaison de COPIE-B', () => {
  const maintenant = Date.parse('2026-11-17T22:00:00.000Z');
  const cle = cleDeTest();
  const ctx = () => contexte({ cles: new Map([[cle.nom, cle.publique]]), remise: new Set([cle.nom]), maintenant: () => maintenant });
  const n = lignes();
  const n1 = lignes({ episodes: [...n.episodes, episodeL('e5')], oeuvres: [...n.oeuvres, oeuvreL('e')], citations: [...n.citations, citationL('c5', 'e', 'e5')] });

  it('cleDeTest : la variable déclare la clé, que la configuration du site accepte, la remise comprise', () => {
    const conf = lirePublication({ RECO_PUBLICATION_CLES: cle.variable, RECO_PUBLICATION_REMISE: cle.nom });
    expect(conf.statut === 'ok' && [[...conf.cles.keys()], [...conf.remise]]).toEqual([['bout1'], ['bout1']]);
    expect(cle.variable).toMatch(/^bout1=[A-Za-z0-9_-]{43}$/);
  });

  it('requeteScellee : un renvoi complet premiere de n puis un lot vers n+1 passent le vrai guichet et le schéma du corps, approuvés à l’heure donnée', async () => {
    const premiere = corpsPremiere(n, SRC);
    expect([premiere.motif, premiere.base.numero, premiere.apres]).toEqual(['premiere', 0, { numero: 1, empreinte: empreinte(n) }]);
    const lot = corpsLot(n, n1, premiere.apres, SRC);
    expect([lot.type, lot.apres]).toEqual(['lot', { numero: 2, empreinte: empreinte(n1) }]);
    for (const corps of [premiere, lot]) {
      const r = requeteScellee(corps, cle, maintenant);
      expect(r.chemin).toBe(`/api/_publication/${corps.type}`);
      const lu = await recevoir(requete({ 'x-reco-enveloppe': r.entetes['X-Reco-Enveloppe'], 'x-reco-sceau': r.entetes['X-Reco-Sceau'], 'content-length': String(r.corps.length) }, [r.corps]), corps.type, ctx());
      expect(issue(lu)).toBe('ok');
      const recu = lu as Exclude<typeof lu, Refus>;
      expect(recu.corps?.approbation).toMatchObject({ le: '2026-11-17T22:00:00.000Z', base: corps.base, apres: corps.apres, lotSha256: lotSha256(corps) });
      expect([recu.enveloppe.cleId, recu.enveloppe.emisLe]).toEqual(['bout1', '2026-11-17T22:00:00.000Z']);
    }
    const [a, b] = [requeteScellee(lot, cle, maintenant), requeteScellee(lot, cle, maintenant)];
    expect(a.entetes['X-Reco-Enveloppe']).not.toBe(b.entetes['X-Reco-Enveloppe']);
  });

  it('corpsLot : un lot que le constructeur bloque (un épisode sorti sans commande) lève, avec ses bloquants, jamais un corps', () => {
    const sansE1 = lignes({ episodes: n.episodes.filter((e: { guid: string }) => e.guid !== 'e1'), citations: n.citations.filter((c: { episodeGuid: string }) => c.episodeGuid !== 'e1') });
    expect(() => corpsLot(n, sansE1, { numero: 1, empreinte: empreinte(n) }, SRC)).toThrow(/^corpsLot : des bloquants \(/);
  });

  it('corpsDifferents : rien si chaque adresse rend 200 et les mêmes octets ; une date seule qui change, un statut, une adresse absente : dits', () => {
    const corps = (date: string) => ({ statut: 200, corps: Buffer.from(`{"generatedAt":"${date}","docs":[]}`) });
    const avant = { '/search.json': corps('2026-11-17T22:00:00.123Z'), '/stats/': { statut: 200, corps: Buffer.from('<p>a</p>') } };
    expect(corpsDifferents(avant, { '/search.json': corps('2026-11-17T22:00:00.123Z'), '/stats/': { statut: 200, corps: Buffer.from('<p>a</p>') } })).toEqual([]);
    expect(corpsDifferents(avant, { ...avant, '/search.json': corps('2026-11-17T23:59:59.999Z') })).toEqual(['/search.json : les corps diffèrent à l’octet 28 (« 2:00:00.123Z","docs" », puis « 3:59:59.999Z","docs" »)']);
    expect(corpsDifferents(avant, { ...avant, '/stats/': { statut: 503, corps: Buffer.from('<p>a</p>') } })).toEqual(['/stats/ : statut 200, puis 503']);
    expect(corpsDifferents({ ...avant, '/stats/': { statut: 404, corps: Buffer.from('') } }, { ...avant, '/stats/': { statut: 404, corps: Buffer.from('') } })).toEqual(['/stats/ : statut 404, puis 404']);
    expect(corpsDifferents(avant, { '/search.json': avant['/search.json'] })).toEqual(['/stats/ : statut 200, puis absente']);
    expect(corpsDifferents(avant, { ...avant, '/stats/': { statut: 200, corps: Buffer.from('<p>a</p>!') } })).toEqual(['/stats/ : les corps diffèrent à l’octet 8 («  », puis « ! »)']);
  });
});

describe('REG-2 (plan PR-06 § 6.1, PR06-D45) : validerRegistre, l’appel au validateur Python', () => {
  const faux = (r: { status?: number | null; stdout?: string; error?: Error }) => () => ({ status: null, stdout: '', stderr: '', ...r }) as never;
  it('le seul succès : code 0 et la ligne « registre valide »', () => {
    expect(validerRegistre('r.json', { script: 's.py', executer: faux({ status: 0, stdout: 'registre valide\n' }) })).toEqual({ ok: true, motif: 'registre valide' });
  });

  it('un refus (code 1), un code 0 sans sortie, un code absent ou un Python introuvable sont des échecs, avec leur motif', () => {
    expect(validerRegistre('r.json', { script: 's.py', executer: faux({ status: 1, stdout: 'registre refusé : JSON illisible' }) }))
      .toEqual({ ok: false, motif: 'validateur : code 1, « registre refusé : JSON illisible »' });
    expect(validerRegistre('r.json', { script: 's.py', executer: faux({ status: 0 }) })).toEqual({ ok: false, motif: 'validateur : code 0, sortie vide' });
    expect(validerRegistre('r.json', { script: 's.py', executer: faux({}) })).toEqual({ ok: false, motif: 'validateur : code absent, sortie vide' });
    expect(validerRegistre('r.json', { script: 's.py', python: 'introuvable', executer: faux({ error: new Error('spawn introuvable ENOENT') }) }))
      .toEqual({ ok: false, motif: 'validateur introuvable (introuvable) : spawn introuvable ENOENT' });
  });

  it('la commande Python suit la règle du dépôt (revue 1 de PR-06a) : RECO_PYTHON, sinon python sous Windows et python3 ailleurs', () => {
    const vus: string[] = [];
    const espion = (commande: string) => { vus.push(commande); return { status: 0, stdout: 'registre valide\n', stderr: '' }; };
    const avant = process.env.RECO_PYTHON;
    try {
      process.env.RECO_PYTHON = 'python-du-test';
      validerRegistre('r.json', { script: 's.py', executer: espion as never });
      delete process.env.RECO_PYTHON;
      validerRegistre('r.json', { script: 's.py', executer: espion as never });
    } finally {
      if (avant === undefined) delete process.env.RECO_PYTHON; else process.env.RECO_PYTHON = avant;
    }
    expect(vus).toEqual(['python-du-test', process.platform === 'win32' ? 'python' : 'python3']);
  });

  it('le vrai script, sur un registre valide puis tronqué (le Python d’avant-fusion)', () => {
    const d = temporaire();
    const doc = {
      schemaVersion: 1, siteUrl: 'https://exemple.fr', podcast: { title: 'X', hosts: [], language: 'fr' },
      stats: { itemsCount: 1, mentionsCount: 1, episodesCount: 1, guestsCount: 0, lastUpdatedAt: '2026-11-17T02:10:00.123Z' },
      meta: { generator: 'Reco/0.1.0', generatedAt: '2026-11-17T02:10:00.123Z' }, endpoints: {},
    };
    const texte = JSON.stringify(doc);
    writeFileSync(join(d, 'bon.json'), texte);
    writeFileSync(join(d, 'moitie.json'), texte.slice(0, texte.length / 2));
    const script = join('tests', 'meta', 'valider_registre.py');
    expect(validerRegistre(join(d, 'bon.json'), { script })).toEqual({ ok: true, motif: 'registre valide' });
    expect(validerRegistre(join(d, 'moitie.json'), { script }).ok).toBe(false);
  });
});
