/**
 * `preparer retour:<n>` et la commande `preparer`, contre le site de test (plan PR-07v § 4.3.3,
 * § 7.4 et § 18.0 ; `03` § 2.5 et § 6 ; PR07v-D15, D56, D108, D109) : RETOUR-V (publier 41, 42, puis
 * revenir à la 41 : la n° 43 a l'empreinte de la 41, le cas « Retour arrière » de `05` § 4, côté
 * venus), PREP-5 (les fichiers du retour écrits par `ecrireSortie` ; un renommage en échec ne laisse
 * rien), F17-P2 (un numéro inconnu, un export faux), F17-P3 (un retour au-delà des plafonds), et la
 * commande par `principal` (l'interrupteur, l'usage, `--sortie-chaine`). Revue 1 de 07v-3b (plan
 * § 18.8) : ce que le retour fait revenir se lit dans le renouvellement essayé (R-1, PR07v-D116), sans
 * faux signalement ni oubli ; un export absent ou faux, un refus en JSON (R-4) ; `retour:<C>` refusé
 * (R-17) ; une migration et un retour de même nom (R-6) ; le code 3 du constructeur (R-5). Sauté sans
 * base.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { approuver } from '../../src/publieur/approbations.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { preparer } from '../../src/publieur/preparer.ts';
import { retablir, retirer } from '../../src/publieur/retraits.ts';
import { principal } from '../../src/publieur/principal.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import { E3 } from '../catalog/constructeurOutil.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { avecMesure, bancPreparer } from './aidesPreparer.ts';
import type { BancPreparer } from './aidesPreparer.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

type Json = Record<string, unknown>;

describe.runIf(BASE)('preparer un retour, et la commande preparer, contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let p: BancPreparer;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    p = await bancPreparer(site);
  });

  const resume = (texte: string): Json => JSON.parse(texte) as Json;
  const ctxA = () => ({ dossier: p.b.dossier, actif: true, source: 'un', horloge: () => site.horloge.maintenant(), nouvelId: () => p.b.ctx().client.nouvelId() });
  /** Prépare `mode`, l'approuve, le publie ; rend le résumé de la préparation. */
  async function publierMode(mode: string, plus: string[] = []): Promise<Json> {
    const r = await preparer({ ...p.ctx(), communes: [...p.communes, ...plus] }, mode);
    expect(r.fait, r.texte).toBe(true);
    const s = resume(r.texte);
    const fin = await publier(p.b.ctx(), approuver(ctxA(), s.preparation as string, 'ui', `le ${mode}`).approbationId);
    expect(fin.confirme, fin.texte).toBe(true);
    return s;
  }
  const preparations = (): string[] => (existsSync(join(p.b.dossier, 'preparations')) ? readdirSync(join(p.b.dossier, 'preparations')).sort() : []);
  const refusDe = async (mode: string): Promise<[boolean, unknown]> => {
    const r = await preparer(p.ctx(), mode);
    return [r.fait, resume(r.texte).refus];
  };

  it('RETOUR-V : publier 41, 42, puis preparer retour:41, approuver, publier : la n° 43 a l’empreinte de la 41 (le site la sert)', async () => {
    await publierMode('lot');
    const s = await publierMode('retour:41');
    expect([s.type, s.motif, (s.depart as Json).numero, s.arrivee]).toEqual(['complet', 'retour', 42, { numero: 43, empreinte: empreinte(p.l41) }]);
    const e = await site.etatParLaRoute();
    expect(e.corps.base.statut === 'lue' && [e.corps.base.numero, e.corps.base.empreinteEnregistree]).toEqual([43, empreinte(p.l41)]);
  });

  it('PREP-5 : retour:41 : complet.json, complet.lotSha256, export.gz et le résumé écrits sous construit/ par ecrireSortie ; aucun provisoire ; ep-1, retiré en attente mais en ligne des deux côtés, n’est pas signalé (R-1)', async () => {
    await publierMode('lot');
    retirer(p.b.dossier, 'un', 'ep-3', 'doublon', site.horloge.maintenant());
    retirer(p.b.dossier, 'un', 'ep-1', 'doublon', site.horloge.maintenant());
    const s = resume((await preparer(p.ctx(), 'retour:41')).texte);
    const construit = join(p.b.dossier, 'preparations', s.preparation as string, 'construit');
    expect(readdirSync(construit).sort()).toEqual(['complet.json', 'complet.lotSha256', 'export.gz', 'rapport.json']);
    const corps = JSON.parse(readFileSync(join(construit, 'complet.json'), 'utf8')) as Json;
    expect([corps.motif, corps.base, corps.apres, readFileSync(join(construit, 'complet.lotSha256'), 'utf8')]).toEqual(['retour', s.depart, s.arrivee, `${lotSha256(corps as never)}\n`]);
    expect(readFileSync(join(construit, 'export.gz'))).toEqual(readFileSync(join(p.b.dossier, 'exports', '41.export.gz')));
    // R-1 (PR07v-D116) : le retour ne fait revenir ni ep-1 (en ligne avant comme après) ni ep-3 (qu'il retire) : rien à signaler.
    expect([(JSON.parse(readFileSync(join(construit, 'rapport.json'), 'utf8')) as Json).reapparitions, s.reapparitions, s.renouvellement]).toEqual([[], [], []]);
    expect(preparations().filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('R-1 (PR07v-D116) : ep-3 retiré et publié (n° 43) ; le retour à la 42 le fait revenir : le résumé dit son retrait renouvelé ; rétabli en attente, son rétablissement sans objet ; l’essai n’écrit rien ; F17-P5 : une ligne coupée arrête avant toute préparation', async () => {
    await publierMode('lot');
    retirer(p.b.dossier, 'un', E3, 'doublon', site.horloge.maintenant());
    // Un épisode sur trois, et son œuvre : des retraits « en vague », voulus (PR03-D22).
    const massifs = ['--retraits-massifs', 'episodes', '--retraits-massifs', 'oeuvres'];
    expect((await publierMode('lot', massifs)).evenements).toEqual([{ rang: 0, type: 'retirerEpisode', guid: E3 }]);
    // F17-P5 : une ligne coupée au bout du journal, que le retrait renouvelé devrait suivre : arrêt avant toute préparation.
    const jsonl = join(p.b.dossier, 'evenements-episodes.jsonl');
    const entier = readFileSync(jsonl, 'utf8');
    const avant = preparations();
    appendFileSync(jsonl, '{"guid":"ep-9","le');
    expect((await refusDe('retour:42'))[1]).toMatch(/^evenements-episodes\.jsonl : la dernière ligne n’est pas finie : .* : rien n’est préparé$/);
    expect(preparations()).toEqual(avant);
    writeFileSync(jsonl, entier);
    const r1 = resume((await preparer(p.ctx(), 'retour:42')).texte);
    expect([r1.arrivee, r1.reapparitions, r1.renouvellement]).toEqual([
      { numero: 44, empreinte: expect.any(String) }, [], [`épisode ${E3} retiré que le retour n° 44 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)`],
    ]);
    retablir(p.b.dossier, 'un', E3, site.horloge.maintenant());
    const journal = readFileSync(jsonl, 'utf8');
    const r2 = resume((await preparer(p.ctx(), 'retour:42')).texte);
    expect(r2.renouvellement).toEqual([`rétablissement de ${E3} en attente (rang 1) : sans objet après le retour n° 44, il ne sera pas envoyé (ligne caduque écrite à sa confirmation)`]);
    expect(readFileSync(jsonl, 'utf8')).toBe(journal);
  });

  it('R-6 : une migration et un retour de mêmes lignes ont le même nom : le retour ne rend pas le dossier de la migration, il est refusé', async () => {
    await publierMode('lot');
    await publierMode('retour:41');
    const m = resume((await preparer(p.ctx(), 'migration')).texte);
    expect(await refusDe('retour:42')).toEqual([false, `preparations/${m.preparation as string} : déjà là, d’une autre préparation (motif) : à retirer à la main s’il n’est pas approuvé : rien n’est préparé`]);
    expect((JSON.parse(readFileSync(join(p.b.dossier, 'preparations', m.preparation as string, 'preparation.json'), 'utf8')) as Json).motif).toBe('migration');
  });

  it('R-17 : retour:<C>, vers la publication en ligne : refus, rien n’est préparé', async () => {
    expect(await refusDe('retour:41')).toEqual([false, 'le n° 41 est la publication en ligne : un retour revient à une publication antérieure : rien n’est préparé']);
    expect(preparations()).toEqual([]);
  });

  it('PREP-5 : un renommage en échec (opérations injectées) : aucun fichier final, les provisoires effacés', async () => {
    await publierMode('lot');
    const avant = preparations();
    const casse = { renommer: () => { throw new Error('disque plein'); } };
    await expect(preparer(p.ctx({ constructeur: casse }), 'retour:41')).rejects.toThrow(/écriture dans .*construit impossible \(disque plein\) ; provisoires effacés ; aucun fichier final écrit/);
    expect(preparations()).toEqual(avant);
    // Par la commande : un arrêt nommé, code 1 (le refus d'écriture du constructeur).
    const erreur: string[] = [];
    const conf = site.configuration().conf as Record<string, string>;
    const env = {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: conf.url, RECO_PUBLICATION_CLE_ID: conf.cleId, RECO_PUBLICATION_CLE_FICHIER: conf.cleFichier,
      RECO_PUBLICATION_PHRASE_FICHIER: conf.phraseFichier, RECO_PUBLICATION_DOSSIER: conf.dossier, RECO_PUBLICATION_CONTENU: p.contenu, RECO_PUBLICATION_VERROU: '1',
    };
    const code = await principal(['preparer', 'retour:41', '--source', 'un', '--sortie-chaine', join(p.b.dossier, '..', 'output')], {
      env, sortie: () => undefined, erreur: (l) => void erreur.push(l), horloge: () => site.horloge.maintenant(), communes: p.communes, constructeur: casse,
    });
    expect([code, erreur.at(-1)]).toEqual([1, expect.stringMatching(/^\[publieur\] écriture dans .*construit impossible \(disque plein\)/)]);
    expect(preparations()).toEqual(avant);
  });

  it('migration : un renvoi complet du corpus depuis C, au n° suivant ; ses fichiers par le constructeur', async () => {
    const s = resume((await preparer(p.ctx(), 'migration')).texte);
    expect([s.type, s.motif, (s.depart as Json).numero, (s.arrivee as Json).numero, s.evenements]).toEqual(['complet', 'migration', 41, 42, []]);
    expect(readdirSync(join(p.b.dossier, 'preparations', s.preparation as string, 'construit')).sort()).toEqual(['complet.json', 'complet.lotSha256', 'export.gz', 'rapport.json']);
  });

  it('F17-P2 : retour vers un numéro inconnu, ou vers un export d’une autre empreinte : rien n’est préparé', async () => {
    await publierMode('lot');
    const avant = preparations();
    expect(await refusDe('retour:40')).toEqual([false, 'le n° 40 n’est pas une publication connue de venus : rien n’est préparé']);
    // R-4 : un export faux ou absent, un refus en JSON comme les autres.
    writeFileSync(join(p.b.dossier, 'exports', '41.export.gz'), readFileSync(join(p.b.dossier, 'exports', '42.export.gz')));
    expect(await refusDe('retour:41')).toEqual([false, '41.export.gz : d’une autre empreinte que celle du registre : rien n’est préparé']);
    rmSync(join(p.b.dossier, 'exports', '41.export.gz'));
    expect(await refusDe('retour:41')).toEqual([false, '41.export.gz absent : rien n’est préparé']);
    expect(preparations()).toEqual(avant);
  });

  it('F17-P3 : un retour au-delà des limites (une mesure minuscule) : les bloquants, rien n’est écrit', async () => {
    await publierMode('lot');
    const avant = preparations();
    const r = await preparer(p.ctx({ garde: avecMesure({ compresse: 10, decompresse: 10 }) }), 'retour:41');
    expect([r.fait, (resume(r.texte).bloquants as Json[]).map((b) => b.regle)]).toEqual([false, ['PLAF', 'PLAF']]);
    expect(preparations()).toEqual(avant);
  });

  it('la commande : coupée, 0 sans rien lire ; active, preparer lot (code 0, le résumé en sortie), un mode hors de sa forme (code 2), approuver d’un nom hors de sa forme (code 2, la faute d’usage)', async () => {
    const c = site.configuration().conf as Record<string, string>;
    const env = {
      RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: c.url, RECO_PUBLICATION_CLE_ID: c.cleId, RECO_PUBLICATION_CLE_FICHIER: c.cleFichier,
      RECO_PUBLICATION_PHRASE_FICHIER: c.phraseFichier, RECO_PUBLICATION_DOSSIER: c.dossier, RECO_PUBLICATION_CONTENU: p.contenu, RECO_PUBLICATION_VERROU: '1',
    };
    const sortie: string[] = [];
    const erreur: string[] = [];
    const sc = join(p.b.dossier, '..', 'output');
    const lancer = (args: string[], e: Json = env) => principal(args, { env: e as never, sortie: (l) => void sortie.push(l), erreur: (l) => void erreur.push(l), horloge: () => site.horloge.maintenant(), communes: p.communes });
    expect(await lancer(['preparer', 'lot', '--source', 'un', '--sortie-chaine', sc], { ...env, RECO_PUBLICATION: '0' })).toBe(0);
    expect(sortie.at(-1)).toBe('[publieur] publication coupée (RECO_PUBLICATION ne vaut pas 1) : preparer ne fait rien');
    expect(existsSync(join(p.b.dossier, 'preparations'))).toBe(false);
    expect(await lancer(['preparer', 'lot', '--source', 'un', '--sortie-chaine', sc])).toBe(0);
    expect(resume(sortie.at(-1) as string)).toMatchObject({ type: 'lot', arrivee: { numero: 42 } });
    for (const faux of [['preparer', 'retour', '--source', 'un', '--sortie-chaine', sc], ['preparer', 'lot', '--source', 'un', '--sortie-chaine', 'relatif'], ['preparer', 'lot', '--source', 'un']]) {
      expect(await lancer(faux), faux.join(' ')).toBe(2);
    }
    expect(erreur.at(-1)).toMatch(/preparer : --sortie-chaine attendue/);
    // Sans options en plus pour le constructeur (comme sur venus) ; un blocage arrête avant lui.
    writeFileSync(join(p.b.dossier, 'BLOQUE-ECHECS-REMISE'), '');
    expect(await principal(['preparer', 'lot', '--source', 'un', '--sortie-chaine', sc], { env: env as never, sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: () => site.horloge.maintenant() })).toBe(1);
    expect(resume(sortie.at(-1) as string).refus).toBe('sous BLOQUE-ECHECS-REMISE : rien n’est préparé');
    // R-5 : des vecteurs en écart dans le constructeur : le code 3, comme le publieur.
    rmSync(join(p.b.dossier, 'BLOQUE-ECHECS-REMISE'));
    const ecart = { env: env as never, sortie: () => undefined, erreur: () => undefined, horloge: () => site.horloge.maintenant(), communes: p.communes, constructeur: { rejouer: () => ['un écart'] } };
    expect(await principal(['preparer', 'lot', '--source', 'un', '--sortie-chaine', sc], ecart)).toBe(3);
    expect(await lancer(['approuver', 'x', '--source', 'un'])).toBe(2);
    expect(erreur.at(-1)).toMatch(/approuver : <préparation> hors de sa forme/);
  });
});
