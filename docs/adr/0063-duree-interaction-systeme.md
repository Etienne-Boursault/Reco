# ADR 0063 — Durée de visite par tranches, « a interagi » et système d'exploitation

- **Statut** : Acceptée
- **Date** : 2026-12-01 (décidée dans la V1 sous le numéro 0055) ; reprise dans la V2 le 2026-12-07 (BV-1)
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0052](0052-donnees-visiteurs-durees-et-tiers.md) (durées de
  conservation), `src/utils/finDeVisite.ts`, `src/lib/audience/derive.mjs`,
  `src/lib/audience/agregat-visite.ts`, `src/lib/audience/signal.mjs`, page `/mentions-legales`

## Contexte

La mesure d'audience dit combien de pages sont servies et combien de visiteurs
reviennent, mais pas si une page est **lue** ou seulement ouverte, ni sur quel
type d'appareil. Le seul type d'appareil, « mobile » ou « ordinateur », mêlait
téléphone et tablette. L'éditeur veut pouvoir décider du format des pages
d'après la lecture réelle, sans suivre personne.

La V1 a pris cette décision sous le numéro 0055. Dans la V2, ce numéro est celui du
modèle canonique : la même décision porte le numéro 0063, le premier libre après 0062.

## Décision

- **AUD-1 A (1/12/2026) : la durée de visite et un oui/non « a interagi » sont
  mesurés dans le navigateur.** Au premier passage de la page en arrière-plan
  (`visibilitychange` vers `hidden`, ou `pagehide`), le navigateur envoie un
  signal de fin `{ nature: 'fin', chemin, tranche, interagi }`. La `tranche`
  range le temps de page visible en quatre classes (`moins-10s`, `10s-1min`,
  `1-5min`, `plus-5min`) ; `interagi` est vrai au premier geste (molette,
  clic, toucher ou touche du clavier) ; le défilement seul ne compte pas, car le
  navigateur en fait sans geste (position rendue, ancre, lien d'évitement). La
  durée exacte ne quitte jamais le navigateur. Les gardes sont celles de la
  « page vue » (refus, GPC, DNT, `webdriver`, pages non mesurables). Le serveur
  écrit une ligne `fin` avec l'empreinte du jour, sans identifiant nouveau, et la
  supprime au bout des mêmes 13 mois.
- **AUD-2 A (1/12/2026) : le pays** est déjà mesuré (déduit côté serveur) ; rien
  à ajouter.
- **AUD-3 B (1/12/2026) : appareil en trois valeurs et système.** `appareil`
  vaut `telephone`, `tablette`, `ordinateur` ou `inconnu` ; `systeme` vaut
  `ios`, `android`, `windows`, `mac`, `linux`, `autre` ou `inconnu`. Ils sont
  déduits de l'agent utilisateur sur le serveur, qui n'écrit que la catégorie.
- **L'agrégat ne prend pour visite qu'une ligne sans `nature`** : une ligne `fin`
  n'est jamais une page vue. Elle se rattache à sa visite par l'empreinte du jour
  et le chemin (`agregat-visite.ts`). Sans aucune ligne `fin` sur la période,
  `agregat-visite.ts` rend l'état « pas mesuré » et des valeurs nulles, jamais 0.
- **Dans la V2, le serveur reçoit les signaux avant la bascule de publication**
  (BV-1, 7/12/2026). `POST /api/vue` (page vue et fin de visite) et le clic d'une
  adresse exclue sont traités dans `traiter` (`src/server/serveur.mjs`), avant
  `traiterV2` : ils répondent même quand le catalogue n'est pas encore servi, au
  lieu du 503 d'attente. Écart à la V1, déclaré : si le dossier des mesures n'est
  pas inscriptible, le signal reçoit un 503 (la V1 répond 204), avec une seule ligne
  au journal. Le navigateur ne lit pas la réponse, donc rien ne casse.

## Écarté

- **Un envoi à chaque passage en arrière-plan** : recoudre plusieurs passages
  d'une même page demanderait un identifiant de visite, donc une donnée nouvelle
  sur le visiteur. Un seul envoi par document, au premier passage.
- **La durée exacte** : une valeur précise rend un visiteur plus reconnaissable ;
  quatre tranches suffisent à distinguer « ouvert » de « lu ».

## Limites

- Par défaut, la plupart des iPad comptent comme Mac (Safari demande la version
  ordinateur depuis iPadOS 13) : ils sont comptés comme ordinateur, et la
  catégorie tablette est surtout faite de tablettes Android (choix assumé, noté
  dans `derive.mjs`).
- Les lignes écrites avant le changement gardent `appareil: mobile` : elles sont
  comptées à part sous « mobile (avant) », jamais comme téléphone, et leur
  système est « inconnu ».
- Le temps est celui du premier passage visible puis en arrière-plan, pas la
  somme de plusieurs passages.
- « A interagi » **s'affiche, il ne trie pas encore** les visiteurs
  (`classement.ts` inchangé) : il faut quelques semaines de mesures pour régler
  un seuil.
- Le plafond journalier de lignes (`maxLignesJour`) est partagé entre les pages
  vues et les fins de visite : il est atteint plus vite qu'avant.
- Les clics vers les plateformes ne portent aucun identifiant : le filtre
  « visiteurs confirmés » ne leur est pas appliqué, et l'affichage le dit.
- L'affichage de « pas encore mesuré » sur les pages de l'éditeur n'est pas dans cette
  reprise : `agregat-visite.ts` n'a pas encore de lecteur (BV-3).

## Conséquences

- Positives : « lue ou seulement ouverte » devient mesurable ; téléphone et
  tablette se distinguent ; aucune donnée personnelle de plus.
- Négatives : la page de mentions légales est plus longue ; un fork qui garde la
  mesure doit adapter ses propres mentions (voir `docs/fork-guide.md`).
