import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/* ============================ Utilisateurs ============================ */

export const ROLES = [
  'ADMIN',
  /**
   * Informaticiens du ministère (DG, 08/11/2026) : voient et font tout comme l'administrateur, sauf
   * la configuration (comptes, droits par rubrique, paramètres, référentiels, règles et grades,
   * organigramme, catalogue des prestations, origines des dossiers, menu), en lecture seule.
   */
  'INFORMATIQUE',
  'AGENT',
  'CHEF_SERVICE',
  'DIRECTEUR',
  'DG',
  'DDEPPSA',
  'CABINET',
  /** Chef du bureau d'études : contrôle du traitement, au même niveau que la DRSC. */
  'BUREAU_ETUDES',
  /**
   * Chef du secrétariat du DG : reçoit les dossiers accordés et les notes validées pour imprimer
   * (fiche individuelle, pièces jointes, note) avant l'envoi à la signature du ministre.
   */
  'SECRETARIAT',
  /**
   * Responsable d'une structure hors DGRHAS (établissement, inspection, service, direction
   * centrale ou générale) : vise et donne son avis sur les demandes de son circuit.
   */
  'STRUCTURE',
  /**
   * Visiteur (inspection, audit, partenaire…) : consulte seulement les rubriques que le DG lui
   * ouvre, sans rien enregistrer, imprimer ni télécharger (DG, 04/11/2026).
   */
  'VISITEUR',
  /**
   * Recenseur de la mission de terrain (DG, 22/11/2026) : se connecte avec son identifiant
   * (RG-001-CO…) et ne voit que le formulaire du recensement, pour les départements de sa mission.
   */
  'RECENSEUR',
] as const;
export type Role = (typeof ROLES)[number];

@Entity('utilisateur')
export class Utilisateur {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column() email: string;
  @Column() nom: string;
  /** Initiales affichées dans la traçabilité des lignes (ex. « HM »). */
  @Column({ type: 'varchar', length: 10, nullable: true }) initiales:
    string | null;
  @Column({ type: 'varchar' }) role: Role;
  /** Département pour un utilisateur DDEPPSA. */
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  /** Structure de l'organigramme où il travaille (vise et donne son avis à cette étape). */
  @Index() @Column({ type: 'int', nullable: true }) structureId: number | null;
  /** Délégation pendant une absence : ce collègue agit à sa place jusqu'à la date de fin. */
  @Column({ type: 'uuid', nullable: true }) delegueId: string | null;
  @Column({ type: 'date', nullable: true }) delegationFin: string | null;
  /** Dernier jour d'accès (facultatif) : le lendemain, la connexion est refusée. */
  @Column({ type: 'date', nullable: true }) finAcces: string | null;
  @Column({ select: false }) motDePasseHash: string;
  /**
   * Code personnel de 12 caractères demandé à la connexion (avec l'e-mail et le mot de passe).
   * Chiffré (l'administrateur et le DG peuvent le relire), jamais renvoyé avec le compte.
   */
  @Column({ type: 'varchar', nullable: true, select: false }) codeChiffre:
    string | null;
  @Column({ type: 'timestamptz', nullable: true }) codeCreeLe: Date | null;
  @Column({ default: true }) actif: boolean;
  /**
   * Version des sessions : chaque jeton porte la version du moment où il a été donné.
   * L'augmenter ferme toutes les sessions ouvertes (mot de passe ou code changé, « déconnecter »).
   */
  @Column({ type: 'int', default: 0, select: false }) versionSession: number;
  /** Échecs de connexion d'affilée (remis à zéro à la connexion réussie). */
  @Column({ type: 'int', default: 0, select: false }) echecsConnexion: number;
  /** Heure du dernier échec : les échecs comptent sur une fenêtre de 15 minutes. */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  dernierEchec: Date | null;
  /** Trop d'échecs : connexion refusée jusqu'à cette heure. */
  @Column({ type: 'timestamptz', nullable: true }) bloqueJusqua: Date | null;
  /**
   * Compte suspendu par l'outil de détection (08/11/2026) : toute requête est refusée jusqu'à ce
   * que le DG ou l'administrateur le rétablisse.
   */
  @Column({ type: 'timestamptz', nullable: true }) suspenduLe: Date | null;
  /** Ce qui a déclenché la suspension (règles franchies), pour la vérification humaine. */
  @Column({ type: 'text', nullable: true, select: false })
  suspensionMotif: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Journal de sécurité (08/11/2026) : chaque règle franchie par un compte, avec les points ajoutés et
 * le score atteint. Lu seulement par le DG et l'administrateur (Sécurité › Comptes signalés).
 */
@Entity('evenement_securite')
@Index('IDX_evenement_securite_utilisateur', ['utilisateurId', 'creeLe'])
export class EvenementSecurite {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'uuid' }) utilisateurId: string;
  /** Code de la règle (A4_ADRESSE_INCONNUE…), ou SURVEILLANCE, ALERTE, SUSPENSION, RETABLI. */
  @Column({ type: 'varchar' }) regle: string;
  @Column({ type: 'int', default: 0 }) points: number;
  @Column({ type: 'int', default: 0 }) score: number;
  @Column({ type: 'varchar', nullable: true }) chemin: string | null;
  @Column({ type: 'varchar', nullable: true }) ip: string | null;
  @Column({ type: 'varchar', nullable: true }) navigateur: string | null;
  @Column({ type: 'jsonb', nullable: true }) details: Record<
    string,
    unknown
  > | null;
  @CreateDateColumn({ type: 'timestamptz' }) creeLe: Date;
}

@Entity('journal')
// Historique d'un dossier (« les 30 dernières actions sur cette fiche ») : sans index, tout le journal est lu
@Index('IDX_journal_entite_date', ['entiteId', 'date'])
export class Journal {
  @PrimaryGeneratedColumn() id: number;
  @Index() @CreateDateColumn() date: Date;
  @Column({ type: 'uuid', nullable: true }) utilisateurId: string | null;
  @Column({ type: 'varchar', nullable: true }) utilisateurNom: string | null;
  @Column() action: string;
  @Column({ type: 'varchar', nullable: true }) entite: string | null;
  @Column({ type: 'varchar', nullable: true }) entiteId: string | null;
  @Column({ type: 'jsonb', nullable: true }) details: unknown;
}

@Entity('parametre')
export class Parametre {
  @PrimaryColumn() cle: string;
  @Column({ type: 'text' }) valeur: string;
  @Column({ type: 'varchar', nullable: true }) description: string | null;
}

/* ============================ Référentiels ============================ */

@Entity('departement')
export class Departement {
  @PrimaryGeneratedColumn() id: number;
  @Index({ unique: true }) @Column() code: string;
  @Column() nom: string;
  @Column() article: string;
  @Column({ type: 'int' }) ordre: number;
}

@Entity('regle_diplome')
export class RegleDiplome {
  @PrimaryColumn() code: string;
  @Column() libelle: string;
  @Column() cycle: string;
  @Column() typeNote: string;
  /** Grade donné par le diplôme (liste des grades). */
  @Column({ type: 'varchar', nullable: true }) gradeCode: string | null;
  /** Façons dont le diplôme est écrit dans les fichiers Excel (ex. « BAC A4 »). */
  @Column({ type: 'jsonb', default: () => "'[]'" }) ecritures: string[];
  /**
   * Autres grades possibles avec ce diplôme (DG, 31/10/2026) : le grade ci-dessus reste celui par
   * défaut ; un de ceux-ci se choisit à la demande, personne par personne.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) gradesAutres: string[];
  /* Copie des valeurs du grade, tenue à jour automatiquement (lecture rapide). */
  @Column({ type: 'varchar', nullable: true }) grade: string | null;
  @Column({ type: 'varchar', nullable: true }) gradeLibelle: string | null;
  @Column({ type: 'varchar', nullable: true }) categorie: string | null;
  @Column({ type: 'int', nullable: true }) echelle: number | null;
  @Column({ type: 'int', nullable: true }) echelon: number | null;
  @Column({ type: 'int', nullable: true }) indice: number | null;
}

/** Grade choisi pour une personne (copie de la classification du grade). */
export interface GradeChoisi {
  code: string;
  abreviation: string;
  libelle: string;
  categorie: string | null;
  echelle: number | null;
  echelon: number | null;
  indice: number | null;
  par: string;
  le: string;
}

/** Grade de la fonction publique et sa classification. */
@Entity('grade')
export class Grade {
  @PrimaryColumn() code: string;
  /** Abréviation imprimée sur les notes (ex. « Inst »). */
  @Column() abreviation: string;
  @Column() libelle: string;
  @Column({ type: 'varchar', nullable: true }) categorie: string | null;
  @Column({ type: 'int', nullable: true }) echelle: number | null;
  @Column({ type: 'int', nullable: true }) echelon: number | null;
  /** Indice au recrutement : salaire brut = indice × point indiciaire. */
  @Column({ type: 'int', nullable: true }) indice: number | null;
}

/* ============================ Recrutement ============================= */

/** Paquet = un envoi de textes par la FP, reconnu à sa date de réception (types et quotas mélangés). */
@Entity('paquet_reception')
export class PaquetReception {
  @PrimaryGeneratedColumn() id: number;
  /** Ordre d'arrivée (1er paquet, 2e paquet…). */
  @Index({ unique: true }) @Column({ type: 'int' }) numero: number;
  @Index() @Column({ type: 'date', nullable: true }) dateReception:
    string | null;
  /** Référence du soit-transmis de la FP, si connue. */
  @Column({ type: 'varchar', nullable: true }) reference: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Lot de réception : dans un paquet, les textes d'un même quota et d'un même type
 * (Arrêtés, Décrets PM, Décrets PR). Chaque couple quota + type a sa numérotation (rang).
 */
@Entity('lot_publication')
export class LotPublication {
  @PrimaryGeneratedColumn() id: number;
  /** N° technique unique (adresses des pages) ; l'agent voit le libellé. */
  @Index({ unique: true }) @Column({ type: 'int' }) numero: number;
  @Index() @Column({ type: 'int', nullable: true }) paquetId: number | null;
  /** ARRETE, DECRET_PM ou DECRET_PR (lot rangé par date) ; ARRETE ou DECRET (lot du fichier). */
  @Column({ type: 'varchar', nullable: true }) typeTexte: string | null;
  /**
   * Lot de publication écrit dans la base de la DGRHAS (« VIII », DG 30/10/2026) : les arrêtés et
   * les décrets ont chacun leur numérotation ; tous les quotas (MEPPSA, Autres) y sont réunis.
   */
  @Column({ type: 'int', nullable: true }) numeroFichier: number | null;
  /** Lot déjà traité (à la main ou dans le système) : plus proposé à l'affectation. */
  @Column({ type: 'boolean', default: false }) archive: boolean;
  @Column({ type: 'int', nullable: true }) quota: number | null;
  /** Lot du quota « Autres ». */
  @Column({ type: 'boolean', default: false }) autres: boolean;
  /** N° du lot dans son quota et son type : « Arrêtés quota 2024 — lot 3 ». */
  @Column({ type: 'int', nullable: true }) rang: number | null;
  @Column({ type: 'date', nullable: true }) dateReception: string | null;
  /** Date de signature appliquée par défaut aux arrêtés du lot (ex. 31/12/2025). */
  @Column({ type: 'date', nullable: true }) dateSignatureArretes: string | null;
  @Column({ type: 'date', nullable: true }) dateSignatureDecrets: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** Une personne recrutée (ligne de la base générale). */
@Entity('agent')
export class Agent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column() cle: string;
  /** MEPPSA (liste du ministère) ou QUOTA_AUTRES. */
  @Column() feuille: string;
  @Column({ type: 'int', nullable: true }) quota: number | null;
  @Column({ type: 'int', nullable: true }) numeroOrdre: number | null;
  @Column({ type: 'int', nullable: true }) numeroListe: number | null;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) dateNaissanceBrute:
    string | null;
  @Column({ type: 'varchar', nullable: true }) lieuNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) diplomeBrut: string | null;
  @Column({ type: 'varchar', nullable: true }) diplomeCode: string | null;
  @Column({ type: 'varchar', nullable: true }) departementBrut: string | null;
  @ManyToOne(() => Departement, { nullable: true, eager: true })
  @JoinColumn({ name: 'departementId' })
  departement: Departement | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) source: string | null;
  @Column({ type: 'varchar', nullable: true }) cycleBrut: string | null;
  @Column({ type: 'varchar', nullable: true }) lotCommission: string | null;
  /** Colonnes ajoutées à la base du lot 8 (DG, 30/10/2026). */
  @Column({ type: 'varchar', nullable: true }) qualification: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'varchar', nullable: true }) statut: string | null;
  @Column({ type: 'varchar', nullable: true }) transmission: string | null;
  @Column({ type: 'varchar', nullable: true }) parapheur: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuServiceBrut: string | null;
  @Column({ type: 'varchar', nullable: true }) origineBrute: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /* ---- Retour Fonction Publique ---- */
  @Column({ type: 'varchar', nullable: true }) typeTexte:
    'ARRETE' | 'DECRET' | null;
  @Column({ type: 'varchar', nullable: true }) numeroTexte: string | null;
  /** Date de signature propre à ce texte (sinon celle du lot). */
  @Column({ type: 'date', nullable: true }) dateSignatureTexte: string | null;
  @Column({ type: 'date', nullable: true }) dateReception: string | null;
  @ManyToOne(() => LotPublication, { nullable: true, eager: true })
  @JoinColumn({ name: 'lotPublicationId' })
  lotPublication: LotPublication | null;
  @Column({ type: 'int', nullable: true }) lotPublicationId: number | null;
  /** Statut contractuel imposé par l'arrêté (null = calcul automatique par l'âge). */
  @Column({ type: 'boolean', nullable: true }) contractuelForce: boolean | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) anomalies: string[];
  /** Anomalies vérifiées à la main : elles ne reviennent pas à la réimportation du fichier. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  anomaliesVerifiees: string[];
  /**
   * Grade choisi à la demande parmi les autres grades possibles de son diplôme (sinon le grade
   * par défaut du diplôme) : copie de la classification, tenue à jour avec le grade.
   */
  @Column({ type: 'jsonb', nullable: true }) gradeChoisi: GradeChoisi | null;
  /**
   * Ajoutée à la main dans la base des recrutés (DG, 31/10/2026) : liste des oubliés, contrôlée
   * avant d'entrer dans une note. A_CONTROLER, DEJA_AFFECTE (hors des notes), PAS_AFFECTE.
   */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  oubli: 'A_CONTROLER' | 'DEJA_AFFECTE' | 'PAS_AFFECTE' | null;
  @Column({ type: 'varchar', nullable: true }) oubliPar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) oubliLe: Date | null;
  /* ---- Saisie dans le système (au lieu du fichier Excel) ---- */
  /** IMPORT = ligne du fichier Excel ; SAISIE = fiche enregistrée dans le système. */
  @Column({ type: 'varchar', default: 'IMPORT' }) origineFiche:
    'IMPORT' | 'SAISIE';
  /** Fiche saisie : à contrôler (relecture du dossier), contrôlée, puis validée par le DG. */
  @Column({ type: 'varchar', nullable: true }) etatFiche:
    'A_CONTROLER' | 'CONTROLEE' | 'VALIDEE' | null;
  @Column({ type: 'varchar', nullable: true }) saisiePar: string | null;
  @Column({ type: 'varchar', nullable: true }) controleePar: string | null;
  @Column({ type: 'varchar', nullable: true }) valideePar: string | null;
  /** Date de dépôt du dossier : l'âge minimum (18 ans) s'apprécie à cette date. */
  @Column({ type: 'date', nullable: true }) dateDepot: string | null;
  /** Au-delà de l'âge maximum : dossier en contentieux, décidé par le DG. */
  @Column({ type: 'varchar', nullable: true }) contentieuxAge:
    'EN_ATTENTE' | 'APPROUVE' | 'REJETE' | null;
  @Column({ type: 'varchar', nullable: true }) contentieuxPar: string | null;
  /** Département attribué par une répartition automatique du quota « Autres ». */
  @Column({ type: 'uuid', nullable: true }) repartitionId: string | null;
  /** Fiche corrigée après son envoi à la Fonction Publique (à signaler à la FP). */
  @Column({ type: 'boolean', default: false }) rectifiee: boolean;
  /** Remarque du contrôleur quand il renvoie la fiche pour correction. */
  @Column({ type: 'text', nullable: true }) remarqueControle: string | null;
  /**
   * Nature du lot de la commission : VOLONTAIRE (un seul diplôme professionnel),
   * COMMUNAUTAIRE (diplômes du cycle mélangés) ou MIXTE (volontaires et communautaires
   * du même cycle). Vide pour les fiches anciennes : déduite du statut.
   */
  @Column({ type: 'varchar', nullable: true }) lotNature:
    'VOLONTAIRE' | 'COMMUNAUTAIRE' | 'MIXTE' | null;
  /**
   * Dossier validé mis à part (budget ou quota dépassé) : quota d'où il vient. Il passe
   * au quota suivant, où il part en priorité.
   */
  @Column({ type: 'int', nullable: true }) reporteDe: number | null;
  @Column({ type: 'text', nullable: true }) reportMotif: string | null;
  @Column({ type: 'varchar', nullable: true }) reportePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) reporteLe: Date | null;
  /**
   * Fiche de la base du personnel (volontaire ou communautaire) choisie à la saisie : la personne
   * présentée par la commission est déjà connue, elle n'est pas ressaisie (DG, 23/10/2026).
   */
  @Index() @Column({ type: 'int', nullable: true }) agentRecenseId:
    number | null;
  /** Vague du volontaire présenté (les anciennes vagues sont recrutées d'abord). */
  @Column({ type: 'int', nullable: true }) vagueNumero: number | null;
  /**
   * Promotion du volontaire (année de sortie de l'école) : départage une même vague
   * (DG, 14/12/2026). Reprise de la fiche du personnel quand la personne est connue.
   */
  @Column({ type: 'int', nullable: true }) promotion: number | null;
  /** Première prise de service (volontaire ou communautaire) : le système en tire l'ancienneté. */
  @Column({ type: 'date', nullable: true }) datePriseService: string | null;
  /** Membre de la commission qui a apporté le dossier (sur une de ses places). */
  @Index() @Column({ type: 'uuid', nullable: true }) membreCommissionId:
    string | null;
  /** N° de la transmission à la Fonction Publique (1ère, 2ème…), propre à chaque quota. */
  @Index() @Column({ type: 'int', nullable: true }) transmissionNumero:
    number | null;
  /**
   * Dossier mis de côté après son envoi (la FP le dit incomplet) : n° de la
   * transmission d'où il sort, pour pouvoir l'y rattacher une fois corrigé.
   */
  @Column({ type: 'int', nullable: true }) transmissionOrigine: number | null;
  @Column({ type: 'text', nullable: true }) misDeCoteMotif: string | null;
  @Column({ type: 'varchar', nullable: true }) misDeCotePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) misDeCoteLe: Date | null;
  @Column({ type: 'date', nullable: true }) transmisLe: string | null;
  /** Texte de la FP enregistré dans le système : protégé lors d'un import Excel. */
  @Column({ type: 'varchar', nullable: true }) textePointePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) textePointeLe: Date | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ============================ Affectations ============================ */

