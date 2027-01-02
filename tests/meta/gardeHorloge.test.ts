/**
 * La garde de F15, « un test qui dépend de l'horloge réelle ou de la charge »
 * (registre C-1, `_shared/docs/reco-v2/capitalisation-constats.md` ; deux
 * occurrences : le délai de 20 ms de D33 en PR-04b-1, SQL-19 en PR-04b-2).
 *
 * Elle lit chaque fichier `.ts` de `tests/` et refuse, hors d'un cas de test
 * qui simule l'horloge (`vi.useFakeTimers`), les formes déjà vues :
 * - une attente réelle courte, `setTimeout(…, n)` avec 1 ≤ n < 100 (0 rend
 *   seulement la main à la boucle, ce n'est pas une durée) ;
 * - un délai court donné au code, `delai: n` avec n < 500 ;
 * - un délai court donné à un pool de la vraie base, `.ouvrir({ delai: n })`
 *   avec n < 5 000 : chaque requête réelle, session comprise, doit tenir dans
 *   ce budget, ce qui dépend de la charge (l'ancien SQL-19) ;
 * - une durée mesurée sur l'horloge réelle, `Date.now() - x` ou
 *   `performance.now() - x` (une date calculée, `Date.now() - 1000`, ne
 *   compte pas) ;
 * - un `expect.poll(…)` sans `timeout:` explicite : son défaut d'1 s échoue sous
 *   la charge (07b-3, revue 1, T1-10 ; deuxième occurrence de F15). `vi.waitFor`
 *   n'est pas gardé (deux appels sans délai dans `tests/js` et
 *   `tests/server/publication`, à reprendre).
 *
 * Un cas voulu passe par `EXCEPTIONS`, avec le texte exact, le nombre
 * d'occurrences et sa raison ; une exception qui ne sert plus fait aussi
 * échouer la garde.
 *
 * Les morceaux se découpent à chaque ligne qui ouvre un `it(`, un `test(`, un
 * `describe(`, un `beforeEach(`, `beforeAll(`, `afterEach(`, `afterAll(` ou
 * une `function` : une aide écrite après un cas à horloge simulée n'est pas
 * exemptée avec lui (tour 2 de la revue de PR-04b-2). Un morceau n'est
 * exempté que de ce que son `vi.useFakeTimers` simule : sans `toFake`, tout ;
 * avec `toFake`, les seuls noms donnés. Une attente `setTimeout` n'est exemptée
 * que si `setTimeout` est simulé ; une durée, que si `Date` (ou `performance`)
 * l'est ; un délai donné au code, que si l'un des deux l'est.
 *
 * **Limites connues** : une durée écrite par une constante
 * (`setTimeout(r, ATTENTE)`, `delai: DELAI`) n'est pas vue ; un appel imbriqué
 * plus de deux niveaux dans `setTimeout(…)` non plus ; les tests Python
 * (`time.sleep`) sont hors de la garde.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const TESTS = join(RACINE, 'tests');

/** Les cas voulus : le fichier, le texte exact relevé, combien de fois, et pourquoi il ne dépend pas de la charge. */
export const EXCEPTIONS: Readonly<Record<string, readonly { texte: string; nombre: number; raison: string }[]>> = {
  'tests/server/test_compression.test.ts': [
    { texte: 'setTimeout(…, 5)', nombre: 1, raison: 'un sondage borné (200 essais) qui attend la première écriture de zlib ; il n’échoue que si rien n’est écrit' },
  ],
  'tests/server/test_fichiers.test.ts': [
    { texte: 'setTimeout(…, 10)', nombre: 1, raison: 'attend une erreur de flux émise au tour suivant de la boucle ; une minuterie ne part jamais avant' },
  ],
  'tests/bdd/connexion.test.ts': [
    { texte: 'delai: 20', nombre: 2, raison: 'PR04-D33, prise de connexion : le faux pool ne rend la connexion qu’après liberer() ; le délai est la seule issue possible, quelle que soit la charge' },
    { texte: 'setTimeout(…, 10)', nombre: 2, raison: 'les mêmes cas : laisse finir les promesses de la prise libérée (aucune durée n’est mesurée)' },
  ],
  'tests/bdd/migrationsBase.test.ts': [
    { texte: 'Date.now() - t0', nombre: 1, raison: 'MOD-3 : deux migrations de 3 s finissent en moins de 5 s en parallèle, 6 s en série ; la marge est de 2 s (tour 2 de la revue de PR-04b-1)' },
  ],
  'tests/donnees-reelles/plafond.test.ts': [
    { texte: 'performance.now() - t0', nombre: 1, raison: 'PLAF-2 : la durée de chaque renvoi complet du corpus par la route est imprimée (F12), jamais comparée à un budget (PR-07-3a)' },
  ],
  'tests/bdd/bddTestScript.test.ts': [
    { texte: 'Date.now() - t0', nombre: 1, raison: 'la sortie anticipée de bdd-test.sh : moins de 20 s, contre 60 s sans elle' },
  ],
};

