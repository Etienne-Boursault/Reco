/**
 * COUPE-V1 à COUPE-V8 (plan PR-07v § 4.2.2, § 4.2.3 et § 7.2 ; `03` § 3.5 ; `05` § 4, « un arrêt
 * entre l'écriture de l'envoi et son marquage ») : un envoi coupé à chaque ligne de sa table, puis
 * repris, contre le site de test. Un arrêt se simule par le crochet `apres` qui lève, ou par une
 * garde devant `fetch` (le site injoignable, une réponse perdue) ; les horloges sont injectées
 * (F15). Sauté sans base de test.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { TABLES } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { compresser, ENVOI_DECOMPRESSE_MAX } from '../../src/lib/catalog/plafonds.ts';
import { EnvoiImpossible, publier, reprendre } from '../../src/publieur/envoi.ts';
import type { Etape } from '../../src/publieur/envoi.ts';
import { ajouterApprobation, ajouterPublication } from '../../src/publieur/registres.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { bancEnvoi, fichiers, refus } from './aidesEnvoi.ts';
import type { BancEnvoi, Garde } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const HEURE = 3_600_000;
const COUPE = new Error('coupé par le test');
const couperA = (etape: Etape) => (e: Etape): void => { if (e === etape) throw COUPE; };
const panne: Garde = () => { throw new TypeError('fetch failed'); };
/** Le lot passe au site, puis la réponse se perd ; `etat` ne répond pas. */
const reponsePerdue: Garde = async (action, suivant) => {
  if (action === 'lot') await suivant();
  throw new TypeError('fetch failed');
};
const BLOCAGES = ['BLOQUE-APRES-RESTAURATION', 'BLOQUE-REMISE-INCERTAINE', 'BLOQUE-PUBLICATION-INCONNUE', 'BLOQUE-ECHECS-REMISE', 'RECUPERATION-EN-ATTENTE', 'BLOQUE-RECUPERATION'];

