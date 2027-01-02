/**
 * La commande `verifier` (plan PR-07v § 4.4, § 19.0 et § 19.8 ; `03` § 10 ; `04` § 5 ; PR07v-D16, D17,
 * D21, D35, D52, D67) : toutes les 10 minutes, hors de la chaîne. Ses étapes, dans l'ordre du § 19.0 :
 * « les lectures », « la reprise », « la lecture d'`etat` », « la connaissance », « la décision »
 * (`decider`), « l'observation », « l'action », « les compteurs ».
 *
 * Choix qui peuvent surprendre (PR-07v-4a, 19/11) :
 * - F17 : `observations.jsonl` (chaque ligne, et la dernière finie) et `compteurs.json` se lisent
 *   d'abord, **avant la reprise** : illisibles, rien n'est écrit, ni par la reprise ni par la
 *   vérification (R-4 de la revue 1, PR07v-D134) ; la reprise est ensuite la première à écrire (un
 *   envoi confirmé, renvoyé ou abandonné), puis l'observation, l'action, les compteurs ;
 * - PR07v-D134 (R-4) : une vérification qui s'arrête, sur ses propres fichiers ou ailleurs, laisse une
 *   alerte `verification` avant de relancer l'arrêt (code 1 s'il est nommé, sa pile sinon) : la
 *   vérification est la surveillance, son arrêt ne va pas qu'au journal d'erreurs ;
 * - PR07v-D67 : le client de la vérification note la cause de chaque réponse **reessayer**, de la
 *   reprise comme d'`etat` : chaque cause se compte une fois par vérification, puis les causes que
 *   `compteurs.json` portait et qu'elle n'a pas vues reviennent à 0 ;
 * - PR07v-D125 (E2-3 de la revue 2 de 07v-2) : une reprise qui lève un arrêt nommé ne fait pas
 *   tomber la vérification : l'alerte `envoi` le dit, l'envoi reste non terminé (V5 devient V5d, V1
 *   ne renvoie rien), et la commande sort en 1 ; toute autre exception remonte ;
 * - PR07v-D128 (V1-28) : l'alerte d'abandon de la reprise est retenue (`retenir`, R-11 : seulement si
 *   elle finit par `SUITE_ABANDON`), puis part avec la suite que dit la ligne de décision ; si la
 *   vérification s'arrête avant de décider, elle part quand même, avec la suite d'avant (F4) ;
 * - PR07v-D130 à D132 (R-1, R-2) : la connaissance porte l'arrivée de l'envoi en cours et les envois
 *   de venus connus : un envoi appliqué mais pas confirmé (V1b, V1c) ou abandonné (V2b) ne pose plus
 *   de blocage à tort ;
 * - PR07v-D137 (T2-1 de la revue 2) : V2b et la suite de son abandon disent le vrai remède : sous ce
 *   témoin, le site refuse tout lot (BR3) ; seule la remise de C, numérotée au-delà, le remplace (07v-4b) ;
 * - V3 pose `RECUPERATION-EN-ATTENTE` ; dès 07v-5a, il lit ensuite le journal et le classe (`recuperer` de `classer.ts`, D181).
 *
 * PR-07v-4b (19/11, plan § 4.5 et § 20.0 ; PR07v-D39, D139 à D142) :
 * - V5 remet C (`envoyerRemise`), après une seconde lecture d'`etat` où la table rejouée dit encore V5
 *   (PR07-D128) ; une remise au plus par vérification : celle que la reprise a renvoyée compte (REMISE-9) ;
 * - le juge des remises coupées (D139) est la table sur la connaissance d'avant la reprise, cette remise
 *   mise à part (`jugerRemise`, ses trois issues : ci-dessous, revue 1) ; V2b ne remet pas d'elle-même (D141) :
 *   son alerte donne la commande ;
 * - `echecsRemise` revient à 0 sur une observation `conforme`, et n'est jamais remis à 0 comme une cause
 *   que la vérification n'a pas vue (D39, D127) ;
 * - les alertes sans action se disent à leur apparition et à leur disparition (`conditions.json`, D142),
 *   lu avec les autres fichiers avant la reprise (F17) ; les autres alertes se redisent à chaque fois.
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8) :
 * - PR07v-D147, D148 (R-1, R-2) : le juge de la reprise est `jugerRemise` (`remise.ts`), qui attend sous V0
 *   et V0b, et juge une remise manuelle par la règle de sa commande ;
 * - PR07v-D151 (R-4, R-7, F17) : V5b et V5c donnent la commande `renvoyer --remise` (`commandeDeRemise`), et
 *   V5b les blocages à lever avant elle ; R-6 : la suite d'un abandon nomme l'alerte que chaque ligne écrit ;
 * - PR07v-D154 (R-10, R-11) : un arrêt de l'action (la remise) laisse dire les conditions et passer les
 *   compteurs, puis remonte ; `taillesDe` juge l'empreinte de l'export de C.
 *
 * Revue 2 de 07v-4b (19/11, plan § 20.9) :
 * - PR07v-D156 (T2-1) : V5d, la reprise arrêtée, ne dit « le retirer » que si le témoin du site ne porte pas
 *   l'envoi (`temoinDe`) ; sinon, retiré, il compterait comme une publication inconnue ;
 * - PR07v-D157 (T2-2) : V5b renvoie chaque autre blocage au remède de son alerte avant de le lever, et ne nomme
 *   plus `reco-poste revenir`, que le dépôt n'avait pas encore ; PR-07c (tranche 11, 24/11) le nomme de nouveau : `03` § 7.2 ;
 * - PR07v-D158 (T2-5) : V2b sans publication confirmée (le témoin d'un premier envoi abandonné) n'a pas de C à
 *   remettre : l'alerte le dit, sans commande ; la vérification ne s'arrête plus là.
 *
 * PR-07v-4c (19/11, journal § 21.1.0 ; PR07v-D161, D162) : les alertes qui durent passent par le rythme
 * (`rythmer`, `rythme.json`, lu avec les autres fichiers avant la reprise, F17) : celle de la ligne de décision,
 * celles des causes comptées et celle d'une reprise arrêtée partent au salon à leur apparition, à un texte changé,
 * puis au plus une fois par 24 h ; `alertes.jsonl` les a toutes. Sans réponse d'`etat`, la ligne d'avant reste
 * notée (`garder`). Un arrêt avant `clore` garde les clés d'avant et y ajoute la sienne (D170).
 *
 * Revue 1 de 07v-4c (19/11, journal § 21.5 ; PR07v-D167, D170) :
 * - R-1 : « vérification arrêtée » (famille `arret`) passe aussi par le rythme, que `principal` ouvre et partage avec le
 *   client (vecteurs, défauts : famille `client`) ; un arrêt avant `clore` garde toutes les clés d'avant (`garder()`) ;
 *   `rythme.json` illisible arrête avec son remède (R-14) et l'arrêt le recrée, pour que son alerte parte une fois ;
 * - R-7 : `clore` vient après la remise à zéro des compteurs, et son échec ne masque pas l'arrêt de l'action (D154) :
 *   il va au journal d'erreurs ; sans arrêt de l'action, il devient l'arrêt de la vérification ;
 * - R-8 : les textes de `remettre` sont ceux de la ligne V5, qui dure : ils passent par le rythme de la ligne.
 *
 * Revue 2 de 07v-4c (19/11, journal § 21.6 ; PR07v-D172) : T2-5 : `ecrire` (le journal d'erreurs) est obligatoire, sans repli sur la
 * console que rien n'atteignait ; T2-7 : la phrase sur l'arrêt avant `clore` dit ce que fait le code (D170).
 *
 * PR-07v-5a (19/11, journal § 22.2.0 ; PR07v-D181) : sous V3, après `RECUPERATION-EN-ATTENTE`, le journal lu depuis C et classé : les envois de
 * venus qu'il porte (J2) sont confirmés ; une J1 pose `BLOQUE-RECUPERATION` avec l'alerte de V6 (cause `historique`, par le rythme de la ligne) ;
 * une publication à importer attend `recuperer`. L'observation et la ligne rendue restent V3 ; la cause **reessayer** du journal se compte (D67).
 *
 * PR-LISTES (L-9, 31/12/2026) : après la décision et son action, les listes d'écoute partent au site s'il n'a pas celles
 * de la machine (`listes.ts`), jamais sous V0, V0b ou un blocage ; leur dépôt ne change rien à l'issue de la vérification.
 */
