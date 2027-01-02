#!/usr/bin/env node
/**
 * La sonde du cache (plan PR-06 § 6.3, PR06-D39, D43 ; `05` § 6, jour J,
 * étape 9) : contre un site servi par la V2, elle joue les contrôles « Cache »
 * CACHE-B1, B2 et B4 à B6 sur quelques adresses du catalogue.
 *
 *   node scripts/sonde-cache.mjs <adresse du site> [chemin…]
 *
 * Sans chemin, `/search.json` seul ; au jour J, on lui donne aussi un fragment
 * (`/<source>/recos-fragment/`) et une fiche. Elle lit
 * `/.well-known/reco-publication`, exige un `buildId` de 12 hexadécimaux, en
 * compose le `p` par `pDe` (la fabrique du serveur, F2), puis vérifie : sans
 * `?p=`, l'ETag `W/"<p>"`, ou `W/"<p>-<8 hexadécimaux>"` quand des listes sont
 * servies (PR-LISTES L-8, 31/12/2026), et `max-age=0` (B1) ; sous le `p`
 * courant, `immutable`, l'ETag `W/"<p>"` et le même corps (B2) ; l'ETag reçu
 * en B1, rejoué : un 304 (B4) ;
 * `?p=x`, un 400 `no-store` (B5) ; un `p` inconnu, un 410 `no-store` qui
 * nomme la courante (B6). B3, B7 et le formulaire, que seule PARITE-1 jouait
 * par ce module, sont partis avec elle (31/12/2026).
 *
 * Une publication pendant la sonde (revue 1 de PR-06b) rendrait B1, B2, B4 et
 * B6 rouges à tort, et au jour J un rouge suspend la suite (D43, § 4.10 P5) :
 * la sonde relit donc la publication à la fin ; si le `p` a changé, elle
 * rejoue une fois sous le nouveau, et les lignes de la première passe ne
 * comptent pas ; s'il change encore, elle est rouge pour le courant qui bouge,
 * sans juger le cache.
 *
 * Ne se lance que contre le site du jour J, jamais pendant l'essai (`03`
 * § 8.4 : `no-store` partout, elle y serait rouge).
 * Code de sortie : 0 vert, 1 un contrôle rouge ou le courant qui a bougé
 * (chaque ligne qui échoue est écrite), 2 usage.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE_IMMUABLE, CACHE_REVALIDER, pDe } from '../src/server/catalogue/publication.mjs';

/** Une requête sur `base`, sans suivre de redirection ; rend ce que les contrôles lisent. */
function demanderPar(base, recuperer = fetch) {
  return async (adresse, entetes = {}) => {
    const r = await recuperer(new URL(adresse, base), { headers: entetes, redirect: 'manual' });
    const h = (n) => r.headers.get(n);
    return { statut: r.status, cache: h('cache-control'), etag: h('etag'), publication: h('x-reco-publication'), location: h('location'), corps: Buffer.from(await r.arrayBuffer()) };
  };
}

/** La fin d'un ETag sans `?p=` quand des listes sont servies : les huit premiers caractères de leur SHA-256. */
const SUFFIXE_LISTES = /-[0-9a-f]{8}"$/;
const resume = (r) => `${r.statut}, Cache-Control ${r.cache ?? 'absent'}, ETag ${r.etag ?? 'absent'}`;
const courante = (r) => { try { return JSON.parse(r.corps.toString('utf8')).courante; } catch { return undefined; } };

/**
 * Les contrôles « Cache » d'une adresse sous la publication `pub`
 * (`{ numero, empreinte, buildId }`) ; rend les lignes qui échouent.
 */