export const STATUTS_AFFECTATION = ['A_TRAITER', 'EXCLU', 'AFFECTE'] as const;

@Entity('affectation')
export class Affectation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @OneToOne(() => Agent, { eager: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'agentId' })
  agent: Agent;
  @Index({ unique: true }) @Column() agentId: string;
  @Index() @Column({ type: 'int' }) lotPublicationId: number;
  @Column() typeNote: string;
  @ManyToOne(() => Departement, { nullable: true, eager: true })
  @JoinColumn({ name: 'departementId' })
  departement: Departement | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) structure: string | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'varchar', nullable: true }) obs: string | null;
  /** Origine interne (recommandation) — non imprimée sur la note. */
  @Column({ type: 'text', nullable: true }) origine: string | null;
  @Column({ type: 'varchar', default: 'A_TRAITER' }) statut: string;
  @Column({ type: 'text', nullable: true }) motifExclusion: string | null;
  @Column({ type: 'uuid', nullable: true }) noteId: string | null;
  @Column({ type: 'varchar', nullable: true }) traitePar: string | null;
  /**
   * Personne affectée (note signée) reportée dans la base du personnel, à la demande (DG,
   * 30/10/2026) : les recrutés restent à part tant qu'on ne les a pas déportés.
   */
  @Column({ type: 'timestamptz', nullable: true }) deporteLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) deportePar: string | null;
  /**
   * Notes signées que la personne a quittées pour changer de département (DG, 11/12/2026) : le
   * papier signé ne change pas, la personne entre dans une nouvelle note ; la trace reste ici.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  notesQuittees: {
    noteId: string;
    numero: string | null;
    dateSignature: string | null;
    /** Libellé de la note quittée (Primaire, Personnel administratif…). */
    typeNote?: string;
    departement: string | null;
    etablissement: string | null;
    motif: string;
    le: string;
    par: string;
  }[];
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Recommandation : demande de changer ce que la règle donne naturellement (autre département,
 * autre établissement…), pour une affectation, une mutation ou un enrôlement (DG, 23/10/2026).
 * Circuit : le chef de service la propose, le directeur donne son avis, le DG décide.
 */
@Entity('recommandation')
export class Recommandation {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** AFFECTATION, MUTATION ou ENROLEMENT. */
  @Index()
  @Column({ type: 'varchar', default: 'AFFECTATION' })
  operation: string;
  @ManyToOne(() => Affectation, {
    eager: true,
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'affectationId' })
  affectation: Affectation | null;
  @Column({ type: 'uuid', nullable: true }) affectationId: string | null;
  /** Demande de mutation concernée. */
  @Index() @Column({ type: 'uuid', nullable: true }) demandeId: string | null;
  /** Dossier d'enrôlement concerné. */
  @Index() @Column({ type: 'uuid', nullable: true }) enroleId: string | null;
  /** Nom de la personne (affiché sans relire son dossier). */
  @Column({ type: 'varchar', nullable: true }) personne: string | null;
  /** AVIS_DIRECTEUR (proposée par un chef de service) puis DECISION_DG. */
  @Column({ type: 'varchar', default: 'DECISION_DG' }) etape: string;
  @Column({ type: 'jsonb', nullable: true }) avisDirecteur: {
    avis: 'FAVORABLE' | 'DEFAVORABLE';
    motif: string;
    par: string;
    le: string;
  } | null;
  /** Nouvelles valeurs proposées. */
  @Column({ type: 'varchar', nullable: true }) typeNote: string | null;
  /** Enrôlement : spécialité à écrire avec le changement de note (06/11/2026). */
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) structure: string | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  /** Qui recommande (ex. « S/C Conseiller X »). */
  @Column({ type: 'text' }) origine: string;
  @Column({ type: 'text', nullable: true }) motif: string | null;
  @Column({ type: 'varchar', default: 'EN_ATTENTE' }) statut:
    'EN_ATTENTE' | 'VALIDEE' | 'REJETEE';
  @Column({ type: 'jsonb', nullable: true }) avant: Record<
    string,
    unknown
  > | null;
  @Column({ type: 'varchar', nullable: true }) soumisPar: string | null;
  @Column({ type: 'varchar', nullable: true }) decidePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) dateDecision: Date | null;
  @Column({ type: 'text', nullable: true }) commentaireDecision: string | null;
  @CreateDateColumn() creeLe: Date;
}

/* ========================== Notes de service ========================== */

export const STATUTS_NOTE = [
  'BROUILLON',
  'SOUMISE',
  'VALIDEE',
  'SIGNEE',
] as const;
export type StatutNote = (typeof STATUTS_NOTE)[number];

@Entity('note_service')
export class NoteService {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() module: 'AFFECTATION' | 'MUTATION' | 'ENROLEMENT' | 'NOMINATION';
  /** Affectation : type de note ; mutation : groupe de cycles. */
  @Column() typeNote: string;
  @Column({ type: 'varchar', nullable: true }) motif: string | null;
  @Column({ type: 'int', nullable: true }) lotPublicationId: number | null;
  /**
   * Notes d'affectation : autres lots réunis dans cette note (DG, 26/10/2026 : une seule note
   * pour les lots 7 et 8 au lieu de deux). Mêmes type de note et colonnes ; le lot principal reste
   * lotPublicationId.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) lotsFusionnes: number[];
  /**
   * Quotas couverts par une note d'affectation (MEPPSA, AUTRES_AVEC, AUTRES_SANS) ; vide : tous.
   * « Je traite le quota MEPPSA et le quota Autres avec département » (DG, 30/10/2026).
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) groupes: string[];
  /**
   * Lignes d'ampliation décochées sur l'aperçu de la note (libellés) ; le nombre des archives est
   * recalculé sur celles qui restent (DG, 01/11/2026).
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  ampliationsExclues: string[];
  /** Lignes d'ampliation ajoutées à la main sur l'aperçu, avant les archives (DG, 01/11/2026). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  ampliationsAjoutees: { libelle: string; nombre: string }[];
  /**
   * Notes d'enrôlement : colonnes du tableau choisies pour cette note (naissance, lieu, promotion,
   * specialite, diplome) ; null : celles du type de note (DG, 05/11/2026).
   */
  @Column({ type: 'jsonb', nullable: true }) colonnesNote: string[] | null;
  /** ADDITIF : la note signée que celle-ci complète (des noms oubliés, même année). */
  @Column({ type: 'uuid', nullable: true }) additifDe: string | null;
  /** RECTIFICATIF : la note signée que celle-ci corrige (« au lieu de … lire … »). */
  @Column({ type: 'uuid', nullable: true }) rectificatifDe: string | null;
  /** Corrections du rectificatif, une par personne de la note corrigée. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  rectifications: Rectification[];
  /** Enrôlement : lot de rangement de la note (null : la note principale du type). */
  @Column({ type: 'int', nullable: true }) lotRangement: number | null;
  /** Enrôlement : introduction et texte de conclusion réécrits pour cette note (null : ceux du modèle). */
  @Column({ type: 'jsonb', nullable: true })
  textesLibres: {
    introduction?: string | null;
    mentions?: string[] | null;
  } | null;
  /**
   * En-tête réécrit pour cette note (06/11/2026) : lignes du ministère (« --- » : un trait) et
   * référence du numéro. null : l'en-tête habituel et la référence des paramètres.
   */
  @Column({ type: 'jsonb', nullable: true })
  enteteLibre: { lignes: string[]; reference?: string | null } | null;
  /**
   * Note de mutation signée reportée dans la base du personnel (bouton « Importer dans la base du
   * personnel », 06/11/2026) : seulement alors les fiches suivent.
   */
  @Column({ type: 'timestamptz', nullable: true })
  reportePersonnelLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) reportePersonnelPar:
    string | null;
  /** Lot de rangement : ce qui le distingue (« Anglais », « Brazzaville »), 06/11/2026. */
  @Column({ type: 'varchar', nullable: true }) libelleLot: string | null;
  /** Note d'enrôlement : campagne d'où viennent les volontaires. */
  @Column({ type: 'int', nullable: true }) campagneId: number | null;
  @Column() anneeScolaire: string;
  @Column({ type: 'int', default: 1 }) rang: number;
  @Column({ type: 'varchar', nullable: true }) numero: string | null;
  @Column({ type: 'date', nullable: true }) dateSignature: string | null;
  @Column({ type: 'varchar', default: 'BROUILLON' }) statut: StatutNote;
  @Column({ type: 'text' }) introduction: string;
  /** Contenu figé lors de la validation par le DG. */
  @Column({ type: 'jsonb', nullable: true }) contenu: unknown;
  @Column({ type: 'text', nullable: true }) commentaire: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @Column({ type: 'varchar', nullable: true }) soumisePar: string | null;
  @Column({ type: 'varchar', nullable: true }) valideePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) valideeLe: Date | null;
  /**
   * Avis de conformité donnés après la validation du DG, avant l'impression pour la signature :
   * le chef de bureau, le chef de service et le directeur lisent la note et disent si elle est conforme.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  conformite: AvisConformite[];
  /** À qui le DG a ordonné d'imprimer la version pour la signature : DIRECTEUR ou SECRETARIAT. */
  @Column({ type: 'varchar', nullable: true }) impressionPour: string | null;
  @Column({ type: 'varchar', nullable: true }) impressionOrdonneePar:
    string | null;
  @Column({ type: 'timestamptz', nullable: true })
  impressionOrdonneeLe: Date | null;
  /** Scan PDF de la note signée par le ministre (archives) : c'est lui qui clôture l'opération. */
  @Column({ type: 'varchar', nullable: true }) scanFichier: string | null;
  @Column({ type: 'varchar', nullable: true }) scanNom: string | null;
  @Column({ type: 'timestamptz', nullable: true }) scanLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) scanPar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Une correction d'un rectificatif d'enrôlement (DG, 05/11/2026) : la personne de la note corrigée
 * (« au lieu de ») et ce qu'il faut lire à la place : la même personne corrigée (nom mal écrit,
 * autre département…) ou une autre personne qui la remplace (elle ne veut pas partir…).
 */
export interface Rectification {
  id: string;
  type: 'CORRECTION' | 'REMPLACEMENT';
  /** La personne de la note corrigée. */
  enroleId: string;
  /** Ce qu'il faut lire ; enroleId : le dossier qui remplace (REMPLACEMENT), s'il est dans la base. */
  lire: {
    enroleId: string | null;
    nom: string;
    naissance: string | null;
    lieu: string | null;
    promotion: string | null;
    specialite: string | null;
    diplome: string | null;
    departementId: number | null;
    /** Mutation (06/11/2026) : matricule, grade/échelon, cycle, ancien poste, lieu sollicité. */
    matricule?: string | null;
    ge?: string | null;
    cycle?: string | null;
    ancienPoste?: string | null;
    lieuSollicite?: string | null;
  };
}

/** Avis de conformité d'un niveau (chef de bureau, chef de service, directeur) sur une note validée. */
export interface AvisConformite {
  niveau: 'BUREAU' | 'SERVICE' | 'DIRECTION';
  par: string;
  le: string;
  conforme: boolean;
  remarque: string | null;
}

/* ============================== Mutations ============================= */

/** Une étape du circuit d'une demande. */
export interface EtapeCircuit {
  /** EXTERNE (voie hiérarchique) ou INTERNE (DGRHAS). */
  phase: 'EXTERNE' | 'INTERNE';
  structureId: number | null;
  type: string;
  sigle: string;
  nom: string;
  /** Date d'arrivée du dossier à cette étape. */
  arriveeLe: string | null;
  visaPar: string | null;
  visaLe: string | null;
  avis: 'FAVORABLE' | 'REJET' | null;
  motivation: string | null;
  /** Avis porté sur le formulaire papier (cachet), recopié par la DGRHAS. */
  surPapier?: boolean;
  /** Étape franchie sans avis (structure absente, demande importée…). */
  sautee?: string | null;
}

