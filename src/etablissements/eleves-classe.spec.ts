import {
  etatEleves,
  normeDuCycle,
  pourcentEleves,
  refusNorme,
} from './eleves-classe';

describe('Élèves par classe : déficit, normal ou pléthore, face à la norme du cycle', () => {
  it('au-dessus de la norme : pléthore', () => {
    expect(etatEleves(46, 45)).toBe('TROP');
    expect(etatEleves(120, 45)).toBe('TROP');
  });

  it('juste la norme (70 sur 70) : normal', () => {
    expect(etatEleves(70, 70)).toBe('NORMAL');
    expect(pourcentEleves(70, 70)).toBe(0);
  });

  it('en dessous de la norme : déficit, dès un élève de moins, zéro compris', () => {
    expect(etatEleves(44, 45)).toBe('PEU');
    expect(etatEleves(32, 45)).toBe('PEU');
    expect(etatEleves(0, 45)).toBe('PEU');
  });

  it('l’écart en % de la norme, à deux décimales', () => {
    expect(pourcentEleves(32, 45)).toBe(28.89);
    expect(pourcentEleves(60, 45)).toBe(33.33);
    expect(pourcentEleves(75, 50)).toBe(50);
    expect(pourcentEleves(90, 30)).toBe(200);
    expect(pourcentEleves(299, 300)).toBe(0.33);
    expect(pourcentEleves(0, 45)).toBe(100);
  });

  it('sans nombre d’élèves : à renseigner, jamais supposé', () => {
    expect(etatEleves(null, 45)).toBe('A_RENSEIGNER');
    expect(etatEleves(undefined, 45)).toBe('A_RENSEIGNER');
    expect(pourcentEleves(null, 45)).toBeNull();
  });

  it('cycle sans norme : rien n’est dit', () => {
    expect(etatEleves(200, null)).toBeNull();
    expect(etatEleves(null, null)).toBeNull();
    expect(pourcentEleves(200, null)).toBeNull();
  });

  it('lit la norme du cycle ; vide ou illisible : pas de norme', () => {
    expect(normeDuCycle({ elevesMax: 45 })).toBe(45);
    expect(normeDuCycle({ elevesMax: '45', elevesPeu: 23 })).toBe(45);
    for (const elevesMax of ['', null, undefined, 'x', 0, 45.5])
      expect(normeDuCycle({ elevesMax })).toBeNull();
    expect(normeDuCycle(null)).toBeNull();
  });

  it('refuse une norme qui ne tient pas debout, avec la cause', () => {
    expect(refusNorme({ elevesMax: 50 })).toBeNull();
    expect(refusNorme({})).toBeNull();
    expect(refusNorme({ elevesMax: '' })).toBeNull();
    // (l'ancien « peu d'élèves » resté dans la base ne bloque pas une norme plus petite)
    expect(refusNorme({ elevesMax: 20, elevesPeu: 23 })).toBeNull();
    expect(refusNorme({ elevesMax: 45.5 })).toContain('nombre entier');
    expect(refusNorme({ elevesMax: 900 })).toContain('entre 1 et 300');
  });
});
