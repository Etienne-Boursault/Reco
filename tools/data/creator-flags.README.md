# Signalements « situation de l'artiste »

Le fichier `tools/data/creator-flags.json` est **curé à la main**. Il permet d'afficher une
info-bulle ⚠️ à côté d'un créateur dont la situation (accusation, condamnation…)
justifie de contextualiser la mise en avant de son œuvre.

**Règle de sûreté** : n'ajoute une entrée que si tu peux la **sourcer**. Le champ
`source` (lien vers un article de presse fiable, une décision de justice, etc.)
est obligatoire. Formule la `situation` de façon **factuelle et neutre**
(« mis en examen pour… », « condamné en 2023 pour… »), au présent de l'état connu.

Le code ne fait qu'**afficher** ce que contient ce fichier — il n'invente rien.

## Format

```json
{
  "flags": [
    {
      "names": ["Nom Exact", "Variante d'orthographe éventuelle"],
      "situation": "Mis en examen en 2024 pour… (enquête en cours).",
      "source": "https://exemple-media.fr/article",
      "severity": "accusation"
    }
  ]
}
```

- **names** : liste des orthographes à faire correspondre au champ `creator`
  d'une reco. La comparaison ignore la casse, les accents et la ponctuation ;
  ajoute toutes les variantes que tu veux couvrir. Les ligatures (« œ », « æ »)
  ne sont pas dépliées : écris aussi la variante « oe », « ae ».
- **situation** : texte affiché dans la bulle. Court, factuel, sourcé.
- **source** : adresse `https://` obligatoire (ouverte dans un nouvel onglet).
- **severity** : `"accusation"` (présomption d'innocence — teinte orange) ou
  `"condamnation"` (teinte rouge). **Obligatoire** : un oubli ne se devine pas.

## Un fichier faux est refusé en entier

Ce sont des accusations contre des personnes : une erreur ne donne jamais « aucun
signalement » en silence (PR-SIGNALEMENTS, 1/1/2027). Sont refusés : un fichier
absent ou illisible (JSON faux, encodage autre qu'UTF-8 sans marque d'ordre),
`flags` absent ou vide, une clé inconnue, un champ manquant ou vide, une source
qui n'est pas en `https://`, un nom sans lettre ni chiffre latin, et un même nom
dans deux entrées. Le contrôle des données (`npm run controle:donnees`) échoue, le constructeur refuse de
construire la publication (le site garde la précédente, avec ses ⚠️), et l'outil
de relecture journalise l'erreur et l'affiche en haut de ses pages. Le message
nomme l'entrée par son rang. La règle est dans `src/lib/catalog/creatorFlags.ts`.

Sont aussi refusés, dans `names`, `situation` et `source`, les caractères de
commande (tabulation et saut de ligne compris), de mise en forme invisibles
(inversion du sens de lecture, espace de largeur nulle…) et les séparateurs de
ligne : tu lirais autre chose que ce qui sera publié.

## Du fichier au site

Le site ne lit pas ce fichier. Le constructeur de la publication le lit et écrit,
sur la ligne de chaque œuvre d'un créateur signalé, le champ `creatorFlag`
(situation, source, gravité, sans les noms). Les pages affichent ce champ, sans
comparer aucun nom. Une modification de la liste n'est donc publique qu'après la
publication suivante, une fois approuvée (« SD-Q1 B », 1/1/2027).

Le corpus d'exemple a sa propre liste, inventée
(`tests/fixtures/corpus-exemple/creator-flags.json`).

## Où ça s'affiche

- Site public : page œuvre et cartes de reco (⚠️ avec la situation et le lien de
  la source) ; cartes de galerie, d'œuvres similaires et de la page « Listes »
  (⚠️ avec la situation en info-bulle, sans lien : la carte est déjà un lien, la
  source est sur la page de l'œuvre).
- Outil de relecture (`/doutes`, `/ep`) : à côté du créateur, pour t'aider à
  décider quoi garder. Il lit le fichier lui-même (`tools/creator_flags.py`).
