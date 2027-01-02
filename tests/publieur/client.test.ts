/**
 * Le client scellé, sans le site (plan PR-07v § 7.1) : sa création refusée hors de l'interrupteur
 * (D3), VECT-V1 (le rejeu des vecteurs au démarrage, `03` § 2.1), CLIENT-2 (l'identifiant d'envoi,
 * D11), REP-6 par le client (un échec réseau, D34), et la forme des requêtes, vue par un `fetch`
 * injecté ; la redirection, par un vrai `fetch` contre un petit serveur (R-2 de la revue). Les
 * tests contre le vrai site sont dans `clientSite.test.ts`.
 */
import { Buffer } from 'node:buffer';
import { verify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ErreurSceau, verifierSceau } from '../../src/lib/catalog/enveloppe.ts';
import { envoiIdCanonique } from '../../src/lib/catalog/formes.ts';
import { clientDeCle, creerClient, ErreurVecteurs } from '../../src/publieur/client.ts';
import type { LectureConfiguration } from '../../src/publieur/configuration.ts';
import { portsDeTest } from './portsDeTest.ts';
import { CLE_VENUS, ecrireCle } from './siteDeTest.ts';

const dossier = mkdtempSync(join(tmpdir(), 'publieur-client-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));
const cle = ecrireCle(dossier, 'venus');
const ACTIVE: LectureConfiguration = {
  statut: 'active',
  conf: { url: 'http://127.0.0.1:9', cleId: CLE_VENUS, cleFichier: cle.fichier, phraseFichier: cle.phrase, dossier, contenu: dossier, verrou: true },
  locale: { statut: 'lue', locale: { dossier, verrou: true } },
};
const T = Date.parse('2026-11-18T12:00:00.000Z');
const E = 'e'.repeat(64);
const ENVOI = { action: 'lot' as const, envoiId: 'ZyXwVuTsRqPoNmLkJiHg_A', base: { numero: 41, empreinte: E }, apres: { numero: 42, empreinte: E }, motif: 'publication', approbationId: 'AbCdEfGhIjKlMnOpQrSt_w', corps: Buffer.from([1, 2, 3]), modele: 1 };

type Appel = { url: string; init: RequestInit };
/** Un `fetch` qui note chaque appel et rend `reponse`, ou lève ce qu'elle lève. */
function faux(reponse: () => Promise<Response>): { fetch: typeof fetch; appels: Appel[] } {
  const appels: Appel[] = [];
  return { appels, fetch: (async (url: string, init: RequestInit) => { appels.push({ url, init }); return reponse(); }) as unknown as typeof fetch };
}
const enveloppeDe = (a: Appel): Record<string, unknown> =>
  JSON.parse(Buffer.from((a.init.headers as Record<string, string>)['X-Reco-Enveloppe'], 'base64url').toString('utf8')) as Record<string, unknown>;

describe('Le client ne se crée pas hors de l’interrupteur (D3, § 0)', () => {
  it('CONF-V1 (R-9) : coupée, ou mal configurée, creerClient lève, et le message nomme la bonne variable, sans aucun appel au site', () => {
    const f = faux(async () => new Response('{}'));
    const locale = ACTIVE.locale;
    const fausses = [{ variable: 'RECO_PUBLICATION_URL', motif: 'm' }, { variable: 'RECO_PUBLICATION_CLE_FICHIER', motif: 'm' }];
    const cas: [LectureConfiguration, string][] = [
      [{ statut: 'coupee', locale }, 'le client du site ne se crée pas : RECO_PUBLICATION ne vaut pas 1'],
      [{ statut: 'erreur', erreurs: fausses, locale }, 'le client du site ne se crée pas : variables fausses : RECO_PUBLICATION_URL, RECO_PUBLICATION_CLE_FICHIER'],
    ];
    for (const [conf, message] of cas) expect(() => creerClient({ conf, source: 'un', ports: portsDeTest(), fetch: f.fetch })).toThrow(new Error(message));
    expect(f.appels).toEqual([]);
  });
});

describe('VECT-V1 : le rejeu des vecteurs au démarrage (`03` § 2.1)', () => {
  it('VECT-V1 : un vecteur faux : aucun sceau, une alerte, ErreurVecteurs au code de sortie 3, et la clé n’est pas même lue', () => {
    const vides = { canonique: join(dossier, 'canonique.json'), lot: join(dossier, 'lot.json') };
    writeFileSync(vides.canonique, '[]');
    writeFileSync(vides.lot, '[]');
    const ports = portsDeTest();
    const f = faux(async () => new Response('{}'));
    let erreur: unknown;
    try {
      creerClient({ conf: { ...ACTIVE, conf: { ...(ACTIVE as { conf: object }).conf, cleFichier: join(dossier, 'absente.pem') } } as LectureConfiguration, source: 'un', ports, fetch: f.fetch, vecteurs: vides });
    } catch (e) {
      erreur = e;
    }
    expect(erreur).toBeInstanceOf(ErreurVecteurs);
    expect((erreur as ErreurVecteurs).codeDeSortie).toBe(3);
    expect(ports.vues).toEqual([expect.stringMatching(/^vecteurs : \d+ écart\(s\) des vecteurs au démarrage : le publieur ne scelle rien$/)]);
    expect(f.appels).toEqual([]);
  });
});

describe('CLIENT-2 : l’identifiant d’envoi (D11)', () => {
  it('CLIENT-2 : 10 000 identifiants, tous canoniques, aucun en double', () => {
    const c = creerClient({ conf: ACTIVE, source: 'un', ports: portsDeTest(), fetch: faux(async () => new Response('{}')).fetch });
    const ids = Array.from({ length: 10_000 }, () => c.nouvelId());
    expect(ids.filter((id) => !envoiIdCanonique(id))).toEqual([]);
    expect(new Set(ids).size).toBe(10_000);
  });
});

describe('La forme des requêtes, vue par un fetch injecté', () => {
  it('CLIENT-3 : une lecture part en POST sans corps, son enveloppe dit brut, 0 octet et le SHA-256 du vide ; un envoi porte son corps', async () => {
    const f = faux(async () => new Response('{"erreur":"rythme","message":"."}', { status: 429 }));
    const c = creerClient({ conf: ACTIVE, source: 'un', ports: portsDeTest(), fetch: f.fetch, horloge: () => T });
    await c.etat();
    await c.journal(7);
    await c.envoyer(ENVOI);
    expect(f.appels.map((a) => [a.url, a.init.method, a.init.body])).toEqual([
      ['http://127.0.0.1:9/api/_publication/etat', 'POST', undefined],
      ['http://127.0.0.1:9/api/_publication/journal', 'POST', undefined],
      ['http://127.0.0.1:9/api/_publication/lot', 'POST', ENVOI.corps],
    ]);
    const [etat, journal, lot] = f.appels.map(enveloppeDe);
    expect(etat).toEqual({
      v: 1, action: 'etat', source: 'un', envoiId: expect.stringMatching(/^[A-Za-z0-9_-]{21}[AQgw]$/), emisLe: '2026-11-18T12:00:00.000Z', cleId: CLE_VENUS,
      corps: { octets: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', encodage: 'brut' },
    });
    expect(journal.depuis).toBe(7);
    expect(lot).toMatchObject({ action: 'lot', envoiId: ENVOI.envoiId, motif: 'publication', approbationId: ENVOI.approbationId, base: ENVOI.base, apres: ENVOI.apres, corps: { octets: 3, encodage: 'gzip' } });
    expect((f.appels[0].init.headers as Record<string, string>)['X-Reco-Sceau'].startsWith(`${CLE_VENUS}:`)).toBe(true);
    // Une remise ne porte pas d'approbation (annexe § 2) : l'enveloppe n'a pas le champ.
    await c.envoyer({ ...ENVOI, action: 'complet', motif: 'remise', approbationId: undefined });
    expect(Object.keys(enveloppeDe(f.appels[3])).sort()).toEqual(['action', 'apres', 'base', 'cleId', 'corps', 'emisLe', 'envoiId', 'motif', 'source', 'v']);
  });
});

describe('REP-6 par le client : un échec réseau (D34)', () => {
  const pannes: [string, () => Promise<Response>, string][] = [
    ['connexion refusée', async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }); }, 'ECONNREFUSED'],
    ['délai dépassé', async () => { throw new DOMException('délai', 'TimeoutError'); }, 'TimeoutError'],
    ['corps de la réponse coupé', async () => new Response(new ReadableStream({ start: (c) => c.error(Object.assign(new Error('coupé'), { code: 'ECONNRESET' })) })), 'ECONNRESET'],
  ];
  it.each(pannes)('REP-6 : %s : un envoi est à relire puis renvoyer, une lecture à réessayer ; le journal dit la cause', async (_nom, panne, cause) => {
    const ports = portsDeTest();
    const lignes: string[] = [];
    const c = creerClient({ conf: ACTIVE, source: 'un', ports, fetch: faux(panne).fetch, ecrire: (l) => void lignes.push(l) });
    expect(await c.envoyer(ENVOI)).toEqual({ conduite: 'relire-puis-renvoyer', code: 'reseau' });
    expect(await c.etat()).toEqual({ conduite: 'reessayer', code: 'reseau', cause: 'injoignable' });
    expect(lignes).toEqual([`[publieur] lot : le site ne répond pas (${cause})`, `[publieur] etat : le site ne répond pas (${cause})`]);
  });

  it('REP-6 (E-2, D67) : trois lectures coupées de suite : le client rend la conduite, sans compter ni alerter (la vérification compte)', async () => {
    const ports = portsDeTest();
    const c = creerClient({ conf: ACTIVE, source: 'un', ports, fetch: faux(pannes[0][1]).fetch, ecrire: () => undefined });
    for (let i = 0; i < 3; i += 1) expect(await c.etat()).toEqual({ conduite: 'reessayer', code: 'reseau', cause: 'injoignable' });
    expect([[...ports.comptes], ports.vues]).toEqual([[], []]);
  });

  it('REP-3 par le client (E-1, D66) : une page HTML en 502 : un envoi à relire puis renvoyer, une lecture à réessayer, sans alerte', async () => {
    const ports = portsDeTest();
    const c = creerClient({ conf: ACTIVE, source: 'un', ports, fetch: faux(async () => new Response('<html>Bad Gateway</html>', { status: 502 })).fetch });
    expect([await c.envoyer(ENVOI), await c.etat()]).toEqual([{ conduite: 'relire-puis-renvoyer', code: 'non-json' }, { conduite: 'reessayer', code: 'non-json', cause: 'injoignable' }]);
    expect([[...ports.comptes], ports.vues]).toEqual([[], []]);
  });
});

