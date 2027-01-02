/**
 * La route `routes.ts`, sans la base de test (plan PR-07 § 4.3.2, la table du
 * § 18.3 ; § 5.3 et § 18.6, ROUTE-3, ROUTE-5, ROUTE-7, ROUTE-9, ROUTE-10 ;
 * PR07-D69, D76, D77, D85, D86) : l'ordre chemin, méthode, vecteurs, guichet,
 * corps, `appliquer`, et ce que chaque sortie écrit dans les journaux, sur un
 * pool simulé et un journal d'envois noté. Les réponses 200 et la base :
 * `routesHttp.test.ts` (HTTP-1).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFUS_SANS_TS } from '../../../src/server/catalogue/routes.mjs';
import { CODES_REFUS, Refus } from '../../../src/server/publication/refus.ts';
import { creerRythme } from '../../../src/server/publication/rythme.ts';
import { creerServiceListes } from '../../../src/server/publication/listes.ts';
import { creerPublication } from '../../../src/server/publication/routes.ts';
import { erreurMysql, fausseBase, requetes } from '../../bdd/fauxPool.ts';
import { horlogeDeTest } from '../catalogue/serviceAides.ts';
import { enClair, envoisNotes, envoyer, servir } from './aidesRoutes.ts';
import type { BancRoutes } from './aidesRoutes.ts';
import { avecCorps, contexte, corpsLot, ENVOI, enveloppe, listesEssai, MAINTENANT,POSTE, requete, scellee, sha256, VENUS } from './aidesGuichet.ts';

const espion = vi.hoisted(() => ({ sansCorps: undefined as 'tout' | 'octets' | undefined, resultat: undefined as unknown }));
vi.mock('../../../src/server/publication/corps.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/server/publication/corps.ts')>();
  const lireCorps = (...a: Parameters<typeof vrai.lireCorps>): ReturnType<typeof vrai.lireCorps> => {
    if (espion.sansCorps === undefined) return vrai.lireCorps(...a);
    const lu = vrai.lireCorps(...a) as { enveloppe: unknown; corps?: unknown };
    return (espion.sansCorps === 'tout' ? { enveloppe: lu.enveloppe } : { enveloppe: lu.enveloppe, corps: lu.corps }) as ReturnType<typeof vrai.lireCorps>;
  };
  return { ...vrai, lireCorps };
});
vi.mock('../../../src/server/publication/appliquer.ts', async (original) => {
  const vrai = await original<typeof import('../../../src/server/publication/appliquer.ts')>();
  return { ...vrai, appliquer: async (...a: Parameters<typeof vrai.appliquer>) => (espion.resultat === undefined ? vrai.appliquer(...a) : espion.resultat) };
});

let r: BancRoutes | undefined;
afterEach(async () => {
  await r?.fermer();
  r = undefined;
  espion.sansCorps = undefined;
  espion.resultat = undefined;
});
const sur = async (plus: Parameters<typeof servir>[1] = {}, repondre?: Parameters<typeof fausseBase>[0]): Promise<BancRoutes & { pool: ReturnType<typeof fausseBase>['pool'] }> => {
  const f = fausseBase(repondre);
  r = await servir(f.base, plus);
  return { ...r, pool: f.pool };
};
const notes = (b: BancRoutes): ReturnType<typeof envoisNotes> => b.ctx.envois as ReturnType<typeof envoisNotes>;
const lot = async (): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> => enClair(avecCorps('lot', corpsLot()));
const msg = (code: (typeof CODES_REFUS)[number]): string => new Refus(code, {}, { scelle: false, fermer: false }).message;

describe('ROUTE-3 : le chemin exact, puis la méthode (D76)', () => {
  it('ROUTE-3 : GET : 405 Allow: POST ; les chemins voisins, une chaîne de requête sur une lecture (D97) : 404 inconnue ; rien au journal d’envois', async () => {
    const b = await sur();
    const g = await envoyer(b.port, '/api/_publication/lot', { methode: 'GET' });
    expect([g.statut, g.corps, g.entetes.allow, g.entetes.connection]).toEqual([405, { erreur: 'methode', message: 'Seule la méthode POST est admise.' }, 'POST', 'close']);
    for (const c of ['/api/_publication/lot/', '/api/_publication/lot?x=1', '/api/_publication/Lot', '/api/_publication/', '/api/_publication', '/api/_publication/vignettes', '/api/_publication/journal?depuis=1', '/api/_publication/etat?x=1', '/api/_publication/export?']) {
      const x = await envoyer(b.port, c, (await lot()));
      expect([c, x.statut, x.corps]).toEqual([c, 404, { erreur: 'inconnue', message: 'Cette route n’existe pas.' }]);
    }
    await Promise.all(b.traites);
    expect([notes(b).lignes, notes(b).comptes]).toEqual([[], []]);
  });
});

describe('PR-10, tranche 5 : la route vignette dépose (PR10-D5, D16)', () => {
  const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const depot = async (cle: string): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> =>
    enClair(scellee('vignette', { env: enveloppe('vignette', image, { cleId: cle }), cle, corps: image }));
  const court = sha256(image).slice(0, 8);

  it('VIGN-R1 : un dépôt de venus, 200 deposee, puis deja-deposee ; de la clé du poste, 403 depot-refuse ; sous des vecteurs en écart, le dépôt n’est pas arrêté ; les journaux sans numéro', async () => {
    const b = await sur({ vecteurs: ['v0 : un écart'] });
    const x = await envoyer(b.port, '/api/_publication/vignette', await depot(VENUS));
    expect([x.statut, x.corps]).toEqual([200, { resultat: 'deposee', sha256: sha256(image) }]);
    const y = await envoyer(b.port, '/api/_publication/vignette', await depot(VENUS));
    expect([y.statut, y.corps]).toEqual([200, { resultat: 'deja-deposee', sha256: sha256(image) }]);
    const z = await envoyer(b.port, '/api/_publication/vignette', await depot(POSTE));
    expect([z.statut, z.corps.erreur]).toEqual([403, 'depot-refuse']);
    await Promise.all(b.traites);
    expect(readFileSync(join(b.b.dossier, 'vignettes', sha256(image))).equals(image)).toBe(true);
    expect(notes(b).lignes.map((l) => [l.action, l.issue, l.motif, l.cleId])).toEqual([['vignette', 'ok', 'deposee', VENUS], ['vignette', 'deja', 'deja-deposee', VENUS], ['vignette', 'refus', 'depot-refuse', POSTE]]);
    expect(b.b.journal.infos.filter((l) => l.startsWith('[publication] vignette'))).toEqual([
      `[publication] vignette ok deposee, clé ${VENUS}, envoi ${ENVOI}, vignette ${court}`,
      `[publication] vignette deja deja-deposee, clé ${VENUS}, envoi ${ENVOI}, vignette ${court}`,
      `[publication] vignette refus depot-refuse, clé ${POSTE}, envoi ${ENVOI}, vignette ${court}`,
    ]);
  });

  it('VIGN-R2 : l’écriture en panne : 500 interne, l’erreur au journal, la ligne d’envois en refus, aucun provisoire laissé', async () => {
    const f = fausseBase();
    r = await servir(f.base);
    const rename = async (): Promise<void> => { throw Object.assign(new Error('disque plein'), { code: 'ENOSPC' }); };
    r.ctx.donnees.fs = { rename };
    const x = await envoyer(r.port, '/api/_publication/vignette', await depot(VENUS));
    expect([x.statut, x.corps.erreur]).toEqual([500, 'interne']);
    await Promise.all(r.traites);
    expect(r.b.journal.erreurs).toEqual(['[publication] vignette : erreur inattendue de la route : 500 : Error: disque plein']);
    expect(notes(r).lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'interne']]);
    expect(readdirSync(join(r.b.dossier, 'vignettes'))).toEqual([]);
  });

  it('R1.7 (PR07-D68) : un dépôt d’une autre source : 400 source, rien d’écrit, comme une lecture ou un envoi', async () => {
    const b = await sur();
    const autre = await enClair(scellee('vignette', { env: enveloppe('vignette', image, { source: 'une-autre-source' }), cle: VENUS, corps: image }));
    const x = await envoyer(b.port, '/api/_publication/vignette', autre);
    expect([x.statut, x.corps.erreur]).toEqual([400, 'source']);
    await Promise.all(b.traites);
    expect(existsSync(join(b.b.dossier, 'vignettes', sha256(image)))).toBe(false);
  });
});

describe('PR-LISTES, tranche 1b : la route listes écrit la table (L-1, L-2, L-4)', () => {
  const corps = Buffer.from(JSON.stringify(listesEssai()), 'utf8');
  const depot = async (o = corps, cle = VENUS, plus: Record<string, unknown> = {}): Promise<{ entetes: Record<string, string | undefined>; corps: Buffer }> =>
    enClair(scellee('listes', { env: enveloppe('listes', o, { cleId: cle, ...plus }), cle, corps: o }));
  /** Une table `listes` d'une ligne au plus, sur le pool simulé. */
  const table = (deja?: string): NonNullable<Parameters<typeof fausseBase>[0]> => {
    let pose: unknown = deja;
    return (sql, valeurs) => {
      if (sql.startsWith('INSERT INTO listes')) pose = valeurs[1];
      return sql.includes('AS sha256 FROM listes') && pose !== undefined ? [{ sha256: pose }] : [];
    };
  };
  const ecritures = (pool: ReturnType<typeof fausseBase>['pool']): (readonly unknown[])[] =>
    pool.appels.filter((a) => a.sql.startsWith('INSERT INTO listes')).map((a) => a.valeurs);

  it('LIST-R1 : un dépôt de venus, 200 deposee, la ligne écrite telle que reçue ; rejoué : deja-deposee, sans seconde écriture ; sous des vecteurs en écart aussi', async () => {
    const b = await sur({ vecteurs: ['v0 : un écart'] }, table());
    const x = await envoyer(b.port, '/api/_publication/listes', await depot());
    expect([x.statut, x.corps]).toEqual([200, { resultat: 'deposee', sha256: sha256(corps) }]);
    const y = await envoyer(b.port, '/api/_publication/listes', await depot());
    expect([y.statut, y.corps]).toEqual([200, { resultat: 'deja-deposee', sha256: sha256(corps) }]);
    await Promise.all(b.traites);
    expect(ecritures(b.pool)).toEqual([['un', sha256(corps), corps.toString('utf8'), '2026-11-17 12:00:00.000']]);
    expect(notes(b).lignes.map((l) => [l.action, l.issue, l.motif])).toEqual([['listes', 'ok', 'deposee'], ['listes', 'deja', 'deja-deposee']]);
    const court = sha256(corps).slice(0, 8);
    expect(b.b.journal.infos.filter((l) => l.startsWith('[publication] listes'))).toEqual([
      `[publication] listes ok deposee, clé ${VENUS}, envoi ${ENVOI}, listes ${court}`,
      `[publication] listes deja deja-deposee, clé ${VENUS}, envoi ${ENVOI}, listes ${court}`,
    ]);
  });

  it('LIST-R2 : la clé du poste, une autre source, gzip, un corps hors schéma, pas du JSON ou vide : refusés, la table n’est pas écrite', async () => {
    const b = await sur();
    const http_ = listesEssai();
    http_.toutes.spotify = 'http://open.spotify.com/playlist/aT';
    const cas = [
      await depot(corps, POSTE),
      await depot(corps, VENUS, { source: 'une-autre-source' }),
      await depot(Buffer.from(JSON.stringify(http_), 'utf8')),
      await depot(Buffer.from('{ illisible', 'utf8')),
      await depot(corps, VENUS, { corps: { octets: corps.length, sha256: sha256(corps), encodage: 'gzip' } }),
      await depot(Buffer.alloc(0)),
    ];
    const reponses: unknown[] = [];
    for (const c of cas) {
      const x = await envoyer(b.port, '/api/_publication/listes', c);
      reponses.push([x.statut, x.corps.erreur]);
    }
    const forme = [400, 'corps-forme'];
    expect(reponses).toEqual([[403, 'depot-refuse'], [400, 'source'], forme, forme, forme, forme]);
    expect(requetes(b.pool).filter((s) => s.includes('listes'))).toEqual([]);
  });

  it('LIST-R3 : un texte au schéma qui n’est pas de l’UTF-8, ou précédé d’un BOM : 400 corps-forme, rien d’écrit (le contenu gardé est celui que le sha256 couvre)', async () => {
    const b = await sur();
    const l = listesEssai();
    l.toutes.nom = 'é';
    for (const corps of [Buffer.from(JSON.stringify(l), 'latin1'), Buffer.from(`\uFEFF${JSON.stringify(l)}`)]) {
      const x = await envoyer(b.port, '/api/_publication/listes', await depot(corps));
      expect([x.statut, x.corps.erreur]).toEqual([400, 'corps-forme']);
    }
    expect(ecritures(b.pool)).toEqual([]);
  });

  /** Le service des listes que le site sert, sur la base et le dossier du banc ; ses minuteries n'avancent pas. */
  const servies = (b: BancRoutes): { capture(): { sha256: string } | null; copie(): string | undefined } => {
    b.ctx.listes = creerServiceListes({
      base: b.ctx.base, source: 'un', donnees: b.ctx.donnees, journal: b.ctx.journal,
      service: { publicationsPermises: () => true }, minuteries: horlogeDeTest().minuteries,
    });
    const chemin = join(b.b.dossier, 'listes.json');
    return { capture: () => b.ctx.listes?.capture() ?? null, copie: () => (existsSync(chemin) ? (JSON.parse(readFileSync(chemin, 'utf8')) as { contenu: string }).contenu : undefined) };
  };

  it('LIST-R5 (L-6) : un rejeu deja-deposee répare la mémoire et la copie ; un nouveau dépôt les remplace', async () => {
    const b = await sur({}, table(sha256(corps)));
    const s = servies(b);
    expect([s.capture(), s.copie()]).toEqual([null, undefined]);
    const x = await envoyer(b.port, '/api/_publication/listes', await depot());
    expect([x.corps.resultat, s.capture()?.sha256, s.copie()]).toEqual(['deja-deposee', sha256(corps), corps.toString('utf8')]);
    const autre = listesEssai();
    autre.toutes.nom = 'Toutes, bis';
    const bis = Buffer.from(JSON.stringify(autre), 'utf8');
    const y = await envoyer(b.port, '/api/_publication/listes', await depot(bis));
    expect([y.corps.resultat, s.capture()?.sha256, s.copie()]).toEqual(['deposee', sha256(bis), bis.toString('utf8')]);
  });

  it('LIST-R4 : la base en panne : 503 base, Retry-After, la ligne [publication] et le motif au journal ; la mémoire et la copie restent', async () => {
    const b = await sur({}, (sql) => (sql.startsWith('INSERT INTO listes') ? erreurMysql(1205) : []));
    const s = servies(b);
    const x = await envoyer(b.port, '/api/_publication/listes', await depot());
    expect([s.capture(), s.copie()]).toEqual([null, undefined]);
    expect([x.statut, x.corps.erreur, x.entetes['retry-after']]).toEqual([503, 'base', '30']);
    await Promise.all(b.traites);
    expect(b.b.journal.infos).toContain('[publication] les listes ne s’écrivent pas : base : verrou-attente (1205)');
    expect(notes(b).lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'base']]);
  });
});