import { decider, horsBaseAuDela, temoinDe, temoinDeVenus } from './decision.ts';
import type { Classe, Connaissance, Decision, LigneDeVerification } from './decision.ts';
import { annoncer, conditionsDe, lireConditions, rythmeSur } from './alertes.ts';
import type { RythmeLu } from './alertes.ts';
import { BLOQUE, commandeDeRemise, ECHECS, poser, remiseReussie } from './blocages.ts';
import { recuperer } from './classer.ts';
import type { Client } from './client.ts';
import { blocagePresent, chemins, ErreurDossier, lireJson } from './dossier.ts';
import { corpsJuge, enCours, EnvoiImpossible, fichier, reprendre, SCHEMA_ENVOI, SUITE_ABANDON } from './envoi.ts';
import { COMPTEUR_LISTES, envoyerListes } from './listes.ts';
import { deposerAbsentes } from './vignettes.ts';
import type { VignetteDesignee } from '../lib/catalog/vignettesPublication.ts';
import type { Contexte, EnvoiEcrit, Jugement } from './envoi.ts';
import { lireAvantAjout, observationRecente, observer } from './observations.ts';
import { compterEtAlerter, seuil } from './ports.ts';
import type { PortAlertes, Ports } from './ports.ts';
import { derniereConfirmee, lirePublications } from './registres.ts';
import { connaitre, envoyerRemise, jugerRemise } from './remise.ts';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import { existsSync, readFileSync } from 'node:fs';
import type { EtatLu, Issue } from './reponses.ts';
import type { Point } from './registres.ts';
import type { Resultat } from './retraits.ts';

