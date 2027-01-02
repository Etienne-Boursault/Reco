/**
 * La validation du résumé que la chaîne envoie au site : `POST /api/bord/resume`
 * (décision du 2026-12-01, tableau de bord sur le site).
 *
 * UNE LISTE BLANCHE, CHAMP PAR CHAMP
 * ----------------------------------
 * Le corps vient d'une machine que le site ne contrôle pas : une clé fuitée,
 * ou une chaîne en avance d'une version, ne doit rien pouvoir écrire de plus
 * que ce que la page sait afficher. Chaque objet est donc RECONSTRUIT, champ
 * par champ, d'après un schéma ; l'objet reçu n'est jamais rendu, et un champ
 * qui n'est pas au schéma est ignoré (il n'entre pas dans le résumé gardé).
 * Aucune clé n'est lue au hasard : `__proto__` et `constructor` ne sont des
 * clés du schéma nulle part, et un champ n'est lu que s'il est PROPRE à
 * l'objet reçu.
 *
 * LE CONTRAT
 * ----------
 * `tests/fixtures/bord/resume-exemple.json` est le fichier témoin : le
 * constructeur du résumé (côté chaîne) doit produire un fichier que ce module
 * accepte, et ce module doit accepter le témoin. Un changement d'un seul côté
 * casse un test. `version` vaut 1 ; une autre valeur est refusée, et la
 * raison commence par « version » : la chaîne peut tirer son code avant la fin
 * du déploiement du site, un « format refusé » n'est pas une panne.
 *
 * DEUX BRIQUES FACULTATIVES : `reseaux.playlists` (décision du 2026-12-02, liens
 * des playlists) et `titres` (décision Q8 A du 2026-12-07 : les titres des pages
 * et des recos que les onglets montrent, que la V2 ne peut pas lire dans le
 * corpus avant la bascule). L'une ou l'autre peut manquer. Le site part avant la
 * chaîne, et un résumé déjà gardé ne les connaît pas : l'un et l'autre restent
 * valides, sans le champ dans la sortie. Seuls ces deux champs ont ce droit ;
 * tout autre champ manquant refuse.
 *
 * LES TITRES (`titres`, listes bornées à 50 pages et 20 recos) : un chemin n'est
 * gardé que s'il est INTERNE (il commence par « / » seul, jamais « // » ni « /\ »,
 * sans espace ni caractère de contrôle) : la page en fait un lien, jamais vers un
 * autre site. Un titre vient du corpus : borné, jamais filtré (`infra: false`).
 *
 * LES ÉTATS D'UNE ACTION RENDUE (`actions.liste[].etat`) : la liste est celle
 * d'`ETAT_APRES_RENDU` (`actions.mjs`), lue ici et par l'acquittement, écrite
 * une seule fois (décision Q4 A du 2026-12-07 : `en-attente-publication`).
 *
 * `null` dit « inconnu » : un bloc que la chaîne n'a pas pu lire est `null`,
 * jamais une liste vide ni un zéro. Un bloc ABSENT est refusé : un oubli
 * ne doit pas passer pour « inconnu ».
 *
 * LISTES BORNÉES ET TOTAL
 * -----------------------
 * Une liste a un maximum ; au-delà, le résumé est refusé, jamais tronqué en
 * silence. La chaîne coupe elle-même et envoie le total à part, que la page
 * affiche (« + N autres »). Le total ne peut pas être inférieur à ce qui
 * est envoyé.
 *
 * LIENS
 * -----
 * Un champ destiné à devenir un `href` n'est gardé que s'il est une adresse
 * `https:` sans identifiant ni mot de passe ; sinon le résumé est refusé (la
 * chaîne envoie `null` pour un lien qu'elle ne sait pas sûr). L'adresse d'un
 * lien mort (`liensMorts.liste[].url`) est un TEXTE : elle vient du corpus, peut
 * être en `http:`, et la page ne la rend jamais en `href`.
 *
 * AUCUNE INFRASTRUCTURE
 * ---------------------
 * Un texte ÉCRIT PAR LA CHAÎNE (message, nom d'étape, raison, libellé) qui
 * ressemble à un chemin de fichier (Linux, Windows, Git Bash, `~/`), à une
 * adresse IP (IPv4 ou IPv6), à un nom de machine locale (`.local`, `.lan`,
 * `.home`…) ou à une image de conteneur est refusé : le résumé est affiché à
 * une page et gardé sur disque, il ne doit pas décrire la machine qui
 * l'envoie. Une étape en échec se dit par son nom (`^[a-z0-9-]+$`), jamais
 * par son message. La raison du refus ne cite que le chemin du champ, jamais
 * sa valeur.
 *
 * Les textes qui VIENNENT DU CORPUS ou de Whisper (titres, commentaire,
 * graphies, identifiants d'épisode et de reco) ne sont PAS filtrés (`infra:
 * false`, décision du 2026-12-02) : un titre « Studio.local » ou « 1.2.3.4 »
 * est une donnée, et le refuser ferait répondre 400 à chaque envoi, donc
 * figerait tout le tableau de bord. Ils ne sont que bornés en longueur.
 *
 * raccourci : le contrôle d'infrastructure est un filet de formes
 * (chemins, IP, noms locaux, image datée), pas une liste de noms de machines ;
 * le test du constructeur de la chaîne garde le reste. À renforcer si une
 * nouvelle forme apparaît.
 */

