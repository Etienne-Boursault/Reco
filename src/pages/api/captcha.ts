/**
 * src/pages/api/captcha.ts — Endpoint GET `/api/captcha` : renvoie un défi
 * captcha FRAIS (token signé + question), régénéré à chaque appel.
 *
 * Pourquoi ? Le `ReportForm` demande un jeton frais ici au chargement de la
 * page de signalement (progressive enhancement) : un jeton à TTL 4h et à usage
 * unique ne suffit pas à une page restée ouverte, ou à un second envoi. Il est
 * signé avec le `REPORTS_SECRET` de l'exécution.
 */

import type { APIRoute } from 'astro';
import { generateChallenge } from '../../lib/reports/captcha.js';

export const prerender = false;

export const GET: APIRoute = () => {
  const challenge = generateChallenge();
  return new Response(JSON.stringify({ token: challenge.token, question: challenge.question }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Jamais mis en cache : chaque visiteur doit obtenir son propre défi
      // (jti unique, anti-rejeu). Un cache CDN casserait l'anti-rejeu.
      'Cache-Control': 'no-store, max-age=0',
    },
  });
};
