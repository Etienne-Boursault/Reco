/**
 * Les routes de publication (`03` § 3 et § 4 ; plan PR-07
 * § 4.3.2, la table des sorties du § 18.3 ; annexe `publication-site.md`) :
 * `serveur.mjs` leur passe tout le préfixe `/api/_publication` (son rang 0) ;
 * `creerPublication` est appelée par `lancement.ts`, avec la configuration lue
 * (`configuration.ts`) et les vecteurs rejoués au démarrage.
 *
 * L'ordre (PR07-D76, D98) : le chemin exact d'une action de la table (404), la
 * méthode (`POST`, sinon 405), les vecteurs pour `lot` et `complet` seulement
 * (503), le guichet (étapes 1 à 5), le corps (6 et 7), `appliquer` ou la
 * lecture, une lecture d'une autre source refusée d'abord (400 `source`,
 * PR07-D131 : la règle de D68 par `autreSource`, revue 1 de 07-4) ; puis la réponse (`repondreJson`, PR07-D74 ; `repondreOctets` pour
 * l'export), puis les journaux. Les rangs 1 à 3 n'écrivent rien dans la base et ne se
 * comptent pas : un balayage du préfixe ne laisse aucune trace (PR07-D24).
 *
 * Choix qui peuvent surprendre (PR-07-3, 17/11) :
 * - PR07-D46 : `etat`, `journal` et `export` sont dans la table depuis 07-4
 *   (`etat.ts`, `lectures.ts`) ; `vignette`, livrée par PR-10 (24/11/2026, PR10-D2 à D5), y est aussi :
 *   après le guichet, elle va au dépôt (`depot.ts`), sans `lireCorps` ; les vecteurs ne l'arrêtent
 *   pas. PR10-D16 : sa ligne `[publication]` classe `deposee` en `ok`, `deja-deposee` en `deja`,
 *   sans numéro, avec les huit premiers caractères du SHA-256 ; `listes` (PR-LISTES, 31/12/2026)
 *   suit la même règle, vers `deposerListes` ;
 * - PR07-D99 (PR-07-4, 18/11) : le 200 d'une lecture est le corps de la
 *   lecture, sans `resultat` ; sa ligne d'`envois` et sa ligne `[publication]`
 *   disent l'issue `ok`, au motif `lu` ; un écart des vecteurs n'arrête pas
 *   les lectures (PR07-D28, D98 : venus lit `etat` pour comprendre la panne) ;
 * - PR07-D77 : `Retry-After` vaut 30 s sur `base` (`ATTENTE_ESSAI`), 60 s sur
 *   `rythme` (la fenêtre) ; aucun autre code n'en porte ;
 * - PR07-D85 : `traiter` ne rejette jamais. Une exception de la route est un
 *   500 `interne`, sa pile au journal, jamais la requête ni le contexte (qui
 *   porte les clés) ; si la réponse elle-même ne s'écrit pas, la connexion est
 *   détruite. La promesse est tenue après la ligne d'`envois`. Revue 1 de
 *   07-3a (f6) : après la réponse, la ligne `[publication]` et celle
 *   d'`envois` sont chacune gardées ; une erreur s'y journalise (l'action,
 *   l'envoi s'il a sa forme) ; un journal qui lève lui-même passe la main à la
 *   console de Node (`signaler`), sans l'erreur ;
 * - PR07-D69 : un client parti pendant le corps reçoit 400 `longueur` (que
 *   personne ne lit) ; le journal dit « corps coupé » et le code de l'erreur
 *   du flux (`Refus.cause`) ;
 * - PR07-D95 (revue 1, f3) : le chemin se lit par `cheminDe`, comme au rang 0,
 *   sous `PREFIXE_PUBLICATION` importé ; aucune action ne prend de chaîne de
 *   requête : `lot?x=1` reçoit 404 `inconnue` (plan § 4.3.2), `journal?depuis=1`
 *   aussi, `depuis` ne venant que de l'enveloppe scellée (PR07-D97, PR-07-4) ;
 * - PR07-D86 : les écarts des vecteurs vont au journal tels que
 *   `rejouerVecteurs` les écrit (des textes du dépôt), vingt au plus, une fois ;
 * - PR07-D84 : la route ne passe pas d'heure de réception à `appliquer`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ACTIONS as TOUTES } from '../../lib/catalog/enveloppe.ts';
import type { Enveloppe, EnveloppeEnvoi } from '../../lib/catalog/enveloppe.ts';
import { ATTENTE_ESSAI, cheminDe, PREFIXE_PUBLICATION, repondreJson, repondreOctets } from '../catalogue/routes.mjs';
import type { Journal } from '../catalogue/service.ts';
import { codeSur } from '../bdd/connexion.ts';
import { appliquer, autreSource } from './appliquer.ts';
import type { ContexteApplication, Resultat } from './appliquer.ts';
import { lireCorps } from './corps.ts';
import { deposerListes, deposerVignette } from './depot.ts';
import type { ResultatDepot } from './depot.ts';
import { lireEtat } from './etat.ts';
import type { ContexteEtat } from './etat.ts';
import { controlerRequete } from './guichet.ts';
import type { ContexteGuichet } from './guichet.ts';
import { envoiIdSur } from './journalEnvois.ts';
import type { JournalEnvois } from './journalEnvois.ts';
import { lireExport, lireJournal } from './lectures.ts';
import type { ExportLu } from './lectures.ts';
import type { ServiceListes } from './listes.ts';
import { Refus } from './refus.ts';
import type { CodeRefus } from './refus.ts';

export type ContextePublication = ContexteGuichet & ContexteApplication & ContexteEtat & {
  /** Les écarts des vecteurs, rejoués au démarrage (`rejouerVecteurs`) ; vide si tout va bien. */
  vecteurs: readonly string[];
  envois: JournalEnvois;
  /** Ce que le site sert des listes, mis à jour par leur dépôt (PR-LISTES L-6). */
  listes?: ServiceListes;
};
export interface Publication {
  traiter(req: IncomingMessage, res: ServerResponse): Promise<void>;
  arreter(): void;
}

