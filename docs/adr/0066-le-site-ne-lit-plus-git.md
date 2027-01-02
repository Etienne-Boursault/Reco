# ADR 0066 — Le site ne lit plus Git

- **Statut** : Acceptée
- **Date** : 2026-12-31 (PR sans données)
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0058](0058-publication-sans-rebuild.md) (la base alimentée par les publications,
  dont le dernier point est « un dépôt de code sans données »),
  [ADR 0060](0060-autorite-editoriale-sauvegardes.md) (aucune donnée de podcast dans un dépôt de
  code), [ADR 0052](0052-donnees-visiteurs-durees-et-tiers.md) (vignettes servies par le site),
  [ADR 0009](0009-json-canonical-format.md) (le format JSON des fiches, inchangé)

## Contexte

Jusqu'ici le site pouvait encore lire ses données dans le dépôt, de trois façons : un mode où le
build écrivait toutes les pages depuis `src/content`, une source d'essai (`embarque`) qui servait
le corpus livré avec le code, et des vignettes prises dans `public/vignettes` quand la publication
ne les portait pas.

Tant que ces chemins existaient, les données ne pouvaient pas quitter le dépôt, et un site mal
réglé pouvait servir sans le dire un catalogue plus vieux que la dernière publication. Beaucoup de
tests lisaient aussi le vrai corpus : ils rougissaient quand une fiche changeait, pas seulement
quand le code cassait.

## Décision

- **Une seule source** : la base que remplit une publication. `RECO_CATALOGUE_SOURCE` ne vaut que
  `base`. Absente ou différente, le serveur répond 503. Le seul repli reste celui de l'ADR 0058 : si la base
  est illisible, la copie de la dernière publication, que le site garde lui-même.
- **Un seul mode de rendu** : à la demande. Le build n'écrit aucune page.
- **Les listes d'écoute et les vignettes** suivent le même chemin. Les listes arrivent dans la base
  par le canal signé ; une vignette n'est servie que depuis le dossier de données, d'après l'index
  de la publication en ligne. Si elle y manque, la réponse est 404.
- **Les tests jouent sur un podcast inventé**, « Les veillées du phare »
  (`tests/fixtures/corpus-exemple`, `listes-exemple`, `vignettes-exemple`). `npm run rendu` en écrit
  les pages dans `rendu/`, que lisent les contrôles d'accessibilité, de contraste et de liens.
- **Les vraies données se jugent à part**, par `npm run controle:donnees`, là où elles se trouvent
  (cf. `CONTRIBUTING.md`).
- **Les données dont se servent les outils** (exclusions, correspondances de plateformes) vivent
  sur la machine qui fait tourner la chaîne. Le déploiement refuse de partir si l'une manque.

## Conséquences

### Positives

- Un site mal réglé se voit tout de suite : il répond 503 au lieu de servir un vieux catalogue.
- La suite de tests ne dépend plus du contenu d'un épisode, et tourne sans aucune fiche réelle.
- Plus rien dans le code n'exige la présence des données : elles peuvent quitter le dépôt.

### Négatives

- Un hébergeur de fichiers statiques ne suffit plus : il faut Node et une base MariaDB.
- `npm run dev` sans base ne montre que les pages sans catalogue (mentions légales, recherche
  vide…) ; les autres répondent 500. Pour voir le site, `npm run rendu`, puis un serveur de
  fichiers sur `rendu/`.
- Une erreur propre aux vraies données n'est plus vue par la CI, seulement par
  `npm run controle:donnees`, qu'il faut penser à lancer.

### Notes

- Le retrait des fichiers eux-mêmes (`src/content`, `public/vignettes`, `tools/data`) est une étape
  à part : cette décision le rend possible, elle ne le fait pas.
- Le service `reco-site` de `docker-compose.yml` sert encore `dist/` comme des fichiers et ne montre
  plus les pages (cf. `README.md`).
- *Depuis le 1/1/2027 (« SD-Q2 A ») : les deux points ci-dessus sont faits. Le dépôt ne suit plus ces
  données, et `docker-compose.yml` n'a plus de service `reco-site` : l'image ne porte que les outils Python.*
