/**
 * Le lot 7 de `lot-valeurs.ts` (`05` § 3) : les redirections qui partent d'une
 * fiche vivante, tranchées par le fichier de décisions (`lotRedirection.ts`).
 *
 * `--apply` exige `--decisions`. Avant d'écrire quoi que ce soit, chaque fusion
 * passe par le registre en simulation (`tools/fusionner_fiche.py --simuler`) :
 * ses refus, et la table qu'il laisserait, qui doit être celle calculée.
 * L'écriture est refusée aussi si la table ou le corpus sont ambigus, si une
 * source n'a pas de décision, si une décision ne s'applique pas ou ne vise
 * aucune source, si la table n'est pas dans la forme où le registre l'écrit
 * (il la réécrirait toute), si le corpus d'après le lot voit encore une
 * redirection depuis une fiche vivante, un contrôle bloquant nouveau, un
 * attribut de lien perdu ou un écart connu nouveau. Le lot réécrit les
 * citations et la fiche gardée, puis les fusions passent par le registre
 * (R-ID-8), qui écrit la redirection et supprime la fiche ; il relit le corpus,
 * compare la table à celle calculée et rejoue le calcul, qui ne doit plus rien
 * trouver à écrire. Une panne entre l'écriture et la fusion laisse la fiche
 * vivante et redirigée, ses citations repointées : la passe suivante termine
 * la fusion (l'ordre que prescrit `fusionner_fiche`, PR-01b).
 * Rapports : `lot7-arbitrage.json`, `lot7-rapport.json`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { EOL } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyser, type Corpus, type Json, type Rapport } from '../src/lib/catalog/invariants.ts';
import { FICHIER_REDIRECTIONS } from '../src/lib/catalog/lireCorpus.ts';
import { attributsPerdus, canonique, parPointDeCode, serialiser } from '../src/lib/catalog/lotControles.ts';
import { calculerLot7, lireDecisionsLot7, type DecisionsLot7, type Fusion, type ResultatLot7 } from '../src/lib/catalog/lotRedirection.ts';
import { comparerReference } from '../src/lib/catalog/reference.ts';
import { avecApres, compter, ecrireArbitrage, ecrireEtRelire, ecrireRapport, lireFichierDecisions, refuser, textesFideles } from './lot-commun.ts';
import type { Options } from './lot-commun.ts';

const SOURCES_VIVANTES = ['redirection-source-vivante-avec-page', 'redirection-source-vivante-sans-page'];
const TOOLS = fileURLToPath(new URL('../tools', import.meta.url));
const PYTHON = process.env.RECO_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');

/** La table telle que le registre l'écrit (`redirections_oeuvres.ecrire`) : clés triées par point de code, deux espaces, fins de ligne du système. */
const commeLeRegistre = (table: Record<string, unknown>): string =>
  serialiser(Object.fromEntries(Object.entries(table).sort(([a], [b]) => parPointDeCode(a, b))), { indentation: '  ', finDeLigne: EOL === '\r\n' ? '\r\n' : '\n', finale: true });

/** Le corpus tel que le lot le laisserait : fichiers réécrits, fiches fusionnées retirées, table des redirections. */
function corpusApres(corpus: Corpus, lot: ResultatLot7): Corpus {
  const c = avecApres(corpus, lot.apres);
  const parties = new Set(lot.fusions.map((f) => f.perdante));
  return { ...c, items: c.items.filter((e) => !parties.has(e.chemin)), redirections: lot.redirections ?? corpus.redirections };
}

/** Les identifiants qu'un contrôle bloquant d'après signale et que le même contrôle ne signalait pas avant ; un contrôle neuf sans identifiant compte aussi. */
const bloquantsNouveaux = (avant: Rapport, apres: Rapport): string[] =>
  apres.bloquants.flatMap((v) => {
    const memes = avant.bloquants.filter((w) => w.regle === v.regle);
    if (v.ids.length === 0) return memes.length === 0 ? [`${v.regle} (${v.message})`] : [];
    const connus = new Set(memes.flatMap((w) => w.ids));
    const neufs = v.ids.filter((id) => !connus.has(id));
    return neufs.length > 0 ? [`${v.regle} (${neufs.join(', ')})`] : [];
  });

