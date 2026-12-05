/**
 * Critères de la base du personnel (catalogue des calculs, 01/12/2026) : les mêmes conditions servent
 * à compter (assistant du DG) et à ouvrir la liste des agents. Un chiffre et sa liste ne peuvent
 * donc pas se contredire. « a » désigne agent_recense.
 */
import { CODES_TYPES_PERSONNEL, SQL_TYPE_PERSONNEL } from './types-personnel';

export interface CriteresAgents {
  /** M, F, ou INCONNU (pas écrit). */
  genre?: string;
  /** I, II, III, HORS_CATEGORIE, ou INCONNU. */
  categorie?: string;
  /** Cycle de l'école de l'agent : PRESCOLAIRE… ; INCONNU : école sans cycle. */
  cycle?: string;
  /** ECOLE, INSPECTION, DDEPPSA ou ADMINISTRATION (le reste) ; INCONNU : sans structure. */
  lieu?: string;
  ageMin?: number;
  ageMax?: number;
  /** INCONNU : date de naissance pas écrite, ou impossible. */
  age?: string;
  /** DEPASSE, INCONNU, « 2027 » ou « 2027-2031 » (fonctionnaires et contractuels en activité). */
  retraite?: string;
  /** SANS : fonctionnaires et contractuels sans matricule solde ; AVEC : le contraire. */
  matricule?: string;
  /** ECRITE ou INCONNU. */
  specialite?: string;
  /** Type de personnel déduit de la fiche (types-personnel.ts) : ENSEIGNANT… ou A_PRECISER. */
  typePersonnel?: string;
  /** Seulement les fiches admises (pas celles à contrôler, à décider ou rejetées). */
  admis?: boolean;
}

export const CRITERES_CHOIX: Record<
  'genre' | 'categorie' | 'cycle' | 'lieu' | 'matricule' | 'specialite',
  string[]
> = {
  genre: ['M', 'F', 'INCONNU'],
  categorie: ['I', 'II', 'III', 'HORS_CATEGORIE', 'INCONNU'],
  cycle: [
    'PRESCOLAIRE',
    'PRIMAIRE',
    'COLLEGE',
    'LYCEE',
    'ALPHABETISATION',
    'INCONNU',
  ],
  lieu: ['ECOLE', 'INSPECTION', 'DDEPPSA', 'ADMINISTRATION', 'INCONNU'],
  matricule: ['SANS', 'AVEC'],
  specialite: ['ECRITE', 'INCONNU'],
};

/** Âge de la retraite de chaque catégorie, et celui des agents sans catégorie (vide : aucun). */
export interface AgesRetraite {
  parCategorie: Record<string, number>;
  defaut: number | null;
}

/** Une valeur de retraite bien écrite : DEPASSE, INCONNU, une année, ou deux années dans l'ordre. */
export function retraiteValide(v: string): boolean {
  if (v === 'DEPASSE' || v === 'INCONNU') return true;
  const m = /^(20\d{2})(?:-(20\d{2}))?$/.exec(v);
  return !!m && (!m[2] || Number(m[2]) >= Number(m[1]));
}

/**
 * Une valeur, ou plusieurs séparées par des virgules (« II,III » : l'une ou l'autre, assistant du
 * DG, 05/12/2026). Une seule valeur inconnue : tout le critère est ignoré.
 */
const dansListe = (permises: string[], v: string | undefined) =>
  v && v.split(',').every((x) => permises.includes(x)) ? v : undefined;
const choix = (champ: keyof typeof CRITERES_CHOIX, v: string | undefined) =>
  dansListe(CRITERES_CHOIX[champ], v);
/** Condition « l'une des valeurs » ($X reçoit « A » ou « A,B »). */
const UNE_DE = `= ANY(string_to_array($X, ','))`;
const ageLu = (v: string | undefined) =>
  v && /^\d{1,3}$/.test(v) && Number(v) <= 120 ? Number(v) : undefined;

/** Les critères lus dans une adresse ; une valeur inconnue est ignorée. */
export function criteresDe(
  q: Record<string, string | undefined>,
): CriteresAgents {
  return {
    genre: choix('genre', q.genre),
    categorie: choix('categorie', q.categorie),
    cycle: choix('cycle', q.cycle),
    lieu: choix('lieu', q.lieu),
    matricule: choix('matricule', q.matricule),
    specialite: choix('specialite', q.specialite),
    ageMin: ageLu(q.ageMin),
    ageMax: ageLu(q.ageMax),
    age: q.age === 'INCONNU' ? 'INCONNU' : undefined,
    retraite: q.retraite && retraiteValide(q.retraite) ? q.retraite : undefined,
    typePersonnel: dansListe(CODES_TYPES_PERSONNEL, q.typePersonnel),
    admis: q.admis === '1' || undefined,
  };
}

