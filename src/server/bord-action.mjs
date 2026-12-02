/**
 * Les clics de l'éditeur : `POST /bord/action`, reçu par Node
 * (décision du 2026-12-01, tableau de bord sur le site ; ADR 0056).
 *
 * Ce sont des FORMULAIRES HTML ordinaires, sans script : « C'est fait » pour
 * le commentaire YouTube d'un épisode, « Supprimer le lien » pour un lien mort.
 * Un clic ne fait rien tout de suite : il s'écrit « demandé » dans
 * `actions.json` (`lib/bord/actions.mjs`), et la chaîne l'applique à son
 * passage suivant, en lisant la réponse de `POST /api/bord/resume`.
 *
 * LA CLÉ VOYAGE DANS LE CORPS
 * ---------------------------
 * Un formulaire ne peut pas poser d'en-tête : la clé est un champ caché
 * (`cle`), comparée comme celle de `/audience` (temps constant). Tant qu'elle
 * n'est pas reconnue, RIEN ne se distingue d'une adresse qui n'existe pas :
 * méthode autre que POST, corps trop gros, trop lent ou sans clé, sans clé
 * configurée, tout répond 404 (la page 404 du site) et ferme la connexion.
 *
 * L'ORDRE DES CONTRÔLES (testé, chacun avant le suivant)
 * -----------------------------------------------------
 * 1. Clé configurée, méthode POST, corps de 2 Kio au plus en 5 s au plus, clé
 *    du corps valide : sinon 404.
 * 2. Même hôte (`memeHote` : `Origin` comparé à `Host`, `Sec-Fetch-Site`
 *    `same-origin` s'il est présent) : sinon 403. `Origin: null` est refusé,
 *    il n'est pas accepté « pour faire marcher » : les pages `/bord` sont
 *    servies avec `Referrer-Policy: same-origin`, sous lequel le navigateur
 *    envoie le vrai `Origin` (voir `ENTETES_PRIVES` dans `lib/bord/requete.mjs`).
 * 3. Le type : un des cinq connus (les deux clics, `annuler`, `traite` et `ecarte`), sinon 400.
 * 4. Le résumé gardé : absent ou illisible, refus (409), jamais « on suppose ».
 * 5. La CIBLE doit figurer dans ce résumé : le guid d'un épisode dont le
 *    commentaire YouTube est « a-faire », ou l'adresse d'un lien mort qu'il
 *    liste avec son bouton (`retirable`). Sinon 409. Un clic forgé ne peut pas
 *    viser autre chose que ce que la page proposait.
 * 6. `actions.mjs` valide la forme et enregistre : cible invalide 400, magasin
 *    illisible 503 (jamais réécrit), plein 409, écriture impossible 500.
 *    « Déjà demandée » (double clic, deuxième onglet) est un SUCCÈS : le même
 *    303, la page montre déjà « demandé ».
 *
 * ANNULER (décision du 2026-12-02 : après un clic, la ligne disparaît tout de
 * suite et s'annule tant que la chaîne ne l'a pas prise)
 * -----------------------------------------------------------------------
 * Type `annuler`, avec le champ `id` (16 signes hexadécimaux) de l'action.
 * Mêmes contrôles 1 et 2 (clé, origine) ; il n'y a ni résumé ni cible à
 * vérifier. `actions.mjs` ne retire qu'une action `demandee` SANS `remise` :
 * sinon 409 « déjà pris par la chaîne, il s'appliquera » (la chaîne applique
 * ses clics dans le passage même qui les reçoit). Id mal formé : 400.
 *
 * TRAITÉ ET ÉCARTÉ (décision du 2026-12-02 : les signalements des visiteurs se
 * traitent depuis l'onglet À faire)
 * ---------------------------------------------------------------------
 * Types `traite` et `ecarte`, avec les champs `source` et `id` du signalement.
 * Mêmes contrôles 1 et 2 (clé, origine), mais hors `actions.json` et sans
 * résumé gardé : le signalement vit chez le site, c'est lui que le clic
 * change, tout de suite (`lib/bord/signalements.mjs`). Source qui n'est pas un
 * dossier de signalements, ou id qui n'a pas la forme `rep-<uuid>` : 400.
 * Signalement absent, illisible ou plus en attente : 409, rien n'est écrit.
 *
 * LA RÉPONSE
 * ----------
 * 303 vers l'onglet d'où vient le clic. Le champ `onglet` n'est jamais une
 * adresse : c'est une clé de la liste fixe `ONGLETS`, sinon l'onglet général.
 * Jamais de redirection ouverte. La clé suit dans l'adresse de retour
 * (`?cle=`), comme pour ouvrir la page. Les refus sont un texte simple, sans
 * aucun détail du serveur.
 *
 * shortcut : un clic refusé s'affiche comme une page de texte, sans retour à
 * la page du tableau de bord ; à améliorer si les refus deviennent courants.
 */
import { acces, cleAttendue } from '../lib/audience/acces.mjs';
import { ajouter, annuler } from '../lib/bord/actions.mjs';
import { ENTETES_PRIVES, lireCorps, memeHote, repondre } from '../lib/bord/requete.mjs';
import { lireResumeGarde } from '../lib/bord/resume-garde.mjs';
import { STATUT_PAR_TYPE, resoudre } from '../lib/bord/signalements.mjs';

/** Taille du corps d'un clic, en octets : au-delà, le serveur répond 404 (les pages n'offrent alors pas de bouton). */
export const MAX_CORPS = 2048;

/** Les cinq onglets du tableau de bord, et l'adresse de chacun. */
export const ONGLETS = {
  general: '/bord',
  audience: '/bord/audience',
  'a-faire': '/bord/a-faire',
  episode: '/bord/episode',
  coulisses: '/bord/coulisses',
};

