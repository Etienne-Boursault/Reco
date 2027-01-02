/**
 * La garde « une alerte qui dure passe par le rythme » (famille C-1 vue deux fois : 07v-4c R-1, puis 07v-5a R-5 ; PR07v-D161,
 * D167, D183) : sous `verifier`, un défaut qui dure ne part au salon qu'une fois. Chaque situation durable de la ligne V3 (la
 * page vide, une chaîne rompue, une publication à importer, l'attente D9, un journal sans réponse) est jouée deux fois de
 * suite sur le même dossier : la seconde vérification n'envoie rien au salon. Une alerte que `verifier`, ou ce qu'il appelle,
 * signalerait par un port qui n'est pas celui du rythme repartirait à chaque vérification, et ce test le voit (vu rouge en
 * donnant à `lireJournal` les ports bruts, le défaut de R-5 : la page vide ; et en faisant signaler l'alerte `historique` de V3
 * par `ctx.ports.alertes` : la chaîne rompue, T2-7). Les trois autres situations (une publication du poste, l'attente D9, un
 * journal sans réponse) passent avant comme après ces défauts : de la caractérisation, pas encore vues rouges. Le site est
 * simulé, aucune base de test.
 */
import { describe, expect, it } from 'vitest';
import type { Issue, JournalLu } from '../../src/publieur/reponses.ts';
import { L, lot, point } from '../bdd/aidesAppliquer.ts';
import { dossierAvecC, enLigne, envoiDeVenus, verifierSur } from './aidesRecuperer.ts';
import type { LigneDuJournal } from './aidesRecuperer.ts';

interface Situation { lignes: LigneDuJournal[]; panne?: Issue<JournalLu>; site: [number, ReturnType<typeof L>] }
const SITUATIONS: [string, (d: string) => Situation, number][] = [
  ['une page vide qui annonce une suite', () => ({ lignes: [], panne: { conduite: 'confirmer', valeur: { v: 1, publications: [], suite: true } }, site: [42, L(1)] }), 2],
  ['une chaîne rompue (J1)', () => ({ lignes: [enLigne(lot(L(0), L(1), point(40, L(0))), { plus: { numero: 42, apres: point(42, L(1)) } })], site: [42, L(1)] }), 2],
  ['une publication du poste à importer (J3)', () => ({ lignes: [enLigne(lot(L(0), L(1), point(41, L(0)), [], { approbation: { methode: 'poste' } }))], site: [42, L(1)] }), 1],
  ['l’attente D9 d’une J2 d’un envoi abandonné', (d) => {
    const e = envoiDeVenus(d, lot(L(0), L(1), point(41, L(0))), L(1), { lieu: 'faits' });
    envoiDeVenus(d, lot(L(0), L(2), point(41, L(0))), L(2));
    return { lignes: [e.ligne], site: [43, L(2)] };
  }, 1],
  ['un journal sans réponse (reessayer)', () => ({ lignes: [], panne: { conduite: 'reessayer', code: 'base', cause: 'base' }, site: [42, L(1)] }), 1],
];

describe('garde : les alertes qui durent passent par le rythme (D161, D167, D183)', () => {
  it.each(SITUATIONS)('V3, %s : la première vérification alerte, la seconde, identique, n’envoie rien au salon', async (_nom, situation, premieres) => {
    const d = dossierAvecC();
    const s = situation(d);
    const un = await verifierSur(d, s.lignes, s.site, s.panne);
    const deux = await verifierSur(d, s.lignes, s.site, s.panne);
    expect([un.salon.length, deux.salon]).toEqual([premieres, []]);
  });
});
