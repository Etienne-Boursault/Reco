/**
 * La remise de la dernière publication confirmée, C (plan PR-07v § 4.5 et § 20.0 ; `03` § 8.2 et § 10,
 * priorité 5 ; PR07v-D15, D18, D19, D36, D39, D52) : `envoyerRemise`, le corps puis l'envoi écrit (EV-R)
 * puis la requête, que la vérification lance sur V5 et `renvoyer --remise` à la main ; leurs lignes EV-R
 * se reprennent dans `envoi.ts`.
 *
 * Choix qui peuvent surprendre (PR-07v-4b, 19/11) :
 * - PR07v-D18 : le numéro est `max(aDepasser, nB, M) + 1`, lu dans la même réponse d'`etat` que la table
 *   rejouée (jamais recalculé, PR07-D43) ; la base est `(nB, empreinte enregistrée)` de cette réponse ;
 * - F17 : l'export de C (son empreinte et chaque ligne, `lireExport` : PR07v-D146) et les plafonds du corps
 *   (les limites d'`etat`) se jugent **avant** d'écrire l'envoi : un défaut arrête, rien n'est écrit ni envoyé ;
 * - PR07v-D140 : `deVenusDe` donne à chaque envoi de venus son numéro d'arrivée : le témoin d'une remise,
 *   numérotée au-delà de nC + 1, reste celui d'un envoi de venus ;
 * - PR07v-D145 : `renvoyer --remise --empreinte <8>` juge l'empreinte tapée **avant** la reprise (code 2,
 *   rien d'écrit), puis C relu après elle ; il refuse un envoi non terminé et tout blocage sauf
 *   `BLOQUE-REMISE-INCERTAINE` (D19) ; il accepte V5 (sans exiger l'observation récente) et V2b, le
 *   témoin d'un envoi abandonné (D137) : « un renvoi que tu approuves » de `03` § 8.2 (D144).
 *
 * Revue 1 de 07v-4b (19/11, plan § 20.8.2, la table du juge réécrite avec chaque sortie de la vérification, F10) :
 * - PR07v-D147 (R-1) : `jugerRemise`, le juge d'une remise coupée, a trois issues (`issueDuJuge`) : attendre
 *   tant que le site ne se juge pas (V0, V0b), jamais abandonner une remise dont on ne sait pas si elle est passée ;
 * - PR07v-D148 (R-2) : une remise de `renvoyer --remise` est marquée `manuelle` ; son juge est la règle R4 de sa
 *   commande (`parSaCommande` : l'observation tenue pour récente, sans blocage) ; `renvoyer --remise` reprend
 *   lui-même toute remise coupée avec ce juge, et rend son issue ; `connaitre` vient ici de `verifier.ts`, pour
 *   servir aux deux (F2) ;
 * - PR07v-D149 (E-4) : un abandon parce que le site est revenu de lui-même à C (V2), sans observation récente
 *   (V5b) ou pour une autre C ne compte pas comme un échec ; sous V3, V4, V6, il compte.
 *
 * Revue 2 de 07v-4b (19/11, plan § 20.9) :
 * - PR07v-D159 (T2-3) : `renvoyer --remise` reprend sous `remiseManuelle` : une remise **automatique** coupée sous
 *   `BLOQUE-REMISE-INCERTAINE` (que V5b pose, puis conseille cette commande) se renvoie comme la sienne ;
 * - T2-4 : une remise qui reste en cours après sa reprise (le juge attend, un renvoi sans réponse) : le refus garde la
 *   raison que la reprise a rendue ; une remise dont la reprise écrit l'issue (confirmée, refusée, abandonnée) rend
 *   cette issue tout de suite, sans remettre la C actuelle (D148).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { calculerComplet, controlerTaille } from '../lib/catalog/lot.ts';
import type { CorpsComplet } from '../lib/catalog/lot.ts';
import { ENVOI_COMPRESSE_MAX, ENVOI_DECOMPRESSE_MAX } from '../lib/catalog/plafonds.ts';
import { MODELE } from '../lib/catalog/schemaEnvoi.ts';
import { vignettesDuCorps } from '../lib/catalog/vignettesPublication.ts';
import { BLOQUE } from './blocages.ts';
import { decider } from './decision.ts';
import type { Connaissance, LigneDeVerification } from './decision.ts';
import { blocagePresent, chemins, ecrireAtomique, ecrireJson } from './dossier.ts';
import { arriveeDe, enCours, envoyer, EnvoiImpossible, fichier, reprendre, SCHEMA_ENVOI } from './envoi.ts';
import type { Contexte, EnvoiEcrit, Fin, Jugement } from './envoi.ts';
import { dernieresParEnvoi, derniereConfirmee, exportDe, lirePublications, numerosConnus } from './registres.ts';
import type { LignePublication, Point } from './registres.ts';
import type { EtatLu } from './reponses.ts';
import type { Resultat } from './retraits.ts';

const PLAFONDS = { compresse: ENVOI_COMPRESSE_MAX, decompresse: ENVOI_DECOMPRESSE_MAX };

/** Les envois de venus connus, chacun à son numéro d'arrivée (D132, D140) ; un envoi en cours illisible garde nC + 1 (la règle de 07v-4a, D131). */
export function deVenusDe(d: string, pubs: readonly LignePublication[], ids: readonly string[], nC: number): Map<string, number> {
  return new Map([...pubs.map((p) => [p.envoiId, p.numero] as const), ...ids.map((id) => [id, arriveeDe(d, id)?.numero ?? nC + 1] as const)]);
}

