/**
 * La lecture du journal du site (plan PR-07v § 4.6.1 et § 7.7 ; `03` § 7.3 ; PR07v-D51, V2-10) : JRNL-V1,
 * la lecture par pages ; JRNL-V2, la chaîne rejouée et vérifiée, la base d'une remise comprise ; les lignes
 * JL1 à JL18 de la table de la lecture (journal du plan, § 22.1.0). Le site est simulé ici, par une coupe
 * écrite à la main (100 publications, ou un cumul de contenu au-delà d'une borne, la première toujours) ;
 * les corps sont fabriqués par les aides du catalogue, compressés et encodés ici, jamais par le code testé
 * (F6). JRNL-S joue une publication de venus par les vraies routes du site de test, relue par le vrai
 * client ; sauté sans base de test.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { base64Strict, lireJournal, remisesDeVenus } from '../../src/publieur/journal.ts';
import type { Lecture, PublicationLue } from '../../src/publieur/journal.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import type { Issue, JournalLu } from '../../src/publieur/reponses.ts';
import { approuver, complet, iso, L, lot, lotBrut, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { bancEnvoi } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';
import { CLE_VENUS, ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

type Json = Record<string, unknown>;
type Ligne = JournalLu['publications'][number];
type Pt = { numero: number; empreinte: string };

/** La ligne du journal d'un corps, telle que le site la sert : le corps canonique compressé, en base64. */
function enLigne(corps: Json, o: { envoiId?: string; contenu?: string; plus?: Partial<Ligne> } = {}): Ligne {
  const a = corps.approbation as Json | undefined;
  const apres = corps.apres as Pt;
  return {
    numero: apres.numero, type: corps.type as 'lot' | 'complet', motif: corps.type === 'lot' ? 'publication' : (corps.motif as string),
    base: corps.base as Pt, apres, cleId: CLE_VENUS, envoiId: o.envoiId ?? nouvelId('E'), ...(a === undefined ? {} : { approbationId: a.approbationId as string }),
    emisLe: iso(T0), recuLe: iso(T0), ajouts: 0, modifications: 0, retraits: 0,
    contenu: o.contenu ?? gzipSync(Buffer.from(canonique(corps), 'utf8')).toString('base64'),
    ...o.plus,
  };
}

/** `n` lots enchaînés depuis L(0) au n° 41 : L(k) vers L(k + 1). */
const chaine = (n: number): Ligne[] => Array.from({ length: n }, (_, k) => enLigne(lot(L(k), L(k + 1), point(41 + k, L(k)))));

/**
 * Le site simulé : il rend les lignes de numéro plus grand que `depuis`, 100 au plus, et s'arrête avant
 * celle qui ferait passer le cumul de `contenu` au-delà de `borne` (la première toujours), comme
 * l'annexe § 7 le dit ; `pannes` remplace la réponse d'un appel donné (son rang, à partir de 0).
 */
function siteFaux(lignes: Ligne[], o: { borne?: number; pannes?: Record<number, Issue<JournalLu>>; vide?: boolean } = {}) {
  const appels: number[] = [];
  return {
    appels,
    client: {
      source: SRC,
      async journal(depuis: number): Promise<Issue<JournalLu>> {
        appels.push(depuis);
        const panne = o.pannes?.[appels.length - 1];
        if (panne !== undefined) return panne;
        if (o.vide === true) return { conduite: 'confirmer', valeur: { v: 1, publications: [], suite: true } };
        const reste = lignes.filter((l) => l.numero > depuis);
        const rendues: Ligne[] = [];
        let cumul = 0;
        for (const l of reste.slice(0, 100)) {
          if (rendues.length > 0 && cumul + l.contenu.length > (o.borne ?? 8 * 1024 * 1024)) break;
          rendues.push(l);
          cumul += l.contenu.length;
        }
        return { conduite: 'confirmer', valeur: { v: 1, publications: rendues, suite: reste.length > rendues.length } };
      },
    },
  };
}

