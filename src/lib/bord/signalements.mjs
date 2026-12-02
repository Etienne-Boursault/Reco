/**
 * « Traité » et « Écarté » sur un signalement de visiteur, depuis le tableau
 * de bord (décision du 2026-12-02 : les signalements en attente s'affichent
 * dans À faire et se traitent par le site lui-même ; ADR 0056).
 *
 * Les signalements vivent dans `tools/output/reports/<source>/<id>.json`
 * (`lib/reports/storage.ts` les écrit, `tools/manage_reports.py` les traite en
 * ligne de commande). Ce module les change comme le fait ce script : seuls
 * `status` (`resolved` pour traité, `dismissed` pour écarté), `resolvedAt` et
 * `resolvedBy` bougent, le reste du fichier est gardé tel quel.
 * `resolvedBy` vaut toujours `tableau-de-bord` : aucun nom de personne.
 *
 * Pourquoi un module `.mjs` à part et non `storage.ts` : le gestionnaire de
 * `POST /bord/action` tourne sous Node seul, qui ne sait pas importer ce
 * module TypeScript. Le format d'écriture est le même (`.tmp`, fsync, puis
 * renommage).
 *
 * LES REFUS (jamais d'écriture) : une source qui n'est pas un dossier de
 * `reports/` (donc ni `..` ni séparateur de chemin), un identifiant qui n'a
 * pas la forme `rep-<uuid>`, un signalement absent, illisible, dont l'`id` lu
 * n'est pas celui demandé, ou qui n'est plus `pending` (déjà traité ailleurs,
 * double clic). Même cas, même refus : on ne devine jamais.
 *
 * shortcut : pas de verrou `pipeline` comme `manage_reports.py` ; la fenêtre
 * entre la lecture et le renommage est de quelques millisecondes, et un
 * traitement simultané des deux côtés écrirait deux fois la même résolution
 * ; à reprendre si le site et le script se mettent à traiter en masse.
 */
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync, renameSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';

/** La forme d'un identifiant de signalement : `rep-` et un UUID (`handler.ts`). */
export const ID_SIGNALEMENT = /^rep-[0-9a-f-]{36}$/;

/** Le type du clic, et le statut que `manage_reports.py` donne au même geste. */
export const STATUT_PAR_TYPE = { traite: 'resolved', ecarte: 'dismissed' };

const racineDesSignalements = (racine) => join(racine, 'tools', 'output', 'reports');

/** Les sources qui ont un dossier de signalements (comme `listSourcesWithReports`). */
function sources(racine) {
  const dossier = racineDesSignalements(racine);
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier).filter((nom) => {
    try {
      return statSync(join(dossier, nom)).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * Passe un signalement en attente à `traite` ou `ecarte`.
 * Rend `{ ok: true }` ou `{ ok: false, raison }` avec `raison` parmi
 * `source-inconnue`, `id-invalide`, `introuvable`, `plus-en-attente`.
 * Une écriture impossible lève : l'appelant répond 500 et rien n'est renommé.
 */
export function resoudre(racine, { source, id, type }, maintenant = new Date()) {
  if (!Object.hasOwn(STATUT_PAR_TYPE, type)) return { ok: false, raison: 'type-inconnu' };
  if (!sources(racine).includes(source)) return { ok: false, raison: 'source-inconnue' };
  if (!ID_SIGNALEMENT.test(id)) return { ok: false, raison: 'id-invalide' };

  const cible = join(racineDesSignalements(racine), source, `${id}.json`);
  let signalement;
  try {
    signalement = JSON.parse(readFileSync(cible, 'utf8'));
  } catch {
    return { ok: false, raison: 'introuvable' }; // absent ou illisible : pas de réécriture
  }
  if (signalement === null || typeof signalement !== 'object' || signalement.id !== id) return { ok: false, raison: 'introuvable' };
  if (signalement.status !== 'pending') return { ok: false, raison: 'plus-en-attente' };

  const resolu = { ...signalement, status: STATUT_PAR_TYPE[type], resolvedAt: maintenant.toISOString(), resolvedBy: 'tableau-de-bord' };
  const tmp = `${cible}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, `${JSON.stringify(resolu, null, 2)}\n`, 0, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, cible);
  return { ok: true };
}
