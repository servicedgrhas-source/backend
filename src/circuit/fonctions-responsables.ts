import { normaliser } from '../common/texte';
import { estBureauDuSecretariat, posteResponsable } from './catalogue';

/**
 * La fonction écrite sur la fiche du personnel (« Fonction dans la structure ») et le responsable
 * de la structure dans l'organigramme disent la même chose (utilisateur, 05/12/2026 : « ces
 * fonctions ne devaient-elles pas exister dans les fiches du personnel ? ») :
 *  - nommer un responsable écrit sa fonction sur sa fiche ;
 *  - une fiche qui porte déjà la fonction du chef de sa structure est proposée comme responsable.
 */

/** Une fiche de femme (GENRE « F », « Féminin »…). */
export const estUneFemme = (genre: unknown) => /^F/.test(normaliser(genre));

/** Mots du titre au féminin, dans l'ordre où on les remplace (les plus longs d'abord). */
const FEMININ: [RegExp, string][] = [
  [/\bDirecteur\b/g, 'Directrice'],
  [/\bdirecteur\b/g, 'directrice'],
  [/\bInspecteur\b/g, 'Inspectrice'],
  [/\binspecteur\b/g, 'inspectrice'],
  [/\bCoordonnateur\b/g, 'Coordonnatrice'],
  [/\bcoordonnateur\b/g, 'coordonnatrice'],
  [/\bConseiller\b/g, 'Conseillère'],
  [/\bAttaché\b/g, 'Attachée'],
  [/\bgénéral\b/g, 'générale'],
  [/\bcentral\b(?! de)/g, 'centrale'],
  [/\bdépartemental\b/g, 'départementale'],
];

/**
 * Le titre selon la personne : « Directeur de cabinet » → « Directrice de cabinet » pour une femme.
 * « Chef du secrétariat central » reste tel quel (le secrétariat est central, pas la cheffe).
 */
export function titreSelonGenre(titre: string, genre: unknown) {
  if (!estUneFemme(genre)) return titre;
  // « Chef de service », « Chef de bureau », « Ministre », « Proviseur » : épicènes à la DGRHAS
  if (/^(Chef|Ministre|Proviseur|Secrétaire)\b/.test(titre)) return titre;
  return FEMININ.reduce((t, [r, x]) => t.replace(r, x), titre);
}

/** « DIRECTRICE CENTRALE » → « DIRECTEUR » : sans accents, au masculin, sans les précisions de niveau. */
function aComparer(t: unknown) {
  return normaliser(t)
    .replace(/\(.*?\)/g, ' ')
    .replace(/[’'`.-]/g, ' ')
    .replace(/\bDIRECTRICE\b/g, 'DIRECTEUR')
    .replace(/\bINSPECTRICE\b/g, 'INSPECTEUR')
    .replace(/\bCOORDONNATRICE\b/g, 'COORDONNATEUR')
    .replace(/\bCONSEILLERE\b/g, 'CONSEILLER')
    .replace(/\bATTACHEE\b/g, 'ATTACHE')
    .replace(/\bCHEFFE\b/g, 'CHEF')
    .replace(/\b(CENTRALE?|GENERALE?|DEPARTEMENTALE?)\b/g, ' ')
    .replace(/\b(PAR )?INTERIM\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Autres façons d'écrire le poste du chef, par type de structure (ce qu'on lit sur les fiches et
 * dans la liste « Poste » des référentiels).
 */
const AUTRES_ECRITURES: Record<string, string[]> = {
  CABINET: ['Directeur de cabinet', 'DIRCAB', 'Chef de cabinet'],
  MINISTERE: ['Ministre'],
  DIRECTION_GENERALE: ['Directeur général', 'DG'],
  DIRECTION_CENTRALE: ['Directeur central', 'Directeur'],
  DIRECTION_DGRHAS: ['Directeur'],
  DDEPPSA: ['Directeur départemental', 'DDEPPSA', 'DD'],
  INSPECTION_GENERALE: ['Inspecteur général'],
  SERVICE: ['Chef de service', 'Chef de service central'],
  SERVICE_DGRHAS: ['Chef de service'],
  SERVICE_DEPARTEMENTAL: ['Chef de service départemental', 'Chef de service'],
  BUREAU: ['Chef de bureau'],
  BUREAU_DGRHAS: ['Chef de bureau'],
  INSPECTION: [
    'Inspecteur chef de circonscription scolaire',
    'ICS',
    'Inspecteur coordonnateur',
    'Chef de l’inspection',
    'Chef d’inspection',
    // Comme l'écrivent les notes de nomination (19/12/2026)
    'Inspecteur chef de circonscription scolaire du primaire',
    'Inspecteur chef de circonscription du préscolaire',
    'Inspecteur coordonnateur des CEG',
    'Inspecteur coordonnateur des lycées',
  ],
  ETABLISSEMENT: [
    'Chef d’établissement',
    'Directeur d’école',
    'Directeur de l’école',
    'Directeur de collège',
    'Proviseur',
    'Directeur',
    // Comme l'écrivent les notes de nomination (19/12/2026)
    'Proviseur de lycée',
    'Directeur de CEG',
    'Directeur d’école primaire',
    'Directeur de centre d’éducation préscolaire',
    'Directeur de centre d’alphabétisation et de rescolarisation',
  ],
};

/** Toutes les écritures reconnues du chef d'une structure, prêtes à comparer. */
export function ecrituresDuChef(s: {
  type: string;
  cycle?: string | null;
  sigle?: string | null;
}) {
  return new Set(
    [
      posteResponsable(s),
      ...(AUTRES_ECRITURES[s.type] ?? []),
      // Le Bureau du Secrétariat s'appelait « secrétariat de direction » jusqu'au 19/12/2026
      ...(estBureauDuSecretariat(s)
        ? ['Chef du secrétariat', 'Chef du secrétariat de direction']
        : []),
    ]
      .map(aComparer)
      .filter(Boolean),
  );
}

/** La fonction écrite sur la fiche est-elle celle du chef de cette structure ? */
export function estLaFonctionDuChef(
  fonction: unknown,
  s: { type: string; cycle?: string | null; sigle?: string | null },
) {
  const f = aComparer(fonction);
  return !!f && ecrituresDuChef(s).has(f);
}

/**
 * Postes ajoutés à la liste « Poste » (Administration › Référentiels), proposés dans « Fonction
 * dans la structure » de la fiche : ceux du Cabinet et des chefs d'établissement qui manquaient.
 */
export const POSTES_AJOUTES = [
  'Chef du secrétariat central',
  'Chef du protocole',
  'Chef de la sécurité',
  'Secrétaire particulier',
  'Conseiller technique',
  'Directeur d’école',
  'Directeur de collège',
  'Proviseur',
  'Censeur',
  'Responsable de centre d’alphabétisation',
];
