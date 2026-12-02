/**
 * Les clics d'Étienne sur le tableau de bord du site : `actions.json`
 * (décision du 2026-12-01, tableau de bord sur le site).
 *
 * LE FICHIER
 * ----------
 * `tools/output/bord-site/actions.json` sous une RACINE passée en paramètre :
 * aucun chemin n'est codé en dur, et rien n'est écrit hors de cette racine (les
 * tests donnent un dossier temporaire, jamais le vrai dossier). Forme :
 * `{ "version": 1, "actions": [ … ] }`. Une action ne porte que son
 * identifiant, son type, sa cible, son heure et son état (plus la raison et
 * l'heure d'acquittement) : ni adresse IP, ni agent.
 *
 * L'IDENTIFIANT
 * -------------
 * C'est l'empreinte du type et de la cible : un double clic retombe sur la
 * même action et n'en ajoute pas. Une cible qui a déjà une action EN ATTENTE
 * (`demandee`, de n'importe quel type) n'en reçoit pas d'autre. Une action
 * `faite` ou `echouee` dont la cible est encore proposée se redemande (décision
 * du 2026-12-02 : la PR de retrait peut avoir été refermée, le lien rester) :
 * elle est alors REMPLACÉE (même identifiant, jamais deux lignes).
 *
 * LES ÉTATS
 * ---------
 * `demandee` (clic reçu, la chaîne ne l'a pas encore appliqué), puis, quand la
 * chaîne en rend compte dans le champ `actions` de son résumé suivant :
 * `faite` (appliquée, ou PR ouverte) ou `echouee` (refusée, avec sa raison).
 *
 * `remise` ET ANNULER (décision du 2026-12-02 : « la ligne disparaît tout de
 * suite », avec « Annuler » tant que la chaîne ne l'a pas prise)
 * ---------------------------------------------------------------------------
 * Quand le site rend un clic à la chaîne (`remettre`), il y pose l'heure dans
 * `remise`. La chaîne applique ses clics dans le MÊME passage que l'envoi du
 * résumé, mais le site ne passe l'action à `faite` qu'au résumé suivant : sans
 * ce champ, « Annuler » pendant ce temps effacerait un clic déjà appliqué.
 * `annuler` ne retire donc qu'une action `demandee` SANS `remise`. Un fichier
 * écrit avant ce champ reste valide : l'absence vaut « pas remise ».
 *
 * F22 : UN FICHIER ILLISIBLE N'EST JAMAIS RÉÉCRIT
 * -----------------------------------------------
 * Un fichier absent est une liste vide. Un fichier qui ne se lit pas, ou dont
 * la forme n'est pas celle du schéma, est « inconnu » : `lire` le dit, et ni
 * `ajouter`, ni `acquitter`, ni `purger` n'écrivent alors, pour ne pas
 * effacer ce qu'un humain pourrait encore réparer.
 *
 * 200 ACTIONS AU PLUS
 * -------------------
 * Au-delà, `ajouter` refuse (« trop-d-actions ») : jamais d'éviction
 * silencieuse d'un clic. Seule la purge des actions ACQUITTÉES depuis plus de
 * 90 jours (`retention.mjs`) libère de la place ; une action jamais acquittée
 * reste.
 *
 * shortcut : le magasin est un fichier relu et réécrit en entier à chaque clic,
 * sans verrou : un seul processus Node sert le site et les clics sont rares.
 * À remplacer si le site passe à plusieurs processus.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const MAX_ACTIONS = 200;
export const JOURS_ACTIONS = 90;
const JOUR_MS = 24 * 60 * 60 * 1000;
const VERSION = 1;
const ETATS = ['demandee', 'faite', 'echouee'];

/** Les types admis, chacun avec le contrôle de sa cible. Rien d'autre n'est accepté. */
const TYPES = {
  // La cible est le guid d'un des épisodes que le résumé montre.
  'youtube-fait': (cible) => cible.length <= 120,
  // La cible est l'adresse d'un lien mort listé par le résumé : jamais ouverte ici, seulement comparée.
  'retirer-lien': (cible) => {
    try {
      return ['http:', 'https:'].includes(new URL(cible).protocol);
    } catch {
      return false;
    }
  },
};

