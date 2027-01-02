/**
 * Le décorateur `avecVignettes` du client de venus (plan PR-10 § 4.5 et § 6.1, tranche 11 ; PR10-D10, D18, 24/11/2026),
 * sans base : sur la conduite `deposer`, il lit chaque fichier listé au magasin, le dépose, l'attente injectée entre deux
 * dépôts, puis renvoie le même envoi une fois ; tout arrêt rend `reessayer`. Le client du site est écrit à la main, et le
 * magasin est un vrai dossier (F6, F15 : aucune attente réelle).
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client, Envoi } from '../../src/publieur/client.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { envoyer, EnvoiImpossible } from '../../src/publieur/envoi.ts';
import type { Contexte, EnvoiEcrit } from '../../src/publieur/envoi.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import type { Issue, ResultatDepot } from '../../src/publieur/reponses.ts';
import { avecVignettes, controleDuMagasin, deposerAbsentes } from '../../src/publieur/vignettes.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';

// Le SHA-256 se calcule ici par node:crypto, jamais par le module testé (F6).
const sha = (o: Uint8Array): string => createHash('sha256').update(o).digest('hex');
const A = Buffer.from('octets de a');
const B = Buffer.from('octets de b');
const C = Buffer.from('octets de c');
const absente = (nom: string, o: Buffer): { nom: string; sha256: string } => ({ nom, sha256: sha(o) });
const DEPOSER = (liste: { nom: string; sha256: string }[], nombre = liste.length): Issue => ({ conduite: 'deposer', code: 'vignettes-absentes', nombre, absentes: liste });
const CONFIRME: Issue = { conduite: 'confirmer', valeur: { resultat: 'applique', numero: 43, empreinte: 'e', copie: 'ecrite' } };
const ENVOI = { action: 'lot', envoiId: 'x' } as unknown as Envoi;

let d: string;
let journal: string[];
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'avec-vignettes-'));
  journal = [];
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Range `o` au magasin de `d`, sous son SHA-256. */
function ranger(...os: Buffer[]): void {
  mkdirSync(join(d, 'vignettes'), { recursive: true });
  for (const o of os) writeFileSync(join(d, 'vignettes', sha(o)), o);
}

/** Un client du site : `envois` rend ses issues dans l'ordre, `depots` celles des dépôts ; chaque appel se note dans `journal`. */
function faux(envois: Issue[], depots: Issue<ResultatDepot>[] = []): Client {
  return {
    source: 'un',
    envoyer: async () => {
      journal.push('envoyer');
      return envois.shift() as Issue;
    },
    deposer: async (o: Buffer) => {
      journal.push(`deposer ${o.toString()}`);
      return depots.shift() ?? { conduite: 'confirmer', valeur: { resultat: 'deposee', sha256: sha(o) } };
    },
  } as unknown as Client;
}
const attendre = async (ms: number): Promise<void> => {
  journal.push(`attendre ${ms}`);
};

