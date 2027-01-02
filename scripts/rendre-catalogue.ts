/**
 * Rend un site complet depuis un dossier de contenu, sans base (PR sans données, tranche 4,
 * 31/12/2026) : le corpus doit sortir de Git et le mode statique disparaître, les contrôles
 * d'après construction lisent donc les pages que sert le vrai serveur de la V2.
 *
 *   node scripts/rendre-catalogue.ts --contenu <dossier> --source <id> --sortie <dossier>
 *        [--vignettes <dossier>] [--listes <racine>] [--dist <dossier>]
 *
 * `--listes` : la racine dont les `tools/data/` donnent les listes d'écoute et SensCritique ;
 * sans elle, le rendu n'a ni page « Listes » ni accès vers elle.
 *
 * Le build est déjà fait (`npm run build`) : ce script ne
 * construit pas. Il bâtit la première publication, la pose en copie dans un dossier de
 * données temporaire, lance `server.mjs` avec une base désignée là où rien n'écoute (le
 * service sert alors la copie, comme dans BOUT-1, COPIE-B), puis aspire les pages
 * (`rendu-aspiration.ts`). Le serveur est arrêté et le dossier effacé dans tous les cas.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cheminsParDefaut, construireCatalogue } from '../src/lib/catalog/catalogue.ts';
import { etatAmorcageDuCorpus } from '../src/lib/catalog/publication.ts';
import { listesAEnvoyer } from '../src/lib/listes/donnees.ts';
import { dossierVignettes, ecrireCopie, ecrireTemoin } from '../src/server/catalogue/donneesSite.ts';
import { cheminCopieListes, texteCopieListes } from '../src/server/publication/listes.ts';
import { environnementBuild, estFini } from './environnement-enfant.mjs';
import { aspirer, verifierBuild, verifierSortie } from './rendu-aspiration.ts';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage : node scripts/rendre-catalogue.ts --contenu <dossier> --source <id> --sortie <dossier> [--vignettes <dossier>] [--listes <racine>] [--dist <dossier>]';
/** Le serveur doit servir la copie dans ce délai. */
const DELAI_SERVEUR = 60_000;

const portLibre = async (): Promise<number> => {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as AddressInfo;
  s.close();
  await once(s, 'close');
  return port;
};

/** La première publication du contenu, posée en copie et témoin dans `donnees`, vignettes comprises. */
async function poser(donnees: string, contenu: string, source: string, vignettes: string): Promise<void> {
  // Un contenu qui apporte ses propres fichiers (le corpus d'exemple, ses signalements inventés) prime sur le dépôt.
  const duContenu = (nom: string, defaut: string): string => (existsSync(join(contenu, nom)) ? join(contenu, nom) : defaut);
  const depot = cheminsParDefaut(RACINE);
  const r = construireCatalogue(contenu, etatAmorcageDuCorpus, {
    source, vignettes, reference: duContenu('divergences-connues.json', depot.reference), creatorFlags: duContenu('creator-flags.json', depot.creatorFlags),
    decisionsLiens: new Map(), variablePosee: false,
  });
  if (r.catalogue === undefined) throw new Error(`contenu bloqué : ${JSON.stringify(r.bloquants.slice(0, 5))}`);
  const env = { RECO_DONNEES_DIR: donnees };
  const { empreinte } = await ecrireCopie(source, 1, r.catalogue, new Date().toISOString(), { env });
  await ecrireTemoin(source, { numero: 1, empreinte, envoiId: randomBytes(16).toString('base64url') }, { env });
  mkdirSync(dossierVignettes(env), { recursive: true });
  for (const nom of readdirSync(vignettes)) {
    const octets = readFileSync(join(vignettes, nom));
    writeFileSync(join(dossierVignettes(env), createHash('sha256').update(octets).digest('hex')), octets);
  }
}

/** Les listes de `racine`, lues comme le publieur les lit, posées en copie : le serveur les sert à la source rendue. */
function poserListes(donnees: string, racine: string): void {
  // `un-bon-moment` : la seule source dont `FICHIERS_PAR_SOURCE` nomme les fichiers.
  const lu = listesAEnvoyer('un-bon-moment', racine);
  if (lu === null || 'refus' in lu) throw new Error(`listes refusées : ${lu?.refus}`);
  const texte = JSON.stringify(lu.listes);
  const sha256 = createHash('sha256').update(texte).digest('hex');
  writeFileSync(cheminCopieListes({ RECO_DONNEES_DIR: donnees }), texteCopieListes(sha256, texte));
}

