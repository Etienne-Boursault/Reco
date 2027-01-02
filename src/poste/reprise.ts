/**
 * La reprise d'un envoi resté en suspens sur le poste, et la commande `etat` (plan PR-07c § 4.8, table P ; § 4.2, E0 à
 * E9). `reprendre` d'`envoi.ts` reste la seule à renvoyer : on l'appelle, puis on lit ce qu'il reste, pour rendre une
 * sortie (`libre`, `confirme`, `abandonne`, `attendre`, `soldable` ou `casse`) que chaque commande dit à sa façon.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D15 (24/11/2026) : un envoi en suspens ne bloque jamais le poste. Si le site l'a dépassé (P9), son journal
 *   tranche (table S) : lu page par page depuis la base de l'envoi, sans décoder les contenus, il ne dit « absent » (S3,
 *   l'envoi est mort) qu'après une lecture complète ; une panne, une page vide qui annonce une suite ou des numéros qui
 *   ne suivent pas (`neSuitPas`, la règle de `lireJournal`) laissent l'envoi `soldable` (S4), sans rien écrire (F17) ;
 * - « solder » (D15) ne s'offre qu'au terminal et ne renvoie rien : il relit le registre (l'appelant tient le verrou),
 *   et une ligne déjà là pour l'envoi rend `casse` (P3a, C2-1) ;
 * - PR07c-D13 (24/11/2026) : `etat` ne prend le verrou que s'il y a un envoi en cours ; tenu, il le dit et continue sans
 *   reprise ;
 * - C2-1 : une ligne au registre pour l'envoi rend `casse`, jamais `soldable`, et se lit avant le marquage : solder
 *   écrirait une dernière ligne qui l'emporterait sur une confirmation ;
 * - C2-3 (§ 2.3) : le port d'alertes du poste n'écrit que dans son journal d'erreurs. Chaque sortie a son propre texte,
 *   sans redire celui de l'atelier (« une nouvelle approbation est demandée ») ;
 * - un texte venu d'une exception passe par `visible` : il ne commande jamais le terminal ;
 * - D1 : `etat` reprend par `contexteDuPoste`, sans quoi la reprise d'un retour échouerait sur l'export du départ.
 */
import { existsSync } from 'node:fs';
import { memePoint } from '../lib/catalog/accordCorps.ts';
import { MODELE } from '../lib/catalog/schemaEnvoi.ts';
import { ErreurDossier, lireJson } from '../publieur/dossier.ts';
import { abandonner, classer, confirmer, enCours, EnvoiImpossible, fichier, reprendre, SCHEMA_ENVOI } from '../publieur/envoi.ts';
import type { EnvoiEcrit, Fin } from '../publieur/envoi.ts';
import { neSuitPas } from '../publieur/journal.ts';
import { dernieresParEnvoi, estConfirmation, lirePublications } from '../publieur/registres.ts';
import type { LignePublication, Point } from '../publieur/registres.ts';
import type { Terminal } from '../publieur/secours.ts';
import { CleRefusee } from './cles.ts';
import { visible } from './correction.ts';
import { fichiersDuPoste, lirePoste, prendreVerrou, VerrouTenu } from './dossier.ts';
import { clientDuPoste, lireEtatDuSite, verifierDerniere } from './lecture.ts';
import type { OptionsPoste } from './lecture.ts';
import { contexteDuPoste, estMarque, texteDuModele } from './publication.ts';
import type { ContexteDuPoste } from './publication.ts';
import { exigerTerminal, lirePhrase } from './saisie.ts';
import type { Clavier } from './saisie.ts';

/** `soldable` porte l'envoi, que « solder » abandonnera. */
export type Reprise =
  | { sortie: 'libre' }
  | { sortie: 'confirme' | 'abandonne' | 'attendre' | 'casse'; texte: string }
  | { sortie: 'soldable'; texte: string; envoi: EnvoiEcrit };
export type Ecran = { entree: Clavier; ecrire: (texte: string) => void };

