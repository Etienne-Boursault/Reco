/**
 * src/lib/reports/notify.ts — Ping Matrix sur nouveau signalement.
 *
 * Best-effort : lit la config depuis l'env (RECO_MATRIX_HOMESERVER /
 * RECO_MATRIX_TOKEN / RECO_MATRIX_ROOM). No-op si non configuré. Ne LÈVE
 * JAMAIS : le signalement est déjà écrit sur disque, une notif ratée ne doit
 * pas faire échouer la soumission.
 *
 * `env` et `fetchImpl` sont injectables (tests). En prod (SSR Node), on lit
 * `process.env` et le `fetch` global.
 *
 * PR-07v-4c (19/11, plan PR-07v § 2.1 ; PR07v-D20, D163, F2) : l'envoi au salon est sorti
 * dans `envoyerMatrix`, qui sert aussi aux alertes du publieur de venus
 * (`src/publieur/alertes.ts`). Lui lève sur un échec (réseau, HTTP, 10 s
 * dépassées) : c'est `notifyReportMatrix` qui l'avale, comme avant ; le publieur
 * le journalise. Le délai de 10 s borne une commande du publieur, qui attend ses
 * envois avant de rendre la main.
 *
 * Revue 1 de 07v-4c (19/11, journal § 21.5 ; PR07v-D168, D169) : le message d'une erreur ne cite plus
 * ni l'adresse du serveur ni le salon (R-4) ; `envoyerMatrix` rend faux quand rien n'est parti (R-6).
 *
 * Revue 2 de 07v-4c (19/11, journal § 21.6 ; PR07v-D173, T2-8) : un salon qui ne répond pas lève `SalonMuet`, que
 * `salonMatrix` reconnaît pour ne plus attendre 10 s par alerte ; T2-6 : la ligne du titre se teste sur `ctx.recoTitle`.
 *
 * PR-07b-R2, tranche R2.3b (24/11 ; journal § 34, table S) : une borne dépassée ou une connexion coupée une fois ouverte
 * n'est pas un échec connu, le message a pu arriver (`SalonIncertain`, F8) ; une connexion qui n'a jamais abouti en reste un.
 * PR07bR-2.T1-b (24/11) : une réponse 502 ou 504 d'un relais est dite incertaine de la même façon ; les autres codes restent un refus net.
 */
import type { Report } from './types.js';

const CATEGORY_LABELS: Record<string, string> = {
  error: 'Erreur',
  inappropriate: 'Contenu inapproprié',
  suggestion: 'Suggestion',
  'broken-link': 'Lien mort',
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Contexte enrichi (résolu côté endpoint depuis les collections) pour rendre
 * le ping lisible : titre de l'œuvre, épisode, lien direct… Tous optionnels —
 * si absents, le message retombe sur l'identifiant brut de la reco.
 */
export interface ReportNotifyContext {
  /** Titre de l'œuvre recommandée (ex. « Chris Fleming »). */
  recoTitle?: string;
  /** Types formatés (ex. « Film, Série »). */
  recoTypes?: string;
  /** Libellé d'épisode (ex. « S5·E21 » / « #42 »). */
  episodeLabel?: string;
  /** Titre de l'épisode. */
  episodeTitle?: string;
  /** Qui a recommandé (ex. « David Castello-Lopes »). */
  recommendedBy?: string;
  /** Position dans l'épisode (ex. « 01:42:03 »). */
  timestamp?: string;
  /** Lien direct vers l'épisode qui contient la reco. */
  url?: string;
}

export interface NotifyOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  /** Générateur de transaction id (tests). */
  txnId?: () => string;
  /** Contexte enrichi (titre, épisode, lien) résolu par l'appelant. */
  context?: ReportNotifyContext;
}

