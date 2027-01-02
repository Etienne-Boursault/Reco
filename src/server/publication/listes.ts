/**
 * Les listes d'écoute et SensCritique que le site sert (plan PR-LISTES, L-6 et la table du
 * démarrage au § 4 ; 31/12/2026) : `{ listes, sha256 }` en mémoire, figé, ou `null`.
 * `lancement.ts` le crée pour une source `base` ; `serveur.mjs` le lit une fois par requête ;
 * la route `listes` passe par `deposer`.
 *
 * Choix qui peuvent surprendre :
 * - la copie `<données>/listes.json` est lue d'un coup à la création, pour être servie dès la
 *   première requête ; elle porte `{ sha256, contenu }`, le texte reçu et son empreinte, contrôlés
 *   comme une ligne de la base ;
 * - la base se lit après la migration (`publicationsPermises()`, comme `purges.ts`), puis chaque
 *   minute pour un autre processus : le SHA-256 d'abord, le contenu seulement s'il diffère ;
 * - base injoignable, sans ligne ou à la ligne refusée : ce qui est servi reste, et rien n'est
 *   écrit en base (venus redépose : `etat` rend `null`, L-9) ;
 * - dépôt et relecture passent l'un après l'autre : sinon une relecture commencée avant un dépôt
 *   remettrait l'ancienne valeur ;
 * - le journal dit un changement d'état, jamais la même ligne chaque minute.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { figer } from '../../lib/catalog/gel.ts';
import type { Listes } from '../../lib/listes/schema.ts';
import { avecConnexion, ErreurBase } from '../bdd/connexion.ts';
import type { Base } from '../bdd/connexion.ts';
import { dossierDonnees, ecrireAtomique } from '../catalogue/donneesSite.ts';
import type { OptionsDonnees } from '../catalogue/donneesSite.ts';
import { NOUVEL_ESSAI } from '../catalogue/service.ts';
import type { Journal, Minuteries } from '../catalogue/service.ts';
import { LIRE_SHA_LISTES, texteDesListes } from './depot.ts';
import { signaler } from './routes.ts';

export const RELECTURE_LISTES = 60_000;
const LIRE_LISTES = 'SELECT sha256, contenu FROM listes WHERE source_id = ?';

/** Des listes contrôlées : le texte reçu, son SHA-256, l'objet au schéma. */
export interface VersionListes { sha256: string; texte: string; listes: Listes }
/** Ce qu'une requête capture. */
export interface ListesServies { readonly listes: Listes; readonly sha256: string }

export interface ServiceListes {
  capture(): ListesServies | null;
  /** À la suite des relectures : `ecrire` la base, puis la mémoire, puis la copie. Si `ecrire` lève, rien ne change. */
  deposer<T>(ecrire: () => Promise<T>, version: VersionListes): Promise<T>;
  arreter(): void;
}

export interface OptionsServiceListes {
  base: Base;
  source: string;
  donnees: OptionsDonnees;
  service: { publicationsPermises(): boolean };
  minuteries: Minuteries;
  journal: Journal;
}

const court = (sha256: string): string => sha256.slice(0, 8);

/** Un contenu de la base ou de la copie, s'il a le SHA-256 annoncé et le schéma ; sinon le motif du refus. */
function controler(contenu: unknown, sha256: unknown): VersionListes | 'sha256' | 'schema' {
  const octets = Buffer.from(String(contenu), 'utf8');
  const calcule = createHash('sha256').update(octets).digest('hex');
  if (calcule !== sha256) return 'sha256';
  const lu = texteDesListes(octets);
  return lu === undefined ? 'schema' : { sha256: calcule, ...lu };
}

