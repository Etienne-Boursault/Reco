/**
 * src/lib/reports/storage.ts — Persistance JSON des reports.
 *
 * Stratégie identique à `tools/common.py::atomic_write_text` :
 *  - écrit `<dir>/<id>.json.tmp`,
 *  - flush + fsync,
 *  - rename atomique (`fs.renameSync`).
 *
 * Pas de DB ⇒ kit duplicable, inspection trivial via `cat`. Le CLI Python
 * partage le même format (cf. `tools/manage_reports.py`).
 */

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { estSlug } from './slug.mjs';
import { sourcesAvecSignalements } from './sources.mjs';
import type { Report, ReportStatus } from './types.js';

/**
 * H16-4 — Guard contre path traversal. `sourceId` et `reportId` doivent être
 * des slugs stricts : `[a-z0-9_-]{1,slugMax}`. Pas de `..`, pas de `/`, pas de
 * `\`. On lève si non-conforme — appelé en début de chaque fonction publique
 * qui compose un path. Préfère échouer fort plutôt que de désinfecter
 * (l'appelant doit toujours fournir des slugs propres ; un slug invalide
 * signale un bug).
 *
 * La règle est celle de `slug.mjs` (SSOT, bornée par `SLUG_MAX` = `REPORT_LIMITS.slugMax`) :
 * `validation.ts` applique la même borne, pour que ce garde-fou ne soit plus jamais la
 * première ligne de défense atteinte sur une simple saisie trop longue, et
 * `sources.mjs` ne liste que les dossiers qui la respectent.
 */
function assertSlug(value: string, name: string): void {
  if (!estSlug(value)) {
    throw new Error(`[reports/storage] ${name} invalide (slug attendu) : ${JSON.stringify(value)}`);
  }
}

/**
 * Racine du dossier des reports.
 * `process.cwd()` est la racine du repo quand Astro tourne (dev, build, vitest).
 */
export function reportsRootDir(cwd: string = process.cwd()): string {
  return resolve(cwd, 'tools', 'output', 'reports');
}

export function reportsDirFor(sourceId: string, cwd: string = process.cwd()): string {
  assertSlug(sourceId, 'sourceId');
  return join(reportsRootDir(cwd), sourceId);
}

export function reportPath(sourceId: string, reportId: string, cwd: string = process.cwd()): string {
  assertSlug(sourceId, 'sourceId');
  assertSlug(reportId, 'reportId');
  return join(reportsDirFor(sourceId, cwd), `${reportId}.json`);
}

/** Écrit `report` de façon atomique. Crée le dossier au besoin. */
export function writeReport(report: Report, cwd: string = process.cwd()): string {
  assertSlug(report.sourceId, 'sourceId');
  assertSlug(report.id, 'reportId');
  const dir = reportsDirFor(report.sourceId, cwd);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${report.id}.json`);
  const tmp = `${target}.tmp`;
  const body = JSON.stringify(report, null, 2) + '\n';
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, body, 0, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, target);
  return target;
}

/** Lit un report par id (path explicite ou (sourceId, id)). Renvoie `null` si absent. */
export function readReport(sourceId: string, reportId: string, cwd: string = process.cwd()): Report | null {
  const p = reportPath(sourceId, reportId, cwd);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as Report;
  } catch {
    return null;
  }
}

/** Un objet avec un `id` et un `status` en chaînes, et dont l'`id` est le nom du fichier `<id>.json`. */
function estReport(valeur: unknown, nomDeFichier: string): valeur is Report {
  if (valeur === null || typeof valeur !== 'object' || Array.isArray(valeur)) return false;
  const { id, status } = valeur as Record<string, unknown>;
  return typeof id === 'string' && typeof status === 'string' && `${id}.json` === nomDeFichier;
}

/**
 * Liste les reports d'une source (lecture pour le tableau de bord).
 *
 * - Ignore les fichiers `.tmp` (écritures en cours).
 * - Trie par `submittedAt` desc (le plus récent en tête).
 * - Filtrage par `status` optionnel.
 * - `sautes` (optionnel) reçoit le nom de chaque fichier sauté, sans changer la liste
 *   rendue : un appelant qui ne peut pas se permettre d'ignorer un fichier le lit
 *   (`/api/bord`, tableau de bord). Est sauté un fichier illisible (JSON cassé), qui n'est
 *   pas un objet avec un `id` et un `status` en chaînes (`null`, `[]`, `{}`), ou dont l'`id`
 *   n'est pas le nom du fichier : le clic « Traité » ouvre `<id>.json`, un tel report
 *   s'afficherait sans pouvoir jamais se traiter (2026-12-07). La règle est ici, pour tous
 *   les appelants. La forme `rep-<uuid>` ne sert pas à sauter : un signalement ancien ou écrit
 *   à la main existe quand même, `manage_reports.py` le traite ; seul le tableau de bord lui
 *   retire ses boutons (`OngletAFaire.astro`, BV-3, revue, tour 3).
 */
export function listReports(
  sourceId: string,
  opts: { status?: ReportStatus; cwd?: string; sautes?: string[] } = {},
): Report[] {
  const dir = reportsDirFor(sourceId, opts.cwd);
  if (!existsSync(dir)) return [];
  const out: Report[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || name.endsWith('.tmp')) continue;
    const p = join(dir, name);
    let r: unknown;
    try {
      r = JSON.parse(readFileSync(p, 'utf8'));
    } catch {
      // Fichier corrompu : on le saute (la lecture admin doit rester robuste à un
      // report mal-formé isolé), et on le dit à qui le demande.
      opts.sautes?.push(name);
      continue;
    }
    if (!estReport(r, name)) {
      opts.sautes?.push(name);
      continue;
    }
    if (opts.status && r.status !== opts.status) continue;
    out.push(r);
  }
  out.sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1));
  return out;
}

/** Énumère les `sourceId` qui ont au moins un report (utile pour la queue globale). */
export function listSourcesWithReports(cwd: string = process.cwd()): string[] {
  return sourcesAvecSignalements(reportsRootDir(cwd)) as string[];
}
