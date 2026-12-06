#!/bin/sh
# Un passage de la chaîne Reco sur venus. Lancé par cron (cf. README.md).
#
# Ordre : mise à jour du dépôt, détection, lecture des bandeaux de l'écran (détachée, en parallèle de la
# suite), transcription, extraction, rapprochement des bandeaux avec l'audio, puis finalisation des épisodes que
# l'humain vient de relire. Chaque étape tourne dans un conteneur jetable (`docker compose run --rm`).
#
# L'extraction, le rapprochement et la finalisation prennent le verrou pipeline que la page de
# validation tient tant qu'elle tourne (tools/review_lock.py). On n'arrête donc
# `reco-review` que le temps de ces étapes — une à deux minutes — et seulement
# si `a-extraire`, `a-rapprocher` ou `a-finaliser` répond qu'il y a du travail.
#
# Avec RECO_BANDEAUX=1 dans le .env (coupé, rien de ce qui suit n'a lieu) : les bandeaux de l'écran sont lus dès
# la détection, par une lecture détachée que le passage n'attend pas (demande d'Étienne du 4/12/2026 : en
# parallèle de la transcription) ; l'extraction inscrit l'épisode au rapprochement ; l'étape rapprocher, sous le
# verrou, range chaque bandeau lu face aux cartes de l'audio et
# réécoute l'audio autour de ceux qu'elle n'a jamais vus : quelques appels du modèle de 10 à 30 s chacun (la page
# de validation reste arrêtée jusqu'à 2 min de plus). Elle repasse à chaque passage, pour un bandeau lu après
# l'extraction. Le modèle de l'extraction complète ne reçoit jamais les bandeaux (décision du 1/12/2026 :
# l'audio et l'écran vont en parallèle, et un bandeau sans carte n'en reçoit une que si l'audio dit l'œuvre).
set -u
cd /home/etienne/docker/reco || exit 1
mkdir -p logs
exec >>"logs/tick-$(date +%Y-%m).log" 2>&1

# Un seul passage à la fois : une transcription dure ~17 min, et le cron repasse
# toutes les 10 min le dimanche.
exec 9>/tmp/reco-tick.lock
flock -n 9 || exit 0

horodater() { printf '%s — %s\n' "$(date -Iseconds)" "$*"; }
# Suivi des passages pour le tableau de bord (R2 B du 27/11/2026, TB-1 C du
# 28/11/2026) : une ligne JSON par passage dans passages.jsonl (début, fin, étapes
# lancées parce que leur sonde a répondu oui, étapes en échec), les 200 dernières.
# Pendant le passage, `en-cours` porte son début (effacé à la fin de la note).
# Le dossier est sous tools/output/, que Git ignore et que le conteneur de la page
# voit. Une erreur du suivi ne doit jamais arrêter la chaîne : l'écriture finit par
# `|| true`, et chaque variable a une valeur avant d'être lue (set -u).
BORD="${RECO_BORD_DIR:-depot/tools/output/bord}"
DEBUT=$(date -Iseconds)
LANCEES=""
ECHECS=""
lance() { LANCEES="${LANCEES:+${LANCEES},}\"$1\""; }
echec() { ECHECS="${ECHECS:+${ECHECS},}\"$1\""; shift; horodater "$@"; }
noter_passage() {
  mkdir -p "${BORD}" \
    && printf '{"debut":"%s","fin":"%s","lancees":[%s],"echecs":[%s]}\n' \
      "${DEBUT}" "$(date -Iseconds)" "${LANCEES}" "${ECHECS}" >>"${BORD}/passages.jsonl" \
    && tail -n 200 "${BORD}/passages.jsonl" >"${BORD}/passages.jsonl.tmp" \
    && mv "${BORD}/passages.jsonl.tmp" "${BORD}/passages.jsonl" \
    && rm -f "${BORD}/en-cours"
}
outil() {
  docker compose run --rm -T pipeline \
    python traiter_nouveaux_episodes.py --source un-bon-moment "$@"
}

horodater "passage"
# Le passage tourne : le tableau de bord le sait par ce fichier, que `noter_passage`
# efface à la fin (sans lui, une longue transcription faisait crier
# au retard). Resté après un échec de la note, il passe pour un passage bloqué.
{ mkdir -p "${BORD}" && printf '%s\n' "${DEBUT}" >"${BORD}/en-cours"; } \
  || horodater "suivi du passage en cours impossible" || true
git -C depot pull --ff-only --quiet \
  || echec git-pull "git pull impossible : passage sur la copie locale"
