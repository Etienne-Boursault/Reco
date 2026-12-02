/**
 * Ce que les pages `/bord` lisent sur le disque : le dernier résumé reçu de la
 * chaîne et les clics d'Étienne (décision du 2026-12-01, tableau de bord sur le
 * site ; ADR 0056).
 *
 * Aucune lecture n'est refaite ici : `lireResumeGarde` (revalide le résumé) et
 * `lire` (les clics) sont celles que les adresses d'envoi et de clic utilisent.
 * Ce module ne fait qu'y ajouter ce que la page doit dire.
 *
 * F22 : un fichier absent ou illisible se dit « inconnu », jamais « vide » ni
 * « aucun » ; la page ne peut donc pas confondre « rien reçu » avec « rien à
 * faire ».
 *
 * SIGNALEMENTS (décision du 2026-12-02) : les plus récents en attente se listent dans À faire, sans le nom
 * ni l'adresse du visiteur ; leur titre vient de la fiche, retrouvée par l'id lu dans son JSON (F30).
 *
 * PÉRIMÉ : au-delà de 2 h 30 sans nouvel envoi (la chaîne passe toutes les 2 h
 * au plus), les données restent affichées mais la page les dit périmées.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { t } from '../../i18n';
import { MAX_CORPS, ONGLETS } from '../../server/bord-action.mjs';
import { sourcesDisponibles } from '../audience/agregat';
import { agregerVisite } from '../audience/agregat-visite';
import type { AgregatVisite, ClasseDemandee } from '../audience/agregat-visite';
import { listReports, listSourcesWithReports } from '../reports/storage';
import { cibleValide, lire as lireActions } from './actions.mjs';
import { lireResumeGarde } from './resume-garde.mjs';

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

/** Le résumé reçu : jamais « vide ». `raison` distingue « rien reçu » de « illisible ». */
export type EtatResume =
  | { etat: 'inconnu'; raison: 'absent' | 'illisible' }
  | { etat: 'recu'; resume: any; genere: string; perime: boolean };

