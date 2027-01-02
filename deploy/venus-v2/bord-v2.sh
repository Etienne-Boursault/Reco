#!/bin/sh
# L'envoi du résumé de la chaîne au /bord du site, lancé par la crontab de la V2 (BV-4a, T10 ; plan du 8/12/2026, § 3 « Les appelants » et
# § 4 ; constats R-1, R-2, R-11 et R-13 de la relecture du 8/12/2026). Garde : tests/test_atelier_bord.py.
#
# Il lance `docker compose run --rm -T bord python bord_envoi.py` sous `lancer_etape` (commun-v2.sh, F2 : la borne, l'arrêt du conteneur coupé)
# et ne prend qu'un verrou, `verrous/bord.lock` (R-1) : ni L1, ni L2, ni L3, et aucun appel à `gardes_hote`. L'envoi ne fait que lire
# `output/` et le registre du publieur, et n'écrit que sous `output/bord` ; il passe donc dans une fenêtre de la V1 et pendant un tour, et
# un tour lancé pendant un envoi n'est pas sauté. La garde d'écriture reste active dans le conteneur (R-2 : le service n'a pas d'entrée).
#
# Ce que fait chaque code de l'envoi (la table des appelants du plan) :
#   0    gardé : le compte des échecs repart de zéro, les alertes d'échec et de refus sont levées ; si la raison de l'envoi parle de clics, l'alerte
#        `bord-clics` part (interrupteur coupé : le site en a remis, la chaîne n'en applique aucun ; allumé : des clics remis restent
#        sans rapport, BV-4b-1, T3), sinon elle est levée ;
#   3    pas de clé RECO_AUDIENCE_KEY : le journal le dit, rien ne se compte ni ne s'alerte (le bord n'est pas encore en service) ;
#   5    le site a gardé le résumé, mais `envoi.json` ou `resume-envoye.json` ne s'écrit pas (revue de BV-4a, dernier tour, constat 3) : ce
#        n'est pas un échec de l'envoi, donc ni compte ni alerte `bord-echecs`, et le compte existant n'est pas remis à zéro (ce n'est pas
#        non plus un passage complet) ; l'alerte `bord-note` part une fois, et un code 0 la lève ;
#   75   un envoi tourne déjà (`bord.lock`) : le journal seulement ;
#   2    refus qui ne se retente pas sans qu'on agisse : alerte tout de suite, sans compte (`bord-refus`) ;
#   1, 4 panne ou site indisponible : un tour de plus au compte ; l'alerte `bord-echecs` part au sixième de suite ou au-delà de 3 h ;
#   124, 137  la borne a coupé l'envoi (`lancer_etape` a arrêté le conteneur) : compté comme un 1 ;
#   70   la borne est illisible, l'envoi n'est pas lancé : alerte tout de suite (`bord-borne`), sans compte ; tout autre code d'un envoi
#        lancé lève cette alerte (revue de BV-4a, tour 1, constat 2) ;
#   autre  compté comme un 1, avec son code au journal.
# Les raisons citées viennent de `envoi.json`, seulement s'il est de ce passage (constat 3 ; son `passage` est celui que ce script a donné
# à l'envoi, constat 8 du dernier tour). Qui lève quoi : `bord-refus` seulement le code 0 (ni 1, 3, 4, 5 ni les coupures ne donnent un
# verdict du site), `bord-echecs` seulement le code 0, `bord-clics` seulement le code 0, `bord-note` seulement le code 0.
# Le code de l'envoi est rendu tel quel. Les alertes vont à Element par `alerter` (commun-v2.sh), comme celles du tour ; leurs motifs
# commencent par `bord-` et leur dossier est à part (`output/bord/alertes`, R-13), pour que le tour et le bord ne se lèvent pas l'un l'autre.
#
# Deux valeurs en attente de réponse d'Étienne, chacune en un seul endroit pour qu'une réponse B ne change qu'elle :
# - Q-B4a-2 (7/12/2026, option A) : l'envoi part jour et nuit, toutes les 30 minutes : c'est la ligne de crontab (`10,40 * * * *`), pas ce script ;
# - Q-B4a-4 (7/12/2026, option A) : l'alerte d'échec part au 6e échec de suite ou après 3 h, et le premier code 0 remet le compte à zéro :
#   `BORD_ECHECS_TOURS` et `BORD_ECHECS_HEURES` ci-dessous.
#
# Variables lues : RECO_V2_RACINE (obligatoire), RECO_V2_HOTE (par défaut le dossier de ce script ; `docker compose` s'y lance),
# RECO_V2_ALERTES (par défaut output/bord/alertes), RECO_V2_ENV_SALON (l'alerte), RECO_BORD_ENVOI_BORNE (secondes, 300 par défaut),
# RECO_BORD_SORTIES_BORNE (l'étape des sorties TMDB, après l'envoi : 270 par défaut, BV-4b-2, T2),
# RECO_BORD_RAPPEL_BORNE (l'étape du rappel du dimanche, après les sorties : 120 par défaut, BV-4b-2, T3 ; le marquage de la semaine a la sienne, 60 s),
# RECO_HORAIRE_MAINTENANT (F15 : l'horaire des alertes ; elle n'entre plus dans le choix de la raison citée). Variable posée : RECO_BORD_PASSAGE
# (l'identifiant de ce passage, donné à l'envoi). Aucune valeur d'infrastructure ici.
set -u
: "${RECO_V2_RACINE:?RECO_V2_RACINE : la racine de la V2 sur l'hôte}"
RECO_V2_HOTE="${RECO_V2_HOTE:-$(cd "$(dirname "$0")" && pwd)}"
export RECO_V2_HOTE
ETAT="$RECO_V2_RACINE/output/bord"
RECO_V2_ALERTES="${RECO_V2_ALERTES:-$ETAT/alertes}"
ATTENTE="$ETAT/attente.json"
ENVOI="$ETAT/envoi.json"
BORD_ECHECS_TOURS=6   # Q-B4a-4, option A
BORD_ECHECS_HEURES=3  # Q-B4a-4, option A

