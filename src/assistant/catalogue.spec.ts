import { criteresDe, retraiteValide } from '../recensement/criteres-agents';
import { grouper, replier, trier } from './assistant.service';
import {
  CALCULS,
  CRITERES,
  DemandeRefusee,
  lireDemande,
  phraseComprise,
  questionsPretes,
} from './catalogue';

const DEPS = new Set([1, 6]);
const nom = (id: number) => ({ 1: 'Niari', 6: 'Kouilou' })[id] ?? '?';

describe('Catalogue des calculs : seules les valeurs écrites passent', () => {
  it('chaque question prête est une demande permise', () => {
    for (const q of questionsPretes())
      expect(() => lireDemande(q.calcul, q.valeurs ?? {}, DEPS)).not.toThrow();
  });

  it('chaque calcul ne cite que des critères qui existent, et sa répartition par défaut aussi', () => {
    for (const x of CALCULS) {
      for (const k of x.criteres)
        expect(CRITERES.some((y) => y.code === k)).toBe(true);
      if (x.parDefaut)
        expect(x.par.some((p) => p.code === x.parDefaut)).toBe(true);
    }
  });

  it('ce qui sort du catalogue est refusé, jamais ignoré', () => {
    const refus: [string, Record<string, unknown>][] = [
      ['SUPPRIMER', {}],
      ['AGENTS', { statut: 'MINISTRE' }],
      ['AGENTS', { departement: '99' }],
      ['AGENTS', { departement: "1' OR 1=1" }],
      ['AGENTS', { specialite: 'MATHS' }],
      ['AGENTS', { nom: 'X' }],
      ['AGENTS', { par: 'nomComplet' }],
      ['AGENTS', { statut: ['FONCTIONNAIRE', 'VOLONTAIRE'] }],
      ['AGENTS', { ageMin: '60', ageMax: '30' }],
      ['AGENTS', { ageMin: '-5' }],
      ['ECOLES', { genre: 'F' }],
      ['RETRAITES', { retraite: '2031-2027' }],
      ['PAIEMENT', { mois: '2026-13' }],
    ];
    for (const [code, q] of refus)
      expect(() => lireDemande(code, q, DEPS)).toThrow(DemandeRefusee);
  });

  it('une case vide ne compte pas', () => {
    const d = lireDemande('AGENTS', { statut: '', genre: 'F' }, DEPS);
    expect(d.valeurs).toEqual({ genre: 'F' });
    expect(d.par).toBe('statut');
  });

  it('« J’ai compris » dit tout ce qui est compté', () => {
    const d = lireDemande(
      'AGENTS',
      { statut: 'FONCTIONNAIRE', departement: '1', ageMin: '50', par: 'genre' },
      DEPS,
    );
    expect(phraseComprise(d, nom)).toBe(
      'Compter les agents · Type d’agent : Fonctionnaires · Département : Niari · Âge, à partir de : 50 ans · présenté par : genre',
    );
    const r = lireDemande('RETRAITES', { retraite: '2027-2031' }, DEPS);
    expect(phraseComprise(r, nom)).toContain(
      'Départ à la retraite : de 2027 à 2031',
    );
  });
});

describe('Critères de la liste du personnel', () => {
  it('une valeur inconnue dans l’adresse est ignorée', () => {
    expect(
      criteresDe({ genre: 'Z', categorie: 'II', ageMin: 'abc', retraite: 'x' }),
    ).toEqual(expect.objectContaining({ categorie: 'II' }));
    expect(criteresDe({ genre: 'Z' }).genre).toBeUndefined();
    expect(criteresDe({ retraite: "2027'; DROP" }).retraite).toBeUndefined();
  });
  it('les années de retraite', () => {
    expect(retraiteValide('2027')).toBe(true);
    expect(retraiteValide('2027-2031')).toBe(true);
    expect(retraiteValide('DEPASSE')).toBe(true);
    expect(retraiteValide('2031-2027')).toBe(false);
    expect(retraiteValide('1999')).toBe(false);
  });
});

describe('Ordre des lignes', () => {
  it('les départements dans leur ordre, « pas indiqué » à la fin', () => {
    const d = lireDemande('AGENTS', { par: 'departement' }, DEPS);
    const l = [
      { cle: 'INCONNU', libelle: '?', n: 9 },
      { cle: '1', libelle: 'Niari', n: 3 },
      { cle: '6', libelle: 'Kouilou', n: 5 },
    ];
    const rang = new Map([
      ['6', 0],
      ['1', 1],
    ]);
    expect(trier(l, d, rang).map((x) => x.cle)).toEqual(['6', '1', 'INCONNU']);
  });
  it('compte par clé', () => {
    expect(grouper(['a', 'b', 'a'], (x) => x)).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
  });
});

describe('SIRHAS, questions du 05/12/2026', () => {
  it('plus de 150 questions, toutes différentes', () => {
    const l = questionsPretes();
    expect(l.length).toBeGreaterThan(150);
    expect(new Set(l.map((q) => q.texte)).size).toBe(l.length);
  });

  it('la paie : cycle et département permis, le reste refusé', () => {
    const d = lireDemande(
      'PAIEMENT',
      { population: 'COMMUNAUTAIRE', bourse: 'PRIMAIRE', par: 'departement' },
      DEPS,
    );
    expect(d.valeurs).toEqual({
      population: 'COMMUNAUTAIRE',
      bourse: 'PRIMAIRE',
    });
    for (const q of [
      { bourse: 'UNIVERSITE' },
      { par: 'nomComplet' },
      { typePersonnel: 'ENSEIGNANT' },
    ])
      expect(() => lireDemande('PAIEMENT', q, DEPS)).toThrow(DemandeRefusee);
    expect(() =>
      lireDemande('AGENTS', { typePersonnel: 'MINISTRE' }, DEPS),
    ).toThrow(DemandeRefusee);
  });

  it('les écritures libres : 25 gardées, les autres réunies, « pas écrit » à part', () => {
    const lignes = Array.from({ length: 40 }, (_, i) => ({
      cle: `G${i}`,
      libelle: `G${i}`,
      n: 100 - i,
    }));
    const r = replier([
      ...lignes,
      { cle: 'INCONNU', libelle: 'Pas écrit', n: 7 },
    ]);
    expect(r).toHaveLength(27);
    expect(r[25]).toMatchObject({
      cle: 'AUTRES',
      n: lignes.slice(25).reduce((s, l) => s + l.n, 0),
    });
    expect(r[26].cle).toBe('INCONNU');
  });
});
