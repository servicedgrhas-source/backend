import { lignesSuivies } from './pieces-lignes';

const e = (NOM: string, DATE: string | null = null) => ({ NOM, DATE });
const suite = (
  a: Record<string, unknown>[],
  b: Record<string, unknown>[],
): (number | null | undefined)[] => {
  const s = lignesSuivies(a, b);
  return a.map((_, i) => s.get(i + 1));
};

describe('pièces d’une ligne de tableau', () => {
  const [un, deux, trois] = [
    e('A', '2010-01-01'),
    e('B', '2012-02-02'),
    e('C'),
  ];
  it('une ligne retirée : les suivantes remontent avec leur pièce', () => {
    expect(suite([un, deux, trois], [deux, trois])).toEqual([null, 1, 2]);
    expect(suite([un, deux, trois], [un, trois])).toEqual([1, null, 2]);
  });
  it('une ligne corrigée garde sa pièce', () => {
    expect(suite([un, deux], [un, e('B CORRIGÉ', '2012-02-02')])).toEqual([
      1, 2,
    ]);
    expect(suite([e('A')], [e('AB')])).toEqual([1]);
    expect(suite([un, deux], [e('B', '2013-03-03')])).toEqual([null, 1]);
  });
  it('une ligne ajoutée ou déplacée : chacune garde la sienne', () => {
    expect(suite([un, deux], [trois, un, deux])).toEqual([2, 3]);
    expect(suite([un, deux], [deux, un])).toEqual([2, 1]);
    expect(suite([un], [un, un])).toEqual([1]);
    expect(suite([un, deux], [])).toEqual([null, null]);
  });
});
