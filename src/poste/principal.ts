/**
 * L'entrée de l'outil du poste, `reco-poste` (plan PR-07c § 1.1 et § 2.3, tranche 11) : `cle creer --id <id> --url <origine>
 * --source <source>`, `etat`, `corriger <fichier>`, `revenir <numero> [--export <fichier>]`. Lancée par `bin/reco-poste`
 * (`node bin/reco-poste <commande>`) ; chaque commande écrit son propre texte sur la sortie, et rend son code.
 *
 * Codes de sortie, communs aux quatre commandes (§ 1.1) : 0 fait ou rien à faire ; 1 panne, issue inconnue, ou refus du
 * site une fois l'envoi parti (dont `vignettes-absentes`, PR10-D13), le texte disant le remède, le plus souvent relancer
 * la même commande ; 2 refus avant tout envoi, rien n'est parti (une faute d'usage, `RECO_POSTE_DOSSIER` faux, pas de terminal, la phrase, le
 * verrou tenu, une clé refusée) ; 3 les vecteurs ne se rejouent pas.
 *
 * Choix qui peuvent surprendre (tranche 11, 24/11/2026) :
 * - la phrase secrète ne passe que par la saisie sans écho (`saisie.ts`) : `--phrase`, où qu'il soit, est refusé par son
 *   propre texte avant toute autre lecture, et aucune variable d'environnement n'est lue pour elle ;
 * - rien de ce qui vient d'un argument ou d'une exception ne s'écrit tel quel (`visible`) : une commande inconnue n'est pas
 *   redite (une phrase collée au mauvais endroit en serait le premier mot), une option inconnue l'est par son seul nom, sans
 *   ce qui suit `=` ;
 * - C2-3 : le port d'alertes du poste n'écrit qu'au journal d'erreurs (la sortie d'erreur), jamais au salon ; ses compteurs
 *   sont ceux de l'atelier, sous le dossier du poste (`portCompteurs`), que seules la vérification et la remise de l'atelier
 *   font monter ;
 * - une exception inattendue sort en 1 (« relancer »), avec son nom et son message neutralisés, jamais en 0 (F4) ;
 * - le lecteur d'arguments n'est pas celui de l'atelier (`publieur/principal.ts`) : celui-ci redit les arguments tels quels,
 *   et sa table porte les commandes de venus.
 */
import type { FichiersVecteurs } from '../lib/catalog/vecteurs.ts';
import { portCompteurs } from '../publieur/blocages.ts';
import { ErreurCle } from '../publieur/cle.ts';
import { ErreurVecteurs } from '../publieur/client.ts';
import { ErreurDossier } from '../publieur/dossier.ts';
import type { Ports } from '../publieur/ports.ts';
import { terminalDe } from '../publieur/secours.ts';
import { CleRefusee, creerCle } from './cles.ts';
import type { OperationsCle } from './cles.ts';
import { visible } from './correction.ts';
import { corriger } from './corriger.ts';
import { dossierDuPoste, VerrouTenu } from './dossier.ts';
import type { Saisie } from './publication.ts';
import { commandeEtat } from './reprise.ts';
import { revenir } from './revenir.ts';
import { SaisieInterrompue } from './saisie.ts';
import type { Clavier } from './saisie.ts';

/** Le processus (`bin/reco-poste`), ou les tests : le terminal de « publier », l'horloge, le site, les vecteurs, les ports, la clé. */
export interface DependancesPoste {
  env: Readonly<Record<string, string | undefined>>; entree: Clavier; ecrire: (texte: string) => void; erreur: (ligne: string) => void;
  terminal?: Saisie['terminal']; horloge?: () => number; fetch?: typeof fetch; vecteurs?: FichiersVecteurs; ports?: Ports; operations?: Partial<OperationsCle>;
}

const USAGE = 'usage : reco-poste cle creer --id <id> --url <origine du site> --source <source> | etat | corriger <fichier> | revenir <numero> [--export <fichier>] ; la phrase secrète se tape à l’invite, jamais en argument';
const EN_ARGUMENT = 'la phrase secrète ne passe jamais par un argument : elle se tape à l’invite, sans écho ; rien n’est lu';
/** Chaque commande : le nom de son argument (aucun sans lui), ses options exigées, puis ses facultatives. */
const COMMANDES: Readonly<Record<string, { argument?: string; options: readonly string[]; facultatives?: readonly string[] }>> = {
  'cle creer': { options: ['--id', '--url', '--source'] },
  etat: { options: [] },
  corriger: { argument: 'fichier', options: [] },
  revenir: { argument: 'numero', options: [], facultatives: ['--export'] },
};
type Lu = { nom: string; argument: string; options: Record<string, string> };

