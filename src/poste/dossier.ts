/**
 * Le dossier du poste (plan PR-07c § 2.4) : où il vit, `poste.json` (l'adresse du site, l'identifiant de la clé, la
 * source ; rien de secret) et le verrou qui ne laisse tourner qu'une commande à la fois.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D13 (24/11/2026) : le verrou est un fichier créé en exclusif, avec le PID et la date, et il n'est **jamais
 *   repris seul**, même si son PID semble mort : deux commandes pourraient s'effacer leur verrou, et un PID recyclé
 *   tromperait l'outil. Trouvé, il fait refuser la commande (sortie 2), avec le fichier, son PID et la marche à suivre ;
 * - une pose coupée en pleine écriture laisse un verrou vide : il refuse aussi, « PID illisible », sans jamais recopier
 *   le contenu du fichier à l'écran ;
 * - rendre le verrou n'efface que le sien : après un effacement à la main, une autre commande a pu en poser un.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { canonique } from '../lib/catalog/canonique.ts';
import { FORMATS } from '../lib/catalog/formes.ts';
import { chemin as cheminAbsolu, origine } from '../publieur/configuration.ts';
import { ecrireJson, effacerFichier, ErreurDossier, lireJson, raisonDe } from '../publieur/dossier.ts';

/** Un verrou tenu par une autre commande (ou resté après elle) : la commande sort en 2. */
export class VerrouTenu extends ErreurDossier {
  readonly sortie = 2;
}

// F2 : la règle de l'atelier, et la valeur écrite est déjà sa forme canonique.
export const estOrigine = (v: string): boolean => origine(v) === v;

const SCHEMA_POSTE = z.strictObject({
  url: z.string().refine(estOrigine),
  cleId: z.string().regex(FORMATS.source),
  source: z.string().regex(FORMATS.source),
});
export type Poste = z.infer<typeof SCHEMA_POSTE>;

const SCHEMA_VERROU = z.strictObject({
  depuis: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  pid: z.number().int().positive(),
});

/** `RECO_POSTE_DOSSIER` (un chemin absolu), sinon `~/.reco-poste`. */
export function dossierDuPoste(env: Readonly<Record<string, string | undefined>>, accueil: string = homedir()): string {
  const v = env.RECO_POSTE_DOSSIER;
  if (v === undefined || v === '') return join(accueil, '.reco-poste');
  const juge = cheminAbsolu(v);
  if ('motif' in juge) throw new ErreurDossier(`RECO_POSTE_DOSSIER : ${juge.motif}`);
  return juge.valeur;
}

/** Les trois fichiers propres au poste ; le reste du dossier suit `chemins` de l'atelier. */
export const fichiersDuPoste = (d: string) => ({ cle: join(d, 'cle.pem'), poste: join(d, 'poste.json'), verrou: join(d, '.verrou') });

export const lirePoste = (d: string): Poste => lireJson(fichiersDuPoste(d).poste, SCHEMA_POSTE, 'poste.json');

/** Écrit `poste.json` d'un coup ; une valeur hors de sa forme n'écrit rien. */
export function ecrirePoste(d: string, poste: Poste): void {
  const lu = SCHEMA_POSTE.safeParse(poste);
  if (!lu.success) throw new ErreurDossier('poste.json : une valeur hors de sa forme ; rien n’est écrit');
  ecrireJson(fichiersDuPoste(d).poste, lu.data);
}

/** Qui tient le verrou, pour le message. L'erreur de `JSON.parse` cite le fichier : elle n'est pas reprise. */
function quiTient(f: string): string {
  try {
    const v = SCHEMA_VERROU.parse(JSON.parse(readFileSync(f, 'utf8')));
    return `PID ${v.pid}, depuis ${v.depuis}`;
  } catch {
    return 'PID illisible';
  }
}

/** Pose le verrou et rend la fonction qui le retire ; déjà posé : `VerrouTenu`, et le fichier reste intact (D13). */
export function prendreVerrou(d: string, horloge: () => number, pid: number = process.pid): () => void {
  const verrou = fichiersDuPoste(d).verrou;
  const contenu = `${canonique({ depuis: new Date(horloge()).toISOString(), pid })}\n`;
  try {
    mkdirSync(d, { recursive: true });
    writeFileSync(verrou, contenu, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST' && existsSync(verrou)) {
      throw new VerrouTenu(`une commande tient le verrou : ${verrou} (${quiTient(verrou)}). Vérifie qu’aucune commande reco-poste ne tourne, efface ce fichier, puis relance`);
    }
    throw new ErreurDossier(`${verrou} : le verrou ne se pose pas (${raisonDe(e)})`);
  }
  return () => {
    if (existsSync(verrou) && readFileSync(verrou, 'utf8') === contenu) effacerFichier(verrou);
  };
}
