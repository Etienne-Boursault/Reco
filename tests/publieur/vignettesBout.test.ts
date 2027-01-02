/**
 * Le test « Vignettes » de `05` § 4, de bout en bout (plan PR-10 § 6.2, tranche 14 ; PR10-D2, D5 à D10, D12, D17,
 * 24/11/2026) : le vrai client de venus, enveloppé du décorateur `avecVignettes` comme dans `principal.ts`, contre le
 * site de test et sa base, chaque phrase du test un cas : désignée mais absente, puis déposée, puis le lot appliqué ;
 * mauvais type refusé ; effacée après coup, signalée par `etat`, redéposée par `verifier` ; un nom pour deux SHA-256,
 * 409 ; deux noms pour les mêmes octets, un fichier ; un renommage, le nouveau nom servi ; un retour arrière, l'index de
 * la publication visée servi, avec les anciens octets tirés du magasin de venus (D17 : après un renommage et une image
 * nouvelle, le site les a perdus ; le constructeur refuse d'autres octets sous un même nom dans un lot, VIGN).
 *
 * L'attente de 600 ms entre deux dépôts (D10) avance l'horloge du site, jamais une vraie durée (F15). Les vignettes
 * sont des JPEG écrits ici, chacun d'octets à lui (F6) ; `/vignettes/<nom>` se sert par `servirVignette`, la fonction du
 * rang 3 bis de `serveur.mjs`, sur la capture du service (sans précédent gardé). Sauté sans base de test.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { publier } from '../../src/publieur/envoi.ts';
import type { Contexte } from '../../src/publieur/envoi.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { avecVignettes, controleDuMagasin } from '../../src/publieur/vignettes.ts';
import { dossierVignettes } from '../../src/server/catalogue/donneesSite.ts';
import { servirVignette } from '../../src/server/catalogue/vignettes.mjs';
import { cheminVignette } from '../../src/utils/vignettes.ts';
import { complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { completLibre } from '../catalog/lignesFixture.ts';
import { bancEnvoi } from './aidesEnvoi.ts';
import { dossierAvecC } from './aidesRecuperer.ts';
import type { BancEnvoi } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const JPEG = (texte: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(texte)]);
const A = JPEG('les octets de la vignette A');
const B = JPEG('les octets de la vignette B, autres');
const sha = (o: Buffer): string => createHash('sha256').update(o).digest('hex');
const NOM_A = 'yt-AAAAAAAAAAA-mq.jpg';
const NOM_B = 'yt-BBBBBBBBBBB-mq.jpg';

/** `l`, chaque épisode de `v` désignant en `mq` le nom et le SHA-256 des octets donnés. */
const avec = (l: Lignes, v: Record<string, [string, Buffer]>): Lignes => ({
  ...l, episodes: l.episodes.map((e) => (v[e.guid as string] ? { ...e, vignettes: { mq: { nom: v[e.guid as string][0], sha256: sha(v[e.guid as string][1]) } } } : e)),
});

