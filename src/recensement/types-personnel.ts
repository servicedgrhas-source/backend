/**
 * Types de personnel du projet de loi (DG, vocaux du 04/12/2026) : enseignant ; administratif et
 * économique ; développement des curricula (l'INRAP) ; inspection ; orientation scolaire et
 * professionnelle ; santé et social en milieu scolaire ; technique.
 *
 * Le type n'est pas saisi : il se déduit de ce qui est écrit sur la fiche (« dès qu'on donne une
 * fonction à quelqu'un, il bascule dans son type »). On lit, dans cet ordre :
 *  1. « Fonction / profession » (FONCTION : instituteur, professeur, économe, chauffeur…) ;
 *  2. « Fonction dans la structure » (FONCTION_STRUCTURE : chef de bureau, secrétaire…) ;
 *  3. le grade (GRADE : « INST.C », « COM. DES SAF »…) ;
 *  4. pour un volontaire ou un communautaire payé en bourse : la catégorie du registre
 *     (Administration → administratif et économique ; un cycle → enseignant).
 * Rien de lisible : « type à préciser » (il se complétera avec le recensement). « Directeur » seul
 * reste à préciser : directeur d'école (enseignant) ou directeur central (administratif).
 *
 * Une seule règle, écrite une fois : la même en TypeScript (fiche, essais) et en SQL (tableau de
 * bord, liste des agents). Les motifs n'utilisent que ce que comprennent les deux (pas de \b).
 */

export interface TypePersonnel {
  code: string;
  libelle: string;
  /** Nom court, sous les colonnes de l'histogramme. */
  court: string;
}

/** Dans l'ordre de la loi ; « à préciser » en dernier. */
export const TYPES_PERSONNEL: TypePersonnel[] = [
  { code: 'ENSEIGNANT', libelle: 'Personnel enseignant', court: 'Enseign.' },
  {
    code: 'ADMINISTRATIF',
    libelle: 'Personnel administratif et économique',
    court: 'Admin.',
  },
  {
    code: 'CURRICULA',
    libelle: 'Personnel de développement des curricula',
    court: 'Curricula',
  },
  { code: 'INSPECTION', libelle: 'Personnel d’inspection', court: 'Inspect.' },
  {
    code: 'ORIENTATION',
    libelle: 'Personnel d’orientation scolaire et professionnelle',
    court: 'Orient.',
  },
  {
    code: 'SANTE_SOCIAL',
    libelle: 'Personnel de santé et social en milieu scolaire',
    court: 'Santé',
  },
  { code: 'TECHNIQUE', libelle: 'Personnel technique', court: 'Techn.' },
  { code: 'A_PRECISER', libelle: 'Type à préciser', court: 'À préc.' },
];
export const CODES_TYPES_PERSONNEL = TYPES_PERSONNEL.map((t) => t.code);

/**
 * Les motifs, essayés dans cet ordre sur un texte en majuscules sans accents. L'ordre compte :
 * « Inspecteur des CEG » est de l'inspection (pas un enseignant), « Professeur technique adjoint »
 * est un enseignant (pas du technique), « Assistante sociale » est du social (pas de l'administratif).
 */
export const REGLES_TYPES_PERSONNEL: [string, string][] = [
  ['INSPECTION', 'INSPECTEUR|INSPECTRICE'],
  ['ORIENTATION', 'ORIENTATION|ORIENTEUR'],
  [
    'SANTE_SOCIAL',
    'INFIRMI|MEDECIN|SAGE.?FEMME|SANTE|SOIGNANT|PHARMACIEN|PSYCHOLOGUE|DISPENSAIRE|ASSISTANTE? SOCIAL|ASSISTANTE? DE SERVICE SOCIAL|TRAVAILLEU.{1,3} SOCIA|AFFAIRES SOCIALES',
  ],
  ['CURRICULA', 'CURRICUL|CHERCHEUR|RECHERCHE|INRAP'],
  [
    'ENSEIGNANT',
    'ENSEI|ENSIG|ENSEG|INS.?.?ITUT(EUR|RICE)|^INST|P.?OFESSEUR|PROSSEUR|^PROF|^PCEG|^PCEPS|^MEPS|ARTS PLASTIQUES|^PCL|^PLP|^PTA|^PEPS|MAITRE|MAITRESSE|EDUCATEUR|EDUCATRICE|MONITEUR|MONITRICE|ALPHABETISEUR|ANIMATEUR|ANIMATRICE|PROVISEUR|CENSEUR|DIRECT(EUR|RICE) DES ETUDES|DIRECT(EUR|RICE) (D.?|DE L.?)ECOLE|FRANCAIS|ANGLAIS|ESPAGNOL|ALLEMAND|PHILOSOPH|MATHEMATIQ|HISTOIRE|GEOGRAPH|SCIENCES|PHYSIQUE|CHIMIE|BIOLOGIE|^EPS|LETTRES|PRIMAIRE|PRESCOLAIRE|^COLLEGE|^LYCEE|ALPHABETISATION',
  ],
  [
    'TECHNIQUE',
    'CHAUFFEUR|MECANICIEN|TECHNICIEN|TECHNIQUE|INFORMATICIEN|INFORMATIQUE|BIBLIOTH|DOCUMENTALIST|LABORANTIN|LABORATOIRE|ELECTRICIEN|PLOMBIER|MENUISIER|MACON|JARDINIER|GARDIEN|PLANTON|MAN.{1,2}UVRE|CUISINIER|MAINTENANCE|OUVRIER|VEILLEUR|SENTINELLE|REPROGRAPH|IMPRIMEUR|AGENT DE SERVICE|AGENT D.?ENTRETIEN|HUISSIER',
  ],
  [
    'ADMINISTRATIF',
    'ECONOM|^ECON|INTENDANT|COMPTABLE|SECRETAIRE|SECRETARIAT|ADMINISTRAT|ATTACHE|COMMIS|^COM\\.|GESTIONNAIRE|AGENT SPECIAL|CHEF D.{1,3} BUREAU|CHEF D.{1,3} SERVICE|DIRECT(EUR|RICE) (GENERAL|CENTRAL|DEPARTEMENTAL|ADJOINT|DE LA|DES|DU)|CAISSIER|CAISSIERE|DACTYLO|ARCHIVISTE|SURVEILLANT|DES SAF|DE SAF|^SAF$|S\.A\.F|AGENT SUBALTERNE|COLLABORATEUR|CONSEILLER|JURISTE|ASSISTANT|CABINET|PROTOCOLE|CHEF D.{1,4} SECURITE|MINISTRE',
  ],
];