describe('ROUTE-5 : des vecteurs en écart (D28, D76, D86)', () => {
  it('ROUTE-5 : lot et complet 503 vecteurs, avant le guichet ; le journal liste vingt écarts au plus, une fois à la création', async () => {
    const ecarts = Array.from({ length: 25 }, (_, i) => `v${i} : obtenu x, attendu y (vecteurs-lot.json)`);
    // Une place au rythme : une requête scellée qui passerait le guichet la prendrait.
    const rythme = creerRythme(() => MAINTENANT);
    for (let i = 0; i < 119; i++) rythme.accepter();
    const b = await sur({ vecteurs: ecarts, rythme });
    expect(b.b.journal.infos).toEqual([
      '[publication] 25 écart(s) des vecteurs : lot et complet répondent 503 vecteurs',
      ...ecarts.slice(0, 20).map((e) => `[publication] écart des vecteurs : ${e}`),
    ]);
    for (const action of ['lot', 'complet']) {
      const x = await envoyer(b.port, `/api/_publication/${action}`, { entetes: { 'x-reco-enveloppe': '!' } });
      expect([x.statut, x.corps, x.entetes['retry-after'], x.entetes.connection]).toEqual([503, { erreur: 'vecteurs', message: msg('vecteurs') }, undefined, 'close']);
    }
    const scellee = await envoyer(b.port, '/api/_publication/lot', await lot());
    expect(scellee.statut).toBe(503);
    await Promise.all(b.traites);
    // Le guichet n'a pas été atteint : la place du rythme est encore libre, le corps jamais lu.
    expect([rythme.accepter(), rythme.accepter()]).toEqual([true, false]);
    expect([notes(b).lignes, notes(b).comptes]).toEqual([[], []]);
  });
});

