/**
 * Les vignettes présentes sur le site (plan PR-10 § 2.1 ; PR10-D5, D6 et D12,
 * 24/11/2026) : un fichier est intègre s'il est là, de taille au plus
 * `IMAGE_MAX`, d'une signature que `typeImage` reconnaît, et si son SHA-256
 * est son nom. Le dépôt (`depot.ts`) s'en sert pour son idempotence (D5) ;
 * l'étape 0 d'`appliquer` par `absentes` (D6), et `etat` (D12).
 *
 * Choix qui peuvent surprendre :
 * - R1.3 (tour 1) : une erreur de lecture autre qu'`ENOENT` (droits, un dossier à ce nom) vaut « absente » aussi, et le
 *   journal en dit le code (F4), une fois par SHA-256 et par code (P-6, voir `DITES`) : une seule lecture impossible ne rend pas la publication aveugle (500 pour `etat`, chaque
 *   lot, chaque complet). `etat` la liste, venus la redépose ; si le dépôt ne peut pas la réécrire (un dossier à ce nom
 *   : `ecrireAtomique` ne peut pas renommer par-dessus), il lève encore, et le journal a dit pourquoi ;
 * - la taille se lit avant le contenu : un fichier trop gros n'est jamais lu en mémoire ;
 * - le SHA-256 n'est pas recontrôlé ici : il vient de l'enveloppe, contrôlée par le guichet
 *   (64 hexadécimaux, étape 3), ou de l'index de la publication, contrôlé par son schéma (§ 5.2) ;
 * - PR10-D6 : `absentes` rend le `nombre` exact et n'en liste que `ABSENTES_MAX`, triées par nom,
 *   pour que le 409 `vignettes-absentes` reste borné et que venus redemande le reste ; un fichier
 *   que deux noms désignent n'est lu qu'une fois.
 */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { ABSENTES_MAX, IMAGE_MAX } from '../../lib/catalog/plafonds.ts';
import { typeImage } from '../../lib/catalog/vignettesPublication.ts';
import type { VignetteDesignee } from '../../lib/catalog/vignettesPublication.ts';

/** Le journal du service : seul `info` sert ici. */
type Journal = { info(m: string): void };

/**
 * Les lectures impossibles déjà dites, par « sha256 code » (PR-MENAGE-IMPORT, P-6, 25/11/2026 : `etat` et chaque lot
 * relisent chaque vignette, et un seul fichier illisible redisait sa ligne à chaque appel). raccourci : jamais vidé, et sa clé
 * ne contient pas le dossier : un fichier réparé puis recassé avec le même code ne redit plus sa ligne, jusqu'au redémarrage du
 * service (T1-F5) ; il ne naît que d'un défaut, que la redépose (D12) ou une main répare ; le vider à la réparation, ou y mettre
 * le dossier, si l'on en voit croître ou si cette ligne manque.
 */
const DITES = new Set<string>();

export type Integrite = { integre: true } | { integre: false; motif: 'absente' | 'taille' | 'signature' | 'sha256' };

/** Le fichier `<dossier>/<sha256>` est-il là et intègre ? Sinon, pourquoi. */
export async function vignetteIntegre(dossier: string, sha256: string, journal: Journal): Promise<Integrite> {
  let f;
  try {
    f = await open(join(dossier, sha256), 'r');
    if ((await f.stat()).size > IMAGE_MAX) return { integre: false, motif: 'taille' };
    const octets = await f.readFile();
    if (typeImage(octets) === undefined) return { integre: false, motif: 'signature' };
    if (createHash('sha256').update(octets).digest('hex') !== sha256) return { integre: false, motif: 'sha256' };
    return { integre: true };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && !DITES.has(`${sha256} ${code}`)) {
      DITES.add(`${sha256} ${code}`);
      journal.info(`[publication] vignette ${sha256.slice(0, 8)} : lecture impossible (${code}), comptée absente`);
    }
    return { integre: false, motif: 'absente' };
  } finally {
    await f?.close();
  }
}

/** Les vignettes désignées qui ne sont pas intègres dans `dossier` : leur nombre, et les `ABSENTES_MAX` premières par nom. */
export async function absentes(designees: readonly VignetteDesignee[], dossier: string, journal: Journal): Promise<{ nombre: number; absentes: VignetteDesignee[] }> {
  const lus = new Map<string, boolean>();
  const manque: VignetteDesignee[] = [];
  for (const v of designees) {
    if (!lus.has(v.sha256)) lus.set(v.sha256, (await vignetteIntegre(dossier, v.sha256, journal)).integre);
    if (lus.get(v.sha256) === false) manque.push({ nom: v.nom, sha256: v.sha256 });
  }
  // Un nom au format n'a pas d'espace : « nom sha256 » se range par nom, puis par SHA-256 (un nom ambigu).
  const cle = (v: VignetteDesignee): string => `${v.nom} ${v.sha256}`;
  manque.sort((a, b) => (cle(a) < cle(b) ? -1 : 1));
  return { nombre: manque.length, absentes: manque.slice(0, ABSENTES_MAX) };
}