describe('PR10-D10 : avecVignettes dépose les absentes, puis renvoie le même envoi', () => {
  it('deposer : chaque fichier lu au magasin et déposé, 600 ms d’attente entre deux dépôts, puis l’issue du renvoi', async () => {
    ranger(A, B);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A), absente('b.jpg', B)]), CONFIRME]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual(CONFIRME);
    expect(journal).toEqual(['envoyer', 'deposer octets de a', 'attendre 600', 'deposer octets de b', 'envoyer']);
  });

  it('sans attente donnée, le second dépôt attend 600 ms de l’horloge (simulée)', async () => {
    ranger(A, B);
    vi.useFakeTimers();
    try {
      const fin = avecVignettes(faux([DEPOSER([absente('a.jpg', A), absente('b.jpg', B)]), CONFIRME]), d).envoyer(ENVOI);
      await vi.advanceTimersByTimeAsync(599);
      expect(journal).toEqual(['envoyer', 'deposer octets de a']);
      await vi.advanceTimersByTimeAsync(1);
      expect(await fin).toEqual(CONFIRME);
      expect(journal).toEqual(['envoyer', 'deposer octets de a', 'deposer octets de b', 'envoyer']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('une autre issue que deposer passe telle quelle, sans dépôt', async () => {
    const expiree: Issue = { conduite: 'abandonner', code: 'approbation-expiree' };
    expect(await avecVignettes(faux([expiree]), d, attendre).envoyer(ENVOI)).toEqual(expiree);
    expect(journal).toEqual(['envoyer']);
  });

  it('un second deposer au renvoi : reessayer, sans nouveau dépôt ni troisième envoi', async () => {
    ranger(A);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A)]), DEPOSER([absente('a.jpg', A)], 7)]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual({
      conduite: 'reessayer', cause: 'vignettes-absentes', code: 'vignettes-absentes : 1 déposée(s), 0 déjà sur le site, sur 1 fichier(s) listé(s) ; le site en dit encore 7 absente(s) au renvoi',
    });
    expect(journal).toEqual(['envoyer', 'deposer octets de a', 'envoyer']);
  });

  it('un dépôt en 429 rythme : arrêt, reessayer de cause rythme, le reste non déposé et le renvoi non fait', async () => {
    ranger(A, B);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A), absente('b.jpg', B)])], [{ conduite: 'reessayer', code: 'rythme', cause: 'rythme' }]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual({
      conduite: 'reessayer', cause: 'rythme', code: 'vignettes-absentes : 0 déposée(s), 0 déjà sur le site, sur 2 fichier(s) listé(s) ; le dépôt de a.jpg : reessayer rythme',
    });
    expect(journal).toEqual(['envoyer', 'deposer octets de a']);
  });

  it('un dépôt en défaut (le client l’a alerté) : arrêt, reessayer de cause vignettes-absentes', async () => {
    ranger(A);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A)])], [{ conduite: 'defaut', code: 'dossier-plein', cause: 'defaut' }]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual({
      conduite: 'reessayer', cause: 'vignettes-absentes', code: 'vignettes-absentes : 0 déposée(s), 0 déjà sur le site, sur 1 fichier(s) listé(s) ; le dépôt de a.jpg : defaut dossier-plein',
    });
    expect(journal).toEqual(['envoyer', 'deposer octets de a']);
  });

  it('F8 : le texte compte les déposées et les déjà là, distinctes des listées, et nomme le fichier absent du magasin', async () => {
    ranger(A, B);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A), absente('b.jpg', B), absente('c.jpg', C)], 9)], [
      { conduite: 'confirmer', valeur: { resultat: 'deposee', sha256: sha(A) } }, { conduite: 'confirmer', valeur: { resultat: 'deja-deposee', sha256: sha(B) } },
    ]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual({
      conduite: 'reessayer', cause: 'vignettes-absentes', code: `vignettes-absentes : 1 déposée(s), 1 déjà sur le site, sur 3 fichier(s) listé(s) ; c.jpg (${sha(C)}) absent du magasin de venus`,
    });
    expect(journal).toEqual(['envoyer', 'deposer octets de a', 'attendre 600', 'deposer octets de b']);
  });

  it('P-2 : deux noms de même SHA-256, un seul dépôt ; F8 : le compte dit 1 fichier listé pour 2 noms', async () => {
    ranger(A);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A), absente('a-bis.jpg', A)]), DEPOSER([absente('a.jpg', A)], 1)]), d, attendre);
    expect(await c.envoyer(ENVOI)).toEqual({
      conduite: 'reessayer', cause: 'vignettes-absentes', code: 'vignettes-absentes : 1 déposée(s), 0 déjà sur le site, sur 1 fichier(s) listé(s) ; le site en dit encore 1 absente(s) au renvoi',
    });
    expect(journal).toEqual(['envoyer', 'deposer octets de a', 'envoyer']);
  });

  it('F4 : un fichier abîmé au magasin lève EnvoiImpossible, qui le nomme, avant son dépôt', async () => {
    mkdirSync(join(d, 'vignettes'));
    writeFileSync(join(d, 'vignettes', sha(A)), B);
    const c = avecVignettes(faux([DEPOSER([absente('a.jpg', A)])]), d, attendre);
    await expect(c.envoyer(ENVOI)).rejects.toThrow(EnvoiImpossible);
    await expect(avecVignettes(faux([DEPOSER([absente('a.jpg', A)])]), d, attendre).envoyer(ENVOI)).rejects.toThrow(`a.jpg : magasin des vignettes : ${sha(A)} abîmé`);
    expect(journal).toEqual(['envoyer', 'envoyer']);
  });
});

