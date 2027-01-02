/**
 * `normaliser()` (`02` § 2 à § 4, `05` PR-MC) : le corpus de la V1, recos,
 * mentions et œuvres, ramené au modèle canonique.
 *
 * - Chaque champ prend la valeur de son propriétaire (`02` § 2) ; les C1 de
 *   représentation sont corrigés et comptés (R-V1 à R-V8, `valeurs.ts`).
 * - Chaque différence entre les copies devient un écart, avec sa classe, sa
 *   proposition et la règle qui la fait (`arbitrage.ts`) ; rien n'est appliqué
 *   sans décision, sauf ce que la documentation a déjà tranché.
 * - Seules les citations publiques sont arbitrées : celles dont la mention est
 *   validée (`02` § 2.2). Les autres entrent dans le modèle depuis leur seul
 *   propriétaire, sans arbitrage, comme dans l'essai.
 * - Enfin, chaque reco validée est comparée à sa vue (`vueReco`, `02` § 11).
 *   Un champ qui diffère est expliqué par un écart appliqué (la carte change,
 *   et elle est listée), ou gelé à sa valeur d'origine si l'écart attend une
 *   décision. Un champ qui diffère sans écart est « inexpliqué » : c'est un
 *   défaut de la normalisation, et le test d'aller-retour le refuse.
 *
 * Le module ne lit ni n'écrit aucun fichier : il reçoit le corpus lu par
 * `lireCorpus` et rend un résultat.
 */
import { creerArbitre } from './arbitrage.ts';
import type { EcartModele, Mode } from './arbitrage.ts';
import type { Corpus } from './invariants.ts';
import { indexer, lecteur } from './lecture.ts';
import { liensDeCarte, liensDeCarteActuelle } from './liensOeuvre.ts';
import type { Contradiction, DecisionAttributLien, LienDeCarte, RecoPourCarte, RetraitRecherche, VerdictDiffuseur } from './liensOeuvre.ts';
import { champsDifferents, formeReco, identifiantsHorsSchemaReco, memeValeur, stable, valeurDe, vueReco } from './modele.ts';
import type { Citation, Gel, Json, Modele } from './modele.ts';
import { arbitrerOeuvre, oeuvreDeFiche } from './normaliserOeuvre.ts';
import { cartesEnEcart, ensembleIsbn } from './accordIsbn.ts';
import { objet } from './formes.ts';
import type { ContexteOeuvre, FusionDeLOeuvre, RecoDeCitation } from './normaliserOeuvre.ts';
import type { TableLibelles } from './plateforme.ts';
import { nettoyer, nouveauJournal, signaler } from './valeurs.ts';
import type { Signalement } from './valeurs.ts';

export interface OptionsNormaliser {
  mode?: Mode;
  /** Les décisions d'un fichier d'arbitrage (`02` § 3.3) : clé d'écart → valeur. */
  decisions?: ReadonlyMap<string, unknown>;
  /** R-L5 : réécrire chaque adresse dans sa forme fixe (lot 1, après vérification dans un navigateur). */
  formeFixe?: boolean;
  /** R-L6 : la table validée des libellés ; vide par défaut. */
  libelles?: TableLibelles;
  /** R-L7 : les verdicts de la vérification des diffuseurs ; aucun par défaut. */
  verdictsDiffuseurs?: ReadonlyMap<string, VerdictDiffuseur>;
  /**
   * Les attributs de liens tranchés par l'éditeur (C3, lot 5), par œuvre : le
   * fichier de décisions du lot 5 (`lotLiensOeuvre.ts`), que l'amorçage de la
   * V2 rejoue (« V2 seule ») ; aucun par défaut.
   */
  decisionsLiens?: ReadonlyMap<string, readonly DecisionAttributLien[]>;
}

