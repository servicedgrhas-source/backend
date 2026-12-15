import { nettoyerEtablissement } from './texte';

describe('nettoyerEtablissement', () => {
  it('remet en lettres une école qu’Excel a changée en date', () => {
    expect(nettoyerEtablissement(new Date(Date.UTC(1968, 6, 31)))).toBe(
      '31 JUILLET 1968',
    );
    expect(nettoyerEtablissement('1977-03-18')).toBe('18 MARS 1977');
    expect(nettoyerEtablissement('1963-08-15T00:00:00.000Z')).toBe(
      '15 AOÛT 1963',
    );
  });
  it('laisse les vrais noms tels quels', () => {
    expect(nettoyerEtablissement('  EP 5 FÉVRIER 1979   A ')).toBe(
      'EP 5 FÉVRIER 1979 A',
    );
    expect(nettoyerEtablissement('15 AOUT 1963')).toBe('15 AOUT 1963');
    expect(nettoyerEtablissement('')).toBeNull();
    expect(nettoyerEtablissement(null)).toBeNull();
  });
});
