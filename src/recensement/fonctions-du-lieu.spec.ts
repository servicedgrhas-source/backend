import { posteResponsable, TYPES_STRUCTURE } from '../circuit/catalogue';
import { estUnTitre, FONCTIONS_PAR_LIEU } from './fonctions-du-lieu';
import { typeDuTexte } from './types-personnel';

describe('Fonctions proposées selon le lieu de travail (19/12/2026)', () => {
  it('chaque type de structure a sa liste, la plus courante d’abord', () => {
    for (const type of Object.keys(TYPES_STRUCTURE)) {
      expect([type, FONCTIONS_PAR_LIEU[type]?.length > 3]).toEqual([
        type,
        true,
      ]);
    }
    expect(FONCTIONS_PAR_LIEU.BUREAU_DGRHAS[0]).toBe('Collaborateur');
    expect(FONCTIONS_PAR_LIEU['ETABLISSEMENT:LYCEE'].slice(0, 3)).toEqual([
      'Enseignant',
      'Directeur des études',
      'Censeur',
    ]);
  });
  it('chaque fonction proposée donne un type de personnel, et n’est écrite qu’une fois', () => {
    for (const [lieu, liste] of Object.entries(FONCTIONS_PAR_LIEU)) {
      expect([lieu, new Set(liste).size]).toEqual([lieu, liste.length]);
      for (const f of liste)
        expect([lieu, f, !!typeDuTexte(f)]).toEqual([lieu, f, true]);
    }
    // Le titre du chef aussi, dans tous les types et cycles
    for (const type of Object.keys(TYPES_STRUCTURE))
      for (const cycle of [
        null,
        'PRESCOLAIRE',
        'PRIMAIRE',
        'COLLEGE',
        'LYCEE',
        'ALPHABETISATION',
      ]) {
        const t = posteResponsable({ type, cycle });
        expect([type, cycle, t, !!typeDuTexte(t)]).toEqual([
          type,
          cycle,
          t,
          true,
        ]);
      }
  });
  it('économe, surveillant, secrétaire d’une école : pas des enseignants', () => {
    for (const f of ['Économe', 'Surveillant', 'Intendant', 'Secrétaire'])
      expect(typeDuTexte(f)).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Informaticien')).toBe('TECHNIQUE');
    expect(typeDuTexte('Responsable de centre')).toBe('ADMINISTRATIF');
  });
  it('un titre de chef n’est pas un métier', () => {
    for (const t of [
      'Chef de Bureau',
      'Directeur(trice) d’école primaire',
      'Ministre',
      'Surveillant Général',
      'Collaborateur',
    ])
      expect([t, estUnTitre(t)]).toEqual([t, true]);
    for (const t of ['Enseignant', 'Secrétaire', 'Surveillant', 'Économe'])
      expect([t, estUnTitre(t)]).toEqual([t, false]);
  });
});
