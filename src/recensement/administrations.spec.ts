import { coeurInspection, reconnaitreAdministration } from './administrations';
import type { StructureRattachable } from './rattachement';

const s = (
  id: number,
  type: string,
  nom: string,
  sigle: string,
  departementId: number | null = null,
  cycle: string | null = null,
): StructureRattachable => ({
  id,
  type,
  nom,
  sigle,
  cycle,
  departementId,
});
const ORGA = [
  s(
    1,
    'DGRHAS',
    'Direction générale des ressources humaines et de l’administration scolaire',
    'DGRHAS',
  ),
  s(
    3,
    'DIRECTION_DGRHAS',
    'Direction des affaires administratives et financières',
    'DAAF',
  ),
  s(
    3214,
    'DIRECTION_CENTRALE',
    'Direction des Affaires Administratives et Financières',
    'DAAF-DGEB',
  ),
  s(
    3202,
    'DIRECTION_GENERALE',
    'Direction Générale de I’Enseignement Secondaire',
    'DGES',
  ),
  s(
    3203,
    'DIRECTION_GENERALE',
    'Direction Générale de l’Education de Base',
    'DGEB',
  ),
  s(
    3249,
    'ORGANISME_TUTELLE',
    'Institut National de Recherche et d’Action Pédagogiques',
    'INRAP',
  ),
  s(
    3205,
    'INSPECTION_GENERALE',
    'Inspection Générale de l’Enseignement Primaire, Secondaire et de l’alphabétisation',
    'IGEPSA',
  ),
  s(
    3222,
    'DIRECTION_CENTRALE',
    'Direction des Systèmes d’Information et de Communication',
    'DSIC',
  ),
  s(3207, 'DIRECTION_CENTRALE', 'Direction de l’Education Préscolaire', 'DEDP'),
  s(
    20,
    'DDEPPSA',
    'Direction départementale de l’enseignement préscolaire, primaire, secondaire et de l’alphabétisation (Brazzaville)',
    'DDEPPSA Brazzaville',
    2,
  ),
  s(
    28,
    'DDEPPSA',
    'Direction départementale de l’enseignement préscolaire, primaire, secondaire et de l’alphabétisation (Niari)',
    'DDEPPSA Niari',
    10,
  ),
  s(
    31,
    'DDEPPSA',
    'Direction départementale de l’enseignement préscolaire, primaire, secondaire et de l’alphabétisation (Pointe-Noire)',
    'DDEPPSA Pointe-Noire',
    13,
  ),
  s(
    70,
    'INSPECTION',
    'Inspection IEPA Ouenzé 1',
    'IEPA Ouenzé 1',
    2,
    'PRIMAIRE',
  ),
  s(
    71,
    'INSPECTION',
    'Inspection IEPA Ouenzé 2',
    'IEPA Ouenzé 2',
    2,
    'PRIMAIRE',
  ),
  s(
    72,
    'INSPECTION',
    'Inspection IEPA Makélékélé 1',
    'IEPA Makélékélé 1',
    2,
    'PRIMAIRE',
  ),
  s(
    73,
    'INSPECTION',
    'Inspection ICEG Brazzaville Nord',
    'ICEG Brazzaville Nord',
    2,
    'COLLEGE',
  ),
  s(
    74,
    'INSPECTION',
    'Inspection ICEG Brazzaville Sud',
    'ICEG Brazzaville Sud',
    2,
    'COLLEGE',
  ),
  s(
    75,
    'INSPECTION',
    'Inspection IP Brazzaville',
    'IP Brazzaville',
    2,
    'PRESCOLAIRE',
  ),
  s(76, 'INSPECTION', 'Inspection ILZ 1', 'ILZ 1', 2, 'LYCEE'),
];
const r = (texte: string, dep: number | null = 2) =>
  reconnaitreAdministration(texte, dep, ORGA);

