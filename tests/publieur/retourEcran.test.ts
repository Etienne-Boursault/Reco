/**
 * « Revenir à la n° n », côté publieur (plan PR-07b § 1.7, § 3.13 T-RETOUR et § 5.7 ; PR-07b-7, tranche 7.1, 23/11 ; PR07v-D109,
 * DV-07v-4 A) : RETOUR-1, par l'écoute : `/retour { numero: 41 }` lance `preparer retour:41`, dont la ligne `preparee` a
 * l'arrivée n° 43 de l'empreinte de la 41 et dit le retrait renouvelé de e5, que le retour fait revenir ; `/ecran { vue }` en
 * montre la vue, e5 en tête ; T-RETOUR côté publieur : R1 (n = C), R2 (inconnu), R3 (export absent) sont des refus nommés.
 * Le lanceur de l'écoute est un double qui joue la ligne du fils par `principal`, dans le processus ; le site, un `fetch` qui
 * ne sert qu'`etat`. La publication de la n° 43 contre le site est RETOUR-V (`preparerRetour.test.ts`, avec la base).
 */
import { rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecouter } from '../../src/publieur/ecoute.ts';
import type { Fils, ResultatFils } from '../../src/publieur/lanceur.ts';
import { principal } from '../../src/publieur/principal.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';
import { dossierDeRetour, fetchEtat } from './aidesRecuperer.ts';
import { ecrireCle } from './siteDeTest.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const E5 = 'épisode e5 retiré que le retour n° 43 fait revenir : retiré de nouveau à sa confirmation (retrait renouvelé)';
type Json = Record<string, unknown>;
let d: string;
let serveur: Server;
let poster: (chemin: string, corps: unknown) => Promise<{ statut: number; ligne: Json }>;

beforeEach(async () => {
  d = dossierDeRetour();
  const cle = ecrireCle(join(d, '..'), 'venus');
  const env = {
    RECO_PUBLICATION: '1', RECO_PUBLICATION_URL: 'http://127.0.0.1:9', RECO_PUBLICATION_CLE_ID: 'venus-2026-11', RECO_PUBLICATION_CLE_FICHIER: cle.fichier,
    RECO_PUBLICATION_PHRASE_FICHIER: cle.phrase, RECO_PUBLICATION_DOSSIER: d, RECO_PUBLICATION_CONTENU: join(d, '..', 'editorial'),
  };
  /** Le fils joué par `principal` : son argv après le préfixe du lanceur (`flock … script`), son environnement, le verrou posé par `env`. */
  const lancer = async (fils: Fils): Promise<ResultatFils> => {
    const sortie: string[] = [];
    const code = await principal(fils.argv.slice(11), { env: { ...fils.env, RECO_PUBLICATION_VERROU: '1' }, sortie: (l) => void sortie.push(l), erreur: () => undefined, horloge: () => T0, fetch: fetchEtat(42, L(0)) });
    return { etat: 'fini', code, signal: null, stdout: sortie.map((l) => `${l}\n`).join('') };
  };
  const conf = { port: 0, jeton: JETON, source: 'un', sortieChaine: join(d, '..', 'output'), dossier: d, publicationCoupee: false };
  serveur = await ecouter(conf, { env, journal: () => undefined, lancer });
  const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  poster = async (chemin, corps) => {
    const r = await fetch(`${url}${chemin}`, { method: 'POST', body: JSON.stringify(corps), headers: { authorization: `Bearer ${JETON}` } });
    return { statut: r.status, ligne: JSON.parse(await r.text()) as Json };
  };
});
afterEach(async () => {
  serveur.closeAllConnections();
  await new Promise((r) => serveur.close(r));
  rmSync(join(d, '..'), { recursive: true, force: true });
});

describe('RETOUR-1 (côté publieur) : « Revenir à la n° 41 » par l’écoute', () => {
  it('R4 : /retour prépare le retour (n° 43, l’empreinte de la 41, e5 renouvelé) ; /ecran en montre la vue, e5 en tête', async () => {
    const r = await poster('/retour', { numero: 41 });
    expect([r.statut, r.ligne.commande, r.ligne.code, r.ligne.issue]).toEqual([200, 'preparer', 0, 'preparee']);
    const resume = r.ligne.donnees as Json;
    expect([resume.type, resume.motif, resume.depart, resume.arrivee, resume.renouvellement]).toEqual(['complet', 'retour', point(42, L(0)), point(43, L(1)), [E5]]);
    expect(point(41, L(1)).empreinte).toBe((resume.arrivee as Json).empreinte);
    const e = await poster('/ecran', { vue: resume.preparation });
    const vue = e.ligne.vue as Json;
    expect([e.statut, vue.issue, (vue.donnees as Json).motif, (vue.donnees as Json).enTete]).toEqual([200, 'lu', 'retour', { caduques: [], reapparitions: [], renouvellement: [E5], enAttente: [] }]);
  });

  it.each([
    ['R1 : n = C', 42, 'le n° 42 est la publication en ligne : un retour revient à une publication antérieure : rien n’est préparé'],
    ['R2 : n inconnu', 7, 'le n° 7 n’est pas une publication connue de venus : rien n’est préparé'],
    ['R2 : n > C', 50, 'le n° 50 n’est pas une publication connue de venus : rien n’est préparé'],
  ])('%s : un refus nommé, code 1, rien de préparé', async (_n, numero, refus) => {
    const r = await poster('/retour', { numero });
    expect([r.statut, r.ligne.issue, r.ligne.code, r.ligne.donnees]).toEqual([200, 'refus', 1, { refus }]);
  });

  it('R3 : l’export de n absent : un refus qui le nomme', async () => {
    rmSync(join(d, 'exports', '41.export.gz'));
    const r = await poster('/retour', { numero: 41 });
    expect([r.ligne.issue, r.ligne.donnees]).toEqual(['refus', { refus: '41.export.gz absent : rien n’est préparé' }]);
  });
});
