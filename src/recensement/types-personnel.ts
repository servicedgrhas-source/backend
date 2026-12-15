/**
 * Types de personnel du projet de loi (DG, vocaux du 04/12/2026) : enseignant ; administratif et
 * économique ; développement des curricula (l'INRAP) ; inspection ; orientation scolaire et
 * professionnelle ; santé et social en milieu scolaire ; technique.
 *
 * Le type n'est pas saisi : il se déduit de la fonction et du lieu de travail (« dès qu'on donne une
 * fonction à quelqu'un, il bascule dans son type »). Règle redite le 15/12/2026 : le personnel
 * enseignant, c'est dans les écoles ; directeur, DE, proviseur, censeur, économe, intendant,
 * surveillant… sont de l'administratif et économique, même dans une école. Dans cet ordre :
 *  1. la fonction : d'abord la fonction dans la structure (FONCTION_STRUCTURE, écrite quand on le
 *     nomme chef) si elle dit autre chose qu'enseignant, puis FONCTION, puis FONCTION_STRUCTURE. Un
 *     directeur dont la fiche dit aussi « Enseignant » reste un directeur (vérification du
 *     15/12/2026 : 523 chefs comptés comme enseignants). « Enseignant » écrit pour quelqu'un dont
 *     le lieu connu n'est pas une école : c'est le lieu qui l'emporte ;
 *  2. le grade, seulement s'il nomme un autre métier qu'enseignant (« COM. DES SAF », chauffeur…) ;
 *  3. un volontaire ou un communautaire de la catégorie Administration du registre ;
 *  4. le lieu de travail : une école → enseignant ; l'INRAP → curricula ; toute autre structure
 *     (direction, inspection, service, bureau) → administratif et économique ;
 *  5. lieu inconnu (rattaché à la DDEPPSA ou à la DGRHAS faute de lieu, par le placement du
 *     30/11) : la catégorie du registre (un cycle → enseignant), sinon « type à préciser ». Le grade
 *     d'enseignant ne suffit pas : il ne dit pas où la personne travaille.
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
  [
    'INSPECTION',
    'INSPECTEUR|INSPECTRICE|CONSEILLER PEDAGOGIQUE|^I[. ]?DELEGUE|^CONS.{0,3}PEDAG|CONSEILLERE PEDAGOGIQUE|ENCADREUR PEDAGOGIQUE|^ICAP|^IDCAP|^ICCS|^CP[PDI]?$|^C[.]P[.]?$',
  ],
  ['ORIENTATION', 'ORIENTATION|ORIENTEUR'],
  [
    'SANTE_SOCIAL',
    'INFIRMI|MEDECIN|SAGE.?FEMME|SANTE|SOIGNANT|PHARMACIEN|PSYCHOLOGUE|DISPENSAIRE|ASSISTANTE? SOCIAL|ASSISTANTE? DE SERVICE SOCIAL|TRAVAILLEU.{1,3} SOCIA|AFFAIRES SOCIALES',
  ],
  ['CURRICULA', 'CURRICUL|CHERCHEUR|RECHERCHE|INRAP'],
  // Les chefs et l'économat d'une école : administratif, avant les mots de l'enseignement
  // (« Directrice du préscolaire », « Directeur de l'école »…)
  [
    'ADMINISTRATIF',
    '^DIRECT|DIRECT(EUR|RICE)|^D[.]? ?E[.]?$|PROVISEUR|CENSEUR|CHEF D.{1,3}ETABLISSEMENT|CHARGE.? D.{1,3}ECOLE|ECONOM|^ECON|INTENDANT|SURVEILLANT|^SURG|SCOLARITE|^CH[/ .]*D.?EC|^DIR$|^D[.]?E (A|B|V/A)$|^PROVI|^SG$|^SURV|^SUR/|^DCAR$|^CDAR$|^DCAENF$|^CSAENF$',
  ],
  [
    'ENSEIGNANT',
    'ENSEI|ENSIG|ENSEG|^E[. ]*A$|^E[. ]*ACTI|INS.?.?ITUT(EUR|RICE)|^INST|P.?OFESSEUR|PROSSEUR|^PROF|^PCEG|^PCEPS|^MEPS|ARTS PLASTIQUES|^PCL|^PLP|^PTA|^PEPS|MAITRE|MAITRESSE|EDUCATEUR|EDUCATRICE|MONITEUR|MONITRICE|ALPHABETISEUR|ANIMATEUR|ANIMATRICE|FRANCAIS|ANGLAIS|ESPAGNOL|ALLEMAND|PHILOSOPH|MATHEMATIQ|HISTOIRE|GEOGRAPH|SCIENCES|PHYSIQUE|CHIMIE|BIOLOGIE|^EPS|LETTRES|PRIMAIRE|PRESCOLAIRE|^COLLEGE|^LYCEE|ALPHABETISATION',
  ],
  [
    'TECHNIQUE',
    'CHAUFFEUR|MECANICIEN|TECHNICIEN|TECHNIQUE|INFORMATICIEN|INFORMATIQUE|^INFORM|BIBLIOTH|DOCUMENTALIST|LABORANTIN|LABORATOIRE|ELECTRICIEN|PLOMBIER|MENUISIER|MACON|JARDINIER|GARDIEN|PLANTON|MAN.{1,2}UVRE|CUISINIER|MAINTENANCE|OUVRIER|VEILLEUR|SENTINELLE|REPROGRAPH|IMPRIMEUR|AGENT DE SERVICE|AGENT D.?ENTRETIEN|HUISSIER',
  ],
  [
    'ADMINISTRATIF',
    'ECONOM|^ECON|INTENDANT|COMPTABLE|SECRETAIRE|SECRETARIAT|ADMINISTRAT|ATTACHE|COMMIS|^COM\\.|GESTIONNAIRE|AGENT SPECIAL|CHEF D.{1,3} BUREAU|CHEF D.{1,3} SERVICE|DIRECT(EUR|RICE) (GENERAL|CENTRAL|DEPARTEMENTAL|ADJOINT|DE LA|DES|DU)|CAISSIER|CAISSIERE|DACTYLO|ARCHIVISTE|SURVEILLANT|DES SAF|DE SAF|^SAF$|S\.A\.F|AGENT SUBALTERNE|COLLABORATEUR|CONSEILLER|JURISTE|ASSISTANT|CABINET|PROTOCOLE|CHEF D.{1,4} SECURITE|MINISTRE|^GEST|^SEC$|^COLLAB|^COLL$|STATISTI|^C[.]?B$|^D[.]?G$|^SPAA$',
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

/** Le lieu de travail d'une fiche : sa structure, et si ce rattachement dit vraiment où elle travaille. */
export interface LieuDuType {
  /** Type de la structure (ETABLISSEMENT, DDEPPSA, INSPECTION…). */
  type: string | null;
  nom?: string | null;
  sigle?: string | null;
  /** Rattachée à la DDEPPSA ou à la DGRHAS faute de lieu (placement du 30/11) : lieu inconnu. */
  inconnu?: boolean;
}