describe('Reconnaître les administrations écrites sur les fiches', () => {
  it('le cabinet de la DGRHAS', () =>
    expect(
      r(
        'CABINET DE LA DIRECTION GENERALE DES RESSOURCES HUMAINES ET DE L’ADMINISTRATION SCOLAIRE',
      ),
    ).toEqual({ structureId: 1, etat: 'SUR', autres: [] }));
  it('les directions générales (secondaire, éducation de base)', () => {
    expect(
      r('CABINET DE LA DIRECTION GENERAL DE L’ENSEIGNEMENT SECONDAIRE')
        ?.structureId,
    ).toBe(3202);
    expect(
      r('CABINET DE LA DIRECTION GENERAL DE L’EDUCATION DE BASE')?.structureId,
    ).toBe(3203);
    expect(r('DIRECTION GENERALE DE L’ENSEIGNEMENT DE BASE')?.structureId).toBe(
      3203,
    );
  });
  it('l’INRAP, la DSIC, la direction du préscolaire, l’inspection générale', () => {
    expect(
      r(
        'CABINET DE L’INSTITUTION NATIONAL DE RECHERCHE ET D’ACTION PÉDAGOGIQUE',
      ),
    ).toEqual({ structureId: 3249, etat: 'SUR', autres: [] });
    expect(
      r('DIRECTION DES SYSTÈMES D’INFORMATION ET COMMUNICATION')?.structureId,
    ).toBe(3222);
    expect(r('DIRECTION PRE-SCOLAIRE')?.structureId).toBe(3207);
    expect(
      r(
        'CABINET DE L’INSPECTION GENERALE ENSEIGNEMENT PRIMAIRE SECONDAIRE ET ALPHABETISATION',
      )?.structureId,
    ).toBe(3205);
  });
  it('deux DAAF possibles : à confirmer, avec l’autre proposée', () =>
    expect(r('DIRECTION ADMINISTRATIVE ET FINANCIERE')).toEqual({
      structureId: 3,
      etat: 'PROBABLE',
      autres: [3214],
    }));
  it('une antenne de l’INRAP dans un département : à confirmer', () =>
    expect(r('INRAP NIARI', 10)?.etat).toBe('PROBABLE'));
  it('la DDEPPSA sous son ancien nom, département écrit : sûre', () =>
    expect(
      r(
        'INSPECTION DEPARTEMENTALE DE L’ENSEIGNEMENT PRIMAIRE SECONDAIRE ET ALPHABETISATION DE BRAZZAVILLE',
      ),
    ).toEqual({ structureId: 20, etat: 'SUR', autres: [] }));
  it('ancien nom sans département : celle de la fiche, à confirmer', () =>
    expect(
      r(
        'INSPECTION DEPARTEMENTALE DE L’ENSEIGNEMENT PRIMAIRE SECONDAIRE ET ALPHABETISATION',
        13,
      ),
    ).toEqual({ structureId: 31, etat: 'PROBABLE', autres: [] }));
  it('ancien nom d’un autre département que la fiche : à confirmer', () =>
    expect(
      r(
        'INSPECTION DEPARTEMENTALE DE L’ENSEIGNEMENT PRIMAIRE SECONDAIRE ET ALPHABETISATION DE POINTE-NOIRE',
        2,
      ),
    ).toEqual({ structureId: 31, etat: 'PROBABLE', autres: [] }));
  it('les inspections écrites en toutes lettres', () => {
    expect(r('INSPECTION ENSEIGNEMT PRIMAIRE OUENZE 1')).toEqual({
      structureId: 70,
      etat: 'SUR',
      autres: [],
    });
    expect(r('INSPECTION ENSIGN.PRIMAIRE MAKELEKELE1')?.structureId).toBe(72);
    expect(r('INSPECTION DES CEG BRAZZAVILLE NORD')).toMatchObject({
      structureId: 73,
      etat: 'SUR',
    });
    expect(
      r('INSPECTION DEPARTEMENTALE DE L’ENSEIGNEMENT PRESCOLAIRE'),
    ).toEqual({ structureId: 75, etat: 'SUR', autres: [] });
    expect(r('INSPECTION DES LYCEES')).toEqual({
      structureId: 76,
      etat: 'SUR',
      autres: [],
    });
  });
  it('Ouenzé 1 n’est pas Ouenzé 2', () =>
    expect(r('INSPECTION ENSEIGNEMT PRIMAIRE OUENZE 2')?.structureId).toBe(71));
  it('trop vague ou inconnu : rien', () => {
    expect(r('INSPECTION ZONE I')).toBeNull();
    // plusieurs inspections primaires et aucun nom : pas de proposition au hasard
    expect(r('INSPECTION DE L’ ENSEIGNEMENT PRIMAIRE')).toBeNull();
    expect(
      r('DIRECTION DE LA DOCUMENTATION ET DE LA GESTION INFORMATIQUE'),
    ).toBeNull();
    expect(r('EP MOUNGALI')).toBeNull();
  });
  it('le nom propre d’une inspection', () =>
    expect(coeurInspection('INSPECTION ENSEIGNEMT PRIMAIRE MAKELEKELE1')).toBe(
      'MAKELEKELE 1',
    ));
});
