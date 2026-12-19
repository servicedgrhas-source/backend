/**
 * Catalogue de départ des types de prestation, repris du document de la DGRHAS
 * « Circuits d'approbation des demandes de prestation » (58 types). Le DG le modifie
 * ensuite dans « Demandes de prestations › Circuits des prestations ».
 *
 * - circuitExterne : la demande passe d'abord par la voie hiérarchique (établissement →
 *   inspection → DDEPPSA, ou service → direction centrale → direction générale).
 * - etapesInternes : les étapes à la DGRHAS, dans l'ordre (sigles de l'organigramme).
 * - decision : LIEU_SERVICE, DDEPPSA ou DGRHAS. Là où le document dit « DGRHAS-Ministre »,
 *   le circuit s'arrête au DGRHAS : la décision du Ministre, c'est sa signature.
 */

/** Structures internes de la DGRHAS (sigles employés dans le document). */
export const STRUCTURES_DGRHAS: {
  type: string;
  sigle: string;
  nom: string;
  parent: string | null;
}[] = [
  {
    type: 'DGRHAS',
    sigle: 'DGRHAS',
    nom: 'Direction générale des ressources humaines et de l’administration scolaire',
    parent: null,
  },
  {
    type: 'DIRECTION_DGRHAS',
    sigle: 'DRSC',
    nom: 'Direction des recrutements et du suivi des carrières',
    parent: 'DGRHAS',
  },
  {
    type: 'DIRECTION_DGRHAS',
    sigle: 'DAAF',
    nom: 'Direction des affaires administratives et financières',
    parent: 'DGRHAS',
  },
  {
    type: 'DIRECTION_DGRHAS',
    sigle: 'DFC',
    nom: 'Direction DFC (intitulé à compléter)',
    parent: 'DGRHAS',
  },
  {
    type: 'SERVICE_DGRHAS',
    sigle: 'SR',
    nom: 'Service de recrutement',
    parent: 'DRSC',
  },
  // Arrêté 8271, article 60 : le secrétariat d'une direction centrale a rang de bureau (19/12/2026)
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BS',
    nom: 'Bureau du Secrétariat de la DRSC',
    parent: 'DRSC',
  },
  {
    type: 'SERVICE_DGRHAS',
    sigle: 'SSC',
    nom: 'Service SSC (intitulé à compléter)',
    parent: 'DRSC',
  },
  {
    type: 'SERVICE_DGRHAS',
    sigle: 'SAARH',
    nom: 'Service SAARH (intitulé à compléter)',
    parent: 'DAAF',
  },
  {
    type: 'SERVICE_DGRHAS',
    sigle: 'SFM',
    nom: 'Service SFM (intitulé à compléter)',
    parent: 'DAAF',
  },
  {
    type: 'SERVICE_DGRHAS',
    sigle: 'SSS',
    nom: 'Service SSS (intitulé à compléter)',
    parent: 'DFC',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BMP',
    nom: 'Bureau des mouvements du personnel',
    parent: 'SR',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BCRP',
    nom: 'Bureau du contrôle et du recensement physique',
    parent: 'SR',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BF',
    nom: 'Bureau BF (intitulé à compléter)',
    parent: 'SR',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BPIPCS',
    nom: 'Bureau BPIPCS (intitulé à compléter)',
    parent: 'SSC',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BSCIP',
    nom: 'Bureau BSCIP (intitulé à compléter)',
    parent: 'SSC',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BRH',
    nom: 'Bureau BRH (intitulé à compléter)',
    parent: 'SAARH',
  },
  {
    type: 'BUREAU_DGRHAS',
    sigle: 'BAMSFS',
    nom: 'Bureau BAMSFS (intitulé à compléter)',
    parent: 'SSS',
  },
];

const DEMANDE = 'Demande manuscrite et formulaire de demande';
const INTEG = 'Texte d’intégration ou d’engagement à la Fonction publique';
const PRESENCE = 'Attestation de présence au poste';
const PRISE = 'Certificat de prise de service';
const PREMIERE = 'Premier certificat de prise de service';
const AFFECT = 'Notes d’affectation ou de nomination';
const BULLETIN = 'Bulletin de solde récent';
const PROMO = 'Texte de dernière promotion';
const NAISSANCE = 'Extrait ou copie d’acte de naissance';

const MUT = ['BMP', 'SR', 'DRSC', 'DGRHAS'];
const CARR = ['BSCIP', 'SSC', 'DRSC', 'DGRHAS'];
const PRIME = ['BPIPCS', 'SSC', 'DRSC', 'DGRHAS'];
const RH = ['BRH', 'SAARH', 'DAAF', 'DGRHAS'];

interface Def {
  numero: number;
  code: string;
  libelle: string;
  acte: string;
  pieces: string[];
  decision: 'LIEU_SERVICE' | 'DDEPPSA' | 'DGRHAS';
  decisionTexte: string;
  externe?: boolean;
  internes?: string[];
  motif?: string;
  actif?: boolean;
}