describe.runIf(BASE)('Vignettes, de bout en bout : venus, son magasin et le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let b: BancEnvoi;
  let debut = 0;
  let images: http.Server;
  let urlImages = '';
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
    // Le rang 3 bis de `serveur.mjs`, sur la publication que sert le service.
    images = http.createServer((req, res) => {
      const r = servirVignette(req, res, { courant: site.servi(), precedent: null }, { dossier: dossierDuSite() });
      if (r !== true) res.writeHead(404).end();
    });
    await new Promise<void>((r) => images.listen(0, '127.0.0.1', r));
    urlImages = `http://127.0.0.1:${(images.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    images?.closeAllConnections();
    await new Promise((r) => images?.close(r));
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    await site.reinitialiser();
    rmSync(dossierDuSite(), { recursive: true, force: true });
    b = bancEnvoi(site);
    dossierAvecC(true, undefined, L(0), b.dossier); // `retraits-episodes.json` et la sortie de la chaîne, qu'un retour renouvelle
    debut = site.journal.length;
  });

  const dossierDuSite = (): string => dossierVignettes({ RECO_DONNEES_DIR: site.dossier });
  /** Les fichiers du dossier des vignettes du site. */
  const surLeSite = (): string[] => (existsSync(dossierDuSite()) ? readdirSync(dossierDuSite()).sort() : []);
  /** Les dépôts que le site a vus depuis le début du test : « ok deposee », « deja deja-deposee », « refus image-type ». */
  const depots = (): string[] => site.journal.slice(debut).filter((m) => m.startsWith('[publication] vignette ')).map((m) => m.split(',')[0].split(' ').slice(2).join(' '));
  /** Range des octets au magasin de venus, sous leur SHA-256, comme `preparer` le remplit (D17). */
  const auMagasin = (...o: Buffer[]): void => {
    mkdirSync(join(b.dossier, 'vignettes'), { recursive: true });
    for (const x of o) writeFileSync(join(b.dossier, 'vignettes', sha(x)), x);
  };
  /** Le contexte de venus (`contexte()` de `principal.ts`) : le décorateur, son attente sur l'horloge du site, le contrôle d'avant marquage. */
  const venus = (): Contexte => {
    const c = b.ctx();
    return { ...c, client: avecVignettes(c.client, b.dossier, (ms) => site.horloge.avancer(ms)), controleVignettes: controleDuMagasin(b.dossier, b.vignettes) };
  };
  /** Une publication de venus de `depart` (au n° `n`) à `arrivee`, approuvée à la main, par `publier`. */
  async function publierLot(depart: Lignes, arrivee: Lignes, n: number) {
    const a = b.approuver({ corps: lot(depart, arrivee, point(n, depart), [], { approbation: false }), arrivee });
    return { a, fin: await publier(venus(), a.approbationId) };
  }
  const servie = async (nom: string): Promise<[number, Buffer]> => {
    const r = await fetch(`${urlImages}/vignettes/${nom}`);
    return [r.status, Buffer.from(await r.arrayBuffer())];
  };

  it('désignée mais absente : le lot refusé (409), la vignette déposée par le décorateur depuis le magasin, puis le même lot appliqué ; l’approbation usée une fois', async () => {
    auMagasin(A);
    const { a, fin } = await publierLot(L(0), avec(L(1), { e5: [NOM_A, A] }), 41);
    expect(fin).toEqual({ confirme: true, texte: 'publication n° 42 confirmée' });
    expect([b.requetes(a.envoiId), depots(), surLeSite(), b.decisions(a.approbationId), b.resultats()]).toEqual([
      ['refus vignettes-absentes', 'ok applique'], ['ok deposee'], [sha(A)], ['approuvee', 'utilisee'], ['42 applique'],
    ]);
  });

  it('mauvais type : un dépôt qui n’est pas une image est refusé (400 image-type), rien n’est rangé', async () => {
    const r = await venus().client.deposer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect([r, depots(), surLeSite()]).toEqual([expect.objectContaining({ conduite: 'defaut', code: 'image-type' }), ['refus image-type'], []]);
  });

  it('effacée après coup : signalée par etat, redéposée par la vérification de venus, puis etat ne signale plus rien', async () => {
    auMagasin(A);
    expect((await publierLot(L(0), avec(L(1), { e5: [NOM_A, A] }), 41)).fin.confirme).toBe(true);
    rmSync(join(dossierDuSite(), sha(A)));
    expect((await site.etatParLaRoute()).corps.vignettesAbsentes).toEqual({ nombre: 1, absentes: [{ nom: NOM_A, sha256: sha(A) }] });
    await verifier({ ...venus(), url: site.url, ecrire: () => undefined });
    expect([depots(), surLeSite(), (await site.etatParLaRoute()).corps.vignettesAbsentes]).toEqual([['ok deposee', 'ok deposee'], [sha(A)], null]);
  });

  it('un même nom pour deux SHA-256 : les deux déposées, puis 409 vignette-ambigue ; rien n’est publié', async () => {
    auMagasin(A, B);
    const ambigue = avec(L(0), { e1: [NOM_A, A], e2: [NOM_A, B] });
    // Le constructeur refuserait ce corps : il est forgé sur un retour sain, l'arrivée et son empreinte remplacées.
    const corps = { ...completLibre(L(0), 'retour', point(41, L(0)), 42), lignes: ambigue, apres: { numero: 42, empreinte: empreinte(ambigue) } };
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(L(0)).compresse); // le départ du retour, que `publier` relit
    const a = b.approuver({ corps, arrivee: ambigue });
    const fin = await publier(venus(), a.approbationId);
    expect([fin.confirme, b.requetes(a.envoiId), depots(), surLeSite(), site.servi()?.numero]).toEqual([
      false, ['refus vignettes-absentes', 'refus vignette-ambigue'], ['ok deposee', 'ok deposee'], [sha(A), sha(B)].sort(), 41,
    ]);
  });

  it('deux noms pour les mêmes octets : un seul fichier sur le site, et un seul dépôt (P-2)', async () => {
    auMagasin(A);
    const { a, fin } = await publierLot(L(0), avec(L(2), { e5: [NOM_A, A], e6: [NOM_B, A] }), 41);
    expect([fin.confirme, b.requetes(a.envoiId), depots(), surLeSite()]).toEqual([true, ['refus vignettes-absentes', 'ok applique'], ['ok deposee'], [sha(A)]]);
  });

  it('un renommage : le nouveau nom est dans la page et servi avec les mêmes octets, l’ancien ne l’est plus ; rien de déposé de plus', async () => {
    auMagasin(A);
    const avant = avec(L(1), { e5: [NOM_A, A] });
    const apres = avec(L(1), { e5: [NOM_B, A] });
    expect((await publierLot(L(0), avant, 41)).fin.confirme).toBe(true);
    const { a, fin } = await publierLot(avant, apres, 42);
    const servi = site.servi();
    const e5 = servi?.lignes.episodes.find((e) => e.guid === 'e5');
    expect([fin.confirme, b.requetes(a.envoiId), depots(), cheminVignette(e5 as never, 'mq', servi as never)]).toEqual([true, ['ok applique'], ['ok deposee'], `/vignettes/${NOM_B}`]);
    expect([await servie(NOM_B), (await servie(NOM_A))[0]]).toEqual([[200, A], 404]);
  });

  it('un retour arrière : l’index de la publication visée est servi, avec les anciens octets que venus redépose depuis son magasin', async () => {
    auMagasin(A, B);
    const p42 = avec(L(1), { e5: [NOM_A, A] });
    const p43 = avec(L(1), { e5: [NOM_B, B] });
    expect((await publierLot(L(0), p42, 41)).fin.confirme).toBe(true);
    expect((await publierLot(p42, p43, 42)).fin.confirme).toBe(true);
    rmSync(join(dossierDuSite(), sha(A))); // le site n'a plus les octets de la 42
    expect([(await servie(NOM_A))[0], await servie(NOM_B)]).toEqual([404, [200, B]]);
    const a = b.approuver({ corps: complet(p42, 'retour', point(43, p43), 44, { approbation: false }), arrivee: p42 });
    expect(await publier(venus(), a.approbationId)).toEqual({ confirme: true, texte: 'publication n° 44 confirmée' });
    expect([b.requetes(a.envoiId), depots(), site.servi()?.index.vignettes.get(NOM_A)]).toEqual([['refus vignettes-absentes', 'ok applique'], ['ok deposee', 'ok deposee', 'ok deposee'], sha(A)]);
    expect([await servie(NOM_A), (await servie(NOM_B))[0]]).toEqual([[200, A], 404]);
  });
});