const C = { point: point(41, L(0)), lignes: L(0) };
async function lire(lignes: Ligne[], o: Parameters<typeof siteFaux>[1] & { remises?: Map<string, Pt>; depart?: typeof C; arreter?: (p: PublicationLue) => boolean; depuisComplet?: true } = {}) {
  const s = siteFaux(lignes, o);
  const ports = portsDeTest();
  const lu = await lireJournal({ client: s.client, depart: o.depart ?? C, remises: o.remises ?? new Map(), alertes: ports.alertes, arreter: o.arreter, ...(o.depuisComplet ? { depuisComplet: true } : {}) });
  return { lu, appels: s.appels, vues: ports.vues };
}
/** Ce qui se compare d'une lecture : l'issue, les numéros lus, et le numéro de la rupture ou le code. */
const resume = (l: Lecture): unknown[] => {
  if (l.issue === 'lue') return ['lue', l.publications.map((p) => p.numero), l.fin.point.numero];
  if (l.issue === 'rompue') return ['rompue', l.publications.map((p) => p.numero), l.numero];
  return ['sans-reponse', l.conduite, l.code];
};

describe('JRNL-V1 : la lecture par pages (annexe § 7)', () => {
  it('JRNL-V1 : 101 publications, deux pages : relues depuis le numéro de la dernière rendue, toutes vérifiées (JL1, JL2)', async () => {
    const { lu, appels } = await lire(chaine(101));
    expect(appels).toEqual([41, 141]);
    expect(resume(lu)).toEqual(['lue', Array.from({ length: 101 }, (_, i) => 42 + i), 142]);
    const fin = (lu as Extract<Lecture, { issue: 'lue' }>).fin;
    expect(fin.point).toEqual(point(142, L(101)));
    expect(fin.lignes).toEqual(L(101));
  });

  it('JRNL-V1 : des contenus au-delà de la borne de taille : une publication par page, chacune lue', async () => {
    const { lu, appels } = await lire(chaine(3), { borne: 1 });
    expect(appels).toEqual([41, 42, 43]);
    expect(resume(lu)).toEqual(['lue', [42, 43, 44], 44]);
  });

  it('R-4, D183 : la lecture s’arrête à la publication que `arreter` désigne : rendue, la page suivante jamais lue, la lecture dite coupée', async () => {
    const { lu, appels } = await lire(chaine(101), { arreter: (p) => p.numero === 43 });
    expect([appels, resume(lu), (lu as Extract<Lecture, { issue: 'lue' }>).coupee, (lu as Extract<Lecture, { issue: 'lue' }>).fin.point]).toEqual([[41], ['lue', [42, 43], 43], true, point(43, L(2))]);
  });

  it('R-4 : sans publication désignée, le journal se lit jusqu’au bout, non coupé ; une rupture avant l’arrêt reste une rupture', async () => {
    const tout = await lire(chaine(101), { arreter: () => false });
    expect([tout.appels, resume(tout.lu), 'coupee' in tout.lu]).toEqual([[41, 141], ['lue', Array.from({ length: 101 }, (_, i) => 42 + i), 142], false]);
    const casse = chaine(3);
    casse[1] = { ...casse[1], base: point(40, L(0)) };
    expect(resume((await lire(casse, { arreter: (p) => p.numero === 44 })).lu)).toEqual(['rompue', [42], 43]);
  });

  it('JL3 : rien après nC : lue, aucune publication, la fin est C', async () => {
    const { lu, appels } = await lire([]);
    expect(appels).toEqual([41]);
    expect(lu).toEqual({ issue: 'lue', publications: [], fin: C });
  });

  it('JL4 : une page vide qui annonce une suite : sans réponse, un défaut alerté, aucune relecture', async () => {
    const { lu, appels, vues } = await lire([], { vide: true });
    expect([resume(lu), appels]).toEqual([['sans-reponse', 'defaut', 'page-vide'], [41]]);
    expect(vues).toEqual([expect.stringMatching(/^defaut : journal depuis 41 : une page vide annonce une suite/)]);
  });

  it('JL5 : une panne passagère à la deuxième page : sans réponse, rien de la première page n’est rendu', async () => {
    const { lu, appels, vues } = await lire(chaine(101), { pannes: { 1: { conduite: 'reessayer', code: 'base', cause: 'base' } } });
    expect([lu, appels, vues]).toEqual([{ issue: 'sans-reponse', conduite: 'reessayer', code: 'base' }, [41, 141], []]);
  });

  it('JL6 : un défaut (clé inconnue du site) : sans réponse, conduite défaut, que la lecture ne réalerte pas', async () => {
    const { lu, vues } = await lire(chaine(2), { pannes: { 0: { conduite: 'defaut', code: 'cle-inconnue', cause: 'defaut' } } });
    expect([lu, vues]).toEqual([{ issue: 'sans-reponse', conduite: 'defaut', code: 'cle-inconnue' }, []]);
  });
});

