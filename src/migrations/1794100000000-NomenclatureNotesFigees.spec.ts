import { corrigerContenuFige } from './1794100000000-NomenclatureNotesFigees';

describe('Texte figé des notes : nomenclature (08/12/2026)', () => {
  const note = {
    entete: { lieu: 'Brazzaville', lignes: ['MINISTERE'] },
    introduction: 'Les enseignants finalistes dont les noms et prénoms suivent,',
    sections: [
      {
        titre: 'XI- DEPARTEMENT DU NKÉNI-ALIMA',
        lignes: [
          { n: 1, nom: 'X', lieu: 'Kigoue', specialite: 'Sciences-Physiques' },
          { n: 2, nom: 'Y', lieu: 'Okia', specialite: 'Histoire-Géographie' },
        ],
      },
      { titre: 'VI- DEPARTEMENT DU DJOUÉ-LÉFINI', lignes: [] },
      { titre: 'III- DEPARTEMENT DU CONGO-OUBANGUI', lignes: [] },
      { titre: 'X- DEPARTEMENT DU NIARI', lignes: [] },
      { titre: 'XIV- DEPARTEMENT DU POOL', lignes: [] },
    ],
    mentions: ['LIRE (département du Nkéni-Alima) :'],
  };

  it('corrige les trois départements, les lieux et les spécialités, et rien d’autre', () => {
    const c = corrigerContenuFige(note, 'ENROLEMENT') as typeof note;
    expect(c.sections.map((s) => s.titre)).toEqual([
      'XI- DEPARTEMENT DE NKÉNI-ALIMA',
      'VI- DEPARTEMENT DE DJOUÉ-LÉFINI',
      'III- DEPARTEMENT DE CONGO-OUBANGUI',
      'X- DEPARTEMENT DU NIARI',
      'XIV- DEPARTEMENT DU POOL',
    ]);
    expect(c.sections[0].lignes).toEqual([
      { n: 1, nom: 'X', lieu: 'Kingoué', specialite: 'Sciences physiques' },
      { n: 2, nom: 'Y', lieu: 'Okia', specialite: 'Histoire-Géographie' },
    ]);
    expect(c.mentions).toEqual(['LIRE (département de Nkéni-Alima) :']);
    expect(c.entete).toEqual(note.entete);
    expect(c.introduction).toBe(note.introduction);
  });

  it('les autres notes : seulement l’article (« DEPARTEMENT SCOLAIRE DU … » aussi)', () => {
    const n = {
      sections: [
        { titre: 'XI- DEPARTEMENT SCOLAIRE DU NKENI-ALIMA', lignes: [{ lieu: 'Kigoue' }] },
        { titre: 'XI- DEPARTEMENT SCOLAIRE : NKENI-ALIMA', lignes: [] },
      ],
    };
    const c = corrigerContenuFige(n, 'NOMINATION') as typeof n;
    expect(c.sections[0].titre).toBe('XI- DEPARTEMENT SCOLAIRE DE NKENI-ALIMA');
    expect(c.sections[0].lignes).toEqual([{ lieu: 'Kigoue' }]);
    expect(c.sections[1].titre).toBe('XI- DEPARTEMENT SCOLAIRE : NKENI-ALIMA');
  });

  it('rien à changer → le même objet (la note n’est pas réécrite)', () => {
    const n = { sections: [{ titre: 'X- DEPARTEMENT DU NIARI', lignes: [{ lieu: 'Dolisie' }] }] };
    expect(corrigerContenuFige(n, 'ENROLEMENT')).toBe(n);
    expect(corrigerContenuFige(null, 'ENROLEMENT')).toBeNull();
  });
});
