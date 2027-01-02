/**
 * Ce que les pages `/bord` lisent sur le disque : le dernier résumé reçu de la
 * chaîne et les clics d'Étienne (BORD B V2, 7/12/2026, Q8 A : le bord répond
 * avant la bascule du catalogue ; le résumé arrive par `POST /api/bord/resume`).
 *
 * Aucune lecture n'est refaite ici : `lireResumeGarde` (revalide le résumé) et
 * `lire` (les clics) sont celles que les adresses d'envoi et de clic utilisent,
 * et le choix des signalements est celui de `/api/bord` (`choisirEnAttente`).
 *
 * F22 : un fichier absent ou illisible se dit « inconnu », jamais « vide » ni
 * « aucun » ; la page ne peut donc pas confondre « rien reçu » avec « rien à faire ».
 *
 * PANNE DU DISQUE (écart à la V1, 7/12/2026) : `lireResumeGarde` et `lire`
 * relancent une erreur de `node:fs` (droit refusé, dossier à la place du
 * fichier) ; ici elle se dit « inconnu », avec une ligne de journal (F4), et
 * rien n'est écrit. Un défaut du code (autre qu'une panne, voir `estPanneDuDisque`)
 * remonte : la page répond 500.
 *
 * PÉRIMÉ : au-delà de 2 h 30 sans nouvel envoi (la chaîne passe toutes les 2 h
 * au plus), les données restent affichées mais la page les dit périmées.
 *
 * Les clics en cours (`gestesEnCours`, `etatDuClic`, `empechementDuClic`) vivent
 * dans `lecture-clics.ts`.
 */
import { t } from '../../i18n';
import { sourcesDisponibles } from '../audience/agregat';
import { agregerVisite } from '../audience/agregat-visite';
import type { AgregatVisite, ClasseDemandee } from '../audience/agregat-visite';
import { listReports, listSourcesWithReports } from '../reports/storage';
import { lire as lireActions } from './actions.mjs';
import { CLASSES_PAR_QUI, ONGLETS } from './onglets.mjs';
import { estPanneDuDisque } from './requete.mjs';
import { lireResumeGarde } from './resume-garde.mjs';
import { choisirEnAttente, duDossier } from './resume';

/** Âge au-delà duquel un résumé est dit périmé. */
export const PERIME_APRES_MS = 150 * 60 * 1000;

/** Les cinq onglets, dans l'ordre d'affichage : clé, adresse (celle des clics) et nom. */
export const ONGLETS_BORD: { cle: string; chemin: string; libelle: string }[] = [
  { cle: 'general', libelle: 'Général' },
  { cle: 'audience', libelle: 'Audience' },
  { cle: 'a-faire', libelle: 'À faire' },
  { cle: 'episode', libelle: 'Épisode et réseaux' },
  { cle: 'coulisses', libelle: 'Coulisses' },
].map((o) => ({ ...o, chemin: ONGLETS[o.cle as keyof typeof ONGLETS] }));

/** L'onglet d'un morceau d'adresse (`undefined` = `/bord`), ou `null` s'il n'existe pas. */
export function ongletDe(morceau: string | undefined) {
  const chemin = morceau ? `/bord/${morceau}` : '/bord';
  return ONGLETS_BORD.find((o) => o.chemin === chemin) ?? null;
}

/** Le résumé reçu : jamais « vide ». `raison` distingue « rien reçu », « illisible » et « le disque ne répond pas ». */
export type EtatResume =
  | { etat: 'inconnu'; raison: 'absent' | 'illisible' | 'panne' }
  | { etat: 'recu'; resume: any; genere: string; perime: boolean };

/** Les titres que la chaîne joint au résumé (Q8 A, 7/12/2026) : `pages` pour l'Audience, `recos` pour À faire. */
export type TitresDuResume = {
  pages: { chemin: string; titre: string }[];
  recos: { source: string; id: string; titre: string; page: string | null }[];
};

/** Les titres du résumé lu ; `null` sans résumé lu ou sans la brique (facultative). */
export const titresDuResume = (resume: EtatResume): TitresDuResume | null => (resume.etat === 'recu' ? resume.resume.titres ?? null : null);

/** Lit un fichier du bord : une panne du disque se journalise (F4) et rend `repli` ; un défaut du code remonte. */
function lireSansPanne<T, R>(lecture: () => T, quoi: string, repli: R): T | R {
  try {
    return lecture();
  } catch (err: any) {
    if (!estPanneDuDisque(err)) throw err;
    console.error(`[bord] ${quoi} : lecture impossible (${err.code}, ${err.syscall})`);
    return repli;
  }
}