/** Les arguments jugés, ou la faute d'usage. */
function lire(args: readonly string[]): Lu | { faute: string } {
  if (args.some((a) => a === '--phrase' || a.startsWith('--phrase='))) return { faute: EN_ARGUMENT };
  if (args.length === 0) return { faute: 'une commande attendue' };
  const n = args[0] === 'cle' && args[1] === 'creer' ? 2 : 1;
  const nom = args.slice(0, n).join(' ');
  const c = COMMANDES[nom];
  if (c === undefined) return { faute: 'commande inconnue' };
  const admises = [...c.options, ...(c.facultatives ?? [])];
  const options: Record<string, string> = {};
  const positionnels: string[] = [];
  for (let i = n; i < args.length; i += 1) {
    const a = args[i];
    if (!a.startsWith('--')) positionnels.push(a);
    else if (!admises.includes(a)) return { faute: `${nom} : option inconnue ${visible(a.split('=')[0])}` };
    else if (options[a] !== undefined) return { faute: `${nom} : ${a} donnée deux fois` };
    else if (i + 1 >= args.length) return { faute: `${nom} : ${a} sans valeur` };
    else options[a] = args[(i += 1)];
  }
  if (c.argument === undefined && positionnels.length > 0) return { faute: `${nom} : aucun argument attendu` };
  if (c.argument !== undefined && positionnels.length !== 1) return { faute: `${nom} : un seul argument <${c.argument}> attendu` };
  const manque = c.options.find((o) => options[o] === undefined);
  if (manque !== undefined) return { faute: `${nom} : ${manque} attendue` };
  return { nom, argument: positionnels[0] ?? '', options };
}

/** C2-3 : l'alerte au journal d'erreurs seulement ; les compteurs de l'atelier sous le dossier du poste. */
const portsDuPoste = (dossier: string, erreur: (ligne: string) => void): Ports => ({
  alertes: { signaler: (cause, texte) => (erreur(`alerte ${visible(cause)} : ${visible(texte)}`), true) },
  compteurs: portCompteurs(dossier),
});

/** Lance la commande `args` ; rend le code de sortie. */
export async function principal(args: readonly string[], dep: DependancesPoste): Promise<number> {
  const lu = lire(args);
  if ('faute' in lu) {
    dep.erreur(`${lu.faute} ; ${USAGE}`);
    return 2;
  }
  let dossier: string;
  try {
    dossier = dossierDuPoste(dep.env);
  } catch (e) {
    dep.erreur(visible((e as Error).message));
    return 2;
  }
  const horloge = dep.horloge ?? Date.now;
  const o = { dossier, horloge, fetch: dep.fetch, vecteurs: dep.vecteurs, ecrire: dep.erreur, ports: dep.ports ?? portsDuPoste(dossier, dep.erreur) };
  const s: Saisie = { entree: dep.entree, ecrire: dep.ecrire, terminal: dep.terminal ?? terminalDe(dep.entree, dep.ecrire) };
  try {
    if (lu.nom === 'etat') return await commandeEtat(o, s);
    if (lu.nom === 'corriger') return await corriger(lu.argument, o, s);
    if (lu.nom === 'revenir') return await revenir(lu.argument, o, s, lu.options['--export']);
    const poste = { cleId: lu.options['--id'], url: lu.options['--url'], source: lu.options['--source'] };
    await creerCle({ dossier, poste, entree: dep.entree, ecrire: dep.ecrire, horloge }, dep.operations);
    return 0;
  } catch (e) {
    const code = e instanceof ErreurVecteurs ? 3 : e instanceof CleRefusee || e instanceof VerrouTenu || e instanceof SaisieInterrompue ? 2 : e instanceof ErreurDossier || e instanceof ErreurCle ? 1 : undefined;
    if (code !== undefined) dep.erreur(visible((e as Error).message));
    else dep.erreur(`panne inattendue (${visible(e instanceof Error ? `${e.name} : ${e.message}` : String(e))}) : relance la même commande`);
    return code ?? 1;
  }
}
