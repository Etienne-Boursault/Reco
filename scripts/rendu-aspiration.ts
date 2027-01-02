/**
 * L'aspiration d'un site servi en un dossier de fichiers, le « rendu » (PR sans données,
 * tranche 4, 31/12/2026) : les contrôles d'après construction (balises, a11y, liens
 * internes, cartes) le lisent, faute de pages écrites par le build de la V2.
 * `rendre-catalogue.ts` lance le serveur ; ce module ne connaît que son adresse.
 *
 * Un rendu est entier ou absent : il s'écrit à côté, puis se renomme. Le rendu précédent
 * part avant tout, pour qu'aucun contrôle ne lise des pages périmées après un échec. Un
 * dossier sans la marque d'un rendu n'est jamais touché.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { marqueDe } from '../src/server/chargerCatalogue.mjs';

/** Le fichier qui fait d'un dossier un rendu, qu'un rendu suivant peut remplacer. */
export const MARQUE_RENDU = '.rendu-catalogue';
/** Une requête sans réponse après ce délai est un échec. */
const DELAI_REQUETE = 30_000;

/**
 * Ce que les contrôles lisent et que le plan du site ne porte pas : adresse, statut
 * attendu, fichier écrit (le nom qu'un build statique lui donnait).
 */
const horsPlan = (source: string): [string, number, string][] => [
  ['/robots.txt', 200, 'robots.txt'],
  ['/search.json', 200, 'search.json'],
  ['/recherche/', 200, 'recherche/index.html'],
  ['/404', 404, '404.html'],
  [`/${source}/recos-fragment/`, 200, `${source}/recos-fragment/index.html`],
  [`/${source}/galeries/`, 200, `${source}/galeries/index.html`],
];

export interface OptionsRendu {
  /** L'adresse du serveur, sans barre finale. */
  adresse: string;
  sortie: string;
  source: string;
  /** Les fichiers du build (`dist/client`), copiés avant les pages. */
  statiques?: string;
  signal?: AbortSignal;
}

/** Lève, avec la commande à lancer, si `dist` n'est pas un build de la V2 que `server.mjs` sait servir. */
export function verifierBuild(dist: string): void {
  if (basename(dist) !== 'dist') throw new Error(`${dist} : \`server.mjs\` ne sert qu'un dossier nommé dist, à côté de lui`);
  const entier = existsSync(join(dist, 'server', 'entry.mjs')) && existsSync(join(dist, 'client'));
  if (entier && marqueDe(join(dist, 'server')).etat === 'presente') return;
  throw new Error(`${dist} : build absent ou sans sa marque. Lancer \`npm run build\`, ou \`npm run rendu\`.`);
}

/** Lève si `sortie` porte autre chose qu'un rendu. */
export function verifierSortie(sortie: string): void {
  if (!existsSync(sortie)) return;
  const noms = readdirSync(sortie);
  if (noms.length > 0 && !noms.includes(MARQUE_RENDU)) {
    throw new Error(`${sortie} n’est pas un rendu (pas de fichier ${MARQUE_RENDU}) : rien n'y est touché`);
  }
}

/** La page de redirection d'un build statique d'Astro, vers l'accueil. */
const redirection = (chemin: string, origine: string): string => `<!doctype html>
<title>Redirecting to: /</title>
<meta http-equiv="refresh" content="0;url=/">
<meta name="robots" content="noindex">
<link rel="canonical" href="${origine}/">
<body>
	<a href="/">Redirecting from <code>${chemin}</code> to <code>/</code></a>
</body>`;

const locs =(xml: string): string[] => [...xml.matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)].map((m) => m[1].replaceAll('&amp;', '&'));

function ecrire(racine: string, chemin: string, octets: Uint8Array): void {
  const fichier = resolve(racine, chemin);
  const dedans = relative(racine, fichier);
  if (dedans === '..' || dedans.startsWith(`..${sep}`)) throw new Error(`${chemin} : adresse hors du rendu`);
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, octets);
}

