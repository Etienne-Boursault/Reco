/**
 * L'écriture de l'amorçage (plan PR-IMPORT, § 4.1.2 ; tranche A6c-1, 24/11/2026) : l'interface `Ecriture` de
 * `scripts/amorcer.ts` pour l'étape 4, et le verrou de la chaîne que la commande prend avant toute écriture.
 *
 * Choix qui peuvent surprendre :
 * - le verrou est celui de `review_lock.acquire_pipeline_lock`, que prend l'écrivain de la récupération (PR07v-D233) ;
 *   Node ne sait pas le prendre (PR07v-D4) : un fils Python le tient (`tools/tenir_verrou.py`), et l'échange passe par
 *   des fichiers, la commande étant synchrone. Tenu ailleurs : 1, rien d'écrit (la table AM ne nomme pas ce cas) ;
 * - IMP-C3 joue sur les octets du commit, avant que rien ne soit écrit (F17) : la règle de `textesFideles`
 *   (`reecritureFidele`, F2), sans relire le disque ;
 * - PRIMP-D2 : `.amorcage/` reçoit les fichiers du commit à l'octet, puis les seules fiches du plan, par `ecrireEtRelire` ;
 * - PRIMP-D10 : le registre (`jusqua: 0`) est, à l'octet près, celui que le fils `registre_fichier --ecrire` a écrit à
 *   l'étape 2 et qu'IMP-C2 a jugé ; relancer le fils écrirait un registre qu'aucun contrôle n'a vu ;
 * - A6c-1 : l'étape 5 est le point d'appel `etape5` (vide par défaut ; le lancement direct y met `controlesEtape5`
 *   d'`amorcer-controles.ts`, IMP-C4 à C6 depuis A7b, 24/11/2026, qui rend l'empreinte de l'export ; `null` sans elle). Un refus des étapes 4 à 6, ou du rejeu d'avant l'étape 7, efface
 *   `.amorcage/` (§ 4.1.2 : rien d'écrit hors de lui) ; `<tmp>` est effacé dans tous les cas ;
 * - A6c-2a (24/11/2026) : l'étape 6 écrit `PRET` (la `Cle` qu'AM-6 et AM-7 relisent, et l'empreinte) d'un seul coup
 *   (`ecrireAtomique`) ; avant l'étape 7, `rejouerAvantEtape7` rejoue la table (F17). L'étape 7 n'écrit que les
 *   fichiers absents (les présents sont égaux, AM-8), chacun provisoire voisin puis renommé ; une panne pendant elle
 *   garde `.amorcage/PRET`, que la relance reprend (AM-6) ;
 * - A6c-2b (24/11/2026) : l'étape 8 rejoue AM-5 (`contenuLibre`, F2, F17), puis renomme chaque entrée d'`ENTREES` de
 *   `.amorcage/` dans `<contenu>`, triées, puis écrit `AMORCAGE.json` dans `.amorcage/` et le renomme (le commit de
 *   l'amorçage), puis efface `.amorcage/`. Le manifeste est relu sur le disque par la règle d'AM-3 (`fichiersDuContenu`).
 *   Les durées sont à part : seules à varier d'un passage à l'autre (IMP-T7). L'empreinte vient de `PRET`, la même
 *   pour l'écriture et la reprise ; le message dit « rien de public ne change » quand elle est jugée (IMP-C4, § 1.1). La reprise (AM-6, décision A6c-2a bis) reçoit le
 *   `Calcul` refait en mémoire, rejoue l'étape 7 (les fichiers absents) et l'étape 8, sans réécrire `.amorcage/` ;
 * - `renommer` est le seul renommage des étapes 7 et 8 : un test y simule un arrêt (F15) ;
 * - T1-1 (tour 1 de la partie A, 24/11/2026) : la reprise juge `--vignettes` comme un sous-ensemble du commit (chaque fichier
 *   égal au SHA-256 près) et efface les provisoires d'`ecrireAtomique` qu'un processus tué y laisse, sous `--publication` aussi ;
 * - T1-2 : l'étape 8 refuse une entrée présente dans `<contenu>` et dans `.amorcage/`, puis compare l'arbre final de `<contenu>`,
 *   octet à octet, à ce que le `Calcul` décrit (`attenduDuContenu`) avant d'écrire `AMORCAGE.json` ; la table d'états complète est
 *   au journal de PR-IMPORT, « Corrections du tour 1, première moitié » ;
 * - T1-9 : l'effacement d'AM-7 (un `.amorcage/` sans `PRET` ou d'une autre clé) est le premier geste d'`ecrire`, sous le verrou ;
 * - A-4 (PR-MENAGE-IMPORT, 25/11/2026) : `PRET` porte aussi `d27`, les œuvres qu'IMP-C7 admet ; l'étape 8 le relit, comme
 *   l'empreinte, et en nomme dix au plus : la reprise les dit donc aussi. `ecartDeCle` l'ignore ; un `PRET` sans lui vaut `[]`.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonique } from '../src/lib/catalog/canonique.ts';
import { formatDe, reecritureFidele, serialiser } from '../src/lib/catalog/lotControles.ts';
import { ecrireAtomique } from '../src/publieur/dossier.ts';
import { commandePython, optionsDescripteursDuTour, registreDe } from '../src/publieur/ecrivainPython.ts';
import { RefusAmorcage } from './amorcer-lecture.ts';
import {
  AMORCAGE, contenuLibre, ENTREES, fichiersDuContenu, pluriel, PROVISOIRE, provisoiresResiduels, rapport, rejouerAvantEtape7, sha256, type Calcul, type Ecriture, type Options, type Rendu,
} from './amorcer.ts';
import { ecrireEtRelire } from './lot-commun.ts';

const TENIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'tenir_verrou.py');
const RIEN = ' ; rien n’est écrit';
const PAS = 20;
/** Les descripteurs 0 à 2 du fils du verrou, dans un tour comme hors d'un tour (revue de la PR du 26/11, F-3). */
const TUBES_DU_VERROU = ['pipe', 'ignore', 'ignore'] as const;

