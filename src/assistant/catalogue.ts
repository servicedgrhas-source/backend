/**
 * Catalogue des calculs (01/12/2026) : tout ce que le système sait répondre au DG. Aujourd'hui on
 * choisit la question sur la page ; demain l'IA choisira dans cette même liste. Elle ne pourra rien
 * demander d'autre : `lireDemande` refuse tout calcul, critère ou valeur qui n'est pas écrit ici.
 */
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
      'departement',
      'genre',
      'categorie',
      'cycle',
      'lieu',
      'ageMin',
      'ageMax',
      'age',
      'matricule',
    ],
    par: [
      c('statut', 'Type d’agent'),
      DEP,
      c('genre', 'Genre'),
      c('categorie', 'Catégorie'),
      TRANCHE,
      c('lieu', 'Lieu de service'),
      c('cycle', 'Cycle de l’école'),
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
      'departement',
      'categorie',
      'genre',
      'lieu',
    ],
    par: [
      c('retraite', 'Année de départ'),
      DEP,
      c('categorie', 'Catégorie'),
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
    par: [CYC, DEP],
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
    criteres: ['population', 'situation', 'departement'],
    par: [
      c('population', 'Volontaires ou communautaires'),
      DEP,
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
    libelle: 'Effectif sur l’état de paiement',
    unite: 'personnes',
    criteres: ['mois', 'population'],
    par: [c('population', 'Volontaires ou communautaires'), c('mois', 'Mois')],
    parDefaut: 'population',
    page: { href: '/enrolement/bourse', libelle: 'Paiement mensuel' },
  },
  {
    code: 'ENROLEMENT',
    libelle: 'Dossiers d’enrôlement',
    unite: 'dossiers',
    criteres: ['annee', 'etatDossier', 'departement', 'cycle'],
    par: [c('etatDossier', 'État du dossier'), DEP, CYC],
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
  const q = (
    theme: string,
    texte: string,
    calcul: CodeCalcul,
    valeurs: Record<string, string> = {},
  ): QuestionPrete => ({ theme, texte, calcul, valeurs });
  return [
    q('Effectifs', 'Combien d’agents, par type ?', 'AGENTS', { par: 'statut' }),
    q('Effectifs', 'Combien d’agents, par département ?', 'AGENTS', {
      par: 'departement',
    }),
    q(
      'Effectifs',
      'Combien d’hommes et de femmes chez les fonctionnaires ?',
      'AGENTS',
      {
        statut: 'FONCTIONNAIRE',
        par: 'genre',
      },
    ),
    q('Effectifs', 'Combien de fonctionnaires, par catégorie ?', 'AGENTS', {
      statut: 'FONCTIONNAIRE',
      par: 'categorie',
    }),
    q('Effectifs', 'Combien de fonctionnaires, par tranche d’âge ?', 'AGENTS', {
      statut: 'FONCTIONNAIRE',
      par: 'age',
    }),
    q(
      'Effectifs',
      'Combien d’agents dans les écoles et dans l’administration ?',
      'AGENTS',
      {
        par: 'lieu',
      },
    ),
    q(
      'Retraites',
      `Combien de départs à la retraite en ${a}, par département ?`,
      'RETRAITES',
      {
        retraite: String(a),
        par: 'departement',
      },
    ),
    q('Retraites', `Combien de départs de ${a} à ${a + 4} ?`, 'RETRAITES', {
      retraite: `${a}-${a + 4}`,
      par: 'retraite',
    }),
    q(
      'Retraites',
      'Qui a dépassé l’âge de la retraite et compte encore ?',
      'RETRAITES',
      {
        retraite: 'DEPASSE',
        par: 'departement',
      },
    ),
    q('Écoles et structures', 'Combien d’écoles, par cycle ?', 'ECOLES', {
      par: 'cycle',
    }),
    q('Écoles et structures', 'Combien d’écoles, par département ?', 'ECOLES', {
      par: 'departement',
    }),
    q('Écoles et structures', 'Quelles écoles n’ont aucun agent ?', 'ECOLES', {
      condition: 'SANS_AGENT',
      par: 'departement',
    }),
    q(
      'Écoles et structures',
      'Quelles écoles n’ont ni fonctionnaire ni contractuel ?',
      'ECOLES',
      {
        condition: 'SANS_FC',
        par: 'departement',
      },
    ),
    q(
      'Écoles et structures',
      'Quelles structures n’ont pas de responsable ?',
      'STRUCTURES',
      {
        responsable: 'SANS',
        par: 'typeStructure',
      },
    ),
    q(
      'Volontaires et communautaires',
      'Combien sont en poste, par département ?',
      'REGISTRE',
      {
        situation: 'EN_POSTE',
        par: 'departement',
      },
    ),
    q(
      'Volontaires et communautaires',
      'Combien sont sortis, et pourquoi ?',
      'REGISTRE',
      {
        situation: 'SORTI',
        par: 'motif',
      },
    ),
    q(
      'Volontaires et communautaires',
      'Combien sur le dernier état de paiement ?',
      'PAIEMENT',
      {
        par: 'population',
      },
    ),
    q(
      'Volontaires et communautaires',
      'Comment l’effectif payé évolue-t-il ?',
      'PAIEMENT',
      {
        par: 'mois',
      },
    ),
    q(
      'Enrôlement',
      'Combien de dossiers retenus et non retenus ?',
      'ENROLEMENT',
      {
        par: 'etatDossier',
      },
    ),
    q('Enrôlement', 'Combien de retenus, par département ?', 'ENROLEMENT', {
      etatDossier: 'RETENU',
      par: 'departement',
    }),
    q('Enrôlement', 'Combien de retenus, par cycle ?', 'ENROLEMENT', {
      etatDossier: 'RETENU',
      par: 'cycle',
    }),
    q(
      'Mutations et nominations',
      'Où en sont les demandes de mutation ?',
      'MUTATIONS',
      {
        par: 'decision',
      },
    ),
    q(
      'Mutations et nominations',
      'Quels départements gagneraient ou perdraient des agents ?',
      'MUTATIONS',
      {
        par: 'solde',
      },
    ),
    q(
      'Mutations et nominations',
      'Combien de nominations, par catégorie de poste ?',
      'NOMINATIONS',
      {
        par: 'categorie',
      },
    ),
    q(
      'Qualité des données',
      'Combien de fonctionnaires sans matricule ?',
      'AGENTS',
      {
        statut: 'FONCTIONNAIRE',
        matricule: 'SANS',
        par: 'departement',
      },
    ),
    q(
      'Qualité des données',
      'Quels problèmes restent dans les fiches ?',
      'QUALITE',
    ),
  ];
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
      continue;
    }
    const critere = CRITERES.find((x) => x.code === k);
    if (!critere || !calcul.criteres.includes(k))
      throw new DemandeRefusee(
        `« ${calcul.libelle} » n’a pas de critère « ${critere?.libelle ?? k} ».`,
      );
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
    valeurs[k] = brut;
  }
  if (
    valeurs.ageMin &&
    valeurs.ageMax &&
    Number(valeurs.ageMin) > Number(valeurs.ageMax)
  )
    throw new DemandeRefusee('L’âge de départ dépasse l’âge de fin.');
  return { calcul, par, valeurs };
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
  const details = Object.entries(d.valeurs).map(([k, v]) => {
    const critere = CRITERES.find((x) => x.code === k)!;
    const valeur =
      critere.type === 'choix'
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
    return `${critere.libelle} : ${valeur}`;
  });
  const par = d.calcul.par.find((p) => p.code === d.par);
  return [
    d.calcul.libelle,
    ...details,
    ...(par ? [`présenté par : ${par.libelle.toLowerCase()}`] : []),
  ].join(' · ');
}
