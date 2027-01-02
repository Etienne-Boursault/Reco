#!/bin/sh
# L'entrée des conteneurs d'étape de la V2 (PR-ATELIER, plan du 25/11/2026, table T-ENTREE, § 3.3).
#
# ATELIER-D3 : les verrous de la V2 sont /verrous/tour.lock (L2, le tour) et /verrous/etape.lock
# (L3, l'étape) ; celui de la V1 est monté seul, en lecture seule, sur /verrous-v1/reco-tick.lock
# (L1). Il est ouvert en lecture et jamais créé : un fichier absent dit un montage faux.
# ATELIER-D4 : L1 et L3 sont tenus ici, par le processus 1 du conteneur, et non par le script de
# l'hôte : si celui-ci est tué, le conteneur continue d'écrire, et la V1 ne doit pas démarrer
# pendant ce temps. Le verrou dure exactement autant que l'étape ; le noyau le rend à sa mort.
#
# L'ordre est celui du § 3.1 (L2 tenu par l'hôte, puis L3, puis L1), tout sans attendre (-n) :
#   E1  L2 libre, ou illisible : on n'est pas dans un tour       -> code 3
#   E2  L3 pris : une autre étape de la V2 tourne                 -> code 75 (L3 impossible à ouvrir,
#       ou une autre erreur de `flock` que « pris » : code 3, de même pour L1)
#   E3  le verrou de la V1 absent, ou n'est pas un fichier lisible -> code 3
#   E4  L1 pris : la V1 tourne                                     -> code 75
#   E5  sinon : RECO_TOUR_VERROU=1, et `exec` de la commande. L3 reste sur le descripteur 7 et L1
#       sur le 9, ouverts à travers l'`exec` : la commande et ses fils en héritent, et la garde
#       d'écriture y lit la preuve du tour (§ 3.6, G3).
#
# RECO_ENTREE_VERROUS, pour les tests seulement : un préfixe ajouté devant /verrous et /verrous-v1.
set -u
R="${RECO_ENTREE_VERROUS:-}"
L2="$R/verrous/tour.lock"
L3="$R/verrous/etape.lock"
L1="$R/verrous-v1/reco-tick.lock"

# E1 : 75 seul dit « L2 tenu » ; 0 (libre) comme une erreur d'ouverture renvoient au lanceur.
flock -n -E 75 "$L2" true
rc=$?
if [ "$rc" -ne 75 ]; then
  echo "entree : hors d'un tour (L2 libre ou illisible, code $rc) : passer par outil-v2.sh" >&2
  exit 3
fi
# Revue 1, T1-6 : un `exec 7>>` qui échoue (dossier en lecture seule) arrêterait la coquille avec le code 2, hors de
# T-ENTREE ; l'ouverture s'essaie donc d'abord dans une sous-coquille. Et seul le code 75 de `flock` dit « pris » : toute
# autre erreur est un montage ou un système faux (code 3, avec son message), pas « attendre » à chaque tour sans alerte.
if ! ( : >>"$L3" ) 2>/dev/null; then
  echo "entree : verrou de l'étape illisible ou impossible à ouvrir : $L3" >&2
  exit 3
fi
exec 7>>"$L3"
flock -n -E 75 7
rc=$?
if [ "$rc" -eq 75 ]; then
  echo "entree : une autre étape de la V2 tourne (L3 pris)" >&2
  exit 75
elif [ "$rc" -ne 0 ]; then
  echo "entree : erreur du verrou de l'étape (flock, code $rc) : $L3" >&2
  exit 3
fi
# Un `exec 9<` qui échoue arrêterait la coquille avec le code 2 : le fichier se juge avant.
if [ ! -f "$L1" ] || [ ! -r "$L1" ]; then
  echo "entree : verrou de la V1 absent ou illisible : $L1" >&2
  exit 3
fi
exec 9<"$L1"
flock -n -E 75 9
rc=$?
if [ "$rc" -eq 75 ]; then
  echo "entree : la V1 tourne (L1 pris)" >&2
  exit 75
elif [ "$rc" -ne 0 ]; then
  echo "entree : erreur du verrou de la V1 (flock, code $rc) : $L1" >&2
  exit 3
fi
export RECO_TOUR_VERROU=1
exec "$@"
