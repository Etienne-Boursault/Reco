/**
 * R-7 (revue 1 de PR-07v-6, 20/11 ; F1, F2) : la table d'états des événements d'identifiants (`TRANSITIONS` d'`evenements.ts`,
 * y compris la « cible morte » d'EVT-3) jouée sur `src/lib/catalog/vecteurs-transitions.json`, que le rejeu du registre de
 * l'écrivain Python (`tests/test_importer_publication_registre.py`) joue aussi. Chaque ligne dit si `lireEnSequence` accepte
 * l'événement ou le refuse (un EVT-3) ; la colonne `py` est lue de l'autre côté. Les attendus sont dans le fichier, écrits
 * à la main.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Catalogue } from '../../src/lib/catalog/empreinte.ts';
import { lireEnSequence } from '../../src/lib/catalog/evenements.ts';
import type { Evenement } from '../../src/lib/catalog/evenements.ts';
import { AU_REGISTRE } from '../../src/publieur/controle.ts';

interface Cas { evenement: Evenement['type']; x: string; y: string | null; ts: 'accepte' | 'refuse'; py: string }
const VECTEURS = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'src', 'lib', 'catalog', 'vecteurs-transitions.json'), 'utf8')) as { cas: Cas[] };

/** Comment amener `x` à son état : le départ, et les événements qui précèdent (le tiers `z` est vivant). */
function departDe(x: string, y: string | null): { depart: Catalogue; avant: Evenement[] } {
  const oeuvres: { id: string }[] = [{ id: 'z' }];
  const redirections: { de: string; vers: string }[] = [];
  const avant: Evenement[] = [];
  const poser = (id: string, etat: string): void => {
    if (etat === 'vivante' || etat === 'vivante-autre-cle') oeuvres.push({ id });
    if (etat === 'fusionnee') redirections.push({ de: id, vers: 'z' });
    if (etat === 'fusionnee-ici') redirections.push({ de: id, vers: 'y' });
    if (etat === 'supprimee') {
      oeuvres.push({ id });
      avant.push({ rang: avant.length, type: 'supprimer', id });
    }
  };
  if (y !== null) poser('y', y);
  poser('x', x);
  if (x === 'fusionnee-ici' && y !== 'vivante') oeuvres.push({ id: 'y' });
  return { depart: { oeuvres, redirections }, avant };
}

function evenement(type: Evenement['type'], rang: number): Evenement {
  if (type === 'emettre') return { rang, type, id: 'x', cles: [['k', '']] };
  if (type === 'fusionner') return { rang, type, id: 'x', vers: 'y' };
  if (type === 'scinder') return { rang, type, id: 'x', depuis: 'y' };
  return { rang, type: 'supprimer', id: 'x' };
}

describe('R-7 : les transitions d’identifiants, la table commune au TS et au rejeu Python', () => {
  it('le fichier de vecteurs a les 28 lignes que lit aussi le test Python', () => {
    expect(VECTEURS.cas).toHaveLength(28);
  });
  for (const c of VECTEURS.cas) {
    it(`${c.evenement} de x ${c.x}${c.y === null ? '' : ` vers/depuis y ${c.y}`} : ${c.ts}`, () => {
      const { depart, avant } = departDe(c.x, c.y);
      const refus = lireEnSequence([...avant, evenement(c.evenement, avant.length)], depart, {}).problemes.filter((p) => p.regle === 'EVT-3');
      expect(refus.length === 0 ? 'accepte' : 'refuse').toBe(c.ts);
    });
  }
  // T1-1, F2 : l'état au registre que K8 (`AU_REGISTRE`) attend après un événement est l'état final que la table fait atteindre.
  const ETAT_TS_AU_REGISTRE: Record<string, string> = { emise: 'vivant', vivante: 'vivant', fusionnee: 'fusionne', supprimee: 'supprime' };
  for (const c of VECTEURS.cas.filter((x) => x.ts === 'accepte' && x.evenement !== 'retirerEpisode' && x.evenement !== 'retablirEpisode')) {
    it(`${c.evenement} de x ${c.x} accepté : K8 attend l’état que laisse la table`, () => {
      const { depart, avant } = departDe(c.x, c.y);
      const fin = lireEnSequence([...avant, evenement(c.evenement, avant.length)], depart, {}).oeuvres.get('x');
      expect(ETAT_TS_AU_REGISTRE[fin?.etat as string]).toBe(AU_REGISTRE[c.evenement as keyof typeof AU_REGISTRE]);
    });
  }
});
