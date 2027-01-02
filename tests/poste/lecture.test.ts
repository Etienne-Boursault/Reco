/**
 * Ce que le poste lit du site (plan PR-07c § 4.2, E3 à E9 ; C8 et C9 pour l'export). Aucun vrai site, aucune vraie clé :
 * une clé jetable, un faux `fetch` ou un faux client. Les formes viennent du site : `SCHEMA_ETAT` par `etatA`, la ligne du
 * journal par `enLigne`, l'export par `ecrireExport`, le refus par `Refus` (F1).
 */
import { Buffer } from 'node:buffer';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { CleRefusee } from '../../src/poste/cles.ts';
import { fichiersDuPoste } from '../../src/poste/dossier.ts';
import { clientDuPoste, lireEtatDuSite, lireExportVerifie, verifierDerniere } from '../../src/poste/lecture.ts';
import { ErreurVecteurs } from '../../src/publieur/client.ts';
import type { Client, ExportLu } from '../../src/publieur/client.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import type { LignePublication } from '../../src/publieur/registres.ts';
import type { EtatLu, Issue, JournalLu } from '../../src/publieur/reponses.ts';
import { Refus } from '../../src/server/publication/refus.ts';
import { iso, L, point, T0 } from '../bdd/aidesAppliquer.ts';
import { enLigne, etatA, idFixe } from '../publieur/aidesRecuperer.ts';
import type { LigneDuJournal } from '../publieur/aidesRecuperer.ts';
import { portsDeTest } from '../publieur/portsDeTest.ts';
import { ecrireCle, PHRASE } from '../publieur/siteDeTest.ts';

