/**
 * REP-1, REP-3 à REP-6 et REP-8 (plan PR-07v § 4.1 et § 7.1 ; PR07v-D10, D33, D34, D66) : la table
 * fermée des conduites, et ce que dit l'alerte d'un défaut, jouée sur toute la table des codes du site (`CODES_REFUS`, importée dans ce test
 * seulement, F2). Les réponses s'écrivent en dur ; REP-2 et REP-7, qui demandent le site, sont dans
 * `clientSite.test.ts`.
 *
 * PR-10 (24/11/2026, PR10-D15, D18, plan § 5.2 et § 6.1, tranche 3) : REP-1 sur trois colonnes (`envoi`, `lecture`, `depot`),
 * la conduite `deposer` et sa liste contrainte, le 200 d'un dépôt au SHA-256 demandé.
 */
import { describe, expect, it } from 'vitest';
import { MODELE } from '../../src/lib/catalog/schemaEnvoi.ts';
import { conduiteDe, conduiteDuReseau, LIGNES, texteDuDefaut } from '../../src/publieur/reponses.ts';
import type { Demande } from '../../src/publieur/reponses.ts';
import { CODES_REFUS, Refus } from '../../src/server/publication/refus.ts';
import type { CodeRefus } from '../../src/server/publication/refus.ts';

const E = 'e'.repeat(64);
const APRES = { numero: 42, empreinte: E };
const LOT: Demande = { action: 'lot', apres: APRES, modele: MODELE };
const ETAT: Demande = { action: 'etat' };
const S = 'a'.repeat(64);
const DEPOT: Demande = { action: 'vignette', sha256: S };
const refus = (erreur: string, plus: Record<string, unknown> = {}) => ({ erreur, message: 'Une phrase du site.', ...plus });
const UNE = { nom: 'yt-aaaaaaaaaaa-mq.jpg', sha256: S };
/** Le 409 `vignettes-absentes` tel que le site le rendra (PR10-D6) : sans sa liste, il ne se range pas en `deposer`. */
const ABSENTES = { nombre: 1, absentes: [UNE] };

