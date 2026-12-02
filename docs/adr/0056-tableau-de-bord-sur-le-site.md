# ADR 0056 — Le tableau de bord de l'éditeur vit sur le site

- **Statut** : Acceptée (les deux adresses reçues par le serveur ; les pages
  `/bord` viennent ensuite et compléteront cette ADR)
- **Date** : 2026-12-01
- **Décideurs** : équipe Reco (éditeur)
- **Liens** : [ADR 0052](0052-donnees-visiteurs-durees-et-tiers.md) (durées de
  conservation), [ADR 0055](0055-duree-interaction-systeme.md) (mesures de
  visite), `src/server/bord-envoi.mjs`, `src/server/bord-action.mjs`,
  `src/lib/bord/`

## Contexte

L'éditeur veut un seul tableau de bord à ouvrir depuis un signet : l'audience,
l'épisode de la semaine et ses étapes, les liens morts, ce qui reste à faire.
Ce qu'il montre vient de deux endroits : le site lui-même (l'audience, les
signalements des visiteurs, les clics de l'éditeur) et la chaîne de
traitement des épisodes (passages, étapes, réseaux, liens morts, sorties,
état du dépôt). La chaîne ne peut pas être interrogée depuis le site.

## Décision

- **La chaîne envoie son résumé au site, le site ne l'interroge pas.** À la
  fin de chaque passage, la chaîne poste un résumé de ce qu'elle seule connaît
  à `POST /api/bord/resume`. Le site garde le dernier reçu
  (`tools/output/bord-site/resume.json`) et l'affiche avec son âge : si la
  chaîne se tait, le site continue de répondre et dit « périmé » au lieu de
  tomber. Le site n'a aucun accès à la chaîne à garder ni à protéger : il
  reçoit un document, il valide, il range.
- **Une seule clé, celle de `/audience`.** Pour l'envoi, elle voyage dans
  l'en-tête `X-Reco-Cle` (une adresse finit dans les journaux). Pour les
  clics, un formulaire ne pouvant pas poser d'en-tête, elle est un champ caché
  du corps. Une seconde clé a été écartée : un secret de plus à poser et à
  renouveler. Sans clé configurée, ces adresses n'existent pas.