. "$RECO_V2_HOTE/commun-v2.sh" || exit 1
cd "$RECO_V2_HOTE" || exit 1
mkdir -p "$RECO_V2_RACINE/verrous" "$ETAT" || exit 1

# L'identifiant de CE passage : `bord-<processus du script>-<secondes>`. Revue de BV-4a, dernier tour, constat 8 : le shell comparait le
# `quand` d'`envoi.json` (l'horloge réelle du conteneur) à l'instant de son lancement pris par `horaire.maintenant()`, qui suit
# `RECO_HORAIRE_MAINTENANT` : posée dans le futur, la variable faisait ignorer la raison de ce passage ; dans le passé, elle faisait
# citer celle d'un passage précédent. L'identifiant ne dépend d'aucune horloge de l'essai : l'envoi le reçoit (`RECO_BORD_PASSAGE`, que le
# service `bord` du compose laisse passer), le recopie dans `envoi.json`, et le shell compare les deux identifiants.
PASSAGE_ENVOI="bord-$$-$(date +%s)"
RECO_BORD_PASSAGE=$PASSAGE_ENVOI
export RECO_BORD_PASSAGE

# raison_envoi : la raison que CE passage a écrite dans envoi.json, ou rien (fichier absent, illisible, sans raison). Revue de BV-4a,
# tour 1, constat 3 : un envoi.json d'un autre passage (code 3, plantage avant `_fin`, coupure par la borne, échec de `_noter`) ne parle
# pas de celui-ci : sa raison est ignorée et dite. Un `passage` absent, vide ou qui n'est pas du texte le tient pour d'un autre passage.
raison_envoi() {
  python3 -c 'import json, sys
try:
    envoi = json.load(open(sys.argv[1], encoding="utf-8"))
    if envoi.get("passage") == sys.argv[2]:
        print(envoi.get("raison") or "")
    else:
        sys.stderr.write("bord-v2 : envoi.json n\x27est pas de ce passage : sa raison est ignorée\n")
except (OSError, ValueError, AttributeError, KeyError, TypeError) as exc:
    sys.stderr.write(f"bord-v2 : envoi.json sans raison fiable ({type(exc).__name__}) : ignorée\n")' "$ENVOI" "$PASSAGE_ENVOI"
}

prendre_verrou 3 "$RECO_V2_RACINE/verrous/bord.lock"; rc=$?
case "$rc" in
  0) ;;
  75) echo "bord-v2 : un envoi tourne : rien lancé" >&2; exit 75 ;;
  *) echo "bord-v2 : verrous/bord.lock impossible à prendre (code $rc)" >&2; exit "$rc" ;;
esac

