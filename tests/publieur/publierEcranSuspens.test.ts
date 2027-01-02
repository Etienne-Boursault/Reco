/**
 * L'envoi resté en suspens après le clic (plan PR-07b-R § 3.5 T-SUSPENS, U14a à c ; PR07bR-D7, 23/11, constat C-5) : « la
 * vérification le confirmera » n'est dit que si l'approbation de cet envoi est `utilisee` ; ailleurs, la phrase neutre, une
 * seule, exportée de `publierEcran.ts` (F2). Sur un dossier temporaire, avec les vraies `approuver` et `publier`, et un double du site.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import type { Client } from '../../src/publieur/client.ts';
import { chemins, ErreurDossier } from '../../src/publieur/dossier.ts';
import { enCours } from '../../src/publieur/envoi.ts';
import { publierEcran, SUSPENS_NEUTRE } from '../../src/publieur/publierEcran.ts';
import type { ContextePublierEcran } from '../../src/publieur/publierEcran.ts';
import { ajouterApprobation, ajouterPublication, lireApprobations, lirePreparation } from '../../src/publieur/registres.ts';
import { iso, L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { deposerPreparation } from './aidesEnvoi.ts';
import { portsDeTest } from './portsDeTest.ts';

const JETON = 'oDCvEiUS0I5CQsRjmdqMzkJsx_jrLKzxV0QOVfEOU-I';
const CONFIRMERA = 'la vérification des 10 minutes le confirmera';
const NEUTRE = 'la vérification des 10 minutes le reprendra ; s’il reste en cours, voir le journal d’erreurs'; // en dur (F6)
let d: string;
let envois: number;
let journal: string[];

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'publier-suspens-'));
  writeFileSync(join(d, 'jeton'), `${JETON}\n`);
  envois = 0;
  journal = [];
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

const client = {
  source: 'un', nouvelId: () => `${'N'.repeat(18)}001A`,
  etat: async () => { throw new Error('etat non attendu'); },
  envoyer: async () => { envois += 1; return { conduite: 'reessayer', code: 'base', cause: 'base' }; },
} as unknown as Client;

/** C = 41 avec son export, et la préparation du lot de 41 à 42 ; clique avec `apres` ; rend l'issue. */
function cliquer(apres: NonNullable<ContextePublierEcran['apres']>) {
  ajouterPublication(d, { numero: 41, type: 'lot', motif: 'publication', base: point(40, L(0)), apres: point(41, L(0)), envoiId: `${'E'.repeat(21)}A`, approbationId: `${'B'.repeat(21)}A`, cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0) });
  mkdirSync(join(d, 'exports'), { recursive: true });
  writeFileSync(chemins(d).exportDe(41), ecrireExport(L(0)).compresse);
  const nom = deposerPreparation(d, lot(L(0), L(1), point(41, L(0)), [], { approbation: false }), L(1));
  const p = lirePreparation(d, nom);
  const ctx: ContextePublierEcran = {
    dossier: d, client, ports: portsDeTest(), cleId: 'venus-2026-11', horloge: () => T0, actif: true, apres, ecrire: (l) => void journal.push(l),
    env: { RECO_PUBLICATION_JETON_FICHIER: join(d, 'jeton'), RECO_PUBLICATION_ECRAN_JETON: JETON },
  };
  return publierEcran(ctx, nom, { lot: p.lotSha256, arrivee: p.arrivee.empreinte, journal: 0, resume: 'lot publication, du n° 41 au n° 42 ; episodes : ajout 1 ; citations : ajout 1' });
}
const panne = (etape: string, avant: () => void = () => undefined) => (e: string): void => {
  if (e !== etape) return;
  avant();
  throw new ErreurDossier(`panne après ${etape}`);
};
const abimer = (): void => appendFileSync(chemins(d).approbations, 'pas du JSON\n');

describe('T-SUSPENS : ce que le clic promet d’un envoi en suspens', () => {
  it('U14a : l’approbation est utilisee : « le confirmera »', async () => {
    const r = await cliquer(panne('marque'));
    expect(lireApprobations(d).at(-1)?.decision).toBe('utilisee');
    expect(r).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `panne après marque : ${CONFIRMERA}` });
    expect(journal).toEqual([]);
  });

  it('U14b : l’approbation n’est pas utilisee, rien n’est parti : la phrase neutre, jamais « confirmera » (F8)', async () => {
    const r = await cliquer(panne('ecrit'));
    expect(lireApprobations(d).map((l) => l.decision)).toEqual(['approuvee']);
    expect(envois).toBe(0);
    expect(enCours(d)).toHaveLength(1);
    expect(r).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `panne après ecrit : ${NEUTRE}` });
    expect(journal).toEqual([]);
  });

  it('U14b : le texte rendu par publier, sans exception, puis la phrase neutre', async () => {
    const r = await cliquer((e) => { if (e === 'ecrit') writeFileSync(join(d, 'BLOQUE-ENVOI'), ''); });
    expect(lireApprobations(d).map((l) => l.decision)).toEqual(['approuvee']);
    expect(envois).toBe(0);
    expect(r.issue).toBe('en-cours');
    expect(r.texte).toMatch(/ sous BLOQUE-ENVOI : la vérification des 10 minutes le reprendra ; /);
    expect(r.texte).not.toContain('confirmera');
  });

  it('U14b : la ligne `utilisee` d’un autre envoi, écrite après, ne vaut pas pour celui-ci', async () => {
    const autre = `${'C'.repeat(21)}A`;
    const r = await cliquer(panne('ecrit', () => ajouterApprobation(d, { ...lireApprobations(d)[0], approbationId: autre, envoiId: autre, decision: 'utilisee' })));
    expect(lireApprobations(d).map((l) => l.decision)).toEqual(['approuvee', 'utilisee']);
    expect(r.texte).toBe(`panne après ecrit : ${NEUTRE}`);
  });

  it.each(['ecrit', 'marque'])('U14c : les approbations ne se lisent plus (panne après %s) : la phrase neutre, et l’erreur au journal (F4)', async (etape) => {
    const r = await cliquer(panne(etape, abimer));
    expect(r).toEqual({ fait: false, code: 1, issue: 'en-cours', texte: `panne après ${etape} : ${NEUTRE}` });
    expect(journal).toHaveLength(1);
    expect(journal[0]).toContain(enCours(d)[0]);
    expect(journal[0]).toContain('approbations.jsonl');
  });

  it('la phrase neutre est celle-ci, et aucun autre fichier du publieur ne la recopie (F2)', () => {
    expect(SUSPENS_NEUTRE).toBe(NEUTRE);
    const dossier = join(import.meta.dirname, '..', '..', 'src', 'publieur');
    const porteurs = readdirSync(dossier).filter((f) => f.endsWith('.ts') && readFileSync(join(dossier, f), 'utf8').includes('le reprendra ; s’il reste'));
    expect(porteurs).toEqual(['publierEcran.ts']);
    expect(readFileSync(join(dossier, 'actualiser.ts'), 'utf8')).toMatch(/import \{[^}]*\bSUSPENS_NEUTRE\b[^}]*\} from '\.\/publierEcran\.ts'/);
  });
});
