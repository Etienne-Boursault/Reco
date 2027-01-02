/**
 * Le test « Cache » de `05` § 4, niveau unitaire (plan PR-06 § 5.3, § 5.4,
 * § 9.2 : CACHE-1, CACHE-2, CACHE-3, CACHE-5, CACHE-7, CACHE-14) : la forme de
 * `p`, sa lecture, sa résolution, le périmètre du rang 5 bis, la lecture des
 * directives de `Cache-Control` et l'habillage d'une réponse, sur de fausses
 * réponses. Le 304 sur un vrai serveur, et le rang 5 bis dans `traiter` :
 * `coherence.test.ts`.
 *
 * Chaque attendu est écrit en dur (F3, F6), jamais recomposé par `pDe`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CACHE_IMMUABLE, CACHE_REVALIDER, avecCachePublication, estDansLePerimetre, interditLeCache, lireP, pDe, repondreSansPublication,
  resoudreP, sansParametreP, servirLaPublication,
} from '../../../src/server/catalogue/publication.mjs';
import { HORS_CATALOGUE } from '../../../src/server/catalogue/routes.mjs';

const E7 = 'abcdef0123456789'.repeat(4);
const E8 = '0123456789abcdef'.repeat(4);
const BUILD = '0123456789ab';
const sept = { numero: 7, empreinte: E7 };
const huit = { numero: 8, empreinte: E8 };

describe('CACHE-3 : pDe, la seule fabrique du p', () => {
  it('<numero>-<8 premiers caractères de l’empreinte>.<buildId>, avec et sans buildId', () => {
    expect(pDe(sept, BUILD)).toBe('7-abcdef01.0123456789ab');
    expect(pDe(huit, '')).toBe('8-01234567.');
  });

  it('lu dans les sources : serveur.mjs passe par publication.mjs ; la sonde et BOUT-1 importent pDe ; aucun ne recompose le p', () => {
    const serveur = readFileSync('src/server/serveur.mjs', 'utf8');
    expect(serveur).toMatch(/import \{[^}]*\bservirLaPublication\b[^}]*\} from '\.\/catalogue\/publication\.mjs'/);
    expect(serveur).not.toMatch(/empreinte\.slice\(0, 8\)/);
    for (const f of ['scripts/sonde-cache.mjs', 'tests/ssr/bout1Aides.mjs']) {
      const texte = readFileSync(f, 'utf8');
      expect(texte, f).toMatch(/import \{[^}]*\bpDe\b[^}]*\} from '[^']*publication\.mjs'/);
      expect(texte, f).not.toMatch(/empreinte\.slice\(0, 8\)/);
    }
  });
});

describe('CACHE-2 : lireP, chaque forme du § 5.3 (F5)', () => {
  it('sans p : absent, les autres paramètres ignorés', () => {
    for (const url of ['/', '/a/', '/a/?x=1', '/a/?', '/a/?P=1-abcdef01.', '/a/?pp=1']) expect(lireP(url), url).toBe('absent');
  });

  it('un p canonique : son numéro, le début de l’empreinte et le buildId, vide compris', () => {
    expect(lireP('/search.json?p=7-abcdef01.0123456789ab')).toEqual({ numero: 7, empreinte8: 'abcdef01', buildId: BUILD });
    expect(lireP('/?p=0-abcdef01.')).toEqual({ numero: 0, empreinte8: 'abcdef01', buildId: '' });
    expect(lireP(`/?p=${9007199254740991}-abcdef01.`)).toEqual({ numero: 9007199254740991, empreinte8: 'abcdef01', buildId: '' });
  });

  it('malformé : zéro de tête, majuscules, %, vide, deux p, trop long, au-delà de 2⁵³ − 1, buildId de 11, octet nul', () => {
    const formes = [
      '01-abcdef01.', '1-ABCDEF01.', '1-abcdef01.%', '', '1-abcdef0.', '1-abcdef01', '1-abcdef01.0123456789a', '1-abcdef01.0123456789abc',
      `${'1'.repeat(10_000)}-abcdef01.`, '9007199254740992-abcdef01.', '1-abcdef01.%00', '-1-abcdef01.', '1-abcdef01.0123456789AB',
    ];
    for (const f of formes) expect(lireP(`/a/?p=${f}`), f).toBe('malforme');
    expect(lireP('/a/?p')).toBe('malforme');
    expect(lireP('/a/?p=1-abcdef01.&p=1-abcdef01.')).toBe('malforme');
  });

  it('R17 : la chaîne brute doit valoir exactement p=<forme> : %2D, un autre paramètre, un p qui n’est pas le premier, un nom encodé', () => {
    for (const url of ['/?p=1%2Dabcdef01.', '/?p=1-abcdef01.&x=1', '/?x=1&p=1-abcdef01.', '/?%70=1-abcdef01.', '/?&p=1-abcdef01.']) {
      expect(lireP(url), url).toBe('malforme');
    }
  });
});

describe('CACHE-1 : resoudreP, la table R1 à R6, chaque case en dur (F3)', () => {
  const capture = { courant: huit, precedent: sept };
  const lu = (numero: number, empreinte8: string, buildId = BUILD) => ({ numero, empreinte8, buildId });

  it('R1 : sans p, le courant, sans nommer ; R2 : malformé, 400', () => {
    expect(resoudreP(capture, 'absent', BUILD)).toEqual({ statut: 'servir', instantane: huit, nomme: false });
    expect(resoudreP(capture, 'malforme', BUILD)).toEqual({ statut: 400 });
  });

  it('R3 : un autre build, 410, même pour la publication courante (R3 avant R4) ; vide des deux côtés n’est pas un autre build (D16)', () => {
    expect(resoudreP(capture, lu(8, '01234567', 'aaaaaaaaaaaa'), BUILD)).toEqual({ statut: 410 });
    expect(resoudreP(capture, lu(8, '01234567', ''), BUILD)).toEqual({ statut: 410 });
    expect(resoudreP(capture, lu(8, '01234567', ''), '')).toEqual({ statut: 'servir', instantane: huit, nomme: true });
  });

  it('R4 : le courant de ce numéro et de ce début d’empreinte ; R5 : le précédent rendu par la capture', () => {
    expect(resoudreP(capture, lu(8, '01234567'), BUILD)).toEqual({ statut: 'servir', instantane: huit, nomme: true });
    expect(resoudreP(capture, lu(7, 'abcdef01'), BUILD)).toEqual({ statut: 'servir', instantane: sept, nomme: true });
  });

  it('R6 : un précédent que la capture ne rend plus, un numéro inconnu, le numéro du courant sous une autre empreinte : 410', () => {
    expect(resoudreP({ courant: huit, precedent: null }, lu(7, 'abcdef01'), BUILD)).toEqual({ statut: 410 });
    expect(resoudreP(capture, lu(9, '01234567'), BUILD)).toEqual({ statut: 410 });
    expect(resoudreP(capture, lu(8, 'abcdef01'), BUILD)).toEqual({ statut: 410 });
    expect(resoudreP(capture, lu(7, '01234567'), BUILD)).toEqual({ statut: 410 });
  });
});

describe('CACHE-14 (D48) : le périmètre du rang 5 bis', () => {
  it('GET et HEAD du catalogue ; ni un POST, ni /api/*, ni /audience, ni /__tests/*', () => {
    for (const [method, url] of [['GET', '/'], ['HEAD', '/un/films/'], ['GET', '/search.json?p=x'], ['GET', '/apix'], ['GET', '/api']]) {
      expect(estDansLePerimetre({ method, url }), `${method} ${url}`).toBe(true);
    }
    for (const [method, url] of [['POST', '/un/films/'], ['GET', '/api/report'], ['GET', '/api/captcha?p=x'], ['HEAD', '/api/click'], ['GET', '/audience/'], ['GET', '/__tests/instantane']]) {
      expect(estDansLePerimetre({ method, url }), `${method} ${url}`).toBe(false);
    }
    expect(estDansLePerimetre({ method: 'GET' })).toBe(true);
  });

  it('lu dans les sources : publication.mjs n’a aucune liste de routes à lui, il réutilise estHorsCatalogue', () => {
    const texte = readFileSync('src/server/catalogue/publication.mjs', 'utf8');
    expect(texte).toMatch(/import \{[^}]*\bestHorsCatalogue\b[^}]*\} from '\.\/routes\.mjs'/);
    for (const route of HORS_CATALOGUE) expect(texte, route).not.toContain(`'${route}'`);
  });
});

describe('CACHE-5 : interditLeCache, la directive lue sans casse', () => {
  it('no-store et private, seuls ou parmi d’autres directives ; un tableau d’en-têtes', () => {
    for (const v of ['no-store', 'NO-STORE', 'private, max-age=0', 'no-store , max-age=0', 'no-store, no-cache, must-revalidate, max-age=0', 'public,Private="Set-Cookie"', ['public', 'no-store']]) {
      expect(interditLeCache(v), String(v)).toBe(true);
    }
  });

  it('ni no-storex, ni public, ni une valeur absente', () => {
    for (const v of ['no-storex', 'public, max-age=300, must-revalidate', 'privatex', '', undefined, null]) expect(interditLeCache(v), String(v)).toBe(false);
  });
});

/** Une fausse réponse : `writeHead` note ce qu'il reçoit ; `setHeader` et `removeHeader` sur une table. */
function fausse(poses: Record<string, string> = {}) {
  const recu: unknown[][] = [];
  const entetes: Record<string, string> = { ...poses };
  const res = {
    writeHead: (...args: unknown[]) => { recu.push(args); },
    getHeader: (n: string) => entetes[n.toLowerCase()],
    setHeader: (n: string, v: string) => { entetes[n.toLowerCase()] = v; },
    removeHeader: (n: string) => { delete entetes[n.toLowerCase()]; },
  };
  return { res, recu, entetes };
}
const habille = (o: { p?: string; nomme?: boolean; inm?: string; methode?: string; poses?: Record<string, string> } = {}) => {
  const f = fausse(o.poses);
  const req = { method: o.methode ?? 'GET', headers: o.inm === undefined ? {} : { 'if-none-match': o.inm } };
  avecCachePublication(req, f.res, { p: o.p ?? '8-01234567.0123456789ab', nomme: o.nomme ?? false });
  return f;
};

