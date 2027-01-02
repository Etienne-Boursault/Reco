#!/usr/bin/env node
/**
 * Les liens que le site affiche, carte par carte et fiche par fiche (plan
 * 2c-3, § 8.1, 2c-3a) : la preuve qu'une PR ne change que les pages qu'elle
 * annonce. Lancé sur le même corpus avant et après la PR, la différence des
 * deux sorties est la liste exacte des cartes et des fiches qui changent.
 *
 *   RECO_ARBITRAGES=<dossier> node scripts/liens-affiches.ts --contenu <dossier> --sortie <fichier.json>
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18), en lecture seule. La vue des
 * pages (`calculerVuePages`, avec les décisions du lot 5, comme la
 * construction) donne, pour chaque carte publique, `liensDeCarte` de sa vue,
 * et pour chaque œuvre, `liensDeFiche`. Le rapport ajoute ce que la réunion de
 * la finalisation verrait (sans les décisions du lot 5, § 5.1 du plan) : les
 * contradictions R-L4, les liens rejetés, les formes fixes écartées (B1) et
 * les œuvres qu'elle différerait. Il lit ces champs s'ils existent, pour
 * tourner aussi sur un arbre d'avant 2c-3a.
 *
 * Code de sortie : 0 écrite ; 2 erreur d'usage ou vue refusée.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { liensDeFiche } from '../src/lib/catalog/ficheOeuvre.ts';
import { liensDeCarte } from '../src/lib/catalog/liensOeuvre.ts';
import type { RecoPourCarte } from '../src/lib/catalog/liensOeuvre.ts';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import { normaliser } from '../src/lib/catalog/normaliser.ts';
import { calculerVuePages, decisionsDuLot5, VARIABLE_ARBITRAGES } from '../src/lib/catalog/vuePages.ts';

const trie = <T>(m: Iterable<[string, T]>): [string, T][] => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

function principal(args: string[]): number {
  let contenu: string | undefined;
  let sortie: string | undefined;
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === '--contenu' && args[i + 1] !== undefined) contenu = resolve(args[i + 1]);
    else if (args[i] === '--sortie' && args[i + 1] !== undefined) sortie = resolve(args[i + 1]);
    else contenu = undefined;
  }
  if (contenu === undefined || sortie === undefined) {
    console.error('usage : RECO_ARBITRAGES=<dossier> node scripts/liens-affiches.ts --contenu <dossier> --sortie <fichier.json>');
    return 2;
  }
  const corpus = lireCorpus(contenu);
  const posee = (process.env[VARIABLE_ARBITRAGES] ?? '') !== '';
  let vue: ReturnType<typeof calculerVuePages>;
  try {
    vue = calculerVuePages(corpus, decisionsDuLot5(process.env), posee);
  } catch (err) {
    console.error((err as Error).message);
    return 2;
  }
  const cartes = trie([...vue.recos].map(([id, r]) => [id, liensDeCarte(r as unknown as RecoPourCarte)] as [string, unknown]));
  const fiches = trie([...vue.oeuvres].map(([id, o]) => [id, liensDeFiche(o)] as [string, unknown]));
  // Ce que verrait la réunion : sans décisions, avec la forme fixe (§ 5.1 du plan 2c-3).
  const n = normaliser(corpus, { formeFixe: true }) as ReturnType<typeof normaliser> & { fusionsDesOeuvres?: Map<string, any> };
  const fusions = trie(n.fusionsDesOeuvres ?? new Map<string, any>());
  const rapport = {
    contradictions: n.contradictions,
    rejetes: fusions.flatMap(([o, f]) => (f.fusion.rejetes ?? []).map((x: object) => ({ oeuvre: o, ...x }))),
    formesFixesEcartees: fusions.flatMap(([o, f]) => (f.fusion.formesFixesEcartees ?? []).map((x: object) => ({ oeuvre: o, ...x }))),
    differeesParLaReunion: fusions.filter(([, f]) => f.enAttente).map(([o]) => o),
  };
  const lignes = (xs: [string, unknown][]): string => xs.map(([id, l]) => `    ${JSON.stringify([id, l])}`).join(',\n');
  writeFileSync(sortie, `{\n  "cartes": [\n${lignes(cartes)}\n  ],\n  "fiches": [\n${lignes(fiches)}\n  ],\n  "rapport": ${JSON.stringify(rapport)}\n}\n`);
  console.log(`${cartes.length} cartes et ${fiches.length} fiches écrites dans ${sortie}`);
  return 0;
}

process.exitCode = principal(process.argv.slice(2));