export function lireTableau(racine: string, maintenant: Date = new Date()) {
  const garde: { etat: string; resume?: any } = lireSansPanne(() => lireResumeGarde(racine), 'résumé gardé', { etat: 'panne' });
  let resume: EtatResume;
  if (garde.etat === 'ok' && garde.resume) {
    const { genere } = garde.resume as { genere: string };
    resume = { etat: 'recu', resume: garde.resume, genere, perime: maintenant.getTime() - Date.parse(genere) > PERIME_APRES_MS };
  } else {
    resume = { etat: 'inconnu', raison: garde.etat === 'inconnu' ? 'illisible' : (garde.etat as 'absent' | 'panne') };
  }
  return { resume, actions: lireSansPanne(() => lireActions(racine), 'clics', { etat: 'inconnu' as const }) };
}

// --- Ce que les onglets Général et Coulisses disent du résumé --------------------------------
// Fonctions pures : rien de ce qui vit dans un `.astro` n'est mesuré par la couverture.

/** « 4/12 à 20 h 05 », à l'heure de Paris. */
export function quand(iso: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris',
    }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `${Number(p.day)}/${Number(p.month)} à ${Number(p.hour)} h ${p.minute}`; // « 04/12 » → « 4/12 » (fr-FR pose le zéro)
}

/** « + 1 autre lien mort », « + 2 autres liens morts » : « autre » et le nom s'accordent avec `n`. */
export function plusDAutres(n: number, singulier = '', pluriel = singulier): string {
  const nom = n > 1 ? pluriel : singulier;
  return `+ ${n} ${n > 1 ? 'autres' : 'autre'}${nom ? ` ${nom}` : ''}`;
}

/** « mer. 2 déc. », pour un jour `AAAA-MM-JJ` (un jour civil, sans fuseau). */
export function jourCourt(jour: string): string {
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${jour}T00:00:00Z`));
}

/** « 4 min 37 s » ou « 12 s » entre deux instants ; `null` si la fin précède le début. */
export function duree(debut: string, fin: string): string | null {
  const s = Math.round((Date.parse(fin) - Date.parse(debut)) / 1000);
  if (!(s >= 0)) return null;
  return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`;
}

/** Les coûts d'une fenêtre : « 3,14 $ · 120 appels », ou `null` (inconnu) ; les appels sans prix sont dits. */
export function coutsDits(fenetre: { appels: number; connu: { devise: string; montant: string }[] | null; inconnus: number } | null): string | null {
  if (!fenetre || !fenetre.connu) return null;
  const sommes = fenetre.connu.map(({ devise, montant }) => `${Number(montant).toFixed(2).replace('.', ',')} ${devise === 'USD' ? '$' : devise}`);
  const sansPrix = fenetre.inconnus > 0 ? ` (dont ${fenetre.inconnus} sans prix connu)` : '';
  return `${sommes.length ? sommes.join(' + ') : '0 $'} · ${fenetre.appels} appel${fenetre.appels > 1 ? 's' : ''}${sansPrix}`;
}

/** Les conclusions d'une course GitHub qui ne sont ni une réussite ni un échec : annulée, sautée, neutre. */
const NEUTRES: Record<string, string> = { cancelled: 'annulé', skipped: 'sauté', neutral: 'neutre' };
const ECHECS: Record<string, string> = {
  failure: 'échec', timed_out: 'délai dépassé', startup_failure: 'échec au démarrage', action_required: 'action requise', stale: 'périmé',
};

/** Une course dite pour ce qu'elle est : « ✓ réussi », « ✕ échec » (ou sa cause), « – annulé » (sauté, neutre : pas un échec). `mot` : le mot seul. */
export function conclusionDite(conclusion: string): { classe: 'ok' | 'ko' | 'neutre'; libelle: string; mot: string } {
  if (conclusion === 'success') return { classe: 'ok', libelle: '✓ réussi', mot: 'réussi' };
  if (Object.hasOwn(NEUTRES, conclusion)) return { classe: 'neutre', libelle: `– ${NEUTRES[conclusion]}`, mot: NEUTRES[conclusion] };
  const mot = Object.hasOwn(ECHECS, conclusion) ? ECHECS[conclusion] : conclusion;
  return { classe: 'ko', libelle: `✕ ${mot}`, mot };
}

type Course = { conclusion: string; date: string } | null;

/** Contrôles et déploiement ensemble (bloc Coulisses de Général) : `null` si l'un des deux manque ; un échec l'emporte sur un « annulé ». */
export function controlesDits(ci: Course, deploiement: Course): { classe: 'ok' | 'ko' | 'neutre'; libelle: string } | null {
  if (!ci || !deploiement) return null;
  const courses: [string, NonNullable<Course>][] = [['contrôles', ci], ['déploiement', deploiement]];
  if (courses.some(([, c]) => conclusionDite(c.conclusion).classe === 'ko')) return { classe: 'ko', libelle: '✕ échec' };
  const neutres = courses.filter(([, c]) => conclusionDite(c.conclusion).classe === 'neutre').map(([nom, c]) => `${nom} : ${NEUTRES[c.conclusion]}`);
  return neutres.length ? { classe: 'neutre', libelle: `– ${neutres.join(' · ')}` } : { classe: 'ok', libelle: '✓' };
}

