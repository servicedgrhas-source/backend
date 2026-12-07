import {
  AUTRES_MATIERES,
  PASSES_PROPOSITION,
  comparerCandidats,
  decouperValeur,
  matiereEnseignee,
  valeurCycleMatiere,
} from './repartition-regles';

describe('Répartition : matière enseignée', () => {
  it('ramène les écritures des fichiers à une seule matière', () => {
    for (const [ecrit, attendu] of [
      ['H.G', 'Histoire-Géo'],
      ['H,G', 'Histoire-Géo'],
      ['Histoire-Géo.', 'Histoire-Géo'],
      ['S,V,T', 'SVT'],
      ['Sciences de la vie et de la terre', 'SVT'],
      ['P.C', 'Phys-Chimie'],
      ['Sciences-Physique', 'Phys-Chimie'],
      ['Mathématiques', 'Maths'],
      ['Arts-Plastique', 'Dessin'],
      ['Art Plastiques', 'Dessin'],
      ['Éducation musicale', 'Musique'],
      ['Lettres modernes', 'Français'],
      ['E,P,S', 'EPS'],
      ['Espagnole', 'Espagnol'],
      ['Philosophie', 'Philo'],
    ])
      expect(matiereEnseignee(ecrit)).toBe(attendu);
  });

  it('range le reste dans « Autres matières »', () => {
    expect(matiereEnseignee('Géologie')).toBe(AUTRES_MATIERES);
    expect(matiereEnseignee('STATISTIQUE')).toBe(AUTRES_MATIERES);
    expect(matiereEnseignee(null)).toBe(AUTRES_MATIERES);
  });

  it('ne détaille la matière qu’au collège et au lycée', () => {
    expect(valeurCycleMatiere('Collège', 'H.G')).toBe('Collège · Histoire-Géo');
    expect(valeurCycleMatiere('Lycée', 'Philosophie')).toBe('Lycée · Philo');
    expect(valeurCycleMatiere('Primaire', 'Primaire')).toBe('Primaire');
    expect(valeurCycleMatiere(null, 'Français')).toBe('Sans cycle');
    expect(decouperValeur('Collège · Français')).toEqual({
      cycle: 'Collège',
      matiere: 'Français',
    });
    expect(decouperValeur('Primaire')).toEqual({
      cycle: 'Primaire',
      matiere: null,
    });
  });
});

describe('Répartition : ordre et proposition', () => {
  it('propose les origines privilégiées d’abord, choix par choix', () => {
    expect(PASSES_PROPOSITION).toEqual([
      { privilegie: true, rang: 1 },
      { privilegie: true, rang: 2 },
      { privilegie: true, rang: 3 },
      { privilegie: false, rang: 1 },
      { privilegie: false, rang: 2 },
      { privilegie: false, rang: 3 },
    ]);
  });

  it('range une case : placés ici, demandeurs (privilégiés puis choix), puis les autres', () => {
    const c = (
      id: string,
      souhaits: number[],
      privilegie = false,
      promotion = '2020',
    ) => ({ id, departementsSouhaites: souhaits, privilegie, promotion });
    const liste = [
      c('pasDemande', [5]),
      c('pasDemandePrivilegie', [5], true),
      c('troisieme', [5, 6, 2]),
      c('premierRecent', [2], false, '2024'),
      c('premierAncien', [2], false, '2016'),
      c('deuxiemePrivilegie', [5, 2], true),
      c('dejaIci', [7]),
    ];
    const ordre = liste
      .sort(comparerCandidats(2, (id) => (id === 'dejaIci' ? 2 : null)))
      .map((x) => x.id);
    expect(ordre).toEqual([
      'dejaIci',
      'deuxiemePrivilegie',
      'premierAncien',
      'premierRecent',
      'troisieme',
      'pasDemandePrivilegie',
      'pasDemande',
    ]);
  });
});
