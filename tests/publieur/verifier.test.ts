/**
 * La commande `verifier` contre le site de test (plan PR-07v § 4.4, § 7.5 et § 19.0 ; PR07v-D16, D17,
 * D35, D42, D52, D67, D122 à D128) : les cas « Remise » de `05` § 4 que 07v-4a porte (REMISE-1, -2,
 * -4, -6), VERIF-1, -2, -4 à -7, l'observation par `etat` lu, la reprise qui lève (E2-3), et les
 * contrôles de la table F17 du § 19.0 (F17-V1 à F17-V4). Les incidents se jouent sur la base et les
 * fichiers du site ; une garde devant `fetch` simule les réponses que le site ne sait pas donner sur
 * commande (D79). C, la dernière confirmée de venus, et les observations sont écrites ici à la main
 * (F6). Les horloges sont celles du site (F15). Sauté sans base de test.
 *
 * Revue 1 de 07v-4a (19/11, plan § 19.8) : les sorties de la reprise que la table ne voyait pas (R-1 :
 * l'envoi appliqué mais pas confirmé, V1b et V1c ; R-2 : le témoin d'un envoi abandonné, V2b), F17-V3
 * refait (R-3, la ligne coupée jugée avant la reprise, D134), l'alerte d'un arrêt (R-4) et le texte de
 * V5d après une reprise arrêtée (R-5).
 *
 * Revue 2 de 07v-4a (19/11, plan § 19.9) : le texte de V2b et `preparer` dans cet état (T2-1, D137) ;
 * l'ordre « observation, puis blocage, puis compteurs » prouvé par un `observer` qui lève (T2-2).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { lever, portCompteurs } from '../../src/publieur/blocages.ts';
import { blocagePresent, ErreurDossier } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { preparer } from '../../src/publieur/preparer.ts';
import type { ContextePreparer } from '../../src/publieur/preparer.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { renvoyerRemise } from '../../src/publieur/remise.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { ecrireCopie, ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
import { iso, L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { bancEnvoi, jouerLaCommande, refus } from './aidesEnvoi.ts';
import type { BancEnvoi, Garde } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const MIN = 60_000;
const panne = (): never => { throw new TypeError('fetch failed'); };

describe.runIf(BASE)('La vérification contre le site de test', () => {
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
  });

  const o = () => ({ env: { RECO_DONNEES_DIR: site.dossier } });
  const ctx = (garde?: Garde) => ({ ...b.ctx({ garde }), url: site.url, ecrire: () => undefined });
  const maintenant = () => site.horloge.maintenant();
  /** C au n° `n` : une ligne confirmée au registre de venus, écrite à la main. */
  function confirmee(n: number, l = L(0)): void {
    ajouterPublication(b.dossier, {
      numero: n, type: 'complet', motif: 'premiere', base: point(0, []), apres: point(n, l), envoiId: nouvelId('E'),
      approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(maintenant() - 60 * MIN),
    });
    // 07v-4b : l'export de C, que la remise envoie.
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', `${n}.export.gz`), ecrireExport(l).compresse);
  }
  /** Une observation `conforme` de ce site, il y a `age` ms, écrite à la main. */
  function observee(age: number, url = site.url): void {
    mkdirSync(b.dossier, { recursive: true });
    const p = point(41, L(0));
    const ligne = { classe: 'conforme', empreinteEnregistree: p.empreinte, empreinteRecalculee: p.empreinte, le: iso(maintenant() - age), numero: 41, origine: url };
    writeFileSync(join(b.dossier, 'observations.jsonl'), `${canonique(ligne)}\n`, { flag: 'a' });
  }
  const observations = (): string[] => (existsSync(join(b.dossier, 'observations.jsonl')) ? readFileSync(join(b.dossier, 'observations.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).classe) : []);
  const causes = (): string[] => b.ports.vues.map((v) => v.split(' : ')[0]);
  const envoisAuSite = (): string[] => site.journal.slice(debut).filter((m) => /^\[publication\] (lot|complet) /.test(m));
  /** Un lot de 41 à 42 que le site applique, mais dont venus ne voit ni la réponse ni l'etat qui suit : il reste en EV2, la base à son arrivée. */
  async function appliqueSansConfirmation() {
    const a = b.approuver();
    await publier(b.ctx({ garde: async (action, suivant) => (action === 'lot' ? (await suivant(), panne()) : action === 'etat' ? panne() : undefined) }), a.approbationId);
    const e = (await site.etatParLaRoute()).corps;
    expect([b.lieu(a.envoiId), b.resultats(), e.base.statut === 'lue' && e.base.numero]).toEqual(['envois', ['41 applique'], 42]);
    b.ports.vues.length = 0;
    return a;
  }
  /** Un lot de 41 à 42 approuvé, envoyé, que le site refuse en 429 : il reste en EV2. */
  async function enEV2() {
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined) }), a.approbationId);
    expect(b.lieu(a.envoiId)).toBe('envois');
    return a;
  }

  it('l’observation : une ligne par etat lu, de la classe de la ligne de décision (V2 conforme) ; aucune sans réponse d’etat ; aucun blocage, aucune alerte', async () => {
    confirmee(41);
    expect(await verifier(ctx())).toEqual({ fait: true, texte: 'vérification : V2' });
    expect(await verifier(ctx(panne))).toEqual({ fait: true, texte: 'vérification : V0' });
    expect([observations(), blocagePresent(b.dossier), b.ports.vues]).toEqual([['conforme'], [], []]);
    expect(JSON.parse(readFileSync(join(b.dossier, 'observations.jsonl'), 'utf8')).origine).toBe(new URL(site.url).origin);
  });

  it('VERIF-1 (D67) : injoignable, l’alerte au troisième échec de suite, pas avant ; une vérification dont deux requêtes voient la panne ne compte qu’une fois ; remis à 0 après un succès', async () => {
    confirmee(41);
    await enEV2();
    for (let i = 1; i <= 3; i += 1) {
      await verifier(ctx(panne));
      expect([b.ports.comptes.get('injoignable'), causes()], String(i)).toEqual([i, i < 3 ? [] : ['injoignable']]);
    }
    expect(b.ports.vues[0]).toMatch(/^injoignable : vérification : le site est injoignable/);
    await verifier(ctx((action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined)));
    expect([b.ports.comptes.has('injoignable'), b.ports.comptes.get('rythme')]).toEqual([false, 1]);
    await verifier(ctx());
    expect([...b.ports.comptes.keys()]).toEqual([]);
  });

  it('VERIF-2 : le site en avance d’une publication du poste (V3) : RECUPERATION-EN-ATTENTE posé, alerte ; puis publier et preparer refusent', async () => {
    confirmee(41);
    await site.restaurer(L(1), 42);
    expect(await verifier(ctx())).toEqual({ fait: true, texte: expect.stringMatching(/^vérification : V3 ; recuperer : rien à récupérer après le n° 41 /) });
    // 07v-4b (§ 4.4.4) : la base restaurée à la main au n° 42, la copie du site reste au n° 41 : « copie en retard », une fois.
    expect([blocagePresent(b.dossier), observations(), causes()]).toEqual([['RECUPERATION-EN-ATTENTE'], ['avance'], ['recuperation', 'copie']]);
    expect(b.ports.vues[0]).toMatch(/site est au n° 42, au-delà de la publication confirmée n° 41 : RECUPERATION-EN-ATTENTE posé/);
    // R-5 (PR07v-D203) : le texte dit ce que fait recuperer, et que lever à la main tient les imports pour contrôlés sans les contrôler.
    expect(b.ports.vues[0]).toMatch(/RECUPERATION-EN-ATTENTE posé ; lancer recuperer, qui le lève quand le contrôle final passe ; le lever à la main tient les imports pour contrôlés sans les contrôler \(D53\)$/);
    const a = b.approuver();
    expect((await publier(b.ctx(), a.approbationId)).texte).toMatch(/rien n’est écrit sous RECUPERATION-EN-ATTENTE/);
    const p = { ...b.ctx(), contenu: '/c', sortieChaine: '/s', env: {}, ecrire: () => undefined, communes: [] } as ContextePreparer;
    expect(JSON.parse((await preparer(p, 'lot')).texte).refus).toMatch(/^sous RECUPERATION-EN-ATTENTE/);
  });

  it('VERIF-4 : etat d’un autre modèle : compteur modele, l’alerte au troisième ; une lecture refusée 400 source : l’alerte configuration dès la première, aucune action, aucune observation', async () => {
    confirmee(41);
    const autreModele: Garde = async (action, suivant) => {
      if (action !== 'etat') return undefined;
      const r = await suivant();
      return new Response(JSON.stringify({ ...(await r.json()), modele: 3 }), { status: 200 });
    };
    for (let i = 1; i <= 3; i += 1) expect((await verifier(ctx(autreModele))).texte).toBe('vérification : V0b');
    expect([b.ports.comptes.get('modele'), causes(), observations()]).toEqual([3, ['modele'], ['anomalie', 'anomalie', 'anomalie']]);
    b.ports.vues.length = 0;
    expect((await verifier(ctx((action) => (action === 'etat' ? refus(400, { erreur: 'source' }) : undefined)))).texte).toBe('vérification : V0');
    expect([causes(), observations().length, blocagePresent(b.dossier), b.ports.comptes.has('modele')]).toEqual([['configuration'], 3, [], false]);
  });

  it('REMISE-1 : une base perdue après une publication du poste encore connue hors de la base (la copie à 42, venus à 41) : aucune remise, BLOQUE-PUBLICATION-INCONNUE, alerte', async () => {
    confirmee(41);
    observee(5 * MIN);
    await ecrireCopie(SRC, 42, L(1), iso(maintenant()), o());
    await site.restaurer([], 0);
    expect((await verifier(ctx())).texte).toBe('vérification : V4');
    expect([blocagePresent(b.dossier), causes(), envoisAuSite()]).toEqual([['BLOQUE-PUBLICATION-INCONNUE'], ['publication-inconnue'], []]);
    expect(b.ports.vues[0]).toMatch(/une publication au-delà du n° 41 \(n° 42\) : aucune remise ; BLOQUE-PUBLICATION-INCONNUE posé ; republier depuis le poste, qui a gardé l’export$/);
  });

  it('REMISE-2 : venus éteinte à 41 (observation à 2 h), le site perd base, copie et témoin : aucune remise, BLOQUE-REMISE-INCERTAINE ; puis la 42 revient : V3', async () => {
    confirmee(41);
    observee(120 * MIN);
    await site.restaurer([], 0);
    site.effacerCopie();
    site.effacerTemoin();
    await site.redemarrer();
    expect((await verifier(ctx())).texte).toBe('vérification : V5b');
    expect([blocagePresent(b.dossier), causes(), envoisAuSite()]).toEqual([['BLOQUE-REMISE-INCERTAINE'], ['remise-incertaine'], []]);
    expect(b.ports.vues[0]).toMatch(/\(base vide\), sans observation récente : aucune remise ; BLOQUE-REMISE-INCERTAINE posé ; comparer les exports de venus et du poste/);
    // R-7 (PR07v-D151) : la commande de la remise depuis venus, ses huit vrais caractères et sa source ; T2-2 (PR07v-D157) :
    // celle du poste nomme de nouveau sa commande, livrée par PR-07c (tranche 11, legs de D157).
    expect(b.ports.vues[0]).toMatch(new RegExp(`puis remettre la bonne publication : celle de venus par renvoyer --remise --empreinte ${point(41, L(0)).empreinte.slice(0, 8)} --source ${SRC}, celle du poste par reco-poste revenir <numéro> --export <son export>, sur le poste \\(03 § 7\\.2\\)$`));
    await site.restaurer(L(1), 42);
    expect((await verifier(ctx())).texte).toMatch(/^vérification : V3 ; recuperer : rien à récupérer après le n° 41 /);
    expect(blocagePresent(b.dossier)).toEqual(['BLOQUE-REMISE-INCERTAINE', 'RECUPERATION-EN-ATTENTE']);
  });

  it('T2-5 (PR07v-D158) : sans publication confirmée, le témoin d’un premier envoi abandonné de venus (n° 1) au-dessus de la base vide : V2b sans arrêt ; l’alerte ne donne aucune commande, et dit que rien n’est à remettre, ce que renvoyer --remise confirme', async () => {
    const x = nouvelId('E');
    ajouterPublication(b.dossier, { numero: 1, type: 'complet', motif: 'premiere', base: point(0, []), apres: point(1, L(1)), envoiId: x, approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'approbation-expiree', dureeMs: 0, le: iso(maintenant()) });
    // Le site neuf : sa base vide, ni copie ni instantané au-delà (comme REMISE-2) ; puis le témoin du premier envoi abandonné.
    await site.restaurer([], 0);
    site.effacerCopie();
    site.effacerTemoin();
    await site.redemarrer();
    await ecrireTemoin(SRC, { ...point(1, L(1)), envoiId: x }, o());
    expect(await verifier(ctx())).toEqual({ fait: true, texte: 'vérification : V2b' });
    expect(b.ports.vues.filter((v) => v.startsWith('temoin'))).toEqual([`temoin : vérification (V2b) : le témoin du site porte l’envoi abandonné ${x} de venus (n° 1), au-dessus de sa base, et venus n’a aucune publication confirmée : rien n’est posé ; tant qu’il y reste, le site refuse tout lot (409 base-en-retard) ; aucune remise ne le remplace (renvoyer --remise n’a rien à remettre), et aucune commande de venus : voir 04 § 5 ; d’ici là, un redémarrage du site servirait la page de maintenance (04 § 5)`]);
    // F17 : ce que l'alerte promet de renvoyer --remise, joué.
    expect(await renvoyerRemise(b.ctx(), '00000000')).toEqual({ fait: false, texte: 'aucune publication confirmée : rien à remettre' });
  });

  it('REMISE-4 : BLOQUE-APRES-RESTAURATION présent, la base à remettre, une observation récente : aucune remise (V5c), l’alerte rappelle le blocage', async () => {
    confirmee(41);
    observee(5 * MIN);
    mkdirSync(b.dossier, { recursive: true });
    writeFileSync(join(b.dossier, 'BLOQUE-APRES-RESTAURATION'), '');
    await site.restaurer([], 0);
    expect((await verifier(ctx())).texte).toBe('vérification : V5c');
    expect([causes(), envoisAuSite()]).toEqual([['blocage'], []]);
    expect(b.ports.vues[0]).toMatch(/mais BLOQUE-APRES-RESTAURATION : aucune remise ; une fois les blocages levés \(lever, après vérification\), la vérification remet d’elle-même tant que l’observation conforme a moins de 30 minutes, sinon renvoyer --remise --empreinte [0-9a-f]{8} --source un$/);
    // F17 (PR07v-D151) : le remède suivi tel quel : le blocage levé, la commande jouée, la remise acceptée.
    expect(lever(b.dossier, 'BLOQUE-APRES-RESTAURATION', b.ports.alertes, b.ports.compteurs).fait).toBe(true);
    expect(await jouerLaCommande(b.ports.vues[0], b.ctx())).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
  });

  it('VERIF-6 (07v-4b) : V5 : une remise, une seule requête d’envoi (un complet), aucun blocage ; sans observation récente (V5b), aucune requête', async () => {
    confirmee(41);
    observee(10 * MIN);
    await site.restaurer([], 0);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([causes(), envoisAuSite().map((m) => m.split(' ')[1]), blocagePresent(b.dossier), observations()]).toEqual([['remise'], ['complet'], [], ['conforme', 'anomalie']]);
    await site.restaurer([], 0);
    await site.horloge.avancer(31 * MIN);
    debut = site.journal.length;
    expect((await verifier(ctx())).texte).toBe('vérification : V5b');
    expect(envoisAuSite()).toEqual([]);
  });

  it('VERIF-7 (D52) : la base vidée, une observation récente, un EV2 qui reçoit 429 à son renvoi : aucune remise, aucun arrêt « deux envois », l’alerte « remise différée »', async () => {
    confirmee(41);
    const a = await enEV2();
    observee(5 * MIN);
    await site.restaurer([], 0);
    const r = await verifier(ctx((action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined)));
    expect(r).toEqual({ fait: true, texte: 'vérification : V5d' });
    expect([causes(), b.lieu(a.envoiId), blocagePresent(b.dossier)]).toEqual([['remise'], 'envois', []]);
    expect(b.ports.vues[0]).toMatch(new RegExp(`remise différée : l’envoi ${a.envoiId} attend la réponse du site`));
  });

  it('VERIF-5 (V1-28, D128) : un EV2 qui reçoit 409 base-en-retard pendant que la base est perdue (le témoin du site au-dessus de sa base) : l’alerte d’abandon renvoie à la ligne de décision (la remise, V5), pas à une nouvelle approbation', async () => {
    confirmee(41);
    const a = await enEV2();
    observee(5 * MIN);
    await site.restaurer([], 0);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([b.lieu(a.envoiId), causes()]).toEqual(['faits', ['remise', 'abandon']]);
    expect(b.ports.vues[1]).toMatch(new RegExp(`^abandon : approbation ${a.approbationId} abandonnée \\(abandonner base-en-retard\\) : la vérification voit la base à remettre \\(V5\\) : d’abord la publication confirmée remise \\(voir l’alerte remise de la vérification\\), puis une nouvelle approbation pour ces changements$`));
  });

  it('REMISE-6 : le témoin du site à nC + 1 portant l’envoi coupé de venus, la base à C : le même envoi renvoyé (BR2), aucune remise, aucun blocage ; sous un blocage, rien n’est renvoyé (V1)', async () => {
    confirmee(41);
    const coupe = async () => {
      const a = b.approuver();
      await publier(b.ctx({ garde: (action) => (action === 'lot' ? panne() : undefined) }), a.approbationId);
      await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: a.envoiId }, o());
      return a;
    };
    const a = await coupe();
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([b.requetes(a.envoiId), b.resultats(), blocagePresent(b.dossier), causes()]).toEqual([['ok applique'], ['41 applique', '42 applique'], [], ['publication']]);
    // Sous un blocage, puis sans blocage mais le renvoi en 429 : V1, rien de plus, jamais BLOQUE-PUBLICATION-INCONNUE.
    await site.reinitialiser();
    b = bancEnvoi(site);
    confirmee(41);
    const a2 = await coupe();
    writeFileSync(join(b.dossier, 'BLOQUE-APRES-RESTAURATION'), '');
    expect((await verifier(ctx())).texte).toBe('vérification : V1');
    expect([b.requetes(a2.envoiId), causes()]).toEqual([[], ['blocage']]);
    expect(b.ports.vues[0]).toMatch(new RegExp(`l’envoi ${a2.envoiId} attend sous BLOQUE-APRES-RESTAURATION : rien n’est renvoyé$`));
    b.ports.vues.length = 0;
    rmSync(join(b.dossier, 'BLOQUE-APRES-RESTAURATION'));
    expect((await verifier(ctx((action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined)))).texte).toBe('vérification : V1');
    expect([blocagePresent(b.dossier), causes(), b.ports.comptes.get('rythme')]).toEqual([[], [], 1]);
  });

  it('E2-3 (D125) : une reprise qui lève (le corps écrit abîmé) ne fait pas tomber la vérification : alerte envoi, la table jouée, l’envoi non terminé ; code 1 ; redite, l’alerte envoi ne repart pas au salon, D162', async () => {
    confirmee(41);
    const a = await enEV2();
    writeFileSync(join(b.dossier, 'envois', `${a.envoiId}.corps.gz`), 'abîmé');
    const r = await verifier(ctx());
    expect(r.fait).toBe(false);
    expect(r.texte).toMatch(new RegExp(`^vérification : V2 ; la reprise s’arrête : envoi ${a.envoiId} : son corps écrit est abîmé`));
    expect([causes(), observations()]).toEqual([['envoi'], ['conforme']]);
    expect(b.ports.vues[0]).toMatch(new RegExp(`^envoi : vérification ; la reprise s’arrête : envoi ${a.envoiId} : son corps écrit est abîmé`));
    observee(MIN);
    await site.restaurer([], 0);
    b.ports.vues.length = 0;
    b.ports.salon.length = 0;
    expect((await verifier(ctx())).texte).toMatch(/^vérification : V5d ; la reprise s’arrête/);
    expect([causes(), envoisAuSite(), b.ports.salon.map((v) => v.split(' : ')[0])]).toEqual([['envoi', 'remise'], [], ['remise']]);
    // R-5 (F8) : la reprise arrêtée, rien n'attend le site : l'alerte dit le remède, pas une reprise qui n'aura pas lieu.
    expect(b.ports.vues[1]).toBe(`remise : vérification (V5d) : remise différée : l’envoi ${a.envoiId} ne se reprend pas (voir l’alerte envoi) : le témoin du site ne porte pas l’envoi ${a.envoiId} : le réparer ou le retirer ; aucune remise tant qu’il reste dans envois/`);
  });

  it('E2-3 (D125, F4) : une reprise qui lève un arrêt du dossier (le fichier de l’envoi hors schéma) est rendue comme EnvoiImpossible ; toute autre exception remonte', async () => {
    confirmee(41);
    const a = await enEV2();
    const f = join(b.dossier, 'envois', `${a.envoiId}.json`);
    const texte = readFileSync(f, 'utf8');
    writeFileSync(f, '{"v":2}\n');
    const r = await verifier(ctx());
    expect([r.fait, r.texte]).toEqual([false, `vérification : V2 ; la reprise s’arrête : ${a.envoiId}.json : illisible ou hors de son schéma`]);
    writeFileSync(f, texte);
    rmSync(join(b.dossier, 'envois', `${a.envoiId}.corps.gz`));
    mkdirSync(join(b.dossier, 'envois', `${a.envoiId}.corps.gz`));
    await expect(verifier(ctx())).rejects.toThrow(/EISDIR/);
  });

  it('les signes S5 que dit l’alerte : la base en retard à un numéro connu, altérée à nC ; puis V6, un numéro inconnu de venus : l’alerte « historique inexplicable »', async () => {
    confirmee(40);
    confirmee(41);
    observee(5 * MIN);
    // 07v-4b : la remise reçoit 429 et attend ; l'envoi retiré à la main avant le cas suivant.
    const attend: Garde = (action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined);
    await site.restaurer(L(0), 40);
    expect((await verifier(ctx(attend))).texte).toBe('vérification : V5');
    rmSync(join(b.dossier, 'envois'), { recursive: true, force: true });
    await site.restaurer(L(1), 41);
    expect((await verifier(ctx(attend))).texte).toBe('vérification : V5');
    rmSync(join(b.dossier, 'envois'), { recursive: true, force: true });
    await site.restaurer(L(0), 39);
    expect((await verifier(ctx())).texte).toBe('vérification : V6');
    expect(b.ports.vues.map((v) => v.split(' : remise de la publication')[0])).toEqual([
      'remise : vérification (V5) : la base du site est à remettre (base en retard au n° 40)', 'remise : vérification (V5) : la base du site est à remettre (base altérée au n° 41)',
      'historique : vérification (V6) : historique inexplicable : le site est au n° 39, la publication confirmée au n° 41 : aucune action',
    ]);
  });

  it('sans C (D122) : un registre vide devant un site publié est V3 : le site est en avance, RECUPERATION-EN-ATTENTE', async () => {
    expect((await verifier(ctx())).texte).toMatch(/^vérification : V3 ; recuperer : rien à récupérer après le n° 0 /);
    expect(b.ports.vues).toEqual([expect.stringMatching(/le site est au n° 41, au-delà de la publication confirmée n° 0 : RECUPERATION-EN-ATTENTE posé/)]);
  });

  it('F17-V1 : etat hors de son schéma : V0, aucune observation, aucun blocage, aucune cause comptée (l’alerte du client)', async () => {
    confirmee(41);
    expect((await verifier(ctx((action) => (action === 'etat' ? new Response('{"v":1}', { status: 200 }) : undefined)))).texte).toBe('vérification : V0');
    expect([observations(), blocagePresent(b.dossier), causes(), [...b.ports.comptes.keys()]]).toEqual([[], [], ['defaut'], []]);
  });

  it('F17-V2, F17-V4 (R-4) : observations.jsonl hors schéma, ou compteurs.json illisible : arrêt avant toute écriture de la vérification, sauf son alerte', async () => {
    confirmee(41);
    await site.restaurer([], 0);
    mkdirSync(b.dossier, { recursive: true });
    const f = join(b.dossier, 'observations.jsonl');
    writeFileSync(f, '{"classe":"autre"}\n');
    await expect(verifier(ctx())).rejects.toThrow('observations.jsonl, ligne 1 : illisible ou hors de son schéma');
    writeFileSync(f, '');
    writeFileSync(join(b.dossier, 'compteurs.json'), 'x');
    await expect(verifier({ ...ctx(), ports: { alertes: b.ports.alertes, compteurs: portCompteurs(b.dossier) } })).rejects.toThrow('compteurs.json : illisible ou hors de son schéma');
    // La base vidée sans observation récente donnerait V5b : un contrôle joué trop tard aurait posé BLOQUE-REMISE-INCERTAINE.
    expect([readFileSync(f, 'utf8'), blocagePresent(b.dossier)]).toEqual(['', []]);
    expect(b.ports.vues).toEqual([
      'verification : vérification arrêtée : observations.jsonl, ligne 1 : illisible ou hors de son schéma', 'verification : vérification arrêtée : compteurs.json : illisible ou hors de son schéma',
    ]);
  });

  it('F17-V5 (07v-4c, D162) : rythme.json hors schéma : arrêt avant toute écriture de la vérification, sauf son alerte', async () => {
    confirmee(41);
    await site.restaurer([], 0);
    mkdirSync(b.dossier, { recursive: true });
    writeFileSync(join(b.dossier, 'rythme.json'), '{"v":2}\n');
    const remede = 'rythme.json : illisible ou hors de son schéma : l’effacer (la vérification le recrée, et chaque alerte qui dure repart alors une fois)';
    await expect(verifier(ctx())).rejects.toThrow(remede);
    // R-14 : l'arrêt dit son remède ; D170 : et recrée le fichier, pour que son alerte parte une fois.
    expect([existsSync(join(b.dossier, 'observations.jsonl')), blocagePresent(b.dossier), b.ports.vues]).toEqual([false, [], [`verification : vérification arrêtée : ${remede}`]]);
    expect(Object.keys(JSON.parse(readFileSync(join(b.dossier, 'rythme.json'), 'utf8')).envoyees)).toEqual(['arret:verification']);
  });

  it('F17-V3 (R-3, R-4, D134) : une ligne coupée au bout d’observations.jsonl, la base à remettre sans observation récente (V5b), une cause comptée : arrêt avant la reprise ; ni requête, ni observation, ni blocage, ni compteur ; l’alerte dit le remède', async () => {
    confirmee(41);
    const a = await enEV2();
    const f = join(b.dossier, 'observations.jsonl');
    const cpt = join(b.dossier, 'compteurs.json');
    writeFileSync(f, '{"classe":"conf');
    writeFileSync(cpt, '{"comptes":{"injoignable":2},"v":1}\n');
    const avant = [readFileSync(f), readFileSync(cpt)];
    await site.restaurer([], 0);
    debut = site.journal.length;
    const arret = 'observations.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : retirer cette ligne pas finie, elle seule ; si sa classe ne se lit pas ou vaut « avance » ({"classe":"avance"…), poser aussi un fichier BLOQUE-REMISE-INCERTAINE : sa perte rendrait récente une observation conforme d’avant elle (T2-3)';
    await expect(verifier({ ...ctx(), ports: { alertes: b.ports.alertes, compteurs: portCompteurs(b.dossier) } })).rejects.toThrow(arret);
    expect([readFileSync(f).equals(avant[0]), readFileSync(cpt).equals(avant[1]), blocagePresent(b.dossier), b.lieu(a.envoiId), envoisAuSite()]).toEqual([true, true, [], 'envois', []]);
    expect(b.ports.vues).toEqual([`verification : vérification arrêtée : ${arret}`]);
  });

  it('R-4, D128 (F4) : un arrêt après la reprise (le port des compteurs qui lève) : l’alerte verification, et l’alerte d’abandon retenue part quand même, avec la suite de la ligne', async () => {
    confirmee(41);
    const a = await enEV2();
    await site.restaurer([], 0);
    b.ports.vues.length = 0;
    const compteurs = { monter: () => 1, causes: () => ['injoignable'], remettre: () => { throw new ErreurDossier('compteurs.json : disque plein'); } };
    await expect(verifier({ ...ctx(), ports: { alertes: b.ports.alertes, compteurs } })).rejects.toThrow('compteurs.json : disque plein');
    expect([b.lieu(a.envoiId), blocagePresent(b.dossier)]).toEqual(['faits', ['BLOQUE-REMISE-INCERTAINE']]);
    expect(b.ports.vues).toEqual([
      expect.stringMatching(/^remise-incertaine : /), 'verification : vérification arrêtée : compteurs.json : disque plein',
      expect.stringMatching(new RegExp(`^abandon : approbation ${a.approbationId} abandonnée \\(abandonner base-en-retard\\) : la vérification voit la base à remettre sans observation récente \\(V5b\\)`)),
    ]);
  });

  it('R-1 (D130) : la reprise arrêtée avant la ligne (une ligne coupée au bout de publications.jsonl), le site à l’arrivée de l’envoi : V1b, aucun blocage, deux fois ; réparée, la vérification suivante confirme (V2)', async () => {
    confirmee(41);
    const a = await appliqueSansConfirmation();
    const f = join(b.dossier, 'registre', 'publications.jsonl');
    const avant = readFileSync(f);
    writeFileSync(f, '{"numero":4', { flag: 'a' });
    for (let i = 0; i < 2; i += 1) {
      expect((await verifier(ctx())).texte).toMatch(/^vérification : V1b ; la reprise s’arrête : publications\.jsonl : la dernière ligne n’est pas finie/);
      expect([blocagePresent(b.dossier), causes()], String(i)).toEqual([[], ['envoi', 'envoi']]);
      expect(b.ports.vues[1]).toBe(`envoi : vérification (V1b) : le site est à l’arrivée (n° 42) de l’envoi ${a.envoiId}, que venus n’a pas confirmée : rien n’est posé ; une fois la reprise réparée, la vérification suivante la confirme`);
      b.ports.vues.length = 0;
    }
    writeFileSync(f, avant);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([b.resultats(), blocagePresent(b.dossier), observations()]).toEqual([['41 applique', '42 applique'], [], ['anomalie', 'anomalie', 'conforme']]);
  });

  it('R-1 (D130) : la lecture d’etat de la reprise sans réponse, celle de la table à l’arrivée de l’envoi : V1b, aucun blocage, aucune alerte ; la suivante confirme (V2)', async () => {
    confirmee(41);
    await appliqueSansConfirmation();
    let n = 0;
    expect(await verifier(ctx((action) => (action === 'etat' && (n += 1) === 1 ? panne() : undefined)))).toEqual({ fait: true, texte: 'vérification : V1b' });
    expect([blocagePresent(b.dossier), causes(), b.ports.comptes.get('injoignable'), observations()]).toEqual([[], [], 1, ['anomalie']]);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([b.resultats(), blocagePresent(b.dossier)]).toEqual([['41 applique', '42 applique'], []]);
  });

  it('R-1 (D131) : le fichier de l’envoi hors schéma, le site à son arrivée : V1c, aucun blocage (rien ne part tant qu’il reste), l’alerte dit que l’avance est peut-être la sienne ; réparé, V2', async () => {
    confirmee(41);
    const a = await appliqueSansConfirmation();
    const f = join(b.dossier, 'envois', `${a.envoiId}.json`);
    const texte = readFileSync(f, 'utf8');
    writeFileSync(f, '{"v":2}\n');
    expect((await verifier(ctx())).texte).toBe(`vérification : V1c ; la reprise s’arrête : ${a.envoiId}.json : illisible ou hors de son schéma`);
    expect([blocagePresent(b.dossier), causes(), observations()]).toEqual([[], ['envoi', 'envoi'], ['avance']]);
    expect(b.ports.vues[1]).toBe(`envoi : vérification (V1c) : le site est au n° 42, au-delà de la publication confirmée n° 41, et l’envoi ${a.envoiId} de venus ne se lit pas : l’avance est peut-être la sienne ; rien n’est posé (aucun envoi ne part tant qu’il reste dans envois/) ; une fois l’envoi réparé, la vérification suivante décide`);
    writeFileSync(f, texte);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect(blocagePresent(b.dossier)).toEqual([]);
  });

  it('R-2 (D132, REMISE-6) : le renvoi de l’envoi coupé refusé 409 approbation-expiree : l’envoi abandonné, son témoin à nC + 1 : V2b, aucun BLOQUE-PUBLICATION-INCONNUE, la remise d’abord (T2-1) ; la suivante redit V2b, sans blocage ; preparer refuse le lot que le site refuserait', async () => {
    confirmee(41);
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? panne() : undefined) }), a.approbationId);
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: a.envoiId }, o());
    b.ports.vues.length = 0;
    expect((await verifier(ctx((action) => (action === 'lot' ? refus(409, { erreur: 'approbation-expiree' }) : undefined)))).texte).toBe('vérification : V2b');
    expect([b.lieu(a.envoiId), blocagePresent(b.dossier), causes(), observations()]).toEqual(['faits', [], ['temoin', 'abandon'], ['conforme']]);
    expect(b.ports.vues[0]).toBe(`temoin : vérification (V2b) : le témoin du site porte l’envoi abandonné ${a.envoiId} de venus (n° 42), au-dessus de sa base : rien n’est posé ; tant qu’il y reste, le site refuse tout lot (409 base-en-retard) et preparer refuse ; seule la remise de la publication n° 41 sous un numéro au-delà du témoin le remplace : renvoyer --remise --empreinte ${point(41, L(0)).empreinte.slice(0, 8)} --source ${SRC} ; d’ici là, un redémarrage du site servirait la page de maintenance (04 § 5)`);
    expect(b.ports.vues[1]).toMatch(/abandonnée \(abandonner approbation-expiree\) : la vérification voit le témoin de cet envoi resté sur le site \(V2b\) : aucune publication ne passe tant que ce témoin reste sur le site : voir l’alerte temoin$/);
    expect((await verifier(ctx())).texte).toBe('vérification : V2b');
    expect(blocagePresent(b.dossier)).toEqual([]);
    // T2-1 (F17, PR07v-D137) : dans cet état, preparer ne prépare pas le lot que le site refuserait (BR3).
    const e = (await site.etatParLaRoute()).corps;
    expect([e.baseEnRetard, e.aDepasser]).toEqual([true, 42]);
    const p = { ...b.ctx(), contenu: '/c', sortieChaine: '/s', env: {}, ecrire: () => undefined, communes: [] } as ContextePreparer;
    const preparees = readdirSync(join(b.dossier, 'preparations'));
    expect(await preparer(p, 'lot')).toEqual({ fait: false, texte: JSON.stringify({ refus: 'la base du site est en retard (la vérification décide) : rien n’est préparé' }) });
    expect(readdirSync(join(b.dossier, 'preparations'))).toEqual(preparees);
  });

  it('RYTHME (PR07v-D161) : V2b redite à la vérification suivante : deux fois l’alerte temoin, une seule au salon ; l’abandon, un événement, au salon ; une vérification sans réponse d’etat ne la fait pas repartir', async () => {
    confirmee(41);
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? panne() : undefined) }), a.approbationId);
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: a.envoiId }, o());
    b.ports.vues.length = 0;
    b.ports.salon.length = 0;
    await verifier(ctx((action) => (action === 'lot' ? refus(409, { erreur: 'approbation-expiree' }) : undefined)));
    expect((await verifier(ctx())).texte).toBe('vérification : V2b');
    expect([causes(), b.ports.salon.map((v) => v.split(' : ')[0])]).toEqual([['temoin', 'abandon', 'temoin'], ['temoin', 'abandon']]);
    expect(Object.keys(JSON.parse(readFileSync(join(b.dossier, 'rythme.json'), 'utf8')).envoyees)).toEqual(['ligne:temoin']);
    expect((await verifier(ctx((action) => (action === 'etat' ? panne() : undefined)))).texte).toBe('vérification : V0');
    expect((await verifier(ctx())).texte).toBe('vérification : V2b');
    expect([causes(), b.ports.salon.length]).toEqual([['temoin', 'abandon', 'temoin', 'temoin'], 2]);
  });

  it('F17-V3 (T2-2) : observer qui lève (une ligne coupée apparue pendant la lecture d’etat), la base à remettre sans observation récente (V5b), une cause portée : ni blocage, ni compteur ; l’ordre « observation, puis blocage, puis compteurs »', async () => {
    confirmee(41);
    const f = join(b.dossier, 'observations.jsonl');
    const cpt = join(b.dossier, 'compteurs.json');
    writeFileSync(cpt, '{"comptes":{"injoignable":2},"v":1}\n');
    const avant = readFileSync(cpt);
    await site.restaurer([], 0);
    const couper = (action: string) => void (action === 'etat' && writeFileSync(f, '{"classe":"conf'));
    const arret = 'observations.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : retirer cette ligne pas finie, elle seule ; si sa classe ne se lit pas ou vaut « avance » ({"classe":"avance"…), poser aussi un fichier BLOQUE-REMISE-INCERTAINE : sa perte rendrait récente une observation conforme d’avant elle (T2-3)';
    await expect(verifier({ ...ctx(couper), ports: { alertes: b.ports.alertes, compteurs: portCompteurs(b.dossier) } })).rejects.toThrow(arret);
    expect([readFileSync(f, 'utf8'), readFileSync(cpt).equals(avant), blocagePresent(b.dossier)]).toEqual(['{"classe":"conf', true, []]);
    expect(b.ports.vues).toEqual([`verification : vérification arrêtée : ${arret}`]);
  });
});
