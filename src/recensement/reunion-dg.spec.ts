import { cleCompacte } from '../common/texte';
import { nomCourtNiveau } from '../etablissements/etablissements.service';
import { configDefaut, mettreAJour } from './configuration';
import { lieuCourt } from './carriere.service';
import {
  completerReference,
  deduire,
  evaluer,
  formaterNom,
  lireValeur,
  prochainAvancement,
  valeurLisible,
} from './valeurs';

/** Règles demandées par le DG à la réunion du 24/10/2026. */
const c = configDefaut();
const champ = (code: string) => c.champs.find((x) => x.code === code)!;

describe('Nom : NOM en majuscules, Prénoms avec une majuscule', () => {
  it('met le nom en majuscules et les prénoms avec une majuscule', () => {
    expect(formaterNom('MOUKOKO jean-pierre')).toBe('MOUKOKO Jean-Pierre');
    expect(formaterNom('NGOMA MBEMBA alice   grâce')).toBe(
      'NGOMA MBEMBA Alice Grâce',
    );
  });
  it('garde tel quel un nom tout en majuscules (on ne sait pas où sont les prénoms)', () => {
    expect(formaterNom('MOUKOKO JEAN PIERRE')).toBe('MOUKOKO JEAN PIERRE');
  });
  it('tout en minuscules : le premier mot est le nom', () => {
    expect(formaterNom("moukoko jean d'arc")).toBe("MOUKOKO Jean D'Arc");
  });
});

describe('Promotion et avancement dus', () => {
  it('fonctionnaire : 2 ans après la dernière promotion', () => {
    const a = prochainAvancement(c, 'FONCTIONNAIRE', {
      DATE_GRADE: '2022-03-15',
    });
    expect(a).toMatchObject({
      nature: 'PROMOTION',
      depuis: '2022-03-15',
      prochain: '2024-03-15',
      origine: 'DERNIER',
    });
  });
  it('contractuel : 2 ans et 4 mois, à partir de la ligne la plus récente', () => {
    const a = prochainAvancement(c, 'CONTRACTUEL', {
      DATE_GRADE: '2019-01-10',
      PROMOTIONS: [{ DATE: '2021-06-30' }, { DATE: '2020-01-01' }],
    });
    expect(a).toMatchObject({ nature: 'AVANCEMENT', prochain: '2023-10-30' });
  });
  it('sans promotion : à partir de l’entrée ; fin de mois respectée', () => {
    const a = prochainAvancement(c, 'CONTRACTUEL', {
      DATE_RECRUTEMENT: '2022-06-30',
    });
    expect(a).toMatchObject({ origine: 'ENTREE', prochain: '2024-10-30' });
    expect(
      prochainAvancement(
        { delaiPromotionMois: 6, delaiAvancementMois: 6 },
        'FONCTIONNAIRE',
        { DATE_GRADE: '2023-08-31' },
      )?.prochain,
    ).toBe('2024-02-29');
  });
  it('contractuel titularisé ou révisé : géré comme un fonctionnaire (2 ans)', () => {
    const a = prochainAvancement(c, 'CONTRACTUEL', {
      PROMOTIONS: [{ DATE: '2023-03-01', NATURE: 'RSA' }],
    });
    expect(a).toMatchObject({ nature: 'PROMOTION', prochain: '2025-03-01' });
  });
  it('rien pour un volontaire, ni sans date', () => {
    expect(
      prochainAvancement(c, 'VOLONTAIRE', { DATE_GRADE: '2022-01-01' }),
    ).toBeNull();
    expect(prochainAvancement(c, 'FONCTIONNAIRE', {})).toBeNull();
  });
});