async function remplir(dossier: string, o: OptionsRendu): Promise<{ pages: number; cartes: number }> {
  if (o.statiques !== undefined) cpSync(o.statiques, dossier, { recursive: true });
  const htmls: string[] = [];
  const lire = (chemin: string): Promise<Response> => {
    const limite = AbortSignal.timeout(DELAI_REQUETE);
    return fetch(`${o.adresse}${chemin}`, {
      redirect: 'manual', signal: o.signal ? AbortSignal.any([o.signal, limite]) : limite, headers: { 'User-Agent': 'reco-rendu (bot)' },
    });
  };
  const prendre = async (chemin: string, fichier: string, attendu = 200, reponse?: Response): Promise<string> => {
    const r = reponse ?? await lire(chemin);
    const octets = new Uint8Array(await r.arrayBuffer());
    if (r.status !== attendu) throw new Error(`${chemin} a répondu ${r.status} (attendu ${attendu})`);
    ecrire(dossier, fichier, octets);
    return new TextDecoder().decode(octets);
  };
  const page = (chemin: string): string => `${decodeURIComponent(chemin).replace(/^\/|\/$/g, '')}/index.html`.replace(/^\//, '');

  const origines = new Set<string>();
  const chemins: string[] = [];
  for (const plan of locs(await prendre('/sitemap-index.xml', 'sitemap-index.xml'))) {
    const cheminDuPlan = new URL(plan).pathname;
    for (const adresse of locs(await prendre(cheminDuPlan, cheminDuPlan.slice(1)))) {
      const u = new URL(adresse);
      origines.add(u.origin);
      chemins.push(u.pathname);
    }
  }
  if (chemins.length === 0) throw new Error('plan du site vide ou illisible (/sitemap-index.xml) : aucune page');

  const ecrites = new Set<string>();
  for (const chemin of chemins) {
    const reponse = await lire(chemin);
    // La seule redirection attendue au plan : l'index d'une source unique vers l'accueil
    // (PR06-D6). Le rendu porte la page qu'un build statique écrivait à sa place.
    if (chemin === `/${o.source}/` && reponse.status === 301 && reponse.headers.get('location') === '/') {
      ecrire(dossier, page(chemin), new TextEncoder().encode(redirection(chemin, [...origines][0])));
    } else htmls.push(await prendre(chemin, page(chemin), 200, reponse));
    ecrites.add(page(chemin));
  }
  if (ecrites.size !== chemins.length) throw new Error(`${ecrites.size} pages écrites pour ${chemins.length} adresses au plan du site`);

  for (const [chemin, attendu, fichier] of horsPlan(o.source)) htmls.push(await prendre(chemin, fichier, attendu));

  // Les formulaires de signalement, hors du plan : ceux que les pages désignent.
  const signalements = new RegExp(`href="(/${o.source}/report/[^"?#]+)"`, 'g');
  const designes = new Set(htmls.flatMap((h) => [...h.matchAll(signalements)].map((m) => m[1])));
  for (const chemin of designes) htmls.push(await prendre(chemin, page(chemin)));

  const cartes = new Set<string>();
  for (const html of htmls) {
    for (const m of html.matchAll(/<meta\s+property="og:image"\s+content="([^"]+)"/g)) {
      const u = new URL(m[1].replaceAll('&amp;', '&').replaceAll('&#38;', '&'));
      if (origines.has(u.origin)) cartes.add(`${u.pathname}${u.search}`);
    }
  }
  // Les vignettes viennent de la publication servie, pas des fichiers du build.
  const vignettes = new Set(htmls.flatMap((h) => [...h.matchAll(/\ssrc="(\/vignettes\/[^"]+)"/g)].map((m) => m[1])));
  for (const chemin of [...cartes, ...vignettes]) await prendre(chemin, decodeURIComponent(chemin.split('?')[0]).slice(1));

  writeFileSync(join(dossier, MARQUE_RENDU), 'Rendu de scripts/rendre-catalogue.ts : remplacé au rendu suivant.\n');
  return { pages: chemins.length, cartes: cartes.size };
}

export async function aspirer(o: OptionsRendu): Promise<{ pages: number; cartes: number }> {
  const sortie = resolve(o.sortie);
  verifierSortie(sortie);
  rmSync(sortie, { recursive: true, force: true });
  mkdirSync(dirname(sortie), { recursive: true });
  const provisoire = mkdtempSync(`${sortie}.en-cours-`);
  try {
    const comptes = await remplir(provisoire, o);
    renameSync(provisoire, sortie);
    return comptes;
  } finally {
    // Après le renommage, `provisoire` n'existe plus.
    rmSync(provisoire, { recursive: true, force: true });
  }
}
