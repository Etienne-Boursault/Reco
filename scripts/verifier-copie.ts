#!/usr/bin/env node
/**
 * La vérification d'une copie des données de la V2, en lecture seule (PR-SAUVEGARDE, S2 ; plan `pr-sauvegarde.md`
 * § 2, SAUV-D5 et SAUV-D6) :
 *
 *   node scripts/verifier-copie.ts --copie <dossier> --source <id> --etat <fichier>
 *
 * `--copie` reproduit les chemins de la racine de venus (SAUV-D4) : `editorial/` (le contenu), `vignettes/`,
 * `arbitrages/`, `publication/` et `output/` (la sortie de la chaîne). `--etat` est le seul fichier écrit : l'état
 * assemblé en essai (`assemblerEtat`, S1), jamais sous la copie (code 2) ; dans le conteneur `verif-copie`, c'est un
 * `tmpfs`. La dernière publication confirmée (`derniereConfirmee`) donne `--export` et `--attendu`. Le constructeur
 * (`principal` de `construire-publication.ts`, `--verifier-seulement`) juge le reste, sans variable d'environnement :
 * seule la copie compte.
 *
 * La référence datée des écarts est celle de la copie (`donnees-outils/`, plan pr-sans-donnees § 3, 31/12/2026). Une
 * copie d'avant ne l'a pas : celle de l'image la juge tant qu'elle existe, et une note le dit ; ensuite, refus
 * `reference`, et la copie se vérifie avec l'image de son époque. Une référence de la copie illisible refuse, sans repli.
 *
 * Le fichier des créateurs signalés est aussi celui de la copie, sans aucun repli (PR-SIGNALEMENTS § 4.3, 1/1/2027) :
 * avec une liste d'une autre date, l'empreinte attendue ne serait plus celle de la publication. Absent, refus
 * `signalements` : la copie se vérifie avec l'image de son époque.
 *
 * Sortie : une seule ligne JSON `{ v, statut, numero, empreinte, gardes, refus, notes }` ; `numero` et `empreinte` sont
 * ceux de la dernière publication confirmée (0 et `null` s'il n'y en a pas), `null` et `null` si le registre n'a pas
 * pu être lu. Codes : 0 copie saine, ou qui ne porte que des règles gardées ; 1 copie abîmée ; 2 erreur d'usage.
 *
 * Choix qui peuvent surprendre :
 * - SAUV-D6 et SV-Q2 B (25/11) : une règle rouge du corpus, qu'un corpus de travail peut porter (une décision qui
 *   attend Étienne), est **notée** (`gardes`, statut `gardee`) et ne refuse pas la copie ; la liste est fermée
 *   (`GARDEES`) et tout le reste refuse, règle inconnue comprise. `REFUSEES` ne sert qu'à l'inventaire de VC-7 ;
 * - une `Refus` du constructeur, son code 2 ou 3, et une exception refusent aussi, avec leur texte (F4) : jamais un
 *   succès muet, jamais un défaut avalé ;
 * - la sortie d'erreur du constructeur est captée pour être rendue dans `refus`, puis remise.
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { principal as construire } from './construire-publication.ts';
import type { Dependances } from './construire-publication.ts';
import { cheminReel, estSous } from './construire-publication-options.ts';
import { cheminReference } from '../src/lib/catalog/reference.ts';
import type { Bloquant } from '../src/lib/catalog/reglesPublication.ts';
import { chemins } from '../src/publieur/dossier.ts';
import { assemblerEtat } from '../src/publieur/etatDeTravail.ts';
import { derniereConfirmee, lirePublications } from '../src/publieur/registres.ts';

/** SAUV-D6 : les règles éditoriales qu'un corpus de travail peut porter ; la copie est gardée, la règle notée. */
export const GARDEES: readonly string[] = [
  'gel-en-attente', 'vue', 'ecart-nouveau', 'ecart-disparu', 'citation-hors-public', 'identifiant-non-publie',
  'redirection-cible-non-publiee', 'REDIR', 'VIGN', 'registre-desaccord', 'registre-inconnu', 'signalement-sans-oeuvre',
];
/** Les règles qui refusent, connues du code du catalogue (VC-7) ; toute autre refuse aussi. */
export const REFUSEES: readonly string[] = [
  'lecture', 'export', 'attendu', 'collection-vide', 'source-absente', 'source-manquante', 'type-champ', 'vignettes-introuvables',
  'reference', 'signalements', 'sans-id', 'doublon', 'format-identifiant', 'redirection-format', 'redirection-chaine',
  'CLE-DOUBLE', 'CLE-ETRANGERE', 'CLE-LIEN', 'COPIE-INTERDITE', 'FMT', 'LISTE-FERMEE', 'RANGS', 'R-V1', 'SOURCE',
];

export interface Verdict {
  v: 1;
  statut: 'saine' | 'gardee' | 'abimee';
  numero: number | null;
  empreinte: string | null;
  gardes: Bloquant[];
  refus: Bloquant[];
  notes: string[];
}

/** SAUV-D6 : les bloquants de la liste fermée sont gardés, tous les autres refusent. */
export function trier(bloquants: readonly Bloquant[]): { gardes: Bloquant[]; refus: Bloquant[] } {
  return { gardes: bloquants.filter((b) => GARDEES.includes(b.regle)), refus: bloquants.filter((b) => !GARDEES.includes(b.regle)) };
}