describe('Fiche de renseignements', () => {
  it('une ancienne liste de diplômes devient des lignes « Diplôme »', () => {
    const lu = lireValeur(champ('AUTRES_DIPLOMES'), ['CEPE', 'BAC']);
    expect(lu.valeur).toEqual([{ DIPLOME: 'CEPE' }, { DIPLOME: 'BAC' }]);
    expect(valeurLisible(champ('AUTRES_DIPLOMES'), ['BAC'])).toBe(
      'Baccalauréat',
    );
  });
  it('BEPC et BET sont deux diplômes différents', () => {
    expect(lireValeur(champ('DIPLOME_PRO'), 'BET').valeur).toBe('BET');
    expect(lireValeur(champ('DIPLOME_PRO'), 'BEPC').valeur).toBe('BEPC');
  });
  it('un enfant a son père et sa mère sur sa ligne', () => {
    const lu = lireValeur(
      champ('ENFANTS'),
      'MOUKOKO Grâce | 04/06/2015 | MOUKOKO Jean | NGOMA Alice',
    );
    expect(lu.valeur).toEqual([
      {
        NOM: 'MOUKOKO Grâce',
        NAISSANCE: '2015-06-04',
        PERE: 'MOUKOKO Jean',
        MERE: 'NGOMA Alice',
      },
    ]);
  });
  it('un enfant a aussi son sexe et son lieu de naissance (23/12/2026)', () => {
    const lu = lireValeur(
      champ('ENFANTS'),
      'EXEMPLE Grâce | 2015-06-04 |  |  | OUI | F | Dolisie ; EXEMPLE Paul | 21/01/2019 | A | B | non | Masculin | Nkayi ; EXEMPLE Ancien |  |  |  | OUI',
    );
    expect(lu.valeur).toEqual([
      {
        NOM: 'EXEMPLE Grâce',
        NAISSANCE: '2015-06-04',
        A_CHARGE: 'OUI',
        SEXE: 'F',
        LIEU_NAISSANCE: 'Dolisie',
      },
      {
        NOM: 'EXEMPLE Paul',
        NAISSANCE: '2019-01-21',
        PERE: 'A',
        MERE: 'B',
        A_CHARGE: 'NON',
        SEXE: 'M',
        LIEU_NAISSANCE: 'Nkayi',
      },
      { NOM: 'EXEMPLE Ancien', A_CHARGE: 'OUI' },
    ]);
  });
  it('une configuration enregistrée avant reçoit les cases des enfants, dans l’ordre, et garde celles du DG', () => {
    const c = configDefaut();
    const avec = (colonnes: string[], plus: object[] = []) => ({
      ...c,
      champs: c.champs.map((x) =>
        x.code === 'ENFANTS'
          ? {
              ...x,
              colonnes: [
                ...colonnes.map((k) => x.colonnes.find((y) => y.code === k)!),
                ...(plus as typeof x.colonnes),
              ],
            }
          : x,
      ),
    });
    const codes = (m: ReturnType<typeof configDefaut>) =>
      m.champs.find((x) => x.code === 'ENFANTS')!.colonnes.map((x) => x.code);
    const ordre = [
      'NOM',
      'NAISSANCE',
      'PERE',
      'MERE',
      'A_CHARGE',
      'SEXE',
      'LIEU_NAISSANCE',
    ];
    expect(codes(c)).toEqual(ordre);
    const quatre = avec(['NOM', 'NAISSANCE', 'PERE', 'MERE']);
    expect(codes(mettreAJour(quatre, 12))).toEqual(ordre);
    const ecole = {
      code: 'ECOLE',
      libelle: 'École',
      type: 'TEXTE',
      options: [],
    };
    expect(codes(mettreAJour(avec(ordre.slice(0, 5), [ecole]), 12))).toEqual([
      ...ordre,
      'ECOLE',
    ]);
    // Une case retirée ensuite par le DG ne revient pas
    expect(codes(mettreAJour(quatre, 13))).toHaveLength(4);
  });
  it('grade et échelon successifs : un ancien fichier « date | texte | nature » se lit encore', () => {
    const lu = lireValeur(
      champ('PROMOTIONS'),
      '12/05/2018 | Arrêté n° 1234 du 12/05/2018 | Avancement d’échelon',
    );
    expect(lu.valeur).toEqual([
      {
        DATE: '2018-05-12',
        TEXTE: 'Arrêté n° 1234 du 12/05/2018',
        NATURE: 'AVANCEMENT',
      },
    ]);
  });
  it('la nature du texte de recrutement se déduit de sa référence', () => {
    const d: Record<string, unknown> = {
      TEXTE_RECRUTEMENT: 'Arrêté n° 21996/MFPTSS/DGFP du 31/12/2025',
    };
    deduire(c, d);
    expect(d.NATURE_TEXTE_RECRUTEMENT).toBe('ARRETE');
  });
  it('un fonctionnaire entré par une note de service est à vérifier', () => {
    const e = evaluer(
      c,
      'FONCTIONNAIRE',
      { NATURE_TEXTE_RECRUTEMENT: 'NOTE_SERVICE' },
      {},
    );
    expect(e.aVerifier).toContain('REGLE:INTEGRATION_PAR_ARRETE');
  });
  it('statut d’activité : « en stage » est un détail de la position', () => {
    expect(lireValeur(champ('STATUT_ACTIVITE'), 'EN FORMATION').valeur).toBe(
      'STAGE',
    );
  });
});

