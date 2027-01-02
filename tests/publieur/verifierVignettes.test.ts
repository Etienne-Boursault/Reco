/**
 * La vérification de venus et les vignettes (plan PR-10 § 4.5 et § 6.1, tranche 12 ; PR10-D12, D20, 24/11/2026), sans
 * base : les réponses d'`etat` sont écrites ici (F6), le client du site aussi ; le magasin est un vrai dossier, et
 * `controleVignettes` le vrai `controleDuMagasin`, comme `principal` le pose. Le site est vide (base n° 0), venus n'a
 * aucune publication confirmée : chaque vérification est en V2, sauf celles qui jouent V0b.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { lireConditions } from '../../src/publieur/alertes.ts';
import type { Client } from '../../src/publieur/client.ts';
import { EnvoiImpossible, fichier, publier } from '../../src/publieur/envoi.ts';
import { ajouterApprobation } from '../../src/publieur/registres.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { SCHEMA_ETAT } from '../../src/publieur/reponses.ts';
import type { EtatLu, Issue } from '../../src/publieur/reponses.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import type { ContexteVerifier } from '../../src/publieur/verifier.ts';
import { avecVignettes, controleDuMagasin } from '../../src/publieur/vignettes.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { approbationDe, deposerPreparation } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';
import type { PortsDeTest } from './portsDeTest.ts';

// Le SHA-256 se calcule ici par node:crypto, jamais par le module testé (F6).
const sha = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
const A = Buffer.from('octets de a');
const X = Buffer.from('octets de x');
const v = (nom: string, o: Buffer): { nom: string; sha256: string } => ({ nom, sha256: sha(o) });
const NA = 'yt-aaaaaaaaaab-mq.jpg';
const NX = 'yt-xxxxxxxxxxx-mq.jpg';
const LIM = 8_388_608;
const MIN = 60_000;

/** Une réponse d'`etat` du site vide, au modèle de venus ; `plus` la change. */
function etat(vignettesAbsentes: EtatLu['vignettesAbsentes'], plus: Record<string, unknown> = {}): EtatLu {
  return SCHEMA_ETAT.parse({
    v: 1, source: SRC, modele: MODELE, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
    base: { statut: 'lue', numero: 0, empreinteEnregistree: EMPREINTE_VIDE, empreinteRecalculee: EMPREINTE_VIDE, modele: 1, publieLe: 'x', paquetMax: 2 * LIM },
    colonnesEnDesaccord: { nombre: 0, exemples: [] }, instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' }, service: { etat: 'ok', causes: [] },
    limites: { compresse: LIM, decompresse: 4 * LIM, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false, vignettesAbsentes, ...plus,
  });
}

const VIGN = (n: number): string => `le site a signalé ${n} vignette(s) absente(s) de la publication qu’il sert : venus les dépose depuis son magasin à chaque vérification, jusqu’à ce qu’il n’en manque plus`;
const SUITE_MAG = 'la publication servie par le site ou un envoi en cours en a besoin, et rien ne part sans elles (une remise attend sans fin, même celle d’une publication préparée avant PR-10, dont le magasin n’a jamais eu les octets) : le fichier manque dans le dossier des vignettes, ne s’y lit pas (droits), n’a pas les octets de la publication ou n’est pas une image : le recopier (ou le ranger sous publication/vignettes/<sha256>) ; la reprise suivante (la vérification ou publier) le range au magasin, puis le dépose au site';
const MAG = (...l: { nom: string; sha256: string }[]): string => `le magasin des vignettes de venus n’a pas ${l.length} vignette(s) intacte(s) : ${l.map((x) => `${x.nom} (${x.sha256})`).join(', ')} : ${SUITE_MAG}`;

let d: string;
let appels: string[];
let lu: EtatLu;
let t: number;
let ports: PortsDeTest;
let erreurs: string[];
beforeEach(() => {
  erreurs = [];
  d = mkdtempSync(join(tmpdir(), 'verifier-vignettes-'));
  appels = [];
  t = T0;
  ports = portsDeTest();
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Range `o` au magasin de `d`, sous son SHA-256. */
function ranger(o: Buffer): void {
  mkdirSync(join(d, 'vignettes'), { recursive: true });
  writeFileSync(join(d, 'vignettes', sha(o)), o);
}

const INJOIGNABLE: Issue = { conduite: 'reessayer', code: 'injoignable', cause: 'injoignable' };
/** Le client du site : `etat` rend `lu` ; chaque envoi rend `envoi` ; chaque dépôt se note dans `appels` et se confirme. */
const client = (envoi: () => Issue = () => INJOIGNABLE): Client => ({
  source: SRC, nouvelId: () => 'R'.repeat(21) + 'A',
  etat: async () => ({ conduite: 'confirmer', valeur: lu }),
  envoyer: async () => envoi(),
  deposer: async (o: Buffer) => {
    appels.push(`deposer ${o.toString()}`);
    return { conduite: 'confirmer', valeur: { resultat: 'deposee', sha256: sha(o) } };
  },
}) as unknown as Client;
const ctx = (c: Client): ContexteVerifier => ({ dossier: d, client: c, ports, cleId: 'k', horloge: () => t, controleVignettes: controleDuMagasin(d, join(d, 'dossier-vignettes')), url: 'https://reco.test', ecrire: (l) => void erreurs.push(l) });

/** Une vérification, dix minutes après la précédente, `etat` à `e` ; rend les alertes qu'elle a dites, `garder` filtrant. */
async function passe(e: EtatLu, c = client(), garder = (_: string): boolean => true): Promise<string[]> {
  lu = e;
  t += 10 * MIN;
  ports.vues.length = 0;
  await verifier(ctx(c));
  return ports.vues.filter(garder);
}
const lesVignettes = (x: string): boolean => /^(vignettes|magasin) : /.test(x);

const NOM = 'yt-aaaaaaaaaaa-mq.jpg';
/** L(1) dont l'épisode e5, posé par le lot, désigne la vignette `NOM` aux octets `A`. */
const ARRIVEE: Lignes = { ...L(1), episodes: L(1).episodes.map((e) => (e.guid === 'e5' ? { ...e, vignettes: { mq: { nom: NOM, sha256: sha(A) } } } : e)) };
/** L'approbation du lot de 41 à `ARRIVEE`, et sa préparation. */
function approuve(): LigneApprobation {
  const corps = lot(L(0), ARRIVEE, point(41, L(0)), [], { approbation: false });
  deposerPreparation(d, corps, ARRIVEE);
  const a = approbationDe(corps, T0) as unknown as LigneApprobation;
  ajouterApprobation(d, a);
  return a;
}

describe('PR10-D12 : la vérification dépose les absentes que etat liste, et la condition vignettes', () => {
  it('liste → dépôt et condition ; même liste → dépôt, sans alerte ; plus longue → alerte ; plus courte → rien ; { nombre: 0 } → « terminé »', async () => {
    ranger(A);
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, A)] }))).toEqual([`vignettes : ${VIGN(1)}`]);
    expect(appels).toEqual(['deposer octets de a']);
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, A)] }))).toEqual([]);
    expect(appels).toEqual(['deposer octets de a', 'deposer octets de a']);
    // x n'est pas au magasin : la vérification dépose les autres, et la condition magasin le nomme.
    expect(await passe(etat({ nombre: 2, absentes: [v(NA, A), v(NX, X)] }))).toEqual([`vignettes : ${VIGN(2)}`, `magasin : ${MAG(v(NX, X))}`]);
    expect(appels).toEqual(['deposer octets de a', 'deposer octets de a', 'deposer octets de a']);
    // Plus courte (des dépôts coupés par un 429) : ni alerte, ni texte changé.
    expect(await passe(etat({ nombre: 1, absentes: [v(NX, X)] }))).toEqual([]);
    expect(appels).toHaveLength(3);
    // Point 1 de la tranche : { nombre: 0, absentes: [] }, que le site ne rend jamais, vaut null.
    expect(await passe(etat({ nombre: 0, absentes: [] }))).toEqual([`magasin : terminé : ${MAG(v(NX, X))}`, `vignettes : terminé : ${VIGN(2)}`]); // dans l’ordre de conditions.json
    expect(appels).toHaveLength(3);
  });

  it('R2.2 : le fichier recopié dans le dossier des vignettes (absent du magasin) est rangé par la vérification : la condition magasin n’est pas dite, et le dépôt au site suit à la vérification d’après', async () => {
    const J = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('octets de j')]);
    mkdirSync(join(d, 'dossier-vignettes'));
    writeFileSync(join(d, 'dossier-vignettes', NA), J);
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, J)] }))).toEqual([`vignettes : ${VIGN(1)}`]);
    expect(existsSync(join(d, 'vignettes', sha(J)))).toBe(true);
    expect(appels).toEqual([]);
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, J)] }))).toEqual([]);
    expect(appels).toEqual([`deposer ${J.toString()}`]);
  });

  it('sous V0b (le site à un autre modèle), ni dépôt, ni alerte, ni « terminé » : la condition reste dite jusqu’à une ligne jugée', async () => {
    ranger(A);
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, A)] }))).toEqual([`vignettes : ${VIGN(1)}`]);
    expect(await passe(etat({ nombre: 3, absentes: [v(NA, A)] }, { modele: 3 }), client(), lesVignettes)).toEqual([]);
    expect(await passe(etat(null, { modele: 3 }), client(), lesVignettes)).toEqual([]);
    expect(appels).toEqual(['deposer octets de a']);
    expect(await passe(etat(null))).toEqual([`vignettes : terminé : ${VIGN(1)}`]);
  });
});