@Entity('demande_mutation')
export class DemandeMutation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column() cle: string;
  @Column({ type: 'int' }) numeroEnregistrement: number;
  @Column({ type: 'date', nullable: true }) dateEnregistrement: string | null;
  @Column() nomComplet: string;
  @Column({ type: 'varchar', length: 1, default: 'M' }) genre: 'M' | 'F';
  @Column({ type: 'varchar', nullable: true }) grade: string | null;
  @Column({ type: 'int', nullable: true }) echelon: number | null;
  @Column({ type: 'varchar', nullable: true }) gradeBrut: string | null;
  @Column({ type: 'varchar', nullable: true }) matricule: string | null;
  @Column({ type: 'varchar', default: 'FONCTIONNAIRE' }) typeAgent:
    'FONCTIONNAIRE' | 'FINALISTE';
  @Column({ type: 'varchar', default: 'ENSEIGNANT' }) statutAgent:
    'ENSEIGNANT' | 'PERSONNEL_ADMINISTRATIF';
  @ManyToOne(() => Departement, { nullable: true, eager: true })
  @JoinColumn({ name: 'departementOrigineId' })
  departementOrigine: Departement | null;
  @Column({ type: 'int', nullable: true }) departementOrigineId: number | null;
  @Column({ type: 'varchar', nullable: true }) lieuService: string | null;
  @Column({ type: 'varchar', nullable: true }) cycle: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'date', nullable: true }) datePriseService: string | null;
  @Column({ type: 'int', nullable: true }) dureeMois: number | null;
  @ManyToOne(() => Departement, { nullable: true, eager: true })
  @JoinColumn({ name: 'departementSolliciteId' })
  departementSollicite: Departement | null;
  @Column({ type: 'int', nullable: true }) departementSolliciteId:
    number | null;
  @Column({ type: 'varchar', nullable: true }) lieuSollicite: string | null;
  @Column() motif: string;
  @Column({ type: 'text', nullable: true }) justificatif: string | null;
  @Column({ type: 'varchar', nullable: true }) justificatifFichier:
    string | null;
  @Column({ type: 'uuid', nullable: true }) permutationAvecId: string | null;
  @Column({ type: 'text', nullable: true }) origine: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @Column({ type: 'varchar', nullable: true }) avisDdeppsa:
    'FAVORABLE' | 'DEFAVORABLE' | null;
  @Column({ type: 'text', nullable: true }) avisDdeppsaCommentaire:
    string | null;
  @Column({ type: 'varchar', nullable: true }) avisDdeppsaPar: string | null;
  @Column({ type: 'varchar', nullable: true }) avisDgrhas:
    'FAVORABLE' | 'DEFAVORABLE' | null;
  @Column({ type: 'text', nullable: true }) avisDgrhasCommentaire:
    string | null;
  @Column({ type: 'varchar', nullable: true }) avisDgrhasPar: string | null;
  @Column({ type: 'varchar', nullable: true }) instructionMinistre:
    'ACCORDEE' | 'REFUSEE' | null;
  @Column({ type: 'text', nullable: true }) instructionCommentaire:
    string | null;
  @Column({ type: 'varchar', nullable: true }) instructionPar: string | null;
  /**
   * Rattachement à la base du personnel (DG, 31/10/2026) : MATRICULE, NOM (rattachée sûrement),
   * MANUEL (choisie), CREEE (fiche créée depuis la demande), A_VERIFIER (plusieurs fiches
   * possibles), INTROUVABLE, SANS_FICHE (laissée sans fiche). Jamais bloquant.
   */
  @Index() @Column({ type: 'varchar', nullable: true }) rattachement:
    string | null;
  @Column({ type: 'boolean', default: false }) retiree: boolean;
  @Column({ type: 'text', nullable: true }) motifRetrait: string | null;
  @Column({ type: 'uuid', nullable: true }) noteId: string | null;
  /** Lot de rangement de la note de mutation (06/11/2026) ; null : la note principale. */
  @Column({ type: 'int', nullable: true }) lotRangement: number | null;
  /* ----- Circuit d'approbation ----- */
  /** Type de prestation (catalogue) : mutation pour raisons de santé, permutation… */
  @Column({ type: 'varchar', nullable: true }) typePrestation: string | null;
  /** Objet de la demande (« Mutation à Brazzaville », « Congé administratif 2026 »). */
  @Column({ type: 'varchar', nullable: true }) objet: string | null;
  /** Période demandée (congé, autorisation d'absence…), reprise sur l'acte délivré. */
  @Column({ type: 'date', nullable: true }) dateDebut: string | null;
  @Column({ type: 'date', nullable: true }) dateFin: string | null;
  /** Fiche du personnel de l'agent (demande déposée par son chef, ou retrouvée). */
  @Index() @Column({ type: 'int', nullable: true }) agentId: number | null;
  /** PORTAIL (faite par l'agent en ligne), SAISIE (dossier papier saisi), IMPORT (fichier Excel). */
  @Column({ type: 'varchar', default: 'SAISIE' }) canal: string;
  /** Structure où travaille l'agent (point de départ du circuit). */
  @Column({ type: 'int', nullable: true }) structureOrigineId: number | null;
  /** Établissement écrit par l'agent s'il n'est pas dans la liste. */
  @Column({ type: 'varchar', nullable: true }) structureOrigineTexte:
    string | null;
  /** Téléphone laissé par l'agent pour être joint (portail). */
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  /** Code de suivi donné à l'agent (portail), avec le n° d'enregistrement. */
  @Column({ type: 'varchar', nullable: true, select: false }) codeSuivi:
    string | null;
  /** Étapes du circuit : visa, avis (FAVORABLE ou REJET), motivation, dates. */
  @Column({ type: 'jsonb', nullable: true }) circuit: EtapeCircuit[] | null;
  /** Étape en cours (index dans le circuit) ; null quand la décision est prise. */
  @Column({ type: 'int', nullable: true }) etapeCourante: number | null;
  /** Qui décide : DDEPPSA (mutation dans le département) ou DGRHAS. */
  @Column({ type: 'varchar', nullable: true }) decideur: string | null;
  /** ACCORDEE, REJETEE ou EN_INSTANCE. */
  @Column({ type: 'varchar', nullable: true }) decision: string | null;
  @Column({ type: 'text', nullable: true }) decisionMotivation: string | null;
  @Column({ type: 'varchar', nullable: true }) decisionPar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decisionLe: Date | null;
  /** Dossier accordé confié au secrétariat du DG pour imprimer la fiche et les pièces jointes. */
  @Column({ type: 'timestamptz', nullable: true })
  envoyeSecretariatLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) envoyeSecretariatPar:
    string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) anomalies: string[];
  /** Points à vérifier déclarés vérifiés sur le dossier papier : ils ne reviennent plus (06/11/2026). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  anomaliesVerifiees: string[];
  @Column({ type: 'varchar', nullable: true }) saisiePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ============================== Pilotage ============================== */

/** Enveloppe accordée par la Fonction Publique pour un quota (ou le quota « Autres »). */
@Entity('enveloppe')
export class Enveloppe {
  /** Année du quota (« 2026 ») ou « AUTRES ». */
  @PrimaryColumn() perimetre: string;
  /** Incidence annuelle autorisée (masse salariale), en FCFA. */
  @Column({ type: 'bigint', default: 0 }) montantAnnuel: string;
  @Column({ type: 'int', nullable: true }) placesCatI: number | null;
  @Column({ type: 'int', nullable: true }) placesCatII: number | null;
  @Column({ type: 'int', nullable: true }) placesCatIII: number | null;
  /** Places du quota par groupe : volontaires, communautaires, administratifs (cycle Administration). */
  @Column({ type: 'int', nullable: true }) placesVolontaires: number | null;
  @Column({ type: 'int', nullable: true }) placesCommunautaires: number | null;
  @Column({ type: 'int', nullable: true }) placesAdministratifs: number | null;
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Campagne de recrutement à la Fonction Publique (vocal du DG, 12/12/2026) : le quota d'une année
 * existe dès sa création, compteurs à zéro, avant le premier dossier. Clôturer une campagne la
 * range : ses dossiers et ses chiffres restent consultables.
 */
@Entity('campagne_recrutement')
export class CampagneRecrutement {
  /** Année du quota (« 2026 »), la même que la colonne quota des dossiers. */
  @PrimaryColumn({ type: 'int' }) annee: number;
  /** Année scolaire inscrite sur les listes (« 2026-2027 »). */
  @Column({ type: 'varchar', nullable: true }) anneeScolaire: string | null;
  @Column({ type: 'boolean', default: true }) ouverte: boolean;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) creeLe: Date;
  @Column({ type: 'timestamptz', nullable: true }) clotureLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) cloturePar: string | null;
}

/** Membre de la commission de recrutement et nombre de dossiers qu'il peut apporter (par quota). */
@Entity('membre_commission')
export class MembreCommission {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'int' }) quota: number;
  @Column() nom: string;
  @Column({ type: 'varchar', nullable: true }) fonction: string | null;
  @Column({ type: 'int', default: 0 }) places: number;
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Deux fiches déclarées « deux personnes différentes » (DG, 31/10/2026) : la paire n'est plus
 * proposée comme doublon probable. `a` < `b` (identifiants en texte) ; `base` : RECRUTES,
 * PERSONNEL, VOLONTAIRES, ENROLES.
 */
