# Tutorial 4 — Déployer le site

> **Objectif** : mettre le site en ligne sur un serveur Node, derrière nginx.
>
> Depuis le 31/12/2026, les pages se rendent **à la demande** : le build n'écrit
> plus aucune page. Le déploiement en fichiers statiques que ce tutoriel
> décrivait (nom du fichier conservé pour les liens) n'existe plus.

## Pré-requis

- Node 24 sur le serveur.
- Le dépôt, avec `server.mjs`, `src/server/`, `src/lib/` et `node_modules` de production.

```bash
npm ci
SITE_URL=https://votre-domaine npm run build      # produit dist/client et dist/server
RECO_CATALOGUE_SOURCE=base RECO_SOURCES=<slug> npm start
```

`RECO_CATALOGUE_SOURCE` ne vaut que `base` : sans elle, ou avec une autre valeur, le
serveur répond 503. Le catalogue vient d'une base MariaDB (`RECO_BDD_HOTE`,
`RECO_BDD_PORT`, `RECO_BDD_NOM`, `RECO_BDD_UTILISATEUR`, `RECO_BDD_MOT_DE_PASSE`), que
remplit une publication : tant qu'aucune n'est arrivée, les pages répondent 503.
`npm start` lit aussi un fichier `.env` s'il existe.

Sans base, `npm run rendu` construit le site et écrit les pages du corpus d'exemple
dans `rendu/` ; `python -m http.server -d rendu 8000` les montre.

---

## GitHub Pages et hébergeurs de fichiers

GitHub Pages, le « drag & drop » de Netlify et tout hébergeur de fichiers ne
suffisent plus : il faut un processus Node qui tourne. Les fonctions des
plateformes (Vercel, Netlify, Cloudflare) ne sont pas prises en charge :
redirections, compression et mesure d'audience vivent dans `server.mjs`.

---

## Self-host nginx

nginx termine le TLS et passe tout au serveur Node (port 3000 par défaut, `PORT` pour en changer).

```nginx
server {
    listen 80;
    server_name source-internet.fr;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name source-internet.fr;

    ssl_certificate     /etc/letsencrypt/live/source-internet.fr/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/source-internet.fr/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Lancer `npm start` sous un superviseur (systemd ou autre) pour qu'il redémarre.

---

## Variables d'environnement pour les signalements

```dotenv
REPORTS_SECRET=<32-byte random>
REPORTS_REQUIRE_SECRET=1
REPORTS_IP_SALT=<16-byte random>
TRUSTED_PROXIES=127.0.0.1
```

Cf. [ADR 0034](../adr/0034-visitor-reports.md).

---

## Étape suivante

[Tutorial 5 — personnaliser](05-customize.md).