describe('PR10-D20 : la condition magasin de la vérification', () => {
  it('un envoi en cours dont la vignette manque au magasin, le site vide (vignettesAbsentes null) : nommée une fois ; le fichier rangé, « terminé »', async () => {
    const a = approuve();
    await expect(publier({ ...ctx(client()), horloge: () => T0 + 1000 }, a.approbationId)).rejects.toThrow(EnvoiImpossible);
    expect(await passe(etat(null), client(), lesVignettes)).toEqual([`magasin : ${MAG(v(NOM, A))}`]);
    expect(await passe(etat(null), client(), lesVignettes)).toEqual([]);
    ranger(A);
    expect(await passe(etat(null), client(), lesVignettes)).toEqual([`magasin : terminé : ${MAG(v(NOM, A))}`]);
  });

  it('F4 : un envoi en cours dont le corps est abîmé : ses vignettes ne comptent pas, le journal d’erreurs le dit, la vérification continue', async () => {
    const a = approuve();
    await expect(publier({ ...ctx(client()), horloge: () => T0 + 1000 }, a.approbationId)).rejects.toThrow(EnvoiImpossible);
    writeFileSync(fichier(ctx(client()), 'envois', a.envoiId, '.corps.gz'), 'abîmé');
    expect(await passe(etat(null), client(), lesVignettes)).toEqual([]);
    expect(erreurs).toHaveLength(1);
    expect(erreurs[0].startsWith(`[publieur] vérification : les vignettes de l’envoi ${a.envoiId} ne se lisent pas pour la condition magasin (envoi ${a.envoiId} : son corps écrit est abîmé`)).toBe(true);
  });

  it('F4 : un envoi en cours dont la lecture lève une erreur d’un autre type (un dossier à la place du corps : EISDIR) : elle ressort de la vérification, rien n’est avalé', async () => {
    ranger(A);
    const a = approuve();
    await publier({ ...ctx(client()), horloge: () => T0 + 1000 }, a.approbationId);
    // La reprise lit le corps (renvoi : le site est injoignable) ; c'est ensuite que la condition magasin le relit, devenu un dossier.
    const f = fichier(ctx(client()), 'envois', a.envoiId, '.corps.gz');
    const casse = client(() => {
      rmSync(f);
      mkdirSync(f);
      return INJOIGNABLE;
    });
    await expect(passe(etat(null), casse, lesVignettes)).rejects.toThrow(/EISDIR/);
    expect(erreurs.filter((l) => l.includes('condition magasin'))).toEqual([]);
  });

  it('point 2 de la tranche : la cause vignettes-absentes du décorateur, trois vérifications de suite, pendant que la condition magasin dit le même manque : une seule alerte, la condition', async () => {
    ranger(A);
    const a = approuve();
    expect((await publier({ ...ctx(client()), horloge: () => T0 + 1000 }, a.approbationId)).texte).toBe(`envoi ${a.envoiId} : injoignable, repris à la commande suivante`);
    rmSync(join(d, 'vignettes', sha(A))); // marqué, puis le fichier perdu au magasin : le renvoi passe par le décorateur
    const deco = avecVignettes(client(() => ({ conduite: 'deposer', code: 'vignettes-absentes', nombre: 1, absentes: [v(NOM, A)] })), d);
    expect(await passe(etat(null), deco)).toEqual([`magasin : ${MAG(v(NOM, A))}`]);
    expect(await passe(etat(null), deco)).toEqual([]);
    expect(await passe(etat(null), deco)).toEqual([]);
    expect(ports.comptes.has('vignettes-absentes')).toBe(false);
  });
});