@Entity('doublon_distinct')
@Index(['base', 'a', 'b'], { unique: true })
export class DoublonDistinct {
  @PrimaryGeneratedColumn() id: number;
  @Column() base: string;
  @Column() a: string;
  @Column() b: string;
  @Column({ type: 'text', nullable: true }) motif: string | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Décision sur une école des « Effectifs par école » (Banque mondiale, 16/11/2026), comme pour les
 * doublons de personnes. Une école y est désignée par sa clé « DEPPSA|cycle|nom » (le nom sans le
 * libellé du cycle, sans accents) : la plupart des écoles ne sont connues que par le nom écrit
 * dans les fichiers. Rien n'est modifié dans les fichiers ni dans les fiches : la décision
 * s'applique au comptage, et peut être annulée.
 * - JUMELEE : la même école que autreCle (ses effectifs y sont ajoutés) ;
 * - DIFFERENTES : pas la même école que autreCle (la paire n'est plus proposée) ;
 * - ECARTEE : pas une école (mairie, centre de santé…) ou école fermée : plus comptée ;
 * - MISE_A_JOUR : nom, DEPPSA ou cycle corrigés.
 */
@Entity('decision_ecole')
export class DecisionEcole {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_decision_ecole' })
  id: number;
  @Index('IDX_decision_ecole_cle') @Column() cle: string;
  @Column() type: string;
  @Column({ default: '' }) autreCle: string;
  @Column({ type: 'varchar', nullable: true }) nom: string | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) cycle: string | null;
  @Column({ type: 'text', nullable: true }) motif: string | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Rapport de fin d'année d'une DDEPPSA (Banque mondiale, 17/11/2026) : ses états nominatifs du
 * personnel (fichier Excel : celui de la DDEPPSA, ou tiré des photos du rapport), rapprochés de
 * toute la base du personnel et du registre des volontaires et des communautaires.
 */
@Entity('rapport_personnel')
export class RapportPersonnel {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_rapport_personnel' })
  id: number;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  /** Année scolaire du rapport (« 2025-2026 »). */
  @Column({ default: '' }) anneeScolaire: string;
  @Column({ default: '' }) nomFichier: string;
  @Column({ type: 'int', default: 0 }) lignes: number;
  @Column({ type: 'varchar', nullable: true }) importePar: string | null;
  @CreateDateColumn() importeLe: Date;
  /** Dernier rapprochement avec la base. */
  @Column({ type: 'timestamp', nullable: true }) calculeLe: Date | null;
  /** BANQUE_MONDIALE (rapprochement des rapports) ou PLACEMENT (placer le personnel) : chaque page les siens. */
  @Column({ default: 'BANQUE_MONDIALE' }) usage: string;
}

/**
 * Une personne d'un rapport de DDEPPSA, telle qu'écrite, et son rapprochement avec la base :
 * - resultat : TROUVE, ECARTS (trouvée, des informations diffèrent), PROBABLE (nom proche),
 *   ABSENT ;
 * - decision (prise à l'écran, gardée quand on recalcule) : CONFIRME (c'est bien cette fiche),
 *   AUTRE_FICHE (une autre fiche choisie à la main), ABSENT (pas dans la base).
 */
@Entity('ligne_rapport_personnel')
export class LigneRapportPersonnel {
  @PrimaryGeneratedColumn({
    primaryKeyConstraintName: 'PK_ligne_rapport_personnel',
  })
  id: number;
  @Index('IDX_ligne_rapport_personnel_rapport')
  @Column({ type: 'int' })
  rapportId: number;
  @Column({ type: 'int', default: 0 }) ordre: number;
  /** ADMINISTRATIF ou ENSEIGNANT ; PRESCOLAIRE, PRIMAIRE… ; PUBLIC, CONVENTIONNE ou PRIVE. */
  @Column({ type: 'varchar', nullable: true }) rubrique: string | null;
  @Column({ type: 'varchar', nullable: true }) cycle: string | null;
  @Column({ type: 'varchar', nullable: true }) secteur: string | null;
  @Column({ type: 'varchar', nullable: true }) numero: string | null;
  @Column() nomComplet: string;
  @Column() nomNormalise: string;
  @Column({ type: 'int', nullable: true }) anneeNaissance: number | null;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  /** FONCTIONNAIRE, CONTRACTUEL, VOLONTAIRE (« finaliste »), COMMUNAUTAIRE, ou null. */
  @Column({ type: 'varchar', nullable: true }) statut: string | null;
  @Column({ type: 'varchar', nullable: true }) matricule: string | null;
  @Column({ type: 'varchar', nullable: true }) ecole: string | null;
  @Column({ type: 'varchar', nullable: true }) fonction: string | null;
  /** Date (ou année) d'arrivée au poste, telle qu'écrite. */
  @Column({ type: 'varchar', nullable: true }) priseService: string | null;
  /** Toutes les colonnes du fichier, telles qu'écrites. */
  @Column({ type: 'jsonb', default: {} }) donnees: Record<string, string>;
  @Column({ default: 'ABSENT' }) resultat: string;
  @Column({ type: 'varchar', nullable: true }) methode: string | null;
  @Column({ type: 'int', nullable: true }) agentId: number | null;
  @Column({ type: 'uuid', nullable: true }) volontaireId: string | null;
  @Column({ type: 'jsonb', default: [] }) ecarts: string[];
  /** Les autres fiches possibles (homonymes, noms proches). */
  @Column({ type: 'jsonb', default: [] }) candidats: {
    agentId?: number;
    volontaireId?: string;
    nom: string;
    detail: string;
  }[];
  @Column({ type: 'varchar', nullable: true }) decision: string | null;
  @Column({ type: 'varchar', nullable: true }) decidePar: string | null;
  @Column({ type: 'timestamp', nullable: true }) decideLe: Date | null;
  /** Ce que l'on a recopié du rapport dans la fiche du personnel (rubrique → avant, après). */
  @Column({ type: 'jsonb', nullable: true }) applique: Record<
    string,
    { avant: unknown; apres: unknown }
  > | null;
  @Column({ type: 'varchar', nullable: true }) appliquePar: string | null;
  @Column({ type: 'timestamp', nullable: true }) appliqueLe: Date | null;
  /** La proposition faite à la base du personnel (modification_recensement), s'il y en a une. */
  @Column({ type: 'int', nullable: true }) propositionId: number | null;
}

/** Répartition automatique du quota « Autres » sans département, validée par le DG. */
@Entity('repartition')
export class Repartition {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Nombre de personnes demandé par département (id -> nombre). */
  @Column({ type: 'jsonb' }) quotas: Record<string, number>;
  @Column({ type: 'int' }) personnes: number;
  @Column({ type: 'varchar', nullable: true }) validePar: string | null;
  @Column({ type: 'boolean', default: false }) annulee: boolean;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Bénéficiaire du quota (structure qui reçoit des places : ministre, syndicats, commission,
 * directions…). À ne pas confondre avec l'origine d'un dossier (qui l'a apporté).
 */
@Entity('beneficiaire')
export class Beneficiaire {
  @PrimaryGeneratedColumn() id: number;
  @Index({ unique: true }) @Column() nom: string;
  @Column({ type: 'int', default: 0 }) ordre: number;
  @Column({ type: 'boolean', default: true }) actif: boolean;
  /** La commission de recrutement : ses places se répartissent entre ses membres. */
  @Column({ type: 'boolean', default: false }) commission: boolean;
}

/** Places du quota réajusté par le DG : un bénéficiaire, un cycle, un nombre de places. */
@Entity('place_beneficiaire')
export class PlaceBeneficiaire {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() perimetre: string;
  @Column({ type: 'int' }) beneficiaireId: number;
  @Column() cycle: string;
  @Column({ type: 'int' }) places: number;
  /** Département des places (null : saisies avant le 12/12/2026, « non précisé »). */
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  /** Diplôme des places (13/12/2026), dont `cycle` est le cycle ; null : places données par cycle. */
  @Column({ type: 'varchar', nullable: true }) diplomeCode: string | null;
}

/* ===================== Circuits d'approbation des demandes ===================== */

/**
 * Structure de l'organigramme : établissement, inspection, DDEPPSA (départements scolaires),
 * service, direction centrale, direction générale (administration centrale), et les
 * bureaux, services et directions internes de la DGRHAS.
 */
@Entity('structure')
export class Structure {
  @PrimaryGeneratedColumn() id: number;
  /** MINISTERE, CABINET, DIRECTION_GENERALE, INSPECTION_GENERALE, ORGANISME_TUTELLE, DIRECTION_CENTRALE, SERVICE, BUREAU, DDEPPSA, INSPECTION, ETABLISSEMENT ; et la DGRHAS (DGRHAS, DIRECTION_DGRHAS, SERVICE_DGRHAS, BUREAU_DGRHAS). Niveau : TYPES_STRUCTURE. */
  @Index() @Column() type: string;
  @Column() nom: string;
  @Index() @Column() sigle: string;
  /** Code de la structure dans le référentiel (« PRI-HBI », « INS-DOLISIE-1 ») : il ne change pas. */
  @Index() @Column({ type: 'varchar', nullable: true }) code: string | null;
  /** Structure au-dessus (l'inspection d'une école, le DDEPPSA d'une inspection…). */
  @Index() @Column({ type: 'int', nullable: true }) parentId: number | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  /** Cycle d'une inspection ou d'une école : PRESCOLAIRE, PRIMAIRE, COLLEGE, LYCEE, ALPHABETISATION. */
  @Column({ type: 'varchar', nullable: true }) cycle: string | null;
  /**
   * Localisation physique (DG, 23/10/2026) : district en zone rurale, commune ou arrondissement en
   * ville ; on s'arrête là (ni village ni quartier).
   */
  @Column({ type: 'varchar', nullable: true }) typeLocalite: string | null;
  @Column({ type: 'varchar', nullable: true }) localite: string | null;
  /**
   * Où la trouver (DG, 14/12/2026) : le quartier (ou le village) et l'adresse (rue, numéro, repère),
   * notés sur place par le recensement ou dans l'organigramme.
   */
  @Column({ type: 'varchar', nullable: true }) quartier: string | null;
  @Column({ type: 'varchar', nullable: true }) adresse: string | null;
  /** Zone du répertoire officiel des établissements (URBAINE ou RURALE). */
  @Column({ type: 'varchar', nullable: true }) zone: string | null;
  /**
   * Noms d'avant (DGRHAS, 20/11/2026) : une école renommée d'après le répertoire officiel reste
   * reconnue sous ses anciens noms (lieux de service des fiches, fichiers des DDEPPSA…).
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) anciensNoms: string[];
  /** Responsable en poste (fiche du personnel) : le proviseur, le chef de service… Vide : poste vacant. */
  @Index('IDX_structure_responsable', { synchronize: false })
  @Column({ type: 'int', nullable: true })
  responsableId: number | null;
  /** Le responsable n'assure qu'un intérim. */
  @Column({ type: 'boolean', default: false }) responsableInterim: boolean;
  /**
   * Le dernier chef, quand son départ a rendu le poste vacant tout seul (29/12/2026) : on dit pourquoi
   * il est vacant, et il le retrouve si c'était une erreur. Vide dès que le bureau en décide.
   */
  @Column({ type: 'jsonb', nullable: true })
  ancienResponsable: AncienResponsable | null;
  /**
   * Emploi du temps propre à l'école (DG, 28/10/2026) : jours de cours, créneaux de la journée,
   * heures d'un enseignant par semaine. Vide : les réglages généraux (Administration › Paramètres).
   */
  @Column({ type: 'jsonb', nullable: true }) reglagesEdt: {
    jours?: number[];
    creneaux?: string;
    heuresEnseignant?: number;
    /**
     * Les horaires jour par jour (17/12/2026) : un samedi de 9 h à 12 h, un jeudi de 8 h à 15 h, avec
     * une, deux, trois pauses… Clé : le jour (1 = lundi). Absent : les mêmes horaires chaque jour.
     */
    horaires?: Record<
      string,
      { debut: string; fin: string; pauses: { debut: string; fin: string }[] }
    >;
  } | null;
  /** Position GPS prélevée sur place (mission de terrain, 21/11/2026). */
  @Column({ type: 'double precision', nullable: true }) latitude: number | null;
  @Column({ type: 'double precision', nullable: true }) longitude:
    number | null;
  /** Précision annoncée par l'appareil, en mètres. */
  @Column({ type: 'real', nullable: true }) precisionGps: number | null;
  @Column({ type: 'timestamptz', nullable: true }) localiseLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) localisePar: string | null;
  /** Photo de l'école ou de la structure (bandeau de sa page) : nom du fichier dans le stockage. */
  @Column({ type: 'varchar', nullable: true }) photo: string | null;
  @Column({ type: 'varchar', nullable: true }) photoMime: string | null;
  @Column({ type: 'timestamptz', nullable: true }) photoLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) photoPar: string | null;
  @Column({ type: 'boolean', default: true }) actif: boolean;
  /** Rang parmi les structures du même niveau (flèches « monter / descendre »). */
  @Column({ type: 'int', default: 0 }) ordre: number;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Valeur d'un référentiel (Administration › Référentiels) : localités, cycles, niveaux, matières,
 * programmes (heures et coefficient par niveau et matière), postes, types de bâtiments et de salles…
 * Les listes servent aux champs « à choisir » de l'application (une autre valeur reste possible).
 */
@Entity('referentiel')
@Index(['type', 'code'], { unique: true })
export class Referentiel {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() type: string;
  @Column() code: string;
  @Column() libelle: string;
  @Index() @Column() libelleNormalise: string;
  /** Rattachement : cycle d'un niveau ou d'une matière, département d'une localité… */
  @Index() @Column({ type: 'varchar', nullable: true }) parent: string | null;
  @Index() @Column({ type: 'int', nullable: true }) departementId:
    number | null;
  /** Valeurs propres au type (heures et coefficient d'un programme, âge de retraite d'une catégorie…). */
  @Column({ type: 'jsonb', default: () => "'{}'" }) donnees: Record<
    string,
    unknown
  >;
  @Column({ type: 'boolean', default: true }) actif: boolean;
  @Column({ type: 'int', default: 0 }) ordre: number;
  /** SAISIE (ajouté dans l'application) ou ANCIEN_SYSTEME (repris de l'ancien SGRH). */
  @Column({ type: 'varchar', default: 'SAISIE' }) source: string;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/** Type de prestation (catalogue des circuits d'approbation) : mutation, congé, attestation… */
@Entity('type_prestation')
export class TypePrestation {
  @PrimaryColumn() code: string;
  /** N° dans le document « Circuits d'approbation des demandes de prestation ». */
  @Column({ type: 'int' }) numero: number;
  @Column() libelle: string;
  /** Acte délivré : note de service, attestation, certificat… */
  @Column({ type: 'varchar', nullable: true }) acte: string | null;
  /** Pièces jointes exigées (cases à cocher dans le formulaire). */
  @Column({ type: 'jsonb', default: () => "'[]'" }) pieces: string[];
  /** Le circuit passe-t-il par la voie hiérarchique hors DGRHAS (inspection, DDEPPSA…) ? */
  @Column({ type: 'boolean', default: true }) circuitExterne: boolean;
  /** Étapes internes à la DGRHAS, dans l'ordre (sigles : « BMP », « SR », « DRSC », « DGRHAS »). */
  @Column({ type: 'jsonb', default: () => "'[]'" }) etapesInternes: string[];
  /** LIEU_SERVICE, DDEPPSA, DGRHAS, PREMIER_MINISTRE (la décision du Ministre est sa signature). */
  @Column({ default: 'DGRHAS' }) decision: string;
  /** Texte du niveau de décision, tel que dans le document (ex. « DGRHAS-Ministre »). */
  @Column({ type: 'varchar', nullable: true }) decisionTexte: string | null;
  /** Motif de mutation correspondant (types de mutation seulement). */
  @Column({ type: 'varchar', nullable: true }) motifMutation: string | null;
  /** Ouvert aux demandes (au départ : les mutations seulement). */
  @Column({ type: 'boolean', default: false }) actif: boolean;
  @Column({ type: 'int', default: 0 }) ordre: number;
}

/** Pièce jointe d'une demande de mutation (demande manuscrite scannée, pièces justificatives). */
@Entity('piece_demande')
export class PieceDemande {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'uuid' }) demandeId: string;
  /** Pièce exigée à laquelle répond le fichier (« Dossier médical »…), ou « Autre pièce ». */
  @Column() libelle: string;
  @Column() nomOrigine: string;
  @Column() fichier: string;
  @Column() mime: string;
  @Column({ type: 'int' }) taille: number;
  @Column({ type: 'varchar', nullable: true }) ajoutePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** Alerte d'une demande : envoyée aux structures du circuit (et lue par chacun). */
@Entity('alerte')
export class Alerte {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'uuid' }) demandeId: string;
  /** NOUVELLE, A_TRAITER, INSTRUCTION, DECISION */
  @Column() type: string;
  @Column({ type: 'text' }) texte: string;
  /** Structures destinataires (leurs comptes voient l'alerte). */
  @Column({ type: 'jsonb', default: () => "'[]'" }) structures: number[];
  @Index() @CreateDateColumn() creeLe: Date;
}

@Entity('alerte_lue')
export class AlerteLue {
  @PrimaryColumn({ type: 'int' }) alerteId: number;
  @PrimaryColumn({ type: 'uuid' }) utilisateurId: string;
  @CreateDateColumn() lueLe: Date;
}

/** Instruction d'un supérieur à l'étape en cours : « à traiter en urgence, pour demain »… */
@Entity('instruction_demande')
export class InstructionDemande {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'uuid' }) demandeId: string;
  /** Étape (index dans le circuit) à qui elle s'adresse. */
  @Column({ type: 'int' }) etape: number;
  @Column({ type: 'text' }) texte: string;
  @Column({ type: 'date', nullable: true }) echeance: string | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @Column({ type: 'varchar', nullable: true }) parStructure: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** Origine possible d'un dossier (liste tenue par le DG) : « Cabinet du Ministre », « Primature »… */
@Entity('origine_dossier')
export class OrigineDossier {
  @PrimaryGeneratedColumn() id: number;
  @Index({ unique: true }) @Column() libelle: string;
  @Column({ type: 'int', default: 0 }) ordre: number;
  @Column({ type: 'boolean', default: true }) actif: boolean;
  /** Bénéficiaire du quota dont l'origine consomme les places (ex. « CSECC » → Syndicats). */
  @Column({ type: 'int', nullable: true }) beneficiaireId: number | null;
}

/**
 * Personne recrutée une année précédente (compilations 2019-2023, listes de volontaires…),
 * importée seulement pour repérer les doublons d'une année à l'autre.
 */
@Entity('ancien_recrute')
export class AncienRecrute {
  @PrimaryGeneratedColumn() id: number;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'int', nullable: true }) annee: number | null;
  /** Nom du fichier (et de la feuille) d'où vient la ligne. */
  @Index() @Column() source: string;
  @Column({ type: 'varchar', nullable: true }) diplome: string | null;
  @Column({ type: 'varchar', nullable: true }) importePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** Pièce jointe d'un dossier : scan du texte de la FP (légalisé ou non). */
@Entity('piece_jointe')
export class PieceJointe {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'uuid' }) agentId: string;
  /** TEXTE : arrêté ou décret scanné ; AUTRE : autre pièce du dossier. */
  @Column({ type: 'varchar', default: 'TEXTE' }) nature: string;
  @Column({ type: 'boolean', default: false }) legalise: boolean;
  /** Nom d'origine du fichier ; le fichier est rangé sous un nom neutre (uuid). */
  @Column() nomOrigine: string;
  @Column() fichier: string;
  @Column({ type: 'varchar' }) mime: string;
  @Column({ type: 'int' }) taille: number;
  @Column({ type: 'varchar', nullable: true }) ajoutePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Note d'affectation où une personne figure, connue hors du système : notes signées sur
 * papier, reprises du fichier « Contrôle des affectations » (colonnes « Ref affectation »).
 * Sert à ne pas l'affecter une deuxième fois et à repérer les doubles affectations.
 */
@Entity('reference_note')
@Index(['agentId', 'brut'], { unique: true })
export class ReferenceNote {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'uuid' }) agentId: string;
  /** Tel qu'écrit dans le fichier : « 270 du 08/04/2026 BZ ». */
  @Column() brut: string;
  /** N° de la note (« 270 »), si lisible. */
  @Index() @Column({ type: 'varchar', nullable: true }) numero: string | null;
  @Column({ type: 'date', nullable: true }) date: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuAffectation: string | null;
  @Column({ type: 'varchar', nullable: true }) service: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuService: string | null;
  /** Fichier d'où vient la référence (réimporter le même fichier remplace ses références). */
  @Index() @Column() source: string;
  @Column({ type: 'varchar', nullable: true }) importePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/* ========================= Enrôlement des volontaires ========================= */

/**
 * Campagne d'enrôlement (ex. « Enrôlement 2026 ») : les finalistes des écoles professionnelles
 * deviennent enseignants volontaires (bourse, contrat de 5 ans). Le quota est fixé par la DGRHAS.
 * Rien ne part à la Fonction Publique : tout se décide ici, jusqu'à la note de service.
 */
@Entity('campagne_enrolement')
export class CampagneEnrolement {
  @PrimaryGeneratedColumn() id: number;
  @Index({ unique: true }) @Column({ type: 'int' }) annee: number;
  /** Année scolaire proposée pour les notes (ex. « 2026-2027 »). */
  @Column() anneeScolaire: string;
  /** Nombre de volontaires à retenir (0 : pas encore fixé) ; somme des places par cycle quand elles sont fixées. */
  @Column({ type: 'int', default: 0 }) quota: number;
  /** Enveloppe de bourses de la campagne, en FCFA (0 : pas fixée) : on ne peut pas la dépasser. */
  @Column({ type: 'bigint', default: 0 }) enveloppe: string;
  /** Places prévues par cycle (Préscolaire, Primaire, Collège, Lycée, Administration). */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  placesParCycle: Record<string, number>;
  /** Bourse versée à chaque volontaire, selon son cycle, en FCFA. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  montantsParCycle: Record<string, number>;
  @Column({ type: 'boolean', default: true }) ouverte: boolean;
  @Column({ type: 'varchar', nullable: true }) observation: string | null;
  /**
   * Base définitive (réunion DG du 06/11/2026) : arrêtée quand les doublons et les « déjà connus »
   * sont tranchés ; les statistiques et la répartition partent de là. Un dossier ajouté après la
   * rend de nouveau provisoire (on le signale).
   */
  @Column({ type: 'timestamptz', nullable: true }) baseArreteeLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) baseArreteePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Répartition des retenus par département (commission, réunion DG du 06/11/2026) : des places par
 * département, croisées avec un critère au choix (cycle, diplôme, spécialité, ou rien), puis un
 * BROUILLON où l'on place chaque candidat. Rien n'est appliqué avant la validation du DG, qui donne
 * à chaque candidat placé son département retenu.
 */
