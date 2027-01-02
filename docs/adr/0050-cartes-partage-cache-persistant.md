# ADR 0050 — Une carte de partage par œuvre, et un cache qui survit aux builds

- **Statut** : Acceptée
- **Amendée par** : ADR 0058 (publication sans rebuild : cartes à la demande), le 2026-11-01 ;
  PR-06a de la V2 (le cache dans le dossier de données, écrit d'un coup), le 2026-11-17
- **Date** : 2026-10-07
- **Décideurs** : équipe Reco
- **Liens** : ADR 0021 (SEO / OG / sitemap), rapport
  [`interface-rapport-2026-10-07`](../interface-rapport-2026-10-07.md) §3

## Contexte

Les cartes de partage (Open Graph) sont rendues au build par Satori puis
resvg. Seuls l'accueil et la source en avaient une ; une œuvre ou un épisode
partagés montraient la carte générique ou la vignette YouTube, qui ne dit
rien des recommandations.

La direction « Étiquette » (un panneau d'accent, un chiffre géant) a été
retenue pour l'accueil, les galeries, les épisodes et les œuvres. Les œuvres
n'en recevaient qu'à partir de deux mentions, pour limiter le coût au build.
L'éditeur a levé ce seuil : « avoir un build long n'est pas un souci ».

Deux constats en mesurant ce coût :

1. Le cache des cartes vivait dans `dist/.cache/og`. `astro build` vide
   `dist/` au début de chaque build : le cache n'avait jamais servi d'un
   build à l'autre (vérifié avec un fichier témoin).
2. Sa clé portait sur les données de la carte (titre, chiffres). Tant que le
   cache disparaissait, c'était sans conséquence ; persistant, il aurait
   resservi les anciennes images après une retouche du gabarit, sans que
   rien ne le signale.

## Décision

- Toute fiche d'œuvre a sa carte dès sa première mention
  (`MENTIONS_MIN_CARTE_OEUVRE = 1`, `src/lib/og/cartes.ts`).
- Le cache vit à la racine du dépôt, `.cache/og` (ignoré par git). Le
  déploiement (`git fetch && git reset --hard && npm run build`) ne touche
  pas aux fichiers ignorés : le cache survit d'un déploiement à l'autre.
- La clé est l'empreinte SHA-256 de l'**arbre** produit par le gabarit
  (styles et textes compris), des options de rendu et de l'empreinte des
  polices (`src/lib/og/renderer.ts`). Toute modification visible change la
  clé ; une carte inchangée est relue telle quelle.
- Le cache reste best-effort : une erreur d'écriture n'échoue jamais un build.

## Conséquences

- Positives : 1 073 cartes d'œuvre (1 202 PNG, 53 Mo). Build à froid 299 s,
  build suivant 21 s — plus rapide qu'avant les cartes (51 s), le cache
  évitant aussi l'accueil et les galeries.
- Négatives : le premier build chez l'hébergeur dure ~5 min. Le cache ne se
  purge pas : les images d'un gabarit abandonné restent sur disque
  (`rm -rf .cache/og` remet à zéro, au prix d'un build à froid).
- Notes : un `git clean -fdx` dans la procédure de déploiement effacerait le
  cache sans rien casser, mais chaque build redeviendrait un build à froid.

## Amendement du 2026-11-17 (PR-06a de la V2, PR06-D10, D31, D42, D49)

- Dans un build de la V2 (`RECO_CATALOGUE_SSR=1`), les cartes se dessinent à
  la demande : le cache vit sous `<dossier de données>/cartes`
  (`RECO_DONNEES_DIR`, par défaut `reco-donnees`), un dossier que le
  déploiement ne remplace pas, résolu à chaque rendu. L'endpoint des cartes le
  donne au renderer (`dossierCache`) ; le build de la V1 garde `.cache/og`.
  Un dossier qui ne se résout pas (variable vide) coupe le cache, jamais la
  carte, et le journal le dit une fois.
- Deux requêtes d'une même carte peuvent se croiser : le PNG s'écrit dans un
  fichier provisoire, renommé d'un coup, et un fichier n'est relu que s'il a
  la signature PNG en tête et le bloc `IEND` en queue (57 octets au moins) ;
  sinon il est redessiné et réécrit, avec une ligne de journal. La règle vaut
  aussi pour la V1.
- La clé ne change pas. Le cache ne se purge toujours pas : chaque publication
  qui change les chiffres d'une carte en ajoute une (une issue de purge, avec
  la mesure de croissance).