describe('REP-1 : la totalité de la table des conduites', () => {
  const RESULTATS = ['applique', 'deja-applique', 'deposee', 'deja-deposee'];
  for (const famille of ['envoi', 'lecture', 'depot'] as const) {
    it(`REP-1 : ${famille} : chaque code du site, plus applique, deja-applique, deposee et deja-deposee, est dans une ligne et une seule${famille === 'envoi' ? ', sauf modele (D33)' : ''}`, () => {
      const vus = LIGNES.flatMap((l) => l[famille]);
      const attendus = [...CODES_REFUS, ...RESULTATS].filter((c) => famille !== 'envoi' || c !== 'modele');
      expect([...vus].sort()).toEqual([...attendus].sort());
    });
  }

  it('REP-1 (PR10-D18) : les cinq codes des vignettes sont dans la table des refus du site, avec leur statut', () => {
    const statut = (c: string) => ((CODES_REFUS as string[]).includes(c) ? new Refus(c as CodeRefus, {}, { scelle: true, fermer: false }).statut : undefined);
    expect(['depot-refuse', 'image-type', 'vignettes-absentes', 'vignette-ambigue', 'dossier-plein'].map(statut)).toEqual([403, 400, 409, 409, 507]);
  });

  it('REP-1 : 409 modele d’un envoi a une conduite par cas de D33, et chaque autre code se range dans la conduite de sa ligne', () => {
    const cas = [MODELE + 1, MODELE].map((m) => conduiteDe({ ...LOT, modele: MODELE + 1 }, 409, refus('modele', { modele: m })).conduite);
    cas.push(conduiteDe(LOT, 409, refus('modele', { modele: MODELE })).conduite);
    expect(cas).toEqual(['reessayer', 'abandonner', 'defaut']);
    const resultats = (c: string) => !RESULTATS.includes(c);
    const plus = (c: string) => (c === 'vignettes-absentes' ? ABSENTES : {});
    for (const l of LIGNES) {
      for (const code of l.envoi.filter(resultats)) expect([code, conduiteDe(LOT, 400, refus(code, plus(code))).conduite]).toEqual([code, l.conduite]);
      for (const code of l.lecture.filter(resultats)) expect([code, conduiteDe(ETAT, 400, refus(code, plus(code))).conduite]).toEqual([code, l.conduite]);
      for (const code of l.depot.filter(resultats)) expect([code, conduiteDe(DEPOT, 400, refus(code, plus(code))).conduite]).toEqual([code, l.conduite]);
    }
  });

  it('REP-1 (PR10-D18) : les lignes des vignettes, écrites en dur : deposer pour un envoi, défaut pour une lecture, et la colonne depot', () => {
    const de = (d: Demande, code: string, plus = {}) => conduiteDe(d, 409, refus(code, plus));
    expect([
      de(LOT, 'vignettes-absentes', ABSENTES), de(ETAT, 'vignettes-absentes', ABSENTES), de(LOT, 'vignette-ambigue'), de(DEPOT, 'rythme'),
      de(DEPOT, 'depot-refuse'), de(DEPOT, 'dossier-plein'), de(DEPOT, 'image-type'), de(DEPOT, 'base-en-retard', { aDepasser: 44 }), de(LOT, 'depot-refuse'),
    ]).toEqual([
      { conduite: 'deposer', code: 'vignettes-absentes', nombre: 1, absentes: [UNE] },
      { conduite: 'defaut', code: 'vignettes-absentes', cause: 'defaut' },
      { conduite: 'defaut', code: 'vignette-ambigue', cause: 'defaut' },
      { conduite: 'reessayer', code: 'rythme', cause: 'rythme' },
      { conduite: 'defaut', code: 'depot-refuse', cause: 'defaut' },
      { conduite: 'defaut', code: 'dossier-plein', cause: 'defaut' },
      { conduite: 'defaut', code: 'image-type', cause: 'defaut' },
      { conduite: 'defaut', code: 'base-en-retard', cause: 'defaut' },
      { conduite: 'defaut', code: 'depot-refuse', cause: 'defaut' },
    ]);
  });
});

describe('PR10-D18 : 409 vignettes-absentes d’un envoi, la conduite deposer et sa liste', () => {
  it('la liste et le nombre recopiés tels quels, plus de 500 absentes comprises (500 listées)', () => {
    const cinqCents = Array.from({ length: 500 }, (_, k) => ({ nom: `ep-${k.toString(16).padStart(12, '0')}.png`, sha256: k.toString(16).padStart(64, '0') }));
    expect(conduiteDe(LOT, 409, refus('vignettes-absentes', { nombre: 501, absentes: cinqCents }))).toEqual({ conduite: 'deposer', code: 'vignettes-absentes', nombre: 501, absentes: cinqCents });
  });

  it('§ 5.2 : un nom hors format (../x), un SHA-256 de 63 caractères, 501 entrées : défaut, la liste ne sort pas du schéma', () => {
    const cas = [
      [{ nom: '../x', sha256: S }],
      [{ nom: UNE.nom, sha256: S.slice(1) }],
      Array.from({ length: 501 }, () => UNE),
    ];
    expect(cas.map((absentes) => conduiteDe(LOT, 409, refus('vignettes-absentes', { nombre: absentes.length, absentes })))).toEqual(cas.map(() => ({ conduite: 'defaut', code: 'hors-table', cause: 'defaut' })));
  });

  it('sans liste, sans nombre, une liste vide ou un nombre plus petit que la liste : défaut, rien à déposer', () => {
    const cas = [{ nombre: 1 }, { absentes: [UNE] }, { nombre: 0, absentes: [] }, { nombre: 1, absentes: [UNE, { ...UNE, nom: 'yt-bbbbbbbbbbb-hq.jpg' }] }];
    expect(cas.map((plus) => conduiteDe(LOT, 409, refus('vignettes-absentes', plus)))).toEqual(cas.map(() => ({ conduite: 'defaut', code: 'vignettes-absentes', cause: 'defaut' })));
  });
});

