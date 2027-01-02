/**
 * Les écritures d'un envoi et la relecture de l'arrivée, sur la base de test
 * (plan PR-07 § 4.2.1, étapes 4 ter à 6 bis ; § 5.2) : ECRIT-1 à ECRIT-3
 * (l'ordre des poses et des retraits ; un catalogue construit), SQLP-1, EVTS-1 et
 * EVTS-2 (les événements contre le départ et l'arrivée), REGLE-1, RETOUR-1 ;
 * les vignettes (PR10-D6, D7, 24/11/2026) : un nom sous deux SHA-256 à
 * l'étape 6, un retour vers d'autres octets sous un même nom, un lot refusé
 * faute de vignette puis renvoyé après le dépôt.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { insererLignes, poserEtat, viderSource } from '../../src/server/bdd/lignes.ts';
import { lireCopie } from '../../src/server/catalogue/donneesSite.ts';
import { appliquer } from '../../src/server/publication/appliquer.ts';
import type { Refus } from '../../src/server/publication/refus.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { instantaneExemple } from '../aides/instantaneExemple.ts';
import { citationL, completLibre, episodeL, lienL, lignes, oeuvreL, SRC } from '../catalog/lignesFixture.ts';
import { approuver, banc, complet, etatDeLaBase, issue, L, lot, lotBrut, photo, point, publier, quarantaines, ranger, rangerVignettes, recu, remettre, T0 } from './aidesAppliquer.ts';
import type { Banc } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import { fausseBase } from './fauxPool.ts';
import type { BaseDeTest } from './base.ts';

describe.runIf(BASE)('Les écritures et la relecture, sur la base de test', () => {
  let bt: BaseDeTest;
  let base: Base;
  let b: Banc;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await remettre(base, L(0), 41);
    b = banc(base);
  });
  afterEach(() => b.fermer());
  const comptes = async (): Promise<number> => (await avecConnexion(base, (s) => s.requete('SHOW TABLES'))).length;

  it('ECRIT-1 : une fusion en un lot : citation repointée, fiche perdante et ses liens retirés, redirection posée : appliquée', async () => {
    const d = L(0);
    const arrivee = ({ ...d, oeuvres: d.oeuvres.filter((o) => o.id !== 'a'), liens: [],
      citations: d.citations.map((c) => (c.id === 'c1' ? { ...c, itemId: 'b' } : c)), redirections: [{ de: 'a', vers: 'b' }, { de: 'vieille', vers: 'b' }] });
    const { r } = await publier(b, lot(d, arrivee, point(41, d)));
    expect(issue(r)).toBe('applique 42 ecrite refuse');
    expect((await etatDeLaBase(base)).etat).toMatchObject({ numero: 42, empreinte: empreinte(arrivee) });
  });

  it('ECRIT-2 : une citation repointée vers une œuvre neuve, l’ancienne retirée avec ses liens dans le même lot : appliquée', async () => {
    const d = L(0);
    const arrivee = ({ ...d, oeuvres: [...d.oeuvres.filter((o) => o.id !== 'a'), oeuvreL('n')], liens: [lienL('n', 0, 'https://exemple.fr/n')],
      citations: d.citations.map((c) => (c.id === 'c1' ? { ...c, itemId: 'n' } : c)), redirections: [{ de: 'vieille', vers: 'n' }] });
    const { r } = await publier(b, lot(d, arrivee, point(41, d)));
    expect(issue(r)).toBe('applique 42 ecrite refuse');
    expect((await etatDeLaBase(base)).etat.empreinte).toBe(empreinte(arrivee));
  });

  it('SQLP-1 : apostrophe, titre piégé, casse, GUID de 300, titre de 600 : relus à l’identique ; un GUID de 301 : 400 ligne, aucune requête', async () => {
    const tables = await comptes();
    const d = L(0);
    const g300 = 'G'.repeat(300);
    const arrivee = ({
      ...d,
      episodes: [...d.episodes, episodeL('Kx'), episodeL('kx'), episodeL(g300)],
      oeuvres: d.oeuvres.map((o) => (o.id === 'a' ? oeuvreL('a', { title: 'D’argent et de sang' }) : o.id === 'b' ? oeuvreL('b', { title: "'); DROP TABLE oeuvres; --" }) : o.id === 'c' ? oeuvreL('c', { title: `${'t'.repeat(600)}` }) : o)),
      citations: [...d.citations, citationL('c5', 'a', 'Kx'), citationL('c6', 'a', 'kx'), citationL('c7', 'a', g300)],
    });
    const { r } = await publier(b, lot(d, arrivee, point(41, d)));
    expect(issue(r)).toBe('applique 42 ecrite refuse');
    const titres = await avecConnexion(base, (s) => s.requete("SELECT id, titre FROM oeuvres WHERE id IN ('a', 'b', 'c') ORDER BY id"));
    expect(titres).toEqual([{ id: 'a', titre: 'D’argent et de sang' }, { id: 'b', titre: "'); DROP TABLE oeuvres; --" }, { id: 'c', titre: 't'.repeat(500) }]);
    const guids = await avecConnexion(base, (s) => s.requete("SELECT guid FROM episodes WHERE guid IN ('Kx', 'kx') ORDER BY guid"));
    expect(guids).toHaveLength(2);
    expect((await etatDeLaBase(base)).etat.empreinte).toBe(empreinte(arrivee));
    expect(await comptes()).toBe(tables);
    // 301 caractères : le schéma du corps ne borne pas un GUID (`texte`), le guichet l'accepte ; l'étape 0
    // le refuse par FORMATS.episode (colonnesDeLecture), avant toute requête (un pool simulé, PR-07-2, § 17.2).
    const trop = lot(arrivee, ({ ...arrivee, episodes: [...arrivee.episodes, episodeL('H'.repeat(301))] }), point(42, arrivee));
    const { base: faux, pool } = fausseBase();
    const sansBase = banc(faux);
    try {
      expect(issue(await appliquer(await recu(trop), sansBase.ctx))).toBe('400 ligne');
      expect(pool.appels).toEqual([]);
    } finally {
      sansBase.fermer();
    }
  });

  it('EVTS-1 : supprimer d’une œuvre encore posée, fusionner sans la redirection, emettre d’un identifiant de la base, deux retirerEpisode : 400 evenements, rien d’écrit', async () => {
    const d = L(0);
    const sansA = ({ ...d, oeuvres: d.oeuvres.filter((o) => o.id !== 'a'), liens: [], citations: d.citations.map((c) => (c.id === 'c1' ? { ...c, itemId: 'b' } : c)), redirections: [] });
    const sansE4 = ({ ...d, episodes: d.episodes.filter((e) => e.guid !== 'e4'), citations: d.citations.filter((c) => c.episodeGuid !== 'e4'), oeuvres: d.oeuvres.filter((o) => o.id !== 'd') });
    const cas: [Lignes, unknown[]][] = [
      [L(1), [{ rang: 0, type: 'supprimer', id: 'a' }]],
      [sansA, [{ rang: 0, type: 'fusionner', id: 'a', vers: 'b' }]],
      [L(1), [{ rang: 0, type: 'emettre', id: 'b', cles: [['titre', 'b']] }]],
      [sansE4, [{ rang: 0, type: 'retirerEpisode', guid: 'e4' }, { rang: 1, type: 'retirerEpisode', guid: 'e4' }]],
    ];
    const avant = await photo(base, b);
    for (const [arrivee, evenements] of cas) {
      const { r } = await publier(b, lotBrut(d, arrivee, point(41, d), evenements));
      expect(issue(r), JSON.stringify(evenements)).toBe('400 evenements');
      expect((r as { champs: { detail: string[] } }).champs.detail.every((x) => /^EVT-[34] [a-z0-9]+$/.test(x))).toBe(true);
    }
    expect(await photo(base, b)).toBe(avant);
  });

  it('EVTS-2 : une dernière citation écartée, une première citation sans emettre, une émission sans citation (Q-02), une fusion juste : acceptés', async () => {
    const d = L(0);
    const cas: [Lignes, unknown[]][] = [
      [({ ...d, oeuvres: d.oeuvres.filter((o) => o.id !== 'd'), citations: d.citations.filter((c) => c.id !== 'c4') }), []],
      [({ ...d, oeuvres: [...d.oeuvres, oeuvreL('n')], citations: [...d.citations, citationL('c9', 'n', 'e4')] }), []],
      [d, [{ rang: 0, type: 'emettre', id: 'z', cles: [['titre', 'z']] }]],
      [({ ...d, oeuvres: d.oeuvres.filter((o) => o.id !== 'a'), liens: [], citations: d.citations.map((c) => (c.id === 'c1' ? { ...c, itemId: 'b' } : c)),
        redirections: [{ de: 'a', vers: 'b' }, { de: 'vieille', vers: 'b' }] }), [{ rang: 0, type: 'fusionner', id: 'a', vers: 'b' }]],
    ];
    for (const [arrivee, evenements] of cas) {
      await remettre(base, d, 41);
      b.fermer();
      b = banc(base);
      const { r } = await publier(b, lotBrut(d, arrivee, point(41, d), evenements));
      expect(issue(r), JSON.stringify(evenements)).toBe('applique 42 ecrite refuse');
    }
  });

  it('REGLE-1 : une arrivée de la bonne empreinte qu’une règle du site refuse (REDIR) : 409 regles, ROLLBACK, une quarantaine', async () => {
    const d = L(0);
    const arrivee = ({ ...d, redirections: [...d.redirections, { de: 'b', vers: 'a' }] });
    const { envoi, r } = await publier(b, lot(d, arrivee, point(41, d)));
    expect(issue(r)).toBe('409 regles');
    expect((await quarantaines(base)).map((q) => [q.motif, q.envoi_id])).toEqual([['regles', envoi.enveloppe.envoiId]]);
    expect((await etatDeLaBase(base)).etat).toMatchObject(point(41, d));
    expect(b.journal.infos.some((m) => m.includes('(regles)') && m.includes('REDIR'))).toBe(true);
  });

  it('REGLE-1 (D11) : une ligne de la base hors du schéma, que le lot ne touche pas et que son arrivée compte : 409 regles (schema), une quarantaine', async () => {
    const d = L(0);
    const abimee = { ...d.oeuvres[3], year: 'mille' };
    await avecConnexion(base, (s) => s.requete("UPDATE oeuvres SET donnees = ? WHERE id = 'd'", [canonique(abimee)]));
    const depart = { ...d, oeuvres: [...d.oeuvres.slice(0, 3), abimee] };
    await poserEtat(base, SRC, { ...point(41, depart), modele: 1 });
    const { r } = await publier(b, lotBrut(depart, { ...depart, episodes: [...depart.episodes, episodeL('e5')], citations: [...depart.citations, citationL('c5', 'b', 'e5')] }, point(41, depart)));
    expect(issue(r)).toBe('409 regles');
    expect((await quarantaines(base)).map((q) => q.motif)).toEqual(['regles']);
    expect(b.journal.infos.some((m) => m.includes('(schema)'))).toBe(true);
  });

  it('RETOUR-1 : 41, 42, puis un renvoi complet retour des lignes de 41 : la n° 43 a l’empreinte et les lignes de la 41, et l’heure de la 43', async () => {
    expect(issue((await publier(b, lot(L(0), L(1), point(41, L(0))))).r)).toBe('applique 42 ecrite refuse');
    b.horloge.t = T0 + 3_600_000;
    const { r } = await publier(b, complet(L(0), 'retour', point(42, L(1)), 43), { emisLe: b.horloge.t });
    expect(issue(r)).toBe('applique 43 ecrite refuse');
    const e = (await etatDeLaBase(base)).etat;
    expect(e).toMatchObject({ numero: 43, empreinte: empreinte(L(0)), mis_a_jour: '2026-11-17 13:00:00.000' });
    const copie = await lireCopie(SRC, b.o);
    expect(copie.classe === 'lue' && empreinte(copie.lignes)).toBe(empreinte(L(0)));
    expect(b.service.recharges.at(-1)).toEqual(point(43, L(0)));
  });

  // PR10-D6, D7 : des JPEG pour `typeImage`, chacun d'octets à lui.
  const jpeg = (octet: number): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, octet)]);
  const NOM = 'yt-aaaaaaaaaaa-mq.jpg';
  /** L(0), l'épisode `guid` désignant `NOM` sous `sha256`. */
  const avecVignette = (l: Lignes, guid: string, sha256: string): Lignes => ({ ...l, episodes: l.episodes.map((e) => (e.guid === guid ? { ...e, vignettes: { mq: { nom: NOM, sha256 } } } : e)) });

  it('PR10-D7 : un complet dont deux lignes donnent deux SHA-256 à un nom : 409 vignette-ambigue, la base inchangée, aucune quarantaine ; avec une règle enfreinte, 409 regles d’abord', async () => {
    const [a, c] = [ranger(b.o, jpeg(1)), ranger(b.o, jpeg(2))];
    const ambigue = avecVignette(avecVignette(L(0), 'e1', a), 'e2', c);
    // Le constructeur refuserait ce corps (VIGN) : il est forgé sur un complet sain, l'arrivée et son empreinte remplacées.
    const forger = (l: Lignes) => approuver({ ...completLibre(L(0), 'migration', point(41, L(0)), 42), lignes: l, apres: { numero: 42, empreinte: empreinte(l) } });
    const avant = await photo(base, b);
    const { r } = await publier(b, forger(ambigue));
    expect([issue(r), (r as Refus).champs]).toEqual(['409 vignette-ambigue', { detail: [NOM] }]);
    expect(await photo(base, b)).toBe(avant);
    expect(await quarantaines(base)).toEqual([]);
    // Rangée par sa clé (`de`), comme le guichet l'exige d'un complet ; REDIR la refuse (une œuvre vivante redirigée).
    const horsRegle = { ...ambigue, redirections: [{ de: 'b', vers: 'a' }, ...ambigue.redirections] };
    expect(issue((await publier(b, forger(horsRegle))).r)).toBe('409 regles');
    expect((await quarantaines(base)).map((q) => q.motif)).toEqual(['regles']);
  });

  it('E10 : un retour vers une publication où un nom a d’autres octets qu’au départ : appliqué, le site ne compare pas au départ', async () => {
    const [ancien, nouveau] = [ranger(b.o, jpeg(3)), ranger(b.o, jpeg(4))];
    const depart = avecVignette(L(0), 'e1', nouveau);
    await remettre(base, depart, 41);
    expect(issue((await publier(b, complet(avecVignette(L(0), 'e1', ancien), 'retour', point(41, depart), 42))).r)).toBe('applique 42 ecrite refuse');
  });

  it('PR10-D6 : un lot dont la vignette manque, renvoyé tel quel après le dépôt : 409 puis appliqué, l’approbation consommée une fois', async () => {
    const octets = jpeg(5);
    const arrivee = avecVignette(L(0), 'e1', createHash('sha256').update(octets).digest('hex'));
    const envoi = await recu(lot(L(0), arrivee, point(41, L(0))));
    const avant = await photo(base, b);
    expect(issue(await appliquer(envoi, b.ctx))).toBe('409 vignettes-absentes');
    expect(await photo(base, b)).toBe(avant);
    ranger(b.o, octets);
    expect(issue(await appliquer(envoi, b.ctx))).toBe('applique 42 ecrite refuse');
    expect(issue(await appliquer(envoi, b.ctx))).toBe('deja-applique 42 inchangee');
    expect((await etatDeLaBase(base)).publications).toBe(1);
  });

  // ECRIT-3 : un catalogue entier tel que le constructeur le fait, celui du corpus d'exemple (PR sans données, tranche 6a, 31/12/2026).
  it('ECRIT-3 : un renvoi complet d’un catalogue construit sur une base pleine de lui-même, puis d’un autre catalogue : appliqué', async () => {
    const SOURCE = 'veillees-du-phare';
    const vignettes = fileURLToPath(new URL('../fixtures/vignettes-exemple', import.meta.url));
    const corpus = instantaneExemple().lignes as unknown as Lignes;
    const attendue = empreinte(corpus);
    await migrer(base, MIGRATIONS, SOURCE);
    const autre = ({ ...corpus, episodes: corpus.episodes.slice(0, 2), oeuvres: [], liens: [], citations: [], redirections: [] });
    for (const [depart, numero] of [[corpus, 41], [autre, 50]] as const) {
      await viderSource(base, SOURCE);
      await insererLignes(base, SOURCE, depart);
      await poserEtat(base, SOURCE, { numero, empreinte: empreinte(depart), modele: 1 });
      const bc = banc(base, {}, SOURCE);
      try {
        rangerVignettes(bc.o, corpus, vignettes);
        const envoi = await recu(complet(corpus, 'migration', { numero, empreinte: empreinte(depart) }, numero + 1, { source: SOURCE }));
        expect(issue(await appliquer(envoi, bc.ctx))).toBe(`applique ${numero + 1} ecrite refuse`);
        const [e] = await avecConnexion(base, (s) => s.requete('SELECT numero, empreinte FROM publication_etat WHERE source_id = ?', [SOURCE]));
        expect(e).toEqual({ numero: numero + 1, empreinte: attendue });
      } finally {
        bc.fermer();
      }
    }
    await viderSource(base, SOURCE);
  });
});