describe('ROUTE-9 (D77) et les journaux de chaque sortie', () => {
  it('ROUTE-9 : 503 base, Retry-After 30 ; la ligne d’envois de la requête scellée, issue refus', async () => {
    const b = await sur();
    b.pool.echecPrise = erreurMysql(undefined, 'ECONNREFUSED');
    const { entetes, corps } = await lot();
    const x = await envoyer(b.port, '/api/_publication/lot', { entetes, corps });
    expect([x.statut, x.corps, x.entetes['retry-after'], x.entetes.connection]).toEqual([503, { erreur: 'base', message: msg('base') }, '30', 'keep-alive']);
    await Promise.all(b.traites);
    expect(notes(b).lignes).toEqual([{ action: 'lot', issue: 'refus', motif: 'base', cleId: VENUS, envoiId: ENVOI, octets: String(corps.length) }]);
    expect(b.b.journal.infos.at(-1)).toBe(`[publication] lot refus base, clé ${VENUS}, envoi ${ENVOI}`);
  });

  it('ROUTE-9 : 429 rythme, Retry-After 60, la connexion fermée, scellé ; un sceau faux compté, sans ligne', async () => {
    const rythme = creerRythme(() => MAINTENANT);
    for (let i = 0; i < 120; i++) rythme.accepter();
    const b = await sur({ rythme });
    const x = await envoyer(b.port, '/api/_publication/lot', await lot());
    expect([x.statut, x.corps.erreur, x.entetes['retry-after'], x.entetes.connection]).toEqual([429, 'rythme', '60', 'close']);
    const faux = await lot();
    const y = await envoyer(b.port, '/api/_publication/lot', { entetes: { ...faux.entetes, 'x-reco-sceau': `${VENUS}:${'A'.repeat(86)}` }, corps: faux.corps });
    expect([y.statut, y.corps.erreur, y.entetes['retry-after']]).toEqual([401, 'sceau', undefined]);
    await Promise.all(b.traites);
    expect(notes(b).lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'rythme']]);
    expect(notes(b).comptes).toEqual(['sceau']);
  });

  it('ROUTE-9 : 500 interne et 503 publications-refusees, sans Retry-After', async () => {
    const b = await sur({ crochet: () => { throw new Error('crochet de test'); } });
    const x = await envoyer(b.port, '/api/_publication/lot', await lot());
    expect([x.statut, x.corps.erreur, x.entetes['retry-after']]).toEqual([500, 'interne', undefined]);
    b.b.service.permises = false;
    const y = await envoyer(b.port, '/api/_publication/lot', await lot());
    expect([y.statut, y.corps.erreur, y.entetes['retry-after']]).toEqual([503, 'publications-refusees', undefined]);
  });

  for (const sansCorps of ['tout', 'octets'] as const) {
    it(`rang 11 (D39) : une exception de la route (lireCorps sans ${sansCorps === 'tout' ? 'corps' : 'octets'}) : 500 interne, la pile au journal, la ligne d’envois scellée`, async () => {
      espion.sansCorps = sansCorps;
      const b = await sur();
      const x = await envoyer(b.port, '/api/_publication/lot', await lot());
      expect([x.statut, x.corps, x.entetes.connection]).toEqual([500, { erreur: 'interne', message: msg('interne') }, 'keep-alive']);
      await Promise.all(b.traites);
      expect(b.b.journal.erreurs).toEqual([expect.stringMatching(/^\[publication\] lot : erreur inattendue de la route : 500 : Error: lireCorps : un envoi sans corps/)]);
      expect(notes(b).lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'interne']]);
    });
  }

  it('F8 : 200 applique, issue ok et le numéro au journal ; 200 deja-applique, issue deja ; le corps de la réponse est le résultat', async () => {
    const b = await sur();
    const applique = { resultat: 'applique', numero: 5, empreinte: 'f'.repeat(64), copie: 'ecrite', instantane: 'servi' };
    espion.resultat = applique;
    const x = await envoyer(b.port, '/api/_publication/lot', await lot());
    expect([x.statut, x.corps, x.entetes.connection, x.entetes['retry-after']]).toEqual([200, applique, 'keep-alive', undefined]);
    espion.resultat = { resultat: 'deja-applique', numero: 5, empreinte: 'f'.repeat(64), copie: 'inchangee' };
    await envoyer(b.port, '/api/_publication/lot', await lot());
    await Promise.all(b.traites);
    expect(notes(b).lignes.map((l) => [l.issue, l.motif])).toEqual([['ok', 'applique'], ['deja', 'deja-applique']]);
    expect(b.b.journal.infos.slice(-2)).toEqual([
      `[publication] lot ok applique, clé ${VENUS}, envoi ${ENVOI}, n° 5`,
      `[publication] lot deja deja-applique, clé ${VENUS}, envoi ${ENVOI}, n° 5`,
    ]);
  });

  it('rang 9 : un refus de lireCorps (409 modele) porte ses champs, garde la connexion, et a sa ligne d’envois', async () => {
    const b = await sur();
    // Un ancien corps (modèle 1) : venus pas encore à jour reçoit le modèle du site.
    const x = await envoyer(b.port, '/api/_publication/lot', await enClair(avecCorps('lot', corpsLot({ modele: 1 }))));
    expect([x.statut, x.corps, x.entetes.connection]).toEqual([409, { erreur: 'modele', message: msg('modele'), modele: 2 }, 'keep-alive']);
    await Promise.all(b.traites);
    expect(notes(b).lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'modele']]);
  });

  it('S5 : un refus scellé formats d’un envoiId hors forme : la ligne d’envois porte le texte reçu, le journal du serveur « (hors forme) »', async () => {
    const b = await sur();
    const x = await envoyer(b.port, '/api/_publication/lot', await enClair(avecCorps('lot', corpsLot(), { envoiId: 'pas-un-identifiant' })));
    expect([x.statut, x.corps.erreur]).toEqual([400, 'formats']);
    await Promise.all(b.traites);
    expect(notes(b).lignes.map((l) => [l.motif, l.envoiId])).toEqual([['formats', 'pas-un-identifiant']]);
    expect(b.b.journal.infos.at(-1)).toBe(`[publication] lot refus formats, clé ${VENUS}, envoi (hors forme)`);
  });

  it('D88 : arreter arrête le journal d’envois', async () => {
    const b = await sur();
    const arrete = vi.fn();
    b.ctx.envois.arreter = arrete;
    b.pub.arreter();
    expect(arrete).toHaveBeenCalledTimes(1);
  });
});

