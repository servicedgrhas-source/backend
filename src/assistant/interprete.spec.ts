import { JEU } from './jeu-essai';
import {
  consigne,
  lireReponse,
  parleDeMatiere,
  politesse,
  SCHEMA,
} from './interprete';
import { lireDemande, questionsPretes } from './catalogue';
import { masquer } from './masque';

const DEPS = new Set(Array.from({ length: 15 }, (_, i) => i + 1));
const NOMS = new Set([
  'ZZTESTNOM',
  'ZZPRENOM',
  'BLANCHE',
  'ROSE',
  'POOL',
  'NIARI',
  'JUSTE',
]);
const LIEUX = new Set(['NIARI', 'POOL', 'POINTE', 'NOIRE', 'CUVETTE', 'OUEST']);
const m = (q: string) => masquer(q, NOMS, LIEUX);

describe('Ce qui part vers l’IA : jamais une personne', () => {
  it('une question sur les chiffres part telle quelle', () => {
    for (const q of [
      'Combien de fonctionnaires dans le Niari ?',
      'Combien de départs à la retraite en 2027, par département ?',
      'Quelles écoles n’ont aucun agent en Cuvette-Ouest ?',
      ...questionsPretes().map((x) => x.texte),
    ])
      expect(m(q)).toEqual({ texte: q, masques: 0, personne: false });
  });
  it('un nom de nos bases est remplacé, quelle que soit l’écriture', () => {
    for (const q of [
      'Où travaille Zztestnom Zzprénom ?',
      'où travaille zztestnom zzprenom',
      'OÙ TRAVAILLE ZZTESTNOM ZZPRENOM ?',
    ]) {
      const r = m(q);
      expect(r.texte).not.toMatch(/zz/i);
      expect(r.personne).toBe(true);
    }
  });
  it('un nom propre inconnu de nos bases est remplacé aussi', () => {
    const r = m('Combien de temps reste Yyinconnu Wwautre avant la retraite ?');
    expect(r.texte).not.toMatch(/inconnu|autre/i);
    expect(r.personne).toBe(true);
  });
  it('matricule, téléphone, adresse et date de naissance', () => {
    const r = m(
      'L’agent 123456A, tél. 06 612 34 56 78 ou 066123456, a@b.cg, né le 05/03/1990 ou 1990-03-05',
    );
    expect(r.texte).not.toMatch(/123456|612|1990|@/);
    expect(r.masques).toBeGreaterThanOrEqual(5);
  });
  it('une année et un âge restent', () => {
    expect(m('retraites de 2027 à 2031, agents de plus de 55 ans').texte).toBe(
      'retraites de 2027 à 2031, agents de plus de 55 ans',
    );
  });
  it('un mot courant qui est aussi un nom, hors vocabulaire, est remplacé (prudence)', () => {
    expect(m('combien de rose').texte).toBe('combien de [nom]');
  });
});