export interface ResultatNormalisation {
  modele: Modele;
  ecarts: EcartModele[];
  /** Corrections C1 comptées, par règle. */
  corrections: Record<string, number>;
  signalements: Signalement[];
  /** R-L2 : le journal des liens de recherche retirés (sur venus, il rejoint les données de travail). */
  retraitsRecherche: RetraitRecherche[];
  /** R-L4 : les adresses contradictoires, gardées toutes deux et signalées. */
  contradictions: Contradiction[];
  /** R-L5 : les adresses réécrites, à vérifier une à une dans un vrai navigateur. */
  formesReecrites: { oeuvre: string; avant: string; apres: string; region?: string }[];
  /**
   * Les cartes dont les liens affichés changent (`02` § 4.4, la liste des lots 5 et 8) :
   * la carte du modèle (`liensDeCarte` sur la vue, gels compris), celle de la V2
   * depuis le lot 8, face à la carte de la V1 (`liensDeCarteActuelle`, sur la
   * reco d'origine), qu'un écart soit appliqué ou non : une carte change aussi
   * parce que la règle de la carte change (R-L3). Par identifiant de carte, ses
   * liens d'aujourd'hui (`avant`) et ceux du modèle (`apres`).
   */
  liensDesCartes: Map<string, { avant: LienDeCarte[]; apres: LienDeCarte[] }>;
  /** Les mentions publiques que le modèle change (un écart appliqué sur un champ de la citation). */
  citationsChangees: string[];
  /** Les fiches que le modèle change (un écart appliqué sur un champ de l'œuvre). */
  oeuvresChangees: string[];
  /** Un champ de vue différent de la reco sans écart pour l'expliquer : toujours un défaut. */
  inexpliques: { id: string; champ: string }[];
  comptes: {
    recosValidees: number;
    /** Vue égale à la reco d'origine, sans gel. */
    sansEcart: number;
    /** Au moins un champ change par un écart appliqué. */
    changees: number;
    /** Au moins un champ gelé en attente d'une décision. */
    gelees: number;
    recosSansMention: number;
    mentionsValideesSansReco: number;
    /** Recos validées dont la mention ne l'est pas : hors du public, signalées. */
    recosValideesHorsPublic: number;
    /** Mentions validées dont la reco ne l'est pas : rien n'en est recopié, le statut est un C3. */
    mentionsValideesRecoNonValidee: number;
    diffuseursAVerifier: number;
  };
  /** La fusion des liens des recos sur leurs œuvres. */
  liens: ContexteOeuvre['liens'];
  /** Les décisions de `decisionsLiens` qui ont tranché un attribut divergent. */
  attributsLiensDecides: ContexteOeuvre['attributsDecides'];
  /** Celles qu'une valeur que l'éditeur n'avait pas vue suspend : leur écart reste en attente. */
  attributsLiensPerimes: ContexteOeuvre['attributsPerimes'];
  /** Deux décisions pour un même attribut d'un même lien (deux formes d'une adresse) : aucune ne joue. */
  decisionsLiensEnDouble: ContexteOeuvre['decisionsEnDouble'];
  /** La fusion des liens de chaque œuvre citée (`fusionDeLOeuvre`) : la réunion de la finalisation doit rendre la même (2c-3a). */
  fusionsDesOeuvres: Map<string, FusionDeLOeuvre>;
}

const CHAMPS_OEUVRE = new Set(['title', 'creator', 'types', 'year', 'links', 'linkOverrides', 'customLinks']);
const MINUTAGE = /^\d{2}:\d{2}:\d{2}$/;

/** Règle C : une reco dont le titre ou les types sont mal formés n'a pas de carte à comparer. */
const carteLisible = (r: Json): boolean =>
  typeof r.title === 'string' && Array.isArray(r.types) && r.types.every((t) => typeof t === 'string') &&
  (r.creator === undefined || typeof r.creator === 'string');

