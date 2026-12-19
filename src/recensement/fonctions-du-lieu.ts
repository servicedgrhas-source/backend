/**
 * Les fonctions proposées sur le terrain (19/12/2026) : la fonction, c'est ce que la personne fait
 * là où elle travaille (directeur général de la DGRHAS, chef du bureau du fichier, collaborateur au
 * service des recrutements, surveillant ou intendant d'un lycée…). Elle se choisit au recensement ;
 * une nomination connue est affichée d'office.
 *
 * Le téléphone met en tête le titre du chef du lieu (`posteResponsable`), puis ces fonctions ; la
 * première de chaque liste est la plus courante. La liste des postes (Administration › Référentiels)
 * vient après, et une autre fonction reste possible.
 */

const SOUTIEN = ['Chauffeur', 'Planton', 'Gardien', 'Technicien de surface'];
const ADMINISTRATION = [
  'Collaborateur',
  'Secrétaire',
  'Informaticien',
  'Comptable',
  'Statisticien',
  'Archiviste',
  'Opérateur de saisie',
  ...SOUTIEN,
];
/** Une direction : le secrétariat particulier du directeur en plus. */
const DIRECTION = [
  'Collaborateur',
  'Secrétaire',
  'Secrétaire particulier',
  ...ADMINISTRATION.slice(2),
];
const INSPECTION = [
  'Économe',
  'Secrétaire',
  'Collaborateur',
  'Chef de division',
  ...ADMINISTRATION.slice(2),
];
const PETITE_ECOLE = [
  'Enseignant',
  'Économe',
  'Secrétaire',
  'Surveillant',
  'Planton',
  'Gardien',
  'Technicien de surface',
];
const VIE_SCOLAIRE = [
  'Secrétaire',
  'Chargé de la scolarité',
  'Bibliothécaire',
  'Technicien de laboratoire',
  'Informaticien',
  'Infirmier',
  'Conseiller d’orientation',
  ...SOUTIEN,
];

/** Par type de structure, avec le cycle pour une école ou une inspection (« ETABLISSEMENT:LYCEE »). */
export const FONCTIONS_PAR_LIEU: Record<string, string[]> = {
  'ETABLISSEMENT:PRESCOLAIRE': PETITE_ECOLE,
  'ETABLISSEMENT:PRIMAIRE': PETITE_ECOLE,
  'ETABLISSEMENT:ALPHABETISATION': [
    'Enseignant',
    'Animateur',
    ...PETITE_ECOLE.slice(1),
  ],
  'ETABLISSEMENT:COLLEGE': [
    'Enseignant',
    'Directeur des études',
    'Surveillant général',
    'Surveillant',
    'Économe',
    ...VIE_SCOLAIRE,
  ],
  'ETABLISSEMENT:LYCEE': [
    'Enseignant',
    'Directeur des études',
    'Censeur',
    'Surveillant général',
    'Surveillant',
    'Intendant',
    'Économe',
    ...VIE_SCOLAIRE,
  ],
  ETABLISSEMENT: [
    'Enseignant',
    'Directeur des études',
    'Surveillant général',
    'Surveillant',
    'Économe',
    'Intendant',
    ...VIE_SCOLAIRE,
  ],
  'INSPECTION:PRESCOLAIRE': [
    'Conseiller pédagogique',
    'Inspecteur chargé des activités pédagogiques',
    ...INSPECTION,
  ],
  'INSPECTION:PRIMAIRE': [
    'Conseiller pédagogique',
    'Inspecteur chargé des activités pédagogiques',
    'Conseiller technique d’alphabétisation et de rescolarisation',
    ...INSPECTION,
  ],
  'INSPECTION:COLLEGE': [
    'Inspecteur chargé des activités pédagogiques',
    'Inspecteur délégué chargé des activités pédagogiques',
    ...INSPECTION,
  ],
  'INSPECTION:LYCEE': ['Inspecteur délégué', ...INSPECTION],
  INSPECTION: [
    'Conseiller pédagogique',
    'Inspecteur chargé des activités pédagogiques',
    'Inspecteur délégué',
    ...INSPECTION,
  ],
  MINISTERE: ['Collaborateur', 'Conseiller', ...DIRECTION.slice(1)],
  CABINET: [
    'Collaborateur',
    'Conseiller',
    'Attaché au Cabinet',
    ...DIRECTION.slice(1),
  ],
  INSPECTION_GENERALE: [
    'Collaborateur',
    'Inspecteur divisionnaire',
    'Inspecteur pédagogique et andragogique',
    'Inspecteur administratif financier et du patrimoine',
    ...DIRECTION.slice(1),
  ],
  DIRECTION_GENERALE: DIRECTION,
  DGRHAS: DIRECTION,
  ORGANISME_TUTELLE: [
    'Collaborateur',
    'Inspecteur itinérant',
    'Chercheur',
    ...DIRECTION.slice(1),
  ],
  DIRECTION_CENTRALE: [
    'Collaborateur',
    'Inspecteur itinérant',
    ...DIRECTION.slice(1),
  ],
  DIRECTION_DGRHAS: [
    'Collaborateur',
    'Inspecteur itinérant',
    ...DIRECTION.slice(1),
  ],
  DDEPPSA: DIRECTION,
  SERVICE: ADMINISTRATION,
  SERVICE_DGRHAS: ADMINISTRATION,
  SERVICE_DEPARTEMENTAL: ADMINISTRATION,
  BUREAU: ADMINISTRATION,
  BUREAU_DGRHAS: ADMINISTRATION,
};

/** Un titre de chef est une fonction, jamais un métier : il n'est pas proposé dans « Profession (métier) ». */
export const estUnTitre = (t: string) =>
  /^(CHEF|DIRECT(EUR|RICE)|MINISTRE|PROVISEUR|CENSEUR|RESPONSABLE|COLLABORAT|POINT FOCAL|CORRESPONDANT|CONSEILLER$|ATTACHE AU CABINET|SURVEILLANT GENERAL|INSPECTEUR (GENERAL|CHEF|COORDONNATEUR))/.test(
    t.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim(),
  );

/** Des métiers qui manquaient à la liste des postes. */
export const METIERS = [
  'Agent administratif',
  'Comptable',
  'Informaticien',
  'Infirmier',
  'Statisticien',
  'Archiviste',
  'Opérateur de saisie',
  'Planton',
];