# Rattrapage des graphies (2026-12-01) : un nom corrigé après la finalisation, par un commit
# de contenu direct, entre au registre ici ; idempotent, sans verrou (tools/graphies.py).
docker compose run --rm -T pipeline python graphies.py   || echec graphies "rattrapage des graphies en échec"
outil detecter   || echec detecter "détection en échec"
# Les bandeaux de l'écran (« BV1 B », 1/12/2026) : un complément de la transcription, jamais une condition. Lus
# dès la détection, en parallèle de la transcription (demande d'Étienne du 4/12/2026) : la lecture part détachée,
# et le passage continue sans l'attendre. La sonde rend 0 (un épisode à lire) ou 3 (rien, ou RECO_BANDEAUX absent
# du .env) ; tout autre code est un échec, noté, puis la chaîne continue : 1 est ce que rend `docker compose run`
# quand le démon ne répond pas, ou Python sur une exception avant `main`, d'où ce code propre à « rien »
# (tools/bandeaux_v1.py). Sans verrou pipeline ni arrêt de la page de validation : l'étape n'écrit que sous
# output/bandeaux/ (jamais l'état de la chaîne).
# Plafond (F26) : une seule lecture à la fois, tenue par le verrou /tmp/reco-bandeaux.lock que la lecture garde
# jusqu'à sa fin (le passage ferme le sien juste après le lancement, et la lecture ferme celui du passage, fd 9,
# pour que le passage suivant ne l'attende pas : dans un sous-shell, par `exec 9>&-` ; sous dash, `fond 9>&- &`
# en gardait une copie, et les passages suivants sortaient sans rien faire, vu par la CI de la PR #280 le
# 6/12/2026) ; un passage qui le trouve pris ne relance rien. La lecture est
# bornée (RECO_BANDEAUX_BORNE, 600 s) : sur 124 (borne) ou 137 (tué), `timeout` n'a coupé que le client Docker,
# et `docker stop` arrête le conteneur, qui porte un nom propre au passage (le service a déjà son
# `container_name`). Son code de sortie est écrit dans lire-bandeaux.code ; le passage suivant le lit sous le
# verrou, note un échec s'il n'est pas 0, puis l'efface. Sa sortie va dans logs/bandeaux-<mois>.log.
BANDEAUX_CODE="${BORD}/lire-bandeaux.code"
lire_bandeaux_en_fond() {
  NOM="reco-bandeaux-$$"
  # RECO_BANDEAUX_BORNE : la borne en secondes, que seul l'essai de ce script règle.
  timeout --kill-after=60s "${RECO_BANDEAUX_BORNE:-600}" \
    docker compose run --rm -T --name "${NOM}" pipeline \
    python traiter_nouveaux_episodes.py --source un-bon-moment lire-bandeaux --une
  CODE=$?
  case "${CODE}" in 124 | 137) docker stop "${NOM}" || horodater "arrêt du conteneur ${NOM} impossible" ;; esac
  horodater "lecture des bandeaux finie (code ${CODE})"
  mkdir -p "${BORD}" && printf '%s\n' "${CODE}" >"${BANDEAUX_CODE}.tmp" && mv "${BANDEAUX_CODE}.tmp" "${BANDEAUX_CODE}"
}
exec 8>/tmp/reco-bandeaux.lock
if ! flock -n 8; then
  horodater "lecture des bandeaux encore en cours : pas de nouvelle lecture"
else
  if [ -f "${BANDEAUX_CODE}" ]; then
    CODE=$(cat "${BANDEAUX_CODE}") || CODE="illisible"
    rm -f "${BANDEAUX_CODE}"
    [ "${CODE}" = 0 ] || echec lire-bandeaux "lecture des bandeaux du passage précédent en échec (code ${CODE})"
  fi
  outil a-lire-bandeaux 8>&-
  SONDE=$?
  if [ "${SONDE}" -eq 0 ]; then
    lance lire-bandeaux
    horodater "lecture des bandeaux : lancée en parallèle"
    ( exec 9>&-; lire_bandeaux_en_fond ) </dev/null >>"logs/bandeaux-$(date +%Y-%m).log" 2>&1 &
  elif [ "${SONDE}" -ne 3 ]; then
    echec a-lire-bandeaux "sonde des bandeaux en échec (code ${SONDE})"
  fi
fi
exec 8>&-
outil transcrire || echec transcrire "transcription en échec"
if outil a-extraire; then
  lance extraire
  horodater "extraction : arrêt de la page de validation"
  docker compose stop review
  outil extraire || echec extraire "extraction en échec"
  docker compose start review
