/**
 * Le remède d'une remise au corps abîmé (plan PR-07v § 20.9 ; PR07v-D155, D156, D196, T3-4 de 07v-5a ; R-16 de la revue 1
 * de 07v-5c) : son texte, sans base de test (`remise.test.ts`, qui joue la reprise entière, en demande une). Le témoin du
 * site est écrit ici à la main par `etatA` (F6) ; les deux sorties de `temoinDe` : il porte l'envoi, ou non.
 */
import { describe, expect, it } from 'vitest';
import { remiseARefaire } from '../../src/publieur/envoi.ts';
import type { Contexte, EnvoiEcrit } from '../../src/publieur/envoi.ts';
import { L, point } from '../bdd/aidesAppliquer.ts';
import { etatA } from './aidesRecuperer.ts';

const ID = 'Txxxxxxxxxxxxxxxxxxx1A'; // l'envoiId du témoin d'`etatA`
const envoi = (envoiId: string): EnvoiEcrit => ({ envoiId, apres: point(41, L(0)) }) as EnvoiEcrit;
const ctx = { client: { source: 'un' } } as Contexte;
const vu = etatA(41, L(0));
const etat = vu.conduite === 'confirmer' ? vu.valeur : undefined;

describe('Le remède d’une remise au corps abîmé (D155, D156, D196)', () => {
  it('le témoin du site porte l’envoi : ne rien retirer, restaurer le corps ou laisser la récupération le juger (elle le confirme sans son corps, D196)', () => {
    expect(remiseARefaire(envoi(ID), ctx, etat as never)).toBe(
      `le témoin du site (lu par etat à cette reprise) porte l’envoi ${ID} : ne rien retirer (son témoin compterait comme une publication inconnue) : restaurer envois/${ID}.corps.gz depuis la sauvegarde de venus (le SHA-256 écrit dans envois/${ID}.json le vérifie) si la sauvegarde a ce fichier ; sinon, laisser la récupération la juger : si le site l’a publiée, recuperer la confirme sans son corps (son arrivée la porte entière) ; chaque vérification relit le témoin`,
    );
  });

  it('le témoin ne porte pas l’envoi : le retirer, puis la commande de la remise (la récupération n’a rien à juger)', () => {
    const autre = 'Exxxxxxxxxxxxxxxxxxx2A';
    expect(remiseARefaire(envoi(autre), ctx, etat as never)).toBe(
      `le témoin du site (lu par etat à cette reprise) ne porte pas l’envoi ${autre} : retirer envois/${autre}.*, puis lancer renvoyer --remise --empreinte ${point(41, L(0)).empreinte.slice(0, 8)} --source un`,
    );
  });
});