/** Le chemin du fichier sous la racine. */
export const cheminActions = (racine) => join(racine, 'tools', 'output', 'bord-site', 'actions.json');

/** La cible est-elle acceptable pour ce type ? Les pages s'en servent pour ne proposer que des boutons que le serveur accepte. */
export const cibleValide = (type, cible) =>
  typeof cible === 'string' && cible.length >= 1 && cible.length <= 500 && !/[\u0000-\u001f\u007f]/.test(cible)
  && TYPES[type](cible);

const instantValide = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

const actionValide = (a) =>
  a !== null && typeof a === 'object'
  && typeof a.id === 'string' && /^[0-9a-f]{8,64}$/.test(a.id)
  && Object.hasOwn(TYPES, a.type) && cibleValide(a.type, a.cible)
  && instantValide(a.heure)
  && ETATS.includes(a.etat)
  && (a.raison === null || (typeof a.raison === 'string' && a.raison.length <= 120))
  && (a.acquittee === null || instantValide(a.acquittee))
  && (a.remise === undefined || a.remise === null || instantValide(a.remise));

/**
 * Lit le magasin. `{ etat: 'ok', actions }` (liste vide si le fichier est absent)
 * ou `{ etat: 'inconnu' }` quand il ne se lit pas ou n'a pas la bonne forme.
 */
export function lire(racine) {
  const chemin = cheminActions(racine);
  if (!existsSync(chemin)) return { etat: 'ok', actions: [] };
  let brut;
  try {
    brut = JSON.parse(readFileSync(chemin, 'utf8'));
  } catch {
    return { etat: 'inconnu' };
  }
  const bonneForme = brut !== null && typeof brut === 'object' && brut.version === VERSION
    && Array.isArray(brut.actions) && brut.actions.length <= MAX_ACTIONS && brut.actions.every(actionValide);
  // On ne garde que les champs du schéma : un champ ajouté à la main n'est pas relayé.
  return bonneForme
    ? {
      etat: 'ok',
      actions: brut.actions.map(({ id, type, cible, heure, etat, raison, acquittee, remise = null }) => ({
        id, type, cible, heure, etat, raison, acquittee, remise,
      })),
    }
    : { etat: 'inconnu' };
}

/** Écriture atomique : fichier temporaire puis renommage, pour qu'une coupure ne laisse jamais un fichier tronqué. */
function ecrire(racine, actions) {
  const chemin = cheminActions(racine);
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(`${chemin}.tmp`, `${JSON.stringify({ version: VERSION, actions }, null, 2)}\n`, 'utf8');
  renameSync(`${chemin}.tmp`, chemin);
}

const empreinte = (type, cible) => createHash('sha256').update(`${type}\0${cible}`).digest('hex').slice(0, 16);

/**
 * Ajoute une action demandée.
 * `{ ok: true, action }`, ou `{ ok: false, raison }` avec `raison` parmi :
 * `type-inconnu`, `cible-invalide`, `deja-demandee`, `trop-d-actions`, `inconnu`
 * (fichier illisible, rien écrit).
 */
export function ajouter(racine, demande, maintenant = new Date()) {
  const type = demande?.type;
  if (typeof type !== 'string' || !Object.hasOwn(TYPES, type)) return { ok: false, raison: 'type-inconnu' };
  const cible = demande.cible;
  if (!cibleValide(type, cible)) return { ok: false, raison: 'cible-invalide' };

  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };

  const id = empreinte(type, cible);
  // Seule une action encore `demandee` est un doublon (un double clic).
  if (lu.actions.some((a) => a.cible === cible && a.etat === 'demandee')) return { ok: false, raison: 'deja-demandee' };

  const action = { id, type, cible, heure: maintenant.toISOString(), etat: 'demandee', raison: null, acquittee: null, remise: null };
  const place = lu.actions.findIndex((a) => a.id === id); // forcément faite ou échouée ici
  if (place >= 0) {
    lu.actions[place] = action;
  } else if (lu.actions.length >= MAX_ACTIONS) {
    return { ok: false, raison: 'trop-d-actions' };
  } else {
    lu.actions.push(action);
  }
  ecrire(racine, lu.actions);
  return { ok: true, action };
}