describe('Lieu de service court', () => {
  it('« À la disposition de la DDEPPSA Pool » devient « DDEPPSA Pool »', () => {
    expect(lieuCourt('À la disposition de la DDEPPSA Pool')).toBe(
      'DDEPPSA Pool',
    );
    expect(
      lieuCourt(
        'Direction départementale de l’enseignement préscolaire, primaire, secondaire et de l’alphabétisation (Bouenza)',
      ),
    ).toBe('DDEPPSA Bouenza');
    expect(lieuCourt('CEG Nkayi 2')).toBe('CEG Nkayi 2');
  });
});

describe('Configuration enregistrée avant la réunion du 24/10', () => {
  it('reçoit les nouvelles rubriques et garde les réglages du DG', () => {
    const ancienne = configDefaut();
    ancienne.revision = undefined;
    ancienne.ageRetraite = 60;
    ancienne.champs = ancienne.champs
      .filter(
        (x) =>
          !['NATURE_TEXTE_RECRUTEMENT', 'REFERENCE_PRESENCE'].includes(x.code),
      )
      .map((x) =>
        x.code === 'PROMOTIONS'
          ? {
              ...x,
              libelle: 'Autres promotions ou avancements',
              obligatoirePour: [],
            }
          : x,
      );
    const m = mettreAJour(ancienne, 1);
    const codes = m.champs.map((x) => x.code);
    expect(codes.indexOf('NATURE_TEXTE_RECRUTEMENT')).toBe(
      codes.indexOf('TEXTE_RECRUTEMENT') - 1,
    );
    expect(codes.indexOf('REFERENCE_PRESENCE')).toBe(
      codes.indexOf('PRESENCE_POSTE') + 1,
    );
    const promo = m.champs.find((x) => x.code === 'PROMOTIONS')!;
    expect(promo.libelle).toBe(
      'Grade et échelon successifs (une ligne chacun)',
    );
    expect(promo.obligatoirePour).toEqual([]);
    expect(m.ageRetraite).toBeNull();
    expect(m.revision).toBe(18);
    // Révision 15 (28/12/2026) : la note d'affectation elle-même, demandée à tous comme sa référence
    const note = m.pieces.filter((x) => x.code === 'NOTE_AFFECTATION');
    const sa = m.champs.find((x) => x.code === 'NOTE_AFFECTATION')!;
    expect(note.map((x) => [x.libelle, x.exigeePour])).toEqual([
      [sa.libelle, sa.obligatoirePour],
    ]);
    const sansNote = m.pieces.filter((x) => x.code !== 'NOTE_AFFECTATION');
    expect(
      mettreAJour({ ...m, revision: 14, pieces: sansNote }, 14).pieces.map(
        (x) => x.code,
      ),
    ).toEqual([...sansNote.map((x) => x.code), 'NOTE_AFFECTATION']);
    // Révision 14 (23/12/2026) : le papier « Prise de service », demandé à tous comme sa date, une seule fois
    const prise = m.pieces.filter((x) => x.code === 'PRISE_SERVICE');
    expect(prise.map((x) => [x.libelle, x.exigeePour])).toEqual([
      [
        'Prise de service actuelle',
        m.champs.find((x) => x.code === 'DATE_PRISE_SERVICE')!.obligatoirePour,
      ],
    ]);
    const sansPrise = m.pieces.filter((x) => x.code !== 'PRISE_SERVICE');
    expect(
      mettreAJour({ ...m, revision: 13, pieces: sansPrise }, 13).pieces.map(
        (x) => x.code,
      ),
    ).toEqual([...sansPrise.map((x) => x.code), 'PRISE_SERVICE']);
    // Révision 12 (20/12/2026) : un scan facultatif devant chaque autre diplôme, une seule fois
    expect(
      m.pieces
        .filter((x) => x.code === 'AUTRE_DIPLOME')
        .map((x) => [x.nombreSelon, x.exigeePour]),
    ).toEqual([['AUTRES_DIPLOMES', []]]);
    expect(mettreAJour({ ...m, revision: 11 }, 11).pieces).toHaveLength(
      m.pieces.length,
    );
    // Révision 11 (19/12/2026) : un instituteur en poste dans un bureau n'est pas une anomalie
    expect(
      m.regles.find((r) => r.code === 'CFEEN_SECONDAIRE')!.alors.valeurs,
    ).toContain('ADMINISTRATION');
    // Révision 9 (19/12/2026) : l’acte de décès, facultatif, une seule fois
    const deces = m.pieces.filter((x) => x.code === 'ACTE_DECES');
    expect(deces.map((x) => x.exigeePour)).toEqual([[]]);
    // Révision 10 (19/12/2026) : l’acte de divorce, facultatif, et la série ou spécialité du diplôme
    const divorce = m.pieces.filter((x) => x.code === 'ACTE_DIVORCE');
    expect(divorce.map((x) => [x.exigeePour, x.si?.valeurs])).toEqual([
      [[], ['DIVORCE']],
    ]);
    expect(
      m.champs
        .filter((x) => x.code === 'SPECIALITE_DIPLOME')
        .map((x) => [x.section, x.obligatoirePour]),
    ).toEqual([['FORMATION', []]]);
    // Le cycle du diplôme (28/12/2026) : une seule fois, seulement avec un diplôme, les mêmes cycles
    // que la rubrique « Cycle », qui ne bouge pas
    const cycle = m.champs.find((x) => x.code === 'CYCLE')!;
    expect(
      m.champs
        .filter((x) => x.code === 'CYCLE_DIPLOME')
        .map((x) => [
          x.section,
          x.obligatoirePour,
          x.si,
          x.options.map((o) => o.code),
        ]),
    ).toEqual([
      [
        'FORMATION',
        [],
        { champ: 'DIPLOME_PRO', valeurs: [] },
        cycle.options.map((o) => o.code),
      ],
    ]);
    const colonne = (entete: string) =>
      m.champs.find((x) =>
        [x.libelle, ...x.entetes].some(
          (e) => cleCompacte(e) === cleCompacte(entete),
        ),
      )?.code;
    expect(colonne('Cycle du diplôme')).toBe('CYCLE_DIPLOME');
    expect(colonne('CYCLE')).toBe('CYCLE');
  });

  it('révision 8 : « Fonction / profession » devient « Profession (métier) », un libellé du DG reste (18/12/2026)', () => {
    const avec = (libelle: string) => ({
      ...configDefaut(),
      revision: 7,
      champs: configDefaut().champs.map((x) =>
        x.code === 'FONCTION' ? { ...x, libelle } : x,
      ),
    });
    const lib = (c: ReturnType<typeof configDefaut>) =>
      c.champs.find((x) => x.code === 'FONCTION')?.libelle;
    expect(lib(mettreAJour(avec('Fonction / profession'), 7))).toBe(
      'Profession (métier)',
    );
    expect(lib(mettreAJour(avec('Qualification'), 7))).toBe('Qualification');
    expect(lib(configDefaut())).toBe('Profession (métier)');
    const aide = mettreAJour(avec('Fonction / profession'), 7).champs.find(
      (x) => x.code === 'FONCTION_STRUCTURE',
    )?.aide;
    expect(aide).toContain('« Profession (métier) »');
  });

  it('révision 6 : la photo d’identité n’est plus exigée (12/12/2026)', () => {
    const ancienne = {
      ...configDefaut(),
      revision: 5,
      pieces: configDefaut().pieces.map((x) =>
        x.code === 'PHOTO' ? { ...x, exigeePour: ['FONCTIONNAIRE'] } : x,
      ),
    };
    const m = mettreAJour(ancienne, 5);
    expect(m.pieces.find((x) => x.code === 'PHOTO')?.exigeePour).toEqual([]);
    expect(
      m.pieces.find((x) => x.code === 'CNI')?.exigeePour.length,
    ).toBeGreaterThan(0);
  });

  it('révision 7 : le nom du conjoint, après la situation matrimoniale, pour les mariés (15/12/2026)', () => {
    const ancienne = {
      ...configDefaut(),
      revision: 6,
      champs: configDefaut().champs.filter((x) => x.code !== 'NOM_CONJOINT'),
    };
    const m = mettreAJour(ancienne, 6);
    const codes = m.champs.map((x) => x.code);
    expect(codes.indexOf('NOM_CONJOINT')).toBe(
      codes.indexOf('SITUATION_MATRIMONIALE') + 1,
    );
    const conjoint = m.champs.find((x) => x.code === 'NOM_CONJOINT')!;
    expect(conjoint.si).toEqual({
      champ: 'SITUATION_MATRIMONIALE',
      valeurs: ['MARIE'],
    });
    // Obligatoire pour un marié seulement
    expect(
      evaluer(m, 'FONCTIONNAIRE', { SITUATION_MATRIMONIALE: 'CELIBATAIRE' }, {})
        .champs,
    ).not.toContain('NOM_CONJOINT');
    expect(
      evaluer(m, 'FONCTIONNAIRE', { SITUATION_MATRIMONIALE: 'MARIE' }, {})
        .champs,
    ).toContain('NOM_CONJOINT');
  });
});

