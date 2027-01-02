/**
 * Les vraies vignettes (`public/vignettes/` des vraies données, mesurées le
 * 26/11/2026 : 239 fichiers, 238 JPEG, 1 PNG) : cas sortis de
 * `tests/catalog/vignettesPublication.test.ts` (PR sans données, tranche 6a,
 * 31/12/2026). Le dernier dit ce que la réinitialisation du site supposait du
 * dépôt réel : chaque fichier peut s'y déposer.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMAGE_MAX } from '../../src/lib/catalog/plafonds';
import { FORMAT_NOM_VIGNETTE, typeImage } from '../../src/lib/catalog/vignettesPublication';
import { racineDesDonnees } from './racine';

const dossier = () => join(racineDesDonnees(), 'public', 'vignettes');

describe('les vraies vignettes', () => {
  it('les noms du dossier des vignettes passent tous', () => {
    const noms = readdirSync(dossier());
    expect(noms.length).toBeGreaterThanOrEqual(239);
    expect(noms.filter((n) => !FORMAT_NOM_VIGNETTE.test(n))).toEqual([]);
  });

  it('typeImage reconnaît les fichiers du dossier', () => {
    expect(typeImage(readFileSync(join(dossier(), 'ep-c2b94c92c99a.png')))).toBe('png');
    expect(typeImage(readFileSync(join(dossier(), readdirSync(dossier()).find((n) => n.endsWith('.jpg')) as string)))).toBe('jpeg');
  });

  it('chacune est une image reconnue, sous le plafond d’un dépôt', () => {
    const refusees = readdirSync(dossier()).filter((n) => statSync(join(dossier(), n)).size > IMAGE_MAX || typeImage(readFileSync(join(dossier(), n))) === undefined);
    expect(refusees).toEqual([]);
  });
});
