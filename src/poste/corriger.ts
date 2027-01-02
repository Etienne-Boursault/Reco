/**
 * `reco-poste corriger <fichier>`, de C0 à l'envoi (plan PR-07c § 1.1, § 4.3, § 4.7 ; § 4.8, colonne `corriger`).
 * Assemble les modules du poste : le fichier (`correction.ts`, `correctionLiens.ts`), la reprise (`reprise.ts`), la
 * lecture (`lecture.ts`), puis la préparation, l'approbation et l'envoi (`publication.ts`).
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D13 (24/11/2026) : le verrou est pris avant le fichier (C1) et rendu dans un `finally`, même sur exception ;
 * - les refus d'avant le site (C0 terminal et `poste.json`, C1 verrou, C3 et C15 phrase, C4 vecteurs) lèvent leur
 *   erreur typée (sortie 2 ou 3), comme `commandeEtat` : `principal` les traduit (tranche 11) ;
 * - C2 juge tout le fichier avant de demander la phrase ;
 * - PR07c-D15 (24/11/2026) : la reprise ne bloque jamais sans sortie ; `soldable` pose la question « solder » ;
 * - PR07c-D10 (24/11/2026) : l'alerte de C6 (dernière publication absente ou non vérifiée) ne bloque pas, et se redit
 *   avant « publier » ; de même l'alerte S2 (`arrivee-autre`), lue au registre pour l'envoi repris par cette commande ;
 * - PR07c-D5 (24/11/2026) : une base en retard refuse `corriger` en C7, avec le remède `revenir` ;
 * - le départ du lot est la base lue par `etat`, et l'export se juge contre elle (C9) : un instantané différent refuse ;
 * - PR07c-D16 (24/11/2026) : l'écran dit, pour un lien retiré, combien de liens gardés de sa liste remontent ;
 * - PR07c-D18 (24/11/2026) : un fichier tout « déjà » rend 0, rien à publier ;
 * - C16 qui voit le site bouger revient en C7 sans approbation ; C8 accorde un second tour à chaque passage par C7, donc de nouveau après un 409 ;
 * - PR07c-D9 (24/11/2026) : un 409 (`conflit`) ne republie jamais seul : retour en C7, puis « publier » et la phrase
 *   redemandés, pour une approbation neuve ; le nombre de tours n'est pas borné (§ 4.5) ;
 * - PR10-D13 (24/11/2026) : un 409 `vignettes-absentes` ne boucle pas : sortie 1, attendre que venus dépose, puis relancer ;
 * - aucun texte du fichier, du site ou d'une exception ne va au terminal sans `visible`.
 */
import { readFileSync } from 'node:fs';
import { differences } from '../lib/catalog/lot.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { MODELE } from '../lib/catalog/schemaEnvoi.ts';
import { raisonDe } from '../publieur/dossier.ts';
import { pagesTouchees } from '../publieur/pagesTouchees.ts';
import type { Point } from '../publieur/registres.ts';
import type { EtatLu } from '../publieur/reponses.ts';
import { compteDesSignalements, lignesDesSignalements, signalementsQuiChangent } from '../publieur/vueSignalements.ts';
import { appliquerChamps, decisionDuFichier, jugerChamps, lireCorrection, montre, visible } from './correction.ts';
import type { LigneChamp, LigneCorrection, LigneLien } from './correction.ts';
import { appliquerLiens, jugerLiens } from './correctionLiens.ts';
import { prendreVerrou } from './dossier.ts';
import type { Poste } from './dossier.ts';
import { clientDuPoste, lireEtatDuSite, lireExportVerifie } from './lecture.ts';
import type { OptionsPoste } from './lecture.ts';
import { approuverSurLePoste, contexteDuPoste, envoyerSurLePoste, preparer, texteDuModele } from './publication.ts';
import type { Approuvee, Preparee, Saisie } from './publication.ts';
import { avantDePublier, posteDe } from './reprise.ts';
import { lirePhrase } from './saisie.ts';

type Options = Omit<OptionsPoste, 'phrase' | 'poste'>;

