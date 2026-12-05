/**
 * Catalogue des calculs (01/12/2026) : tout ce que le système sait répondre au DG. Aujourd'hui on
 * choisit la question sur la page ; demain l'IA choisira dans cette même liste. Elle ne pourra rien
 * demander d'autre : `lireDemande` refuse tout calcul, critère ou valeur qui n'est pas écrit ici.
 */
import { TYPES_PERSONNEL } from '../recensement/types-personnel';

export type CodeCalcul =
  | 'AGENTS'
  | 'RETRAITES'
  | 'ECOLES'
  | 'STRUCTURES'
  | 'REGISTRE'
  | 'PAIEMENT'
  | 'ENROLEMENT'
  | 'MUTATIONS'
  | 'NOMINATIONS'
  | 'PRESTATIONS'
  | 'NOTES'
  | 'QUALITE';

export interface Choix {
  code: string;
  libelle: string;
}
export interface Critere {
  code: string;
  libelle: string;
  /** departement : un des départements ; age : un nombre ; retraite : une année ; annee, mois : donnés par la base. */
  type: 'choix' | 'departement' | 'age' | 'retraite' | 'annee' | 'mois';
  choix?: Choix[];
}

/**
 * Critères qui acceptent plusieurs valeurs à la fois, « A,B » = A ou B (05/12/2026 : « les
 * communautaires et contractuels de la Bouenza et du Kouilou »). Seulement des valeurs qui ne se
 * recouvrent pas : chaque fiche n'en a qu'une, le total reste juste.
 */
export const CRITERES_PLUSIEURS = new Set([
  'statut',
  'departement',
  'categorie',
  'cycle',
  'lieu',
  'typePersonnel',
  'typeStructure',
  'population',
  'bourse',
  'etatDossier',
  'etatPrestation',
  'module',
  'statutNote',
]);
/** Calculs qui ne savent pas encore prendre plusieurs valeurs (filtrés hors de la base). */
const CALCULS_UNE_VALEUR = new Set(['MUTATIONS', 'QUALITE']);
export const PLUSIEURS_MAX = 8;
/** « A,B » → [A, B] */
export const valeursDe = (v: string) => v.split(',');
export interface Calcul {
  code: CodeCalcul;
  libelle: string;
  /** Ce qui est compté (« agents », « écoles »…). */
  unite: string;
  criteres: string[];
  par: Choix[];
  /** Répartition quand rien n'est demandé. */
  parDefaut?: string;
  /** La page du système où se trouvent ces données. */
  page: { href: string; libelle: string };
  /** La réponse donne aussi une somme d'argent (bourses payées). */
  montant?: boolean;
}

const c = (code: string, libelle: string): Choix => ({ code, libelle });

export const CYCLES: Choix[] = [
  c('PRESCOLAIRE', 'Préscolaire'),
  c('PRIMAIRE', 'Primaire'),
  c('COLLEGE', 'Collège'),
  c('LYCEE', 'Lycée'),
  c('ALPHABETISATION', 'Alphabétisation'),
];
export const STATUTS: Choix[] = [
  c('FONCTIONNAIRE', 'Fonctionnaires'),
  c('CONTRACTUEL', 'Contractuels'),
  c('VOLONTAIRE', 'Volontaires'),
  c('COMMUNAUTAIRE', 'Communautaires'),
];

/** Catégorie de bourse (configuration de l'enrôlement) : le cycle où la personne sert, qui fixe le montant. */
export const BOURSES: Choix[] = [
  c('PRESCOLAIRE', 'Préscolaire'),
  c('PRIMAIRE', 'Primaire'),
  c('COLLEGE', 'Collège'),
  c('LYCEE', 'Lycée'),
  c('ALPHABETISATION', 'Alphabétisation'),
  c('POST_ALPHA', 'Post-alphabétisation'),
  c('BEAUX_ARTS', 'Beaux-arts'),
  c('ADMINISTRATION', 'Administration'),
  c('INCONNU', 'Sans catégorie'),
];

