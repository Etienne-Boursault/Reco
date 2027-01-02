/**
 * Les routes sur la base de test (plan PR-07 § 5.3 et § 18.6 : JRNL-2, JRNL-3,
 * MODL-1 ; `04` § 4 ; PR07-D24, D41, D48, S5, R9) : les lignes d'`envois` et
 * de `refus_par_heure` écrites pour de bon, la base perdue au moment du
 * journal, et le modèle du site tiré de ses migrations. Les requêtes sont
 * simulées (en-têtes et corps), passées à `traiter` avec une fausse réponse :
 * `Content-Length` peut y valoir 3 000 000 000.
 */
import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { lecteurDeLInstantane } from '../../src/lib/catalog/lecteurInstantane.ts';
import { avecConnexion } from '../../src/server/bdd/connexion.ts';
import type { Base } from '../../src/server/bdd/connexion.ts';
import { ecrireCopie, ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';
import { creerService } from '../../src/server/lancement.ts';
import { creerJournalEnvois } from '../../src/server/publication/journalEnvois.ts';
import type { JournalEnvois } from '../../src/server/publication/journalEnvois.ts';
import { migrer, MIGRATIONS } from '../../src/server/publication/migrations/index.ts';
import { creerPublication } from '../../src/server/publication/routes.ts';
import { creerServiceListes } from '../../src/server/publication/listes.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { horlogeDeTest } from '../server/catalogue/serviceAides.ts';
import { contexte, enveloppe, listesEssai, MAINTENANT, POSTE, requete, scellee, sha256, texte, VENUS } from '../server/publication/aidesGuichet.ts';
import { contexteEtat } from '../server/publication/aidesLectures.ts';
import { lireEtat } from '../../src/server/publication/etat.ts';
import { approuver, banc, basePiegee, complet, etatDeLaBase, iso, L, lot, nouvelId, point, remettre, scellerEnvoi, T0 } from './aidesAppliquer.ts';
import type { Banc, Piege } from './aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from './base.ts';
import type { BaseDeTest } from './base.ts';
import { erreurMysql } from './fauxPool.ts';

const xDe = (nom: string): string => (contexte().cles.get(nom) as unknown as { export(o: object): { x: string } }).export({ format: 'jwk' }).x;

/** Une fausse réponse : rien n'est envoyé, le statut est noté. */
const reponse = () => {
  const vu: { statut?: number } = {};
  return { vu, res: { socket: { destroySoon: () => undefined }, writeHead: (s: number) => void (vu.statut = s), end: () => undefined, destroy: () => undefined } };
};
const simulee = (sim: ReturnType<typeof requete>, action = 'lot') => Object.assign(sim, { url: `/api/_publication/${action}`, method: 'POST', destroyed: false });

describe.runIf(BASE)('Les routes sur la base de test : envois, refus_par_heure, modèle', () => {
  let bt: BaseDeTest;
  let base: Base;
  let piegee: Base;
  const piege: Piege = {};
  let b: Banc;
  let envois: JournalEnvois;
  let journal: string[];
  let verser: () => Promise<void>;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    base = bt.ouvrir();
    piegee = basePiegee(bt, piege);
    await migrer(base, MIGRATIONS, SRC);
  });
  afterAll(async () => {
    await base?.fermer();
    await piegee?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    delete piege.avant;
    await remettre(base, L(0), 41);
    await avecConnexion(base, async (s) => {
      await s.requete('DELETE FROM envois');
      await s.requete('DELETE FROM refus_par_heure');
      await s.requete('DELETE FROM listes');
    });
    b = banc(base);
    await ecrireTemoin(SRC, { ...point(41, L(0)), envoiId: nouvelId() }, b.o);
    await ecrireCopie(SRC, 41, L(0), iso(T0), b.o);
    journal = [];
    const j = { info: (m: string) => void journal.push(m), erreur: (m: string, e: unknown) => void journal.push(`${m} : ${e instanceof Error ? e.stack : String(e)}`) };
    b.ctx.journal = j;
    envois = creerJournalEnvois({ base: piegee, maintenant: () => T0, minuteries: { planifier: (_ms, fn) => { verser = fn; return () => undefined; } }, journal: j });
  });
  afterEach(() => b.fermer());
  const publication = () => creerPublication({ ...contexte(), ...b.ctx, vecteurs: [], envois });
  const traiter = async (sim: ReturnType<typeof requete>, action = 'lot'): Promise<number | undefined> => {
    const { vu, res } = reponse();
    await publication().traiter(simulee(sim, action) as never, res as never);
    return vu.statut;
  };
  const lignes = (): Promise<Record<string, unknown>[]> => avecConnexion(base, (s) => s.requete('SELECT * FROM envois ORDER BY id'));

  it('JRNL-2 : une ligne par requête scellée, les colonnes de 04 § 4, le refus après le corps ; aucune pour un refus non scellé ; refus_par_heure 3 et 2', async () => {
    const perime = scellerEnvoi(lot(L(5), L(6), point(41, L(5))));
    expect(await traiter(perime)).toBe(409);
    const { approbationId: _a, ...schema } = enveloppe('lot', Buffer.alloc(0), { motif: 'remise' });
    expect(await traiter(scellee('lot', { env: schema }))).toBe(400);
    const octets = Buffer.from(texte(enveloppe('lot')), 'base64url');
    for (let i = 0; i < 3; i++) await traiter(requete({ 'x-reco-enveloppe': octets.toString('base64url'), 'x-reco-sceau': `${VENUS}:${'A'.repeat(86)}` }));
    for (let i = 0; i < 2; i++) await traiter(requete({ 'x-reco-enveloppe': '!' }));
    const [l, ...reste] = await lignes();
    expect(reste).toEqual([]);
    expect(Object.keys(l).sort()).toEqual(['action', 'cle_id', 'envoi_id', 'id', 'issue', 'le', 'motif', 'octets']);
    expect([l.action, l.issue, l.motif, l.cle_id, l.envoi_id, l.octets]).toEqual(['lot', 'refus', 'depart', VENUS, perime.headers['x-reco-enveloppe'] && JSON.parse(Buffer.from(perime.headers['x-reco-enveloppe'] as string, 'base64url').toString()).envoiId, Number(perime.headers['content-length'])]);
    await verser();
    const comptes = await avecConnexion(base, (s) => s.requete('SELECT motif, nombre FROM refus_par_heure ORDER BY motif'));
    expect(comptes).toEqual([{ motif: 'enveloppe-illisible', nombre: 2 }, { motif: 'enveloppe-schema', nombre: 1 }, { motif: 'sceau', nombre: 3 }]);
  });

  it('PR-LISTES L-4 : le dépôt écrit la ligne de la source, la remplace, ne la réécrit pas à l’identique ; etat rend son sha256', async () => {
    const corpsDe = (l: ReturnType<typeof listesEssai>): Buffer => Buffer.from(JSON.stringify(l), 'utf8');
    const deposer = (corps: Buffer): Promise<number | undefined> => traiter(scellee('listes', { env: enveloppe('listes', corps), corps }), 'listes');
    const table = (): Promise<Record<string, unknown>[]> => avecConnexion(base, (s) => s.requete('SELECT * FROM listes'));
    const premier = listesEssai();
    premier.toutes.nom = 'Écoute 🎵';
    const un = corpsDe(premier);
    const deux = corpsDe(listesEssai());
    expect((await lireEtat(contexteEtat(b))).listes).toBeNull();
    // L-6 : le site qui reçoit le dépôt, et un autre processus (son dossier à lui) qui ne le voit que par la base.
    const monter = (dossier: string) => {
      const h = horlogeDeTest();
      const listes = creerServiceListes({ base, source: SRC, donnees: { env: { RECO_DONNEES_DIR: dossier } }, service: b.ctx.service, minuteries: h.minuteries, journal: b.ctx.journal });
      return { h, listes };
    };
    const site = monter(b.dossier);
    const autre = monter(join(b.dossier, 'autre'));
    Object.assign(b.ctx, { listes: site.listes });
    await autre.h.avancer(0);
    expect(autre.listes.capture()).toBeNull();
    expect(await deposer(un)).toBe(200);
    expect(site.listes.capture()).toEqual({ sha256: sha256(un), listes: premier });
    expect(await table()).toEqual([{ source_id: SRC, sha256: sha256(un), contenu: un.toString('utf8'), recu_le: '2026-11-17 12:00:00.000' }]);
    await autre.h.avancer(60_000);
    expect(autre.listes.capture()).toEqual({ sha256: sha256(un), listes: premier });
    b.horloge.t += 1_000;
    expect(await deposer(deux)).toBe(200);
    await autre.h.avancer(60_000);
    expect([site.listes.capture()?.sha256, autre.listes.capture()?.sha256]).toEqual([sha256(deux), sha256(deux)]);
    site.listes.arreter();
    autre.listes.arreter();
    b.horloge.t += 1_000;
    expect(await deposer(deux)).toBe(200);
    expect(await table()).toEqual([{ source_id: SRC, sha256: sha256(deux), contenu: deux.toString('utf8'), recu_le: '2026-11-17 12:00:01.000' }]);
    expect((await lireEtat(contexteEtat(b))).listes).toBe(sha256(deux));
    expect((await lignes()).map((x) => [x.action, x.issue, x.motif])).toEqual([['listes', 'ok', 'deposee'], ['listes', 'ok', 'deposee'], ['listes', 'deja', 'deja-deposee']]);
  });

  it('PR-LISTES L-9 : un contenu abîmé sous un SHA-256 resté le bon : etat rend null, et le même dépôt répare la ligne', async () => {
    const corps = Buffer.from(JSON.stringify(listesEssai()), 'utf8');
    const deposer = (): Promise<number | undefined> => traiter(scellee('listes', { env: enveloppe('listes', corps), corps }), 'listes');
    const requete = (sql: string): Promise<Record<string, unknown>[]> => avecConnexion(base, (s) => s.requete(sql));
    expect(await deposer()).toBe(200);
    await requete('UPDATE listes SET contenu = LEFT(contenu, 20)');
    expect((await lireEtat(contexteEtat(b))).listes).toBeNull();
    b.horloge.t += 1_000;
    expect(await deposer()).toBe(200);
    expect((await requete('SELECT sha256, contenu FROM listes'))).toEqual([{ sha256: sha256(corps), contenu: corps.toString('utf8') }]);
    expect((await lireEtat(contexteEtat(b))).listes).toBe(sha256(corps));
    expect((await lignes()).map((x) => x.motif)).toEqual(['deposee', 'deposee']);
  });

  it('JRNL-2 (S5) : formats d’un envoiId de 23 caractères, puis du plus long que tient l’en-tête, et fenetre d’un Content-Length de 3 000 000 000 : NULL, le reste rempli', async () => {
    const long = 'A'.repeat(2_500);
    expect(texte(enveloppe('lot', Buffer.alloc(0), { envoiId: long })).length).toBeLessThanOrEqual(4_096);
    expect(await traiter(scellee('lot', { env: enveloppe('lot', Buffer.alloc(0), { envoiId: 'A'.repeat(23) }) }))).toBe(400);
    expect(await traiter(scellee('lot', { env: enveloppe('lot', Buffer.alloc(0), { envoiId: long }) }))).toBe(400);
    const tard = scellee('lot', { env: enveloppe('lot', Buffer.alloc(0), { emisLe: '2026-11-17T12:06:00.000Z' }), entetes: { 'content-length': '3000000000' } });
    expect(await traiter(tard)).toBe(401);
    expect((await lignes()).map((x) => [x.issue, x.motif, x.cle_id, x.envoi_id, x.octets])).toEqual([
      ['refus', 'formats', VENUS, null, 0], ['refus', 'formats', VENUS, null, 0], ['refus', 'fenetre', VENUS, 'AbCdEfGhIjKlMnOpQrSt_w', null],
    ]);
  });

  it('JRNL-2 (R9) : un 500 forcé ; le journal du serveur ne porte ni en-tête, ni sceau, ni clé privée, ni adresse, ni mot de passe', async () => {
    b.ctx.crochet = () => { throw new Error('crochet de test'); };
    const sim = scellerEnvoi(lot(L(0), L(1), point(41, L(0))));
    const sceau = String(sim.headers['x-reco-sceau']);
    expect(await traiter(sim)).toBe(500);
    expect(journal.some((m) => m.includes('crochet de test') && m.includes('at '))).toBe(true);
    const tout = journal.join('\n');
    for (const interdit of ['Cookie', 'Authorization', 'Bearer', 'BEGIN', sceau, sceau.split(':')[1], xDe(POSTE).slice(0, 20)]) expect(tout).not.toContain(interdit);
    expect(tout).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(tout).not.toMatch(/\b[0-9a-f]{1,4}(:[0-9a-f]{0,4}){2,7}\b/i);
    const mdp = process.env.RECO_BDD_TEST_MOT_DE_PASSE ?? '';
    if (mdp !== '') expect(tout).not.toContain(mdp);
  });

  it('JRNL-3 : la base perdue au moment du journal : la réponse inchangée, une ligne au journal du serveur ; refus_par_heure gardé et versé à la minute suivante', async () => {
    piege.avant = (sql) => (sql.startsWith('INSERT INTO') ? erreurMysql(undefined, 'ECONNRESET') : undefined);
    expect(await traiter(scellerEnvoi(lot(L(5), L(6), point(41, L(5)))))).toBe(409);
    await traiter(requete({ 'x-reco-enveloppe': '!' }));
    await verser();
    expect(journal.filter((m) => m.includes('ne s’écrit pas') || m.includes('gardés pour la minute suivante')).map((m) => m.split(' : ErreurBase')[0])).toEqual([
      expect.stringMatching(/^\[publication\] envois : la ligne de l’envoi \S+ \(lot, depart\) ne s’écrit pas$/),
      '[publication] refus_par_heure : le versement de 1 compteur(s) échoue ; ils sont gardés pour la minute suivante',
    ]);
    delete piege.avant;
    await traiter(requete({ 'x-reco-enveloppe': '!' }));
    await verser();
    expect([await lignes(), await avecConnexion(base, (s) => s.requete('SELECT motif, nombre FROM refus_par_heure'))]).toEqual([[], [{ motif: 'enveloppe-illisible', nombre: 2 }]]);
  });

  it('MODL-1 : une migration de test 3, le service et la publication recréés : un corps modele 2 reçoit 409 modele ; modele 3 s’applique, l’état à 3, le lecteur inchangé', async () => {
    const M3 = { version: 3, nom: 'test : une colonne de lecture', etapes: [{ colonne: ['oeuvres', 'note_test'] as const, sql: 'ALTER TABLE oeuvres ADD COLUMN note_test INT NULL' }] };
    const h = horlogeDeTest(MAINTENANT);
    const conf = { statut: 'service' as const, id: SRC, ferme: false, donnees: b.dossier, bdd: bt.config, avertissements: [] };
    const l = creerService(conf, { env: { RECO_PUBLICATION_CLES: `${VENUS}=${xDe(VENUS)}`, RECO_PUBLICATION_REMISE: VENUS }, migrations: [...MIGRATIONS, M3], maintenant: h.maintenant, minuteries: h.minuteries, journal: b.ctx.journal });
    try {
      await l.service.demarrer();
      const avant = l.service.capture().courant as Instantane;
      const colonne = await avecConnexion(base, (s) => s.requete("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'oeuvres' AND COLUMN_NAME = 'note_test'"));
      expect(colonne).toEqual([{ n: 1 }]);
      const pub = l.publication as NonNullable<typeof l.publication>;
      const envoyerSur = async (corps: Record<string, unknown>): Promise<number | undefined> => {
        const { vu, res } = reponse();
        await pub.traiter(simulee(scellerEnvoi(corps), 'complet') as never, res as never);
        return vu.statut;
      };
      expect(await envoyerSur(complet(L(0), 'migration', point(41, L(0)), 42))).toBe(409);
      const trois = approuver({ ...complet(L(0), 'migration', point(41, L(0)), 42, { approbation: false }), modele: 3 });
      expect(await envoyerSur(trois)).toBe(200);
      const { etat } = await etatDeLaBase(base);
      expect([etat.numero, etat.modele, etat.empreinte]).toEqual([42, 3, empreinte(L(0))]);
      const apres = l.service.capture().courant as Instantane;
      expect(apres.numero).toBe(42);
      expect([...(await lecteurDeLInstantane(apres).oeuvres())]).toEqual([...(await lecteurDeLInstantane(avant).oeuvres())]);
    } finally {
      await l.fermer();
    }
  });
});

