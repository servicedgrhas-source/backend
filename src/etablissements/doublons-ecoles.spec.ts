import { departementsVoisins } from '../common/referentiels';
import {
  clePaire,
  departementReel,
  Districts,
  type EcoleComparee,
  ecolesMalRangees,
  inspectionsEnDouble,
  pairesEnDouble,
} from './doublons-ecoles';

const NOMS = {
  PLATEAUX: 'Plateaux',
  NKENI_ALIMA: 'Nkéni-Alima',
  POOL: 'Pool',
  DJOUE_LEFINI: 'Djoué-Léfini',
  CUVETTE: 'Cuvette',
  CONGO_OUBANGUI: 'Congo-Oubangui',
  BRAZZAVILLE: 'Brazzaville',
};
const districts = new Districts([
  { nom: 'Gamboma', departement: 'NKENI_ALIMA' },
  { nom: 'Allembé', departement: 'NKENI_ALIMA' },
  { nom: 'Ollombo', departement: 'NKENI_ALIMA' },
  { nom: 'Makotimpoko', departement: 'NKENI_ALIMA' },
  { nom: 'Lékana', departement: 'PLATEAUX' },
  { nom: 'Djambala', departement: 'PLATEAUX' },
  { nom: 'Bouemba', departement: 'PLATEAUX' },
  { nom: 'Ngabé', departement: 'DJOUE_LEFINI' },
  { nom: 'Odziba', departement: 'DJOUE_LEFINI' },
  { nom: 'Ignié', departement: 'DJOUE_LEFINI' },
  { nom: 'Kinkala', departement: 'POOL' },
  { nom: 'Kintélé', departement: 'BRAZZAVILLE' },
  { nom: 'Moungali', departement: 'BRAZZAVILLE' },
  { nom: 'Boundji', departement: 'CUVETTE' },
  { nom: 'Mossaka', departement: 'CONGO_OUBANGUI' },
]);

let suivant = 1;
const ecole = (
  nom: string,
  departement: string,
  localite: string | null,
  plus: Partial<EcoleComparee> = {},
): EcoleComparee => ({
  id: suivant++,
  nom,
  anciensNoms: [],
  cycle: 'PRIMAIRE',
  departement,
  localite,
  parentId: null,
  inspection: null,
  agents: 0,
  creeLe: '2026-10-24',
  ...plus,
});
/** Ajoutée par le fichier des allocations (27/11/2026). */
const FICHIER = { creeLe: '2026-11-27' };
const paires = (l: EcoleComparee[], distinctes?: Set<string>) =>
  pairesEnDouble(l, districts, NOMS, distinctes);

