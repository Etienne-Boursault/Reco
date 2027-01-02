/**
 * src/lib/reports/types.ts — Types du domaine « signalements visiteurs ».
 *
 * Cf. ADR 0034. Le format JSON persisté est partagé entre :
 *  - l'endpoint `/api/report` (écriture),
 *  - le tableau de bord (`lib/bord/lecture.ts`, `routes/api-bord.ts`),
 *  - le CLI `tools/manage_reports.py` (lecture/écriture).
 *
 * Toute évolution du schéma → bump dans le ADR + helpers de migration côté CLI.
 */

import { SLUG_MAX } from './slug.mjs';

export const REPORT_CATEGORIES = [
  'error',
  'inappropriate',
  'suggestion',
  'broken-link',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_STATUSES = ['pending', 'resolved', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export interface ReportSubmitter {
  /** Optionnel, ≤ 80 chars. */
  name?: string;
  /** Optionnel, validé via regex basique. */
  email?: string;
  /** Le visiteur souhaite être crédité comme contributeur·rice. */
  wantCredit: boolean;
}

export interface Report {
  /** `rep-<uuid-v4>` (préfixe pour debug grep). */
  id: string;
  sourceId: string;
  recoId: string;
  category: ReportCategory;
  /** Texte libre, ≤ 1000 chars, trim+normalisé. */
  details: string;
  submitter: ReportSubmitter;
  /** ISO8601 UTC. */
  submittedAt: string;
  status: ReportStatus;
  resolvedAt: string | null;
  resolvedBy: string | null;
  notes: string | null;
}

/** Limites de validation (réutilisées form + endpoint + CLI). */
export const REPORT_LIMITS = {
  detailsMax: 1000,
  nameMax: 80,
  emailMax: 254,
  notesMax: 500,
  /**
   * Longueur max des slugs (`sourceId`, `recoId`). SSOT : consommée à la fois
   * par `validation.reportPayloadSchema` (rejet en 400) et par
   * `storage.assertSlug` (garde path traversal, cf. H16-4). Les deux DOIVENT
   * rester alignées : sans borne côté Zod, un slug de 200 caractères passait
   * la validation, brûlait le jti du captcha, puis faisait échouer l'écriture
   * en 500 au lieu d'un 400 franc. Aligné sur `CLICK_LIMITS.slugMax`.
   */
  slugMax: SLUG_MAX,
} as const;