describe('CACHE-5 : l’habillage, chaque ligne du tableau du § 5.4, en GET et en HEAD', () => {
  for (const methode of ['GET', 'HEAD']) {
    it(`${methode} : 200 sans p, max-age=0 et l’ETag, qui remplacent le Cache-Control de l’endpoint, quelle qu’en soit la casse`, () => {
      const f = habille({ methode });
      f.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300, must-revalidate' });
      expect(f.recu).toEqual([[200, { 'content-type': 'application/json; charset=utf-8', 'Cache-Control': CACHE_REVALIDER, ETag: 'W/"8-01234567.0123456789ab"' }]]);
    });

    it(`${methode} : 200 avec p, immutable et le même ETag ; un message de statut gardé`, () => {
      const f = habille({ methode, nomme: true });
      f.res.writeHead(200, 'OK', [['Content-Type', 'text/html']]);
      expect(f.recu).toEqual([[200, 'OK', { 'Content-Type': 'text/html', 'Cache-Control': CACHE_IMMUABLE, ETag: 'W/"8-01234567.0123456789ab"' }]]);
    });

    it(`${methode} : un Cache-Control posé par setHeader est remplacé, pas doublé`, () => {
      const f = habille({ methode, poses: { 'cache-control': 'public, max-age=3600', etag: '"autre"' } });
      f.res.writeHead(200);
      expect(f.recu).toEqual([[200, { 'Cache-Control': CACHE_REVALIDER, ETag: 'W/"8-01234567.0123456789ab"' }]]);
      expect(f.entetes).toEqual({});
    });

    it(`${methode} : une page no-store ou private (le formulaire, /api/captcha, /audience) reste telle quelle, sans ETag ni 304`, () => {
      for (const cache of ['no-store', 'no-store, max-age=0', 'no-store, no-cache, must-revalidate, max-age=0', 'private, max-age=0']) {
        const f = habille({ methode, nomme: true, inm: 'W/"8-01234567.0123456789ab"' });
        f.res.writeHead(200, { 'Cache-Control': cache });
        expect(f.recu, cache).toEqual([[200, { 'Cache-Control': cache }]]);
      }
      const g = habille({ methode, poses: { 'cache-control': 'no-store' }, inm: 'W/"8-01234567.0123456789ab"' });
      g.res.writeHead(200, {});
      expect(g.recu).toEqual([[200, {}]]);
    });

    it(`${methode} : un autre code sous un p résolu (404, 500, 301) part en no-store, sans ETag ; sans p, inchangé`, () => {
      for (const code of [404, 500, 301]) {
        const f = habille({ methode, nomme: true });
        f.res.writeHead(code, { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=3600' });
        expect(f.recu, String(code)).toEqual([[code, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }]]);
        const g = habille({ methode });
        g.res.writeHead(code, { 'Content-Type': 'text/html' });
        expect(g.recu, String(code)).toEqual([[code, { 'Content-Type': 'text/html' }]]);
      }
    });
  }
});

describe('CACHE-6 : le 304, sur une fausse réponse', () => {
  it('If-None-Match égal : 304, Content-Length retiré, Vary: Accept-Encoding pour un type compressible, fusionné avec un Vary existant', () => {
    const f = habille({ inm: 'W/"8-01234567.0123456789ab"', poses: { 'content-length': '12' } });
    f.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': 5000, Vary: 'Cookie' });
    expect(f.recu).toEqual([[304, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': CACHE_REVALIDER, ETag: 'W/"8-01234567.0123456789ab"', Vary: 'Cookie, Accept-Encoding' }]]);
    expect(f.entetes).toEqual({});
  });

  it('un type non compressible : 304 sans Vary ; un type posé par setHeader est lu', () => {
    const f = habille({ inm: 'W/"8-01234567.0123456789ab"', nomme: true });
    f.res.writeHead(200, { 'Content-Type': 'image/png' });
    expect(f.recu).toEqual([[304, { 'Content-Type': 'image/png', 'Cache-Control': CACHE_IMMUABLE, ETag: 'W/"8-01234567.0123456789ab"' }]]);
    const g = habille({ inm: 'W/"8-01234567.0123456789ab"', poses: { 'content-type': 'application/json' } });
    g.res.writeHead(200);
    expect(g.recu[0][0]).toBe(304);
    expect((g.recu[0][1] as Record<string, string>).Vary).toBe('Accept-Encoding');
  });

  it('If-None-Match différent, ou la liste et * de la RFC (comparaison exacte, D19) : 200', () => {
    for (const inm of ['W/"7-abcdef01.0123456789ab"', '"8-01234567.0123456789ab"', '*', 'W/"8-01234567.0123456789ab", W/"x"']) {
      const f = habille({ inm });
      f.res.writeHead(200, { 'Content-Type': 'text/html' });
      expect(f.recu[0][0], inm).toBe(200);
    }
  });
});

describe('CACHE-7 : le 400 et le 410, écrits sans Astro', () => {
  const ecrit = (statut: 400 | 410, methode = 'GET') => {
    const recu: unknown[][] = [];
    const res = { writeHead: (...a: unknown[]) => { recu.push(a); }, end: (c?: string) => { recu.push(['end', c]); } };
    repondreSansPublication({ method: methode }, res, statut, '8-01234567.0123456789ab');
    return recu;
  };

  it('400 : {"erreur":"publication-mal-formee"}, no-store, JSON, Content-Length', () => {
    const corps = '{"erreur":"publication-mal-formee"}';
    expect(ecrit(400)).toEqual([[400, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': corps.length, 'Cache-Control': 'no-store' }], ['end', corps]]);
  });

  it('410 : la courante dans le corps et dans X-Reco-Publication, no-store ; en HEAD, sans corps', () => {
    const corps = '{"erreur":"publication-indisponible","courante":"8-01234567.0123456789ab"}';
    const entetes = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': corps.length, 'Cache-Control': 'no-store', 'X-Reco-Publication': '8-01234567.0123456789ab' };
    expect(ecrit(410)).toEqual([[410, entetes], ['end', corps]]);
    expect(ecrit(410, 'HEAD')).toEqual([[410, entetes], ['end', undefined]]);
  });
});

describe('CACHE-13 (D47) : sansParametreP, la cible d’un 301', () => {
  it('le paramètre p retiré, les autres gardés dans leur ordre', () => {
    expect(sansParametreP('/un/oeuvre/vieille')).toBe('/un/oeuvre/vieille');
    expect(sansParametreP('/un/oeuvre/vieille?p=7-abcdef01.')).toBe('/un/oeuvre/vieille');
    expect(sansParametreP('/un/oeuvre/vieille?x=1&p=x&y=2')).toBe('/un/oeuvre/vieille?x=1&y=2');
    expect(sansParametreP('/un/oeuvre/vieille?x=1')).toBe('/un/oeuvre/vieille?x=1');
  });
});

describe('les replis de l’habillage et du rang 5 bis', () => {
  it('un 304 sans aucun Content-Type : pas de Vary ; une requête sans adresse est jugée comme /', () => {
    const f = habille({ inm: 'W/"8-01234567.0123456789ab"' });
    f.res.writeHead(200, {});
    expect(f.recu).toEqual([[304, { 'Cache-Control': CACHE_REVALIDER, ETag: 'W/"8-01234567.0123456789ab"' }]]);
    const s = servirLaPublication({ method: 'GET' }, {}, { courant: huit, precedent: null }, BUILD);
    expect([s?.instantane, s?.p]).toEqual([huit, '8-01234567.0123456789ab']);
  });

  it('hors du périmètre, sans instantané : ni p ni habillage ; un 410 sous le périmètre nomme la courante', () => {
    const s = servirLaPublication({ method: 'POST', url: '/' }, {}, { courant: null, precedent: null }, BUILD);
    const sortie = {};
    expect([s?.instantane, s?.p, s?.habiller(sortie)]).toEqual([null, undefined, sortie]);
    const recu: unknown[][] = [];
    const res = { writeHead: (...a: unknown[]) => { recu.push(a); }, end: () => undefined };
    expect(servirLaPublication({ method: 'GET', url: '/?p=9-01234567.0123456789ab' }, res, { courant: huit, precedent: null }, BUILD)).toBeNull();
    expect((recu[0][1] as Record<string, string>)['X-Reco-Publication']).toBe('8-01234567.0123456789ab');
  });
});
