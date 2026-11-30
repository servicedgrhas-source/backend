import { placerFiches, type StructurePlacement } from './placement-general';

const S = (
  id: number,
  type: string,
  nom: string,
  extra: Partial<StructurePlacement> = {},
): StructurePlacement => ({
  id,
  type,
  nom,
  sigle: nom,
  cycle: null,
  departementId: 1,
  parentId: null,
  anciensNoms: [],
  ...extra,
});

const STRUCTURES: StructurePlacement[] = [
  S(1, 'DGRHAS', 'DGRHAS', { departementId: null }),
  S(10, 'DDEPPSA', 'DDEPPSA Bouenza', { sigle: 'DDEPPSA Bouenza' }),
  S(20, 'INSPECTION', 'Inspection IEPA Bouansa', {
    parentId: 10,
    cycle: 'PRIMAIRE',
  }),
  S(21, 'INSPECTION', 'Inspection IEPA Madingou', {
    parentId: 10,
    cycle: 'PRIMAIRE',
  }),
  S(22, 'INSPECTION', 'Inspection ICEG Nkayi', {
    parentId: 10,
    cycle: 'COLLEGE',
  }),
  S(30, 'ETABLISSEMENT', 'EP Bouansa A', {
    parentId: 20,
    cycle: 'PRIMAIRE',
    localite: 'Bouansa',
  }),
  S(31, 'ETABLISSEMENT', 'EP Kimbaoka', {
    parentId: 21,
    cycle: 'PRIMAIRE',
    localite: 'Mfouati',
  }),
];
const fiche = (id: number, lieu: string | null, extra: object = {}) => ({
  id,
  departementId: 1,
  lieu,
  cycle: null,
  inspection: null,
  ville: null,
  detacheeDe: null,
  ...extra,
});

describe('placement général', () => {
  it('lieu reconnu : la structure', () => {
    const { decisions } = placerFiches([fiche(1, 'EP Bouansa A')], STRUCTURES);
    expect(decisions[0]).toMatchObject({ structureId: 30, regle: 'LIEU' });
  });

  it('lieu vague ou absent : la DDEPPSA ; sans département : la DGRHAS', () => {
    const { decisions } = placerFiches(
      [
        fiche(1, 'Village perdu'),
        fiche(2, null),
        fiche(3, null, { departementId: null }),
      ],
      STRUCTURES,
    );
    expect(decisions.map((d) => [d.id, d.structureId, d.regle])).toEqual(
      expect.arrayContaining([
        [1, 10, 'DDEPPSA'],
        [2, 10, 'DDEPPSA'],
        [3, 1, 'DGRHAS'],
      ]),
    );
  });

  it('école inconnue : créée sous une inspection, jamais sous la DDEPPSA', () => {
    const { decisions, ecoles } = placerFiches(
      [fiche(1, 'Ecole primaire Totalement Inconnue')],
      STRUCTURES,
    );
    expect(ecoles).toHaveLength(1);
    expect([20, 21]).toContain(ecoles[0].parentId);
    expect(decisions[0]).toMatchObject({
      regle: 'ECOLE_CREEE',
      ecole: ecoles[0].cle,
    });
  });

  it('école inconnue : l’inspection dont le lieu est dans son nom', () => {
    const { ecoles } = placerFiches(
      [fiche(1, 'EP Bouansa Nouvelle Cité')],
      STRUCTURES,
    );
    expect(ecoles[0]).toMatchObject({
      parentId: 20,
      sous: 'INSPECTION_DU_LIEU',
    });
  });

  it('école inconnue : l’inspection des écoles de la même localité (district écrit)', () => {
    const { ecoles } = placerFiches(
      [fiche(1, 'EP Ngouedi Village', { ville: 'Mfouati' })],
      STRUCTURES,
    );
    expect(ecoles[0]).toMatchObject({
      parentId: 21,
      sous: 'INSPECTION_DE_LA_LOCALITE',
    });
  });

  it('un collège inconnu va sous l’inspection des collèges', () => {
    const { ecoles } = placerFiches(
      [fiche(1, 'CEG Inconnu du Nord')],
      STRUCTURES,
    );
    expect(ecoles[0]).toMatchObject({ parentId: 22, cycle: 'COLLEGE' });
  });

  it('la même école écrite deux fois : une seule école ; A et B : deux écoles', () => {
    const { ecoles } = placerFiches(
      [
        fiche(1, 'LYCEE AGOSTNO NETO'),
        fiche(2, 'LYCEE AGOSTINO NETO'),
        fiche(3, 'CEG Thomas Sankara A'),
        fiche(4, 'CEG Thomas Sankara B'),
      ],
      [
        ...STRUCTURES,
        S(23, 'INSPECTION', 'Inspection ILZ 1', {
          parentId: 10,
          cycle: 'LYCEE',
        }),
      ],
    );
    expect(ecoles).toHaveLength(3);
    expect(ecoles.find((e) => e.cycle === 'LYCEE')?.ecritures).toHaveLength(2);
  });

  it('aucune inspection dans le département : pas d’école créée, la DDEPPSA', () => {
    const { decisions, ecoles } = placerFiches(
      [fiche(1, 'EP Inconnue')],
      STRUCTURES.filter((s) => s.type !== 'INSPECTION'),
    );
    expect(ecoles).toHaveLength(0);
    expect(decisions[0]).toMatchObject({ structureId: 10, regle: 'DDEPPSA' });
  });

  it('une fiche détachée d’une structure n’y est jamais remise', () => {
    const { decisions } = placerFiches(
      [fiche(1, 'EP Bouansa A', { detacheeDe: 30 })],
      STRUCTURES,
    );
    expect(decisions[0]).toMatchObject({ structureId: 10, regle: 'DDEPPSA' });
  });
});