/**
 * C7 et R7 : le départ (la base lue) si `etat` le permet ; sinon la raison du refus (sortie 2). `retardAdmis` : `revenir`
 * part d'une base en retard (`baseEnRetard` vrai, D18) ; un retard inconnu (`null`) refuse toujours.
 */
export function departDuSite(e: EtatLu, source: string, retardAdmis = false): Point | string {
  if (e.source !== source) return 'le site sert une autre source que ton poste';
  if (e.modele !== MODELE) return texteDuModele(e.modele);
  if (e.catalogueFerme) return 'le catalogue du site est fermé';
  if (!e.publicationsPermises) return 'le site refuse les publications';
  if (e.base.statut !== 'lue') return 'la base du site est illisible';
  const n = e.base.numero;
  if (e.baseEnRetard === null) return 'le site ne dit pas si sa base est en retard';
  if (!retardAdmis && e.baseEnRetard) return `la base du site est en retard : pour la remettre, reco-poste revenir ${n}, ou reco-poste revenir ${n} --export <fichier>`;
  if (e.base.empreinteRecalculee !== e.base.empreinteEnregistree) return 'l’empreinte recalculée de la base du site diffère de celle enregistrée';
  return { numero: n, empreinte: e.base.empreinteEnregistree };
}

/** C14 : une ligne du fichier, à l'écran ; un retrait dit combien de liens gardés de sa liste remontent (D16). */
function decrire(l: LigneCorrection, toutes: readonly LigneCorrection[], enLigne: Lignes): string {
  if (l.table !== 'liens') return `${l.table} ${visible(l.id)}, ${l.champ} : ${montre(l.avant)} → ${montre(l.apres)}`;
  const debut = `liens ${visible(l.id)} : `;
  if (l.avant === null) return `${debut}ajouté`;
  if (l.apres !== null) return `${debut}modifié`;
  const retires = new Set(toutes.flatMap((x) => (x.table === 'liens' && x.apres === null ? [x.id] : [])));
  const rang = enLigne.liens.find((x) => x.id === l.id)?.rang as number;
  const k = enLigne.liens.filter((x) => x.oeuvreId === l.avant!.oeuvreId && x.liste === l.avant!.liste && !retires.has(x.id as string) && (x.rang as number) > rang).length;
  if (k === 0) return `${debut}retiré`;
  return `${debut}retiré (${k === 1 ? 'le lien suivant remonte' : `les ${k} liens suivants remontent`} d’un rang)`;
}

/** C15 à C17, R15 à R17 : « publier », la seconde phrase, puis `approuver` ; la phrase se tape sans écho, d'où la fin de ligne après elle. */
export async function approuverAuTerminal(o: Omit<OptionsPoste, 'phrase'>, prep: Extract<Preparee, { issue: 'preparee' }>, s: Saisie): Promise<Approuvee> {
  let invite = false;
  const a = await approuverSurLePoste(o, prep, { ...s, ecrire: (t) => ((invite = true), s.ecrire(t)) });
  if (invite) s.ecrire('\n');
  return a;
}

/** PR10-D13 (24/11/2026) : la vérification de venus dépose les vignettes absentes ; le lot du poste passe après elle. */
const REMEDE_VIGNETTES = 'le site n’a pas toutes les vignettes de cette publication : attends la vérification de venus (10 minutes), qui les dépose, puis relance';

const pluriel = (n: number): string => `${n} modification${n > 1 ? 's' : ''}`;

