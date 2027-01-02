/**
 * Les listes d'écoute, de la machine au site (plan PR-LISTES L-9 et § 4, 31/12/2026) : une étape de `verifier`, qui les
 * dépose quand le site n'a pas celles des fichiers de la machine. Une base restaurée ou vidée se remplit ainsi seule.
 *
 * Tout se juge ici avant l'envoi (F17) : la forme des fichiers (`listesAEnvoyer`), puis la taille sous le plafond.
 * Un dépôt refusé ou sans réponse ne change ni l'issue de la vérification, ni l'état de la publication, ni les causes
 * qu'elle compte : le client du site est donc celui de la commande, sans le relevé des causes de `verifier`.
 *
 * Deux alertes, portées par la condition `listes` (dite à son apparition, « terminé » quand elle part) : des fichiers
 * inexploitables, ou un site qui répond « réessayer » `SEUIL` fois de suite. Un dépôt en défaut alerte déjà dans
 * `client.ts` (PR07v-D67) : rien de plus ici.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { LISTES_MAX } from '../lib/catalog/plafonds.ts';
import { listesAEnvoyer } from '../lib/listes/donnees.ts';
import type { Condition } from './alertes.ts';
import type { Client } from './client.ts';
import type { PortCompteurs } from './ports.ts';
import { RACINE } from './recuperer.ts';

/** Le compteur des « réessayer » de ce dépôt ; `verifier` ne le remet pas avec les causes qu'elle n'a pas vues. */
export const COMPTEUR_LISTES = 'listes';
const SEUIL = 6;

export interface ContexteListes {
  client: Client;
  ports: { compteurs: PortCompteurs };
  ecrire: (ligne: string) => void;
  /** La racine du dépôt, où sont les fichiers des listes ; celle du publieur sans elle. */
  racine?: string;
}

const dire = (texte: string): Condition => ({ cause: 'listes', texte: `les listes d’écoute ne partent pas au site ${texte}` });
const inexploitables = (refus: string): Condition => dire(`(${refus}) : le site garde les siennes ; corriger, la vérification suivante les envoie`);

/**
 * `annonce` : le champ `listes` d'`etat` ; `dite` : la condition déjà dite. Rend la condition à garder, `undefined`
 * quand tout va bien. Sans dépôt jugé (champ absent, « réessayer » sous le seuil, défaut), `dite` reste telle quelle.
 */
export async function envoyerListes(ctx: ContexteListes, annonce: string | null | undefined, dite: Condition | undefined): Promise<Condition | undefined> {
  const lu = listesAEnvoyer(ctx.client.source, ctx.racine ?? RACINE);
  if (lu === null) return undefined;
  if (annonce === undefined) {
    ctx.ecrire('[publieur] vérification : etat ne dit pas quelles listes d’écoute le site a (site plus ancien) : rien n’est envoyé');
    return dite;
  }
  const { compteurs } = ctx.ports;
  const juge = (condition: Condition | undefined): Condition | undefined => {
    compteurs.remettre(COMPTEUR_LISTES);
    return condition;
  };
  if ('refus' in lu) return juge(inexploitables(lu.refus));
  // Les mêmes fichiers donnent les mêmes octets : l'ordre des clés est celui du schéma, l'ordre des listes celui de la lecture.
  const octets = Buffer.from(JSON.stringify(lu.listes));
  if (octets.length > LISTES_MAX) return juge(inexploitables(`${octets.length} octets à envoyer, ${LISTES_MAX} au plus`));
  const sha = createHash('sha256').update(octets).digest('hex');
  if (sha === annonce) return juge(undefined);
  const issue = await ctx.client.deposerListes(octets);
  if (issue.conduite === 'confirmer') {
    ctx.ecrire(`[publieur] vérification : listes d’écoute au site (${issue.valeur.resultat}, ${octets.length} octets, sha256 ${sha.slice(0, 8)})`);
    return juge(undefined);
  }
  if (issue.conduite !== 'reessayer') return juge(dite);
  const n = compteurs.monter(COMPTEUR_LISTES);
  ctx.ecrire(`[publieur] vérification : dépôt des listes d’écoute à réessayer (${issue.code}), ${n} fois de suite`);
  return n < SEUIL ? dite : dire(`: il répond « réessayer » à leur dépôt depuis ${SEUIL} vérifications de suite au moins ; le site garde les siennes, et chaque vérification les redépose`);
}