describe('R-2 : une redirection n’est jamais suivie (un vrai fetch, un petit serveur)', () => {
  const vus: string[] = [];
  const serveur = http.createServer((req, res) => {
    vus.push(`${req.method} ${req.url}`);
    if (req.url === '/ailleurs') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    res.writeHead(req.url === '/api/_publication/etat' ? 301 : 307, { Location: '/ailleurs' }).end();
  });
  afterAll(() => new Promise((r) => serveur.close(r)));

  it('R-2 : 301 sur etat, 307 sur un lot : défaut de cause configuration, l’alerte nomme la variable ; rien n’arrive à l’adresse de la redirection', async () => {
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    const ports = portsDeTest();
    const c = creerClient({ conf: { ...ACTIVE, conf: { ...(ACTIVE as { conf: object }).conf, url } } as LectureConfiguration, source: 'un', ports });
    const attendu = { conduite: 'defaut', code: 'redirection', cause: 'configuration' };
    expect([await c.etat(), await c.envoyer(ENVOI)]).toEqual([attendu, attendu]);
    expect(vus).toEqual(['POST /api/_publication/etat', 'POST /api/_publication/lot']);
    expect(ports.vues).toEqual([
      'configuration : etat : 301 redirection : défaut, le site redirige : RECO_PUBLICATION_URL à corriger',
      'configuration : lot : 307 redirection : défaut, le site redirige : RECO_PUBLICATION_URL à corriger',
    ]);
  });
});

