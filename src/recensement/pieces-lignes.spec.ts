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
  it('frères et sœurs : ce qu’ils ont en commun ne fait pas passer l’acte de l’un à l’autre', () => {
    const f = (NOM: string, NAISSANCE: string) => ({
      NOM,
      NAISSANCE,
      PERE: 'P',
      MERE: 'M',
      A_CHARGE: 'OUI',
      SEXE: 'F',
      LIEU_NAISSANCE: 'Dolisie',
    });
    const [x, y, z] = [
      f('A', '2010-01-01'),
      f('B', '2012-02-02'),
      f('C', '2015-03-03'),
    ];
    expect(suite([x, y], [y, z])).toEqual([null, 1]);
    // le sexe et le lieu ajoutés à une fiche d'avant : l'acte reste devant l'enfant
    expect(suite([e('A'), y], [{ ...e('A'), SEXE: 'F' }, y])).toEqual([1, 2]);
  });
  it('le téléphone a vu retirer puis ajouter : l’ancienne pièce ne passe pas à la nouvelle ligne', () => {
    const dit = (
      a: Record<string, unknown>[],
      b: Record<string, unknown>[],
      sur: number,
      restent: number[],
    ) => {
      const s = lignesSuivies(a, b, { sur, restent });
      return a.map((_, i) => s.get(i + 1));
    };
    expect(suite([un], [deux])).toEqual([1]); // sans lui : une correction
    expect(dit([un], [deux], 1, [])).toEqual([null]);
    expect(dit([un, deux], [deux, trois], 2, [2])).toEqual([null, 1]);
    // une ligne toute réécrite garde sa pièce
    expect(dit([un, deux], [trois, deux], 2, [1, 2])).toEqual([1, 2]);
    // la fiche a changé entre-temps au serveur, ou un envoi abîmé : on retrouve les lignes soi-même
    expect(dit([un, deux], [deux], 3, [3])).toEqual([null, 1]);
    expect(dit([un, deux], [deux], 2, [2, 1])).toEqual([null, 1]);
    expect(dit([un], [un], 1, [1, 2])).toEqual([1]);
  });
});