describe('PR10-D15 : etat se lit avec ou sans vignettesAbsentes, sa liste contrainte comme celle du refus', () => {
  /** Un `etat` d'un site d'avant PR-10, écrit en dur (annexe § 7) : sans `vignettesAbsentes`. */
  const AVANT = {
    v: 1, source: 'un', modele: MODELE, catalogueFerme: false, publicationsPermises: true, aDepasser: 0, baseEnRetard: false,
    base: { statut: 'lue', numero: 42, empreinteEnregistree: E, empreinteRecalculee: E, modele: MODELE, publieLe: '2026-11-24T12:00:00.000Z', paquetMax: null },
    colonnesEnDesaccord: { nombre: 0, exemples: [] }, instantane: null, copie: { classe: 'absente' }, temoin: { classe: 'absent' },
    service: { etat: 'ok', causes: [] }, limites: { compresse: 1, decompresse: 1, mesure: null, mesureMalFormee: false }, buildId: 'b', buildIdVide: false,
  };

  it('un site d’avant (sans le champ), sans manque (null), ou avec la liste : confirmer, la valeur telle que lue', () => {
    for (const etat of [AVANT, { ...AVANT, vignettesAbsentes: null }, { ...AVANT, vignettesAbsentes: { nombre: 501, absentes: [UNE] } }]) {
      expect(conduiteDe(ETAT, 200, etat)).toEqual({ conduite: 'confirmer', valeur: etat });
    }
  });

  it('PR-LISTES L-10 : listes absent (un site d’avant), null ou un sha256 : confirmer ; autre chose : défaut', () => {
    for (const etat of [AVANT, { ...AVANT, listes: null }, { ...AVANT, listes: S }]) {
      expect(conduiteDe(ETAT, 200, etat)).toEqual({ conduite: 'confirmer', valeur: etat });
    }
    for (const listes of ['', S.slice(1), S.toUpperCase(), 1]) {
      expect(conduiteDe(ETAT, 200, { ...AVANT, listes })).toEqual({ conduite: 'defaut', code: 'hors-schema', cause: 'defaut' });
    }
  });

  it('§ 5.2 : un nom hors format (../x), un SHA-256 de 63 caractères, 501 entrées, un nombre absent : défaut', () => {
    const cas = [
      { nombre: 1, absentes: [{ nom: '../x', sha256: S }] },
      { nombre: 1, absentes: [{ nom: UNE.nom, sha256: S.slice(1) }] },
      { nombre: 501, absentes: Array.from({ length: 501 }, () => UNE) },
      { absentes: [UNE] },
    ];
    expect(cas.map((v) => conduiteDe(ETAT, 200, { ...AVANT, vignettesAbsentes: v }))).toEqual(cas.map(() => ({ conduite: 'defaut', code: 'hors-schema', cause: 'defaut' })));
  });
});