@Entity('repartition_enrolement')
export class RepartitionEnrolement {
  @PrimaryGeneratedColumn() id: number;
  @Index('IDX_repartition_enrolement_campagne', { unique: true })
  @Column({ type: 'int' })
  campagneId: number;
  /**
   * Critère croisé avec le département : CYCLE (et la matière au collège et au lycée, 07/12/2026),
   * DIPLOME ou AUCUN. SPECIALITE n'est plus proposé (il mêlait collège et lycée) : lu comme CYCLE.
   */
  @Column({ default: 'CYCLE' }) critere: string;
  /**
   * Places : « CYCLE|3|Primaire » → 10, « CYCLE|2|Collège · Français » → 9 (une grille par critère,
   * gardée quand on change).
   */
  @Column({ type: 'jsonb', default: () => "'{}'" }) quotas: Record<
    string,
    number
  >;
  /** Brouillon : dossier → département où la commission le place. */
  @Column({ type: 'jsonb', default: () => "'{}'" }) placements: Record<
    string,
    number
  >;
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  @UpdateDateColumn() modifieLe: Date;
  @Column({ type: 'varchar', nullable: true }) valideePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) valideeLe: Date | null;
  /**
   * Origines privilégiées (07/12/2026) : les groupes d'origines (clé de regroupement) dont les
   * candidats passent en tête dans les cases et sont proposés en premier.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  originesPrivilegiees: string[];
}

/** Membre de la commission d'une campagne d'enrôlement, avec ses places. */
@Entity('membre_enrolement')
export class MembreEnrolement {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'int' }) campagneId: number;
  @Column() nom: string;
  @Column({ type: 'varchar', nullable: true }) fonction: string | null;
  @Column({ type: 'int', default: 0 }) places: number;
  @CreateDateColumn() creeLe: Date;
}

/** Candidat à l'enrôlement (finaliste) : saisi, contrôlé, puis retenu ou non par la DGRHAS. */
@Entity('enrole')
export class Enrole {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'int' }) campagneId: number;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuNaissance: string | null;
  /** BET, CFEEN, DEMA, DCAF, LICENCE, MASTER, AUTRE */
  @Column() diplome: string;
  @Column({ type: 'varchar', nullable: true }) diplomePrecision: string | null;
  /** Année de sortie de l'école. */
  @Column({ type: 'varchar', nullable: true }) promotion: string | null;
  @Column({ type: 'varchar', nullable: true }) cycle: string | null;
  /** Écriture unique de la spécialité (« Histoire-Géographie », jamais « HG », 07/12/2026). */
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  /** La spécialité telle qu'elle était écrite avant l'écriture unique (migration du 07/12/2026). */
  @Column({ type: 'varchar', nullable: true }) specialiteSaisie: string | null;
  /** Le lieu de naissance tel qu'il était écrit avant l'écriture unique (08/12/2026). */
  @Column({ type: 'varchar', nullable: true }) lieuNaissanceSaisie:
    string | null;
  /** Trois départements souhaités, dans l'ordre. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  departementsSouhaites: number[];
  @Column({ type: 'int', nullable: true }) departementRetenuId: number | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  @Column({ type: 'varchar', nullable: true }) origineBrute: string | null;
  @Column({ type: 'uuid', nullable: true }) membreId: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /** A_CONTROLER → CONTROLE (à décider par la DGRHAS) → RETENU / NON_RETENU */
  @Index() @Column({ default: 'A_CONTROLER' }) etat: string;
  @Column({ type: 'text', nullable: true }) remarqueControle: string | null;
  @Column({ type: 'text', nullable: true }) motifDecision: string | null;
  /**
   * Ressemble à un recruté, un volontaire déjà payé ou un enrôlé d'avant, mais la DGRHAS a vérifié :
   * ce n'est pas la même personne (06/11/2026). Il ne revient plus dans « déjà connus ».
   */
  @Column({ default: false }) dejaConnuVerifie: boolean;
  /** Écarté parce que déjà connu ailleurs (recruté, volontaire…) : la liste des écartés (12/11/2026). */
  @Column({ default: false }) ecarteDejaConnu: boolean;
  /** Ce qui a été décidé sur un « déjà connu » : « Pas la même personne », « Gardé malgré tout : … ». */
  @Column({ type: 'text', nullable: true }) dejaConnuDecision: string | null;
  /**
   * Note choisie à la main (06/11/2026) : BET (préscolaire), CFEEN (primaire), LICENCE (collège),
   * MASTER (lycée)… ; null : la règle automatique (licence de langue ou de philosophie au lycée…).
   */
  @Column({ type: 'varchar', nullable: true }) noteForcee: string | null;
  /** Lot de rangement : la note d'enrôlement découpée en plusieurs notes (null : la note principale). */
  @Column({ type: 'int', nullable: true }) lotRangement: number | null;
  @Column({ type: 'varchar', nullable: true }) saisiePar: string | null;
  @Column({ type: 'varchar', nullable: true }) controlePar: string | null;
  @Column({ type: 'varchar', nullable: true }) decidePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decideLe: Date | null;
  /** Note de service validée où figure le volontaire. */
  @Index() @Column({ type: 'uuid', nullable: true }) noteId: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ===================== Volontaires en poste et bourse ===================== */

/**
 * Volontaire en poste (ou sorti) : le registre qui sert à payer la bourse chaque mois.
 * Il vient d'une note d'enrôlement signée, ou de la reprise des listes de bourse existantes.
 */
@Entity('volontaire')
export class Volontaire {
  @PrimaryGeneratedColumn('uuid') id: string;
  /**
   * VOLONTAIRE (finaliste enrôlé, payé en bourse) ou COMMUNAUTAIRE (recruté autrefois par une école,
   * payé sur la liste des communautaires) : même registre, mêmes contrôles, états de paiement séparés.
   */
  @Index()
  @Column({ type: 'varchar', default: 'VOLONTAIRE' })
  population: string;
  /** Numéro de la vague (1re = 2019-2020…), tiré de la vague écrite ou de l'année d'enrôlement. */
  @Column({ type: 'int', nullable: true }) vagueNumero: number | null;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  @Column({ type: 'varchar', nullable: true }) diplome: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  /** Catégorie de bourse (configuration de l'enrôlement) : fixe le montant mensuel. */
  @Index() @Column({ type: 'varchar', nullable: true }) categorie:
    string | null;
  /** Texte d'origine du cycle (« 3-Beaux-Arts/DEMA ») quand il vient d'un fichier. */
  @Column({ type: 'varchar', nullable: true }) cycleBrut: string | null;
  @Index() @Column({ type: 'int', nullable: true }) departementId:
    number | null;
  @Column({ type: 'varchar', nullable: true }) departementBrut: string | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  /** Sexe (M/F) et circonscription, lus dans les bases biométrique et des communautaires (07/11/2026). */
  @Column({ type: 'varchar', length: 1, nullable: true }) genre: string | null;
  @Column({ type: 'varchar', nullable: true }) circonscription: string | null;
  /** Vague ou campagne d'arrivée (« 2018-2019 », « 7e vague », « Enrôlement 2026 »). */
  @Column({ type: 'varchar', nullable: true }) vague: string | null;
  /** Note de service d'affectation (« n° 1006 du 29/09/2026 »). */
  @Column({ type: 'varchar', nullable: true }) noteReference: string | null;
  @Column({ type: 'date', nullable: true }) dateNote: string | null;
  @Column({ type: 'date', nullable: true }) datePriseService: string | null;
  /** Premier mois payé imposé (« 2026-09 ») : volontaires repris d'une bourse déjà versée. */
  @Column({ type: 'varchar', length: 7, nullable: true }) premierMois:
    string | null;
  /** EN_POSTE ou SORTI. */
  @Index() @Column({ default: 'EN_POSTE' }) statut: string;
  @Column({ type: 'varchar', nullable: true }) motifSortie: string | null;
  @Column({ type: 'date', nullable: true }) dateSortie: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /** D'où vient la fiche (« Bourse Septembre 2026.xlsx · Liste générale (3) · ligne 309 »). */
  @Column({ type: 'varchar', nullable: true }) source: string | null;
  @Index() @Column({ type: 'uuid', nullable: true }) enroleId: string | null;
  /** Contrôles vérifiés à la main (« pas la même personne ») : ils ne bloquent plus la bourse. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  verifications: Record<string, { par: string; le: string; note: string }>;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/** Ce qui arrive à un volontaire : entrée, sortie, réintégration, modification. */
@Entity('mouvement_volontaire')
export class MouvementVolontaire {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'uuid' }) volontaireId: string;
  @Column() type: string;
  /** Date d'effet (sortie, réintégration…). */
  @Column({ type: 'date', nullable: true }) dateEffet: string | null;
  @Column({ type: 'varchar', nullable: true }) motif: string | null;
  @Column({ type: 'jsonb', nullable: true }) details: object | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** État de la bourse d'un mois : préparé, contrôlé, puis validé (figé). */
@Entity('etat_bourse')
@Index(['mois', 'population'], { unique: true })
export class EtatBourse {
  @PrimaryGeneratedColumn() id: number;
  /** « 2026-10 » */
  @Column({ type: 'varchar', length: 7 }) mois: string;
  /** Liste payée : VOLONTAIRE (bourse) ou COMMUNAUTAIRE (un état par mois pour chacune). */
  @Column({ type: 'varchar', default: 'VOLONTAIRE' }) population: string;
  /** BROUILLON ou VALIDE */
  @Column({ default: 'BROUILLON' }) statut: string;
  @Column({ type: 'int', default: 0 }) effectif: number;
  @Column({ type: 'bigint', default: 0 }) total: string;
  /** Contrôles du dernier calcul : bloquants et signalés. */
  @Column({ type: 'jsonb', default: () => "'[]'" }) anomalies: object[];
  @Column({ type: 'varchar', nullable: true }) preparePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) calculeLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) validePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) valideLe: Date | null;
  @CreateDateColumn() creeLe: Date;
}

/** Ligne d'un état de bourse : figée à la validation (nom, catégorie, montant du moment). */
@Entity('ligne_bourse')
export class LigneBourse {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) etatId: number;
  @Index() @Column({ type: 'uuid' }) volontaireId: string;
  @Column() nomComplet: string;
  @Column({ type: 'varchar', nullable: true }) categorie: string | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  @Column({ type: 'varchar', nullable: true }) vague: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  /** Bourse mensuelle appliquée. */
  @Column({ type: 'int' }) montant: number;
  /** Nombre de mois payés (plus d'un : rappel de mois dus). */
  @Column({ type: 'int', default: 1 }) mois: number;
  /** Mois couverts (du premier au dernier, « AAAA-MM ») : base des trop-perçus. */
  @Column({ type: 'varchar', length: 7, nullable: true }) du: string | null;
  @Column({ type: 'varchar', length: 7, nullable: true }) au: string | null;
  /** Compléments (+) et retenues (−) appliqués sur cette ligne. */
  @Column({ type: 'int', default: 0 }) regularisation: number;
  @Column({ type: 'jsonb', nullable: true }) regularisations:
    { id: number; montant: number }[] | null;
  /** Montant à payer : bourse × mois + régularisation. */
  @Column({ type: 'int' }) total: number;
  @Column({ type: 'varchar', nullable: true }) observation: string | null;
}

/**
 * Régularisation d'un volontaire : complément (somme due) ou retenue (trop-perçu),
 * imputée sur les prochaines bourses. Une retenue sur un sortant reste « à recouvrer ».
 */
@Entity('regularisation')
export class Regularisation {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'uuid' }) volontaireId: string;
  /** COMPLEMENT ou RETENUE */
  @Column() type: string;
  @Column({ type: 'int' }) montant: number;
  /** Ce qui reste à verser (complément) ou à retenir (retenue). */
  @Column({ type: 'int' }) reste: number;
  @Column({ type: 'text' }) motif: string;
  /** MANUEL, TROP_PERCU_BOURSE, DOUBLE_MISE_EN_ROUTE… */
  @Index() @Column({ default: 'MANUEL' }) origine: string;
  /** EN_ATTENTE, SOLDEE ou ANNULEE */
  @Index() @Column({ default: 'EN_ATTENTE' }) statut: string;
  /** Imputations sur les états de bourse validés. */
  @Column({ type: 'jsonb', default: () => "'[]'" }) applications: {
    etatId: number;
    mois: string;
    montant: number;
  }[];
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @Column({ type: 'varchar', nullable: true }) annulePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/** État de mise en route (équipement et transport versés une fois), par note de service. */
@Entity('mise_en_route')
export class MiseEnRoute {
  @PrimaryGeneratedColumn() id: number;
  @Column() libelle: string;
  @Index() @Column({ type: 'varchar', nullable: true }) noteReference:
    string | null;
  /** BROUILLON ou VALIDE */
  @Column({ default: 'BROUILLON' }) statut: string;
  /** CALCUL (préparé ici) ou REPRISE (fiche déjà payée, importée) */
  @Column({ default: 'CALCUL' }) source: string;
  @Column({ type: 'int', default: 0 }) effectif: number;
  @Column({ type: 'bigint', default: 0 }) total: string;
  @Column({ type: 'jsonb', default: () => "'[]'" }) anomalies: object[];
  @Column({ type: 'varchar', nullable: true }) preparePar: string | null;
  @Column({ type: 'varchar', nullable: true }) validePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) valideLe: Date | null;
  @CreateDateColumn() creeLe: Date;
}

@Entity('ligne_mise_en_route')
export class LigneMiseEnRoute {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) miseEnRouteId: number;
  /** Vide : personne d'une fiche reprise qui n'est pas (encore) dans le registre. */
  @Index() @Column({ type: 'uuid', nullable: true }) volontaireId:
    string | null;
  @Column() nomComplet: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) lieuNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) categorie: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  @Column({ type: 'varchar', nullable: true }) etablissement: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  @Column({ type: 'int', default: 0 }) equipement: number;
  @Column({ type: 'int', default: 0 }) billet: number;
  @Column({ type: 'int', default: 0 }) bagages: number;
  @Column({ type: 'int', default: 0 }) total: number;
  @Column({ type: 'varchar', nullable: true }) observation: string | null;
}

/**
 * Ligne du bottin de la solde : un agent payé un mois donné (fourni chaque mois par la solde).
 * Le premier salaire d'un volontaire s'y voit : c'est là, et pas au texte de la FP, que sa bourse s'arrête.
 */
@Entity('ligne_bottin')
export class LigneBottin {
  @PrimaryGeneratedColumn() id: number;
  /** Mois payé (« 2026-10 »). */
  @Index() @Column({ type: 'varchar', length: 7 }) mois: string;
  @Index() @Column({ type: 'varchar', nullable: true }) matricule:
    string | null;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar', nullable: true }) departement: string | null;
  @Column({ type: 'varchar', nullable: true }) grade: string | null;
  @Column({ type: 'int', nullable: true }) indice: number | null;
  @Column({ type: 'int', nullable: true }) brut: number | null;
  @Column({ type: 'varchar', nullable: true }) banque: string | null;
  /** Fichier et ligne d'origine. */
  @Column({ type: 'varchar', nullable: true }) source: string | null;
  @Column({ type: 'varchar', nullable: true }) importePar: string | null;
  /**
   * Volet qui a importé la ligne (03/12/2026) : VOLONTAIRE ou COMMUNAUTAIRE. Vide : bottin importé
   * avant les deux volets, gardé pour les deux.
   */
  @Column({ type: 'varchar', nullable: true }) population: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Fichier de la Solde importé au pointage du bottin (03/12/2026) : gardé tel quel, pour revenir
 * le voir plus tard avec ce qui en a été fait.
 */
@Entity('import_bottin')
export class ImportBottin {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'varchar', length: 7 }) mois: string;
  @Column({ type: 'varchar' }) population: string;
  @Column() nomFichier: string;
  /** Nom du fichier dans le stockage « justificatifs » (vide si l'envoi au stockage a échoué). */
  @Column({ type: 'varchar', nullable: true }) fichier: string | null;
  @Column({ type: 'int', default: 0 }) lignes: number;
  @Column({ type: 'int', default: 0 }) nouvelles: number;
  @Column({ type: 'int', default: 0 }) remplacees: number;
  @Column({ type: 'varchar', nullable: true }) importePar: string | null;
  @CreateDateColumn() importeLe: Date;
}

