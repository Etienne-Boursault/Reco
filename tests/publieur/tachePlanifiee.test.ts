/**
 * PREUVE-TP, la preuve 4 de `05` (plan PR-07b § 5.5 ; PR07b-D18, D31) : « un épisode finalisé par la tâche planifiée reste
 * non public sans approbation ». Ici, côté écoute : `/actualiser`, sur chaque fin de T-OUVERTURE qui lance le plus
 * d'étapes, ne lance que `verifier`, `recuperer` et `preparer lot`, jamais `publier`, `approuver` ni `publier-ecran`, et
 * aucun fils ne reçoit le jeton de l'écran ; seule `/publier` lance `publier-ecran`, avec le jeton. Que `preparer` n'écrive
 * ni approbation ni publication est prouvé par ses propres tests (PR-07v-3b).
 * Non joué ici (la base de test manque au poste) : l'épisode finalisé par la vraie chaîne, `etat` de même empreinte et le
 * catalogue servi après `/actualiser`.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ecouter } from '../../src/publieur/ecoute.ts';
import type { Fils, ResultatFils } from '../../src/publieur/lanceur.ts';
import { SCHEMA_SORTIE } from '../../src/publieur/sortie.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const serveurs: Server[] = [];
afterEach(async () => {
  for (const s of serveurs.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

const propre = { c: 41, blocages: [], envoiEnCours: false };
const ligne = (commande: string, code: number, issue: string, apres: unknown, donnees?: unknown): string => JSON.stringify(SCHEMA_SORTIE.parse({ v: 1, commande, code, issue, texte: 't', apres, donnees }));
const preparee = (arrivee: number) => ligne('preparer', 0, 'preparee', propre, { preparation: '41-abababababab', depart: point(41, L(0)), arrivee: point(42, L(arrivee)) });
const VERIFIER = ligne('verifier', 0, 'fait', { ...propre, blocages: ['RECUPERATION-EN-ATTENTE'] });

/** Une écoute dont le lanceur double rend la ligne de chaque commande et note chaque fils. */
async function ouvrir(lignes: Record<string, string>) {
  const fils: Fils[] = [];
  const lancer = async (f: Fils): Promise<ResultatFils> => {
    fils.push(f);
    const l = lignes[f.argv[11]];
    return l === undefined ? { etat: 'lancement', erreur: 'non prévu' } : { etat: 'fini', code: JSON.parse(l).code, signal: null, stdout: `${l}\n` };
  };
  const s = await ecouter({ port: 0, jeton: JETON, source: 'venus', sortieChaine: '/chaine/output', dossier: '/publication', publicationCoupee: false }, { env: { PATH: '/bin' }, journal: () => {}, lancer, horloge: () => T0 });
  serveurs.push(s);
  const poster = (chemin: string, corps: string) =>
    fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}${chemin}`, { method: 'POST', body: corps, headers: { authorization: `Bearer ${JETON}` } }).then(async (r) => ({ statut: r.status, corps: await r.text() }));
  return { fils, poster };
}

describe('PREUVE-TP : l’actualisation ne publie ni n’approuve jamais', () => {
  it.each([
    ['O18, une préparation qui change', { verifier: VERIFIER, recuperer: ligne('recuperer', 0, 'conclu', propre), preparer: preparee(1) }, 'O18'],
    ['O17, rien ne change', { verifier: VERIFIER, recuperer: ligne('recuperer', 0, 'rien', propre), preparer: preparee(0) }, 'O17'],
    ['O11, l’import attend le tour de la chaîne', { verifier: VERIFIER, recuperer: ligne('recuperer', 0, 'attend-tour', propre, { numero: 42 }) }, 'O11'],
  ])('%s : verifier, recuperer, preparer lot au plus ; aucun fils n’a le jeton ; rien après la fin', async (_n, lignes, cas) => {
    const { fils, poster } = await ouvrir(lignes);
    const r = await poster('/actualiser', '{}');
    expect([r.statut, JSON.parse(r.corps).cas]).toEqual([200, cas]);
    expect(fils.map((f) => f.argv.slice(11).join(' '))).toEqual(
      ['verifier --source venus', 'recuperer --source venus --sortie-chaine /chaine/output', 'preparer --source venus --sortie-chaine /chaine/output -- lot'].slice(0, Object.keys(lignes).length),
    );
    expect(fils.filter((f) => 'RECO_PUBLICATION_ECRAN_JETON' in f.env || f.argv.some((a) => a.includes(JETON)))).toEqual([]);
  });

  it('seule /publier lance publier-ecran, avec le jeton dans l’environnement', async () => {
    const { fils, poster } = await ouvrir({ 'publier-ecran': ligne('publier-ecran', 0, 'publiee', propre, { numero: 42 }) });
    const corps = { preparation: '41-abababababab', lot: 'ab'.repeat(32), arrivee: 'cd'.repeat(32), journal: 0, resume: 'Écran : 1 ajout(s)' };
    expect((await poster('/publier', JSON.stringify(corps))).statut).toBe(200);
    expect(fils.map((f) => [f.argv[11], f.env.RECO_PUBLICATION_ECRAN_JETON])).toEqual([['publier-ecran', JETON]]);
  });
});