/** La copie locale : ses listes, `undefined` si elle manque, sinon le motif qui la rend illisible. */
function lireCopieListes(chemin: string): VersionListes | string | undefined {
  let texte: string;
  try {
    texte = readFileSync(chemin, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? undefined : String(code);
  }
  try {
    const { contenu, sha256 } = JSON.parse(texte) as { contenu?: unknown; sha256?: unknown };
    return controler(contenu, sha256);
  } catch {
    // Pas du JSON, ou `null` : le message citerait le contenu lu.
    return 'pas du JSON';
  }
}

/** La copie locale, son chemin et son texte : partagés avec le rendu (`scripts/rendre-catalogue.ts`). */
export const cheminCopieListes = (env: OptionsDonnees['env']): string => join(dossierDonnees(env), 'listes.json');
export const texteCopieListes = (sha256: string, contenu: string): string => JSON.stringify({ sha256, contenu });

export function creerServiceListes(o: OptionsServiceListes): ServiceListes {
  const chemin = cheminCopieListes(o.donnees.env);
  let servi: { texte: string; vue: ListesServies } | null = null;
  let dite: string | undefined;
  let copieEnPanne = false;
  let arrete = false;
  let annuler!: () => void;
  let file: Promise<unknown> = Promise.resolve();

  function exclusif<T>(fn: () => Promise<T>): Promise<T> {
    const suite = file.then(fn);
    file = suite.catch(() => undefined);
    return suite;
  }
  const adopter = (v: VersionListes): void => {
    servi = { texte: v.texte, vue: figer({ listes: v.listes, sha256: v.sha256 }) };
  };
  /** Une ligne quand l'état ou la version servie change. */
  function dire(etat: string): void {
    const ligne = `[listes] ${etat} ; ${servi ? `servies : ${court(servi.vue.sha256)}` : 'aucune liste servie'}`;
    if (ligne === dite) return;
    o.journal.info(ligne);
    dite = ligne;
  }

  /** La copie refaite si elle diffère de ce qui est servi ; son échec ne fait échouer ni un dépôt ni un tour. */
  async function copier(): Promise<void> {
    const { texte, vue } = servi as NonNullable<typeof servi>;
    const voulu = texteCopieListes(vue.sha256, texte);
    try {
      // Absente ou illisible : elle se réécrit, et c'est l'échec de l'écriture qui se dit.
      if ((await readFile(chemin, 'utf8').catch(() => undefined)) !== voulu) await ecrireAtomique(chemin, Buffer.from(voulu), o.donnees);
      copieEnPanne = false;
    } catch (e) {
      if (!copieEnPanne) signaler(o.journal, '[listes] la copie locale ne s’écrit pas', e);
      copieEnPanne = true;
    }
  }

  /** Un tour : le délai du suivant. */
  async function relire(): Promise<number> {
    if (!o.service.publicationsPermises()) {
      dire('la base n’est pas encore prête');
      return NOUVEL_ESSAI;
    }
    return exclusif(async () => {
      let ligne;
      try {
        ligne = await avecConnexion(o.base, async (s) => {
          const [tete] = await s.requete(LIRE_SHA_LISTES, [o.source]);
          if (tete === undefined || tete.sha256 === servi?.vue.sha256) return tete;
          const [entiere] = await s.requete(LIRE_LISTES, [o.source]);
          return entiere;
        });
      } catch (e) {
        if (!(e instanceof ErreurBase)) throw e;
        if (!arrete) dire(`la base ne se lit pas (${e.message})`);
        return NOUVEL_ESSAI;
      }
      if (arrete) return RELECTURE_LISTES;
      if (ligne === undefined) {
        dire('aucune ligne dans la base');
        return RELECTURE_LISTES;
      }
      if (ligne.sha256 !== servi?.vue.sha256) {
        const v = controler(ligne.contenu, ligne.sha256);
        if (typeof v === 'string') {
          dire(`ligne de la base refusée (${v})`);
          return RELECTURE_LISTES;
        }
        adopter(v);
      }
      dire('lues dans la base');
      await copier();
      return RELECTURE_LISTES;
    });
  }

  function planifier(ms: number): void {
    annuler = o.minuteries.planifier(ms, async () => {
      let suivant = RELECTURE_LISTES;
      try {
        suivant = await relire();
      } catch (e) {
        // Un rejet non tenu arrêterait le processus : le défaut au journal, une fois, et le tour suivant.
        const defaut = '[listes] erreur inattendue de la relecture';
        if (dite !== defaut) signaler(o.journal, defaut, e);
        dite = defaut;
      }
      if (!arrete) planifier(suivant);
    });
  }

  const copie = lireCopieListes(chemin);
  if (typeof copie === 'string') o.journal.info(`[listes] copie locale illisible (${copie})`);
  else if (copie !== undefined) {
    adopter(copie);
    o.journal.info(`[listes] copie locale servie : ${court(copie.sha256)}`);
  }
  planifier(0);

  return {
    capture: () => servi?.vue ?? null,
    deposer: (ecrire, version) => exclusif(async () => {
      const rendu = await ecrire();
      adopter(version);
      await copier();
      return rendu;
    }),
    arreter() {
      arrete = true;
      annuler();
    },
  };
}