/* ------------------------------ Valeurs en SQL ------------------------------ */

export const SQL_GENRE = `CASE upper(trim(coalesce(a.donnees->>'GENRE', ''))) WHEN 'M' THEN 'M' WHEN 'F' THEN 'F' ELSE 'INCONNU' END`;

/** Même règle que `codeCategorie` (common/texte.ts) : « Cat. II », « 2 », « Catégorie II » → II. */
const CATEGORIE_A_PLAT = `regexp_replace(regexp_replace(upper(translate(coalesce(a.donnees->>'CATEGORIE', ''), 'éèÉÈ', 'eeEE')), '[^A-Z0-9]', '', 'g'), '^CAT(EGORIE)?', '')`;
export const SQL_CATEGORIE = `CASE WHEN ${CATEGORIE_A_PLAT} IN ('I', '1') THEN 'I'
  WHEN ${CATEGORIE_A_PLAT} IN ('II', '2') THEN 'II'
  WHEN ${CATEGORIE_A_PLAT} IN ('III', '3') THEN 'III'
  WHEN ${CATEGORIE_A_PLAT} = 'HC' OR ${CATEGORIE_A_PLAT} LIKE 'HORS%' THEN 'HORS_CATEGORIE'
  ELSE 'INCONNU' END`;

const structure = (champ: string) =>
  `(SELECT ${champ} FROM structure sx WHERE sx.id = a."structureId")`;
export const SQL_LIEU = `CASE coalesce(${structure('sx.type')}, '')
  WHEN '' THEN 'INCONNU' WHEN 'ETABLISSEMENT' THEN 'ECOLE' WHEN 'INSPECTION' THEN 'INSPECTION'
  WHEN 'DDEPPSA' THEN 'DDEPPSA' ELSE 'ADMINISTRATION' END`;
/** Cycle de l'école ; HORS_ECOLE : l'agent n'est pas dans une école. */
export const SQL_CYCLE = `CASE WHEN ${structure('sx.type')} = 'ETABLISSEMENT'
  THEN coalesce(${structure('sx.cycle')}, 'INCONNU') ELSE 'HORS_ECOLE' END`;

export const SQL_AGE = `extract(year FROM age(current_date, a."dateNaissance"))::int`;
/** Naissance pas écrite, ou impossible (dans le futur). */
const SQL_SANS_AGE = `(a."dateNaissance" IS NULL OR a."dateNaissance" > current_date)`;
export const SQL_TRANCHE_AGE = `CASE WHEN ${SQL_SANS_AGE} THEN 'INCONNU'
  WHEN ${SQL_AGE} < 30 THEN '0-29' WHEN ${SQL_AGE} < 40 THEN '30-39'
  WHEN ${SQL_AGE} < 50 THEN '40-49' WHEN ${SQL_AGE} < 60 THEN '50-59' ELSE '60-120' END`;

/** Une rubrique écrite librement, en majuscules sans espaces autour ; INCONNU : pas écrite. */
export const texteEcrit = (champ: 'GRADE' | 'DIPLOME_PRO' | 'SPECIALITE') =>
  `coalesce(nullif(regexp_replace(upper(trim(a.donnees->>'${champ}')), '\\s+', ' ', 'g'), ''), 'INCONNU')`;

/** Années depuis la prise de service (année seule : une date mal écrite ne casse rien). */
const SQL_ANNEES_SERVICE = `(extract(year FROM current_date)::int - substr(a.donnees->>'DATE_PRISE_SERVICE', 1, 4)::int)`;
export const SQL_TRANCHE_ANCIENNETE = `CASE WHEN coalesce(a.donnees->>'DATE_PRISE_SERVICE', '') !~ '^(19|20)\\d{2}-' THEN 'INCONNU'
  WHEN ${SQL_ANNEES_SERVICE} < 0 THEN 'INCONNU'
  WHEN ${SQL_ANNEES_SERVICE} < 5 THEN '0-4' WHEN ${SQL_ANNEES_SERVICE} < 10 THEN '5-9'
  WHEN ${SQL_ANNEES_SERVICE} < 20 THEN '10-19' WHEN ${SQL_ANNEES_SERVICE} < 30 THEN '20-29' ELSE '30-99' END`;

