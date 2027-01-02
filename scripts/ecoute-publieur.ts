#!/usr/bin/env node
/**
 * Le lanceur de l'écoute du publieur (plan PR-07b § 1.3 ; `04` § 6) : `demarrer` de `src/publieur/ecoute.ts` sur
 * l'environnement du processus. Code 0 « écran coupé » (`RECO_PUBLICATION_UI` ne vaut pas 1), code 2 une configuration
 * fausse (PR07b-D26), code 1 un port ou une socket qui ne s'ouvre pas (revue 1 de 07b-3, T1-4 ; S-2, PR-ATELIER D2a) ; sinon l'écoute tourne jusqu'à l'arrêt du processus. Hors de `src/`, comme `scripts/publieur.ts`,
 * pour que la ligne qui lance ne compte pas dans la couverture.
 *
 * TypeScript exécuté tel quel par Node (≥ 22.18).
 */
import { demarrer } from '../src/publieur/ecoute.ts';

const r = await demarrer(process.env, { ecrire: (l) => console.error(l) });
if (typeof r === 'number') process.exitCode = r;