const casse = (texte: string): Reprise => ({ sortie: 'casse', texte });
const attendre = (texte: string): Reprise => ({ sortie: 'attendre', texte });
const messageDe = (x: unknown): string => visible(x instanceof Error ? x.message : String(x));
const deplace = (e: EnvoiEcrit): string => `Déplace envois/${e.envoiId}.* hors du dossier, puis relance`;
/** P3a : l'envoi a déjà sa ligne au registre ; solder écrirait une dernière ligne qui l'emporterait (C2-1). */
const dejaAuRegistre = (e: EnvoiEcrit, l: LignePublication): Reprise =>
  casse(`l’envoi n° ${e.apres.numero} est déjà au registre (${estConfirmation(l.resultat) ? 'confirmé' : 'abandonné'}), il reste un fichier à finir. ${deplace(e)}`);
/** P3b et S1b : l'arrivée est prouvée ; solder la nierait. */
const enLigneAbime = (e: EnvoiEcrit): Reprise => casse(`l’envoi n° ${e.apres.numero} est en ligne, mais sa copie sur ce poste est abîmée. ${deplace(e)} ; la publication reste en ligne`);

/** Le journal du site depuis la base de l'envoi : la ligne de son `envoiId`, `absent` après une lecture complète, sinon `muet`. */
async function chercherAuJournal(ctx: ContexteDuPoste, e: EnvoiEcrit): Promise<{ apres: Point } | 'absent' | 'muet'> {
  let dernier = e.base.numero;
  for (;;) {
    const i = await ctx.client.journal(dernier);
    if (i.conduite !== 'confirmer') return 'muet';
    const { publications, suite } = i.valeur;
    if (publications.length === 0 && suite) return 'muet';
    for (const p of publications) {
      if (neSuitPas(p, dernier)) return 'muet'; // la réponse se contredit
      if (p.envoiId === e.envoiId) return p;
      dernier = p.numero;
    }
    if (!suite) return 'absent';
  }
}

/** La table S (§ 4.8) : le site a dépassé l'envoi ; son journal dit s'il l'a appliqué avant. Rien n'est écrit avant. */
async function tableS(ctx: ContexteDuPoste, e: EnvoiEcrit): Promise<Reprise> {
  const n = e.apres.numero;
  const p = await chercherAuJournal(ctx, e);
  if (p === 'muet') return { sortie: 'soldable', texte: `le site a publié après l’envoi n° ${n}, et son journal ne dit pas s’il est arrivé`, envoi: e };
  // S2, S3 : le texte d'`abandonner` est celui de l'atelier (C2-3) ; son alerte part au journal d'erreurs.
  if (p === 'absent') {
    abandonner(ctx, e, { conduite: 'abandonner', code: 'envoi-depasse' }, 0);
    return { sortie: 'abandonne', texte: `l’envoi n° ${n} n’est jamais arrivé : le site a publié autre chose` };
  }
  if (!memePoint(p.apres, e.apres)) {
    abandonner(ctx, e, { conduite: 'abandonner', code: 'arrivee-autre' }, 0);
    return { sortie: 'abandonne', texte: `l’envoi n° ${n} est au journal du site, mais avec une autre arrivée : il est classé non confirmé, et l’alerte est au journal d’erreurs` };
  }
  try {
    confirmer(ctx, e, { resultat: 'applique', dureeMs: 0, copieEchec: false, instantaneRefuse: false });
  } catch {
    return enLigneAbime(e); // S1b : une EnvoiImpossible passerait sinon par P3, qui l'offrirait à solder
  }
  return { sortie: 'confirme', texte: `la publication n° ${n}, restée en suspens, est confirmée` };
}

/** P1, P2, P6 à P9 : `reprendre` a rendu ; on lit le registre, `envois/`, puis `etat`. */
async function ceQuIlReste(ctx: ContexteDuPoste, e: EnvoiEcrit, fin: Fin): Promise<Reprise> {
  const n = e.apres.numero;
  if (fin.confirme) return { sortie: 'confirme', texte: `la publication n° ${n}, restée en suspens, est confirmée` };
  if (!enCours(ctx.dossier).includes(e.envoiId)) {
    // Sans ligne au registre, l'envoi est sorti par l'expiration de son approbation (EV1x), jamais envoyé.
    const code = dernieresParEnvoi(lirePublications(ctx.dossier)).get(e.envoiId)?.resultat ?? 'approbation expirée';
    return { sortie: 'abandonne', texte: `l’envoi n° ${n} n’est pas en ligne (${code})` };
  }
  const lu = await ctx.client.etat();
  if (lu.conduite !== 'confirmer') return attendre(`le site ne répond pas : on ne sait pas si l’envoi n° ${n} est arrivé. Relance`);
  if (lu.valeur.modele !== MODELE) return attendre(texteDuModele(lu.valeur.modele));
  const ou = classer(lu, e.apres);
  if (ou === 'au-dela' || ou === 'ailleurs') return tableS(ctx, e);
  return attendre(`l’envoi n° ${n} n’est pas encore confirmé : relance la même commande`);
}

