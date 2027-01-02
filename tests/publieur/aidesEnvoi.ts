/**
 * Les aides des tests de l'envoi (plan PR-07v § 7.2) : une approbation écrite comme le fera
 * `approuver` (07v-3b), et la préparation que `preparer` (07v-3b) déposera sous
 * `preparations/<nC>-<12 hex>/construit/`. Les deux sont écrites ici à la main, jamais par le code
 * testé (F6) : le `lotSha256` par `lotSha256` du catalogue, l'export par `ecrireExport`. Seul
 * `preparation.json` passe par son écrivain, `ecrirePreparation` (plan § 7.3, D55 : 07v-3a).
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonique } from '../../src/lib/catalog/canonique.ts';
import { lotSha256 } from '../../src/lib/catalog/evenements.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { creerClient } from '../../src/publieur/client.ts';
import type { Contexte } from '../../src/publieur/envoi.ts';
import { renvoyerRemise } from '../../src/publieur/remise.ts';
import { ajouterApprobation, ecrirePreparation, lireApprobations, lirePublications } from '../../src/publieur/registres.ts';
import type { LigneApprobation, Point } from '../../src/publieur/registres.ts';
import { iso, L, lot, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { SRC } from '../catalog/lignesFixture.ts';
import { portsDeTest } from './portsDeTest.ts';
import type { PortsDeTest } from './portsDeTest.ts';
import { CLE_VENUS } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

type Json = Record<string, unknown>;
const JOUR = 24 * 3_600_000;

/** La ligne `approuvee` d'un corps (sans son approbation), à l'heure `le`. */
export function approbationDe(corps: Json, le: number, plus: Json = {}): Json {
  return {
    approbationId: nouvelId('A'), type: corps.type, motif: corps.type === 'lot' ? 'publication' : corps.motif, base: corps.base, apres: corps.apres,
    lotSha256: lotSha256(corps as never), envoiId: nouvelId('E'), decision: 'approuvee', le: iso(le), expireLe: iso(le + JOUR), methode: 'ui', resume: 'Un lot de test.',
    ...plus,
  };
}

/** Le nom du dossier de préparation d'un corps : `<nC>-<12 hex du lotSha256>` (plan § 4.2.1). */
export const nomDePreparation = (corps: Json): string => `${(corps.base as { numero: number }).numero}-${lotSha256(corps as never).slice(0, 12)}`;

/** Dépose la préparation d'un corps : `lot.json` ou `complet.json`, l'export de l'arrivée, et `preparation.json` aux `rangs` donnés. */
export function deposerPreparation(dossier: string, corps: Json, arrivee: Lignes, rangs = { episodes: 0, identifiants: 0 }, caduques: number[] = []): string {
  const nom = nomDePreparation(corps);
  const construit = join(dossier, 'preparations', nom, 'construit');
  mkdirSync(construit, { recursive: true });
  writeFileSync(join(construit, `${corps.type as string}.json`), `${canonique(corps)}\n`);
  writeFileSync(join(construit, 'export.gz'), ecrireExport(arrivee).compresse);
  ecrirePreparation(dossier, nom, {
    v: 1, source: corps.source as string, type: corps.type as 'lot', motif: (corps.type === 'lot' ? 'publication' : corps.motif) as 'publication',
    depart: corps.base as Point, arrivee: corps.apres as Point, lotSha256: lotSha256(corps as never), rangs, caduques,
  });
  return nom;
}

/** Un `fetch` qui passe par `garde` : elle rend une réponse (le site n'est pas joint), lève, ou laisse passer (`undefined`). */
export type Garde = (action: string, suivant: () => Promise<Response>) => Promise<Response | undefined> | Response | undefined;
export const refus = (statut: number, corps: Record<string, unknown>): Response => new Response(JSON.stringify({ message: 'simulé', ...corps }), { status: statut });

