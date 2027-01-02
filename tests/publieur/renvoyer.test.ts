/**
 * `renvoyer --remise` contre le site de test (plan PR-07v § 4.5, § 7.6 et § 20.0 ; PR07v-D19, D52,
 * D137, D141, D144) : RENV-1 (l'empreinte tapée, jugée avant toute écriture ; les blocages ; un envoi
 * non terminé ; C changé par la reprise), et V2b-R : sous le témoin d'un envoi abandonné, la remise que
 * l'alerte de V2b conseille passe (BR4). C, son export et les observations sont écrits ici à la main
 * (F6). Sauté sans base de test.
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8, R-2, PR07v-D148) : une remise de `renvoyer --remise` coupée est
 * marquée manuelle ; la vérification la juge par la règle de sa commande (l'observation tenue pour récente,
 * `BLOQUE-REMISE-INCERTAINE` ignoré), et un second `renvoyer --remise` la reprend lui-même : jamais
 * d'`envois/` retiré à la main.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { blocagePresent } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import { envoyerRemise, renvoyerRemise } from '../../src/publieur/remise.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { iso, L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { bancEnvoi, refus } from './aidesEnvoi.ts';
import type { BancEnvoi, Garde } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const panne = (): never => { throw new TypeError('fetch failed'); };

describe.runIf(BASE)('renvoyer --remise contre le site de test', () => {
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
  let debut = 0;
  beforeEach(async () => {
    await site.reinitialiser();
    b = bancEnvoi(site);
    debut = site.journal.length;
    ajouterPublication(b.dossier, {
      numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: C41, envoiId: nouvelId('E'),
      approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant()),
    });
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(L(0)).compresse);
  });

  const C41 = point(41, L(0));
  const HUIT = C41.empreinte.slice(0, 8);
  const ctx = (garde?: Garde) => b.ctx({ garde });
  const requetes = (): string[] => site.journal.slice(debut).filter((m) => /^\[publication\] (lot|complet) /.test(m)).map((m) => m.split(',')[0].split(' ').slice(1, 3).join(' '));
  const envois = (): string[] => (existsSync(join(b.dossier, 'envois')) ? readdirSync(join(b.dossier, 'envois')).filter((n) => n !== 'faits') : []);
  const remises = () => lirePublications(b.dossier).filter((l) => l.motif === 'remise').map((l) => `${l.numero} ${l.resultat}`);

  it('RENV-1 : une empreinte fausse : code 2, avant la reprise (l’envoi en EV2 n’est pas renvoyé), rien d’écrit ; juste, sous BLOQUE-REMISE-INCERTAINE, la base vidée : la remise et son alerte', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined) }), a.approbationId);
    debut = site.journal.length;
    expect(await renvoyerRemise(ctx(), '0badf00d')).toEqual({ fait: false, code: 2, texte: `--empreinte 0badf00d n’est pas le début de l’empreinte de la publication confirmée n° 41 (${HUIT}) : rien n’est fait` });
    expect([requetes(), b.lieu(a.envoiId)]).toEqual([[], 'envois']);
    await site.reinitialiser();
    b = bancEnvoi(site);
    debut = site.journal.length;
    ajouterPublication(b.dossier, { numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: C41, envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant()) });
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(L(0)).compresse);
    writeFileSync(join(b.dossier, 'BLOQUE-REMISE-INCERTAINE'), '');
    await site.restaurer([], 0);
    const r = await renvoyerRemise(ctx(), HUIT);
    expect(r).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect([requetes(), remises(), blocagePresent(b.dossier)]).toEqual([['complet ok'], ['42 applique'], ['BLOQUE-REMISE-INCERTAINE']]);
    expect(b.ports.vues).toEqual([`remise : la publication n° 41 (${HUIT}) remise sous le n° 42, envoyée par venus-2026-11`]);
  });

  it('RENV-1 : sous BLOQUE-APRES-RESTAURATION (ou tout autre blocage), refus qui le nomme ; un envoi non terminé, refus qui le nomme ; le site à C, rien à remettre (V2) : refus qui dit la ligne', async () => {
    await site.restaurer([], 0);
    writeFileSync(join(b.dossier, 'BLOQUE-APRES-RESTAURATION'), '');
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: false, texte: 'renvoyer --remise refuse sous BLOQUE-APRES-RESTAURATION (seul BLOQUE-REMISE-INCERTAINE est ignoré) : rien n’est envoyé' });
    await site.reinitialiser();
    b = bancEnvoi(site);
    ajouterPublication(b.dossier, { numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: C41, envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant()) });
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined) }), a.approbationId);
    const r = await renvoyerRemise(ctx((action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    expect(r).toEqual({ fait: false, texte: `l’envoi ${a.envoiId} n’est pas terminé (envoi ${a.envoiId} : rythme, repris à la commande suivante) : renvoyer --remise attend qu’il soit confirmé ou abandonné (D9, D52)` });
    await site.reinitialiser();
    b = bancEnvoi(site);
    ajouterPublication(b.dossier, { numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: C41, envoiId: nouvelId('E'), approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant()) });
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: false, texte: 'le site n’est pas à remettre (V2) : rien n’est envoyé' });
    expect(envois()).toEqual([]);
  });

  it('RENV-1 (R1, F10) : la reprise confirme un lot appliqué : C a changé (n° 42) ; l’empreinte tapée était celle de l’ancienne : refus, rien n’est envoyé', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: async (action, suivant) => (action === 'lot' ? (await suivant(), panne()) : action === 'etat' ? panne() : undefined) }), a.approbationId);
    debut = site.journal.length;
    const r = await renvoyerRemise(ctx(), HUIT);
    expect(r).toEqual({ fait: false, texte: `la publication confirmée a changé pendant la reprise (n° 42, ${point(42, L(1)).empreinte.slice(0, 8)}) : relancer avec son empreinte ; rien n’est envoyé` });
    expect([requetes(), b.lieu(a.envoiId)]).toEqual([[], 'faits']);
  });

  it('V2b-R (D137, T3-4) : sous le témoin d’un envoi abandonné de venus, la base à C : la remise que l’alerte conseille passe au n° 43 (BR4) ; la vérification suivante voit V2', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? panne() : undefined) }), a.approbationId);
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: a.envoiId }, { env: { RECO_DONNEES_DIR: site.dossier } });
    expect((await verifier({ ...ctx((action) => (action === 'lot' ? refus(409, { erreur: 'approbation-expiree' }) : undefined)), url: site.url, ecrire: () => undefined })).texte).toBe('vérification : V2b');
    expect(b.ports.vues[0]).toContain(`renvoyer --remise --empreinte ${HUIT} --source ${SRC}`);
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: true, texte: 'publication n° 43 confirmée' });
    expect(remises()).toEqual(['43 applique']);
    expect((await verifier({ ...ctx(), url: site.url })).texte).toBe('vérification : V2');
  });

  it('V2b-R coupée (D139, D140) : la remise de V2b reçoit 429, puis son témoin (n° 43) s’écrit sur le site sans COMMIT : la vérification ne le compte pas inconnu (pas de V4), la renvoie (BR2), et la confirme', async () => {
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? panne() : undefined) }), a.approbationId);
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: a.envoiId }, { env: { RECO_DONNEES_DIR: site.dossier } });
    await verifier({ ...ctx((action) => (action === 'lot' ? refus(409, { erreur: 'approbation-expiree' }) : undefined)), url: site.url });
    await renvoyerRemise(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    const id = envois()[0].split('.')[0];
    await ecrireTemoin(SRC, { ...point(43, L(0)), envoiId: id }, { env: { RECO_DONNEES_DIR: site.dossier } });
    expect((await verifier({ ...ctx(), url: site.url })).texte).toBe('vérification : V2');
    expect([remises(), blocagePresent(b.dossier), envois()]).toEqual([['43 applique'], [], []]);
  });

  it('RENV-1 (D139, PR07v-D148) : une remise de renvoyer --remise coupée (429) : un second renvoyer --remise, etat sans réponse utile, la laisse en attente et refuse en la nommant ; puis il la reprend lui-même, la renvoie et la confirme ; etat sans réponse utile, sans envoi : refus', async () => {
    await site.restaurer([], 0);
    const a = await renvoyerRemise(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    const id = envois()[0].split('.')[0];
    expect([a.fait, JSON.parse(readFileSync(join(b.dossier, 'envois', `${id}.json`), 'utf8')).manuelle]).toEqual([false, true]);
    // Une commande lancée pour autre chose (publier) ne juge pas la remise : elle reste, rien n'est envoyé.
    const ap = b.approuver();
    expect((await publier(ctx(), ap.approbationId)).texte).toBe(`l’envoi ${id} n’est pas terminé : publier attend qu’il soit confirmé ou abandonné (D9)`);
    expect([requetes(), envois()]).toEqual([[], [`${id}.corps.gz`, `${id}.export.gz`, `${id}.json`]]);
    const sans = (action: string) => (action === 'etat' ? refus(503, { erreur: 'base' }) : undefined);
    expect(await renvoyerRemise(ctx(sans), HUIT)).toEqual({ fait: false, texte: `l’envoi ${id} n’est pas terminé (envoi ${id} (EV-R) : en attente) : renvoyer --remise attend qu’il soit confirmé ou abandonné (D9, D52)` });
    expect([remises(), envois()]).toEqual([[], [`${id}.corps.gz`, `${id}.export.gz`, `${id}.json`]]);
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect([requetes(), remises(), envois()]).toEqual([['complet ok'], ['42 applique'], []]);
    expect(await renvoyerRemise(ctx(sans), HUIT)).toEqual({ fait: false, texte: 'etat sans réponse utile (reessayer base) : rien n’est envoyé' });
  });

  it('R-2 (PR07v-D148) : le jour J, la base vide, aucune observation : renvoyer --remise reçoit 429 ; la vérification suivante la juge par la règle de sa commande : renvoyée et confirmée, sans abandonnee ni échec compté', async () => {
    await site.restaurer([], 0);
    await renvoyerRemise(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    expect((await verifier({ ...ctx(), url: site.url })).texte).toBe('vérification : V2');
    expect([remises(), envois(), b.ports.comptes.has('echecs-remise'), blocagePresent(b.dossier)]).toEqual([['42 applique'], [], false, []]);
  });

  it('R-2 (PR07v-D148) : sous BLOQUE-REMISE-INCERTAINE (le chemin que conseille V5b), renvoyer --remise reçoit 429 ; la vérification suivante la renvoie et la confirme, le blocage ignoré comme par sa commande', async () => {
    writeFileSync(join(b.dossier, 'BLOQUE-REMISE-INCERTAINE'), '');
    await site.restaurer([], 0);
    await renvoyerRemise(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    expect((await verifier({ ...ctx(), url: site.url })).texte).toBe('vérification : V2');
    expect([remises(), envois(), b.ports.comptes.has('echecs-remise'), blocagePresent(b.dossier)]).toEqual([['42 applique'], [], false, ['BLOQUE-REMISE-INCERTAINE']]);
  });

  it('R-2 (PR07v-D148) : une remise de renvoyer --remise appliquée dont la réponse s’est perdue : le renvoyer --remise suivant la confirme par etat et rend cette confirmation, pas « la publication confirmée a changé »', async () => {
    await site.restaurer([], 0);
    let lectures = 0;
    await renvoyerRemise(ctx(async (action, suivant) => (action === 'complet' ? (await suivant(), panne()) : action === 'etat' && (lectures += 1) > 1 ? panne() : undefined)), HUIT);
    expect([requetes(), remises()]).toEqual([['complet ok'], []]);
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect([requetes(), remises(), envois()]).toEqual([['complet ok'], ['42 applique'], []]);
  });

  it('T2-4 (PR07v-D148) : une remise de renvoyer --remise coupée (429), puis etat lu la base en erreur : le juge attend, et le refus de la commande dit pourquoi (V0), pas un refus générique', async () => {
    await site.restaurer([], 0);
    await renvoyerRemise(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)), HUIT);
    const id = envois()[0].split('.')[0];
    const baseEnErreur: Garde = async (action, suivant) => {
      if (action !== 'etat') return undefined;
      const e = await (await suivant()).json();
      return new Response(JSON.stringify({ ...e, base: { statut: 'erreur', motif: 'injoignable' }, colonnesEnDesaccord: null }), { status: 200 });
    };
    expect(await renvoyerRemise(ctx(baseEnErreur), HUIT)).toEqual({ fait: false, texte: `l’envoi ${id} n’est pas terminé (envoi ${id} (EV-R) : une remise en attente : le site ne se juge pas (V0) : on ne sait pas si elle est passée ; elle attend la vérification suivante (etat : avant)) : renvoyer --remise attend qu’il soit confirmé ou abandonné (D9, D52)` });
    expect([remises(), envois()]).toEqual([[], [`${id}.corps.gz`, `${id}.export.gz`, `${id}.json`]]);
  });

  it('T2-3 (sortie (2) du § 20.8.2, PR07v-D159) : une remise automatique coupée (429), puis BLOQUE-REMISE-INCERTAINE posé : renvoyer --remise, la commande que conseille V5b, la reprend comme la sienne : renvoyée, confirmée, sans marquer son fichier', async () => {
    await site.restaurer([], 0);
    const c = ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined));
    const lu = await c.client.etat();
    await envoyerRemise(c, C41, new Map([[41, C41.empreinte]]), (lu as Extract<typeof lu, { conduite: 'confirmer' }>).valeur);
    const id = envois()[0].split('.')[0];
    expect(JSON.parse(readFileSync(join(b.dossier, 'envois', `${id}.json`), 'utf8')).manuelle).toBeUndefined();
    writeFileSync(join(b.dossier, 'BLOQUE-REMISE-INCERTAINE'), '');
    debut = site.journal.length;
    expect(await renvoyerRemise(ctx(), HUIT)).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect([requetes(), remises(), envois(), blocagePresent(b.dossier)]).toEqual([['complet ok'], ['42 applique'], [], ['BLOQUE-REMISE-INCERTAINE']]);
    // T3-4 : « sans marquer son fichier » se constate après la commande, sur le fichier rangé.
    expect(JSON.parse(readFileSync(join(b.dossier, 'envois', 'faits', `${id}.json`), 'utf8')).manuelle).toBeUndefined();
  });

  it('R-9 (PR07v-D153) : un second échec de suite dont l’alerte BLOQUE-ECHECS-REMISE ne s’écrit pas : le blocage est posé, et renvoyer --remise le dit dans ce qu’il rend', async () => {
    await site.restaurer([], 0);
    b.ports.comptes.set('echecs-remise', 1);
    const sansAlerte = { signaler: (cause: string, texte: string) => cause !== 'echecs-remise' && b.ports.alertes.signaler(cause, texte) };
    const r = await renvoyerRemise({ ...ctx((action) => (action === 'complet' ? refus(409, { erreur: 'base-en-retard' }) : undefined)), ports: { ...b.ports, alertes: sansAlerte } }, HUIT);
    expect([r.fait, blocagePresent(b.dossier), b.ports.comptes.get('echecs-remise')]).toEqual([false, ['BLOQUE-ECHECS-REMISE'], 2]);
    expect(r.texte).toMatch(/abandonnée \(abandonner base-en-retard\) ; l’alerte de BLOQUE-ECHECS-REMISE ne s’est pas écrite \(voir le journal d’erreurs\)$/);
  });
});