/**
 * `ok` : tout est vu et bon ; `ko` : un échec connu ; `inconnu` : une partie manque, ou une course est annulée,
 * sautée ou neutre (ni un échec ni une réussite : jamais « tout va bien » sans l'avoir lue).
 */
export function etatMarche(resume: any): 'ok' | 'ko' | 'inconnu' {
  const { passages, systeme, envoi } = resume;
  const ci = systeme?.github.ci ?? null;
  const dep = systeme?.github.deploiement ?? null;
  const dernier = passages?.liste[0] ?? null;
  if (dernier?.echecs.length || (ci && conclusionDite(ci.conclusion).classe === 'ko') || (dep && conclusionDite(dep.conclusion).classe === 'ko')
    || envoi?.etat === 'refuse' || envoi?.etat === 'panne') return 'ko';
  return dernier && ci?.conclusion === 'success' && dep?.conclusion === 'success' && envoi?.etat === 'ok' ? 'ok' : 'inconnu';
}

/**
 * Un signalement en attente tel que la page le dit. Ni le nom ni l'adresse du visiteur n'y passent : ils
 * ne sont pas copiés ici, donc aucune page ne peut les rendre par mégarde (décision du 2026-12-02). Le titre
 * de la reco vient du résumé (`resume.titres.recos`, Q8 A), par `fiches-signalements.ts`.
 */
export type SignalementAffiche = {
  id: string; source: string; recoId: string; categorie: string; date: string | null; message: string;
};

/** `liste` : les plus récents, au plus `SIGNALEMENTS_LISTES` ; `reste` : combien d'autres attendent (F23). */
export type Signalements = { etat: 'lu'; attente: number; liste: SignalementAffiche[]; reste: number } | { etat: 'inconnu' };

const CATEGORIES: Record<string, string> = {
  error: t('report.admin.cat.error'),
  'broken-link': t('report.admin.cat.brokenLink'),
  inappropriate: t('report.admin.cat.inappropriate'),
  suggestion: t('report.admin.cat.suggestion'),
};
const texte = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Les signalements des visiteurs en attente, lus par le site lui-même, du plus récent au plus ancien, choisis
 * par `choisirEnAttente` comme pour `/api/bord` (F2 : la chaîne titre exactement ceux que la page liste) ; un
 * fichier sauté dit « inconnu » pour le tout (F22) : le compte ne serait qu'un plancher qu'on prendrait pour
 * le total.
 */
export function lireSignalementsEnAttente(racine: string): Signalements {
  try {
    const sautes: string[] = [];
    const tous = listSourcesWithReports(racine).flatMap((s) => duDossier(s, listReports(s, { cwd: racine, sautes })));
    if (sautes.length > 0) {
      console.error('[bord] signalements sautés :', sautes);
      return { etat: 'inconnu' };
    }
    const { total, liste } = choisirEnAttente(tous);
    const affiches = liste.map((r): SignalementAffiche => ({
      id: texte(r.id), source: r.sourceId, recoId: texte(r.recoId),
      categorie: Object.hasOwn(CATEGORIES, r.category) ? CATEGORIES[r.category] : 'type inconnu',
      date: Number.isNaN(Date.parse(r.submittedAt)) ? null : quand(r.submittedAt),
      message: texte(r.details),
    }));
    return { etat: 'lu', attente: total, liste: affiches, reste: total - affiches.length };
  } catch (e) {
    console.error('[bord] signalements illisibles :', e);
    return { etat: 'inconnu' };
  }
}

export type AudienceCourte = { etat: 'lu'; agregat: AgregatVisite } | { etat: 'inconnu' };

/** Qui compte l'onglet Audience : la valeur de `?qui=` (la liste d'`onglets.mjs`, F2). */
export type Qui = keyof typeof CLASSES_PAR_QUI;

/** L'audience des 7 derniers jours (même porte que l'onglet Audience) ; les confirmés par défaut. */
export function lireAudienceCourte(racine: string, hoteDuSite: string | null, aujourdhui: Date = new Date(), qui: Qui = 'confirmes'): AudienceCourte {
  try {
    const sourceId = sourcesDisponibles(racine);
    return { etat: 'lu', agregat: agregerVisite({ racine, sourceId, nbJours: 7, aujourdhui, hoteDuSite, classe: CLASSES_PAR_QUI[qui] as ClasseDemandee }) };
  } catch (e) {
    console.error('[bord] audience illisible :', e);
    return { etat: 'inconnu' };
  }
}