async function controlerAdresse(demander, adresse, pub) {
  const p = pDe(pub, pub.buildId);
  const etag = `W/"${p}"`;
  const ecarts = [];
  const voir = (n, ok, r) => { if (!ok) ecarts.push(`CACHE-${n} ${adresse} : ${resume(r)}`); };
  const b1 = await demander(adresse);
  // PR-LISTES L-8 (31/12/2026) : sans `?p=`, les listes servies ajoutent leur suffixe à l'ETag.
  voir('B1', b1.statut === 200 && b1.cache === CACHE_REVALIDER && b1.etag?.replace(SUFFIXE_LISTES, '"') === etag, b1);
  const b2 = await demander(`${adresse}?p=${p}`);
  voir('B2', b2.statut === 200 && b2.cache === CACHE_IMMUABLE && b2.etag === etag && b2.corps.equals(b1.corps), b2);
  const b4 = await demander(adresse, { 'if-none-match': b1.etag ?? etag });
  voir('B4', b4.statut === 304 && b4.corps.length === 0, b4);
  const b5 = await demander(`${adresse}?p=x`);
  voir('B5', b5.statut === 400 && b5.cache === 'no-store', b5);
  const b6 = await demander(`${adresse}?p=${pDe({ numero: pub.numero + 1, empreinte: pub.empreinte }, pub.buildId)}`);
  voir('B6', b6.statut === 410 && b6.cache === 'no-store' && b6.publication === p && courante(b6) === p, b6);
  return ecarts;
}

/** La publication servie, son `buildId` exigé : `{ pub, p }`, ou `{ echec }`, la ligne qui le dit. */
async function lirePublication(demander) {
  const r = await demander('/.well-known/reco-publication');
  let pub;
  try {
    pub = JSON.parse(r.corps.toString('utf8'));
  } catch {
    return { echec: `/.well-known/reco-publication illisible : ${r.statut}` };
  }
  if (!/^[0-9a-f]{12}$/.test(pub.buildId ?? '')) return { echec: `buildId ${JSON.stringify(pub.buildId ?? '')} : 12 hexadécimaux attendus (version.txt manque ou est faux au déploiement)` };
  return { pub, p: pDe(pub, pub.buildId) };
}

/**
 * La sonde : la publication servie, puis CACHE-B1, B2, B4 à B6 sur chaque
 * chemin, puis la publication relue ; rejouée une fois si elle a changé
 * (`rejouee` : le `p` remplacé), rouge avec `bouge` si elle change encore.
 */
export async function sonder(base, chemins, { recuperer = fetch } = {}) {
  const demander = demanderPar(base, recuperer);
  let lue = await lirePublication(demander);
  if (lue.echec) return { ok: false, lignes: [lue.echec] };
  const vus = [lue.p];
  for (;;) {
    const lignes = [];
    for (const c of chemins) lignes.push(...(await controlerAdresse(demander, c, lue.pub)));
    const relue = await lirePublication(demander);
    if (relue.echec) return { ok: false, lignes: [relue.echec] };
    if (relue.p === lue.p) return { ok: lignes.length === 0, lignes, p: lue.p, ...(vus.length > 1 ? { rejouee: vus[0] } : {}) };
    vus.push(relue.p);
    if (vus.length > 2) return { ok: false, bouge: true, lignes: [`le courant a bougé pendant la sonde : ${vus.join(' puis ')} ; aucun écart de cache n'est jugé`] };
    lue = relue;
  }
}

/** La dernière ligne de la commande, pour `n` adresses. */
export function conclusion(r, n) {
  if (r.ok) return `OK : la publication ${r.p}, ${n} adresse(s)${r.rejouee ? ` (sonde rejouée : la publication ${r.rejouee} a été remplacée pendant la première passe)` : ''}`;
  return r.bouge ? 'ROUGE : le courant a bougé pendant la sonde, aucun contrôle de cache jugé ; la relancer' : `ROUGE : ${r.lignes.length} contrôle(s)`;
}

async function principal(argv) {
  const [base, ...chemins] = argv;
  if (!base || !/^https?:\/\//.test(base)) {
    console.error('usage : node scripts/sonde-cache.mjs <adresse du site> [chemin…]');
    return 2;
  }
  const r = await sonder(base, chemins.length > 0 ? chemins : ['/search.json']);
  for (const l of r.lignes) console.log(`ÉCHEC ${l}`);
  console.log(conclusion(r, chemins.length || 1));
  return r.ok ? 0 : 1;
}

const lanceDirectement = process.argv[1] !== undefined && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (lanceDirectement) process.exitCode = await principal(process.argv.slice(2));