const D: Def[] = [
  {
    numero: 1,
    code: 'AFFECTATION_NATIONALE',
    libelle: 'Affectation nationale',
    acte: 'Note de service',
    pieces: [DEMANDE, INTEG],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: ['BMP', 'SR', 'DRSC', 'DGRHAS'],
  },
  {
    numero: 2,
    code: 'AFFECTATION_DEPARTEMENTALE',
    libelle: 'Affectation départementale',
    acte: 'Note de service',
    pieces: [DEMANDE, INTEG, 'Note d’affectation ou de mutation ministérielle'],
    decision: 'DDEPPSA',
    decisionTexte: 'DDEPPSA-Préfet',
    internes: [],
  },
  {
    numero: 3,
    code: 'ENROLEMENT_VOLONTAIRES',
    libelle: 'Affectation / enrôlement des enseignants volontaires',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      'Photocopie du diplôme légalisé',
      'Note d’admission au concours d’entrée à l’école de formation',
      'Note de fin de formation',
      'Photocopie de l’acte de naissance',
      'Photocopie de la pièce d’identité',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    externe: false,
    internes: ['BCRP', 'SR', 'DRSC', 'DGRHAS'],
  },
  {
    numero: 4,
    code: 'NOMINATION_CHEFS',
    libelle:
      'Nomination des chefs de service, chefs de bureau, équipes de maîtrise',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      PREMIERE,
      INTEG,
      'Certificat de prise ou de reprise de service',
      'Photocopie du bulletin de solde récent',
      'Curriculum vitae',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: ['BMP', 'SR', 'DRSC', 'DGRHAS'],
  },
  {
    numero: 5,
    code: 'NOMINATION_DIRECTEURS',
    libelle: 'Nomination des directeurs départementaux et centraux',
    acte: 'Décret du Premier ministre',
    pieces: [
      DEMANDE,
      PRESENCE,
      PREMIERE,
      INTEG,
      'Certificat de reprise de service',
      'Photocopie du bulletin de solde récent',
      'Curriculum vitae',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'Premier ministre',
    externe: false,
    internes: ['DGRHAS'],
  },
  {
    numero: 6,
    code: 'RECTIFICATIF_NOTE',
    libelle: 'Rectificatif de note de service signée par le ministre',
    acte: 'Note rectificative',
    pieces: [
      DEMANDE,
      'Note de service à corriger',
      'Pièces justifiant la correction',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: ['BS', 'DRSC', 'DGRHAS'],
  },
  {
    numero: 7,
    code: 'CERTIFICAT_PRISE_SERVICE',
    libelle: 'Certificat de prise de service',
    acte: 'Certificat',
    pieces: [DEMANDE, INTEG, 'Notes d’affectation'],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 8,
    code: 'CERTIFICAT_REPRISE',
    libelle: 'Certificat de reprise de service',
    acte: 'Certificat',
    pieces: [DEMANDE, INTEG, 'Notes d’affectation', 'Note de prise de service'],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 9,
    code: 'REPRISE_CONGE',
    libelle: 'Certificat de reprise de service, de retour de congé',
    acte: 'Certificat',
    pieces: [
      DEMANDE,
      INTEG,
      'Notes d’affectation',
      PRISE,
      'Attestation de congé',
      'Certificat de cessation de service',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 10,
    code: 'REPRISE_STAGE',
    libelle: 'Certificat de reprise de service, de retour de stage',
    acte: 'Certificat',
    pieces: [
      DEMANDE,
      INTEG,
      'Notes d’affectation',
      PRISE,
      'Attestation de fin de formation ou diplôme légalisé',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 11,
    code: 'REPRISE_DESERTION',
    libelle:
      'Certificat de reprise de service à l’issue d’une désertion ou d’un abandon de poste',
    acte: 'Certificat',
    pieces: [
      DEMANDE,
      INTEG,
      'Notes d’affectation',
      'Certificat de prise de service avant la désertion ou l’abandon de poste',
      'Attestation de présence au poste avant la désertion ou l’abandon de poste',
      'Note de réutilisation en cas de suspension de salaire',
      'Pièces justifiant la désertion ou l’abandon',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 12,
    code: 'ATTESTATION_PRESENCE',
    libelle: 'Attestation de présence au poste',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      'Note d’affectation ministérielle',
      'Note d’affectation départementale',
      'Certificat de prise de service ou de reprise de service',
      'Un bulletin récent (facultatif)',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 13,
    code: 'PRESENCE_STAGE',
    libelle:
      'Attestation de présence au poste pour les agents en stage ou en instance de réutilisation',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      'Note d’affectation ministérielle',
      'Note d’affectation départementale',
      PRISE,
      'Un bulletin récent',
      'Pièces justifiant la mise en stage ou la réutilisation',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: RH,
  },
  {
    numero: 14,
    code: 'ATTESTATION_EMPLOYEUR',
    libelle: 'Attestation de l’employeur',
    acte: 'Attestation',
    pieces: [DEMANDE, INTEG, PREMIERE, PRESENCE, 'Un bulletin récent'],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: ['BF', 'SR', 'DRSC', 'DGRHAS'],
  },
  {
    numero: 15,
    code: 'CONGE_LONGUE_MALADIE',
    libelle: 'Attestation de congé de longue maladie',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      'Note d’affectation ministérielle',
      'Note d’affectation départementale',
      PRISE,
      PRESENCE,
      'Dossier médical',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 16,
    code: 'AUTORISATION_ABSENCE',
    libelle: 'Autorisation d’absence',
    acte: 'Autorisation',
    pieces: [DEMANDE],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 17,
    code: 'ABSENCE_ETRANGER',
    libelle: 'Autorisation d’absence pour voyage à l’étranger',
    acte: 'Autorisation',
    pieces: [
      DEMANDE,
      INTEG,
      PREMIERE,
      PRESENCE,
      'Un bulletin récent',
      'Pièces justifiant le voyage à l’étranger',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 18,
    code: 'AUTORISATION_TUTELLE',
    libelle:
      'Autorisation de la tutelle (pour un concours ou un stage de formation)',
    acte: 'Autorisation de la tutelle',
    pieces: [
      DEMANDE,
      INTEG,
      PROMO,
      'Première prise de service',
      'Note d’affectation ou de mutation dans le département',
      'Trois copies de bulletins de solde récents',
      PRISE,
      PRESENCE,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: ['BAMSFS', 'SSS', 'DFC', 'DGRHAS'],
  },
  {
    numero: 19,
    code: 'CONGE_ADMINISTRATIF',
    libelle: 'Congé administratif',
    acte: 'Attestation',
    pieces: [DEMANDE, INTEG, AFFECT, PRISE, PRESENCE],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 20,
    code: 'CONGE_MALADIE',
    libelle: 'Congé de maladie',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Photocopie du bulletin de solde récent',
      'Dossier médical',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 21,
    code: 'CONGE_MATERNITE',
    libelle: 'Congé de maternité',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Certificat de grossesse',
      'Fiche de pesée',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 22,
    code: 'CONGE_PATERNITE',
    libelle: 'Congé de paternité',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Déclaration de naissance',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 24,
    code: 'CONGE_EXPECTATIVE',
    libelle:
      'Congé d’expectative après un détachement ou un préavis de départ à la retraite',
    acte: 'Attestation',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Photocopie du bulletin de solde récent',
      'Note justifiant le détachement ou lettre de préavis',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: RH,
  },
  {
    numero: 25,
    code: 'CESSATION_SERVICE',
    libelle: 'Cessation de service',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Pièces justifiant la cessation',
    ],
    decision: 'LIEU_SERVICE',
    decisionTexte: 'Lieu de service',
  },
  {
    numero: 26,
    code: 'CESSATION_RETRAITE',
    libelle: 'Cessation d’activités (pour la retraite)',
    acte: 'Certificat',
    pieces: [DEMANDE, INTEG, AFFECT, PRISE, PRESENCE, 'Lettre de préavis'],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: RH,
  },
  // ---- Mutations (actives au départ)
  {
    numero: 27,
    code: 'MUTATION_ANCIENNETE',
    libelle: 'Mutation pour des raisons d’ancienneté',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      PREMIERE,
      'Texte d’intégration à la Fonction publique',
      PRISE,
      'Notes d’affectation',
      BULLETIN,
      PROMO,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
    motif: 'ANCIENNETE',
    actif: true,
  },
  {
    numero: 28,
    code: 'MUTATION_SANTE',
    libelle: 'Mutation pour des raisons de santé',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      'Certificat de prise ou reprise de service',
      'Texte d’intégration à la Fonction publique',
      'Notes d’affectation',
      'Dossier médical',
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
    motif: 'RAISONS_SANTE',
    actif: true,
  },
  {
    numero: 29,
    code: 'MUTATION_SOCIALE',
    libelle: 'Mutation pour des raisons sociales',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      'Certificat de prise ou reprise de service',
      'Texte d’intégration à la Fonction publique',
      'Notes d’affectation',
      'Rapport d’enquête du chef hiérarchique immédiat',
      BULLETIN,
      PROMO,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
    motif: 'RAISONS_SOCIALES',
    actif: true,
  },
  {
    numero: 30,
    code: 'MUTATION_CONJOINT',
    libelle: 'Mutation pour rapprochement de conjoints',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      INTEG,
      PRISE,
      'Notes d’affectation au poste actuel',
      'Certificat de prise de service après affectation ou mutation',
      BULLETIN,
      'Extrait ou copie d’acte de mariage',
      'Notes d’affectation et de prise de service du conjoint, ou attestation de domiciliation du conjoint',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
    motif: 'RAPPROCHEMENT_CONJOINT',
    actif: true,
  },
  {
    numero: 31,
    code: 'PERMUTATION',
    libelle: 'Permutation',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      'Texte d’intégration ou d’engagement',
      'Notes d’affectation ou de mutation dans le département',
      'Certificat de prise de service après affectation ou mutation',
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
    motif: 'PERMUTATION',
    actif: true,
  },
  {
    numero: 32,
    code: 'MUTATION_VOLONTAIRES',
    libelle: 'Mutation des enseignants volontaires',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      'Notes d’affectation',
      PRISE,
      PRESENCE,
      'Pièces pouvant justifier la mutation',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: ['BMP', 'SR', 'DGRHAS'],
    actif: true,
  },
  // ---- Suite du catalogue
  {
    numero: 33,
    code: 'DETACHEMENT',
    libelle: 'Détachement de l’enseignant actif',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      INTEG,
      'Certificat de prise ou reprise de service de l’année en cours',
      'Notes d’affectation',
      BULLETIN,
      'Pièces justifiant le besoin de détachement',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 34,
    code: 'REUTILISATION_FORMATION',
    libelle: 'Réutilisation après formation',
    acte: 'Note de service',
    pieces: [
      `${DEMANDE} avec trois départements au choix`,
      'Attestation de présence au poste après la formation',
      INTEG,
      PRISE,
      'Arrêté de mise en stage ou autorisation de concourir',
      BULLETIN,
      'Certificat de cessation de service avant la formation',
      'Note d’admission au concours',
      'Attestation de fin de formation légalisée de l’école ou diplôme légalisé',
      'Certificat de reprise de service après la formation',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 35,
    code: 'REUTILISATION_RELEVE',
    libelle:
      'Réutilisation d’un agent relevé de ses fonctions ou remis à la disposition du MEPPSA',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      INTEG,
      'Note de nomination ou de détachement',
      'Certificat de prise de service après nomination ou détachement',
      'Note de service relevant l’agent de ses fonctions ou le remettant à la disposition du MEPPSA',
      'Certificat de cessation de service au dernier poste',
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 36,
    code: 'REMISE_DISPOSITION_FP',
    libelle: 'Remise à la disposition de la Fonction publique',
    acte: 'Note de service',
    pieces: [
      DEMANDE,
      PRESENCE,
      PREMIERE,
      INTEG,
      'Arrêté de dernière promotion',
      'Pièces pouvant justifier la remise à la Fonction publique',
      'Notes d’affectation',
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: MUT,
  },
  {
    numero: 37,
    code: 'CHANGEMENT_STATUT',
    libelle: 'Changement de statut contractuel / fonctionnaire',
    acte: 'Soit-transmis du projet de texte à la Fonction publique',
    pieces: [
      DEMANDE,
      PRESENCE,
      PREMIERE,
      'Texte d’engagement à la Fonction publique',
      'Texte de titularisation',
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 38,
    code: 'AVANCEMENT',
    libelle:
      'Avancement (contractuels), promotion (fonctionnaires), RSA, RCA, reclassement, titularisation',
    acte: 'Soit-transmis du projet d’arrêté à la Fonction publique',
    pieces: [
      DEMANDE,
      INTEG,
      PREMIERE,
      PRESENCE,
      'Un bulletin récent',
      'Certificat de prise de service au poste actuel',
      PROMO,
      'Diplôme (RCA et reclassement)',
      'Arrêté de mise en stage (RCA)',
      'Autorisation de concourir (RCA)',
      'Texte d’engagement (RSA)',
      'Texte de titularisation (RSA)',
      'Certificat de reprise de service après la formation',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: CARR,
  },
  {
    numero: 39,
    code: 'AVANCEMENT_EXCEPTIONNEL',
    libelle: 'Avancement à titre exceptionnel',
    acte: 'Lettre de transmission à la Fonction publique',
    pieces: [DEMANDE, INTEG, AFFECT, PREMIERE, PRESENCE, NAISSANCE, PROMO],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: CARR,
  },
  {
    numero: 40,
    code: 'RECTIFICATIF_INTEGRATION',
    libelle: 'Rectificatif de texte d’intégration',
    acte: 'Soit-transmis à la Fonction publique',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement à rectifier',
      'Copie d’acte de naissance',
      'Copie légalisée du diplôme',
      'Photocopie de la pièce d’identité valide',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: CARR,
  },
  {
    numero: 41,
    code: 'PROMOTION_APTITUDE',
    libelle: 'Promotion sur liste d’aptitude',
    acte: 'Soit-transmis d’un projet d’arrêté à la Fonction publique',
    pieces: [
      INTEG,
      'Notes d’affectation',
      PREMIERE,
      PRESENCE,
      NAISSANCE,
      PROMO,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: CARR,
  },
  {
    numero: 42,
    code: 'CERTIFICAT_SERVICES_FAITS',
    libelle: 'Certificat des services faits',
    acte: 'Certificat',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      'Notes d’affectation',
      PRISE,
      PRESENCE,
      'Emploi du temps contresigné par le responsable immédiat',
      'État des sommes dues',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    externe: false,
    // Bureau des finances (SFM-BF), sous le service des finances : « BF » est le bureau du fichier
    internes: ['SFM-BF', 'SFM', 'DAAF', 'DGRHAS'],
  },
  {
    numero: 42,
    code: 'PRISE_EN_CHARGE_SOLDE',
    libelle: 'Prise en charge en solde',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Photocopie de la pièce d’identité',
      NAISSANCE,
      'Relevé d’identité bancaire',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 43,
    code: 'DOMICILIATION_SALAIRE',
    libelle: 'Domiciliation de salaire',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      INTEG,
      AFFECT,
      PRISE,
      PRESENCE,
      'Photocopie du bulletin de solde récent',
      'Relevé d’identité bancaire',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 44,
    code: 'CHANGEMENT_REGLEMENT',
    libelle: 'Changement de mode de règlement',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PRISE,
      'Attestation de non redevance',
      'Relevé d’identité bancaire de la nouvelle banque',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 45,
    code: 'RECTIFICATIF_IDENTITE',
    libelle:
      'Rectificatif de nom/prénom/grade, changement d’identité, de code de service ou de situation matrimoniale sur le bulletin de solde',
    acte: 'Soit-transmis au Budget',
    pieces: [
      INTEG,
      'Notes d’affectation',
      PRISE,
      PRESENCE,
      NAISSANCE,
      'Pièces justifiant le rectificatif',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: CARR,
  },
  {
    numero: 46,
    code: 'PRIME_DOCUMENTATION',
    libelle: 'Prime de documentation et matériel didactique',
    acte: 'Soit-transmis au Budget',
    pieces: [DEMANDE, INTEG, AFFECT, PRISE, PRESENCE, BULLETIN],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 47,
    code: 'PRIME_HINTERLAND',
    libelle: 'Prime d’affectation dans l’hinterland',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PRISE,
      PRESENCE,
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: ['BPIPCS', 'SSC', 'DGRHAS'],
  },
  {
    numero: 48,
    code: 'PRIME_MULTIGRADE',
    libelle: 'Prime de classe multigrade',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PRISE,
      PRESENCE,
      BULLETIN,
      'Emploi du temps authentifié par le directeur de l’école',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 49,
    code: 'PRIME_FIDELITE',
    libelle: 'Prime de fidélité (ou de maintien au poste)',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PREMIERE,
      PRESENCE,
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 50,
    code: 'PRIME_ENRACINEMENT',
    libelle: 'Prime d’enracinement',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PREMIERE,
      PRESENCE,
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 51,
    code: 'PRIME_PLETHORE',
    libelle: 'Prime de pléthore',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      'Certificat de prise ou de reprise de service',
      PRESENCE,
      BULLETIN,
      'Liste des élèves authentifiée par le chef d’établissement scolaire',
      'Emploi du temps authentifié par le chef d’établissement scolaire',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 52,
    code: 'PRIME_RISQUE_SANTE',
    libelle: 'Prime de risque et santé',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PRISE,
      PRESENCE,
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 53,
    code: 'INDEMNITE_FONCTION',
    libelle: 'Indemnité de fonction',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      'Certificat de prise de service après la nomination',
      PRESENCE,
      BULLETIN,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 54,
    code: 'RAPPEL_INDEMNITE',
    libelle: 'Rappel de l’indemnité de fonction',
    acte: 'Soit-transmis du projet d’arrêté à la Fonction publique',
    pieces: [
      DEMANDE,
      'Texte de nomination',
      'Certificat de prise de service, après nomination',
      'Photocopie du bulletin de solde récent',
      PRESENCE,
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS-Ministre',
    internes: PRIME,
  },
  {
    numero: 55,
    code: 'RAPPEL_SOLDE',
    libelle: 'Rappel de solde d’activités',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      'Notes d’affectation',
      PRESENCE,
      PREMIERE,
      'Photocopie du premier bulletin de solde',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 56,
    code: 'RAPPEL_PROMOTIONS',
    libelle: 'Rappel des promotions',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration ou d’engagement',
      AFFECT,
      PRESENCE,
      'Certificat de prise de service au poste actuel',
      PROMO,
      'Photocopie du bulletin de solde relatif à la situation précédente',
      'Photocopie du bulletin de solde de la situation de sa dernière promotion',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 57,
    code: 'ALLOCATIONS_FAMILIALES',
    libelle: 'Allocations familiales',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Texte d’intégration à la Fonction publique',
      'Notes d’affectation ministérielle et départementale',
      PRISE,
      PRESENCE,
      'Autorisation maritale (pour les dames)',
      'Certificat de vie et d’entretien des enfants',
      'Extraits d’actes de naissance légalisés des enfants',
      'Photocopies légalisées des originaux d’actes de naissance des enfants',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 58,
    code: 'CAPITAL_DECES',
    libelle: 'Capital décès',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Acte de décès',
      'Procès-verbal du conseil de famille',
      'Jugement d’hérédité (délivré au tribunal)',
      'Certificat de non appel ni d’opposition (direction des impôts)',
      'Certificat de cessation de paiement du défunt',
      'Carte nationale d’identité de l’héritier',
      'Certificat de célibat ou acte de mariage (pour les mariés)',
      'Extrait(s) d’acte(s) de naissance de l’(des) enfant(s) du défunt',
      'Certificat(s) de vie et d’entretien de l’(des) enfant(s) du défunt',
      'Texte d’intégration à la Fonction publique du défunt',
      'Photocopie du bulletin de solde',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  // Modèles Word de la DGRHAS sans équivalent dans le document des 58 (04/11/2026) : soit-transmis
  // au Budget, par le même circuit que les autres demandes de solde
  {
    numero: 59,
    code: 'CESSATION_PAIEMENT',
    libelle: 'Certificat de cessation de paiement (agent décédé)',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Acte de décès',
      'Procès-verbal du conseil de famille',
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 60,
    code: 'INDEMNITE_FIN_CARRIERE',
    libelle: 'Indemnité de fin de carrière',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Arrêté d’admission à la retraite',
      'Certificat de cessation d’activité',
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
  {
    numero: 61,
    code: 'RCA_SOLDE',
    libelle:
      'Prise en compte de la reconstitution de carrière (RCA) à la solde',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Arrêté de reconstitution de carrière',
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: CARR,
  },
  {
    numero: 62,
    code: 'ARRETE_PROMOTION_SOLDE',
    libelle: 'Prise en compte de l’arrêté de dernière promotion à la solde',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Arrêté de dernière promotion',
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: CARR,
  },
  {
    numero: 63,
    code: 'RETABLISSEMENT_INDEMNITE',
    libelle: 'Rétablissement de l’indemnité de fonction',
    acte: 'Soit-transmis au Budget',
    pieces: [
      DEMANDE,
      'Note de nomination',
      PRISE,
      'Photocopie du bulletin de solde récent',
    ],
    decision: 'DGRHAS',
    decisionTexte: 'DGRHAS',
    internes: PRIME,
  },
];

/**
 * Mutation à l'intérieur du département (d'une école à une autre) : décidée par le DDEPPSA,
 * sans passer par la DGRHAS (le chef l'a précisé dans l'audio du 19/10/2026).
 */
const INTERNE: Def = {
  numero: 0,
  code: 'MUTATION_DEPARTEMENT',
  libelle:
    'Mutation à l’intérieur du département (d’un établissement à un autre)',
  acte: 'Note de service départementale',
  pieces: [
    DEMANDE,
    PRESENCE,
    'Notes d’affectation',
    PRISE,
    'Pièces pouvant justifier la mutation',
  ],
  decision: 'DDEPPSA',
  decisionTexte: 'DDEPPSA',
  internes: [],
  actif: true,
};

export const CATALOGUE = [INTERNE, ...D].map((d, i) => ({
  code: d.code,
  numero: d.numero,
  libelle: d.libelle,
  acte: d.acte,
  pieces: d.pieces,
  circuitExterne: d.externe ?? true,
  etapesInternes: d.decision === 'DGRHAS' ? (d.internes ?? ['DGRHAS']) : [],
  decision: d.decision,
  decisionTexte: d.decisionTexte,
  motifMutation: d.motif ?? null,
  actif: d.actif ?? false,
  ordre: i,
}));

/**
 * Types de structures. Niveau dans l'organigramme du ministère (DG, réunion de cadrage du
 * 21/10/2026) : 0 ministère, 1 cabinet, 2 directions générales et inspection générale,
 * 3 directions centrales, 4 services et directions départementales, 5 inspections et bureaux,
 * 6 écoles. Chaque type a son poste de responsable ; périmètre : POLITIQUE, CENTRAL,
 * DEPARTEMENTAL ou SCOLAIRE.
 */
export const TYPES_STRUCTURE: Record<
  string,
  {
    libelle: string;
    externe: boolean;
    niveau: number;
    responsable: string;
    perimetre: 'POLITIQUE' | 'CENTRAL' | 'DEPARTEMENTAL' | 'SCOLAIRE';
  }
> = {
  MINISTERE: {
    libelle: 'Ministère',
    externe: true,
    niveau: 0,
    responsable: 'Ministre',
    perimetre: 'POLITIQUE',
  },
  CABINET: {
    libelle: 'Cabinet',
    externe: true,
    niveau: 1,
    responsable: 'Directeur de cabinet',
    perimetre: 'POLITIQUE',
  },
  DIRECTION_GENERALE: {
    libelle: 'Direction générale',
    externe: true,
    niveau: 2,
    responsable: 'Directeur général',
    perimetre: 'CENTRAL',
  },
  INSPECTION_GENERALE: {
    libelle: 'Inspection générale',
    externe: true,
    niveau: 2,
    responsable: 'Inspecteur général',
    perimetre: 'CENTRAL',
  },
  ORGANISME_TUTELLE: {
    libelle: 'Organisme sous tutelle',
    externe: true,
    niveau: 2,
    responsable: 'Directeur général',
    perimetre: 'CENTRAL',
  },
  DGRHAS: {
    libelle: 'Direction générale (DGRHAS)',
    externe: false,
    niveau: 2,
    responsable: 'Directeur général',
    perimetre: 'CENTRAL',
  },
  DIRECTION_CENTRALE: {
    libelle: 'Direction centrale',
    externe: true,
    niveau: 3,
    responsable: 'Directeur central',
    perimetre: 'CENTRAL',
  },
  DIRECTION_DGRHAS: {
    libelle: 'Direction de la DGRHAS',
    externe: false,
    niveau: 3,
    responsable: 'Directeur central',
    perimetre: 'CENTRAL',
  },
  SERVICE: {
    libelle: 'Service (administration centrale)',
    externe: true,
    niveau: 4,
    responsable: 'Chef de service',
    perimetre: 'CENTRAL',
  },
  SERVICE_DGRHAS: {
    libelle: 'Service de la DGRHAS',
    externe: false,
    niveau: 4,
    responsable: 'Chef de service',
    perimetre: 'CENTRAL',
  },
  DDEPPSA: {
    libelle: 'Direction départementale (DDEPPSA)',
    externe: true,
    niveau: 4,
    responsable: 'Directeur départemental',
    perimetre: 'DEPARTEMENTAL',
  },
  /**
   * Service d'une DDEPPSA (DG, 04/12/2026) : ce n'est pas un service central. Son chef s'appelle
   * chef de service, mais le directeur départemental n'a que rang de chef de service au niveau
   * national ; il n'y a pas de vrai chef de bureau sous lui (ses agents sont des collaborateurs).
   */
  SERVICE_DEPARTEMENTAL: {
    libelle: 'Service départemental',
    externe: true,
    niveau: 5,
    responsable: 'Chef de service départemental',
    perimetre: 'DEPARTEMENTAL',
  },
  BUREAU: {
    libelle: 'Bureau',
    externe: true,
    niveau: 5,
    responsable: 'Chef de bureau',
    perimetre: 'CENTRAL',
  },
  BUREAU_DGRHAS: {
    libelle: 'Bureau de la DGRHAS',
    externe: false,
    niveau: 5,
    responsable: 'Chef de bureau',
    perimetre: 'CENTRAL',
  },
  INSPECTION: {
    libelle: 'Inspection (circonscription scolaire)',
    externe: true,
    niveau: 5,
    responsable: 'Chef de l’inspection (ICS ou inspecteur coordonnateur)',
    perimetre: 'DEPARTEMENTAL',
  },
  ETABLISSEMENT: {
    libelle: 'Établissement scolaire',
    externe: true,
    niveau: 6,
    responsable: 'Chef d’établissement',
    perimetre: 'SCOLAIRE',
  },
};

/** Responsable d'un établissement selon son cycle. */
const RESPONSABLE_CYCLE: Record<string, string> = {
  PRESCOLAIRE: 'Directeur d’école',
  PRIMAIRE: 'Directeur d’école',
  COLLEGE: 'Directeur de collège',
  LYCEE: 'Proviseur',
  ALPHABETISATION: 'Responsable de centre',
};

/**
 * Ordre de préséance des niveaux, quand le DG n'a pas rangé les structures (flèches ou glisser) :
 * le ministère, le cabinet, l'inspection générale (au-dessus des directions), les directions
 * générales, puis les directions centrales. Les directions départementales viennent ensuite : le
 * directeur départemental a rang de chef de service (DG, 04/12/2026) ; puis les inspections (« après
 * les directions départementales »), puis les services et les bureaux ; les écoles en dernier.
 */
const PRESEANCE: Record<string, number> = {
  MINISTERE: 0,
  CABINET: 1,
  INSPECTION_GENERALE: 2,
  DIRECTION_GENERALE: 3,
  DGRHAS: 3,
  // Après les directions générales (DGRHAS comprise), à part (réunion DG du 26/10)
  ORGANISME_TUTELLE: 3.5,
  DIRECTION_CENTRALE: 4,
  DIRECTION_DGRHAS: 4,
  DDEPPSA: 4.5,
  INSPECTION: 4.6,
  SERVICE: 5,
  SERVICE_DGRHAS: 5,
  SERVICE_DEPARTEMENTAL: 5,
  BUREAU: 6,
  BUREAU_DGRHAS: 6,
  ETABLISSEMENT: 9,
};
const sigles = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

/**
 * Ordre d'affichage des structures d'un même niveau, le même partout (organigramme, structures
 * administratives) : le rang donné par le DG, puis la préséance du niveau, puis le sigle
 * (« Boko-Songho 2 » avant « Boko-Songho 10 »).
 */
export function parPreseance(
  a: { ordre: number; type: string; sigle: string; nom: string },
  b: { ordre: number; type: string; sigle: string; nom: string },
) {
  return (
    a.ordre - b.ordre ||
    (PRESEANCE[a.type] ?? 10) - (PRESEANCE[b.type] ?? 10) ||
    sigles.compare(a.sigle || a.nom, b.sigle || b.nom) ||
    sigles.compare(a.nom, b.nom)
  );
}

/** Poste du responsable d'une structure (le proviseur d'un lycée, le chef d'un service…). */
/**
 * Chef d'une inspection selon son cycle (arrêté n° 15351 du 11/07/2024, art. 5 ; DGRHAS, 05/12/2026) :
 * l'inspecteur chef de circonscription scolaire (ICS) pour le préscolaire et le primaire,
 * l'inspecteur coordonnateur pour le secondaire (collèges et lycées).
 */
const RESPONSABLE_INSPECTION: Record<string, string> = {
  PRESCOLAIRE: 'Inspecteur chef de circonscription scolaire (ICS)',
  PRIMAIRE: 'Inspecteur chef de circonscription scolaire (ICS)',
  COLLEGE: 'Inspecteur coordonnateur',
  LYCEE: 'Inspecteur coordonnateur',
  ALPHABETISATION:
    'Coordonnateur d’alphabétisation et de l’éducation non formelle',
};

/**
 * Services du Cabinet (vocal du DG du 04/12/2026) : leur chef porte le nom du service, pas
 * « chef de service ».
 */
const RESPONSABLE_SIGLE: Record<string, string> = {
  'SEC-CENTRAL': 'Chef du secrétariat central',
  PROTOCOLE: 'Chef du protocole',
  SECURITE: 'Chef de la sécurité',
};

/**
 * Le secrétariat d'une direction centrale (DGRHAS, 19/12/2026) : « Bureau du Secrétariat », BS. Le
 * « Secrétariat de direction » est celui de la direction générale. Son chef a rang de chef de bureau
 * (arrêté 8271, art. 60 ; de même 8267 art. 69, 8268 art. 45, 9646 art. 10 et 47, décret 2017-516 art. 14).
 */
export const CHEF_DU_SECRETARIAT = 'Chef du bureau du secrétariat';
export const estBureauDuSecretariat = (s: {
  type: string;
  sigle?: string | null;
}) =>
  ['BUREAU', 'BUREAU_DGRHAS'].includes(s.type) &&
  s.sigle?.toUpperCase() === 'BS';

export function posteResponsable(s: {
  type: string;
  cycle?: string | null;
  sigle?: string | null;
}) {
  if (s.sigle && RESPONSABLE_SIGLE[s.sigle.toUpperCase()])
    return RESPONSABLE_SIGLE[s.sigle.toUpperCase()];
  if (estBureauDuSecretariat(s)) return CHEF_DU_SECRETARIAT;
  if (s.type === 'ETABLISSEMENT' && s.cycle && RESPONSABLE_CYCLE[s.cycle])
    return RESPONSABLE_CYCLE[s.cycle];
  if (s.type === 'INSPECTION')
    return (
      (s.cycle && RESPONSABLE_INSPECTION[s.cycle]) || 'Chef de l’inspection'
    );
  return TYPES_STRUCTURE[s.type]?.responsable ?? 'Responsable';
}

/** Une demande ne remonte pas au-delà du niveau des directions générales. */
export const NIVEAU_FIN_CIRCUIT = 2;

/**
 * Préfixe du nom d'une inspection selon son cycle (DG, 26/10/2026) : IEPA (enseignement primaire et
 * alphabétisation), ICEG (collèges), ILZ (lycées, par zone), IP (préscolaire). Les autres écritures
 * reconnues pour le même cycle sont remplacées ; celles d'un autre cycle sont signalées.
 */
export const PREFIXES_INSPECTION: Record<
  string,
  { prefixe: string; variantes: string[] }
> = {
  PRIMAIRE: { prefixe: 'IEPA', variantes: ['IEPA', 'IEP'] },
  COLLEGE: { prefixe: 'ICEG', variantes: ['ICEG', 'ICGE'] },
  LYCEE: { prefixe: 'ILZ', variantes: ['ILZ'] },
  PRESCOLAIRE: { prefixe: 'IP', variantes: ['IP', 'IDP'] },
};
const TOUTES_VARIANTES = Object.values(PREFIXES_INSPECTION).flatMap(
  (p) => p.variantes,
);

/** Cycle dont le nom porte le préfixe (« ICEG Bouenza 1 » → COLLEGE) ; null sans préfixe connu. */
export function cycleDuPrefixe(t: string) {
  const mot = /^([A-Za-z]+)\b/.exec(sansMotInspection(t))?.[1].toUpperCase();
  const trouve = Object.entries(PREFIXES_INSPECTION).find(
    ([, r]) => !!mot && r.variantes.includes(mot),
  );
  return trouve?.[0] ?? null;
}

/** « INSPECTION DE NGOYO » → « NGOYO » ; « Inspection Ewo » → « Ewo ». */
const sansMotInspection = (t: string) =>
  t
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^inspection\s+(?:(?:de\s+la|de|du|des|d['’])\s*)?/i, '');

/**
 * Nom propre d'une inspection, sans « Inspection de » ni préfixe de cycle (« IEPA Boko-Songho 10 »
 * et « Boko-Songho 10 » donnent le même) ; null s'il ne reste qu'un numéro (« ILZ 8 »).
 */
export function nomPropreInspection(t: string) {
  const reste = sansMotInspection(t).replace(
    new RegExp(`^(${TOUTES_VARIANTES.join('|')})\\b\\s*`, 'i'),
    '',
  );
  return /[A-Za-z]/.test(reste) ? reste : null;
}

/**
 * Sigle et nom d'une inspection avec le préfixe de son cycle : « Boko-Songho 10 » (primaire) →
 * « IEPA Boko-Songho 10 ». Le nom complet suit le sigle quand il n'en était que la reprise
 * (« Inspection Boko-Songho 10 ») ; une ancienne écriture du préfixe y est corrigée (« Inspection
 * ICGE… ») ; un nom plus parlant (« Inspection des CEG de Pointe-Noire 2 ») est gardé. Sans règle
 * pour ce cycle : null ; préfixe d'un autre cycle : `conflit` (le cycle ou le nom est à vérifier).
 */
export function prefixerInspection(
  sigle: string,
  cycle: string | null,
  nom: string = `Inspection ${sigle}`,
): { sigle: string; nom: string } | { conflit: string } | null {
  const regle = PREFIXES_INSPECTION[cycle ?? ''];
  if (!regle) return null;
  // « INSPECTION DE NGOYO », « Inspection Ewo » : le mot « inspection » n'est pas répété dans le sigle
  let reste = sansMotInspection(sigle);
  const premier = /^([A-Za-z]+)\b\s*/.exec(reste);
  const mot = premier?.[1].toUpperCase() ?? '';
  if (TOUTES_VARIANTES.includes(mot)) {
    if (!regle.variantes.includes(mot))
      return {
        conflit: `« ${mot} » est le préfixe d’un autre cycle`,
      };
    reste = reste.slice(premier![0].length);
  }
  const nouveau = `${regle.prefixe} ${reste}`.trim().slice(0, 80);
  const compact = (t: string) =>
    t
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  const n = nom.replace(/\s+/g, ' ').trim();
  // Déjà le bon nom (aux majuscules près) : on n'y touche pas
  if (compact(n) === compact(`Inspection ${nouveau}`))
    return { sigle: nouveau, nom: n };
  if ([compact(`Inspection ${sigle}`), compact(sigle)].includes(compact(n)))
    return { sigle: nouveau, nom: `Inspection ${nouveau}` };
  const variante = new RegExp(
    `^(inspection\\s+)(${regle.variantes.join('|')})\\b`,
    'i',
  );
  return { sigle: nouveau, nom: n.replace(variante, `$1${regle.prefixe}`) };
}

/** Cycle d'une inspection ou d'une école (une inspection par cycle dans chaque département). */
export const CYCLES_STRUCTURE: Record<string, string> = {
  PRESCOLAIRE: 'Préscolaire',
  PRIMAIRE: 'Primaire',
  COLLEGE: 'Collège (CEG)',
  LYCEE: 'Lycée',
  ALPHABETISATION: 'Alphabétisation',
};

/** Localisation physique : district (rural), commune ou arrondissement (urbain). */
export const TYPES_LOCALITE: Record<string, string> = {
  DISTRICT: 'District',
  COMMUNE: 'Commune',
  ARRONDISSEMENT: 'Arrondissement',
};
