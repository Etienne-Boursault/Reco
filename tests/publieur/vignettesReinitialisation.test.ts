/**
 * La réinitialisation du site (plan PR-10 § 6.2, tranche 14 ; PR10-D10, D17, D20, 24/11/2026) : base vidée, dossier
 * des vignettes, copie et témoin effacés, le site redémarré, comme « Réinitialiser le site » de l'hébergeur. La remise
 * de venus reçoit 409 `vignettes-absentes`, dépose depuis son magasin toutes les vignettes désignées, 600 ms entre
 * deux dépôts, sous le rythme du site (120 envois scellés par minute), puis s'applique. Les fichiers sont fabriqués
 * ici, 130 images réduites à leur signature : les vraies vont quitter Git (31/12/2026) et se jugent dans
 * `tests/donnees-reelles/`.
 *
 * L'attente du décorateur avance l'horloge du site (F15) : sans elle, le site répondrait 429 avant la fin. C, son export
 * et l'observation récente sont écrits ici à la main, comme REMISE-3 (`remise.test.ts`) ; l'attendu des fichiers vient
 * de cette liste, jamais du code testé (F6). Sauté sans base de test.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { avecVignettes, controleDuMagasin } from '../../src/publieur/vignettes.ts';
import { dossierVignettes } from '../../src/server/catalogue/donneesSite.ts';
import { iso, L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { bancEnvoi } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const MIN = 60_000;
const sha = (o: Buffer): string => createHash('sha256').update(o).digest('hex');
/** Les vignettes : un nom et ses octets (une signature JPEG, puis le nom, pour des SHA-256 distincts). */
const IMAGES = new Map(Array.from({ length: 130 }, (_, i) => {
  const nom = `yt-${String(i).padStart(11, '0')}-${i % 2 ? 'hq' : 'mq'}.jpg`;
  return [nom, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(nom)])] as const;
}));
const FICHIERS = [...IMAGES.keys()].sort();
const octetsDe = (nom: string): Buffer => IMAGES.get(nom) as Buffer;
/** C : L(nombre de fichiers), l'épisode n° i désignant le i-ième fichier, en `hq` si son nom le dit, sinon en `mq`. */
const C: Lignes = (() => {
  const l = L(FICHIERS.length);
  return { ...l, episodes: l.episodes.map((e, i) => (i < 4 ? e : { ...e, vignettes: { [FICHIERS[i - 4].includes('-hq.') ? 'hq' : 'mq']: { nom: FICHIERS[i - 4], sha256: sha(octetsDe(FICHIERS[i - 4])) } } })) };
})();

describe.runIf(BASE)('Réinitialisation du site : la remise de venus redépose toutes les vignettes sous le rythme, puis s’applique', () => {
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

  it('base vidée, dossier de données vidé, site redémarré : la remise reçoit 409, un dépôt par vignette sans un 429, puis la remise appliquée ; le site a chaque fichier', async () => {
    // Plus de 120 : en dessous, le rythme du site ne serait jamais atteint et l'absence de 429 ne prouverait rien.
    expect(FICHIERS.length).toBeGreaterThan(120);
    await site.reinitialiser(C, 41);
    const b = bancEnvoi(site);
    // C au n° 41, confirmée par venus, son export ; une observation conforme de 10 min (REMISE-3) ; le magasin rempli.
    ajouterPublication(b.dossier, {
      numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: point(41, C), envoiId: nouvelId('E'),
      approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant() - 60 * MIN),
    });
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(C).compresse);
    const p = point(41, C);
    const vue = { classe: 'conforme', empreinteEnregistree: p.empreinte, empreinteRecalculee: p.empreinte, le: iso(site.horloge.maintenant() - 10 * MIN), numero: 41, origine: site.url };
    writeFileSync(join(b.dossier, 'observations.jsonl'), `${canonique(vue)}\n`);
    mkdirSync(join(b.dossier, 'vignettes'), { recursive: true });
    for (const f of FICHIERS) {
      const o = octetsDe(f);
      writeFileSync(join(b.dossier, 'vignettes', sha(o)), o);
    }
    // « Réinitialiser le site » : la base vidée, le dossier de données sans vignettes, ni copie, ni témoin ; le site redémarré.
    await site.restaurer([], 0);
    rmSync(dossierVignettes({ RECO_DONNEES_DIR: site.dossier }), { recursive: true, force: true });
    site.effacerCopie();
    site.effacerTemoin();
    await site.redemarrer();
    const debut = site.journal.length;
    const c = b.ctx();
    const ctx = { ...c, client: avecVignettes(c.client, b.dossier, (ms) => site.horloge.avancer(ms)), controleVignettes: controleDuMagasin(b.dossier, b.vignettes), url: site.url, ecrire: () => undefined };

    expect(await verifier(ctx)).toEqual({ fait: true, texte: 'vérification : V5' });
    const vus = site.journal.slice(debut);
    const issues = (action: string): string[] => vus.filter((m) => m.startsWith(`[publication] ${action} `)).map((m) => m.split(',')[0].split(' ').slice(2).join(' '));
    const depots = issues('vignette');
    expect([issues('complet'), depots.length, depots.filter((d) => d.startsWith('refus'))]).toEqual([['refus vignettes-absentes', 'ok applique'], FICHIERS.length, []]);
    expect(lirePublications(b.dossier).filter((l) => l.motif === 'remise').map((l) => `${l.numero} ${l.resultat}`)).toEqual(['42 applique']);
    const surLeSite = readdirSync(dossierVignettes({ RECO_DONNEES_DIR: site.dossier })).sort();
    expect(surLeSite).toEqual([...new Set(FICHIERS.map((f) => sha(octetsDe(f))))].sort());
    expect([site.servi()?.numero, site.servi()?.index.vignettes.size, existsSync(join(b.dossier, 'envois', 'faits'))]).toEqual([42, FICHIERS.length, true]);
  });
});
