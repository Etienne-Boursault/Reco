/**
 * Ce que les adresses reçues par Node (`POST /api/vue`, l'envoi du résumé du
 * tableau de bord, ses clics) partagent : lire un corps sans se laisser
 * noyer, et reconnaître une requête qui vient du site lui-même.
 *
 * Sortis de `audience/signal.mjs` le 2026-12-02 (tableau de bord sur le site,
 * décision du 2026-12-01) pour que les trois adresses lisent un corps et
 * contrôlent l'origine de la même façon, sans copie. Aucun changement de
 * comportement pour `/api/vue`.
 *
 * ORIGINE
 * -------
 * On compare le NOM D'HÔTE de `Origin` à celui de `Host`, sans le protocole et
 * sans `SITE_URL`. Derrière le mandataire la requête arrive en http et
 * `SITE_URL` est absente : l'origine attendue de `/api/click`, tirée de cette
 * variable, y répondait 403 à tout le monde. `Sec-Fetch-Site` doit valoir
 * `same-origin` quand il est présent. Un `Origin` absent est refusé : un
 * formulaire ou un `fetch` du navigateur l'envoie toujours en POST.
 */

/** Le nom d'hôte de `Origin` est-il celui de `Host` ? Voir « origine » plus haut. */
export function memeHote(entetes) {
  const site = entetes['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return false;
  const { origin, host } = entetes;
  if (typeof origin !== 'string' || typeof host !== 'string') return false;
  try {
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}

/**
 * Lit le corps en flux, coupé à `max` octets. Rend `{ corps }` ou `{ erreur }`
 * (`trop-gros`, `coupe`, `delai`). Au-delà de `max`, on cesse d'écouter : le
 * reste n'est jamais lu en entier.
 */
export function lireCorps(req, max, delaiMs) {
  return new Promise((fin) => {
    const morceaux = [];
    let taille = 0;
    let fini = false;
    const terminer = (resultat) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      req.off('data', surDonnee);
      fin(resultat);
    };
    const surDonnee = (morceau) => {
      taille += morceau.length;
      if (taille > max) return terminer({ erreur: 'trop-gros' });
      morceaux.push(morceau);
    };
    const minuteur = setTimeout(() => terminer({ erreur: 'delai' }), delaiMs);
    req.on('data', surDonnee);
    req.once('end', () => terminer({ corps: Buffer.concat(morceaux).toString('utf8') }));
    // Gardé après la fin : sans écouteur, un `error` tardif ferait tomber le serveur.
    req.on('error', () => terminer({ erreur: 'coupe' }));
    req.once('aborted', () => terminer({ erreur: 'coupe' }));
  });
}

/** Répond avec un statut, des en-têtes et un corps éventuel (sorti de `signal.mjs`, 2026-12-02). */
export function repondre(res, statut, entetes = {}, corps) {
  res.writeHead(statut, entetes);
  if (corps === undefined) res.end();
  else res.end(corps);
}

/**
 * Cette erreur vient-elle du disque (503, on peut renvoyer) plutôt que d'un
 * défaut du code (500) ? Une erreur levée par `node:fs` porte `code` et
 * `syscall` en chaînes ; le code exact varie entre Windows et Linux, d'où ce
 * seul critère (décision du 2026-12-07, partagée par l'envoi du résumé et le clic).
 */
export const estPanneDuDisque = (err) => typeof err?.code === 'string' && typeof err?.syscall === 'string';

/**
 * Les en-têtes des réponses du tableau de bord reçues par Node : rien ne se
 * garde en cache. `Referrer-Policy: same-origin` y est posé pour une raison
 * précise : sous `no-referrer`, le navigateur envoie `Origin: null` pour un
 * POST de formulaire, et `memeHote` refuserait chaque clic. `same-origin`
 * n'envoie un référent qu'au site lui-même, jamais à un autre. Les pages
 * `/bord` (qui portent la clé dans leur adresse) doivent être servies avec
 * la même valeur.
 */
export const ENTETES_PRIVES = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin' };