/**
 * Demande du pointage du bottin (DG, 03/12/2026) : l'ajout d'un volontaire ou la sortie d'un
 * volontaire ou d'un communautaire retrouvé au bottin. Rien n'est changé dans le registre tant
 * qu'un compte du contrôle (chef de service, directeur, bureau d'études, DG) ne l'a pas validée.
 */
@Entity('demande_bottin')
export class DemandeBottin {
  @PrimaryGeneratedColumn() id: number;
  /** AJOUT, SORTIE (retrouvé au bottin) ou RETRAIT (déserteur, décès… avec son motif) */
  @Column({ type: 'varchar' }) type: string;
  /** VOLONTAIRE ou COMMUNAUTAIRE (un ajout : toujours VOLONTAIRE). */
  @Column({ type: 'varchar' }) population: string;
  /** A_CONTROLER, VALIDEE, REJETEE */
  @Column({ type: 'varchar', default: 'A_CONTROLER' }) etat: string;
  /** Nom de la personne (pour les listes, même avant la validation). */
  @Column() nomComplet: string;
  /** Sortie : l'inscription du registre ; ajout : l'inscription créée à la validation. */
  @Column({ type: 'uuid', nullable: true }) volontaireId: string | null;
  /** Sortie : la ligne du bottin où la personne est retrouvée. */
  @Column({ type: 'int', nullable: true }) ligneId: number | null;
  /** Sortie : statut demandé (FONCTIONNAIRE ou CONTRACTUEL). */
  @Column({ type: 'varchar', nullable: true }) statut: string | null;
  /** Ajout : la fiche saisie ; sortie : ce que le bottin dit (mois, matricule…). */
  @Column({ type: 'jsonb', default: () => "'{}'" }) donnees: Record<
    string,
    unknown
  >;
  /** Photos facultatives (nom gardé dans le stockage « justificatifs »). */
  @Column({ type: 'varchar', nullable: true }) photoPresence: string | null;
  @Column({ type: 'varchar', nullable: true }) photoPriseService: string | null;
  @Column({ type: 'varchar', nullable: true }) faiteParId: string | null;
  @Column({ type: 'varchar', nullable: true }) faitePar: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) faiteLe: Date;
  @Column({ type: 'varchar', nullable: true }) controlePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) controleLe: Date | null;
  /** Motif du refus, ou remarque du contrôle. */
  @Column({ type: 'text', nullable: true }) note: string | null;
}

/** Besoin en enseignants volontaires d'un établissement (exprimé par la DDEPPSA). */
@Entity('besoin_etablissement')
export class BesoinEtablissement {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) departementId: number;
  @Column() etablissement: string;
  @Index() @Column() etablissementNormalise: string;
  @Column() categorie: string;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'int' }) nombre: number;
  @Column({ type: 'varchar', nullable: true }) anneeScolaire: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ============================ Recensement du personnel ============================ */

/** Celui qui tenait un poste de chef devenu vacant à son départ (29/12/2026). */
export interface AncienResponsable {
  agentId: number;
  /** Sa structure et sa fonction en partant, telles que sa fiche les disait. */
  structureId: number | null;
  fonction: string;
  interim: boolean;
  /**
   * Mis à la disposition de la DGRHAS ou d'une DDEPPSA ; ne travaille plus ici, inconnu ici (dit sur le
   * terrain) ; rangé dans une autre structure ; retraité ; décédé.
   */
  motif: 'DISPOSITION' | 'PARTI' | 'INCONNU' | 'MUTE' | 'RETRAITE' | 'DECEDE';
  le: string;
  /** Écrit par la base (déclencheur poste_suit_chef) : l'application n'a pas encore dit qui a fait ce changement. */
  aSigner?: boolean;
}

/** Un statut de l'agent dans son parcours : depuis quand, et par quel texte (intégration, note…). */
export interface EtapeStatut {
  statut: string;
  /** Date d'effet (texte d'intégration, prise de service…) ; vide si inconnue. */
  depuis: string | null;
  texte: string | null;
  par: string | null;
  le: string;
}

export interface ContentieuxAgent {
  /**
   * EN_COURS (à contrôler par le bureau du contrôle), CONTROLE (contrôlé : à décider par le DG),
   * CONFIRME (l'agent existe : il entre dans la base) ou REJETE.
   */
  etat: 'EN_COURS' | 'CONTROLE' | 'CONFIRME' | 'REJETE';
  motif: string;
  ouvertPar: string | null;
  ouvertLe: string;
  /** Avis du bureau du contrôle, avant la décision du DG. */
  avisControle?: 'FAVORABLE' | 'DEFAVORABLE' | null;
  noteControle?: string | null;
  controlePar?: string | null;
  controleLe?: string | null;
  decidePar?: string | null;
  decideLe?: string | null;
  note?: string | null;
}

/**
 * Agent recensé : fiche de renseignements du personnel (fonctionnaire, contractuel, volontaire,
 * communautaire…). Les rubriques sont celles de la configuration du recensement : leurs valeurs
 * sont gardées dans `donnees` ; les plus utiles (nom, naissance, département…) sont recopiées
 * en colonnes pour la recherche, les doublons et le périmètre des comptes.
 */
/**
 * Modification d'une fiche faite au recensement (DG, 30/10/2026) : comme un agent ajouté, elle passe
 * au contrôle. Elle s'applique tout de suite ; le contrôle la valide, ou la rejette et la fiche
 * reprend ses anciennes valeurs. `champs` : pour chaque rubrique, l'ancienne et la nouvelle valeur
 * (`TYPE_AGENT` : le type d'agent ; `STRUCTURE` : l'établissement de rattachement).
 */
/**
 * Proposition du volet Banque mondiale (18/11/2026) : ajouter une personne à la base du personnel
 * (AGENT) ou une école à l'organigramme (ECOLE). Rien n'est créé avant la validation : le contrôle
 * des modifications (personnes) ou le DG (écoles) valide (création) ou rejette (rien ne change).
 */
@Entity('proposition_bm')
export class PropositionBm {
  @PrimaryGeneratedColumn() id: number;
  /** AGENT ou ECOLE */
  @Index() @Column({ type: 'varchar' }) type: string;
  @Column({ type: 'jsonb', default: {} }) donnees: Record<string, unknown>;
  /** D'où vient la proposition (rapport, fichier, n° ; école et ses effectifs). */
  @Column({ type: 'text', nullable: true }) source: string | null;
  /** Ligne du rapport (AGENT) ou clé de l'école (ECOLE). */
  @Index() @Column({ type: 'varchar', nullable: true }) origine: string | null;
  /** A_CONTROLER, VALIDEE, REJETEE */
  @Index() @Column({ type: 'varchar', default: 'A_CONTROLER' }) etat: string;
  @Column({ type: 'varchar', nullable: true }) faitePar: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) faiteLe: Date;
  @Column({ type: 'varchar', nullable: true }) controlePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) controleLe: Date | null;
  @Column({ type: 'text', nullable: true }) note: string | null;
  /** La fiche ou la structure créée à la validation. */
  @Column({ type: 'int', nullable: true }) resultatId: number | null;
}

@Entity('modification_recensement')
export class ModificationRecensement {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) agentId: number;
  @Column({ type: 'jsonb' }) champs: Record<
    string,
    { avant: unknown; apres: unknown }
  >;
  /** A_CONTROLER, VALIDEE, REJETEE */
  @Index() @Column({ type: 'varchar', default: 'A_CONTROLER' }) etat: string;
  @Column({ type: 'varchar', nullable: true }) faitePar: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) faiteLe: Date;
  @Column({ type: 'varchar', nullable: true }) controlePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) controleLe: Date | null;
  @Column({ type: 'text', nullable: true }) note: string | null;
  /**
   * Proposition (17/11/2026, rapports des DDEPPSA) : la fiche n'est PAS encore modifiée ; « Valider »
   * applique les nouvelles valeurs, « Rejeter » ne change rien.
   */
  @Column({ type: 'boolean', default: false }) proposition: boolean;
  /** D'où vient la proposition (rapport, fichier, n° de ligne). */
  @Column({ type: 'text', nullable: true }) source: string | null;
  /** Le recensement (campagne) pendant lequel la modification a été faite. */
  @Index() @Column({ type: 'int', nullable: true }) campagneId: number | null;
}

@Entity('agent_recense')
// (index sur contentieux->>'etat' : créé par la migration IndexAgentsAjoutes, à ne pas supprimer)
@Index('IDX_agent_recense_contentieux_etat', { synchronize: false })
// Retrouver une fiche par sa date de naissance (dossier d'un recruté, rapprochements)
@Index('IDX_agent_recense_date_naissance', ['dateNaissance'])
export class AgentRecense {
  @PrimaryGeneratedColumn() id: number;
  /** N° de fiche donné automatiquement (REC-000123). */
  @Index({ unique: true })
  @Column({ type: 'varchar', nullable: true })
  numeroFiche: string | null;
  /** Type d'agent (code de la configuration : FONCTIONNAIRE, VOLONTAIRE…). */
  @Index() @Column() statut: string;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Index()
  @Column({ type: 'varchar', nullable: true })
  matricule: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  @Index()
  @Column({ type: 'int', nullable: true })
  departementId: number | null;
  /** Établissement ou structure de rattachement (organigramme) : périmètre des comptes de structure. */
  @Index()
  @Column({ type: 'int', nullable: true })
  structureId: number | null;
  /** Valeurs des rubriques, par code de rubrique. */
  /** Volontaire du registre (enrôlement, bourse) dont c'est la fiche du personnel. */
  @Index({ unique: true })
  @Column({ type: 'uuid', nullable: true })
  volontaireId: string | null;
  /** Dernières valeurs reçues d'un autre module (registre des volontaires…) : une rubrique les suit tant qu'elle n'a pas été corrigée. */
  @Column({ type: 'jsonb', default: {} }) liaison: Record<string, unknown>;
  @Column({ type: 'jsonb', default: {} }) donnees: Record<string, unknown>;
  /**
   * Lieu de service écrit qui contredit la structure de rattachement (ancien texte, import, état
   * nominatif), gardé pour être tranché dans « Lieu de service » ; sinon null. Le lieu de service
   * lui-même (donnees.LIEU_SERVICE) est toujours le nom de la structure : déclencheur
   * lieu_suit_structure (migration LieuSuitLaStructure, 29/11/2026).
   */
  @Column({ type: 'varchar', nullable: true }) lieuEcrit: string | null;
  /** Ce qui manque ou est à vérifier, recalculé à chaque enregistrement et à chaque changement de la configuration. */
  @Column({ type: 'jsonb', default: {} }) manques: {
    champs?: string[];
    pieces?: { code: string; manque: number }[];
    aVerifier?: string[];
  };
  /** Part des éléments exigés qui sont fournis (0 à 100). */
  @Column({ type: 'int', default: 0 }) taux: number;
  @Index() @Column({ type: 'boolean', default: false }) complet: boolean;
  /**
   * Statuts successifs de la même personne (volontaire, puis fonctionnaire au texte d'intégration…),
   * du plus ancien au plus récent. Vide : fiche antérieure à l'historique (seul le statut actuel est connu).
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) parcours: EtapeStatut[];
  /** Agent rencontré au recensement mais absent des bases : à vérifier par la DGRHAS, décidé par le DG. */
  @Column({ type: 'jsonb', nullable: true })
  contentieux: ContentieuxAgent | null;
  /**
   * Dans la base des retraits (23/11/2026) : { motif, le, par }. La fiche reste (numéro, historique,
   * liens) mais ne compte plus dans les effectifs, les listes ni les statistiques.
   */
  @Column({ type: 'jsonb', nullable: true }) retrait: {
    motif: string;
    le: string;
    par: string | null;
  } | null;
  /** Fiches déclarées « une autre personne » (homonymes vérifiés) : plus proposées à la fusion. */
  @Column({ type: 'jsonb', default: () => "'[]'" }) distinctes: number[];
  /** SAISIE (fiche à l'écran), IMPORT (fichier Excel) ou ENROLEMENT (registre des volontaires). */
  @Column({ type: 'varchar', default: 'SAISIE' }) source: string;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  /** Ajoutée au recensement : lequel (campagne). Vide pour les fiches venues des bases. */
  @Index() @Column({ type: 'int', nullable: true }) campagneRecensementId:
    number | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/** Pièce justificative scannée d'un agent recensé (acte de naissance, CNI, bulletin de solde…). */
@Entity('piece_recensement')
@Index(['agentId', 'type'])
export class PieceRecensement {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'int' }) agentId: number;
  /** Code de la pièce dans la configuration (ACTE_NAISSANCE, CNI…). */
  @Column() type: string;
  @Column() nomOrigine: string;
  @Column() fichier: string;
  @Column({ type: 'varchar' }) mime: string;
  @Column({ type: 'int' }) taille: number;
  /**
   * Ligne du tableau que la pièce concerne (1 = le premier enfant) : l'acte de naissance déposé
   * devant un enfant reste le sien (DG, 24/10/2026). Vide : pièce de l'agent.
   */
  @Column({ type: 'int', nullable: true }) ligne: number | null;
  @Column({ type: 'varchar', nullable: true }) ajoutePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Événement de carrière d'un agent (avancement, reclassement, nomination, position, sortie…),
 * avec son acte. Avec les statuts successifs, les affectations et les mutations, il forme le
 * dossier de carrière. Les rubriques qu'il change dans la fiche y sont reportées s'il est le plus
 * récent ; `avant` garde leurs valeurs précédentes pour pouvoir l'annuler.
 */
@Entity('evenement_carriere')
export class EvenementCarriere {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'int' }) agentId: number;
  /** AVANCEMENT_ECHELON, AVANCEMENT_GRADE, RECLASSEMENT, NOMINATION… */
  @Column() type: string;
  @Column({ type: 'date', nullable: true }) dateEffet: string | null;
  /** ARRETE, DECRET, NOTE_SERVICE, DECISION, AUTRE. */
  @Column({ type: 'varchar', nullable: true }) acteNature: string | null;
  @Column({ type: 'varchar', nullable: true }) acteNumero: string | null;
  @Column({ type: 'date', nullable: true }) acteDate: string | null;
  /** Nouvelles valeurs des rubriques de la fiche (GRADE, ECHELON…). */
  @Column({ type: 'jsonb', default: {} }) nouveau: Record<string, unknown>;
  /** Valeurs de la fiche avant l'événement (pour l'annuler). */
  @Column({ type: 'jsonb', default: {} }) avant: Record<string, unknown>;
  /** Les nouvelles valeurs ont-elles été reportées dans la fiche ? */
  @Column({ type: 'boolean', default: false }) reporte: boolean;
  @Column({ type: 'text', nullable: true }) commentaire: string | null;
  /** Scan de l'acte. */
  @Column({ type: 'varchar', nullable: true }) fichier: string | null;
  @Column({ type: 'varchar', nullable: true }) nomOrigine: string | null;
  @Column({ type: 'varchar', nullable: true }) mime: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ============================ Écoles : bâtiments, salles, classes ============================ */

/**
 * Ce que l'équipe de terrain constate pour un agent de la liste d'une école (DG, 22/11/2026) : absent
 * ce jour, parti, ou inconnu ici. Rien n'est effacé : la DGRHAS vérifie puis traite (fiche corrigée,
 * mutation, sortie…). « Présent » écrit seulement « Présence au poste : Oui » sur la fiche.
 */
@Entity('signalement_terrain')
export class SignalementTerrain {
  @PrimaryGeneratedColumn() id: number;
  /** Décédé : { dateDeces } ; même personne : { garderId }, la fiche à garder (19/12/2026). */
  @Column({ type: 'jsonb', nullable: true }) donnees: Record<
    string,
    unknown
  > | null;
  @Index() @Column({ type: 'int' }) agentId: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  /** ABSENT (ce jour), PARTI, INCONNU (l'école ne le connaît pas). */
  @Column() etat: string;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @CreateDateColumn() le: Date;
  @Index() @Column({ default: false }) traite: boolean;
  @Column({ type: 'varchar', nullable: true }) traitePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) traiteLe: Date | null;
  /** Le recensement (campagne) pendant lequel l'équipe l'a constaté. */
  @Index() @Column({ type: 'int', nullable: true }) campagneId: number | null;
}