/**
 * `url` : l'origine du site, celle de la configuration (`RECO_PUBLICATION_URL`) ; `rythme` : celui que `principal` a
 * ouvert pour que le client y passe aussi (D167), sinon `verifier` ouvre le sien ; `ecrire` : le journal d'erreurs ;
 * `racine` : celle des fichiers des listes d'écoute (PR-LISTES L-9), le dépôt du publieur sans elle.
 */
export interface ContexteVerifier extends Contexte { url: string; rythme?: RythmeLu; ecrire: (ligne: string) => void; racine?: string }

/** Le client de la vérification : chaque réponse **reessayer** d'`etat`, d'un envoi ou du journal (07v-5a) ajoute sa cause à `vues` (D67). */
function noterLesCauses(c: Client, vues: Set<string>): Client {
  const noter = async <T>(p: Promise<Issue<T>>): Promise<Issue<T>> => {
    const i = await p;
    if (i.conduite === 'reessayer') vues.add(i.cause);
    return i;
  };
  return { ...c, etat: () => noter(c.etat()), envoyer: (e) => noter(c.envoyer(e)), journal: (depuis) => noter(c.journal(depuis)) };
}

const COMPTEES: Readonly<Record<string, string>> = {
  injoignable: 'le site est injoignable', base: 'la base du site est en erreur', 'publications-refusees': 'le site refuse les publications',
  modele: 'le site n’est pas au modèle de venus (la mise à jour de venus arrive au tour suivant de la chaîne)',
};
const texteCompte = (cause: string): string => `vérification : ${COMPTEES[cause] ?? `réponse « ${cause} » du site`}, ${seuil(cause)} vérification(s) de suite au moins : rien n’est fait, la suivante réessaie`;

