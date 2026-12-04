/**
 * Attributions des directions, services et bureaux de la DGES et de la DGAENF, recopiées des
 * arrêtés envoyés par le DG le 04/12/2026 (dossier « DECRET ET ARRETE/PEUT ETRE NOUVEAU » : « sers-toi
 * des arrêtés, pas des décrets ») :
 * - arrêté n° 8267/MEPSA-CAB du 21 septembre 2018 (direction générale de l'enseignement secondaire) ;
 * - arrêté n° 8268/MEPSA-CAB du 21 septembre 2018 (direction générale de l'alphabétisation et de
 *   l'éducation non formelle).
 * Affichées dans l'organigramme (bouton « Attributions (texte officiel) ») ; elles ne donnent aucun
 * droit : ces structures agissent dans le système par la voie hiérarchique des demandes.
 * Clé : le sigle de la structure dans l'organigramme.
 */
export interface AttributionTexte {
  sigles: string[];
  intitule: string;
  chef: string;
  texte: string;
  missions: string[];
}

const A8267 = 'Arrêté n° 8267/MEPSA-CAB du 21 septembre 2018';
const A8268 = 'Arrêté n° 8268/MEPSA-CAB du 21 septembre 2018';

const SECRETAIRE = 'Secrétaire de direction (rang de chef de service)';
const DIRECTEUR = 'Directeur';
const CHEF_SERVICE = 'Chef de service';
const CHEF_BUREAU = 'Chef de bureau';

/** Secrétariat de direction et ses trois bureaux : mêmes termes dans les deux arrêtés. */
const secretariat = (
  p: string,
  arrete: string,
  dg: string,
): AttributionTexte[] => [
  {
    sigles: [p],
    intitule: 'Secrétariat de direction',
    chef: SECRETAIRE,
    texte: `${arrete}, article 3`,
    missions: [
      'réceptionner et expédier le courrier',
      'analyser sommairement les correspondances et autres documents administratifs',
      'saisir et reprographier les correspondances et autres documents administratifs',
      'et, d’une manière générale, exécuter toute autre tâche qui peut lui être confiée',
    ],
  },
  {
    sigles: [`${p}-BC`],
    intitule: 'Bureau du courrier',
    chef: CHEF_BUREAU,
    texte: `${arrete}, article 5`,
    missions: [
      'réceptionner, enregistrer et diffuser le courrier',
      'expédier tout document administratif',
      'reprographier les correspondances et autres documents administratifs',
    ],
  },
  {
    sigles: [`${p}-BE`],
    intitule: 'Bureau des études',
    chef: CHEF_BUREAU,
    texte: `${arrete}, article 6`,
    missions: [
      `mener des études spécifiques sur les dossiers de la direction générale ${dg}`,
      `analyser et faire la synthèse des documents administratifs internes et externes à la direction générale ${dg}`,
    ],
  },
  {
    sigles: [`${p}-BRP`],
    intitule: 'Bureau des relations publiques',
    chef: CHEF_BUREAU,
    texte: `${arrete}, article 7`,
    missions: [
      'gérer les agendas et les plannings de la direction générale',
      'assurer la diffusion et la circulation des informations en interne et en externe',
      'assurer les relations publiques de la direction générale',
    ],
  },
];

