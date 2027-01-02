/**
 * La vue réelle des données de travail que lit l'import (plan PR-07v § 4.6.3 ; PR07v-D23, D186 ; `vueDuCorpus` de
 * `recuperer.ts`) : `W` est ce que le constructeur publierait du même corpus (H10, F2 : les champs que le conflit
 * compare sont ceux des lignes publiées), et la présence d'une entité se lit sur le même corpus, publique ou non.
 * Le corpus est celui des tests du constructeur, écrit sur le disque (`surDisque`).
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleLien } from '../../src/lib/catalog/empreinte.ts';
import { lireExport } from '../../src/lib/catalog/exportComplet.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { vueDuCorpus } from '../../src/publieur/recuperer.ts';
import { corpusFixture, E1, E2, etatDe, item, mention, nettoyerDossiers, reco, SOURCE } from '../catalog/catalogueFixture.ts';
import { premiere, surDisque } from '../catalog/constructeurOutil.ts';

afterAll(nettoyerDossiers);
const LIEN = { url: 'https://exemple.fr/x', label: 'X' };
const corpus = () => {
  const c = corpusFixture();
  return surDisque({
    items: [item('a', { links: [LIEN] }), item('b')],
    recos: [...c.recos.map((e) => e.donnees as Record<string, unknown>), reco('ubm-9', 'Œuvre b', E2, { status: 'pending' })],
    mentions: [...c.mentions.map((e) => e.donnees as Record<string, unknown>), mention('ubm-9', 'b', E2, { status: 'pending' })],
    redirections: { ...c.redirections, '/deux/oeuvre/x': '/deux/oeuvre/y' },
  });
};
const vueDe = (c: ReturnType<typeof surDisque>, env: Record<string, string> = {}) => vueDuCorpus({ contenu: c.contenu, source: SOURCE, communes: c.communes.slice(4), env });

describe('vueDuCorpus (D23, D186)', () => {
  it('H10, F2 : W est ce que le constructeur publie du même corpus (la première publication, tous les épisodes publiés)', () => {
    const c = corpus();
    const publiee = lireExport(readFileSync(premiere(c.racine, c.communes))).lignes;
    expect(vueDe(c)(etatDe({ dejaPublies: [E1, E2] })).W).toEqual(publiee);
  });

  it('SIG-D5 : le fichier des créateurs signalés est celui de `--creator-flags`, lu comme le constructeur le lit', () => {
    // « Rosalie Fictive » : une personne inventée du fichier des essais, que celui du dépôt n'a pas.
    const c = surDisque({ items: [item('a', { creator: 'Rosalie Fictive' }), item('b')] });
    expect(vueDe(c)(etatDe()).W.oeuvres.map((o) => (o.creatorFlag as { severity?: string } | undefined)?.severity)).toEqual(['condamnation', undefined]);
  });

  it('SIG-D8, F17 : un fichier des créateurs signalés faux arrête par son nom, jamais une projection sans aucun ⚠️', () => {
    const c = corpus();
    writeFileSync(c.communes[c.communes.length - 1], '{ abîmé');
    expect(() => vueDe(c)(etatDe())).toThrow(ErreurDossier);
    expect(() => vueDe(c)(etatDe())).toThrow(/^les données de travail ne se lisent pas : .*creator-flags\.json fichier absent ou illisible/);
  });

  it('la présence, publique ou non : chaque table, une entité des données et une absente ; la citation non validée et l’épisode retiré, absents de W, sont présents', () => {
    const v = vueDe(corpus())(etatDe({ retires: [E2] }));
    expect([v.W.episodes.map((e) => e.guid), v.W.citations.map((x) => x.id).includes('ubm-9')]).toEqual([[E1], false]);
    const lien = cleLien({ oeuvreId: 'a', liste: 'lien', url: LIEN.url });
    const cas: [Parameters<typeof v.presente>[0], string, boolean][] = [
      ['sources', SOURCE, true], ['sources', 'deux', false], ['episodes', E2, true], ['episodes', 'ep-9', false], ['oeuvres', 'a', true], ['oeuvres', 'zz', false],
      ['citations', 'ubm-9', true], ['citations', 'ubm-99', false], ['liens', lien, true], ['liens', cleLien({ oeuvreId: 'b', liste: 'lien', url: LIEN.url }), false],
      ['redirections', 'vieille', true], ['redirections', 'a', false], ['redirections', 'x', false],
    ];
    expect(cas.map(([t, cle]) => [t, cle, v.presente(t, cle)])).toEqual(cas);
  });

  it('un dossier d’arbitrages illisible, par la variable ou par --arbitrages : arrêt nommé (F4), rien de projeté', () => {
    const c = corpus();
    expect(() => vueDe(c, { RECO_ARBITRAGES: join(c.racine, 'absent') })(etatDe())).toThrow(ErreurDossier);
    expect(() => vueDe(c, { RECO_ARBITRAGES: join(c.racine, 'absent') })(etatDe())).toThrow(/^les données de travail ne se projettent pas : RECO_ARBITRAGES \(.*absent\) : dossier illisible/);
    const parOption = vueDuCorpus({ contenu: c.contenu, source: SOURCE, communes: [...c.communes.slice(4), '--arbitrages', join(c.racine, 'ailleurs')], env: {} });
    expect(() => parOption(etatDe())).toThrow(/^les données de travail ne se projettent pas : RECO_ARBITRAGES \(.*ailleurs\) : dossier illisible/);
  });

  it('une collection du corpus illisible : arrêt nommé (F4), jamais une projection vide', () => {
    const c = corpus();
    rmSync(join(c.contenu, 'mentions'), { recursive: true });
    expect(() => vueDe(c)(etatDe())).toThrow(/^les données de travail ne se lisent pas : .*mentions illisible/);
  });

  it('R-1 (F4) : un fichier des données de travail illisible arrête, par son chemin : l’entité manquante ne se lit jamais « absente »', () => {
    const c = corpus();
    const dossier = join(c.contenu, 'items', SOURCE);
    const nom = readdirSync(dossier)[0];
    writeFileSync(join(dossier, nom), '{ abîmé');
    expect(() => vueDe(c)(etatDe())).toThrow(new RegExp(`^les données de travail ne se lisent pas : .*${nom}`));
  });

  it('R-16 (F4) : une option que le mode de lecture refuse (--sortie) : arrêt nommé des données de travail, qui ne dit pas que l’opérateur a lancé ce mode', () => {
    const c = corpus();
    const vue = vueDuCorpus({ contenu: c.contenu, source: SOURCE, communes: [...c.communes.slice(4), '--sortie', join(c.racine, 's')], env: {} });
    expect(() => vue(etatDe())).toThrow(ErreurDossier);
    expect(() => vue(etatDe())).toThrow(/^les données de travail ne se projettent pas : une option est refusée à la lecture interne du corpus : --sortie ne s'emploie pas/);
  });

  it('T2-6 (F8) : --arbitrages et RECO_ARBITRAGES posées ensemble : le message dit ce cas, pas « une option des chemins »', () => {
    const c = corpus();
    const vue = vueDuCorpus({ contenu: c.contenu, source: SOURCE, communes: [...c.communes.slice(4), '--arbitrages', join(c.racine, 'a')], env: { RECO_ARBITRAGES: join(c.racine, 'b') } });
    expect(() => vue(etatDe())).toThrow(/^les données de travail ne se projettent pas : une option est refusée à la lecture interne du corpus : --arbitrages et RECO_ARBITRAGES sont posées ensemble/);
    expect(() => vue(etatDe())).not.toThrow(/des chemins/);
  });

  it('T2-1 (F4) : un fichier qui se lit mais perd son identifiant, ou le porte hors de son format, arrête : l’œuvre ne se lit jamais « absente »', () => {
    for (const [mutation, regle] of [[(j: Record<string, unknown>) => { delete j.id; }, /fichier sans identifiant/], [(j: Record<string, unknown>) => { j.id = 'Hors Format'; }, /identifiant hors de son format/]] as const) {
      const c = corpus();
      const dossier = join(c.contenu, 'items', SOURCE);
      const chemin = join(dossier, readdirSync(dossier)[0]);
      const j = JSON.parse(readFileSync(chemin, 'utf-8'));
      mutation(j);
      writeFileSync(chemin, JSON.stringify(j));
      expect(() => vueDe(c)(etatDe())).toThrow(new RegExp(`^les données de travail ne se lisent pas : .*${regle.source}`));
    }
  });

  it('R-1 (F4) : des redirections illisibles arrêtent aussi', () => {
    const c = corpus();
    writeFileSync(join(c.contenu, 'redirections-oeuvres.json'), '{ abîmé');
    expect(() => vueDe(c)(etatDe())).toThrow(/^les données de travail ne se lisent pas : redirections illisibles/);
  });
});
