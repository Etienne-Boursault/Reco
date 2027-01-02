/**
 * La fin d'une vérification et son rythme (journal § 21.5 ; PR07v-D170, R-7 de la revue 1 de 07v-4c) : `clore` vient
 * après la remise à zéro des compteurs, et son échec (le disque plein) ne masque pas l'arrêt de l'action (D154) ; sans
 * arrêt de l'action, il devient l'arrêt de la vérification. Contre le site de test (la base de test démarrée).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ecrireExport } from '../../src/lib/catalog/exportComplet.ts';
import { rythmeSur } from '../../src/publieur/alertes.ts';
import { ErreurDossier } from '../../src/publieur/dossier.ts';
import { ajouterPublication } from '../../src/publieur/registres.ts';
import { verifier } from '../../src/publieur/verifier.ts';
import { iso, L, nouvelId, point } from '../bdd/aidesAppliquer.ts';
import { BASE, creerBaseDeTest } from '../bdd/base.ts';
import type { BaseDeTest } from '../bdd/base.ts';
import { bancEnvoi } from './aidesEnvoi.ts';
import type { BancEnvoi } from './aidesEnvoi.ts';
import { ouvrirSite } from './siteDeTest.ts';
import type { SiteDeTest } from './siteDeTest.ts';

describe.runIf(BASE)('R-7 : clore après les compteurs, sans masquer l’arrêt de l’action', () => {
  let bt: BaseDeTest;
  let site: SiteDeTest;
  let b: BancEnvoi;
  beforeAll(async () => {
    bt = await creerBaseDeTest();
    site = await ouvrirSite(bt);
  });
  afterAll(async () => {
    await site?.fermer();
    await bt?.supprimer();
  });
  beforeEach(() => {
    b = bancEnvoi(site);
  });

  /** C au n° 41, écrite à la main au registre de venus, avec son export. */
  function confirmee(): void {
    ajouterPublication(b.dossier, {
      numero: 41, type: 'complet', motif: 'premiere', base: point(0, []), apres: point(41, L(0)), envoiId: nouvelId('E'),
      approbationId: nouvelId('A'), cleId: 'venus-2026-11', resultat: 'applique', dureeMs: 0, le: iso(site.horloge.maintenant() - 3_600_000),
    });
    mkdirSync(join(b.dossier, 'exports'), { recursive: true });
    writeFileSync(join(b.dossier, 'exports', '41.export.gz'), ecrireExport(L(0)).compresse);
  }
  const disquePlein = (): { clore: () => Promise<void> } => ({ clore: async () => { throw new ErreurDossier('rythme.json : disque plein'); } });
  /** Le rythme réel, dont `clore` échoue ; `restes` : les causes que la vérification ne voit pas, que ses compteurs remettent à 0. */
  const contexte = (journal: string[], remises: string[], alertes = b.ports.alertes) => ({
    ...b.ctx(), url: site.url, ecrire: (l: string) => void journal.push(l),
    rythme: { ...rythmeSur(b.dossier, alertes, site.horloge.maintenant()), ...disquePlein() },
    ports: { alertes, compteurs: { monter: () => 1, causes: () => ['ancienne'], remettre: (c: string) => void remises.push(c) } },
  });

  it('R-7 : l’écriture de rythme.json échoue : les causes non vues sont remises à 0 d’abord, et l’échec devient l’arrêt de la vérification', async () => {
    confirmee();
    const journal: string[] = [];
    const remises: string[] = [];
    await expect(verifier(contexte(journal, remises))).rejects.toThrow('rythme.json : disque plein');
    expect(remises).toContain('ancienne');
    expect(b.ports.vues).toEqual(['verification : vérification arrêtée : rythme.json : disque plein']);
  });

  it('R-7 : l’action s’arrête (l’alerte de la ligne lève) et rythme.json ne s’écrit pas : l’erreur de l’action remonte, celle de l’écriture va au journal d’erreurs', async () => {
    confirmee();
    await site.restaurer(L(1), 42); // le site en avance : V3, un blocage et l'alerte « recuperation »
    const journal: string[] = [];
    const remises: string[] = [];
    const alertes = { signaler: (cause: string, texte: string) => { if (cause === 'recuperation') throw new Error('l’action échoue'); return b.ports.alertes.signaler(cause, texte); } };
    await expect(verifier(contexte(journal, remises, alertes))).rejects.toThrow('l’action échoue');
    expect(remises).toContain('ancienne');
    expect(journal[0]).toBe('[publieur] rythme.json non écrit (rythme.json : disque plein) : l’arrêt de l’action est rendu d’abord');
  });

  it('D170 : l’action s’arrête après l’écriture de rythme.json : l’arrêt s’y ajoute, sans ressusciter une clé que la vérification a finie', async () => {
    confirmee();
    await site.restaurer(L(1), 42);
    writeFileSync(join(b.dossier, 'rythme.json'), '{"envoyees":{"ligne:vieux":{"le":1,"texte":"une alerte finie"}},"v":1}\n');
    const alertes = { signaler: (cause: string, texte: string) => { if (cause === 'recuperation') throw new Error('l’action échoue'); return b.ports.alertes.signaler(cause, texte); } };
    const c = { ...b.ctx(), url: site.url, ports: { alertes, compteurs: b.ports.compteurs }, rythme: rythmeSur(b.dossier, alertes, site.horloge.maintenant()) };
    await expect(verifier(c)).rejects.toThrow('l’action échoue');
    expect(Object.keys(JSON.parse(readFileSync(join(b.dossier, 'rythme.json'), 'utf8')).envoyees)).toEqual(['arret:verification']);
  });
});