fi
# Le rapprochement des bandeaux lus avec l'audio (« R1 A », 1/12/2026) : même sonde à trois codes (0 : un appel ou
# une écriture à faire ; 3 : rien, ou RECO_BANDEAUX absent du .env ; tout autre code est un échec, noté, puis la
# chaîne continue). Il écrit sous le verrou, d'où l'arrêt de la page de validation, comme pour l'extraction.
outil a-rapprocher
SONDE=$?
if [ "${SONDE}" -eq 0 ]; then
  lance rapprocher
  horodater "rapprochement des bandeaux : arrêt de la page de validation"
  docker compose stop review
  outil rapprocher || echec rapprocher "rapprochement des bandeaux en échec"
  docker compose start review
elif [ "${SONDE}" -ne 3 ]; then
  echec a-rapprocher "sonde du rapprochement en échec (code ${SONDE})"
fi
# Les liens sont cherchés AVANT la relecture, pour que la page les montre. Sans
# verrou : l'étape n'écrit que les liens nouveaux, dans la reco relue à
# l'instant d'écrire — la page de validation reste ouverte pendant ce temps.
if outil a-chercher-liens; then
  lance chercher-liens
  outil chercher-liens || echec chercher-liens "recherche de liens en échec"
fi
if outil a-finaliser; then
  lance finaliser
  horodater "finalisation : arrêt de la page de validation"
  docker compose stop review
  outil finaliser || echec finaliser "finalisation en échec"
  docker compose start review
fi
# La publication ne prend pas le verrou : elle ne touche pas au corpus, elle le
# pousse. Elle retire en revanche les fichiers de l'épisode du clone jusqu'à la
# fusion de la PR — la page de validation ne l'affichera plus, sa relecture étant
# terminée. Inutile donc de l'arrêter.
if outil a-publier; then
  lance publier
  outil publier || echec publier "publication en échec"
fi
# Relance des sorties annoncées (R4 B, 27/11/2026) : une fois par jour, après 6 h à
# Paris (l'étape se l'impose), elle cherche les liens des recos dont la date de sortie
# annoncée est arrivée, sur une copie d'origin/main, et pousse la branche
# `contenu/sorties-AAAA-MM-JJ`. Sans verrou ni arrêt de la page de validation : elle ne
# touche jamais au clone. Inerte sans RECO_SORTIES_ANNONCEES=1 dans le .env.
docker compose run --rm -T pipeline \
  python sorties_annoncees.py --notifier matrix \
  || echec sorties-annoncees "relance des sorties annoncées en échec"
# Les sorties TMDB du tableau de bord (décision du 2026-12-01) : une fois par jour, après 6 h à Paris (l'étape se
# l'impose et rend 0 aussitôt le reste du temps), les films et séries recommandés, écrits dans sorties.json. Sans
# verrou ni arrêt de la page de validation : l'étape n'écrit que sous output/bord/. Une borne de temps (comme les
# bandeaux) : une panne de TMDB ne doit jamais retenir le verrou du passage. Codes : 1 (toutes les fiches en échec
# ou fichier illisible), 124 ou 137 (borne) : notés, la chaîne continue ; 3 (clé TMDB absente) n'est pas un échec :
# l'étape est inerte sans clé, comme l'envoi du résumé.
NOM="reco-sorties-tmdb-$$"
timeout --kill-after=60s "${RECO_SORTIES_BORNE:-300}" \
  docker compose run --rm -T --name "${NOM}" pipeline \
  python sorties_tmdb.py --source un-bon-moment
CODE=$?
case "${CODE}" in 124 | 137) docker stop "${NOM}" || horodater "arrêt du conteneur ${NOM} impossible" ;; esac
case "${CODE}" in 0 | 3) ;; *) echec sorties-tmdb "sorties TMDB en échec (code ${CODE})" ;; esac
# Le commentaire YouTube attend que la page de l'épisode soit en ligne : la
# sonde répond « oui » dès la PR fusionnée, l'étape repasse tant que le
# déploiement n'a pas fini. Inerte sans RECO_YT_COMMENTAIRES=1 dans le .env.
if outil a-commenter; then
  lance commenter
  outil commenter || echec commenter "commentaire YouTube en échec"
fi
# Une fois par semaine (l'étape se l'impose) : modèle d'extraction disparu, ou
# plus récent dans sa famille. Un message Matrix, jamais de bascule automatique.
outil veiller-modeles || echec veiller-modeles "veille des modèles en échec"

# Une fois par semaine : les runs de télémétrie restés « started » (arrêt brutal
# d'un conteneur) passent en « interrupted » au-delà de 24 h. Rien n'est effacé
# (cf. docs/workflow-metrics.md). La semaine ISO marque le passage déjà fait.
SEMAINE="logs/.recover-$(date +%G-W%V)"
if [ ! -e "${SEMAINE}" ]; then
  if docker compose run --rm -T pipeline python metrics_report.py recover >/dev/null; then
    touch "${SEMAINE}"
  else
    echec recover "récupération des runs interrompus en échec"
  fi
