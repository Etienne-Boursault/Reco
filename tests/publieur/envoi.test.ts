/**
 * L'envoi contre le site de test (plan PR-07v § 7.2, PR07v-D28) : CORPS-1, EXPIR-1, CONFIRM-A,
 * PUB-1, PUB-2, et l'abandon qui dit le `detail` du site (T2-3 de la revue de 07v-1, D76). Les
 * horloges sont injectées : celle du site, que le publieur lit aussi (F15). Sauté sans base de test.
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { publier } from '../../src/publieur/envoi.ts';
import { cheminsPublication } from '../../src/server/catalogue/donneesSite.ts';
import { L } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { bancEnvoi, fichiers, refus } from './aidesEnvoi.ts';
import type { BancEnvoi, Garde } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

const HEURE = 3_600_000;
const panne = (): never => { throw new TypeError('fetch failed'); };

describe.runIf(BASE)('L’envoi contre le site de test', () => {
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

  it('CORPS-1 : le corps écrit porte l’approbation projetée, et le site l’applique : publication confirmée, export et ligne écrits', async () => {
    const a = b.approuver();
    expect(await publier(b.ctx(), a.approbationId)).toEqual({ confirme: true, texte: 'publication n° 42 confirmée' });
    const corps = JSON.parse(gunzipSync(readFileSync(join(b.dossier, 'envois', 'faits', `${a.envoiId}.corps.gz`))).toString('utf8'));
    expect(corps.approbation).toEqual({ approbationId: a.approbationId, le: a.le, methode: 'ui', base: a.base, apres: a.apres, lotSha256: a.lotSha256, resume: a.resume });
    expect([b.requetes(a.envoiId), b.decisions(a.approbationId), b.resultats(), b.lieu(a.envoiId)]).toEqual([['ok applique'], ['approuvee', 'utilisee'], ['42 applique'], 'faits']);
    expect(readFileSync(join(b.dossier, 'exports', '42.export.gz'))).toEqual(readFileSync(join(b.dossier, 'preparations', `41-${a.lotSha256.slice(0, 12)}`, 'construit', 'export.gz')));
    expect(b.ports.vues).toEqual(['publication : publication n° 42 en ligne, envoyée par venus-2026-11']);
    // D81 : les trois fichiers de l'envoi, l'export compris, déplacés ensemble ; rien ne reste dans envois/.
    expect([fichiers(join(b.dossier, 'envois')), fichiers(join(b.dossier, 'envois', 'faits'))]).toEqual([['faits'], ['.corps.gz', '.export.gz', '.json'].map((s) => `${a.envoiId}${s}`)]);
    // Publier de nouveau : EV3, rien n'est renvoyé.
    expect(await publier(b.ctx(), a.approbationId)).toEqual({ confirme: true, texte: `envoi ${a.envoiId} (EV3) : confirmé` });
    expect(b.requetes(a.envoiId)).toEqual(['ok applique']);
  });

  it('EXPIR-1 : à 24 h exactement, le premier envoi part', async () => {
    const a = b.approuver({ le: site.horloge.maintenant() - 24 * HEURE });
    await publier(b.ctx(), a.approbationId);
    expect(b.requetes(a.envoiId)).toHaveLength(1);
  });

  it('EXPIR-1 : à 24 h + 1 ms, ou 5 min + 1 ms dans l’avenir : ligne expiree, aucun appel au site, alerte ; publier de nouveau : EV4', async () => {
    for (const le of [site.horloge.maintenant() - 24 * HEURE - 1, site.horloge.maintenant() + 5 * 60_000 + 1]) {
      const a = b.approuver({ le });
      expect(await publier(b.ctx(), a.approbationId)).toEqual({ confirme: false, texte: `envoi ${a.envoiId} (EV0) : approbation expirée, rien n’est envoyé` });
      expect([b.requetes(a.envoiId), b.decisions(a.approbationId), b.lieu(a.envoiId)]).toEqual([[], ['approuvee', 'expiree'], 'absent']);
      expect((await publier(b.ctx(), a.approbationId)).texte).toBe(`envoi ${a.envoiId} (EV4) : abandonné : une nouvelle approbation est demandée`);
    }
    expect(b.ports.vues.map((v) => v.split(' : ')[0])).toEqual(['approbation', 'approbation']);
    expect(b.ports.vues[0]).toMatch(/expirée, jamais envoyée : une nouvelle approbation est demandée$/);
  });

  it('EXPIR-1 : à 5 min exactement dans l’avenir, le premier envoi part', async () => {
    const a = b.approuver({ le: site.horloge.maintenant() + 5 * 60_000 });
    await publier(b.ctx(), a.approbationId);
    expect(b.requetes(a.envoiId)).toHaveLength(1);
  });

  it('CONFIRM-A (R-4) : la copie du site impossible à écrire : confirmé, et une alerte copie de plus', async () => {
    const copie = cheminsPublication(SRC, { RECO_DONNEES_DIR: site.dossier }).copie;
    rmSync(copie, { force: true });
    mkdirSync(join(copie, 'un-dossier-a-la-place'), { recursive: true }); // le renommage sur un dossier non vide échoue
    const a = b.approuver();
    expect((await publier(b.ctx(), a.approbationId)).confirme).toBe(true);
    expect([b.resultats(), b.ports.vues.map((v) => v.split(' : ')[0])]).toEqual([['42 applique'], ['publication', 'copie']]);
    rmSync(copie, { recursive: true, force: true });
  });

  it('CONFIRM-A (R-4) : un instantané refusé (la réponse du site réécrite) : confirmé, une alerte instantane de plus', async () => {
    const a = b.approuver();
    const reecrire = async (action: string, suivant: () => Promise<Response>) => {
      if (action !== 'lot') return undefined;
      const r = (await (await suivant()).json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...r, instantane: 'refuse' }), { status: 200 });
    };
    expect((await publier(b.ctx({ garde: reecrire }), a.approbationId)).confirme).toBe(true);
    expect(b.ports.vues.map((v) => v.split(' : ')[0])).toEqual(['publication', 'instantane']);
    expect(b.ports.vues[1]).toBe('instantane : publication n° 42 : le site n’a pas pris son instantané ; la publication reste confirmée');
  });

  it('CONFIRM-A (R-4 de la revue 1 de 07v-2, D84) : confirmé par etat, la réponse perdue : la copie et l’instantané d’etat jugés à l’arrivée', async () => {
    const reponsePerdue: Garde = async (action, suivant) => {
      if (action === 'lot') await suivant();
      throw new TypeError('fetch failed');
    };
    const copie = cheminsPublication(SRC, { RECO_DONNEES_DIR: site.dossier }).copie;
    rmSync(copie, { force: true });
    mkdirSync(join(copie, 'un-dossier-a-la-place'), { recursive: true });
    const a = b.approuver();
    await publier(b.ctx({ garde: reponsePerdue }), a.approbationId);
    rmSync(copie, { recursive: true, force: true });
    expect([(await publier(b.ctx(), a.approbationId)).confirme, b.requetes(a.envoiId)]).toEqual([true, ['ok applique']]);
    expect(b.ports.vues.map((v) => v.split(' : ')[0])).toEqual(['publication', 'copie']);
    // Une autre publication, son instantané resté en arrière dans etat (la réponse d'etat réécrite).
    await site.reinitialiser();
    b = bancEnvoi(site);
    const c = b.approuver();
    await publier(b.ctx({ garde: reponsePerdue }), c.approbationId);
    const sansInstantane: Garde = async (action, suivant) => {
      if (action !== 'etat') return undefined;
      const r = (await (await suivant()).json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...r, instantane: null }), { status: 200 });
    };
    expect((await publier(b.ctx({ garde: sansInstantane }), c.approbationId)).confirme).toBe(true);
    expect(b.ports.vues.map((v) => v.split(' : ')[0])).toEqual(['publication', 'instantane']);
  });

  it('PUB-1 : « venus ne republie jamais tel quel » : une publication du poste passée avant, 409 depart, EV4, aucune seconde requête', async () => {
    const a = b.approuver();
    await site.restaurer(L(2), 42);
    expect(await publier(b.ctx(), a.approbationId)).toEqual({ confirme: false, texte: `approbation ${a.approbationId} abandonnée (abandonner depart) : une nouvelle approbation est demandée` });
    expect([b.requetes(a.envoiId), b.resultats(), b.lieu(a.envoiId)]).toEqual([['refus depart'], ['42 depart'], 'faits']);
    await publier(b.ctx(), a.approbationId);
    expect(b.requetes(a.envoiId)).toEqual(['refus depart']);
    expect(b.ports.vues).toEqual([`abandon : approbation ${a.approbationId} abandonnée (abandonner depart) : une nouvelle approbation est demandée`]);
  });

  it('PUB-2 : un seul envoi en cours : un second publier refuse tant que le premier n’est ni en EV3 ni en EV4', async () => {
    const a = b.approuver();
    const c = b.approuver();
    expect((await publier(b.ctx({ garde: panne }), a.approbationId)).confirme).toBe(false);
    expect(await publier(b.ctx({ garde: panne }), c.approbationId)).toEqual({ confirme: false, texte: `l’envoi ${a.envoiId} n’est pas terminé : publier attend qu’il soit confirmé ou abandonné (D9)` });
    expect([b.decisions(c.approbationId), b.lieu(c.envoiId)]).toEqual([['approuvee'], 'absent']);
    // Le site revenu : la reprise confirme le premier, puis le second part, sur un départ que le site n'a plus.
    expect((await publier(b.ctx(), c.approbationId)).texte).toMatch(/abandonnée \(abandonner depart\)/);
    expect(b.resultats()).toEqual(['42 applique', '42 depart']);
  });

  it('T2-3, D76 : un défaut (400 schema) : EV4, et l’alerte d’abandon dit le détail du site', async () => {
    const a = b.approuver();
    const schema = (action: string) => (action === 'lot' ? refus(400, { erreur: 'schema', detail: ['changements.0 : un champ inconnu'] }) : undefined);
    const f = await publier(b.ctx({ garde: schema }), a.approbationId);
    expect(f.texte).toBe(`approbation ${a.approbationId} abandonnée (defaut schema) ; détail du site : changements.0 : un champ inconnu : une nouvelle approbation est demandée`);
    expect([b.resultats(), b.lieu(a.envoiId), b.ports.vues.map((v) => v.split(' : ')[0])]).toEqual([['42 schema'], 'faits', ['defaut', 'abandon']]);
  });

  it('approbation inconnue du registre : rien n’est écrit, aucun appel', async () => {
    const a = b.approuver();
    const appels: string[] = [];
    const compter: Garde = (action) => void appels.push(action);
    expect(await publier(b.ctx({ garde: compter }), 'Axxxxxxxxxxxxxxxxxxxx0A')).toEqual({ confirme: false, texte: 'approbation Axxxxxxxxxxxxxxxxxxxx0A inconnue du registre' });
    // R-13 de la revue 1 : ni requête, ni envoi écrit, ni ligne de plus au registre.
    expect([appels, fichiers(join(b.dossier, 'envois')), b.decisions(a.approbationId), b.resultats()]).toEqual([[], [], ['approuvee'], []]);
  });
});