- **L'ordre des contrôles est une décision, et il est testé.**
  - *Envoi du résumé* : la clé d'abord (404 pour toute méthode, sans lire le
    corps) ; la méthode (405) ; six envois par minute au plus, comptés sur les
    seuls appels à clé valide (429), pour qu'on ne puisse pas bloquer la
    chaîne en devinant des clés ; la taille (64 Kio, 413) et la durée du corps
    (5 s, 408) ; le JSON puis la liste blanche (400, « format refusé » pour une
    version inconnue, ou instant de génération à plus de 10 minutes dans le
    futur) ; le rejeu (409) ; l'acquittement des clics, puis l'écriture
    atomique du résumé : si l'acquittement échoue, rien n'est gardé et le
    renvoi de la chaîne reprend au lieu de recevoir un 409 qui laisserait
    appliquer deux fois la même action.
  - *Clic* : la clé du corps (404 pour tout ce qui précède sa lecture, y
    compris un corps trop gros ou trop lent : sans clé, rien ne se distingue
    d'une adresse inconnue) ; même hôte (403) ; le type (400) ; le résumé
    gardé (409 s'il manque ou ne se lit pas) ; la cible, qui doit figurer dans
    ce résumé (409) ; l'enregistrement.
- **Le résumé est une liste blanche** (`src/lib/bord/resume-recu.mjs`) :
  chaque champ est vérifié et chaque objet reconstruit ; un champ inconnu
  n'entre pas, une liste trop longue est refusée, un lien affiché doit être
  `https:`, et aucun texte écrit par la chaîne ne peut décrire une machine
  (chemin, adresse IPv4 ou IPv6, nom local, image). Les textes qui viennent du
  corpus ou de Whisper (titres, commentaire, graphies) ne sont pas filtrés : un
  titre qui ressemble à une adresse est une donnée, et le refuser figerait le
  tableau de bord. Un fichier témoin (`tests/fixtures/bord/resume-exemple.json`) est le
  contrat entre l'envoyeur et le site.
- **Le rejeu.** Un résumé dont l'instant de génération est plus ancien que
  celui du résumé gardé est refusé. Le même instant est un renvoi : les clics
  sont acquittés de nouveau, le résumé n'est pas réécrit. Un instant à plus de
  10 minutes dans le futur est refusé (400) : sans cette borne, un résumé daté
  de demain ferait refuser tous les vrais envois jusqu'à demain. Exception : un gardé daté de plus d'un
  jour dans le futur (horloge déréglée) est remplacé, et le journal le dit. Un
  gardé illisible n'a pas d'historique : le nouveau le remplace, et le journal
  le dit.
- **Les clics sont des formulaires HTML ordinaires**, sans script. Un clic
  s'enregistre « demandé » (`actions.json`) ; la chaîne le lit dans la réponse
  à son envoi suivant, l'applique, et le dit dans le résumé d'après, que le
  site acquitte. La réponse porte les clics en attente (50 au plus, avec le
  total, les plus anciennes demandes d'abord) ; si le magasin est illisible,
  elle dit `null`, jamais une liste vide. Seule une demande encore en attente
  est un doublon : une action déjà faite ou échouée dont la cible est encore
  proposée se redemande (la PR de retrait a pu être refermée).
- **Un clic ne vise qu'une cible que le dernier résumé propose** : un épisode
  dont le commentaire YouTube est attendu, ou un lien mort listé avec son
  bouton. Même nom d'hôte exigé (le port n'est pas comparé : derrière le
  mandataire, `Host` peut porter un port que `Origin` n'a pas ; la clé reste
  exigée) : `Origin` comparé à `Host`,
  `Sec-Fetch-Site` `same-origin` s'il est présent, `Origin: null` refusé. Les
  pages `/bord`, quand elles existeront, seront servies avec
  `Referrer-Policy: same-origin`, sous lequel le navigateur envoie le vrai
  `Origin` ; sous `no-referrer` il enverrait `null` et chaque clic serait
  refusé.
- **Retirer un lien passe par une PR de contenu**, jamais par une écriture
  directe sur la branche principale : la chaîne retire le lien de la fiche, le
  range dans `linksRejected` (il ne revient pas) et pousse une branche ; le
  lien disparaît du site à la fusion, comme tout contenu poussé par la chaîne.
- **Rien d'inutile n'est gardé.** Une action ne porte que son identifiant, son
  type, sa cible, son heure et son état : ni adresse IP, ni agent. Au plus 200
  actions ; celles acquittées depuis plus de 90 jours sont purgées par
  `retention.mjs`, qui purge les actions dans son propre bloc : une erreur sur
  les mesures ne la saute pas.
- **Les fichiers d'état** (`resume.json`, `actions.json`) se calculent sous
  une racine passée en paramètre ; les tests n'écrivent jamais dans le vrai
  dossier. Un fichier illisible n'est jamais réécrit (le site dit « inconnu »).

## Écarté

- **Que le site interroge la chaîne** : il faudrait lui donner un accès et un
  secret de plus, et une chaîne éteinte ferait tomber le tableau de bord.
- **Une seconde clé pour l'envoi** : un secret de plus à poser.
- **Accepter `Origin: null`** pour que les clics passent sous `no-referrer` :
  cela affaiblit le contrôle de l'origine ; la politique de référent
  `same-origin` règle la cause.
- **Un témoin (cookie) à la place de la clé dans l'adresse** : un état de plus
  côté navigateur, pour un signet qui fonctionne déjà.
- **Un bouton « Annuler »** : une PR ouverte par erreur se referme.
- **Un `GET` à part pour les clics en attente** : la réponse à l'envoi les
  porte déjà, dans le même passage.
- **Écrire directement sur la branche principale pour retirer un lien** : cela
  contournerait le contrôle d'intégration.

## Limites

- La limite de six envois par minute est en mémoire : elle repart de zéro au
  redémarrage. Les deux fichiers d'état sont relus et réécrits en entier, sans
  verrou : un seul processus sert le site.
- **La clé de `/audience`, qui ne servait qu'à lire, donne désormais le droit
  d'écrire** : avec elle, on peut forger le résumé (donc des liens affichés
  sur la page) et demander le retrait d'un lien. C'est pourquoi la chaîne ne
  retire qu'un lien qui figure dans sa propre liste de liens morts, et jamais
  une adresse que le site lui donne seule. Une clé fuitée est donc plus grave
  qu'avant : la renouveler est la réponse.
- La redirection 303 qui suit un clic porte la clé dans l'adresse (`?cle=`),
  comme l'ouverture de `/audience` : la clé finit donc dans l'historique du
  navigateur et dans les journaux. C'est le prix d'un signet qui marche sans
  script ni cookie.
- Une action jamais acquittée (chaîne coupée longtemps) n'est jamais purgée et
  compte dans les 200 : au-delà, un clic est refusé plutôt qu'une action
  évincée.
- Un clic refusé s'affiche comme une page de texte, sans retour au tableau de
  bord.