/** D128 : ce que demande la ligne de décision, à la place de « une nouvelle approbation » de l'abandon ; R-6 (07v-4b) : chaque ligne V5 renvoie à l'alerte qu'elle écrit. */
export function suite(l: LigneDeVerification): string {
  const remettre = (quoi: string, voir: string): string => ` : la vérification voit la base à remettre${quoi} : d’abord ${voir}, puis une nouvelle approbation pour ces changements`;
  const s: Partial<Record<LigneDeVerification, string>> = {
    V5: remettre(' (V5)', 'la publication confirmée remise (voir l’alerte remise de la vérification)'),
    V5b: remettre(' sans observation récente (V5b)', 'la bonne publication remise (voir l’alerte remise-incertaine)'),
    V5c: remettre(' sous un blocage (V5c)', 'le blocage levé et la publication confirmée remise (voir l’alerte blocage)'),
    V5d: remettre(', un envoi encore en cours (V5d)', 'la publication confirmée remise (voir l’alerte remise, « remise différée »)'),
    V2b: ' : la vérification voit le témoin de cet envoi resté sur le site (V2b) : aucune publication ne passe tant que ce témoin reste sur le site : voir l’alerte temoin',
    V3: ' : la vérification voit le site en avance (V3) : récupérer d’abord les publications faites ailleurs',
    V4: ' : la vérification voit une publication inconnue hors de la base (V4) : republier depuis le poste',
    V6: ' : la vérification voit un historique inexplicable (V6) : aucune action',
  };
  return s[l] ?? SUITE_ABANDON;
}

/** R-11 (D136) : un port qui retient l'alerte d'abandon, sans sa fin `SUITE_ABANDON`, pour lui donner la suite de la ligne (D128) ; toute autre alerte, et un abandon d'une autre forme, partent tels quels. */
export function retenir(alertes: PortAlertes, retenues: string[]): PortAlertes {
  return {
    signaler(cause, texte) {
      if (cause !== 'abandon' || !texte.endsWith(SUITE_ABANDON)) return alertes.signaler(cause, texte);
      retenues.push(texte.slice(0, -SUITE_ABANDON.length));
      return true;
    },
  };
}

/** La remise de V5 (§ 4.5) : `etat` relu, la table rejouée ; une seule par vérification (`dejaRemise`) ; un envoi resté en cours se dit. */
async function remettre(ctx: ContexteVerifier, k: Connaissance, dire: (cause: string, texte: string) => void, signe: string, dejaRemise: boolean): Promise<void> {
  if (dejaRemise) return dire('remise', 'une remise est déjà partie dans cette vérification : aucune autre ; la vérification suivante décide');
  const lu = await ctx.client.etat();
  const ligne = decider(k, lu).ligne;
  if (ligne !== 'V5') return dire('remise', `la seconde lecture d’etat ne voit plus la base à remettre (${ligne}) : rien n’est envoyé ; la vérification suivante décide`);
  const fin = await envoyerRemise(ctx, k.c as Point, k.connus, (lu as Extract<Issue<EtatLu>, { conduite: 'confirmer' }>).valeur);
  if (enCours(ctx.dossier).length > 0) dire('remise', `la base du site est à remettre (${signe}) : remise de la publication n° ${k.c?.numero} envoyée, en attente : ${fin.texte}`);
}