describe('Écoles en double (ancien et nouveau découpage)', () => {
  it('garde l’école du département de son district, malgré l’écriture', () => {
    const vraie = ecole('EP D’INKOUELE', 'NKENI_ALIMA', 'Allembé');
    const double = ecole('EP INKOUELÉ', 'PLATEAUX', 'Alembé', FICHIER);
    expect(paires([vraie, double])).toEqual([
      {
        fermer: double.id,
        garder: vraie.id,
        ressemblance: 100,
        sure: true,
        pourquoi: 'Allembé est dans Nkéni-Alima',
      },
    ]);
  });

  it('marche aussi à l’envers : une école de Lékana ajoutée dans la Nkéni-Alima', () => {
    const vraie = ecole('EP DE KEBARA', 'PLATEAUX', 'Lékana');
    const double = ecole('EP KEBARA', 'NKENI_ALIMA', null, {
      inspection: 'IEPA Makotimpoko',
      agents: 4,
      creeLe: '2026-11-30',
    });
    const [p] = paires([vraie, double]);
    expect(p).toMatchObject({
      fermer: double.id,
      garder: vraie.id,
      sure: true,
    });
  });

  it('préfère le même district quand deux écoles portent le nom', () => {
    const odziba = ecole('EP MAH', 'DJOUE_LEFINI', 'Odziba');
    const ignie = ecole('EP MAH', 'DJOUE_LEFINI', 'Ignié');
    const double = ecole('EP MAH', 'POOL', 'Ignié', FICHIER);
    expect(paires([odziba, ignie, double])).toMatchObject([
      { fermer: double.id, garder: ignie.id, sure: true },
    ]);
  });

  it('laisse à vérifier ce qui n’est pas prouvé', () => {
    const cas: [EcoleComparee, EcoleComparee][] = [
      // Un nom courant sans district
      [
        ecole('EP 18 MARS 1977', 'PLATEAUX', 'Lékana'),
        ecole('EP 18 MARS 1977', 'NKENI_ALIMA', null, FICHIER),
      ],
      // Un nom raccourci : « CEG d'Ignié » n'est peut-être pas « CEG PK Rouge d'Ignié »
      [
        ecole('CEG PK ROUGE D’IGNIE', 'DJOUE_LEFINI', 'Ignié', {
          cycle: 'COLLEGE',
        }),
        ecole('CEG D’IGNIE', 'POOL', null, { cycle: 'COLLEGE', ...FICHIER }),
      ],
      // Bouemba : le département change d'un document à l'autre
      [
        ecole('EP OKOUO', 'PLATEAUX', 'Bouemba'),
        ecole('EP OKOUO', 'NKENI_ALIMA', 'Gamboma', FICHIER),
      ],
      // Kintélé seule est passée du Pool à Brazzaville
      [
        ecole('EP YETELA', 'POOL', 'Kinkala'),
        ecole('EP YETELA', 'BRAZZAVILLE', null, FICHIER),
      ],
    ];
    for (const [a, b] of cas) {
      const p = paires([a, b]);
      expect(p).toHaveLength(1);
      expect(p[0].sure).toBe(false);
      expect(clePaire(p[0].fermer, p[0].garder)).toBe(clePaire(a.id, b.id));
    }
  });

  it('ne rapproche pas deux écoles chacune à sa place, ni A et B, ni deux cycles', () => {
    expect(
      paires([
        ecole('EP AKOU', 'PLATEAUX', 'Djambala', { agents: 3 }),
        ecole('EP AKOU', 'NKENI_ALIMA', 'Gamboma', { agents: 5 }),
        ecole('EP MOSSENDE A', 'PLATEAUX', 'Gamboma', FICHIER),
        ecole('EP MOSSENDE B', 'NKENI_ALIMA', 'Gamboma'),
        ecole('CEG DE NGANIA', 'PLATEAUX', 'Ollombo', { cycle: 'COLLEGE' }),
        ecole('EP DE NGANIA', 'NKENI_ALIMA', 'Ollombo'),
        ecole('EP DU CENTRE', 'POOL', 'Kinkala', { agents: 1 }),
        ecole('EP DU CENTRE', 'BRAZZAVILLE', 'Moungali', { agents: 1 }),
      ]),
    ).toEqual([]);
  });

  it('ne propose plus une paire déclarée « deux écoles »', () => {
    const a = ecole('EP KOLI', 'NKENI_ALIMA', 'Ollombo');
    const b = ecole('EP KOLI', 'PLATEAUX', 'Ollombo', FICHIER);
    expect(paires([a, b])).toHaveLength(1);
    expect(paires([a, b], new Set([clePaire(b.id, a.id)]))).toEqual([]);
  });

  it('réunit aussi deux fiches d’un même département et d’un même district', () => {
    const vraie = ecole('EP ANTOINE BOUKA', 'POOL', 'Kinkala', { agents: 5 });
    const double = ecole('EP BOUKA ANTOINE', 'POOL', 'Kinkala', { agents: 2 });
    const ailleurs = ecole('EP BOUKA ANTOINE', 'POOL', 'Mindouli');
    const avecMindouli = new Districts([
      { nom: 'Kinkala', departement: 'POOL' },
      { nom: 'Mindouli', departement: 'POOL' },
    ]);
    expect(
      pairesEnDouble([vraie, double, ailleurs], avecMindouli, NOMS),
    ).toMatchObject([{ fermer: double.id, garder: vraie.id, sure: true }]);
  });

  it('deux districts différents : un ancien nom ne suffit pas pour être sûr', () => {
    // « Miampika » de Ngabé et « Miapika » d'Ignié, qui a déjà reçu une fiche « Miampika »
    const p = paires([
      ecole('EP MIAPIKA', 'DJOUE_LEFINI', 'Ignié', {
        anciensNoms: ['EP MIAMPIKA'],
      }),
      ecole('EP MIAMPIKA', 'POOL', 'Ngabé', FICHIER),
    ]);
    expect(p).toMatchObject([{ ressemblance: 100, sure: false }]);
  });

  it('trois fiches de la même école : les deux doubles vont à la vraie', () => {
    const vraie = ecole('EP DE NDOLET', 'CONGO_OUBANGUI', 'Mossaka');
    const d1 = ecole('EP NDOLET', 'CUVETTE', 'Mossaka', FICHIER);
    const d2 = ecole('EP DE NDOLET', 'CUVETTE', null, {
      inspection: 'IEPA Mossaka',
      creeLe: '2026-11-30',
    });
    const p = paires([vraie, d1, d2]);
    expect(p.map((x) => x.fermer).sort()).toEqual([d1.id, d2.id].sort());
    expect(new Set(p.map((x) => x.garder))).toEqual(new Set([vraie.id]));
  });
});