describe('ROUTE-10 (D85) et le corps coupé (D69), sur une requête simulée', () => {
  const faux = (o: { writeHead?: () => never } = {}) => {
    const vu = { detruite: false, ecrit: [] as unknown[] };
    const res = { socket: { destroySoon: () => undefined }, writeHead: o.writeHead ?? ((...a: unknown[]) => void vu.ecrit.push(...a)), end: (t: string) => void vu.ecrit.push(t), destroy: () => void (vu.detruite = true) };
    return { res, vu };
  };

  it('ROUTE-10 : writeHead lève : la promesse est tenue, la connexion détruite, le journal le dit', async () => {
    const b = bancSimule();
    const { res, vu } = faux({ writeHead: () => { throw new Error('en-têtes déjà partis'); } });
    const req = Object.assign(requete({}), { url: '/api/_publication/x', method: 'POST', destroyed: false });
    await expect(b.pub.traiter(req as never, res as never)).resolves.toBeUndefined();
    expect(vu.detruite).toBe(true);
    expect(b.journal.erreurs).toEqual(['[publication] la réponse ne s’écrit pas, la connexion est détruite : Error: en-têtes déjà partis']);
  });

  it('D69 : le client coupe pendant le corps : 400 longueur, la ligne d’envois, et « corps coupé » au journal, sans pile', async () => {
    const b = bancSimule();
    const sim = avecCorps('lot', corpsLot());
    sim[Symbol.asyncIterator] = async function* coupe() {
      yield Buffer.alloc(10);
      throw Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
    };
    const req = Object.assign(sim, { url: '/api/_publication/lot', method: 'POST', destroyed: true });
    const { res, vu } = faux();
    await b.pub.traiter(req as never, res as never);
    expect(vu.ecrit[0]).toBe(400);
    expect(b.envois.lignes.map((l) => [l.issue, l.motif])).toEqual([['refus', 'longueur']]);
    expect([b.journal.infos.at(-1), b.journal.erreurs]).toEqual([`[publication] lot refus longueur (corps coupé, ECONNRESET), clé ${VENUS}, envoi ${ENVOI}`, []]);
  });

  it('D69 : un 400 longueur d’un client resté là (le Content-Length faux) ne dit pas « corps coupé »', async () => {
    const b = bancSimule();
    const sim = avecCorps('lot', corpsLot());
    sim.headers['content-length'] = '1';
    const req = Object.assign(sim, { url: '/api/_publication/lot', method: 'POST', destroyed: false });
    const { res } = faux();
    await b.pub.traiter(req as never, res as never);
    expect(b.journal.infos.at(-1)).toBe(`[publication] lot refus longueur, clé ${VENUS}, envoi ${ENVOI}`);
  });

  /** Une requête scellée refusée à l'étape 4 (le `Content-Length` faux) : 400 `longueur`, une ligne d'`envois`. */
  const scelleeRefusee = () => {
    const sim = avecCorps('lot', corpsLot());
    sim.headers['content-length'] = '1';
    return Object.assign(sim, { url: '/api/_publication/lot', method: 'POST', destroyed: false });
  };

  it('D85-1 : le journal du serveur lève sur la ligne [publication] : la réponse est partie, la ligne d’envois écrite, l’erreur journalisée, la promesse tenue', async () => {
    const b = bancSimule({ info: true });
    const { res, vu } = faux();
    await expect(b.pub.traiter(scelleeRefusee() as never, res as never)).resolves.toBeUndefined();
    expect([vu.ecrit[0], b.envois.lignes.map((l) => l.motif)]).toEqual([400, ['longueur']]);
    expect(b.journal.erreurs).toEqual([`[publication] lot : la ligne du journal de l’envoi ${ENVOI} ne s’écrit pas : Error: journal plein`]);
  });

  it('D85-2 : la ligne d’envois rejette : la réponse est partie, l’erreur journalisée avec l’envoi, la promesse tenue', async () => {
    const b = bancSimule();
    b.envois.noter = async () => { throw new Error('noter lève'); };
    const { res, vu } = faux();
    await expect(b.pub.traiter(scelleeRefusee() as never, res as never)).resolves.toBeUndefined();
    expect([vu.ecrit[0], b.journal.erreurs]).toEqual([400, [`[publication] lot : la ligne d’envois de l’envoi ${ENVOI} ne s’écrit pas : Error: noter lève`]]);
  });

  it('D85-3 : la route lève (rang 11) et le journal lève sur toute écriture : le 500 interne part quand même, la console le dit, la promesse tenue', async () => {
    espion.sansCorps = 'tout';
    const console_ = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const b = bancSimule({ info: true, erreur: true });
      const req = Object.assign(avecCorps('lot', corpsLot()), { url: '/api/_publication/lot', method: 'POST', destroyed: false });
      const { res, vu } = faux();
      await expect(b.pub.traiter(req as never, res as never)).resolves.toBeUndefined();
      expect([vu.ecrit[0], b.envois.lignes.map((l) => l.motif)]).toEqual([500, ['interne']]);
      expect(console_.mock.calls.map((a) => a.join(' '))).toEqual([
        '[publication] lot : erreur inattendue de la route : 500 ; le journal du serveur lève aussi (sans code)',
        `[publication] lot : la ligne du journal de l’envoi ${ENVOI} ne s’écrit pas ; le journal du serveur lève aussi (sans code)`,
      ]);
    } finally {
      console_.mockRestore();
    }
  });

  it('ROUTE-3b (F2) : le préfixe est celui de routes.mjs, importé et non recopié', async () => {
    vi.resetModules();
    vi.doMock('../../../src/server/catalogue/routes.mjs', async (original) => ({ ...(await original<object>()), PREFIXE_PUBLICATION: '/api/_autre' }));
    try {
      const { creerPublication: autre } = await import('../../../src/server/publication/routes.ts');
      const b = bancSimule({}, autre);
      const { res, vu } = faux();
      await b.pub.traiter(Object.assign(requete({}), { url: '/api/_autre/lot', method: 'GET', destroyed: false }) as never, res as never);
      expect(vu.ecrit[0]).toBe(405);
    } finally {
      vi.doUnmock('../../../src/server/catalogue/routes.mjs');
      vi.resetModules();
    }
  });
});