ETAPE_BORNE=${RECO_BORD_ENVOI_BORNE:-300}; ETAPE_SUFFIXE=envoi; lancer_etape bord python bord_envoi.py; rc=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=
raison=$(raison_envoi)
# La borne se lisait si l'envoi a été lancé (tout code sauf 70) : son alerte, si elle était partie, n'a plus lieu d'être.
[ "$rc" -eq 70 ] || alerte_levee "bord-borne"
case "$rc" in
  0)
    attente_remettre "$ATTENTE" bord "bord-echecs"
    alerte_levee "bord-refus"
    alerte_levee "bord-note"
    case "$raison" in
      *clic*) alerter "bord-clics" "des clics du /bord n'ont pas de suite : $raison" ;;
      *) alerte_levee "bord-clics" ;;
    esac ;;
  3) echo "bord-v2 : clé RECO_AUDIENCE_KEY absente : rien n'est envoyé" >&2 ;;
  5)  # revue de BV-4a, dernier tour, constat 3 : le site a gardé le résumé ; ni compte d'échec, ni remise à zéro, ni alerte d'échec
    echo "bord-v2 : le site a gardé le résumé, mais une note locale de l'envoi (envoi.json, resume-envoye.json) ne s'écrit pas" >&2
    alerter "bord-note" "le site a gardé le résumé du /bord, mais la chaîne n'a pas pu écrire une note locale de l'envoi (output/bord) ; ce n'est pas un échec de l'envoi : vérifier le disque et les droits de output/bord" ;;
  2)
    echo "bord-v2 : le site refuse l'envoi : ${raison:-raison illisible}" >&2
    alerter "bord-refus" "le site refuse le résumé du /bord : ${raison:-raison illisible} ; rien ne se retente tant que ce n'est pas corrigé" ;;
  70) alerter "bord-borne" "la borne de l'envoi du /bord est illisible (RECO_BORD_ENVOI_BORNE) : l'envoi n'est pas lancé" ;;
  *)
    case "$rc" in
      124|137) cause="coupé par sa borne" ;;
      *) cause=${raison:-raison illisible} ;;  # 1, 4 et tout autre code : « comme 1 », le code est au journal
    esac
    echo "bord-v2 : l'envoi rend $rc ($cause)" >&2
    if d=$(attente_noter "$ATTENTE" bord "$BORD_ECHECS_TOURS" "$BORD_ECHECS_HEURES"); then
      alerter "bord-echecs" "l'envoi du résumé au /bord échoue depuis $d : $cause (code $rc)"
    fi ;;
esac

# Les sorties TMDB (BV-4b-2, T2, Q-B4a-3 A) : un appel à part, après l'envoi et sous le même verrou, jamais dans les 300 s de l'envoi. Le
# module décide seul s'il y a quelque chose à faire (un passage par jour de Paris, à partir de 6 h). Hors de ce cas il n'interroge pas TMDB :
# il rend 0 (journée déjà faite, ou avant 6 h après un passage complet), sauf avant 6 h quand le dernier passage était en panne de TMDB :
# il rend alors 1 et l'alerte `bord-sorties` reste posée, sans nouvelle alerte (revue de BV-4b-2, tour 2, constat 4). Le résumé qui les porte
# part au passage suivant. Son code n'est pas celui du script : `exit "$rc"` reste celui de l'envoi.
#   0  fait, ou rien à faire : l'alerte `bord-sorties` est levée ;
#   3  clé TMDB_API_KEY absente : le journal seulement (le dernier sorties.json reste, comme `bord-note` pour l'audience) ;
#   4  le module a planté (exception imprévue, le journal en dit le type et la ligne, jamais le message) : `bord-sorties`, sans accuser TMDB ;
#   autre  (1 : TMDB en panne pour toutes les fiches interrogées, ou sorties.json illisible ; 124, 137 : la borne l'a coupée ; 70 : la borne
#          est illisible) : `bord-sorties`, une fois par motif.
ETAPE_BORNE=${RECO_BORD_SORTIES_BORNE:-270}; ETAPE_SUFFIXE=sorties; lancer_etape bord python sorties_tmdb.py --source un-bon-moment; rcs=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=
case "$rcs" in
  0) alerte_levee "bord-sorties" ;;
  3) echo "bord-v2 : clé TMDB_API_KEY absente : les sorties ne sont pas mises à jour" >&2 ;;
  4) echo "bord-v2 : l'étape des sorties rend 4 (plantage du module)" >&2
     alerter "bord-sorties" "les sorties TMDB du /bord ne se mettent pas à jour : plantage du module sorties_tmdb.py (code 4 ; voir le journal de l'étape : le type d'erreur et la ligne y sont, TMDB n'est pas en cause)" ;;
  *) echo "bord-v2 : l'étape des sorties rend $rcs" >&2
     alerter "bord-sorties" "les sorties TMDB du /bord ne se mettent pas à jour (code $rcs ; 1 : TMDB en panne ou sorties.json illisible, 124 ou 137 : coupée par sa borne, 70 : borne illisible RECO_BORD_SORTIES_BORNE)" ;;
esac