/** En majuscules, sans accents ni apostrophes courbes (comme `sqlAPlat`). */
export function aPlat(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .toUpperCase()
    .trim();
}

const REGEX = REGLES_TYPES_PERSONNEL.map(
  ([code, motif]) => [code, new RegExp(motif)] as const,
);

/** Le type d'un texte (fonction, grade…), ou null s'il ne dit rien. */
export function typeDuTexte(v: unknown): string | null {
  const t = aPlat(v);
  if (!t) return null;
  return REGEX.find(([, r]) => r.test(t))?.[0] ?? null;
}

/** Type d'après la catégorie du registre des volontaires et communautaires (null : pas de catégorie). */
export function typeDeLaCategorie(categorie: string | null | undefined) {
  if (!categorie) return null;
  return /ADMINISTRATION$/.test(categorie) ? 'ADMINISTRATIF' : 'ENSEIGNANT';
}

/** Le type d'une fiche du personnel, et d'où il vient (pour l'expliquer sur la fiche). */
export function typePersonnelDe(f: {
  donnees: Record<string, unknown>;
  /** Catégorie de l'inscription en poste du registre (volontaire ou communautaire payé). */
  categorieRegistre?: string | null;
}): { code: string; source: string | null } {
  for (const [champ, source] of [
    ['FONCTION', 'la fonction'],
    ['FONCTION_STRUCTURE', 'la fonction dans la structure'],
    ['GRADE', 'le grade'],
  ] as const) {
    const code = typeDuTexte(f.donnees?.[champ]);
    if (code)
      return { code, source: `${source} « ${String(f.donnees[champ])} »` };
  }
  const code = typeDeLaCategorie(f.categorieRegistre);
  if (code)
    return {
      code,
      source: 'la catégorie du registre des volontaires et communautaires',
    };
  return { code: 'A_PRECISER', source: null };
}

/* ------------------------------ La même règle en SQL ------------------------------ */

/** Un texte en majuscules sans accents (les mêmes lettres que `aPlat`). « a » désigne agent_recense. */
const sqlAPlat = (champ: string) =>
  `trim(upper(translate(coalesce(a.donnees->>'${champ}', ''), 'àâäáãçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝŸ’\`', 'aaaaaceeeeiiiinooooouuuuyyAAAAACEEEEIIIINOOOOOUUUUYY''''')))`;

/**
 * Le type d'une fiche, en SQL : même ordre que `typePersonnelDe`. Chaque texte n'est mis à plat
 * qu'une fois, et un texte vide ne passe pas par les motifs (la plupart des fiches n'ont encore ni
 * fonction ni grade) : le calcul reste rapide sur toute la base.
 */
export const SQL_TYPE_PERSONNEL = (() => {
  const motifs = (x: string) =>
    `CASE WHEN ${x} = '' THEN NULL ${REGLES_TYPES_PERSONNEL.map(
      ([code, motif]) =>
        `WHEN ${x} ~ '${motif.replaceAll("'", "''")}' THEN '${code}'`,
    ).join(' ')} END`;
  return `(SELECT coalesce(${motifs('tp.f')}, ${motifs('tp.s')}, ${motifs('tp.g')},
    CASE WHEN a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE') THEN (SELECT CASE
      WHEN vt.categorie IS NULL THEN NULL WHEN vt.categorie LIKE '%ADMINISTRATION' THEN 'ADMINISTRATIF' ELSE 'ENSEIGNANT' END
      FROM volontaire vt WHERE vt.id = a."volontaireId" AND vt.statut = 'EN_POSTE') END,
    'A_PRECISER')
  FROM (SELECT ${sqlAPlat('FONCTION')} AS f, ${sqlAPlat('FONCTION_STRUCTURE')} AS s, ${sqlAPlat('GRADE')} AS g) tp)`;
})();
