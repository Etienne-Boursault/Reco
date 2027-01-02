#!/usr/bin/env node
/**
 * Écrit un lot de valeurs dans les fichiers JSON d'un corpus de la V1
 * (`05` § 3, PR-MC-donnees, décision LOTS A). Lot 1 : adresses et libellés
 * (`src/lib/catalog/lotLiens.ts`). Lot 2 : les valeurs présentes d'un seul
 * côté (C2) et les listes « où regarder » vérifiées (`src/lib/catalog/lotC2.ts`).
 * Lot 3 : l'étoile « leur œuvre », de la reco vers sa mention (DV-04 A,
 * `src/lib/catalog/lotEtoile.ts`). Lot 4 : les écarts C3, décidés œuvre par
 * œuvre dans un fichier d'arbitrage (`src/lib/catalog/lotC3.ts`). Lot 5 : les
 * liens sur l'œuvre, en V2 seule, contrôlés et listés (`lotLiensOeuvre.ts`).
 *
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 1 --sortie <dossier>
 *                               [--apply --verifie <adresses vérifiées.csv>]
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 2 --sortie <dossier>
 *                               [--diffuseurs <passe Chrome.csv>] [--apply]
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 3 --sortie <dossier> [--apply]
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 4 --sortie <dossier>
 *                               [--decisions <arbitrage.json>] [--apply]
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 5 --sortie <dossier> [--decisions <fichier>]
 *   node scripts/lot-valeurs.ts --contenu <src/content> --lot 6|7 --sortie <dossier> [--decisions <fichier>] [--apply]
 *
 * Par défaut, une simulation : le lot est calculé, les rapports sont écrits
 * dans `--sortie`, aucun fichier du corpus n'est touché. Avec `--apply`, les
 * fichiers qui changent sont réécrits, chacun atomiquement, dans son format
 * (indentation, fins de ligne, ordre des clés) ; les autres ne sont pas
 * touchés. Relancé après `--apply`, l'outil ne trouve plus rien à changer.
 *
 * `--apply` exige `--verifie` dès que le lot réécrit une adresse (R-L5,
 * D-3 A) : la liste `lot1-adresses-a-verifier.csv`, dont la colonne
 * `résultat` dit « bon » pour chaque couple, après sa vérification dans un
 * navigateur. L'écriture est refusée si un couple manque, est en trop ou
 * n'est pas « bon ». Elle l'est aussi tant que deux clés de surcharge d'un
 * même fichier viseraient le même libellé.
 *
 * Au lot 2, `--apply` exige `--diffuseurs` : le fichier de la passe Chrome
 * (R-L7), une ligne par adresse de recherche, avec son verdict et les œuvres
 * qui la portent. L'écriture est refusée si une œuvre publique porte une
 * adresse jugée sans figurer dans sa ligne, ou si une valeur serait refusée
 * par le schéma des œuvres de la V1.
 *
 * Rapports écrits dans `--sortie`, refusé dans le dépôt Git qui contient le
 * corpus : le fichier d'arbitrage est privé (`02` § 3.3) :
 * - `lot<N>-arbitrage.json` : une ligne par changement (fichier, champ, avant, après, règle) ;
 * - `lot1-adresses-a-verifier.csv` : les adresses réécrites, une par couple, à vérifier dans un navigateur (R-L5) ;
 * - `lot1-attributs.json` : le contrôle « aucun attribut de lien perdu » ;
 * - `lot1-rapport.json` : les comptes, les cartes de la V1 qui perdent un lien affiché, et les
 *   écarts connus avant et après (la référence réduite) ;
 * - `lot2-rapport.json` : les comptes, les écarts gardés en V2 seule (SCHÉMA A) ou non appliqués,
 *   et les écarts connus avant et après ;
 * - `lot3-rapport.json` : les comptes, les fiches dont la liste des mentions change, les étoiles
 *   laissées au lot 4 (mention seule), et les écarts connus avant et après ;
 * - `lot4-rapport.json` : les comptes, les pages qui changent, les écarts en attente d'une
 *   décision, et les écarts connus avant et après.
 *
 * Au lot 4, `--apply` exige `--decisions` : le fichier d'arbitrage (`02` § 3.3),
 * une décision par œuvre ou citation et par champ. L'écriture est refusée tant
 * qu'un écart du lot 4 n'a pas sa décision, si une décision ne vise aucun
 * écart, ou si une valeur serait refusée par le schéma de la V1.
 *
 * Aux lots 3 et 4, `--apply` est refusé si le lot ferait apparaître un écart connu,
 * ou laisserait un écart de l'étoile qu'il doit régler : la référence réduite
 * est sa preuve de sortie (`05` § 3).
 *
 * Lot 6 : les surcharges de liens sur la fiche puis ses cartes (`lotSurcharges.ts`), refusé tant qu'une
 * surcharge est contredite (C3) sans décision ; rapports `lot6-arbitrage.json`, `lot6-rapport.json`.
 * Le lot 5 (« V2 seule ») n'écrit rien dans la V1 et refuse `--apply` ; ses refus
 * et `lot5-rapport.json` (cartes et fiches qui changeront au lot 8) : `lotLiensOeuvre.ts`. Lot 7 : `lot-redirection.ts`.
 *
 * Code de sortie : 0 fait ; 1 refus (corpus mal formé, fichier non réécrivable
 * à l'identique, attribut perdu) ; 2 erreur d'usage.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyser } from '../src/lib/catalog/invariants.ts';
import type { Corpus, Json } from '../src/lib/catalog/invariants.ts';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import { attributsPerdus, canonique, ligneCsv, problemesDeVerification } from '../src/lib/catalog/lotControles.ts';
import { calculerLot2, lireVerdicts, type VerdictLu } from '../src/lib/catalog/lotC2.ts';
import { calculerLot4, lireDecisions, TYPES_CARTE_V1, TYPES_FICHE_V1, typesDuSchema, type DecisionsLues } from '../src/lib/catalog/lotC3.ts';
import { calculerLot3 } from '../src/lib/catalog/lotEtoile.ts';
import { lireDecisionsLot5, rapportLot5 } from '../src/lib/catalog/lotLiensOeuvre.ts';
import { calculerLot6, lireDecisionsLot6, REGLES_LOT6, type DecisionsLot6 } from '../src/lib/catalog/lotSurcharges.ts';
import { normaliser } from '../src/lib/catalog/normaliser.ts';
import { adressesAVerifier, calculerLot1, problemesDeForme } from '../src/lib/catalog/lotLiens.ts';
import { comparerReference } from '../src/lib/catalog/reference.ts';
import { avecApres, compter, ecrireArbitrage, ecrireEtRelire, ecrireRapport, estDans, lireFichierDecisions, racineGit, refuser, textesFideles } from './lot-commun.ts';
import type { Options } from './lot-commun.ts';
import { lot7 } from './lot-redirection.ts';

function lireOptions(args: string[]): Options {
  const o: Partial<Options> = { appliquer: false };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const valeur = (): string => {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} attend une valeur`);
      i += 1;
      return v;
    };
    if (a === '--contenu') o.contenu = resolve(valeur());
    else if (a === '--lot') o.lot = valeur();
    else if (a === '--sortie') o.sortie = resolve(valeur());
    else if (a === '--apply') o.appliquer = true;
    else if (a === '--verifie') o.verifie = resolve(valeur());
    else if (a === '--diffuseurs') o.diffuseurs = resolve(valeur());
    else if (a === '--decisions') o.decisions = resolve(valeur());
    else throw new Error(`option inconnue : ${a}`);
  }
  if (o.contenu === undefined || o.lot === undefined || o.sortie === undefined) throw new Error('--contenu, --lot et --sortie sont requis');
  if (!['1', '2', '3', '4', '5', '6', '7'].includes(o.lot)) throw new Error(`lot ${o.lot} : seuls les lots 1 (adresses et libellés), 2 (valeurs présentes, diffuseurs), 3 (l’étoile « leur œuvre »), 4 (écarts C3 décidés), 5 (liens sur l’œuvre, contrôlés), 6 (surcharges de liens) et 7 (redirections depuis une fiche vivante) sont traités par cet outil`);
  if (o.lot === '5' && o.appliquer) throw new Error('--apply au lot 5 : le lot est en V2 seule, il n’écrit rien dans la V1 ; l’amorçage de la V2 rejoue son fichier de décisions');
  if (!['4', '5', '6', '7'].includes(o.lot) && o.decisions !== undefined) throw new Error('--decisions ne sert qu’aux lots 4, 5, 6 et 7');
  if (['6', '7'].includes(o.lot) && o.appliquer && o.decisions === undefined) throw new Error(`--apply au lot ${o.lot} : --decisions <fichier> est exigé, la trace des décisions (02 § 3.3), même sans entrée`);
  if (o.lot !== '2' && o.diffuseurs !== undefined) throw new Error('--diffuseurs ne sert qu’au lot 2');
  if (o.lot !== '1' && o.verifie !== undefined) throw new Error(`--verifie ne sert qu’au lot 1 : le lot ${o.lot} ne réécrit aucune adresse de lien`);
  if (estDans(o.contenu, o.sortie)) throw new Error('--sortie ne doit pas être dans le corpus : les rapports n’en font pas partie');
  const depot = racineGit(o.contenu);
  if (depot !== undefined && estDans(depot, o.sortie)) {
    throw new Error(`--sortie est dans le dépôt Git du corpus (${depot}) : le fichier d’arbitrage est privé (02 § 3.3), il reste hors du dépôt`);
  }
  return o as Options;
}

export function principal(args: string[]): number {
  let o: Options;
  try {
    o = lireOptions(args);
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  for (const c of ['recos', 'items', 'mentions']) {
    if (!existsSync(join(o.contenu, c)) || !statSync(join(o.contenu, c)).isDirectory()) {
      console.error(`la cible n’a pas la forme d’un src/content : ${c}/ manque dans ${o.contenu}`);
      return 2;
    }
  }
  const corpus = lireCorpus(o.contenu);
  const problemes = problemesDeForme(corpus);
  if (problemes.length > 0) {
    console.error(`Refus : la cible n’a pas la forme attendue (${problemes.length} problème(s))`);
    for (const p of problemes.slice(0, 20)) console.error(`  ✗ ${p}`);
    return 1;
  }

  if (o.lot === '2') return lot2(o, corpus);
  if (o.lot === '3') return lot3(o, corpus);
  if (o.lot === '4') return lot4(o, corpus);
  if (o.lot === '5') return lot5(o, corpus);
  if (o.lot === '6') return lot6(o, corpus);
  if (o.lot === '7') return lot7(o, corpus);
  const lot = calculerLot1(corpus);
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const avant = new Map([...corpus.recos, ...corpus.items].filter((e) => e.donnees && lot.apres.has(e.chemin)).map((e) => [e.chemin, e.donnees!]));
  const attributs = attributsPerdus(avant, lot.apres);
  const ecartsAvant = analyser(corpus).ecarts;
  const ecartsApres = analyser(avecApres(corpus, lot.apres)).ecarts;
  const reference = comparerReference(ecartsApres, ecartsAvant);
  const adresses = adressesAVerifier(lot.changements);

  ecrireArbitrage(o, { lot: 1, objet: 'adresses et libellés', decisions: ['DV-02 A', 'E9 B', 'E4 B', 'Liste OK (5/11)', 'L-01 B', 'D-3 A', 'D-4 A'], decidePar: 'editeur', le: '2026-11-05', calcule: new Date().toISOString() }, lot.changements);
  writeFileSync(join(o.sortie, 'lot1-adresses-a-verifier.csv'),
    [ligneCsv(['avant', 'après', 'plateforme', 'occurrences', 'exemple', 'résultat']), ...adresses.map((a) => ligneCsv([a.avant, a.apres, a.plateforme, a.occurrences, a.exemple, '']))].join('\n') + '\n');
  const rapport = {
    lot: 1, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => c.regle),
    parChamp: compter(lot.changements, (c) => c.champ.replace(/\[\d+\]/g, '[]').replace(/\[".*"\]$|: clé ".*"$/, (m) => (m.startsWith(':') ? ': clé' : '[…]'))),
    adressesAVerifier: adresses.length, surchargesInertes: lot.surchargesInertes, surchargesAmbigues: lot.surchargesAmbigues, surchargesAutrePlateforme: lot.surchargesAutrePlateforme,
    surchargesEnConflit: lot.surchargesEnConflit, cartesQuiPerdent: lot.cartesQuiPerdent,
    attributs: { liensCompares: attributs.liensCompares, perdus: attributs.perdus.length },
    ecartsConnus: { avant: ecartsAvant.length, apres: ecartsApres.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  writeFileSync(join(o.sortie, 'lot1-attributs.json'), `${JSON.stringify({ ...attributs, controle: 'avant le lot, sur les données calculées' }, null, 2)}\n`);

  console.log(`Lot 1 (${rapport.mode}) : ${lot.changements.length} changement(s) dans ${lot.apres.size} fichier(s)`);
  for (const [r, n] of Object.entries(rapport.parRegle)) console.log(`  ${r} : ${n}`);
  console.log(`Adresses à vérifier dans un navigateur : ${adresses.length} couples distincts`);
  console.log(`Surcharges sans effet laissées telles quelles : ${lot.surchargesInertes.length} · ambiguës : ${lot.surchargesAmbigues.length} · vers une autre plateforme : ${lot.surchargesAutrePlateforme.length}`);
  console.log(`Clés de surcharge en conflit : ${lot.surchargesEnConflit.length}`);
  console.log(`Cartes de la V1 qui perdent un lien affiché : ${lot.cartesQuiPerdent.length} (${lot.cartesQuiPerdent.reduce((n, c) => n + c.perdus.length, 0)} lien(s))`);
  console.log(`Attributs de lien : ${attributs.liensCompares} liens comparés, ${attributs.perdus.length} perdu(s)`);
  console.log(`Écarts connus : ${ecartsAvant.length} avant, ${ecartsApres.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  if (attributs.perdus.length > 0) {
    for (const p of attributs.perdus.slice(0, 20)) console.error(`  ✗ ${p}`);
    ecrireRapport(o, rapport);
    console.error('Refus : un attribut de lien serait perdu');
    return 1;
  }

  const refus: string[] = [];
  if (lot.surchargesEnConflit.length > 0) refus.push(...lot.surchargesEnConflit.map((x) => `${x.fichier} : clés ${x.cles.join(', ')} → ${x.cible}`));
  if (o.verifie !== undefined || (o.appliquer && adresses.length > 0)) {
    if (o.verifie === undefined) refus.push(`--apply réécrit ${adresses.length} adresse(s) : --verifie <csv> est exigé (R-L5)`);
    else if (!existsSync(o.verifie)) refus.push(`fichier de vérification absent : ${o.verifie}`);
    else {
      const p = problemesDeVerification(readFileSync(o.verifie, 'utf8'), adresses);
      console.log(`Vérification des adresses : ${p.length} problème(s) sur ${adresses.length} couple(s)`);
      refus.push(...p);
    }
  }
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);

  if (o.appliquer) {
    const { relu, surDisque, differents } = ecrireEtRelire(o, lot.apres, textes);
    const apresEcriture = attributsPerdus(avant, surDisque);
    const rejeu = calculerLot1(relu).changements.length;
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, relusDifferents: differents, attributsPerdus: apresEcriture.perdus.length, rejeu } });
    writeFileSync(join(o.sortie, 'lot1-attributs.json'), `${JSON.stringify({ ...apresEcriture, controle: 'après écriture, fichiers relus sur le disque' }, null, 2)}\n`);
    console.log(`Écrit : ${lot.apres.size} fichier(s) ; relus différents : ${differents.length} ; attributs perdus : ${apresEcriture.perdus.length} ; rejeu : ${rejeu} changement(s)`);
    if (differents.length + apresEcriture.perdus.length + rejeu > 0) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

/** Le lot 2 : C2 et diffuseurs vérifiés (`lotC2.ts`), avec les garde-fous d'écriture du lot 1. */
function lot2(o: Options, corpus: Corpus): number {
  let verdicts = new Map<string, VerdictLu>();
  const refus: string[] = [];
  if (o.diffuseurs !== undefined) {
    if (!existsSync(o.diffuseurs)) refus.push(`fichier des diffuseurs absent : ${o.diffuseurs}`);
    else {
      const lu = lireVerdicts(readFileSync(o.diffuseurs, 'utf8'));
      verdicts = lu.verdicts;
      refus.push(...lu.problemes);
    }
  } else if (o.appliquer) refus.push('--apply au lot 2 : --diffuseurs <csv> est exigé (R-L7)');
  const lot = calculerLot2(corpus, verdicts);
  refus.push(...lot.verdictsAmbigus.map((x) => `adresse jugée sans l’œuvre ${x.oeuvre} dans sa ligne : ${x.adresse}`));
  refus.push(...lot.verdictsSansDiffuseur.map((a) => `verdict pour une adresse qu’aucune carte publique ne porte : ${a}`));
  refus.push(...lot.horsSchema.map((x) => `${x.fichier} : ${x.champ} = ${JSON.stringify(x.valeur)} refusé par le schéma de la V1`));
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const ecartsAvant = analyser(corpus).ecarts;
  const ecartsApres = analyser(avecApres(corpus, lot.apres)).ecarts;
  const reference = comparerReference(ecartsApres, ecartsAvant);

  ecrireArbitrage(o, { lot: 2, objet: 'valeurs présentes d’un seul côté (C2), diffuseurs vérifiés (R-L7)', decisions: ['02 § 3.2 (C2)', 'E3', 'TQ3 A', 'COMPTES (6/11)', 'SCHÉMA A (6/11)'], decidePar: 'editeur', le: '2026-11-06', calcule: new Date().toISOString() }, lot.changements);
  const rapport: Json = {
    lot: 2, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => c.regle),
    parChamp: compter(lot.changements, (c) => c.champ.replace(/\[\d+\]/g, '[]')),
    pages: lot.pages, horsV1: lot.horsV1, nonAppliques: lot.nonAppliques, diffuseursSansVerdict: lot.diffuseursSansVerdict,
    ecartsConnus: { avant: ecartsAvant.length, apres: ecartsApres.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  console.log(`Lot 2 (${rapport.mode}) : ${lot.changements.length} changement(s) dans ${lot.apres.size} fichier(s)`);
  for (const [r, k] of Object.entries(compter(lot.changements, (c) => c.regle))) console.log(`  ${r} : ${k}`);
  console.log(`Pages qui changent : ${lot.pages.fiches.length} fiche(s) d’œuvre, ${lot.pages.cartes.length} carte(s)`);
  console.log(`Gardés en V2 seule (SCHÉMA A) : ${lot.horsV1.length} · non appliqués : ${lot.nonAppliques.length} · diffuseurs sans verdict : ${lot.diffuseursSansVerdict}`);
  console.log(`Écarts connus : ${ecartsAvant.length} avant, ${ecartsApres.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  if (refus.length > 0) Object.assign(rapport, { refus });
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);
  if (o.appliquer) {
    const { relu, differents } = ecrireEtRelire(o, lot.apres, textes);
    const rejeu = calculerLot2(relu, verdicts).changements.length;
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, relusDifferents: differents, rejeu } });
    console.log(`Écrit : ${lot.apres.size} fichier(s) ; relus différents : ${differents.length} ; rejeu : ${rejeu} changement(s)`);
    if (differents.length + rejeu > 0) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

/** Le lot 3 : l'étoile « leur œuvre » sur la mention (`lotEtoile.ts`), avec les garde-fous d'écriture des lots 1 et 2. */
function lot3(o: Options, corpus: Corpus): number {
  const lot = calculerLot3(corpus);
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const ecartsAvant = analyser(corpus).ecarts;
  const ecartsApres = analyser(avecApres(corpus, lot.apres)).ecarts;
  const reference = comparerReference(ecartsApres, ecartsAvant);

  ecrireArbitrage(o, { lot: 3, objet: 'l’étoile « leur œuvre » (guestWork), de la reco vers sa mention', decisions: ['DV-04 A (24/10)', 'LOT3 (8/11)'], decidePar: 'editeur', le: '2026-11-08', calcule: new Date().toISOString() }, lot.changements);
  const rapport: Json = {
    lot: 3, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => c.regle),
    pages: lot.pages, auLot4: lot.auLot4,
    ecartsConnus: { avant: ecartsAvant.length, apres: ecartsApres.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  console.log(`Lot 3 (${rapport.mode}) : ${lot.changements.length} changement(s) dans ${lot.apres.size} fichier(s)`);
  console.log(`Fiches d’œuvre dont la liste des mentions change : ${lot.pages.fiches.length} · étoiles laissées au lot 4 (mention seule) : ${lot.auLot4.length}`);
  console.log(`Écarts connus : ${ecartsAvant.length} avant, ${ecartsApres.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  const auLot4 = new Set(lot.auLot4);
  const refus = [
    ...reference.nouveaux.map((e) => `écart nouveau après le lot : ${e.id} ${e.champ} ${e.classe}`),
    ...ecartsApres.filter((e) => e.champ === 'guestWork' && !auLot4.has(e.id)).map((e) => `écart de l’étoile laissé par le lot : ${e.id}`),
  ];
  if (refus.length > 0) Object.assign(rapport, { refus });
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);
  if (o.appliquer) {
    const { relu, differents } = ecrireEtRelire(o, lot.apres, textes);
    const rejeu = calculerLot3(relu).changements.length;
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, relusDifferents: differents, rejeu } });
    console.log(`Écrit : ${lot.apres.size} fichier(s) ; relus différents : ${differents.length} ; rejeu : ${rejeu} changement(s)`);
    if (differents.length + rejeu > 0) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

/** Le lot 4 : les écarts C3 décidés (`lotC3.ts`), avec les garde-fous d'écriture des lots 1 à 3. */
function lot4(o: Options, corpus: Corpus): number {
  let decisions = new Map<string, unknown>();
  let vues: DecisionsLues['vues'] = new Map();
  let le: string | undefined;
  const refus: string[] = [];
  const { texte, probleme } = lireFichierDecisions(o);
  if (o.decisions !== undefined) {
    if (texte === undefined) refus.push(probleme!);
    else {
      const lu = lireDecisions(texte);
      decisions = lu.decisions;
      vues = lu.vues;
      le = lu.le;
      refus.push(...lu.problemes);
    }
  } else if (o.appliquer) refus.push('--apply au lot 4 : --decisions <arbitrage.json> est exigé (02 § 3.3)');
  // Les types que le lot écrit doivent être ceux du schéma du corpus cible, pas seulement de celui de reco-v2.
  // La V2 les porte dans `lib/catalog/schemas.ts`, une copie de la V1 dans `content.config.ts`.
  const schema = [join(o.contenu, '..', 'lib', 'catalog', 'schemas.ts'), join(o.contenu, '..', 'content.config.ts')].find((f) => existsSync(f));
  if (schema !== undefined) {
    const lus = typesDuSchema(readFileSync(schema, 'utf8'));
    if (lus === undefined) refus.push(`${schema} : listes de types introuvables`);
    else if (canonique(lus.carte) !== canonique([...TYPES_CARTE_V1]) || canonique(lus.fiche) !== canonique([...TYPES_FICHE_V1])) {
      refus.push(`${schema} : ses listes de types ne sont plus celles que le lot 4 contrôle (TYPES_CARTE_V1, TYPES_FICHE_V1)`);
    }
  }
  const lot = calculerLot4(corpus, decisions, vues);
  refus.push(...lot.enAttente.map((x) => `sans décision : ${x.entite}|${x.champ}`));
  refus.push(...lot.decisionsSansEcart.map((k) => `décision qui ne vise aucun écart du lot 4 : ${k}`));
  refus.push(...lot.perimees.map((x) => `décision prise sur un autre état du corpus : ${x.cle} (${x.motif})`));
  refus.push(...lot.horsSchema.map((x) => `${x.fichier} : ${x.champ} = ${JSON.stringify(x.valeur)} refusé par le schéma de la V1`));
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const ecartsAvant = analyser(corpus).ecarts;
  const ecartsApres = analyser(avecApres(corpus, lot.apres)).ecarts;
  const reference = comparerReference(ecartsApres, ecartsAvant);
  refus.push(...reference.nouveaux.map((e) => `écart nouveau après le lot : ${e.id} ${e.champ} ${e.classe}`));

  // La trace des choix (`02` § 3.3) : comme aux lots 5 et 6, seul le texte accepté d'un lot réussi reste à côté du rapport.
  mkdirSync(o.sortie, { recursive: true });
  const copie = join(o.sortie, 'lot4-decisions.json');
  rmSync(copie, { force: true });
  // L'en-tête ne cite que les règles appliquées : E6 A si une union de types a été écrite, les autres selon les champs décidés.
  const champs = lot.regles.champsDecides;
  const regles = [
    ...(lot.regles.union ? ['E6 A'] : []),
    ...(champs.includes('title') || champs.includes('creator') ? ['DV-03 B'] : []),
    ...(champs.includes('title') ? ['E2 A', 'GRAPHIE A'] : []),
    ...(champs.includes('recommendedBy') ? ['02 § 2.2'] : []),
    ...(decisions.size > 0 ? [`${decisions.size} décision(s) de l’éditeur (lot4-decisions.json)`] : []),
  ];
  ecrireArbitrage(o, { lot: 4, objet: 'écarts C3 décidés œuvre par œuvre (titres, créateurs, types, recommendedBy)', decisions: regles, decidePar: 'editeur', ...(le === undefined ? {} : { le }), calcule: new Date().toISOString() }, lot.changements);
  const rapport: Json = {
    lot: 4, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => `${c.regle} ${c.champ}`),
    pages: lot.pages, typePrincipal: lot.typePrincipal, enAttente: lot.enAttente, decisionsSansEcart: lot.decisionsSansEcart, perimees: lot.perimees,
    ecartsConnus: { avant: ecartsAvant.length, apres: ecartsApres.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  console.log(`Lot 4 (${rapport.mode}) : ${lot.changements.length} changement(s) dans ${lot.apres.size} fichier(s)`);
  console.log(`Pages qui changent : ${lot.pages.fiches.length} fiche(s) d’œuvre, ${lot.pages.cartes.length} carte(s)`);
  console.log(`Cartes dont le premier type (l’icône) change : ${lot.typePrincipal.length}`);
  console.log(`En attente d’une décision : ${lot.enAttente.length} · décisions sans écart : ${lot.decisionsSansEcart.length} · prises sur un autre état du corpus : ${lot.perimees.length}`);
  console.log(`Écarts connus : ${ecartsAvant.length} avant, ${ecartsApres.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  if (refus.length > 0) Object.assign(rapport, { refus });
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);
  if (o.appliquer) {
    const { relu, differents } = ecrireEtRelire(o, lot.apres, textes);
    const rejeu = calculerLot4(relu, decisions).changements.length;
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, relusDifferents: differents, rejeu } });
    console.log(`Écrit : ${lot.apres.size} fichier(s) ; relus différents : ${differents.length} ; rejeu : ${rejeu} changement(s)`);
    if (differents.length + rejeu > 0) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  if (texte !== undefined && refus.length === 0) writeFileSync(copie, texte);
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

/** Le lot 5 : les liens sur l'œuvre (`lotLiensOeuvre.ts`), contrôlés et listés, rien d'écrit (V2 seule). */
function lot5(o: Options, corpus: Corpus): number {
  const { texte, probleme } = lireFichierDecisions(o);
  const lues = texte !== undefined ? lireDecisionsLot5(texte) : { decisions: new Map(), vues: new Map(), problemes: probleme === undefined ? [] : [probleme] };
  const { rapport, lignes, refus } = rapportLot5(corpus, lues, o.contenu);
  for (const l of lignes) console.log(l);
  mkdirSync(o.sortie, { recursive: true });
  // Seul le texte lu et accepté reste à côté du rapport : c'est lui que l'amorçage rejouera.
  const copie = join(o.sortie, 'lot5-decisions.json');
  rmSync(copie, { force: true });
  if (refus.length > 0) return refuser(o, rapport, refus);
  if (texte !== undefined) writeFileSync(copie, texte);
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

/** Le lot 6 : les surcharges de liens (`lotSurcharges.ts`), avec les garde-fous d'écriture des lots 1 à 4. */
function lot6(o: Options, corpus: Corpus): number {
  const { texte, probleme } = lireFichierDecisions(o);
  const lues: DecisionsLot6 = texte !== undefined ? lireDecisionsLot6(texte) : { decisions: new Map(), references: [], problemes: probleme === undefined ? [] : [probleme] };
  const lot = calculerLot6(corpus, lues);
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const corpusApres = avecApres(corpus, lot.apres);
  const ecartsAvant = analyser(corpus).ecarts;
  const ecartsApres = analyser(corpusApres).ecarts;
  const reference = comparerReference(ecartsApres, ecartsAvant);
  // Le modèle, rejoué sur le corpus d'après le lot, ne doit plus voir aucun écart de surcharge.
  const restants = normaliser(corpusApres).ecarts.filter((e) => e.champ === 'linkOverrides');
  // `05` § 3 : aucun attribut de lien perdu, sur les fichiers que le lot réécrit ; hors `linkOverrides`, que le lot change par construction.
  const horsSurcharges = (d: Json): Json => Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'linkOverrides'));
  const avant = new Map([...corpus.recos, ...corpus.items].filter((e) => e.donnees && lot.apres.has(e.chemin)).map((e) => [e.chemin, horsSurcharges(e.donnees!)]));
  const attributs = attributsPerdus(avant, new Map([...lot.apres].map(([c, d]) => [c, horsSurcharges(d)])));
  const copie = join(o.sortie, 'lot6-decisions.json');
  rmSync(copie, { force: true });
  // L'en-tête cite le fichier de décisions lu (dans `arbitrages/`) et ses décisions générales, s'il est accepté.
  const accepte = texte !== undefined && lues.problemes.length === 0;
  ecrireArbitrage(o, {
    lot: 6, objet: 'surcharges de liens (linkOverrides) sur la fiche, puis sur ses cartes',
    // Les règles citées sont celles appliquées : R-V4 et R-V8 seulement si un champ ou une valeur vide est retiré.
    decisions: ['DV-01 A (24/10)', '02 § 3.2 (C2)', 'R2-01', ...(lot.changements.some((c) => c.regle === REGLES_LOT6.vide) ? ['R-V4, R-V8 (vides retirés)'] : []),
      ...(accepte ? [...lues.references, basename(o.decisions!)] : [])],
    // `le` et `decidePar` viennent du fichier accepté ; sans lui (une simulation), l'en-tête le dit au lieu d'inventer une date.
    ...(accepte ? { decidePar: lues.decidePar, le: lues.le } : { simulation: 'sans fichier de décisions accepté : ni rôle ni date de décision' }), calcule: new Date().toISOString(),
  }, lot.changements);
  const rapport: Json = {
    lot: 6, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => c.regle), ecrits: lot.ecrits, cartesAffichees: lot.cartesAffichees,
    enAttente: lot.enAttente, formes: lot.formes, decisionsSansSurcharge: lot.decisionsSansSurcharge, perimees: lot.perimees, dejaAppliquees: lot.dejaAppliquees,
    copiesRestantes: lot.copiesRestantes, ecartsRestants: restants.map((e) => `${e.entite} ${e.classe}`),
    attributs: { liensCompares: attributs.liensCompares, perdus: attributs.perdus.length },
    classement: { effets: lot.effets, surcharges: lot.classement },
    ecartsConnus: { avant: ecartsAvant.length, apres: ecartsApres.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  console.log(`Lot 6 (${rapport.mode}) : ${lot.changements.length} changement(s) dans ${lot.apres.size} fichier(s) (${lot.ecrits.fiches.length} fiche(s), ${lot.ecrits.cartes.length} carte(s))`);
  console.log(`Cartes dont les liens affichés changent : ${lot.cartesAffichees.length} · la fiche n’affiche pas les surcharges (02 § 4.4)`);
  console.log(`Surcharges des cartes publiques après le lot : ${JSON.stringify(lot.effets)} · recos non publiques qui portent, sous un libellé décidé, autre chose que la décision : ${lot.copiesRestantes.length}`);
  console.log(`Contredites (C3) sans décision : ${lot.enAttente.length} · formes à ramener au lot 1 : ${lot.formes.length} · décisions sans surcharge : ${lot.decisionsSansSurcharge.length} · périmées : ${lot.perimees.length} · déjà appliquées : ${lot.dejaAppliquees.length} · écarts du modèle après le lot : ${restants.length}`);
  console.log(`Attributs de lien : ${attributs.liensCompares} liens comparés, ${attributs.perdus.length} perdu(s)`);
  console.log(`Écarts connus : ${ecartsAvant.length} avant, ${ecartsApres.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  const refus = [
    ...lues.problemes,
    ...lot.enAttente.map((x) => `surcharge contredite, sans décision : ${x.oeuvre} « ${x.libelle} » (${x.adresses.join(' | ')})`),
    ...lot.formes.map((x) => `deux formes d’une même adresse, à ramener par le lot 1 : ${x.oeuvre} « ${x.libelle} »`),
    ...lot.decisionsSansSurcharge.map((k) => `décision qui ne vise aucune surcharge : ${k}`),
    ...lot.perimees.map((x) => `décision prise sur d’autres adresses : ${x.oeuvre} « ${x.libelle} » (vu ${x.vues.join(' | ')}, corpus ${x.adresses.join(' | ')})`),
    ...lot.horsSchema.map((x) => `${x.fichier} : linkOverrides = ${JSON.stringify(x.valeur)} refusé par le schéma de la V1`),
    ...lot.cartesAffichees.filter((c) => !c.decidee).map((c) => `carte dont les liens affichés changeraient sans décision : ${c.carte}`),
    ...attributs.perdus.map((x) => `attribut de lien perdu : ${x}`),
    ...(lot.enAttente.length + lot.formes.length + lot.perimees.length > 0 ? [] : restants.map((e) => `écart de surcharge que le modèle voit encore après le lot : ${e.entite} ${e.classe}`)),
    ...reference.nouveaux.map((e) => `écart nouveau après le lot : ${e.id} ${e.champ} ${e.classe}`),
  ];
  if (refus.length > 0) Object.assign(rapport, { refus });
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);
  if (o.appliquer) {
    const { relu, surDisque, differents } = ecrireEtRelire(o, lot.apres, textes);
    const rejeu = calculerLot6(relu, lues).changements.length;
    // `05` § 3, comme au lot 1 : aucun attribut de lien perdu, aussi sur les fichiers relus du disque.
    const apresEcriture = attributsPerdus(avant, new Map([...surDisque].map(([c, d]) => [c, horsSurcharges(d)])));
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, relusDifferents: differents, attributsPerdus: apresEcriture.perdus.length, rejeu } });
    console.log(`Écrit : ${lot.apres.size} fichier(s) ; relus différents : ${differents.length} ; attributs perdus : ${apresEcriture.perdus.length} ; rejeu : ${rejeu} changement(s)`);
    if (differents.length + apresEcriture.perdus.length + rejeu > 0) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  // Seul le texte lu et accepté, d'un lot réussi, reste à côté du rapport.
  if (texte !== undefined && refus.length === 0) writeFileSync(copie, texte);
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}

const lanceDirectement =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (lanceDirectement) process.exitCode = principal(process.argv.slice(2));