/** La connaissance de venus (§ 4.4.1) ; `sansEnvoi` : les envois en cours mis à part (le juge d'une remise coupée, D139). */
export function connaitre(d: string, recente: boolean, sansEnvoi = false): Connaissance {
  const pubs = lirePublications(d);
  const c = derniereConfirmee(pubs);
  const tous = enCours(d);
  const ids = sansEnvoi ? [] : tous;
  return {
    c, connus: numerosConnus(pubs), envoi: ids[0], enCours: ids, arrivee: ids.length === 1 ? arriveeDe(d, ids[0]) : undefined,
    deVenus: deVenusDe(d, pubs, tous, c?.numero ?? 0), blocage: blocagePresent(d).length > 0, recente,
  };
}

/** R4 de `renvoyer --remise` (D19) : l'observation tenue pour récente, les blocages pour absents ; le juge d'une remise manuelle aussi (D148, F2). */
const parSaCommande = (k: Connaissance): Connaissance => ({ ...k, recente: true, blocage: false });

/** Les lignes où le site ne se juge pas, ou impossibles pour une connaissance sans envoi (V1, V1b, V1c, V5d) ou sans blocage (V5c) : le juge attend. */
const SANS_JUGEMENT: ReadonlySet<LigneDeVerification> = new Set(['V0', 'V0b', 'V1', 'V1b', 'V1c', 'V5c', 'V5d']);
const PAS_UN_ECHEC = 'ce n’est pas un échec de la remise';

/** La table du juge (plan § 20.8.2) : l'issue d'une remise coupée sous la ligne `l` ; `memeC` : son arrivée porte l'empreinte de C, au n° `nC`. */
export function issueDuJuge(l: LigneDeVerification, memeC: boolean, nC: number): Jugement {
  const abandon = (pourquoi: string, compte = false): Jugement => ({ faire: 'abandonner', pourquoi, compte });
  if (SANS_JUGEMENT.has(l)) return { faire: 'attendre', pourquoi: `le site ne se juge pas (${l}) : on ne sait pas si elle est passée ; elle attend la vérification suivante`, compte: false };
  if (!memeC) return abandon(`la publication confirmée n’est plus celle qu’elle remet (n° ${nC}) : ${PAS_UN_ECHEC}`);
  if (l === 'V5' || l === 'V2b') return { faire: 'renvoyer', pourquoi: `le site est encore à remettre (${l})`, compte: false };
  if (l === 'V2') return abandon(`le site est revenu de lui-même à la publication n° ${nC} (V2) : ${PAS_UN_ECHEC}`);
  if (l === 'V5b') return abandon(`elle n’est pas passée, et sans observation récente la vérification ne remet plus d’elle-même (V5b : voir l’alerte remise-incertaine) ; ${PAS_UN_ECHEC}`);
  return abandon(`le site ne montre plus la base à remettre (${l})`, true);
}

/** Le juge d'une remise coupée (D139, D147, D148) : la table sur `k`, la connaissance d'avant la reprise, cette remise mise à part. */
export function jugerRemise(k: Connaissance, v: EtatLu, e: Pick<EnvoiEcrit, 'apres' | 'manuelle'>): Jugement {
  const l = decider(e.manuelle === true ? parSaCommande(k) : k, { conduite: 'confirmer', valeur: v }).ligne;
  return issueDuJuge(l, e.apres.empreinte === k.c?.empreinte, k.c?.numero ?? 0);
}