const racine = mkdtempSync(join(tmpdir(), 'poste-lecture-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());
let rang = 0;
const dossierNeuf = (): string => {
  rang += 1;
  const d = join(racine, `d${rang}`);
  mkdirSync(dirname(chemins(d).publications), { recursive: true });
  return d;
};

const POSTE = { url: 'http://poste.test', cleId: 'poste-2026-11', source: 'un' };
const [A, B, Z] = ['a1b2c3d4'.padEnd(64, '0'), 'b'.repeat(64), '0'.repeat(64)];

const etatAvec = (plus: Partial<EtatLu>): Issue<EtatLu> => {
  const e = etatA(43, L(0)) as { conduite: 'confirmer'; valeur: EtatLu };
  return { conduite: 'confirmer', valeur: { ...e.valeur, ...plus } };
};
const servi = (publieLe: string | null): Pick<EtatLu, 'instantane'> => ({ instantane: { numero: 43, empreinte: A, origine: 'base', publieLe } });
const lire = (i: Issue<EtatLu>) => lireEtatDuSite({ etat: async () => i });

describe('clientDuPoste : la clé du poste, puis les vecteurs, avant toute requête', () => {
  function dossierAvecCle(): string {
    const d = dossierNeuf();
    copyFileSync(ecrireCle(d, 'jetable').fichier, fichiersDuPoste(d).cle);
    return d;
  }
  function vecteursFaux(d: string) {
    const v = { canonique: join(d, 'canonique.json'), lot: join(d, 'lot.json') };
    writeFileSync(v.canonique, '[]');
    writeFileSync(v.lot, '[]');
    return v;
  }
  const sansAppel = (): typeof fetch => vi.fn(async () => new Response('{}')) as unknown as typeof fetch;

  it('la bonne phrase : le client scelle sous le `cleId` du poste, vers son adresse', async () => {
    const appels: string[] = [];
    const f = (async (u: string, init: RequestInit) => {
      appels.push(u, JSON.parse(Buffer.from((init.headers as Record<string, string>)['X-Reco-Enveloppe'], 'base64url').toString('utf8')).cleId as string);
      return new Response('{}');
    }) as unknown as typeof fetch;
    await clientDuPoste({ dossier: dossierAvecCle(), poste: POSTE, phrase: PHRASE, ports: portsDeTest(), fetch: f }).etat();
    expect(appels).toEqual(['http://poste.test/api/_publication/etat', 'poste-2026-11']);
  });

  it('E1 : une phrase fausse refuse en sortie 2, sans la citer, avant les vecteurs et sans requête', () => {
    const d = dossierAvecCle();
    const ports = portsDeTest();
    const f = sansAppel();
    let e: unknown;
    try {
      clientDuPoste({ dossier: d, poste: POSTE, phrase: 'une phrase fausse du test', ports, fetch: f, vecteurs: vecteursFaux(d) });
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(CleRefusee);
    expect((e as CleRefusee).sortie).toBe(2);
    expect((e as Error).message).toBe('la clé du poste ne se lit pas : la phrase ne la déchiffre pas, ou le fichier est abîmé');
    expect(ports.vues).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('une clé absente refuse en sortie 2 et dit pourquoi (F4)', () => {
    const d = dossierNeuf();
    const appel = () => clientDuPoste({ dossier: d, poste: POSTE, phrase: PHRASE, ports: portsDeTest(), fetch: sansAppel() });
    expect(appel).toThrow(CleRefusee);
    expect(appel).toThrow(/cle\.pem : ne se lit pas \(.*ENOENT/);
  });

  it('un vecteur faux : ErreurVecteurs, une alerte, aucune requête', () => {
    const d = dossierAvecCle();
    const ports = portsDeTest();
    const f = sansAppel();
    expect(() => clientDuPoste({ dossier: d, poste: POSTE, phrase: PHRASE, ports, fetch: f, vecteurs: vecteursFaux(d) })).toThrow(ErreurVecteurs);
    expect(ports.vues).toEqual([expect.stringMatching(/^vecteurs : /)]);
    expect(f).not.toHaveBeenCalled();
  });

  it('E4 : une clé retirée (le 401 du site) : le texte le dit sans nommer l’atelier', async () => {
    const r = new Refus('cle-inconnue', {}, { scelle: false, fermer: false });
    const f = (async () => new Response(JSON.stringify({ erreur: r.code, message: r.message }), { status: r.statut })) as unknown as typeof fetch;
    const lu = await lireEtatDuSite(clientDuPoste({ dossier: dossierAvecCle(), poste: POSTE, phrase: PHRASE, ports: portsDeTest(), fetch: f }));
    expect(lu).toEqual({
      sortie: 1,
      texte: 'Le site n’a pas donné son état : cette clé n’est plus dans la liste du site (défaut, la clé de cet appareil n’est plus dans RECO_PUBLICATION_CLES du site : retirée du Manager ?)',
    });
    expect(lu.texte).not.toMatch(/venus|atelier/i);
  });
});

describe('E3 à E5 : lire `etat`', () => {
  it('E5 : la publication et le service, à l’heure de Paris quel que soit le fuseau de la machine (hiver)', async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const v = etatAvec(servi('2026-11-24T09:12:00.000Z'));
    expect(await lire(v)).toEqual({ sortie: 0, etat: (v as { valeur: EtatLu }).valeur, texte: 'En ligne : n° 43 (a1b2c3d4), publiée le 24/11/2026 à 10:12. Service : ok.' });
  });

  it('E5 : l’heure d’été, qui change aussi le jour', async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    expect((await lire(etatAvec(servi('2026-07-14T22:30:00.000Z')))).texte).toBe('En ligne : n° 43 (a1b2c3d4), publiée le 15/07/2026 à 00:30. Service : ok.');
  });

  it.each([[null], ['pas une date']])('E5 : une date absente ou illisible (%s) ne s’invente pas', async (publieLe) => {
    expect((await lire(etatAvec(servi(publieLe)))).texte).toBe('En ligne : n° 43 (a1b2c3d4), publiée à une date inconnue. Service : ok.');
  });

  it('E5 : rien de servi, et un service dégradé, se disent', async () => {
    expect((await lire(etatAvec({ instantane: null, service: { etat: 'vide', causes: [] } }))).texte).toBe('En ligne : rien n’est servi. Service : vide.');
    expect((await lire(etatAvec({ ...servi(null), service: { etat: 'degrade', causes: [] } }))).texte).toBe('En ligne : n° 43 (a1b2c3d4), publiée à une date inconnue. Service : dégradé.');
  });

  it.each<[string, Issue<EtatLu>, string]>([
    ['E3, panne', { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' }, 'injoignable'],
    ['E3, fenêtre', { conduite: 'reessayer', code: 'fenetre', cause: 'horloge' }, 'l’heure du poste s’écarte de plus de 5 minutes de celle du site'],
    ['E4, défaut', { conduite: 'defaut', code: 'redirection', cause: 'configuration' }, 'défaut, le site redirige : RECO_PUBLICATION_URL à corriger'],
    ['une conduite qu’une lecture n’a pas', { conduite: 'abandonner', code: 'depart' }, 'depart'],
  ])('%s : sortie 1, avec sa cause', async (_nom, i, motif) => {
    expect(await lire(i)).toEqual({ sortie: 1, texte: `Le site n’a pas donné son état : ${motif}` });
  });
});

describe('E6 à E9 : la dernière publication du poste', () => {
  const registre = (d: string, numero: number, empreinte: string, resultat = 'applique', o: Partial<LignePublication> = {}): void => ajouterPublication(d, {
    numero, type: 'lot', motif: 'publication', base: { numero: numero - 1, empreinte: Z }, apres: { numero, empreinte },
    envoiId: idFixe('E', numero), approbationId: idFixe('A', numero), cleId: POSTE.cleId, resultat, dureeMs: 1, le: iso(T0), ...o,
  });
  const ligne = (numero: number, empreinte: string, plus: Partial<LigneDuJournal> = {}): LigneDuJournal =>
    enLigne({ type: 'lot', base: { numero: numero - 1, empreinte: Z }, apres: { numero, empreinte } }, { contenu: '', plus });
  const page = (publications: LigneDuJournal[], suite = false): Issue<JournalLu> => ({ conduite: 'confirmer', valeur: { v: 1, suite, publications } });
  function jouer(i: Issue<JournalLu>, d = (() => { const n = dossierNeuf(); registre(n, 42, A); return n; })()) {
    const appels: number[] = [];
    return verifierDerniere({ journal: async (depuis) => { appels.push(depuis); return i; } }, d).then((r) => ({ r, appels }));
  }
  const DEBUT = 'Ta dernière publication (n° 42) : ';
  const COMMANDE = 'pour la republier : reco-poste revenir 42 --export <chemin>';

  it('E6 : aucune publication au registre : rien à vérifier, rien n’est dit, aucune requête', async () => {
    expect(await jouer(page([]), dossierNeuf())).toEqual({ r: { statut: 'aucune', sortie: 0 }, appels: [] });
  });

  it('E6 : une publication refusée au registre ne compte pas', async () => {
    const d = dossierNeuf();
    registre(d, 42, A, 'base-en-retard');
    expect(await jouer(page([]), d)).toEqual({ r: { statut: 'aucune', sortie: 0 }, appels: [] });
  });

  it('E7 : la première ligne au n° 42, même empreinte : présente, en demandant le journal depuis 41', async () => {
    expect(await jouer(page([ligne(42, A), ligne(43, B)], true))).toEqual({ r: { statut: 'presente', sortie: 0, texte: `${DEBUT}présente dans l’historique du site.` }, appels: [41] });
  });

  it('la dernière est la plus haute confirmée, pas la dernière écrite ni une refusée', async () => {
    const d = dossierNeuf();
    registre(d, 42, A);
    registre(d, 41, B);
    registre(d, 43, B, 'base-en-retard');
    expect(await jouer(page([ligne(42, A)]), d)).toMatchObject({ r: { statut: 'presente' }, appels: [41] });
  });

  it.each<[string, LigneDuJournal[]]>([
    ['page vide', []],
    ['le journal saute au n° 43', [ligne(43, A)]],
  ])('E8 : ligne absente (%s) : ABSENTE, avec la commande, code 0', async (_nom, lignes) => {
    expect((await jouer(page(lignes))).r).toEqual({ statut: 'absente', sortie: 0, texte: `${DEBUT}ABSENTE de l’historique du site : ${COMMANDE}` });
  });

  it('E8 : le n° 42 d’une autre empreinte : ABSENTE, et le texte dit pourquoi', async () => {
    expect((await jouer(page([ligne(42, B)]))).r).toEqual({ statut: 'absente', sortie: 0, texte: `${DEBUT}ABSENTE de l’historique du site (son n° y porte une autre empreinte) : ${COMMANDE}` });
  });

  it.each<[string, Issue<JournalLu>, string]>([
    ['panne', { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' }, 'injoignable'],
    ['défaut', { conduite: 'defaut', code: 'sceau', cause: 'defaut' }, 'défaut, à corriger dans le code ou la configuration'],
    ['page vide qui annonce une suite', page([], true), 'sa réponse se contredit'],
    ['ligne d’avant la demande', page([ligne(41, A)]), 'sa réponse se contredit'],
    ['ligne dont l’arrivée porte un autre numéro', page([ligne(42, A, { apres: { numero: 43, empreinte: A } })]), 'sa réponse se contredit'],
  ])('E9 : %s : non vérifiée, code 1, jamais « présente » ni « ABSENTE » (F8)', async (_nom, i, motif) => {
    expect((await jouer(i)).r).toEqual({ statut: 'non-verifiee', sortie: 1, texte: `${DEBUT}non vérifiée : le journal du site ne répond pas (${motif})` });
  });

  it('un registre illisible lève, sans se faire passer pour un registre vide (F4)', async () => {
    const d = dossierNeuf();
    writeFileSync(chemins(d).publications, 'pas du json\n');
    await expect(jouer(page([]), d)).rejects.toThrow(ErreurDossier);
  });
});

describe('C8 et C9 : l’export vérifié', () => {
  const x = ecrireExport(L(0));
  const attendu = point(43, L(0));
  const autre = point(43, L(1));
  const servi2 = (v: Partial<ExportLu>): Pick<Client, 'export'> => ({ export: async () => ({ conduite: 'confirmer', valeur: { octets: Buffer.from(x.compresse), numero: 43, empreinte: attendu.empreinte, ...v } }) });

  it('l’empreinte recalculée, l’en-tête et `etat` s’accordent : les lignes sont rendues', async () => {
    const r = await lireExportVerifie(servi2({}), attendu);
    expect(r).toEqual({ issue: 'lu', octets: Buffer.from(x.compresse), lignes: L(0), point: attendu });
  });

  it('C8 : une panne : sortie 1, avec sa cause', async () => {
    const c: Pick<Client, 'export'> = { export: async () => ({ conduite: 'reessayer', code: 'rien-a-servir', cause: 'rien-a-servir' }) };
    expect(await lireExportVerifie(c, attendu)).toEqual({ issue: 'panne', sortie: 1, texte: 'l’export du site ne répond pas (rien-a-servir)' });
  });

  it('C8 : un autre numéro est rendu sans juger les octets, pour le second tour', async () => {
    expect(await lireExportVerifie(servi2({ numero: 44, octets: Buffer.from('pas du gzip') }), attendu)).toEqual({ issue: 'autre-numero', sortie: 1, numero: 44, texte: 'le site est passé au n° 44 pendant la lecture (n° 43 attendu)' });
  });

  it.each([
    ['pas du gzip', Buffer.from('pas du gzip')],
    ['une table au nom piégé, qui commanderait le terminal', gzipSync(Buffer.from('\u001b[2Jpiege\t{}\n', 'utf8'))],
  ])('C9 : des octets illisibles (%s) : sortie 2, aucune ligne, et rien du contenu n’est recopié à l’écran', async (_nom, octets) => {
    expect(await lireExportVerifie(servi2({ octets }), attendu)).toEqual({ issue: 'refus', sortie: 2, texte: 'l’export du site est illisible' });
  });

  it('C9 : des octets d’une autre empreinte que leur en-tête : sortie 2, aucune ligne', async () => {
    const r = await lireExportVerifie(servi2({ octets: Buffer.from(ecrireExport(L(1)).compresse) }), attendu);
    expect(r).toEqual({ issue: 'refus', sortie: 2, texte: 'l’export du site ne correspond pas à son empreinte' });
  });

  it('C9 : un en-tête juste, d’une autre empreinte qu’`etat` : sortie 2, aucune ligne', async () => {
    expect(await lireExportVerifie(servi2({}), autre)).toEqual({ issue: 'refus', sortie: 2, texte: 'l’export du site ne correspond pas à son empreinte' });
  });
});
