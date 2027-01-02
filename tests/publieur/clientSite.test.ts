/**
 * Le client scellé contre le vrai site, sur la base de test (plan PR-07v § 7.1, PR07v-D28) :
 * CLIENT-1, CLIENT-3, CLIENT-5 à CLIENT-7, REP-2 et REP-7. Les horloges sont injectées, celle du
 * site et celle du publieur (F15). Sauté sans base de test déclarée.
 */
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { compresser } from '../../src/lib/catalog/plafonds.ts';
import { creerClient } from '../../src/publieur/client.ts';
import type { Envoi } from '../../src/publieur/client.ts';
import { conduiteDe } from '../../src/publieur/reponses.ts';
import { cheminsPublication } from '../../src/server/catalogue/donneesSite.ts';
import { complet, L, lot, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { portsDeTest } from './portsDeTest.ts';
import type { PortsDeTest } from './portsDeTest.ts';
import { CLE_VENUS, ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const MIO = 1024 * 1024;
const MINUTE = 60_000;

/** L'envoi d'un corps calculé par les aides du site, sous l'enveloppe qui lui est accordée. */
function envoiDe(corps: Record<string, unknown>, envoiId: string): Envoi {
  const a = corps.approbation as { approbationId?: string } | undefined;
  return {
    action: corps.type as 'lot' | 'complet', envoiId, base: corps.base as Envoi['base'], apres: corps.apres as Envoi['apres'],
    motif: corps.type === 'lot' ? 'publication' : (corps.motif as string), approbationId: a?.approbationId,
    corps: compresser(Buffer.from(canonique(corps), 'utf8')), modele: corps.modele as number,
  };
}

describe.runIf(BASE)('Le client contre le site de test', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let ports: PortsDeTest;
  const client = (plus: { source?: string; decalage?: number; conf?: Partial<Record<string, string>> } = {}) =>
    creerClient({ conf: site.configuration(plus.conf), source: plus.source ?? SRC, ports, horloge: () => site.horloge.maintenant() + (plus.decalage ?? 0), ecrire: () => undefined });
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(async () => {
    ports = portsDeTest();
    await site.reinitialiser();
  });

  it('CLIENT-1 : etat, journal et export passent le guichet : 200, confirmés', async () => {
    const c = client();
    const etat = await c.etat();
    expect(etat).toMatchObject({ conduite: 'confirmer', valeur: { source: SRC, base: { statut: 'lue', numero: 41 } } });
    expect(await c.journal(0)).toEqual({ conduite: 'confirmer', valeur: { v: 1, publications: [], suite: false } });
    expect(await c.export()).toMatchObject({ conduite: 'confirmer', valeur: { numero: 41, empreinte: empreinte(L(0)) } });
    expect(ports.vues).toEqual([]);
  });

  it('CLIENT-1, CLIENT-7 : un lot et un renvoi complet passent le guichet sous la clé de la configuration, même écrits sous une autre ; le refus vient de l’application', async () => {
    const c = client();
    const deLot = { ...envoiDe(lot(L(0), L(1), point(40, L(0))), c.nouvelId()), cleId: 'une-autre-cle' } as Envoi;
    const deComplet = envoiDe(complet(L(1), 'retour', point(40, L(0)), 42), c.nouvelId());
    expect([await c.envoyer(deLot), await c.envoyer(deComplet)]).toEqual([{ conduite: 'abandonner', code: 'depart' }, { conduite: 'abandonner', code: 'depart' }]);
    expect(site.journal.filter((m) => m.startsWith('[publication] lot') || m.startsWith('[publication] complet'))).toEqual([
      `[publication] lot refus depart, clé venus-2026-11, envoi ${deLot.envoiId}`,
      `[publication] complet refus depart, clé venus-2026-11, envoi ${deComplet.envoiId}`,
    ]);
  });

  it('CLIENT-1 : un lot au bon départ est appliqué : confirmé, la réponse dit l’arrivée, la copie et l’instantané (R-4) ; le journal le relit (R-6)', async () => {
    const c = client();
    const e = envoiDe(lot(L(0), L(1), point(41, L(0)), [], { le: site.horloge.maintenant() }), c.nouvelId());
    expect(await c.envoyer(e)).toEqual({ conduite: 'confirmer', valeur: { resultat: 'applique', numero: 42, empreinte: empreinte(L(1)), copie: 'ecrite', instantane: 'servi' } });
    // La vraie réponse de journal, une publication comprise, passe le schéma du publieur.
    expect(await c.journal(41)).toMatchObject({
      conduite: 'confirmer',
      valeur: { v: 1, suite: false, publications: [{ numero: 42, type: 'lot', motif: 'publication', cleId: CLE_VENUS, envoiId: e.envoiId, approbationId: e.approbationId, base: { numero: 41 }, apres: { numero: 42 } }] },
    });
    expect(ports.vues).toEqual([]);
  });

  it('CLIENT-3 : une lecture part sans corps, brut, au SHA-256 du vide : le site répond 200', async () => {
    const vus: RequestInit[] = [];
    const espion = (async (u: string, i: RequestInit) => { vus.push(i); return fetch(u, i); }) as typeof fetch;
    const c = creerClient({ conf: site.configuration(), source: SRC, ports, horloge: site.horloge.maintenant, fetch: espion });
    expect((await c.etat()).conduite).toBe('confirmer');
    expect(vus.map((i) => i.body)).toEqual([undefined]);
  });

  it('CLIENT-5 (PR07-D79, H2 ; R-5) : 9 Mio sous la clé de venus : 413 trop-gros et sa limite, lus avant la fin du corps, jamais un échec réseau', async () => {
    // Le refus vient à l'étape 4, au `Content-Length` : sans lui (un corps en flux), le site dirait 411.
    const c = client();
    const e: Envoi = { ...envoiDe(lot(L(0), L(1), point(41, L(0))), c.nouvelId()), corps: Buffer.alloc(9 * MIO, 0x20) };
    expect(await c.envoyer(e)).toEqual({ conduite: 'defaut', code: 'trop-gros', cause: 'defaut', limite: 8_388_608 });
    expect(ports.vues).toEqual(['defaut : lot : 413 trop-gros : défaut, l’envoi dépasse une limite du site (8388608) : refaire la mesure']);
  });

  it('CLIENT-6 : l’horloge du publieur 6 min en avance : 401 fenetre, réessayer, cause horloge, rendue sans alerte (D67) ; 4 min : accepté', async () => {
    expect(await client({ decalage: 6 * MINUTE }).etat()).toEqual({ conduite: 'reessayer', code: 'fenetre', cause: 'horloge' });
    expect([[...ports.comptes], ports.vues]).toEqual([[], []]);
    expect((await client({ decalage: -4 * MINUTE }).etat()).conduite).toBe('confirmer');
  });

  it('REP-7 (V1-18) : une lecture d’une autre source : 400 source, défaut, alerte configuration', async () => {
    expect(await client({ source: 'une-autre' }).etat()).toEqual({ conduite: 'defaut', code: 'source', cause: 'configuration' });
    expect(ports.vues).toEqual(['configuration : etat : 400 source : défaut, à corriger dans le code ou la configuration']);
  });

  it('REP-2 : la vraie réponse d’etat passe le schéma du publieur : base lue, base en erreur, copie illisible, témoin lu', async () => {
    const c = client();
    const reponses = [await c.etat()];
    writeFileSync(cheminsPublication(SRC, { RECO_DONNEES_DIR: site.dossier }).copie, 'abîmée');
    await site.vider();
    reponses.push(await c.etat());
    expect(reponses.map((r) => r.conduite)).toEqual(['confirmer', 'confirmer']);
    const [lue, erreur] = reponses.map((r) => (r as { valeur: Record<string, unknown> }).valeur);
    expect([lue.temoin, erreur.base, erreur.copie]).toEqual([expect.objectContaining({ classe: 'lu', numero: 41 }), { statut: 'erreur', motif: 'sans-ligne-d-etat' }, { classe: 'illisible' }]);
    // Un champ retiré, ou d'un autre type, dans la vraie réponse : défaut.
    const { buildId: _retire, ...sansBuildId } = lue;
    for (const faux of [sansBuildId, { ...lue, aDepasser: '41' }, { ...lue, base: { ...(lue.base as object), numero: -1 } }, { ...lue, plus: 1 }]) {
      expect(conduiteDe({ action: 'etat' }, 200, faux)).toEqual({ conduite: 'defaut', code: 'hors-schema', cause: 'defaut' });
    }
  });
});