/** `tools/fusionner_fiche.py` sur toutes les fusions : rend la sortie, ou la raison pour laquelle il n'a pas abouti. */
function registre(o: Options, fusions: Fusion[], simuler: boolean): { sortie?: string; echec?: string } {
  const args = ['fusionner_fiche.py', ...fusions.map((f) => join(o.contenu, f.perdante)), ...fusions.flatMap((f) => ['--vers', f.vers]), ...(simuler ? ['--simuler'] : [])];
  const p = spawnSync(PYTHON, args, { cwd: TOOLS, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (p.error !== undefined) return { echec: `${PYTHON} ne se lance pas : ${p.error.message}` };
  if (p.status !== 0) return { echec: `${`${p.stdout ?? ''}${p.stderr ?? ''}`.trim() || 'sans message'} (code ${p.status})` };
  return { sortie: p.stdout ?? '' };
}

/** Les refus du registre en simulation, et l'écart entre sa table et celle calculée. */
function verifierParLeRegistre(o: Options, lot: ResultatLot7, cheminTable: string): string[] {
  if (lot.fusions.length === 0) return [];
  const { sortie, echec } = registre(o, lot.fusions, true);
  if (echec !== undefined) return [`simulation par le registre impossible : ${echec}`];
  let rendu: { refus?: unknown; tables?: Record<string, unknown> };
  try {
    rendu = JSON.parse(sortie!);
  } catch {
    return [`simulation par le registre illisible : ${sortie!.slice(0, 200)}`];
  }
  const refus = Array.isArray(rendu.refus) ? rendu.refus.map((r) => `refus du registre : ${String(r)}`) : ['simulation par le registre : refus manque'];
  const tables = Object.entries(rendu.tables ?? {});
  const sienne = tables.length === 1 && tables[0][0].toLowerCase() === cheminTable.toLowerCase() ? tables[0][1] : undefined;
  if (sienne === undefined || canonique(sienne as Json) !== canonique((lot.redirections ?? {}) as Json)) {
    refus.push(`la table que laisserait le registre diffère de celle calculée : ${JSON.stringify(rendu.tables).slice(0, 300)}`);
  }
  return refus;
}

export function lot7(o: Options, corpus: Corpus): number {
  const { texte, probleme } = lireFichierDecisions(o);
  const lues: DecisionsLot7 = texte !== undefined ? lireDecisionsLot7(texte) : { decisions: new Map(), references: [], problemes: probleme === undefined ? [] : [probleme] };
  const lot = calculerLot7(corpus, lues);
  const textes = textesFideles(o, lot.apres);
  if (textes === undefined) return 1;
  const cheminTable = join(o.contenu, FICHIER_REDIRECTIONS);
  const tableHorsForme = lot.redirections !== undefined && readFileSync(cheminTable, 'utf8') !== commeLeRegistre(corpus.redirections);
  const parLeRegistre = verifierParLeRegistre(o, lot, cheminTable);
  const rapportAvant = analyser(corpus);
  const rapportApres = analyser(corpusApres(corpus, lot));
  const reference = comparerReference(rapportApres.ecarts, rapportAvant.ecarts);
  const restantes = [...rapportApres.bloquants, ...rapportApres.avertissements].filter((v) => SOURCES_VIVANTES.includes(v.regle)).flatMap((v) => v.ids);
  const nouveaux = bloquantsNouveaux(rapportAvant, rapportApres);
  // `05` § 3 : aucun attribut de lien perdu sur les fichiers que le lot réécrit ; hors `aliases` et `itemId`, qu'il change par construction.
  const horsLot = (d: Json): Json => Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'aliases' && k !== 'itemId'));
  const avant = new Map([...corpus.items, ...corpus.mentions].filter((e) => e.donnees && lot.apres.has(e.chemin)).map((e) => [e.chemin, horsLot(e.donnees!)]));
  const attributs = attributsPerdus(avant, new Map([...lot.apres].map(([c, d]) => [c, horsLot(d)])));
  const copie = join(o.sortie, 'lot7-decisions.json');
  rmSync(copie, { force: true });
  const accepte = texte !== undefined && lues.problemes.length === 0;
  ecrireArbitrage(o, {
    lot: 7, objet: 'redirections depuis une fiche vivante', decisions: ['02 § 7.4', 'R-ID-5', 'R-ID-8', 'ADR 0053', ...(accepte ? [...lues.references, basename(o.decisions!)] : [])],
    ...(accepte ? { decidePar: lues.decidePar, le: lues.le } : { simulation: 'sans fichier de décisions accepté : ni rôle ni date de décision' }), calcule: new Date().toISOString(),
  }, lot.changements);
  const rapport: Json = {
    lot: 7, mode: o.appliquer ? 'application' : 'simulation', contenu: o.contenu,
    fichiers: { lus: corpus.recos.length + corpus.items.length + corpus.mentions.length, changes: lot.apres.size, fusions: lot.fusions.map((f) => `${f.perdante} → ${f.vers}`) },
    changements: lot.changements.length, parRegle: compter(lot.changements, (c) => c.regle), pages: lot.pages, adressesRedirigees: lot.adressesRedirigees,
    sources: lot.sources, tableInvalide: lot.tableInvalide, enAttente: lot.enAttente, refusDeFusion: lot.refus, parLeRegistre, perimees: lot.perimees, dejaAppliquees: lot.dejaAppliquees,
    nomsPartages: lot.nomsPartages, sourcesVivantesApres: restantes, attributs: { liensCompares: attributs.liensCompares, perdus: attributs.perdus.length },
    ecartsConnus: { avant: rapportAvant.ecarts.length, apres: rapportApres.ecarts.length, disparus: reference.disparus, nouveaux: reference.nouveaux },
  };
  console.log(`Lot 7 (${rapport.mode}) : ${lot.changements.length} changement(s), ${lot.apres.size} fichier(s) réécrit(s), ${lot.fusions.length} fusion(s), table des redirections ${lot.redirections === undefined ? 'inchangée' : 'réécrite'}`);
  console.log(`Redirections depuis une fiche vivante : ${lot.sources.length} avant (${lot.sources.join(', ') || 'aucune'}), ${restantes.length} après · sans décision : ${lot.enAttente.length} · refusées : ${lot.refus.length} · par le registre : ${parLeRegistre.length} refus · périmées : ${lot.perimees.length} · déjà appliquées : ${lot.dejaAppliquees.length}`);
  console.log(`Pages qui changent : ${lot.pages.length} (la différence de dist/ doit être vide) · adresse(s) redirigée(s) autrement : ${lot.adressesRedirigees.length} · noms partagés avec une autre fiche : ${lot.nomsPartages.length}`);
  for (const n of lot.nomsPartages) console.log(`  ! nom partagé : ${n}`);
  console.log(`Attributs de lien : ${attributs.liensCompares} liens comparés, ${attributs.perdus.length} perdu(s)`);
  console.log(`Écarts connus : ${rapportAvant.ecarts.length} avant, ${rapportApres.ecarts.length} après (disparus ${reference.disparus.length}, nouveaux ${reference.nouveaux.length})`);
  const refus = [
    ...lues.problemes,
    ...lot.tableInvalide,
    ...lot.enAttente.map((id) => `redirection depuis une fiche vivante, sans décision : ${id}`),
    ...lot.refus.map((x) => `fusion refusée : ${x}`),
    ...parLeRegistre,
    ...lot.perimees.map((id) => `décision qui ne vise aucune redirection depuis une fiche vivante : ${id}`),
    ...(tableHorsForme ? [`${FICHIER_REDIRECTIONS} n’est pas dans la forme où le registre l’écrit : il la réécrirait toute`] : []),
    ...(lot.enAttente.length + lot.refus.length + lot.tableInvalide.length > 0 ? [] : restantes.map((id) => `redirection depuis une fiche vivante encore là après le lot : ${id}`)),
    ...nouveaux.map((x) => `contrôle bloquant nouveau après le lot : ${x}`),
    ...attributs.perdus.map((x) => `attribut de lien perdu : ${x}`),
    ...reference.nouveaux.map((e) => `écart nouveau après le lot : ${e.id} ${e.champ} ${e.classe}`),
  ];
  if (refus.length > 0) Object.assign(rapport, { refus });
  if (o.appliquer && refus.length > 0) return refuser(o, rapport, refus);
  if (o.appliquer) {
    let echec: string | undefined;
    // Les citations sont repointées avant : le registre refuse une fiche encore citée (R-ID-5).
    const { relu, differents } = ecrireEtRelire(o, lot.apres, textes, () => {
      if (lot.fusions.length > 0) echec = registre(o, lot.fusions, false).echec;
    });
    const rejeu = calculerLot7(relu, lues);
    // La table relue doit être celle calculée, dans la forme du registre.
    const tableDifferente = lot.redirections !== undefined && readFileSync(cheminTable, 'utf8') !== commeLeRegistre(lot.redirections);
    // Le registre traite les paires dans l'ordre : une fusion faite se voit à sa fiche disparue, même si une suivante a échoué.
    const faites = lot.fusions.filter((f) => !existsSync(join(o.contenu, f.perdante))).length;
    Object.assign(rapport, { ecriture: { fichiers: lot.apres.size, fusions: faites, echec, relusDifferents: differents, tableDifferente, rejeu: rejeu.changements.length, sourcesApres: rejeu.sources } });
    console.log(`Écrit : ${lot.apres.size} fichier(s), ${faites} fusion(s) par le registre sur ${lot.fusions.length} ; relus différents : ${differents.length} ; table relue différente : ${tableDifferente ? 'oui' : 'non'} ; rejeu : ${rejeu.changements.length} changement(s), ${rejeu.sources.length} source(s) vivante(s)`);
    if (echec !== undefined) console.error(`  ✗ fusion par le registre : ${echec}`);
    if (echec !== undefined || differents.length + rejeu.changements.length + rejeu.sources.length > 0 || tableDifferente) {
      ecrireRapport(o, rapport);
      return 1;
    }
  }
  if (texte !== undefined && refus.length === 0) writeFileSync(copie, texte);
  ecrireRapport(o, rapport);
  console.log(`Rapports : ${o.sortie}`);
  return 0;
}
