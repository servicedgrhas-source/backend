import type { Role } from '../entities';

/**
 * Postes de travail et leurs attributions officielles (DG, 04/12/2026 : « les comptes se créent par
 * poste ; le chef du bureau du recrutement ne voit pas ce que voit le chef du bureau du fichier : on
 * crée les accès en fonction des attributions de l'arrêté »).
 *
 * Sources : les ARRÊTÉS (DG, 04/12/2026 : « sers-toi des arrêtés, pas des décrets »), dossier
 * « 29112026/DECRET ET ARRETE » :
 * - arrêté n° 8271/MEPSA-CAB du 21 septembre 2018 : services et bureaux de la DGRHAS ;
 * - le directeur général seul n'a pas d'arrêté : ses missions viennent du décret n° 2017-517 ;
 * - arrêté n° 15351/MEPPSA-CAB du 11 juillet 2024 : services des directions départementales.
 *
 * Pour chaque poste : ses missions (texte officiel, recopié), son chef, le rôle de départ du compte
 * (ses boutons) et les rubriques du menu où il travaille ou qu'il consulte. Le reste lui est masqué.
 * Un service ou une direction reçoit tout ce que font ses bureaux (il les contrôle).
 */
export interface Attribution {
  /** Sigles de la structure dans l'organigramme (le premier trouvé sert). */
  sigles: string[];
  intitule: string;
  /** Nom court du rôle proposé (60 caractères au plus, unique). */
  court: string;
  chef: string;
  /** Texte et article qui fixent ces attributions. */
  texte: string;
  missions: string[];
  /** Rôle de départ du compte du poste (ses boutons, son niveau dans les circuits). */
  base: Role;
  /** Rubriques où le poste travaille. */
  travaille: string[];
  /** Rubriques que le poste consulte (lecture seule). */
  consulte: string[];
  /** Ce que le système ne fait pas encore pour ce poste. */
  limite?: string;
}

const A8271 = 'Arrêté n° 8271/MEPSA-CAB du 21 septembre 2018';
const D517 = 'Décret n° 2017-517 du 29 décembre 2017';
const A15351 = 'Arrêté n° 15351/MEPPSA-CAB du 11 juillet 2024';

/** Ce que chaque poste de la DGRHAS a, en plus de ses rubriques : les demandes à viser à son étape. */
export const TRAVAIL_COMMUN = ['/prestations'];
/** Ce que chaque poste de la DGRHAS consulte : les fiches du personnel et les structures. */
export const CONSULTATION_COMMUNE = [
  '/personnel/agents',
  '/structures',
  '/ecoles',
];

const RECRUTEMENT = [
  '/candidats',
  '/transmission',
  '/reception',
  '/recrutement',
  '/commission',
  '/pilotage',
  '/enrolement/campagne',
  '/enrolement/saisie',
  '/enrolement/base',
  '/enrolement/recommandations',
  '/enrolement/volontaires',
  '/notes/enrolement',
];
const MOUVEMENT = [
  '/lots',
  '/affectations',
  '/recommandations',
  '/enrolement/repartition',
  '/mutations/nouvelle',
  '/mutations',
  '/mutations/recommandations',
  '/nominations',
  '/nominations/placer',
  '/notes/affectation',
  '/notes/mutation',
  '/notes/nomination',
];
const CONTROLE = [
  '/recensement',
  '/recensement/campagnes',
  '/recensement/terrain',
  '/recensement/recenseurs',
  '/personnel/presence',
  '/personnel/etats-nominatifs',
  '/personnel/sans-ecole',
  '/enrolement/bottin',
  '/enrolement/bottin/communautaires',
  '/doublons',
  '/rapprochement',
  '/structures/besoins-administratifs',
  '/ecoles/besoins',
  '/enrolement/besoins',
];
const FICHIER = [
  '/personnel/agents',
  '/personnel/import',
  '/personnel/retraits',
  '/personnel/sans-ecole',
  '/personnel/etats-nominatifs',
  '/personnel/evaluations',
  '/doublons',
];
const CARRIERE = [
  '/personnel/retards-echelons',
  '/personnel/agents',
  '/personnel/evaluations',
];
const NOTES = [
  '/notes/affectation',
  '/notes/mutation',
  '/notes/enrolement',
  '/notes/nomination',
];

const missionsCarriere = (corps: string) => [
  `préparer les opérations relatives aux avancements, aux promotions, aux reclassements, aux révisions des situations administratives, aux reconstitutions des carrières administratives et aux promotions sur liste d’aptitude${corps}`,
  'assurer le suivi des textes relatifs aux avancements, aux promotions, aux reclassements, aux révisions des situations administratives, aux reconstitutions des carrières et aux promotions sur liste d’aptitude dans le circuit d’approbation',
];
const bureauCarriere = (
  sigles: string[],
  intitule: string,
  court: string,
  article: string,
  corps = '',
  limite?: string,
): Attribution => ({
  sigles,
  intitule,
  court,
  chef: 'Chef de bureau',
  texte: `${A8271}, ${article}`,
  missions: missionsCarriere(corps),
  base: 'AGENT',
  travaille: CARRIERE,
  consulte: ['/administration/regles'],
  limite,
});
const PAR_LETTRE =
  'Le système ne répartit pas encore les instituteurs par lettre du nom : ce bureau voit tous les agents.';