/** R5 et R6 du § 20.0 : la remise de `c` sur la base lue dans `e`, jugée, écrite (EV-R), puis envoyée ; `manuelle` : par `renvoyer --remise` (D148). */
export async function envoyerRemise(ctx: Contexte, c: Point, connus: ReadonlyMap<number, string>, e: EtatLu, manuelle = false): Promise<Fin> {
  const quoi = `la remise de la publication n° ${c.numero}`;
  const b = e.base as Extract<EtatLu['base'], { statut: 'lue' }>;
  const lignes = exportDe(ctx.dossier, c.numero, c.empreinte);
  // D18 : au-delà d'`aDepasser` (BR4), de la base et de tout numéro connu de venus (`03` § 2.5), donc de la base : `calculerComplet`
  // ne bloque pas. PR07v-D146 : ses lignes sont celles de l'export de C, que `exportDe` (`lireExport`) a jugées ligne par ligne.
  const numero = Math.max(e.aDepasser, b.numero, ...connus.keys()) + 1;
  const corps = calculerComplet({ motif: 'remise', arrivee: lignes, base: { numero: b.numero, empreinte: b.empreinteEnregistree }, numero, source: ctx.client.source }).corps as CorpsComplet;
  const taille = controlerTaille(corps, { compresse: e.limites.compresse, decompresse: e.limites.decompresse }, PLAFONDS);
  if (taille.bloquants.length > 0) throw new EnvoiImpossible(`${quoi} dépasse un plafond : ${taille.bloquants.map((x) => x.message).join(' ; ')} ; rien n’est envoyé`);
  const gz = taille.compresse;
  const envoi = SCHEMA_ENVOI.parse({
    v: 1, action: 'complet', motif: 'remise', base: corps.base, apres: corps.apres, envoiId: ctx.client.nouvelId(),
    corps: { octets: gz.length, sha256: createHash('sha256').update(gz).digest('hex') }, rangs: { episodes: 0, identifiants: 0 }, remet: c.numero, ...(manuelle ? { manuelle } : {}),
  });
  // L'export de l'arrivée est celui de C, vérifié par `exportDe` ; le `.json` en dernier, comme `ecrireEnvoi` (`03` § 3.5).
  ecrireAtomique(fichier(ctx, 'envois', envoi.envoiId, '.export.gz'), readFileSync(chemins(ctx.dossier).exportDe(c.numero)));
  ecrireAtomique(fichier(ctx, 'envois', envoi.envoiId, '.corps.gz'), gz);
  ecrireJson(fichier(ctx, 'envois', envoi.envoiId), envoi);
  return envoyer(ctx, envoi, { corps: gz, modele: MODELE, vignettes: vignettesDuCorps(corps) }, false);
}

/** `renvoyer --remise --empreinte <huit>` (D19, D145) : R0 à R6 du § 20.0 ; `code` 2 pour une empreinte fausse. */
export async function renvoyerRemise(ctx: Contexte, huit: string): Promise<Resultat & { code?: number }> {
  const d = ctx.dossier;
  const c = derniereConfirmee(lirePublications(d));
  if (c === undefined) return { fait: false, texte: 'aucune publication confirmée : rien à remettre' };
  if (c.empreinte.slice(0, 8) !== huit) return { fait: false, code: 2, texte: `--empreinte ${huit} n’est pas le début de l’empreinte de la publication confirmée n° ${c.numero} (${c.empreinte.slice(0, 8)}) : rien n’est fait` };
  // D148 : toute remise coupée se juge par la règle de cette commande ; confirmée, refusée ou abandonnée (sa ligne au
  // registre), son issue est celle de la commande ; renvoyée sans réponse, ou en attente, R2 la nomme.
  const avant = parSaCommande(connaitre(d, true, true));
  const repris = await reprendre({ ...ctx, remiseManuelle: true, jugerRemise: (v, e) => jugerRemise(avant, v, { ...e, manuelle: true }) });
  const pubs = lirePublications(d);
  if (repris !== undefined && dernieresParEnvoi(pubs).get(repris.envoiId)?.motif === 'remise') return { fait: repris.fin.confirme, texte: repris.fin.texte };
  const apres = derniereConfirmee(pubs) as Point;
  if (apres.numero !== c.numero || apres.empreinte !== c.empreinte) return { fait: false, texte: `la publication confirmée a changé pendant la reprise (n° ${apres.numero}, ${apres.empreinte.slice(0, 8)}) : relancer avec son empreinte ; rien n’est envoyé` };
  const autre = enCours(d)[0];
  // T2-4 : l'envoi resté en cours est celui que la reprise vient de traiter (D9 : un seul) ; sa raison se garde.
  if (autre !== undefined) return { fait: false, texte: `l’envoi ${autre} n’est pas terminé (${(repris as { fin: Fin }).fin.texte}) : renvoyer --remise attend qu’il soit confirmé ou abandonné (D9, D52)` };
  const blocages = blocagePresent(d).filter((n) => n !== BLOQUE.incertaine);
  if (blocages.length > 0) return { fait: false, texte: `renvoyer --remise refuse sous ${blocages.join(', ')} (seul BLOQUE-REMISE-INCERTAINE est ignoré) : rien n’est envoyé` };
  const lu = await ctx.client.etat();
  if (lu.conduite !== 'confirmer') return { fait: false, texte: `etat sans réponse utile (${lu.conduite} ${lu.code}) : rien n’est envoyé` };
  const k = parSaCommande(connaitre(d, true));
  const { ligne } = decider(k, lu);
  if (ligne !== 'V5' && ligne !== 'V2b') return { fait: false, texte: `le site n’est pas à remettre (${ligne}) : rien n’est envoyé` };
  const fin = await envoyerRemise(ctx, c, k.connus, lu.valeur, true);
  return { fait: fin.confirme, texte: fin.texte };
}
