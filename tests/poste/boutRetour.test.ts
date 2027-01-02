/**
 * `revenir` et la reprise de bout en bout, contre le vrai site de test et sa base (plan PR-07c § 6.2, tranche 12a,
 * 24/11/2026) : revenir au n° 41 par le journal, puis par un export (la 43 a l'empreinte et les pages servies de la 41,
 * hors date, `03` § 6) ; la base perdue, le retour du poste, `BLOQUE-RECUPERATION`, `recuperer --admettre-retour`, puis
 * une publication de l'atelier (PR07c-D18, D19) ; l'envoi du poste coupé, dépassé par deux publications de l'atelier, que
 * la table S abandonne (PR07c-D15). Attendus écrits à la main (F6), horloges du site (F15). Sauté sans base de test.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { commandeEtat } from '../../src/poste/reprise.ts';
import { revenir } from '../../src/poste/revenir.ts';
import { blocagePresent } from '../../src/publieur/dossier.ts';
import { enCours } from '../../src/publieur/envoi.ts';
import { complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import type { BancEnvoi } from '../publieur/aidesEnvoi.ts';
import { ouvrirSite } from '../publieur/siteDeTest.ts';
import type { SiteDeTest } from '../publieur/siteDeTest.ts';
import { appareil, atelier, CLES, publierAtelier, recupererSur, registre } from './aidesBout.ts';
import { lancer, lancerCommande } from './aidesPoste.ts';

const HUIT = empreinte(L(0)).slice(0, 8);
const TITRE = { table: 'oeuvres', id: 'a', champ: 'title', avant: 'Œuvre a', apres: 'Titre du poste' };

describe.runIf(BASE)('revenir et la reprise contre le site de test', () => {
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

  /** L(1) au n° 40 ; l'atelier publie le retour à L(0) au n° 41 (le renvoi complet d'où le journal se relit), puis L(1) au n° 42. */
  async function publier41et42(): Promise<{ b: BancEnvoi; servi41: ReturnType<SiteDeTest['servi']> }> {
    await site.reinitialiser(L(1), 40);
    const b = atelier(site, null);
    writeFileSync(join(b.dossier, 'exports', '40.export.gz'), ecrireExport(L(1)).compresse); // le départ du retour, que `publier` relit
    await publierAtelier(b, b.approuver({ corps: complet(L(0), 'retour', point(40, L(1)), 41, { approbation: false }), arrivee: L(0) }));
    const servi41 = site.servi();
    await publierAtelier(b, b.approuver());
    expect([servi41?.numero, site.servi()?.numero]).toEqual([41, 42]);
    return { b, servi41 };
  }

  describe('revenir au n° 41', () => {
    it('par le journal : la 43 a l’empreinte et les pages servies de la 41, hors date', async () => {
      const { servi41 } = await publier41et42();
      const r = await lancerCommande(appareil(site), (o, s) => revenir('41', o, s));
      const servi = site.servi();
      expect([r.code, servi?.numero, servi?.empreinte], r.texte).toEqual([0, 43, empreinte(L(0))]);
      expect(servi?.lignes).toEqual(servi41?.lignes);
    });

    it('par un export : mêmes vérifications, les 8 signes tapés', async () => {
      const { servi41 } = await publier41et42();
      const p = appareil(site);
      const chemin = join(p.d, '41.export.gz');
      writeFileSync(chemin, ecrireExport(L(0)).compresse);
      const r = await lancerCommande(p, (o, s) => revenir('41', o, s, chemin), { huit: HUIT });
      const servi = site.servi();
      expect([r.code, servi?.numero, servi?.empreinte], r.texte).toEqual([0, 43, empreinte(L(0))]);
      expect(servi?.lignes).toEqual(servi41?.lignes);
    });
  });

  it('base perdue : le retour du poste, BLOQUE-RECUPERATION, recuperer --admettre-retour, puis l’atelier publie de nouveau', async () => {
    await site.reinitialiser();
    const b = atelier(site);
    await publierAtelier(b, b.approuver());
    await site.restaurer(L(0), 41); // la base revient de sa sauvegarde, au n° 41 ; le témoin du site a vu le n° 42
    await site.redemarrer();
    const p = appareil(site);
    const chemin = join(p.d, '41.export.gz');
    writeFileSync(chemin, ecrireExport(L(0)).compresse);
    const r = await lancerCommande(p, (o, s) => revenir('41', o, s, chemin), { huit: HUIT });
    expect([r.code, site.servi()?.numero], r.texte).toEqual([0, 43]);
    // D27 : l'écran compte contre le n° 42 que le site sert encore, sa base revenue au n° 41.
    expect(r.texte).toContain(`\nLe site sert le n° 42 (${empreinte(L(1)).slice(0, 8)}), que sa base n’a plus : ce qui change se compte contre les pages servies.\n`);
    expect(r.texte).toContain(`--admettre-retour 43:${HUIT}.`);
    const W = structuredClone(L(1));
    const rompu = await recupererSur(b, W);
    expect([rompu.issue, blocagePresent(b.dossier)], rompu.texte).toEqual(['bloque', ['BLOQUE-RECUPERATION']]);
    const admis = await recupererSur(b, W, { numero: 43, empreinte8: HUIT });
    expect([admis.issue, blocagePresent(b.dossier), registre(b)], admis.texte).toEqual(['conclu', [], ['41 applique', '42 applique', '43 applique importee']]);
    await publierAtelier(b, b.approuver({ corps: lot(L(0), L(1), point(43, L(0)), [], { approbation: false }) }));
    expect([site.servi()?.numero, registre(b).at(-1)]).toEqual([44, '44 applique']);
  });

  it('l’envoi du poste coupé, l’atelier publie deux fois : la table S le dit jamais arrivé, et le poste l’abandonne', async () => {
    await site.reinitialiser();
    const b = atelier(site);
    const p = appareil(site);
    let coupe = false;
    p.o.fetch = (async (u: string, i: RequestInit) => {
      if (coupe || u.endsWith('/lot')) {
        coupe = true;
        throw new TypeError('fetch failed');
      }
      return globalThis.fetch(u, i);
    }) as typeof fetch;
    const r = await lancer(p, [TITRE]);
    expect([r.code, enCours(p.d).length], r.texte).toEqual([1, 1]);
    await publierAtelier(b, b.approuver());
    await publierAtelier(b, b.approuver({ corps: lot(L(1), L(2), point(42, L(1)), [], { approbation: false }), arrivee: L(2) }));
    coupe = false;
    p.o.fetch = globalThis.fetch;
    const e = await lancerCommande(p, (o, s) => commandeEtat(o, s));
    expect([e.code, enCours(p.d)], e.texte).toEqual([0, []]);
    expect(e.texte).toContain('l’envoi n° 42 n’est jamais arrivé : le site a publié autre chose');
  });
});