export async function notifyReportMatrix(report: Report, opts: NotifyOptions = {}): Promise<void> {
  const cat = CATEGORY_LABELS[report.category] ?? report.category;
  const who = [report.submitter?.name, report.submitter?.email].filter(Boolean).join(' · ');
  const ctx = opts.context ?? {};

  // Ligne « œuvre » : titre + types si résolus, sinon rien (l'id reste en réf).
  const titleLine = ctx.recoTitle
    ? `« ${ctx.recoTitle} »${ctx.recoTypes ? ` · ${ctx.recoTypes}` : ''}`
    : '';
  // Ligne « épisode » : « Épisode S5·E21 — Titre » (selon ce qui est connu).
  const epParts = [ctx.episodeLabel, ctx.episodeTitle].filter(Boolean).join(' — ');
  const epLine = epParts ? `Épisode ${epParts}` : '';
  // Ligne « contexte reco » : « Reco de X · ⏱ 01:42:03 ».
  const metaLine = [
    ctx.recommendedBy ? `Reco de ${ctx.recommendedBy}` : '',
    ctx.timestamp ? `⏱ ${ctx.timestamp}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const bodyLines = [
    `🚩 Nouveau signalement — ${cat}`,
    titleLine,
    epLine,
    metaLine,
    report.details ? `Détails : ${report.details}` : '',
    who ? `Par : ${who}` : '',
    ctx.url ? `🔗 ${ctx.url}` : '',
    // Réf technique conservée (id œuvre + id signalement) pour la traçabilité.
    `Réf : ${report.recoId} · ${report.id}`,
  ].filter(Boolean);

  const htmlLines = [
    `🚩 <strong>Nouveau signalement — ${esc(cat)}</strong>`,
    ctx.recoTitle
      ? `<strong>${esc(ctx.recoTitle)}</strong>${ctx.recoTypes ? ` · ${esc(ctx.recoTypes)}` : ''}`
      : '',
    epLine ? `Épisode ${esc(epParts)}` : '',
    metaLine ? esc(metaLine) : '',
    report.details ? `Détails : ${esc(report.details)}` : '',
    who ? `Par : ${esc(who)}` : '',
    ctx.url ? `🔗 <a href="${esc(ctx.url)}">Ouvrir l'épisode</a>` : '',
    `Réf : <code>${esc(report.recoId)}</code> · ${esc(report.id)}`,
  ].filter(Boolean);

  const content = {
    // `m.text`, pas `m.notice` : Element ne notifie jamais un « avis » (règle `.m.rule.suppress_notices`) ; signalement
    // reçu dans le salon mais sans notification, constaté par l'éditeur le 2026-12-02. PR #276 de la V1, portée en
    // BV-4b-2, T1 (9/12/2026). Les alertes du publieur (`src/publieur/alertes.ts`) restent en `m.notice`, hors #276.
    msgtype: 'm.text',
    body: bodyLines.join('\n'),
    format: 'org.matrix.custom.html',
    formatted_body: htmlLines.join('<br>'),
  };

  try {
    await envoyerMatrix(opts.env ?? process.env, content, opts);
  } catch {
    // Best-effort : on avale l'erreur (le report est déjà persisté).
  }
}

/** La cause d'un échec réseau, pour un message qui ne cite ni adresse ni salon : un code (`ECONNREFUSED`), ou le nom de l'erreur (R-4, PR07v-D168 ; `client.ts` s'en sert aussi, F2). */
export function causeDe(e: unknown): string {
  const { cause, code, name } = e as { cause?: { code?: unknown }; code?: unknown; name?: unknown };
  return [cause?.code, code, name].find((x) => typeof x === 'string') as string | undefined ?? 'sans code';
}

/** Le salon n'a pas répondu (réseau en panne, 10 s dépassées) : l'appelant qui enchaîne des envois peut cesser d'attendre (T2-8, PR07v-D173) ; une réponse HTTP en erreur, elle, est une `Error` ordinaire. */
export class SalonMuet extends Error {}
/** Le salon n'a pas répondu, mais il a pu recevoir le message : la borne de 10 s, ou une connexion coupée une fois ouverte (R2.3b, S5, S6). */
export class SalonIncertain extends SalonMuet {}
const PEUT_ETRE_RECU = new Set(['TimeoutError', 'ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);
/** R2T1-4 (PR07bR-2.T1-b, 24/11) : un relais qui répond 502 ou 504 a pu remettre le message avant de répondre ; tout autre code est un refus net. */
const REPONSE_INCERTAINE = new Set([502, 504]);

/**
 * Envoie `contenu` (un `m.room.message`) au salon de `RECO_MATRIX_ROOM` ; rend vrai s'il est parti, faux sans les
 * trois variables (rien n'est parti : le rythme des alertes ne le compte pas, R-6, PR07v-D169). Lève sur une adresse
 * de serveur qui n'en est pas une, une panne du réseau, les 10 s dépassées ou une réponse HTTP en échec, **sans le
 * jeton, l'adresse ni le salon dans le message** (R-4, PR07v-D168 : le texte d'une erreur de `fetch` les cite, il
 * n'est jamais repris) : l'appelant décide (PR07v-D20).
 */
export async function envoyerMatrix(
  env: Record<string, string | undefined>,
  contenu: Record<string, string>,
  opts: Pick<NotifyOptions, 'fetchImpl' | 'txnId'> = {},
): Promise<boolean> {
  const hs = env.RECO_MATRIX_HOMESERVER;
  const token = env.RECO_MATRIX_TOKEN;
  const room = env.RECO_MATRIX_ROOM;
  if (!hs || !token || !room) return false; // non configuré → silencieux, et rien n'est parti

  const txn = (opts.txnId ?? (() => globalThis.crypto?.randomUUID?.() ?? String(Date.now())))();
  const base = hs.replace(/\/+$/, '');
  try {
    if (!/^https?:$/.test(new URL(base).protocol)) throw new Error('pas http');
  } catch {
    throw new Error('Matrix : adresse du serveur invalide');
  }
  const url = `${base}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/${txn}`;
  const doFetch = opts.fetchImpl ?? fetch;
  let reponse: Response;
  try {
    reponse = await doFetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(contenu),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    const cause = causeDe(e);
    throw new (PEUT_ETRE_RECU.has(cause) ? SalonIncertain : SalonMuet)(`Matrix : le serveur ne répond pas, cause ${cause}`);
  }
  if (!reponse.ok) throw new (REPONSE_INCERTAINE.has(reponse.status) ? SalonIncertain : Error)(`Matrix : HTTP ${reponse.status}`);
  return true;
}