export const CRITERES: Critere[] = [
  { code: 'statut', libelle: 'Type d’agent', type: 'choix', choix: STATUTS },
  { code: 'departement', libelle: 'Département', type: 'departement' },
  {
    code: 'genre',
    libelle: 'Genre',
    type: 'choix',
    choix: [c('M', 'Hommes'), c('F', 'Femmes'), c('INCONNU', 'Pas écrit')],
  },
  {
    code: 'categorie',
    libelle: 'Catégorie',
    type: 'choix',
    choix: [
      c('I', 'Catégorie I'),
      c('II', 'Catégorie II'),
      c('III', 'Catégorie III'),
      c('HORS_CATEGORIE', 'Hors catégorie'),
      c('INCONNU', 'Pas écrite'),
    ],
  },
  { code: 'cycle', libelle: 'Cycle', type: 'choix', choix: CYCLES },
  {
    code: 'lieu',
    libelle: 'Lieu de service',
    type: 'choix',
    choix: [
      c('ECOLE', 'Écoles'),
      c('INSPECTION', 'Inspections'),
      c('DDEPPSA', 'Directions départementales (DDEPPSA)'),
      c('ADMINISTRATION', 'Directions, services et bureaux'),
      c('INCONNU', 'Sans structure'),
    ],
  },
  { code: 'ageMin', libelle: 'Âge, à partir de', type: 'age' },
  { code: 'ageMax', libelle: 'Âge, jusqu’à', type: 'age' },
  {
    code: 'age',
    libelle: 'Date de naissance',
    type: 'choix',
    choix: [c('INCONNU', 'Pas écrite ou impossible')],
  },
  {
    code: 'matricule',
    libelle: 'Matricule solde',
    type: 'choix',
    choix: [c('SANS', 'Sans matricule'), c('AVEC', 'Avec matricule')],
  },
  { code: 'retraite', libelle: 'Départ à la retraite', type: 'retraite' },
  {
    code: 'condition',
    libelle: 'Écoles à compter',
    type: 'choix',
    choix: [
      c('SANS_AGENT', 'Sans aucun agent'),
      c('SANS_FC', 'Sans fonctionnaire ni contractuel'),
      c('MOINS_3', 'Moins de 3 fonctionnaires ou contractuels'),
      c('AU_MOINS_3', 'Au moins 3 fonctionnaires ou contractuels'),
      c(
        'SEULEMENT_VC',
        'Tenues seulement par des volontaires ou communautaires',
      ),
      c(
        'MAJORITE_VC',
        'Plus de volontaires et communautaires que de fonctionnaires et contractuels',
      ),
      c('SANS_DIRECTEUR', 'Sans directeur ou chef d’établissement enregistré'),
    ],
  },
  {
    code: 'typeStructure',
    libelle: 'Type de structure',
    type: 'choix',
    choix: [
      c('INSPECTIONS', 'Inspections'),
      c('DDEPPSA', 'Directions départementales (DDEPPSA)'),
      c('SERVICES', 'Services centraux'),
      c('SERVICES_DEPARTEMENTAUX', 'Services départementaux'),
      c('BUREAUX', 'Bureaux'),
      c('DIRECTIONS', 'Directions, cabinet, organismes'),
    ],
  },
  {
    code: 'responsable',
    libelle: 'Responsable',
    type: 'choix',
    choix: [c('SANS', 'Pas renseigné'), c('AVEC', 'Renseigné')],
  },
  {
    code: 'population',
    libelle: 'Volontaires ou communautaires',
    type: 'choix',
    choix: [
      c('VOLONTAIRE', 'Volontaires'),
      c('COMMUNAUTAIRE', 'Communautaires'),
    ],
  },
  {
    code: 'situation',
    libelle: 'Situation au registre',
    type: 'choix',
    choix: [c('EN_POSTE', 'En poste'), c('SORTI', 'Sortis')],
  },
  { code: 'mois', libelle: 'Mois', type: 'mois' },
  {
    code: 'etatDossier',
    libelle: 'Dossiers',
    type: 'choix',
    choix: [
      c('RETENU', 'Retenus'),
      c('NON_RETENU', 'Non retenus'),
      c('A_CONTROLER', 'À contrôler'),
      c('CONTROLE', 'Contrôlés, à décider'),
    ],
  },
  {
    code: 'decision',
    libelle: 'Décision',
    type: 'choix',
    choix: [
      c('EN_COURS', 'En cours'),
      c('ACCORDEE', 'Accordées'),
      c('REJETEE', 'Rejetées'),
      c('EN_INSTANCE', 'En instance'),
    ],
  },
  { code: 'annee', libelle: 'Année', type: 'annee' },
  {
    code: 'typePersonnel',
    libelle: 'Type de personnel',
    type: 'choix',
    choix: TYPES_PERSONNEL.map((t) => c(t.code, t.libelle)),
  },
  {
    code: 'specialite',
    libelle: 'Spécialité',
    type: 'choix',
    choix: [c('ECRITE', 'Écrite'), c('INCONNU', 'Pas écrite')],
  },
  {
    code: 'bourse',
    libelle: 'Cycle (catégorie de bourse)',
    type: 'choix',
    choix: BOURSES,
  },
  {
    code: 'etatPrestation',
    libelle: 'État de la demande',
    type: 'choix',
    choix: [
      c('EN_COURS', 'En cours'),
      c('ACCORDEE', 'Accordées'),
      c('REJETEE', 'Rejetées'),
      c('EN_INSTANCE', 'En instance'),
      c('RETIREE', 'Retirées'),
    ],
  },
  {
    code: 'attente',
    libelle: 'En attente depuis',
    type: 'choix',
    choix: [c('PLUS_30', 'Plus de 30 jours'), c('PLUS_90', 'Plus de 90 jours')],
  },
  {
    code: 'module',
    libelle: 'Notes de',
    type: 'choix',
    choix: [
      c('AFFECTATION', 'Affectation'),
      c('MUTATION', 'Mutation'),
      c('NOMINATION', 'Nomination'),
      c('ENROLEMENT', 'Enrôlement'),
    ],
  },
  {
    code: 'statutNote',
    libelle: 'Où en est la note',
    type: 'choix',
    choix: [
      c('BROUILLON', 'En préparation'),
      c('SOUMISE', 'Soumise au DG'),
      c('VALIDEE', 'Validée, à signer'),
      c('SIGNEE', 'Signée'),
    ],
  },
];

const TRANCHE = c('age', 'Tranche d’âge');
const DEP = c('departement', 'Département');
const CYC = c('cycle', 'Cycle');