describe.runIf(BASE)('Un envoi coupé, puis repris, contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let b: BancEnvoi;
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
  });

  it('COUPE-V1 : un arrêt entre l’écriture de l’envoi et son marquage : l’envoi reprend, le site l’applique une fois', async () => {
    const a = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), a.approbationId)).rejects.toBe(COUPE);
    expect([b.lieu(a.envoiId), b.decisions(a.approbationId), b.requetes(a.envoiId)]).toEqual(['envois', ['approuvee'], []]);
    expect((await reprendre(b.ctx()))?.fin).toEqual({ confirme: true, texte: 'publication n° 42 confirmée' });
    expect([b.requetes(a.envoiId), b.decisions(a.approbationId), b.resultats()]).toEqual([['ok applique'], ['approuvee', 'utilisee'], ['42 applique']]);
  });

  it('COUPE-V2 : EV2, la réponse perdue après l’application : etat montre l’arrivée, aucune seconde requête, confirmé', async () => {
    const a = b.approuver();
    expect((await publier(b.ctx({ garde: reponsePerdue }), a.approbationId)).texte).toBe(`envoi ${a.envoiId} (EV2) : en attente (etat : inutile)`);
    // Publier la même approbation reprend son envoi, et rend ce que la reprise en a fait.
    expect(await publier(b.ctx(), a.approbationId)).toEqual({ confirme: true, texte: 'publication n° 42 confirmée' });
    expect([b.requetes(a.envoiId), b.resultats()]).toEqual([['ok applique'], ['42 applique']]);
  });

  it('COUPE-V3 : EV2, le site arrêté pendant l’envoi : repris 6 min plus tard, le même envoiId sous un emisLe neuf, appliqué', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: panne }), a.approbationId);
    await site.horloge.avancer(6 * 60_000); // l'ancien emisLe serait hors de la fenêtre de 5 min
    expect((await reprendre(b.ctx()))?.fin.confirme).toBe(true);
    expect(b.requetes(a.envoiId)).toEqual(['ok applique']);
  });

  // Les heures passent par l'approbation et par l'horloge de l'envoi : avancer celle du site de 25 h
  // ferait tourner toutes ses minuteries (purges, rechargements), pour rien.
  it('COUPE-V4 : repris 6 h plus tard : appliqué ; 25 h en EV1 : rien n’est envoyé, expirée', async () => {
    const a = b.approuver({ le: site.horloge.maintenant() - 6 * HEURE });
    await publier(b.ctx({ garde: panne, decalage: -6 * HEURE }), a.approbationId);
    expect((await reprendre(b.ctx()))?.fin.confirme).toBe(true);
    expect(b.requetes(a.envoiId)).toEqual(['ok applique']);
    await site.reinitialiser();
    const c = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), c.approbationId)).rejects.toBe(COUPE);
    expect((await reprendre(b.ctx({ decalage: 25 * HEURE })))?.fin.texte).toBe(`envoi ${c.envoiId} (EV1) : approbation expirée, rien n’est envoyé`);
    expect([b.requetes(c.envoiId), b.decisions(c.approbationId), b.lieu(c.envoiId)]).toEqual([[], ['approuvee', 'expiree'], 'faits']);
    expect(b.ports.vues).toContain(`approbation : approbation ${c.approbationId} expirée, jamais envoyée : une nouvelle approbation est demandée`);
  });

  it('COUPE-V4 : 25 h en EV2 jamais appliqué : le renvoi part, 409 approbation-expiree, EV4, alerte ; appliqué : confirmé sans requête', async () => {
    const a = b.approuver({ le: site.horloge.maintenant() - 25 * HEURE });
    await publier(b.ctx({ garde: panne, decalage: -25 * HEURE }), a.approbationId);
    expect((await reprendre(b.ctx()))?.fin.texte).toMatch(/abandonnée \(abandonner approbation-expiree\) : une nouvelle approbation est demandée$/);
    expect([b.requetes(a.envoiId), b.lieu(a.envoiId)]).toEqual([['refus approbation-expiree'], 'faits']);
    const c = b.approuver();
    await publier(b.ctx({ garde: reponsePerdue }), c.approbationId);
    expect((await reprendre(b.ctx({ decalage: 25 * HEURE })))?.fin.confirme).toBe(true);
    expect(b.requetes(c.envoiId)).toEqual(['ok applique']);
  });

  it('COUPE-V5 : un arrêt à chaque étape de la confirmation : repris, une seule ligne, l’export, l’envoi dans faits/', async () => {
    // « la marque » (07v-3a, D90) : l'étape `evenements`, entre « la ligne » et « le déplacement ».
    for (const etape of ['export', 'ligne', 'evenements', 'deplacement'] as const) {
      await site.reinitialiser();
      b = bancEnvoi(site);
      const a = b.approuver();
      await expect(publier(b.ctx({ apres: couperA(etape) }), a.approbationId)).rejects.toBe(COUPE);
      expect(b.resultats(), etape).toEqual(etape === 'export' ? [] : ['42 applique']);
      const repris = await reprendre(b.ctx());
      expect([repris?.fin.confirme, b.resultats(), b.lieu(a.envoiId), b.requetes(a.envoiId)], etape).toEqual(
        etape === 'deplacement' ? [undefined, ['42 applique'], 'faits', ['ok applique']] : [true, ['42 applique'], 'faits', ['ok applique']],
      );
      // Après le déplacement, seule l'alerte de succès est perdue (§ 4.2.3).
      expect(b.ports.vues.filter((v) => v.startsWith('publication')), etape).toHaveLength(etape === 'deplacement' ? 0 : 1);
    }
  });

  it('COUPE-V5 : un arrêt entre les renommages du déplacement : la reprise finit de déplacer, sans refaire l’export (D81)', async () => {
    const a = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ligne') }), a.approbationId)).rejects.toBe(COUPE);
    mkdirSync(join(b.dossier, 'envois', 'faits'));
    for (const s of ['.export.gz', '.corps.gz']) renameSync(join(b.dossier, 'envois', `${a.envoiId}${s}`), join(b.dossier, 'envois', 'faits', `${a.envoiId}${s}`));
    expect((await reprendre(b.ctx()))?.fin.confirme).toBe(true);
    expect([b.lieu(a.envoiId), fichiers(join(b.dossier, 'envois', 'faits'))]).toEqual(['faits', ['.corps.gz', '.export.gz', '.json'].map((s) => `${a.envoiId}${s}`)]);
  });

  it('COUPE-V6 : 503 commit-incertain : etat, puis le même envoi ; appliqué avant la réponse : confirmé sans second envoi', async () => {
    const a = b.approuver();
    let n = 0;
    const incertainPuisPasse: Garde = (action) => (action === 'lot' && (n += 1) === 1 ? refus(503, { erreur: 'commit-incertain' }) : undefined);
    expect((await publier(b.ctx({ garde: incertainPuisPasse }), a.approbationId)).confirme).toBe(true);
    expect(b.requetes(a.envoiId)).toEqual(['ok applique']);
    await site.reinitialiser();
    const c = b.approuver();
    const appliquePuisIncertain: Garde = async (action, suivant) => (action === 'lot' ? (await suivant(), refus(503, { erreur: 'commit-incertain' })) : undefined);
    expect((await publier(b.ctx({ garde: appliquePuisIncertain }), c.approbationId)).confirme).toBe(true);
    expect(b.requetes(c.envoiId)).toEqual(['ok applique']);
  });

  it('COUPE-V6 : un second commit-incertain dans la même commande : l’envoi reste en EV2, repris à la commande suivante', async () => {
    const a = b.approuver();
    const vues: string[] = [];
    const toujours: Garde = (action) => (vues.push(action), action === 'lot' ? refus(503, { erreur: 'commit-incertain' }) : undefined);
    expect((await publier(b.ctx({ garde: toujours }), a.approbationId)).texte).toBe(`envoi ${a.envoiId} : commit-incertain une seconde fois, repris à la commande suivante`);
    // Un envoi, une relecture d'etat, un seul renvoi : relire puis renvoyer, une fois par commande.
    expect([vues, b.lieu(a.envoiId), b.resultats()]).toEqual([['lot', 'etat', 'lot'], 'envois', []]);
  });

  it('COUPE-V7 (D33) : le corps au modèle 3, le site au 2 : 409 modele, EV4 et alerte, pas une boucle ; le site au 3 : EV2 gardé', async () => {
    const a = b.approuver({ corps: { ...lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), modele: 3 } });
    expect((await publier(b.ctx(), a.approbationId)).texte).toMatch(/abandonnée \(abandonner modele\) : une nouvelle approbation est demandée$/);
    expect([b.requetes(a.envoiId), b.lieu(a.envoiId)]).toEqual([['refus modele'], 'faits']);
    const c = b.approuver();
    const siteAuTrois: Garde = (action) => (action === 'lot' ? refus(409, { erreur: 'modele', modele: 3 }) : undefined);
    expect((await publier(b.ctx({ garde: siteAuTrois }), c.approbationId)).texte).toBe(`envoi ${c.envoiId} : modele, repris à la commande suivante`);
    expect([b.lieu(c.envoiId), b.decisions(c.approbationId)]).toEqual(['envois', ['approuvee', 'utilisee']]);
  });

  it('COUPE-V8 : sous chaque blocage, publier refuse et rien n’est écrit ; un EV1 n’est ni marqué ni envoyé', async () => {
    for (const nom of BLOCAGES) {
      b = bancEnvoi(site);
      const a = b.approuver();
      writeFileSync(join(b.dossier, nom), '');
      expect(await publier(b.ctx({ garde: panne }), a.approbationId)).toEqual({ confirme: false, texte: `envoi ${a.envoiId} (EV0) : rien n’est écrit sous ${nom}` });
      expect(b.lieu(a.envoiId), nom).toBe('absent');
    }
    b = bancEnvoi(site);
    const a = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), a.approbationId)).rejects.toBe(COUPE);
    writeFileSync(join(b.dossier, 'BLOQUE-APRES-RESTAURATION'), '');
    expect((await reprendre(b.ctx({ garde: panne })))?.fin.texte).toBe(`envoi ${a.envoiId} (EV1) : en attente sous BLOQUE-APRES-RESTAURATION`);
    expect([b.decisions(a.approbationId), b.requetes(a.envoiId)]).toEqual([['approuvee'], []]);
  });

  it('COUPE-V8 : sous blocage, un EV2 appliqué est confirmé ; un EV2 non appliqué n’est pas renvoyé', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: reponsePerdue }), a.approbationId);
    writeFileSync(join(b.dossier, 'RECUPERATION-EN-ATTENTE'), '');
    expect((await reprendre(b.ctx()))?.fin.confirme).toBe(true);
    await site.reinitialiser();
    b = bancEnvoi(site);
    const c = b.approuver();
    await publier(b.ctx({ garde: panne }), c.approbationId);
    writeFileSync(join(b.dossier, 'BLOQUE-RECUPERATION'), '');
    // R-8 : le texte garde la lecture d'etat, que la levée du blocage ne remplace pas.
    expect((await reprendre(b.ctx()))?.fin.texte).toBe(`envoi ${c.envoiId} (EV2) : en attente sous BLOQUE-RECUPERATION (etat : avant)`);
    expect(b.requetes(c.envoiId)).toEqual([]);
  });

  it('EV2 : le site au-delà de l’arrivée, ou à son numéro sous une autre empreinte : rien, la vérification décidera', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: panne }), a.approbationId);
    await site.restaurer(L(2), 43);
    expect((await reprendre(b.ctx()))?.fin.texte).toBe(`envoi ${a.envoiId} (EV2) : en attente (etat : au-dela)`);
    await site.restaurer(L(2), 42);
    expect((await reprendre(b.ctx()))?.fin.texte).toBe(`envoi ${a.envoiId} (EV2) : en attente (etat : ailleurs)`);
    expect(b.requetes(a.envoiId)).toEqual([]);
  });

  it('EV2 : un 429 rythme : réessayer, l’envoi reste en EV2', async () => {
    const a = b.approuver();
    const rythme: Garde = (action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined);
    expect((await publier(b.ctx({ garde: rythme }), a.approbationId)).texte).toBe(`envoi ${a.envoiId} : rythme, repris à la commande suivante`);
    expect(b.lieu(a.envoiId)).toBe('envois');
  });

  it('EV1x et EV2r : un arrêt avant le déplacement : la reprise déplace, sans rien envoyer', async () => {
    const a = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), a.approbationId)).rejects.toBe(COUPE);
    ajouterApprobation(b.dossier, { ...a, decision: 'expiree' });
    expect((await reprendre(b.ctx({ garde: panne })))?.fin.texte).toBe(`envoi ${a.envoiId} (EV1x) : terminé, déplacé dans envois/faits/`);
    const c = b.approuver();
    await publier(b.ctx({ garde: panne }), c.approbationId);
    ajouterPublication(b.dossier, { numero: 42, type: 'lot', motif: 'publication', base: c.base, apres: c.apres, envoiId: c.envoiId, approbationId: c.approbationId, cleId: 'k', resultat: 'depart', dureeMs: 1, le: c.le });
    expect((await reprendre(b.ctx({ garde: panne })))?.fin.texte).toBe(`envoi ${c.envoiId} (EV2r) : terminé, déplacé dans envois/faits/`);
    expect([b.lieu(a.envoiId), b.lieu(c.envoiId), b.requetes(a.envoiId), b.requetes(c.envoiId)]).toEqual(['faits', 'faits', [], []]);
  });

  it('les impossibles arrêtent et nomment l’envoi : deux envois en cours, une remise, une approbation utilisée sans envoi', async () => {
    const a = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), a.approbationId)).rejects.toBe(COUPE);
    writeFileSync(join(b.dossier, 'envois', 'Exxxxxxxxxxxxxxxxxxx9A.json'), '{}\n');
    await expect(reprendre(b.ctx())).rejects.toThrow(new EnvoiImpossible(`deux envois non terminés à la fois (${[a.envoiId, 'Exxxxxxxxxxxxxxxxxxx9A'].sort().join(', ')}) : impossible (D9)`));
    b = bancEnvoi(site);
    const c = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), c.approbationId)).rejects.toBe(COUPE);
    writeFileSync(join(b.dossier, 'registre', 'approbations.jsonl'), '');
    await expect(reprendre(b.ctx())).rejects.toThrow(`envoi ${c.envoiId} (EV-R) : un lot ou un complet approuvé sans ligne d’approbation au registre : un registre restauré plus ancien que l’envoi ; impossible (07v-4b, D139)`);
    b = bancEnvoi(site);
    const u = b.approuver();
    ajouterApprobation(b.dossier, { ...u, decision: 'utilisee' });
    await expect(publier(b.ctx(), u.approbationId)).rejects.toThrow(`envoi ${u.envoiId} (impossible) : état impossible : absent, approbation utilisee, registre aucune`);
  });

  it('EVi : une approbation importée, publiée ailleurs : rien n’est envoyé', async () => {
    const a = b.approuver();
    ajouterApprobation(b.dossier, { ...a, decision: 'importee', methode: 'poste' });
    expect(await publier(b.ctx({ garde: panne }), a.approbationId)).toEqual({ confirme: false, texte: `envoi ${a.envoiId} (EVi) : une approbation importée, publiée par un autre appareil` });
  });

  it('F4 (R-8) : une préparation qui ne porte pas le lot approuvé, ou absente : arrêt qui nomme la préparation et le champ, rien n’est écrit', async () => {
    const a = b.approuver();
    const nom = `41-${a.lotSha256.slice(0, 12)}`;
    writeFileSync(join(b.dossier, 'preparations', nom, 'construit', 'lot.json'), `${canonique(lot(L(0), L(2), point(41, L(0)), [], { approbation: false }))}\n`);
    await expect(publier(b.ctx(), a.approbationId)).rejects.toThrow(`approbation ${a.approbationId} : la préparation ${nom} ne porte pas le lot approuvé : lotSha256, apres autres que dans l’approbation`);
    rmSync(join(b.dossier, 'preparations'), { recursive: true });
    await expect(publier(b.ctx(), a.approbationId)).rejects.toThrow(`préparation ${nom}, lot.json : absent`);
    expect([b.lieu(a.envoiId), b.decisions(a.approbationId)]).toEqual(['absent', ['approuvee']]);
    b = bancEnvoi(site);
    const { modele: _retire, ...sansModele } = lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
    const m = b.approuver({ corps: sansModele });
    await expect(publier(b.ctx(), m.approbationId)).rejects.toThrow(/ne porte pas le lot approuvé : .*modele/);
  });

  it('F4 (R-1, D81) : l’export de la préparation d’une autre empreinte, illisible ou absent : arrêt avant tout envoi, l’approbation reste approuvée', async () => {
    const e = b.approuver();
    const nom = `41-${e.lotSha256.slice(0, 12)}`;
    const exp = join(b.dossier, 'preparations', nom, 'construit', 'export.gz');
    writeFileSync(exp, ecrireExport(L(2)).compresse);
    await expect(publier(b.ctx(), e.approbationId)).rejects.toThrow(`approbation ${e.approbationId} : la préparation ${nom} : export d’une autre empreinte que l’arrivée`);
    writeFileSync(exp, 'abîmé');
    await expect(publier(b.ctx(), e.approbationId)).rejects.toThrow(`approbation ${e.approbationId} : la préparation ${nom} : export illisible (l’export ne se décompresse pas : `);
    rmSync(exp);
    await expect(publier(b.ctx(), e.approbationId)).rejects.toThrow(`approbation ${e.approbationId} : la préparation ${nom} : export absent`);
    expect([b.lieu(e.envoiId), b.decisions(e.approbationId), b.requetes(e.envoiId)]).toEqual(['absent', ['approuvee'], []]);
  });

  it('F4 (R-2, D82) : un corps ou un export de l’envoi abîmé en EV1 : arrêt qui les nomme avant le marquage ; l’envoi retiré se réécrit', async () => {
    const c = b.approuver();
    await expect(publier(b.ctx({ apres: couperA('ecrit') }), c.approbationId)).rejects.toBe(COUPE);
    const f = (s: string): string => join(b.dossier, 'envois', `${c.envoiId}${s}`);
    const remede = `l’approbation reste approuvée : retirer envois/${c.envoiId}.*, et publier le réécrira depuis la préparation 41-${c.lotSha256.slice(0, 12)}`;
    const corps = readFileSync(f('.corps.gz'));
    writeFileSync(f('.corps.gz'), 'abîmé');
    await expect(reprendre(b.ctx())).rejects.toThrow(new RegExp(`^envoi ${c.envoiId} : son corps écrit est abîmé \\(il ne se décompresse pas : .*\\) : ${remede.replace(/[.*]/g, '\\$&')}$`));
    // Un gzip valide, mais pas celui que l'envoi a écrit : son SHA-256 le trahit.
    writeFileSync(f('.corps.gz'), compresser(Buffer.from('{"modele":1}', 'utf8')));
    await expect(reprendre(b.ctx())).rejects.toThrow(`envoi ${c.envoiId} : son corps écrit est abîmé (un autre SHA-256 que celui de l’envoi) : ${remede}`);
    rmSync(f('.corps.gz'));
    await expect(reprendre(b.ctx())).rejects.toThrow(`envoi ${c.envoiId} : son corps écrit est abîmé (absent) : ${remede}`);
    writeFileSync(f('.corps.gz'), corps);
    writeFileSync(f('.export.gz'), ecrireExport(L(2)).compresse);
    await expect(reprendre(b.ctx())).rejects.toThrow(`envoi ${c.envoiId} : export d’une autre empreinte que l’arrivée : ${remede}`);
    expect([b.decisions(c.approbationId), b.requetes(c.envoiId)]).toEqual([['approuvee'], []]);
    // Le remède : l'envoi retiré redevient EV0, et publier le réécrit depuis la préparation.
    for (const s of ['.json', '.corps.gz', '.export.gz']) rmSync(f(s));
    expect((await publier(b.ctx(), c.approbationId)).confirme).toBe(true);
  });

  it('F4 (R-2, D82) : un corps écrit abîmé en EV2 : arrêt qui dit le remède, rien n’est renvoyé', async () => {
    const c = b.approuver();
    await publier(b.ctx({ garde: panne }), c.approbationId);
    writeFileSync(join(b.dossier, 'envois', `${c.envoiId}.corps.gz`), 'abîmé');
    await expect(reprendre(b.ctx())).rejects.toThrow(`(il ne se décompresse pas : incorrect header check) : à réécrire depuis la préparation 41-${c.lotSha256.slice(0, 12)}, que le SHA-256 écrit dans envois/${c.envoiId}.json vérifie`);
    expect([b.decisions(c.approbationId), b.requetes(c.envoiId)]).toEqual([['approuvee', 'utilisee'], []]);
  });

  it('R-2 (D82) : le corps plein au-delà de 32 Mio (le lot au plafond, plus l’approbation) : arrêt avant toute écriture, qui dit la taille', async () => {
    const gabarit = { ...lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), changements: [{ table: TABLES[0], op: 'retirer', cle: '' }] };
    const n = ENVOI_DECOMPRESSE_MAX - Buffer.byteLength(canonique(gabarit), 'utf8');
    const auPlafond = { ...gabarit, changements: [{ table: TABLES[0], op: 'retirer', cle: 'x'.repeat(n) }] };
    expect(Buffer.byteLength(canonique(auPlafond), 'utf8')).toBe(ENVOI_DECOMPRESSE_MAX); // le constructeur l'aurait laissé passer
    const a = b.approuver({ corps: auPlafond });
    await expect(publier(b.ctx(), a.approbationId)).rejects.toThrow(`la préparation 41-${a.lotSha256.slice(0, 12)} dépasse un plafond : octets décompressés : `);
    expect([b.lieu(a.envoiId), b.decisions(a.approbationId), b.requetes(a.envoiId)]).toEqual(['absent', ['approuvee'], []]);
  });

  it('R-1 (D81) : la préparation retirée après l’application : EV2 et EV2c confirment sans elle, depuis l’export de l’envoi', async () => {
    for (const coupe of ['reponse', 'ligne'] as const) {
      await site.reinitialiser();
      b = bancEnvoi(site);
      const a = b.approuver();
      const exp = readFileSync(join(b.dossier, 'preparations', `41-${a.lotSha256.slice(0, 12)}`, 'construit', 'export.gz'));
      if (coupe === 'reponse') await publier(b.ctx({ garde: reponsePerdue }), a.approbationId);
      else await expect(publier(b.ctx({ apres: couperA('ligne') }), a.approbationId)).rejects.toBe(COUPE);
      rmSync(join(b.dossier, 'preparations'), { recursive: true });
      expect((await reprendre(b.ctx()))?.fin, coupe).toEqual({ confirme: true, texte: 'publication n° 42 confirmée' });
      expect([b.resultats(), b.lieu(a.envoiId), readFileSync(join(b.dossier, 'exports', '42.export.gz')).equals(exp)], coupe).toEqual([['42 applique'], 'faits', true]);
    }
  });
});