/**
 * Ce que l'équipe de terrain a constaté pour un agent, dans une école, pendant un recensement
 * (campagneId 0 : hors recensement). Le dernier constat de chaque école compte. Le bilan du
 * recensement en tire qui a été vu (présent, absent et pourquoi…) et qui ne l'a jamais été.
 */
@Entity('constat_agent')
@Index(['campagneId', 'agentId', 'structureId'], { unique: true })
export class ConstatAgent {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int', default: 0 }) campagneId: number;
  @Index() @Column({ type: 'int' }) agentId: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  /** PRESENT, ABSENT, PARTI, INCONNU, DECEDE, DOUBLON, AUSSI_ICI. */
  @Column() presence: string;
  /** Le motif ou la précision (congé, maladie, muté, abandon de poste…). */
  @Column({ type: 'text', nullable: true }) observation: string | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @Column({ type: 'uuid', nullable: true }) utilisateurId: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) le: Date;
  /** Le temps passé sur l'agent par l'équipe (secondes, mesuré par la tablette ; DG, 14/12/2026). */
  @Column({ type: 'int', nullable: true }) dureeSecondes: number | null;
}

/**
 * Ce que l'équipe constate sur une école (fermée, introuvable, autre nom, responsable trouvé…),
 * « école terminée », ou une école absente de la liste qu'elle signale (structureId vide,
 * proposition remplie). La DGRHAS vérifie puis marque « traité ».
 */
@Entity('constat_ecole')
@Index(['campagneId', 'structureId'], {
  unique: true,
  where: '"structureId" IS NOT NULL',
})
export class ConstatEcole {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int', default: 0 }) campagneId: number;
  @Column({ type: 'int', nullable: true }) structureId: number | null;
  /** FONCTIONNE, FERMEE, INTROUVABLE, DEMENAGEE, AUTRE. */
  @Column({ type: 'varchar', nullable: true }) etat: string | null;
  @Column({ type: 'varchar', nullable: true }) nomSurPlace: string | null;
  @Column({ type: 'varchar', nullable: true }) responsable: string | null;
  @Column({ type: 'varchar', nullable: true }) telephone: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /** École absente de la liste : nom, cycle, localité, département, position, agents sur place. */
  @Column({ type: 'jsonb', nullable: true }) proposition: Record<
    string,
    unknown
  > | null;
  @Column({ type: 'timestamptz', nullable: true }) termineeLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) par: string | null;
  @Column({ type: 'uuid', nullable: true }) utilisateurId: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) le: Date;
  @Index() @Column({ default: false }) traite: boolean;
  @Column({ type: 'varchar', nullable: true }) traitePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) traiteLe: Date | null;
  /**
   * La base se trompe sur l'école (DG, 23/11/2026) : la vraie localité, le vrai département,
   * l'inspection, le cycle, vus sur place ; avec ce que disait la base (« avant ») et la position
   * de l'équipe. Rien n'est changé avant la décision du contrôle.
   */
  @Column({ type: 'jsonb', nullable: true }) correction: Record<
    string,
    unknown
  > | null;
  /**
   * La signature du chef de la structure qui confirme la fin du recensement (17/12/2026) :
   * image PNG tracée au doigt, son nom, et quand.
   */
  @Column({ type: 'text', nullable: true, select: false }) signature:
    string | null;
  @Column({ type: 'varchar', nullable: true }) signataire: string | null;
  @Column({ type: 'timestamptz', nullable: true }) signeeLe: Date | null;
  /** Décision du contrôle : APPLIQUEE, REFUSEE, VUE (rien à changer). */
  @Column({ type: 'varchar', nullable: true }) decision: string | null;
  /** Motif d'un refus (lu par l'équipe). */
  @Column({ type: 'text', nullable: true }) motif: string | null;
}

/** Un envoi du terrain déjà appliqué (réseau coupé avant la réponse : le renvoi ne refait rien). */
@Entity('envoi_terrain')
export class EnvoiTerrain {
  @PrimaryColumn({ type: 'varchar', length: 64 }) cle: string;
  @Column({ type: 'jsonb' }) resultat: Record<string, unknown>;
  @Column({ type: 'timestamptz', default: () => 'now()' }) le: Date;
}

/** Clé de secours d'un appareil : code oublié, le mot de passe du compte rouvre ses données. */
@Entity('cle_terrain')
export class CleTerrain {
  @PrimaryColumn('uuid') utilisateurId: string;
  @PrimaryColumn({ type: 'varchar', length: 64 }) appareil: string;
  @Column() cle: string;
  @CreateDateColumn({ type: 'timestamptz' }) creeLe: Date;
}

/**
 * Un recensement (DG, 22/11/2026 : « ouvrir un recensement ») : son nom, l'année, l'année scolaire,
 * le début et la fin (facultative). Tout ce qu'il produit (agents ajoutés, fiches modifiées,
 * signalements du terrain, recenseurs) est rangé sous lui : on sait d'où viennent les données.
 * Un seul recensement ouvert à la fois.
 */
@Entity('campagne_recensement')
export class CampagneRecensement {
  @PrimaryGeneratedColumn() id: number;
  @Column() nom: string;
  @Column({ type: 'int' }) annee: number;
  /** « 2026-2027 ». */
  @Column({ type: 'varchar', nullable: true }) anneeScolaire: string | null;
  @Column({ type: 'date' }) debut: string;
  @Column({ type: 'date', nullable: true }) fin: string | null;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /** Clôturé : plus rien ne s'y range (on peut le rouvrir). */
  @Column({ type: 'timestamptz', nullable: true }) clotureLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) creeLe: Date;
}

/**
 * Un recenseur de la mission de terrain (DG, 22/11/2026) : son compte (rôle RECENSEUR, identifiant
 * RG-001-CO), les départements où il est envoyé, les dates de la mission, et l'effacement à
 * distance des données gardées sur son appareil.
 */
@Entity('recenseur')
export class Recenseur {
  @PrimaryColumn('uuid') utilisateurId: string;
  /** Identifiant de connexion : RG-<numéro>-<initiales du département>. */
  @Index({ unique: true }) @Column() code: string;
  @Column({ type: 'int', array: true, default: () => "'{}'" })
  departements: number[];
  /** Ses numéros de téléphone (un ou plusieurs), pour le joindre pendant la mission. */
  @Column({ type: 'varchar', array: true, default: () => "'{}'" })
  telephones: string[];
  @Column({ type: 'date', nullable: true }) debut: string | null;
  /** Dernier jour de la mission : l'appareil efface ses données deux jours après. */
  @Column({ type: 'date', nullable: true }) fin: string | null;
  /** Effacement à distance demandé (appareil perdu, recenseur retiré) : à la prochaine connexion. */
  @Column({ type: 'timestamptz', nullable: true }) effacerLe: Date | null;
  /** L'appareil a dit qu'il avait tout effacé. */
  @Column({ type: 'timestamptz', nullable: true }) effaceLe: Date | null;
  /** Bloqué par la DGRHAS (compte suspendu, données gardées sur l'appareil) : débloquer le rouvre. */
  @Column({ type: 'timestamptz', nullable: true }) bloqueLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) bloquePar: string | null;
  /** Désactivé (retiré du recensement) : sa tablette envoie puis s'efface, puis le compte se ferme. */
  @Column({ type: 'timestamptz', nullable: true }) desactiveLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) desactivePar: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) creeLe: Date;
  /** Le recensement pour lequel il a été créé. */
  @Index() @Column({ type: 'int', nullable: true }) campagneId: number | null;
}

/**
 * Position d'un recenseur pendant la mission (DG, 22/11/2026) : relevée par sa tablette tant que le
 * formulaire est ouvert, gardée sans réseau puis envoyée. « COUPEE » : la tablette ne donne plus sa
 * position (autorisation retirée, GPS éteint).
 */
@Entity('position_recenseur')
@Index(['utilisateurId', 'le'])
export class PositionRecenseur {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' }) id: string;
  @Column('uuid') utilisateurId: string;
  @Column({ type: 'double precision', nullable: true }) latitude: number | null;
  @Column({ type: 'double precision', nullable: true }) longitude:
    number | null;
  @Column({ type: 'real', nullable: true }) precision: number | null;
  /** OK, COUPEE (autorisation retirée ou GPS éteint), INDISPONIBLE (pas de signal). */
  @Column({ type: 'varchar', default: 'OK' }) etat: string;
  /** Heure de la tablette au relevé. */
  @Column({ type: 'timestamptz' }) le: Date;
  @CreateDateColumn({ type: 'timestamptz' }) recuLe: Date;
}

/** Bâtiment d'un établissement (administratif, pédagogique, sanitaire, sportif…). */
@Entity('batiment')
export class Batiment {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Column() nom: string;
  /** Type (référentiel TYPE_BATIMENT, libellé). */
  @Column({ type: 'varchar', nullable: true }) type: string | null;
  @Column({ type: 'int', default: 1 }) niveaux: number;
  @Column({ type: 'int', nullable: true }) anneeConstruction: number | null;
  /** BON, MOYEN, MAUVAIS. */
  @Column({ default: 'BON' }) etat: string;
  @Column({ type: 'text', nullable: true }) observation: string | null;
  /** Position GPS prélevée sur place (mission de terrain, 21/11/2026). */
  @Column({ type: 'double precision', nullable: true }) latitude: number | null;
  @Column({ type: 'double precision', nullable: true }) longitude:
    number | null;
  /** Précision annoncée par l'appareil, en mètres. */
  @Column({ type: 'real', nullable: true }) precisionGps: number | null;
  @Column({ type: 'timestamptz', nullable: true }) localiseLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) localisePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/** Salle d'un établissement (salle de classe, laboratoire, bibliothèque, bureau…). */
@Entity('salle')
export class Salle {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Index() @Column({ type: 'int', nullable: true }) batimentId: number | null;
  @Column() nom: string;
  /** Type (référentiel TYPE_SALLE, libellé). */
  @Column({ type: 'varchar', nullable: true }) type: string | null;
  @Column({ type: 'int', nullable: true }) capacite: number | null;
  @Column({ default: 'BON' }) etat: string;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Classe ouverte une année scolaire (6e 1, 2nde C…). Avec le programme de son niveau (heures par
 * matière), elle donne les heures à assurer, donc les enseignants nécessaires.
 */
@Entity('classe')
@Index(['structureId', 'anneeScolaire'])
export class Classe {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int' }) structureId: number;
  @Column() anneeScolaire: string;
  /** Code du niveau (référentiel NIVEAU : 6EME, 2NDE C, CM1…). */
  @Column() niveau: string;
  /** Classe multigrade (17/12/2026) : les autres niveaux réunis dans la même classe (CE1 + CE2). */
  @Column({ type: 'jsonb', default: () => "'[]'" }) autresNiveaux: string[];
  @Column() nom: string;
  @Column({ type: 'int', nullable: true }) salleId: number | null;
  @Column({ type: 'int', nullable: true }) effectif: number | null;
  @Column({ type: 'int', nullable: true }) effectifFilles: number | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ============================ Présence et évaluation du personnel ============================ */

/** Un cours d'un enseignant : la classe, le jour (1 = lundi) et le créneau (« 07:30 »-« 08:25 »). */
export interface PlageEnseignant {
  classeId: number;
  jour: number;
  debut: string;
  fin: string;
}

/** Jours et heures où l'agent est attendu (1 = lundi … 6 = samedi). */
@Entity('horaire_agent')
export class HoraireAgent {
  @PrimaryColumn({ type: 'int' }) agentId: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Column({ type: 'jsonb', default: {} }) jours: Record<
    string,
    { debut: string | null; fin: string | null }
  >;
  /**
   * Plages horaires saisies par l'école (DG, 28/10/2026) : son emploi du temps, créneau par créneau
   * (le lundi 07:30-08:25 en 6ème 1, le mardi 10:30-11:25 en 5ème 2…), dans sa matière. L'emploi du
   * temps les reprend telles quelles ; vide : il est réparti automatiquement.
   */
  @Column({ type: 'jsonb', default: [] }) plages: PlageEnseignant[];
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  @UpdateDateColumn() modifieLe: Date;
}

/** Présence d'un agent un jour donné, pointée par le chef de sa structure. */
@Entity('presence')
@Index(['agentId', 'date'], { unique: true })
export class Presence {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int' }) agentId: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Index() @Column({ type: 'date' }) date: string;
  /** PRESENT, RETARD, ABSENT_JUSTIFIE, ABSENT. */
  @Column() statut: string;
  @Column({ type: 'varchar', nullable: true }) motif: string | null;
  /** Heures d'arrivée et de départ (« 07:45 ») : facultatives ; elles donnent le retard et les heures faites. */
  @Column({ type: 'varchar', nullable: true }) arrivee: string | null;
  @Column({ type: 'varchar', nullable: true }) depart: string | null;
  @Column({ type: 'varchar', nullable: true }) saisiPar: string | null;
  @UpdateDateColumn() saisiLe: Date;
}

/** Semaine de présence validée par le chef de structure (les retards de pointage se voient). */
@Entity('semaine_presence')
@Index(['structureId', 'lundi'], { unique: true })
export class SemainePresence {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int' }) structureId: number;
  @Column({ type: 'date' }) lundi: string;
  @Column({ type: 'varchar', nullable: true }) valideePar: string | null;
  @CreateDateColumn() valideeLe: Date;
}

/**
 * Évaluation annuelle d'un agent par son chef immédiat (DG, réunion de cadrage) : compétence
 * professionnelle et compétence sociale, chacune de 1 (très faible) à 5 (excellent) ; la
 * compétence globale est leur moyenne, mais le détail reste toujours visible.
 */
@Entity('evaluation_agent')
@Index(['agentId', 'annee'], { unique: true })
export class EvaluationAgent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'int' }) agentId: number;
  /** Année évaluée (« 2026 ») : une évaluation par an (DG, 24/10/2026) ; avant, l'année scolaire. */
  @Column() annee: string;
  @Column({ type: 'date' }) date: string;
  @Column({ type: 'int' }) competenceProfessionnelle: number;
  @Column({ type: 'int' }) competenceSociale: number;
  @Column({ type: 'real' }) globale: number;
  @Column() appreciation: string;
  @Column({ type: 'varchar', nullable: true }) decision: string | null;
  @Column({ type: 'text', nullable: true }) commentaireProfessionnel:
    string | null;
  @Column({ type: 'text', nullable: true }) commentaireSocial: string | null;
  @Column({ type: 'int', nullable: true }) structureId: number | null;
  @Column({ type: 'varchar', nullable: true }) evaluateur: string | null;
  /** Fonction de l'évaluateur, écrite à l'évaluation (« Directeur d'école »…) (DG, 09/12/2026). */
  @Column({ type: 'varchar', nullable: true }) fonctionEvaluateur:
    string | null;
  /** Lieu de l'évaluation : l'école (ou la structure) de l'agent ce jour-là, en clair. */
  @Column({ type: 'varchar', nullable: true }) lieu: string | null;
  /** Validée : l'évaluation est close et ne se modifie plus (avant, c'est un brouillon). */
  @Column({ type: 'timestamptz', nullable: true }) valideeLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) valideePar: string | null;
  /** Avis de la DGRHAS, donné après la validation par le chef de la structure (DG, 11/12/2026). */
  @Column({ type: 'text', nullable: true }) avisDgrhas: string | null;
  @Column({ type: 'timestamptz', nullable: true }) viseeLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) viseePar: string | null;
  /**
   * Annulations par la DGRHAS, avec leur avis motivé : l'évaluation validée redevient un brouillon
   * que l'évaluateur reprend. Les notes annulées sont gardées ici.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" }) annulations: {
    le: string;
    par: string;
    motif: string;
    professionnelle: number;
    sociale: number;
    globale: number;
    valideePar: string | null;
    valideeLe: string | null;
  }[];
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Emploi du temps d'un collège ou d'un lycée pour une année scolaire (DG, 24/10/2026), généré à
 * partir des classes ouvertes, des quotas horaires et des enseignants de l'école : qui fait quelle
 * matière dans quelle classe, à quel créneau. Il se regénère quand les classes ou les enseignants
 * changent.
 */