/** Direction des affaires administratives et financières (articles 54 à 67 de l'un, 30 à 43 de l'autre). */
const daaf = (
  p: string,
  arrete: string,
  art: (n: number) => string,
  direction: string[],
  rhBesoins: string,
  consultations: string,
  textes: string,
): AttributionTexte[] => [
  {
    sigles: [p],
    intitule: 'Direction des affaires administratives et financières',
    chef: DIRECTEUR,
    texte: `${arrete}, ${art(0)}`,
    missions: direction,
  },
  {
    sigles: [`${p}-SAARH`],
    intitule: 'Service des affaires administratives et des ressources humaines',
    chef: CHEF_SERVICE,
    texte: `${arrete}, ${art(2)}`,
    missions: [
      'assurer la gestion administrative de la direction générale',
      'exprimer les besoins en personnel de la direction générale',
    ],
  },
  {
    sigles: [`${p}-SAARH-BAA`],
    intitule: 'Bureau des affaires administratives',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(4)}`,
    missions: [
      'préparer, rédiger et analyser les actes administratifs',
      'procéder à l’étude et à l’exploitation des rapports',
    ],
  },
  {
    sigles: [`${p}-SAARH-BRH`],
    intitule: 'Bureau des ressources humaines',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(5)}`,
    missions: [
      'gérer les ressources humaines de la direction générale',
      rhBesoins,
      'connaître du contentieux',
    ],
  },
  {
    sigles: [`${p}-SFM`],
    intitule: 'Service des finances et du matériel',
    chef: CHEF_SERVICE,
    texte: `${arrete}, ${art(6)}`,
    missions: [
      'élaborer le budget de la direction générale',
      'contribuer à l’élaboration du budget du ministère',
      'gérer les finances et le matériel de la direction générale',
    ],
  },
  {
    sigles: [`${p}-SFM-BF`],
    intitule: 'Bureau des finances',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(8)}`,
    missions: [
      'élaborer le budget de la direction générale',
      'contribuer à l’élaboration du budget du ministère',
      'exécuter le budget de la direction générale',
    ],
  },
  {
    sigles: [`${p}-SFM-BM`],
    intitule: 'Bureau du matériel',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(9)}`,
    missions: [
      'gérer le matériel de la direction générale',
      'assurer la maintenance du matériel de la direction générale',
    ],
  },
  {
    sigles: [`${p}-SAD`],
    intitule: 'Service des archives et de la documentation',
    chef: CHEF_SERVICE,
    texte: `${arrete}, ${art(10)}`,
    missions: [
      'gérer les archives et la documentation de la direction générale',
      'élaborer le répertoire des archives',
    ],
  },
  {
    sigles: [`${p}-SAD-BA`],
    intitule: 'Bureau des archives',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(12)}`,
    missions: [
      'réceptionner, classer, répertorier, inventorier et conserver les documents produits par les administrations centrales et autres services publics',
      'traiter et conserver les archives de la direction générale',
      'établir les statistiques des archives',
      'renseigner les usagers sur les archives de la direction générale',
    ],
  },
  {
    sigles: [`${p}-SAD-BD`],
    intitule: 'Bureau de la documentation',
    chef: CHEF_BUREAU,
    texte: `${arrete}, ${art(13)}`,
    missions: [
      'réceptionner, classer, répertorier, inventorier et conserver les ressources documentaires de la direction générale produites par les administrations centrales et autres services publics',
      'traiter et conserver les ressources documentaires de la direction générale',
      'établir les statistiques des ressources documentaires',
      'renseigner les usagers sur les ressources documentaires de la direction générale',
      consultations,
      textes,
      'assurer l’harmonisation des techniques et des normes documentaires',
    ],
  },
];

/** Service pédagogique, service de l'évaluation et leurs bureaux (collèges, puis lycées). */
const bureauxPedagogiques = (
  p: string,
  a: { befp: number; basd: number; brpe: number },
  resultats: string,
  rpe: string[],
): AttributionTexte[] => [
  {
    sigles: [`${p}-BEFP`],
    intitule: 'Bureau de l’encadrement et de la formation pédagogique',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article ${a.befp}`,
    missions: [
      'planifier les activités pédagogiques',
      'suivre l’exécution des enseignements au programme, des méthodes et des techniques pédagogiques',
      'veiller au respect des normes pédagogiques',
      'contribuer à l’élaboration des plans de formation et à l’encadrement pédagogique des enseignants',
    ],
  },
  {
    sigles: [`${p}-BASD`],
    intitule: 'Bureau des analyses et synthèses des documents',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article ${a.basd}`,
    missions: [
      'exploiter et faire la synthèse des documents pédagogiques',
      resultats,
      'participer aux études sur les objectifs à atteindre en vue de l’amélioration des rendements scolaires',
    ],
  },
  {
    sigles: [`${p}-BRPE`],
    intitule: 'Bureau de la recherche et des projets éducatifs',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article ${a.brpe}`,
    missions: rpe,
  },
];

