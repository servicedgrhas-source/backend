import type { UtilisateurConnecte } from '../auth/auth';
import type { AgentRecense } from '../entities';
import { configDefaut, mettreAJour } from './configuration';
import { lignesSuivies } from './pieces-lignes';
import { RecensementService } from './recensement.service';
import {
  garderReponseNon,
  rectificatifLisible,
  sansReponseNon,
} from './rectificatifs';
import { evaluer, lireValeur, valeurLisible } from './valeurs';

/**
 * 29/12/2026 : « Y a-t-il un rectificatif ? », « nationale ou locale » et les nominations successives de
 * la fiche. Aucune personne réelle.
 */
const c = configDefaut();
const champ = (code: string) => c.champs.find((x) => x.code === code)!;
const piece = (code: string) => c.pieces.find((x) => x.code === code)!;
const RECTIF = 'Rectificatif n° 45/MEPPSA-CAB du 12/03/2024';
/** Les pièces du 29/12/2026. */
const NEUVES = /RECTIFICATIF|NOMINATION|^PRISE_SERVICE_ANCIENNE$/;

describe('Les rectificatifs et les nominations dans la fiche', () => {
  it('le scan s’appelle « Note ou contrat de recrutement »', () => {
    expect(piece('TEXTE_RECRUTEMENT').libelle).toBe(
      'Note ou contrat de recrutement',
    );
  });

  it('la case du rectificatif est la dernière de chaque tableau (les cases arrivent dans l’ordre)', () => {
    for (const t of ['PROMOTIONS', 'AFFECTATIONS_SUCCESSIVES', 'NOMINATIONS'])
      expect([t, champ(t).colonnes.at(-1)?.code]).toEqual([t, 'RECTIFICATIF']);
    // Un téléphone pas encore à jour envoie cinq cases : elles restent à leur place
    expect(
      lireValeur(
        champ('PROMOTIONS'),
        '12/05/2018 | Arrêté n° 12 du 12/05/2018 | Promotion | Instituteur | 3',
      ).valeur,
    ).toEqual([
      {
        DATE: '2018-05-12',
        TEXTE: 'Arrêté n° 12 du 12/05/2018',
        NATURE: 'PROMOTION',
        GRADE: 'Instituteur',
        ECHELON: '3',
      },
    ]);
    // … trois cases pour une affectation, quatre pour une fiche qui dit déjà « nationale »
    const lue = (t: string) =>
      lireValeur(champ('AFFECTATIONS_SUCCESSIVES'), t).valeur;
    const ligne = {
      NOTE: 'Note n° 270 du 08/04/2019',
      DATE: '2019-05-02',
      LIEU: 'EPP Exemple',
    };
    const trois = 'Note n° 270 du 08/04/2019 | 02/05/2019 | EPP Exemple';
    expect(lue(trois)).toEqual([ligne]);
    expect(lue(`${trois} | Nationale`)).toEqual([
      { ...ligne, NIVEAU: 'NATIONALE' },
    ]);
    expect(lue(`${trois} |  | Non`)).toEqual([
      { ...ligne, RECTIFICATIF: 'Non' },
    ]);
  });

  it('lit une nomination, telle que le téléphone ou le bureau l’envoie', () => {
    const attendu = [
      {
        NOTE: 'Note de service n° 31/EXEMPLE du 04/11/2024',
        DATE: '2024-11-11',
        LIEU: 'Bureau exemple',
        NIVEAU: 'LOCALE',
        FONCTION: 'Chef de bureau',
        EN_COURS: 'OUI',
        RECTIFICATIF: 'Non',
      },
    ];
    const texte =
      'Note de service n° 31/EXEMPLE du 04/11/2024 | 11/11/2024 | Bureau exemple | Locale | Chef de bureau | Oui |  | Non';
    expect(lireValeur(champ('NOMINATIONS'), texte).valeur).toEqual(attendu);
    expect(lireValeur(champ('NOMINATIONS'), attendu).valeur).toEqual(attendu);
  });

  it('n’invente pas une prise de service : la date de la note ne la dit pas', () => {
    const lue = (code: string, brut: unknown) =>
      lireValeur(champ(code), brut).valeur;
    const note = 'Note n° 5 du 15/10/2024';
    expect(lue('NOMINATIONS', [{ NOTE: note, FONCTION: 'Proviseur' }])).toEqual(
      [{ NOTE: note, FONCTION: 'Proviseur' }],
    );
    expect(lue('AFFECTATIONS_SUCCESSIVES', `${note} |  | CEG Exemple`)).toEqual(
      [{ NOTE: note, LIEU: 'CEG Exemple' }],
    );
    expect(lue('AFFECTATIONS_SUCCESSIVES', note)).toEqual([{ NOTE: note }]);
    // Un arrêté de promotion, lui, donne la date
    expect(lue('PROMOTIONS', 'Arrêté n° 12 du 12/05/2018')).toEqual([
      { DATE: '2018-05-12', TEXTE: 'Arrêté n° 12 du 12/05/2018' },
    ]);
  });

  it('les exemples de la fiche se lisent, case par case', () => {
    for (const code of ['AFFECTATIONS_SUCCESSIVES', 'NOMINATIONS']) {
      const ch = champ(code);
      expect(ch.section).toBe('POSTE');
      // (une configuration enregistrée coupe l'exemple à 200 caractères)
      expect((ch.exemple ?? '').length).toBeLessThanOrEqual(200);
      const l = lireValeur(ch, ch.exemple).valeur as Record<string, unknown>[];
      expect(l.map((x) => x.NIVEAU)).toEqual(['NATIONALE', 'LOCALE']);
      expect(valeurLisible(ch, l)).toBe(ch.exemple);
    }
  });

  it('au contrôle, une ligne se lit en toutes lettres ; l’échange avec Excel ne change pas', () => {
    const note = 'Note de service n° 1038/MEPPSA-CAB du 15/10/2026';
    const dite = (code: string, l: Record<string, unknown>) =>
      valeurLisible(champ(code), [{ NOTE: note, ...l }], undefined, true);
    const nomination = {
      DATE: '2026-10-20',
      NIVEAU: 'NATIONALE',
      FONCTION: 'Directeur de collège',
    };
    expect(dite('NOMINATIONS', { ...nomination, EN_COURS: 'OUI' })).toBe(
      `${note} | prise de service le 20/10/2026 |  | Nationale | Directeur de collège | encore son poste`,
    );
    expect(
      dite('NOMINATIONS', {
        ...nomination,
        EN_COURS: 'NON',
        FIN: '2027-09-30',
      }),
    ).toMatch(/ \| a quitté ce poste \| jusqu’au 30\/09\/2027$/);
    expect(dite('AFFECTATIONS_SUCCESSIVES', { DATE: '2026-10-20' })).toBe(
      `${note} | prise de service le 20/10/2026`,
    );
    expect(
      valeurLisible(champ('NOMINATIONS'), [{ ...nomination, EN_COURS: 'OUI' }]),
    ).toBe(' | 20/10/2026 |  | Nationale | Directeur de collège | Oui');
  });

  it('rien d’obligatoire en plus, et le scan ne va qu’avec un vrai rectificatif', () => {
    const codes = [
      'RECTIFICATIF_RECRUTEMENT',
      'RECTIFICATIF_AFFECTATION',
      'NOMINATIONS',
    ];
    for (const k of codes) expect(champ(k).obligatoirePour).toEqual([]);
    const pieces = c.pieces.filter((x) => NEUVES.test(x.code));
    expect(pieces).toHaveLength(8);
    for (const p of pieces)
      expect([p.code, p.exigeePour]).toEqual([p.code, []]);
    const manque = (v?: string) =>
      evaluer(
        {
          ...c,
          pieces: c.pieces.map((p) =>
            p.code === 'RECTIFICATIF_AFFECTATION'
              ? { ...p, exigeePour: ['FONCTIONNAIRE'] }
              : p,
          ),
        },
        'FONCTIONNAIRE',
        { RECTIFICATIF_AFFECTATION: v },
        {},
      ).pieces.some((p) => p.code === 'RECTIFICATIF_AFFECTATION');
    expect([manque(), manque('Non'), manque('Oui'), manque(RECTIF)]).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it('« Non » ne se lit pas au bout d’une ligne', () => {
    const l = (r?: string) =>
      valeurLisible(champ('AFFECTATIONS_SUCCESSIVES'), [
        {
          NOTE: 'Note n° 5 du 15/10/2024',
          LIEU: 'CEG Exemple',
          RECTIFICATIF: r,
        },
      ]);
    expect(l()).toBe('Note n° 5 du 15/10/2024 |  | CEG Exemple');
    expect(l('Non')).toBe('Note n° 5 du 15/10/2024 |  | CEG Exemple');
    expect(l(RECTIF)).toBe(
      `Note n° 5 du 15/10/2024 |  | CEG Exemple |  | ${RECTIF}`,
    );
    expect(l('Oui')).toContain('référence à écrire');
    expect([
      rectificatifLisible('non'),
      rectificatifLisible(null),
      rectificatifLisible(RECTIF),
    ]).toEqual([null, null, RECTIF]);
  });

  it('une configuration enregistrée reçoit les nouvelles rubriques, sans perdre les réglages du DG', () => {
    const ancienne = { ...structuredClone(c), revision: 16 };
    const neuves = [
      'RECTIFICATIF_RECRUTEMENT',
      'RECTIFICATIF_AFFECTATION',
      'NOMINATIONS',
    ];
    ancienne.champs = ancienne.champs
      .filter((x) => !neuves.includes(x.code))
      .map((x) => ({
        ...x,
        colonnes: x.colonnes.filter(
          (y) => !['NIVEAU', 'RECTIFICATIF'].includes(y.code),
        ),
        ...(x.code === 'PROMOTIONS' ? { actif: false } : {}),
      }));
    ancienne.pieces = ancienne.pieces
      .filter((x) => !NEUVES.test(x.code))
      .map((x) =>
        x.code === 'TEXTE_RECRUTEMENT'
          ? {
              ...x,
              libelle: 'Note ou contrat de recrutement ou d’affectation',
            }
          : x.code === 'CNI'
            ? { ...x, libelle: 'Pièce d’identité (DG)' }
            : x,
      );
    const n = mettreAJour(ancienne, 16);
    const rang = (k: string) => n.champs.findIndex((x) => x.code === k);
    expect(rang('RECTIFICATIF_RECRUTEMENT')).toBe(
      rang('TEXTE_RECRUTEMENT') + 1,
    );
    expect(rang('RECTIFICATIF_AFFECTATION')).toBe(rang('NOTE_AFFECTATION') + 1);
    expect(rang('NOMINATIONS')).toBe(rang('AFFECTATIONS_SUCCESSIVES') + 1);
    const p = n.champs[rang('PROMOTIONS')];
    expect([p.actif, p.colonnes.at(-1)?.code]).toEqual([false, 'RECTIFICATIF']);
    expect(
      n.champs[rang('AFFECTATIONS_SUCCESSIVES')].colonnes.map((x) => x.code),
    ).toEqual(['NOTE', 'DATE', 'LIEU', 'NIVEAU', 'RECTIFICATIF']);
    const pieces = n.pieces.map((x) => x.code);
    expect(pieces).toEqual(c.pieces.map((x) => x.code));
    expect(n.pieces.find((x) => x.code === 'TEXTE_RECRUTEMENT')?.libelle).toBe(
      'Note ou contrat de recrutement',
    );
    expect(n.pieces.find((x) => x.code === 'CNI')?.libelle).toBe(
      'Pièce d’identité (DG)',
    );
    // Une fois à jour, plus rien ne bouge
    expect(mettreAJour(structuredClone(n), 16)).toEqual(n);
  });

  it('les scans suivent leur ligne : « Non » en commun ne fait pas la même note', () => {
    const l = (n: number, r = 'Non') => ({
      NOTE: `Note n° ${n}`,
      EN_COURS: 'NON',
      NIVEAU: 'NATIONALE',
      RECTIFICATIF: r,
    });
    expect([...lignesSuivies([l(1), l(2)], [l(2)])]).toEqual([
      [2, 1],
      [1, null],
    ]);
    expect([...lignesSuivies([l(1)], [])]).toEqual([[1, null]]);
    // La réponse changée : c'est toujours la même note
    expect([...lignesSuivies([l(1), l(2)], [l(1), l(2, RECTIF)])]).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });
});

describe('Répondre qu’il n’y a pas de rectificatif n’est pas une modification à contrôler', () => {
  const ligne = { TEXTE: 'Arrêté n° 5 du 15/10/2024', NATURE: 'PROMOTION' };
  const enregistrer = async (donnees: Record<string, unknown>) => {
    const a = {
      id: 5,
      statut: 'FONCTIONNAIRE',
      structureId: 1,
      departementId: 2,
      nomNormalise: 'EXEMPLE FICTIF',
      dateNaissance: null,
      matricule: null,
      donnees: {
        NOMS_PRENOMS: 'EXEMPLE Fictif',
        PROMOTIONS: [{ ...ligne, DATE: '2024-10-15' }],
      },
    } as unknown as AgentRecense;
    let controle: Record<string, unknown> | null = null;
    const s = Object.assign(
      Object.create(RecensementService.prototype) as object,
      {
        config: { get: () => c },
        agents: {
          query: () => Promise.resolve([]),
          save: (x: AgentRecense) => Promise.resolve(x),
          manager: {
            save: (_e: unknown, m: { champs: Record<string, unknown> }) => {
              controle = m.champs;
              return Promise.resolve(m);
            },
          },
        },
        journal: { log: () => Promise.resolve() },
        perimetre: () => Promise.resolve({ tous: true }),
        trouver: () => Promise.resolve(a),
        cyclesDesDiplomes: () => Promise.resolve([]),
        rattachement: () =>
          Promise.resolve({ structureId: 1, departementId: 2 }),
        piecesFournies: () => Promise.resolve(new Map()),
        suivreLesPieces: () => Promise.resolve(),
        campagneOuverte: () => Promise.resolve(1),
      },
    ) as unknown as RecensementService;
    await s.modifier({ id: '1', nom: 'EXEMPLE' } as UtilisateurConnecte, 5, {
      recensement: true,
      donnees,
    });
    return { a, controle: Object.keys(controle ?? {}) };
  };

  it('« Non » est gardé, sans rien envoyer au contrôle ; un vrai rectificatif y va', async () => {
    const non = await enregistrer({
      RECTIFICATIF_AFFECTATION: 'Non',
      PROMOTIONS: [{ ...ligne, RECTIFICATIF: 'Non' }],
    });
    expect(non.a.donnees.RECTIFICATIF_AFFECTATION).toBe('Non');
    expect(
      (non.a.donnees.PROMOTIONS as Record<string, unknown>[])[0].RECTIFICATIF,
    ).toBe('Non');
    expect(non.controle).toEqual([]);
    const oui = await enregistrer({
      RECTIFICATIF_AFFECTATION: RECTIF,
      PROMOTIONS: [{ ...ligne, RECTIFICATIF: 'Non' }],
    });
    expect(oui.controle).toEqual(['RECTIFICATIF_AFFECTATION']);
  });

  it('compare sans les « Non »', () => {
    expect(sansReponseNon('RECTIFICATIF_AFFECTATION', 'Non')).toBeNull();
    expect(sansReponseNon('ADRESSE', 'Non')).toBe('Non');
    expect(
      sansReponseNon('NOMINATIONS', [{ EN_COURS: 'NON', RECTIFICATIF: 'Non' }]),
    ).toEqual([{ EN_COURS: 'NON' }]);
  });

  it('un Excel réimporté ne fait pas perdre la réponse « Non »', () => {
    const [un, deux] = [
      { NOTE: 'Note n° 9', NIVEAU: 'NATIONALE', RECTIFICATIF: 'Non' },
      { NOTE: 'Note n° 31', NIVEAU: 'LOCALE', RECTIFICATIF: RECTIF },
    ];
    // Le fichier rend les lignes sans « Non », les cases dans un autre ordre ; la seconde y est corrigée
    const corrigee = { ...deux, NOTE: 'Note n° 32' };
    expect(
      garderReponseNon(
        'NOMINATIONS',
        [un, deux],
        [{ NIVEAU: 'NATIONALE', NOTE: 'Note n° 9' }, corrigee],
      ),
    ).toEqual([un, corrigee]);
    expect(garderReponseNon('ADRESSE', 'Non', 'Rue EXEMPLE')).toBe(
      'Rue EXEMPLE',
    );
    expect(garderReponseNon('NOMINATIONS', undefined, [deux])).toEqual([deux]);
  });
});
