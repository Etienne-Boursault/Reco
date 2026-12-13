/**
 * src/i18n/fr.ts — Strings français (locale par défaut).
 *
 * Namespace flat : { 'a11y.skipLink': '…' }. Pas de framework i18n — un
 * objet typé suffit pour un kit duplicable. Cf. ADR 0026.
 *
 * Pour dupliquer le kit en anglais : copier ce fichier en `en.ts`, traduire
 * les valeurs, et exposer `lang: 'en'` sur la source (`source.data.lang`).
 */

export const fr = {
  // A11y
  'a11y.skipLink': 'Aller au contenu principal',
  'a11y.externalLinkSuffix': '(nouvel onglet)',
  'a11y.noResult': 'Aucun résultat.',
  'a11y.noEpisodeFound': 'Aucun épisode trouvé.',
  'a11y.noscript':
    'JavaScript est désactivé. Les filtres et la recherche ne fonctionneront pas, mais le catalogue reste consultable.',

  // Headings cachés (structure)
  'heading.allRecos': 'Toutes les recommandations',
  'heading.episodesWithRecos': 'Épisodes avec recommandations',

  // Navigation
  'nav.backHome': 'tous les podcasts',
  'nav.prevEpisode': 'Épisode précédent',
  'nav.nextEpisode': 'Épisode suivant',
  'nav.episodeNav': 'Navigation entre épisodes',
  'nav.tabsLabel': 'Vue du catalogue',
  'nav.siteBar': 'Accès rapides',

  // Footer
  'footer.tagline': 'Projet ouvert et duplicable — une source = un podcast.',
  'footer.stats': 'Statistiques',
  'footer.about': 'À propos',
  'footer.manifesto': 'Manifeste éthique',
  'footer.legal': 'Mentions légales',
  'footer.contact': 'Contact',
  'footer.listes': 'Listes et playlists',
  'footer.nav.label': 'Liens secondaires',
  'footer.follow': 'Nous suivre',
  'footer.support': 'Soutenir le projet',

  // Mesure d’audience (AU-2 B, 2026-11-27) : la ligne de première visite et
  // l’interrupteur du pied de page (`MesureAudience.astro`).
  'mesure.label': 'Mesure d’audience',
  'mesure.ligne': 'Ce site compte ses visites, sans publicité ni pistage entre sites.',
  'mesure.savoir': 'En savoir plus',
  'mesure.refuser': 'Refuser',
  'mesure.ok': 'OK',
  'mesure.aucun': 'sans JavaScript, seules les pages servies sont comptées.',
  'mesure.active': 'active',
  'mesure.refusee': 'désactivée',
  'mesure.navigateur': 'désactivée par le réglage de votre navigateur.',
  'mesure.indisponible': 'active, mais ce navigateur ne peut pas garder un refus.',
  'mesure.desactiver': 'Désactiver',
  'mesure.reactiver': 'Réactiver',
  'mesure.retour.refusee': 'Mesure désactivée',
  'mesure.retour.active': 'Mesure réactivée',

  // À propos (item #22)
  'about.title': 'À propos de Reco',
  'about.subtitle':
    'Reco rassemble les œuvres recommandées dans des podcasts, sans tracker tiers, sans Amazon, avec des liens vers des librairies indépendantes.',
  'about.section.who': 'Qui sommes-nous',
  'about.section.why': 'Pourquoi Reco',
  'about.section.how': 'Comment ça marche',
  'about.section.credits': 'Crédits & ressources',
  'about.section.links': 'Liens utiles',
  'about.cta.contribute': 'Contribuer / forker le kit',

  // Contact (décision « A » du 2026-12-13)
  'contact.title': 'Contact',
  'contact.subtitle': 'Une erreur, une reco oubliée, une question sur le site : écrivez-nous.',

  // Mentions légales
  'legal.title': 'Mentions légales',
  'legal.subtitle':
    'Qui édite le site, qui l’héberge, ce qui est mesuré et combien de temps c’est gardé.',

  // Manifeste éthique (item #22)
  'manifesto.title': 'Manifeste éthique',
  'manifesto.subtitle':
    'Ce que Reco refuse de relayer, ce que Reco priorise, et pourquoi.',
  'manifesto.preambule.title': 'Préambule',
  'manifesto.anti-bollore.title': 'Anti-Bolloré',
  'manifesto.libraries.title': 'Librairies indépendantes',
  'manifesto.privacy.title': 'Vie privée & RGPD',
  'manifesto.opensource.title': 'Open source',
  'manifesto.a11y.title': 'Accessibilité',
  'manifesto.selfhost.title': 'Self-hostable',
  'manifesto.transparency.title': 'Transparence',
  'manifesto.toc.label': 'Sommaire du manifeste',

  // Galeries (item #10)
  'gallery.films.title': 'Tous les films',
  'gallery.series.title': 'Toutes les séries',
  'gallery.livres.title': 'Tous les livres',
  'gallery.musique.title': 'Toute la musique',
  'gallery.chaines.title': 'Toutes les chaînes YouTube',
  'gallery.guest.titlePrefix': 'Recommandations de',
  'gallery.empty': 'Aucune recommandation pour cette galerie.',
  'gallery.mentionsSuffix': 'mentions',
  'gallery.mentionSuffix': 'mention',
  'gallery.backToSource': 'retour au podcast',

  // Libellés de compteur des galeries, accordés au nombre. Le chiffre est
  // rendu à part par `GalleryGrid` : ces clés ne portent que le groupe
  // nominal. Règle d'accord du projet (cf. `src/utils/plural.ts`) : le
  // pluriel s'applique dès `n >= 2`, donc 0 et 1 prennent le singulier.
  // La galerie « livres » couvrant deux types, son singulier dit « ou »
  // (une entrée est un livre OU une BD) et son pluriel « et ».
  // « cités » et non « recommandés » (2026-11-02) : une galerie compte toute
  // œuvre qui a une mention visible, citations comprises (`selectByType`). La
  // page Films annonçait « 208 films recommandés » quand 123 seulement l'étaient.
  'gallery.films.count.one': 'film cité',
  'gallery.films.count.many': 'films cités',
  'gallery.series.count.one': 'série citée',
  'gallery.series.count.many': 'séries citées',
  'gallery.livres.count.one': 'livre ou BD cité',
  'gallery.livres.count.many': 'livres et BD cités',
  'gallery.musique.count.one': 'œuvre musicale citée',
  'gallery.musique.count.many': 'œuvres musicales citées',
  'gallery.chaines.count.one': 'chaîne YouTube citée',
  'gallery.chaines.count.many': 'chaînes YouTube citées',
  // Page d'un invité : `selectByGuest` retient aussi les œuvres qu'il a
  // seulement évoquées (337 citations portent un `recommendedBy`).
  'gallery.guest.count.one': 'œuvre citée',
  'gallery.guest.count.many': 'œuvres citées',

  // Listes et playlists (page `/[source]/listes` et ses quatre accès). Les
  // nombres viennent de `tools/data/` au build (cf. `src/lib/listes/`).
  'listes.title': 'Listes et playlists',
  'listes.lede.debut': 'Les recos du podcast',
  'listes.lede.fin': ', rangées dans des playlists et des listes à suivre. Voici ce qui vient d’y entrer.',
  'listes.description': 'Les recos du podcast {podcast} en playlists Spotify et Deezer et en listes SensCritique : {detail}.',
  'listes.titres.ecart': '{spotify} sur Spotify, {deezer} sur Deezer',
  'listes.musique.plateformes': 'sur Spotify et Deezer',
  'listes.derniersAjouts': 'Derniers ajouts',
  'listes.derniersAjouts.aide': 'chaque vignette mène à sa fiche sur le site',
  'listes.parSaison': 'Par saison',
  'listes.sc.plateforme': 'sur SensCritique',
  'listes.sc.voir': 'Voir la liste',
  'listes.sc.familles':
    'Sur SensCritique, deux listes par type : les œuvres recommandées, que quelqu’un conseille dans l’émission, et celles seulement évoquées, citées en passant.',
  'listes.genre.film': 'Films',
  'listes.genre.serie': 'Séries',
  'listes.genre.livre': 'Livres',
  'listes.genre.bd': 'Bandes dessinées',
  'listes.genreCourt.film': 'films',
  'listes.genreCourt.serie': 'séries',
  'listes.genreCourt.livre': 'livres',
  'listes.genreCourt.bd': 'BD',
  'listes.vieprivee':
    'Les liens ouvrent Spotify, Deezer ou SensCritique dans un nouvel onglet. Cette page ne charge rien depuis ces plateformes : ni lecteur, ni image, ni script.',
  'listes.a11y.ecouter': 'Écouter la playlist « {nom} » sur {plateforme} (nouvel onglet)',
  'listes.a11y.voirListe': 'Voir la liste SensCritique : {nom} (nouvel onglet)',
  'listes.a11y.evoquees': '{texte}, liste SensCritique (nouvel onglet)',
  'listes.carte.saisons': 'Une playlist par saison',
  'listes.carte.sc': '{genres} sur SensCritique',
  'listes.carte.voir': 'Voir les listes →',
  'listes.bandeau.musique': 'À écouter d’une traite :',
  'listes.bandeau.musique.fin': 'en playlist',
  'listes.bandeau.saisons': 'Une playlist par saison →',
  'listes.bandeau.toutes': 'Toutes les listes →',
  // Le bandeau des pages Films, Séries et Livres. La galerie compte toutes les
  // œuvres citées ; une liste « recommandés » n'en rassemble qu'une partie
  // (SensCritique ne les connaît pas toutes), la liste « évoqués » une autre.
  // « {n} des films recommandés ici » ne prétend donc pas tout contenir.
  'listes.bandeau.une': 'Une liste à suivre sur SensCritique rassemble {contenu}.',
  'listes.bandeau.plusieurs': '{nombre} listes à suivre sur SensCritique rassemblent {contenu}.',
  'listes.bandeau.reco.film': '{n} des films recommandés ici',
  'listes.bandeau.reco.serie': '{n} des séries recommandées ici',
  'listes.bandeau.reco.livre': '{n} des livres recommandés ici',
  'listes.bandeau.reco.bd': '{n} des BD recommandées ici',
  'listes.bandeau.reco.livresEtBd': '{livres} des livres et {bd} des BD recommandés ici',
  // Les listes des œuvres seulement évoquées (2026-11-02), accordées au nombre.
  'listes.evoquees.aussi': 'Aussi :',
  'listes.evoquees.film.one': 'film seulement évoqué',
  'listes.evoquees.film.many': 'films seulement évoqués',
  'listes.evoquees.serie.one': 'série seulement évoquée',
  'listes.evoquees.serie.many': 'séries seulement évoquées',
  'listes.evoquees.livre.one': 'livre seulement évoqué',
  'listes.evoquees.livre.many': 'livres seulement évoqués',
  'listes.evoquees.bd.one': 'BD seulement évoquée',
  'listes.evoquees.bd.many': 'BD seulement évoquées',
  'listes.lien.reco.film': 'Films recommandés',
  'listes.lien.reco.serie': 'Séries recommandées',
  'listes.lien.reco.livre': 'Livres recommandés',
  'listes.lien.reco.bd': 'BD recommandées',
  'listes.lien.evoquees.film': 'Films évoqués',
  'listes.lien.evoquees.serie': 'Séries évoquées',
  'listes.lien.evoquees.livre': 'Livres évoqués',
  'listes.lien.evoquees.bd': 'BD évoquées',
  'listes.a11y.liste': 'Liste SensCritique : {nom} (nouvel onglet)',
  'listes.episode.label': 'Playlist de l’épisode',
  'listes.episode.texte': 'La musique de cet épisode est dans la playlist',

  // Extrait audio (item #12)
  'audio.listenAt': 'Écouter à',
  'audio.listen': 'Écouter cet extrait',
  'audio.close': 'Fermer le lecteur',
  'audio.closeIcon': '✕',
  'audio.iframeTitle': 'Extrait YouTube de l’épisode',
  'audio.openOnAcast': 'Écouter sur Acast',
  'audio.openOnAcastA11y': 'Ouvrir l’extrait sur Acast',

  // Recherche (item #9)
  'search.title': 'Recherche',
  'search.metaTitle': 'Recherche — Reco',
  'search.placeholder': 'Rechercher une œuvre, un épisode, un invité…',
  'search.paletteOpen': 'Ouvrir la recherche',
  'search.paletteHint': 'Échap pour fermer · ↑↓ pour naviguer · Entrée pour ouvrir',
  'search.groupItems': 'Œuvres',
  'search.groupEpisodes': 'Épisodes',
  'search.groupGuests': 'Invités',
  'search.noResults': 'Aucun résultat pour cette recherche.',
  'search.loading': 'Chargement de l’index…',
  'search.error': 'Index indisponible — réessaie plus tard.',
  'search.hint': 'Tape au moins deux caractères pour lancer la recherche.',
  'search.resultsAria': 'Résultats de recherche',

  // Signalements (item #16, X3)
  'report.link': 'Signaler',
  'report.linkA11y': 'Signaler un problème sur cette recommandation',

  // Reco — badges de nature (Story 4). Libellés harmonisés (badge = bouton).
  // Politique 2026-07-07 : guestWork couvre l'auto-promo des invité·es ET des
  // hosts → libellé « Leur œuvre » (l'œuvre de qui parle dans l'épisode).
  'reco.guestWork.badge': 'Leur œuvre',
  'reco.guestWork.badgeA11y':
    'Œuvre présentée par un·e invité·e ou un host de l’épisode (auto-promotion)',
  // R4 B (27/11/2026) : date posée à la main, cf. `utils/sortieAnnoncee.ts`.
  'reco.sortieAnnoncee': 'Sortie annoncée le {date}',
  'reco.citation.badge': 'Mentionné',
  'reco.citation.badgeA11y':
    'Œuvre mentionnée dans l’épisode mais pas explicitement recommandée',

  // Page épisode — sections & ledes (M2). Apostrophes typographiques (N1).
  // VOCABULAIRE UNIQUE (audit d'interface du 2026-10-07, item #6) :
  //  - « mention »        = toute apparition d'une œuvre dans le podcast ;
  //  - « recommandation » = mention `kind=reco`, œuvres d'invité·es comprises ;
  //  - « œuvre évoquée »  = mention `kind=citation`, citée sans être conseillée.
  // Recommandations + œuvres évoquées = mentions, sur chaque page. Avant, le
  // même mot « mention » désignait tantôt le tout, tantôt les seules
  // citations, et les nombres affichés ne s'additionnaient plus.
  'episode.section.recommendations': 'Recommandations',
  // Quand l'épisode a aussi des œuvres d'invité·es : la section ne porte que
  // les recos SPONTANÉES, et l'en-tête annonce le total des deux. Sans ce
  // qualificatif, on lisait « 10 recommandations » puis « Recommandations
  // (4) » juste en dessous.
  'episode.section.recommendations.spontaneous': 'Recommandations spontanées',
  'episode.section.guestWorks': 'Leurs œuvres',
  'episode.section.citations': 'Évoqué dans l’épisode',
  // « distinctes des recommandations » contredisait l'en-tête, qui les compte
  // parmi elles (décision produit CR Story 4).
  'episode.lede.guestWorks':
    'Œuvres que les invité·es ou les hosts présentent eux-mêmes (spectacle, album, livre…), comptées parmi les recommandations de l’épisode.',
  'episode.lede.citations':
    'Œuvres évoquées par l’équipe ou les invité·es mais pas explicitement recommandées.',
  // Compteur d'en-tête (L1/N2). `{count}` = spontanées + « leurs œuvres »
  // (cohérent avec la carte annuaire et la meta OG). Breakdown facultatif
  // « dont … » quand il y a des œuvres présentées, sinon rien.
  'episode.count.recommendations.one': '{count} recommandation',
  'episode.count.recommendations.many': '{count} recommandations',
  'episode.count.guestWorks.one': 'dont 1 de leurs œuvres',
  'episode.count.guestWorks.many': 'dont {count} de leurs œuvres',
  'episode.count.citations.one': '{count} œuvre évoquée',
  'episode.count.citations.many': '{count} œuvres évoquées',

  // Œuvre (item #11, X2)
  'work.openA11y': 'Voir la page complète de l’œuvre',

  // Œuvre — page canonique (Phase 2 H10/X-3).
  // L4 : « Recommandée » ne compte QUE les recos (kind !== citation, œuvres
  // d'invité·es incluses). Une œuvre seulement évoquée (0 reco) bascule sur
  // la formulation « Mentionnée » (basée sur le total des mentions).
  'work.year.a11y': 'Année {year}',
  'work.stats.reco.one': 'Recommandée 1 fois',
  'work.stats.reco.many': 'Recommandée {count} fois',
  // Œuvre seulement évoquée (0 reco) : « Évoquée », le verbe de la timeline.
  'work.stats.mention.one': 'Évoquée 1 fois',
  'work.stats.mention.many': 'Évoquée {count} fois',
  // Suite de « Recommandée N fois » quand l'œuvre est AUSSI évoquée : les deux
  // nombres s'additionnent en « N mentions dans le podcast », le titre de la
  // chronologie juste en dessous.
  'work.stats.evoked.one': 'évoquée 1 fois',
  'work.stats.evoked.many': 'évoquée {count} fois',
  'work.description.reco.one': 'Recommandée 1 fois dans le podcast {source}.',
  'work.description.reco.many': 'Recommandée {count} fois dans le podcast {source}.',
  'work.description.mention.one': 'Mentionnée dans le podcast {source}.',
  'work.description.mention.many': 'Mentionnée {count} fois dans le podcast {source}.',
  'work.links.a11y': 'Liens externes',
  // Ces liens ouvrent une RECHERCHE chez le diffuseur : TMDB donne son nom,
  // jamais l'adresse directe de l'œuvre. Le dire évite de promettre au
  // visiteur une destination que le lien ne tient pas.
  'work.links.search': 'Chercher « {title} » sur {provider}',
  'work.links.searchMark': 'recherche',
  'work.heading.mention.one': 'Mention dans le podcast',
  'work.heading.mention.many': '{count} mentions dans le podcast',
  'work.heading.similar': 'Du même créateur',

  // MentionsTimeline
  'work.mentions.unknownEpisode': 'Épisode inconnu',
  'work.mentions.byReco': 'Recommandée par',
  'work.mentions.byCitation': 'Évoquée par',
  // Œuvre d'invité : présentée, pas recommandée (audit d'interface du
  // 2026-10-07, item #9 — même verbe que la ligne méta des cartes).
  'work.mentions.byGuestWork': 'Présentée par',
  'work.mentions.youtubeA11y': 'Ouvrir sur YouTube',
  'work.mentions.youtubeFallback': 'YouTube',

  // TrendingBadge
  // La pastille affichait « 🔥 14× » : un troisième nombre, sans unité, à côté
  // de « Recommandée 5 fois » et « 14 mentions ». Elle dit désormais ce qu'elle
  // est ; le compte, celui de la fenêtre, passe dans l'info-bulle.
  'work.trending.badge': 'Tendance',
  'work.trending.label':
    '{count} mentions au cours des {months} derniers mois',

  // Reports — formulaire (item #16, X3)
  'report.form.context.prefix': 'Signalement concernant :',
  'report.form.category.legend': 'Catégorie du signalement',
  'report.form.category.error': 'Erreur (mauvaise œuvre, titre, créateur·rice…)',
  'report.form.category.brokenLink': 'Lien cassé',
  'report.form.category.inappropriate': 'Contenu inapproprié',
  'report.form.category.suggestion': 'Suggestion / ajout d’information',
  'report.form.details.label': 'Détails',
  'report.form.details.hint':
    'Décris brièvement le problème (max {max} caractères).',
  'report.form.name.label': 'Ton nom (optionnel)',
  'report.form.email.label': 'Email (optionnel)',
  'report.form.email.hint':
    'Pour qu’on puisse te recontacter si on a besoin de précisions.',
  'report.form.wantCredit': 'Je veux être crédité·e comme contributeur·rice',
  'report.form.honeypot': 'Ne pas remplir',
  'report.form.submit': 'Envoyer le signalement',
  'report.form.mailto.label': 'Envoyer par email',
  'report.form.mailto.noscriptPrefix': 'Si le formulaire ne s’envoie pas,',
  'report.form.mailto.noscriptLink': 'écrivez-nous par email',
  'report.form.mailto.subjectPrefix': '[Signalement]',
  'report.form.mailto.bodySource': 'Source',
  'report.form.mailto.bodyReco': 'Reco',
  'report.form.mailto.bodyCategoryHint':
    'Catégorie : (error / broken-link / inappropriate / suggestion)',
  'report.form.mailto.bodyDetails': 'Détails :',
  'report.form.mailto.bodyCategoryLabel': 'Catégorie',
  'report.form.mailto.bodyFrom': 'De',
  'report.form.status.sending': 'Envoi en cours…',
  'report.form.status.success': 'Merci ! Signalement envoyé ({id}).',
  'report.form.status.errorPrefix': 'Erreur',
  'report.form.status.endpoint405':
    'Le formulaire n’est pas activé côté serveur. Utilise le lien email ci-dessous.',
  'report.form.status.network':
    'Erreur réseau. Utilise le lien email ci-dessous ou réessaie plus tard.',

  // Reports — page formulaire (/[source]/report/[recoId])
  'report.page.metaTitle': 'Signaler — {title}',
  'report.page.back': '← retour au catalogue',
  'report.page.backEpisode': '← retour à l’épisode',
  'report.page.title': 'Signaler un problème',
  'report.page.lede':
    'Tu as repéré une erreur, un lien cassé, ou tu veux nous suggérer une amélioration sur cette recommandation ? Merci !',

  // Reports — queue admin (/[source]/reports)
  'report.admin.metaTitle': 'Signalements — {source}',
  'report.admin.back': 'retour au catalogue',
  'report.admin.title': 'Signalements visiteurs',
  // `en attente` est invariable ; `résolu` / `écarté` s'accordent (0 et 1 →
  // singulier, même règle que `src/utils/plural.ts`).
  'report.admin.stats.pending': 'en attente',
  'report.admin.stats.resolved.one': 'résolu',
  'report.admin.stats.resolved.many': 'résolus',
  'report.admin.stats.dismissed.one': 'écarté',
  'report.admin.stats.dismissed.many': 'écartés',
  'report.admin.hintPrefix': 'Queue interne — non destinée au public. Pour résoudre/écarter un report, utilise',
  'report.admin.empty': 'Aucun signalement en attente. 🎉',
  'report.admin.recoLabel': 'Reco :',
  'report.admin.wantCredit': '★ veut être crédité·e',
  'report.admin.cat.error': 'Erreur',
  'report.admin.cat.brokenLink': 'Lien cassé',
  'report.admin.cat.inappropriate': 'Inapproprié',
  'report.admin.cat.suggestion': 'Suggestion',

  /*
   * Compteurs génériques (cross-fixer MX-7).
   *
   * F-M-7 : namespace partagé entre `meta.stats.*` (Fixer #24, page
   * annuaire source-internet.fr) et `stats.card.*` (Fixer #26, /stats).
   * Utilisé directement par `src/pages/[source]/stats.astro` pour les
   * cartes de la vue source.
   *
   * Les clés `meta.stats.*` et `stats.card.*` restent comme alias
   * rétro-compat (consumers re-pointeront dans une PR ultérieure, après
   * livraison Fixer #24 / #26). NE PAS purger maintenant — c'est encore
   * référencé dans `[source]/stats.astro`.
   *
   * Convention :
   *  - `items` : œuvres référencées (toutes mentions confondues).
   *  - `mentions` : occurrences (1 œuvre peut être mentionnée plusieurs fois).
   *  - `episodes` : épisodes datés.
   *  - `guests` : invité·es distincts (≃ contributeurs externes).
   *  - `podcasts` : sources indexées (forks Reco).
   *  - `uniqueWorks` / `uniqueGuests` : sous-ensembles dédupliqués.
   *  - `recommendations` : alias narratif de `mentions` quand le contexte
   *    parle de « recommandations » plutôt que de « mentions ».
   */
  'common.counters.items': 'œuvres référencées',
  'common.counters.mentions': 'mentions',
  'common.counters.episodes': 'épisodes',
  'common.counters.guests': 'invité·es',
  'common.counters.podcasts': 'podcasts indexés',
  'common.counters.uniqueWorks': 'œuvres uniques',
  'common.counters.uniqueGuests': 'invités uniques',
  'common.counters.recommendations': 'recommandations',

  // Méta-site (item #24) — source-internet.fr
  'meta.title': 'Source internet — l’annuaire des podcasts Reco',
  'meta.subtitle':
    'Les podcasts qui partagent leurs recommandations en JSON ouvert, sans tracker tiers, sans Amazon.',
  'meta.metaTitle': 'Source internet — annuaire des podcasts Reco',
  'meta.podcastCount.one': '{count} podcast indexé',
  'meta.podcastCount.many': '{count} podcasts indexés',
  'meta.stats.items': 'œuvres référencées',
  'meta.stats.mentions': 'mentions',
  'meta.stats.episodes': 'épisodes',
  'meta.stats.guests': 'invité·es',
  'meta.cta.visit': 'Visiter le site',
  'meta.cta.visitA11y': 'Ouvrir {site} dans un nouvel onglet',
  'meta.empty':
    'Aucun podcast n’est encore référencé. Reviens plus tard ou ajoute le tien.',
  'meta.podcast.back': '← retour à l’annuaire',
  'meta.podcast.hosts': 'Animation',
  'meta.podcast.rss': 'Flux RSS',
  'meta.podcast.manifesto': 'Manifeste du fork',
  'meta.podcast.lastUpdated': 'Dernière mise à jour',

  // Stats publiques (item #26 / ADR 0047)
  'stats.title': 'Statistiques publiques',
  'stats.metaTitle': 'Statistiques publiques',
  'stats.subtitle':
    'Tout le catalogue Reco en un coup d’œil — sans tracker tiers, calculé build-time.',
  'stats.subtitle.source':
    'Statistiques de {source} — sans tracker tiers, calculé build-time.',
  'stats.heading.global': 'Vue d’ensemble',
  'stats.heading.topGuests': 'Invités les plus prolifiques',
  'stats.heading.topWorks': 'Œuvres les plus mentionnées',
  'stats.heading.typeDistribution': 'Répartition par type d’œuvre',
  'stats.heading.monthly': 'Épisodes par mois',
  'stats.card.podcasts': 'podcasts indexés',
  'stats.card.episodes': 'épisodes',
  // Le total compte TOUTES les mentions publiques, œuvres évoquées comprises
  // (`recommendationsCount` = mentions non écartées) : « recommandations »
  // annonçait 1 260 là où l'accueil en dit 903 (audit du 2026-10-07, #6).
  'stats.card.recommendations': 'mentions',
  'stats.card.uniqueWorks': 'œuvres uniques',
  'stats.card.uniqueGuests': 'invités uniques',
  'stats.empty.topGuests': 'Aucun invité à classer pour l’instant.',
  'stats.empty.topWorks': 'Aucune œuvre à classer pour l’instant.',
  'stats.empty.typeDistribution': 'Pas encore assez de données.',
  'stats.empty.monthly': 'Pas encore d’épisodes datés.',
  'stats.col.mentions': 'mentions',
  'stats.col.episodes': 'épisodes',
  'stats.topList.nameHeader': 'Nom',
  'stats.chart.categoryHeader': 'Catégorie',
  'stats.chart.empty': 'Pas de données disponibles',
  'stats.typeDistribution.note':
    'Une œuvre est comptée sur son type principal (premier déclaré).',
  'stats.dataset.description':
    'Compteurs publics Reco : podcasts, épisodes, recommandations, œuvres uniques, invités.',
  'stats.generatedAt': 'Calculé le {date}',
  'stats.privacyNote':
    'Données calculées au build, agrégées, anonymes — aucun tracker tiers ne court côté visiteur.',
  'stats.back.source': 'retour au podcast',
} as const;

export type I18nKey = keyof typeof fr;
