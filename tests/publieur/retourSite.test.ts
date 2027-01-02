/**
 * Le retrait renouvelé, contre le site de test (plan PR-07v § 4.3.4, § 4.2.3 étape « le
 * renouvellement », § 7.4 et § 18.0 ; DV-07v-2 A, décidée par Étienne le 18/11 ; PR07v-D49, D111,
 * D112) : RETOUR-V2 (cas 8, 8b, 8c et 8d de la table EVT-T du § 4.3.2), le renouvellement jamais
 * joué pour une migration, et F17-R1 (le renouvellement jugé avant le marquage). Les lots se
 * calculent par `calculerLot` (F2), le retour par `complet` des aides de la base ; la préparation
 * se dépose par `deposerPreparation`, l'approbation par l'écrivain du registre, l'envoi par
 * `publier`. Sauté sans base.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TABLES } from '../../src/lib/catalog/empreinte.ts';
import { calculerComplet, calculerLot } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { publier, reprendre } from '../../src/publieur/envoi.ts';
import { assemblerEtat } from '../../src/publieur/etatDeTravail.ts';
import { ajouterApprobation, lirePublications } from '../../src/publieur/registres.ts';
import type { LigneApprobation, Point } from '../../src/publieur/registres.ts';
import { evenementsEnAttente, retablir, retirer } from '../../src/publieur/retraits.ts';
import { complet, L, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { approbationDe, bancEnvoi, deposerPreparation } from './aidesEnvoi.ts';
import type { BancEnvoi } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const COUPE = new Error('coupé');
type Json = Record<string, unknown>;

describe.runIf(BASE)('Le retrait renouvelé, contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let b: BancEnvoi;
  let ids: string;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await site.reinitialiser();
    b = bancEnvoi(site);
    ids = join(b.dossier, '..', 'identifiants.jsonl');
    mkdirSync(join(b.dossier, '..', 'output', 'pipeline'), { recursive: true });
    writeFileSync(join(b.dossier, '..', 'output', 'pipeline', `${SRC}.json`), '{"finalized":[]}\n');
    mkdirSync(b.dossier, { recursive: true });
    writeFileSync(join(b.dossier, 'retraits-episodes.json'), `{"episodes":{},"jusqua":0,"source":"${SRC}","v":1}\n`);
  });

  const T = (): number => site.horloge.maintenant();
  const approuver = (corps: Json, arrivee: Lignes, rangs = { episodes: 0, identifiants: 0 }): LigneApprobation => {
    deposerPreparation(b.dossier, corps, arrivee, rangs);
    const a = approbationDe(corps, T()) as LigneApprobation;
    ajouterApprobation(b.dossier, a);
    return a;
  };
  /** Le lot de `depart` à `arrivee`, sur l'état assemblé et les événements en attente, comme `preparer` ; approuvé. */
  function lot(depart: Lignes, arrivee: Lignes, base: Point): { a: LigneApprobation; evenements: unknown[] } {
    const { etat } = assemblerEtat(b.dossier, SRC, join(b.dossier, '..', 'output'), () => undefined);
    const { evenements, rangs } = evenementsEnAttente(b.dossier, ids);
    const r = calculerLot({ depart, arrivee, etat, evenements, base, source: SRC, retraitsMassifs: [...TABLES] });
    if (r.corps === undefined) throw new Error(`bloquants : ${r.bloquants.map((x) => `${x.regle} ${x.message}`).join(', ')}`);
    return { a: approuver(r.corps as unknown as Json, arrivee, rangs), evenements };
  }
  const confirmer = async (a: LigneApprobation): Promise<void> => {
    const fin = await publier(b.ctx(), a.approbationId);
    expect(fin.confirme, fin.texte).toBe(true);
  };
  /** Le retour aux lignes `vers`, de la base `base` au n° `n`, approuvé. */
  const retour = (vers: Lignes, base: Point, n: number): LigneApprobation => approuver(complet(vers, 'retour', base, n, { approbation: false }), vers);
  const journal = (): string => readFileSync(join(b.dossier, 'evenements-episodes.jsonl'), 'utf8');
  const renouvelees = (): Json[] => journal().trim().split('\n').map((l) => JSON.parse(l) as Json).filter((l) => 'renouvele' in l);
  /** 42 publie e5 (L(1)), 43 le retire (L(0)) : C = 43, e5 hors du site et dans retires. */
  async function e5RetireEn43(): Promise<void> {
    await confirmer(lot(L(0), L(1), point(41, L(0))).a);
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    await confirmer(lot(L(1), L(0), point(42, L(1))).a);
  }

  it('RETOUR-V2, cas 8 (R-1) : le retour à la 42 (n° 44) fait revenir e5 : une ligne renouvelée ; le lot suivant porte retirerEpisode e5, accepté, e5 hors du site', async () => {
    await e5RetireEn43();
    await confirmer(retour(L(1), point(43, L(0)), 44));
    expect(renouvelees()).toEqual([{ guid: 'e5', le: expect.any(String), motif: 'retrait renouvelé après le retour n° 44', renouvele: 44, type: 'retirerEpisode' }]);
    const suivant = lot(L(1), L(0), point(44, L(1)));
    expect(suivant.evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e5' }]);
    await confirmer(suivant.a);
    const e = await site.etatParLaRoute();
    expect([e.corps.base.statut === 'lue' && e.corps.base.numero, b.resultats().at(-1)]).toEqual([45, '45 applique']);
  });

  for (const etape of ['evenements', 'renouvellement'] as Etape[]) {
    it(`RETOUR-V2, cas 8d : un arrêt après « ${etape === 'evenements' ? 'la marque' : 'le renouvellement'} », puis la reprise (EV2c) : une seule ligne renouvelée`, async () => {
      await e5RetireEn43();
      const a = retour(L(1), point(43, L(0)), 44);
      const couper = (e: Etape): void => {
        if (e === etape) throw COUPE;
      };
      await expect(publier(b.ctx({ apres: couper }), a.approbationId)).rejects.toBe(COUPE);
      expect(renouvelees()).toHaveLength(etape === 'evenements' ? 0 : 1);
      // La reprise, une minute plus tard à l'horloge de l'envoi : le `le` de la ligne reste celui de la publication (D112).
      expect((await reprendre(b.ctx({ decalage: 60_000 })))?.fin.confirme).toBe(true);
      expect([renouvelees().length, b.lieu(a.envoiId)]).toEqual([1, 'faits']);
      expect(renouvelees()[0].le).toBe(lirePublications(b.dossier).at(-1)?.le);
    });
  }

  it('RETOUR-V2, cas 8b (R-3) : e5 sorti par un retour, puis un retrait en attente ; le retour suivant le fait revenir : aucune ligne de plus, le lot n’a qu’un retrait, accepté', async () => {
    await confirmer(lot(L(0), L(1), point(41, L(0))).a);
    await confirmer(retour(L(0), point(42, L(1)), 43));
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    const avant = journal();
    await confirmer(retour(L(1), point(43, L(0)), 44));
    expect(journal()).toBe(avant);
    const suivant = lot(L(1), L(0), point(44, L(1)));
    expect(suivant.evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e5' }]);
    await confirmer(suivant.a);
  });

  it('RETOUR-V2, cas 8c (R-4) : un rétablissement de e5 en attente : une ligne caduque ; le lot suivant sans ce rétablissement, accepté', async () => {
    await e5RetireEn43();
    retablir(b.dossier, SRC, 'e5', T());
    await confirmer(retour(L(1), point(43, L(0)), 44));
    expect(renouvelees()).toEqual([{ guid: 'e5', le: expect.any(String), motif: 'rendu sans objet par le retour n° 44', rang: 1, renouvele: 44, type: 'caduque' }]);
    const suivant = lot(L(1), L(1), point(44, L(1)));
    expect(suivant.evenements).toEqual([]);
    await confirmer(suivant.a);
    expect(evenementsEnAttente(b.dossier, ids).evenements).toEqual([]);
  });

  it('D49 : une migration qui fait revenir un épisode retiré ne renouvelle rien (jamais pour une migration ni une remise)', async () => {
    await e5RetireEn43();
    const avant = journal();
    const m = calculerComplet({ motif: 'migration', arrivee: L(1), depart: L(0), base: point(43, L(0)), etat: { retires: new Set(['e5']), dejaPublies: new Set(), finalises: new Set() }, source: SRC });
    await confirmer(approuver(m.corps as unknown as Json, L(1)));
    expect(journal()).toBe(avant);
  });

  it('F17-R1 : l’export du départ d’un retour abîmé juste avant le marquage : arrêt, l’approbation reste approuvée, aucune requête d’envoi', async () => {
    await e5RetireEn43();
    const a = retour(L(1), point(43, L(0)), 44);
    const abimer = (e: Etape): void => {
      if (e === 'ecrit') rmSync(join(b.dossier, 'exports', '43.export.gz'));
    };
    await expect(publier(b.ctx({ apres: abimer }), a.approbationId)).rejects.toThrow(/43\.export\.gz absent/);
    expect([b.decisions(a.approbationId), b.requetes(a.envoiId)]).toEqual([['approuvee'], []]);
  });
});
