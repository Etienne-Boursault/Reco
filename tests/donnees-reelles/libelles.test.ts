/**
 * R-L6 sur les VRAIES données (« Liste OK », 5/11 ; DBL B ; C100 A), en lecture
 * seule : sorti de `tests/catalog/libelles.test.ts` (PR sans données, tranche 6b).
 * Les règles pures restent dans la suite.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyser } from '../../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../../src/lib/catalog/lireCorpus.ts';
import { normaliser } from '../../src/lib/catalog/normaliser.ts';
import { liensAffichesV1 } from '../../src/lib/catalog/carteV1.ts';
import { liensDeCarteActuelle } from '../../src/lib/catalog/liensOeuvre.ts';
import { calculerLot1 } from '../../src/lib/catalog/lotLiens.ts';
import { formeReco } from '../../src/lib/catalog/modele.ts';
import { libelleRegle, libelleValide, LIBELLES_VALIDES, plateforme } from '../../src/lib/catalog/plateforme.ts';

import { racineDesDonnees } from './racine.ts';

const corpus = lireCorpus(join(racineDesDonnees(), 'src', 'content'));
const liensDesCartes = corpus.recos
  .map((e) => e.donnees)
  .filter((r) => r !== undefined && r.status !== 'discarded')
  .flatMap((r) => (Array.isArray(r!.links) ? r!.links : []))
  .filter((l): l is { label: string; url: string } => typeof l?.url === 'string' && typeof l?.label === 'string');

describe('la liste validée des libellés, sur le vrai corpus', () => {
  it('connaît chaque libellé des cartes non écartées et lui donne sa cible validée', () => {
    const inconnus = liensDesCartes.filter((l) => libelleValide(l.label, l.url) === undefined).map((l) => `${plateforme(l.url)} : ${l.label}`);
    // Un libellé nouveau n'a pas de cible : il s'ajoute à la liste, validée par l'éditeur.
    expect(inconnus).toEqual([]);
    for (const l of liensDesCartes) expect(libelleValide(l.label, l.url)).toBe(LIBELLES_VALIDES[plateforme(l.url)!][l.label.trim()]);
    process.stdout.write(`\nLIBELLÉS : ${liensDesCartes.length} liens des cartes non écartées, `
      + `${liensDesCartes.filter((l) => libelleValide(l.label, l.url) !== l.label).length} changent par la liste, `
      + `${liensDesCartes.filter((l) => libelleRegle(l.label, l.url) !== (libelleValide(l.label, l.url) ?? l.label)).length} reçoivent la nature de leur adresse (L-01 B)\n`);
  });

  it('la règle rejouée sur chaque lien des cartes ne change plus rien', () => {
    for (const l of liensDesCartes) {
      const une = libelleRegle(l.label, l.url);
      expect(libelleRegle(une, l.url), l.url).toBe(une);
    }
  });

  it('reconnaît chaque libellé que le lot écrit : après l’application, tout libellé de carte reste un libellé validé', () => {
    const lot = calculerLot1(corpus);
    const apres = corpus.recos.map((e) => lot.apres.get(e.chemin) ?? e.donnees)
      .filter((r) => r !== undefined && r.status !== 'discarded')
      .flatMap((r) => (Array.isArray(r!.links) ? r!.links : []))
      .filter((l): l is { label: string; url: string } => typeof l?.url === 'string' && typeof l?.label === 'string');
    expect(apres).toHaveLength(liensDesCartes.length);
    expect(apres.filter((l) => libelleValide(l.label, l.url) !== l.label).map((l) => `${plateforme(l.url)} : ${l.label}`)).toEqual([]);
    // Le corpus repris de la V1 est déjà passé au lot : la règle est donc aussi lue lien par lien,
    // pour que le contrôle porte sur ce que le lot écrirait et pas seulement sur ce qu'il a écrit.
    const horsListe = liensDesCartes
      .map((l) => ({ url: l.url, cible: libelleRegle(l.label, l.url) }))
      .filter((x) => libelleValide(x.cible, x.url) !== x.cible)
      .map((x) => `${plateforme(x.url)} : ${x.cible}`);
    expect(horsListe).toEqual([]);
  });
});

describe('la carte de la V1, reprise pour l’outil des lots', () => {
  it('affiche les mêmes liens que liensDeCarteActuelle (RecoCard.astro), carte par carte', () => {
    const differentes: string[] = [];
    let comparees = 0;
    for (const e of corpus.recos) {
      const r = e.donnees;
      const reprise = r === undefined ? undefined : liensAffichesV1(r);
      if (reprise === undefined) continue;
      comparees += 1;
      const actuelle = liensDeCarteActuelle(formeReco(r!) as never).map((l) => `${l.label} ${l.url}`);
      if (JSON.stringify(reprise.map((l) => `${l.label} ${l.url}`)) !== JSON.stringify(actuelle)) differentes.push(String(r!.id));
    }
    expect(comparees).toBeGreaterThan(1000);
    expect(differentes).toEqual([]);
  });

  it('DBL B : le lot rejoué ne fait plus perdre aucun lien à une carte, plus aucun second site officiel', () => {
    // Le lot 1 est appliqué à la V1 (Reco #186, repris ici). Sur ffe6dbf5, seules quatre cartes perdaient
    // un lien qui doublait le précédent : 1045 et 2875, deux écritures d'une même chaîne YouTube ;
    // 1130 et 2516, Qobuz en fr-fr et en us-en. Les outils de la V1 écrivent encore d'anciens libellés
    // (ECRIT B) : le lot rejoué peut en changer de nouveau, d'où l'absence d'assertion sur ses changements.
    expect(calculerLot1(corpus).cartesQuiPerdent,
      'le lot ferait perdre un lien à une carte : relancer l’outil du lot 1 sur main de Reco (ECRIT B) et trancher le doublon comme en DBL B').toEqual([]);
  });
});

describe('C100 A sur le corpus réel', () => {
  it('range en C3 les quatre œuvres du corpus, dans les invariants et dans le modèle', () => {
    const quatre = ['2407684e', '30fe030e', '8e0d6a46', 'e93f91a9'];
    const invariants = analyser(corpus).ecarts.filter((e) => e.champ === 'liens' && quatre.includes(e.id));
    expect(invariants.map((e) => `${e.id} ${e.classe}`)).toEqual(quatre.map((o) => `${o} C3`));
    const n = normaliser(corpus);
    expect(n.ecarts.filter((e) => e.champ === 'links' && quatre.includes(e.entite)).map((e) => `${e.entite} ${e.classe}`)).toEqual(quatre.map((o) => `${o} C3`));
    // R-V7 : tmdb, du texte sur les recos de la V1, est un entier dans le modèle (V2 seule).
    expect([...n.modele.oeuvres.values()].filter((o) => o.externalIds?.tmdb !== undefined).every((o) => Number.isInteger(o.externalIds!.tmdb))).toBe(true);
    expect(n.corrections['R-V7']).toBeGreaterThan(0);
  });
});