/** Pour chaque type, la cible que le résumé gardé propose (et rien d'autre). */
const PROPOSEE = {
  'youtube-fait': (resume, cible) =>
    resume.reseaux?.episodes.some((e) => e.guid === cible && e.youtube.etat === 'a-faire') === true,
  'retirer-lien': (resume, cible) =>
    resume.liensMorts?.liste.some((l) => l.url === cible && l.retirable) === true,
};

const TEXTE = { ...ENTETES_PRIVES, 'Content-Type': 'text/plain; charset=utf-8' };
const refuser = (res, statut, message) => repondre(res, statut, TEXTE, message);

/** Les refus d'`ajouter` qui ne sont pas un succès, avec leur statut et leur message. */
const REFUS = {
  'type-inconnu': [400, 'Action inconnue.'],
  'cible-invalide': [400, 'Cible invalide.'],
  'trop-d-actions': [409, 'Trop de clics en attente : la chaîne ne les a pas encore appliqués.'],
  inconnu: [503, 'Le magasin des clics est illisible : rien n’a été enregistré.'],
};

/** Les refus d'un signalement : saisie invalide (400), ou signalement qui n'est plus à traiter (409). */
const REFUS_SIGNALEMENT = {
  'type-inconnu': REFUS['type-inconnu'],
  'source-inconnue': [400, 'Source inconnue.'],
  'id-invalide': [400, 'Identifiant invalide.'],
  introuvable: [409, 'Ce signalement est introuvable ou illisible : rien n’a été modifié.'],
  'plus-en-attente': [409, 'Ce signalement a déjà été traité : rien n’a été modifié.'],
};

/** Les refus d'`annuler`. */
const REFUS_ANNULER = {
  introuvable: [409, 'Cette demande n’existe plus : rien n’a été annulé.'],
  prise: [409, 'Déjà pris par la chaîne : il s’appliquera.'],
  traitee: [409, 'Déjà traité par la chaîne : rien n’a été annulé.'],
  inconnu: REFUS.inconnu,
};

/**
 * Crée le gestionnaire de `POST /bord/action`. `racine` : la racine du dépôt,
 * sous laquelle vivent `resume.json` et `actions.json` (les tests en donnent
 * une temporaire).
 */
export function creerAction(options = {}) {
  const {
    racine = process.cwd(),
    env = process.env,
    horloge = Date.now,
    journal = console,
    delaiMs = 5000,
    maxCorps = MAX_CORPS,
  } = options;

  /** `introuvable` : le 404 du site (sa page), pour qu'il ne se distingue pas d'une adresse inconnue. */
  return async function agir(req, res, introuvable = () => repondre(res, 404)) {
    try {
      const entetes = req.headers;
      const fermer404 = () => {
        res.setHeader('Connection', 'close');
        return introuvable();
      };

      // 1. Tant que la clé n'est pas reconnue, tout est 404.
      if (cleAttendue(env) === null || req.method !== 'POST' || Number(entetes['content-length']) > maxCorps) {
        return fermer404();
      }
      const { corps, erreur } = await lireCorps(req, maxCorps, delaiMs);
      if (erreur === 'coupe') return undefined; // client parti : personne à qui répondre
      if (erreur) return fermer404();
      const champs = new URLSearchParams(corps);
      const cle = champs.get('cle');
      if (!acces(cle, env).ouvert) return fermer404();

      // 2. Même hôte.
      if (!memeHote(entetes)) return refuser(res, 403, 'Origine refusée.');

      // 3. Le type.
      const type = champs.get('type');
      if (type === 'annuler') {
        const id = champs.get('id') ?? '';
        if (!/^[0-9a-f]{16}$/.test(id)) return refuser(res, 400, 'Identifiant invalide.');
        const retrait = annuler(racine, id); // lecture et écriture sans attente entre les deux
        if (!retrait.ok) return refuser(res, ...REFUS_ANNULER[retrait.raison]);
      } else if (Object.hasOwn(STATUT_PAR_TYPE, type ?? '')) {
        const retour = resoudre(racine, { source: champs.get('source') ?? '', id: champs.get('id') ?? '', type }, new Date(horloge()));
        if (!retour.ok) return refuser(res, ...REFUS_SIGNALEMENT[retour.raison]);
      } else {
        if (!Object.hasOwn(PROPOSEE, type ?? '')) return refuser(res, ...REFUS['type-inconnu']);

        // 4 et 5. Le résumé gardé, et la cible qu'il propose.
        const garde = lireResumeGarde(racine);
        if (garde.etat !== 'ok') return refuser(res, 409, 'Le résumé de la chaîne manque ou est illisible : rien n’a été enregistré.');
        const cible = champs.get('cible');
        if (!PROPOSEE[type](garde.resume, cible)) return refuser(res, 409, 'Cette cible n’est pas proposée par le dernier résumé.');

        // 6. L'enregistrement. « Déjà demandée » est un succès : le double clic revient au même écran.
        const ajout = ajouter(racine, { type, cible }, new Date(horloge()));
        if (!ajout.ok && ajout.raison !== 'deja-demandee') return refuser(res, ...REFUS[ajout.raison]);
      }

      const onglet = champs.get('onglet') ?? '';
      const adresse = Object.hasOwn(ONGLETS, onglet) ? ONGLETS[onglet] : ONGLETS.general;
      return repondre(res, 303, { ...ENTETES_PRIVES, Location: `${adresse}?cle=${encodeURIComponent(cle)}` });
    } catch (err) {
      journal.error('[bord] clic : erreur inattendue :', err.message);
      refuser(res, 500, 'Erreur du serveur : rien n’a été enregistré.');
      return undefined;
    }
  };
}