describe('Bases de l’enrôlement biométrique', () => {
  it('cycle précédé d’un numéro, ou mal écrit', () => {
    expect(lireValeur(champ('CYCLE'), '2-PRIMAIRE').valeur).toBe('PRIMAIRE');
    expect(lireValeur(champ('CYCLE'), '4-COLLÈGE').valeur).toBe('COLLEGE');
    expect(lireValeur(champ('CYCLE'), 'PRESOLAIRE').valeur).toBe('PRESCOLAIRE');
    expect(lireValeur(champ('CYCLE'), '3-ALPHAB & RESCOL').valeur).toBe(
      'ALPHABETISATION',
    );
  });
  it('mois en lettres : juillet n’est pas juin', () => {
    expect(lireValeur(champ('DATE_NAISSANCE'), '14 JUILLET 1985').valeur).toBe(
      '1985-07-14',
    );
    expect(lireValeur(champ('DATE_NAISSANCE'), '02 JUIN 1985').valeur).toBe(
      '1985-06-02',
    );
    expect(lireValeur(champ('DATE_NAISSANCE'), '12 AOUT 1980').valeur).toBe(
      '1980-08-12',
    );
  });
  it('une configuration de la révision 3 reçoit les nouvelles écritures', () => {
    const r3 = configDefaut();
    r3.revision = 3;
    r3.champs = r3.champs.map((x) =>
      x.code === 'CYCLE'
        ? {
            ...x,
            options: x.options.map((o) => ({ ...o, synonymes: [] })),
          }
        : x,
    );
    const m = mettreAJour(r3, 3);
    const cy = m.champs.find((x) => x.code === 'CYCLE')!;
    expect(lireValeur(cy, 'PRESOLAIRE').valeur).toBe('PRESCOLAIRE');
  });
});