/** Le type que donne le lieu seul (null : lieu inconnu). */
export function typeDuLieu(l: LieuDuType | null | undefined): string | null {
  if (!l?.type || l.inconnu) return null;
  if (l.type === 'ETABLISSEMENT') return 'ENSEIGNANT';
  return /^INRAP/i.test(l.sigle ?? '') ? 'CURRICULA' : 'ADMINISTRATIF';
}

/** Le type d'une fiche du personnel, et d'où il vient (pour l'expliquer sur la fiche). */
export function typePersonnelDe(f: {
  donnees: Record<string, unknown>;
  /** Catégorie de l'inscription en poste du registre (volontaire ou communautaire payé). */
  categorieRegistre?: string | null;
  lieu?: LieuDuType | null;
}): { code: string; source: string | null } {
  const duLieu = typeDuLieu(f.lieu);
  const lieu = `le lieu de travail « ${f.lieu?.nom ?? f.lieu?.sigle ?? ''} »`;
  // La fonction dans la structure d'abord, si elle dit autre chose qu'enseignant (un chef nommé)
  const chef = typeDuTexte(f.donnees?.FONCTION_STRUCTURE);
  for (const [champ, source] of [
    ...(chef && chef !== 'ENSEIGNANT'
      ? ([['FONCTION_STRUCTURE', 'la fonction dans la structure']] as const)
      : []),
    ['FONCTION', 'la fonction'],
    ['FONCTION_STRUCTURE', 'la fonction dans la structure'],
  ] as const) {
    const code = typeDuTexte(f.donnees?.[champ]);
    if (!code) continue;
    const ecrit = `${source} « ${String(f.donnees[champ])} »`;
    // « Enseignant » hors d'une école : le lieu l'emporte
    if (code === 'ENSEIGNANT' && duLieu && duLieu !== 'ENSEIGNANT')
      return { code: duLieu, source: `${lieu} (pas une école ; ${ecrit})` };
    return { code, source: ecrit };
  }
  const grade = typeDuTexte(f.donnees?.GRADE);
  if (grade && grade !== 'ENSEIGNANT')
    return { code: grade, source: `le grade « ${String(f.donnees.GRADE)} »` };
  const categorie = typeDeLaCategorie(f.categorieRegistre);
  const registre = 'la catégorie du registre des volontaires et communautaires';
  if (categorie === 'ADMINISTRATIF')
    return { code: categorie, source: registre };
  if (duLieu) return { code: duLieu, source: lieu };
  if (categorie) return { code: categorie, source: registre };
  return { code: 'A_PRECISER', source: null };
}

