#!/usr/bin/env bash
# La fixture TLS des tests de la relecture en HTTPS (PR-07b-1, 22/11 ; décisions PR07b-D5 à D7).
#
# Des certificats DE TEST, dont les clés sont versées dans un dépôt public : ils ne servent qu'aux
# tests. 36 500 jours, pour qu'aucun test ne rougisse de lui-même à la fin d'un certificat (F15).
# Le vrai certificat de venus vient de `deploy/venus/certificat-relecture.sh`, jamais d'ici.
# Les fichiers sont versés sous `-text` (`.gitattributes`, F13).
#
#   autorite-de-test.pem          l'autorité de test (sa clé est jetée)
#   serveur-de-test.pem           la chaîne du serveur : son certificat (localhost, 127.0.0.1), puis l'autorité
#   serveur-de-test-cle.pem       la clé du serveur
#   autre-de-test.pem, -cle.pem   un certificat autosigné (localhost, 127.0.0.1) : une autre autorité,
#                                 et une clé qui ne va pas avec `serveur-de-test.pem`
#   serveur-de-test-cle-chiffree.pem   la clé du serveur chiffrée (phrase « phrase-de-test »)
#
# Relancer : `bash tests/fixtures/tls/generer.sh` (Git Bash ou Linux, `openssl` 3).
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash réécrirait `/CN=…` en chemin Windows
cd "$(dirname "$0")"
tmp="$(mktemp -d ./.generer.XXXXXX)"  # chemin relatif : sans conversion, l'openssl de Git Bash le lit
trap 'rm -rf "$tmp"' EXIT
jours=36500
courbe=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -sha256)
noms="subjectAltName=DNS:localhost,IP:127.0.0.1"

openssl req -x509 "${courbe[@]}" -days "$jours" -subj "/CN=Autorite de test de la relecture" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout "$tmp/autorite-cle.pem" -out autorite-de-test.pem

openssl req "${courbe[@]}" -subj "/CN=localhost" -keyout serveur-de-test-cle.pem -out "$tmp/serveur.csr"
printf '%s\n' "basicConstraints=critical,CA:FALSE" "keyUsage=critical,digitalSignature" \
  "extendedKeyUsage=serverAuth" "$noms" > "$tmp/profil.cnf"
openssl x509 -req -in "$tmp/serveur.csr" -CA autorite-de-test.pem -CAkey "$tmp/autorite-cle.pem" \
  -CAcreateserial -CAserial "$tmp/serie.srl" -days "$jours" -sha256 -extfile "$tmp/profil.cnf" \
  -out "$tmp/serveur.pem"
cat "$tmp/serveur.pem" autorite-de-test.pem > serveur-de-test.pem

openssl req -x509 "${courbe[@]}" -days "$jours" -subj "/CN=localhost" -addext "$noms" \
  -keyout autre-de-test-cle.pem -out autre-de-test.pem

# La clé du serveur, chiffrée par une phrase (T1-1) : la relecture ne peut pas la demander.
openssl pkcs8 -topk8 -in serveur-de-test-cle.pem -passout pass:phrase-de-test -out serveur-de-test-cle-chiffree.pem
