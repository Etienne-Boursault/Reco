/**
 * L'actualisation de l'écran « Publier » (plan PR-07b § 1.5, § 3.11 T-OUVERTURE ; `03` § 1) : l'écoute lance `verifier`,
 * puis `recuperer`, puis `preparer lot`, chacun sous son propre `flock` (`ecoute.ts`), et décide de l'étape suivante sur la
 * ligne de sortie de la précédente ; `/ecran` rend l'état, la vue nommée et le compte rendu de la dernière actualisation.
 *
 * Choix qui peuvent surprendre (PR-07b-5b, 23/11) :
 * - PR07b-D18 (Q1 A) : l'actualisation prépare au plus ; elle n'approuve ni ne publie jamais (preuve 4 de `05`), et
 *   l'import de `recuperer` attend le tour de la chaîne (`attend-tour`, O11) ;
 * - T-OUVERTURE se décide sur la ligne entière, `apres` compris : `preparer lot` n'est lancé que si l'état relu après la
 *   dernière étape n'a ni blocage ni envoi en cours (O15) ; lancé sous O9, donc sous `RECUPERATION-EN-ATTENTE`,
 *   un `conclu` dont l'alerte ne s'est pas écrite le laisse posé et s'arrête là (note de 5.3a) ; un `apres` absent ou illisible arrête tout (O6, F4) ;
 * - PR07b-D35 : `vue` ne nomme que la préparation que cette actualisation a faite (O17, O18), jamais « la dernière » ;
 * - PR07b-D24, D37 : l'actualisation est synchrone (MES-OUV estimée à 10 s environ, à mesurer sur venus à l'essai ; D37 si elle dépasse 2 min) ; son compte rendu vit dans la mémoire de
 *   l'écoute, perdu à son redémarrage : l'écran montre alors `actualisation: null`, et l'état reste celui d'`ecran`.
 *
 * PR-07b-R1, tranche R1.5 (23/11 ; plan PR-07b-R §§ 3.4 et 3.5) : PR07bR-D5 (C-3, D-2) : le `texte` de la ligne de `preparer` est
 * une phrase, le JSON reste dans `donnees`. PR07bR-D7 (C-5) : O12 et O15 ne jugent pas l'envoi en cours, donc ne promettent pas sa fin.
 */
import { z } from 'astro/zod';
import { POINT } from '../lib/catalog/schemaEnvoi.ts';
import { formeDuNom } from './approbations.ts';
import { obstacleAPreparer } from './preparer.ts';
import { rienNeChange, SUSPENS_NEUTRE } from './publierEcran.ts';
import type { SCHEMA_SORTIE } from './sortie.ts';

/** Ce qu'une commande a rendu à l'écoute : sa ligne de sortie (E8), ou le refus de l'écoute (E6, E7, E9, E10). */
export type Sortie = { ligne: string } | { refus: 'verrou' | 'borne' | 'fils' | 'lancement' };
/** Lance une commande sous la borne de la route ; rend sa sortie. */
export type LancerBorne = (commande: string, args: string[]) => Promise<Sortie>;
type Etape = 'verifier' | 'recuperer' | 'preparer';
type Ligne = z.infer<typeof SCHEMA_SORTIE>;
/** `cas` : la ligne de T-OUVERTURE ; `vue` : la préparation faite (O17, O18), où l'écran redirige. */
export interface CompteRendu { le: string; cas: string; texte: string; vue: string | null; etapes: { commande: string; issue: string; texte: string }[] }
type Fin = { cas: string; texte: string; vue?: string };

const RELIRE = 'l’état se relit à l’actualisation'; // T-REPONSE, D30
/** Les textes d'attente, les mêmes que `REFUS` du client Python : la fixture `textes-attente.json` les lui fait rejouer (PR-07b-R2, D-8, F2). */
export const TEXTES_ATTENTE = { verrou: 'la vérification ou la copie de nuit tient le verrou ; réessaie dans une minute', borne: RELIRE, fils: RELIRE };
const PREPAREE = z.object({ preparation: z.string().refine(formeDuNom), depart: POINT, arrivee: POINT });
const NUMERO = z.object({ numero: z.number() });

/** O15 : `preparer lot` seulement sur un état sans blocage ni envoi en cours (la règle de `preparer`, `obstacleAPreparer`, T1-4). */
function preparerSi(a: { blocages: string[]; envoiEnCours: boolean }): Etape | Fin {
  const obstacle = obstacleAPreparer(a);
  if (obstacle === 'envoi') return { cas: 'O15', texte: `preparer lot non lancé : un envoi est en cours ; ${SUSPENS_NEUTRE}` };
  return obstacle === 'blocage' ? { cas: 'O15', texte: `preparer lot non lancé : sous ${a.blocages.join(', ')}` } : 'preparer';
}