/** Où l'étape 4 a écrit : `.amorcage/`, et `<tmp>` qui porte `commit/content` et `commit/vignettes` (§ 4.1.2). */
export interface Lieux { provisoire: string; tmp: string }
/** L'étape 5 : lève un `RefusAmorcage` si un contrôle est rouge ; rend l'empreinte de l'export jugée par IMP-C4 (A7b) et les œuvres de D27 admises (A-4). */
export type Etape5 = (o: Options, c: Calcul, l: Lieux) => { empreinte?: string; d27: readonly string[] } | void;
/** Prend le verrou, ou lève ; rend la fonction qui le rend. */
export type Verrou = () => () => void;
type Renommer = (de: string, vers: string) => void;

const attendre = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Le premier des `noms` apparu dans `dossier` en `fois` pas de 20 ms, ou `undefined`. */
function guetter(dossier: string, noms: string[], fois: number): string | undefined {
  for (let i = 0; i < fois; i++, attendre(PAS)) {
    const vu = noms.find((n) => existsSync(join(dossier, n)));
    if (vu !== undefined) return vu;
  }
  return undefined;
}

/**
 * Le verrou de la chaîne, tenu par `tools/tenir_verrou.py` (`script` : un test l'isole, comme PR07v-D230 ; `spawn` et
 * `fichier` : un test voit les options du lancement, sans lancer de fils).
 *
 * 26/11/2026, vu en production : lancé dans un tour (`entree.sh` tient L3 sur 7 et L1 sur 9, pose `RECO_TOUR_VERROU=1`), le
 * fils n'héritait pas de 7 ni de 9 et la garde d'écriture Python le refusait (G4) « pour la prise du verrou de la chaîne ».
 * Il les reçoit par `optionsDescripteursDuTour` (F2), comme les autres fils Python de l'amorçage ; stdin reste un tube,
 * stdout et stderr sont ignorés.
 */