export const CALCULS: Calcul[] = [
  {
    code: 'AGENTS',
    libelle: 'Compter les agents',
    unite: 'agents',
    criteres: [
      'statut',
      'typePersonnel',
      'departement',
      'genre',
      'categorie',
      'cycle',
      'lieu',
      'ageMin',
      'ageMax',
      'age',
      'matricule',
      'specialite',
    ],
    par: [
      c('statut', 'Type d’agent'),
      c('typePersonnel', 'Type de personnel'),
      DEP,
      c('genre', 'Genre'),
      c('categorie', 'Catégorie'),
      TRANCHE,
      c('lieu', 'Lieu de service'),
      c('cycle', 'Cycle de l’école'),
      c('grade', 'Grade (tel qu’écrit)'),
      c('diplome', 'Diplôme professionnel (tel qu’écrit)'),
      c('specialite', 'Spécialité (telle qu’écrite)'),
      c('anciennete', 'Années de service'),
    ],
    parDefaut: 'statut',
    page: { href: '/personnel/agents', libelle: 'Base du personnel' },
  },
  {
    code: 'RETRAITES',
    libelle: 'Départs à la retraite',
    unite: 'agents',
    criteres: [
      'retraite',
      'statut',
      'typePersonnel',
      'departement',
      'categorie',
      'genre',
      'cycle',
      'lieu',
    ],
    par: [
      c('retraite', 'Année de départ'),
      DEP,
      c('categorie', 'Catégorie'),
      c('typePersonnel', 'Type de personnel'),
      c('cycle', 'Cycle de l’école'),
      c('genre', 'Genre'),
      c('lieu', 'Lieu de service'),
      c('statut', 'Type d’agent'),
    ],
    parDefaut: 'retraite',
    page: { href: '/personnel/agents', libelle: 'Base du personnel' },
  },
  {
    code: 'ECOLES',
    libelle: 'Compter les écoles',
    unite: 'écoles',
    criteres: ['condition', 'departement', 'cycle'],
    par: [CYC, DEP, c('typeLocalite', 'Commune ou district')],
    parDefaut: 'cycle',
    page: { href: '/ecoles', libelle: 'Structures scolaires' },
  },
  {
    code: 'STRUCTURES',
    libelle: 'Compter les structures administratives',
    unite: 'structures',
    criteres: ['typeStructure', 'responsable', 'departement'],
    par: [c('typeStructure', 'Type de structure'), DEP],
    parDefaut: 'typeStructure',
    page: { href: '/structures', libelle: 'Structures administratives' },
  },
  {
    code: 'REGISTRE',
    libelle: 'Volontaires et communautaires au registre',
    unite: 'personnes',
    criteres: ['population', 'situation', 'bourse', 'genre', 'departement'],
    par: [
      c('population', 'Volontaires ou communautaires'),
      DEP,
      c('bourse', 'Cycle (catégorie de bourse)'),
      c('genre', 'Genre'),
      c('vague', 'Vague d’arrivée'),
      c('situation', 'En poste ou sortis'),
      c('motif', 'Motif de sortie'),
    ],
    parDefaut: 'population',
    page: {
      href: '/enrolement/volontaires',
      libelle: 'Volontaires et communautaires',
    },
  },
  {
    code: 'PAIEMENT',
    libelle: 'Payés sur l’état de paiement, et montant',
    unite: 'personnes payées',
    criteres: ['mois', 'population', 'bourse', 'departement'],
    par: [
      c('population', 'Volontaires ou communautaires'),
      c('bourse', 'Cycle (catégorie de bourse)'),
      DEP,
      c('mois', 'Mois'),
    ],
    parDefaut: 'population',
    page: { href: '/enrolement/bourse', libelle: 'Paiement mensuel' },
    montant: true,
  },
  {
    code: 'ENROLEMENT',
    libelle: 'Dossiers d’enrôlement',
    unite: 'dossiers',
    criteres: ['annee', 'etatDossier', 'departement', 'cycle'],
    par: [
      c('etatDossier', 'État du dossier'),
      DEP,
      CYC,
      c('diplome', 'Diplôme (tel qu’écrit)'),
      c('specialite', 'Spécialité (telle qu’écrite)'),
    ],
    parDefaut: 'etatDossier',
    page: {
      href: '/enrolement/statistiques',
      libelle: 'Statistiques de l’enrôlement',
    },
  },
  {
    code: 'MUTATIONS',
    libelle: 'Demandes de mutation',
    unite: 'demandes',
    criteres: ['decision', 'departement'],
    par: [
      c('decision', 'Décision'),
      c('type', 'Motif de la mutation'),
      c('origine', 'Département d’origine'),
      c('sollicite', 'Département demandé'),
      c('solde', 'Gagnés ou perdus par département'),
    ],
    parDefaut: 'decision',
    page: { href: '/mutations', libelle: 'Demandes de mutation' },
  },
  {
    code: 'NOMINATIONS',
    libelle: 'Nominations',
    unite: 'nominations',
    criteres: ['annee', 'departement'],
    par: [c('categorie', 'Catégorie de poste'), DEP, c('statut', 'État')],
    parDefaut: 'categorie',
    page: { href: '/nominations', libelle: 'Nominations' },
  },
  {
    code: 'PRESTATIONS',
    libelle: 'Demandes de prestations',
    unite: 'demandes',
    criteres: ['etatPrestation', 'attente', 'departement'],
    par: [
      c('type', 'Démarche'),
      c('famille', 'Famille de démarches'),
      c('etatPrestation', 'État'),
      DEP,
      c('canal', 'Déposée au bureau ou sur le portail'),
    ],
    parDefaut: 'etatPrestation',
    page: { href: '/prestations', libelle: 'Suivi des prestations' },
  },
  {
    code: 'NOTES',
    libelle: 'Notes de service',
    unite: 'notes',
    criteres: ['module', 'statutNote', 'annee'],
    par: [
      c('module', 'Notes de'),
      c('statutNote', 'Où en est la note'),
      c('typeNote', 'Type de note'),
      c('annee', 'Année scolaire'),
    ],
    parDefaut: 'statutNote',
    page: { href: '/notes/affectation', libelle: 'Notes de service' },
  },
  {
    code: 'QUALITE',
    libelle: 'Qualité des fiches du personnel',
    unite: 'fiches',
    criteres: [],
    par: [],
    page: { href: '/personnel', libelle: 'Tableau de bord du personnel' },
  },
];

/** Une question toute prête : le calcul et les critères qu'elle veut dire. */
export interface QuestionPrete {
  theme: string;
  texte: string;
  calcul: CodeCalcul;
  valeurs?: Record<string, string>;
}

const anneeProchaine = () => new Date().getFullYear() + 1;

