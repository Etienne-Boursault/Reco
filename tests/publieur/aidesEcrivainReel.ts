/**
 * Le banc du vrai écrivain (RECUP-E, PR-07v-6b ; sorti de `recupererEcrivain.test.ts` en PR-07c, tranche 5b, pour
 * que les corrections du poste le rejouent sans le recopier, F2) : un vrai corpus sur le disque, C au n° 41 (sa
 * projection par la vraie vue, `vueDuCorpus`, donc par `construireCatalogue`), et `tools/importer_publication.py`
 * lancé par un vrai Python sous `ecrivainIsole.py` (PR07v-D230 : le verrou de la chaîne dans un dossier temporaire).
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMPREINTE_VIDE } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Lignes } from '../../src/lib/catalog/reglesPublication.ts';
import { recuperer } from '../../src/publieur/classer.ts';
import { ecrivainPython, lancerPython, travailDeLaCommande } from '../../src/publieur/ecrivainPython.ts';
import type { EcrivainDeTravail, PlanImport, ResultatEcrivain } from '../../src/publieur/recuperer.ts';
import { vueDuCorpus } from '../../src/publieur/recuperer.ts';
import { ajouterPublication, lirePublications } from '../../src/publieur/registres.ts';
import { iso, nouvelId, point, T0 } from '../bdd/aidesAppliquer.ts';
import { dossierTemporaire, etatDe, item, SOURCE } from '../catalog/catalogueFixture.ts';
import type { Morceaux } from '../catalog/catalogueFixture.ts';
import { surDisque } from '../catalog/constructeurOutil.ts';
import { contexteDe, dossierAvecC, siteDuJournal } from './aidesRecuperer.ts';
import type { LigneDuJournal } from './aidesRecuperer.ts';
import { CLE_VENUS } from './siteDeTest.ts';

const ENVELOPPE = join(dirname(fileURLToPath(import.meta.url)), 'ecrivainIsole.py');
export const POSTE = { approbation: { methode: 'poste' } };
export const LIEN = { url: 'https://exemple.fr/x', label: 'X' };
/** L'environnement du poste sans les réglages de Reco, sauf la commande Python (`RECO_ARBITRAGES` changerait la vue). */
export const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RECO_') || k === 'RECO_PYTHON'));
export const resultats = (d: string): string[] => lirePublications(d).map((l) => `${l.numero} ${l.resultat}${l.importee === true ? ' importee' : ''}`);
export const blocages = (d: string): string[] => readdirSync(d).filter((n) => /^(BLOQUE-|RECUPERATION-)/.test(n)).sort();

/**
 * Le banc : le corpus (par défaut, l'œuvre `a` a un lien), `publication/` avec C au n° 41 (la projection du corpus,
 * tous ses épisodes publiés), le verrou de la chaîne dans un dossier temporaire (D230) et le travail de la commande,
 * dont l'écrivain note ses textes. `verrou` : le dossier du verrou que voit l'écrivain. `signales` : le fichier des
 * créateurs signalés avec lequel C est calculé (`b.c.communes`, son dernier chemin), sinon celui des essais.
 */
export function banc(m: Morceaux = { items: [item('a', { links: [LIEN] }), item('b')] }, signales?: string) {
  const c = surDisque(m);
  if (signales !== undefined) writeFileSync(c.communes[c.communes.length - 1], signales);
  const d = dossierAvecC(true);
  const communes = c.communes.slice(4);
  const vue = vueDuCorpus({ contenu: c.contenu, source: SOURCE, communes, env: ENV });
  const C = vue(etatDe()).W;
  ajouterPublication(d, {
    numero: 41, type: 'complet', motif: 'premiere', base: { numero: 0, empreinte: EMPREINTE_VIDE }, apres: point(41, C), envoiId: nouvelId('E'),
    approbationId: nouvelId('A'), cleId: CLE_VENUS, resultat: 'applique', dureeMs: 0, le: iso(T0 - 86_400_000),
  });
  writeFileSync(join(d, 'exports', '41.export.gz'), ecrireExport(C).compresse);
  const verrou = dossierTemporaire();
  const o = { dossier: d, contenu: c.contenu, source: SOURCE, sortieChaine: join(d, '..', 'output'), env: ENV };
  const travail = travailDeLaCommande({ ...o, communes, ecrire: () => undefined });
  const reel = ecrivainPython({ ...o, registre: travail.registre, lancer: (cmd, args, x) => lancerPython(cmd, [ENVELOPPE, verrou, ...args.slice(1)], x) }); // T1-B10 : la récupération n'émet rien, elle ne demande pas RECO_REGISTRE_IDS
  const textes: string[] = [];
  const noter = (r: ResultatEcrivain): ResultatEcrivain => (textes.push(r.texte), r);
  const ecrivain: EcrivainDeTravail = { ecrire: (p: PlanImport) => noter(reel.ecrire(p)), identifiants: (p: PlanImport) => noter(reel.identifiants(p)) };
  return { c, d, C, verrou, textes, travail: { ...travail, ecrivain }, W: () => vue(etatDe()).W };
}
export type Banc = ReturnType<typeof banc>;

export async function lancer(b: Banc, publications: LigneDuJournal[], apres?: (etape: string) => void) {
  const ctx = contexteDe(b.d, siteDuJournal(() => publications), { ...b.travail, apres });
  const r = await recuperer(ctx);
  return { r, vues: ctx.ports.vues };
}

/** C modifiée par `f`, sans toucher C. */
export const depuis = (C: Lignes, f: (A: Lignes) => void): Lignes => {
  const A = structuredClone(C);
  f(A);
  return A;
};