/** « L'action » de la ligne (§ 19.0) : son blocage, posé s'il n'y est pas, et son alerte ; `arretee` : la reprise s'est arrêtée (D125) ; rend le texte de `recuperer` sous V3 (R-6, D183). */
async function agir(ctx: ContexteVerifier, dec: Decision, k: Connaissance, e: EtatLu, blocages: string[], maintenant: number, arretee: boolean, dejaRemise: boolean, ligne: PortAlertes): Promise<string | void> {
  const nC = k.c?.numero ?? 0;
  const nB = (e.base as Extract<EtatLu['base'], { statut: 'lue' }>).numero;
  // D151 (F17) : la commande que `renvoyerRemise` accepte ; C existe sous V5b et V5c (S5, D122), sous V2b si une publication est confirmée (D158).
  const commande = (): string => commandeDeRemise((k.c as Point).empreinte, ctx.client.source);
  const signe = nB === 0 ? 'base vide' : nB < nC ? `base en retard au n° ${nB}` : `base altérée au n° ${nB}`;
  // D161, R-8 : l'alerte de la ligne et les textes de `remettre` (ceux de la ligne V5, qui dure) passent par le rythme (`ligne`) ; ce que dit `envoyerRemise` (la remise faite) passe chaque fois par les ports de `ctx`.
  const dire = (cause: string, texte: string): void => void ligne.signaler(cause, `vérification (${dec.ligne}) : ${texte}`);
  const bloquer = (nom: string, cause: string, texte: string): void => {
    poser(ctx.dossier, nom, maintenant, texte);
    dire(cause, texte);
  };
  switch (dec.ligne) {
    case 'V1': if (k.blocage) dire('blocage', `l’envoi ${k.envoi} attend sous ${blocages.join(', ')} : rien n’est renvoyé`); return;
    case 'V1b': if (arretee) dire('envoi', `le site est à l’arrivée (n° ${nB}) de l’envoi ${k.envoi}, que venus n’a pas confirmée : rien n’est posé ; une fois la reprise réparée, la vérification suivante la confirme`); return;
    case 'V1c': return dire('envoi', `le site est au n° ${nB}, au-delà de la publication confirmée n° ${nC}, et l’envoi ${k.envoi} de venus ne se lit pas : l’avance est peut-être la sienne ; rien n’est posé (aucun envoi ne part tant qu’il reste dans envois/) ; une fois l’envoi réparé, la vérification suivante décide`);
    // T2-1 (D137) : le site refuse tout lot sous ce témoin (BR3) ; seul un complet numéroté au-delà le remplace (BR4).
    // D141 : aucune remise automatique ; la commande donnée est celle que `renvoyerRemise` accepte (R0 : les 8 caractères de eC).
    case 'V2b': {
      const temoin = `le témoin du site porte l’envoi abandonné ${temoinDeVenus(e, nC, k.deVenus)} de venus (n° ${(e.temoin as { numero: number }).numero}), au-dessus de sa base`;
      const maintenance = 'd’ici là, un redémarrage du site servirait la page de maintenance (04 § 5)';
      // D158 (T2-5) : sans C, rien à remettre ; renvoyer --remise le refuse (« aucune publication confirmée »).
      if (k.c === undefined) return dire('temoin', `${temoin}, et venus n’a aucune publication confirmée : rien n’est posé ; tant qu’il y reste, le site refuse tout lot (409 base-en-retard) ; aucune remise ne le remplace (renvoyer --remise n’a rien à remettre), et aucune commande de venus : voir 04 § 5 ; ${maintenance}`);
      return dire('temoin', `${temoin} : rien n’est posé ; tant qu’il y reste, le site refuse tout lot (409 base-en-retard) et preparer refuse ; seule la remise de la publication n° ${nC} sous un numéro au-delà du témoin le remplace : ${commande()} ; ${maintenance}`);
    }
    case 'V3':
      bloquer(BLOQUE.recuperation, 'recuperation', `le site est au n° ${nB}, au-delà de la publication confirmée n° ${nC} : RECUPERATION-EN-ATTENTE posé ; lancer recuperer, qui le lève quand le contrôle final passe ; le lever à la main tient les imports pour contrôlés sans les contrôler (D53)`);
      // D181 : le journal lu et classé ; les J2 confirmées ; une J1, BLOQUE-RECUPERATION et l'alerte de V6 ; le reste attend recuperer.
      return (await recuperer(ctx, dire)).texte; // R-6 (D183) : ce que dit `recuperer` revient à la ligne rendue, sans alerte de plus
    case 'V4': return bloquer(BLOQUE.inconnue, 'publication-inconnue', `le site connaît, hors de sa base, une publication au-delà du n° ${nC} (n° ${horsBaseAuDela(e, nC, k.deVenus).join(', ')}) : aucune remise ; BLOQUE-PUBLICATION-INCONNUE posé ; republier depuis le poste, qui a gardé l’export`);
    case 'V5': return remettre(ctx, k, dire, signe, dejaRemise);
    // R-7 (D151) : renvoyer --remise ignore BLOQUE-REMISE-INCERTAINE, pas les autres blocages, à lever d'abord ; D157 (T2-2) :
    // chacun après le remède de son alerte (récupérer, republier, vérifier) ; le retour du poste, `03` § 7.2 (`reco-poste revenir`, PR-07c).
    case 'V5b': {
      const autres = blocages.filter((n) => n !== BLOQUE.incertaine);
      const dabord = autres.length > 0 ? ` (d’abord ${autres.join(', ')} : traiter chacun par le remède de son alerte, puis le lever)` : '';
      return bloquer(BLOQUE.incertaine, 'remise-incertaine', `la base du site est à remettre (${signe}), sans observation récente : aucune remise ; BLOQUE-REMISE-INCERTAINE posé ; comparer les exports de venus et du poste, puis remettre la bonne publication : celle de venus par ${commande()}${dabord}, celle du poste par reco-poste revenir <numéro> --export <son export>, sur le poste (03 § 7.2)`);
    }
    case 'V5c': return dire('blocage', `la base du site est à remettre (${signe}), mais ${blocages.join(', ')} : aucune remise ; une fois les blocages levés (lever, après vérification), la vérification remet d’elle-même tant que l’observation conforme a moins de 30 minutes, sinon ${commande()}`);
    // R-5 (F8) : la reprise arrêtée, rien n'attend le site, et la suivante s'arrêtera au même endroit ; D156 (T2-1) : « le
    // retirer » seulement si le témoin du site ne le porte pas.
    case 'V5d': {
      if (!arretee) return dire('remise', `remise différée : l’envoi ${k.envoi} attend la réponse du site ; la vérification suivante le reprend`);
      const t = temoinDe(e, k.envoi as string);
      return dire('remise', `remise différée : l’envoi ${k.envoi} ne se reprend pas (voir l’alerte envoi) : le témoin du site ${t.dit} : ${t.retirer ? 'le réparer ou le retirer' : 'le réparer, sans le retirer (il compterait comme une publication inconnue)'} ; aucune remise tant qu’il reste dans envois/`);
    }
    case 'V6': return dire('historique', `historique inexplicable : le site est au n° ${nB}, la publication confirmée au n° ${nC} : aucune action`);
    default: // V2 : rien
  }
}

