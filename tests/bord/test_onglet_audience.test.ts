/**
 * Tests de l'onglet Audience de `/bord` (décision du 2026-12-01 : AUD-1 A, AUD-2 A,
 * AUD-3 B ; ADR 0056).
 *
 * Deux étages. Sur des fichiers de mesures jetables, la page entière : confirmés
 * par défaut, les deux liens `?qui=`, une valeur inconnue qui retombe sur le
 * défaut, et des chiffres égaux à ceux d'`agregerVisite`. Sur le composant seul,
 * avec un agrégat écrit à la main : « pas encore mesuré » (jamais 0), « mobile
 * (avant) », l'avertissement sur les tablettes, F22 (« inconnu ») et F23
 * (« + N autres »).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import OngletAudience from '../../src/components/bord/OngletAudience.astro';
import Page from '../../src/routes/bord/[...onglet].astro';
import { agregerVisite, type AgregatVisite } from '../../src/lib/audience/agregat-visite';
import { TRANCHES } from '../../src/lib/audience/signal.mjs';
import { jourCourt, nomDuPays, quiDemande } from '../../src/lib/bord/lecture';
import { agregat } from './_agregat_visite_aide';
import { SOURCE, clic, ecrire, effacerLaRacine, installerLaRacine, racine, visite } from '../audience/_agregat_aide';

const CLE = 'cle-de-test-de-vingt-huit-signes';
const MAINTENANT = new Date('2026-12-02T12:00:00Z');
const JOUR = '2026-12-02';
let cleInitiale: string | undefined;

beforeEach(() => {
  installerLaRacine();
  cleInitiale = process.env.RECO_AUDIENCE_KEY;
  process.env.RECO_AUDIENCE_KEY = CLE;
  vi.useFakeTimers({ toFake: ['Date'], now: MAINTENANT });
});
afterEach(() => {
  vi.useRealTimers();
  effacerLaRacine();
  if (cleInitiale === undefined) delete process.env.RECO_AUDIENCE_KEY;
  else process.env.RECO_AUDIENCE_KEY = cleInitiale;
});

const texte = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Un jour de mesures : A confirmé (signal), B incertain (pas de signal), R robot. */
function monterLesMesures(avecFins = true) {
  const a = { visiteur: 'aaaaaaaaaaaa', hebergeur: false, appareil: 'telephone', systeme: 'ios', pays: 'FR', provenance: 'google.com' };
  ecrire('audience', JOUR, [
    visite({ ...a, ts: '2026-12-02T10:00:00.000Z', chemin: '/un-bon-moment/films' }),
    visite({ ...a, ts: '2026-12-02T10:30:00.000Z', chemin: '/un-bon-moment/series' }),
    visite({ visiteur: 'bbbbbbbbbbbb', hebergeur: false, chemin: '/un-bon-moment/incertain-seul', systeme: 'windows', pays: 'BE' }),
    visite({ visiteur: 'rrrrrrrrrrrr', robot: true, chemin: '/un-bon-moment/robot-seul' }),
    { ts: '2026-12-02T10:00:00.000Z', nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur: 'aaaaaaaaaaaa' },
    ...(avecFins
      ? [
          { ts: '2026-12-02T10:01:00.000Z', nature: 'fin', chemin: '/un-bon-moment/films', tranche: '10s-1min', interagi: true, visiteur: 'aaaaaaaaaaaa' },
          { ts: '2026-12-02T10:31:00.000Z', nature: 'fin', chemin: '/un-bon-moment/series', tranche: 'plus-5min', interagi: false, visiteur: 'aaaaaaaaaaaa' },
        ]
      : []),
  ]);
  ecrire('clicks', JOUR, [clic({ ts: '2026-12-02T10:05:00.000Z' })]);
}

async function rendrePage(query = '') {
  const avant = process.cwd();
  try {
    process.chdir(racine);
    const container = await AstroContainer.create();
    const reponse = await container.renderToResponse(Page, {
      request: new Request(`https://exemple.test/bord/audience?cle=${CLE}${query}`),
      params: { onglet: 'audience' },
    });
    return await reponse.text();
  } finally {
    process.chdir(avant);
  }
}