export function questionsPretes(): QuestionPrete[] {
  const a = anneeProchaine();
  const l: QuestionPrete[] = [];
  const q = (
    theme: string,
    texte: string,
    calcul: CodeCalcul,
    valeurs: Record<string, string> = {},
  ) => l.push({ theme, texte, calcul, valeurs });
  const cycles: [string, string, string][] = [
    ['PRESCOLAIRE', 'au préscolaire', 'du préscolaire'],
    ['PRIMAIRE', 'au primaire', 'du primaire'],
    ['COLLEGE', 'au collège', 'du collège'],
    ['LYCEE', 'au lycée', 'du lycée'],
  ];

  /* ------------------------------ Effectifs ------------------------------ */
  const E = 'Effectifs';
  q(E, 'Combien d’agents, par type ?', 'AGENTS', { par: 'statut' });
  q(E, 'Combien d’agents, par département ?', 'AGENTS', { par: 'departement' });
  q(E, 'Combien d’hommes et de femmes chez les fonctionnaires ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    par: 'genre',
  });
  q(E, 'Combien de fonctionnaires, par catégorie ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    par: 'categorie',
  });
  q(E, 'Combien de fonctionnaires, par tranche d’âge ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    par: 'age',
  });
  q(
    E,
    'Combien d’agents dans les écoles et dans l’administration ?',
    'AGENTS',
    {
      par: 'lieu',
    },
  );
  q(E, 'Combien d’hommes et de femmes dans tout le personnel ?', 'AGENTS', {
    par: 'genre',
  });
  q(
    E,
    'Combien d’agents, par type de personnel (enseignants, administratifs…) ?',
    'AGENTS',
    {
      par: 'typePersonnel',
    },
  );
  q(E, 'Combien d’enseignants, par cycle ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    par: 'cycle',
  });
  q(E, 'Combien d’enseignants, par département ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    par: 'departement',
  });
  q(E, 'Combien d’enseignants, par type d’agent ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    par: 'statut',
  });
  q(E, 'Combien d’enseignants fonctionnaires, par cycle ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    statut: 'FONCTIONNAIRE',
    par: 'cycle',
  });
  q(E, 'Combien de femmes enseignantes, par cycle ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    genre: 'F',
    par: 'cycle',
  });
  q(E, 'Combien de personnels administratifs, par département ?', 'AGENTS', {
    typePersonnel: 'ADMINISTRATIF',
    par: 'departement',
  });
  q(E, 'Combien de personnels d’inspection, par département ?', 'AGENTS', {
    typePersonnel: 'INSPECTION',
    par: 'departement',
  });
  q(
    E,
    'Combien de personnels de santé et social, par département ?',
    'AGENTS',
    {
      typePersonnel: 'SANTE_SOCIAL',
      par: 'departement',
    },
  );
  q(E, 'Combien de fonctionnaires, par département ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    par: 'departement',
  });
  q(E, 'Combien de contractuels, par département ?', 'AGENTS', {
    statut: 'CONTRACTUEL',
    par: 'departement',
  });
  q(E, 'Combien de contractuels, par catégorie ?', 'AGENTS', {
    statut: 'CONTRACTUEL',
    par: 'categorie',
  });
  q(E, 'Combien de fonctionnaires, par grade ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    par: 'grade',
  });
  q(E, 'Combien de contractuels, par grade ?', 'AGENTS', {
    statut: 'CONTRACTUEL',
    par: 'grade',
  });
  q(E, 'Quels diplômes professionnels ont les enseignants ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    par: 'diplome',
  });
  q(E, 'Quels diplômes ont les communautaires ?', 'AGENTS', {
    statut: 'COMMUNAUTAIRE',
    par: 'diplome',
  });
  q(E, 'Combien d’enseignants, par spécialité ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    par: 'specialite',
  });
  q(E, 'Quelles spécialités chez les enseignants du lycée ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    cycle: 'LYCEE',
    par: 'specialite',
  });
  q(E, 'Quelles spécialités chez les enseignants du collège ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    cycle: 'COLLEGE',
    par: 'specialite',
  });
  q(
    E,
    'Depuis combien d’années les fonctionnaires sont-ils en service ?',
    'AGENTS',
    {
      statut: 'FONCTIONNAIRE',
      par: 'anciennete',
    },
  );
  q(E, 'Combien d’enseignants ont moins de 30 ans, par cycle ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    ageMax: '29',
    par: 'cycle',
  });
  q(E, 'Combien d’agents ont 55 ans ou plus, par type ?', 'AGENTS', {
    ageMin: '55',
    par: 'statut',
  });
  q(E, 'Combien de communautaires, par tranche d’âge ?', 'AGENTS', {
    statut: 'COMMUNAUTAIRE',
    par: 'age',
  });
  for (const [cy, au] of cycles)
    q(E, `Combien d’agents ${au}, par type ?`, 'AGENTS', {
      cycle: cy,
      par: 'statut',
    });
  q(E, 'Combien d’agents en alphabétisation, par type ?', 'AGENTS', {
    cycle: 'ALPHABETISATION',
    par: 'statut',
  });
  q(E, 'Combien d’agents dans les inspections, par département ?', 'AGENTS', {
    lieu: 'INSPECTION',
    par: 'departement',
  });
  q(
    E,
    'Combien d’agents dans les directions, services et bureaux, par type ?',
    'AGENTS',
    {
      lieu: 'ADMINISTRATION',
      par: 'typePersonnel',
    },
  );
  q(E, 'Combien de volontaires dans les écoles, par cycle ?', 'AGENTS', {
    statut: 'VOLONTAIRE',
    par: 'cycle',
  });
  q(E, 'Combien de communautaires dans les écoles, par cycle ?', 'AGENTS', {
    statut: 'COMMUNAUTAIRE',
    par: 'cycle',
  });

  /* ------------------------------ Paie et budget ------------------------------ */
  const P = 'Paie et budget';
  q(
    P,
    'Combien de communautaires payés ce mois, et pour quel montant ?',
    'PAIEMENT',
    {
      population: 'COMMUNAUTAIRE',
      par: 'bourse',
    },
  );
  q(
    P,
    'Combien de volontaires payés ce mois, et pour quel montant ?',
    'PAIEMENT',
    {
      population: 'VOLONTAIRE',
      par: 'bourse',
    },
  );
  // Le primaire d'abord : c'est la question la plus posée (05/12/2026)
  for (const [cy, au] of [
    cycles[1],
    cycles[0],
    cycles[2],
    cycles[3],
    ['ALPHABETISATION', 'en alphabétisation', ''],
    ['POST_ALPHA', 'en post-alphabétisation', ''],
  ] as [string, string, string][])
    q(
      P,
      `Combien de communautaires payés ${au}, et leur budget ?`,
      'PAIEMENT',
      {
        population: 'COMMUNAUTAIRE',
        bourse: cy,
        par: 'departement',
      },
    );
  for (const [cy, au] of cycles)
    q(P, `Combien de volontaires payés ${au}, et leur budget ?`, 'PAIEMENT', {
      population: 'VOLONTAIRE',
      bourse: cy,
      par: 'departement',
    });
  q(
    P,
    'Combien de payés au primaire, volontaires et communautaires ensemble ?',
    'PAIEMENT',
    {
      bourse: 'PRIMAIRE',
      par: 'population',
    },
  );
  q(
    P,
    'Quel est le budget mensuel des bourses, par département ?',
    'PAIEMENT',
    {
      par: 'departement',
    },
  );
  q(P, 'Quel budget pour les communautaires, par département ?', 'PAIEMENT', {
    population: 'COMMUNAUTAIRE',
    par: 'departement',
  });
  q(P, 'Quel budget pour les volontaires, par département ?', 'PAIEMENT', {
    population: 'VOLONTAIRE',
    par: 'departement',
  });
  q(P, 'Quel budget par cycle (catégorie de bourse) ?', 'PAIEMENT', {
    par: 'bourse',
  });
  q(
    P,
    'Comment l’effectif payé et le budget évoluent-ils, mois après mois ?',
    'PAIEMENT',
    {
      par: 'mois',
    },
  );
  q(
    P,
    'Comment le budget des communautaires évolue-t-il, mois après mois ?',
    'PAIEMENT',
    {
      population: 'COMMUNAUTAIRE',
      par: 'mois',
    },
  );
  q(
    P,
    'Comment le budget des volontaires évolue-t-il, mois après mois ?',
    'PAIEMENT',
    {
      population: 'VOLONTAIRE',
      par: 'mois',
    },
  );

  /* ------------------------------ Volontaires et communautaires ------------------------------ */
  const V = 'Volontaires et communautaires';
  q(V, 'Combien sont en poste, par département ?', 'REGISTRE', {
    situation: 'EN_POSTE',
    par: 'departement',
  });
  q(V, 'Combien sont sortis, et pourquoi ?', 'REGISTRE', {
    situation: 'SORTI',
    par: 'motif',
  });
  q(V, 'Combien sur le dernier état de paiement ?', 'PAIEMENT', {
    par: 'population',
  });
  q(V, 'Comment l’effectif payé évolue-t-il ?', 'PAIEMENT', { par: 'mois' });
  for (const [pop, les] of [
    ['COMMUNAUTAIRE', 'communautaires'],
    ['VOLONTAIRE', 'volontaires'],
  ]) {
    q(V, `Combien de ${les} en poste, par cycle ?`, 'REGISTRE', {
      population: pop,
      situation: 'EN_POSTE',
      par: 'bourse',
    });
    q(V, `Combien de ${les} en poste, par département ?`, 'REGISTRE', {
      population: pop,
      situation: 'EN_POSTE',
      par: 'departement',
    });
    q(
      V,
      `Combien de femmes et d’hommes chez les ${les} en poste ?`,
      'REGISTRE',
      {
        population: pop,
        situation: 'EN_POSTE',
        par: 'genre',
      },
    );
    q(V, `Combien de ${les} sont sortis, et pourquoi ?`, 'REGISTRE', {
      population: pop,
      situation: 'SORTI',
      par: 'motif',
    });
    q(V, `Combien de ${les} sortis, par département ?`, 'REGISTRE', {
      population: pop,
      situation: 'SORTI',
      par: 'departement',
    });
  }
  q(V, 'Combien de volontaires en poste, par vague d’arrivée ?', 'REGISTRE', {
    population: 'VOLONTAIRE',
    situation: 'EN_POSTE',
    par: 'vague',
  });
  q(
    V,
    'Combien de communautaires en poste au primaire, par département ?',
    'REGISTRE',
    {
      population: 'COMMUNAUTAIRE',
      situation: 'EN_POSTE',
      bourse: 'PRIMAIRE',
      par: 'departement',
    },
  );
  q(
    V,
    'Combien de communautaires en poste en alphabétisation, par département ?',
    'REGISTRE',
    {
      population: 'COMMUNAUTAIRE',
      situation: 'EN_POSTE',
      bourse: 'ALPHABETISATION',
      par: 'departement',
    },
  );

  /* ------------------------------ Retraites ------------------------------ */
  const R = 'Retraites';
  q(
    R,
    `Combien de départs à la retraite en ${a}, par département ?`,
    'RETRAITES',
    {
      retraite: String(a),
      par: 'departement',
    },
  );
  q(R, `Combien de départs de ${a} à ${a + 4} ?`, 'RETRAITES', {
    retraite: `${a}-${a + 4}`,
    par: 'retraite',
  });
  q(R, 'Qui a dépassé l’âge de la retraite et compte encore ?', 'RETRAITES', {
    retraite: 'DEPASSE',
    par: 'departement',
  });
  q(
    R,
    `Combien d’enseignants partent à la retraite en ${a}, par cycle ?`,
    'RETRAITES',
    {
      retraite: String(a),
      typePersonnel: 'ENSEIGNANT',
      par: 'cycle',
    },
  );
  q(
    R,
    `Combien d’enseignants partent de ${a} à ${a + 4}, par année ?`,
    'RETRAITES',
    {
      retraite: `${a}-${a + 4}`,
      typePersonnel: 'ENSEIGNANT',
      par: 'retraite',
    },
  );
  for (const [cy, , du] of cycles.slice(1))
    q(
      R,
      `Combien d’enseignants ${du} partent de ${a} à ${a + 4} ?`,
      'RETRAITES',
      {
        retraite: `${a}-${a + 4}`,
        typePersonnel: 'ENSEIGNANT',
        cycle: cy,
        par: 'retraite',
      },
    );
  q(R, `Combien de départs en ${a}, par type de personnel ?`, 'RETRAITES', {
    retraite: String(a),
    par: 'typePersonnel',
  });
  q(R, `Combien de départs en ${a}, par catégorie ?`, 'RETRAITES', {
    retraite: String(a),
    par: 'categorie',
  });
  q(
    R,
    `Combien de départs en ${a}, dans les écoles et dans l’administration ?`,
    'RETRAITES',
    {
      retraite: String(a),
      par: 'lieu',
    },
  );
  q(
    R,
    `Combien de femmes partent à la retraite de ${a} à ${a + 4} ?`,
    'RETRAITES',
    {
      retraite: `${a}-${a + 4}`,
      genre: 'F',
      par: 'retraite',
    },
  );
  q(R, `Combien de contractuels partent de ${a} à ${a + 4} ?`, 'RETRAITES', {
    retraite: `${a}-${a + 4}`,
    statut: 'CONTRACTUEL',
    par: 'retraite',
  });
  q(R, 'Combien d’agents n’ont pas de date de départ connue ?', 'RETRAITES', {
    retraite: 'INCONNU',
    par: 'departement',
  });

  /* ------------------------------ Écoles et structures ------------------------------ */
  const S = 'Écoles et structures';
  q(S, 'Combien d’écoles, par cycle ?', 'ECOLES', { par: 'cycle' });
  q(S, 'Combien d’écoles, par département ?', 'ECOLES', { par: 'departement' });
  q(S, 'Quelles écoles n’ont aucun agent ?', 'ECOLES', {
    condition: 'SANS_AGENT',
    par: 'departement',
  });
  q(S, 'Quelles écoles n’ont ni fonctionnaire ni contractuel ?', 'ECOLES', {
    condition: 'SANS_FC',
    par: 'departement',
  });
  q(S, 'Quelles structures n’ont pas de responsable ?', 'STRUCTURES', {
    responsable: 'SANS',
    par: 'typeStructure',
  });
  q(
    S,
    'Quelles écoles ne tiennent que par des volontaires ou communautaires ?',
    'ECOLES',
    {
      condition: 'SEULEMENT_VC',
      par: 'departement',
    },
  );
  q(
    S,
    'Où les volontaires et communautaires sont-ils plus nombreux que les fonctionnaires ?',
    'ECOLES',
    {
      condition: 'MAJORITE_VC',
      par: 'cycle',
    },
  );
  q(
    S,
    'Quelles écoles ont moins de 3 fonctionnaires ou contractuels ?',
    'ECOLES',
    {
      condition: 'MOINS_3',
      par: 'departement',
    },
  );
  q(S, 'Combien d’écoles sans directeur enregistré, par cycle ?', 'ECOLES', {
    condition: 'SANS_DIRECTEUR',
    par: 'cycle',
  });
  q(S, 'Quelles écoles primaires n’ont aucun agent ?', 'ECOLES', {
    condition: 'SANS_AGENT',
    cycle: 'PRIMAIRE',
    par: 'departement',
  });
  for (const [cy, nom] of [
    ['PRESCOLAIRE', 'd’écoles préscolaires'],
    ['PRIMAIRE', 'd’écoles primaires'],
    ['COLLEGE', 'de collèges'],
    ['LYCEE', 'de lycées'],
    ['ALPHABETISATION', 'de centres d’alphabétisation'],
  ])
    q(S, `Combien ${nom}, par département ?`, 'ECOLES', {
      cycle: cy,
      par: 'departement',
    });
  q(S, 'Combien d’écoles en commune et en district ?', 'ECOLES', {
    par: 'typeLocalite',
  });
  q(S, 'Combien d’inspections, par département ?', 'STRUCTURES', {
    typeStructure: 'INSPECTIONS',
    par: 'departement',
  });
  q(S, 'Quelles inspections n’ont pas de responsable ?', 'STRUCTURES', {
    typeStructure: 'INSPECTIONS',
    responsable: 'SANS',
    par: 'departement',
  });
  q(S, 'Combien de services départementaux, par département ?', 'STRUCTURES', {
    typeStructure: 'SERVICES_DEPARTEMENTAUX',
    par: 'departement',
  });
  q(S, 'Combien de structures ont un responsable, par type ?', 'STRUCTURES', {
    responsable: 'AVEC',
    par: 'typeStructure',
  });

  /* ------------------------------ Enrôlement ------------------------------ */
  const N = 'Enrôlement';
  q(N, 'Combien de dossiers retenus et non retenus ?', 'ENROLEMENT', {
    par: 'etatDossier',
  });
  q(N, 'Combien de retenus, par département ?', 'ENROLEMENT', {
    etatDossier: 'RETENU',
    par: 'departement',
  });
  q(N, 'Combien de retenus, par cycle ?', 'ENROLEMENT', {
    etatDossier: 'RETENU',
    par: 'cycle',
  });
  q(N, 'Combien de dossiers restent à contrôler ?', 'ENROLEMENT', {
    etatDossier: 'A_CONTROLER',
    par: 'cycle',
  });
  q(N, 'Combien de dossiers contrôlés attendent une décision ?', 'ENROLEMENT', {
    etatDossier: 'CONTROLE',
    par: 'cycle',
  });
  q(N, 'Combien de dossiers, par cycle ?', 'ENROLEMENT', { par: 'cycle' });
  q(N, 'Combien de non retenus, par cycle ?', 'ENROLEMENT', {
    etatDossier: 'NON_RETENU',
    par: 'cycle',
  });
  q(N, 'Quels diplômes ont les retenus ?', 'ENROLEMENT', {
    etatDossier: 'RETENU',
    par: 'diplome',
  });
  q(N, 'Quelles spécialités chez les retenus ?', 'ENROLEMENT', {
    etatDossier: 'RETENU',
    par: 'specialite',
  });

  /* ------------------------------ Mutations et nominations ------------------------------ */
  const M = 'Mutations et nominations';
  q(M, 'Où en sont les demandes de mutation ?', 'MUTATIONS', {
    par: 'decision',
  });
  q(
    M,
    'Quels départements gagneraient ou perdraient des agents ?',
    'MUTATIONS',
    {
      par: 'solde',
    },
  );
  q(M, 'Combien de nominations, par catégorie de poste ?', 'NOMINATIONS', {
    par: 'categorie',
  });
  q(
    M,
    'Pour quels motifs les agents demandent-ils une mutation ?',
    'MUTATIONS',
    {
      par: 'type',
    },
  );
  q(M, 'D’où partent les demandes de mutation ?', 'MUTATIONS', {
    par: 'origine',
  });
  q(
    M,
    'Où veulent aller les agents qui demandent une mutation ?',
    'MUTATIONS',
    {
      par: 'sollicite',
    },
  );
  q(
    M,
    'Combien de mutations accordées, par département demandé ?',
    'MUTATIONS',
    {
      decision: 'ACCORDEE',
      par: 'sollicite',
    },
  );
  q(M, 'Combien de mutations accordées, par motif ?', 'MUTATIONS', {
    decision: 'ACCORDEE',
    par: 'type',
  });
  q(M, 'Combien de mutations rejetées, par motif ?', 'MUTATIONS', {
    decision: 'REJETEE',
    par: 'type',
  });
  q(
    M,
    'Combien de mutations en cours, par département d’origine ?',
    'MUTATIONS',
    {
      decision: 'EN_COURS',
      par: 'origine',
    },
  );
  q(M, 'Combien de nominations, par département ?', 'NOMINATIONS', {
    par: 'departement',
  });
  q(M, 'Où en sont les nominations de l’année ?', 'NOMINATIONS', {
    par: 'statut',
  });

  /* ------------------------------ Demandes de prestations ------------------------------ */
  const D = 'Demandes de prestations';
  q(D, 'Où en sont les demandes de prestations ?', 'PRESTATIONS', {
    par: 'etatPrestation',
  });
  q(D, 'Quelles démarches les agents demandent-ils le plus ?', 'PRESTATIONS', {
    par: 'type',
  });
  q(D, 'Combien de demandes en cours, par démarche ?', 'PRESTATIONS', {
    etatPrestation: 'EN_COURS',
    par: 'type',
  });
  q(
    D,
    'Combien de demandes attendent depuis plus de 30 jours ?',
    'PRESTATIONS',
    {
      etatPrestation: 'EN_COURS',
      attente: 'PLUS_30',
      par: 'type',
    },
  );
  q(D, 'Combien de demandes accordées, par démarche ?', 'PRESTATIONS', {
    etatPrestation: 'ACCORDEE',
    par: 'type',
  });
  q(D, 'Combien de demandes, par département de l’agent ?', 'PRESTATIONS', {
    par: 'departement',
  });
  q(
    D,
    'Combien de demandes, par famille (congés, attestations…) ?',
    'PRESTATIONS',
    {
      par: 'famille',
    },
  );
  q(
    D,
    'Combien de demandes déposées au bureau et sur le portail ?',
    'PRESTATIONS',
    {
      par: 'canal',
    },
  );

  /* ------------------------------ Notes de service ------------------------------ */
  const T = 'Notes de service';
  q(T, 'Où en sont les notes de service ?', 'NOTES', { par: 'statutNote' });
  q(T, 'Combien de notes de service, par module ?', 'NOTES', { par: 'module' });
  q(T, 'Combien de notes signées, par module ?', 'NOTES', {
    statutNote: 'SIGNEE',
    par: 'module',
  });
  q(T, 'Combien de notes attendent la signature ?', 'NOTES', {
    statutNote: 'VALIDEE',
    par: 'module',
  });
  q(T, 'Combien de notes sont encore en préparation ?', 'NOTES', {
    statutNote: 'BROUILLON',
    par: 'module',
  });
  q(T, 'Combien de notes, par année scolaire ?', 'NOTES', { par: 'annee' });
  q(T, 'Combien de notes d’affectation, par type ?', 'NOTES', {
    module: 'AFFECTATION',
    par: 'typeNote',
  });
  q(T, 'Combien de notes de nomination, par type ?', 'NOTES', {
    module: 'NOMINATION',
    par: 'typeNote',
  });

  /* ------------------------------ Qualité des données ------------------------------ */
  const Q = 'Qualité des données';
  q(Q, 'Combien de fonctionnaires sans matricule ?', 'AGENTS', {
    statut: 'FONCTIONNAIRE',
    matricule: 'SANS',
    par: 'departement',
  });
  q(Q, 'Quels problèmes restent dans les fiches ?', 'QUALITE');
  q(Q, 'Combien de contractuels sans matricule ?', 'AGENTS', {
    statut: 'CONTRACTUEL',
    matricule: 'SANS',
    par: 'departement',
  });
  q(Q, 'Combien de fiches sans genre, par type d’agent ?', 'AGENTS', {
    genre: 'INCONNU',
    par: 'statut',
  });
  q(
    Q,
    'Combien de fiches sans date de naissance, par type d’agent ?',
    'AGENTS',
    {
      age: 'INCONNU',
      par: 'statut',
    },
  );
  q(
    Q,
    'Combien de fonctionnaires sans catégorie, par département ?',
    'AGENTS',
    {
      statut: 'FONCTIONNAIRE',
      categorie: 'INCONNU',
      par: 'departement',
    },
  );
  q(Q, 'Combien d’agents sans structure, par département ?', 'AGENTS', {
    lieu: 'INCONNU',
    par: 'departement',
  });
  q(
    Q,
    'Combien d’agents sont rattachés à leur direction départementale ?',
    'AGENTS',
    {
      lieu: 'DDEPPSA',
      par: 'departement',
    },
  );
  q(Q, 'Combien d’enseignants sans spécialité, par cycle ?', 'AGENTS', {
    typePersonnel: 'ENSEIGNANT',
    specialite: 'INCONNU',
    par: 'cycle',
  });
  q(
    Q,
    'Combien de fiches dont le type de personnel est à préciser ?',
    'AGENTS',
    {
      typePersonnel: 'A_PRECISER',
      par: 'statut',
    },
  );
  return l;
}

