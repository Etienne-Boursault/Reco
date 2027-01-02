#!/usr/bin/env node
/**
 * Rejoue les vecteurs figés du JSON canonique, de l'empreinte, de la clé d'un
 * lien et de `lotSha256` (`03` § 2.1, PR03-D6), sous le Node qui lance ce
 * script : `scripts/avant-fusion.sh` le joue sous Node 22.18.0 et 24.11.1
 * (le test « JSON canonique » de `05` § 4).
 *
 *   node scripts/rejouer-vecteurs.ts [<vecteurs-canonique.json> <vecteurs-lot.json>]
 *
 * Sans argument, les deux fichiers du dépôt (`src/lib/catalog/`). TypeScript
 * exécuté tel quel par Node (≥ 22.18), qui prouve aussi que le noyau ne
 * dépend d'aucun module virtuel `astro:*` : le site l'importera ainsi.
 *
 * Code de sortie : 0 les 32 vecteurs identiques ; 3 un écart (le même code que
 * le constructeur, PR-03c) ; 2 erreur d'usage.
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOMBRE_ATTENDU, rejouerVecteurs } from '../src/lib/catalog/vecteurs.ts';

export function principal(args: readonly string[]): number {
  if (args.length !== 0 && args.length !== 2) {
    console.error('Usage : node scripts/rejouer-vecteurs.ts [<vecteurs-canonique.json> <vecteurs-lot.json>]');
    return 2;
  }
  const ecarts = rejouerVecteurs(args.length === 2 ? { canonique: resolve(args[0]), lot: resolve(args[1]) } : undefined);
  if (ecarts.length > 0) {
    console.error(`${ecarts.length} écart(s) dans les vecteurs, sous Node ${process.version} :`);
    for (const e of ecarts) console.error(`  ${e}`);
    return 3;
  }
  console.log(`${NOMBRE_ATTENDU}/${NOMBRE_ATTENDU} vecteurs identiques sous Node ${process.version}`);
  return 0;
}

/** Le chemin réel, liens et casse résolus ; un chemin qui ne se résout pas ne désigne pas ce script. */
function reel(chemin: string): string | undefined {
  try {
    return realpathSync.native(chemin);
  } catch {
    return undefined;
  }
}

// Les deux côtés par leur chemin réel (revue 1 de PR-03a, F9, 16/11) : lancé par un lien,
// l'ancienne comparaison de textes ne reconnaissait pas le script, qui sortait en 0 sans rien rejouer.
const ici = reel(fileURLToPath(import.meta.url));
const lanceDirectement = process.argv[1] !== undefined && ici !== undefined && reel(process.argv[1]) === ici;
if (lanceDirectement) process.exitCode = principal(process.argv.slice(2));
