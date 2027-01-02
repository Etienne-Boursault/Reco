// @vitest-environment happy-dom
/**
 * Tests du JS client du review_server pour le rattachement (PR-MC-outils-2, 2b) :
 * les encadrés qui suivent chaque enregistrement, les grappes, /doutes, la saisie
 * en cours. Sortis de `test_review_client.test.ts` pour qu'il reste sous 500 lignes ;
 * même chargement des IIFE, dans l'ordre de la concaténation serveur.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const TOOLS = path.resolve(__dirname, '../../tools');

function loadScript(name: string): void {
  const code = readFileSync(path.join(TOOLS, name), 'utf-8');
  // eslint-disable-next-line no-new-func -- évaluation volontaire de l'IIFE
  new Function(code)();
}

beforeAll(() => {
  (window as any).__recoTestHooks = {};
  loadScript('review_client.js');
  loadScript('review_client_cluster.js');
  loadScript('review_client_keyboard.js');
  loadScript('review_client_focus.js');
});

describe('rattachement : les encadrés des autres cartes suivent chaque enregistrement', () => {
  async function envoyer(action: string): Promise<string[]> {
    document.body.innerHTML =
      `<ul><li class="row active" data-reco-id="r1"><form method="post" action="${action}">` +
      '<input type="hidden" name="id" value="r1"><button type="submit">Enregistrer</button></form></li>' +
      '<li class="row" data-reco-id="r2"><form class="rattachement" data-rattachement-de="r2">ancien</form></li>' +
      '</ul><div id="toast-zone"></div>';
    const appels: string[] = [];
    (window as any).fetch = async (url: string) => {
      appels.push(url);
      return { json: async () => ({ kind: 'success', message: 'Enregistré.',
        card_html: '<li class="row" data-reco-id="r1"><input name="id" value="r1">neuve</li>',
        rattachements: { r2: '<form class="rattachement" data-rattachement-de="r2">voisine à jour</form>',
                         r3: '<form data-rattachement-de="r3">absente de la page</form>' } }) };
    };
    const ev = new Event('submit', { bubbles: true, cancelable: true });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(ev);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(ev.defaultPrevented).toBe(true);
    return appels;
  }

  it.each(['/rattachement', '/edit', '/save'])('%s : la carte et l’encadré de sa voisine changent', async (action) => {
    expect(await envoyer(action)).toEqual([action]);
    expect((document.querySelector('li.row') as HTMLElement).textContent).toContain('neuve');
    const voisine = document.querySelector('[data-rattachement-de="r2"]') as HTMLElement;
    expect(voisine.textContent).toBe('voisine à jour');
    expect(document.querySelector('[data-rattachement-de="r3"]')).toBeNull();
  });
});

describe('rattachement : dans une grappe de doublons, le formulaire part sans AJAX', () => {
  it('la page se recharge par le formulaire, la grappe reste entière', () => {
    document.body.innerHTML =
      '<ul><li class="row cluster" data-cluster-id="r1"><div class="cluster-rattachement"><form method="post" action="/rattachement">' +
      '<input type="hidden" name="id" value="r1"><button type="submit">Enregistrer</button></form></div></li></ul>';
    (window as any).fetch = () => { throw new Error('AJAX'); };
    const ev = new Event('submit', { bubbles: true, cancelable: true });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('rattachement : « ↩ Annuler » met aussi à jour les encadrés voisins', () => {
  it('la carte rétablie revient, l’encadré de sa voisine suit', async () => {
    window.history.replaceState({}, '', '/ep?guid=g1');
    document.body.innerHTML =
      '<ul><li class="row active" data-reco-id="r1"><form method="post" action="/save">' +
      '<input type="hidden" name="id" value="r1"><button type="submit" name="action" value="validate">V</button>' +
      '</form></li><li class="row" data-reco-id="r2"><form data-rattachement-de="r2">ancien</form></li></ul>' +
      '<div id="toast-zone"></div>';
    const reponses: Record<string, any> = {
      '/save': { kind: 'success', message: 'Validée.', card_html: '<li class="row" data-reco-id="r1"><input name="id" value="r1">décidée</li>' },
      '/undo-save': { kind: 'success', restored: true, reco_id: 'r1',
                      rattachements: { r2: '<form data-rattachement-de="r2">voisine à jour</form>' } },
    };
    (window as any).fetch = async (url: string) => (url.startsWith('/card')
      ? { ok: true, text: async () => '<li class="row" data-reco-id="r1"><input name="id" value="r1">rétablie</li>' }
      : { json: async () => reponses[url] });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    (document.querySelector('.toast-undo-btn') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    expect((document.querySelector('[data-rattachement-de="r2"]') as HTMLElement).textContent).toBe('voisine à jour');
  });
});

describe('rattachement : la grappe ne garde le POST classique que pour le rattachement', () => {
  it('une carte déplacée dans une grappe garde sa décision par AJAX', async () => {
    document.body.innerHTML =
      '<ul><li class="row cluster" data-cluster-id="c1"><ul><li class="row" data-reco-id="r1">' +
      '<form method="post" action="/save"><input type="hidden" name="id" value="r1"><button type="submit">V</button>' +
      '</form></li></ul></li></ul><div id="toast-zone"></div>';
    expect(document.querySelector('li.cluster form')).not.toBeNull();
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'success', message: 'ok', card_html: '' }) });
    const ev = new Event('submit', { bubbles: true, cancelable: true });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe('rattachement : le formulaire d’un membre de grappe ne passe pas pour sa carte', () => {
  it('« ↩ Annuler » d’un membre laisse la grappe en place', async () => {
    window.history.replaceState({}, '', '/ep?guid=g1');
    document.body.innerHTML =
      '<ul><li class="row active" data-reco-id="r1"><form method="post" action="/save">' +
      '<input type="hidden" name="id" value="r1"><button type="submit" name="action" value="validate">V</button>' +
      '</form></li><li class="row cluster" data-cluster-id="c1"><form method="post" action="/rattachement" ' +
      'class="rattachement" data-rattachement-de="r2"><input type="hidden" name="id" value="r2" data-rattachement>' +
      '</form></li></ul><div id="toast-zone"></div>';
    const reponses: Record<string, any> = {
      '/save': { kind: 'success', message: 'Validée.', card_html: '<li class="row" data-reco-id="r1"><input name="id" value="r1">décidée</li>' },
      '/undo-save': { kind: 'success', restored: true, reco_id: 'r2' },
    };
    (window as any).fetch = async (url: string) => (url.startsWith('/card')
      ? { ok: true, text: async () => '<li class="row" data-reco-id="r2"><input name="id" value="r2">seule</li>' }
      : { json: async () => reponses[url] });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    (document.querySelector('.toast-undo-btn') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('li.cluster[data-cluster-id="c1"]')).not.toBeNull();
  });
});

describe('rattachement : sur /doutes et pour une carte ajoutée à une grappe, le formulaire part par AJAX', () => {
  it.each([
    ['<li class="row sig" data-reco-id="r1">', '</li>'],
    ['<li class="row cluster" data-cluster-id="c1"><ul><li class="row" data-reco-id="r1">', '</li></ul></li>'],
  ])('%s', async (avant, apres) => {
    document.body.innerHTML = '<ul>' + avant +
      '<form method="post" action="/rattachement" class="rattachement" data-rattachement-de="r1">' +
      '<input type="hidden" name="id" value="r1" data-rattachement><button type="submit">E</button></form>' +
      apres + '</ul><div id="toast-zone"></div>';
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'success', message: 'ok', card_html: '',
      rattachements: { r1: '<form data-rattachement-de="r1">à jour</form>' } }) });
    const ev = new Event('submit', { bubbles: true, cancelable: true });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(ev);
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect(ev.defaultPrevented).toBe(true);
    expect((document.querySelector('[data-rattachement-de="r1"]') as HTMLElement).textContent).toBe('à jour');
  });
});

describe('rattachement : un encadré en cours de saisie n’est pas remplacé', () => {
  it.each(['modifié', 'avec le focus'])('%s', async (etat) => {
    document.body.innerHTML =
      '<ul><li class="row active" data-reco-id="r1"><form method="post" action="/save">' +
      '<input type="hidden" name="id" value="r1"><button type="submit" name="action" value="validate">V</button>' +
      '</form></li><li class="row" data-reco-id="r2"><form data-rattachement-de="r2">' +
      '<input type="text" name="autre" value=""></form></li></ul><div id="toast-zone"></div>';
    const saisie = document.querySelector('input[name="autre"]') as HTMLInputElement;
    if (etat === 'modifié') {
      saisie.value = 'abcd1234';
      saisie.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      saisie.focus();
    }
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'success', message: 'ok', card_html: '',
      rattachements: { r2: '<form data-rattachement-de="r2">par défaut</form>' } }) });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect((document.querySelector('[data-rattachement-de="r2"]') as HTMLElement).textContent).not.toBe('par défaut');
  });
});

describe('rattachement : l’encadré qu’on vient d’enregistrer se met à jour', () => {
  it('modifié, et son bouton a le focus', async () => {
    document.body.innerHTML =
      '<ul><li class="row sig" data-reco-id="r1"><form method="post" action="/rattachement" class="rattachement" ' +
      'data-rattachement-de="r1"><input type="hidden" name="id" value="r1" data-rattachement>' +
      '<input type="radio" name="choix" value="B"><button type="submit">E</button></form></li></ul><div id="toast-zone"></div>';
    const radio = document.querySelector('input[name="choix"]') as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event('input', { bubbles: true }));
    (document.querySelector('button') as HTMLButtonElement).focus();
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'success', message: 'ok', card_html: '',
      rattachements: { r1: '<form data-rattachement-de="r1">à jour</form>' } }) });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect((document.querySelector('[data-rattachement-de="r1"]') as HTMLElement).textContent).toBe('à jour');
  });
});

describe('rattachement : la saisie et ses échecs', () => {
  const page = () => {
    document.body.innerHTML =
      '<ul><li class="row active" data-reco-id="r2"><form method="post" action="/save">' +
      '<input type="hidden" name="id" value="r2"><button type="submit" name="action" value="validate">V</button></form>' +
      '</li><li class="row" data-reco-id="r1"><form method="post" action="/rattachement" class="rattachement" ' +
      'data-rattachement-de="r1"><input type="hidden" name="id" value="r1" data-rattachement>' +
      '<input type="radio" name="choix" value="X" checked><input type="radio" name="choix" value="autre">' +
      '<input type="text" name="autre" value=""><button type="submit">E</button></form></li></ul><div id="toast-zone"></div>';
  };
  it('recocher une fiche vide « Une autre fiche » ; taper dedans la coche', () => {
    page();
    const autre = document.querySelector('input[name="autre"]') as HTMLInputElement;
    autre.value = 'bbbb0002';
    autre.dispatchEvent(new Event('input', { bubbles: true }));
    expect((document.querySelector('input[value="autre"]') as HTMLInputElement).checked).toBe(true);
    const x = document.querySelector('input[value="X"]') as HTMLInputElement;
    x.checked = true;
    x.dispatchEvent(new Event('input', { bubbles: true }));
    expect(autre.value).toBe('');
  });
  it('un envoi qui échoue garde la saisie protégée', async () => {
    page();
    const autre = document.querySelector('input[name="autre"]') as HTMLInputElement;
    autre.value = 'bbbb0002';
    autre.dispatchEvent(new Event('input', { bubbles: true }));
    (window as any).fetch = async () => { throw new Error('réseau'); };
    (document.querySelector('form.rattachement') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'success', message: 'ok', card_html: '',
      rattachements: { r1: '<form data-rattachement-de="r1">par défaut</form>' } }) });
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect((document.querySelector('[data-rattachement-de="r1"]') as HTMLElement).textContent).not.toBe('par défaut');
  });
});

describe('rattachement : sur /ep, un envoi refusé garde la saisie', () => {
  it('la carte n’est pas remplacée par celle du disque', async () => {
    document.body.innerHTML =
      '<ul><li class="row" data-reco-id="r1"><form method="post" action="/save"><input type="hidden" name="id" value="r1">' +
      '</form><form method="post" action="/rattachement" class="rattachement" ' +
      'data-rattachement-de="r1"><input type="hidden" name="id" value="r1" data-rattachement>' +
      '<input type="text" name="autre" value="abcd1234"><button type="submit">E</button></form></li></ul><div id="toast-zone"></div>';
    (window as any).fetch = async () => ({ json: async () => ({ kind: 'error', message: 'la fiche abcd1234 n’existe pas',
      card_html: '<li class="row" data-reco-id="r1"><input name="id" value="r1">disque</li>' }) });
    (document.querySelector('form.rattachement') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    expect((document.querySelector('input[name="autre"]') as HTMLInputElement | null)?.value).toBe('abcd1234');
  });
});
