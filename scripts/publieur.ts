#!/usr/bin/env node
/**
 * Le lanceur du publieur de venus (plan PR-07v § 16.1, PR07v-D72) : `principal` de
 * `src/publieur/principal.ts`, sur les arguments et l'environnement du processus, et son code de
 * sortie. Hors de `src/`, pour que la ligne qui lance ne compte pas dans la couverture de
 * `src/publieur/`. Le verrou `publication/.publication.lock` est pris par la ligne qui lance ce
 * script (`flock`, PR07v-D4), qui pose `RECO_PUBLICATION_VERROU=1`.
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { principal } from '../src/publieur/principal.ts';

process.exitCode = await principal(process.argv.slice(2), { env: process.env });
