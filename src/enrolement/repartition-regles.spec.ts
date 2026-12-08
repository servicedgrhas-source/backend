import { NOTES_CIBLES, noteEnrolementDe } from './enrolement.service';
import { RepartitionPlacesSpecialiteLycee1794030000000 } from '../migrations/1794030000000-RepartitionPlacesSpecialiteLycee';
import {
  AUTRES_MATIERES,
  PASSES_PROPOSITION,
  changementsDuBrouillon,
  comparerCandidats,
  decouperValeur,
  departementOccupe,
  matiereEnseignee,
  placerDansBrouillon,
  valeurCycleMatiere,
  cycleDeLaFiche,
} from './repartition-regles';

describe('Répartition : matière enseignée', () => {
  it('ramène les écritures des fichiers à une seule matière', () => {
    for (const [ecrit, attendu] of [
      ['H.G', 'Histoire-Géo'],
      ['H,G', 'Histoire-Géo'],
      ['Histoire-Géo.', 'Histoire-Géo'],
      ['S,V,T', 'SVT'],
      ['Sciences de la vie et de la terre', 'SVT'],
      ['P.C', 'Sciences-Physiques'],
      ['Sciences-Physique', 'Sciences-Physiques'],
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

describe('Répartition : départements déjà retenus', () => {
  const retenuA2 = { id: 'a', departementRetenuId: 2 };
  const sansDep = { id: 'b', departementRetenuId: null };
  const dansNote = { id: 'c', departementRetenuId: 5, noteId: 'n1' };

  it('compte le département déjà retenu, sauf si le brouillon le change', () => {
    expect(departementOccupe({}, retenuA2)).toBe(2);
    expect(departementOccupe({}, sansDep)).toBeNull();
    expect(departementOccupe({ a: 7 }, retenuA2)).toBe(7);
    expect(departementOccupe({ a: 0 }, retenuA2)).toBeNull();
    expect(departementOccupe({ c: 9 }, dansNote)).toBe(5);
  });

  it('note seulement ce qui change ; revenir au département retenu efface la ligne', () => {
    const p: Record<string, number> = {};
    placerDansBrouillon(p, retenuA2, 2);
    expect(p).toEqual({});
    placerDansBrouillon(p, retenuA2, 7);
    placerDansBrouillon(p, sansDep, 3);
    expect(p).toEqual({ a: 7, b: 3 });
    placerDansBrouillon(p, retenuA2, null);
    placerDansBrouillon(p, sansDep, null);
    expect(p).toEqual({ a: 0 });
    placerDansBrouillon(p, retenuA2, 2);
    expect(p).toEqual({});
  });

  it('ne valide que les vrais changements', () => {
    const p = { a: 2, b: 3, c: 1, x: 4 };
    expect(
      changementsDuBrouillon(p, [retenuA2, sansDep, dansNote]).map((e) => e.id),
    ).toEqual(['b']);
  });
});

describe('Répartition : reprise des places tapées par spécialité', () => {
  it('range les places par spécialité dans les lignes du lycée, sans écraser', async () => {
    const quotas: Record<string, number> = {
      'SPECIALITE|2|PHILO': 5,
      'SPECIALITE|2|HISTOIRE-GEO': 4,
      'SPECIALITE|3|PHYS-CHIMIE': 1,
      'SPECIALITE|3|MATHS': 2,
      'SPECIALITE|4|GEOLOGIE': 1,
      'SPECIALITE|5|FRANCAIS': 1,
      'CYCLE|5|Lycée · Français': 3,
      'CYCLE|2|Collège': 13,
    };
    let ecrit: Record<string, number> | null = null;
    const q = {
      query: (sql: string, params?: unknown[]) => {
        if (sql.startsWith('SELECT'))
          return Promise.resolve([{ id: 1, quotas }]);
        ecrit = JSON.parse(String(params?.[0])) as Record<string, number>;
        return Promise.resolve([]);
      },
    };
    await new RepartitionPlacesSpecialiteLycee1794030000000().up(q as never);
    expect(ecrit).toEqual({
      'CYCLE|2|Lycée · Philo': 5,
      'CYCLE|2|Lycée · Histoire-Géo': 4,
      'CYCLE|3|Lycée · Phys-Chimie': 1,
      'CYCLE|3|Lycée · Maths': 2,
      'SPECIALITE|4|GEOLOGIE': 1,
      'SPECIALITE|5|FRANCAIS': 1,
      'CYCLE|5|Lycée · Français': 3,
      'CYCLE|2|Collège': 13,
    });
  });
});

describe('cycle sur la fiche : celui de la note de la personne', () => {
  it('suit la règle des notes (noteEnrolementDe)', () => {
    const cas: [Parameters<typeof cycleDeLaFiche>[0], string | null][] = [
      [
        { diplome: 'CFEEN', cycle: 'Primaire', specialite: 'Préscolaire' },
        'Préscolaire',
      ],
      [
        { diplome: 'CFEEN', cycle: 'Primaire', specialite: 'Primaire' },
        'Primaire',
      ],
      [
        { diplome: 'BET', cycle: 'Préscolaire', specialite: 'Prescolaire' },
        'Préscolaire',
      ],
      [{ diplome: 'LICENCE', cycle: 'Lycée', specialite: 'Anglais' }, 'Lycée'],
      [
        { diplome: 'LICENCE', cycle: 'Collège', specialite: 'Anglais' },
        'Collège',
      ],
      [
        { diplome: 'MASTER', cycle: 'Lycée', specialite: 'Philosophie' },
        'Lycée',
      ],
      [{ diplome: 'DEMA', cycle: 'Collège', specialite: 'Musique' }, 'Collège'],
      // Note choisie à la main : elle l'emporte, comme dans les notes
      [
        {
          diplome: 'CFEEN',
          cycle: 'Primaire',
          specialite: 'Préscolaire',
          noteForcee: 'CFEEN',
        },
        'Primaire',
      ],
      [
        {
          diplome: 'CFEEN',
          cycle: 'Primaire',
          specialite: 'Primaire',
          noteForcee: 'LICENCE',
        },
        'Collège',
      ],
    ];
    for (const [e, attendu] of cas) {
      expect(cycleDeLaFiche(e)).toBe(attendu);
      const note = noteEnrolementDe(e);
      expect(NOTES_CIBLES.find((n) => n.note === note)?.cycle).toBe(attendu);
    }
  });
});
