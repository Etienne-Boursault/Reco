/**
 * Le contrôle du magasin de venus avant le marquage et avant l'envoi d'une remise (plan PR-10 § 4.5, § 4.6 et § 6.1,
 * tranche 11 ; PR10-D11, D20, 24/11/2026), sans base : l'approbation, la préparation et l'export de C sont écrits à la
 * main (F6), le client du site aussi. Le port `controleVignettes` est le vrai `controleDuMagasin` ; le poste
 * (`contexteDuPoste`) ne le pose pas, et ne vérifie rien.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../../src/lib/catalog/plafonds.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { contexteDuPoste } from '../../src/poste/publication.ts';
import type { Client } from '../../src/publieur/client.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { EnvoiImpossible, publier, reprendre } from '../../src/publieur/envoi.ts';
import type { Contexte } from '../../src/publieur/envoi.ts';
import { ajouterApprobation, lireApprobations } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { envoyerRemise } from '../../src/publieur/remise.ts';
import type { EtatLu } from '../../src/publieur/reponses.ts';
import { controleDuMagasin } from '../../src/publieur/vignettes.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { approbationDe, deposerPreparation } from './aidesEnvoi.ts';

const sha = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
const A = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('octets de la vignette de e5')]);
const NOM = 'yt-aaaaaaaaaaa-mq.jpg';
const ID = 'R'.repeat(21) + 'A';
/** L(1) dont l'épisode e5, posé par le lot, désigne la vignette `NOM` aux octets `A`. */
const ARRIVEE: Lignes = { ...L(1), episodes: L(1).episodes.map((e) => (e.guid === 'e5' ? { ...e, vignettes: { mq: { nom: NOM, sha256: sha(A) } } } : e)) };
const MANQUE = `le magasin des vignettes de venus n’a pas 1 vignette(s) intacte(s) : ${NOM} (${sha(A)})`;

let d: string;
let appels: string[];
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'envoi-magasin-'));
  appels = [];
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Range `o` au magasin de `d`, sous son SHA-256 (ou sous `sous`, pour un fichier abîmé). */
function ranger(o: Buffer, sous = sha(o)): void {
  mkdirSync(join(d, 'vignettes'), { recursive: true });
  writeFileSync(join(d, 'vignettes', sous), o);
}

/** La base n° 42 lue par `etat`, sous l'arrivée de la remise (n° 43) : la reprise la voit « avant » (EV-R). */
const LU = {
  base: { statut: 'lue', numero: 42, empreinteEnregistree: point(42, L(0)).empreinte }, aDepasser: 42,
  limites: { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX },
} as unknown as EtatLu;

/** Le client du site : chaque envoi se note et réessaie ; `etat` dit la base n° 42. */
const client = (): Client => ({
  source: SRC, nouvelId: () => ID,
  envoyer: async () => {
    appels.push('envoyer');
    return { conduite: 'reessayer', code: 'injoignable', cause: 'injoignable' };
  },
  etat: async () => ({ conduite: 'confirmer', valeur: LU }),
}) as unknown as Client;
const PORTS = { alertes: { signaler: () => true }, compteurs: { monter: () => 1, causes: () => ({}) } } as unknown as Contexte['ports'];
/** Le dossier des vignettes de venus, d'où le contrôle remplit le magasin (D19, R1.1). */
const DOSSIER_VIGNETTES = (): string => join(d, 'dossier-vignettes');
const venus = (): Contexte => ({ dossier: d, client: client(), ports: PORTS, cleId: 'k', horloge: () => T0 + 1000, controleVignettes: controleDuMagasin(d, DOSSIER_VIGNETTES()) });

/** L'approbation du lot de 41 à `ARRIVEE`, et sa préparation ; rend l'approbation. */
function approuve(): LigneApprobation {
  const corps = lot(L(0), ARRIVEE, point(41, L(0)), [], { approbation: false });
  deposerPreparation(d, corps, ARRIVEE);
  const a = approbationDe(corps, T0) as unknown as LigneApprobation;
  ajouterApprobation(d, a);
  return a;
}
const decision = (a: LigneApprobation): string => lireApprobations(d).filter((l) => l.approbationId === a.approbationId).at(-1)?.decision as string;
const envoiEcrit = (id: string): boolean => existsSync(join(chemins(d).envois, `${id}.json`));

