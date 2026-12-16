import { configDefaut } from './configuration';
import { listesDeChoixTerrain, sansDoublons } from './listes-terrain';
import { lireValeur } from './valeurs';

describe('Recensement : listes de choix et matricule (16/12/2026)', () => {
  it('le matricule solde est mis en majuscules', () => {
    const ch = configDefaut().champs.find((x) => x.code === 'MATRICULE_SOLDE')!;
    expect(lireValeur(ch, ' 179407z ').valeur).toBe('179407Z');
  });
  it('une valeur écrite deux fois ne fait qu’une ligne', () => {
    expect(
      sansDoublons([
        { valeur: 'S.V.T', libelle: 'S.V.T' },
        { valeur: 'SVT', libelle: 'SVT' },
      ]),
    ).toHaveLength(1);
  });
  it('grades officiels d’abord, spécialités, « Enseignant » en tête', async () => {
    const l = await listesDeChoixTerrain((x) =>
      Promise.resolve(
        x === 'GRADE_OFFICIEL'
          ? [
              {
                valeur: 'Professeur des CEG',
                libelle: 'Professeur des CEG',
                detail: 'PCEG · catégorie I',
              },
            ]
          : x === 'GRADE_ECRIT'
            ? ['PROFESSEUR CEG', 'PCEG', 'INSTITUTEUR PRINCIPAL'].map((v) => ({
                valeur: v,
                libelle: v,
              }))
            : x === 'POSTE'
              ? ['Ministre', 'Enseignant'].map((v) => ({
                  valeur: v,
                  libelle: v,
                }))
              : [],
      ),
    );
    expect(l.GRADE.map((x) => x.valeur)).toEqual([
      'Professeur des CEG',
      'INSTITUTEUR PRINCIPAL',
    ]);
    const sp = l.SPECIALITE.map((x) => x.valeur);
    for (const v of [
      'Mathématiques',
      'Préscolaire',
      'Administration',
      'Administration scolaire',
    ])
      expect(sp).toContain(v);
    expect(
      l.SPECIALITE.find((x) => x.valeur === 'Sciences de la vie et de la terre')
        ?.detail,
    ).toContain('SVT');
    expect(l.FONCTION[0].valeur).toBe('Enseignant');
  });
});