describe('PR10-D10 : par envoi.ts, la reprise a une fin', () => {
  const ID = 'E'.repeat(21) + 'A';
  const APPROBATION = 'B'.repeat(21) + 'A';
  const e = { v: 1, action: 'lot', motif: 'publication', base: point(42, L(0)), apres: point(43, L(1)), envoiId: ID, approbationId: APPROBATION, rangs: { episodes: 0, identifiants: 0 } } as unknown as EnvoiEcrit;

  it('un fichier absent du magasin : reessayer, l’envoi reste ; au passage suivant, approbation-expiree : abandon EV4 et son alerte', async () => {
    mkdirSync(chemins(d).envois, { recursive: true });
    writeFileSync(join(chemins(d).envois, `${ID}.json`), '{}');
    const alertes: string[] = [];
    const client = avecVignettes(faux([DEPOSER([absente('a.jpg', A)]), { conduite: 'abandonner', code: 'approbation-expiree' }]), d, attendre);
    const ctx = { dossier: d, cleId: 'k', horloge: () => T0, client, ports: { alertes: { signaler: (c: string, t: string) => alertes.push(`${c} : ${t}`) } } } as unknown as Contexte;
    const corps = { corps: Buffer.from('{}'), modele: 1 };
    expect(await envoyer(ctx, e, corps, false)).toEqual({
      confirme: false, texte: `envoi ${ID} : vignettes-absentes : 0 déposée(s), 0 déjà sur le site, sur 1 fichier(s) listé(s) ; a.jpg (${sha(A)}) absent du magasin de venus, repris à la commande suivante`,
    });
    expect([lirePublications(d), alertes]).toEqual([[], []]);
    const texte = `approbation ${APPROBATION} abandonnée (abandonner approbation-expiree) : une nouvelle approbation est demandée`;
    expect(await envoyer(ctx, e, corps, false)).toEqual({ confirme: false, texte });
    expect(lirePublications(d).map((l) => `${l.numero} ${l.resultat}`)).toEqual(['43 approbation-expiree']);
    expect(alertes).toEqual([`abandon : ${texte}`]);
  });
});

describe('PR10-D11, D20 : controleDuMagasin, le port du contrôle de venus', () => {
  it('toutes intactes au magasin : rien à dire', () => {
    ranger(A, B);
    expect(controleDuMagasin(d, join(d, 'dossier-vignettes'))([absente('ep-00000000000a.jpg', A), absente('ep-00000000000b.jpg', B)])).toBeUndefined();
  });

  it('une absente et une abîmée (d’autres octets sous son SHA-256) : toutes deux nommées, comptées 2', () => {
    ranger(A);
    writeFileSync(join(d, 'vignettes', sha(B)), C);
    expect(controleDuMagasin(d, join(d, 'dossier-vignettes'))([absente('ep-00000000000a.jpg', A), absente('ep-00000000000b.jpg', B), absente('ep-00000000000c.jpg', C)])).toStrictEqual({
      texte: `le magasin des vignettes de venus n’a pas 2 vignette(s) intacte(s) : ep-00000000000b.jpg (${sha(B)}), ep-00000000000c.jpg (${sha(C)})`, nombre: 2,
    });
  });

  it('F8 : sept manquantes, le compte dit 7, cinq sont nommées, et « 2 autre(s) »', () => {
    const os = Array.from({ length: 7 }, (_, k) => Buffer.from(`octets ${k}`));
    const { texte, nombre } = controleDuMagasin(d, join(d, 'dossier-vignettes'))(os.map((o, k) => absente(`ep-00000000000${k}.jpg`, o))) as { texte: string; nombre: number };
    expect(nombre).toBe(7);
    expect(texte.startsWith('le magasin des vignettes de venus n’a pas 7 vignette(s) intacte(s) : ep-000000000000.jpg')).toBe(true);
    expect(texte.endsWith(`ep-000000000004.jpg (${sha(os[4])}), et 2 autre(s)`)).toBe(true);
    expect(texte).not.toContain('ep-000000000005.jpg');
  });

  it('F4 : le magasin illisible (un dossier sous le SHA-256) : l’erreur est dite, pas rangée en absente', () => {
    mkdirSync(join(d, 'vignettes', sha(A)), { recursive: true });
    // MENAGE-D1 : sans nombre (SCHEMA_CONDITION refuserait 0).
    expect(controleDuMagasin(d, join(d, 'dossier-vignettes'))([absente('ep-00000000000a.jpg', A)])).toStrictEqual({ texte: expect.stringMatching(/^le magasin des vignettes de venus ne se lit pas \(.*EISDIR/) });
  });
});

describe('PR10-D12 : deposerAbsentes, les dépôts de la vérification', () => {
  it('un fichier absent du magasin, puis un abîmé, sont passés (la condition magasin les nomme) ; les autres déposés, 600 ms entre deux dépôts seulement ; aucun envoi', async () => {
    ranger(A, C);
    writeFileSync(join(d, 'vignettes', sha(B)), C);
    await deposerAbsentes(faux([]), d, [absente('x.jpg', Buffer.from('octets de x')), absente('a.jpg', A), absente('b.jpg', B), absente('c.jpg', C)], attendre);
    expect(journal).toEqual(['deposer octets de a', 'attendre 600', 'deposer octets de c']);
  });

  it('un dépôt en 429 rythme : arrêt, le reste non déposé (la vérification suivante reprend)', async () => {
    ranger(A, B);
    await deposerAbsentes(faux([], [{ conduite: 'reessayer', code: 'rythme', cause: 'rythme' }]), d, [absente('a.jpg', A), absente('b.jpg', B)], attendre);
    expect(journal).toEqual(['deposer octets de a']);
  });
});
