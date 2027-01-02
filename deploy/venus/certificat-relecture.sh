#!/usr/bin/env bash
# L'autorité de la relecture et le certificat de venus (PR-07b-1, décision PR07b-D7, 22/11).
#
# Lancé sur le poste (Git Bash ou Linux, `openssl` 3), jamais sur venus : la clé de l'autorité
# n'y va pas. L'autorité est contrainte aux noms de venus (`nameConstraints` critique) : qui
# volerait sa clé ne pourrait signer pour aucun autre site, ni de courrier ni de certificat de client
# (`extendedKeyUsage = serverAuth`, T1-2).
#
#   autorite <dossier> <nom ou adresse>…
#       autorite.pem et autorite-cle.pem : ECDSA P-256, SHA-256, 10 ans, contrainte aux noms
#       donnés plus localhost et 127.0.0.1. Refuse d'écraser une autorité. Affiche l'empreinte
#       SHA-256 à comparer sur chaque appareil où l'autorité s'installe.
#   certificat <dossier de l'autorité> <sortie> <nom ou adresse>…
#       Le certificat de venus, 825 jours, les noms en SAN (plus localhost et 127.0.0.1), vérifié
#       par `openssl verify` avant d'être écrit : un nom hors de l'autorité ne laisse rien. Écrit
#       dans <sortie> les trois seuls fichiers qui vont sur venus : relecture.pem (la chaîne,
#       venus puis l'autorité : RECO_RELECTURE_CERTIFICAT), relecture-cle.pem
#       (RECO_RELECTURE_CLE_TLS) et autorite.pem (RECO_RELECTURE_AUTORITE, pour la sonde).
#
# La clé de l'autorité est chiffrée par une phrase (S-11, ATELIER-D19, 25/11) : `openssl` la demande au
# terminal à `autorite` puis à chaque `certificat` ; elle n'est jamais générée ni affichée ici. Celle de
# venus reste en clair, car la relecture ne peut pas en demander une. Sous Git Bash (mintty), l'invite
# peut demander `winpty openssl`. `RECO_CERT_PHRASE_FICHIER=<fichier>` lit la phrase dans un fichier :
# RÉSERVÉ AUX TESTS (le script le dit sur la sortie d'erreur ; le mode d'emploi ne l'utilise jamais).
# Les noms passés à `autorite` incluent l'hôte de l'écran (ATELIER-D17) : l'autorité se crée avec lui
# dès la mise en service de la relecture en HTTPS (ATELIER-D24), faute de quoi il faudrait en refaire une.
#
# Fichiers en 0600 sous Linux ; sous Git Bash (Windows), `umask` ne change pas les droits NTFS : ceux
# du dossier de l'utilisateur s'appliquent. Un nom est un nom DNS ou une adresse IPv4. Tests : CERT-1 à CERT-4
# (`tests/test_certificat_relecture.py`). Procédure de mise en service : `hosts.md` (_shared).
set -euo pipefail
umask 077

echouer() { echo "certificat-relecture : $*" >&2; exit 1; }
usage() {
  echo "usage : $0 autorite <dossier> <nom>… | certificat <dossier de l'autorité> <sortie> <nom>…" >&2
  exit 2
}
# Chemin absolu, en forme Windows sous Git Bash : son `openssl` est un binaire Windows.
absolu() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }

