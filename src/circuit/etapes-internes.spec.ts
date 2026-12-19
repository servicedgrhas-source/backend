import { unitesDesEtapes } from './etapes-internes';

const u = (
  id: number,
  type: string,
  sigle: string,
  parentId: number | null,
  actif = true,
) => ({ id, type, sigle, parentId, actif });
const ORGANIGRAMME = [
  u(1, 'DGRHAS', 'DGRHAS', null),
  u(4, 'DIRECTION_DGRHAS', 'DFC', 1),
  u(2, 'DIRECTION_DGRHAS', 'DRSC', 1),
  u(40, 'BUREAU_DGRHAS', 'BS', 4),
  u(6, 'BUREAU_DGRHAS', 'BS', 2),
  u(5, 'SERVICE_DGRHAS', 'SR', 2),
  u(12, 'BUREAU_DGRHAS', 'BCRP', 5),
  u(99, 'BUREAU', 'BS', 50),
];

describe('Étapes internes d’un circuit écrit en sigles', () => {
  it('prend le Bureau du Secrétariat de la direction suivante, pas celui d’une autre', () => {
    expect(
      unitesDesEtapes(['BS', 'DRSC', 'DGRHAS'], ORGANIGRAMME).map((x) => x.id),
    ).toEqual([6, 2, 1]);
    expect(
      unitesDesEtapes(['BS', 'DFC', 'DGRHAS'], ORGANIGRAMME).map((x) => x.id),
    ).toEqual([40, 4, 1]);
  });
  it('garde l’ordre et passe un sigle absent ou une unité retirée', () => {
    expect(
      unitesDesEtapes(['BCRP', 'SR', 'DRSC', 'DGRHAS'], ORGANIGRAMME).map(
        (x) => x.id,
      ),
    ).toEqual([12, 5, 2, 1]);
    expect(
      unitesDesEtapes(
        ['BC', 'SR', 'DRSC'],
        ORGANIGRAMME.map((x) => (x.id === 5 ? { ...x, actif: false } : x)),
      ).map((x) => x.id),
    ).toEqual([2]);
  });
});