/** C2 à C18, sous le verrou. */
async function sousLeVerrou(fichier: string, o: Options, poste: Poste, s: Saisie): Promise<number> {
  const dire = (t: string): void => s.ecrire(`${t}\n`);
  let octets: Buffer;
  try {
    octets = readFileSync(fichier);
  } catch (e) {
    dire(`fichier : ne se lit pas (${visible(raisonDe(e))})`);
    return 2;
  }
  // raccourci : le fichier est lu en entier avant que `lireCorrection` juge sa taille (1 Mio) ; c'est le fichier de l'utilisateur.
  const lu = lireCorrection(octets);
  if (!lu.ok) {
    dire(lu.texte);
    return 2;
  }
  const client = clientDuPoste({ ...o, poste, phrase: await lirePhrase(s.entree, s.ecrire, 'Phrase secrète : ') });
  s.ecrire('\n');
  const ctx = contexteDuPoste({ ...o, poste }, client);

  // C5 et C6 : la reprise ; `libre`, `confirme` et `abandonne` continuent (§ 4.8) ; les alertes retenues (D10).
  const alertes = await avantDePublier(ctx, s);
  if (alertes === 1) return 1;

  const champs = lu.lignes.filter((l): l is LigneChamp => l.table !== 'liens');
  const liens = lu.lignes.filter((l): l is LigneLien => l.table === 'liens');
  let secondTour = true;
  for (;;) {
    const site = await lireEtatDuSite(client);
    if (site.sortie !== 0) {
      dire(site.texte);
      return 1;
    }
    const depart = departDuSite(site.etat, poste.source);
    if (typeof depart === 'string') {
      dire(`${depart} : rien n’est envoyé`);
      return 2;
    }
    const x = await lireExportVerifie(client, depart);
    if (x.issue === 'autre-numero' && secondTour) {
      secondTour = false;
      continue;
    }
    if (x.issue !== 'lu') {
      dire(x.texte);
      return x.sortie;
    }
    const enLigne = x.lignes;
    const decision = decisionDuFichier([...jugerChamps(champs, enLigne), ...jugerLiens(liens, enLigne)].sort((a, b) => a.n - b.n));
    if (decision.issue !== 'appliquer') {
      dire(decision.texte);
      return decision.sortie;
    }
    const arrivee = appliquerLiens(appliquerChamps(enLigne, champs), liens);
    // « SD-Q1 B » (SIG-D7) : ce terminal approuve aussi ; les ⚠️ se montrent avant « publier », leur compte est approuvé.
    const signalements = signalementsQuiChangent(enLigne, arrivee);
    const compte = compteDesSignalements(signalements);
    let prep: Preparee;
    try {
      prep = preparer(ctx, { type: 'lot', etat: site.etat, depart, resume: [`corriger : ${pluriel(lu.lignes.length)}`, ...compte].join(' ; '), lignesDepart: enLigne, arrivee });
    } catch (e) {
      dire(`la préparation ne s’écrit pas (${visible(raisonDe(e))}) : rien n’est envoyé`);
      return 1;
    }
    if (prep.issue === 'refus') {
      dire(prep.texte);
      return prep.sortie;
    }
    const pages = pagesTouchees(poste.source, enLigne, differences(enLigne, arrivee).changements).length;
    dire([site.texte, `${pluriel(lu.lignes.length)} :`, ...lu.lignes.map((l) => `  ${decrire(l, lu.lignes, enLigne)}`), `Pages touchées : ${pages}.`, ...compte, ...lignesDesSignalements(signalements), ...alertes].join('\n'));
    const a = await approuverAuTerminal({ ...o, poste }, prep, s);
    if (a.issue === 'a-bouge') {
      dire(a.texte);
      secondTour = true;
      continue;
    }
    if (a.issue === 'refus') {
      dire(a.texte);
      return a.sortie;
    }
    const i = await envoyerSurLePoste(a.ctx, a.approbation, REMEDE_VIGNETTES);
    dire(i.issue === 'publiee' ? `${i.texte}\nL’atelier la récupérera à sa prochaine vérification.` : i.texte);
    // § 4.5 : un 409 repart de C7 (relire, rejuger, remontrer, redemander) ; sans borne, chaque tour attend un humain.
    if (i.issue === 'conflit') {
      secondTour = true;
      continue;
    }
    return i.sortie;
  }
}

/**
 * `reco-poste corriger <fichier>` : rend le code de sortie (0 publié ou rien à publier, 1 panne ou en suspens,
 * 2 refus, dont un 409 qui bloque une ligne). C0 et C1 avant tout, puis le reste sous le verrou, rendu même sur exception.
 */
export async function corriger(fichier: string, o: Options, s: Saisie): Promise<number> {
  const poste = posteDe(o, s);
  const rendre = prendreVerrou(o.dossier, o.horloge ?? Date.now);
  try {
    return await sousLeVerrou(fichier, o, poste, s);
  } finally {
    rendre();
  }
}