describe('Noms des classes : le niveau en lettres, la classe en chiffres', () => {
  it('collège, lycée, primaire', () => {
    expect(nomCourtNiveau('3EME', 'Troisième')).toBe('3ème');
    expect(nomCourtNiveau('6EME', 'Sixiéme')).toBe('6ème');
    expect(nomCourtNiveau('2NDE C', 'Seconde C')).toBe('2nde C');
    expect(nomCourtNiveau('TD', 'Terminale D')).toBe('Tle D');
    expect(nomCourtNiveau('1ERE', 'PREMIERE')).toBe('1ère');
    expect(nomCourtNiveau('CM2', 'Cours Moyen 2')).toBe('CM2');
    expect(nomCourtNiveau('P-1', 'P1')).toBe('P1');
  });
});

describe('Référence complète du texte d’entrée (DG, 26/10/2026)', () => {
  it('ajoute la date de signature quand elle manque', () => {
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: 'Arrêté n° 6805/MFPTSS',
        DATE_RECRUTEMENT: '2022-10-17',
      }),
    ).toBe('Arrêté n° 6805/MFPTSS du 17/10/2022');
  });
  it('catégorie I : décret ; catégories II et III : arrêté', () => {
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: '1203',
        CATEGORIE: 'I',
        DATE_RECRUTEMENT: '2021-03-02',
      }),
    ).toBe('Décret n° 1203 du 02/03/2021');
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: 'N° 6805',
        CATEGORIE: 'II',
      }),
    ).toBe('Arrêté N° 6805');
  });
  it('la nature choisie passe avant la catégorie', () => {
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: '220/MEPPSA',
        NATURE_TEXTE_RECRUTEMENT: 'NOTE_SERVICE',
        CATEGORIE: 'II',
      }),
    ).toBe('Note de service n° 220/MEPPSA');
  });
  it('ne touche pas une référence déjà complète ou vide', () => {
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: 'Arrêté n° 6805 du 25 Décembre 2025',
        DATE_RECRUTEMENT: '2025-12-31',
      }),
    ).toBeNull();
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: 'Décret n° 12 du 01/02/2020',
        DATE_RECRUTEMENT: '2020-02-01',
      }),
    ).toBeNull();
    expect(completerReference({ DATE_RECRUTEMENT: '2020-02-01' })).toBeNull();
  });
  it('sans nature ni catégorie : seulement la date', () => {
    expect(
      completerReference({
        TEXTE_RECRUTEMENT: '21996/MFPTSS/DGFP',
        DATE_RECRUTEMENT: '2025-12-31',
      }),
    ).toBe('21996/MFPTSS/DGFP du 31/12/2025');
  });
  it('appliqué à l’enregistrement de toute fiche (deduire)', () => {
    const d: Record<string, unknown> = {
      TEXTE_RECRUTEMENT: '6805',
      CATEGORIE: 'II',
      DATE_RECRUTEMENT: '2022-10-17',
    };
    deduire(c, d);
    expect(d.TEXTE_RECRUTEMENT).toBe('Arrêté n° 6805 du 17/10/2022');
  });
});