fi

# Le message du dimanche soir (tableau de bord, R2 B du 27/11/2026, TB-1 C du 28/11/2026) :
# le dimanche à partir de 20 h (heure de venus, celle de Paris), le script envoie ce qu'il
# reste à faire, une fois par semaine ; il revérifie lui-même le jour et l'heure, et reste
# inerte sans RECO_RAPPEL_DIMANCHE=1 dans le .env. Avant `noter_passage`, pour compter dans
# le suivi (`lance` le note dans `passages.jsonl`) ; un échec est noté et n'arrête rien.
# `[ … -ge 20 ]` lit « 08 » en décimal.
if [ "$(date +%u)" = 7 ] && [ "$(date +%H)" -ge 20 ]; then
  lance rappel-dimanche
  docker compose run --rm -T pipeline \
    python rappel_dimanche.py --notifier matrix \
    || echec rappel-dimanche "message du dimanche soir en échec"
fi

noter_passage || horodater "suivi des passages impossible dans ${BORD}" || true

# L'envoi du résumé au tableau de bord du site (décision du 2026-12-01) : après `noter_passage`, pour que le résumé
# compte ce passage. Sans verrou ni arrêt de la page de validation : l'étape n'écrit que sous output/bord/. Une borne
# de temps comme les bandeaux (la machine du site peut répondre au compte-gouttes). Codes : 0 (envoyé, ou « déjà
# reçu »), 3 (RECO_AUDIENCE_KEY absente : rien à faire), tout autre code est un échec, que l'étape a déjà noté
# dans envoi.json (sur 124 ou 137 elle reçoit TERM par `docker stop` et le note aussi). `passages.jsonl` est déjà
# écrit : l'échec ne se dit donc que dans ce journal du mois, jamais par `echec`. Le site refuse (404) tout appel sans
# la bonne clé : la clé reste dans le conteneur, jamais dans une commande d'ici.
NOM="reco-bord-envoi-$$"
timeout --kill-after=60s "${RECO_BORD_ENVOI_BORNE:-300}" \
  docker compose run --rm -T --name "${NOM}" pipeline \
  python bord_envoi.py --source un-bon-moment
CODE=$?
case "${CODE}" in 124 | 137) docker stop "${NOM}" || horodater "arrêt du conteneur ${NOM} impossible" ;; esac
case "${CODE}" in 0 | 3) ;; *) horodater "envoi du résumé au tableau de bord en échec (code ${CODE})" ;; esac

# L'application des clics que le site vient de rendre, juste après l'envoi (même passage, décision du 2026-12-01) :
# la case YouTube se coche, un lien mort se retire sur une branche `contenu/liens-retires-…` poussée d'une copie
# d'origin/main, jamais du clone. L'issue de chaque clic part au résumé du passage SUIVANT. Même forme que l'envoi :
# sans verrou ni arrêt de la page de validation, une borne de temps (git et GitHub peuvent traîner), le conteneur
# arrêté sur 124 ou 137. Codes : 0 (clics décidés ou remis), 3 (aucun clic à faire), tout autre code est une panne
# qui laisse des clics à faire : dite au journal du mois seulement, jamais par `echec` (`passages.jsonl` est écrit).
NOM="reco-bord-actions-$$"
timeout --kill-after=60s "${RECO_BORD_ACTIONS_BORNE:-300}" \
  docker compose run --rm -T --name "${NOM}" pipeline \
  python bord_actions.py --source un-bon-moment
CODE=$?
case "${CODE}" in 124 | 137) docker stop "${NOM}" || horodater "arrêt du conteneur ${NOM} impossible" ;; esac
case "${CODE}" in 0 | 3) ;; *) horodater "clics du tableau de bord non appliqués (code ${CODE})" ;; esac

# Moniteur « push » Uptime Kuma : sans lui, une chaîne qui s'arrête ne se
# remarque qu'au prochain épisode manqué. La page de validation répond au réseau
# local et au VPN depuis le 2026-10-02, jamais à Internet ; mais qu'elle réponde
# ne dit pas que la chaîne passe : c'est donc au passage de se signaler. On extrait la seule variable utile du .env plutôt que de le
# sourcer : le fichier porte aussi des clés d'API, qui n'ont rien à faire dans
# l'environnement de tout ce que lance ce script. Un ping raté n'est jamais fatal.
KUMA=$(sed -n 's/^RECO_KUMA_PUSH_URL=//p' .env 2>/dev/null | tail -1)
if [ -n "${KUMA}" ]; then
  curl -fsS -m 10 -o /dev/null "${KUMA}" || horodater "ping Kuma en échec"
fi