describe('Les réponses hors de leur forme, et les réglages par défaut', () => {
  it('REP-3 par le client (R-8) : un corps qui n’est pas du JSON : défaut, et l’alerte le dit', async () => {
    const ports = portsDeTest();
    const c = creerClient({ conf: ACTIVE, source: 'un', ports, fetch: faux(async () => new Response('Bad Request', { status: 400 })).fetch });
    expect(await c.etat()).toEqual({ conduite: 'defaut', code: 'non-json', cause: 'defaut' });
    expect(ports.vues).toEqual(['defaut : etat : 400 non-json : défaut, la réponse n’est pas du JSON : à corriger dans le code ou la configuration']);
  });

  it('R-14 : une enveloppe fausse (journal(-1)) lève ErreurSceau, sans requête ni alerte : un défaut de l’appelant', async () => {
    const ports = portsDeTest();
    const f = faux(async () => new Response('{}'));
    await expect(creerClient({ conf: ACTIVE, source: 'un', ports, fetch: f.fetch }).journal(-1)).rejects.toThrow(ErreurSceau);
    expect([f.appels, ports.vues]).toEqual([[], []]);
  });

  it('l’export servi se juge par ses en-têtes : gzip sans Content-Encoding, numéro et empreinte à leur forme', async () => {
    const entetes = { 'Content-Type': 'application/gzip', 'X-Reco-Numero': '41', 'X-Reco-Empreinte': E };
    const lire = async (h: Record<string, string>) => {
      const c = creerClient({ conf: ACTIVE, source: 'un', ports: portsDeTest(), fetch: faux(async () => new Response(new Uint8Array([7]), { status: 200, headers: h })).fetch });
      return c.export();
    };
    expect(await lire(entetes)).toEqual({ conduite: 'confirmer', valeur: { octets: Buffer.from([7]), numero: 41, empreinte: E } });
    const fautes = [
      { ...entetes, 'Content-Encoding': 'identity' }, { ...entetes, 'Content-Type': 'application/json' }, { ...entetes, 'X-Reco-Numero': '041' },
      { ...entetes, 'X-Reco-Numero': '99999999999999999999' }, { ...entetes, 'X-Reco-Empreinte': 'E'.repeat(64) },
      { 'Content-Type': 'application/gzip' },
    ];
    for (const h of fautes) expect(await lire(h)).toEqual({ conduite: 'defaut', code: 'hors-schema', cause: 'defaut' });
  });

  it('sans horloge, sans journal donnés : l’heure de la machine, et la sortie d’erreur ; une erreur sans code se dit « sans code »', async () => {
    const vues: unknown[] = [];
    const avant = console.error;
    console.error = (...a: unknown[]) => void vues.push(a.join(' '));
    const f = faux(async () => { throw 'pas une erreur'; });
    // L'heure de la machine, simulée (F15) : seul `Date` est remplacé.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    try {
      await creerClient({ conf: ACTIVE, source: 'un', ports: portsDeTest(), fetch: f.fetch }).etat();
    } finally {
      vi.useRealTimers();
      console.error = avant;
    }
    expect(enveloppeDe(f.appels[0]).emisLe).toBe('2026-11-18T12:00:00.000Z');
    expect(vues).toEqual(['[publieur] etat : le site ne répond pas (sans code)']);
  });
});