describe('L’arrêté de la promotion la plus récente vaut le dernier arrêté (20/12/2026)', () => {
  const manque = (
    PROMOTIONS: unknown[],
    pieces: Record<string, number>,
    DATE_GRADE?: string,
  ) =>
    evaluer(c, 'FONCTIONNAIRE', { PROMOTIONS, DATE_GRADE }, pieces).pieces.some(
      (p) => p.code === 'ARRETE_GRADE',
    );
  const deux = [{ DATE: '2022-05-12' }, { DATE: '2015-01-01' }];
  it('la plus récente scannée suffit, une ancienne non', () => {
    expect(manque(deux, { 'ARRETE_PROMOTION:1': 1 })).toBe(false);
    expect(manque(deux, { 'ARRETE_PROMOTION:2': 1 })).toBe(true);
    expect(manque(deux, { ARRETE_PROMOTION: 1 })).toBe(true);
    expect(manque(deux, { ARRETE_GRADE: 1 })).toBe(false);
  });
  it('sans date : celle de l’acte, ou la seule ligne', () => {
    const actes = [
      { TEXTE: 'Arrêté n° 1 du 01/02/2015' },
      { TEXTE: 'Arrêté n° 2 du 12/05/2022' },
    ];
    expect(manque(actes, { 'ARRETE_PROMOTION:2': 1 })).toBe(false);
    expect(manque(actes, { 'ARRETE_PROMOTION:1': 1 })).toBe(true);
    expect(manque([{ ECHELON: '3' }], { 'ARRETE_PROMOTION:1': 1 })).toBe(false);
  });
  it('la fiche connaît une promotion plus récente que la liste : il manque encore', () => {
    expect(manque(deux, { 'ARRETE_PROMOTION:1': 1 }, '2024-05-12')).toBe(true);
    expect(manque(deux, { 'ARRETE_PROMOTION:1': 1 }, '2022-05-12')).toBe(false);
  });
});
