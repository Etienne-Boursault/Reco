#!/usr/bin/env node
/**
 * Le publieur lancé sous le verrou de la chaîne par le tour (PR-ATELIER, tranche C2a, plan § 3.5) : `lancerSousVerrou` de
 * `src/publieur/sousVerrou.ts` sur les arguments et l'environnement du processus, et son code de sortie (75 : le verrou est
 * tenu). `publieur-sous-verrou.ts <commande> --source <id> …` lance une commande du publieur ; `--python <outil> …`, un outil
 * Python (la réconciliation) sous le même verrou. Hors de `src/`, comme `scripts/publieur.ts`, pour que la ligne qui lance
 * ne compte pas dans la couverture.
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { lancerSousVerrou } from '../src/publieur/sousVerrou.ts';

process.exitCode = lancerSousVerrou(process.argv.slice(2), process.env);
