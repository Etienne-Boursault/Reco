/**
 * Le signal « page vue » : `POST /api/vue`, reçu côté Node.
 *
 * POURQUOI (AU-1 A, 2026-11-27)
 * -----------------------------
 * Une visite mesurée côté serveur ne dit pas si un navigateur a réellement
 * affiché la page : un robot qui sait demander du HTML passe pour un
 * visiteur. Le navigateur envoie donc un petit signal une fois la page
 * affichée ; ce module le reçoit et l'écrit comme une ligne
 * `nature: 'signal'` dans le MÊME fichier JSONL du jour que les visites. La
 * purge de `retention.mjs` s'applique donc sans rien changer. Un visiteur-jour
 * qui a envoyé un signal pourra être dit « confirmé ».
 *
 * REÇU PAR NODE, PAS PAR ASTRO
 * ----------------------------
 * Il faut la même empreinte du jour que les visites (`adresseCliente`,
 * `empreinteDuJour`), donc le même chemin de code. Un signal n'est pas une
 * page vue : `/api/` n'est jamais mesuré comme visite (`estUnePage`).
 *
 * CE QUI EST ASSUMÉ
 * -----------------
 * - Un signal sous `Sec-GPC: 1` ou `DNT: 1` est ACCEPTÉ : le serveur ne sait
 *   pas dire s'il vient d'un navigateur qui a refusé. C'est le navigateur qui
 *   cesse d'en envoyer sous refus (`mesureNavigateur.ts`).
 * - Le corps est `{ chemin }` seul (ancien script) ou `{ chemin, revenant,
 *   aVuEpisode, aVuFiche }` avec trois booléens stricts (AU-2 B, R-1,
 *   27/11/2026) : la mesure gardée dans le navigateur ne le quitte jamais,
 *   seuls ces trois oui/non l'accompagnent, sans identifiant. Voir
 *   `lireSignal` pour ce qui est refusé (400) ou ignoré.
 * - Le même point d'entrée reçoit le signal de FIN de visite (BORD B, AUD-1 A,
 *   2026-12-01) : `{ nature: 'fin', chemin, tranche, interagi }`, tranche
 *   parmi quatre valeurs, `interagi` booléen strict ; autre chose : 400. La
 *   ligne écrite porte `nature: 'fin'` et n'est jamais comptée comme visite.
 *   Elle a sa propre réserve de 30 par minute et son propre compteur du jour
 *   (même plafond `maxLignesJour`) : des fins en masse ne privent pas les
 *   « pages vues » de leur écriture.
 * - Sans sel (`RECO_AUDIENCE_SALT`), la ligne s'écrit avec `visiteur: null`,
 *   comme une visite : un sel absent ne fait pas taire la mesure.
 * - Origine : `memeHote` et la lecture du corps en flux (`lireCorps`) sont
 *   partagés avec les adresses du tableau de bord (`lib/bord/requete.mjs`),
 *   qui dit pourquoi on compare le nom d'hôte seul.
 * - raccourci : le plafond de lignes du jour et la table de limitation sont en
 *   mémoire, ils repartent de zéro au redémarrage ; à revoir si le serveur
 *   tourne en plusieurs processus.
 * - Le passage à minuit UTC change d'un coup le fichier du jour et l'empreinte
 *   (R-13) : les deux se calculent à partir de la même horloge.
 *
 * - Écart à la V1 (BV-1, 7/12/2026) : une écriture impossible (dossier non
 *   inscriptible, disque plein) répond 503, pas 204 : le 204 disait « reçu »
 *   quand rien n'était écrit. Le navigateur ne lit pas la réponse
 *   (`sendBeacon`), donc rien ne casse. Chaque échec rend un 503 ; le journal,
 *   lui, n'en dit qu'une ligne par jour UTC (celui du fichier), cause d'une exception comprise, même si des
 *   écritures réussies s'intercalent : un disque qui flanche ne remplit pas le journal (F4, revue, tour 2). Le
 *   plafond du jour reste à 204.
 *
 * Réponses : 204 (écrit, ou plafond du jour atteint), 400 (corps, chemin ou
 * oui/non invalide), 403 (origine), 405, 408 (corps trop lent), 413 (corps >
 * 1 Kio), 429 (30 signaux par minute), 503 (écriture impossible).
 */
import { cheminSeul, estUnePage, evenementDeFin, evenementDeSignal } from './derive.mjs';
import { lireCorps, memeHote, repondre } from '../bord/requete.mjs';
import { adresseCliente, sourceDuChemin } from './mesure.mjs';
import { enregistrer } from './storage.mjs';

const MINUTE_MS = 60_000;

/** Les pages d'administration du réseau de sites ne sont pas des visites. */
const estMeta = (chemin) => /^\/meta(\/|\?|$)/.test(chemin);

const CHAMPS_OUI_NON = ['revenant', 'aVuEpisode', 'aVuFiche'];

/** Les durées de visite acceptées (`utils/finDeVisite.ts`), jamais la durée exacte. */
export const TRANCHES = ['moins-10s', '10s-1min', '1-5min', 'plus-5min'];

/**
 * Le signal reçu : `{ chemin, …les trois oui/non }`, ou `null` s'il est refusé
 * (400). Les trois oui/non sont des booléens stricts, tous présents ou tous
 * absents : un ancien script en cache n'envoie que `chemin` et reste accepté
 * (trois `null`), mais un type faux ou un champ à moitié présent est celui
 * d'un client cassé ou forgé. Un champ inconnu est ignoré : la ligne est
 * construite champ par champ, il n'y entre jamais (AU-2 B, 27/11/2026).
 */