/** Une demande lue : elle ne contient que des valeurs du catalogue. */
export interface Demande {
  calcul: Calcul;
  par: string | null;
  valeurs: Record<string, string>;
}

/** Une demande qui sort du catalogue : la phrase dit quoi. */
export class DemandeRefusee extends Error {}

/**
 * Lit une demande (adresse de la page, ou demain réponse de l'IA). Tout ce qui n'est pas dans le
 * catalogue est refusé, jamais deviné ni ignoré : un critère oublié donnerait un chiffre faux.
 */
export function lireDemande(
  code: string,
  q: Record<string, unknown>,
  departements: ReadonlySet<number>,
): Demande {
  const calcul = CALCULS.find((x) => x.code === code);
  if (!calcul) throw new DemandeRefusee('Ce calcul n’existe pas.');
  const valeurs: Record<string, string> = {};
  let par: string | null = calcul.parDefaut ?? null;
  let parDemande = false;
  for (const [k, brut] of Object.entries(q)) {
    if (brut === undefined || brut === null || brut === '') continue;
    if (typeof brut !== 'string')
      throw new DemandeRefusee(`« ${k} » : une seule valeur est permise.`);
    if (k === 'par') {
      if (!calcul.par.some((p) => p.code === brut))
        throw new DemandeRefusee(
          `« ${calcul.libelle} » ne se présente pas par « ${brut} ».`,
        );
      par = brut;
      parDemande = true;
      continue;
    }
    const critere = CRITERES.find((x) => x.code === k);
    if (!critere || !calcul.criteres.includes(k))
      throw new DemandeRefusee(
        `« ${calcul.libelle} » n’a pas de critère « ${critere?.libelle ?? k} ».`,
      );
    // Plusieurs valeurs : chacune contrôlée, sans doublon
    const parts = [...new Set(brut.split(',').map((x) => x.trim()))];
    if (parts.length > 1) {
      if (!CRITERES_PLUSIEURS.has(k) || CALCULS_UNE_VALEUR.has(calcul.code))
        throw new DemandeRefusee(
          `« ${critere.libelle} » : une seule valeur à la fois pour ce calcul.`,
        );
      if (parts.length > PLUSIEURS_MAX)
        throw new DemandeRefusee(
          `« ${critere.libelle} » : ${PLUSIEURS_MAX} valeurs au plus.`,
        );
      for (const x of parts) controler(critere, x, departements);
      valeurs[k] = parts.join(',');
      continue;
    }
    controler(critere, brut, departements);
    valeurs[k] = brut;
  }
  if (
    valeurs.ageMin &&
    valeurs.ageMax &&
    Number(valeurs.ageMin) > Number(valeurs.ageMax)
  )
    throw new DemandeRefusee('L’âge de départ dépasse l’âge de fin.');
  // Plusieurs valeurs et aucune présentation demandée : une ligne pour chacune
  if (!parDemande && !(par && valeurs[par]?.includes(','))) {
    const plusieurs = Object.keys(valeurs).find(
      (k) => valeurs[k].includes(',') && calcul.par.some((p) => p.code === k),
    );
    if (plusieurs) par = plusieurs;
  }
  return { calcul, par, valeurs };
}