describe('MENAGE-D1 (P-1, 25/11/2026) : la condition magasin de bout en bout', () => {
  it('trois vignettes manquent ; une rangée à la main : la vérification la dépose, sans alerte nouvelle ; la condition garde son texte et son nombre', async () => {
    const B = Buffer.from('octets de b');
    const NB = 'yt-bbbbbbbbbbb-mq.jpg';
    const absentes = [v(NA, A), v(NB, B), v(NX, X)];
    expect(await passe(etat({ nombre: 3, absentes }))).toEqual([`vignettes : ${VIGN(3)}`, `magasin : ${MAG(...absentes)}`]);
    ranger(A);
    expect(await passe(etat({ nombre: 3, absentes }))).toEqual([]);
    expect(appels).toEqual(['deposer octets de a']);
    expect(lireConditions(d).magasin).toStrictEqual({ cause: 'magasin', texte: MAG(...absentes), nombre: 3 });
  });

  it('le magasin illisible (un dossier sous le SHA-256) : la condition est dite sans nombre, et conditions.json se relit par lireConditions sans lever', async () => {
    mkdirSync(join(d, 'vignettes', sha(A)), { recursive: true });
    const vues = await passe(etat({ nombre: 1, absentes: [v(NA, A)] }), client(), (x) => x.startsWith('magasin : '));
    expect(vues).toHaveLength(1);
    expect(vues[0]).toMatch(/^magasin : le magasin des vignettes de venus ne se lit pas \(.*EISDIR.* : les droits ou le disque du magasin de venus sont à réparer à la main, recopier le fichier n’y change rien$/);
    expect(lireConditions(d).magasin).toStrictEqual({ cause: 'magasin', texte: vues[0].slice('magasin : '.length) });
    expect(await passe(etat({ nombre: 1, absentes: [v(NA, A)] }))).toEqual([]);
  });
});