export function normaliser(corpus: Corpus, options: OptionsNormaliser = {}): ResultatNormalisation {
  const { mode = 'decide', decisions = new Map(), formeFixe = false } = options;
  const journal = nouveauJournal();
  const ecarts = new Map<string, EcartModele>();
  const arbitre = creerArbitre(ecarts, mode, decisions);
  const items = indexer(corpus.items, 'id', 'items', journal);
  const mentions = indexer(corpus.mentions, 'id', 'mentions', journal);
  const recos = indexer(corpus.recos, 'id', 'recos', journal);
  const episodes = indexer(corpus.episodes, 'guid', 'episodes', journal);
  const dateEpisode = new Map(
    [...episodes].map(([guid, e]) => [guid, typeof e.date === 'string' ? Date.parse(e.date) || 0 : 0] as const),
  );

  const modele: Modele = { oeuvres: new Map(), citations: new Map(), gels: new Map() };
  const resultat: Omit<ResultatNormalisation, 'modele' | 'ecarts' | 'corrections' | 'signalements'> = {
    liens: { doublons: 0, formesEquivalentes: 0, libellesDivergents: 0, libellesReecrits: 0, ouRegarderAvances: 0 },
    attributsLiensDecides: [], attributsLiensPerimes: [], decisionsLiensEnDouble: [], retraitsRecherche: [], contradictions: [], formesReecrites: [], inexpliques: [],
    liensDesCartes: new Map(), fusionsDesOeuvres: new Map(),
    citationsChangees: [], oeuvresChangees: [],
    comptes: {
      recosValidees: 0, sansEcart: 0, changees: 0, gelees: 0, recosSansMention: 0, mentionsValideesSansReco: 0,
      recosValideesHorsPublic: 0, mentionsValideesRecoNonValidee: 0, diffuseursAVerifier: 0,
    },
  };

  // --- Les citations ---------------------------------------------------------------
  const publiques = new Map<string, RecoDeCitation & { oeuvre: string }>();
  for (const [id, brute] of mentions) {
    const m = nettoyer(brute, id, journal);
    const l = lecteur(m, id, journal);
    const sourceRef = l.objet('sourceRef') ?? {};
    const itemId = l.texte('itemId');
    const episodeGuid = l.texte('episodeGuid', sourceRef);
    const sourceId = l.texte('sourceId', sourceRef);
    if (itemId === undefined || episodeGuid === undefined || sourceId === undefined) {
      signaler(journal, 'citation-incomplete', id, 'itemId, sourceRef.episodeGuid ou sourceRef.sourceId absent : hors du modèle');
      continue;
    }
    const c: Citation = { id, itemId, sourceId, episodeGuid, kind: l.nature(), status: l.statut() };
    const optionnels: [keyof Citation, unknown][] = [
      ['timestamp', l.texte('timestamp', sourceRef)], ['transcriptSource', l.texte('transcriptSource', sourceRef)],
      ['quote', l.texte('quote')], ['recommendedBy', l.texte('recommendedBy')], ['extractors', l.textes('extractors')],
      ['note', l.texte('note')], ['guestWork', m.guestWork === true ? true : undefined],
    ];
    for (const [k, v] of optionnels) if (v !== undefined) (c as unknown as Json)[k] = v;
    if (m.guestWork !== undefined && m.guestWork !== true) signaler(journal, 'type-champ', id, 'guestWork : ni vrai ni absent');

    const recoBrute = recos.get(id);
    if (c.status === 'validated' && recoBrute === undefined) resultat.comptes.mentionsValideesSansReco += 1;
    if (c.status !== 'validated' || recoBrute === undefined) {
      if (c.status !== 'validated' && recoBrute?.status === 'validated') {
        resultat.comptes.recosValideesHorsPublic += 1;
        signaler(journal, 'ecart-statut', id, `reco validée, mention ${c.status} : hors du public`);
      }
      modele.citations.set(id, c);
      continue;
    }
    const r = nettoyer(recoBrute, id, journal);
    const statutReco = lecteur(r, id, journal).statut();
    if (statutReco !== 'validated') {
      // Une reco en brouillon ou écartée ne fait pas foi pour une citation
      // publique : rien n'en est recopié ; le statut qui diffère est un C3,
      // sans proposition, et la citation garde les valeurs de sa mention.
      resultat.comptes.mentionsValideesRecoNonValidee += 1;
      signaler(journal, 'ecart-statut', id, `mention validée, reco ${statutReco} : rien n'est recopié de la reco`);
      arbitre({
        sorte: 'citation', entite: id, classe: 'C3', champ: 'status', lot: 4, decidee: false, garde: c.status,
        valeurs: [{ source: 'mention', valeur: c.status }, { source: 'reco', valeur: statutReco }],
        regle: 'requalification : décision de l’éditeur',
      });
      modele.citations.set(id, c);
      continue;
    }
    arbitrerCitation(c, r, arbitre, journal);
    modele.citations.set(id, c);
    publiques.set(id, { id, r, brute: recoBrute, oeuvre: itemId });
  }
  for (const [id, r] of recos) {
    if (mentions.has(id)) continue;
    resultat.comptes.recosSansMention += 1;
    if (r.status === 'validated') signaler(journal, 'reco-validee-sans-mention', id, 'reco validée sans mention : hors du modèle');
  }

  // --- Les œuvres ------------------------------------------------------------------
  const parOeuvre = new Map<string, RecoDeCitation[]>();
  for (const x of publiques.values()) parOeuvre.set(x.oeuvre, [...(parOeuvre.get(x.oeuvre) ?? []), x]);
  const diffuseursAVerifier = { n: 0 };
  const ctx: ContexteOeuvre = {
    arbitre, journal, formeFixe, libelles: options.libelles, verdicts: options.verdictsDiffuseurs ?? new Map(),
    rang: (reco) => dateEpisode.get(String(recos.get(reco)?.episodeGuid)) ?? 0,
    retraits: resultat.retraitsRecherche, contradictions: resultat.contradictions, formesReecrites: resultat.formesReecrites, diffuseursAVerifier,
    liens: resultat.liens, decisionsLiens: options.decisionsLiens ?? new Map(), attributsDecides: resultat.attributsLiensDecides,
    attributsPerimes: resultat.attributsLiensPerimes, decisionsEnDouble: resultat.decisionsLiensEnDouble,
    fusions: resultat.fusionsDesOeuvres,
  };
  // ISBN-MULTI A, revue, tour 1, R2 : par carte, si elle est candidate à un écart d'ISBN contre la référence de son œuvre
  // (la fiche, à défaut la première carte qui a des ISBN, `cartesEnEcart`), dans l'ordre où `arbitrerOeuvre` les reçoit.
  const carteEnEcart = new Map<string, boolean>();
  for (const [id, brute] of items) {
    const it = nettoyer(brute, id, journal);
    const rs = parOeuvre.get(id);
    const lire = (ids: unknown): string[] => ensembleIsbn(objet(ids).isbn, objet(ids).isbns);
    const enEcart = cartesEnEcart(lire(it.externalIds), (rs ?? []).map((x) => lire(x.brute.externalIds)));
    (rs ?? []).forEach((x, i) => carteEnEcart.set(x.id, enEcart[i]));
    modele.oeuvres.set(id, rs === undefined ? oeuvreDeFiche(it, id, journal) : arbitrerOeuvre(it, id, rs, ctx));
  }
  resultat.comptes.diffuseursAVerifier = diffuseursAVerifier.n;

  // --- Chaque reco validée face à sa vue ----------------------------------------------
  for (const [id, x] of [...publiques].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const c = modele.citations.get(id) as Citation;
    const o = modele.oeuvres.get(x.oeuvre);
    if (o === undefined) {
      signaler(journal, 'mention-oeuvre-absente', id, `œuvre ${x.oeuvre} absente : vue impossible`);
      continue;
    }
    resultat.comptes.recosValidees += 1;
    for (const cle of identifiantsHorsSchemaReco(o.externalIds)) {
      signaler(journal, 'identifiant-hors-schema-reco', id, `externalIds.${cle} de l’œuvre ${o.id} : refusé par le schéma des recos, hors de la vue`);
    }
    const origine = formeReco(x.brute);
    const vue = vueReco(c, o);
    const gel: Gel = {};
    let changee = false;
    const carteDAccord = carteEnEcart.get(id) !== true;
    for (const champ of champsDifferents(vue, origine)) {
      // ISBN-MULTI A (14/12/2026) : une carte d'accord avec la référence (la fiche, ou la première carte, R2) par un ISBN commun, ou sans ISBN, garde le sien : ni écart, ni gel.
      if (champ === 'externalIds.isbn' && carteDAccord) continue;
      const surOeuvre = CHAMPS_OEUVRE.has(champ) || champ.startsWith('externalIds.');
      let cle = `${surOeuvre ? x.oeuvre : id}|${champ}`;
      if (champ === 'types') {
        const ensemble = (v: unknown) => JSON.stringify([...new Set(Array.isArray(v) ? v : [])].sort());
        if (ensemble(vue.types) === ensemble(origine.types)) cle = `${x.oeuvre}|types.ordre`;
      }
      const e = ecarts.get(cle);
      if (e?.appliquee) {
        e.cartesChangees.push(id);
        changee = true;
        continue;
      }
      gel[champ] = valeurDe(origine, champ);
      if (e === undefined) resultat.inexpliques.push({ id, champ });
      else e.cartesGelees.push(id);
    }
    if (carteLisible(origine)) {
      const apres = liensDeCarte(vueReco(c, o, gel) as unknown as RecoPourCarte);
      const avant = liensDeCarteActuelle(origine as unknown as RecoPourCarte);
      if (stable(apres) !== stable(avant)) resultat.liensDesCartes.set(id, { avant, apres });
    }
    if (Object.keys(gel).length > 0) {
      modele.gels.set(id, gel);
      resultat.comptes.gelees += 1;
    }
    if (changee) resultat.comptes.changees += 1;
    if (!changee && Object.keys(gel).length === 0) resultat.comptes.sansEcart += 1;
  }

  const changes = (sorte: EcartModele['sorte']): string[] =>
    [...new Set([...ecarts.values()].filter((e) => e.sorte === sorte && e.proprietaireChange).map((e) => e.entite))].sort();
  resultat.citationsChangees = changes('citation');
  resultat.oeuvresChangees = changes('oeuvre');

  return {
    modele,
    ecarts: [...ecarts.values()].sort((a, b) => (a.cle < b.cle ? -1 : 1)),
    corrections: journal.corrections,
    signalements: journal.signalements,
    ...resultat,
  };
}