describe('Le choix de l’IA est contrôlé', () => {
  const bon = {
    elements: [{ mots: 'fonctionnaires', exprime_par: 'statut' }],
    tout_exprime: true,
    motif: 'AUCUN',
    calcul: 'AGENTS',
    criteres: [{ code: 'statut', valeur: 'FONCTIONNAIRE' }],
    par: 'departement',
    proches: [],
  };
  it('un bon choix passe', () => {
    expect(lireReponse(bon, DEPS)).toEqual({
      compris: true,
      calcul: 'AGENTS',
      valeurs: { statut: 'FONCTIONNAIRE' },
      par: 'departement',
    });
  });
  it('tout écart donne « pas compris », jamais un chiffre', () => {
    const ecarts: unknown[] = [
      null,
      'texte',
      {},
      { ...bon, calcul: 'SQL' },
      { ...bon, calcul: 'AUCUN' },
      { ...bon, tout_exprime: false },
      { ...bon, tout_exprime: 'true' },
      { ...bon, elements: [{ mots: 'de maths', exprime_par: 'Rien' }] },
      { ...bon, elements: undefined },
      { ...bon, criteres: [{ code: 'statut', valeur: 'MINISTRE' }] },
      { ...bon, criteres: [{ code: 'departement', valeur: '99' }] },
      // Deux valeurs pour un critère qui n'en prend qu'une
      {
        ...bon,
        criteres: [
          ...bon.criteres,
          { code: 'genre', valeur: 'F' },
          { code: 'genre', valeur: 'M' },
        ],
      },
      { ...bon, criteres: [{ code: 'nom', valeur: 'X' }] },
      { ...bon, criteres: 'statut' },
      { ...bon, par: 'matricule' },
      { ...bon, motif: 'INCONNU' },
    ];
    for (const e of ecarts) expect(lireReponse(e, DEPS).compris).toBe(false);
  });
  it('plusieurs valeurs : l’une ou l’autre, une ligne pour chacune (05/12/2026)', () => {
    expect(
      lireReponse(
        {
          ...bon,
          criteres: [
            { code: 'statut', valeur: 'COMMUNAUTAIRE' },
            { code: 'statut', valeur: 'CONTRACTUEL' },
            { code: 'departement', valeur: '1' },
            { code: 'departement', valeur: '7' },
          ],
          par: '',
        },
        DEPS,
      ),
    ).toEqual({
      compris: true,
      calcul: 'AGENTS',
      valeurs: { statut: 'COMMUNAUTAIRE,CONTRACTUEL', departement: '1,7' },
      par: 'statut',
    });
  });
  it('les questions proches sont bornées', () => {
    expect(
      lireReponse(
        {
          ...bon,
          motif: 'HORS_CATALOGUE',
          proches: [0, 0, 999, -1, 'x', 2, 3, 4],
        },
        DEPS,
      ),
    ).toEqual({ compris: false, motif: 'HORS_CATALOGUE', proches: [0, 2, 3] });
  });
  it('la consigne cite tous les calculs et ne contient aucune donnée', () => {
    const t = consigne([{ id: 10, nom: 'Niari' }]);
    for (const c of SCHEMA.properties.calcul.enum)
      if (c !== 'AUCUN') expect(t).toContain(`- ${c} :`);
    expect(t).toBe(consigne([{ id: 10, nom: 'Niari' }]));
  });
  it('une matière est reconnue sans l’IA', () => {
    expect(parleDeMatiere('Combien de profs de maths au Pool ?')).toBe(true);
    expect(parleDeMatiere('Quels lycées sans philosophie ?')).toBe(true);
    expect(parleDeMatiere('Combien d’agents à Pointe-Noire ?')).toBe(false);
  });
});

describe('Jeu de 66 questions', () => {
  it('chaque réponse attendue est une demande permise', () => {
    expect(JEU).toHaveLength(66);
    expect(new Set(JEU.map((x) => x.q)).size).toBe(66);
    for (const x of JEU)
      if (x.calcul)
        expect(() =>
          lireDemande(
            x.calcul!,
            { ...x.valeurs, ...(x.par ? { par: x.par } : {}) },
            DEPS,
          ),
        ).not.toThrow();
  });
  it('aucune question du jeu n’est abîmée par le masque', () => {
    for (const x of JEU.filter((y) => y.calcul))
      expect(masquer(x.q, NOMS, LIEUX_TOUS).texte).toBe(x.q);
  });
});

const LIEUX_TOUS = new Set(
  'BOUENZA BRAZZAVILLE CONGO OUBANGUI CUVETTE OUEST DJOUE LEFINI KOUILOU LEKOUMOU LIKOUALA NIARI NKENI ALIMA PLATEAUX POINTE NOIRE POOL SANGHA'.split(
    ' ',
  ),
);

describe('Salutations : SIRHAS répond sans l’IA (05/12/2026)', () => {
  it('reconnaît bonjour et merci, pas une vraie question', () => {
    expect(politesse('Bonjour')).toBe('SALUT');
    expect(politesse('bonjour SIRHAS !')).toBe('SALUT');
    expect(politesse('Ça va ?')).toBe('SALUT');
    expect(politesse('Merci beaucoup')).toBe('MERCI');
    expect(politesse('Bonjour, combien d’agents ?')).toBeNull();
    expect(politesse('Combien de femmes ?')).toBeNull();
  });
});

describe('Fautes de frappe (05/12/2026)', () => {
  const noms = new Set(['DEE', 'ELLA', 'MOUANDA', 'JEAN', 'NGOMA']);
  it('un mot de nom tapé à la place d’un mot courant est remplacé par ce mot', () => {
    const m = masquer('Essaie dee faire ça par département', noms, new Set());
    expect(m.texte).toBe('Essaie de faire ça par département');
    expect(m.personne).toBe(false);
    expect(masquer('comme ella ?', noms, new Set()).texte).toBe('comme elle ?');
  });
  it('un vrai nom reste caché', () => {
    expect(masquer('Où travaille Jean MOUANDA ?', noms, new Set()).texte).toBe(
      'Où travaille [nom] ?',
    );
    expect(masquer('combien de ngoma ici', noms, new Set()).texte).toBe(
      'combien de [nom] ici',
    );
  });
});
