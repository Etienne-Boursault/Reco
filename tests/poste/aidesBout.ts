/**
 * Le banc des tests de bout en bout du poste (plan PR-07c § 6.2, tranche 12a, 24/11/2026) : le vrai site de test sur la
 * base de test (`ouvrirSite`), dont la liste des clés porte la clé jetable du poste ; un dossier par appareil, qui parle
 * au site par le vrai `fetch`, à l'horloge du site (F15) ; l'atelier par `bancEnvoi`, au n° 41 confirmé (`dossierAvecC`),
 * et son `recuperer` sur le travail de test qui écrit dans `W` (`ecrivainSur`). Rien n'est recopié des bancs de l'atelier
 * (F2) : ce fichier ne fait que les brancher sur le poste.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect } from 'vitest';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { fichiersDuPoste } from '../../src/poste/dossier.ts';
import type { RetourAdmis } from '../../src/publieur/admettreRetour.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import { publier } from '../../src/publieur/envoi.ts';
import type { LigneApprobation } from '../../src/publieur/registres.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import { L } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { bancEnvoi } from '../publieur/aidesEnvoi.ts';
import type { BancEnvoi } from '../publieur/aidesEnvoi.ts';
import { dossierAvecC, ecrivainSur, travailDe } from '../publieur/aidesRecuperer.ts';
import { portsDeTest } from '../publieur/portsDeTest.ts';
import { ecrireCle } from '../publieur/siteDeTest.ts';
import type { SiteDeTest } from '../publieur/siteDeTest.ts';

export const CLE_POSTE = 'poste-2026-11';
const racine = mkdtempSync(join(tmpdir(), 'poste-bout-'));
afterAll(() => rmSync(racine, { recursive: true, force: true }));
const cle = ecrireCle(racine, 'poste');
const horsListe = ecrireCle(racine, 'hors-liste');
/** L'entrée de la clé du poste, à la suite de celle de venus dans `RECO_PUBLICATION_CLES`. */
export const CLES = `;${CLE_POSTE}=${(cle.publique.export({ format: 'jwk' }) as { x: string }).x}`;

let rang = 0;
/** Un appareil : son dossier, la clé du poste (ou une clé hors de la liste, sous un autre nom), `poste.json` vers le site. */
export function appareil(site: SiteDeTest, o: { horsListe?: true } = {}) {
  rang += 1;
  const d = join(racine, `p${rang}`);
  mkdirSync(d);
  copyFileSync(o.horsListe ? horsListe.fichier : cle.fichier, fichiersDuPoste(d).cle);
  const poste = { url: site.url, cleId: o.horsListe ? 'poste-hors-liste' : CLE_POSTE, source: SRC };
  return { d, o: { dossier: d, poste, ports: portsDeTest(), horloge: () => site.horloge.maintenant(), fetch: globalThis.fetch } };
}

/** Juste avant le premier lot que `p` envoie, `fn` joue (un autre appareil publie) : ce lot part sur un site qui a bougé (409). */
export function avantLeLot(p: ReturnType<typeof appareil>, fn: () => Promise<void>): void {
  let fait = false;
  p.o.fetch = (async (u: string, i: RequestInit) => {
    if (!fait && u.endsWith('/lot')) {
      fait = true;
      await fn();
    }
    return globalThis.fetch(u, i);
  }) as typeof fetch;
}

/** L'atelier : le dossier de `bancEnvoi`, avec son n° 41 confirmé à `c` (ou sans C) et ses fichiers de travail. */
export function atelier(site: SiteDeTest, c: Lignes | null = L(0)): BancEnvoi {
  const b = bancEnvoi(site);
  dossierAvecC(c === null, undefined, c ?? L(0), b.dossier);
  return b;
}
/** Une publication de l'atelier, approuvée à la main (`approuver`), envoyée par `publier`, et confirmée. */
export async function publierAtelier(b: BancEnvoi, a: LigneApprobation): Promise<void> {
  const fin = await publier(b.ctx(), a.approbationId);
  expect(fin.confirme, fin.texte).toBe(true);
}
/** `recuperer` de l'atelier ; le travail écrit dans `W` ; `retourAdmis` : `--admettre-retour`. */
export const recupererSur = (b: BancEnvoi, W: Lignes, retourAdmis?: RetourAdmis) =>
  recuperer({ ...b.ctx(), travail: travailDe(b.dossier, { W, ecrivain: ecrivainSur(W) }), ...(retourAdmis === undefined ? {} : { retourAdmis }) });
/** Le registre des publications de l'atelier, une ligne par publication : « 42 applique importee ». */
export const registre = (b: BancEnvoi): string[] => lirePublications(b.dossier).map((l) => `${l.numero} ${l.resultat}${l.importee === true ? ' importee' : ''}`);
/** Les envois que le site a reçus depuis `debut` (lots et renvois complets, acceptés ou refusés). */
export const envoisAuSite = (site: SiteDeTest, debut: number): string[] => site.journal.slice(debut).filter((m) => /^\[publication\] (lot|complet) /.test(m));
/** Une œuvre des pages servies. */
export const oeuvreServie = (site: SiteDeTest, id: string) => site.servi()?.lignes.oeuvres.find((o) => o.id === id);