# Les noms, validés, en deux listes : la contrainte de l'autorité, les SAN du certificat.
noms() {
  contrainte="" san=""
  octet='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])'
  for nom in "$@" localhost 127.0.0.1; do
    if [[ $nom =~ ^$octet(\.$octet){3}$ ]]; then
      contrainte+=",permitted;IP:$nom/255.255.255.255" san+=",IP:$nom"
    elif [[ ! $nom =~ ^[0-9.]+$ && $nom =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
      contrainte+=",permitted;DNS:$nom" san+=",DNS:$nom"
    else
      echouer "nom refusé : « $nom » (un nom DNS ou une adresse IPv4)"
    fi
  done
}

# Le profil complet (D7), dans un fichier : sous Git Bash, `-subj "/CN=…"` serait pris pour un chemin.
# Les identifiants de clé y sont écrits : tous les `openssl` ne les ajoutent pas d'eux-mêmes (macOS, CI du
# 2/1/2027), et `verify -x509_strict` refuse un certificat qui ne les a pas.
profil() {
  cat > "$tmp/profil.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = $1
[autorite]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
nameConstraints = critical$contrainte
subjectKeyIdentifier = hash
[serveur]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = ${san#,}
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
EOF
}

[ $# -ge 1 ] || usage
mode=$1
shift
cle=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -sha256)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tmp=$(absolu "$tmp")

# La phrase de l'autorité (D19) : demandée par `openssl`, au terminal, jamais lue ni affichée ici.
# Raccourci : sous les tests seuls, `RECO_CERT_PHRASE_FICHIER` la lit dans un fichier (vaut moins qu'une
# phrase tapée) ; on le dit à chaque lancement, et on l'enlève quand aucun test ne s'en sert plus.
phrase_sortie=() phrase_entree=()
if [ -n "${RECO_CERT_PHRASE_FICHIER:-}" ]; then
  [ -r "$RECO_CERT_PHRASE_FICHIER" ] || echouer "phrase illisible : $RECO_CERT_PHRASE_FICHIER"
  echo "certificat-relecture : phrase lue dans un fichier : réservé aux tests" >&2
  fichier="file:$(absolu "$(dirname "$RECO_CERT_PHRASE_FICHIER")")/$(basename "$RECO_CERT_PHRASE_FICHIER")"
  phrase_sortie=(-passout "$fichier") phrase_entree=(-passin "$fichier")
fi

case $mode in
  autorite)
    [ $# -ge 2 ] || usage
    noms "${@:2}"  # avant `mkdir` : un nom refusé ne laisse pas de dossier
    mkdir -p "$1"
    dossier=$(absolu "$1")
    shift
    if [ -e "$dossier/autorite.pem" ] || [ -e "$dossier/autorite-cle.pem" ]; then
      echouer "une autorité existe déjà dans $dossier : rien n'est écrasé"
    fi
    profil "Autorite de la relecture de Reco"
    openssl req -x509 "${cle[@]}" "${phrase_sortie[@]}" -days 3650 -config "$tmp/profil.cnf" -extensions autorite \
      -keyout "$tmp/autorite-cle.pem" -out "$tmp/autorite.pem"
    mv "$tmp/autorite.pem" "$tmp/autorite-cle.pem" "$dossier/"
    echo "Autorité écrite dans $dossier ; autorite-cle.pem reste sur le poste, jamais sur venus."
    echo "Empreinte SHA-256, à comparer sur chaque appareil :"
    openssl x509 -in "$dossier/autorite.pem" -noout -fingerprint -sha256
    ;;
  certificat)
    [ $# -ge 3 ] || usage
    autorite=$(absolu "$1")
    sortie=$2
    shift 2
    noms "$@"
    [ -r "$autorite/autorite.pem" ] || echouer "autorité introuvable : $autorite/autorite.pem"
    # Un certificat qui finirait après son autorité casserait la chaîne sans préavis (T1-14).
    openssl x509 -in "$autorite/autorite.pem" -noout -checkend $((825 * 86400)) > /dev/null ||
      echouer "l'autorité finit avant les 825 jours du certificat : en créer une autre dans un autre dossier (autorite n'écrase rien), puis l'installer sur chaque appareil"
    profil "$1"
    openssl req -new "${cle[@]}" -noenc -config "$tmp/profil.cnf" \
      -keyout "$tmp/relecture-cle.pem" -out "$tmp/demande.csr"
    openssl x509 -req -in "$tmp/demande.csr" -CA "$autorite/autorite.pem" \
      -CAkey "$autorite/autorite-cle.pem" "${phrase_entree[@]}" -CAserial "$tmp/serie.srl" -CAcreateserial \
      -days 825 -sha256 -extfile "$tmp/profil.cnf" -extensions serveur -out "$tmp/venus.pem"
    if ! verdict=$(openssl verify -x509_strict -CAfile "$autorite/autorite.pem" "$tmp/venus.pem" 2>&1); then
      case $verdict in
        *"subtree violation"*) echouer "un nom est hors de la contrainte de noms de l'autorité (nameConstraints) ; aucun certificat écrit. $verdict" ;;
        *) echouer "openssl verify refuse le certificat ; aucun certificat écrit. $verdict" ;;
      esac
    fi
    cat "$tmp/venus.pem" "$autorite/autorite.pem" > "$tmp/relecture.pem"
    cp "$autorite/autorite.pem" "$tmp/autorite.pem"
    mkdir -p "$sortie"
    mv "$tmp/relecture.pem" "$tmp/relecture-cle.pem" "$tmp/autorite.pem" "$sortie/"
    echo "Certificat vérifié par l'autorité, écrit dans $sortie : relecture.pem, relecture-cle.pem, autorite.pem."
    ;;
  *) usage ;;
esac
