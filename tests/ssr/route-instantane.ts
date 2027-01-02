/**
 * Route de TEST : ce que le lecteur des pages rend de l'instantané capturé
 * pour cette requête (PR-04c, plan PR-04 § 7.4, PR04-D21).
 *
 * Elle n'existe que dans un build `RECO_TEST_ROUTES=1`
 * (`routesDuBuild.mjs` l'injecte alors en `/__tests/instantane`, rendue à la
 * demande), jamais en production, qui ne pose pas `RECO_TEST_ROUTES`. Elle vit
 * dans `tests/` pour la même raison. C'est le bout en bout
 * (`verifier-instantane-ssr.mjs`, BOUT-1) qui la joue, derrière `server.mjs`.
 *
 * Elle relit `locals.catalogue` exprès avant chaque collection, après une
 * pause d'un dixième de seconde : si le serveur relisait l'instantané du
 * service à chaque accès au lieu de le capturer une fois par requête (I-1,
 * `03` § 8.1), une publication arrivée pendant la requête s'y verrait
 * (`vus` porterait deux couples). Elle répond 503 sans instantané : les pages
 * ne liront jamais un catalogue vide (I-8).
 */
import type { APIRoute } from 'astro';

import { COLLECTIONS_LECTEUR, lecteurDeLInstantane } from '../../src/lib/catalog/lecteurInstantane.ts';
import type { Instantane } from '../../src/server/catalogue/instantane.ts';

export const prerender = false;

/** Assez long pour qu'un échange tombe pendant une requête quand le bout en bout en lance en continu. */
const PAUSE = 100;
const json = (corps: unknown, status = 200): Response => new Response(JSON.stringify(corps), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export const GET: APIRoute = async (contexte) => {
  const capture = (): Instantane | null => (contexte.locals as { catalogue?: Instantane | null }).catalogue ?? null;
  const premier = capture();
  if (premier === null) return json({ erreur: 'sans-instantane' }, 503);
  const vus: string[] = [];
  const comptes: Record<string, number> = {};
  for (const nom of COLLECTIONS_LECTEUR) {
    await new Promise((fini) => setTimeout(fini, PAUSE));
    const inst = capture();
    vus.push(inst === null ? 'aucun' : `${inst.numero}-${inst.empreinte}`);
    comptes[nom] = inst === null ? -1 : (await lecteurDeLInstantane(inst).collection(nom)).length;
  }
  return json({ numero: premier.numero, empreinte: premier.empreinte, vus, comptes });
};
