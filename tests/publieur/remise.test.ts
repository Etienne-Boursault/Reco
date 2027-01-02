/**
 * La remise contre le site de test (plan PR-07v § 4.5, § 7.6 et § 20.0 ; `03` § 10, priorité 5 ;
 * PR07v-D18, D36, D39, D52, D139 à D141) : les cas « Remise » de `05` § 4 que 07v-4b porte (REMISE-3,
 * -5, -7 à -11), la table d'`echecsRemise` vue par la vérification, et les contrôles de la table F17 du
 * § 20.0 (F17-R1 à F17-R3). C, son export et les observations sont écrits ici à la main (F6) ; les
 * horloges sont celles du site (F15). Sauté sans base de test. `renvoyer --remise` : `renvoyer.test.ts`.
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8) : le juge attend sous une base en erreur (R-1, D147) ; un abandon
 * parce que le site est revenu à C ne compte pas (E-4, D149) ; chaque remède qui donne `renvoyer --remise`
 * est joué tel quel (R-4, R-7, D151) ; l'export d'une remise confirmée se recopie depuis celui de C (R-5) ;
 * un arrêt de la remise laisse dire les conditions et passer les compteurs (R-10, R-11, D154).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { lever } from '../../src/publieur/blocages.ts';
import { blocagePresent } from '../../src/publieur/dossier.ts';
import { publier } from '../../src/publieur/envoi.ts';
import { ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { ecrireTemoin } from '../../src/server/catalogue/donneesSite.ts';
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

describe.runIf(BASE)('La remise contre le site de test', () => {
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
  /** C au n° `n` : sa ligne confirmée et son export, écrits à la main. */
  function confirmee(n: number, l: Lignes = L(0)): void {
    ajouterPublication(b.dossier, {
      numero: n, type: 'complet', motif: 'premiere', base: point(0, []), apres: point(n, l), envoiId: nouvelId('E'),
      approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(maintenant() - 60 * MIN),
    });
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', `${n}.export.gz`), ecrireExport(l).compresse);
  }
  function observee(age: number): void {
    mkdirSync(b.dossier, { recursive: true });
    const p = point(41, L(0));
    const ligne = { classe: 'conforme', empreinteEnregistree: p.empreinte, empreinteRecalculee: p.empreinte, le: iso(maintenant() - age), numero: 41, origine: site.url };
    writeFileSync(join(b.dossier, 'observations.jsonl'), `${canonique(ligne)}\n`, { flag: 'a' });
  }
  const causes = (): string[] => b.ports.vues.map((v) => v.split(' : ')[0]);
  const remises = (): string[] => site.journal.slice(debut).filter((m) => /^\[publication\] complet /.test(m)).map((m) => m.split(',')[0].split(' ').slice(2).join(' '));
  const lignesRemise = () => lirePublications(b.dossier).filter((l) => l.motif === 'remise').map((l) => `${l.numero} ${l.resultat}${l.approbationId === undefined ? '' : ' approuvée ?'}`);
  const baseDuSite = async () => {
    const e = (await site.etatParLaRoute()).corps;
    return e.base.statut === 'lue' ? [e.base.numero, e.base.empreinteEnregistree] : [];
  };
  const C41 = point(41, L(0));
  const envois = (): string[] => (existsSync(join(b.dossier, 'envois')) ? readdirSync(join(b.dossier, 'envois')).filter((n) => n !== 'faits') : []);

  it('REMISE-3 : venus allumée, une observation récente (10 min), la base vidée : la remise de C, numérotée max(H, nB, M) + 1, à l’empreinte de C, sans approbation ; le site sert de nouveau C ; l’alerte dit quelle publication est remise, sous quel numéro', async () => {
    confirmee(41);
    observee(10 * MIN);
    await site.restaurer([], 0);
    expect(await verifier(ctx())).toEqual({ fait: true, texte: 'vérification : V5' });
    expect([remises(), lignesRemise(), await baseDuSite(), envois()]).toEqual([['ok applique'], ['42 applique'], [42, C41.empreinte], []]);
    expect(b.ports.vues).toEqual([`remise : la publication n° 41 (${C41.empreinte.slice(0, 8)}) remise sous le n° 42, envoyée par venus-2026-11`]);
    expect(readFileSync(join(b.dossier, 'exports', '42.export.gz')).equals(readFileSync(join(b.dossier, 'exports', '41.export.gz')))).toBe(true);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
  });

  it('REMISE-3 (BR4, D18) : sous le témoin à nC + 1 d’un envoi abandonné de venus, la base vidée : la remise part au n° 43 (au-delà d’aDepasser), pas au n° 42 que le site refuserait', async () => {
    confirmee(41);
    const x = nouvelId('E');
    ajouterPublication(b.dossier, { numero: 42, type: 'lot', motif: 'publication', base: C41, apres: point(42, L(1)), envoiId: x, approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'approbation-expiree', dureeMs: 0, le: iso(maintenant()) });
    await ecrireTemoin(SRC, { ...point(42, L(1)), envoiId: x }, o());
    observee(5 * MIN);
    await site.restaurer([], 0);
    expect((await site.etatParLaRoute()).corps.aDepasser).toBe(42);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([remises(), lignesRemise(), await baseDuSite()]).toEqual([['ok applique'], ['43 applique'], [43, C41.empreinte]]);
  });

  it('REMISE-5 : une ligne et l’empreinte enregistrée modifiées ensemble dans la base, au même numéro (d’accord avec elle-même) : avec une observation récente, la remise ; sans, BLOQUE-REMISE-INCERTAINE et rien d’envoyé', async () => {
    confirmee(41);
    await site.restaurer(L(1), 41);
    expect((await verifier(ctx())).texte).toBe('vérification : V5b');
    expect([remises(), blocagePresent(b.dossier)]).toEqual([[], ['BLOQUE-REMISE-INCERTAINE']]);
    // R-7 (PR07v-D151, F17) : la commande que l'alerte de V5b donne, jouée telle quelle, passe sous ce blocage.
    expect(await jouerLaCommande(b.ports.vues.find((v) => v.startsWith('remise-incertaine')) as string, b.ctx())).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    await site.reinitialiser();
    b = bancEnvoi(site);
    confirmee(41);
    observee(MIN);
    await site.restaurer(L(1), 41);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([lignesRemise(), await baseDuSite()]).toEqual([['42 applique'], [42, C41.empreinte]]);
  });

  it('REMISE-7 (PR07-D128) : etat relu juste avant la remise ; une publication faite entre les deux lectures (le site à 42) : rien n’est envoyé, l’alerte le dit', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    let lectures = 0;
    const r = await verifier(ctx(async (action) => {
      if (action === 'etat' && (lectures += 1) === 2) await site.restaurer(L(1), 42);
      return undefined;
    }));
    expect([r.texte, remises(), envois(), lignesRemise()]).toEqual(['vérification : V5', [], [], []]);
    expect(b.ports.vues).toEqual(['remise : vérification (V5) : la seconde lecture d’etat ne voit plus la base à remettre (V3) : rien n’est envoyé ; la vérification suivante décide']);
  });

  it('REMISE-8, ECHECS-T (D39) : deux remises de suite refusées 409 base-en-retard : BLOQUE-ECHECS-REMISE à la seconde, pas à la première, même avec une vérification V0 (503 base) entre les deux ; reessayer ne compte pas ; une observation conforme remet à 0', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    const refuse: Garde = (action) => (action === 'complet' ? refus(409, { erreur: 'base-en-retard', aDepasser: 99 }) : undefined);
    await verifier(ctx(refuse));
    expect([b.ports.comptes.get('echecs-remise'), blocagePresent(b.dossier), lignesRemise()]).toEqual([1, [], ['42 base-en-retard']]);
    expect(b.ports.vues.at(-1)).toMatch(/^remise : remise de la publication n° 41 sous le n° 42 abandonnée \(abandonner base-en-retard\)/);
    expect((await verifier(ctx((action) => (action === 'etat' ? refus(503, { erreur: 'base' }) : undefined)))).texte).toBe('vérification : V0');
    expect(b.ports.comptes.get('echecs-remise')).toBe(1);
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    expect(b.ports.comptes.get('echecs-remise')).toBe(1);
    // L'EV-R du 429 : la vérification suivante la renvoie (le juge voit V5), et le site la refuse encore : le second échec.
    b.ports.vues.length = 0;
    await verifier(ctx(refuse));
    expect([b.ports.comptes.get('echecs-remise'), blocagePresent(b.dossier), envois()]).toEqual([2, ['BLOQUE-ECHECS-REMISE'], []]);
    expect(b.ports.vues).toContain(`echecs-remise : 2 remises de suite ont échoué : BLOQUE-ECHECS-REMISE posé, aucune remise tant qu’il reste ; vérifier le site et sa base, puis lever BLOQUE-ECHECS-REMISE et lancer renvoyer --remise --empreinte ${C41.empreinte.slice(0, 8)} --source ${SRC} (passé 30 minutes sans observation conforme, la vérification ne remet plus d’elle-même)`);
    expect((await verifier(ctx())).texte).toBe('vérification : V5c');
    // Les refus et le 429 viennent de la garde, devant le site : seul le registre de venus les dit.
    expect([remises(), lignesRemise()]).toEqual([[], ['42 base-en-retard', '42 base-en-retard']]);
    await site.reinitialiser();
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect(b.ports.comptes.has('echecs-remise')).toBe(false);
  });

  it('REMISE-9 : une remise au plus par vérification : l’EV-R renvoyée par la reprise réussit et la base se revide aussitôt : la table revoit V5, mais aucune seconde remise', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    expect(envois()).toHaveLength(3);
    b.ports.vues.length = 0;
    const r = await verifier(ctx(async (action, suivant) => {
      if (action !== 'complet') return undefined;
      const rep = await suivant();
      await site.restaurer([], 0);
      return rep;
    }));
    expect([r.texte, remises(), lignesRemise(), envois()]).toEqual(['vérification : V5', ['ok applique'], ['42 applique'], []]);
    expect(b.ports.vues.at(-1)).toBe('remise : vérification (V5) : une remise est déjà partie dans cette vérification : aucune autre ; la vérification suivante décide');
  });

  it('REMISE-10 (D36) : une remise appliquée dont la réponse s’est perdue : la reprise suivante (EV-R) la confirme, sans renvoi ni ligne abandonnee ; une EV-R dont le site n’est plus à remettre (V3) : abandonnee, sans envoi, et echecsRemise + 1', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    let lectures = 0;
    await verifier(ctx(async (action, suivant) => {
      if (action === 'complet') return (await suivant(), panne());
      return action === 'etat' && (lectures += 1) > 2 ? panne() : undefined;
    }));
    expect([remises(), envois(), lignesRemise()]).toEqual([['ok applique'], expect.any(Array), []]);
    expect(envois()).toHaveLength(3);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([remises(), lignesRemise(), envois()]).toEqual([['ok applique'], ['42 applique'], []]);
    // Une EV-R laissée par un 429, puis le site passé ailleurs (une publication du poste à 42) : abandonnee, aucun envoi.
    await site.reinitialiser();
    b = bancEnvoi(site);
    debut = site.journal.length;
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    await site.restaurer(L(1), 42);
    b.ports.vues.length = 0;
    expect((await verifier(ctx())).texte).toMatch(/^vérification : V3 ; recuperer : rien à récupérer après le n° 41 /);
    expect([remises(), lignesRemise(), envois(), b.ports.comptes.get('echecs-remise')]).toEqual([[], ['42 abandonnee'], [], 1]);
    expect(b.ports.vues[0]).toMatch(/^remise : remise de la publication n° 41 sous le n° 42 abandonnée sans envoi : le site ne montre plus la base à remettre/);
  });

  it('REMISE-11 (D52) : la base vidée pendant qu’un lot en EV2 reçoit 429 : V5d, aucune remise ; la suivante : le lot abandonné (409), puis la remise part, une seule ; echecsRemise inchangé par la V5d', async () => {
    confirmee(41);
    const a = b.approuver();
    await publier(b.ctx({ garde: (action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined) }), a.approbationId);
    observee(MIN);
    await site.restaurer([], 0);
    expect((await verifier(ctx((action) => (action === 'lot' ? refus(429, { erreur: 'rythme' }) : undefined)))).texte).toBe('vérification : V5d');
    expect([remises(), b.ports.comptes.has('echecs-remise')]).toEqual([[], false]);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([b.lieu(a.envoiId), remises(), lignesRemise(), await baseDuSite()]).toEqual(['faits', ['ok applique'], ['42 applique'], [42, C41.empreinte]]);
  });

  it('F17-R1 : l’export de C abîmé : la remise s’arrête en le nommant, avant d’écrire l’envoi et avant toute requête d’envoi ; la condition « export » est dite et les compteurs passent avant l’arrêt (R-10, R-11, PR07v-D154)', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(L(1)).compresse);
    b.ports.comptes.set('injoignable', 2);
    await expect(verifier(ctx())).rejects.toThrow(/41\.export\.gz : d’une autre empreinte que celle du registre/);
    expect([remises(), envois(), lignesRemise(), b.ports.comptes.has('injoignable')]).toEqual([[], [], [], false]);
    expect(b.ports.vues).toContain('export : exports/41.export.gz absent, illisible ou d’une autre empreinte : la remise de la publication n° 41 ne pourrait pas partir');
    expect(b.ports.vues.at(-1)).toMatch(/^verification : vérification arrêtée : 41\.export\.gz/);
  });

  it('F17-R2 : des limites d’etat sous la taille du corps de la remise : arrêt qui nomme le plafond, rien d’écrit, aucune requête d’envoi', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    const petites: Garde = async (action, suivant) => {
      if (action !== 'etat') return undefined;
      const e = await (await suivant()).json();
      return new Response(JSON.stringify({ ...e, limites: { ...e.limites, compresse: 10 } }), { status: 200 });
    };
    await expect(verifier(ctx(petites))).rejects.toThrow(/la remise de la publication n° 41 dépasse un plafond : octets compressés/);
    expect([remises(), envois()]).toEqual([[], []]);
  });

  it('F17-R3 (D82) : le corps écrit d’une EV-R abîmé avant son renvoi : la reprise s’arrête en le nommant, aucune requête d’envoi, l’EV-R reste ; V5d', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    const id = envois()[0].split('.')[0];
    writeFileSync(join(b.dossier, 'envois', `${id}.corps.gz`), 'abîmé');
    const r = await verifier(ctx());
    expect([r.fait, r.texte.split(' ; ')[0], remises()]).toEqual([false, 'vérification : V5d', []]);
    // T2-1 (PR07v-D156) : le remède dit ce que montre le témoin, lu par etat à cette reprise, et le remède de ce cas.
    expect(r.texte).toMatch(new RegExp(`envoi ${id} : son corps écrit est abîmé \\(.*\\) : le témoin du site \\(lu par etat à cette reprise\\) ne porte pas l’envoi ${id} : retirer envois/${id}\\.\\*, puis lancer renvoyer --remise --empreinte ${C41.empreinte.slice(0, 8)} --source ${SRC}$`));
    expect(b.ports.vues.find((v) => v.startsWith('remise : vérification (V5d)'))).toBe(`remise : vérification (V5d) : remise différée : l’envoi ${id} ne se reprend pas (voir l’alerte envoi) : le témoin du site ne porte pas l’envoi ${id} : le réparer ou le retirer ; aucune remise tant qu’il reste dans envois/`);
    // R-4 (PR07v-D151, F17) : le remède suivi tel quel (le témoin ne porte pas l'envoi : le 429 vient de la garde) referme l'écart.
    expect((await site.etatParLaRoute()).corps.temoin).not.toMatchObject({ envoiId: id });
    for (const f of envois()) rmSync(join(b.dossier, 'envois', f));
    expect(await jouerLaCommande(r.texte, b.ctx())).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect(await baseDuSite()).toEqual([42, C41.empreinte]);
  });

  it('F17-R3 (T2-1, PR07v-D155, D156) : le corps écrit d’une EV-R abîmé, son témoin déjà sur le site : le remède dit de ne rien retirer, et de restaurer le corps depuis la sauvegarde ou de laisser la récupération la juger ; V5d le dit aussi ; le corps restauré, la vérification suivante la renvoie et la confirme', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    const id = envois()[0].split('.')[0];
    const arrivee = JSON.parse(readFileSync(join(b.dossier, 'envois', `${id}.json`), 'utf8')).apres;
    await ecrireTemoin(SRC, { ...arrivee, envoiId: id }, o());
    const sauvegarde = readFileSync(join(b.dossier, 'envois', `${id}.corps.gz`));
    writeFileSync(join(b.dossier, 'envois', `${id}.corps.gz`), 'abîmé');
    b.ports.vues.length = 0;
    const r = await verifier(ctx());
    expect([r.fait, r.texte.split(' ; ')[0], remises()]).toEqual([false, 'vérification : V5d', []]);
    expect(r.texte).toMatch(new RegExp(`envoi ${id} : son corps écrit est abîmé \\(.*\\) : le témoin du site \\(lu par etat à cette reprise\\) porte l’envoi ${id} : ne rien retirer \\(son témoin compterait comme une publication inconnue\\) : restaurer envois/${id}\\.corps\\.gz depuis la sauvegarde de venus \\(le SHA-256 écrit dans envois/${id}\\.json le vérifie\\) si la sauvegarde a ce fichier ; sinon, laisser la récupération la juger : si le site l’a publiée, recuperer la confirme sans son corps \\(son arrivée la porte entière\\) ; chaque vérification relit le témoin$`));
    expect(r.texte).not.toMatch(/renvoyer --remise|retirer envois/);
    expect(b.ports.vues.find((v) => v.startsWith('remise : vérification (V5d)'))).toBe(`remise : vérification (V5d) : remise différée : l’envoi ${id} ne se reprend pas (voir l’alerte envoi) : le témoin du site porte l’envoi ${id} : le réparer, sans le retirer (il compterait comme une publication inconnue) ; aucune remise tant qu’il reste dans envois/`);
    // F17 : le remède suivi tel quel (le corps restauré, son SHA-256 celui de l'envoi) : la remise renvoyée (BR2) et confirmée.
    writeFileSync(join(b.dossier, 'envois', `${id}.corps.gz`), sauvegarde);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([lignesRemise(), envois(), await baseDuSite()]).toEqual([['42 applique'], [], [42, C41.empreinte]]);
  });

  it('ECHECS-T (D39) : une remise confirmée remet echecsRemise à 0, sans observation conforme entre les deux', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(409, { erreur: 'base-en-retard' }) : undefined)));
    expect(b.ports.comptes.get('echecs-remise')).toBe(1);
    expect((await verifier(ctx())).texte).toBe('vérification : V5');
    expect([lignesRemise(), b.ports.comptes.has('echecs-remise')]).toEqual([['42 base-en-retard', '42 applique'], false]);
  });

  it('F17-R4 : conditions.json illisible : la vérification s’arrête avant la reprise et avant toute écriture (ni observation, ni remise), l’alerte verification le nomme', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    writeFileSync(join(b.dossier, 'conditions.json'), '{"v":2}\n');
    const obs = readFileSync(join(b.dossier, 'observations.jsonl'));
    await expect(verifier(ctx())).rejects.toThrow(/^conditions\.json : illisible ou hors de son schéma$/);
    expect([readFileSync(join(b.dossier, 'observations.jsonl')).equals(obs), remises(), envois(), lignesRemise()]).toEqual([true, [], [], []]);
  });

  it('F17-R1 (PR07v-D146) : un export de C dont une ligne sort de son schéma (son empreinte au registre) : exportDe l’arrête en le nommant, avant le corps, rien d’écrit, aucune requête', async () => {
    const l = structuredClone(L(0)) as unknown as Record<string, Record<string, unknown>[]>;
    const table = Object.keys(l).find((t) => l[t].length > 0) as string;
    l[table][0] = { ...l[table][0], inconnue: 'x' };
    const lignes = l as unknown as Lignes;
    confirmee(41, lignes);
    observee(MIN);
    await site.restaurer([], 0);
    await expect(verifier(ctx())).rejects.toThrow(/^41\.export\.gz illisible : ligne 1/);
    expect([remises(), envois()]).toEqual([[], []]);
  });

  it('VERIF-3 (D142) : l’export de C absent : la condition « export » dite une fois, puis « terminé » quand il revient', async () => {
    confirmee(41);
    const f = join(b.dossier, 'exports', '41.export.gz');
    const gz = readFileSync(f);
    rmSync(f);
    await verifier(ctx());
    await verifier(ctx());
    writeFileSync(f, gz);
    await verifier(ctx());
    const texte = 'exports/41.export.gz absent, illisible ou d’une autre empreinte : la remise de la publication n° 41 ne pourrait pas partir';
    expect(b.ports.vues).toEqual([`export : ${texte}`, `export : terminé : ${texte}`]);
  });

  it('R-1 (PR07v-D147) : une remise sans réponse utile (503 base), le site l’ayant appliquée, puis etat lu la base en erreur : le juge attend : rien au registre, echecsRemise inchangé, l’EV-R reste ; la base relue, la vérification suivante la confirme', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx(async (action, suivant) => (action === 'complet' ? (await suivant(), refus(503, { erreur: 'base' })) : undefined)));
    expect([remises(), envois()]).toEqual([['ok applique'], expect.any(Array)]);
    const baseEnErreur: Garde = async (action, suivant) => {
      if (action !== 'etat') return undefined;
      const e = await (await suivant()).json();
      return new Response(JSON.stringify({ ...e, base: { statut: 'erreur', motif: 'injoignable' }, colonnesEnDesaccord: null }), { status: 200 });
    };
    b.ports.vues.length = 0;
    expect((await verifier(ctx(baseEnErreur))).texte).toBe('vérification : V0');
    expect([lignesRemise(), envois(), b.ports.comptes.has('echecs-remise'), b.ports.vues.filter((v) => v.startsWith('remise'))]).toEqual([[], expect.any(Array), false, []]);
    expect(envois()).toHaveLength(3);
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([remises(), lignesRemise(), envois()]).toEqual([['ok applique'], ['42 applique'], []]);
  });

  it('E-4 (PR07v-D149) : une remise coupée (429), le site revenu de lui-même à C : abandonnee sans envoi, sans compter d’échec : un premier échec avant elle ne pose pas BLOQUE-ECHECS-REMISE ; l’alerte dit pourquoi', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    await verifier(ctx((action) => (action === 'complet' ? refus(409, { erreur: 'base-en-retard' }) : undefined)));
    await verifier(ctx((action) => (action === 'complet' ? refus(429, { erreur: 'rythme' }) : undefined)));
    expect([b.ports.comptes.get('echecs-remise'), envois()]).toEqual([1, expect.any(Array)]);
    await site.restaurer(L(0), 41);
    b.ports.vues.length = 0;
    expect((await verifier(ctx())).texte).toBe('vérification : V2');
    expect([lignesRemise(), envois(), blocagePresent(b.dossier)]).toEqual([['42 base-en-retard', '42 abandonnee'], [], []]);
    expect(b.ports.vues[0]).toBe('remise : remise de la publication n° 41 sous le n° 42 abandonnée sans envoi : le site est revenu de lui-même à la publication n° 41 (V2) : ce n’est pas un échec de la remise');
  });

  it('R-4 (PR07v-D151) : BLOQUE-ECHECS-REMISE levé plus de 30 minutes après la dernière observation conforme : la vérification ne remet plus (V5b) ; la commande que l’alerte du blocage donne, jouée telle quelle, est acceptée et remet C', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    const refuse: Garde = (action) => (action === 'complet' ? refus(409, { erreur: 'base-en-retard' }) : undefined);
    await verifier(ctx(refuse));
    await verifier(ctx(refuse));
    const alerte = b.ports.vues.find((v) => v.startsWith('echecs-remise')) as string;
    await site.horloge.avancer(31 * MIN);
    // R-7 (F17) : sous V5b, l'alerte dit de lever d'abord BLOQUE-ECHECS-REMISE, que renvoyer --remise n'ignore pas ; T2-2 : après le remède de son alerte.
    expect((await verifier(ctx())).texte).toBe('vérification : V5b');
    expect(b.ports.vues.findLast((v) => v.startsWith('remise-incertaine'))).toContain(`celle de venus par renvoyer --remise --empreinte ${C41.empreinte.slice(0, 8)} --source ${SRC} (d’abord BLOQUE-ECHECS-REMISE : traiter chacun par le remède de son alerte, puis le lever)`);
    expect((await jouerLaCommande(alerte, b.ctx())).texte).toMatch(/^renvoyer --remise refuse sous BLOQUE-ECHECS-REMISE/);
    expect(lever(b.dossier, 'BLOQUE-ECHECS-REMISE', b.ports.alertes, b.ports.compteurs).fait).toBe(true);
    expect((await verifier(ctx())).texte).toBe('vérification : V5b');
    expect(lignesRemise()).toEqual(['42 base-en-retard', '42 base-en-retard']);
    expect(await jouerLaCommande(alerte, b.ctx())).toEqual({ fait: true, texte: 'publication n° 42 confirmée' });
    expect([lignesRemise().at(-1), await baseDuSite()]).toEqual(['42 applique', [42, C41.empreinte]]);
  });

  it('R-5 : une remise appliquée dont la réponse s’est perdue, l’export de son envoi abîmé : la reprise s’arrête, et le remède nomme l’export de C, pas une préparation', async () => {
    confirmee(41);
    observee(MIN);
    await site.restaurer([], 0);
    let lectures = 0;
    await verifier(ctx(async (action, suivant) => {
      if (action === 'complet') return (await suivant(), panne());
      return action === 'etat' && (lectures += 1) > 2 ? panne() : undefined;
    }));
    const id = envois()[0].split('.')[0];
    writeFileSync(join(b.dossier, 'envois', `${id}.export.gz`), 'abîmé');
    const r = await verifier(ctx());
    expect(r.fait).toBe(false);
    expect(r.texte).toMatch(new RegExp(`envoi ${id} : export illisible .* : à recopier depuis exports/41\\.export\\.gz, que l’empreinte de l’arrivée vérifie`));
    expect(r.texte).not.toMatch(/undefined/);
  });
});