/** DGES : arrêté 8267. */
const DGES: AttributionTexte[] = [
  ...secretariat('SD-DGES', A8267, 'de l’enseignement secondaire'),
  // Direction des collèges d'enseignement général
  {
    sigles: ['DCEG'],
    intitule: 'Direction des collèges d’enseignement général',
    chef: DIRECTEUR,
    texte: `${A8267}, article 8`,
    missions: [
      'organiser les enseignements des collèges d’enseignement général',
      'coordonner l’action pédagogique des collèges d’enseignement général',
      'participer, en collaboration avec les établissements de formation, à la définition de la politique de formation initiale des enseignants',
      'contribuer, en collaboration avec les établissements de formation, à la formation initiale des enseignants',
      'faire connaître à la direction générale des ressources humaines et de l’administration scolaire les besoins en formation des personnels',
      'suivre l’exécution des projets éducatifs',
    ],
  },
  {
    sigles: ['DCEG-SP'],
    intitule: 'Service pédagogique (collèges d’enseignement général)',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 10`,
    missions: [
      'orienter, coordonner et contrôler les activités pédagogiques',
      'contribuer à l’élaboration, au suivi des programmes, des méthodes et des techniques pédagogiques',
      'dispenser les enseignements qui préparent les élèves à accéder à l’enseignement secondaire deuxième cycle',
      'suivre l’exécution des projets éducatifs',
      'promouvoir les enseignements des collèges d’enseignement général',
      'contribuer au perfectionnement et au recyclage des personnels en collaboration avec la direction de la formation continue et l’inspection générale de l’enseignement primaire, secondaire et de l’alphabétisation',
      'contribuer, en collaboration avec les établissements de formation, à la formation initiale',
      'participer à l’élaboration des plans de formation des personnels en collaboration avec la direction de la formation continue',
      'renseigner la direction générale sur les besoins en personnel',
    ],
  },
  ...bureauxPedagogiques(
    'DCEG-SP',
    { befp: 12, basd: 13, brpe: 14 },
    'analyser et interpréter les résultats des établissements',
    [
      'participer aux études sur les objectifs à atteindre en vue de l’amélioration des rendements scolaires',
      'veiller à l’utilisation du matériel didactique',
      'initier et suivre les projets éducatifs visant à améliorer les conditions d’apprentissage et la qualité des enseignements',
      'tenir les statistiques du personnel enseignant, des élèves, des infrastructures, des équipements et des fournitures scolaires',
    ],
  ),
  {
    sigles: ['DCEG-SE'],
    intitule: 'Service de l’évaluation (collèges d’enseignement général)',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 15`,
    missions: [
      'évaluer les activités pédagogiques ainsi que l’exécution des programmes d’enseignement',
      'évaluer l’exécution des projets éducatifs',
      'analyser et évaluer les résultats scolaires',
      'participer au suivi et au contrôle de l’encadrement pédagogique dans les collèges d’enseignement général',
    ],
  },
  {
    sigles: ['DCEG-SE-BSAPA'],
    intitule:
      'Bureau du suivi des activités pédagogiques et des apprentissages',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 17`,
    missions: [
      'évaluer les performances du personnel enseignant en matière d’encadrement, de contrôle pédagogique et de temps d’apprentissage dans les centres d’enseignement général',
      'évaluer les performances des élèves par l’analyse des résultats scolaires',
      'suivre l’exécution des programmes d’enseignement',
      'participer au suivi et au contrôle de l’encadrement dans les collèges d’enseignement général',
    ],
  },
  {
    sigles: ['DCEG-SE-BSEP'],
    intitule: 'Bureau du suivi de l’exécution des programmes d’enseignement',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 18`,
    missions: [
      'suivre l’exécution des programmes d’enseignement',
      'évaluer les méthodes et les techniques d’enseignement',
      'contribuer, avec l’institut national de recherche et d’action pédagogiques et l’inspection générale de l’enseignement primaire, secondaire et de l’alphabétisation, à la réforme des curricula',
      'veiller à l’adéquation entre les items d’évaluation et les programmes d’enseignement',
    ],
  },
  {
    sigles: ['DCEG-SE-BS'],
    intitule: 'Bureau des statistiques',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 19`,
    missions: [
      'tenir à jour les statistiques du personnel enseignant, des élèves, des résultats scolaires, des infrastructures, des équipements et du matériel didactique',
      'constituer une base de données de la gestion administrative et pédagogique des structures de base',
    ],
  },
  // Direction des lycées d'enseignement général
  {
    sigles: ['DLEG'],
    intitule: 'Direction des lycées d’enseignement général',
    chef: DIRECTEUR,
    texte: `${A8267}, article 20`,
    missions: [
      'organiser les enseignements des lycées d’enseignement général',
      'coordonner l’action pédagogique des lycées d’enseignement général',
      'participer, en collaboration avec les établissements de formation, à la définition de la politique de formation initiale des enseignants',
      'contribuer, en collaboration avec les établissements de formation, à la formation initiale des enseignants',
      'faire connaître à la direction générale des ressources humaines et de l’administration scolaire les besoins en formation des personnels',
      'suivre l’exécution des projets éducatifs',
    ],
  },
  {
    sigles: ['DLEG-SP'],
    intitule: 'Service pédagogique (lycées d’enseignement général)',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 22`,
    missions: [
      'orienter, coordonner et contrôler les activités pédagogiques',
      'contribuer à l’élaboration, au suivi des programmes, des méthodes et des techniques pédagogiques',
      'dispenser les enseignements qui préparent les élèves à accéder à l’enseignement supérieur',
      'suivre l’exécution des projets éducatifs',
      'promouvoir les enseignements des lycées d’enseignement général',
      'contribuer au perfectionnement et au recyclage des personnels en collaboration avec la direction de la formation continue et l’inspection générale de l’enseignement primaire, secondaire et de l’alphabétisation',
      'contribuer, en collaboration avec les établissements de formation, à la formation initiale',
      'participer à l’élaboration des plans de formation des personnels en collaboration avec la direction de la formation continue',
    ],
  },
  ...bureauxPedagogiques(
    'DLEG-SP',
    { befp: 24, basd: 25, brpe: 26 },
    'analyser et interpréter les résultats des établissements scolaires',
    [
      'participer aux études sur les objectifs à atteindre en vue de l’amélioration des rendements scolaires',
      'veiller à l’utilisation du matériel didactique',
      'initier les projets éducatifs visant à améliorer les conditions d’apprentissage et la qualité des enseignements',
      'tenir les données statistiques du personnel enseignant, des élèves, des infrastructures, des équipements et des fournitures',
    ],
  ),
  {
    sigles: ['DLEG-SE'],
    intitule: 'Service de l’évaluation (lycées d’enseignement général)',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 27`,
    missions: [
      'évaluer les activités pédagogiques ainsi que l’exécution des programmes d’enseignement',
      'évaluer l’exécution des projets éducatifs',
      'analyser et évaluer les résultats scolaires',
      'participer au suivi et au contrôle de l’encadrement dans les lycées d’enseignement général',
    ],
  },
  {
    sigles: ['DLEG-SE-BSAP'],
    intitule: 'Bureau du suivi des activités pédagogiques',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 29`,
    missions: [
      'évaluer les performances du personnel enseignant en matière d’encadrement, de contrôle pédagogique et de temps d’apprentissage dans les lycées d’enseignement général',
      'évaluer les performances des élèves par les résultats scolaires',
      'participer au suivi et au contrôle de l’encadrement dans les lycées d’enseignement général',
    ],
  },
  {
    sigles: ['DLEG-SE-BSEP'],
    intitule: 'Bureau du suivi de l’exécution des programmes d’enseignement',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 30`,
    missions: [
      'suivre l’exécution des programmes d’enseignement',
      'évaluer les méthodes et les techniques d’enseignement',
      'contribuer, avec l’institut national de recherche et d’action pédagogiques et l’inspection générale de l’enseignement primaire, secondaire et de l’alphabétisation, à la réforme des curricula',
      'veiller à l’adéquation entre les items d’évaluation et les programmes d’enseignement',
    ],
  },
  {
    sigles: ['DLEG-SE-BS'],
    intitule: 'Bureau des statistiques',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 31`,
    missions: [
      'tenir à jour les statistiques du personnel enseignant, des résultats scolaires, des infrastructures, des équipements et du matériel didactique',
      'constituer une base de données de la gestion administrative et pédagogique des structures de base',
    ],
  },
  // Direction de l'orientation et des œuvres scolaires
  {
    sigles: ['DOOS'],
    intitule: 'Direction de l’orientation et des œuvres scolaires',
    chef: DIRECTEUR,
    texte: `${A8267}, article 32`,
    missions: [
      'procéder à l’orientation scolaire en fonction de la carte scolaire produite par la direction des études et de la planification',
      'centraliser le fichier des élèves et réaliser les transferts scolaires',
      'assurer le suivi psychopédagogique des élèves',
      'assurer le suivi sanitaire et veiller à l’hygiène scolaire',
      'préparer les textes d’attribution et de renouvellement des aides scolaires',
      'promouvoir l’animation culturelle et sportive ainsi que les loisirs et les activités productives',
    ],
  },
  {
    sigles: ['DOOS-SOSS'],
    intitule: 'Service de l’orientation scolaire et de la scolarité',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 34`,
    missions: [
      'assurer la vulgarisation des modalités d’orientation scolaire',
      'centraliser et réaliser les transferts, les placements et autres mouvements des élèves',
      'conseiller le public scolaire en matière d’orientation',
      'suivre la scolarité des élèves',
      'centraliser les dossiers scolaires des élèves en vue de leur orientation',
    ],
  },
  {
    sigles: ['DOOS-SOSS-BDI'],
    intitule: 'Bureau de la documentation et de l’information',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 36`,
    missions: [
      'tenir le fichier scolaire et socio-sanitaire des élèves',
      'immatriculer les élèves',
      'assurer la collecte de l’information utile à l’orientation scolaire',
      'analyser les flux scolaires et les ratios',
      'produire les livrets scolaires de chaque cycle et autres supports d’information',
      'contribuer à la mise à jour de la carte scolaire',
    ],
  },
  {
    sigles: ['DOOS-SOSS-BSEB'],
    intitule:
      'Bureau du suivi de la scolarité à l’éducation de base et à l’éducation non formelle',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 37`,
    missions: [
      'centraliser et réaliser les transferts, les placements et autres mouvements des élèves',
      'suivre la scolarité des élèves',
      'collecter les données statistiques des élèves du préscolaire, du primaire et de l’éducation non formelle',
      'informer et conseiller le public scolaire de l’éducation de base et de l’éducation non formelle',
      'suivre les cohortes des élèves',
      'suivre la gestion régulière du livret scolaire de l’élève',
      'analyser l’évolution du genre dans les établissements de l’éducation de base et de l’éducation non formelle',
      'suivre les aspects liés à la discipline en milieu scolaire',
      'contribuer à la détection et au suivi des cas d’inadaptation scolaire',
      'suivre les mouvements scolaires des élèves pendant leur scolarité au préscolaire, au primaire et dans les centres de rescolarisation, en collaboration avec la direction de l’enseignement primaire et la direction de l’éducation non formelle',
    ],
  },
  ...(['premier', 'deuxième'] as const).map((cycle, i): AttributionTexte => ({
    sigles: [`DOOS-SOSS-BOS${i + 1}`],
    intitule: `Bureau de l’orientation et du suivi de la scolarité au secondaire ${cycle} cycle`,
    chef: CHEF_BUREAU,
    texte: `${A8267}, article ${38 + i}`,
    missions: [
      'centraliser et réaliser les transferts, les placements et autres mouvements des élèves',
      'suivre la scolarité des élèves',
      `collecter les données statistiques des élèves du secondaire ${cycle} cycle`,
      'faire appliquer les textes relatifs à l’orientation scolaire et à la scolarité',
      'suivre la gestion régulière du livret scolaire de l’élève',
      'suivre les cohortes des élèves',
      'analyser l’évolution du genre dans les établissements scolaires du secondaire',
      'suivre les aspects liés à la discipline en milieu scolaire',
      'informer et conseiller le public scolaire',
    ],
  })),
  {
    sigles: ['DOOS-SBAS'],
    intitule: 'Service des bourses et aides scolaires',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 40`,
    missions: [
      'centraliser et examiner les dossiers de demandes des bourses et des aides scolaires en provenance des établissements',
      'préparer les textes d’attribution et de renouvellement des bourses et des aides scolaires',
      'assurer le contrôle physique des élèves bénéficiaires des bourses et des aides scolaires',
      'élaborer le budget des bourses et des aides scolaires',
      'connaître du contentieux relatif à la gestion des bourses et des aides scolaires',
      'suivre la gestion des bourses et des aides scolaires',
      'veiller au fonctionnement régulier des internats',
      'tenir les tableaux statistiques des internats',
    ],
  },
  {
    sigles: ['DOOS-SBAS-BARB'],
    intitule:
      'Bureau d’attribution et de renouvellement des bourses et des aides scolaires',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 42`,
    missions: [
      'exploiter les dossiers des demandes de bourses et des aides scolaires',
      'initier les textes d’attribution et de renouvellement des bourses et des aides scolaires',
      'vulgariser les textes relatifs à la gestion des bourses et des aides scolaires',
      'assurer le contrôle physique des élèves bénéficiaires des bourses et des aides scolaires',
      'promouvoir et suivre le fonctionnement des internats',
      'mettre à la disposition des établissements scolaires des informations relatives aux bourses et aux aides scolaires',
      'élaborer les tableaux statistiques des internats',
    ],
  },
  {
    sigles: ['DOOS-SBAS-BGCB'],
    intitule:
      'Bureau de la gestion comptable des bourses et des aides scolaires',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 43`,
    missions: [
      'élaborer le budget des bourses et des aides scolaires',
      'suivre la gestion financière des bourses et des aides scolaires',
      'faire le point statistique des élèves bénéficiaires des bourses et des aides scolaires',
      'assurer le mandatement des bourses et des aides scolaires',
    ],
  },
  {
    sigles: ['DOOS-SBAS-BC'],
    intitule: 'Bureau du contentieux',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 44`,
    missions: [
      'connaître du contentieux relatif à la gestion des bourses et des aides scolaires',
      'apporter des solutions aux litiges consécutifs à la gestion des bourses et des aides scolaires',
    ],
  },
  {
    sigles: ['DOOS-SACS'],
    intitule:
      'Service des activités culturelles et sportives, des loisirs et des activités productives',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 45`,
    missions: [
      'promouvoir les activités culturelles, sportives et productives, en collaboration avec les services compétents des ministères en charge de la culture et des arts, des sports et de l’agriculture',
      'promouvoir les loisirs et les visites des sites historiques et touristiques',
      'suivre la gestion des œuvres scolaires, autres que les bourses et les aides scolaires',
      'initier des études nécessaires à l’acquisition du matériel relatif aux activités culturelles, sportives et productives',
    ],
  },
  {
    sigles: ['DOOS-SACS-BACA'],
    intitule: 'Bureau des activités culturelles et artistiques',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 47`,
    missions: [
      'assurer la promotion des activités culturelles et artistiques en milieu scolaire',
      'promouvoir au sein des établissements scolaires, la politique de création des troupes théâtrales, des groupes vocaux, des chorales et des cercles de promotion de langues',
      'susciter et veiller à l’organisation des séances d’animation culturelle et artistique, en collaboration avec les services compétents du ministère en charge de la culture et des arts',
      'contribuer à la dotation des écoles en matériels et supports indispensables à la pratique des activités culturelles et artistiques, après évaluation de l’existant',
    ],
  },
  {
    sigles: ['DOOS-SACS-BASL'],
    intitule: 'Bureau des activités sportives et des loisirs',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 48`,
    missions: [
      'susciter l’intérêt de la pratique du sport à l’école',
      'œuvrer pour la création des aires de jeux et pour l’acquisition du matériel sportif en milieu scolaire',
      'promouvoir les loisirs et les visites des sites historiques et touristiques',
    ],
  },
  {
    sigles: ['DOOS-SACS-BAP'],
    intitule: 'Bureau des activités productives',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 49`,
    missions: [
      'promouvoir la pratique des activités productives agro-pastorales et halieutiques à l’école, en collaboration avec les services compétents du ministère en charge de l’agriculture et de l’élevage',
      'promouvoir toute activité productive saine pouvant générer des revenus aux établissements scolaires',
      'tenir le fichier du matériel nécessaire aux activités productives des établissements scolaires',
      'inciter les chefs d’établissement scolaire à mettre en place une politique partenariale agissante en vue de développer les activités productives en milieu scolaire',
    ],
  },
  {
    sigles: ['DOOS-SHAS'],
    intitule:
      'Service de l’hygiène, de l’assainissement et du suivi sanitaire en milieu scolaire',
    chef: CHEF_SERVICE,
    texte: `${A8267}, article 50`,
    missions: [
      'promouvoir le respect des règles d’hygiène en milieu scolaire',
      'contribuer à l’assainissement du milieu scolaire',
      'assurer le suivi sanitaire et la protection sociale des élèves, en collaboration avec les services compétents des ministères en charge de la santé et des affaires sociales',
      'participer à l’élaboration du fichier socio-sanitaire des élèves',
    ],
  },
  {
    sigles: ['DOOS-SHAS-BHA'],
    intitule: 'Bureau de l’hygiène et de l’assainissement',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 52`,
    missions: [
      'promouvoir l’observation des règles d’hygiène et d’assainissement en milieu scolaire',
      'contribuer au fonctionnement des centres d’hygiène et d’assainissement du milieu scolaire',
      'organiser des séances de sensibilisation sur le respect des règles d’hygiène et d’assainissement en milieu scolaire, de concert avec les services compétents du ministère en charge de la santé',
    ],
  },
  {
    sigles: ['DOOS-SHAS-BSS'],
    intitule:
      'Bureau du suivi sanitaire en milieu scolaire et des affaires sociales',
    chef: CHEF_BUREAU,
    texte: `${A8267}, article 53`,
    missions: [
      'promouvoir le suivi sanitaire à l’école',
      'contribuer au fonctionnement des centres de santé en milieu scolaire',
      'organiser des séances de consultations médicales à l’école, de concert avec les services compétents des ministères en charge de la santé et des affaires sociales',
      'collecter les données en vue de l’élaboration du fichier socio-sanitaire des élèves',
    ],
  },
  ...daaf(
    'DAAF-DGES',
    A8267,
    (n) => `article ${54 + n}`,
    [
      'gérer les affaires administratives et les ressources humaines',
      'gérer les finances et le matériel',
      'exprimer les besoins en personnels de la direction générale',
      'gérer les archives et la documentation',
    ],
    'exprimer les besoins en personnel de la direction générale',
    'établir les statistiques des consultations documentaires',
    'publier et diffuser les textes relatifs à l’enseignement secondaire susceptibles d’aider à la réalisation des tâches quotidiennes de la direction générale',
  ),
];

