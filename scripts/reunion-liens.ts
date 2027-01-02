#!/usr/bin/env node
/**
 * Écrit la fixture du test croisé de la réunion des liens (plan 2c-3, § 6.1,
 * 2c-3a) : pour chaque œuvre du corpus qui a une carte prise, ce que la
 * construction réunit sur elle (`src/lib/catalog/reunionLiens.ts`), sans
 * `decisionsLiens` et avec la forme fixe.
 *
 *   node scripts/reunion-liens.ts [--contenu tests/fixtures/corpus-exemple] [--sortie tests/fixtures/liens/reunion.json]
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18), en lecture seule sur le
 * corpus. Par défaut le corpus d'exemple (les vraies données sortent de Git,
 * PR sans données, tranche 6b). La fixture du dépôt ne s'écrit que sur lui :
 * avec la `--sortie` par défaut, un autre `--contenu` est refusé (revue de M2,
 * 15/11), et le script refuse un arbre où `src/`, le corpus d'exemple ou
 * lui-même diffèrent de `HEAD`, fichiers non suivis compris : la fixture nomme
 * un commit qui la produit. `tests/test_liens_oeuvre.py` exige que le portage
 * Python rende les mêmes lignes ; à relancer après un changement des règles ou
 * du corpus d'exemple, et à relire dans la PR qui la change. Les vraies
 * données : `npm run controle:donnees` l'écrit dans un dossier temporaire.
 *
 * Code de sortie : 0 écrite ; 1 arbre différent de HEAD ; 2 erreur d'usage
 * (dont un autre corpus vers la fixture du dépôt).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireCorpus } from '../src/lib/catalog/lireCorpus.ts';
import { normaliser } from '../src/lib/catalog/normaliser.ts';
import { formaterReunion, lignesReunion } from '../src/lib/catalog/reunionLiens.ts';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args: string[]): string => execFileSync('git', args, { cwd: RACINE, encoding: 'utf8' });

const CONTENU = resolve(RACINE, 'tests/fixtures/corpus-exemple');
const FIXTURE = resolve(RACINE, 'tests/fixtures/liens/reunion.json');

function principal(args: string[]): number {
  let contenu = CONTENU;
  let sortie = FIXTURE;
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === '--contenu' && args[i + 1] !== undefined) contenu = resolve(args[i + 1]);
    else if (args[i] === '--sortie' && args[i + 1] !== undefined) sortie = resolve(args[i + 1]);
    else {
      console.error('usage : node scripts/reunion-liens.ts [--contenu <dossier>] [--sortie <fichier>]');
      return 2;
    }
  }
  if (sortie === FIXTURE && contenu !== CONTENU) {
    console.error('la fixture du dépôt ne s’écrit que sur tests/fixtures/corpus-exemple, le corpus du commit qu’elle nomme : fixture non écrite.');
    return 2;
  }
  if (sortie === FIXTURE && git('status', '--porcelain', '--untracked-files=all', '--', 'src', 'tests/fixtures/corpus-exemple', 'scripts/reunion-liens.ts').trim() !== '') {
    console.error('src/, le corpus d’exemple ou le script diffèrent du commit courant : fixture non écrite.');
    return 1;
  }
  const commit = git('rev-parse', '--short=8', 'HEAD').trim();
  const lignes = lignesReunion(normaliser(lireCorpus(contenu), { formeFixe: true }));
  const texte = formaterReunion(lignes, commit);
  writeFileSync(sortie, texte);
  console.log(`${lignes.length} œuvres écrites dans ${sortie} (${Buffer.byteLength(texte, 'utf8')} octets, corpus au commit ${commit})`);
  return 0;
}

process.exitCode = principal(process.argv.slice(2));
