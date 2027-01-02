/**
 * Les événements d'épisode et leur marque, contre le site de test (plan PR-07v § 4.3.2, § 7.3 et
 * § 17.0 ; PR07v-D13, D14, D38, D55, D90) : EVT-V1, EVT-V2, EVT-V3, EVT-V6 et la table EVT-T, cas 1
 * à 7 (le cas 15, les deux familles, se joue sur les fichiers : `retraits.test.ts`). Chaque lot se
 * construit comme le fera `preparer` (07v-3b) : l'état assemblé (`assemblerEtat`) et les
 * événements en attente (`evenementsEnAttente`) donnés à `calculerLot`, le calcul du constructeur
 * (F2) ; la préparation déposée par `deposerPreparation` avec ses rangs ; l'approbation par
 * l'écrivain du registre ; l'envoi par `publier`, ou par `principal` (le code 0). Sauté sans base.
 * PR07v-D93 : le lot par `calculerLot`, pas par `principal` du constructeur (PREP-1, 07v-3b) ;
 * PR07v-D97 : le cas 15 sur les fichiers, le cas 2 par 409 `base-en-retard`.
 * Revue 1 de 07v-3a (19/11, R-3, PR07v-D99) : un arrêt au milieu de « la marque » ; la reprise
 * (EV2c) finit la ligne coupée (MQ-4), ou s'arrête sur une autre ligne coupée et dit le remède,
 * qui marche (MQ-5, F8).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TABLES } from '../../src/lib/catalog/empreinte.ts';
import { calculerLot } from '../../src/lib/catalog/lot.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { publier, reprendre } from '../../src/publieur/envoi.ts';
import { assemblerEtat } from '../../src/publieur/etatDeTravail.ts';
import { principal } from '../../src/publieur/principal.ts';
import { ajouterApprobation } from '../../src/publieur/registres.ts';
import type { LigneApprobation, Point } from '../../src/publieur/registres.ts';
import { etatDesRetraits, evenementsEnAttente, retablir, retirer } from '../../src/publieur/retraits.ts';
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
/** L(k) sans l'épisode `g` ni ses citations. */
const sans = (l: Lignes, ...g: string[]): Lignes => ({ ...l, episodes: l.episodes.filter((e) => !g.includes(e.guid as string)), citations: l.citations.filter((c) => !g.includes(c.episodeGuid as string)) });

