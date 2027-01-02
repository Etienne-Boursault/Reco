/**
 * LANCEUR-2 (plan PR-07b § 5.3 ; PR07b-D2, D32 ; `03` § 5) : l'écoute lance le vrai fils, `scripts/publieur.ts` sous
 * `process.execPath` (le Node qui fait tourner vitest, consigne « ce que voit l'avant-fusion »), et rend sa ligne de
 * sortie. `flock` n'existe pas sur le poste : le test retire le préfixe `flock … env RECO_PUBLICATION_VERROU=1` de l'argv
 * que `filsDe` écrit, et pose lui-même `RECO_PUBLICATION_VERROU=1` ; le vrai verrou se prouve sur venus (PR-ATELIER).
 * Un GUID qui commence par `--` (admis par `FORMATS.episode`) va jusqu'au bout : la source avant `--`, le GUID après.
 * Marge large (F15) : chaque route a sa borne de 2 minutes, et le test 60 s.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ecouter } from '../../src/publieur/ecoute.ts';
import { lancerFils } from '../../src/publieur/lanceur.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const racine = mkdtempSync(join(tmpdir(), 'ecoute-fils-'));
const d = join(racine, 'publication');
let serveur: Server | undefined;
afterAll(async () => {
  serveur?.closeAllConnections();
  await new Promise((r) => serveur?.close(r));
  rmSync(racine, { recursive: true, force: true });
});

/** L'environnement du fils : celui du test, sans aucune variable du publieur ni du salon, publication coupée. */
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RECO_')));

describe('LANCEUR-2 (PR07b-D2, D32) : le vrai fils, sans flock', () => {
  it('/lever : 200, la ligne du fils (issue fait, le blocage levé) ; /retirer-episode d’un GUID --e5 : 200 fait', { timeout: 60_000 }, async () => {
    mkdirSync(d);
    writeFileSync(join(d, 'BLOQUE-ECHECS-REMISE'), '');
    writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{},"jusqua":0,"source":"venus","v":1}\n');
    const journal: string[] = [];
    serveur = await ecouter(
      { port: 0, jeton: JETON, source: 'venus', sortieChaine: join(racine, 'output'), dossier: d, publicationCoupee: true },
      {
        env: { ...env, RECO_PUBLICATION: '0', RECO_PUBLICATION_DOSSIER: d }, journal: (l) => void journal.push(l),
        // Le préfixe `flock -F -E 75 -w 60 <verrou> env RECO_PUBLICATION_VERROU=1` retiré : l'argv commence à `process.execPath`.
        lancer: (fils, o) => lancerFils({ argv: fils.argv.slice(fils.argv.indexOf(process.execPath)), env: { ...fils.env, RECO_PUBLICATION_VERROU: '1' } }, o),
      },
    );
    const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    const poster = async (chemin: string, corps: unknown) => {
      const r = await fetch(`${url}${chemin}`, { method: 'POST', body: JSON.stringify(corps), headers: { authorization: `Bearer ${JETON}` } });
      return { statut: r.status, corps: await r.text() };
    };

    const lever = await poster('/lever', { blocage: 'BLOQUE-ECHECS-REMISE' });
    expect([lever.statut, journal]).toEqual([200, []]);
    expect(JSON.parse(lever.corps)).toEqual({ v: 1, commande: 'lever', code: 0, issue: 'fait', texte: 'BLOQUE-ECHECS-REMISE levé', apres: { c: null, blocages: [], envoiEnCours: false } });
    expect(existsSync(join(d, 'BLOQUE-ECHECS-REMISE'))).toBe(false);

    const retrait = await poster('/retirer-episode', { guid: '--e5', motif: '--doublon' });
    expect([retrait.statut, JSON.parse(retrait.corps).issue]).toEqual([200, 'fait']);
    expect(JSON.parse(readFileSync(join(d, 'retraits-episodes.json'), 'utf8')).episodes['--e5'].motif).toBe('--doublon');
  });
});