describe('PR10-D18 : le 200 d’un dépôt passe RESULTAT_DEPOT, au SHA-256 demandé', () => {
  it('deposee et deja-deposee au SHA-256 demandé confirment ; un autre SHA-256, ou le 200 d’un envoi : défaut', () => {
    expect(conduiteDe(DEPOT, 200, { resultat: 'deposee', sha256: S })).toEqual({ conduite: 'confirmer', valeur: { resultat: 'deposee', sha256: S } });
    expect(conduiteDe(DEPOT, 200, { resultat: 'deja-deposee', sha256: S })).toEqual({ conduite: 'confirmer', valeur: { resultat: 'deja-deposee', sha256: S } });
    expect(conduiteDe(DEPOT, 200, { resultat: 'deposee', sha256: 'b'.repeat(64) })).toEqual({ conduite: 'defaut', code: 'sha256-autre', cause: 'defaut' });
    expect(conduiteDe(DEPOT, 200, { resultat: 'applique', numero: 42, empreinte: E, copie: 'ecrite', instantane: 'servi' })).toEqual({ conduite: 'defaut', code: 'hors-schema', cause: 'defaut' });
    // PR-LISTES : le dépôt des listes suit les mêmes règles que celui d'une vignette.
    const listes: Demande = { action: 'listes', sha256: S };
    expect(conduiteDe(listes, 200, { resultat: 'deposee', sha256: S }).conduite).toBe('confirmer');
    expect(conduiteDe(listes, 200, { resultat: 'deposee', sha256: 'b'.repeat(64) })).toEqual({ conduite: 'defaut', code: 'sha256-autre', cause: 'defaut' });
    expect(conduiteDe(listes, 503, refus('base')).conduite).toBe('reessayer');
    expect(conduiteDe(listes, 403, refus('depot-refuse'))).toEqual({ conduite: 'defaut', code: 'depot-refuse', cause: 'defaut' });
    // Le code qui sépare un dépôt d'une lecture, laquelle se réessaierait.
    expect(conduiteDe(listes, 503, refus('rien-a-servir'))).toEqual({ conduite: 'defaut', code: 'rien-a-servir', cause: 'defaut' });
  });

  it('un dépôt est idempotent : un échec réseau ou un 503 sans JSON se réessaie, jamais relire puis renvoyer', () => {
    expect([conduiteDuReseau(DEPOT), conduiteDe(DEPOT, 503, undefined)]).toEqual([
      { conduite: 'reessayer', code: 'reseau', cause: 'injoignable' }, { conduite: 'reessayer', code: 'non-json', cause: 'injoignable' },
    ]);
  });

  it('REP-1 : quelques lignes de la table, écrites en dur (§ 4.1)', () => {
    const de = (d: Demande, code: string, plus = {}) => conduiteDe(d, 409, refus(code, plus));
    expect([
      de(LOT, 'depart'), de(LOT, 'base-en-retard', { etat: APRES, aDepasser: 44 }), de(LOT, 'commit-incertain'), de(LOT, 'fenetre'), de(LOT, 'rythme'),
      de(ETAT, 'commit-incertain'), de(ETAT, 'rien-a-servir'), de(ETAT, 'source'), de(LOT, 'cle-inconnue'),
    ]).toEqual([
      { conduite: 'abandonner', code: 'depart' },
      { conduite: 'abandonner', code: 'base-en-retard', aDepasser: 44 },
      { conduite: 'relire-puis-renvoyer', code: 'commit-incertain' },
      { conduite: 'reessayer', code: 'fenetre', cause: 'horloge' },
      { conduite: 'reessayer', code: 'rythme', cause: 'rythme' },
      { conduite: 'defaut', code: 'commit-incertain', cause: 'defaut' },
      { conduite: 'reessayer', code: 'rien-a-servir', cause: 'rien-a-servir' },
      { conduite: 'defaut', code: 'source', cause: 'configuration' },
      { conduite: 'defaut', code: 'cle-inconnue', cause: 'defaut' },
    ]);
  });
});

