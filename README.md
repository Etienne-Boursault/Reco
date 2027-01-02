# Reco

**« C'était quoi déjà, ce film dont ils parlaient dans l'épisode ? »**

Reco écoute un podcast, retrouve les films, livres, albums et spectacles qui y sont recommandés,
et en fait un site où l'on peut les chercher, savoir qui les a conseillés et où les trouver.

**[Voir le site en ligne : unebonnere.co](https://unebonnere.co)**

[![CI](https://github.com/Etienne-Boursault/Reco/actions/workflows/ci.yml/badge.svg)](https://github.com/Etienne-Boursault/Reco/actions/workflows/ci.yml)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)

[![La page « Toutes les recos » d'unebonnere.co : une recherche, des filtres par type d'œuvre et des cartes avec le titre, l'auteur, la personne qui recommande et les liens](docs/images/catalogue.png)](https://unebonnere.co)

Le premier site fait avec Reco rassemble plus de 1 000 recommandations entendues dans *Un Bon
Moment*, le podcast de Kyan Khojandi et Navo. Le code, lui, est prévu pour n'importe quel podcast.

## Ce qu'on y trouve

- **Chaque œuvre a sa fiche** : qui l'a recommandée, dans quel épisode, et des liens pour la voir,
  la lire ou l'écouter.
- **On cherche comme on se souvient** : par titre, par auteur, par épisode ou par type d'œuvre.
- **Recommander n'est pas évoquer** : une œuvre seulement citée au passage est rangée à part.
- **Les visiteurs peuvent signaler une erreur** depuis la fiche.

## Comment ça marche

```mermaid
flowchart LR
    A[Nouvel épisode] --> B[Transcription]
    B --> C[Repérage des œuvres]
    C --> D[Recherche des liens]
    D --> E{{Relecture humaine}}
    E --> F[Site]
```

Les machines écoutent, transcrivent et proposent. **Une personne relit, corrige et décide de ce qui
est publié.** Les modèles d'IA se trompent, et un titre mal entendu n'a rien à faire sur le site.

## Les principes

- **Des liens choisis** : les indépendants d'abord. Amazon et le groupe Bolloré n'apparaissent qu'en
  dernier recours, et c'est signalé.
- **Pas de pistage** : ni cookie, ni traceur extérieur. Le site compte ses visites lui-même, et
  chacun peut refuser.
- **Lisible par tous** : les contrastes et l'accessibilité sont vérifiés à chaque changement.

Le raisonnement complet est dans le [manifeste éthique](docs/manifeste-ethique.md).

## L'essayer chez vous

Il faut [Node.js 24](https://nodejs.org/) et [Python](https://www.python.org/). Ces commandes
montrent le site avec un podcast inventé, sans compte, ni clé, ni base de données :

```bash
git clone https://github.com/Etienne-Boursault/Reco.git
cd Reco
npm ci
npm run rendu
python -m http.server -d rendu 8000
```

Le site est alors sur <http://localhost:8000>.

## L'utiliser pour votre podcast

C'est possible, mais pas encore simple. Il faut aujourd'hui un serveur Node.js, une base MariaDB et
des clés d'accès aux services d'IA. Une installation facile, avec ou sans Docker, est prévue.

Pour commencer :

1. [Installer le projet](docs/tutorial/01-getting-started.md)
2. [Ajouter votre podcast](docs/tutorial/02-add-podcast.md)
3. [Traiter un épisode, pas à pas](docs/tutorial/03-pipeline-walkthrough.md)
4. [Mettre le site en ligne](docs/tutorial/04-deploy-static.md)
5. [Changer les couleurs, les polices et la langue](docs/tutorial/05-customize.md)

Ce dépôt contient le code, pas les fiches ni les images d'*Un Bon Moment*.

## Pour aller plus loin

- [Ce qui n'a pas marché](docs/pieges-et-echecs.md) : à lire avant de vous lancer, pour gagner du temps.
- [L'architecture](docs/architecture.md) et le [fonctionnement en détail](docs/fonctionnement.md).
- [Adapter Reco à votre podcast](docs/fork-guide.md).
- [Les décisions techniques](docs/adr/), avec leurs raisons.
- [Toute la documentation](docs/index.md).

Le site est fait avec [Astro](https://astro.build/), et la chaîne de traitement avec Python.

## Participer

Une erreur sur une fiche ? Signalez-la depuis le site. Une idée ou un défaut dans le code ?
[Ouvrez une issue](https://github.com/Etienne-Boursault/Reco/issues), ou lisez le
[guide de contribution](CONTRIBUTING.md) et le [code de conduite](CODE_OF_CONDUCT.md). Pour une
faille de sécurité, suivez [SECURITY.md](SECURITY.md).

## Licence

Le code est sous [licence MIT](LICENSE) : vous pouvez le reprendre, le modifier et le publier. Un
lien vers ce projet fait toujours plaisir, sans être obligatoire ([NOTICE](NOTICE)). Pour citer Reco
dans un travail, voir [CITATION.cff](CITATION.cff).