describe('JRNL-V2 : la chaîne rejouée et vérifiée (§ 4.6.1)', () => {
  const deux = (): Ligne[] => chaine(2);
  it('JL18 : chaque publication rendue porte son corps, son approbation, son départ et son arrivée', async () => {
    const { lu } = await lire(deux());
    const [p, q] = (lu as Extract<Lecture, { issue: 'lue' }>).publications;
    expect([p.depart, p.arrivee, q.depart.point, q.arrivee.point]).toEqual([C, { point: point(42, L(1)), lignes: L(1) }, point(42, L(1)), point(43, L(2))]);
    expect([p.corps.type, 'approbation' in p.corps, p.approbation?.methode, p.approbation?.approbationId]).toEqual(['lot', false, 'cli', p.approbationId]);
    expect('contenu' in p).toBe(false);
  });

  it('JL8 : une base qui ne suit pas (la seconde repart de 41) : rompue à elle, la première rendue', async () => {
    const l = [enLigne(lot(L(0), L(1), point(41, L(0)))), enLigne(lot(L(0), L(2), point(41, L(0))), { plus: { numero: 43, apres: point(43, L(2)) } })];
    const { lu } = await lire(l);
    expect(resume(lu)).toEqual(['rompue', [42], 43]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/^n° 43 : la base n° 41 .* n’est pas L, n° 42/);
  });

  it('JL8 : une premiere après C (sa base est 0) : rompue (D51)', async () => {
    const { lu } = await lire([enLigne(complet(L(1), 'premiere', { numero: 0, empreinte: EMPREINTE_VIDE }, 42))]);
    expect(resume(lu)).toEqual(['rompue', [], 42]);
  });

  it('JL7 : un numéro qui ne passe pas le précédent (la même publication rendue deux fois), ou qui n’est pas celui de l’arrivée : rompue', async () => {
    const [a] = deux();
    const deuxFois = (await lire([a, a])).lu as Extract<Lecture, { issue: 'rompue' }>;
    expect([resume(deuxFois), deuxFois.raison]).toEqual([['rompue', [42], 42], expect.stringMatching(/^n° 42 : le numéro ne suit pas/)]);
    const autre = (await lire([{ ...a, numero: 50 }])).lu as Extract<Lecture, { issue: 'rompue' }>;
    expect([resume(autre), autre.raison]).toEqual([['rompue', [], 50], expect.stringMatching(/^n° 50 : le numéro ne suit pas/)]);
  });

  it('JL7, R-1 : une remise connue rendue deux fois, de la base de son envoi : la seconde est rompue par son numéro, seule garde qui la voie', async () => {
    const id = nouvelId('E');
    const vide = { numero: 0, empreinte: EMPREINTE_VIDE };
    const r = enLigne(complet(L(0), 'remise', vide, 43), { envoiId: id });
    const { lu } = await lire([r, r], { remises: new Map([[id, vide]]) });
    expect([resume(lu), (lu as Extract<Lecture, { issue: 'rompue' }>).raison]).toEqual([['rompue', [43], 43], expect.stringMatching(/^n° 43 : le numéro ne suit pas/)]);
  });

  const gz = (texte: string): string => gzipSync(Buffer.from(texte, 'utf8')).toString('base64');
  const corps0 = (): Json => lot(L(0), L(1), point(41, L(0)));
  it.each([
    ['base64 non strict (un blanc au milieu)', (c: Json) => { const t = enLigne(c).contenu; return `${t.slice(0, 8)} ${t.slice(8)}`; }, /base64/],
    ['un gzip faux', () => Buffer.from('pas du gzip').toString('base64'), /ne se décompresse pas/],
    ['un JSON non canonique (des blancs)', (c: Json) => gz(JSON.stringify(c, null, 1)), /non canonique/],
    ['un corps hors schéma (un champ de trop)', (c: Json) => gz(canonique({ ...c, x: 1 })), /hors schéma/],
  ])('JL13 : le contenu illisible, %s : rompue', async (_n, contenu, raison) => {
    const c = corps0();
    const { lu } = await lire([enLigne(c, { contenu: contenu(c) })]);
    expect(resume(lu)).toEqual(['rompue', [], 42]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(raison);
  });

  it('JL13 : le base64 strict, bourrage et bits de fin compris', () => {
    expect(['QQ==', 'QUI=', 'QUJD', '', 'QR==', 'QUJ=', 'Q Q==', 'QQ', 'QQ=', 'Q-==', 'QQ==QQ=='].map((t) => base64Strict(t)?.toString('latin1') ?? null))
      .toEqual(['A', 'AB', 'ABC', '', null, null, null, null, null, null, null]);
  });

  it('JL13 : un contenu au-delà de 32 Mio décompressés : rompue, la décompression bornée', async () => {
    const c = corps0();
    const contenu = gzipSync(Buffer.alloc(32 * 1024 * 1024 + 1, 0x20)).toString('base64');
    const { lu } = await lire([enLigne(c, { contenu })]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/dépasse 33554432 octets/);
  });

  it.each([
    ['le type', { type: 'complet' as const }],
    ['le motif', { motif: 'retour' }],
    ['l’arrivée', { apres: point(42, L(3)) }],
    ['l’approbationId', { approbationId: nouvelId('A') }],
  ])('JL14 : le corps en désaccord avec sa ligne du journal, %s : rompue', async (_n, plus) => {
    const { lu } = await lire([enLigne(corps0(), { plus })]);
    expect(resume(lu)).toEqual(['rompue', [], 42]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/en désaccord avec sa ligne du journal/);
  });

  it('JL14 : le corps parti d’une autre base que celle de sa ligne du journal : rompue', async () => {
    const c = lot(L(0), L(1), point(41, L(5)));
    const { lu } = await lire([enLigne(c, { plus: { base: point(41, L(0)) } })]);
    expect(resume(lu)).toEqual(['rompue', [], 42]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/en désaccord avec sa ligne du journal/);
  });

  it('JL14 : un corps d’une autre source que celle de la commande : rompue', async () => {
    const c = { ...corps0(), source: 'autre' };
    const { lu } = await lire([enLigne(c)]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/source « autre »/);
  });

  it('JL15 : un lot sans approbation, une remise qui en porte une : rompue', async () => {
    const sans = await lire([enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: false }))]);
    expect((sans.lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/sans approbation/);
    const avec = await lire([enLigne(complet(L(0), 'remise', point(41, L(0)), 42, { approbation: {} }))]);
    expect((avec.lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/une remise ne porte pas d’approbation/);
  });

  it('JL16 : une approbation d’un autre lotSha256, d’une autre arrivée ou d’un autre départ : rompue', async () => {
    const autre = await lire([enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: { lotSha256: 'f'.repeat(64) } }))]);
    expect(resume(autre.lu)).toEqual(['rompue', [], 42]);
    expect((autre.lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/lotSha256/);
    const bout = await lire([enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: { apres: point(42, L(2)) } }))]);
    expect((bout.lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/les bouts de l’approbation/);
    const depart = await lire([enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: { base: point(40, L(0)) } }))]);
    expect((depart.lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/les bouts de l’approbation/);
  });

  it('JL17 : une arrivée d’une autre empreinte que celle annoncée : rompue', async () => {
    const c = lotBrut(L(0), L(1), point(41, L(0)));
    const faux = { ...c, apres: point(42, L(2)) };
    const { lu } = await lire([enLigne({ ...faux, approbation: { ...(c.approbation as Json), apres: faux.apres } })]);
    expect(resume(lu)).toEqual(['rompue', [], 42]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/l’arrivée a l’empreinte/);
  });
});