/** Attend que le serveur serve la copie ; lève avec la fin de son journal sinon. */
async function pret(adresse: string, serveur: ChildProcess, journal: () => string, signal: AbortSignal): Promise<void> {
  const limite = AbortSignal.any([signal, AbortSignal.timeout(DELAI_SERVEUR)]);
  while (!estFini(serveur) && !limite.aborted) {
    const p = await fetch(`${adresse}/.well-known/reco-publication`, { signal: limite })
      .then((r) => r.json() as Promise<{ numero?: number; source?: string }>)
      .catch(() => null);
    if (p?.numero === 1 && p.source === 'copie') return;
    await attendre(100);
  }
  signal.throwIfAborted();
  throw new Error(`le serveur ne sert pas la copie : ${journal().slice(-1500)}`);
}

async function arreter(serveur: ChildProcess): Promise<void> {
  if (estFini(serveur)) return;
  const fin = once(serveur, 'exit');
  serveur.kill();
  const force = setTimeout(() => serveur.kill('SIGKILL'), 5000);
  await fin;
  clearTimeout(force);
}

async function principal(args: string[], signal: AbortSignal): Promise<string> {
  const { values: v } = parseArgs({
    args,
    options: {
      contenu: { type: 'string' }, source: { type: 'string' }, sortie: { type: 'string' },
      vignettes: { type: 'string' }, listes: { type: 'string' }, dist: { type: 'string' },
    },
  });
  if (v.contenu === undefined || v.source === undefined || v.sortie === undefined) throw new Error(USAGE);
  // L'identifiant entre dans des adresses et une expression.
  if (!/^[a-z0-9-]+$/.test(v.source)) throw new Error(`--source ${v.source} : minuscules, chiffres et tirets seulement`);
  const debut = performance.now();
  const dist = resolve(v.dist ?? join(RACINE, 'dist'));
  verifierBuild(dist);
  verifierSortie(resolve(v.sortie));

  const donnees = mkdtempSync(join(tmpdir(), 'reco-rendu-'));
  let serveur: ChildProcess | undefined;
  try {
    await poser(donnees, resolve(v.contenu), v.source, resolve(v.vignettes ?? cheminsParDefaut(RACINE).vignettes));
    if (v.listes !== undefined) poserListes(donnees, resolve(v.listes));
    const port = await portLibre();
    serveur = spawn(process.execPath, ['server.mjs'], {
      cwd: dirname(dist),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: environnementBuild(process.env, {
        HOST: '127.0.0.1', PORT: String(port), RECO_CATALOGUE_SOURCE: 'base', RECO_SOURCES: v.source, RECO_DONNEES_DIR: donnees,
        // Une base où rien n'écoute : le service sert la copie.
        RECO_BDD_HOTE: '127.0.0.1', RECO_BDD_PORT: String(await portLibre()), RECO_BDD_NOM: 'rendu', RECO_BDD_UTILISATEUR: 'rendu', RECO_BDD_MOT_DE_PASSE: 'rendu',
        // L'aspiration n'est pas une audience : rien ne s'écrit dans `tools/output/`.
        RECO_AUDIENCE_EXCLURE: '127.0.0.1',
      }),
    });
    let journal = '';
    for (const flux of [serveur.stdout, serveur.stderr]) flux?.on('data', (d) => { journal = (journal + d).slice(-4000); });
    const adresse = `http://127.0.0.1:${port}`;
    await pret(adresse, serveur, () => journal, signal);
    const c = await aspirer({ adresse, sortie: v.sortie, source: v.source, statiques: join(dist, 'client'), signal });
    // Une copie que le serveur refuse ne se voit que dans son journal : sans la page, les contrôles ne la jugeraient pas.
    if (v.listes !== undefined && !existsSync(join(resolve(v.sortie), v.source, 'listes', 'index.html'))) {
      throw new Error(`listes données, mais pas de page « Listes » rendue : ${journal.slice(-1500)}`);
    }
    return `rendu : ${c.pages} pages, ${c.cartes} cartes, ${((performance.now() - debut) / 1000).toFixed(1)} s, dans ${resolve(v.sortie)}`;
  } finally {
    if (serveur) await arreter(serveur);
    rmSync(donnees, { recursive: true, force: true });
  }
}

const interruption = new AbortController();
for (const nom of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(nom, () => interruption.abort(new Error(`interrompu (${nom})`)));
try {
  console.log(await principal(process.argv.slice(2), interruption.signal));
} catch (e) {
  console.error(`rendu : ${(e as Error).message}`);
  process.exitCode = 1;
}