const chiffre = (html: string, mot: string) => Number(new RegExp(`<b>(\\d+)</b>\\s*<span>\\s*${mot}`).exec(html)?.[1]);

describe('l’onglet Audience, page entière', () => {
  it('compte les humains confirmés par défaut, avec les chiffres d’agregerVisite', async () => {
    monterLesMesures();
    const html = await rendrePage();
    const ref = agregerVisite({ racine, sourceId: SOURCE, nbJours: 7, aujourdhui: MAINTENANT, hoteDuSite: 'exemple.test', classe: 'confirmes' });

    expect(ref.visiteurs).toBe(1);
    expect(chiffre(html, 'visiteurs')).toBe(ref.visiteurs);
    expect(chiffre(html, 'pages vues')).toBe(ref.pagesVues);
    expect(texte(html)).toContain('a interagi 50 % (1 sur 2)');
    expect(texte(html)).toContain('/un-bon-moment/films');
    expect(texte(html)).not.toContain('incertain-seul');
    expect(texte(html)).not.toContain('robot-seul');
    expect(html).toMatch(/aria-current="true"[^>]*>\s*Humains confirmés/);
  });

  it.each([
    ['incertains', 'tout', 'incertain-seul', 'robot-seul', 'Incertains compris'],
    ['tout', 'avec-robots', 'incertain-seul', null, 'Tout, robots compris'],
  ] as const)('?qui=%s compte les mêmes chiffres qu’agregerVisite en classe %s', async (qui, classe, present, absent, libelle) => {
    monterLesMesures();
    const html = await rendrePage(`&qui=${qui}`);
    const ref = agregerVisite({ racine, sourceId: SOURCE, nbJours: 7, aujourdhui: MAINTENANT, hoteDuSite: 'exemple.test', classe });

    expect(chiffre(html, 'visiteurs')).toBe(ref.visiteurs);
    expect(chiffre(html, 'pages vues')).toBe(ref.pagesVues);
    expect(texte(html)).toContain(present);
    if (absent) expect(texte(html)).not.toContain(absent);
    else expect(texte(html)).toContain('robot-seul');
    expect(html).toMatch(new RegExp(`aria-current="true"[^>]*>\\s*${libelle}`));
  });

  it.each(['n-importe-quoi', '', '__proto__', 'constructor', 'TOUT'])('retombe sur les confirmés pour ?qui=%s', async (qui) => {
    monterLesMesures();
    const html = await rendrePage(`&qui=${qui}`);

    expect(chiffre(html, 'visiteurs')).toBe(1);
    expect(html).toMatch(/aria-current="true"[^>]*>\s*Humains confirmés/);
  });

  it('garde la clé dans les deux liens, sans aucun texte de visiteur dans un href', async () => {
    monterLesMesures();
    ecrire('audience', '2026-12-01', [visite({ visiteur: 'cccccccccccc', hebergeur: false, provenance: 'evil"><script>alert(1)</script>.test' })]);
    const html = await rendrePage('&qui=tout');
    const liens = [...html.matchAll(/<nav class="filtre"[\s\S]*?<\/nav>/g)][0][0];

    expect(liens).toContain(`href="/bord/audience?cle=${CLE}"`);
    expect(liens).toMatch(new RegExp(`href="/bord/audience\\?cle=${CLE}&(#38|amp);qui=incertains"`));
    expect(html).not.toContain('<script');
    expect(html).toContain('evil&quot;&gt;&lt;script&gt;');
    expect([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((h) => h.includes('evil'))).toEqual([]);
  });

  it('dit « pas encore mesuré » avant les mesures nouvelles, jamais 0', async () => {
    ecrire('audience', JOUR, [
      visite({ ts: '2026-12-02T10:00:00.000Z', visiteur: 'aaaaaaaaaaaa', hebergeur: false, appareil: 'mobile' }),
      { ts: '2026-12-02T10:00:00.000Z', nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur: 'aaaaaaaaaaaa' },
    ]);
    const t = texte(await rendrePage());

    expect(t).toMatch(/Durée de visite pas encore mesuré/);
    expect(t).not.toContain('Système');
    expect(t).toContain('mobile (avant)');
    expect(t).not.toMatch(/a interagi/);
    for (const mot of ['moins de 10 s', 'plus de 5 min']) expect(t).not.toContain(mot);
  });

  it('dit « pas encore mesuré » pour les confirmés tant qu’aucun signal n’est reçu', async () => {
    ecrire('audience', JOUR, [visite({ ts: '2026-12-02T10:00:00.000Z', hebergeur: undefined })]);
    const t = texte(await rendrePage());

    expect(t).toContain('personne n’est confirmable');
    expect(chiffre(await rendrePage(), 'visiteurs')).toBeNaN();
  });

  it('sous les confirmés d’avant les signaux, la colonne de droite dit comme la gauche : pas encore mesuré, jamais « aucune page »', async () => {
    ecrire('audience', JOUR, [visite({ ts: '2026-12-02T10:00:00.000Z', hebergeur: undefined })]);
    ecrire('clicks', JOUR, [clic({ ts: '2026-12-02T10:05:00.000Z' })]);
    const t = texte(await rendrePage());

    expect(t).toMatch(/Pages les plus vues pas encore mesuré/);
    expect(t).toMatch(/Pages introuvables \(404\) pas encore mesuré/);
    expect(t).not.toContain('aucune page vue');
    expect(t).not.toContain('aucune page introuvable');
    expect(t).toMatch(/Clics vers les plateformes\s+\S+/); // les clics sont mesurés à part : ils restent
    expect(t).not.toMatch(/Clics vers les plateformes pas encore mesuré/);
    // avec « incertains compris », la page est vue et la colonne la dit
    expect(texte(await rendrePage('&qui=incertains'))).not.toMatch(/Pages les plus vues pas encore mesuré/);
  });
});

/** `oui` revenants et `non` nouveaux venus, tous confirmés par un signal, le même jour. */
function monterLesRevenants(oui: number, non: number) {
  const lignes: object[] = [];
  for (let i = 0; i < oui + non; i++) {
    const visiteur = `v${String(i).padStart(11, '0')}`;
    lignes.push(visite({ visiteur, hebergeur: false, ts: '2026-12-02T10:00:00.000Z' }));
    lignes.push({ ts: '2026-12-02T10:00:00.000Z', nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur, revenant: i < oui });
  }
  ecrire('audience', JOUR, lignes);
}

describe('les revenants et les visiteurs par jour, page entière', () => {
  it('montre la part de revenants que calcule agregerVisite', async () => {
    monterLesRevenants(12, 13);
    const html = await rendrePage();
    const ref = agregerVisite({ racine, sourceId: SOURCE, nbJours: 7, aujourdhui: MAINTENANT, hoteDuSite: 'exemple.test', classe: 'confirmes' });

    expect(ref.revenants).toEqual({ oui: 12, total: 25, pct: 48 });
    expect(texte(html)).toContain('48 % revenants');
    expect(html).toContain('title="12 des 25 visiteurs confirmés étaient déjà venus."');
  });

  it('dit « pas assez de visites » sous le seuil, jamais 0 %', async () => {
    monterLesRevenants(3, 22);
    const t = texte(await rendrePage());

    expect(t).toContain('revenants : pas assez de visites');
    expect(t).not.toMatch(/\b\d+(,\d)? % revenants/);
  });

  it('garde les revenants parmi les confirmés sous les autres filtres', async () => {
    monterLesRevenants(12, 13);
    for (const qui of ['incertains', 'tout']) expect(texte(await rendrePage(`&qui=${qui}`))).toContain('48 % revenants');
  });

  it('écrit chaque jour avec ses visiteurs, et suit le filtre', async () => {
    monterLesMesures();
    const html = await rendrePage('&qui=tout');
    const ref = agregerVisite({ racine, sourceId: SOURCE, nbJours: 7, aujourdhui: MAINTENANT, hoteDuSite: 'exemple.test', classe: 'avec-robots' });

    // les sept jours de la fenêtre : les six sans fichier sont inconnus, le dernier porte les trois visiteurs
    expect(ref.jours).toHaveLength(7);
    expect(ref.jours.slice(0, 6).every((j) => j.visiteurs === null)).toBe(true);
    expect(ref.jours[6]).toEqual({ jour: JOUR, visiteurs: 3 });
    expect(texte(html)).toContain(`Visiteurs par jour ${jourCourt('2026-11-26')} inconnu`);
    expect(texte(html)).toContain(`${jourCourt('2026-12-01')} inconnu ${jourCourt(JOUR)} 3`);
    expect(texte(await rendrePage())).toContain(`${jourCourt('2026-12-01')} inconnu ${jourCourt(JOUR)} 1`);
  });

  it('dit « inconnu » pour un jour sans fichier et pour un jour d’avant la bascule, jamais 0', async () => {
    const signal = (jour: string) => ({ ts: `${jour}T10:00:00.000Z`, nature: 'signal', chemin: '/un-bon-moment/films', hebergeur: false, visiteur: 'aaaaaaaaaaaa' });
    for (const jour of ['2026-11-29', '2026-12-01', JOUR]) {
      ecrire('audience', jour, [visite({ ts: `${jour}T10:00:00.000Z`, visiteur: 'aaaaaaaaaaaa', hebergeur: false }), ...(jour === '2026-11-29' ? [] : [signal(jour)])]);
    }
    const t = texte(await rendrePage());

    expect(t).toContain(`${jourCourt('2026-11-29')} inconnu ${jourCourt('2026-11-30')} inconnu ${jourCourt('2026-12-01')} inconnu ${jourCourt(JOUR)} 1`);
    expect(texte(await rendrePage('&qui=incertains'))).toContain(`${jourCourt('2026-11-29')} 1 ${jourCourt('2026-11-30')} inconnu ${jourCourt('2026-12-01')} 1`);
  });
});

describe('les valeurs de ?qui= et les noms de pays', () => {
  it('ne reconnaît que trois valeurs, les autres sont les confirmés', () => {
    expect(['confirmes', 'incertains', 'tout'].map(quiDemande)).toEqual(['confirmes', 'incertains', 'tout']);
    expect([null, '', 'x', 'toString', '__proto__'].map(quiDemande)).toEqual(Array(5).fill('confirmes'));
  });

  it('nomme le pays en français, et garde un code que Intl refuse', () => {
    expect(nomDuPays('FR')).toBe('France');
    expect(nomDuPays('BE')).toBe('Belgique');
    expect(nomDuPays('pas un code')).toBe('pas un code');
  });
});


async function rendreHtml(audience: unknown, qui = 'confirmes') {
  const container = await AstroContainer.create();
  return container.renderToString(OngletAudience, { props: { audience, qui, cle: CLE } });
}
const rendreComposant = async (audience: unknown, qui = 'confirmes') => texte(await rendreHtml(audience, qui));
const lu = (over: Partial<AgregatVisite> = {}) => ({ etat: 'lu', agregat: agregat(over) });
const cmp = (n: number) => Array.from({ length: n }, (_, i) => ({ cle: `x${i}`, n: n - i }));

describe('le composant, états limites', () => {
  it('dit « inconnu » quand les mesures ne se lisent pas, jamais 0', async () => {
    const t = await rendreComposant({ etat: 'inconnu' });

    expect(t).toContain('inconnu');
    expect(t).not.toMatch(/visiteurs/);
  });

  it('montre « mobile (avant) », et rappelle qu’un iPad se présente comme un Mac', async () => {
    const t = await rendreComposant(lu({
      appareils: [{ cle: 'telephone', n: 5 }, { cle: 'mobile (avant)', n: 3 }, { cle: 'tablette', n: 1 }],
      systemes: [{ cle: 'ios', n: 5 }, { cle: 'inconnu', n: 4 }],
    }));

    expect(t).toContain('mobile (avant)');
    expect(t).toContain('Téléphone');
    expect(t).not.toContain('iPhone'); // le système n'a pas de rangée ici
  });

  it('range l’avertissement sur l’iPad et « mobile (avant) » dans l’infobulle de l’appareil', async () => {
    const html = await rendreHtml(lu({ appareils: [{ cle: 'telephone', n: 5 }, { cle: 'mobile (avant)', n: 3 }] }));

    expect(/<dt title="([^"]*)">Appareil/.exec(html)?.[1]).toMatch(/iPad se présente comme un Mac.*mobile \(avant\)/);
    expect(texte(html)).not.toContain('iPad');
  });

  it('répartit les quatre durées, dans l’ordre, avec la part qui a interagi', async () => {
    const t = await rendreComposant(lu({
      durees: {
        etat: 'mesure', mesure: true, rattachees: 8, interagi: { oui: 5, total: 8, pct: 63 },
        tranches: TRANCHES.map((cle, i) => ({ cle, n: [1, 4, 2, 1][i] })),
      },
    }));

    expect(t).toMatch(/moins de 10 s 1.*10 s à 1 min 4.*1 à 5 min 2.*plus de 5 min 1/);
    expect(t).toContain('a interagi 63 % (5 sur 8)');
  });

  it('dit « inconnu » quand des fins sont arrivées sans qu’aucune se rattache', async () => {
    const t = await rendreComposant(lu({ durees: { etat: 'non-rattachable', mesure: false, rattachees: 0, tranches: [], interagi: null } }));

    expect(t).toMatch(/Durée de visite inconnu/);
  });

  it('dit « inconnu » pour le pays quand aucune visite n’en porte, et nomme les autres', async () => {
    expect(await rendreComposant(lu({ paysIndisponible: true }))).toMatch(/Pays inconnu/);
    const t = await rendreComposant(lu({ paysConnus: [{ cle: 'FR', n: 7 }, { cle: 'BE', n: 2 }], paysDistincts: 2 }));
    expect(t).toMatch(/France 7.*Belgique 2/);
  });

  it('coupe les listes dans leur ordre et dit combien il en reste (F23)', async () => {
    const t = await rendreComposant(lu({
      topPages: cmp(12), pagesDistinctes: 40,
      provenances: cmp(12), provenancesDistinctes: 30,
      paysConnus: [{ cle: 'FR', n: 9 }, { cle: 'BE', n: 8 }, { cle: 'CH', n: 7 }, { cle: 'CA', n: 6 }, { cle: 'LU', n: 5 }, { cle: 'MA', n: 4 }], paysDistincts: 9,
    }));

    expect(t).toContain('x0');
    expect(t).not.toContain('x7');
    expect(t).toContain('+ 35 autres pages');
    // la légende nomme les quatre plus grands ; le reste (30 - 4 provenances, 9 - 4 pays) est dans la part « autres »
    expect(t).toContain('+ 26 autres provenances');
    expect(t).toContain('+ 5 autres pays');
  });

  it('dessine une barre par jour, relative au plus grand, lisible sans la barre', async () => {
    const html = await rendreHtml(lu({ jours: [{ jour: '2026-12-01', visiteurs: 8 }, { jour: '2026-12-02', visiteurs: 2 }, { jour: '2026-12-03', visiteurs: null }] }));
    const bloc = /Visiteurs par jour[\s\S]*?<p class="petit">/.exec(html)?.[0] ?? '';

    expect(bloc).toContain('height:100%');
    expect(bloc).toContain('height:25%');
    expect(bloc.match(/<i /g)).toHaveLength(3);
    expect(bloc.match(/<i class="vide">/g)).toHaveLength(1); // le jour inconnu a sa case, pas de hauteur
    expect(bloc).toContain('class="jours" aria-hidden="true"');
    expect(texte(bloc)).toContain(`${jourCourt('2026-12-01')} 8 ${jourCourt('2026-12-02')} 2 ${jourCourt('2026-12-03')} inconnu`);
  });

  it('écrit la part de revenants, ou « pas assez de visites » quand l’agrégat la rend null', async () => {
    expect(await rendreComposant(lu({ revenants: { oui: 10, total: 40, pct: 25 } }))).toContain('25 % revenants');
    const t = await rendreComposant(lu({ revenants: null }));
    expect(t).toContain('revenants : pas assez de visites');
    expect(t).not.toContain(' 0 %');
  });

  it('dit que les clics ne se filtrent pas', async () => {
    const html = await rendreHtml(lu({ plateformes: [{ cle: 'spotify', n: 3 }] }), 'confirmes');
    const t = texte(html);

    expect(html).toContain('Tous les clics de la période, quel que soit le filtre');
    expect(t).toMatch(/Clics vers les plateformes Spotify 3/);
    expect(t).toMatch(/3 clics vers une plateforme/);
  });
});
