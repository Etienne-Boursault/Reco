# ADR 0065 — Les pages du tableau de bord dans la V2

- **Statut** : Acceptée
- **Date** : 2026-12-07 (BV-3)
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0063](0063-duree-interaction-systeme.md) (mesure d'audience et clé de
  `/audience`), [ADR 0064](0064-reception-du-bord.md) (le résumé et les clics),
  `src/routes/bord/[...onglet].astro`, `src/lib/bord/` (`onglets.mjs`, `lecture.ts`,
  `lecture-clics.ts`, `fiches-signalements.ts`, `presentation-audience.ts`),
  `src/components/bord/`, `src/styles/bord.css`, `src/server/catalogue/routes.mjs`,
  `src/server/catalogue/routesDuBuild.mjs`, `src/routes/api-bord.ts`

## Contexte

L'ADR 0064 a donné au site de la V2 de quoi **recevoir** le résumé de la chaîne et les clics de
l'éditeur. Il manquait les pages qui les montrent : le tableau de bord de l'éditeur, cinq onglets
sous `/bord`, qui existent dans la V1. Le site de la V2 ne peut pas lire le catalogue avant la
bascule de publication, et la V1 lisait dans le corpus (`astro:content`) les titres des pages et
des recos que ces onglets affichent. Il fallait donc décider d'où viennent ces titres, et comment
une page rendue à la demande reste servie avant la bascule.

## Décision

Toutes ces décisions datent du 7/12/2026.

- **Mêmes adresses, mêmes cinq onglets que la V1** (BV-Q2 A) : `/bord` (Général), `/bord/audience`
  (filtre `?qui=` : confirmés par défaut, incertains, tout), `/bord/a-faire`, `/bord/episode`,
  `/bord/coulisses`. `/bord/marche`, ancienne adresse de la V1, redirige (302) vers
  `/bord/coulisses` : elle n'est pas un sixième onglet, et `POST /bord/action` n'accepte pas
  `onglet=marche`. Les adresses et le filtre vivent dans `src/lib/bord/onglets.mjs`, lu par le
  clic, le serveur, la page et `/api/bord` (une seule liste, F2).