/** T-OUVERTURE (O2 à O18) : l'étape suivante, ou la fin, après la sortie `s` de `etape` (`l` : sa ligne lue). */
function suite(etape: Etape, s: Sortie, l: Ligne | undefined): Etape | Fin {
  if ('refus' in s) return s.refus === 'lancement' ? { cas: 'O3', texte: `l’écoute n’a pas pu lancer ${etape} ; rien n’est parti` } : { cas: 'O2', texte: `attendre : ${TEXTES_ATTENTE[s.refus]}` };
  const { issue, texte, apres: a, donnees } = l as Ligne;
  // T1-5, PR07bR-D5 : un refus du constructeur (code 2 ou 3) garde son code ; le `texte` de la ligne est déjà sa phrase.
  if (issue === 'usage' || issue === 'configuration' || issue === 'vecteurs') return { cas: 'O4', texte: `erreur de configuration : ${texte}` };
  if (issue === 'coupee') return { cas: 'O5', texte: 'publication coupée' };
  if (a === undefined || 'illisible' in a) return { cas: 'O6', texte: `état de publication illisible : ${a?.illisible ?? 'absent de la ligne'}` };
  if (etape === 'verifier') {
    if (issue === 'refus') return { cas: 'O7', texte };
    return a.blocages.includes('RECUPERATION-EN-ATTENTE') ? 'recuperer' : preparerSi(a); // O9, O8
  }
  if (etape === 'recuperer') {
    if (issue === 'rien' || issue === 'conclu') {
      const x = preparerSi(a); // O10
      // T1-2 : après un `conclu`, la cause de l'arrêt est celle de recuperer (l'alerte qui ne s'écrit pas), pas le seul blocage ;
      // son texte commence déjà par « recuperer : » (`fin`, `classer.ts`).
      return issue === 'conclu' && typeof x !== 'string' ? { ...x, texte: `${x.texte} ; ${texte}` } : x;
    }
    if (issue === 'attend-tour') {
      const n = NUMERO.safeParse(donnees).data?.numero;
      return { cas: 'O11', texte: `attendre : ${n === undefined ? 'une publication, dont la ligne ne donne pas le numéro,' : `la publication n° ${n}`} attend le prochain tour de la chaîne ; aucune publication de venus n’est possible avant` };
    }
    if (issue === 'attend-envoi') {
      // T1-2 : sous BLOQUE-RECUPERATION (ou tout blocage autre que l'attente), la récupération ne reprend pas seule.
      const bloques = a.blocages.filter((b) => b !== 'RECUPERATION-EN-ATTENTE');
      if (bloques.length > 0) return { cas: 'O12', texte: `attendre : un envoi est en cours, avec ${bloques.join(', ')} posé ; ${SUSPENS_NEUTRE} ; la récupération ne reprendra pas seule : ton action est nécessaire` };
      return { cas: 'O12', texte: `attendre : un envoi est en cours, la récupération attend sa fin ; ${SUSPENS_NEUTRE}` };
    }
    if (issue === 'bloque' || issue === 'sous-blocage') return { cas: 'O13', texte };
    return { cas: 'O14', texte: issue === 'sans-reponse' ? `attendre : ${texte}` : texte };
  }
  if (issue === 'refus') return { cas: 'O16', texte };
  const p = PREPAREE.safeParse(donnees);
  if (!p.success) return { cas: 'O6', texte: 'état de publication illisible : le résumé de preparer ne se lit pas' };
  const vue = p.data.preparation;
  return rienNeChange(p.data) ? { cas: 'O17', texte: 'rien ne change', vue } : { cas: 'O18', texte: `la préparation ${vue} est prête : à voir avant de l’approuver`, vue };
}

/** `/actualiser` : les étapes de T-OUVERTURE jusqu'à leur fin ; `sortieChaine` est celle de l'écoute (D33). */
export async function actualiser(lancer: LancerBorne, sortieChaine: string, le: string): Promise<CompteRendu> {
  const args: Record<Etape, string[]> = { verifier: [], recuperer: ['--sortie-chaine', sortieChaine], preparer: ['--sortie-chaine', sortieChaine, '--', 'lot'] };
  const etapes: CompteRendu['etapes'] = [];
  let etape: Etape = 'verifier';
  for (;;) {
    const s = await lancer(etape, args[etape]);
    const l = 'ligne' in s ? (JSON.parse(s.ligne) as Ligne) : undefined; // jugée par l'écoute (E8)
    etapes.push({ commande: etape, issue: l?.issue ?? (s as { refus: string }).refus, texte: l?.texte ?? '' });
    const x = suite(etape, s, l);
    if (typeof x !== 'string') return { le, cas: x.cas, texte: x.texte, vue: x.vue ?? null, etapes };
    etape = x;
  }
}

/** O1 : publication coupée, rien n'est lancé (E4). */
export const ouvertureCoupee = (le: string): CompteRendu => ({ le, cas: 'O1', texte: 'publication coupée', vue: null, etapes: [] });

/** `/ecran` : `ecran`, puis `vue <nom>` si l'écran la nomme ; le premier refus de l'écoute, ou la réponse composée, les lignes à l'octet. */
export async function ecranEtVue(lancer: LancerBorne, nom: string | undefined, actualisation: CompteRendu | null): Promise<Sortie> {
  const e = await lancer('ecran', []);
  const v = 'refus' in e || nom === undefined ? undefined : await lancer('vue', ['--', nom]);
  if ('refus' in e) return e;
  if (v !== undefined && 'refus' in v) return v;
  return { ligne: `{"ecran":${e.ligne},"vue":${v?.ligne ?? 'null'},"actualisation":${JSON.stringify(actualisation)}}` };
}