# Le rappel du dimanche (BV-4b-2, T3 ; plan de BV-4b § 1, § 3, § 4 ; constat 11 : aucun jeton Matrix dans le conteneur). Python rend le texte
# et marque la semaine ; CE script l'envoie, par `envoyer_salon` (m.text, le fichier RECO_V2_ENV_SALON, comme les alertes). L'interrupteur
# RECO_RAPPEL_DIMANCHE (valeur exacte 1, coupé par défaut), le dimanche dès 20 h de Paris et la semaine ISO sont jugés par `rappel_dimanche.py` :
# hors de ces cas il ne laisse aucun fichier, et rien ne part. Son code n'est pas celui du script non plus (`exit "$rc"` reste celui de l'envoi).
#   texte  0                  rien à dire, ou pas l'heure : l'alerte `bord-rappel` est levée, aucun fichier n'est lu ;
#   texte  10 (A_ENVOYER)     un texte est annoncé : la semaine ISO (1re ligne) de `$ETAT/rappel-texte.txt`, puis le texte (le reste) : envoi ;
#                             envoi réussi, alors seulement la semaine est marquée, celle du TEXTE (F17 : un envoi en échec laisse la semaine
#                             non marquée, le rappel repart au passage suivant, le journal le dit) ; marquage en échec : `bord-rappel` (le
#                             message repartira à chaque passage jusqu'à ce que `rappel.json` s'écrive). Fichier absent ou vide alors que le
#                             module l'annonce : `bord-rappel` aussi, le rappel est perdu et jamais pris pour « rien à dire » (revue de
#                             BV-4b-2, tour 2, constat 8 : le module écrit toujours le texte dans `output/bord`, quoi que dise RECO_BORD_DIR) ;
#   texte  autre              1 : rappel.json illisible (jamais écrasé) ou résumé qui ne se construit pas ; 124, 137 : la borne ; 70 : borne
#                             illisible (RECO_BORD_RAPPEL_BORNE) : `bord-rappel`, une fois par motif.
# Le fichier de texte d'un passage précédent est effacé avant l'étape : un texte d'hier ne repart jamais.
RAPPEL_TEXTE="$ETAT/rappel-texte.txt"
rm -f "$RAPPEL_TEXTE"
ETAPE_BORNE=${RECO_BORD_RAPPEL_BORNE:-120}; ETAPE_SUFFIXE=rappel; lancer_etape bord python rappel_dimanche.py texte; rcp=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=
case "$rcp" in
  0) alerte_levee "bord-rappel" ;;
  10)
    if [ -s "$RAPPEL_TEXTE" ]; then
      semaine=$(sed -n 1p "$RAPPEL_TEXTE")
      texte=$(sed 1d "$RAPPEL_TEXTE")
      if [ -n "$semaine" ] && [ -n "$texte" ] && envoyer_salon "$texte"; then
        ETAPE_BORNE=60; ETAPE_SUFFIXE=marquage; lancer_etape bord python rappel_dimanche.py marquer --semaine "$semaine"; rcm=$?; ETAPE_BORNE=; ETAPE_SUFFIXE=
        if [ "$rcm" -eq 0 ]; then
          alerte_levee "bord-rappel"
        else
          echo "bord-v2 : rappel envoyé, mais la semaine $semaine ne se marque pas (code $rcm)" >&2
          alerter "bord-rappel" "le rappel du dimanche est parti, mais la chaîne n'a pas pu marquer la semaine (rappel.json, code $rcm) : il repartira à chaque passage tant que ce n'est pas réparé (vérifier le disque et les droits de output/bord)"
        fi
      else
        echo "bord-v2 : rappel non envoyé (texte vide ou salon en échec) : la semaine ${semaine:-?} n'est pas marquée, il repart au prochain passage" >&2
      fi
    else
      echo "bord-v2 : l'étape du rappel annonce un texte (code 10) mais $RAPPEL_TEXTE est absent ou vide : le rappel est perdu pour ce passage" >&2
      alerter "bord-rappel" "le rappel du dimanche est annoncé par la chaîne, mais son texte (output/bord/rappel-texte.txt) est absent ou vide : le rappel est perdu tant que ce n'est pas réparé (vérifier le dossier output/bord du conteneur et de l'hôte)"
    fi ;;
  *) echo "bord-v2 : l'étape du rappel rend $rcp" >&2
     alerter "bord-rappel" "le rappel du dimanche ne se prépare pas (code $rcp ; 1 : rappel.json illisible ou résumé en panne, 124 ou 137 : coupée par sa borne, 70 : borne illisible RECO_BORD_RAPPEL_BORNE)" ;;
esac
exit "$rc"