describe('JRNL-V2 : la base d’une remise (D51, V2-10)', () => {
  const vide = { numero: 0, empreinte: EMPREINTE_VIDE };
  it('JL10 : une remise de venus connue, faite après une base vidée (base 0) : la chaîne continue depuis son arrivée', async () => {
    const id = nouvelId('E');
    const remise = enLigne(complet(L(0), 'remise', vide, 43), { envoiId: id });
    const suivant = enLigne(lot(L(0), L(1), point(43, L(0))));
    const { lu } = await lire([remise, suivant], { remises: new Map([[id, vide]]) });
    expect(resume(lu)).toEqual(['lue', [43, 44], 44]);
    expect((lu as Extract<Lecture, { issue: 'lue' }>).publications[0].depart).toEqual(C);
  });

  it('JL9 : une remise connue d’une autre base que celle de son envoi : rompue', async () => {
    const id = nouvelId('E');
    const { lu } = await lire([enLigne(complet(L(0), 'remise', point(41, L(0)), 43), { envoiId: id })], { remises: new Map([[id, vide]]) });
    expect(resume(lu)).toEqual(['rompue', [], 43]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/celle que son envoi a écrite/);
  });

  it('JL11 : une remise inconnue de base L : lue', async () => {
    const { lu } = await lire([enLigne(complet(L(0), 'remise', point(41, L(0)), 42))]);
    expect(resume(lu)).toEqual(['lue', [42], 42]);
  });

  it('JL12 : une remise inconnue d’une autre base : rompue', async () => {
    const { lu } = await lire([enLigne(complet(L(0), 'remise', vide, 43))]);
    expect(resume(lu)).toEqual(['rompue', [], 43]);
    expect((lu as Extract<Lecture, { issue: 'rompue' }>).raison).toMatch(/une remise inconnue de venus/);
  });
});