describe.runIf(BASE)('Les événements d’épisode et leur marque, contre le site de test', () => {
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
    // La chaîne n'a rien finalisé ; `retraits-episodes.json` vide, comme l'amorçage le crée.
    mkdirSync(join(b.dossier, '..', 'output', 'pipeline'), { recursive: true });
    writeFileSync(join(b.dossier, '..', 'output', 'pipeline', `${SRC}.json`), '{"finalized":[]}\n');
    mkdirSync(b.dossier, { recursive: true });
    writeFileSync(join(b.dossier, 'retraits-episodes.json'), `{"episodes":{},"jusqua":0,"source":"${SRC}","v":1}\n`);
  });

  const T = (): number => site.horloge.maintenant();
  /** Le lot de `depart` à `arrivee`, parti de `base`, préparé comme le fera `preparer`, et approuvé. */
  function preparerEtApprouver(depart: Lignes, arrivee: Lignes, base: Point): LigneApprobation {
    const { etat } = assemblerEtat(b.dossier, SRC, join(b.dossier, '..', 'output'), () => undefined);
    const { evenements, rangs } = evenementsEnAttente(b.dossier, ids);
    const r = calculerLot({ depart, arrivee, etat, evenements, base, source: SRC, retraitsMassifs: [...TABLES] });
    if (r.corps === undefined) throw new Error(`bloquants : ${r.bloquants.map((x) => x.regle).join(', ')}`);
    deposerPreparation(b.dossier, r.corps as unknown as Json, arrivee, rangs);
    const a = approbationDe(r.corps as unknown as Json, T()) as LigneApprobation;
    ajouterApprobation(b.dossier, a);
    return a;
  }
  /** La publication n° 42, de L(0) à `l`, confirmée. */
  async function publier42(l: Lignes): Promise<void> {
    expect((await publier(b.ctx(), preparerEtApprouver(L(0), l, point(41, L(0))).approbationId)).confirme).toBe(true);
  }
  const enAttente = (): unknown[] => evenementsEnAttente(b.dossier, ids).evenements;
  const marques = (): Json[] => readFileSync(join(b.dossier, 'evenements-publies.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Json);
  const corpsEnvoye = (a: LigneApprobation): Json => JSON.parse(readFileSync(join(b.dossier, 'preparations', `${a.base.numero}-${a.lotSha256.slice(0, 12)}`, 'construit', 'lot.json'), 'utf8')) as Json;

  it('EVT-T cas 1, EVT-V1 : retirer-episode, puis un lot : retirerEpisode au rang 0, confirmé (code 0), marque posée ; le lot suivant n’en porte pas', async () => {
    await publier42(L(1));
    const c = site.configuration().conf as Record<string, string>;
    const env = {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: c.url, RECO_PUBLICATION_CLE_ID: c.cleId, RECO_PUBLICATION_CLE_FICHIER: c.cleFichier,
      RECO_PUBLICATION_PHRASE_FICHIER: c.phraseFichier, RECO_PUBLICATION_DOSSIER: c.dossier, RECO_PUBLICATION_CONTENU: c.contenu, RECO_PUBLICATION_VERROU: '1',
    };
    const sortie: string[] = [];
    const lancer = (args: string[]) => principal(args, { env, sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: T });
    expect(await lancer(['retirer-episode', 'e5', '--motif', 'doublon', '--source', SRC])).toBe(0);
    const a = preparerEtApprouver(L(1), L(0), point(42, L(1)));
    expect(corpsEnvoye(a).evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e5' }]);
    expect(await lancer(['publier', a.approbationId, '--source', SRC])).toBe(0);
    expect(sortie.at(-1)).toBe('publication n° 43 confirmée');
    expect(marques().at(-1)).toEqual({ envoiId: a.envoiId, numero: 43, episodes: 1, identifiants: 0 });
    expect([enAttente(), etatDesRetraits(b.dossier, SRC).episodes.e5.etat]).toEqual([[], 'retire']);
    // Le lot suivant se construit (e5 dans retires, absent des deux côtés) et part sans événement.
    const c2 = preparerEtApprouver(L(0), L(0), point(43, L(0)));
    expect(corpsEnvoye(c2).evenements).toEqual([]);
  });

  it('EVT-T cas 2, EVT-V2 : un lot refusé (409 base-en-retard : le site restauré à un autre 42) ne pose pas de marque : ses événements partent dans le lot suivant', async () => {
    await publier42(L(1));
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    const a = preparerEtApprouver(L(1), L(0), point(42, L(1)));
    await site.restaurer(L(2), 42);
    expect((await publier(b.ctx(), a.approbationId)).texte).toMatch(/abandonnée \(abandonner base-en-retard\)/);
    expect([b.resultats(), enAttente()]).toEqual([['42 applique', '43 base-en-retard'], [{ rang: 0, type: 'retirerEpisode', guid: 'e5' }]]);
    expect(marques()).toHaveLength(1);
  });

  it('EVT-T cas 3, EVT-V3 : un retrait puis un rétablissement dans le même lot, acceptés par le site, dans l’ordre ; la marque à 2', async () => {
    await publier42(L(1));
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    expect(retirer(b.dossier, SRC, 'e5', 'encore', T()).fait).toBe(false);
    retablir(b.dossier, SRC, 'e5', T());
    const a = preparerEtApprouver(L(1), L(1), point(42, L(1)));
    expect(corpsEnvoye(a).evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e5' }, { rang: 1, type: 'retablirEpisode', guid: 'e5' }]);
    expect((await publier(b.ctx(), a.approbationId)).confirme).toBe(true);
    expect([marques().at(-1)?.episodes, enAttente(), etatDesRetraits(b.dossier, SRC).episodes.e5.etat]).toEqual([2, [], 'retabli']);
  });

  it('EVT-T cas 4, EVT-V6, PREP-F : un retrait écrit après la préparation part dans le lot suivant ; la marque pose les rangs de preparation.json', async () => {
    await publier42(L(2));
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    const a = preparerEtApprouver(L(2), sans(L(2), 'e5'), point(42, L(2)));
    retirer(b.dossier, SRC, 'e6', 'doublon', T());
    expect((await publier(b.ctx(), a.approbationId)).confirme).toBe(true);
    expect(marques().at(-1)).toEqual({ envoiId: a.envoiId, numero: 43, episodes: 1, identifiants: 0 });
    expect(enAttente()).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e6' }]);
  });

  it('EVT-T cas 5 : un arrêt entre la ligne du journal et l’état : l’assemblage rejoue la ligne, et le lot la porte, accepté', async () => {
    await publier42(L(1));
    writeFileSync(join(b.dossier, 'evenements-episodes.jsonl'), `{"guid":"e5","le":"${new Date(T()).toISOString()}","motif":"doublon","type":"retirerEpisode"}\n`);
    const a = preparerEtApprouver(L(1), L(0), point(42, L(1)));
    expect(etatDesRetraits(b.dossier, SRC).jusqua).toBe(1);
    expect((await publier(b.ctx(), a.approbationId)).confirme).toBe(true);
    expect(enAttente()).toEqual([]);
  });

  it('EVT-T cas 6 : un arrêt entre « la ligne » et « la marque » : la reprise (EV2c) pose la marque, une seule fois', async () => {
    await publier42(L(1));
    retirer(b.dossier, SRC, 'e5', 'doublon', T());
    const a = preparerEtApprouver(L(1), L(0), point(42, L(1)));
    const couper = (e: Etape): void => {
      if (e === 'ligne') throw COUPE;
    };
    await expect(publier(b.ctx({ apres: couper }), a.approbationId)).rejects.toBe(COUPE);
    expect(enAttente()).toHaveLength(1);
    expect((await reprendre(b.ctx()))?.fin.confirme).toBe(true);
    expect([enAttente(), marques().filter((m) => m.envoiId === a.envoiId)]).toEqual([[], [{ envoiId: a.envoiId, numero: 43, episodes: 1, identifiants: 0 }]]);
  });

  it('EVT-T cas 7 : un retour confirmé, des événements en attente sur un épisode qu’il ne fait pas basculer : journal, marque et état inchangés', async () => {
    await publier42(L(1));
    retirer(b.dossier, SRC, 'e2', 'doublon', T());
    const corps = complet(L(0), 'retour', point(42, L(1)), 43, { approbation: false });
    deposerPreparation(b.dossier, corps, L(0));
    const a = approbationDe(corps, T()) as LigneApprobation;
    ajouterApprobation(b.dossier, a);
    const avant = [readFileSync(join(b.dossier, 'evenements-episodes.jsonl'), 'utf8'), marques(), etatDesRetraits(b.dossier, SRC)];
    expect((await publier(b.ctx(), a.approbationId)).texte).toBe('publication n° 43 confirmée');
    expect([readFileSync(join(b.dossier, 'evenements-episodes.jsonl'), 'utf8'), marques(), etatDesRetraits(b.dossier, SRC)]).toEqual(avant);
    expect(enAttente()).toEqual([{ rang: 0, type: 'retirerEpisode', guid: 'e2' }]);
  });

  it('MQ-4, MQ-5 (R-3, D99) : un arrêt au milieu de « la marque » : la reprise finit la ligne coupée ; une autre ligne coupée arrête, et son remède marche', async () => {
    await publier42(L(1));
    const publies = join(b.dossier, 'evenements-publies.jsonl');
    const avant = readFileSync(publies, 'utf8');
    for (const cas of ['la sienne', 'une autre'] as const) {
      retirer(b.dossier, SRC, 'e5', 'doublon', T());
      retablir(b.dossier, SRC, 'e5', T());
      const a = preparerEtApprouver(L(1), L(1), point(cas === 'la sienne' ? 42 : 43, L(1)));
      const n = cas === 'la sienne' ? 43 : 44;
      const ligne = `{"envoiId":"${a.envoiId}","episodes":${2 * (n - 42)},"identifiants":0,"numero":${n}}\n`;
      const couper = (e: Etape): void => {
        if (e === 'ligne') throw COUPE;
      };
      await expect(publier(b.ctx({ apres: couper }), a.approbationId)).rejects.toBe(COUPE);
      // L'ajout de la marque coupé en pleine écriture : sa ligne à moitié, ou celle d'un autre envoi.
      const coupee = cas === 'la sienne' ? ligne.slice(0, 30) : '{"envoiId":"Zzz';
      writeFileSync(publies, `${readFileSync(publies, 'utf8')}${coupee}`);
      if (cas === 'une autre') {
        await expect(reprendre(b.ctx())).rejects.toThrow(`evenements-publies.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : elle n’est pas le début de la marque de l’envoi ${a.envoiId} ; la retirer (elle seule), et la reprise posera la marque`);
        expect([existsSync(join(b.dossier, 'envois', `${a.envoiId}.json`)), b.resultats().at(-1)]).toEqual([true, `${n} applique`]);
        writeFileSync(publies, readFileSync(publies, 'utf8').slice(0, -coupee.length));
      }
      expect((await reprendre(b.ctx()))?.fin.confirme, cas).toBe(true);
      expect(readFileSync(publies, 'utf8').endsWith(ligne), cas).toBe(true);
      expect([b.lieu(a.envoiId), enAttente()], cas).toEqual(['faits', []]);
    }
    expect(readFileSync(publies, 'utf8').slice(avant.length).split('\n')).toHaveLength(3);
  });
});
