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
 * (`demandee`) du même type n'en reçoit pas d'autre (revue de BV-3, tour 1 : deux gestes de
 * types différents sur la même cible ne se confondent pas). Une action
 * `faite` ou `echouee` dont la cible est encore proposée se redemande (décision
 * du 2026-12-02 : la PR de retrait peut avoir été refermée, le lien rester) :
 * elle est alors REMPLACÉE (même identifiant, jamais deux lignes).
 *
 * LES ÉTATS
 * ---------
 * `demandee` (clic reçu, la chaîne ne l'a pas encore appliqué), puis, quand la
 * chaîne en rend compte dans le champ `actions` de son résumé suivant :
 * `faite` (appliquée, PR ouverte ou en attente de publication) ou `echouee` (refusée, avec sa raison).
 *
 * `remise` ET ANNULER (décision du 2026-12-02 : « la ligne disparaît tout de
 * suite », avec « Annuler » tant que la chaîne ne l'a pas prise)
 * ---------------------------------------------------------------------------
 * Quand le site rend un clic à la chaîne (`remettre`), il y pose l'heure dans
 * `remise`, et le `genere` du résumé dans la réponse duquel le clic part dans
 * `remiseGenere` (voir `acquitter`). La chaîne applique ses clics dans le MÊME passage que l'envoi du
 * résumé, mais le site ne passe l'action à `faite` qu'au résumé suivant : sans
 * ce champ, « Annuler » pendant ce temps effacerait un clic déjà appliqué.
 * `annuler` ne retire donc qu'une action `demandee` SANS `remise`. Un fichier
 * écrit avant ce champ reste valide : l'absence vaut « pas remise ». Même règle
 * pour `remiseGenere` : absent, il est noté à la remise suivante (`remettre`).
 *
 * UN FICHIER ILLISIBLE N'EST JAMAIS RÉÉCRIT
 * ------------------------------------------
 * Un fichier absent est une liste vide. Un fichier dont le JSON est invalide, ou
 * dont la forme n'est pas celle du schéma, est « inconnu » : `lire` le dit, et ni
 * `ajouter`, ni `acquitter`, ni `purger` n'écrivent alors, pour ne pas
 * effacer ce qu'un humain pourrait encore réparer. Une erreur de lecture du
 * système de fichiers n'est pas « inconnu » : elle est relancée (panne passagère).
 *
 * 200 ACTIONS AU PLUS
 * -------------------
 * Au-delà, `ajouter` refuse (« trop-d-actions ») : jamais d'éviction
 * silencieuse d'un clic. Seule la purge des actions ACQUITTÉES depuis plus de
 * 90 jours (`retention.mjs`) libère de la place ; une action jamais acquittée
 * reste.
 *
 * raccourci : le magasin est un fichier relu et réécrit en entier à chaque clic,
 * sans verrou : un seul processus Node sert le site et les clics sont rares.
 * À remplacer si le site passe à plusieurs processus.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ecrireAtomique } from './ecriture.mjs';

export const MAX_ACTIONS = 200;
export const JOURS_ACTIONS = 90;
const JOUR_MS = 24 * 60 * 60 * 1000;
const VERSION = 1;
const ETATS = ['demandee', 'faite', 'echouee'];

/**
 * Les états que la chaîne rend dans `resume.actions`, et l'état du clic qu'ils font devenir : la SEULE
 * liste, lue par `acquitter` et par le validateur du résumé (`resume-recu.mjs`). `en-attente-publication`
 * (décision Q4 A du 2026-12-07) : le lien est inscrit au registre, la publication suit ; le clic est fait,
 * et la page dit « en attente de publication » tant que la chaîne le liste.
 */
export const ETAT_APRES_RENDU = Object.freeze({
  appliquee: 'faite',
  'pr-ouverte': 'faite',
  'en-attente-publication': 'faite',
  refusee: 'echouee',
});

/**
 * Les types admis, chacun avec le contrôle de la FORME de sa cible (`valide`) et la cible que le
 * résumé gardé propose (`proposee`). Rien d'autre n'est accepté.
 */
const TYPES = {
  'youtube-fait': {
    // La cible est le guid d'un des épisodes que le résumé montre, dont le commentaire reste « à faire ».
    valide: (cible) => cible.length <= 120,
    proposee: (resume, cible) => resume.reseaux?.episodes.some((e) => e.guid === cible && e.youtube.etat === 'a-faire') === true,
  },
  'retirer-lien': {
    // La cible est l'adresse d'un lien mort listé par le résumé, avec son bouton : jamais ouverte ici, seulement comparée.
    valide: (cible) => {
      try {
        return ['http:', 'https:'].includes(new URL(cible).protocol);
      } catch {
        return false;
      }
    },
    proposee: (resume, cible) => resume.liensMorts?.liste.some((l) => l.url === cible && l.retirable) === true,
  },
};

/** Ce type est-il admis ? */
export const typeConnu = (type) => typeof type === 'string' && Object.hasOwn(TYPES, type);

/** Le chemin du fichier sous la racine. */
export const cheminActions = (racine) => join(racine, 'tools', 'output', 'bord-site', 'actions.json');

/** La forme de la cible est-elle acceptable pour ce type ? `ajouter` la refuse sinon. */
export const cibleValide = (type, cible) =>
  typeof cible === 'string' && cible.length >= 1 && cible.length <= 500 && !/[\u0000-\u001f\u007f]/.test(cible)
  && typeConnu(type) && TYPES[type].valide(cible);

/**
 * La cible que le résumé propose avec son bouton ET que `ajouter` acceptera : la règle UNIQUE,
 * lue par le clic (`bord-action.mjs`) et par les pages, qui ne montrent un bouton que si elle
 * est vraie (décision du 2026-12-07). La chaîne envoie les adresses des liens morts et les guids
 * comme du texte libre : une adresse sans schéma, ou un guid à caractère de contrôle, marqués
 * « retirable » ou « à faire », s'affichaient avec un bouton que le clic refusait (400).
 */
export const cibleProposee = (resume, type, cible) =>
  cibleValide(type, cible) && TYPES[type].proposee(resume, cible);

const instantValide = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

const actionValide = (a) =>
  a !== null && typeof a === 'object'
  && typeof a.id === 'string' && /^[0-9a-f]{8,64}$/.test(a.id)
  && Object.hasOwn(TYPES, a.type) && cibleValide(a.type, a.cible)
  && instantValide(a.heure)
  && ETATS.includes(a.etat)
  && (a.raison === null || (typeof a.raison === 'string' && a.raison.length <= 120))
  && (a.acquittee === null || instantValide(a.acquittee))
  && (a.remise === undefined || a.remise === null || instantValide(a.remise))
  && (a.remiseGenere === undefined || a.remiseGenere === null || instantValide(a.remiseGenere));

/**
 * Lit le magasin. `{ etat: 'ok', actions }` (liste vide si le fichier est absent)
 * ou `{ etat: 'inconnu' }` quand son JSON est invalide ou n'a pas la bonne forme.
 * Une erreur de lecture du système de fichiers (autre que « absent » : EIO,
 * EMFILE, EBUSY…) est une panne passagère, pas un fichier abîmé : elle est
 * relancée, et l'appelant la range avec les pannes du disque (503).
 */
export function lire(racine) {
  let texte;
  try {
    texte = readFileSync(cheminActions(racine), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { etat: 'ok', actions: [] };
    throw err;
  }
  let brut;
  try {
    brut = JSON.parse(texte);
  } catch {
    return { etat: 'inconnu' };
  }
  const bonneForme = brut !== null && typeof brut === 'object' && brut.version === VERSION
    && Array.isArray(brut.actions) && brut.actions.length <= MAX_ACTIONS && brut.actions.every(actionValide);
  // On ne garde que les champs du schéma : un champ ajouté à la main n'est pas relayé.
  return bonneForme
    ? {
      etat: 'ok',
      actions: brut.actions.map(({ id, type, cible, heure, etat, raison, acquittee, remise = null, remiseGenere = null }) => ({
        id, type, cible, heure, etat, raison, acquittee, remise, remiseGenere,
      })),
    }
    : { etat: 'inconnu' };
}

/** Écriture atomique : fichier temporaire puis renommage, pour qu'une coupure ne laisse jamais un fichier tronqué. */
const ecrire = (racine, actions) =>
  ecrireAtomique(cheminActions(racine), `${JSON.stringify({ version: VERSION, actions }, null, 2)}\n`);

/** Exportée (BV-4b-1, T2) : `tools/bord_clics.py` rend les mêmes identifiants, comparés par `tests/fixtures/bord/empreintes-clics.json`. */
export const empreinte = (type, cible) => createHash('sha256').update(`${type}\0${cible}`).digest('hex').slice(0, 16);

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
  // Seule une action encore `demandee`, du même type, est un doublon (un double clic) : un guid qui est une URL et un lien mort à la même URL sont deux gestes.
  if (lu.actions.some((a) => a.type === type && a.cible === cible && a.etat === 'demandee')) return { ok: false, raison: 'deja-demandee' };

  const action = { id, type, cible, heure: maintenant.toISOString(), etat: 'demandee', raison: null, acquittee: null, remise: null, remiseGenere: null };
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
 * Note l'heure à laquelle ces actions ont été rendues à la chaîne (`remise`, l'horloge du site : dès lors,
 * `annuler` les refuse) et le `genere` du résumé dans la réponse duquel elles partent (`remiseGenere`,
 * l'horloge de la chaîne : `acquitter` ne compare que celle-là). La première valeur de chaque champ est
 * gardée (un renvoi ne la repousse pas). Une action déjà remise sans `remiseGenere` (fichier écrit avant ce
 * champ) reçoit le `genere` de cette remise-ci. Rien n'est écrit s'il n'y a rien à noter.
 * `{ ok: true }` ou `{ ok: false, raison: 'inconnu' }` (fichier illisible, rien écrit).
 */
export function remettre(racine, ids, maintenant = new Date(), genere = maintenant) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const aNoter = lu.actions.filter((a) => a.etat === 'demandee' && a.remiseGenere === null && ids.includes(a.id));
  for (const a of aNoter) {
    a.remise ??= maintenant.toISOString();
    a.remiseGenere = new Date(genere).toISOString();
  }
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
 * (`{ id, etat: appliquee | pr-ouverte | en-attente-publication | refusee, raison }`, voir `ETAT_APRES_RENDU`). Seule une action
 * `demandee` ET déjà remise à la chaîne change, et seulement si `genere`, le
 * `genere` du résumé qui porte le rapport (par défaut `maintenant`), est
 * STRICTEMENT postérieur à son `remiseGenere`, celui du résumé dans la réponse
 * duquel elle est partie : `faite` pour une appliquée ou une PR ouverte,
 * `echouee` pour une refusée, avec sa raison (120 signes au plus). Écart
 * voulu à la V1, 2026-12-07 : l'identifiant est l'empreinte du type et de la
 * cible, donc une action redemandée reprend l'identifiant d'une action déjà
 * acquittée, et le renvoi d'un résumé (après un 503 ou une réponse perdue) la
 * passerait à `faite` avec l'ancienne raison alors que la chaîne ne l'a jamais
 * reçue. Sans `remiseGenere`, ou avec un `remiseGenere` égal ou postérieur à
 * `genere` (nouvelle demande déjà rendue une fois, dont la réponse s'est
 * perdue), le rapport est lui aussi ancien : la chaîne ne rapporte une action
 * qu'après l'avoir reçue, donc dans un résumé généré après celui dont la
 * réponse la portait. Les deux instants viennent de la chaîne : elle tourne
 * sur une autre machine que le site (ADR 0064), et l'horloge du site (`remise`)
 * ne se compare jamais à la sienne. `remettre` garde la première valeur : un
 * vrai rapport n'est jamais refusé parce qu'un renvoi l'aurait repoussée. Rien
 * n'est écrit s'il n'y a rien à changer. `{ ok: true, acquittees }` ou
 * `{ ok: false, raison: 'inconnu' }` (fichier illisible, rien écrit).
 */
export function acquitter(racine, rendues, maintenant = new Date(), genere = maintenant) {
  const lu = lire(racine);
  if (lu.etat !== 'ok') return { ok: false, raison: 'inconnu' };
  const genereLe = new Date(genere).getTime();
  let acquittees = 0;
  for (const rendue of rendues) {
    const etat = Object.hasOwn(ETAT_APRES_RENDU, rendue?.etat) ? ETAT_APRES_RENDU[rendue.etat] : null;
    const action = lu.actions.find((a) => a.id === rendue?.id && a.etat === 'demandee' && a.remiseGenere !== null && Date.parse(a.remiseGenere) < genereLe);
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