/** P3a, P3b, P3, P4 : une exception sur le corps ou l'export de l'envoi. */
async function apresException(ctx: ContexteDuPoste, e: EnvoiEcrit, x: EnvoiImpossible): Promise<Reprise> {
  const ligne = dernieresParEnvoi(lirePublications(ctx.dossier)).get(e.envoiId);
  if (ligne !== undefined) return dejaAuRegistre(e, ligne);
  // Le remède d'`envoi.ts` nomme une commande de l'atelier : il n'est pas repris (F8).
  if (!estMarque(ctx.dossier, e.approbationId)) return casse(`fichier d’envoi abîmé : rien n’est parti. ${deplace(e)} : l’outil refera une approbation`);
  if (classer(await ctx.client.etat(), e.apres) === 'arrivee') return enLigneAbime(e);
  return { sortie: 'soldable', texte: visible(x.message), envoi: e };
}

/** La table P (§ 4.8) : la reprise de l'envoi en cours, s'il y en a un, et sa sortie. Toute autre exception : P10. */
export async function reprendreSurLePoste(ctx: ContexteDuPoste): Promise<Reprise> {
  const ids = enCours(ctx.dossier);
  if (ids.length === 0) return { sortie: 'libre' };
  let e: EnvoiEcrit | undefined;
  if (ids.length === 1) {
    const f = fichier(ctx, 'envois', ids[0]);
    try {
      e = lireJson(f, SCHEMA_ENVOI);
    } catch {
      // `lireJson` ne lève qu'une ErreurDossier : absent, illisible ou hors de son schéma.
      return casse(`fichier abîmé : ${visible(f)}. Déplace-le hors de envois/, puis relance`);
    }
  }
  try {
    // Deux envois à la fois : `reprendre` lève avant tout effet (D9), d'où P10.
    const repris = await reprendre(ctx);
    // L'envoi a pu quitter envois/ entre les deux lectures (déplacé comme on le propose) : rien n'est en cours.
    if (repris === undefined) return { sortie: 'libre' };
    return await ceQuIlReste(ctx, e as EnvoiEcrit, repris.fin);
  } catch (x) {
    try {
      return x instanceof EnvoiImpossible && e !== undefined ? await apresException(ctx, e, x) : casse(messageDe(x));
    } catch (y) {
      return casse(messageDe(y)); // P10 : registre illisible pendant la lecture de P3
    }
  }
}

export const QUESTION_SOLDER = 'Cet envoi ne repartira plus, mais on ne sait pas s’il est arrivé. Tape « solder » pour le classer non confirmé et continuer : ';

/**
 * « solder » (§ 4.8, D15), pour `corriger` et `revenir`, qui tiennent le verrou : la question, puis l'abandon
 * `solde-sans-preuve`. Rend `abandonne` (la commande continue), `casse` (P3a ou une panne), ou `p` inchangé (autre mot,
 * délai, pas de terminal : sortie 1, rien d'écrit). N'envoie jamais rien.
 */
export async function solder(ctx: ContexteDuPoste, p: Extract<Reprise, { sortie: 'soldable' }>, t: Pick<Terminal, 'estTerminal' | 'demander'>): Promise<Reprise> {
  if (!t.estTerminal || (await t.demander(QUESTION_SOLDER))?.trim() !== 'solder') return p;
  const e = p.envoi;
  try {
    const ligne = dernieresParEnvoi(lirePublications(ctx.dossier)).get(e.envoiId);
    if (ligne !== undefined) return dejaAuRegistre(e, ligne);
    abandonner(ctx, e, { conduite: 'abandonner', code: 'solde-sans-preuve' }, 0);
  } catch (x) {
    return casse(messageDe(x));
  }
  return { sortie: 'abandonne', texte: `l’envoi n° ${e.apres.numero} est classé non confirmé (solde-sans-preuve)` };
}