describe('REP-3 : hors de la table, un défaut', () => {
  it('REP-3 : un statut sans JSON, un code inconnu, un refus hors schéma, un 200 sans numero : défaut, jamais réessayer', () => {
    const cas: [Demande, number, unknown][] = [
      [LOT, 400, undefined], [ETAT, 400, undefined], [LOT, 418, refus('teapot')], [ETAT, 503, refus('panne-inconnue')],
      [LOT, 409, { erreur: 'depart' }], [LOT, 409, refus('depart', { inconnu: 1 })], [LOT, 409, refus('base-en-retard', { aDepasser: '44' })],
      [LOT, 200, { resultat: 'applique', empreinte: E, copie: 'ecrite', instantane: 'servi' }], [LOT, 200, { resultat: 'autre', numero: 42, empreinte: E }],
      [ETAT, 200, { v: 1 }], [{ action: 'journal' }, 200, { v: 1, publications: [], suite: 'non' }],
    ];
    expect(cas.map(([d, s, c]) => conduiteDe(d, s, c).conduite)).toEqual(cas.map(() => 'defaut'));
    expect(conduiteDe(LOT, 418, refus('teapot'))).toEqual({ conduite: 'defaut', code: 'hors-table', cause: 'defaut' });
  });

  it('REP-3 (R-8) : un corps qui n’est pas du JSON se dit non-json, distinct d’un code inconnu ; un 500 ou un 200 sans JSON aussi', () => {
    expect([conduiteDe(ETAT, 400, undefined), conduiteDe(LOT, 500, undefined), conduiteDe(ETAT, 200, undefined)]).toEqual([
      { conduite: 'defaut', code: 'non-json', cause: 'defaut' }, { conduite: 'defaut', code: 'non-json', cause: 'defaut' }, { conduite: 'defaut', code: 'non-json', cause: 'defaut' },
    ]);
  });

  it('REP-3 (E-1, D66) : un 502, 503 ou 504 sans JSON, la panne passagère de l’hébergeur : un envoi à relire puis renvoyer, une lecture à réessayer', () => {
    for (const statut of [502, 503, 504]) {
      expect([statut, conduiteDe(LOT, statut, undefined), conduiteDe(ETAT, statut, undefined)]).toEqual([
        statut, { conduite: 'relire-puis-renvoyer', code: 'non-json' }, { conduite: 'reessayer', code: 'non-json', cause: 'injoignable' },
      ]);
    }
    // Un JSON hors de la table, en 503 : ce n'est plus une page de l'hébergeur, c'est un défaut.
    expect(conduiteDe(LOT, 503, { panne: 1 })).toEqual({ conduite: 'defaut', code: 'hors-table', cause: 'defaut' });
  });

  it('REP-3 (R-2) : une redirection, même avec un corps JSON : défaut de configuration, jamais suivie', () => {
    for (const statut of [301, 302, 303, 307, 308]) {
      expect([statut, conduiteDe(LOT, statut, refus('rythme')), conduiteDe(ETAT, statut, undefined)]).toEqual([
        statut, { conduite: 'defaut', code: 'redirection', cause: 'configuration' }, { conduite: 'defaut', code: 'redirection', cause: 'configuration' },
      ]);
    }
  });
});

describe('REP-8 (R-3) : un défaut garde la limite et le détail du refus, et son alerte dit le remède', () => {
  it('REP-8 : 413 trop-gros avec sa limite, sans elle (PR07-D81) ; 400 schema et son détail', () => {
    expect([
      conduiteDe(LOT, 413, refus('trop-gros', { limite: 8_388_608 })), conduiteDe(LOT, 413, refus('trop-gros')), conduiteDe(LOT, 400, refus('schema', { detail: ['(corps)', 'apres.numero'] })),
    ]).toEqual([
      { conduite: 'defaut', code: 'trop-gros', cause: 'defaut', limite: 8_388_608 },
      { conduite: 'defaut', code: 'trop-gros', cause: 'defaut' },
      { conduite: 'defaut', code: 'schema', cause: 'defaut', detail: ['(corps)', 'apres.numero'] },
    ]);
  });

  it('REP-8 : le texte de l’alerte, par cas : la limite, la base de l’hébergeur, la clé retirée, la redirection, le non-JSON, sinon la phrase commune', () => {
    const textes = [
      { code: 'trop-gros', limite: 8_388_608 }, { code: 'trop-gros', limite: 100_000 }, { code: 'trop-gros' }, { code: 'cle-inconnue' }, { code: 'redirection' }, { code: 'non-json' }, { code: 'sceau' },
      { code: 'depot-refuse' }, { code: 'dossier-plein' }, { code: 'image-type' },
    ].map((i) => texteDuDefaut({ conduite: 'defaut', cause: 'defaut', ...i }));
    expect(textes).toEqual([
      // T2-1 : la limite est en octets pour le corps, en lignes pour LIGNES_MAX : le texte ne dit pas d'unité.
      'défaut, l’envoi dépasse une limite du site (8388608) : refaire la mesure',
      'défaut, l’envoi dépasse une limite du site (100000) : refaire la mesure',
      'défaut, un paquet dépasse le max_allowed_packet de la base du site : le régler chez l’hébergeur (PR07-D81)',
      'défaut, la clé de cet appareil n’est plus dans RECO_PUBLICATION_CLES du site : retirée du Manager ?',
      'défaut, le site redirige : RECO_PUBLICATION_URL à corriger',
      'défaut, la réponse n’est pas du JSON : à corriger dans le code ou la configuration',
      'défaut, à corriger dans le code ou la configuration',
      // R1.10 : chacun des trois codes des vignettes dit son remède.
      'défaut, la clé de venus manque à la liste des clés de remise du site (RECO_PUBLICATION_REMISE) : l’y ajouter dans le Manager',
      'défaut, le dossier des vignettes du site a atteint son quota : en vider les fichiers que plus aucune publication ne désigne, ou relever QUOTA dans le code du site',
      'défaut, le fichier n’est pas un JPEG, un PNG ni un WebP : le remplacer dans le dossier des vignettes',
    ]);
  });
});