export interface BancEnvoi {
  dossier: string;
  ports: PortsDeTest;
  /**
   * Le contexte de l'envoi : le vrai client contre le site de test, à l'horloge du site, `garde`
   * devant `fetch` ; `decalage` décale la seule horloge de l'envoi (l'expiration), jamais celle du
   * client (`emisLe`, que le site juge).
   */
  ctx(o?: { garde?: Garde; apres?: Contexte['apres']; decalage?: number }): Contexte;
  /** Une approbation d'un lot de L(0) à L(1), au départ 41, à l'heure `le` (celle du site par défaut), et sa préparation. */
  approuver(o?: { le?: number; corps?: Json; arrivee?: Lignes }): LigneApprobation;
  /** Les requêtes d'envoi que le site a vues pour cet `envoiId` : « ok applique », « refus depart »… */
  requetes(envoiId: string): string[];
  decisions(approbationId: string): string[];
  resultats(): string[];
  /** Où est l'envoi : `envois`, `faits`, ou rien. */
  lieu(envoiId: string): string;
}

/** Le banc d'un test d'envoi sur `site`, son dossier `publication/` vidé. */
export function bancEnvoi(site: SiteDeTest): BancEnvoi {
  const dossier = (site.configuration() as { conf: { dossier: string } }).conf.dossier;
  rmSync(dossier, { recursive: true, force: true });
  const ports = portsDeTest();
  return {
    dossier, ports,
    ctx(o = {}) {
      const garde = o.garde;
      const f = (async (u: string, i: RequestInit) => {
        const suivant = () => fetch(u, i);
        return (garde === undefined ? undefined : await garde(u.slice(u.lastIndexOf('/') + 1), suivant)) ?? suivant();
      }) as typeof fetch;
      const client = creerClient({ conf: site.configuration(), source: SRC, ports, horloge: () => site.horloge.maintenant(), fetch: f, ecrire: () => undefined });
      return { dossier, client, ports, cleId: CLE_VENUS, horloge: () => site.horloge.maintenant() + (o.decalage ?? 0), apres: o.apres };
    },
    approuver(o = {}) {
      const corps = o.corps ?? lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
      deposerPreparation(dossier, corps, o.arrivee ?? L(1));
      const a = approbationDe(corps, o.le ?? site.horloge.maintenant()) as LigneApprobation;
      ajouterApprobation(dossier, a);
      return a;
    },
    requetes: (id) => site.journal.filter((m) => /^\[publication\] (lot|complet) /.test(m) && m.includes(`envoi ${id}`)).map((m) => m.split(',')[0].split(' ').slice(2).join(' ')),
    decisions: (id) => lireApprobations(dossier).filter((l) => l.approbationId === id).map((l) => l.decision),
    resultats: () => lirePublications(dossier).map((l) => `${l.numero} ${l.resultat}`),
    lieu: (id) => (existsSync(join(dossier, 'envois', `${id}.json`)) ? 'envois' : existsSync(join(dossier, 'envois', 'faits', `${id}.json`)) ? 'faits' : 'absent'),
  };
}

/** Les fichiers d'un dossier, s'il existe. */
export const fichiers = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort() : []);

/**
 * Joue telle quelle la commande `renvoyer --remise --empreinte <8> --source <id>` qu'une alerte ou un remède
 * donne (F17, revue 1 de 07v-4b, R-4) : ses huit caractères passés à `renvoyerRemise`, sa source exigée égale
 * à celle du banc. Sans commande dans le texte, le test échoue en le disant.
 */
export async function jouerLaCommande(texte: string, ctx: Contexte): Promise<{ fait: boolean; texte: string; code?: number }> {
  const m = /renvoyer --remise --empreinte ([0-9a-f]{8}) --source ([a-z0-9][a-z0-9-]*)/.exec(texte);
  if (m === null) throw new Error(`aucune commande renvoyer --remise dans : ${texte}`);
  if (m[2] !== ctx.client.source) throw new Error(`la commande donne la source ${m[2]}, le banc ${ctx.client.source}`);
  return renvoyerRemise(ctx, m[1]);
}