export function verrouDeLaChaine(o: { env?: Readonly<Record<string, string | undefined>>; script?: string[]; spawn?: typeof spawn; fichier?: (fd: number) => boolean } = {}): Verrou {
  return () => {
    const env = o.env ?? process.env;
    const dossier = mkdtempSync(join(tmpdir(), 'amorcer-verrou-'));
    const { stdio = [...TUBES_DU_VERROU] } = optionsDescripteursDuTour(env, o.fichier, TUBES_DU_VERROU);
    const fils = (o.spawn ?? spawn)(commandePython(env), [...(o.script ?? [TENIR]), dossier], { cwd: dirname(TENIR), env: { ...env, PYTHONIOENCODING: 'utf-8' }, stdio, windowsHide: true });
    fils.on('error', () => undefined); // un lancement raté se voit à `pid` absent, dit ci-dessous
    const vu = fils.pid === undefined ? 'lancement' : guetter(dossier, ['pris', 'occupe', 'erreur'], 1500);
    if (vu !== 'pris') {
      const raison = vu === 'occupe' || vu === 'erreur' ? readFileSync(join(dossier, vu), 'utf8') : '';
      fils.kill();
      rmSync(dossier, { recursive: true, force: true });
      if (vu === 'occupe') throw new RefusAmorcage(`le verrou de la chaîne est tenu ailleurs (${raison}) : attendre que la chaîne ou la relecture finisse${RIEN}`, 1);
      throw new RefusAmorcage(`le verrou de la chaîne ne se prend pas : ${vu === 'erreur' ? raison : vu === 'lancement' ? 'Python ne se lance pas' : 'pas de réponse en 30 s'}${RIEN}`, 2);
    }
    return () => {
      writeFileSync(join(dossier, 'rendre'), '');
      if (guetter(dossier, ['rendu'], 500) === undefined) {
        console.error('le verrou de la chaîne ne s’est pas rendu en 10 s : son fils est arrêté, ce qui le rend (F4)');
        fils.kill();
      }
      rmSync(dossier, { recursive: true, force: true });
    };
  };
}

/** Chaque fichier de `fichiers` sous `racine`, à l'octet ; `racine` existe ensuite, même vide. */
function ecrireArbre(racine: string, fichiers: ReadonlyMap<string, Buffer>): void {
  mkdirSync(racine, { recursive: true });
  for (const [chemin, octets] of fichiers) {
    mkdirSync(dirname(join(racine, chemin)), { recursive: true });
    writeFileSync(join(racine, chemin), octets);
  }
}

/** L'étape 7 : les fichiers absents de `--publication` et de `--vignettes`, chacun écrit à côté puis renommé. */
function etape7(o: Options, c: Calcul, renommer: Renommer): void {
  for (const [chemin, texte] of c.publication) if (!existsSync(chemin)) ecrireAtomique(chemin, Buffer.from(texte), { renommer });
  for (const [nom, octets] of c.lu.vignettes) if (!existsSync(join(o.vignettes, nom))) ecrireAtomique(join(o.vignettes, nom), octets, { renommer });
}

/** T1-2 : chaque fichier que `<contenu>` doit porter une fois l'étape 8 faite, hors `AMORCAGE.json` : le commit, les fiches réécrites, le registre. */
function attenduDuContenu(c: Calcul): Map<string, Buffer> {
  const attendu = new Map<string, Buffer>(c.lu.contenu);
  for (const [chemin, donnees] of c.plan.apres) {
    const avant = c.lu.contenu.get(chemin)!.toString('utf8');
    attendu.set(chemin, Buffer.from(serialiser(donnees, formatDe(avant), JSON.parse(avant)))); // la règle d'`ecrireEtRelire`
  }
  return attendu.set('registre-oeuvres.json', c.registre.octets);
}

