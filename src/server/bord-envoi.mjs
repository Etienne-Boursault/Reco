/**
 * L'envoi du résumé : `POST /api/bord/resume`, par où la chaîne de traitement
 * donne au site de quoi afficher son tableau de bord (décision du 2026-12-01,
 * tableau de bord sur le site ; ADR 0056).
 *
 * C'est la chaîne qui envoie, et le site qui reçoit : la chaîne n'est pas
 * joignable depuis le site. À chaque passage elle poste son résumé avec la clé
 * de `/audience` dans l'en-tête `X-Reco-Cle` (jamais dans l'adresse : une
 * adresse finit dans les journaux). La réponse porte les clics de l'éditeur
 * que la chaîne n'a pas encore appliqués ; au résumé suivant, elle dit ce
 * qu'elle en a fait, et le site les acquitte.
 *
 * L'ORDRE DES CONTRÔLES (testé, chacun avant le suivant)
 * -----------------------------------------------------
 * 1. La clé. Sans clé configurée, sans clé ou avec une fausse : 404, pour
 *    toute méthode, SANS lire le corps (la connexion est fermée). Rien ne
 *    distingue cette adresse d'une page qui n'existe pas.
 * 2. La méthode : autre que POST, 405.
 * 3. Six envois par minute au plus, comptés sur les SEULS appels à clé
 *    valide : quelqu'un qui devine des clés ne peut pas bloquer la chaîne.
 *    429 au-delà. Toute réponse rendue avant d'avoir lu le corps (404, 405,
 *    429, 413) porte `Connection: close` : le corps annoncé n'est jamais lu,
 *    la connexion ne sert plus (testé sur un vrai serveur).
 * 4. Le corps : `Content-Length` annoncé au-dessus de 64 Kio, ou flux qui le
 *    dépasse : 413 ; plus de 5 s pour l'envoyer : 408. Un client qui part
 *    n'attend plus de réponse.
 * 5. Le JSON, puis la validation en liste blanche (`resume-recu.mjs`) : 400.
 *    Une version inconnue répond « format refusé » : la chaîne peut tirer son
 *    code avant la fin du déploiement du site, ce n'est pas une panne. Un
 *    `genere` à plus de 10 minutes dans le futur de l'heure du serveur est
 *    refusé aussi (400) : sans cette borne, un résumé daté de demain
 *    (clé fuitée, horloge en avance) ferait refuser tous les vrais envois
 *    en 409 jusqu'à cette date. Dix minutes tolèrent un petit écart d'horloge.
 * 6. Le rejeu : un résumé dont `genere` est PLUS ANCIEN que le gardé est
 *    refusé (409). Le MÊME `genere` est un renvoi (la chaîne n'a pas reçu la
 *    réponse, ou l'acquittement avait échoué) : les clics sont acquittés de
 *    nouveau, le résumé n'est pas réécrit. Exception : si le gardé est daté de plus d'un jour dans le futur
 *    (une horloge déréglée l'a écrit) : il est remplacé, et le journal le
 *    dit. Un gardé illisible n'a pas d'historique : le nouveau le remplace,
 *    sans contrôle de rejeu, et le journal le dit.
 * 7. L'acquittement des actions que le résumé rend, PUIS l'écriture atomique
 *    du résumé (décision du 2026-12-02) : si l'acquittement échoue, rien n'est
 *    gardé et le renvoi reprend, au lieu de recevoir 409 avec des clics jamais
 *    notés, donc appliqués deux fois (deux PR de retrait pour un lien).
 *
 * LA RÉPONSE
 * ----------
 * Chaque clic rendu y reçoit une `remise` (décision du 2026-12-02) : dès cet
 * instant « Annuler » le refuse, car la chaîne l'applique dans ce passage-ci,
 * avant que le site n'en soit informé (`lib/bord/actions.mjs`).
 *
 * `{ ok: true, actions, total }`. `actions` : les clics encore en attente, les
 * plus anciens d'abord, 50 au plus (F25) ; `total` : combien attendent en tout.
 * Si le magasin de clics est illisible, `actions` et `total` valent `null` :
 * « inconnu », jamais une liste vide que la chaîne prendrait pour « rien à
 * faire » (F22). La liste vide, elle, est un vrai zéro.
 *
 * EN-TÊTES
 * --------
 * Les réponses portent `Cache-Control: no-store` et `Referrer-Policy:
 * same-origin` (voir `ENTETES_PRIVES` dans `lib/bord/requete.mjs`, qui dit
 * pourquoi cette valeur).
 *
 * shortcut : la limite de six envois par minute est en mémoire (une fenêtre
 * fixe), elle repart de zéro au redémarrage ; à revoir si le serveur tourne
 * en plusieurs processus.
 */
import { acces } from '../lib/audience/acces.mjs';
import { acquitter, lire, remettre } from '../lib/bord/actions.mjs';
import { ENTETES_PRIVES, lireCorps, repondre } from '../lib/bord/requete.mjs';
import { ecrireResume, lireResumeGarde } from '../lib/bord/resume-garde.mjs';
import { validerResume } from '../lib/bord/resume-recu.mjs';

const MINUTE_MS = 60_000;
const JOUR_MS = 24 * 60 * 60 * 1000;
/** L'avance tolérée d'un `genere` sur l'heure du serveur. */
const AVANCE_MAX_MS = 10 * MINUTE_MS;
/** Les clics rendus à la chaîne en une réponse (F25) ; le reste attend le passage suivant. */
const MAX_ACTIONS_RENDUES = 50;

