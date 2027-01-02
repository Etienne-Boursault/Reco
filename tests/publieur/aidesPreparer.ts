/**
 * Les aides des tests de `preparer` (plan PR-07v § 4.3.3, § 7.4 et § 18.0) : un corpus du
 * constructeur sur le disque (`catalogueFixture.ts`), sa première publication, construite par le
 * constructeur lancé à la main, mise en ligne sur le site de test au n° 41 et confirmée au registre
 * de venus avec son export ; l'état de la chaîne (ep-1, ep-2 et ep-3 finalisés) et
 * `retraits-episodes.json` vide, comme l'amorçage le crée. Rien n'est écrit par le code testé (F6).
 * PR10-D6 (24/11/2026) : le site a les vignettes du corpus, rangées comme un dépôt de venus, sans
 * quoi un `complet` qui désigne celle d'ep-1 serait refusé (409 `vignettes-absentes`). PR10-D19 : le contexte
 * donne à `preparer` le dossier des vignettes du constructeur, d'où se remplit le magasin, sauf autre `vignettes`.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import type { ContextePreparer } from '../../src/publieur/preparer.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { iso, point, ranger, T0 } from '../bdd/aidesAppliquer.ts';
import { SOURCE } from '../catalog/catalogueFixture.ts';
import type { Morceaux } from '../catalog/catalogueFixture.ts';
import { avecE3, E3, premiere, surDisque } from '../catalog/constructeurOutil.ts';
import { bancEnvoi } from './aidesEnvoi.ts';
import type { BancEnvoi, Garde } from './aidesEnvoi.ts';
import type { SiteDeTest } from './siteDeTest.ts';

export interface BancPreparer {
  b: BancEnvoi;
  /** Les lignes de la première publication, en ligne au n° 41. */
  l41: Lignes;
  /** Le corpus que lit `preparer` (`--contenu`), et les options du constructeur propres au corpus de test. */
  contenu: string;
  communes: string[];
  /** Le dossier des vignettes du corpus (`--vignettes`), celui du constructeur. */
  vignettes: string;
  journal: string[];
  ctx(o?: { garde?: Garde; constructeur?: ContextePreparer['constructeur']; vignettes?: string }): ContextePreparer;
}

/** Le site à la première publication du corpus de base (n° 41), venus à jour ; `preparer` lit le corpus `m` (avec ep-3 par défaut). */
export async function bancPreparer(site: SiteDeTest, m: Morceaux = avecE3()): Promise<BancPreparer> {
  const base = surDisque();
  const gz = premiere(base.racine, base.communes);
  const l41 = lireExport(readFileSync(gz)).lignes as Lignes;
  await site.reinitialiser(l41, 41);
  const vignettes = base.communes[base.communes.indexOf('--vignettes') + 1];
  for (const f of readdirSync(vignettes)) ranger({ env: { RECO_DONNEES_DIR: site.dossier } }, readFileSync(join(vignettes, f)));
  const b = bancEnvoi(site);
  mkdirSync(join(b.dossier, 'exports'), { recursive: true });
  copyFileSync(gz, join(b.dossier, 'exports', '41.export.gz'));
  const p41 = point(41, l41);
  ajouterPublication(b.dossier, { numero: 41, type: 'complet', motif: 'premiere', base: { numero: 0, empreinte: EMPREINTE_VIDE }, apres: p41, envoiId: `${'P'.repeat(21)}A`, approbationId: `${'Q'.repeat(21)}A`, cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
  writeFileSync(join(b.dossier, 'retraits-episodes.json'), `{"episodes":{},"jusqua":0,"source":"${SOURCE}","v":1}\n`);
  const sortieChaine = join(b.dossier, '..', 'output');
  mkdirSync(join(sortieChaine, 'pipeline'), { recursive: true });
  writeFileSync(join(sortieChaine, 'pipeline', `${SOURCE}.json`), `{"finalized":["ep-1","ep-2","${E3}"]}\n`);
  const corpus = surDisque(m);
  // `--contenu` et `--source` viennent de `preparer` ; le reste, les vignettes et la référence du corpus de test.
  const communes = corpus.communes.slice(4);
  const dossierVignettes = communes[communes.indexOf('--vignettes') + 1];
  const journal: string[] = [];
  return {
    b, l41, contenu: corpus.contenu, communes, vignettes: dossierVignettes, journal,
    ctx: (o = {}) => ({
      ...b.ctx({ garde: o.garde }), contenu: corpus.contenu, sortieChaine, env: {}, communes, ecrire: (l) => void journal.push(l), constructeur: o.constructeur,
      vignettes: o.vignettes ?? dossierVignettes,
    }),
  };
}

/** Une garde qui réécrit `limites` de la réponse d'`etat` (le site de test n'a pas de `RECO_PUBLICATION_MESURE`). */
export const avecMesure = (mesure: unknown, malFormee = false): Garde => async (action, suivant) => {
  if (action !== 'etat') return undefined;
  const r = await suivant();
  const corps = (await r.json()) as { limites: Record<string, unknown> };
  corps.limites = { ...corps.limites, mesure, mesureMalFormee: malFormee };
  return new Response(JSON.stringify(corps), { status: r.status, headers: r.headers });
};
