import { etatEleves, limitesDuCycle, refusLimites } from './eleves-classe';

describe('Élèves par classe : trop (pléthore), peu, normal', () => {
  const primaire = { max: 50, peu: 25 };

  it('au-delà de la limite du cycle : trop d’élèves', () => {
    expect(etatEleves(51, primaire)).toBe('TROP');
    expect(etatEleves(120, primaire)).toBe('TROP');
  });

  it('la limite elle-même est encore normale', () => {
    expect(etatEleves(50, primaire)).toBe('NORMAL');
    expect(etatEleves(25, primaire)).toBe('NORMAL');
  });

  it('en dessous du second nombre : peu d’élèves, zéro compris', () => {
    expect(etatEleves(24, primaire)).toBe('PEU');
    expect(etatEleves(0, primaire)).toBe('PEU');
  });

  it('sans nombre d’élèves : à renseigner, jamais supposé', () => {
    expect(etatEleves(null, primaire)).toBe('A_RENSEIGNER');
    expect(etatEleves(undefined, primaire)).toBe('A_RENSEIGNER');
  });

  it('cycle sans limite : rien n’est dit', () => {
    expect(etatEleves(200, { max: null, peu: null })).toBeNull();
    expect(etatEleves(null, { max: null, peu: null })).toBeNull();
  });

  it('une seule des deux limites suffit', () => {
    expect(etatEleves(60, { max: 50, peu: null })).toBe('TROP');
    expect(etatEleves(3, { max: 50, peu: null })).toBe('NORMAL');
    expect(etatEleves(3, { max: null, peu: 10 })).toBe('PEU');
  });

  it('lit les limites du cycle ; vides ou illisibles : pas de limite', () => {
    expect(limitesDuCycle({ elevesMax: 45, elevesPeu: '23' })).toEqual({
      max: 45,
      peu: 23,
    });
    expect(limitesDuCycle({ elevesMax: '', elevesPeu: null })).toEqual({
      max: null,
      peu: null,
    });
    expect(limitesDuCycle({ elevesMax: 'x', elevesPeu: 0 })).toEqual({
      max: null,
      peu: null,
    });
    expect(limitesDuCycle(null)).toEqual({ max: null, peu: null });
  });

  it('refuse des limites qui ne tiennent pas debout, avec la cause', () => {
    expect(refusLimites({ elevesMax: 50, elevesPeu: 25 })).toBeNull();
    expect(refusLimites({})).toBeNull();
    expect(refusLimites({ elevesMax: null, elevesPeu: '' })).toBeNull();
    expect(refusLimites({ elevesMax: 20, elevesPeu: 25 })).toContain(
      'plus petit que la limite',
    );
    expect(refusLimites({ elevesMax: 45.5 })).toContain('nombre entier');
    expect(refusLimites({ elevesPeu: 900 })).toContain('entre 1 et 300');
  });
});