describe('REP-4 : confirmer seulement si la réponse dit l’arrivée (F8)', () => {
  it('REP-4 : un 200 applique ou deja-applique à l’arrivée confirme ; un autre numéro ou une autre empreinte : défaut', () => {
    const applique = { resultat: 'applique', numero: 42, empreinte: E, copie: 'ecrite', instantane: 'servi' };
    const deja = { resultat: 'deja-applique', numero: 42, empreinte: E, copie: 'inchangee' };
    expect(conduiteDe(LOT, 200, applique)).toEqual({ conduite: 'confirmer', valeur: applique });
    expect(conduiteDe(LOT, 200, deja)).toEqual({ conduite: 'confirmer', valeur: deja });
    // R-4 : une copie en échec, un instantané refusé : confirmé, et la valeur les garde pour la confirmation (07v-2, § 4.2.3).
    const abime = { ...applique, copie: 'echec', instantane: 'refuse' };
    expect(conduiteDe(LOT, 200, abime)).toEqual({ conduite: 'confirmer', valeur: abime });
    expect(conduiteDe(LOT, 200, { ...applique, numero: 43 })).toEqual({ conduite: 'defaut', code: 'arrivee', cause: 'defaut' });
    expect(conduiteDe(LOT, 200, { ...deja, empreinte: 'f'.repeat(64) })).toEqual({ conduite: 'defaut', code: 'arrivee', cause: 'defaut' });
  });
});

describe('REP-5 : 409 modele selon la réponse (D33)', () => {
  it('REP-5 : MODELE ≠ le corps : abandonner ; la réponse ≠ MODELE : réessayer ; MODELE = le corps : défaut', () => {
    expect(conduiteDe({ ...LOT, modele: MODELE - 1 }, 409, refus('modele', { modele: MODELE }))).toEqual({ conduite: 'abandonner', code: 'modele' });
    expect(conduiteDe(LOT, 409, refus('modele', { modele: MODELE + 1 }))).toEqual({ conduite: 'reessayer', code: 'modele', cause: 'modele' });
    expect(conduiteDe(LOT, 409, refus('modele', { modele: MODELE }))).toEqual({ conduite: 'defaut', code: 'modele', cause: 'defaut' });
    expect(conduiteDe(LOT, 409, refus('modele')).conduite).toBe('defaut');
  });
});

describe('REP-6 : un échec réseau (D34)', () => {
  it('REP-6 : d’un envoi, relire puis renvoyer ; d’une lecture, réessayer, cause injoignable', () => {
    expect(conduiteDuReseau(LOT)).toEqual({ conduite: 'relire-puis-renvoyer', code: 'reseau' });
    expect(conduiteDuReseau({ action: 'complet', apres: APRES, modele: MODELE })).toEqual({ conduite: 'relire-puis-renvoyer', code: 'reseau' });
    expect(conduiteDuReseau(ETAT)).toEqual({ conduite: 'reessayer', code: 'reseau', cause: 'injoignable' });
  });
});
