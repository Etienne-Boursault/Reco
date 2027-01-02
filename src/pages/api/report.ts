/**
 * src/pages/api/report.ts — Endpoint POST `/api/report` (signalements visiteurs).
 *
 * `prerender = false` : ce handler est dynamique, rendu à la demande par le
 * serveur Node (ADR 0034).
 *
 * Toute la logique métier vit dans `src/lib/reports/handler.ts` (testable
 * sans Astro). Ici on se contente :
 *  - de parser le `FormData`,
 *  - d'extraire l'IP via `clientAddress`,
 *  - de calculer `selfOrigin` depuis `request.url`,
 *  - d'appeler le handler et de sérialiser sa réponse.
 */

import type { APIRoute } from 'astro';
import { lecteur, type CatalogReader } from '../../lib/catalog/reader';
import { handleReport } from '../../lib/reports/handler.js';
import { notifyReportMatrix, type ReportNotifyContext } from '../../lib/reports/notify.js';
import type { Report } from '../../lib/reports/types.js';
import { tryClientAddress } from '../../lib/http/clientAddress.js';
import { resolveClientIp } from '../../lib/http/resolveClientIp.js';

// Parsé UNE fois au chargement du module, comme dans `/api/click` (M25-17) —
// et non à chaque requête, ce que faisait la version précédente.
const TRUSTED_PROXIES: ReadonlySet<string> = new Set(
  (process.env.TRUSTED_PROXIES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
import { episodeLabel, TYPE_LABELS } from '../../utils/recoTypes.js';

export const prerender = false;

/**
 * Résout le contexte lisible d'un signalement (titre de l'œuvre, épisode,
 * lien direct) depuis les collections de contenu. Best-effort : renvoie `{}`
 * si la reco est introuvable ou en cas d'erreur — la notif retombe alors sur
 * l'identifiant brut. Appelé seulement sur signalement accepté (rare), donc
 * le coût de la lecture du catalogue par requête est négligeable.
 */
async function buildReportContext(
  catalogue: CatalogReader,
  report: Report,
  selfOrigin: string,
): Promise<ReportNotifyContext> {
  try {
    const recos = await catalogue.collection('recos');
    const reco = recos.find(
      (r) => r.data.id === report.recoId && r.data.sourceId.id === report.sourceId,
    );
    if (!reco) return {};
    const episodes = await catalogue.collection('episodes');
    const ep = episodes.find(
      (e) => e.data.guid === reco.data.episodeGuid && e.data.sourceId.id === report.sourceId,
    );
    const types = (reco.data.types ?? []).map((typ) => TYPE_LABELS[typ] ?? typ).join(', ');
    return {
      recoTitle: reco.data.title,
      recoTypes: types || undefined,
      recommendedBy: reco.data.recommendedBy || undefined,
      timestamp: reco.data.timestamp || undefined,
      episodeLabel: ep ? episodeLabel(ep.data) : undefined,
      episodeTitle: ep?.data.title,
      url: `${selfOrigin}/${report.sourceId}/episode/${reco.data.episodeGuid}`,
    };
  } catch (e) {
    // Best-effort : le signalement part quand même, mais le journal dit pourquoi
    // il part sans contexte (une vue des recos refusée, par exemple).
    console.error('[report] contexte du signalement indisponible :', (e as Error).message);
    return {};
  }
}

export const POST: APIRoute = async (ctx) => {
  // NB : on prend le contexte ENTIER et on ne déstructure PAS `clientAddress`
  // ici — cf. `src/lib/http/clientAddress.ts` pour le pourquoi.
  const { request } = ctx;

  // FormData → plain object. On garde uniquement les champs scalaires
  // (le honeypot et le captcha sont des `<input>` simples).
  const fd = await request.formData();
  const formData: Record<string, string> = {};
  for (const [k, v] of fd.entries()) {
    if (typeof v === 'string') formData[k] = v;
  }

  // Derrière un proxy, `request.url` porte l'hôte interne en clair — jamais
  // `https://<domaine public>`. La comparaison d'origine échouait donc
  // toujours en production. `ctx.site` vient de `SITE_URL`, obligatoire au
  // build de production, et connaît le vrai domaine ; on ne retombe sur
  // `request.url` qu'en développement et dans les tests, où il n'y a pas de
  // proxy. Même correctif que `/api/click`, où le défaut se voyait mieux :
  // le tracking de clics n'y enregistrait rien depuis la mise en ligne.
  const selfOrigin = ctx.site
    ? ctx.site.origin
    : (() => {
        const url = new URL(request.url);
        return `${url.protocol}//${url.host}`;
      })();
  const origin = request.headers.get('origin') ?? request.headers.get('referer');

  // H16-6 — On NE FAIT confiance à `x-forwarded-for` que si l'IP directe
  // (`clientAddress`) figure dans `TRUSTED_PROXIES`. La règle complète — et
  // notamment POURQUOI on lit le DERNIER saut et non le premier — vit dans
  // `src/lib/http/resolveClientIp.ts`, partagé avec `/api/click`. Elle était
  // recopiée ici, et les deux copies lisaient le premier élément : celui que
  // le client écrit lui-même, donc forgeable à volonté.
  //
  // `0.0.0.0` en repli quand aucune IP n'est disponible (build statique) : le
  // rate-limit devient inopérant sur cette voie, mais l'endpoint n'est de
  // toute façon pas servi dans ce mode.
  const ip = resolveClientIp({
    clientAddress: tryClientAddress(ctx),
    forwardedFor: request.headers.get('x-forwarded-for'),
    trustedProxies: TRUSTED_PROXIES,
  }) ?? '0.0.0.0';

  const result = handleReport({ formData, origin, selfOrigin, ip });

  // Ping Matrix best-effort sur signalement accepté. N'échoue jamais (no-op si
  // RECO_MATRIX_* absent) et ne bloque pas la réponse en cas de souci réseau.
  // On enrichit d'abord le message (titre de l'œuvre, épisode, lien direct)
  // pour que le signalement soit exploitable sans avoir à chercher l'id.
  if (result.status === 200 && result.report) {
    const context = await buildReportContext(lecteur(ctx), result.report, selfOrigin);
    await notifyReportMatrix(result.report, { context });
  }

  // 204 = honeypot rempli (H16-1) : le constructeur `Response` REFUSE un body
  // sur un 204 (spec Fetch → TypeError). Sans ce court-circuit, le bot
  // recevait un 500 — exactement le signal exploitable que le 204 silencieux
  // cherche à lui refuser. Même traitement que `src/pages/api/click.ts`.
  if (result.status === 204) {
    return new Response(null, { status: 204 });
  }

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};

/**
 * GET retourne 405 pour signaler clairement que seul POST est supporté.
 * Utile en debug (curl `/api/report` direct dans le navigateur).
 */
export const GET: APIRoute = () =>
  new Response(JSON.stringify({ success: false, error: 'method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST' },
  });