/**
 * Les champs de la citation (`02` § 2.2) : la mention en est propriétaire ;
 * la reco, son miroir, ne l'emporte que par une règle décidée.
 */
function arbitrerCitation(c: Citation, r: Json, arbitre: ReturnType<typeof creerArbitre>, journal: ReturnType<typeof nouveauJournal>): void {
  const l = lecteur(r, c.id, journal);
  const base = { sorte: 'citation' as const, entite: c.id };
  const champ = (
    nom: keyof Citation,
    vr: unknown,
    regleC3: { proposition?: unknown; regle: string } = { regle: 'aucune règle : décision de l’éditeur' },
    formatC2: (v: unknown) => boolean = () => true,
  ): void => {
    const vm = (c as unknown as Json)[nom];
    if (memeValeur(nom, vm, vr)) return;
    const valeurs = [{ source: 'mention', valeur: vm }, { source: 'reco', valeur: vr }];
    const c2 = vm === undefined || vr === undefined;
    const presente = vm ?? vr;
    const v = c2
      ? arbitre({ ...base, classe: 'C2', champ: nom, valeurs, garde: vm, lot: 2, decidee: true, proposition: formatC2(presente) ? presente : undefined, regle: 'C2 : la valeur présente' })
      : arbitre({ ...base, classe: 'C3', champ: nom, valeurs, garde: vm, lot: 4, decidee: false, ...regleC3 });
    if (v === undefined) delete (c as unknown as Json)[nom];
    else (c as unknown as Json)[nom] = v;
  };
  champ('sourceId', l.texte('sourceId'));
  champ('episodeGuid', l.texte('episodeGuid'));
  champ('timestamp', l.texte('timestamp'), undefined, (v) => typeof v === 'string' && MINUTAGE.test(v));
  champ('transcriptSource', l.texte('transcriptSource'));
  champ('quote', l.texte('quote'));
  champ('recommendedBy', l.texte('recommendedBy'), { proposition: l.texte('recommendedBy'), regle: '`02` § 2.2 : la reco par défaut' });
  champ('extractors', l.textes('extractors'));
  champ('note', l.texte('note'));
  const kind = l.nature();
  if (kind !== c.kind) {
    c.kind = arbitre({ ...base, classe: 'C3', champ: 'kind', valeurs: [{ source: 'mention', valeur: c.kind }, { source: 'reco', valeur: kind }], garde: c.kind, lot: 4, decidee: false, regle: 'requalification : décision de l’éditeur' }) as Citation['kind'];
  }
  // Le statut : la reco et la mention sont toutes deux validées ici (`normaliser`).
  // guestWork : « la reco fait foi » (DV-04 A, lot 3) ; le motif inverse attend une décision (F1, M2).
  const gr = r.guestWork === true;
  const gm = c.guestWork === true;
  if (gr !== gm) {
    const valeurs = [{ source: 'mention', valeur: c.guestWork }, { source: 'reco', valeur: gr ? true : undefined }];
    const v = gr
      ? arbitre({ ...base, classe: 'C3', champ: 'guestWork', valeurs, garde: c.guestWork, lot: 3, decidee: true, proposition: true, regle: 'DV-04 A : la reco fait foi' })
      : arbitre({ ...base, classe: 'C3', champ: 'guestWork', valeurs, garde: c.guestWork, lot: 4, decidee: false, regle: 'motif inverse : aucune règle décidée' });
    if (v === true) c.guestWork = true;
    else delete c.guestWork;
  }
  if (r.guestWork !== undefined && r.guestWork !== true) signaler(journal, 'type-champ', c.id, 'reco : guestWork ni vrai ni absent');
}