export function lireTableau(racine: string, maintenant: Date = new Date()) {
  const garde = lireResumeGarde(racine);
  let resume: EtatResume;
  if (garde.etat === 'ok' && garde.resume) {
    const { genere } = garde.resume as { genere: string };
    resume = { etat: 'recu', resume: garde.resume, genere, perime: maintenant.getTime() - Date.parse(genere) > PERIME_APRES_MS };
  } else {
    resume = { etat: 'inconnu', raison: garde.etat === 'absent' ? 'absent' : 'illisible' };
  }
  return { resume, actions: lireActions(racine) };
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
 * ne sont pas copiés ici, donc aucune page ne peut les rendre par mégarde (décision du 2026-12-02).
 * `titre` : celui de la reco, `null` si sa fiche n'est pas trouvée (la page dit « titre inconnu »).
 */
export type SignalementAffiche = {
  id: string; source: string; recoId: string; categorie: string;
  titre: string | null; page: string | null; date: string | null; message: string;
};

/** `liste` : les plus récents, au plus `SIGNALEMENTS_LISTES` ; `reste` : combien d'autres attendent (F23). */
export type Signalements = { etat: 'lu'; attente: number; liste: SignalementAffiche[]; reste: number } | { etat: 'inconnu' };

export const SIGNALEMENTS_LISTES = 10;

const CATEGORIES: Record<string, string> = {
  error: t('report.admin.cat.error'),
  'broken-link': t('report.admin.cat.brokenLink'),
  inappropriate: t('report.admin.cat.inappropriate'),
  suggestion: t('report.admin.cat.suggestion'),
};
const texte = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Les titres des recos `ids` d'une source, retrouvés par l'id lu DANS le JSON de chaque fiche, jamais par le
 * nom du fichier (`3401.json` porte `ubm-3401`, famille F30). Sans `id` dans le fichier, son nom sans extension
 * en tient lieu, comme côté Python. Fichier illisible : sauté, sa reco reste sans titre (dite « inconnue »).
 */
function titresDesRecos(racine: string, source: string, ids: Set<string>): Map<string, string> {
  const titres = new Map<string, string>();
  const dossier = join(racine, 'src', 'content', 'recos', source);
  if (!existsSync(dossier)) return titres;
  for (const nom of readdirSync(dossier, { recursive: true }) as string[]) {
    if (!nom.endsWith('.json')) continue;
    try {
      const reco = JSON.parse(readFileSync(join(dossier, nom), 'utf8'));
      const id = texte(reco.id) || basename(nom, '.json');
      if (ids.has(id) && texte(reco.title)) titres.set(id, reco.title);
    } catch {
      continue; // illisible : pas d'id connu
    }
    if (titres.size === ids.size) break;
  }
  return titres;
}

/**
 * Les signalements des visiteurs en attente, lus par le site lui-même, du plus récent au plus ancien ; un
 * fichier sauté dit « inconnu » pour le tout (F22) : le compte ne serait qu'un plancher qu'on prendrait pour
 * le total.
 */
export function lireSignalementsEnAttente(racine: string): Signalements {
  try {
    const sautes: string[] = [];
    const tous = listSourcesWithReports(racine).flatMap((s) => listReports(s, { cwd: racine, sautes }).map((r) => ({ s, r })));
    if (sautes.length > 0) return { etat: 'inconnu' };
    const attente = tous.filter(({ r }) => r.status === 'pending').sort((a, b) => (a.r.submittedAt < b.r.submittedAt ? 1 : -1));
    const vus = attente.slice(0, SIGNALEMENTS_LISTES);
    const titres = new Map(
      [...new Set(vus.map(({ s }) => s))].map((s) => [s, titresDesRecos(racine, s, new Set(vus.filter((v) => v.s === s).map((v) => texte(v.r.recoId))))]),
    );
    const liste = vus.map(({ s, r }): SignalementAffiche => ({
      id: texte(r.id), source: s, recoId: texte(r.recoId),
      categorie: Object.hasOwn(CATEGORIES, r.category) ? CATEGORIES[r.category] : 'type inconnu',
      titre: titres.get(s)?.get(texte(r.recoId)) ?? null,
      page: pageDeReco(s, texte(r.recoId)),
      date: Number.isNaN(Date.parse(r.submittedAt)) ? null : quand(r.submittedAt),
      message: texte(r.details),
    }));
    return { etat: 'lu', attente: attente.length, liste, reste: attente.length - liste.length };
  } catch (e) {
    console.error('[bord] signalements illisibles :', e);
    return { etat: 'inconnu' };
  }
}

export type AudienceCourte = { etat: 'lu'; agregat: AgregatVisite } | { etat: 'inconnu' };

/** Qui compte l'onglet Audience : la valeur de `?qui=` et la classe de `agregerVisite` qu'elle demande. */
export type Qui = 'confirmes' | 'incertains' | 'tout';
const CLASSES: Record<Qui, ClasseDemandee> = { confirmes: 'confirmes', incertains: 'tout', tout: 'avec-robots' };

/** `?qui=` : trois valeurs fixes ; toute autre (absente, inconnue, `__proto__`) retombe sur les confirmés (MQ-2 A). */
export function quiDemande(valeur: string | null): Qui {
  return valeur !== null && Object.hasOwn(CLASSES, valeur) ? (valeur as Qui) : 'confirmes';
}

/** L'audience des 7 derniers jours (même porte que l'onglet Audience) ; les confirmés par défaut. */
export function lireAudienceCourte(racine: string, hoteDuSite: string | null, aujourdhui: Date = new Date(), qui: Qui = 'confirmes'): AudienceCourte {
  try {
    const sourceId = sourcesDisponibles(racine);
    return { etat: 'lu', agregat: agregerVisite({ racine, sourceId, nbJours: 7, aujourdhui, hoteDuSite, classe: CLASSES[qui] }) };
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

/** Un clic que la chaîne n'a pas fini : `annulable` tant qu'elle ne l'a pas prise (son état et sa PR : `etatDuClic`). */
export type EnCours = { action: any; annulable: boolean };

/**
 * Les clics « en cours » (décision du 2026-12-02 : après un clic, la ligne quitte la liste et les compteurs) :
 * une action `demandee` (annulable tant qu'elle n'a pas été remise à la chaîne), et une action `faite` dont la
 * cible est encore proposée par le résumé (lien mort dont la PR n'est pas fusionnée : la ligne reviendrait).
 * Une action `echouee` n'y est pas : elle revient dans la liste avec sa raison. Fichier des clics illisible : rien
 * n'est dit en cours (F22 : la page le dit « inconnu »).
 */
export function gestesEnCours(resume: EtatResume, actions: EtatActions): EnCours[] {
  if (actions.etat !== 'ok') return [];
  const r = resume.etat === 'recu' ? resume.resume : null;
  const proposee = (a: any) => (a.type === 'youtube-fait'
    ? r?.reseaux?.episodes.some((e: any) => e.guid === a.cible && e.youtube.etat === 'a-faire')
    : r?.liensMorts?.liste.some((l: any) => l.url === a.cible)) === true;
  return actions.actions.filter((a: any) => a.etat === 'demandee' || (a.etat === 'faite' && proposee(a))).map((a: any) => ({
    action: a,
    annulable: a.etat === 'demandee' && a.remise === null,
  }));
}

/** La ligne de la chaîne est-elle déjà portée par un clic en cours ? (pour ne pas la compter deux fois) */
function ligneEnCours(ligne: any, r: any, enCours: EnCours[]): boolean {
  const cibles = (type: string) => new Set(enCours.filter((e) => e.action.type === type).map((e) => e.action.cible));
  // Une ligne « réseaux de S6-E12 : Commentaire YouTube » ne dit que ce commentaire ; avec d'autres réseaux elle reste.
  if (ligne.bloc === 'reseaux') return ligne.guid !== null && ligne.texte.endsWith(' : Commentaire YouTube') && cibles('youtube-fait').has(ligne.guid);
  // « N liens morts » ne tombe que si CHAQUE lien mort de la liste est en cours et qu'aucun n'est hors liste.
  if (ligne.bloc === 'liens' && ligne.href === null && r.liensMorts) {
    const { liste, morts } = r.liensMorts;
    const urls = cibles('retirer-lien');
    return morts > 0 && liste.length === morts && liste.every((l: any) => urls.has(l.url));
  }
  return false;
}

/**
 * Ce qui attend un geste : les lignes de la chaîne qui ne sont ni « inconnu » ni une note, plus les
 * signalements. `auMoins` : une source manque, la liste est coupée (F23) ou une ligne « inconnu »
 * n'est pas comptée : le nombre est un plancher. `total` vaut `null` quand rien n'a pu être lu.
 * `inconnu` : rien de sûr n'est compté (`total` nul, ou zéro avec un plancher) ; Général et la pastille
 * de la barre disent alors « inconnu » (« ? »), jamais 0 (F22).
 */
export function gestesAttendus(resume: any, signalements: Signalements, actions: EtatActions = { etat: 'ok', actions: [] }) {
  const afaire = resume.etat === 'recu' ? resume.resume.afaire : null;
  const enCours = gestesEnCours(resume, actions);
  const lignes: any[] = afaire ? afaire.liste.filter((l: any) => !l.inconnu && !l.note && !ligneEnCours(l, resume.resume, enCours)) : [];
  const lignesInconnues = afaire ? afaire.liste.some((l: any) => l.inconnu) : false;
  const reste = afaire ? afaire.total - afaire.liste.length : 0;
  const lu = [afaire !== null, signalements.etat === 'lu'];
  const total = lu.some(Boolean) ? lignes.length + (signalements.etat === 'lu' ? signalements.attente : 0) : null;
  const auMoins = !lu.every(Boolean) || reste > 0 || lignesInconnues;
  return { lignes, reste, total, auMoins, inconnu: total === null || (total === 0 && auMoins), enCours };
}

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
  } catch {
    return null;
  }
}

/** La page d'une reco, faite de son id (celui que le contrat du résumé accepte), comme `RecoCard` ; `null` si l'id est étrange. */
export function pageDeReco(source: string | null, id: string): string | null {
  return source !== null && /^[A-Za-z0-9_-]{1,120}$/.test(id) ? `/${source}/report/${id}` : null;
}

/**
 * Ce que la page dit d'un clic possible sur une cible : `bouton` (le formulaire s'affiche), le texte de
 * son état, l'adresse de la PR si la chaîne en a ouverte une (à passer par `lienSur`). `null` = les clics sont illisibles (inconnu, F22) : ni
 * bouton, ni « demandé ». Les pages n'appellent cette fonction que pour une cible que le résumé propose
 * encore. Seule une cible `demandee` (en attente) n'a plus de bouton ; une `faite` ou une refusée en
 * garde un, comme `actions.mjs` le permet (la PR de retrait a pu être refermée, le lien rester) : la
 * page garde son état en texte et redit le bouton.
 */
export function etatDuClic(actions: EtatActions, resume: EtatResume, type: string, cible: string):
  { bouton: boolean; texte: string | null; pr: string | null; refuse: boolean } | null {
  if (actions.etat !== 'ok') return null;
  const a = actions.actions.find((x: any) => x.type === type && x.cible === cible);
  if (!a) return { bouton: true, texte: null, pr: null, refuse: false };
  if (a.etat === 'echouee') return { bouton: true, texte: `refusé : ${a.raison ?? 'raison non donnée'}`, pr: null, refuse: true };
  if (a.etat === 'demandee') {
    return { bouton: false, texte: `demandé le ${quand(a.heure)} : la chaîne l’applique à son prochain passage`, pr: null, refuse: false };
  }
  const rendue = resume.etat === 'recu' ? resume.resume.actions?.liste.find((x: any) => x.id === a.id) : undefined;
  const dit = rendue?.etat === 'pr-ouverte' ? `PR ouverte${rendue.raison ? ` (${rendue.raison})` : ''}` : 'appliqué';
  return { bouton: true, texte: `${dit}${a.acquittee ? ` · ${quand(a.acquittee)}` : ''}`, pr: rendue?.pr ?? null, refuse: false };
}

/**
 * Pourquoi le formulaire d'un clic ne serait pas proposé, ou `null` s'il l'est : le serveur le refuserait
 * (cible que `actions.mjs` ne valide pas, comme une adresse qui n'est pas en http(s) : 400 ; corps encodé
 * du formulaire au-delà de `MAX_CORPS` : 404). La ligne dit alors pourquoi, au lieu d'offrir un bouton qui échoue.
 */
export function empechementDuClic(type: string, cle: string, cible: string): string | null {
  if (!cibleValide(type, cible)) return 'pas de bouton : l’adresse n’est pas en http(s), ou dépasse 500 signes';
  const corps = new URLSearchParams({ cle, type, cible, onglet: 'a-faire' }).toString(); // ASCII : 1 signe, 1 octet
  return corps.length > MAX_CORPS ? 'pas de bouton : l’adresse est trop longue pour le formulaire' : null;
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