/** DGAENF : arrêté 8268. */
const DGAENF: AttributionTexte[] = [
  ...secretariat(
    'SD-DGAENF',
    A8268,
    'de l’alphabétisation et de l’éducation non formelle',
  ),
  // Direction de l'éducation non formelle et de l'éducation spéciale
  {
    sigles: ['DENFES'],
    intitule:
      'Direction de l’éducation non formelle et de l’éducation spéciale',
    chef: DIRECTEUR,
    texte: `${A8268}, article 8`,
    missions: [
      'coordonner les activités des partenaires dans le domaine de la rescolarisation et de l’éducation spéciale',
      'développer l’offre éducative des jeunes déscolarisés ou non par le biais de l’éducation non formelle et de l’éducation qualifiante',
      'promouvoir les actions d’alphabétisation professionnalisante/éducation qualifiante en collaboration avec le ministère en charge de l’enseignement technique',
      'élaborer, en collaboration avec l’institut national de recherche et d’action pédagogiques, les programmes, les méthodes et les techniques en matière d’éducation non formelle et d’éducation spéciale',
      'contribuer à la promotion et au suivi des programmes d’alphabétisation spécifiques d’éducation de base au profit des enfants autochtones et vulnérables',
      'suivre l’encadrement de la jeune fille en matière d’éducation non formelle et d’éducation spéciale',
    ],
  },
  {
    sigles: ['DENFES-SENF'],
    intitule: 'Service de l’éducation non formelle',
    chef: CHEF_SERVICE,
    texte: `${A8268}, article 10`,
    missions: [
      'coordonner les activités des partenaires dans le domaine de la rescolarisation et de l’éducation spéciale',
      'contribuer à la promotion et au suivi des programmes d’alphabétisation spécifiques au profit des enfants autochtones et vulnérables',
      'élaborer en collaboration avec l’institut national de recherche et d’action pédagogiques les programmes, les méthodes et les techniques en matière d’éducation non formelle et d’éducation spéciale',
      'suivre l’encadrement de la jeune fille en matière d’éducation non formelle et d’éducation spéciale',
    ],
  },
  {
    sigles: ['DENFES-SENF-BCMD'],
    intitule: 'Bureau des curricula et des matériels didactiques',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 12`,
    missions: [
      'contribuer à la promotion et au suivi des programmes d’alphabétisation spécifiques au profit des enfants autochtones et des enfants vulnérables',
      'réaliser la production et la validation des spécimens didactiques en matière de rescolarisation et d’encadrement des enfants autochtones et vulnérables',
      'élaborer, en collaboration avec l’institut national de recherche et d’action pédagogiques les programmes, les méthodes et les techniques en matière d’éducation non formelle et d’éducation spéciale',
    ],
  },
  {
    sigles: ['DENFES-SENF-BAEA'],
    intitule:
      'Bureau d’appui à l’éducation des enfants autochtones et vulnérables',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 13`,
    missions: [
      'participer à la coordination des activités des partenaires dans le domaine de la rescolarisation et de l’éducation spéciale',
      'suivre l’encadrement de la jeune fille en matière d’éducation non formelle et d’éducation spéciale',
    ],
  },
  {
    sigles: ['DENFES-SENF-BRRS'],
    intitule: 'Bureau de rattrapage et de réinsertion scolaire',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 14`,
    missions: [
      'assurer la passerelle entre le système éducatif non formel et le système éducatif formel',
      'contribuer à la réinsertion scolaire des jeunes non scolarisés, déscolarisés et/ou analphabètes',
      'organiser le cycle de rattrapage et de remise à niveau',
      'suivre et évaluer les activités des centres privés d’encadrement des enfants non scolarisés assujettis à l’obligation scolaire, des enfants déscolarisés, des enfants en difficulté scolaire ainsi que des enfants autochtones',
    ],
  },
  {
    sigles: ['DENFES-SAPEQ'],
    intitule:
      'Service de l’alphabétisation professionnalisante et de l’éducation qualifiante',
    chef: CHEF_SERVICE,
    texte: `${A8268}, article 15`,
    missions: [
      'développer l’offre éducative des jeunes déscolarisés ou non par le biais de l’alphabétisation professionnalisante/éducation qualifiante',
      'promouvoir les actions d’alphabétisation professionnalisante et d’éducation qualifiante en collaboration avec le ministère en charge de l’enseignement technique',
    ],
  },
  {
    sigles: ['DENFES-SAPEQ-BAMD'],
    intitule: 'Bureau d’apprentissage et des moyens didactiques',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 17`,
    missions: [
      'participer à la promotion des actions d’éducation qualifiante en collaboration avec le ministère en charge de l’enseignement technique',
      'participer au développement de l’offre éducative des jeunes déscolarisés ou non scolarisés par le biais de l’éducation qualifiante',
      'participer à l’élaboration des projets relatifs à l’éducation qualifiante',
      'participer à la gestion des informations statistiques des centres de rescolarisation et d’éducation spéciale',
    ],
  },
  {
    sigles: ['DENFES-SAPEQ-BAP'],
    intitule: 'Bureau de l’alphabétisation professionnalisante',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 18`,
    missions: [
      'contribuer à l’identification des besoins de formation et en diffuser le répertoire',
      'promouvoir l’appui technique des initiatives des partenaires en matière d’apprentissage et d’alphabétisation professionnalisante',
      'préparer les dossiers à soumettre à la commission d’équivalence, des attestations, des certificats et des diplômes des apprentis auprès des ministères concernés',
      'assurer le suivi et la certification des jeunes et adolescents arrivés en fin de situation d’apprentissage',
    ],
  },
  {
    sigles: ['DENFES-SAPEQ-BAV'],
    intitule: 'Bureau de l’audiovisuel',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 19`,
    missions: [
      'coordonner la rédaction et la diffusion des supports de communication',
      'concevoir et réaliser les émissions radiodiffusées et télévisées, les reportages, les films documentaires, les interviews, ainsi que les périodiques en matière d’alphabétisation, d’éducation non formelle et d’éducation spéciale',
      'mobiliser les appuis sur les technologies de l’information et de la communication pour la promotion et le développement du système éducatif non formel',
    ],
  },
  // Direction de l'alphabétisation des adultes
  {
    sigles: ['DAA'],
    intitule: 'Direction de l’alphabétisation des adultes',
    chef: DIRECTEUR,
    texte: `${A8268}, article 20`,
    missions: [
      'mettre en œuvre la politique d’alphabétisation et d’intégration socioprofessionnelle',
      'contribuer, en collaboration avec l’institut national de recherche et d’action pédagogiques à la promotion et au suivi des programmes d’alphabétisation ou de formation en faveur des adultes',
      'assurer la post-alphabétisation par des formations de valorisation des acquis et/ou de certification',
      'développer l’offre d’apprentissage en langues congolaises dans les domaines de l’alphabétisation et de l’éducation des adultes',
      'assurer la production du matériel didactique dans les domaines de l’alphabétisation et de l’éducation des adultes',
      'suivre l’encadrement de la jeune fille en matière d’alphabétisation en collaboration avec le ministère en charge de la question du genre',
      'suivre les progrès réalisés en matière de langues nationales en partenariat avec les institutions spécialisées',
    ],
  },
  {
    sigles: ['DAA-SA'],
    intitule: 'Service de l’andragogie',
    chef: CHEF_SERVICE,
    texte: `${A8268}, article 22`,
    missions: [
      'mettre en œuvre la politique d’alphabétisation et d’intégration socioprofessionnelle',
      'contribuer, en collaboration avec l’institut national de recherche et d’action pédagogiques, à la promotion et au suivi des programmes d’alphabétisation ou de formation en faveur des adultes',
      'assurer la post-alphabétisation par des formations de valorisation des acquis et/ou de certification',
      'assurer la production du matériel didactique dans les domaines de l’alphabétisation et de l’éducation des adultes',
      'suivre l’encadrement de la jeune fille en matière d’alphabétisation en collaboration avec le ministère en charge de la question du genre',
    ],
  },
  {
    sigles: ['DAA-SA-BDRA'],
    intitule: 'Bureau de développement des ressources en alphabétisation',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 24`,
    missions: [
      'contribuer, en collaboration avec l’institut national de recherche et d’action pédagogiques, à la promotion et au suivi des programmes d’alphabétisation ou de formation en faveur des adultes',
      'développer les curricula d’éducation des adultes',
      'produire et diffuser les matériels et les outils didactiques en collaboration avec l’institut national de recherche et d’action pédagogiques',
      'assurer la production du matériel didactique dans les domaines de l’alphabétisation et de l’éducation des adultes',
    ],
  },
  {
    sigles: ['DAA-SA-BEAPA'],
    intitule: 'Bureau d’éducation des adultes et de post-alphabétisation',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 25`,
    missions: [
      'participer à la mise en œuvre de la politique d’alphabétisation et d’intégration socioprofessionnelle des adultes',
      'concourir à la post-alphabétisation par des formations de valorisation des acquis et/ou de certification',
      'suivre l’encadrement de la jeune fille en matière d’alphabétisation en collaboration avec le ministère en charge de la question du genre',
    ],
  },
  {
    sigles: ['DAA-SPLN'],
    intitule: 'Service de la promotion des langues nationales',
    chef: CHEF_SERVICE,
    texte: `${A8268}, article 26`,
    missions: [
      'développer l’offre d’apprentissage en langues congolaises dans les domaines de l’alphabétisation et de l’éducation des adultes',
      'suivre les progrès réalisés en matière de langues nationales en partenariat avec les institutions spécialisées',
    ],
  },
  {
    sigles: ['DAA-SPLN-BALN'],
    intitule: 'Bureau d’alphabétisation en langues nationales',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 28`,
    missions: [
      'développer l’offre d’apprentissage en langues congolaises dans les domaines de l’alphabétisation et de l’éducation des adultes',
      'mettre à la disposition des centres d’alphabétisation des matériels de lecture en langues nationales en interface avec la langue officielle',
    ],
  },
  {
    sigles: ['DAA-SPLN-BPSLN'],
    intitule:
      'Bureau des projets spécifiques en langues nationales et d’informations statistiques',
    chef: CHEF_BUREAU,
    texte: `${A8268}, article 29`,
    missions: [
      'suivre les progrès réalisés en matière de langues nationales en partenariat avec les institutions spécialisées',
      'participer à l’exécution des projets spécifiques en langues nationales',
    ],
  },
  ...daaf(
    'DAAF-DGAENF',
    A8268,
    (n) => `article ${30 + n}`,
    [
      'gérer les affaires administratives et les ressources humaines',
      'exprimer les besoins en personnels de la direction générale',
      'gérer les finances et le matériel',
      'gérer les archives et la documentation',
    ],
    'exprimer les besoins en personnels de la direction générale',
    'établir les statistiques de consultations des documents',
    'publier et diffuser les textes relatifs à l’alphabétisation et à l’éducation non formelle susceptibles d’aider à la réalisation des tâches quotidiennes de la direction générale',
  ),
];

export const ATTRIBUTIONS_DGES_DGAENF: AttributionTexte[] = [
  ...DGES,
  ...DGAENF,
];