/** Les tailles de l'export de C, pour la mesure (`03` § 3.4) ; absent, illisible ou d'une autre empreinte (D154, R-11), aucune : la condition `export` le dit (D142). */
function taillesDe(d: string, c: Point): { compresse: number; decompresse: number } | undefined {
  const f = chemins(d).exportDe(c.numero);
  const lu = existsSync(f) ? lireExport(readFileSync(f)) : undefined;
  if (lu?.empreinte !== c.empreinte) return undefined;
  const t = lu.tailles as { compresse: number; brut: number }; // une empreinte lue a ses tailles (`lireExport`)
  return { compresse: t.compresse, decompresse: t.brut };
}

/**
 * PR10-D20 : les vignettes que désignent les corps des envois en cours (lot, complet ou remise), par la règle de la reprise
 * (`corpsJuge`, F2) ; un envoi qui ne se lit pas ou ne se juge pas, la reprise le dit par son arrêt : il va ici au journal
 * d'erreurs, et ne compte pas (F4).
 */
function vignettesEnCours(ctx: ContexteVerifier, v: EtatLu): VignetteDesignee[] {
  return enCours(ctx.dossier).flatMap((id) => {
    try {
      return [...corpsJuge(ctx, lireJson(fichier(ctx, 'envois', id), SCHEMA_ENVOI), true, v).vignettes];
    } catch (e) {
      if (!(e instanceof EnvoiImpossible || e instanceof ErreurDossier)) throw e;
      ctx.ecrire(`[publieur] vérification : les vignettes de l’envoi ${id} ne se lisent pas pour la condition magasin (${e.message})`);
      return [];
    }
  });
}

