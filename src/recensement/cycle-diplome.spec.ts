import { ECRITURES_DEFAUT, REGLES_DIPLOMES } from '../common/referentiels';
import { configDefaut } from './configuration';
import {
  cycleApresDiplome,
  cycleDuDiplome,
  cyclesDesDiplomes,
  memeDiplome,
  suivreDiplome,
} from './cycle-diplome';
import { deduire } from './valeurs';

/** Le cycle du diplôme professionnel actuel : proposé d'après la table, toujours modifiable (28/12/2026). */
const table = REGLES_DIPLOMES.map((r) => ({
  cycle: r.cycle,
  ecritures: ECRITURES_DEFAUT[r.code],
}));
const cycles = cyclesDesDiplomes(table);
const de = (diplome: unknown) => cycleDuDiplome(cycles, diplome);

describe('Cycle du diplôme', () => {
  it('suit la table des diplômes, quelle que soit la façon de l’écrire', () => {
    expect(
      ['CAPES', 'Licence', 'LICENCE ES LETTRES', 'CAP_CEG', 'Maîtrise'].map(de),
    ).toEqual(['LYCEE', 'COLLEGE', 'COLLEGE', 'COLLEGE', 'LYCEE']);
    expect(['BAC A4', 'bepc', 'Permis de conduire'].map(de)).toEqual([
      'PRIMAIRE',
      'PRESCOLAIRE',
      'ADMINISTRATION',
    ]);
  });

  it('CFEEN : primaire ou préscolaire, à choisir ; précisé, il dit le sien', () => {
    expect(['CFEEN', 'CFEN', 'CFEEN CAP'].map(de)).toEqual([null, null, null]);
    expect(
      ['CFEEN primaire', 'CFEEN-Préscolaire', 'CFEEN PRESCO'].map(de),
    ).toEqual(['PRIMAIRE', 'PRESCOLAIRE', 'PRESCOLAIRE']);
  });

  it('un diplôme que la table ne connaît pas se choisit', () => {
    expect(['CAPEL', 'DOCTORAT', '', null, undefined].map(de)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('un diplôme ajouté à la table pour un autre cycle ne retire pas le sien au premier', () => {
    const plus = cyclesDesDiplomes([
      ...table,
      { cycle: 'LYCEE', ecritures: ['Licence professionnelle'] },
    ]);
    expect(cycleDuDiplome(plus, 'Licence')).toBe('COLLEGE');
    expect(cycleDuDiplome(plus, 'LICENCE PROFESSIONNELLE ANGLAIS')).toBe(
      'LYCEE',
    );
  });

  it('un autre diplôme : le cycle suit ; le même, mieux écrit : le cycle choisi reste', () => {
    const apres = (a: unknown, b: unknown, actuel: unknown) =>
      cycleApresDiplome(cycles, a, b, actuel);
    expect(apres('', 'CAPES', '')).toBe('LYCEE');
    expect(apres('CAPES', 'Licence', 'LYCEE')).toBe('COLLEGE');
    expect(apres('Licence', 'Licence d’anglais', 'LYCEE')).toBe('LYCEE');
    expect(apres('CAPES', 'CFEEN', 'LYCEE')).toBe('');
    expect(apres('CFEEN', 'CFEEN préscolaire', 'PRIMAIRE')).toBe('PRESCOLAIRE');
    expect(apres('CAPES', '', 'LYCEE')).toBe('');
    // « Autre (à écrire) » : lettre après lettre
    let cycle = '';
    let avant = '';
    for (const lettres of ['L', 'Lic', 'Licence', 'Licence de droit']) {
      cycle = apres(avant, lettres, cycle);
      avant = lettres;
    }
    expect(cycle).toBe('COLLEGE');
  });

  it('une fiche qui change de diplôme sans dire son cycle n’en garde pas l’ancien', () => {
    const fiche = { DIPLOME_PRO: 'CAPES', CYCLE_DIPLOME: 'LYCEE' };
    const suivie = (diplome?: string) => {
      const d: Record<string, unknown> = { ...fiche, DIPLOME_PRO: diplome };
      suivreDiplome(cycles, fiche, d);
      return d.CYCLE_DIPLOME;
    };
    expect(suivie('LICENCE')).toBe('COLLEGE');
    expect(suivie('CFEEN')).toBeUndefined();
    expect(suivie(undefined)).toBeUndefined();
    // Rien n'a changé : un cycle choisi à la main reste
    const main = { DIPLOME_PRO: 'CAPES', CYCLE_DIPLOME: 'COLLEGE' };
    suivreDiplome(cycles, { ...main }, main);
    expect(main.CYCLE_DIPLOME).toBe('COLLEGE');
  });

  it('reconnaît le même diplôme sur deux fiches', () => {
    expect(memeDiplome(cycles, 'LICENCE', 'Licence ès lettres')).toBe(true);
    expect(memeDiplome(cycles, 'CFEEN', 'CAPES')).toBe(false);
    expect(memeDiplome(cycles, 'BEP', 'BEPC')).toBe(false);
    expect(memeDiplome(cycles, undefined, 'CAPES')).toBe(true);
  });

  it('se remplit tout seul dans une fiche, sans remplacer un cycle choisi', () => {
    const c = configDefaut();
    const remplir = (d: Record<string, unknown>) => {
      deduire(c, d, cycles);
      return d.CYCLE_DIPLOME;
    };
    expect(remplir({ DIPLOME_PRO: 'CAPES' })).toBe('LYCEE');
    expect(remplir({ DIPLOME_PRO: 'CAPES', CYCLE_DIPLOME: 'COLLEGE' })).toBe(
      'COLLEGE',
    );
    expect(remplir({ DIPLOME_PRO: 'CFEEN' })).toBeUndefined();
    expect(remplir({})).toBeUndefined();
    // Le cycle où il travaille ne bouge pas
    const d = { DIPLOME_PRO: 'CAPES', CYCLE: 'ADMINISTRATION' };
    deduire(c, d, cycles);
    expect(d.CYCLE).toBe('ADMINISTRATION');
  });
});
