/**
 * REG-1 à REG-3, et la projection de CORPS-1 (plan PR-07v § 7.2, PR07v-D8, D36, D46) : les
 * registres de venus, leurs schémas fermés, l'écriture atomique et la lecture stricte de
 * `dossier.ts`, les blocages. Sans base de test.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { empreinte } from '../../src/lib/catalog/empreinte.ts';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { MODELE, problemesDuCorpsRecu, SCHEMA_APPROBATION } from '../../src/lib/catalog/schemaEnvoi.ts';
import { ajouterLigne, blocagePresent, ecrireAtomique, ecrireJson, ErreurDossier, forcer, lireJson, lireLignes } from '../../src/publieur/dossier.ts';
import {
  ajouterApprobation, ajouterPublication, derniereConfirmee, exportDe, lireApprobations, lirePublications, numerosConnus, projeterApprobation,
} from '../../src/publieur/registres.ts';
import { L, lot, point, T0 } from '../bdd/aidesAppliquer.ts';
import { approbationDe } from './aidesEnvoi.ts';

let d: string;
beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'registres-')); });
afterEach(() => rmSync(d, { recursive: true, force: true }));

const corps = (): Record<string, unknown> => lot(L(0), L(1), point(41, L(0)), [], { approbation: false });
const publication = (plus: Record<string, unknown> = {}): Record<string, unknown> => ({
  numero: 42, type: 'lot', motif: 'publication', base: point(41, L(0)), apres: point(42, L(1)), envoiId: 'Exxxxxxxxxxxxxxxxxxx1A', approbationId: 'Axxxxxxxxxxxxxxxxxxx1A',
  cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 12, le: '2026-11-17T12:00:00.000Z', ...plus,
});
const fichierApprobations = (): string => join(d, 'registre', 'approbations.jsonl');
const fichierPublications = (): string => join(d, 'registre', 'publications.jsonl');

describe('REG-1 : les registres aux schémas fermés de 03 § 5 et 04 § 4', () => {
  it('REG-1 : une approbation et une publication écrites se relisent ; abandonnee et une remise sans approbationId compris', () => {
    const a = approbationDe(corps(), T0);
    ajouterApprobation(d, a as never);
    const remise = publication({ numero: 43, motif: 'remise', type: 'complet', approbationId: undefined, resultat: 'abandonnee' });
    delete remise.approbationId;
    ajouterPublication(d, publication() as never);
    ajouterPublication(d, remise as never);
    expect(lireApprobations(d)).toEqual([a]);
    expect(lirePublications(d)).toEqual([publication(), remise]);
  });

  it('REG-1 : une clé de plus, une remise qui porte une approbation, un lot sans elle : refusés à l’écriture', () => {
    expect(() => ajouterApprobation(d, { ...approbationDe(corps(), T0), plus: 1 } as never)).toThrow(/unrecognized_keys[^]*"plus"/);
    expect(() => ajouterPublication(d, publication({ motif: 'remise', type: 'complet' }) as never)).toThrow(/approbationId absent pour une remise, et pour elle seule/);
    const sans = publication();
    delete sans.approbationId;
    expect(() => ajouterPublication(d, sans as never)).toThrow(/approbationId absent pour une remise, et pour elle seule/);
    expect([existsSync(fichierApprobations()), existsSync(fichierPublications())]).toEqual([false, false]);
  });

  it('REG-1 (R-3, D83) : une approbation de remise, un lot d’un autre motif, un complet publication, une remise d’un lot : refusés à l’écriture', () => {
    const complet = (motif: string): Record<string, unknown> => approbationDe(corps(), T0, { type: 'complet', motif });
    expect(() => ajouterApprobation(d, complet('remise') as never)).toThrow(/une remise ne porte jamais d’approbation/);
    expect(() => ajouterApprobation(d, approbationDe(corps(), T0, { motif: 'retour' }) as never)).toThrow(/motif : publication pour un lot, et pour lui seul/);
    expect(() => ajouterApprobation(d, complet('publication') as never)).toThrow(/motif : publication pour un lot, et pour lui seul/);
    const remiseDUnLot = publication({ motif: 'remise' });
    delete remiseDUnLot.approbationId;
    expect(() => ajouterPublication(d, remiseDUnLot as never)).toThrow(/motif : publication pour un lot, et pour lui seul/);
    // Un complet de retour, de migration ou de première s'écrit.
    for (const motif of ['retour', 'migration', 'premiere']) ajouterApprobation(d, complet(motif) as never);
    expect([lireApprobations(d).map((l) => l.motif), existsSync(fichierPublications())]).toEqual([['retour', 'migration', 'premiere'], false]);
  });

  it('REG-1 : une ligne avec une clé de plus, ou illisible : arrêt qui nomme le fichier et la ligne', () => {
    mkdirSync(join(d, 'registre'));
    writeFileSync(fichierPublications(), `${JSON.stringify(publication())}\n${JSON.stringify({ ...publication(), plus: 1 })}\n`);
    expect(() => lirePublications(d)).toThrow(new ErreurDossier('publications.jsonl, ligne 2 : illisible ou hors de son schéma'));
    writeFileSync(fichierApprobations(), '{pas du json\n');
    expect(() => lireApprobations(d)).toThrow(new ErreurDossier('approbations.jsonl, ligne 1 : illisible ou hors de son schéma'));
  });

  it('REG-1 : un registre absent se lit vide', () => {
    expect([lireApprobations(d), lirePublications(d)]).toEqual([[], []]);
  });
});

describe('REG-2 : la dernière publication confirmée, et les numéros connus', () => {
  it('REG-2 : un refus ne compte pas ; une ligne importée compte ; un refus suivi d’une confirmation du même envoiId : confirmé', () => {
    ajouterPublication(d, publication({ numero: 42 }) as never);
    ajouterPublication(d, publication({ numero: 43, envoiId: 'Exxxxxxxxxxxxxxxxxxx2A', apres: point(43, L(2)), resultat: 'depart' }) as never);
    expect(derniereConfirmee(lirePublications(d))).toEqual(point(42, L(1)));
    ajouterPublication(d, publication({ numero: 43, envoiId: 'Exxxxxxxxxxxxxxxxxxx2A', apres: point(43, L(2)), resultat: 'deja-applique' }) as never);
    expect(derniereConfirmee(lirePublications(d))).toEqual(point(43, L(2)));
    ajouterPublication(d, publication({ numero: 44, envoiId: 'Exxxxxxxxxxxxxxxxxxx3A', apres: point(44, L(0)), importee: true }) as never);
    expect(derniereConfirmee(lirePublications(d))).toEqual(point(44, L(0)));
    expect([...numerosConnus(lirePublications(d))]).toEqual([[42, empreinte(L(1))], [43, empreinte(L(2))], [44, empreinte(L(0))]]);
    // Le plus grand numéro, pas la dernière ligne : une importation tardive d'un numéro plus petit.
    ajouterPublication(d, publication({ numero: 40, envoiId: 'Exxxxxxxxxxxxxxxxxxx4A', apres: point(40, L(1)), importee: true }) as never);
    expect(derniereConfirmee(lirePublications(d))).toEqual(point(44, L(0)));
  });

  it('REG-2 : la dernière ligne d’un envoiId fait foi : une confirmation suivie d’un refus n’est plus confirmée', () => {
    ajouterPublication(d, publication() as never);
    ajouterPublication(d, publication({ resultat: 'base-en-retard' }) as never);
    expect([derniereConfirmee(lirePublications(d)), numerosConnus(lirePublications(d)).size]).toEqual([undefined, 0]);
  });

  it('exportDe : les lignes de exports/<n>.export.gz ; un export abîmé arrête et le nomme', () => {
    mkdirSync(join(d, 'exports'));
    writeFileSync(join(d, 'exports', '42.export.gz'), ecrireExport(L(1)).compresse);
    expect(empreinte(exportDe(d, 42))).toBe(empreinte(L(1)));
    writeFileSync(join(d, 'exports', '43.export.gz'), 'abîmé');
    expect(() => exportDe(d, 43)).toThrow(/^43\.export\.gz illisible : /);
    expect(() => exportDe(d, 44)).toThrow(new ErreurDossier('44.export.gz absent'));
  });
});

describe('REG-3 : LF, la ligne en cours d’écriture, l’écriture atomique', () => {
  it('REG-3 : chaque ligne en JSON canonique et LF, comparée en octets', () => {
    ajouterLigne(join(d, 'a.jsonl'), { b: 1, a: 'é' });
    ajouterLigne(join(d, 'a.jsonl'), { c: [1] });
    expect(readFileSync(join(d, 'a.jsonl'))).toEqual(Buffer.from('{"a":"é","b":1}\n{"c":[1]}\n', 'utf8'));
  });

  it('REG-3 : une dernière ligne sans LF n’est pas lue ; une ligne ajoutée après elle est refusée (D70)', () => {
    const f = join(d, 'a.jsonl');
    writeFileSync(f, '{"a":1}\n{"a":');
    expect(lireLignes(f, z.strictObject({ a: z.number() }))).toEqual([{ a: 1 }]);
    expect(() => ajouterLigne(f, { a: 2 })).toThrow(new ErreurDossier('a.jsonl : la dernière ligne n’est pas finie (un arrêt pendant son écriture) : à réparer avant tout ajout'));
  });

  it('lireJson : un fichier JSON écrit par ecrireJson se relit ; abîmé ou hors schéma : arrêt qui le nomme', () => {
    const f = join(d, 'e.json');
    ecrireJson(f, { a: 1 });
    expect([readFileSync(f, 'utf8'), lireJson(f, z.strictObject({ a: z.number() }))]).toEqual(['{"a":1}\n', { a: 1 }]);
    expect(() => lireJson(f, z.strictObject({ b: z.number() }))).toThrow(new ErreurDossier('e.json : illisible ou hors de son schéma'));
  });

  it('lireJson (R-8) : un fichier absent se dit absent, pas illisible ; le nom donné remplace celui du fichier', () => {
    const schema = z.strictObject({ a: z.number() });
    expect(() => lireJson(join(d, 'absent.json'), schema)).toThrow(new ErreurDossier('absent.json : absent'));
    writeFileSync(join(d, 'abime.json'), '{pas du json');
    expect(() => lireJson(join(d, 'abime.json'), schema, 'la préparation 41-x, lot.json')).toThrow(new ErreurDossier('la préparation 41-x, lot.json : illisible ou hors de son schéma'));
  });

  it('REG-3 : l’écriture atomique laisse l’ancien fichier si le renommage échoue, sans provisoire', () => {
    const f = join(d, 'x.json');
    ecrireAtomique(f, Buffer.from('ancien\n'));
    const panne = new Error('EIO simulé');
    expect(() => ecrireAtomique(f, Buffer.from('neuf\n'), { renommer: () => { throw panne; } })).toThrow(panne);
    expect([readFileSync(f, 'utf8'), readdirSync(d)]).toEqual(['ancien\n', ['x.json']]);
  });

  it('REG-3 : le dossier se force sur le disque hors de Windows, pas sous Windows ; forcer ouvre le dossier et le force', () => {
    const forces: string[] = [];
    ecrireAtomique(join(d, 'sous', 'y.json'), Buffer.from('1\n'), { plateforme: 'linux', forcer: (c) => void forces.push(c) });
    ecrireAtomique(join(d, 'sous', 'z.json'), Buffer.from('1\n'), { plateforme: 'win32', forcer: (c) => void forces.push(c) });
    expect(forces).toEqual([join(d, 'sous')]);
    // Sous Windows, un dossier ne se force pas (EPERM, vu le 18/11) : d'où la plateforme.
    if (process.platform === 'win32') expect(() => forcer(join(d, 'sous'))).toThrow(/EPERM/);
    else expect(() => forcer(join(d, 'sous'))).not.toThrow();
  });
});

describe('blocagePresent : tout BLOQUE-* et RECUPERATION-EN-ATTENTE, seuls, à la racine', () => {
  it('blocagePresent : les noms triés ; un dossier absent : aucun', () => {
    expect(blocagePresent(join(d, 'absent'))).toEqual([]);
    for (const n of ['RECUPERATION-EN-ATTENTE', 'BLOQUE-APRES-RESTAURATION', 'BLOQUE-X', 'bloque-minuscule', 'compteurs.json']) writeFileSync(join(d, n), '');
    expect(blocagePresent(d)).toEqual(['BLOQUE-APRES-RESTAURATION', 'BLOQUE-X', 'RECUPERATION-EN-ATTENTE']);
  });
});

describe('CORPS-1 (projection) : l’approbation projetée sur SCHEMA_APPROBATION du site (D46)', () => {
  it('CORPS-1 : la projection garde les sept clés du site, et le corps plus elle passe problemesDuCorpsRecu', () => {
    const c = corps();
    const a = approbationDe(c, T0);
    const p = projeterApprobation(a as never);
    expect(Object.keys(p).sort()).toEqual(['approbationId', 'apres', 'base', 'le', 'lotSha256', 'methode', 'resume']);
    expect(SCHEMA_APPROBATION.safeParse(p).success).toBe(true);
    expect(problemesDuCorpsRecu({ ...c, approbation: p }, MODELE)).toEqual([]);
    expect(problemesDuCorpsRecu({ ...c, approbation: a }, MODELE)).not.toEqual([]);
  });
});
