import { normaliser } from '../common/texte';
import {
  NOTES_CIBLES,
  noteEnrolementDe,
  specialiteStat,
} from './enrolement.service';

/**
 * Répartition par département, par cycle et par matière (DG, 07/12/2026) : « au collège et au lycée,
 * on affecte selon la matière que la personne va enseigner dans tel département » (ex. 9 places en
 * français pour Brazzaville). La spécialité est écrite de dizaines de façons (« HG », « H.G »,
 * « Histoire-Géographie »…) : on la ramène à une seule matière, sans jamais toucher au dossier.
 */

/** Cycles où les places se fixent matière par matière. */
export const CYCLES_A_MATIERE = ['Collège', 'Lycée'] as const;

/** Entre le cycle et la matière dans la valeur d'une case : « Collège · Français ». */
export const SEPARATEUR_MATIERE = ' · ';

/** Ce qui n'est pas une matière enseignée connue (géologie, statistique, spécialité vide…). */
export const AUTRES_MATIERES = 'Autres matières';

/**
 * Les matières enseignées reconnues : le nom donné par specialiteStat → le mot de la fiche de
 * répartition du chef (« Fiche relative à la répartition des volontaires… », 07/12/2026).
 */
const MATIERES: Record<string, string> = {
  Français: 'Français',
  Anglais: 'Anglais',
  Espagnol: 'Espagnol',
  Allemand: 'Allemand',
  Russe: 'Russe',
  Chinois: 'Chinois',
  Arabe: 'Arabe',
  Mathématiques: 'Maths',
  'Sciences physiques': 'Sciences physiques',
  SVT: 'SVT',
  'Histoire-Géographie': 'Histoire-Géo',
  Philosophie: 'Philo',
  EPS: 'EPS',
  Musique: 'Musique',
  'Arts plastiques': 'Dessin',
  Informatique: 'Informatique',
  Économie: 'Économie',
};

export const aMatiere = (cycle: string | null | undefined) =>
  (CYCLES_A_MATIERE as readonly string[]).includes(cycle ?? '');

/** La matière enseignée d'après la spécialité écrite. */
export function matiereEnseignee(specialite: string | null | undefined) {
  const s = normaliser(specialite ?? '').replace(/[^A-Z]/g, '');
  if (/^EDUCATIONMUSIC/.test(s)) return 'Musique';
  if (/^LETTRESMODERNES/.test(s)) return 'Français';
  return MATIERES[specialiteStat(specialite)] ?? AUTRES_MATIERES;
}

/* -------------------------- La fiche de répartition -------------------------- */

/**
 * Les lignes de la fiche du chef, dans son ordre : préscolaire, primaire, DEMA (dessin, musique),
 * administration, puis le collège et le lycée matière par matière. Une matière qui n'y est pas (EPS,
 * autres…) s'ajoute à la fin de son cycle dès qu'elle a des candidats ou des places.
 */
export interface LigneFicheModele {
  valeur: string;
  /** Ce qui est écrit dans la colonne « Cycle » de la fiche. */
  cycle: string;
  /** Ce qui est écrit dans la colonne « Spécialité ». */
  specialite: string;
}
export interface GroupeFicheModele {
  code: 'BASE' | 'COLLEGE' | 'LYCEE' | 'AUTRES';
  /** Ligne de total, en bas du groupe. */
  total: string;
  lignes: LigneFicheModele[];
}

const SEP = SEPARATEUR_MATIERE;
const parMatiere = (cycle: string, matieres: string[]) =>
  matieres.map((m) => ({ valeur: `${cycle}${SEP}${m}`, cycle, specialite: m }));

export const FICHE_REPARTITION: GroupeFicheModele[] = [
  {
    code: 'BASE',
    total: 'Total préscolaire-primaire-DEMA-adm.',
    lignes: [
      {
        valeur: 'Préscolaire',
        cycle: 'Préscolaire',
        specialite: 'Préscolaire',
      },
      { valeur: 'Primaire', cycle: 'Primaire', specialite: 'Primaire' },
      { valeur: `Collège${SEP}Dessin`, cycle: 'DEMA', specialite: 'Dessin' },
      { valeur: `Collège${SEP}Musique`, cycle: 'DEMA', specialite: 'Musique' },
      {
        valeur: 'Administration',
        cycle: 'Administration',
        specialite: 'Administration scolaire',
      },
    ],
  },
  {
    code: 'COLLEGE',
    total: 'Total collège',
    lignes: parMatiere('Collège', [
      'Français',
      'Anglais',
      'Histoire-Géo',
      'Maths',
      'Sciences physiques',
      'SVT',
    ]),
  },
  {
    code: 'LYCEE',
    total: 'Total lycée',
    lignes: parMatiere('Lycée', [
      'Français',
      'Anglais',
      'Histoire-Géo',
      'Maths',
      'Sciences physiques',
      'SVT',
      'Philo',
      'Espagnol',
      'Russe',
      'Chinois',
      'Allemand',
      'Arabe',
    ]),
  },
];

/** Le groupe de la fiche où va une valeur qui n'est pas une ligne prévue. */
export function groupeDeValeur(valeur: string): GroupeFicheModele['code'] {
  const { cycle, matiere } = decouperValeur(valeur);
  if (matiere && cycle === 'Collège') return 'COLLEGE';
  if (matiere && cycle === 'Lycée') return 'LYCEE';
  if (['Préscolaire', 'Primaire', 'Administration'].includes(cycle))
    return 'BASE';
  return 'AUTRES';
}

/** Le nom du département en tête de colonne de la fiche (« B/ville », « P-Noire »). */
export const nomCourtDepartement = (nom: string) =>
  ({ Brazzaville: 'B/ville', 'Pointe-Noire': 'P-Noire' })[nom] ?? nom;