/** Une publication sans serveur, pour des requêtes et des réponses simulées ; `leve` : les écritures du journal qui lèvent. */
function bancSimule(leve: { info?: boolean; erreur?: boolean } = {}, creer: typeof creerPublication = creerPublication) {
  const journal = { infos: [] as string[], erreurs: [] as string[] };
  const envois = envoisNotes();
  const { base } = fausseBase();
  const pub = creer({
    ...contexte(), base, source: 'x', donnees: { env: {} }, file: { ecrire: async () => 'ecrite' as const }, maintenant: () => MAINTENANT,
    service: { numeroServiMax: () => 0, publicationsPermises: () => true, recharger: async () => ({ statut: 'refuse', motif: 'x' }) },
    journal: {
      info: (m) => { if (leve.info) throw new Error('journal plein'); journal.infos.push(m); },
      erreur: (m, e) => { if (leve.erreur) throw new Error('journal plein'); journal.erreurs.push(`${m} : ${String(e)}`); },
    },
    vecteurs: [], envois,
  });
  return { pub, journal, envois };
}

describe('ROUTE-7 : la table fermée des codes', () => {
  it('ROUTE-7 : chaque code tient en 32 caractères ASCII, et chaque refus levé dans src/server/publication/ porte un code de la table', () => {
    for (const c of CODES_REFUS) expect(/^[a-z0-9-]{1,32}$/.test(c), c).toBe(true);
    const dossier = 'src/server/publication/';
    const vus = new Set<string>();
    for (const f of readdirSync(dossier).filter((n) => n.endsWith('.ts'))) {
      const texte = readFileSync(dossier + f, 'utf8');
      for (const m of texte.matchAll(/(?:\b(?:refus|refusDe|avant|annuler)\(|new Refus\(|apres\(env, )'([^']+)'/g)) vus.add(m[1]);
    }
    expect(vus.size).toBeGreaterThan(30);
    for (const c of vus) expect(CODES_REFUS, c).toContain(c);
  });

  it('ROUTE-7 (D74) : les deux refus écrits sans .ts ont le statut et le message de la table de refus.ts', () => {
    for (const [code, [statut, message]] of Object.entries(REFUS_SANS_TS) as [(typeof CODES_REFUS)[number], [number, string]][]) {
      const t = new Refus(code, {}, { scelle: false, fermer: true });
      expect([code, statut, message]).toEqual([code, t.statut, t.message]);
    }
    expect(Object.keys(REFUS_SANS_TS)).toEqual(['inconnue', 'configuration']);
  });
});