/** Une valeur permise pour ce critère, sinon la demande est refusée. */
function controler(
  critere: Critere,
  brut: string,
  departements: ReadonlySet<number>,
) {
  const bonne =
    critere.type === 'choix'
      ? critere.choix!.some((x) => x.code === brut)
      : critere.type === 'departement'
        ? /^\d{1,6}$/.test(brut) && departements.has(Number(brut))
        : critere.type === 'age'
          ? /^\d{1,3}$/.test(brut) && Number(brut) <= 120
          : critere.type === 'retraite'
            ? brut === 'DEPASSE' || brut === 'INCONNU' || anneesRetraite(brut)
            : critere.type === 'mois'
              ? /^20\d{2}-(0[1-9]|1[0-2])$/.test(brut)
              : /^20\d{2}(-20\d{2})?$/.test(brut);
  if (!bonne)
    throw new DemandeRefusee(
      `« ${critere.libelle} » : la valeur « ${brut.slice(0, 40)} » n’est pas permise.`,
    );
}

function anneesRetraite(v: string) {
  const m = /^(20\d{2})(?:-(20\d{2}))?$/.exec(v);
  return !!m && (!m[2] || Number(m[2]) >= Number(m[1]));
}

/** « Retraite : de 2027 à 2031 », « Retraite : âge dépassé »… */
export function libelleRetraite(v: string): string {
  if (v === 'DEPASSE') return 'âge dépassé';
  if (v === 'INCONNU') return 'date inconnue';
  const [a, b] = v.split('-');
  return b && b !== a ? `de ${a} à ${b}` : `en ${a}`;
}