/**
 * C5 et C6, R5 et R6 (§ 4.8, D10), pour `corriger` et `revenir`, sous leur verrou : la reprise, « solder » au besoin,
 * puis la dernière publication. Rend les alertes à redire avant « publier » (S2 de l'envoi repris ici, dernière
 * publication absente ou non vérifiée), ou 1 si la reprise ne laisse pas continuer.
 */
export async function avantDePublier(ctx: ContexteDuPoste, s: Ecran & { terminal: Pick<Terminal, 'estTerminal' | 'demander'> }): Promise<string[] | 1> {
  const dire = (t: string): void => s.ecrire(`${t}\n`);
  const suspendus = enCours(ctx.dossier);
  let p = await reprendreSurLePoste(ctx);
  if (p.sortie === 'soldable') {
    dire(p.texte);
    const q = await solder(ctx, p, s.terminal);
    if (q.sortie === 'soldable') return 1;
    p = q;
  }
  if (p.sortie !== 'libre') dire(p.texte);
  if (p.sortie !== 'libre' && p.sortie !== 'confirme' && p.sortie !== 'abandonne') return 1;
  const alertes: string[] = [];
  if (p.sortie === 'abandonne' && suspendus.some((id) => dernieresParEnvoi(lirePublications(ctx.dossier)).get(id)?.resultat === 'arrivee-autre')) alertes.push(p.texte);
  const derniere = await verifierDerniere(ctx.client, ctx.dossier);
  if (derniere.statut === 'absente' || derniere.statut === 'non-verifiee') {
    dire(derniere.texte);
    alertes.push(derniere.texte);
  }
  return alertes;
}

/** E0 : le terminal, `poste.json`, la clé, avant la phrase ; chaque refus sort en 2. */
export function posteDe(o: Pick<OptionsPoste, 'dossier'>, s: Ecran): OptionsPoste['poste'] {
  exigerTerminal(s.entree);
  const { cle } = fichiersDuPoste(o.dossier);
  try {
    const poste = lirePoste(o.dossier);
    if (!existsSync(cle)) throw new CleRefusee(`${cle} : absente : lance reco-poste cle creer`);
    return poste;
  } catch (x) {
    if (x instanceof CleRefusee || !(x instanceof ErreurDossier)) throw x;
    throw new CleRefusee(`${x.message} : ${existsSync(cle) ? `une clé sans poste.json : déplace ${cle}, puis relance reco-poste cle creer` : 'lance reco-poste cle creer'}`);
  }
}

/**
 * `reco-poste etat` (§ 4.2) : la phrase, la reprise d'un envoi en cours sous le verrou (E2), ce qui est en ligne (E3 à
 * E5), puis la dernière publication (E6 à E9). Rend le code le plus grave ; `attendre`, `soldable` et `casse` donnent 1.
 * Les refus d'E0 et E1 lèvent (sortie 2), comme ceux de `cle creer`.
 */
export async function commandeEtat(o: Omit<OptionsPoste, 'phrase' | 'poste'>, s: Ecran): Promise<number> {
  const poste = posteDe(o, s);
  const phrase = await lirePhrase(s.entree, s.ecrire, 'Phrase secrète : ');
  s.ecrire('\n');
  const client = clientDuPoste({ ...o, poste, phrase });
  const ctx = contexteDuPoste({ ...o, poste }, client);
  const lignes: string[] = [];
  let p: Reprise = { sortie: 'libre' };
  if (enCours(o.dossier).length > 0) {
    let rendre: (() => void) | undefined;
    try {
      rendre = prendreVerrou(o.dossier, ctx.horloge);
    } catch (x) {
      if (!(x instanceof VerrouTenu)) throw x;
      lignes.push(x.message);
    }
    if (rendre !== undefined) {
      try {
        p = await reprendreSurLePoste(ctx);
      } finally {
        rendre();
      }
    }
  }
  if (p.sortie !== 'libre') lignes.push(p.sortie === 'soldable' ? `${p.texte} ; relance reco-poste corriger ou reco-poste revenir pour le solder` : p.texte);
  const site = await lireEtatDuSite(client);
  lignes.push(site.texte);
  const derniere = await verifierDerniere(client, o.dossier);
  if (derniere.statut !== 'aucune') lignes.push(derniere.texte);
  s.ecrire(`${lignes.join('\n')}\n`);
  return Math.max(site.sortie, derniere.sortie, ['attendre', 'soldable', 'casse'].includes(p.sortie) ? 1 : 0);
}
