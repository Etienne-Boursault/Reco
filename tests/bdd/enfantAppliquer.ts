/**
 * Le processus fils des tests d'`appliquer` (CONCU-2, PANNE-5 ; plan PR-07
 * § 5.2, PR07-D33) : lancé par `fork(process.execPath, [ce fichier])`, il
 * ouvre son propre pool sur la base de test (`RECO_BDD_TEST_*`, le nom de la
 * base passé par `RECO_BDD_TEST_NOM`), et applique ce que le parent lui
 * envoie, dans le dossier de données commun. Sur demande, il se tue lui-même
 * (`SIGKILL`) à un point de l'application : un arrêt brutal, dont la base
 * annule la transaction sans `ROLLBACK`.
 */
import * as fsp from 'node:fs/promises';
import { configDepuis, ouvrirBase } from '../../src/server/bdd/connexion.ts';
import { appliquer, creerFileCopie } from '../../src/server/publication/appliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { banc, issue, recu } from './aidesAppliquer.ts';

type Json = Record<string, unknown>;
export interface Ordre {
  corps: Json;
  envoiId: string;
  t: number;
  /** Où se tuer : avant le COMMIT (l'étape 9), avant la copie (10), ou au renommage de la copie. */
  tuer?: 9 | 10 | 'renommage';
}

const base = ouvrirBase(configDepuis(process.env, 'RECO_BDD_TEST_'));
const dossier = process.env.DOSSIER_DONNEES as string;
const tuer = (): never => {
  process.kill(process.pid, 'SIGKILL');
  throw new Error('inatteignable');
};

process.on('message', (m: Ordre | 'fin') => {
  if (m === 'fin') {
    void base.fermer().then(() => process.exit(0));
    return;
  }
  void (async () => {
    const b = banc(base);
    b.fermer();
    b.o.env = { RECO_DONNEES_DIR: dossier };
    b.o.fs = m.tuer === 'renommage'
      ? { rename: async (de, vers) => (vers.includes('copie-') ? tuer() : fsp.rename(de, vers)) }
      : undefined;
    b.horloge.t = m.t;
    const ctx = { ...b.ctx, file: creerFileCopie(SRC, b.o), crochet: (n: number) => { if (n === m.tuer) tuer(); } };
    const r = await appliquer(await recu(m.corps, { envoiId: m.envoiId, emisLe: m.t }), ctx);
    process.send?.({ issue: issue(r) });
  })().catch((e: unknown) => process.send?.({ issue: `exception : ${String(e)}` }));
});
process.send?.('pret');