const MOIS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];
export const libelleMois = (m: string) =>
  `${MOIS[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;

/** La phrase « J'ai compris » : la personne vérifie d'un coup d'œil ce qui est compté. */
export function phraseComprise(
  d: Demande,
  nomDepartement: (id: number) => string,
): string {
  const details = Object.entries(d.valeurs).map(([k, tout]) => {
    const critere = CRITERES.find((x) => x.code === k)!;
    // Plusieurs valeurs : « Bouenza ou Kouilou »
    const valeur = valeursDe(tout)
      .map((v) => libelleValeur(critere, v, nomDepartement))
      .join(' ou ');
    return `${critere.libelle} : ${valeur}`;
  });
  const par = d.calcul.par.find((p) => p.code === d.par);
  return [
    d.calcul.libelle,
    ...details,
    ...(par ? [`présenté par : ${par.libelle.toLowerCase()}`] : []),
  ].join(' · ');
}

/** Le libellé d'une valeur d'un critère. */
function libelleValeur(
  critere: Critere,
  v: string,
  nomDepartement: (id: number) => string,
): string {
  return critere.type === 'choix'
    ? critere.choix!.find((x) => x.code === v)!.libelle
    : critere.type === 'departement'
      ? nomDepartement(Number(v))
      : critere.type === 'age'
        ? `${v} ans`
        : critere.type === 'retraite'
          ? libelleRetraite(v)
          : critere.type === 'mois'
            ? libelleMois(v)
            : v;
}