const NOMS_DE_PAYS = new Intl.DisplayNames(['fr'], { type: 'region' });

/** « FR » → « France » ; un code que `Intl` refuse reste tel quel (jamais un nom inventé). */
export function nomDuPays(code: string): string {
  try {
    return NOMS_DE_PAYS.of(code) ?? code;
  } catch {
    return code;
  }
}

export type EtatActions = ReturnType<typeof lireTableau>['actions'];

/** Les cinq lignes de réseaux d'un épisode ; les deux playlists n'en font qu'une, « fait » quand les deux le sont. */
export function reseauxDe(ep: any): { cle: string; libelle: string; etat: 'fait' | 'a-faire' | 'pas-enregistre' }[] {
  const playlists = [ep.spotify.etat, ep.deezer.etat];
  const etatPlaylists = playlists.every((e) => e === 'fait') ? 'fait' : playlists.includes('a-faire') ? 'a-faire' : 'pas-enregistre';
  return [
    { cle: 'instagram', libelle: 'Instagram', etat: ep.instagram.etat },
    { cle: 'threads', libelle: 'Threads', etat: ep.threads.etat },
    { cle: 'playlists', libelle: 'Playlists', etat: etatPlaylists },
    { cle: 'senscritique', libelle: 'SensCritique', etat: ep.senscritique.etat },
    { cle: 'youtube', libelle: 'Commentaire YouTube', etat: ep.youtube.etat },
  ];
}

// --- Ce que les onglets À faire et Épisode et réseaux disent du résumé --------------------

/**
 * Une adresse du résumé ne devient un `href` que si elle commence par ce qu'on en attend
 * (décision du 2026-12-01, ADR 0056) : une PR sur GitHub, un post sur Instagram ou Threads.
 * Sinon elle s'affiche en texte. Le texte d'un lien mort, lui, ne va jamais dans un `href`.
 */
export const PREFIXES = {
  pr: ['https://github.com/'],
  instagram: ['https://www.instagram.com/'],
  threads: ['https://www.threads.com/', 'https://www.threads.net/'],
};

export function lienSur(valeur: unknown, prefixes: string[]): string | null {
  return typeof valeur === 'string' && prefixes.some((p) => valeur.startsWith(p)) && !/[\s"'<>\\]/.test(valeur) ? valeur : null;
}

/**
 * La source des pages du site, quand il n'y en a qu'une (celle dont l'audience est mesurée) ; sinon `null`.
 * Le résumé ne dit pas de source. Un dossier d'audience qui commence par `_` (`_site`, les pages que
 * le site n'attribue à aucun podcast) n'est pas une source : sans cet écart, la production en aurait
 * deux et aucun lien, et `_site` seul ferait un lien vers une page qui n'existe pas.
 */
export function sourceDesPages(racine: string): string | null {
  try {
    const sources = sourcesDisponibles(racine).filter((s) => !s.startsWith('_'));
    return sources.length === 1 && /^[A-Za-z0-9_-]+$/.test(sources[0]) ? sources[0] : null;
  } catch (e) {
    console.error('[bord] sources des pages illisibles :', e);
    return null;
  }
}

/** La page d'une reco, faite de son id (celui que le contrat du résumé accepte), comme `RecoCard` ; `null` si l'id est étrange. */
export function pageDeReco(source: string | null, id: string): string | null {
  return source !== null && /^[A-Za-z0-9_-]{1,120}$/.test(id) ? `/${source}/report/${id}` : null;
}

/**
 * Le titre d'un épisode sans son code « S6-E12 » (déjà dit en gras) ni les signes qui le suivaient. Un code
 * retiré d'une parenthèse (« (Un Bon Moment, S6-E12) ») n'y laisse ni virgule seule ni parenthèse vide.
 */
export function suiteDuTitre(ep: { titre: string | null; guid: string }): string {
  if (!ep.titre) return '';
  return ep.titre.replaceAll(codeEpisode(ep), '')
    .replace(/\(([^()]*)\)/g, (_, dedans: string) => {
      const morceaux = dedans.split(',').map((m) => m.trim()).filter(Boolean);
      return morceaux.length ? `(${morceaux.join(', ')})` : '';
    })
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s:·–-]+/, '')
    .replace(/[\s,:·–-]+$/, '');
}

/** « S6-E12 » d'un titre, sinon le titre, sinon le guid : de quoi nommer un épisode (jamais un texte vide). */
export const codeEpisode = (ep: { titre: string | null; guid: string }): string =>
  (ep.titre ? /S\d+-E\d+/i.exec(ep.titre)?.[0] : null) ?? ep.titre ?? ep.guid;