/* ------------------------------ La même règle en SQL ------------------------------ */

/**
 * « À la disposition » : la DERNIÈRE ligne de placement de la fiche la met dans cette structure
 * faute de lieu (placement du 30/11, ou retirée de sa structure par le recensement, 15/12/2026).
 * Une ligne plus récente (vue sur place par une équipe, retrait annulé) lève la mention.
 */
export const sqlALaDisposition = (agent: string, structure: string) =>
  `coalesce((SELECT pd.regle IN ('DDEPPSA', 'DGRHAS') AND pd.apres = ${structure} FROM placement_fiche pd
    WHERE pd."agentId" = ${agent} ORDER BY pd.le DESC, pd.id DESC LIMIT 1), false)`;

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
  return `(SELECT CASE
      WHEN tq.cf = 'ENSEIGNANT' AND tq.lieu IS NOT NULL AND tq.lieu <> 'ENSEIGNANT' THEN tq.lieu
      WHEN tq.cf IS NOT NULL THEN tq.cf
      WHEN tq.cg IS NOT NULL AND tq.cg <> 'ENSEIGNANT' THEN tq.cg
      WHEN tq.cat LIKE '%ADMINISTRATION' THEN 'ADMINISTRATIF'
      WHEN tq.lieu IS NOT NULL THEN tq.lieu
      WHEN tq.cat IS NOT NULL THEN 'ENSEIGNANT'
      ELSE 'A_PRECISER' END
  FROM (SELECT CASE WHEN tm.cs <> 'ENSEIGNANT' THEN tm.cs ELSE coalesce(tm.cfn, tm.cs) END AS cf,
    tm.cg, tm.lieu, tm.cat FROM (SELECT ${motifs('tp.f')} AS cfn, ${motifs('tp.s')} AS cs, ${motifs('tp.g')} AS cg,
    CASE WHEN tp.st IS NULL OR tp.inconnu THEN NULL WHEN tp.st = 'ETABLISSEMENT' THEN 'ENSEIGNANT'
      WHEN tp.sigle ILIKE 'INRAP%' THEN 'CURRICULA' ELSE 'ADMINISTRATIF' END AS lieu,
    CASE WHEN a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE') THEN (SELECT vt.categorie
      FROM volontaire vt WHERE vt.id = a."volontaireId" AND vt.statut = 'EN_POSTE') END AS cat
  FROM (SELECT ${sqlAPlat('FONCTION')} AS f, ${sqlAPlat('FONCTION_STRUCTURE')} AS s, ${sqlAPlat('GRADE')} AS g,
    st.type AS st, st.sigle AS sigle,
    ${sqlALaDisposition('a.id', 'a."structureId"')} AS inconnu
    FROM (SELECT 1) un LEFT JOIN structure st ON st.id = a."structureId") tp) tm) tq)`;
})();

/**
 * Rattaché à sa DDEPPSA (ou à la DGRHAS) faute d'école connue, par le placement du 30/11 : la
 * liste et la fiche disent « À la disposition de la DDEPPSA … » (DG, 15/12/2026). « s » désigne
 * la structure, « a » la fiche.
 */
export const SQL_NOM_DU_RATTACHEMENT = `CASE WHEN ${sqlALaDisposition('a.id', 's.id')}
  THEN 'À la disposition de la ' || coalesce(nullif(s.sigle, ''), s.nom) ELSE s.nom END`;

/** Le lieu d'une fiche pour `typePersonnelDe` (même lecture que le SQL). */
export const SQL_LIEU_DU_TYPE = `SELECT st.type, st.nom, st.sigle,
  ${sqlALaDisposition('$1', 'st.id')} AS inconnu
  FROM structure st WHERE st.id = $2`;