/**
 * Attributions de la DGRHAS, dans l'ordre de l'arrêté. Un service ou une direction n'écrit que ses
 * missions : ses rubriques sont celles de ses bureaux (calculées par `rubriquesDuPoste`).
 */
export const ATTRIBUTIONS_DGRHAS: Attribution[] = [
  {
    sigles: ['DGRHAS'],
    intitule:
      'Direction générale des ressources humaines et de l’administration scolaire',
    court: 'Directeur général (DGRHAS)',
    chef: 'Directeur général',
    texte: `${D517}, article premier`,
    missions: [
      'préparer les dossiers de recrutement des personnels du ministère',
      'gérer le fichier des personnels',
      'assurer la gestion des carrières administratives des personnels',
      'gérer le mouvement des personnels en fonction des demandes des directions pédagogiques et des directions techniques',
      'assurer l’encadrement administratif des personnels du ministère avec la collaboration des directions pédagogiques et techniques',
      'participer à l’encadrement pédagogique des personnels',
      'gérer les relations avec les partenaires sociaux',
      'procéder aux analyses et faire des suggestions en vue de réaliser les objectifs du ministère en matière d’administration scolaire',
      'mener toutes études relatives à l’amélioration de la gestion administrative des personnels',
      'assurer la formation continue des personnels',
      'coordonner les activités des directions départementales',
    ],
    base: 'DG',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['SD-DGRHAS'],
    intitule: 'Secrétariat de direction',
    court: 'Chef du secrétariat de direction (DGRHAS)',
    chef: 'Secrétaire de direction',
    texte: `${A8271}, article 3`,
    missions: [
      'réceptionner et expédier le courrier',
      'analyser sommairement les correspondances et autres documents administratifs',
      'saisir et reprographier les correspondances et autres documents administratifs',
      'et, d’une manière générale, exécuter toute autre tâche qui peut lui être confiée',
    ],
    base: 'SECRETARIAT',
    travaille: NOTES,
    consulte: [],
  },
  {
    sigles: ['SD-DGRHAS-BC'],
    intitule: 'Bureau du courrier',
    court: 'Bureau du courrier (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 5`,
    missions: [
      'réceptionner, enregistrer et diffuser le courrier',
      'expédier tout document administratif',
      'reprographier les correspondances et autres documents administratifs',
    ],
    base: 'AGENT',
    travaille: ['/demandes/nouvelle'],
    consulte: [],
  },
  {
    sigles: ['SD-DGRHAS-BE'],
    intitule: 'Bureau des études',
    court: 'Bureau des études (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 6`,
    missions: [
      'mener des études spécifiques sur les dossiers de la direction générale des ressources humaines et de l’administration scolaire',
      'analyser et faire la synthèse des documents administratifs internes et externes à la direction générale',
    ],
    base: 'BUREAU_ETUDES',
    travaille: NOTES,
    consulte: [
      '/personnel',
      '/statistiques',
      '/enrolement/statistiques',
      '/mutations/statistiques',
      '/enrolement/tableau',
      '/affectations',
      '/mutations',
      '/nominations',
      '/enrolement/base',
      '/recrutement',
    ],
  },
  {
    sigles: ['SD-DGRHAS-BRP'],
    intitule: 'Bureau des relations publiques',
    court: 'Bureau des relations publiques (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 7`,
    missions: [
      'gérer les agendas de la direction générale',
      'assurer la diffusion des informations en interne et en externe',
      'assurer les relations publiques de la direction générale',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel'],
    limite: 'Le système n’a pas d’agenda ni de diffusion d’informations.',
  },
  {
    sigles: ['DRSC'],
    intitule: 'Direction des recrutements et du suivi des carrières',
    court: 'Directeur des recrutements et des carrières (DRSC)',
    chef: 'Directeur',
    texte: `${A8271}, article 8`,
    missions: [
      'préparer les dossiers de recrutement des personnels à soumettre à la fonction publique',
      'suivre les dossiers de recrutement des personnels',
      'assurer les opérations de suivi des carrières des personnels',
      'préparer et publier le mouvement des personnels du ministère',
      'organiser le contrôle et le recensement physique régulier des personnels',
      'régler les contentieux des personnels',
      'participer à la mise à jour des données statistiques pour une maîtrise des effectifs en vue d’une gestion prospective des personnels',
      'tenir le fichier et les dossiers individuels des personnels',
    ],
    base: 'DIRECTEUR',
    travaille: [],
    consulte: [
      '/personnel',
      '/statistiques',
      '/enrolement/statistiques',
      '/mutations/statistiques',
      '/enrolement/tableau',
    ],
  },
  {
    sigles: ['SR'],
    intitule: 'Service des recrutements',
    court: 'Chef du service des recrutements',
    chef: 'Chef de service',
    texte: `${A8271}, article 10`,
    missions: [
      'préparer les dossiers de recrutement des personnels à soumettre à la fonction publique',
      'suivre les dossiers d’engagement et de recrutement des personnels',
      'préparer et publier le mouvement des personnels du ministère',
      'organiser le contrôle et le recensement physique réguliers des personnels du ministère',
      'tenir le fichier et les dossiers individuels des personnels',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['BRS'],
    intitule: 'Bureau des recrutements et du suivi',
    court: 'Bureau des recrutements et du suivi',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 12`,
    missions: [
      'préparer les dossiers de recrutement des personnels à soumettre à la fonction publique',
      'suivre les dossiers d’engagement et de recrutement des personnels',
    ],
    base: 'AGENT',
    travaille: RECRUTEMENT,
    consulte: [
      '/statistiques',
      '/enrolement/statistiques',
      '/enrolement/tableau',
    ],
  },
  {
    sigles: ['BMP'],
    intitule: 'Bureau du mouvement des personnels',
    court: 'Bureau du mouvement des personnels',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 13`,
    missions: [
      'préparer et publier les textes de nomination, d’affectation, de mutation et de réutilisation des personnels',
      'préparer et publier les textes de détachement et de rapprochement de conjoints des personnels',
    ],
    base: 'AGENT',
    travaille: MOUVEMENT,
    consulte: ['/statistiques', '/mutations/statistiques', '/enrolement/base'],
  },
  {
    sigles: ['BCRP', 'BR'],
    intitule: 'Bureau du contrôle et du recensement physique',
    court: 'Bureau du contrôle et du recensement physique',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 14`,
    missions: [
      'organiser le contrôle et le recensement physique réguliers des personnels',
      'assurer la maîtrise des effectifs des personnels',
      'assurer la gestion prospective des personnels',
    ],
    base: 'AGENT',
    travaille: CONTROLE,
    consulte: ['/personnel', '/personnel/retraits', '/statistiques'],
  },
  {
    sigles: ['BF'],
    intitule: 'Bureau du fichier des personnels',
    court: 'Bureau du fichier des personnels',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 15`,
    missions: [
      'gérer la base de données des personnels du ministère',
      'assurer la mise à jour des données statistiques des personnels du ministère',
      'assurer la gestion des dossiers physiques individuels des personnels',
    ],
    base: 'AGENT',
    travaille: FICHIER,
    consulte: [
      '/personnel',
      '/statistiques',
      '/enrolement/statistiques',
      '/mutations/statistiques',
    ],
  },
  {
    sigles: ['SSC'],
    intitule: 'Service du suivi des carrières',
    court: 'Chef du service du suivi des carrières',
    chef: 'Chef de service',
    texte: `${A8271}, article 16`,
    missions: [
      'assurer les opérations de suivi des carrières des personnels',
      'régler le contentieux des personnels',
      'traiter les dossiers des primes, indemnités et prises en charge en solde, en vue de leur mandatement',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  bureauCarriere(
    ['SSC-BIAP'],
    'Bureau du suivi des carrières des instituteurs adjoints et autres enseignants du préscolaire',
    'Bureau carrières instituteurs adjoints et préscolaire',
    'article 18',
  ),
  bureauCarriere(
    ['SSC-BI1'],
    'Bureau du suivi des carrières des instituteurs I : de A à L',
    'Bureau carrières instituteurs I (A à L)',
    'articles 18 et 19',
    '',
    PAR_LETTRE,
  ),
  bureauCarriere(
    ['SSC-BI2'],
    'Bureau du suivi des carrières des instituteurs II : de M à N',
    'Bureau carrières instituteurs II (M à N)',
    'articles 18 et 19',
    '',
    PAR_LETTRE,
  ),
  bureauCarriere(
    ['SSC-BI3'],
    'Bureau du suivi des carrières des instituteurs III : de O à Z',
    'Bureau carrières instituteurs III (O à Z)',
    'articles 18 et 19',
    '',
    PAR_LETTRE,
  ),
  bureauCarriere(
    ['BSCIP'],
    'Bureau du suivi des carrières des instituteurs principaux',
    'Bureau carrières instituteurs principaux',
    'article 20',
  ),
  bureauCarriere(
    ['SSC-BPCL'],
    'Bureau du suivi des carrières des professeurs des collèges et des lycées',
    'Bureau carrières professeurs collèges et lycées',
    'article 21',
  ),
  bureauCarriere(
    ['SSC-BPAT'],
    'Bureau du suivi des carrières des personnels administratifs et techniques',
    'Bureau carrières personnels administratifs et techniques',
    'article 22',
    ' du personnel d’orientation scolaire et professionnelle, du personnel du contrôle et d’inspection des services, du personnel technique, du personnel administratif et économique',
  ),
  {
    sigles: ['BPIPCS'],
    intitule: 'Bureau des primes, indemnités et prises en charge en solde',
    court: 'Bureau des primes, indemnités et prises en charge',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 23`,
    missions: [
      'procéder au traitement des dossiers des primes, des indemnités et des prises en charge en solde en vue de leur mandatement',
      'élaborer les dossiers relatifs à la prise en charge des émoluments de vacation et autres prestations, des frais de mise en route liés aux mouvements des personnels, des frais de transport personnel et bagages des agents admis à faire valoir leurs droits à la retraite',
    ],
    base: 'AGENT',
    travaille: [
      '/enrolement/bourse',
      '/enrolement/mise-en-route',
      '/enrolement/regularisations',
    ],
    consulte: ['/enrolement/bottin', '/enrolement/base'],
  },
  {
    sigles: ['SSC-BC'],
    intitule: 'Bureau du contentieux',
    court: 'Bureau du contentieux (carrières)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 24`,
    missions: [
      'veiller à l’application des règlements en vigueur',
      'déclencher et faire exécuter les procédures judiciaires',
      'préparer les éléments d’appréciation en cas de recours judiciaire ou administratif',
      'procéder à la suspension, au rétablissement et à l’arrêt des mandatements des agents',
    ],
    base: 'AGENT',
    travaille: ['/enrolement/bourse'],
    consulte: [
      '/enrolement/regularisations',
      '/personnel/retraits',
      '/mutations',
    ],
  },
  {
    sigles: ['DFC'],
    intitule: 'Direction de la formation continue',
    court: 'Directeur de la formation continue (DFC)',
    chef: 'Directeur',
    texte: `${A8271}, article 25`,
    missions: [
      'promouvoir la politique de formation et de perfectionnement des personnels du ministère',
      'suivre le déroulement de la formation et du perfectionnement des personnels',
      'établir les attestations de mise en stage et de fin de stage des agents',
      'proposer les plans de formation des personnels',
    ],
    base: 'DIRECTEUR',
    travaille: [],
    consulte: ['/statistiques'],
    limite:
      'Le système n’a pas encore de module de la formation continue (stages, plans de formation) : ce poste travaille sur les demandes et consulte le personnel.',
  },
  {
    sigles: ['SSS'],
    intitule: 'Service du suivi des stages',
    court: 'Chef du service du suivi des stages',
    chef: 'Chef de service',
    texte: `${A8271}, article 27`,
    missions: [
      'établir les attestations de mise en stage et de fin de stage des agents',
      'suivre le déroulement de la formation et du perfectionnement des personnels du ministère',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['BAMSFS'],
    intitule: 'Bureau des attestations de mise en stage et de fin de stage',
    court: 'Bureau des attestations de stage',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 29`,
    missions: [
      'établir les attestations de mise en stage et de fin de stage des agents',
      'mettre au point les données statistiques des personnels en formation et en fin de formation',
      'mettre à jour le fichier des agents du ministère en formation et en fin de formation',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel'],
  },
  {
    sigles: ['SSS-BSDF'],
    intitule: 'Bureau du suivi du déroulement de la formation',
    court: 'Bureau du suivi du déroulement de la formation',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 30`,
    missions: [
      'évaluer l’impact des formations et du perfectionnement des personnels du ministère',
      'assurer le suivi des curricula des personnels en formation',
      'mettre au point les outils de suivi de la formation et du perfectionnement réalisés',
      'recueillir les préoccupations des agents en formation',
      'répertorier et entretenir des contacts permanents avec des institutions de formation',
      'fournir les informations utiles à la formation aux personnels mis en stage',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel'],
  },
  {
    sigles: ['DFC-SFP'],
    intitule: 'Service de la formation et du perfectionnement',
    court: 'Chef du service de la formation et du perfectionnement',
    chef: 'Chef de service',
    texte: `${A8271}, article 31`,
    missions: [
      'promouvoir la politique de formation et du perfectionnement des personnels du ministère',
      'proposer les plans de formation des personnels',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['DFC-SFP-BFP'],
    intitule: 'Bureau de la formation et du perfectionnement',
    court: 'Bureau de la formation et du perfectionnement',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 33`,
    missions: [
      'identifier et centraliser les besoins en formation et en recyclage des personnels',
      'participer à la fixation des quotas d’entrée dans les instituts et écoles de formation',
      'mettre à la disposition des personnels des informations liées à la formation et au perfectionnement',
      'maîtriser les effectifs des agents à former',
      'assurer le renforcement des capacités des personnels du ministère',
      'orienter et suivre les activités de formation continue initiées au niveau des départements',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel', '/statistiques'],
  },
  {
    sigles: ['DFC-SFP-BEPF'],
    intitule: 'Bureau de l’élaboration des plans de formation',
    court: 'Bureau des plans de formation',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 34`,
    missions: [
      'élaborer et proposer les plans de formation',
      'participer à toute réflexion liée à la formation continue',
      'assurer la promotion des projets de formation auprès des partenaires financiers et autres donateurs',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel'],
  },
  {
    sigles: ['DAAF'],
    intitule: 'Direction des affaires administratives et financières',
    court: 'Directeur des affaires administratives et financières',
    chef: 'Directeur',
    texte: `${A8271}, article 35`,
    missions: [
      'assurer la gestion administrative de la direction générale',
      'exprimer les besoins en personnels de la direction générale',
      'gérer les relations avec les partenaires sociaux',
      'gérer les finances et le matériel de la direction générale',
      'gérer les archives et la documentation',
    ],
    base: 'DIRECTEUR',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['SAARH'],
    intitule: 'Service des affaires administratives et des ressources humaines',
    court: 'Chef du service des affaires administratives et RH',
    chef: 'Chef de service',
    texte: `${A8271}, article 37`,
    missions: [
      'assurer la gestion administrative de la direction générale',
      'exprimer les besoins en personnels de la direction générale',
      'gérer les relations avec les partenaires sociaux',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['SAARH-BAA'],
    intitule: 'Bureau des affaires administratives',
    court: 'Bureau des affaires administratives',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 39`,
    missions: [
      'préparer, rédiger et analyser les actes administratifs',
      'procéder à l’étude et à l’exploitation des rapports',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: NOTES,
  },
  {
    sigles: ['BRH'],
    intitule: 'Bureau des ressources humaines',
    court: 'Bureau des ressources humaines (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 40`,
    missions: [
      'gérer les ressources humaines de la direction générale',
      'exprimer les besoins en personnels de la direction générale',
      'mettre en œuvre la politique de dialogue social avec les partenaires sociaux',
      'assurer le classement, le rangement et la distribution des bulletins de solde des agents du ministère',
      'connaître du contentieux',
    ],
    base: 'AGENT',
    travaille: ['/structures/besoins-administratifs'],
    consulte: ['/personnel'],
  },
  {
    sigles: ['SFM'],
    intitule: 'Service des finances et du matériel',
    court: 'Chef du service des finances et du matériel',
    chef: 'Chef de service',
    texte: `${A8271}, article 41`,
    missions: [
      'élaborer le budget de la direction générale des ressources humaines et de l’administration scolaire',
      'contribuer à l’élaboration du budget du ministère',
      'gérer les finances et le matériel de la direction générale',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['SFM-BF'],
    intitule: 'Bureau des finances',
    court: 'Bureau des finances (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 43`,
    missions: [
      'élaborer le budget de la direction générale des ressources humaines et de l’administration scolaire',
      'contribuer à l’élaboration du budget du ministère',
      'exécuter le budget de la direction générale',
      'procéder au paiement des émoluments de vacation et autres prestations des agents du ministère, des frais de mise en route relatifs au mouvement des personnels du ministère, des frais de transport personnel et bagages des agents admis à faire valoir leurs droits à la retraite',
    ],
    base: 'AGENT',
    travaille: ['/enrolement/mise-en-route'],
    consulte: ['/enrolement/bourse'],
    limite: 'Le système ne tient pas le budget de la direction générale.',
  },
  {
    sigles: ['SFM-BM'],
    intitule: 'Bureau du matériel',
    court: 'Bureau du matériel (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 44`,
    missions: [
      'gérer le matériel de la direction générale des ressources humaines et de l’administration scolaire',
      'assurer la maintenance du matériel de la direction générale',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: [],
    limite: 'Le système ne gère pas le matériel.',
  },
  {
    sigles: ['DAAF-SAD'],
    intitule: 'Service des archives et de la documentation',
    court: 'Chef du service des archives et de la documentation',
    chef: 'Chef de service',
    texte: `${A8271}, article 45`,
    missions: [
      'gérer les archives et la documentation de la direction générale',
      'élaborer le répertoire des archives',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['DAAF-SAD-BA'],
    intitule: 'Bureau des archives',
    court: 'Bureau des archives (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 47`,
    missions: [
      'réceptionner, classer, répertorier, inventorier et conserver les documents produits par les administrations centrales et autres services publics',
      'traiter et conserver les archives de la direction générale',
      'établir les statistiques des archives',
      'renseigner les usagers',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: [...NOTES, '/rapprochement'],
  },
  {
    sigles: ['DAAF-SAD-BD'],
    intitule: 'Bureau de la documentation',
    court: 'Bureau de la documentation (DGRHAS)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 48`,
    missions: [
      'réceptionner, classer, répertorier, inventorier et conserver les ressources documentaires de la direction générale',
      'traiter et conserver les ressources documentaires de la direction générale',
      'établir les statistiques des ressources documentaires et des consultations documentaires',
      'renseigner les usagers',
      'publier et diffuser les textes relatifs à l’administration scolaire susceptibles d’aider à la réalisation des tâches quotidiennes de la direction générale',
      'assurer l’harmonisation des techniques et des normes documentaires',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: NOTES,
  },
  {
    sigles: ['DCDD'],
    intitule: 'Direction de la coordination des directions départementales',
    court: 'Directeur de la coordination des DD (DCDD)',
    chef: 'Directeur',
    texte: `${A8271}, article 49`,
    missions: [
      'coordonner les activités des directions départementales',
      'suivre les activités administratives des directions départementales',
      'analyser et synthétiser les dossiers en provenance des directions départementales ainsi que ceux qui leur sont destinés',
      'préparer et suggérer toute étude sur le développement du système éducatif à l’échelon départemental',
      'centraliser les besoins exprimés en matériel et en équipement des directions départementales',
    ],
    base: 'DIRECTEUR',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['DCDD-SCRH'],
    intitule: 'Service de la coordination des ressources humaines',
    court: 'Chef du service de la coordination des RH',
    chef: 'Chef de service',
    texte: `${A8271}, article 51`,
    missions: [
      'coordonner les activités de gestion des ressources humaines des directions départementales',
      'analyser et synthétiser les dossiers des ressources humaines en provenance des directions départementales ainsi que ceux qui leur sont destinés',
      'centraliser les besoins en ressources humaines exprimés par les directions départementales',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['DCDD-SCRH-BAS'],
    intitule: 'Bureau des analyses et des synthèses',
    court: 'Bureau des analyses et des synthèses',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 53`,
    missions: [
      'analyser et synthétiser les dossiers relatifs aux ressources humaines des directions départementales',
      'centraliser les besoins exprimés en ressources humaines des directions départementales',
    ],
    base: 'AGENT',
    travaille: [
      '/enrolement/rapprochement-rapports',
      '/personnel/etats-nominatifs',
      '/structures/besoins-administratifs',
      '/ecoles/besoins',
      '/enrolement/besoins',
    ],
    consulte: ['/personnel'],
  },
  {
    sigles: ['DCDD-SCRH-BR'],
    intitule: 'Bureau de la recherche',
    court: 'Bureau de la recherche (DCDD)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 54`,
    missions: [
      'participer aux études sur le développement des ressources humaines à l’échelon départemental',
      'suggérer toute mesure relative à l’amélioration de la qualité des prestations fournies en matière de ressources humaines',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/personnel', '/statistiques', '/ecoles/besoins'],
  },
  {
    sigles: ['DCDD-SCAS'],
    intitule: 'Service de la coordination de l’administration scolaire',
    court: 'Chef du service de la coordination de l’admin. scolaire',
    chef: 'Chef de service',
    texte: `${A8271}, article 55`,
    missions: [
      'coordonner et suivre les activités des directions départementales en matière d’administration scolaire',
      'analyser et synthétiser les dossiers en provenance des directions départementales ainsi que ceux qui leur sont destinés',
      'centraliser les besoins exprimés en matériels et en équipements des directions départementales',
    ],
    base: 'CHEF_SERVICE',
    travaille: [],
    consulte: [],
  },
  {
    sigles: ['DCDD-SCAS-BCS'],
    intitule: 'Bureau de la coordination et du suivi',
    court: 'Bureau de la coordination et du suivi (DCDD)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 57`,
    missions: [
      'coordonner les activités des directions départementales',
      'faire le suivi du fonctionnement des directions départementales en matière d’administration scolaire',
    ],
    base: 'AGENT',
    travaille: [
      '/ecoles/repertoire',
      '/ecoles/noms',
      '/ecoles/classes-du-fichier',
    ],
    consulte: [],
  },
  {
    sigles: ['DCDD-SCAS-BC'],
    intitule: 'Bureau de la centralisation',
    court: 'Bureau de la centralisation (DCDD)',
    chef: 'Chef de bureau',
    texte: `${A8271}, article 58`,
    missions: [
      'centraliser les besoins exprimés en matériels et en équipements des directions départementales',
      'assurer la satisfaction des besoins en matériels et en équipements exprimés par les directions départementales',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: ['/structures/besoins-administratifs'],
    limite: 'Le système ne gère pas les besoins en matériel et en équipement.',
  },
  {
    // Un par direction centrale (DRSC, DFC, DAAF, DCDD), tous au sigle BS : le même poste (19/12/2026)
    sigles: ['BS'],
    intitule: 'Bureau du Secrétariat',
    court: 'Bureau du Secrétariat (direction centrale)',
    chef: 'Secrétaire (rang de chef de bureau)',
    texte: `${A8271}, article 60`,
    missions: [
      'chaque direction centrale dispose d’un secrétariat dirigé et animé par un secrétaire qui a rang de chef de bureau',
    ],
    base: 'AGENT',
    travaille: [],
    consulte: [],
    limite: 'L’arrêté ne détaille pas ses missions.',
  },
];

/**
 * Le Bureau du Secrétariat d'une direction centrale hors de la DGRHAS (19/12/2026) : ce que dit le
 * texte de sa direction générale. L'IGEPSA seule détaille ses missions.
 */
export function attributionDuSecretariat(
  directionGenerale: string | null,
  direction: string | null,
) {
  const article: Record<string, string> = {
    DGEB: 'Décret n° 2017-516 du 29 décembre 2017, article 14',
    DGES: 'Arrêté n° 8267/MEPSA-CAB du 21 septembre 2018, article 69',
    DGAENF: 'Arrêté n° 8268/MEPSA-CAB du 21 septembre 2018, article 45',
    IGEPSA: `Arrêté n° 9646/MEPSA/CAB${direction === 'IPA' ? ', article 10' : direction === 'DAAF-IGEPSA' ? ', article 47' : ''}`,
  };
  const texte = article[directionGenerale ?? ''];
  if (!texte) return null;
  const igepsa = directionGenerale === 'IGEPSA';
  return {
    intitule: 'Bureau du Secrétariat',
    chef: 'Secrétaire (rang de chef de bureau)',
    texte,
    missions: igepsa
      ? [
          'réceptionner et expédier le courrier',
          'analyser sommairement les correspondances et autres documents administratifs',
          'saisir et reprographier les correspondances et autres documents administratifs',
          'et, d’une manière générale, exécuter toute autre tâche qui peut lui être confiée',
        ]
      : [
          'chaque direction dispose d’un secrétariat dirigé et animé par un secrétaire qui a rang de chef de bureau',
        ],
    limite: igepsa ? undefined : 'Le texte ne détaille pas ses missions.',
  };
}

/**
 * Directions départementales (arrêté 15351 du 11/07/2024) : le secrétariat et les 13 services,
 * reconnus par leur nom sous une DDEPPSA. Leurs comptes suivent le département (rôle DDEPPSA).
 */
export const ATTRIBUTIONS_DDEPPSA: (Omit<Attribution, 'sigles' | 'court'> & {
  nom: RegExp;
})[] = [
  {
    nom: /secr[eé]tariat/i,
    intitule: 'Secrétariat de la direction départementale',
    chef: 'Secrétaire (rang de chef de bureau)',
    texte: `${A15351}, article 4`,
    missions: [
      'réceptionner et expédier le courrier',
      'analyser sommairement les correspondances et autres documents administratifs',
      'saisir et reprographier les correspondances et autres documents administratifs',
      'et, d’une manière générale, exécuter toute autre tâche qui peut lui être confiée',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /personnel/i,
    intitule: 'Service du personnel et des affaires administratives',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 7`,
    missions: [
      'suivre et contrôler les activités administratives des structures scolaires',
      'gérer les personnels administratifs, technique et enseignant des structures scolaires',
      'préparer la supervision des conseils d’administration et des passations de service sur le plan départemental',
      'élaborer les actes réglementaires',
      'préparer le mouvement des personnels administratifs et enseignants à transmettre à la direction générale des ressources humaines et de l’administration scolaire',
      'tenir à jour le fichier des personnels administratifs, technique et enseignant du département',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /pr[eé]scolaire/i,
    intitule: 'Service de l’enseignement préscolaire',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 8`,
    missions: [
      'suivre l’encadrement pédagogique dans les établissements publics et privés du préscolaire',
      'suivre les activités pédagogiques des inspections du préscolaire',
      'contribuer à l’organisation de la rentrée scolaire',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /enseignement primaire/i,
    intitule: 'Service de l’enseignement primaire',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 9`,
    missions: [
      'suivre l’encadrement pédagogique dans les établissements publics et privés de l’enseignement primaire',
      'suivre les activités pédagogiques des inspections du primaire',
      'contribuer à l’organisation de la rentrée scolaire',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /enseignement secondaire/i,
    intitule: 'Service de l’enseignement secondaire',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 10`,
    missions: [
      'suivre l’encadrement pédagogique dans les établissements publics et privés de l’enseignement secondaire',
      'suivre les activités pédagogiques des inspections des lycées et des collèges de l’enseignement général',
      'contribuer à l’organisation de la rentrée scolaire',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /[eé]tudes/i,
    intitule: 'Service des études et de la planification',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 11`,
    missions: [
      'assurer la collecte et le traitement des données nécessaires aux projets d’intérêt départemental',
      'suivre l’exécution des programmes d’investissement dans le département scolaire',
      'tenir à jour le fichier statistique du département scolaire',
      'planifier, assurer et suivre la formation des personnels du département scolaire',
      'organiser la tenue du conseil départemental',
      'donner des avis sur les demandes d’agrément de création des établissements privés et sur les différentes autorisations d’exercice',
      'veiller à l’application de la réglementation en vigueur relative à l’exercice de l’enseignement général dans le département',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /orientation/i,
    intitule: 'Service de l’orientation et des œuvres scolaires',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 12`,
    missions: [
      'assurer l’orientation et suivre la scolarité des élèves',
      'préparer les transferts, les placements et autres mouvements des élèves',
      'organiser la tenue des réunions relatives à l’attribution des œuvres scolaires',
      'veiller à l’hygiène et à l’éducation pour la santé en milieu scolaire',
      'tenir à jour le fichier des élèves bénéficiaires des bourses et des aides scolaires',
      'tenir à jour le fichier scolaire et socio-sanitaire des élèves',
      'promouvoir les activités productives, culturelles et sportives à l’école',
      'suivre les aspects liés à la discipline dans les établissements scolaires',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /examens/i,
    intitule: 'Service des examens et des concours',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 13`,
    missions: [
      'participer à l’organisation des concours',
      'coordonner la campagne des inscriptions des candidats au brevet d’études du premier cycle et au baccalauréat',
      'participer à la préparation et au déroulement des examens d’État et des concours',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /alphab[eé]tisation/i,
    intitule: 'Service de l’alphabétisation et de l’éducation non formelle',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 14`,
    missions: [
      'suivre l’encadrement pédagogique et andragogique dans les centres publics et privés d’alphabétisation et de rescolarisation',
      'suivre les activités pédagogiques et andragogiques des conseillers techniques d’alphabétisation et de rescolarisation',
      'contribuer à l’organisation de la rentrée pédago-andragogique',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /patrimoine/i,
    intitule: 'Service du patrimoine et de l’équipement',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 15`,
    missions: [
      'assurer la gestion du patrimoine et de l’équipement dans le département scolaire',
      'suivre, contrôler, évaluer et tenir le fichier du patrimoine dans le département scolaire',
      'contribuer à la protection juridique du patrimoine scolaire',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /alimentation/i,
    intitule: 'Service de l’alimentation scolaire',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 16`,
    missions: [
      'mettre en œuvre la politique nationale des cantines scolaires dans le département',
      'assurer la gestion quotidienne des activités liées au programme d’alimentation scolaire',
      'suivre les activités des agents impliqués dans le programme d’alimentation scolaire',
      'veiller à l’observation des règles d’hygiène alimentaire',
      'promouvoir la santé nutritionnelle en milieu scolaire',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /priv[eé]s/i,
    intitule: 'Service des établissements privés de l’enseignement général',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 17`,
    missions: [
      'veiller à l’application des lois et règlements relatifs à l’exercice privé de l’enseignement général',
      'tenir à jour et produire les statistiques des établissements privés d’enseignement général, du personnel administratif, des enseignants et des élèves',
      'collecter et transmettre à la direction de l’agrément et du contrôle des établissements privés les dossiers d’agrément, d’implantation, de création, d’ouverture, d’extension, de transfert et de modification',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /informatique/i,
    intitule: 'Service informatique',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 18`,
    missions: [
      'proposer et mettre en œuvre les solutions des systèmes d’information et de communication dans les structures scolaires du département',
      'assurer la maintenance et la veille technologique des systèmes d’information et de communication',
      'coordonner les activités informatiques dans le département scolaire',
      'assurer le traitement informatique des examens d’État et des concours',
      'assurer le traitement informatique des placements, des orientations, des réorientations et des transferts des élèves',
      'assurer le traitement informatique du mouvement des personnels',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
  {
    nom: /finances/i,
    intitule: 'Service des finances et du matériel',
    chef: 'Chef de service départemental (rang de chef de bureau)',
    texte: `${A15351}, article 19`,
    missions: [
      'préparer le budget salarial du département',
      'suivre l’exécution des différents budgets des structures sous tutelle',
      'suivre la gestion du matériel des structures sous tutelle',
      'préparer et exécuter le budget de fonctionnement de la direction départementale',
      'gérer le matériel de la direction départementale',
    ],
    base: 'DDEPPSA',
    travaille: [],
    consulte: [],
  },
];

/** Inspections scolaires (arrêté 15351, articles 5 et 6). */
export const ATTRIBUTIONS_INSPECTION: Omit<Attribution, 'sigles' | 'court'> = {
  intitule: 'Inspection scolaire',
  chef: 'Inspecteur chef de circonscription scolaire (préscolaire et primaire), inspecteur coordonnateur (secondaire) ou coordonnateur d’alphabétisation et de l’éducation non formelle',
  texte: `${A15351}, articles 5 et 6`,
  missions: [
    'coordonner les activités des circonscriptions scolaires placées sous leur autorité',
    'assurer l’encadrement, le contrôle, le suivi et l’évaluation des personnels de l’éducation aux plans administratif, pédagogique, andragogique, de la gestion financière et du patrimoine de la circonscription',
    'assurer la gestion administrative, pédagogique, financière et du patrimoine de l’inspection',
    'veiller à l’application de la législation scolaire',
    'organiser et superviser les évaluations des acquis scolaires',
    'contribuer à l’organisation et au déroulement des examens d’État et concours',
    'analyser les résultats scolaires',
    'promouvoir le partenariat avec les parents d’élèves, les organisations non gouvernementales et les autres partenaires sociaux',
  ],
  base: 'STRUCTURE',
  travaille: [],
  consulte: [],
};

/** Niveau d'un poste dans la hiérarchie de la DGRHAS (sert au tri et au nom du chef). */
export const NIVEAU_DU_TYPE: Record<string, string> = {
  DGRHAS: 'DG',
  DIRECTION_DGRHAS: 'DIRECTION',
  SERVICE_DGRHAS: 'SERVICE',
  BUREAU_DGRHAS: 'BUREAU',
};

/**
 * Un bureau dont le sigle a changé garde le rôle enregistré sous l'ancien : ses comptes ne perdent
 * pas leurs rubriques (BR → BCRP, 19/12/2026).
 */
const SIGLE_DU_ROLE: Record<string, string> = { BCRP: 'BR' };
/** Code du rôle proposé pour un poste (« PERSO_POSTE_SR_BMP »). */
export const codeDuPoste = (sigle: string) =>
  `PERSO_POSTE_${(SIGLE_DU_ROLE[sigle] ?? sigle)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28)}`;

/**
 * Rubriques d'un poste de la DGRHAS : les siennes, plus celles de tous les postes placés sous lui
 * (un chef de service contrôle ce que font ses bureaux, un directeur ce que font ses services). Ce
 * qu'il fait n'est jamais aussi « consulté ».
 */
export function rubriquesDuPoste(
  propre: Pick<Attribution, 'travaille' | 'consulte'>,
  dessous: Pick<Attribution, 'travaille' | 'consulte'>[],
  avecCommun: boolean,
) {
  const travaille = new Set([
    ...(avecCommun ? TRAVAIL_COMMUN : []),
    ...propre.travaille,
    ...dessous.flatMap((d) => d.travaille),
  ]);
  const consulte = new Set(
    [
      ...(avecCommun ? CONSULTATION_COMMUNE : []),
      ...propre.consulte,
      ...dessous.flatMap((d) => d.consulte),
    ].filter((r) => !travaille.has(r)),
  );
  return { travaille: [...travaille], consulte: [...consulte] };
}