@Entity('emploi_du_temps')
@Index(['structureId', 'anneeScolaire'], { unique: true })
export class EmploiDuTemps {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'int' }) structureId: number;
  @Column() anneeScolaire: string;
  /** Jours de cours (1 = lundi … 6 = samedi). */
  @Column({ type: 'jsonb' }) jours: number[];
  /** Créneaux de la journée : [{ debut: « 07:30 », fin: « 08:25 » }]. */
  @Column({ type: 'jsonb' }) creneaux: { debut: string; fin: string }[];
  /** Séances : classe, matière, enseignant (vide : à pourvoir), jour et créneau. */
  @Column({ type: 'jsonb' }) seances: Record<string, unknown>[];
  /** Heures sans enseignant ou sans créneau, avec la raison. */
  @Column({ type: 'jsonb' }) nonPlaces: Record<string, unknown>[];
  /** Charge de chaque enseignant (heures, classes). */
  @Column({ type: 'jsonb' }) charges: Record<string, unknown>[];
  @Column({ type: 'int' }) heuresTotal: number;
  @Column({ type: 'int' }) heuresPlacees: number;
  /** Heures du programme des classes au moment de la génération (sans les plages en plus). */
  @Column({ type: 'int', nullable: true }) heuresProgramme: number | null;
  @Column({ type: 'varchar', nullable: true }) generePar: string | null;
  @UpdateDateColumn() genereLe: Date;
}

/**
 * Cadre organique d'une structure administrative (DG, 28/10/2026) : pour chaque poste, l'effectif
 * normal (ex. 5 collaborateurs dans ce bureau). Une demande de personnel se compare à lui.
 */
@Entity('cadre_organique')
@Index(['structureId', 'poste'], { unique: true })
export class CadreOrganique {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Column() poste: string;
  @Column({ type: 'int' }) effectif: number;
  @Column({ type: 'varchar', nullable: true }) modifiePar: string | null;
  @UpdateDateColumn() modifieLe: Date;
}

/**
 * Besoin en personnel exprimé par une structure administrative (DG, 28/10/2026) : un directeur, un
 * chef de service, des collaborateurs… La DGRHAS l'accorde (en tout ou en partie) ou le refuse.
 */
@Entity('besoin_personnel')
export class BesoinPersonnel {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column({ type: 'int' }) structureId: number;
  @Column() poste: string;
  @Column({ type: 'int' }) nombre: number;
  @Column({ type: 'text' }) motif: string;
  /** EN_ATTENTE, ACCORDE, REFUSE */
  @Index() @Column({ default: 'EN_ATTENTE' }) statut: string;
  @Column({ type: 'int', nullable: true }) nombreAccorde: number | null;
  @Column({ type: 'text', nullable: true }) decision: string | null;
  @Column({ type: 'varchar', nullable: true }) decidePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decideLe: Date | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @Column({ type: 'uuid', nullable: true }) creeParId: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Nomination d'un cadre de gestion (DGRHAS, 26/10/2026) : une ligne par personne et par année
 * scolaire. La DDEPPSA propose (reconduire, muter, promouvoir, permuter, relever), la DGRHAS et la
 * commission décident ; les lignes validées vont dans la note de service de leur catégorie.
 * Rien n'est effacé d'une année à l'autre : une personne relevée peut être nommée de nouveau.
 */
@Entity('nomination')
@Index(['annee', 'categorie'])
export class Nomination {
  @PrimaryGeneratedColumn() id: number;
  /** Année scolaire de la nomination (« 2026-2027 »). */
  @Index() @Column() annee: string;
  /** Catégorie (catalogue des nominations) : elle donne la note de service. */
  @Column() categorie: string;
  @Index() @Column({ type: 'int', nullable: true }) departementId:
    number | null;
  /** Circonscription scolaire (« Madingou », « ILZ 4 ») : sous-titre dans la note. */
  @Column({ type: 'varchar', nullable: true }) circonscription: string | null;
  /** Fiche de la base du personnel, quand elle est retrouvée. */
  @Index() @Column({ type: 'int', nullable: true }) agentId: number | null;
  /** Rattachement à la base du personnel : comme pour les mutations (MATRICULE, NOM, MANUEL…). */
  @Index() @Column({ type: 'varchar', nullable: true }) rattachement:
    string | null;
  @Column() nomComplet: string;
  @Index() @Column() nomNormalise: string;
  @Column({ type: 'varchar', nullable: true }) genre: string | null;
  @Column({ type: 'varchar', nullable: true }) grade: string | null;
  @Column({ type: 'varchar', nullable: true }) echelon: string | null;
  /** Catégorie et échelle de l'agent (notes des inspections). */
  @Column({ type: 'varchar', nullable: true }) categorieAgent: string | null;
  @Column({ type: 'varchar', nullable: true }) echelle: string | null;
  @Column({ type: 'varchar', nullable: true }) specialite: string | null;
  @Column({ type: 'varchar', nullable: true }) vague: string | null;
  @Column({ type: 'varchar', nullable: true }) ancienPoste: string | null;
  @Column({ type: 'varchar', nullable: true }) nouveauPoste: string | null;
  /** RECONDUIT, PROMU, MUTE, PERMUTE, RELEVE. */
  @Column({ default: 'RECONDUIT' }) observation: string;
  @Column({ type: 'text', nullable: true }) motif: string | null;
  /** PROPOSEE (par la DDEPPSA), VALIDEE ou REJETEE (DGRHAS, commission, ministre). */
  @Index() @Column({ default: 'PROPOSEE' }) statut: string;
  @Column({ type: 'text', nullable: true }) avisDdeppsa: string | null;
  @Column({ type: 'text', nullable: true }) avisDgrhas: string | null;
  @Column({ type: 'varchar', nullable: true }) decidePar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decideLe: Date | null;
  /** Modifiée par la DDEPPSA par rapport à ce qui lui a été envoyé (« surligné en jaune »). */
  @Column({ type: 'boolean', default: false }) modifie: boolean;
  /** Ligne de l'année précédente d'où elle vient (reconduction). */
  @Column({ type: 'int', nullable: true }) origineId: number | null;
  /** Note de service validée qui la contient. */
  @Index() @Column({ type: 'uuid', nullable: true }) noteId: string | null;
  /** IMPORT (base de la DGRHAS), REPRISE (année précédente) ou SAISIE. */
  @Column({ default: 'SAISIE' }) source: string;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/* ===================== Demandes de prestations (module) ===================== */

/**
 * Demande de prestation d'un agent de la base du personnel (affectation, nomination…), à part des
 * mutations : déposée par sa structure ou sur le portail, elle suit le circuit du formulaire de
 * la DGRHAS (voie hiérarchique, circuit interne, décision) jusqu'à l'acte délivré.
 */
@Entity('demande_prestation')
export class DemandePrestation {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** N° d'enregistrement (affiché « P-12 »), propre à ces demandes. */
  @Index('IDX_demande_prestation_numero', { unique: true })
  @Column({ type: 'int' })
  numero: number;
  /** Code de la prestation (prestations/definitions.ts). */
  @Index('IDX_demande_prestation_type') @Column() type: string;
  /** Fiche de la base du personnel : obligatoire. */
  @Index('IDX_demande_prestation_agent')
  @Column({ type: 'int' })
  agentId: number;
  /** Ce que disait la fiche au dépôt (le formulaire reste lisible si la fiche change). */
  @Column({ type: 'jsonb' }) agent: {
    nomComplet: string;
    genre: 'M' | 'F';
    matricule: string | null;
    numeroFiche: string | null;
    statut: string;
    grade: string | null;
    categorie: string | null;
    echelle: string | null;
    echelon: string | null;
    fonction: string | null;
    lieuService: string | null;
    ville: string | null;
    departementId: number | null;
    departement: string | null;
    structureId: number | null;
    telephone: string | null;
    /** Pour les soit-transmis (modèles de la DGRHAS, 04/11/2026) ; absents des demandes plus anciennes. */
    indice?: string | null;
    texteRecrutement?: string | null;
    datePriseService?: string | null;
    dateRecrutement?: string | null;
  };
  @Column({ type: 'text' }) objet: string;
  @Column({ type: 'text', nullable: true }) precisions: string | null;
  /** Champs propres à la prestation (département souhaité, poste sollicité…). */
  @Column({ type: 'jsonb', default: {} }) details: Record<string, unknown>;
  /** STRUCTURE (déposée depuis un compte) ou PORTAIL (par l'agent). */
  @Column({ default: 'STRUCTURE' }) canal: string;
  @Column({ type: 'varchar', nullable: true, select: false }) codeSuivi:
    string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) circuit: EtapeCircuit[];
  /** Étape en cours ; null une fois la décision prise (accordée ou rejetée). */
  @Column({ type: 'int', nullable: true }) etapeCourante: number | null;
  @Column({ type: 'varchar', nullable: true }) decideur: string | null;
  /** ACCORDEE, REJETEE ou EN_INSTANCE. */
  @Index('IDX_demande_prestation_decision')
  @Column({ type: 'varchar', nullable: true })
  decision: string | null;
  @Column({ type: 'text', nullable: true }) decisionMotivation: string | null;
  @Column({ type: 'varchar', nullable: true }) decisionPar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decisionLe: Date | null;
  /**
   * Retour du service destinataire (Budget, Fonction publique) après la transmission (DG,
   * 03/11/2026) : TRAITE ou NON_TRAITE ; vide tant qu'il n'est pas revenu (« en attente »).
   */
  @Column({ type: 'varchar', nullable: true }) retourEtat: string | null;
  /** Paragraphe du soit-transmis modifié à la main (« Modifier l'introduction »), sinon celui du modèle. */
  @Column({ type: 'text', nullable: true }) texteLettre: string | null;
  @Column({ type: 'text', nullable: true }) retourNote: string | null;
  @Column({ type: 'varchar', nullable: true }) retourPar: string | null;
  @Column({ type: 'timestamptz', nullable: true }) retourLe: Date | null;
  /** Retirée (déposée par erreur) : hors du circuit, gardée pour l'historique. */
  @Column({ type: 'boolean', default: false }) retiree: boolean;
  @Column({ type: 'text', nullable: true }) motifRetrait: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @CreateDateColumn() creeLe: Date;
  @UpdateDateColumn() modifieLe: Date;
}

/** Pièce (scan ou photo) d'une demande de prestation. */
@Entity('piece_prestation')
export class PiecePrestation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index('IDX_piece_prestation_demande')
  @Column({ type: 'uuid' })
  demandeId: string;
  @Column() libelle: string;
  @Column() nomOrigine: string;
  @Column() fichier: string;
  @Column() mime: string;
  @Column({ type: 'int' }) taille: number;
  @Column({ type: 'varchar', nullable: true }) ajoutePar: string | null;
  @CreateDateColumn() creeLe: Date;
}

/**
 * Vérification « Qui peut être recruté ? » gardée (14/12/2026) : le fichier reçu et son résultat,
 * pour la retrouver sans réimporter, la refaire avec les bases du jour ou la télécharger.
 */
@Entity('verification_fichier')
export class VerificationFichier {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'varchar' }) nomFichier: string;
  @Column({ type: 'boolean', default: false }) masquees: boolean;
  @Column({ type: 'bytea', select: false }) contenu: Buffer;
  @Column({ type: 'jsonb', select: false }) resultat: unknown;
  @Column({ type: 'int', default: 0 }) personnes: number;
  @Column({ type: 'int', default: 0 }) non: number;
  @Column({ type: 'int', default: 0 }) oui: number;
  @Column({ type: 'int', default: 0 }) aVerifier: number;
  /** Réponses « même personne » / « autre » pour les lignes à vérifier (15/12/2026). */
  @Column({ type: 'jsonb', default: () => "'{}'" }) tranches: unknown;
  @Column({ type: 'uuid', nullable: true }) creeParId: string | null;
  @Column({ type: 'varchar', nullable: true }) creePar: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) creeLe: Date;
  @Column({ type: 'timestamptz', default: () => 'now()' }) verifieLe: Date;
}

/**
 * Personnes mises à l'écart (DG, 14/12/2026 : « une table isolée… pour qu'ils n'interfèrent pas avec
 * le système, et on pourra en prendre si on veut les faire revenir dans la base du personnel »).
 *
 * La fiche quitte `agent_recense` : elle est rangée ici telle quelle (`fiche`, avec son numéro), avec
 * ce qui lui était rattaché (`liens` : présences, modifications à contrôler, placements… ; lignes
 * d'états nominatifs détachées). Elle ne compte plus nulle part. « Faire revenir » la remet avec le
 * même numéro et tout ce qui lui était rattaché.
 */
@Entity('personne_ecartee')
export class PersonneEcartee {
  @PrimaryGeneratedColumn() id: number;
  /** Le numéro interne de la fiche (rendu au retour). */
  @Index({ unique: true }) @Column({ type: 'int' }) agentId: number;
  @Column({ type: 'varchar', nullable: true }) numeroFiche: string | null;
  @Column({ type: 'varchar' }) nomComplet: string;
  @Index() @Column({ type: 'varchar' }) nomNormalise: string;
  @Column({ type: 'date', nullable: true }) dateNaissance: string | null;
  @Column({ type: 'varchar' }) statut: string;
  @Column({ type: 'int', nullable: true }) departementId: number | null;
  /** VOLONTAIRE_NON_PAYE, COMMUNAUTAIRE_NON_PAYE, AUTRE. */
  @Column({ type: 'varchar' }) motif: string;
  @Column({ type: 'text', nullable: true }) note: string | null;
  @Column({ type: 'varchar', nullable: true }) ecartePar: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) ecarteLe: Date;
  @Column({ type: 'jsonb' }) fiche: Record<string, unknown>;
  @Column({ type: 'jsonb', default: {} }) liens: Record<string, unknown[]>;
}

export const ENTITES = [
  Utilisateur,
  CampagneRecensement,
  ConstatAgent,
  ConstatEcole,
  EnvoiTerrain,
  CleTerrain,
  Recenseur,
  PositionRecenseur,
  EvenementSecurite,
  RepartitionEnrolement,
  Journal,
  Parametre,
  Departement,
  Grade,
  RegleDiplome,
  LotPublication,
  Agent,
  Affectation,
  Recommandation,
  NoteService,
  DemandeMutation,
  Enveloppe,
  CampagneRecrutement,
  Repartition,
  MembreCommission,
  PaquetReception,
  OrigineDossier,
  AncienRecrute,
  PieceJointe,
  Structure,
  TypePrestation,
  PieceDemande,
  Alerte,
  AlerteLue,
  InstructionDemande,
  Beneficiaire,
  PlaceBeneficiaire,
  ReferenceNote,
  CampagneEnrolement,
  MembreEnrolement,
  Enrole,
  Volontaire,
  MouvementVolontaire,
  EtatBourse,
  LigneBourse,
  Regularisation,
  MiseEnRoute,
  LigneMiseEnRoute,
  BesoinEtablissement,
  AgentRecense,
  ModificationRecensement,
  PieceRecensement,
  LigneBottin,
  DemandeBottin,
  ImportBottin,
  Referentiel,
  EvenementCarriere,
  Batiment,
  Salle,
  Classe,
  HoraireAgent,
  Presence,
  SemainePresence,
  EvaluationAgent,
  EmploiDuTemps,
  CadreOrganique,
  BesoinPersonnel,
  Nomination,
  DoublonDistinct,
  DecisionEcole,
  RapportPersonnel,
  LigneRapportPersonnel,
  PropositionBm,
  DemandePrestation,
  PiecePrestation,
  SignalementTerrain,
  VerificationFichier,
  PersonneEcartee,
];
