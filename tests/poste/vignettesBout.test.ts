/**
 * Le poste contre le site de test (plan PR-10 § 6.2, tranche 14 ; PR10-D13, 24/11/2026) : `revenir` vers une
 * publication dont le site n'a plus une vignette reçoit 409 `vignettes-absentes` ; le poste n'a pas de vignettes et n'en
 * dépose pas : il dit de faire ce retour depuis venus, sort en 1, et le site reste où il était. Attendus écrits à la main
 * (F6), horloges du site (F15). Sauté sans base de test.
 */
import { Buffer } from 'node:buffer';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { revenir } from '../../src/poste/revenir.ts';
import { dossierVignettes } from '../../src/server/catalogue/donneesSite.ts';
import { complet, L, lot, point, ranger } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { ouvrirSite } from '../publieur/siteDeTest.ts';
import type { SiteDeTest } from '../publieur/siteDeTest.ts';
import { appareil, atelier, CLES, envoisAuSite, publierAtelier } from './aidesBout.ts';
import { lancerCommande } from './aidesPoste.ts';

const A = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('la vignette de e1 au n° 41')]);
const NOM = 'yt-AAAAAAAAAAA-mq.jpg';

describe.runIf(BASE)('Le poste et les vignettes, contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt, CLES);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });

  it('revenir vers une publication dont le site a perdu une vignette : refus « depuis venus », code 1, une seule tentative, rien de publié', async () => {
    const o = { env: { RECO_DONNEES_DIR: site.dossier } };
    // L(1) au n° 40 ; l'atelier publie le retour à V41 (e1 désigne NOM, rangée sur le site), puis L(1) au n° 42.
    await site.reinitialiser(L(1), 40);
    const b = atelier(site, null);
    writeFileSync(join(b.dossier, 'exports', '40.export.gz'), ecrireExport(L(1)).compresse);
    const sha = ranger(o, A);
    const v41: Lignes = { ...L(0), episodes: L(0).episodes.map((e) => (e.guid === 'e1' ? { ...e, vignettes: { mq: { nom: NOM, sha256: sha } } } : e)) };
    await publierAtelier(b, b.approuver({ corps: complet(v41, 'retour', point(40, L(1)), 41, { approbation: false }), arrivee: v41 }));
    await publierAtelier(b, b.approuver({ corps: lot(v41, L(1), point(41, v41), [], { approbation: false }), arrivee: L(1) }));
    rmSync(join(dossierVignettes(o.env), sha));
    const debut = site.journal.length;

    const r = await lancerCommande(appareil(site), (x, s) => revenir('41', x, s));
    expect([r.code, r.lignes.at(-1), r.questions.length, site.servi()?.numero], r.texte).toEqual([
      1, 'le site n’a pas toutes les vignettes de cette publication : fais ce retour depuis venus, qui les déposera ; rien n’est publié', 1, 42,
    ]);
    expect(envoisAuSite(site, debut).map((m) => m.split(',')[0].split(' ').slice(2).join(' '))).toEqual(['refus vignettes-absentes']);
  });
});
