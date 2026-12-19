/**
 * Les listes de choix du recensement sur le terrain (16/12/2026) : grade, spécialité et fonction se
 * choisissent dans une liste avec une recherche, gardée sur le téléphone (sans réseau). Une valeur
 * absente de la liste reste possible (« Autre »).
 */
import { LIEUX_NAISSANCE } from '../enrolement/lieux-naissance';
import { SPECIALITES_ENROLEMENT } from '../enrolement/enrolement.service';
import { normaliser } from '../common/texte';
import { estUnTitre, METIERS } from './fonctions-du-lieu';

export interface ChoixTerrain {
  valeur: string;
  libelle: string;
  detail?: string;
}

/** Ce que l'on tape aussi pour la trouver (SVT, PC, Maths…) : la recherche lit le détail. */
const AUTRES_NOMS: Record<string, string> = {
  Mathématiques: 'Maths',
  'Sciences physiques': 'PC · Physique-Chimie · Sc. physiques',
  'Sciences de la vie et de la terre': 'SVT · Sciences naturelles',
  'Histoire-Géographie': 'HG · Histoire-Géo',
  'Éducation physique et sportive': 'EPS',
  Philosophie: 'Philo',
  'Lettres modernes': 'Lettres · Littérature',
};

/** Les spécialités hors matières : cycles, administration (DG, 07-08/12/2026). */
const SPECIALITES_AUTRES: ChoixTerrain[] = [
  ['Préscolaire', 'cycle'],
  ['Primaire', 'cycle'],
  ['Alphabétisation', 'cycle'],
  ['Post-alphabétisation', 'cycle'],
  ['Rescolarisation', 'cycle'],
  ['Pédagogie générale', 'enseignement'],
  ['Administration', 'administration · Adm'],
  ['Administration scolaire', 'administration'],
  ['Administration générale', 'administration'],
  ['Gestion scolaire', 'administration'],
  ['Secrétariat', 'administration'],
  ['Surveillance', 'administration · surveillant'],
].map(([valeur, detail]) => ({ valeur, libelle: valeur, detail }));

/** Une seule fois chaque valeur (« S.V.T » et « SVT » ne font pas deux lignes). */
export function sansDoublons(l: ChoixTerrain[]): ChoixTerrain[] {
  const vus = new Set<string>();
  return l.filter((o) => {
    const k = cle(o.valeur);
    if (!k || vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

/** « Professeur des CEG » et « PROFESSEUR CEG » : même clé (mots de liaison ôtés). */
function cle(t: string) {
  return normaliser(t)
    .replace(/\b(DES|DE|DU|D|LA|LE|L|ET)\b/g, ' ')
    .replace(/[^A-Z0-9]/g, '');
}

/** Nationalités proposées : celle des agents d'abord, puis celles des pays voisins. */
const NATIONALITES = [
  'Congolaise',
  'Congolaise (RDC)',
  'Camerounaise',
  'Gabonaise',
  'Centrafricaine',
  'Angolaise',
  'Tchadienne',
  'Rwandaise',
  'Béninoise',
  'Togolaise',
  'Sénégalaise',
  'Malienne',
  'Ivoirienne',
  'Française',
];
const HORS_CONGO = new Set(['Kinshasa', 'Cameroun']);
const DEPARTEMENTS_CONGO = new Set(LIEUX_NAISSANCE.slice(0, 12));

/** Les listes, par code de rubrique. `liste` lit une liste entière des référentiels. */
export async function listesDeChoixTerrain(
  liste: (l: string) => Promise<ChoixTerrain[]>,
): Promise<Record<string, ChoixTerrain[]>> {
  const [officiels, ecrits, postes] = await Promise.all([
    liste('GRADE_OFFICIEL'),
    liste('GRADE_ECRIT'),
    liste('POSTE'),
  ]);
  // Une abréviation d'un grade officiel (« Inst », « PCEG ») ne fait pas une ligne de plus
  const abreges = new Set(
    officiels.flatMap((g) => [cle(g.detail?.split(' · ')[0] ?? '')]),
  );
  return {
    GRADE: sansDoublons([
      ...officiels,
      ...ecrits.filter((g) => !abreges.has(cle(g.valeur))),
    ]),
    SPECIALITE: sansDoublons([
      ...SPECIALITES_ENROLEMENT.map((x) => ({
        valeur: x,
        libelle: x,
        detail: ['matière', AUTRES_NOMS[x]].filter(Boolean).join(' · '),
      })),
      ...SPECIALITES_AUTRES,
    ]),
    // Proposées, pas imposées (18/12/2026) : « Congolaise » d'abord ; une autre se tape (« Autre »)
    NATIONALITE: NATIONALITES.map((x, i) => ({
      valeur: x,
      libelle: x,
      detail: i ? undefined : 'la plupart des agents',
    })),
    // Les lieux du Congo, dans l'écriture unique des lieux de naissance (08/12/2026)
    LIEU_NAISSANCE: LIEUX_NAISSANCE.filter((x) => !HORS_CONGO.has(x))
      .sort((x, y) => x.localeCompare(y, 'fr'))
      .map((x) => ({
        valeur: x,
        libelle: x,
        detail: DEPARTEMENTS_CONGO.has(x) ? 'département' : undefined,
      })),
    // La fonction : celles du lieu de travail d'abord (voir fonctions-du-lieu), puis tous les postes
    FONCTION_STRUCTURE: sansDoublons(postes),
    // Le métier : « Enseignant » d'abord (la plupart des agents), sans les titres de chef, qui sont
    // des fonctions (19/12/2026)
    FONCTION: sansDoublons([
      ...postes.filter((x) => !estUnTitre(x.valeur)),
      ...METIERS.map((x) => ({ valeur: x, libelle: x })),
    ]).sort(
      (a, b) =>
        Number(cle(b.valeur) === 'ENSEIGNANT') -
        Number(cle(a.valeur) === 'ENSEIGNANT'),
    ),
  };
}