/**
 * Note l'heure à laquelle ces actions ont été rendues à la chaîne : dès lors, `annuler` les refuse.
 * La première remise est gardée (un renvoi ne la repousse pas). Rien n'est écrit s'il n'y a rien à noter.
 * `{ ok: true }` ou `{ ok: false, raison: 'inconnu' }` (fichier illisible, rien écrit).
 */
export function remettre(racine, ids, maintenant = new Date()) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const aNoter = lu.actions.filter((a) => a.etat === 'demandee' && a.remise === null && ids.includes(a.id));
  for (const a of aNoter) a.remise = maintenant.toISOString();
  if (aNoter.length > 0) ecrire(racine, lu.actions);
  return { ok: true };
}

/**
 * Retire une action demandée que la chaîne n'a pas encore prise : la ligne revient dans la liste.
 * `{ ok: true }` ou `{ ok: false, raison }` : `introuvable` (aucune action de cet id), `prise` (demandée, déjà rendue
 * à la chaîne : elle s'appliquera), `traitee` (la chaîne l'a déjà traitée : `faite` ou `echouee`), `inconnu`
 * (fichier illisible, rien écrit).
 * Lecture et écriture se suivent sans attente : aucun envoi du résumé ne s'intercale.
 */
export function annuler(racine, id) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const action = lu.actions.find((a) => a.id === id);
  if (!action) return { ok: false, raison: 'introuvable' };
  if (action.etat !== 'demandee') return { ok: false, raison: 'traitee' };
  if (action.remise !== null) return { ok: false, raison: 'prise' };
  ecrire(racine, lu.actions.filter((a) => a !== action));
  return { ok: true };
}

/**
 * Prend acte de ce que la chaîne rend dans le champ `actions` de son résumé
 * (`{ id, etat: appliquee | pr-ouverte | refusee, raison }`). Seule une action
 * encore `demandee` change : `faite` pour une appliquée ou une PR ouverte,
 * `echouee` pour une refusée, avec sa raison (120 signes au plus). Rien n'est
 * écrit s'il n'y a rien à changer. `{ ok: true, acquittees }` ou
 * `{ ok: false, raison: 'inconnu' }` (fichier illisible, rien écrit).
 */
export function acquitter(racine, rendues, maintenant = new Date()) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const nouvelEtat = { appliquee: 'faite', 'pr-ouverte': 'faite', refusee: 'echouee' };
  let acquittees = 0;
  for (const rendue of rendues) {
    const etat = Object.hasOwn(nouvelEtat, rendue?.etat) ? nouvelEtat[rendue.etat] : null;
    const action = lu.actions.find((a) => a.id === rendue?.id && a.etat === 'demandee');
    if (!etat || !action) continue;
    action.etat = etat;
    action.raison = typeof rendue.raison === 'string' ? rendue.raison.slice(0, 120) : null;
    action.acquittee = maintenant.toISOString();
    acquittees += 1;
  }
  if (acquittees > 0) ecrire(racine, lu.actions);
  return { ok: true, acquittees };
}

/**
 * Retire les actions acquittées depuis plus de 90 jours. Une action jamais
 * acquittée reste. `{ ok: true, purgees }` ou `{ ok: false, raison: 'inconnu' }`
 * (fichier illisible, rien écrit).
 */
export function purger(racine, maintenant = new Date(), jours = JOURS_ACTIONS) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const limite = maintenant.getTime() - jours * JOUR_MS;
  const gardees = lu.actions.filter((a) => a.acquittee === null || Date.parse(a.acquittee) >= limite);
  const purgees = lu.actions.length - gardees.length;
  if (purgees > 0) ecrire(racine, gardees);
  return { ok: true, purgees };
}