describe('PR07c-D6 : `depuisComplet`, la chaîne rejouée depuis un renvoi complet (`revenir` du poste)', () => {
  const vide = { numero: 0, empreinte: EMPREINTE_VIDE };
  /** Le départ que donne `revenir` : le numéro d'avant le complet, sans empreinte ni lignes connues. */
  const avant = (n: number) => ({ point: { numero: n, empreinte: '' }, lignes: L(0) });
  /** Un renvoi complet `retour` de `l`, parti de n° 30, `modif` appliqué avant l'approbation. */
  const retour = (l: ReturnType<typeof L>, numero: number, modif: Json = {}): Json => approuver({ ...complet(l, 'retour', point(30, L(9)), numero, { approbation: false }), ...modif });
  const rompue = (l: Lecture) => l as Extract<Lecture, { issue: 'rompue' }>;

  it('une remise de base inconnue au milieu de la chaîne : rompue sans l’option ; relue sous elle depuis ses propres lignes, seule la dernière publication rendue (F12)', async () => {
    const l = [enLigne(lot(L(0), L(1), point(41, L(0)))), enLigne(complet(L(2), 'remise', vide, 43)), enLigne(lot(L(2), L(3), point(43, L(2))))];
    expect(resume((await lire(l)).lu)).toEqual(['rompue', [42], 43]);
    const { lu } = await lire(l, { depuisComplet: true });
    expect([resume(lu), (lu as Extract<Lecture, { issue: 'lue' }>).fin]).toEqual([['lue', [44], 44], { point: point(44, L(3)), lignes: L(3) }]);
  });

  it('un retour parti d’une base quelconque, après le départ sans lignes de `revenir` : relu, et le lot suivant part de ses lignes ; un lot en tête rompt', async () => {
    const { lu } = await lire([enLigne(retour(L(5), 50)), enLigne(lot(L(5), L(6), point(50, L(5))))], { depart: avant(49), depuisComplet: true });
    expect([resume(lu), (lu as Extract<Lecture, { issue: 'lue' }>).fin.point]).toEqual([['lue', [51], 51], point(51, L(6))]);
    const enTete = (await lire([enLigne(lot(L(5), L(6), point(50, L(5))))], { depart: avant(50), depuisComplet: true })).lu;
    expect([resume(enTete), rompue(enTete).raison]).toEqual([['rompue', [], 51], expect.stringMatching(/^n° 51 : la base n° 50 .* n’est pas L/)]);
  });

  it('une empreinte fausse dans un complet : rompue, seule la publication d’avant rendue', async () => {
    const faux = retour(L(7), 52, { apres: point(52, L(8)) });
    const l = [enLigne(retour(L(5), 50)), enLigne(lot(L(5), L(6), point(50, L(5)))), enLigne(faux)];
    const { lu } = await lire(l, { depart: avant(49), depuisComplet: true });
    expect([resume(lu), rompue(lu).raison]).toEqual([['rompue', [51], 52], expect.stringMatching(/^n° 52 : l’arrivée a l’empreinte/)]);
  });

  it('un corps d’un modèle au-delà de celui du code : rompue', async () => {
    const { lu } = await lire([enLigne(retour(L(5), 50, { modele: MODELE + 1 }))], { depart: avant(49), depuisComplet: true });
    expect([resume(lu), rompue(lu).raison]).toEqual([['rompue', [], 50], `n° 50 : le corps est du modèle ${MODELE + 1}, au-delà de celui du code (${MODELE})`]);
    const sansModele = (await lire([enLigne(retour(L(5), 50, { modele: String(MODELE) }))], { depart: avant(49), depuisComplet: true })).lu;
    expect([resume(sansModele), rompue(sansModele).raison]).toEqual([['rompue', [], 50], expect.stringMatching(/^n° 50 : le corps est hors schéma/)]);
  });

  it('un ancien modèle puis le modèle du code : chacun jugé au sien sous l’option ; sans elle, l’ancien est hors schéma', async () => {
    const ancien = approuver({ ...complet(L(1), 'retour', point(41, L(0)), 42, { approbation: false }), modele: MODELE - 1 });
    const l = [enLigne(ancien), enLigne(lot(L(1), L(2), point(42, L(1))))];
    const sans = (await lire(l)).lu;
    expect([resume(sans), rompue(sans).raison]).toEqual([['rompue', [], 42], expect.stringMatching(/^n° 42 : le corps est hors schéma/)]);
    expect(resume((await lire(l, { depuisComplet: true })).lu)).toEqual(['lue', [43], 43]);
  });

  it('l’atelier ne passe jamais l’option : hors de `journal.ts`, seul le code du poste la nomme', () => {
    const src = new URL('../../src/', import.meta.url);
    const nomment = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && f !== 'publieur/journal.ts' && !f.startsWith('poste/') && readFileSync(new URL(f, src), 'utf8').includes('depuisComplet'));
    expect(nomment).toEqual([]);
  });
});

