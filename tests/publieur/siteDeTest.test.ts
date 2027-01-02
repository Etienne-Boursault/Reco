/**
 * SITE-1 (plan PR-07v § 7.1, PR07v-D28, F16) : le site de test sert, répond à `etat`, et chaque
 * incident simulé se voit dans `etat`, parce qu'il touche la base ou les fichiers du site, jamais la
 * seule mémoire du test. Sauté sans base de test déclarée.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { L } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

describe.runIf(BASE)('SITE-1 : le site de test', () => {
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
  beforeEach(async () => site.reinitialiser());

  it('SITE-1 : il sert, et etat dit l’état de départ : la base, l’instantané, la copie et le témoin à 41', async () => {
    const { statut, corps } = await site.etatParLaRoute();
    expect(statut).toBe(200);
    const e = empreinte(L(0));
    expect([corps.base, corps.instantane?.numero, corps.copie, corps.temoin.classe, corps.baseEnRetard, corps.colonnesEnDesaccord?.nombre]).toEqual([
      expect.objectContaining({ statut: 'lue', numero: 41, empreinteEnregistree: e, empreinteRecalculee: e }), 41, { classe: 'lue', numero: 41, empreinte: e }, 'lu', false, 0,
    ]);
  });

  it('SITE-1 : une colonne modifiée à la main se compte', async () => {
    await site.modifierColonne();
    expect((await site.etatParLaRoute()).corps.colonnesEnDesaccord).toEqual({ nombre: 1, exemples: [{ table: 'oeuvres', cle: 'a', colonne: 'titre' }] });
  });

  it('SITE-1 : la copie, puis le témoin effacés', async () => {
    site.effacerCopie();
    expect((await site.etatParLaRoute()).corps.copie).toEqual({ classe: 'absente' });
    site.effacerTemoin();
    expect((await site.etatParLaRoute()).corps.temoin).toEqual({ classe: 'absent' });
  });

  it('SITE-1 : la base restaurée au n° 40 : en retard sur ce que le site a servi', async () => {
    await site.restaurer(L(0), 40);
    const { corps } = await site.etatParLaRoute();
    expect([corps.base.statut === 'lue' && corps.base.numero, corps.baseEnRetard, corps.aDepasser]).toEqual([40, true, 41]);
  });

  it('SITE-1 : la base vidée, puis le site redémarré sans copie : l’instantané est oublié', async () => {
    await site.vider();
    expect((await site.etatParLaRoute()).corps.base).toEqual({ statut: 'erreur', motif: 'sans-ligne-d-etat' });
    site.effacerCopie();
    await site.redemarrer();
    const { corps } = await site.etatParLaRoute();
    expect([corps.instantane, corps.copie.classe, corps.aDepasser]).toEqual([null, 'absente', 41]);
  });
});