describe('PR07c-D20 : clientDeCle, le client d’une clé déjà ouverte', () => {
  it('scelle sous son propre cleId, par sa clé, vers son adresse et pour sa source : le sceau se vérifie par sa clé publique', async () => {
    const poste = ecrireCle(dossier, 'poste');
    const f = faux(async () => new Response('{}'));
    await clientDeCle({ url: 'http://poste.test', cleId: 'poste-2026-11', cle: poste.privee, source: 'deux', ports: portsDeTest(), fetch: f.fetch, horloge: () => T }).etat();
    expect(f.appels[0].url).toBe('http://poste.test/api/_publication/etat');
    const e = enveloppeDe(f.appels[0]);
    expect([e.cleId, e.source, e.emisLe]).toEqual(['poste-2026-11', 'deux', '2026-11-18T12:00:00.000Z']);
    const h = f.appels[0].init.headers as Record<string, string>;
    expect(verifierSceau(Buffer.from(h['X-Reco-Enveloppe'], 'base64url'), h['X-Reco-Sceau'], 'poste-2026-11', new Map([['poste-2026-11', poste.publique]]))).toBeUndefined();
  });
});

describe('PR10-D2, D18 : client.deposer, le dépôt d’une vignette', () => {
  // Le SHA-256 de « abc », écrit en dur (F6).
  const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  it('DEPOT-C1 : POST /vignette, les octets tels quels ; l’enveloppe a action vignette, nom = SHA-256 des octets, brut ; le sceau se vérifie par crypto.verify ; un 200 deposee confirme', async () => {
    const f = faux(async () => new Response(JSON.stringify({ resultat: 'deposee', sha256: SHA_ABC })));
    const octets = Buffer.from('abc');
    const c = clientDeCle({ url: 'http://venus.test', cleId: CLE_VENUS, cle: cle.privee, source: 'un', ports: portsDeTest(), fetch: f.fetch, horloge: () => T });
    expect(await c.deposer(octets)).toEqual({ conduite: 'confirmer', valeur: { resultat: 'deposee', sha256: SHA_ABC } });
    expect(f.appels.map((a) => [a.url, a.init.method, a.init.body])).toEqual([['http://venus.test/api/_publication/vignette', 'POST', octets]]);
    expect(enveloppeDe(f.appels[0])).toEqual({
      v: 1, action: 'vignette', source: 'un', envoiId: expect.stringMatching(/^[A-Za-z0-9_-]{21}[AQgw]$/), emisLe: '2026-11-18T12:00:00.000Z', nom: SHA_ABC, cleId: CLE_VENUS,
      corps: { octets: 3, sha256: SHA_ABC, encodage: 'brut' },
    });
    const h = f.appels[0].init.headers as Record<string, string>;
    expect(h['X-Reco-Sceau'].startsWith(`${CLE_VENUS}:`)).toBe(true);
    expect(verify(null, Buffer.from(h['X-Reco-Enveloppe'], 'base64url'), cle.publique, Buffer.from(h['X-Reco-Sceau'].slice(CLE_VENUS.length + 1), 'base64url'))).toBe(true);
  });

  it('PR-LISTES L-9 : deposerListes envoie les octets reçus, sous leur SHA-256, sans nom, à l’action des listes', async () => {
    const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const f = faux(async () => new Response(JSON.stringify({ resultat: 'deja-deposee', sha256: SHA_ABC })));
    const octets = Buffer.from('abc');
    const c = clientDeCle({ url: 'http://venus.test', cleId: CLE_VENUS, cle: cle.privee, source: 'un', ports: portsDeTest(), fetch: f.fetch, horloge: () => T });
    expect(await c.deposerListes(octets)).toEqual({ conduite: 'confirmer', valeur: { resultat: 'deja-deposee', sha256: SHA_ABC } });
    expect(f.appels.map((a) => [a.url, a.init.method, a.init.body])).toEqual([['http://venus.test/api/_publication/listes', 'POST', octets]]);
    expect(enveloppeDe(f.appels[0])).toEqual({
      v: 1, action: 'listes', source: 'un', envoiId: expect.stringMatching(/^[A-Za-z0-9_-]{21}[AQgw]$/), emisLe: '2026-11-18T12:00:00.000Z', cleId: CLE_VENUS,
      corps: { octets: 3, sha256: SHA_ABC, encodage: 'brut' },
    });
  });
});
