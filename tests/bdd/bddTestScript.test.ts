/**
 * `scripts/bdd-test.sh` sans Docker (revue 1 de PR-04a, items 1 et 2) : un
 * faux `docker`, placé en tête du `PATH`, joue le conteneur. Le profil est un
 * dossier temporaire : aucun vrai fichier d'identifiants n'est écrit, et aucun
 * conteneur n'est lancé.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { nodePourSh } from '../aides/nodePourSh.mjs';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const dossier = mkdtempSync(join(tmpdir(), 'bdd-test-sh-'));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));
// Le `node` du script est celui qui fait tourner vitest (`nodePourSh`, consigne C-1).
const outils = nodePourSh(dossier);
// Le faux docker : `ps` ne voit aucun conteneur (FAUX_PS=marche : il en voit un ; FAUX_PS=panne : il échoue), `stop` réussit ou non selon FAUX_STOP, `logs` dirait un secret.
writeFileSync(join(outils, 'docker'), [
  '#!/bin/sh',
  'case "$1" in',
  '  info|rm|run) exit 0 ;;',
  '  image) echo "mariadb@sha256:7d829180b5b2a9ba74f6242876ab401a0d7dd338a807e522ef92bc9698760f20"; exit 0 ;;',
  '  ps) case "${FAUX_PS:-vide}" in panne) exit 1 ;; marche) echo "Up 3 seconds" ;; esac; exit 0 ;;',
  '  exec) exit 1 ;;',
  '  stop) [ "${FAUX_STOP:-0}" = 0 ] ;;',
  '  logs) echo "GENERATED ROOT PASSWORD: secret-racine" ;;',
  'esac',
  '',
].join('\n'));
chmodSync(join(outils, 'docker'), 0o755);

function lancer(commande: string, plus: Record<string, string> = {}): { code: number | null; sortie: string; duree: number } {
  const t0 = Date.now();
  const r = spawnSync('sh', ['scripts/bdd-test.sh', commande], {
    cwd: RACINE, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, HOME: dossier, PATH: `${outils}${delimiter}${process.env.PATH ?? ''}`, ...plus },
  });
  return { code: r.status, sortie: `${r.stdout}${r.stderr}`, duree: Date.now() - t0 };
}

describe('scripts/bdd-test.sh, sur un faux docker', () => {
  it('item 2 : arreter ne dit « arrêtée » que si docker stop a réussi ; sinon un code non nul', () => {
    expect(lancer('arreter')).toMatchObject({ code: 0, sortie: 'base de test arrêtée\n' });
    const echec = lancer('arreter', { FAUX_STOP: '1' });
    expect(echec.code).not.toBe(0);
    expect(echec.sortie).not.toContain('arrêtée\n');
    expect(echec.sortie).toContain('base de test : docker stop a échoué');
  });

  it('item 1 : un conteneur arrêté pendant l’attente fait sortir tout de suite, sans afficher ses journaux', () => {
    const r = lancer('demarrer');
    expect(r.code).toBe(1);
    expect(r.sortie).toContain("le conteneur s'est arrêté avant d'être prêt");
    expect(r.sortie).not.toContain('secret-racine');
    // Sans la sortie anticipée, le script attendrait 60 s ; 20 s laissent la marge d'un poste chargé (tour 2 de la revue de PR-04b-1).
    expect(r.duree).toBeLessThan(20_000);
  });

  it('portabilité Linux : etat distingue arrêtée (1), en marche (0) et Docker muet (2, état inconnu)', () => {
    expect(lancer('etat', { FAUX_PS: 'marche' })).toMatchObject({ code: 0, sortie: 'base de test : Up 3 seconds\n' });
    expect(lancer('etat')).toMatchObject({ code: 1, sortie: 'base de test : arrêtée\n' });
    const muet = lancer('etat', { FAUX_PS: 'panne' });
    expect(muet.code).toBe(2);
    expect(muet.sortie).toContain('état inconnu');
  });

  it('portabilité Linux : constat-arret dit une phrase par état, sans rien arrêter', () => {
    expect(lancer('constat-arret')).toMatchObject({ code: 0, sortie: 'base de test arrêtée après BOUT-1\n' });
    expect(lancer('constat-arret', { FAUX_PS: 'marche' })).toMatchObject({
      code: 0, sortie: "base de test : l'arrêt après BOUT-1 a échoué, à vérifier\n",
    });
    // Docker muet : on n'affirme pas un arrêt que personne n'a constaté (F8).
    expect(lancer('constat-arret', { FAUX_PS: 'panne' })).toMatchObject({
      code: 0, sortie: 'base de test : état inconnu après BOUT-1 (Docker ne répond pas), à vérifier\n',
    });
  });
});