describe('remisesDeVenus : les remises connues, et la base que chacune a écrite', () => {
  const dossier = (): string => {
    const d = join(tmpdir(), `journal-${nouvelId('D')}`);
    mkdirSync(join(d, 'envois'), { recursive: true });
    return d;
  };
  const vide = { numero: 0, empreinte: EMPREINTE_VIDE };
  it('celles du registre des publications et celles en cours dans envois/, aucune autre', () => {
    const d = dossier();
    const [r1, r2, lotId] = [nouvelId('E'), nouvelId('E'), nouvelId('E')];
    ajouterPublication(d, { numero: 43, type: 'complet', motif: 'remise', base: vide, apres: point(43, L(0)), envoiId: r1, cleId: CLE_VENUS, resultat: 'abandonnee', dureeMs: 0, le: iso(T0) });
    ajouterPublication(d, { numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: lotId, approbationId: nouvelId('A'), cleId: CLE_VENUS, resultat: 'applique', dureeMs: 0, le: iso(T0) });
    writeFileSync(join(d, 'envois', `${r2}.json`), `${canonique({
      v: 1, action: 'complet', motif: 'remise', base: point(40, L(2)), apres: point(44, L(0)), envoiId: r2, corps: { octets: 1, sha256: 'a'.repeat(64) },
      rangs: { episodes: 0, identifiants: 0 }, remet: 41,
    })}\n`);
    expect(remisesDeVenus(d)).toEqual(new Map([[r1, vide], [r2, point(40, L(2))]]));
  });

  it('un envoi en cours illisible : arrêt qui le nomme, jamais une remise lue comme inconnue (F4)', () => {
    const d = dossier();
    writeFileSync(join(d, 'envois', 'coupe.json'), '{"v":1,');
    expect(() => remisesDeVenus(d)).toThrow(ErreurDossier);
    expect(() => remisesDeVenus(d)).toThrow(/coupe/);
  });

  it('sans dossier publication/ : aucune remise', () => {
    expect(remisesDeVenus(join(tmpdir(), `absent-${nouvelId('D')}`))).toEqual(new Map());
  });
});

describe.runIf(BASE)('JRNL-S : le journal servi par les vraies routes, relu par le vrai client', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });

  it('JRNL-S : un lot publié par venus, le contenu tel que le site l’a gardé : lu, l’approbation de venus comprise', async () => {
    const b = bancEnvoi(site);
    const a = b.approuver();
    const ctx = b.ctx();
    expect((await publier(ctx, a.approbationId)).confirme).toBe(true);
    const avant = b.ports.vues.length;
    const lu = await lireJournal({ client: ctx.client, depart: C, remises: new Map(), alertes: b.ports.alertes });
    expect(resume(lu)).toEqual(['lue', [42], 42]);
    const p = (lu as Extract<Lecture, { issue: 'lue' }>).publications[0];
    expect([p.envoiId, p.approbation?.approbationId, p.approbation?.methode, p.arrivee.lignes]).toEqual([a.envoiId, a.approbationId, 'ui', L(1)]);
    expect(b.ports.vues.slice(avant)).toEqual([]);
    // D184 (T2-1) : le site recompresse ce qu'il reçoit, on ne compare pas les octets compressés ; le SHA-256 des octets décompressés du corps lu est celui du corps de l'envoi de venus, décompressé.
    const corpsDeVenus = gunzipSync(readFileSync(join(b.dossier, 'envois', 'faits', `${a.envoiId}.corps.gz`)));
    expect(p.corpsSha256).toBe(createHash('sha256').update(corpsDeVenus).digest('hex'));
  });
});