describe('Département réel d’une ligne de fichier', () => {
  const ligne = (departement: string, localite: string | null, nom = 'EP X') =>
    departementReel(
      { nom, cycle: 'PRIMAIRE', departement, localite, inspection: null },
      districts,
    );
  it('le district dit le nouveau département', () => {
    expect(ligne('PLATEAUX', 'Gamboma')).toBe('NKENI_ALIMA');
    expect(ligne('POOL', 'Ignié', 'EP KINTELE FLEUVE')).toBe('BRAZZAVILLE');
  });
  it('rien ne change quand le district est du département, ou loin de lui', () => {
    expect(ligne('PLATEAUX', 'Lékana')).toBeNull();
    expect(ligne('PLATEAUX', null)).toBeNull();
    expect(ligne('CUVETTE', 'Kinkala')).toBeNull();
  });
  it('les voisins : les départements séparés en 2024 seulement', () => {
    expect(departementsVoisins('POOL')).toEqual([
      'DJOUE_LEFINI',
      'BRAZZAVILLE',
    ]);
    expect(departementsVoisins('NKENI_ALIMA')).toEqual(['PLATEAUX']);
    expect(departementsVoisins('NIARI')).toEqual([]);
  });
});

describe('Inspections en double', () => {
  const insp = (
    id: number,
    nom: string,
    departement: string,
    cycle = 'PRIMAIRE',
  ) => ({ id, nom, departement, cycle });

  it('la même inspection dans le nouveau département, et ce qui lui reste', () => {
    const vraie = ecole('EP DE LINGOLI', 'DJOUE_LEFINI', 'Ngabé', {
      parentId: 901,
    });
    const double = ecole('EP LINGOLI', 'POOL', 'Ngabé', {
      parentId: 900,
      ...FICHIER,
    });
    const seule = ecole('EP NKIELLE', 'POOL', 'Ngabé', {
      parentId: 900,
      ...FICHIER,
    });
    const ecoles = [vraie, double, seule];
    const p = paires(ecoles);
    const r = inspectionsEnDouble(
      [
        insp(900, 'IEPA Ngabé 1', 'POOL'),
        insp(901, 'IEPA Ngabé 1', 'DJOUE_LEFINI'),
        insp(902, 'IEPA Kinkala', 'POOL'),
        insp(903, 'IEPA Ignié', 'DJOUE_LEFINI'),
      ],
      ecoles,
      districts,
      p,
      NOMS,
    );
    expect(r).toEqual([
      {
        vers: 'Djoué-Léfini',
        id: 900,
        dans: 901,
        choix: [901, 903],
        sure: true,
        reste: 1,
        pourquoi: 'Ngabé est dans Djoué-Léfini',
      },
    ]);
    expect(ecolesMalRangees(ecoles, districts, p).map((x) => x.id)).toEqual([
      seule.id,
    ]);
  });

  it('ses écoles déjà fondues disent encore où elle est passée', () => {
    const vraies = ['A', 'B', 'C'].map((x) =>
      ecole(`EP LEBAMA ${x}`, 'NKENI_ALIMA', 'Gamboma', { parentId: 921 }),
    );
    const autre = ecole('EP DE BEYA', 'NKENI_ALIMA', 'Gamboma', {
      parentId: 922,
    });
    const inspections = [
      insp(920, 'IEPA Gamboma', 'PLATEAUX'),
      insp(921, 'IEPA Gamboma 1', 'NKENI_ALIMA'),
      insp(922, 'IEPA Gamboma 2', 'NKENI_ALIMA'),
    ];
    const cherche = (fondues: { parentId: number; vraie: number }[]) =>
      inspectionsEnDouble(
        inspections,
        [...vraies, autre],
        districts,
        [],
        NOMS,
        fondues,
      );
    expect(cherche([])).toMatchObject([{ id: 920, dans: null, sure: false }]);
    expect(
      cherche(vraies.map((v) => ({ parentId: 920, vraie: v.id }))),
    ).toMatchObject([{ id: 920, dans: 921, sure: true, reste: 0 }]);
  });

  it('une ICEG qui tient encore un collège d’ici reste en place', () => {
    const vraie = ecole('CEG DE GANIA', 'NKENI_ALIMA', 'Ollombo', {
      cycle: 'COLLEGE',
      parentId: 911,
    });
    const double = ecole('CEG DE GANIA', 'PLATEAUX', null, {
      cycle: 'COLLEGE',
      parentId: 910,
      ...FICHIER,
    });
    const dIci = ecole('CEG DE LEKANA', 'PLATEAUX', 'Lékana', {
      cycle: 'COLLEGE',
      parentId: 910,
    });
    const inspections = [
      insp(910, 'ICEG Plateaux 1', 'PLATEAUX', 'COLLEGE'),
      insp(911, 'ICEG Nkéni-Alima', 'NKENI_ALIMA', 'COLLEGE'),
    ];
    const cherche = (l: EcoleComparee[]) =>
      inspectionsEnDouble(inspections, l, districts, paires(l), NOMS);
    expect(cherche([vraie, double, dIci])).toEqual([]);
    expect(cherche([vraie, double])).toMatchObject([
      { id: 910, dans: 911, sure: false, reste: 0 },
    ]);
  });
});
