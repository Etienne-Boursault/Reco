/**
 * finDeVisite.ts : le signal de FIN de visite (BORD B, AUD-1 A, 2026-12-01).
 *
 * POURQUOI
 * --------
 * L'éditeur veut savoir si une page est lue ou seulement ouverte. Au premier
 * passage de la page en arrière-plan (`visibilitychange` vers « hidden », ou
 * `pagehide`), le navigateur envoie UN signal distinct à `POST /api/vue`
 * (reçu par `src/lib/audience/signal.mjs`) :
 * `{ nature: 'fin', chemin, tranche, interagi }`.
 *
 * CE QUI PART, ET RIEN D'AUTRE
 * ----------------------------
 * - `tranche` : le temps de page VISIBLE depuis le signal « page vue », rangé
 *   en quatre tranches (`moins-10s`, `10s-1min`, `1-5min`, `plus-5min`). Jamais
 *   la durée exacte : elle ne quitte pas le navigateur.
 * - `interagi` : oui/non, vrai au premier geste : molette, clic ou toucher,
 *   touche du clavier (écouteurs passifs : ils ne retardent rien). Le
 *   défilement seul (`scroll`) ne compte pas : le navigateur en fait sans geste.
 *   Aucune coordonnée.
 *
 * Un seul envoi par document, au PREMIER passage en arrière-plan : revenir sur
 * l'onglet ne relance rien (il faudrait un identifiant pour recoudre deux
 * passages, et la mesure n'en a pas). Écarté : un envoi à chaque passage.
 *
 * LES MÊMES GARDES QUE LA PAGE VUE (`signalVue.ts`)
 * -------------------------------------------------
 * Pas de `navigator.webdriver` ; page mesurable (`pageMesurable` : ni `/meta`,
 * ni `noindex`) ; hors prérendu (le temps ne compte qu'après
 * `prerenderingchange`) ; page affichée (une page jamais affichée n'a envoyé
 * aucune « page vue » : elle n'envoie pas de fin). Refus de la personne, Global
 * Privacy Control et Do Not Track se lisent à l'ENVOI, par `mesure.etat()` (en
 * lecture seule : seule la « page vue » crée l'état de la mesure) ; stockage
 * indisponible : la fin part, comme la « page vue ». Toute erreur est avalée.
 *
 * raccourci : le temps est celui du premier passage visible → arrière-plan,
 * pas la somme de plusieurs passages ; à revoir si un identifiant de visite
 * existe un jour.
 */
import { pageMesurable } from './signalVue';

export type Tranche = 'moins-10s' | '10s-1min' | '1-5min' | 'plus-5min';

interface Cible {
  addEventListener(type: string, ecouteur: () => void, options?: AddEventListenerOptions): void;
}

export interface Dependances {
  navigator: {
    sendBeacon?: (url: string, donnees?: BodyInit | null) => boolean;
    webdriver?: boolean;
  };
  document: Cible & {
    visibilityState: string;
    /** Pas encore dans lib.dom (Speculation Rules). */
    prerendering?: boolean;
    querySelector(selecteur: string): { getAttribute(nom: string): string | null } | null;
    removeEventListener(type: string, ecouteur: () => void): void;
  };
  window: Cible;
  location: { pathname: string };
  fetch: (url: string, init: RequestInit) => Promise<unknown>;
  /** Ce que le script lit de `mesureNavigateur.ts`, en lecture seule. */
  mesure: { etat(): string };
  /** L'horloge, en millisecondes (injectée : les tests la règlent). */
  maintenant: () => number;
}

const URL_SIGNAL = '/api/vue';

/** Le temps de page visible, rangé en tranche. */
export function tranche(ms: number): Tranche {
  if (ms < 10_000) return 'moins-10s';
  if (ms < 60_000) return '10s-1min';
  if (ms < 300_000) return '1-5min';
  return 'plus-5min';
}

/** Rend `false` si le signal est écarté d'emblée, `true` s'il est armé. */
export function cablerFinDeVisite(deps: Dependances): boolean {
  const { navigator, document, window, location, fetch, mesure, maintenant } = deps;
  if (navigator.webdriver === true || !pageMesurable(location, document)) return false;

  let debut: number | null = null; // le premier affichage de la page
  let interagi = false;
  let envoye = false;

  const ecouteur = () => {
    interagi = true;
  };
  // Pas `scroll` : il capte des défilements sans geste (position rendue après un
  // rechargement ou un retour, `#ancre`, `scrollIntoView` du lien d'évitement).
  for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
    window.addEventListener(type, ecouteur, { passive: true, once: true, capture: true });
  }

  const envoyer = () => {
    if (envoye || debut === null) return;
    envoye = true;
    try {
      const etat = mesure.etat();
      if (etat === 'refusee' || etat === 'navigateur') return; // refus, GPC ou DNT
      const corps = JSON.stringify({
        nature: 'fin',
        chemin: location.pathname,
        tranche: tranche(maintenant() - debut),
        interagi,
      });
      if (navigator.sendBeacon?.(URL_SIGNAL, corps)) return;
      // `fetch` appelé détaché : `window.fetch` refuse un `this` étranger.
      fetch(URL_SIGNAL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: corps,
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* silencieux : la mesure ne doit jamais gêner la page */
    }
  };

  const siVisible = () => {
    if (document.visibilityState === 'visible') {
      debut = maintenant();
      return;
    }
    const attendre = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', attendre);
      debut = maintenant();
    };
    document.addEventListener('visibilitychange', attendre);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') envoyer();
  });
  window.addEventListener('pagehide', envoyer);

  if (document.prerendering) {
    document.addEventListener('prerenderingchange', siVisible, { once: true });
  } else {
    siVisible();
  }
  return true;
}