const JSON_PRIVE = { ...ENTETES_PRIVES, 'Content-Type': 'application/json; charset=utf-8' };
const FERMER = { ...ENTETES_PRIVES, Connection: 'close' };

const enJson = (res, statut, objet, entetes = {}) =>
  repondre(res, statut, { ...JSON_PRIVE, ...entetes }, JSON.stringify(objet));

/**
 * Crée le gestionnaire de `POST /api/bord/resume`. Chaque appel a SON état
 * (la fenêtre de limitation) : les tests en prennent un neuf.
 */
export function creerEnvoi(options = {}) {
  const {
    racine = process.cwd(),
    env = process.env,
    horloge = Date.now,
    journal = console,
    delaiMs = 5000,
    maxCorps = 65_536,
    parMinute = 6,
  } = options;

  let fenetre = { debut: 0, n: 0 };

  /** `introuvable` : le 404 du site (sa page), pour qu'il ne se distingue pas d'une adresse inconnue. */
  return async function envoyer(req, res, introuvable = () => repondre(res, 404)) {
    try {
      const entetes = req.headers;
      // 1. La clé, avant tout : ni la méthode ni le corps ne sont regardés.
      if (!acces(entetes['x-reco-cle'], env).ouvert) {
        res.setHeader('Connection', 'close');
        return introuvable();
      }
      // 2. La méthode.
      if (req.method !== 'POST') return repondre(res, 405, { ...FERMER, Allow: 'POST' });

      // 3. La limite, sur les seules clés valides. `abs` : une horloge qui recule ne fige pas la fenêtre.
      const t = horloge();
      if (Math.abs(t - fenetre.debut) >= MINUTE_MS) fenetre = { debut: t, n: 0 };
      fenetre.n += 1;
      if (fenetre.n > parMinute) return repondre(res, 429, { ...FERMER, 'Retry-After': '60' });

      // 4. Le corps, borné en taille et en durée.
      if (Number(entetes['content-length']) > maxCorps) return repondre(res, 413, FERMER);
      const { corps, erreur } = await lireCorps(req, maxCorps, delaiMs);
      if (erreur === 'trop-gros') return repondre(res, 413, FERMER);
      if (erreur === 'delai') return repondre(res, 408, FERMER);
      if (erreur) return undefined; // client parti : personne à qui répondre

      // 5. Le JSON, puis la liste blanche.
      let brut;
      try {
        brut = JSON.parse(corps);
      } catch {
        return enJson(res, 400, { erreur: 'json illisible' });
      }
      const valide = validerResume(brut);
      if (!valide.ok) {
        const version = valide.raison.startsWith('resume.version');
        return enJson(res, 400, { erreur: version ? 'format refusé' : valide.raison });
      }
      const { resume } = valide;
      if (Date.parse(resume.genere) > t + AVANCE_MAX_MS) return enJson(res, 400, { erreur: 'resume.genere : dans le futur' });

      // 6. Le rejeu.
      const garde = lireResumeGarde(racine);
      let renvoi = false; // le même `genere` que le gardé : on acquitte, on ne réécrit pas
      if (garde.etat === 'inconnu') {
        journal.warn('[bord] résumé gardé illisible : remplacé par le nouveau, sans contrôle de rejeu');
      } else if (garde.etat === 'ok') {
        const gardeLe = Date.parse(garde.resume.genere);
        if (gardeLe > t + JOUR_MS) {
          journal.warn('[bord] résumé gardé daté de plus d’un jour dans le futur (horloge déréglée) : remplacé');
        } else if (Date.parse(resume.genere) === gardeLe) {
          renvoi = true;
        } else if (Date.parse(resume.genere) < gardeLe) {
          return enJson(res, 409, { erreur: 'résumé déjà reçu ou plus ancien' });
        }
      }

      // 7. Les clics d'abord (ce que la chaîne en dit), puis le résumé : si l'acquittement échoue, le
      // résumé n'est pas gardé, et le renvoi de la chaîne reprend l'acquittement au lieu de recevoir 409
      // (sinon la même action serait appliquée deux fois).
      acquitter(racine, resume.actions?.liste ?? [], new Date(t));
      if (!renvoi) ecrireResume(racine, resume);
      const clics = lire(racine);
      if (clics.etat !== 'ok') return enJson(res, 200, { ok: true, actions: null, total: null });
      // F23 : la coupe suit l'heure de la demande (une action redemandée garde sa place dans le fichier).
      const enAttente = clics.actions
        .filter((a) => a.etat === 'demandee')
        .sort((a, b) => Date.parse(a.heure) - Date.parse(b.heure));
      const rendues = enAttente.slice(0, MAX_ACTIONS_RENDUES);
      // La remise s'écrit AVANT la réponse : si elle échoue (500), la chaîne ne reçoit rien et renvoie.
      remettre(racine, rendues.map((a) => a.id), new Date(t));
      return enJson(res, 200, {
        ok: true,
        actions: rendues.map(({ id, type, cible }) => ({ id, type, cible })),
        total: enAttente.length,
      });
    } catch (err) {
      journal.error('[bord] envoi du résumé : erreur inattendue :', err.message);
      enJson(res, 500, { erreur: 'écriture impossible' });
      return undefined;
    }
  };
}