function lireSignal(corps) {
  let valeur;
  try {
    valeur = JSON.parse(corps);
  } catch {
    return null;
  }
  const chemin = valeur?.chemin;
  if (typeof chemin !== 'string' || chemin.length > 512) return null;
  if (!estUnePage(chemin, 'GET') || estMeta(chemin)) return null;
  if (valeur.nature === 'fin') {
    const { tranche, interagi } = valeur;
    // Forme stricte : une tranche inconnue ou un non-booléen est un client cassé ou forgé.
    if (!TRANCHES.includes(tranche) || typeof interagi !== 'boolean') return null;
    return { nature: 'fin', chemin, tranche, interagi };
  }
  const presents = CHAMPS_OUI_NON.filter((c) => c in valeur);
  if (presents.length === 0) return { chemin };
  if (presents.length < CHAMPS_OUI_NON.length) return null;
  if (!CHAMPS_OUI_NON.every((c) => typeof valeur[c] === 'boolean')) return null;
  const { revenant, aVuEpisode, aVuFiche } = valeur;
  return { chemin, revenant, aVuEpisode, aVuFiche };
}

/**
 * Crée le gestionnaire de `POST /api/vue`. Chaque appel a SON état (table de
 * limitation, compteur du jour) : les tests en prennent un neuf.
 */
export function creerSignal(options = {}) {
  const {
    cwd = process.cwd(),
    sourcesConnues = null,
    ecrire = enregistrer,
    horloge = Date.now,
    journal = console,
    delaiMs = 5000,
    maxCorps = 1024,
    parMinute = 30,
    maxEmpreintes = 10_000,
    maxLignesJour = 20_000,
    exclut = null,
  } = options;

  const table = new Map(); // empreinte -> { debut, n } ; les plus anciennes tombent
  let jour = null;
  // Un compteur du jour par nature : les fins ne privent pas les pages vues de leur plafond.
  const compteurs = { signal: { lignes: 0, plafondDit: false }, fin: { lignes: 0, plafondDit: false } };
  let jourEchecDit = null; // le jour (UTC) de la dernière ligne d'échec d'écriture écrite au journal

  const limite = (cle, maintenant) => {
    const e = table.get(cle);
    if (e && maintenant - e.debut < MINUTE_MS) return ++e.n > parMinute;
    table.delete(cle);
    if (table.size >= maxEmpreintes) table.delete(table.keys().next().value);
    table.set(cle, { debut: maintenant, n: 1 });
    return false;
  };

  return async function signaler(req, res) {
    try {
      if (req.method !== 'POST') return repondre(res, 405, { Allow: 'POST' });
      const entetes = req.headers ?? {};
      if (!memeHote(entetes)) return repondre(res, 403);

      const maintenant = new Date(horloge());
      const ip = adresseCliente(req);
      // L'éditeur ne se compte pas (R-14, 27/11/2026) : 204 sans rien écrire.
      if (exclut?.(ip)) return repondre(res, 204);
      const sel = options.sel ?? process.env.RECO_AUDIENCE_SALT ?? null;

      if (Number(entetes['content-length']) > maxCorps) {
        return repondre(res, 413, { Connection: 'close' });
      }
      const { corps, erreur } = await lireCorps(req, maxCorps, delaiMs);
      if (erreur === 'trop-gros') return repondre(res, 413, { Connection: 'close' });
      if (erreur === 'delai') return repondre(res, 408, { Connection: 'close' });
      if (erreur) return undefined; // client parti : personne à qui répondre

      const recu = lireSignal(corps);
      if (recu === null) return repondre(res, 400);

      const ligne = recu.nature === 'fin'
        ? evenementDeFin({ ...recu, ip, sel, maintenant })
        : evenementDeSignal({ ...recu, ip, sel, maintenant });
      // La fin a sa propre réserve : elle ne prive pas la « page vue » suivante de son quota.
      const cleLimite = `${ligne.nature}|${ligne.visiteur ?? ip ?? 'inconnu'}`;
      if (limite(cleLimite, maintenant.getTime())) {
        return repondre(res, 429);
      }

      const aujourdhui = ligne.ts.slice(0, 10);
      if (aujourdhui !== jour) {
        jour = aujourdhui;
        for (const c of Object.values(compteurs)) {
          c.lignes = 0;
          c.plafondDit = false;
        }
      }
      const compteur = ligne.nature === 'fin' ? compteurs.fin : compteurs.signal;
      if (compteur.lignes >= maxLignesJour) {
        if (!compteur.plafondDit) {
          compteur.plafondDit = true;
          journal.warn?.(`[audience] plafond de ${maxLignesJour} ${ligne.nature === 'fin' ? 'fins de visite' : 'signaux'} atteint pour ${jour}`);
        }
        return repondre(res, 204);
      }

      let ecrit = false;
      let cause = null;
      try {
        ecrit = ecrire(ligne, sourceDuChemin(ligne.chemin, sourcesConnues), cwd, journal);
      } catch (err) {
        // `enregistrer` n'en lève pas ; une doublure ou une future version, si.
        cause = String(err?.message ?? err);
      }
      if (ecrit) {
        compteur.lignes += 1;
        return repondre(res, 204);
      }
      // Au plus une ligne par jour UTC pour tous les échecs d'écriture, cause comprise (F4, BV-1, revue, tour 2).
      if (jourEchecDit !== jour) {
        jourEchecDit = jour;
        journal.warn?.(`[audience] signal non écrit (${jour}) ; réponse 503`, ...(cause === null ? [] : [`: ${cause}`]));
      }
      return repondre(res, 503);
    } catch (err) {
      journal.error?.('[audience] signal : erreur inattendue :', err?.message ?? err);
      if (!res.headersSent) repondre(res, 500);
      return undefined;
    }
  };
}