/** `referenceImage` : la référence datée livrée avec ce code ; un test la remplace ou la retire. */
export interface DependancesCopie extends Dependances { referenceImage?: string }

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Juge `copie` ; ne lève jamais : une exception devient un refus « illisible » (F4). */
export function verifierCopie(copie: string, source: string, etat: string, dep: DependancesCopie = {}): Verdict {
  const verdict: Verdict = { v: 1, statut: 'abimee', numero: null, empreinte: null, gardes: [], refus: [], notes: [] };
  const erreurs: string[] = [];
  const erreur = console.error;
  console.error = (...m: unknown[]): void => void erreurs.push(m.join(' '));
  try {
    const publication = join(copie, 'publication');
    const c = derniereConfirmee(lirePublications(publication));
    verdict.numero = c?.numero ?? 0;
    verdict.empreinte = c?.empreinte ?? null;
    const dansLaCopie = join(copie, 'donnees-outils', 'divergences-connues.json');
    let reference = dansLaCopie;
    if (!existsSync(dansLaCopie)) {
      reference = dep.referenceImage ?? cheminReference(RACINE);
      const manque = 'la copie n’a pas donnees-outils/divergences-connues.json';
      if (!existsSync(reference)) {
        verdict.refus.push({ regle: 'reference', cle: dansLaCopie, message: `${manque}, et cette image n’a plus de référence datée : vérifier cette copie avec l’image de son époque` });
        return verdict;
      }
      verdict.notes.push(`${manque} : jugée avec la référence de l’image`);
    }
    const signalements = join(copie, 'donnees-outils', 'creator-flags.json');
    if (!existsSync(signalements)) {
      verdict.refus.push({ regle: 'signalements', cle: signalements, message: 'la copie n’a pas donnees-outils/creator-flags.json : vérifier cette copie avec l’image de son époque' });
      return verdict;
    }
    writeFileSync(etat, assemblerEtat(publication, source, join(copie, 'output'), (l) => void verdict.notes.push(l), { essai: true }).texte);
    const recu: { rapport?: Record<string, unknown> } = {};
    const code = construire([
      '--contenu', join(copie, 'editorial'), '--source', source, '--vignettes', join(copie, 'vignettes'), '--arbitrages', join(copie, 'arbitrages'),
      '--reference', reference, '--creator-flags', signalements, '--etat', etat, '--verifier-seulement',...(c === undefined ? [] : ['--export', chemins(publication).exportDe(c.numero), '--attendu', c.empreinte]),
    ], { ...dep, env: {}, rapporter: (r) => void (recu.rapport = r) });
    const { gardes, refus } = trier((recu.rapport?.bloquants ?? []) as Bloquant[]);
    verdict.gardes = gardes;
    verdict.refus = refus;
    // Une `Refus`, le code 2 ou 3 : le constructeur ne rend aucun rapport, et son message est sur la sortie d'erreur.
    if (recu.rapport === undefined) verdict.refus.push({ regle: 'constructeur', message: `le constructeur sort en ${code} sans rapport : ${erreurs.join(' ')}` });
    verdict.statut = verdict.refus.length > 0 ? 'abimee' : verdict.gardes.length > 0 ? 'gardee' : 'saine';
  } catch (e) {
    verdict.refus.push({ regle: 'illisible', message: (e as Error).message });
  } finally {
    console.error = erreur;
  }
  return verdict;
}

const USAGE = 'Usage : node scripts/verifier-copie.ts --copie <dossier> --source <id> --etat <fichier>\nCodes : 0 copie saine ou à règles gardées ; 1 copie abîmée ; 2 erreur d\'usage.';

/** La ligne de commande ; rend le code de sortie. */
export function principal(args: readonly string[], dep: DependancesCopie = {}): number {
  const vues = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const a = args[i];
    if (!['--copie', '--source', '--etat'].includes(a) || vues.has(a) || args[i + 1] === undefined || args[i + 1].startsWith('--')) {
      console.error(`${a} : option inconnue, répétée ou sans valeur\n${USAGE}`);
      return 2;
    }
    vues.set(a, args[i + 1]);
  }
  const [copie, source, etat] = ['--copie', '--source', '--etat'].map((a) => vues.get(a));
  if (copie === undefined || source === undefined || etat === undefined) {
    console.error(`--copie, --source et --etat sont exigées\n${USAGE}`);
    return 2;
  }
  if (estSous(resolve(etat), resolve(copie))) {
    console.error(`--etat ${etat} est sous la copie : la vérification n'écrit rien dans la copie`);
    return 2;
  }
  const verdict = verifierCopie(resolve(copie), source, resolve(etat), dep);
  console.log(JSON.stringify(verdict));
  return verdict.statut === 'abimee' ? 1 : 0;
}

// Lancé directement : les deux côtés par leur chemin réel, comme `construire-publication.ts` (F9).
const lanceDirectement = process.argv[1] !== undefined && cheminReel(process.argv[1]) === cheminReel(fileURLToPath(import.meta.url));
if (lanceDirectement) process.exitCode = principal(process.argv.slice(2));
