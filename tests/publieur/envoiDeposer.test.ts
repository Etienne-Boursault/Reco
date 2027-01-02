/**
 * La conduite `deposer` sans décorateur (plan PR-10 § 6.1, tranche 3 ; PR10-D13, D18, 24/11/2026) : `envoyer` la mène à
 * l'abandon, le registre garde le code `vignettes-absentes` (le poste le lira, D13), et le texte dit le nombre, sans la
 * liste. Sans base de test : le client est écrit à la main, et sa réponse aussi (F6).
 */
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chemins } from '../../src/publieur/dossier.ts';
import { envoyer } from '../../src/publieur/envoi.ts';
import type { Contexte, EnvoiEcrit } from '../../src/publieur/envoi.ts';
import { lirePublications } from '../../src/publieur/registres.ts';
import type { Issue } from '../../src/publieur/reponses.ts';
import { L, point, T0 } from '../bdd/aidesAppliquer.ts';

const ID = 'E'.repeat(21) + 'A';
const APPROBATION = 'B'.repeat(21) + 'A';
const ABSENTES: Issue = { conduite: 'deposer', code: 'vignettes-absentes', nombre: 3, absentes: [{ nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: 'a'.repeat(64) }] };
let d: string;
let alertes: string[];
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'envoi-deposer-'));
  alertes = [];
  mkdirSync(chemins(d).envois, { recursive: true });
  writeFileSync(join(chemins(d).envois, `${ID}.json`), '{}');
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const ctx = (): Contexte => ({
  dossier: d, cleId: 'k', horloge: () => T0, client: { source: 'un', envoyer: async () => ABSENTES },
  ports: { alertes: { signaler: (c: string, t: string) => alertes.push(`${c} : ${t}`) } },
}) as unknown as Contexte;
const e = { v: 1, action: 'lot', motif: 'publication', base: point(42, L(0)), apres: point(43, L(1)), envoiId: ID, approbationId: APPROBATION, rangs: { episodes: 0, identifiants: 0 } } as unknown as EnvoiEcrit;

describe('PR10-D13, D18 : deposer sans décorateur finit en abandon', () => {
  it('la ligne vignettes-absentes au registre, l’envoi déplacé dans faits/, l’alerte d’abandon dit le nombre', async () => {
    const texte = `approbation ${APPROBATION} abandonnée (deposer vignettes-absentes) ; vignettes absentes du site : 3 : seul venus dépose les vignettes ; relancer une fois qu’il les a déposées`;
    expect(await envoyer(ctx(), e, { corps: Buffer.from('{}'), modele: 1 }, false)).toEqual({ confirme: false, texte });
    expect(lirePublications(d).map((l) => `${l.numero} ${l.resultat}`)).toEqual(['43 vignettes-absentes']);
    expect([existsSync(join(chemins(d).envois, `${ID}.json`)), existsSync(join(chemins(d).faits, `${ID}.json`))]).toEqual([false, true]);
    expect(alertes).toEqual([`abandon : ${texte}`]);
  });
});