const PREFIXE = `${PREFIXE_PUBLICATION}/`;
const ACTIONS: ReadonlySet<string> = new Set(TOUTES);
/** Les actions qu'un écart des vecteurs arrête (PR07-D98). */
const ENVOIS: ReadonlySet<string> = new Set(['lot', 'complet']);
const ATTENTE_RYTHME = 60;
const ECARTS_AU_JOURNAL = 20;
const RETRY_AFTER: Partial<Record<CodeRefus, number>> = { base: ATTENTE_ESSAI, rythme: ATTENTE_RYTHME };

const anonyme = (code: CodeRefus): Refus => new Refus(code, {}, { scelle: false, fermer: true });

/** Une lecture servie : un corps JSON (`etat`, `journal`), ou l'export (PR07-D99). */
type Lu = { lu: 'json'; corps: object } | { lu: 'export'; x: ExportLu };
/** Ce que rend une route : le résultat d'un envoi ou d'un dépôt, une lecture, ou le refus. */
type Issue = Resultat | ResultatDepot | Refus | Lu;
const SHA_COURT = /^[0-9a-f]{8}/;

/** Ce que la route sait d'une requête quand elle répond : l'enveloppe scellée, et si le corps a été lu. */
interface Suivi { action?: string; enveloppe?: Enveloppe; corpsLu: boolean }

/**
 * Une erreur au journal, sans jamais lever (PR07-D85) : un journal qui lève passe la main à la console, le message seul.
 * Les purges s'en servent aussi (`purges.ts`, PR-07-4, F2).
 */
export function signaler(journal: Journal, message: string, e: unknown): void {
  try {
    journal.erreur(message, e);
  } catch (j) {
    console.error(`${message} ; le journal du serveur lève aussi (${codeSur(j) ?? 'sans code'})`);
  }
}

