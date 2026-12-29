import { configDefaut, mettreAJour } from './configuration';
import { evaluer } from './valeurs';

/** 30/12/2026 : la prise de service « actuelle » et la toute première. Aucune personne réelle. */
const c = configDefaut();
const champ = (code: string) => c.champs.find((x) => x.code === code)!;
const piece = (code: string) => c.pieces.find((x) => x.code === code)!;

describe('La toute première prise de service', () => {
  it('la question suit la prise de service actuelle, puis sa date et son scan', () => {
    const codes = c.champs.map((x) => x.code);
    const i = codes.indexOf('DATE_PRISE_SERVICE');
    expect(codes.slice(i, i + 3)).toEqual([
      'DATE_PRISE_SERVICE',
      'PREMIERE_PRISE_SERVICE',
      'DATE_PREMIERE_PRISE_SERVICE',
    ]);
    expect(champ('DATE_PRISE_SERVICE').libelle).toBe(
      'Date de prise de service actuelle',
    );
    expect(piece('PRISE_SERVICE').libelle).toBe('Prise de service actuelle');
    expect(piece('PREMIERE_PRISE_SERVICE')).toMatchObject({
      exigeePour: [],
      si: { champ: 'PREMIERE_PRISE_SERVICE', valeurs: ['NON'] },
    });
  });

  it('elle se demande aux fonctionnaires et aux contractuels ; sa date n’est jamais exigée', () => {
    const manque = (statut: string, d: Record<string, unknown> = {}) =>
      evaluer(c, statut, d, {}).champs.filter((x) => x.includes('PREMIERE'));
    for (const s of ['FONCTIONNAIRE', 'CONTRACTUEL'])
      expect(manque(s)).toEqual(['PREMIERE_PRISE_SERVICE']);
    for (const s of ['VOLONTAIRE', 'COMMUNAUTAIRE'])
      expect(manque(s)).toEqual([]);
    expect(manque('FONCTIONNAIRE', { PREMIERE_PRISE_SERVICE: 'NON' })).toEqual(
      [],
    );
    expect(
      manque('FONCTIONNAIRE', { STATUT_ACTIVITE: 'A_LA_DISPOSITION' }),
    ).toEqual([]);
  });

  it('une configuration d’avant reçoit les nouveaux noms et la question, une seule fois', () => {
    const avant = {
      ...c,
      revision: 17,
      champs: c.champs
        .filter((x) => !x.code.includes('PREMIERE_PRISE'))
        .map((x) =>
          x.code === 'DATE_PRISE_SERVICE'
            ? { ...x, libelle: 'Date de prise de service', entetes: [] }
            : x,
        ),
      pieces: c.pieces
        .filter((x) => x.code !== 'PREMIERE_PRISE_SERVICE')
        .map((x) =>
          x.code === 'PRISE_SERVICE'
            ? { ...x, libelle: 'Prise de service' }
            : x,
        ),
    };
    const m = mettreAJour(avant, 17);
    expect(m.champs.map((x) => x.code)).toEqual(c.champs.map((x) => x.code));
    expect(m.pieces.map((x) => x.code)).toEqual(c.pieces.map((x) => x.code));
    const date = m.champs.find((x) => x.code === 'DATE_PRISE_SERVICE')!;
    expect(date.libelle).toBe('Date de prise de service actuelle');
    // Les fichiers Excel d'avant sont toujours reconnus
    expect(date.entetes).toContain('DATE DE PRISE DE SERVICE');
    expect(m.pieces.find((x) => x.code === 'PRISE_SERVICE')!.libelle).toBe(
      'Prise de service actuelle',
    );
    // Un nom choisi par le DG reste le sien
    const choisi = avant.champs.map((x) =>
      x.code === 'DATE_PRISE_SERVICE' ? { ...x, libelle: 'Arrivé le' } : x,
    );
    expect(
      mettreAJour({ ...avant, champs: choisi }, 17).champs.find(
        (x) => x.code === 'DATE_PRISE_SERVICE',
      )!.libelle,
    ).toBe('Arrivé le');
  });
});