- **La clé de `/audience` ouvre les pages** (BV-Q3 A) : `?cle=` dans l'adresse, comme `/audience`
  (un signet suffit ; c'est un secret partagé, pas une authentification). Sans clé configurée,
  avec une fausse clé ou pour un onglet inconnu : 404 en texte « Page introuvable ». Aucune
  variable nouvelle. Les pages portent `noindex, nofollow`, `frame-ancestors 'none'` et n'ont
  aucun script : les boutons sont des formulaires vers `POST /bord/action`.
- **« Supprimer le lien » passe par le registre et attend sa publication** (BV-Q4 A) : un lien
  supprimé s'affiche « inscrit au registre, en attente de publication », sans bouton, jusqu'à ce
  que la chaîne ne liste plus l'action. Le résumé gagne pour cela la valeur d'état
  `en-attente-publication` dans `resume.actions` (`ETAT_APRES_RENDU`, `actions.mjs`), qui
  acquitte l'action comme `appliquee` et `pr-ouverte`.
- **`/bord` hors catalogue** (BV-Q8 A) : les six adresses sont dans `HORS_CATALOGUE`
  (`routes.mjs`, prises d'`onglets.mjs`) ; le bord répond avant la bascule, comme `/audience`. La
  page est injectée par `routesDuBuild.mjs` sous `RECO_SSR=1` et n'importe ni `Layout.astro`, ni
  le lecteur du catalogue, ni `astro:content` : la boucle du graphe de ROU-7
  (`tests/server/routage.test.ts`) refuse désormais ce dernier spécificateur, pour `/audience`
  comme pour le bord. Avant la bascule, `/bord/x` reçoit le 503 du catalogue ; après, la page 404.
- **Les titres viennent de la chaîne** (BV-Q8 A) : une brique facultative `titres` du résumé,
  sans corpus et sans changer la version du schéma (1) : `pages` (50 entrées `{ chemin, titre }` au
  plus, chemin interne) et `recos` (20 entrées `{ source, id, titre, page }` au plus). Même
  règle de texte que les autres champs. Un résumé sans elle reste valide.
- **Une page lit le résumé gardé, jamais la chaîne** : `tools/output/bord-site/resume.json` et
  `actions.json` (ADR 0064), et, pour les signalements et l'audience que le site lit lui-même,
  `tools/output/reports/` et les mesures. Tant que la chaîne n'a rien envoyé (BV-4), chaque
  onglet dit « Inconnu : la chaîne n'a encore rien envoyé ».
- **Aucune règle `/bord` dans le plan du site** (`reglesSitemap.ts` n'est pas touché) : le plan de
  la V2 ne liste que les routes de `src/pages` (`ROUTES_DU_SITEMAP`), une route injectée n'y entre
  jamais. La règle de la V1 (`/\/bord(\/|$)/`) y serait morte, et trop large (une fiche dont un
  segment vaut `bord`). La mesure d'audience ignore déjà `/bord` (`CHEMINS_IGNORES`).

## Ce que voit l'éditeur : l'affichage d'un clic

L'état d'un bouton se lit dans `lecture-clics.ts` (`etatDuClic`, `empechementDuClic`,
`gestesEnCours`). Un bouton n'est affiché que si `cibleProposee` (la règle que `POST /bord/action`
applique, importée, jamais recopiée) l'accepte : un bouton visible est un clic accepté.

| Ce qui est lu | Ce que la page montre | Bouton |
|---|---|---|
| panne du disque sur `actions.json`, ou fichier illisible | « état des clics inconnu » (journal pour la panne) | aucun |
| aucune action, cible proposée, historique non plein | la ligne | le bouton |
| aucune action, lien non retirable | la ligne et la raison de la chaîne | aucun |
| aucune action, retirable mais adresse refusée | la ligne, « adresse refusée » | aucun |
| aucune action, 200 clics déjà gardés | « historique des clics plein » | aucun |
| demandée, pas encore remise | « En cours » : « demandé le … » | « Annuler » |
| demandée, remise à la chaîne | « En cours » : « remis à la chaîne le … » | aucun |
| faite, la chaîne dit `pr-ouverte` | « En cours » : « PR ouverte » | aucun |
| faite, la chaîne dit `en-attente-publication` | « En cours » : « inscrit au registre, en attente de publication » | aucun |
| faite, `appliquee` ou absente d'un résumé lu, cible encore proposée | « appliqué le … » | le bouton, même historique plein |
| faite, cible plus proposée | la ligne quitte la liste | |
| échouée | « refusé : raison » | le bouton si la cible est proposée |
| résumé absent, illisible ou en panne, action demandée | « En cours » | « Annuler » si pas remise |
| résumé absent, illisible ou en panne, action faite | « En cours : état inconnu » | aucun |

« Traité » et « Écarté » d'un signalement ne passent pas par cette table : le serveur les écrit
tout de suite et la ligne quitte la liste.

**Une panne du disque** (droit refusé, dossier à la place du fichier) se dit « Inconnu » avec une
ligne de journal (code et appel système, ni chemin ni contenu), jamais un 500 : `estPanneDuDisque`
(`requete.mjs`) trie. Un défaut du code (une `TypeError`) remonte en 500. Un signalement sauté ou
une audience qui lève se disent « inconnu », jamais « aucun ».

## Changements de contrat pour la chaîne (BV-4)

- **`titres`** : la chaîne la remplit d'après `pagesATitrer` et `signalements.enAttente` de
  `GET /api/bord`. Facultative ; un ancien résumé reste valide.
- **`en-attente-publication`** : acceptée côté V2 avant que la chaîne ne l'envoie. Le site de la V1,
  en production jusqu'à la bascule, refuserait **tout** le résumé qui la porte : la chaîne ne
  l'envoie qu'au site de la V2 ; `titres` est seulement ignorée par la V1.
- **`GET /api/bord`** rend deux champs de plus : `signalements.enAttente` passe de 5 à **10**
  entrées, la liste exacte que l'onglet À faire montre (`choisirEnAttente`, la même fonction des
  deux côtés ; égalité de date départagée par l'identifiant), chacune avec sa `source` ; et
  `pagesATitrer`, la réunion sans doublon des 5 premières pages sur 7 jours des trois classes de
  `?qui=`, plus les pages déjà rendues sur 7 et 30 jours (25 chemins au plus). Le
  `bord_afaire.py` de la V1 ne lit que la liste et `total` : il reste compatible, mais sa
  docstring (« les 5 plus récents ») passe à 10.
- **Un lien déjà au registre** : après `en-attente-publication`, quand la chaîne ne liste plus
  l'action, un lien encore présent dans `liensMorts` avec `retirable` redonnerait le bouton.
  BV-4 garantit l'un des deux : `liensMorts` exclut les liens déjà dans `linksRejected`, ou une
  demande sur un lien déjà au registre est rendue `appliquee` sans rien écrire.

## Écarts visibles à la V1

- Une page entrée dans les premières depuis le dernier résumé **garde son adresse** jusqu'au
  résumé suivant (son titre n'est pas encore reçu) ; une reco signalée depuis se dit « titre pas
  encore reçu ». Pour qu'aucun titre ne manque ensuite, `/api/bord` donne à la chaîne la liste de
  ce que les onglets montrent.
- Un lien supprimé affiche « en attente de publication » au lieu de « PR ouverte » (Q4 A).
- Les accueils de podcast (un chemin sans fiche) **montrent leur chemin** faute de titre.
- Une panne du disque se dit « inconnu » avec une ligne de journal ; la V1 l'avalait.
- Un historique de clics plein dit « historique des clics plein », au lieu d'un bouton que le clic refuserait (`trop-d-actions`).
- Un clic remis à la chaîne n'a plus de bouton « Annuler » (la chaîne l'applique à son prochain
  passage) ; un lien dont l'adresse est refusée est montré sans bouton.
- Les pages sont **sombres seulement** (`bord.css`, copie conforme de la V1).

## Écarté

- **Lire les titres dans le corpus** (`astro:content`) comme la V1 : la V2 ne le peut pas avant la
  bascule, et ce serait faire dépendre le bord du catalogue.
- **Une clé à part** (BV-Q3 B), **une forme nouvelle des adresses** (BV-Q2 B) : voir l'ADR 0064.
- **Une règle `/bord` dans le plan du site** : voir plus haut.

## Limites

- **Fusion seule, sans BV-4** : les pages répondent, mais chaque onglet dit « Inconnu » tant que la
  chaîne n'envoie rien ; signalements et audience, que le site lit lui-même, s'affichent sans
  titres.
- **Le passage d'essai** vérifie à la main ce que les tests ne voient pas : un clic réel sur chaque
  onglet, la page 404 d'Astro construite sur un `POST` au corps déjà lu, les contrastes de
  `bord.css` (la bordure des onglets inactifs est à 2,5 pour 3 voulu, copie de la V1), et le temps
  de `/api/bord`, qui lit trois fois de plus les mesures de 7 jours.
- **`check_a11y.mjs` et `check_contrast.mjs`** ne voient ni une page rendue à la demande ni
  `bord.css` : les gardes de la page sont dans `tests/bord/test_page_bord.test.ts`.