const SET_TIMEOUT = /setTimeout\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?,\s*([0-9][0-9_]*)\s*\)/g;
const DELAI = /\bdelai:\s*([0-9][0-9_]*)/g;
const POOL_REEL = /\.ouvrir\(\{\s*delai:\s*([0-9][0-9_]*)/g;
const DUREE = /\b(?:Date|performance)\.now\(\)\s*-\s*[A-Za-z_$][\w$.]*/g;
const POLL = /expect\.poll\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)/g;
const nombre = (texte: string): number => Number(texte.replaceAll('_', ''));

/** Les morceaux d'un fichier : à chaque cas, bloc, crochet ou fonction qui s'ouvre en début de ligne. */
function cas(source: string): string[] {
  return source.split(/^(?=\s*(?:(?:it|test|describe)(?:\.\w+)*\s*\(|(?:before|after)(?:Each|All)\s*\(|(?:export\s+)?(?:async\s+)?function\b))/m);
}

/** Ce que simule le `vi.useFakeTimers` d'un morceau : rien, tout (sans `toFake`), ou les noms donnés. */
function simule(morceau: string): (nom: string) => boolean {
  const appel = /useFakeTimers\(([^)]*)\)/.exec(morceau);
  if (appel === null) return () => false;
  const liste = /toFake:\s*\[([^\]]*)\]/.exec(appel[1]);
  if (liste === null) return () => true;
  const noms = new Set([...liste[1].matchAll(/['"]([\w]+)['"]/g)].map((m) => m[1]));
  return (nom) => noms.has(nom);
}

/** Les formes fragiles d'un texte source, hors des cas qui simulent l'horloge. */
export function formesFragiles(source: string): string[] {
  const vues: string[] = [];
  for (const morceau of cas(source)) {
    const faux = simule(morceau);
    const delaiSimule = faux('setTimeout') || faux('Date');
    if (!faux('setTimeout')) {
      for (const m of morceau.matchAll(SET_TIMEOUT)) {
        const n = nombre(m[1]);
        if (n >= 1 && n < 100) vues.push(`setTimeout(…, ${m[1]})`);
      }
    }
    if (!delaiSimule) {
      for (const m of morceau.matchAll(DELAI)) if (nombre(m[1]) < 500) vues.push(`delai: ${m[1]}`);
      for (const m of morceau.matchAll(POOL_REEL)) if (nombre(m[1]) < 5_000) vues.push(`.ouvrir({ delai: ${m[1]} })`);
    }
    for (const m of morceau.matchAll(POLL)) if (!/\btimeout:/.test(m[0])) vues.push('expect.poll(…) sans timeout');
    for (const m of morceau.matchAll(DUREE)) if (!faux(m[0].startsWith('Date') ? 'Date' : 'performance')) vues.push(m[0]);
  }
  return vues;
}

const fichiersDeTests = (): string[] =>
  (readdirSync(TESTS, { recursive: true }) as string[])
    // La garde elle-même est exclue : ses exemples des formes fragiles sont des textes.
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.includes('node_modules') && !f.endsWith('gardeHorloge.test.ts'))
    .map((f) => join(TESTS, f));

/** Les écarts entre ce que le dépôt contient et les exceptions : une forme de plus, ou une exception qui ne sert plus. */
function ecarts(): string[] {
  const vus = new Map<string, Map<string, number>>();
  for (const f of fichiersDeTests()) {
    const nom = relative(RACINE, f).replaceAll('\\', '/');
    for (const forme of formesFragiles(readFileSync(f, 'utf8'))) {
      const parForme = vus.get(nom) ?? new Map<string, number>();
      parForme.set(forme, (parForme.get(forme) ?? 0) + 1);
      vus.set(nom, parForme);
    }
  }
  const fautes: string[] = [];
  for (const [nom, parForme] of vus) {
    for (const [forme, n] of parForme) {
      const admis = EXCEPTIONS[nom]?.find((e) => e.texte === forme)?.nombre ?? 0;
      if (n !== admis) fautes.push(`${nom} : « ${forme} » ${n} fois, ${admis} admise(s)`);
    }
  }
  for (const [nom, liste] of Object.entries(EXCEPTIONS)) {
    for (const e of liste) if (!vus.get(nom)?.has(e.texte)) fautes.push(`${nom} : l’exception « ${e.texte} » ne sert plus`);
  }
  return fautes;
}

describe('F15 : aucun test ne dépend de l’horloge réelle ni de la charge', () => {
  it('F15 : hors des exceptions écrites, aucun fichier de tests/ n’a de forme fragile', () => {
    expect(fichiersDeTests().length).toBeGreaterThan(100);
    expect(ecarts()).toEqual([]);
  });

  it('F15 : chaque exception a sa raison', () => {
    for (const liste of Object.values(EXCEPTIONS)) for (const e of liste) expect(e.raison.length).toBeGreaterThan(20);
  });

  it('F15 : la garde voit l’ancien test D33 (un budget de 20 ms à l’horloge réelle) et l’ancien SQL-19 (un pool réel à 1 s)', () => {
    const ancienD33 = `  it('PR04-D33 : un délai sur l’ensemble', async () => {
    const { base } = fausseBase(lente);
    await expect(avecConnexion(base, async (s) => { await new Promise((r) => setTimeout(r, 30)); }, { delai: 20 })).rejects.toMatchObject({ motif: 'delai' });
  });`;
    expect(formesFragiles(ancienD33)).toEqual(['setTimeout(…, 30)', 'delai: 20']);
    const ancienSql19 = `  it('SQL-19 : une requête plus longue que le délai', async () => {
    const lente = bt.ouvrir({ delai: 1_000 });
    await expect(avecConnexion(lente, (s) => s.requete('SELECT SLEEP(2)'))).rejects.toMatchObject({ motif: 'delai' });
  });`;
    expect(formesFragiles(ancienSql19)).toEqual(['.ouvrir({ delai: 1_000 })']);
    const duree = `  it('MOD-3', async () => {
    const t0 = Date.now();
    expect(Date.now() - t0).toBeLessThan(500);
  });`;
    expect(formesFragiles(duree)).toEqual(['Date.now() - t0']);
  });

  it('tour 2 (a) : un cas qui ne simule que Date n’exempte pas un setTimeout réel ; un qui simule setTimeout, si', () => {
    const date = `  it('a', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now(); expect(Date.now() - t0).toBe(0);
  });`;
    expect(formesFragiles(date)).toEqual(['setTimeout(…, 30)']);
    expect(formesFragiles(date.replace("['Date']", "['setTimeout', 'Date']"))).toEqual([]);
    expect(formesFragiles(date.replace("['Date']", "['setTimeout']"))).toEqual(['Date.now() - t0']);
  });

  it('tour 2 (b) : une aide écrite après un cas à horloge simulée n’est pas exemptée avec lui', () => {
    const source = `  it('simulé', () => { vi.useFakeTimers(); });
function attendre() { return new Promise((r) => setTimeout(r, 30)); }
describe('suite', () => { const lente = bt.ouvrir({ delai: 1_000 }); });
beforeEach(() => avecConnexion(base, f, { delai: 20 }));`;
    expect(formesFragiles(source)).toEqual(['setTimeout(…, 30)', '.ouvrir({ delai: 1_000 })', 'delai: 20']);
  });

  it('tour 2 (c) : un setTimeout à deux niveaux de parenthèses imbriquées est vu', () => {
    expect(formesFragiles(`  it('x', () => { setTimeout(() => f(g(1)), 50); });`)).toEqual(['setTimeout(…, 50)']);
  });

  it('T1-10 (07b-3, deuxième occurrence de F15) : un expect.poll sans timeout explicite est vu, même avec des parenthèses imbriquées ; avec un timeout, non', () => {
    expect(formesFragiles(`  it('x', async () => { await expect.poll(() => d.appels.length).toBe(1); });`)).toEqual(['expect.poll(…) sans timeout']);
    expect(formesFragiles(`  it('x', async () => { await expect.poll(() => f(g(h(1)))).toBe(1); });`)).toEqual(['expect.poll(…) sans timeout']);
    expect(formesFragiles(`  it('x', async () => { await expect.poll(() => d.appels.length, { interval: 50 }).toBe(1); });`)).toEqual(['expect.poll(…) sans timeout']);
    expect(formesFragiles(`  it('x', async () => { await expect.poll(() => d.appels.length, { timeout: 10_000 }).toBe(1); });`)).toEqual([]);
  });

  it('F15 : un cas qui simule l’horloge est exempté ; 0 ms, un délai long et une date calculée ne sont pas des formes fragiles', () => {
    const simule = `  it('D33, horloge simulée', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
    await expect(avecConnexion(base, async () => { await new Promise((r) => setTimeout(r, 30)); }, { delai: 20 })).rejects.toThrow();
  });
  it('voisin', async () => { await new Promise((r) => setTimeout(r, 0)); const hier = Date.now() - 86_400_000; await f({ delai: 1_000 }); });`;
    expect(formesFragiles(simule)).toEqual([]);
    expect(formesFragiles(`  it('x', () => { setTimeout(() => f(1), 99); bt.ouvrir({ delai: 5_000 }); });`)).toEqual(['setTimeout(…, 99)']);
  });
});