/** La valeur d'un dossier pour le critère « Cycle et matière » : « Primaire », « Collège · Français ». */
export function valeurCycleMatiere(
  cycle: string | null | undefined,
  specialite: string | null | undefined,
) {
  const c = cycle || 'Sans cycle';
  return aMatiere(c)
    ? `${c}${SEPARATEUR_MATIERE}${matiereEnseignee(specialite)}`
    : c;
}

/**
 * Le cycle d'un dossier sur la fiche : celui de la note où il va (07/12/2026). La fiche et les notes
 * lisent la même base des enrôlés ; la note se choisit par noteEnrolementDe (diplôme, spécialité,
 * note choisie à la main), la fiche prend le cycle de cette note. Ainsi un CFEEN de spécialité
 * préscolaire est au préscolaire des deux côtés, une licence placée au lycée au lycée, etc. Une
 * note sans cycle connu garde le cycle du dossier.
 */
export function cycleDeLaFiche(e: {
  diplome: string;
  cycle?: string | null;
  specialite?: string | null;
  noteForcee?: string | null;
}) {
  const note = noteEnrolementDe(e);
  return NOTES_CIBLES.find((n) => n.note === note)?.cycle ?? e.cycle ?? null;
}

/** Le cycle et la matière d'une valeur (la matière : null hors collège et lycée). */
export function decouperValeur(valeur: string) {
  const i = valeur.indexOf(SEPARATEUR_MATIERE);
  return i < 0
    ? { cycle: valeur, matiere: null as string | null }
    : {
        cycle: valeur.slice(0, i),
        matiere: valeur.slice(i + SEPARATEUR_MATIERE.length),
      };
}

/** Un candidat, pour l'ordre et la proposition. */
export interface CandidatOrdre {
  id: string;
  promotion: string | null;
  departementsSouhaites: number[] | null;
  privilegie: boolean;
}

/** Le rang du département dans les choix du candidat (1, 2, 3), null s'il ne l'a pas demandé. */
export function rangDuChoix(
  souhaits: number[] | null | undefined,
  departementId: number,
) {
  const i = (souhaits ?? []).indexOf(departementId);
  return i < 0 ? null : i + 1;
}

/**
 * Les passes de « Proposer selon les choix » (07/12/2026) : d'abord les origines privilégiées qui ont
 * demandé le département en 1er, puis 2e, puis 3e choix ; ensuite les autres dans le même ordre.
 * Chaque passe parcourt toutes les cases : un candidat obtient son meilleur choix possible.
 */
export const PASSES_PROPOSITION: { privilegie: boolean; rang: number }[] = [
  true,
  false,
].flatMap((privilegie) => [1, 2, 3].map((rang) => ({ privilegie, rang })));

/** Promotion la plus ancienne d'abord (sans promotion : à la fin). */
export const ordrePromotion = (
  a: { promotion: string | null },
  b: { promotion: string | null },
) => String(a.promotion ?? '9999').localeCompare(String(b.promotion ?? '9999'));

/**
 * L'ordre des candidats dans une case : déjà placés ici ; puis ceux qui ont demandé le département
 * (origines privilégiées d'abord, puis 1er, 2e, 3e choix) ; puis les autres (privilégiés d'abord) ;
 * la promotion la plus ancienne départage.
 */
export function comparerCandidats(
  departementId: number,
  placeA: (id: string) => number | null | undefined,
) {
  return (a: CandidatOrdre, b: CandidatOrdre) => {
    const ici = (x: CandidatOrdre) => (placeA(x.id) === departementId ? 0 : 1);
    const rangA = rangDuChoix(a.departementsSouhaites, departementId);
    const rangB = rangDuChoix(b.departementsSouhaites, departementId);
    return (
      ici(a) - ici(b) ||
      Number(rangA === null) - Number(rangB === null) ||
      Number(b.privilegie) - Number(a.privilegie) ||
      (rangA ?? 9) - (rangB ?? 9) ||
      ordrePromotion(a, b)
    );
  };
}

/* ------------------- Départements déjà retenus et brouillon ------------------- */

/** Ce qu'il faut d'un enrôlé pour savoir où il est. */
export interface Occupant {
  id: string;
  departementRetenuId: number | null;
  noteId?: string | null;
}

const dansBrouillon = (placements: Record<string, number>, id: string) =>
  id in placements;

/**
 * Où est un retenu dans la répartition (DG, 07/12/2026 : compter aussi les gens qui ont déjà un
 * département) : le brouillon s'il change quelque chose (0 = retiré du département), sinon le
 * département déjà retenu sur sa fiche (validé avant, ou donné à la main). Déjà dans une note : son
 * département retenu, sans brouillon.
 */
export function departementOccupe(
  placements: Record<string, number>,
  e: Occupant,
): number | null {
  if (!e.noteId && dansBrouillon(placements, e.id))
    return placements[e.id] || null;
  return e.departementRetenuId ?? null;
}

/** Placer (cible) ou retirer (null) dans le brouillon : revenir au département retenu efface la ligne. */
export function placerDansBrouillon(
  placements: Record<string, number>,
  e: Occupant,
  cible: number | null,
) {
  if ((cible ?? null) === (e.departementRetenuId ?? null))
    delete placements[e.id];
  else placements[e.id] = cible ?? 0;
}

/** Les retenus que le brouillon change vraiment (ce que le DG valide). */
export function changementsDuBrouillon<T extends Occupant>(
  placements: Record<string, number>,
  liste: T[],
) {
  return liste.filter(
    (e) =>
      !e.noteId &&
      dansBrouillon(placements, e.id) &&
      (placements[e.id] || null) !== (e.departementRetenuId ?? null),
  );
}