const SQL_SPECIALITE = `(trim(coalesce(a.donnees->>'SPECIALITE', '')) <> '')`;
const SQL_MATRICULE = `(coalesce(nullif(trim(a.matricule), ''), nullif(trim(a.donnees->>'MATRICULE_SOLDE'), '')) IS NOT NULL)`;
/** La retraite concerne les fonctionnaires et contractuels en activité (même règle que le contrôle). */
export const SQL_RETRAITE_CONCERNE = `a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL') AND coalesce(nullif(a.donnees->>'POSITION', ''), 'ACTIVITE') = 'ACTIVITE'`;

/** Date de la retraite (NULL : naissance inconnue, ou aucun âge pour cette catégorie). */
export function sqlDateRetraite(ages: AgesRetraite): string {
  const cas = Object.entries(ages.parCategorie)
    .filter(([c, n]) => /^[A-Z_]{1,30}$/.test(c) && Number.isInteger(n))
    .map(([c, n]) => `WHEN '${c}' THEN ${n}`);
  const defaut =
    ages.defaut && Number.isInteger(ages.defaut) ? String(ages.defaut) : 'NULL';
  const age = cas.length
    ? `(CASE ${SQL_CATEGORIE} ${cas.join(' ')} ELSE ${defaut} END)::int`
    : `${defaut}::int`;
  // Né un 29 février : le 1er mars si l'année n'est pas bissextile (comme la fiche de carrière)
  return `(CASE WHEN to_char(a."dateNaissance", 'MM-DD') = '02-29'
    THEN ((a."dateNaissance" + interval '1 day')::date + make_interval(years => ${age}))::date
       - (CASE WHEN extract(day FROM (make_date(extract(year FROM a."dateNaissance")::int + ${age}, 3, 1) - 1)) = 29 THEN 1 ELSE 0 END)
    ELSE (a."dateNaissance" + make_interval(years => ${age}))::date END)`;
}

/** DEPASSE, INCONNU, ou l'année de la retraite à venir. */
export const sqlAnneeRetraite = (ages: AgesRetraite) => {
  const d = sqlDateRetraite(ages);
  return `CASE WHEN ${d} IS NULL THEN 'INCONNU' WHEN ${d} <= current_date THEN 'DEPASSE' ELSE extract(year FROM ${d})::int::text END`;
};

/**
 * Les conditions SQL des critères. `ajouter` reçoit un texte où chaque « $X » est une valeur.
 */
export function conditionsCriteres(
  c: CriteresAgents,
  ages: AgesRetraite,
  ajouter: (sql: string, ...valeurs: unknown[]) => void,
) {
  if (c.admis)
    ajouter(`coalesce(a.contentieux->>'etat', 'CONFIRME') = 'CONFIRME'`);
  if (c.genre) ajouter(`${SQL_GENRE} ${UNE_DE}`, c.genre);
  if (c.categorie) ajouter(`${SQL_CATEGORIE} ${UNE_DE}`, c.categorie);
  if (c.cycle) ajouter(`${SQL_CYCLE} ${UNE_DE}`, c.cycle);
  if (c.lieu) ajouter(`${SQL_LIEU} ${UNE_DE}`, c.lieu);
  if (c.typePersonnel)
    ajouter(`${SQL_TYPE_PERSONNEL} ${UNE_DE}`, c.typePersonnel);
  if (c.age === 'INCONNU') ajouter(SQL_SANS_AGE);
  if (c.ageMin !== undefined) ajouter(`${SQL_AGE} >= $X`, c.ageMin);
  if (c.ageMax !== undefined) ajouter(`${SQL_AGE} <= $X`, c.ageMax);
  if (c.specialite)
    ajouter(
      c.specialite === 'ECRITE' ? SQL_SPECIALITE : `NOT ${SQL_SPECIALITE}`,
    );
  if (c.matricule)
    ajouter(
      `a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL') AND ${c.matricule === 'SANS' ? 'NOT ' : ''}${SQL_MATRICULE}`,
    );
  if (c.retraite) {
    ajouter(SQL_RETRAITE_CONCERNE);
    const d = sqlDateRetraite(ages);
    if (c.retraite === 'INCONNU') ajouter(`${d} IS NULL`);
    else if (c.retraite === 'DEPASSE') ajouter(`${d} <= current_date`);
    else {
      const [de, a] = c.retraite.split('-').map(Number);
      ajouter(
        `${d} > current_date AND extract(year FROM ${d}) BETWEEN $X AND $X`,
        de,
        a ?? de,
      );
    }
  }
}
