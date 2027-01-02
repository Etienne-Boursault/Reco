/**
 * Ce que le poste lit du site (plan PR-07c § 1.1 et § 4.2, E3 à E9 ; C8 et C9) : son client scellé, `etat`, la dernière
 * publication du registre contre le journal du site, et l'export vérifié. Rien n'est écrit ici.
 *
 * Choix qui peuvent surprendre :
 * - PR07c-D20 (24/11/2026) : la clé s'ouvre par `dechiffrerCle`, la règle de venus ; une phrase fausse refuse avant les
 *   vecteurs, et les vecteurs jouent avant toute requête scellée (§ 4.7) ;
 * - PR07c-D10 (24/11/2026) : une publication absente de l'historique alerte sans bloquer (sortie 0). « présente » et
 *   « ABSENTE » ne se disent que sur un journal lu et cohérent ; une panne ou une réponse qui se contredit donne
 *   « non vérifiée » (sortie 1, F8) ;
 * - l'heure affichée est celle de Paris, quel que soit le fuseau de la machine ; une date illisible ne s'invente pas ;
 * - F17 : l'export ne rend ses lignes qu'une fois son empreinte recalculée égale à son en-tête et à `etat`.
 */
import { Buffer } from 'node:buffer';
import type { KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { lireExport } from '../lib/catalog/exportComplet.ts';
import type { FichiersVecteurs } from '../lib/catalog/vecteurs.ts';
import type { Lignes } from '../lib/catalog/reglesPublication.ts';
import { dechiffrerCle, ErreurCle } from '../publieur/cle.ts';
import { clientDeCle, controlerVecteurs } from '../publieur/client.ts';
import type { Client } from '../publieur/client.ts';
import { raisonDe } from '../publieur/dossier.ts';
import type { Ports } from '../publieur/ports.ts';
import { derniereConfirmee, lirePublications } from '../publieur/registres.ts';
import type { Point } from '../publieur/registres.ts';
import { texteDuDefaut } from '../publieur/reponses.ts';
import type { EtatLu, Issue } from '../publieur/reponses.ts';
import { CleRefusee } from './cles.ts';
import { fichiersDuPoste } from './dossier.ts';
import type { Poste } from './dossier.ts';

export type OptionsPoste = {
  dossier: string; poste: Poste; phrase: string; ports: Ports;
  horloge?: () => number; fetch?: typeof fetch; vecteurs?: FichiersVecteurs; ecrire?: (ligne: string) => void;
};
export type EtatDuSite = { sortie: 0; etat: EtatLu; texte: string } | { sortie: 1; texte: string };
export type Derniere =
  | { statut: 'aucune'; sortie: 0 }
  | { statut: 'presente' | 'absente'; sortie: 0; texte: string }
  | { statut: 'non-verifiee'; sortie: 1; texte: string };
export type ExportVerifie =
  | { issue: 'lu'; octets: Buffer; lignes: Lignes; point: Point }
  | { issue: 'panne'; sortie: 1; texte: string }
  | { issue: 'autre-numero'; sortie: 1; numero: number; texte: string }
  | { issue: 'refus'; sortie: 2; texte: string };

const SERVICE = { ok: 'ok', degrade: 'dégradé', vide: 'vide' } as const;
const PARIS = { timeZone: 'Europe/Paris' } as const;

/** Le client scellé du poste : la clé (sortie 2), puis les vecteurs (sortie 3), avant toute requête. */
export function clientDuPoste(o: OptionsPoste): Client {
  const fichier = fichiersDuPoste(o.dossier).cle;
  let cle: KeyObject;
  try {
    cle = dechiffrerCle(readFileSync(fichier, 'utf8'), o.phrase, 'du poste');
  } catch (e) {
    throw new CleRefusee(e instanceof ErreurCle ? e.message : `${fichier} : ne se lit pas (${raisonDe(e)})`);
  }
  controlerVecteurs(o.ports, o.vecteurs);
  return clientDeCle({ ...o.poste, cle, ports: o.ports, horloge: o.horloge, fetch: o.fetch, ecrire: o.ecrire });
}

/** La cause d'une réponse qui ne confirme pas, dite pour le poste (E3, E4). */
function motifDe(i: Exclude<Issue, { conduite: 'confirmer' }>): string {
  if (i.conduite === 'defaut') return i.code === 'cle-inconnue' ? `cette clé n’est plus dans la liste du site (${texteDuDefaut(i)})` : texteDuDefaut(i);
  if (i.code === 'fenetre') return 'l’heure du poste s’écarte de plus de 5 minutes de celle du site';
  return i.conduite === 'reessayer' ? i.cause : i.code;
}

function publieeLe(iso: string | null): string {
  const d = new Date(iso ?? '');
  if (Number.isNaN(d.getTime())) return 'à une date inconnue';
  return `le ${d.toLocaleDateString('fr-FR', PARIS)} à ${d.toLocaleTimeString('fr-FR', { ...PARIS, timeStyle: 'short' })}`;
}

/** E3 à E5 : ce qui est en ligne et le service, ou la cause (sortie 1). */
export async function lireEtatDuSite(client: Pick<Client, 'etat'>): Promise<EtatDuSite> {
  const i = await client.etat();
  if (i.conduite !== 'confirmer') return { sortie: 1, texte: `Le site n’a pas donné son état : ${motifDe(i)}` };
  const { instantane: s, service } = i.valeur;
  const enLigne = s === null ? 'rien n’est servi' : `n° ${s.numero} (${s.empreinte.slice(0, 8)}), publiée ${publieeLe(s.publieLe)}`;
  return { sortie: 0, etat: i.valeur, texte: `En ligne : ${enLigne}. Service : ${SERVICE[service.etat]}.` };
}

/** E6 à E9 : la dernière publication confirmée du registre, cherchée dans le journal du site. Un registre illisible lève. */
export async function verifierDerniere(client: Pick<Client, 'journal'>, dossier: string): Promise<Derniere> {
  const c = derniereConfirmee(lirePublications(dossier));
  if (c === undefined) return { statut: 'aucune', sortie: 0 };
  const debut = `Ta dernière publication (n° ${c.numero}) : `;
  const nonVerifiee = (motif: string): Derniere => ({ statut: 'non-verifiee', sortie: 1, texte: `${debut}non vérifiée : le journal du site ne répond pas (${motif})` });
  const absente = (precision: string): Derniere => ({
    statut: 'absente', sortie: 0, texte: `${debut}ABSENTE de l’historique du site${precision} : pour la republier : reco-poste revenir ${c.numero} --export <chemin>`,
  });
  const i = await client.journal(c.numero - 1);
  if (i.conduite !== 'confirmer') return nonVerifiee(motifDe(i));
  const [p] = i.valeur.publications;
  if (p === undefined ? i.valeur.suite : p.numero < c.numero || p.apres.numero !== p.numero) return nonVerifiee('sa réponse se contredit');
  if (p === undefined || p.numero > c.numero) return absente('');
  if (p.apres.empreinte !== c.empreinte) return absente(' (son n° y porte une autre empreinte)');
  return { statut: 'presente', sortie: 0, texte: `${debut}présente dans l’historique du site.` };
}

/** C8 et C9 : l'export en ligne, rendu seulement si son empreinte recalculée égale son en-tête et `attendu` (celui d'`etat`). */
export async function lireExportVerifie(client: Pick<Client, 'export'>, attendu: Point): Promise<ExportVerifie> {
  const i = await client.export();
  if (i.conduite !== 'confirmer') return { issue: 'panne', sortie: 1, texte: `l’export du site ne répond pas (${motifDe(i)})` };
  const { octets, numero, empreinte } = i.valeur;
  if (numero !== attendu.numero) return { issue: 'autre-numero', sortie: 1, numero, texte: `le site est passé au n° ${numero} pendant la lecture (n° ${attendu.numero} attendu)` };
  const lu = lireExport(octets);
  // Les problèmes de `lireExport` citent le contenu du site : recopiés, ses caractères de contrôle commanderaient le terminal.
  if (lu.lignes === undefined) return { issue: 'refus', sortie: 2, texte: 'l’export du site est illisible' };
  if (lu.empreinte !== empreinte || empreinte !== attendu.empreinte) return { issue: 'refus', sortie: 2, texte: 'l’export du site ne correspond pas à son empreinte' };
  return { issue: 'lu', octets, lignes: lu.lignes, point: attendu };
}
