/**
 * L'option `sansRenouvellement` du contexte d'envoi (plan PR-07c § 2.2 ; PR07c-D1, D2, 2026-11-24) : sur le poste, un
 * retour confirmé n'écrit aucun retrait renouvelé (le poste n'a ni le journal des épisodes ni l'export du départ) ; sans
 * l'option, l'atelier renouvelle comme avant, au même octet (RETOUR-V2, cas 8, rejoué ici sans base par `confirmer`, la
 * reprise EV2c). Les exports, le journal et la ligne de publication sont écrits ici à la main (F6).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { chemins } from '../../src/publieur/dossier.ts';
import { confirmer } from '../../src/publieur/envoi.ts';
import type { Contexte, EnvoiEcrit } from '../../src/publieur/envoi.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { poserMarque, retirer } from '../../src/publieur/retraits.ts';
import { iso, L, point, T0 } from '../bdd/aidesAppliquer.ts';

const ID = 'E'.repeat(21) + 'A';
let d: string;
let alertes: string[];
beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), 'sans-renouvellement-'));
  alertes = [];
  writeFileSync(join(d, 'retraits-episodes.json'), '{"episodes":{},"jusqua":0,"source":"un","v":1}\n');
  retirer(d, 'un', 'e5', 'doublon', T0);
  poserMarque(d, { envoiId: 'F'.repeat(21) + 'A', numero: 43, episodes: 1, identifiants: 0 }); // le retrait publié par la 43
  mkdirSync(dirname(chemins(d).exportDe(43)), { recursive: true });
  writeFileSync(chemins(d).exportDe(43), ecrireExport(L(0)).compresse);
  writeFileSync(chemins(d).exportDe(44), ecrireExport(L(1)).compresse);
  ajouterPublication(d, { numero: 44, type: 'complet', motif: 'retour', base: point(43, L(0)), apres: point(44, L(1)), envoiId: ID, approbationId: 'B'.repeat(21) + 'A', cleId: 'k', resultat: 'applique', dureeMs: 1, le: iso(T0 + 1000) });
});
afterEach(() => rmSync(d, { recursive: true, force: true }));

/** Le retour de la 43 (L(0), sans e5) à la 44 (L(1), avec e5), confirmé depuis la ligne de publication (EV2c). */
const confirmerLeRetour = (plus: Partial<Contexte>) => {
  const ctx = { dossier: d, client: { source: 'un' }, cleId: 'k', horloge: () => T0, ports: { alertes: { signaler: (c: string, t: string) => alertes.push(`${c} ${t}`) } }, ...plus } as unknown as Contexte;
  const e = { v: 1, action: 'complet', motif: 'retour', base: point(43, L(0)), apres: point(44, L(1)), envoiId: ID, rangs: { episodes: 0, identifiants: 0 } } as unknown as EnvoiEcrit;
  return confirmer(ctx, e);
};
const journal = (): string => readFileSync(join(d, 'evenements-episodes.jsonl'), 'utf8');

describe('sansRenouvellement (PR07c-D1, D2) : un retour sur le poste n’écrit aucun retrait ; sans l’option, l’atelier renouvelle', () => {
  it('sans l’option (l’atelier) : la ligne renouvelée de e5 s’ajoute au journal, mêmes octets qu’avant ; même texte, même alerte', () => {
    const avant = journal();
    expect(confirmerLeRetour({})).toEqual({ confirme: true, texte: 'publication n° 44 confirmée' });
    expect(journal()).toBe(`${avant}{"guid":"e5","le":"${iso(T0 + 1000)}","motif":"retrait renouvelé après le retour n° 44","renouvele":44,"type":"retirerEpisode"}\n`);
    expect(alertes).toEqual(['publication publication n° 44 en ligne, envoyée par k']);
  });

  it('avec l’option (le poste) : le journal est intact, l’export du départ n’est pas lu ; même texte, même alerte', () => {
    const avant = journal();
    rmSync(chemins(d).exportDe(43));
    expect(confirmerLeRetour({ sansRenouvellement: true })).toEqual({ confirme: true, texte: 'publication n° 44 confirmée' });
    expect(journal()).toBe(avant);
    expect(alertes).toEqual(['publication publication n° 44 en ligne, envoyée par k']);
  });
});
