/**
 * « Traité » et « Écarté » sur un signalement de visiteur, depuis le tableau
 * de bord (décision du 2026-12-02 : les signalements en attente s'affichent
 * dans À faire et se traitent par le site lui-même ; ADR 0064).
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
 * module TypeScript. L'écriture (`.tmp`, fsync, puis renommage) est celle de
 * `ecriture.mjs`, et la liste des sources celle de `reports/sources.mjs`, que
 * lit aussi `storage.ts` : une source visible dans `/api/bord` se traite au clic.
 *
 * LES REFUS (jamais d'écriture) : une source qui n'est pas un dossier de
 * `reports/` (donc ni `..` ni séparateur de chemin), un identifiant qui n'a
 * pas la forme `rep-<uuid>`, un signalement absent, illisible, dont l'`id` lu
 * n'est pas celui demandé, ou qui n'est plus `pending` (déjà traité ailleurs,
 * double clic). Même cas, même refus : on ne devine jamais.
 *
 * Écart à la V1 (décision du 2026-12-07) : un fichier présent mais illisible
 * (JSON cassé, pas un objet, `id` différent) écrit une ligne de journal avec
 * la source et l'identifiant, jamais le contenu : la V1 répondait 409 sans
 * rien dire, et un signalement tronqué restait « en attente » sans que
 * personne sache pourquoi. Un fichier absent ne dit rien (double clic, purge).
 * Le fichier illisible n'est jamais réécrit. Une erreur du système de fichiers
 * à la lecture (autre que « absent ») n'est pas un fichier abîmé : elle est
 * relancée, le clic répond 503 et le journal ne dit pas « illisible ».
 *
 * raccourci : pas de verrou `pipeline` comme `manage_reports.py` ; la fenêtre
 * entre la lecture et le renommage est de quelques millisecondes, et un
 * traitement simultané des deux côtés écrirait deux fois la même résolution
 * ; à reprendre si le site et le script se mettent à traiter en masse.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ID_SIGNALEMENT } from '../reports/slug.mjs';
import { sourcesAvecSignalements } from '../reports/sources.mjs';
import { ecrireAtomique } from './ecriture.mjs';

/** Le type du clic, et le statut que `manage_reports.py` donne au même geste. */
export const STATUT_PAR_TYPE = { traite: 'resolved', ecarte: 'dismissed' };

const racineDesSignalements = (racine) => join(racine, 'tools', 'output', 'reports');

/**
 * Passe un signalement en attente à `traite` ou `ecarte`.
 * Rend `{ ok: true }` ou `{ ok: false, raison }` avec `raison` parmi
 * `source-inconnue`, `id-invalide`, `introuvable`, `plus-en-attente`.
 * Une écriture impossible lève : l'appelant répond 503 (erreur du disque) ou
 * 500 et rien n'est renommé.
 */
export function resoudre(racine, { source, id, type }, maintenant = new Date(), journal = console) {
  if (!Object.hasOwn(STATUT_PAR_TYPE, type)) return { ok: false, raison: 'type-inconnu' };
  if (!sourcesAvecSignalements(racineDesSignalements(racine)).includes(source)) return { ok: false, raison: 'source-inconnue' };
  if (!ID_SIGNALEMENT.test(id)) return { ok: false, raison: 'id-invalide' };

  const cible = join(racineDesSignalements(racine), source, `${id}.json`);
  const illisible = () => {
    journal.warn(`[bord] signalement illisible : ${source}/${id} (non modifié)`);
    return { ok: false, raison: 'introuvable' };
  };
  let texte;
  try {
    texte = readFileSync(cible, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { ok: false, raison: 'introuvable' };
    throw err; // une erreur de lecture du disque (EMFILE, EIO…) n'est pas un fichier abîmé : 503 chez l'appelant
  }
  let signalement;
  try {
    signalement = JSON.parse(texte);
  } catch {
    return illisible(); // JSON cassé : pas de réécriture
  }
  if (signalement === null || typeof signalement !== 'object' || signalement.id !== id) return illisible();
  if (signalement.status !== 'pending') return { ok: false, raison: 'plus-en-attente' };

  const resolu = { ...signalement, status: STATUT_PAR_TYPE[type], resolvedAt: maintenant.toISOString(), resolvedBy: 'tableau-de-bord' };
  ecrireAtomique(cible, `${JSON.stringify(resolu, null, 2)}\n`);
  return { ok: true };
}
