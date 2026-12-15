import { typeDuTexte, typePersonnelDe } from './types-personnel';

describe('Types de personnel (DG, 04/12/2026)', () => {
  it('la fonction donne le type, fautes de frappe comprises', () => {
    expect(typeDuTexte('Enseignante')).toBe('ENSEIGNANT');
    expect(typeDuTexte('ENSEIGANT')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Institutrice adjointe')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Professeur certifié des lycées')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Professeur technique adjoint')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Directeur de l’école')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Directrice du préscolaire')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Proviseur')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Censeur')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('D.E')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('DE')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Surgé')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Intendant')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Chargé d’école')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('ICAP')).toBe('INSPECTION');
    expect(typeDuTexte('CPP')).toBe('INSPECTION');
    expect(typeDuTexte('Conseiller pédagogique')).toBe('INSPECTION');
    expect(typeDuTexte('Prof')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Économe')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Attaché des SAF')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Inspecteur des CEG')).toBe('INSPECTION');
    expect(typeDuTexte('Conseiller d’orientation')).toBe('ORIENTATION');
    expect(typeDuTexte('Assistante sociale')).toBe('SANTE_SOCIAL');
    expect(typeDuTexte('Infirmier')).toBe('SANTE_SOCIAL');
    expect(typeDuTexte('Chauffeur')).toBe('TECHNIQUE');
    expect(typeDuTexte('Informaticien')).toBe('TECHNIQUE');
    expect(typeDuTexte('Chercheur')).toBe('CURRICULA');
    expect(typeDuTexte('Concepteur des curricula')).toBe('CURRICULA');
    expect(typeDuTexte('Insrituteur adjoint contractuel')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Pofesseur certifié des lycées')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Commis des S.A.F.')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('SAF')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Directrice')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('')).toBeNull();
  });
  it('le grade abrégé, puis la catégorie du registre', () => {
    expect(typeDuTexte('INST.C')).toBe('ENSEIGNANT');
    expect(typeDuTexte('ECON.C')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('COM. DES SAF')).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({ donnees: {}, categorieRegistre: 'COM_PRIMAIRE' }).code,
    ).toBe('ENSEIGNANT');
    expect(
      typePersonnelDe({ donnees: {}, categorieRegistre: 'ADMINISTRATION' })
        .code,
    ).toBe('ADMINISTRATIF');
    expect(typePersonnelDe({ donnees: {} }).code).toBe('A_PRECISER');
  });

  it('le lieu de travail compte : l’enseignant est dans l’école (15/12/2026)', () => {
    const ecole = { type: 'ETABLISSEMENT', nom: 'EP Test' };
    const direction = { type: 'DIRECTION_CENTRALE', nom: 'Direction test' };
    const inspection = { type: 'INSPECTION', nom: 'Inspection test' };
    const inconnu = { type: 'DDEPPSA', sigle: 'DDEPPSA Test', inconnu: true };
    // Dans l'école, sans fonction : enseignant (même avec un grade d'enseignant)
    expect(typePersonnelDe({ donnees: {}, lieu: ecole }).code).toBe(
      'ENSEIGNANT',
    );
    expect(
      typePersonnelDe({ donnees: { GRADE: 'INST.C' }, lieu: ecole }).code,
    ).toBe('ENSEIGNANT');
    // Dans l'école, avec une fonction de direction : administratif
    expect(
      typePersonnelDe({ donnees: { FONCTION: 'Directeur' }, lieu: ecole }).code,
    ).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({ donnees: { FONCTION: 'Économe' }, lieu: ecole }).code,
    ).toBe('ADMINISTRATIF');
    // Le grade n'est jamais lu (DG, 15/12/2026) : sans fonction, dans l'école → enseignant
    expect(
      typePersonnelDe({ donnees: { GRADE: 'COM. DES SAF' }, lieu: ecole }).code,
    ).toBe('ENSEIGNANT');
    // Hors d'une école : jamais enseignant
    expect(
      typePersonnelDe({ donnees: { GRADE: 'INSTITUTEUR' }, lieu: direction })
        .code,
    ).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({ donnees: { FONCTION: 'Enseignant' }, lieu: inspection })
        .code,
    ).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({ donnees: { FONCTION: 'ICAP' }, lieu: inspection }).code,
    ).toBe('INSPECTION');
    expect(
      typePersonnelDe({
        donnees: {},
        lieu: { type: 'ORGANISME_TUTELLE', sigle: 'INRAP' },
      }).code,
    ).toBe('CURRICULA');
    // Lieu inconnu : la fonction ou le registre, pas le grade seul
    expect(
      typePersonnelDe({ donnees: { FONCTION: 'Enseignante' }, lieu: inconnu })
        .code,
    ).toBe('ENSEIGNANT');
    expect(
      typePersonnelDe({ donnees: { GRADE: 'INSTITUTEUR' }, lieu: inconnu })
        .code,
    ).toBe('A_PRECISER');
    expect(
      typePersonnelDe({
        donnees: {},
        categorieRegistre: 'VOL_PRIMAIRE',
        lieu: inconnu,
      }).code,
    ).toBe('ENSEIGNANT');
    expect(
      typePersonnelDe({
        donnees: {},
        categorieRegistre: 'ADMINISTRATION',
        lieu: ecole,
      }).code,
    ).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({
        donnees: { FONCTION: 'Chauffeur' },
        categorieRegistre: 'PRIMAIRE',
      }).code,
    ).toBe('TECHNIQUE');
  });
  it('le chef nommé reste un chef, et les fonctions abrégées (15/12/2026)', () => {
    const ecole = { type: 'ETABLISSEMENT', nom: 'EP Test' };
    expect(
      typePersonnelDe({
        donnees: {
          FONCTION: 'Enseignant',
          FONCTION_STRUCTURE: 'Directeur d’école primaire',
        },
        lieu: ecole,
      }).code,
    ).toBe('ADMINISTRATIF');
    expect(
      typePersonnelDe({
        donnees: {
          FONCTION: 'ENSEIGNANTE',
          FONCTION_STRUCTURE: 'Inspecteur délégué des lycées',
        },
        lieu: ecole,
      }).code,
    ).toBe('INSPECTION');
    expect(
      typePersonnelDe({
        donnees: { FONCTION: 'Prof', FONCTION_STRUCTURE: 'Enseignant' },
        lieu: ecole,
      }).code,
    ).toBe('ENSEIGNANT');
    for (const t of [
      'CH d’école',
      'Ch d’éc',
      'Ch/ d’école',
      'Dir',
      'D.E A',
      'D.E B',
      'DE V/A',
      'Provi',
      'SG',
      'Surv',
      'Sur/Inter',
      'Gest',
      'Sec',
      'Collab',
      'Coll',
      'Collaboratrice',
      'CSAENF',
      'DCAENF',
      'DCAR',
      'CDAR',
      'Statistique',
      'CB',
      'C.B',
      'D.G',
      'SPAA',
    ])
      expect([t, typeDuTexte(t)]).toEqual([t, 'ADMINISTRATIF']);
    expect(typeDuTexte('I.délégué')).toBe('INSPECTION');
    expect(typeDuTexte('Cons, Pedagogique')).toBe('INSPECTION');
    expect(typeDuTexte('Informatic')).toBe('TECHNIQUE');
    // EA : enseignant actif
    for (const t of ['EA', 'E A', 'E. a', 'E.actif', 'E.active'])
      expect([t, typeDuTexte(t)]).toEqual([t, 'ENSEIGNANT']);
    // Les mots de l'enseignement ne sont pas pris
    for (const t of ['Collège', 'Chimie', 'Secondaire', 'Prof', 'EA'])
      expect([t, typeDuTexte(t)]).not.toEqual([t, 'ADMINISTRATIF']);
  });
});