import { ETAT_APRES_RENDU, cibleValide } from './actions.mjs';

export const VERSION = 1;

/** Un refus : porte le chemin du champ et le motif, jamais la valeur. */
class Refus extends Error {}

const refuser = (chemin, motif) => {
  throw new Refus(`${chemin} : ${motif}`);
};

const propre = (objet, cle) => (Object.hasOwn(objet, cle) ? objet[cle] : undefined);

const estObjet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// --- Les formes d'infrastructure refusées dans un texte ---------------------------------
const INFRA = [
  /(^|[\s"'(=])\/(home|mnt|srv|var|etc|root|opt|usr|tmp|run|proc|Users|Volumes)\//, // chemin Linux ou macOS
  /(^|[\s"'(=])\/[A-Za-z]\/\S/, // chemin Git Bash d'un disque Windows (/c/Users/…)
  /(^|[\s"'(=])~\//, // dossier personnel
  /\b[A-Za-z]:[\\/]/, // chemin Windows (barre inverse ou oblique)
  /\\\\[\w.-]+\\/, // chemin réseau Windows
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/, // adresse IPv4
  // Adresse IPv6 : complète (8 groupes), ou abrégée par « :: » (une heure « 12:30:45 » n'y entre pas).
  /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/i,
  /(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:[0-9a-f]{1,4}/i,
  /(^|[^\w:]):(?::[0-9a-f]{1,4}){1,7}/i,
  /\b[\w-]+\.(?:local|lan|home|internal|localdomain)\b/i, // nom de machine du réseau local
  /\b[a-z][a-z0-9_.-]*:\d{4}-\d{2}-\d{2}[\w.-]*/, // image de conteneur étiquetée par une date
];

// --- Les briques du schéma : chacune rend la valeur nettoyée, ou refuse ------------------

/** Un texte de `min` à `max` signes ; `motif` le contraint ; `infra: false` pour un texte du corpus tiers. */
const texte = (max, { min = 0, motif = null, infra = true } = {}) => (v, c) => {
  if (typeof v !== 'string') return refuser(c, 'texte attendu');
  if (v.length < min || v.length > max) return refuser(c, `texte de ${min} à ${max} signes attendu`);
  if (motif && !motif.test(v)) return refuser(c, 'forme inattendue');
  if (infra && INFRA.some((m) => m.test(v))) return refuser(c, 'infrastructure refusée');
  return v;
};

/** Le nom d'une étape de la chaîne : jamais un message. */
const etape = texte(40, { min: 1, motif: /^[a-z0-9-]+$/ });

/** Un entier de `min` à `max` ; par défaut un compte (0 à un milliard). */
const entier = (min = 0, max = 1_000_000_000) => (v, c) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) return refuser(c, `entier de ${min} à ${max} attendu`);
  return v;
};

const booleen = (v, c) => (typeof v === 'boolean' ? v : refuser(c, 'oui ou non attendu'));

/** Une valeur parmi une liste fermée. */
const parmi = (valeurs) => (v, c) => (valeurs.includes(v) ? v : refuser(c, 'valeur inconnue'));

const MOTIF_INSTANT = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const MOTIF_JOUR = /^\d{4}-\d{2}-\d{2}$/;

/** Un jour réel du calendrier (le 31 février n'existe pas). */
const jourReel = (jour) => {
  const d = new Date(`${jour}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === jour;
};

/** Un instant ISO 8601 avec son fuseau. */
const instant = (v, c) => {
  const m = typeof v === 'string' ? MOTIF_INSTANT.exec(v) : null;
  if (!m || !jourReel(m[1]) || Number.isNaN(Date.parse(v))) return refuser(c, 'instant ISO 8601 avec fuseau attendu');
  return v;
};

/** Un jour `AAAA-MM-JJ`. */
const jour = (v, c) => (typeof v === 'string' && MOTIF_JOUR.test(v) && jourReel(v) ? v : refuser(c, 'jour AAAA-MM-JJ attendu'));

/** Une adresse destinée à un `href` : `https:`, sans identifiant. */
const lien = (v, c) => {
  let url = null;
  try {
    if (typeof v === 'string' && v.length <= 500 && !/\s/.test(v)) url = new URL(v);
  } catch {
    url = null;
  }
  if (url === null || url.protocol !== 'https:' || url.username || url.password) {
    return refuser(c, 'adresse https attendue');
  }
  return v;
};

/** Un chemin interne du site (`/film/x`) : jamais une adresse externe, ni `//hote`, ni `/\hote` que le navigateur lit comme telle. */
const cheminInterne = texte(300, { min: 1, motif: /^\/(?![/\\])[^\s\\\u0000-\u001f\u007f]*$/, infra: false });

/** La règle de `cheminInterne` en oui/non : le site ne relaie à la chaîne (`pagesATitrer`) que des chemins qu'elle lui rendra acceptés (F2). */
export const estCheminInterne = (v) => {
  try {
    cheminInterne(v, '');
    return true;
  } catch (e) {
    if (e instanceof Refus) return false;
    throw e;
  }
};

const nul = (spec) => (v, c) => (v === null ? null : spec(v, c));

/** Un champ qui peut manquer (un résumé plus ancien ne le connaît pas) : absent, il reste absent de la sortie. */
const facultatif = (spec) => Object.assign((v, c) => spec(v, c), { facultatif: true });

/** Un objet reconstruit champ par champ ; `verifier(sortie, chemin)` contrôle la cohérence entre champs. */
const objet = (champs, verifier = null) => (v, c) => {
  if (!estObjet(v)) return refuser(c, 'objet attendu');
  const sortie = {};
  for (const [cle, spec] of Object.entries(champs)) {
    const brut = propre(v, cle);
    if (brut === undefined && spec.facultatif) continue;
    if (brut === undefined) return refuser(`${c}.${cle}`, 'champ manquant');
    sortie[cle] = spec(brut, `${c}.${cle}`);
  }
  verifier?.(sortie, c);
  return sortie;
};

/** Une liste de `max` éléments au plus ; trop longue, elle est refusée. */
const liste = (spec, max) => (v, c) => {
  if (!Array.isArray(v)) return refuser(c, 'liste attendue');
  if (v.length > max) return refuser(c, `${max} éléments au plus`);
  return v.map((x, i) => spec(x, `${c}[${i}]`));
};

/** Le total d'une liste coupée n'est pas inférieur à ce qui est envoyé. */
const totalCoherent = (cleListe, cleTotal) => (sortie, c) => {
  if (sortie[cleTotal] < sortie[cleListe].length) refuser(`${c}.${cleTotal}`, 'total inférieur à la liste');
};

/** `{ liste, total }` : une liste coupée à `max`, avec son total à part. */
const borne = (spec, max) => objet({ liste: liste(spec, max), total: entier() }, totalCoherent('liste', 'total'));

// --- Le schéma, bloc par bloc ------------------------------------------------------------

const passage = objet({
  debut: instant,
  fin: instant,
  lancees: liste(etape, 40),
  echecs: liste(etape, 40),
});

const poste = objet({
  etat: parmi(['fait', 'a-faire', 'pas-enregistre']),
  lien: nul(lien),
  date: nul(instant),
});

/**
 * Une cible affichée avec son bouton est une cible que le clic accepte (décision du 2026-12-07) :
 * la règle est celle du clic, `cibleValide` de `actions.mjs`, jamais une copie. Un lien mort
 * dont l'adresse ne passe pas (sans schéma, `ftp:`, caractère de contrôle) perd son bouton
 * (`retirable` passe à `false`) : l'adresse vient du corpus et un refus du résumé figerait tout
 * le tableau de bord. Un épisode « à faire » dont le guid ne passe pas est refusé, car on ne
 * peut pas retirer son bouton sans changer ce que l'état dit.
 */
const boutonRetirableAcceptable = (sortie) => {
  if (sortie.retirable && !cibleValide('retirer-lien', sortie.url)) sortie.retirable = false;
};

const boutonAcceptable = (sortie, c) => {
  if (sortie.youtube.etat === 'a-faire' && !cibleValide('youtube-fait', sortie.guid)) {
    refuser(`${c}.guid`, 'identifiant refusé par le clic');
  }
};

// Venus du corpus ou de Whisper, pas écrits par la chaîne : jamais filtrés (voir « Aucune infrastructure »).
const titreCourt = nul(texte(200, { infra: false }));
const idCorpus = texte(120, { min: 1, infra: false });

const modeleExtraction = objet({
  nom: nul(texte(100, { min: 1 })),
  source: parmi(['mesure', 'env']),
  date: nul(instant),
});

// Les listes publiques de la saison (décision du 2026-12-02). Une adresse qui n'est pas de la bonne plateforme
// n'est PAS refusée ici (le tableau se figerait) : la page ne l'affiche pas (`OngletEpisode`).
const playlists = nul(objet({
  saison: nul(texte(40, { min: 1 })),
  spotify: nul(lien),
  deezer: nul(lien),
  deezerTout: nul(lien),
  senscritique: objet({ film: nul(lien), serie: nul(lien), livre: nul(lien), bd: nul(lien) }),
}));

const course = nul(objet({ conclusion: texte(40), date: instant, adresse: nul(lien) }));

const fenetreCouts = nul(objet({
  appels: entier(),
  connu: nul(liste(objet({
    devise: texte(3, { min: 3, motif: /^[A-Z]{3}$/ }),
    montant: texte(20, { motif: /^\d{1,9}(\.\d{1,6})?$/ }),
  }), 5)),
  inconnus: entier(),
}));

const SCHEMA = objet({
  version: (v, c) => (v === VERSION ? v : refuser(c, `version ${VERSION} attendue`)),
  genere: instant,
  passages: nul(objet({
    liste: liste(passage, 5),
    dernierSansErreur: nul(objet({ debut: instant, fin: instant })),
    enCours: nul(instant),
  })),
  episode: nul(objet({
    guid: idCorpus,
    titre: titreCourt,
    date: nul(instant),
    etatLu: booleen,
    fichesIllisibles: entier(),
    attenteBandeaux: nul(texte(300)),
    etapes: liste(objet({
      cle: etape,
      libelle: texte(60, { min: 1 }),
      etat: parmi(['fait', 'a_venir', 'inconnu']),
      heure: nul(instant),
    }), 8),
    enEchec: borne(etape, 20),
  })),
  reseaux: nul(objet({
    episodes: liste(objet({
      guid: idCorpus,
      titre: titreCourt,
      commentaire: nul(texte(4000, { infra: false })),
      instagram: poste,
      threads: poste,
      spotify: poste,
      deezer: poste,
      senscritique: poste,
      youtube: poste,
    }, boutonAcceptable), 3),
    playlists: facultatif(playlists),
  })),
  afaire: nul(borne(objet({
    bloc: parmi(['relecture', 'publication', 'reseaux', 'liens', 'sorties']),
    texte: texte(300, { min: 1 }),
    guid: nul(idCorpus),
    inconnu: booleen,
    note: booleen,
    href: nul(lien),
  }), 30)),
  liensMorts: nul(objet({
    date: jour,
    age: entier(0, 10_000),
    ancien: booleen,
    morts: entier(),
    nouveaux: entier(),
    inconnus: entier(),
    vivants: entier(),
    liste: liste(objet({
      url: texte(500, { min: 1, infra: false }),
      reponse: texte(60),
      retirable: booleen,
      raison: nul(parmi(['a-la-main', 'tmdb', 'sans-page'])),
      recos: borne(objet({ id: idCorpus, titre: titreCourt }), 5),
    }, boutonRetirableAcceptable), 20),
  }, totalCoherent('liste', 'morts'))),
  sorties: nul(objet({
    liste: liste(objet({
      id: idCorpus,
      titre: texte(200, { infra: false }),
      date: jour,
      jours: entier(-1000, 1000),
      relancee: nul(booleen),
    }), 10),
    total: entier(),
    interroges: nul(entier()),
    echecs: nul(entier()),
    illisibles: entier(),
  }, totalCoherent('liste', 'total'))),
  systeme: nul(objet({
    github: objet({
      etat: parmi(['ok', 'inconnu', 'panne', 'limite', 'reponse-illisible', 'cache-illisible']),
      lu: nul(instant),
      ci: course,
      deploiement: course,
    }),
    couts: objet({ semaine: fenetreCouts, precedente: fenetreCouts }),
    modeles: objet({
      extraction: modeleExtraction,
      secours: objet({ nom: nul(texte(100, { min: 1 })) }),
    }),
  })),
  graphies: nul(objet({
    total: entier(),
    ecartees: entier(),
    plusVues: liste(objet({ fausse: texte(200, { min: 1, infra: false }), juste: texte(200, { min: 1, infra: false }), vu: entier() }), 5),
  })),
  envoi: nul(objet({
    etat: parmi(['ok', 'refuse', 'panne', 'inconnu']),
    quand: nul(instant),
    raison: nul(texte(120)),
  })),
  actions: nul(borne(objet({
    id: texte(64, { min: 8, motif: /^[0-9a-f]+$/ }),
    etat: parmi(Object.keys(ETAT_APRES_RENDU)),
    raison: nul(texte(120)),
    pr: nul(lien),
  }), 50)),
  // Facultative (Q8 A) : les titres de ce que les onglets montrent ; `/api/bord` dit à la chaîne lesquels.
  titres: facultatif(objet({
    pages: liste(objet({ chemin: cheminInterne, titre: texte(200, { infra: false }) }), 50),
    recos: liste(objet({ source: idCorpus, id: idCorpus, titre: texte(200, { infra: false }), page: nul(cheminInterne) }), 20),
  })),
});

/**
 * Valide le résumé reçu (déjà décodé du JSON). Rend `{ ok: true, resume }`, où
 * `resume` est un objet NEUF qui ne contient que des champs du schéma, ou
 * `{ ok: false, raison }` (le chemin du champ refusé et le motif, sans sa valeur).
 */
export function validerResume(brut) {
  try {
    return { ok: true, resume: SCHEMA(brut, 'resume') };
  } catch (err) {
    if (err instanceof Refus) return { ok: false, raison: err.message };
    throw err;
  }
}