/** Ce qui sépare l'arbre de `<contenu>` de `attendu` (vide s'ils sont égaux au SHA-256 près) : un fichier qui manque, qui diffère, ou en plus. */
function ecartAttendu(contenu: string, attendu: ReadonlyMap<string, Buffer>): string {
  const trouves = fichiersDuContenu(contenu);
  return [
    ['manque', [...attendu.keys()].filter((k) => !trouves.includes(k)).sort()],
    ['autre contenu', trouves.filter((k) => attendu.has(k) && sha256(readFileSync(join(contenu, k))) !== sha256(attendu.get(k)!))],
    ['en plus', trouves.filter((k) => !attendu.has(k))],
  ].filter(([, l]) => l.length > 0).map(([quoi, l]) => `${quoi} ${(l as string[]).slice(0, 20).join(', ')}`).join(' ; ');
}

/** L'étape 8 : AM-5 rejoué, les entrées déplacées, `AMORCAGE.json` écrit, `.amorcage/` effacé ; `debut` : l'instant d'où partent les durées. */
export function etape8(o: Options, c: Calcul, provisoire: string, f: { renommer: Renommer; debut: number }): Rendu {
  const pret = join(provisoire, 'PRET');
  contenuLibre(o, true, ` ; --publication et --vignettes sont écrits, et ${pret} reste : retirer ce qui est nommé, puis relancer la commande, qui reprend (AM-6)`);
  const entrees = readdirSync(provisoire).filter((n) => ENTREES.has(n)).sort();
  const doubles = entrees.filter((e) => existsSync(join(o.contenu, e))); // T1-2 : un renommage l'écraserait sans rien dire
  if (doubles.length > 0) {
    throw new RefusAmorcage(`${doubles.join(', ')} ${doubles.length > 1 ? 'sont' : 'est'} à la fois dans ${o.contenu} et dans ${provisoire} : retirer ${doubles.length > 1 ? 'ceux' : 'celui'} de ${o.contenu}, puis relancer la commande, qui reprend (AM-6) ; rien de plus n’est écrit`, 1);
  }
  for (const e of entrees) f.renommer(join(provisoire, e), join(o.contenu, e));
  const ecart = ecartAttendu(o.contenu, attenduDuContenu(c)); // F17 : avant l'écriture du manifeste, qui est le commit de l'amorçage
  if (ecart !== '') throw new RefusAmorcage(`${o.contenu} : l’arbre ne répond pas à ce que l’amorçage écrit : ${ecart} ; AMORCAGE.json n’est pas écrit : vider ${o.contenu}, puis relancer la commande, qui repart de l’étape 1`, 1);
  const { empreinte, d27 = [] } = JSON.parse(readFileSync(pret, 'utf8')) as { empreinte: string | null; d27?: string[] }; // A-4 : un PRET d'avant, sans d27, n'en liste aucune
  const amorcage = {
    ...c.cle, empreinte,
    comptes: { ...c.plan.comptes, vignettes: c.lu.vignettes.size, identifiants: c.registre.registre.ids.size },
    manifeste: fichiersDuContenu(o.contenu).map((chemin) => ({ chemin, sha256: sha256(readFileSync(join(o.contenu, chemin))) })),
    durees: { ecriture: Math.round(performance.now() - f.debut) },
  };
  ecrireAtomique(join(provisoire, AMORCAGE), Buffer.from(`${canonique(amorcage)}\n`)); // écrit dans .amorcage/ : un arrêt n'y laisse qu'un provisoire
  f.renommer(join(provisoire, AMORCAGE), join(o.contenu, AMORCAGE));
  rmSync(provisoire, { recursive: true, force: true });
  const fin = empreinte === null ? 'empreinte de l’export non calculée : aucun contrôle de l’étape 5 n’est branché' : `rien de public ne change (empreinte ${empreinte})`;
  const d = d27.length === 0 ? '' : ` ; ${pluriel(d27.length, 'œuvre')} de D27, ${d27.length > 1 ? 'tranchées' : 'tranchée'} par le lot 5 : ${d27.slice(0, 10).join(', ')}`;
  return { code: 0, texte: `${rapport(c, 'amorçage fait')}${d} ; ${fin}` };
}