/** `verifier` : la table du § 19.0 et du § 19.8.2 ; `fait` faux seulement si la reprise s'est arrêtée (D125). */
export async function verifier(ctx: ContexteVerifier): Promise<Resultat> {
  const d = ctx.dossier;
  const { ecrire } = ctx;
  const retenues: string[] = [];
  let fin = SUITE_ABANDON;
  let rythme: RythmeLu | undefined = ctx.rythme;
  let clos = false; // `clore` a écrit : un arrêt qui vient ensuite ne garde plus les clés d'avant (D170)
  try {
    const maintenant = ctx.horloge();
    const obs = lireAvantAjout(d);
    const avant = ctx.ports.compteurs.causes();
    const dites = lireConditions(d);
    rythme ??= rythmeSur(d, ctx.ports.alertes, maintenant);
    if (rythme.illisible !== undefined) throw rythme.illisible; // F17 : arrêt avant la reprise, avec son remède (R-14)
    const r = rythme;
    const vues = new Set<string>();
    const ports: Ports = { compteurs: ctx.ports.compteurs, alertes: retenir(ctx.ports.alertes, retenues) };
    const client = noterLesCauses(ctx.client, vues);
    let reprise = '';
    const recente = observationRecente(obs, maintenant, ctx.url);
    const kAvant = connaitre(d, recente, true);
    let dejaRemise = false;
    // D139, D147 : le juge d'une remise coupée, la table sur la connaissance d'avant la reprise, cette remise mise à part (§ 20.8.2).
    const juger = (v: EtatLu, e: EnvoiEcrit): Jugement => {
      const j = jugerRemise(kAvant, v, e);
      dejaRemise ||= j.faire === 'renvoyer';
      return j;
    };
    try {
      await reprendre({ ...ctx, client, ports, jugerRemise: juger });
    } catch (e) {
      if (!(e instanceof EnvoiImpossible || e instanceof ErreurDossier)) throw e;
      reprise = ` ; la reprise s’arrête : ${e.message}`;
      r.port('reprise').signaler('envoi', `vérification${reprise}`);
    }
    const lu = await client.etat();
    const blocages = blocagePresent(d);
    const k = connaitre(d, recente);
    const dec = decider(k, lu);
    fin = suite(dec.ligne);
    let arret: { e: unknown } | undefined;
    let recupere = '';
    // `decider` donne une classe à chaque `etat` qui répond (D124).
    if (lu.conduite === 'confirmer') {
      observer(d, { le: maintenant, url: ctx.url, lu: lu.valeur, classe: dec.classe as Classe });
      if (dec.classe === 'conforme') remiseReussie(ctx.ports.compteurs);
      // PR10-D12 : sous V0 et V0b, rien ne se dépose et la condition `vignettes` ne se juge pas (`vignettesAbsentes` retiré).
      const juge = dec.ligne !== 'V0' && dec.ligne !== 'V0b';
      const va = lu.valeur.vignettesAbsentes;
      let listes: typeof dites.listes | undefined = dites.listes;
      try {
        recupere = (await agir({ ...ctx, client }, dec, k, lu.valeur, blocages, maintenant, reprise !== '', dejaRemise, r.port('ligne'))) ?? '';
        // R2.3 (tour 2) : le dépôt précède le rangement du contrôle ci-dessous (qui lit les envois que `agir` vient de changer) : un fichier rangé par le contrôle final, et non plus tôt dans la même vérification, se dépose à la suivante.
        if (juge && va?.nombre) await deposerAbsentes(ctx.client, d, va.absentes);
        // PR-LISTES L-9 (31/12/2026) : les listes d'écoute, sous la même garde, et sans blocage posé, ceux d'`agir` compris.
        if (juge && blocagePresent(d).length === 0) listes = await envoyerListes(ctx, lu.valeur.listes, listes);
      } catch (e) {
        arret = { e }; // D154 (R-10, F4) : les conditions et les compteurs d'abord, puis l'arrêt remonte
      }
      const c = derniereConfirmee(lirePublications(d));
      // D20 : sur toute ligne lue, la publication servie et les envois en cours, chaque fichier une fois (F8) ; seul venus pose le
      // port, et sans lui (`?.`) les envois ne se relisent pas.
      const magasin = ctx.controleVignettes?.([...new Map([...(va?.absentes ?? []), ...vignettesEnCours(ctx, lu.valeur)].map((x) => [x.sha256, x])).values()]);
      const cond = conditionsDe(juge ? lu.valeur : { ...lu.valeur, vignettesAbsentes: undefined }, c === undefined ? undefined : { numero: c.numero, tailles: taillesDe(d, c) }, dites, magasin);
      if (listes !== undefined) cond.listes = listes; // non jugées dans ce passage : la condition reste dite (D150)
      // Point 2 de la tranche 12 : un même manque, une seule alerte ; la condition le dit, la cause du décorateur ne se compte pas.
      if (cond.magasin !== undefined) vues.delete('vignettes-absentes');
      annoncer(d, ctx.ports.alertes, dites, cond);
    } else r.garder('ligne'); // sans réponse d'etat, aucune ligne n'est jugée : la sienne n'a pas cessé
    if (dec.cause !== undefined) vues.add(dec.cause);
    for (const cause of vues) compterEtAlerter({ ...ctx.ports, alertes: r.port('compte') }, cause, texteCompte(cause));
    // D39 : echecsRemise ne se compte pas par vérification : il n'est pas « une cause qu'elle n'a pas vue » ; le compte du
    // dépôt des listes non plus, que son étape tient (`listes.ts`).
    for (const cause of avant) if (!vues.has(cause) && cause !== ECHECS && cause !== COMPTEUR_LISTES) ctx.ports.compteurs.remettre(cause);
    // R-7 : `clore` après les compteurs ; son échec ne masque pas l'arrêt de l'action (F4).
    let echecRythme: unknown;
    try {
      await r.clore();
      clos = true;
    } catch (e) {
      echecRythme = e;
    }
    if (arret !== undefined) {
      if (echecRythme !== undefined) ecrire(`[publieur] rythme.json non écrit (${(echecRythme as Error).message}) : l’arrêt de l’action est rendu d’abord`);
      throw arret.e;
    }
    if (echecRythme !== undefined) throw echecRythme;
    return { fait: reprise === '', texte: `vérification : ${dec.ligne}${reprise}${recupere === '' ? '' : ` ; ${recupere}`}` };
  } catch (e) {
    // D167 : l'arrêt passe par le rythme (famille `arret`) ; avant `clore`, les clés d'avant restent (`garder()`, D170).
    const r = rythme ?? rythmeSur(d, ctx.ports.alertes, ctx.horloge());
    if (!clos) r.garder();
    r.port('arret').signaler('verification', `vérification arrêtée : ${(e as Error).message}`);
    try {
      await r.clore();
    } catch (x) {
      ecrire(`[publieur] rythme.json non écrit (${(x as Error).message}) : vérification arrêtée : ${(e as Error).message}`);
    }
    throw e;
  } finally {
    for (const t of retenues) ctx.ports.alertes.signaler('abandon', `${t}${fin}`);
  }
}
