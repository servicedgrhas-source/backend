import { typeDuTexte, typePersonnelDe } from './types-personnel';

describe('Types de personnel (DG, 04/12/2026)', () => {
  it('la fonction donne le type, fautes de frappe comprises', () => {
    expect(typeDuTexte('Enseignante')).toBe('ENSEIGNANT');
    expect(typeDuTexte('ENSEIGANT')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Institutrice adjointe')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Professeur certifié des lycées')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Professeur technique adjoint')).toBe('ENSEIGNANT');
    expect(typeDuTexte('Directeur de l’école')).toBe('ENSEIGNANT');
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
    expect(typeDuTexte('Directrice')).toBeNull();
    expect(typeDuTexte('')).toBeNull();
  });
  it('le grade abrégé, puis la catégorie du registre', () => {
    expect(typeDuTexte('INST.C')).toBe('ENSEIGNANT');
    expect(typeDuTexte('ECON.C')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('COM. DES SAF')).toBe('ADMINISTRATIF');
    expect(typePersonnelDe({ donnees: {}, categorieRegistre: 'COM_PRIMAIRE' }).code).toBe('ENSEIGNANT');
    expect(typePersonnelDe({ donnees: {}, categorieRegistre: 'ADMINISTRATION' }).code).toBe('ADMINISTRATIF');
    expect(typePersonnelDe({ donnees: {} }).code).toBe('A_PRECISER');
    expect(typePersonnelDe({ donnees: { FONCTION: 'Chauffeur' }, categorieRegistre: 'PRIMAIRE' }).code).toBe('TECHNIQUE');
  });
});