export function creerPublication(ctx: ContextePublication): Publication {
  if (ctx.vecteurs.length > 0) {
    ctx.journal.info(`[publication] ${ctx.vecteurs.length} écart(s) des vecteurs : lot et complet répondent 503 vecteurs`);
    for (const e of ctx.vecteurs.slice(0, ECARTS_AU_JOURNAL)) ctx.journal.info(`[publication] écart des vecteurs : ${e}`);
  }

  /** Les rangs 1 à 10 de la table : le résultat, ou le refus. */
  async function issueDe(req: IncomingMessage, suivi: Suivi): Promise<Issue> {
    const url = String(req.url);
    const chemin = cheminDe(url);
    const action = chemin.startsWith(PREFIXE) ? chemin.slice(PREFIXE.length) : '';
    // PR07-D95, D97 : aucune action ne prend de chaîne de requête.
    if (!ACTIONS.has(action) || chemin !== url) return anonyme('inconnue');
    suivi.action = action;
    if (req.method !== 'POST') return anonyme('methode');
    if (ctx.vecteurs.length > 0 && ENVOIS.has(action)) return anonyme('vecteurs');
    const recu = await controlerRequete(req, action, ctx);
    if (recu instanceof Refus) {
      suivi.enveloppe = recu.enveloppe;
      if (!recu.scelle) ctx.envois.compter(recu.code);
      return recu;
    }
    suivi.enveloppe = recu.enveloppe;
    suivi.corpsLu = true;
    // R1.7 (tour 1) : un dépôt d'une autre source se refuse comme une lecture ou un envoi (PR07-D68), avant d'écrire.
    if (recu.enveloppe.action === 'vignette') return autreSource(recu.enveloppe.source, ctx) ?? deposerVignette(recu, ctx);
    if (recu.enveloppe.action === 'listes') return autreSource(recu.enveloppe.source, ctx) ?? deposerListes(recu, ctx);
    const lu = lireCorps(recu, ctx);
    if (lu instanceof Refus) return lu;
    const env = recu.enveloppe;
    // PR07-D131 (revue 1 de 07-4, R-1) : une lecture d'une autre source, 400 `source` (la règle de D68) ; un envoi l'est à l'étape 0 d'`appliquer`.
    const autre = ENVOIS.has(env.action) ? undefined : autreSource(env.source, ctx);
    if (autre !== undefined) return autre;
    if (env.action === 'etat') return { lu: 'json', corps: await lireEtat(ctx) };
    if (env.action === 'journal') {
      const j = await lireJournal(ctx, env.depuis);
      return j instanceof Refus ? j : { lu: 'json', corps: j };
    }
    if (env.action === 'export') {
      const x = lireExport(ctx);
      return x instanceof Refus ? x : { lu: 'export', x };
    }
    if (lu.corps === undefined || lu.octets === undefined) throw new Error('lireCorps : un envoi sans corps');
    // L'action est `lot` ou `complet` (la table) : l'enveloppe est celle d'un envoi.
    return appliquer({ enveloppe: recu.enveloppe as EnveloppeEnvoi, corps: lu.corps, octets: lu.octets }, ctx);
  }

  function repondre(res: ServerResponse, r: Issue): void {
    if (!(r instanceof Refus)) {
      if (!('lu' in r)) return repondreJson(res, 200, r);
      if (r.lu === 'json') return repondreJson(res, 200, r.corps);
      return repondreOctets(res, 200, r.x.octets, { 'Content-Type': 'application/gzip', 'X-Reco-Numero': String(r.x.numero), 'X-Reco-Empreinte': r.x.empreinte });
    }
    const attente = RETRY_AFTER[r.code];
    const entetes = r.code === 'methode' ? { Allow: 'POST' } : attente === undefined ? {} : { 'Retry-After': String(attente) };
    repondreJson(res, r.statut, { erreur: r.code, message: r.message, ...r.champs }, { fermer: r.fermer, entetes });
  }

  return {
    async traiter(req, res) {
      const suivi: Suivi = { corpsLu: false };
      let r: Issue;
      try {
        r = await issueDe(req, suivi);
      } catch (e) {
        // Rien ne lève avant que l'action soit connue : le chemin seul se lit sans erreur.
        signaler(ctx.journal, `[publication] ${suivi.action} : erreur inattendue de la route : 500`, e);
        r = new Refus('interne', {}, { scelle: suivi.enveloppe !== undefined, fermer: !suivi.corpsLu });
      }
      try {
        repondre(res, r);
      } catch (e) {
        signaler(ctx.journal, '[publication] la réponse ne s’écrit pas, la connexion est détruite', e);
        res.destroy();
      }
      const env = suivi.enveloppe;
      if (env === undefined) return;
      // La réponse est partie : chaque journal est gardé à part, et une erreur ne fait que s'écrire (D85).
      const envoi = envoiIdSur(env.envoiId) ?? '(hors forme)';
      const issue = r instanceof Refus ? 'refus' : 'lu' in r || r.resultat === 'applique' || r.resultat === 'deposee' ? 'ok' : 'deja';
      const motif = r instanceof Refus ? r.code : 'lu' in r ? 'lu' : r.resultat;
      try {
        const coupe = r instanceof Refus && r.cause !== undefined ? ` (corps coupé, ${r.cause})` : '';
        const numero = !(r instanceof Refus) && 'numero' in r ? `, n° ${r.numero}` : '';
        // PR10-D16 : un SHA-256 non encore contrôlé (refus d'avant l'étape 3) ne passe au journal que par ses 8 premiers caractères, s'ils sont hexadécimaux (`SHA_COURT`).
        const court = env.action === 'vignette' || env.action === 'listes' ? SHA_COURT.exec(env.corps.sha256)?.[0] : undefined;
        const depot = court === undefined ? '' : `, ${env.action} ${court}`;
        ctx.journal.info(`[publication] ${env.action} ${issue} ${motif}${coupe}, clé ${env.cleId}, envoi ${envoi}${numero}${depot}`);
      } catch (e) {
        signaler(ctx.journal, `[publication] ${env.action} : la ligne du journal de l’envoi ${envoi} ne s’écrit pas`, e);
      }
      try {
        await ctx.envois.noter({ action: env.action, issue, motif, cleId: env.cleId, envoiId: env.envoiId, octets: req.headers['content-length'] });
      } catch (e) {
        signaler(ctx.journal, `[publication] ${env.action} : la ligne d’envois de l’envoi ${envoi} ne s’écrit pas`, e);
      }
    },
    arreter() {
      ctx.envois.arreter();
    },
  };
}
