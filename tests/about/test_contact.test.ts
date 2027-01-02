/**
 * Rendu de `src/pages/contact.astro`.
 *
 * Décision « A » du 2026-12-13 : le tableau d'audience montrait, sous le
 * filtre « Humains confirmés », `/contact`, `/contactez-nous` et
 * `/nous-contacter` répondant 404 la même semaine. Quelqu'un cherchait à
 * écrire au site, et l'adresse n'était que dans les mentions légales.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderPage, visibleText } from '../gallery/_render_page';

vi.mock('../../src/lib/catalog/reader', async (importer) =>
  (await import('../aides/lecteurCollections.ts')).simulerLecteur(await importer(), () => []));

import Contact from '../../src/pages/contact.astro';

const rendre = () => renderPage(Contact, { path: '/contact' });

describe('/contact', () => {
  it('donne l’adresse en lien et en texte copiable', async () => {
    const html = await rendre();

    expect(html).toContain('href="mailto:contact@unebonnere.co"');
    expect(visibleText(html)).toContain('contact@unebonnere.co');
  });

  it('dit que le site n’est pas celui de l’émission', async () => {
    // Sans cette phrase, les messages destinés à l'équipe du podcast
    // arriveraient ici.
    expect(visibleText(await rendre())).toContain('non officiel');
  });

  it('renvoie au lien « Signaler » des recos pour une erreur', async () => {
    expect(visibleText(await rendre())).toContain('Signaler');
  });

  it('garde l’éditeur anonyme', async () => {
    // Arbitrage du 2026-10-22, comme les mentions légales.
    expect(visibleText(await rendre())).not.toContain('Boursault');
  });
});