describe('PR10-D11 : avant le marquage, venus vérifie son magasin', () => {
  it('R1.1 : le remède annoncé (le fichier recopié dans le dossier des vignettes, pas au magasin) le range au passage suivant, qui marque et envoie', async () => {
    const a = approuve();
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(MANQUE);
    mkdirSync(DOSSIER_VIGNETTES(), { recursive: true });
    writeFileSync(join(DOSSIER_VIGNETTES(), NOM), A);
    expect((await publier(venus(), a.approbationId)).texte).toBe(`envoi ${a.envoiId} : injoignable, repris à la commande suivante`);
    expect([decision(a), existsSync(join(d, 'vignettes', sha(A))), appels]).toEqual(['utilisee', true, ['envoyer']]);
  });

  it('R2.1 : un fichier du dossier des vignettes qui ne se lit pas (un dossier à son nom) reçoit le remède du fichier, pas celui du magasin', async () => {
    const a = approuve();
    mkdirSync(join(DOSSIER_VIGNETTES(), NOM), { recursive: true });
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(`${MANQUE} : rien n’est marqué ni envoyé, l’approbation reste approuvée (sinon elle expire à 24 h) : le fichier manque dans le dossier des vignettes, ne s’y lit pas (droits), n’a pas les octets de la publication ou n’est pas une image`);
  });

  it('une vignette absente du magasin : EnvoiImpossible qui la nomme, l’approbation reste approuvée, l’envoi reste dans envois/, rien n’est envoyé ; au passage suivant, le fichier rangé, marqué et envoyé', async () => {
    const a = approuve();
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(EnvoiImpossible);
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(`envoi ${a.envoiId} : ${MANQUE} : rien n’est marqué ni envoyé, l’approbation reste approuvée (sinon elle expire à 24 h) : le fichier manque dans le dossier des vignettes, ne s’y lit pas (droits), n’a pas les octets de la publication ou n’est pas une image : le recopier (ou le ranger sous publication/vignettes/<sha256>) ; la reprise suivante (la vérification ou publier) le range au magasin, puis le dépose au site`);
    expect([decision(a), envoiEcrit(a.envoiId), appels]).toEqual(['approuvee', true, []]);

    ranger(A);
    expect((await publier(venus(), a.approbationId)).texte).toBe(`envoi ${a.envoiId} : injoignable, repris à la commande suivante`);
    expect([decision(a), appels]).toEqual(['utilisee', ['envoyer']]);
  });

  it('R1.4 : un magasin qui ne se lit pas (un dossier sous son SHA-256) : le remède dit de réparer les droits ou le disque, pas de recopier le fichier', async () => {
    const a = approuve();
    mkdirSync(join(d, 'vignettes', sha(A)), { recursive: true });
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(/le magasin des vignettes de venus ne se lit pas \(.*EISDIR.*\) : rien n’est marqué ni envoyé, l’approbation reste approuvée \(sinon elle expire à 24 h\) : les droits ou le disque du magasin de venus sont à réparer à la main, recopier le fichier n’y change rien$/);
    expect([decision(a), appels]).toEqual(['approuvee', []]);
  });

  it('une vignette abîmée au magasin (d’autres octets sous son SHA-256) : même arrêt, rien n’est marqué', async () => {
    const a = approuve();
    ranger(Buffer.from('autres octets'), sha(A));
    await expect(publier(venus(), a.approbationId)).rejects.toThrow(MANQUE);
    expect([decision(a), envoiEcrit(a.envoiId), appels]).toEqual(['approuvee', true, []]);
  });

  it('le poste (contexteDuPoste, sans controleVignettes) : le magasin vide, le marquage et l’envoi se font sans contrôle', async () => {
    const a = approuve();
    const ctx = contexteDuPoste({ dossier: d, poste: { cleId: 'k' } as never, ports: PORTS, horloge: () => T0 + 1000 }, client());
    expect('controleVignettes' in ctx).toBe(false);
    expect((await publier(ctx, a.approbationId)).texte).toBe(`envoi ${a.envoiId} : injoignable, repris à la commande suivante`);
    expect([decision(a), appels]).toEqual(['utilisee', ['envoyer']]);
  });
});

describe('PR10-D20 : avant l’envoi d’une remise, venus vérifie son magasin', () => {
  it('premier envoi (envoyerRemise) puis renvoi (le cas remise) : sans le fichier, rien ne part, l’envoi reste dans envois/, « remise en attente » ; le fichier rangé, il part', async () => {
    mkdirSync(dirname(chemins(d).exportDe(41)), { recursive: true });
    writeFileSync(chemins(d).exportDe(41), ecrireExport(ARRIVEE).compresse);
    const attente = { confirme: false, texte: `envoi ${ID} : remise en attente : ${MANQUE} ; rien n’est envoyé, la vérification la reprend` };
    expect(await envoyerRemise(venus(), point(41, ARRIVEE), new Map(), LU)).toEqual(attente);
    expect([envoiEcrit(ID), appels]).toEqual([true, []]);

    const juge = { jugerRemise: () => ({ faire: 'renvoyer' as const, pourquoi: 'le site est encore à remettre', compte: false }) };
    expect(await reprendre({ ...venus(), ...juge })).toEqual({ envoiId: ID, fin: attente });
    expect([envoiEcrit(ID), appels]).toEqual([true, []]);

    mkdirSync(DOSSIER_VIGNETTES(), { recursive: true });
    writeFileSync(join(DOSSIER_VIGNETTES(), NOM), A); // R2.2 : recopié dans le dossier des vignettes, pas rangé au magasin : la reprise le range
    expect((await reprendre({ ...venus(), ...juge }))?.fin.texte).toBe(`envoi ${ID} : injoignable, repris à la commande suivante`);
    expect(appels).toEqual(['envoyer']);
  });
});
