/**
 * La saisie au clavier du poste (plan PR-07c § 5) : la phrase secrète, sans écho, et le mot « publier ».
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D14 (24/11/2026) : sans vrai terminal, sortie 2 avant de lire quoi que ce soit. La phrase ne passe jamais par
 *   une entrée redirigée, un argument, une variable ou un fichier : elle finirait dans un script ou un historique. Dans
 *   la fenêtre de Git Bash (`mintty`), Node ne voit pas de terminal : le message renvoie vers PowerShell ;
 * - PR07c-D3 (24/11/2026) : la phrase se redemande juste avant de sceller. Choix de cette tranche : chaque saisie est
 *   bornée à 5 minutes (`DELAI_SAISIE_MS`, celui de l'atelier), car la commande tient le verrou pendant qu'elle attend ;
 * - le mode brut coupe l'écho et laisse arriver un collage en un seul bloc : chaque bloc se lit signe par signe, et ce
 *   qui suit la première fin de ligne est jeté ; un mode brut refusé arrête, sans repli avec écho ;
 * - tout chemin de sortie (fin de ligne, Ctrl-C, Ctrl-D, fin d'entrée, panne, délai) rétablit le terminal ; aucun message
 *   ne cite ce qui a été tapé.
 */
import { StringDecoder } from 'node:string_decoder';
import { raisonDe } from '../publieur/dossier.ts';
import { DELAI_SAISIE_MS } from '../publieur/secours.ts';
import type { Terminal } from '../publieur/secours.ts';

/** L'entrée du processus, ou un faux terminal dans les tests. */
export type Clavier = NodeJS.ReadableStream & { isTTY?: boolean; isRaw?: boolean; setRawMode?: (mode: boolean) => unknown };

/** Une saisie refusée ou interrompue : la commande sort en 2, sans rien faire de plus. */
export class SaisieInterrompue extends Error {
  readonly sortie = 2;
}

const CTRL_C = '\x03';
const CTRL_D = '\x04';
// Les touches de direction et de fonction arrivent en séquences. raccourci : une séquence coupée entre deux blocs entre dans la phrase, qui sera alors refusée ; à reprendre si cela se voit à l'essai réel.
// eslint-disable-next-line no-control-regex
const SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O[@-~])?/g;

/** D14 : à appeler avant toute lecture ; sans vrai terminal, `SaisieInterrompue`. */
export function exigerTerminal(entree: Clavier): asserts entree is Clavier & { setRawMode: (mode: boolean) => unknown } {
  if (entree.isTTY !== true || typeof entree.setRawMode !== 'function') {
    throw new SaisieInterrompue('pas de vrai terminal : la phrase secrète ne se lit qu’au clavier. Lance la commande depuis PowerShell ou Windows Terminal (pas la fenêtre de Git Bash) ; rien n’est lu');
  }
}

/** Demande la phrase sans écho et la rend ; toute interruption lève `SaisieInterrompue`, terminal rétabli. */
export async function lirePhrase(entree: Clavier, ecrire: (texte: string) => void, question: string): Promise<string> {
  exigerTerminal(entree);
  ecrire(question);
  const avant = entree.isRaw === true;
  try {
    entree.setRawMode(true);
  } catch (e) {
    throw new SaisieInterrompue(`le terminal refuse la saisie sans écho (${raisonDe(e)}) ; rien n’est lu`);
  }
  return new Promise<string>((rendre, refuser) => {
    const decodeur = new StringDecoder('utf8');
    const signes: string[] = [];
    const finir = (issue: () => void): void => {
      clearTimeout(borne);
      entree.off('data', lire);
      entree.off('end', finDEntree);
      entree.off('error', panne);
      entree.pause();
      try {
        entree.setRawMode(avant);
      } catch (e) {
        refuser(new SaisieInterrompue(`le terminal n’a pas été rétabli (${raisonDe(e)}) : ferme cette fenêtre`));
        return;
      }
      issue();
    };
    const interrompre = (motif: string): void => finir(() => refuser(new SaisieInterrompue(motif)));
    const finDEntree = (): void => interrompre('saisie interrompue : rien n’est fait');
    const panne = (e: unknown): void => interrompre(`saisie interrompue par une panne du terminal (${raisonDe(e)}) : rien n’est fait`);
    const lire = (bloc: Buffer | string): void => {
      for (const signe of decodeur.write(bloc as Buffer).replace(SEQUENCE, '')) {
        if (signe === CTRL_C || signe === CTRL_D) return finDEntree();
        if (signe === '\r' || signe === '\n') return finir(() => rendre(signes.join('')));
        if (signe === '\x7f' || signe === '\b') signes.pop();
        else if (!/\p{Cc}/u.test(signe)) signes.push(signe);
      }
    };
    const borne = setTimeout(() => interrompre('délai de 5 minutes dépassé : rien n’est fait'), DELAI_SAISIE_MS);
    entree.on('data', lire);
    entree.once('end', finDEntree);
    entree.once('error', panne);
    entree.resume();
  });
}

/** D4 : le mot « publier », au terminal seulement ; tout autre mot, la fin de saisie ou le délai valent non. */
export async function confirmerPublier(t: Pick<Terminal, 'estTerminal' | 'demander'>): Promise<boolean> {
  if (!t.estTerminal) return false;
  return (await t.demander('Tape « publier » pour envoyer, autre chose pour abandonner : '))?.trim() === 'publier';
}