/** Les étapes 4 à 8 ; la reprise d'AM-6, les étapes 7 et 8. */
export function ecritureReelle(dep: { verrou?: Verrou; etape5?: Etape5; renommer?: Renommer } = {}): Ecriture {
  const etape5 = dep.etape5 ?? (() => undefined);
  const renommer = dep.renommer ?? renameSync;
  return {
    verrou: dep.verrou ?? verrouDeLaChaine(),
    ecrire(o, c) {
      const debut = performance.now();
      const textes = new Map([...c.plan.apres.keys()].map((k) => [k, c.lu.contenu.get(k)!.toString('utf8')]));
      const infideles = [...textes].filter(([, t]) => !reecritureFidele(t)).map(([k]) => k);
      if (infideles.length > 0) {
        const n = infideles.length > 1 ? `${infideles.length} fiches ne se réécriraient pas` : '1 fiche ne se réécrirait pas';
        throw new RefusAmorcage(`IMP-C3 : ${n} à l’identique (format inattendu) : ${infideles.slice(0, 20).join(', ')}${RIEN}`, 1);
      }
      const provisoire = join(o.contenu, '.amorcage');
      rmSync(provisoire, { recursive: true, force: true }); // AM-7 (T1-9) : un provisoire sans PRET, ou d'une autre clé, ne se reprend pas
      const tmp = mkdtempSync(join(tmpdir(), 'amorcer-'));
      try {
        ecrireArbre(provisoire, c.lu.contenu);
        const { differents } = ecrireEtRelire({ contenu: provisoire, lot: 'amorcage', sortie: tmp, appliquer: true }, c.plan.apres, textes);
        if (differents.length > 0) throw new RefusAmorcage(`fiches relues autrement qu’écrites dans .amorcage/ : ${differents.slice(0, 20).join(', ')}`, 1);
        writeFileSync(registreDe(provisoire), c.registre.octets);
        ecrireArbre(join(tmp, 'commit', 'content'), c.lu.contenu);
        ecrireArbre(join(tmp, 'commit', 'vignettes'), c.lu.vignettes);
        const jugee = etape5(o, c, { provisoire, tmp });
        ecrireAtomique(join(provisoire, 'PRET'), Buffer.from(`${canonique({ ...c.cle, empreinte: jugee?.empreinte ?? null, d27: jugee?.d27 ?? [] })}\n`)); // étape 6
        rejouerAvantEtape7(o, c);
      } catch (e) {
        rmSync(provisoire, { recursive: true, force: true }); // § 4.1.2 : un refus avant l'étape 7 n'a rien écrit hors de .amorcage/, effacé
        throw e;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      etape7(o, c, renommer);
      return etape8(o, c, provisoire, { renommer, debut });
    },
    reprendre(o, c) {
      const debut = performance.now();
      const deja = [
        pluriel(c.publication.filter(([chemin]) => existsSync(chemin)).length, 'fichier de --publication', 'fichiers de --publication'),
        pluriel([...c.lu.vignettes.keys()].filter((n) => existsSync(join(o.vignettes, n))).length, 'vignette'),
        ((l) => (l.length === 0 ? 'aucune entrée déplacée dans <contenu>' : `déplacées dans <contenu> : ${l.join(', ')}`))(readdirSync(o.contenu).filter((e) => ENTREES.has(e)).sort()),
      ];
      rejouerAvantEtape7(o, c, true);
      for (const p of provisoiresResiduels(o, c.publication, c.lu.vignettes)) rmSync(p, { force: true }); // T1-1
      etape7(o, c, renommer);
      const r = etape8(o, c, join(o.contenu, PROVISOIRE), { renommer, debut });
      return { ...r, texte: `reprise de l’amorçage arrêté (AM-6), déjà écrits avant elle : ${deja.join(', ')} ; ${r.texte}` };
    },
  };
}
