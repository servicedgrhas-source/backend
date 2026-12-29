import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import * as bcrypt from 'bcryptjs';
import { randomBytes, randomInt } from 'node:crypto';
import { chiffrerCode, nouveauCode } from '../common/code-personnel';
import { ecarts, JournalService } from '../core/core.service';
import {
  AgentRecense,
  Alerte,
  AlerteLue,
  DemandeMutation,
  DemandePrestation,
  Departement,
  InstructionDemande,
  Structure,
  TypePrestation,
  Utilisateur,
  type EtapeCircuit,
} from '../entities';
import {
  CATALOGUE,
  CYCLES_STRUCTURE,
  STRUCTURES_DGRHAS,
  TYPES_LOCALITE,
  NIVEAU_FIN_CIRCUIT,
  parPreseance,
  posteResponsable,
  prefixerInspection,
  TYPES_STRUCTURE,
  cycleDuPrefixe,
  nomPropreInspection,
} from './catalogue';
import { TYPES_INTERNES, unitesDesEtapes } from './etapes-internes';
import {
  cycleInspectionDe,
  duCycle,
  inspectionConvient,
  prefixeAttendu,
} from './inspection-du-cycle';
import { departementsVoisins } from '../common/referentiels';
import { joursDepuis, SQL_AUJOURDHUI, sqlJourLocal } from '../common/jours';
import {
  estLaFonctionDuChef,
  estUneFemme,
  titreSelonGenre,
} from './fonctions-responsables';
import { PRESTATIONS } from '../prestations/definitions';
import {
  departDuChef,
  posteEnClair,
  quitterSesAutresPostes,
  signerLesDeparts,
} from '../recensement/poste-du-chef';

/** Qui a modifié la fiche, quand le DG nomme un responsable dans l'organigramme. */
const SOURCE_RESPONSABLE = 'Organigramme (responsable)';

/* --------- Requêtes du travail de chacun ($1 : structures du compte) --------- */

/** Étape en cours d'une demande (objet JSON). */
const SQL_ETAPE = `(d.circuit -> d."etapeCourante")`;
/** Arrivée à l'étape en cours. */
const SQL_ARRIVEE = `(${SQL_ETAPE} ->> 'arriveeLe')::timestamptz`;
/** Demande en route dans son circuit (ni décidée, ni retirée, ni déjà dans une note). */
const SQL_EN_CIRCUIT = `d."etapeCourante" IS NOT NULL AND d.circuit IS NOT NULL AND NOT d.retiree AND d."noteId" IS NULL`;
/** L'étape en cours est chez le compte. */
const SQL_CHEZ_MOI = `(${SQL_ETAPE} ->> 'structureId')::int = ANY($1)`;
const SQL_A_TRAITER = `(${SQL_EN_CIRCUIT} AND ${SQL_CHEZ_MOI})`;
/** Le compte intervient plus loin dans le circuit (et le dossier n'est pas déjà chez lui). */
const SQL_A_SUIVRE = `(${SQL_EN_CIRCUIT} AND NOT coalesce(${SQL_CHEZ_MOI}, false) AND EXISTS (
  SELECT 1 FROM jsonb_array_elements(d.circuit) WITH ORDINALITY e(x, n)
   WHERE e.n - 1 > d."etapeCourante" AND (e.x ->> 'structureId')::int = ANY($1)))`;
/** Plus de 7 jours (du calendrier) à l'étape en cours. */
const SQL_EN_RETARD = `${sqlJourLocal(`${SQL_ETAPE} ->> 'arriveeLe'`)} < ${SQL_AUJOURDHUI} - 7`;
/** Alerte adressée à une des structures du compte. */
const SQL_ALERTE_A_MOI = `EXISTS (SELECT 1 FROM jsonb_array_elements(a.structures) x WHERE (x)::int = ANY($1))`;
/** État d'une demande : décision du circuit, sinon instruction reprise des anciens dossiers. */
// IS NOT DISTINCT FROM : toujours vrai ou faux, jamais « inconnu » (NULL) avec des champs vides,
// sinon NOT (…) écarterait la demande de tous les comptes
const SQL_ETAT_ACCORDEE = `(d.decision IS NOT DISTINCT FROM 'ACCORDEE' OR (d.decision IS NULL AND d."instructionMinistre" IS NOT DISTINCT FROM 'ACCORDEE'))`;
const SQL_ETAT_REFUSEE = `(d.decision IS NOT DISTINCT FROM 'REJETEE' OR (d.decision IS NULL AND d."instructionMinistre" IS NOT DISTINCT FROM 'REFUSEE'))`;

export interface FiltresDossiers {
  onglet?: 'aTraiter' | 'aSuivre';
  recherche?: string;
  type?: string;
  etape?: string;
  retard?: boolean;
  page?: number;
  taille?: number;
}

interface LigneDossier {
  id: string;
  numero: number;
  nomComplet: string;
  objet: string | null;
  typePrestation: string | null;
  canal: string;
  decision: string | null;
  etapeCourante: number;
  etapes: number;
  etape: EtapeCircuit | null;
}

const maintenant = () => new Date().toISOString();

/** Rôle qui agit à une étape interne quand le compte n'est rattaché à aucune structure. */
const ROLE_PAR_TYPE: Record<string, string[]> = {
  BUREAU_DGRHAS: ['AGENT'],
  SERVICE_DGRHAS: ['CHEF_SERVICE'],
  DIRECTION_DGRHAS: ['DIRECTEUR', 'BUREAU_ETUDES'],
  DGRHAS: ['DG'],
};

/** Bureaux : jamais une étape de la voie hiérarchique (« le bureau c'est trop bas »). */
const BUREAUX = ['BUREAU', 'BUREAU_DGRHAS'];

/** Type de mutation selon le motif (demandes saisies ou importées avant le catalogue). */
const TYPE_PAR_MOTIF: Record<string, string> = {
  ANCIENNETE: 'MUTATION_ANCIENNETE',
  RAISONS_SANTE: 'MUTATION_SANTE',
  RAISONS_SOCIALES: 'MUTATION_SOCIALE',
  RAPPROCHEMENT_CONJOINT: 'MUTATION_CONJOINT',
  PERMUTATION: 'PERMUTATION',
};

export interface OrigineCircuit {
  structureId: number | null;
  departementOrigineId: number | null;
  departementSolliciteId: number | null;
}

/**
 * Circuit d'approbation des demandes : voie hiérarchique (externe), circuit interne de la
 * DGRHAS, avis motivés, décision, alertes et instructions.
 */
@Injectable()
export class CircuitService implements OnModuleInit {
  private readonly log = new Logger('Circuit');

  constructor(
    @InjectRepository(Structure)
    private readonly structures: Repository<Structure>,
    @InjectRepository(TypePrestation)
    private readonly types: Repository<TypePrestation>,
    @InjectRepository(DemandeMutation)
    private readonly demandes: Repository<DemandeMutation>,
    @InjectRepository(DemandePrestation)
    private readonly prestations: Repository<DemandePrestation>,
    @InjectRepository(Alerte) private readonly alertes: Repository<Alerte>,
    @InjectRepository(AlerteLue) private readonly lues: Repository<AlerteLue>,
    @InjectRepository(InstructionDemande)
    private readonly instructions: Repository<InstructionDemande>,
    @InjectRepository(Utilisateur)
    private readonly users: Repository<Utilisateur>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    private readonly journal: JournalService,
  ) {}

  /* ---------------------- Mise en place au démarrage ---------------------- */

  async onModuleInit() {
    // Structures internes de la DGRHAS : seulement dans une base neuve. Ensuite l'organigramme est
    // celui de la DGRHAS : un sigle changé (SD → BS, BR → BCRP, 19/12/2026) ou un bureau supprimé
    // revenait, vide, au démarrage suivant (« Service SD (intitulé à compléter) »).
    if (!(await this.structures.exists({ where: { type: 'DGRHAS' } }))) {
      const parSigle = new Map<string, Structure>();
      for (const d of STRUCTURES_DGRHAS)
        parSigle.set(
          d.sigle,
          await this.structures.save({
            type: d.type,
            sigle: d.sigle,
            nom: d.nom,
            parentId: d.parent ? (parSigle.get(d.parent)?.id ?? null) : null,
          }),
        );
    }
    // Intitulés corrigés à la demande du DG (« SR » → « Service de recrutement ») : aussi dans les
    // circuits déjà enregistrés, qui gardent une copie du nom de chaque étape
    for (const [ancien, nouveau] of [
      ['Service SR (intitulé à compléter)', 'Service de recrutement'],
    ]) {
      await this.structures.update({ nom: ancien }, { nom: nouveau });
      await this.demandes.query(
        `UPDATE demande_mutation SET circuit = replace(circuit::text, $1, $2)::jsonb WHERE circuit::text LIKE '%' || $1 || '%'`,
        [ancien, nouveau],
      );
    }
    await this.demandes.query(
      `UPDATE demande_mutation SET objet = regexp_replace(objet, '(rapprochement de conjoint)($|[^s])', '\\1s\\2', 'gi') WHERE objet ~* 'rapprochement de conjoint($|[^s])'`,
    );
    await this.demandes.query(
      `UPDATE type_prestation SET libelle = 'Mutation pour rapprochement de conjoints' WHERE libelle ~* 'rapprochement de conjoint$'`,
    );
    // Une DDEPPSA par département
    for (const dep of await this.deps.find()) {
      if (
        !(await this.structures.exist({
          where: { type: 'DDEPPSA', departementId: dep.id },
        }))
      )
        await this.structures.save({
          type: 'DDEPPSA',
          sigle: `DDEPPSA ${dep.nom}`,
          nom: `Direction départementale de l’enseignement préscolaire, primaire, secondaire et de l’alphabétisation (${dep.nom})`,
          departementId: dep.id,
        });
    }
    // Circuits des prestations (les types déjà là gardent les réglages du DG)
    const codes = new Set(
      (await this.types.find({ select: ['code'] })).map((t) => t.code),
    );
    // Une prestation du module (prestations/) arrive ouverte : sans quoi elle ne serait proposée
    // nulle part (05/12/2026, « Ouverte » respectée par le module)
    const duModule = new Set(PRESTATIONS.map((p) => p.code));
    const manquants = CATALOGUE.filter((t) => !codes.has(t.code)).map((t) => ({
      ...t,
      actif: t.actif || duModule.has(t.code),
    }));
    if (manquants.length) await this.types.save(manquants);
    // (04/12/2026) Le certificat des services faits passait par « BF », qui est le bureau du FICHIER :
    // il entre au bureau des finances (SFM-BF), sous le service des finances, s'il n'a pas été changé
    await this.types.query(
      `UPDATE type_prestation SET "etapesInternes" = '["SFM-BF","SFM","DAAF","DGRHAS"]'::jsonb
        WHERE code = 'CERTIFICAT_SERVICES_FAITS' AND "etapesInternes" = '["BF","SFM","DAAF","DGRHAS"]'::jsonb`,
    );
    // Demandes enregistrées avant les circuits : elles entrent au bureau de la DGRHAS
    await this.mettreEnCircuit();
  }

  /** Les unités de la DGRHAS d'un circuit écrit en sigles (le BS de la bonne direction, 19/12/2026). */
  private async unitesInternes(sigles: string[]) {
    return unitesDesEtapes(
      sigles,
      await this.structures.find({ where: { type: In(TYPES_INTERNES) } }),
    );
  }

  /** Demandes sans circuit (enregistrées avant, ou importées d'Excel) : entrée au bureau de la DGRHAS. */
  async mettreEnCircuit() {
    const anciennes = await this.demandes
      .createQueryBuilder('d')
      .where('d.circuit IS NULL')
      .getMany();
    if (!anciennes.length) return;
    const types = new Map((await this.types.find()).map((t) => [t.code, t]));
    for (const d of anciennes) {
      const code =
        d.typePrestation ?? TYPE_PAR_MOTIF[d.motif] ?? 'MUTATION_SOCIALE';
      const type = types.get(code)!;
      const circuit: EtapeCircuit[] = [];
      const date = d.dateEnregistrement ?? d.creeLe.toISOString().slice(0, 10);
      const ddeppsa = d.departementOrigineId
        ? await this.structures.findOne({
            where: { type: 'DDEPPSA', departementId: d.departementOrigineId },
          })
        : null;
      if (d.avisDdeppsa && ddeppsa)
        circuit.push({
          ...this.etape('EXTERNE', ddeppsa, date),
          visaPar: d.avisDdeppsaPar ?? 'DDEPPSA',
          visaLe: date,
          avis: d.avisDdeppsa === 'FAVORABLE' ? 'FAVORABLE' : 'REJET',
          motivation:
            d.avisDdeppsaCommentaire ??
            'Avis repris de l’ancien enregistrement',
          surPapier: true,
        });
      for (const s of await this.unitesInternes(type.etapesInternes))
        circuit.push(this.etape('INTERNE', s, null));
      const premierInterne = circuit.findIndex((e) => e.phase === 'INTERNE');
      if (premierInterne >= 0) circuit[premierInterne].arriveeLe = date;
      let courante: number | null = premierInterne >= 0 ? premierInterne : null;
      // Avis DGRHAS ou instruction déjà donnés : on reprend où on en était
      if (d.avisDgrhas || d.instructionMinistre) {
        const dernier = circuit.length - 1;
        for (let i = premierInterne; i < dernier; i++)
          circuit[i].sautee = 'Enregistrée avant les circuits d’approbation';
        circuit[dernier] = {
          ...circuit[dernier],
          arriveeLe: date,
          visaPar: d.avisDgrhasPar ?? d.instructionPar,
          visaLe: date,
          avis:
            (d.avisDgrhas ??
              (d.instructionMinistre === 'ACCORDEE'
                ? 'FAVORABLE'
                : 'DEFAVORABLE')) === 'FAVORABLE'
              ? 'FAVORABLE'
              : 'REJET',
          motivation:
            d.avisDgrhasCommentaire ??
            d.instructionCommentaire ??
            'Avis repris de l’ancien enregistrement',
        };
        courante = d.instructionMinistre ? null : dernier;
      }
      await this.demandes.update(d.id, {
        typePrestation: code,
        canal: d.canal ?? 'IMPORT',
        circuit,
        etapeCourante: courante,
        decideur: 'DGRHAS',
        decision:
          d.instructionMinistre === 'ACCORDEE'
            ? 'ACCORDEE'
            : d.instructionMinistre === 'REFUSEE'
              ? 'REJETEE'
              : null,
        decisionMotivation: d.instructionCommentaire,
        decisionPar: d.instructionPar,
      });
    }
    this.log.log(
      `${anciennes.length} demande(s) existante(s) mises dans le circuit (bureau de la DGRHAS).`,
    );
  }

  private etape(
    phase: 'EXTERNE' | 'INTERNE',
    s: Structure,
    arriveeLe: string | null,
  ): EtapeCircuit {
    return {
      phase,
      structureId: s.id,
      type: s.type,
      sigle: s.sigle,
      nom: s.nom,
      arriveeLe,
      visaPar: null,
      visaLe: null,
      avis: null,
      motivation: null,
    };
  }

  /* ------------------------------ Organigramme ------------------------------ */

  /** Toutes les structures, avec leur niveau, le poste de responsable et qui l'occupe. */
  async listeStructures() {
    const [liste, responsables] = await Promise.all([
      this.structures.find(),
      this.structures.query<
        {
          id: number;
          nom: string;
          genre: string | null;
          structureId: number | null;
        }[]
      >(
        // (et ceux dont le départ a rendu le poste vacant : on dit pourquoi, 29/12/2026)
        `SELECT a.id, a."nomComplet" AS nom, coalesce(a.donnees->>'GENRE', a.donnees->>'SEXE') AS genre, a."structureId"
           FROM agent_recense a
          WHERE a.id IN (SELECT "responsableId" FROM structure WHERE "responsableId" IS NOT NULL
                         UNION SELECT ("ancienResponsable"->>'agentId')::int FROM structure WHERE "ancienResponsable" IS NOT NULL)`,
      ),
    ]);
    const noms = new Map(responsables.map((r) => [r.id, r]));
    const parId = new Map(liste.map((s) => [s.id, s]));
    const partie = (s: Structure) =>
      s.ancienResponsable && noms.get(s.ancienResponsable.agentId);
    liste.sort(parPreseance);
    // Seulement ce que lisent l'organigramme et les listes de choix (3 000 structures et plus)
    return liste.map((s) => ({
      id: s.id,
      type: s.type,
      sigle: s.sigle,
      nom: s.nom,
      parentId: s.parentId,
      departementId: s.departementId,
      cycle: s.cycle,
      typeLocalite: s.typeLocalite,
      localite: s.localite,
      quartier: s.quartier,
      adresse: s.adresse,
      actif: s.actif,
      responsableInterim: s.responsableInterim,
      niveau: TYPES_STRUCTURE[s.type]?.niveau ?? null,
      // « Directrice de cabinet » quand le poste est tenu par une femme
      posteResponsable: titreSelonGenre(
        posteResponsable(s),
        s.responsableId ? noms.get(s.responsableId)?.genre : null,
      ),
      responsable: s.responsableId
        ? {
            id: s.responsableId,
            nom: noms.get(s.responsableId)?.nom ?? '?',
            femme: estUneFemme(noms.get(s.responsableId)?.genre),
          }
        : null,
      depart: departDuChef(
        s,
        partie(s),
        parId.get(partie(s)?.structureId ?? 0),
      ),
    }));
  }

  /**
   * Compte du responsable d'une structure (chef d'établissement, inspecteur, chef de service…) :
   * rôle « Responsable de structure », rattaché à sa structure. Le mot de passe provisoire et le
   * code personnel ne sont montrés qu'ici, à remettre à la personne.
   */
  async compteResponsable(
    u: UtilisateurConnecte,
    id: number,
    emailDonne?: string | null,
  ) {
    const s = await this.structures.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Structure introuvable');
    // (04/12/2026) Un poste de la DGRHAS n'est pas un « responsable de structure » : son compte a le
    // rôle de son poste (arrêté 8271), créé dans Administration › Droits › Les postes
    if (
      [
        'DGRHAS',
        'DIRECTION_DGRHAS',
        'SERVICE_DGRHAS',
        'BUREAU_DGRHAS',
      ].includes(s.type)
    )
      throw new BadRequestException(
        'Poste de la DGRHAS : créez son compte dans Administration › Droits par rubrique › « Un poste de la DGRHAS » (il y reçoit le rôle de son poste).',
      );
    if (!s.responsableId)
      throw new BadRequestException(
        'Désignez d’abord le responsable en poste.',
      );
    const [a] = await this.structures.query<
      { nom: string; mail: string | null }[]
    >(
      `SELECT "nomComplet" AS nom, donnees->>'MAIL' AS mail FROM agent_recense WHERE id = $1`,
      [s.responsableId],
    );
    if (!a) throw new BadRequestException('Fiche du responsable introuvable.');
    const email = (emailDonne || a.mail || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      throw new BadRequestException(
        'Indiquez l’adresse e-mail du responsable (elle sert d’identifiant).',
      );
    if (await this.users.exist({ where: { email } }))
      throw new BadRequestException(
        'Un compte existe déjà avec cette adresse : modifiez-le dans Administration › Utilisateurs.',
      );
    const motDePasse = `${randomBytes(6).toString('base64url')}-${randomInt(100, 1000)}`;
    const code = nouveauCode();
    const compte = await this.users.save({
      email,
      nom: a.nom,
      initiales: null,
      role: 'STRUCTURE',
      departementId: s.departementId,
      structureId: s.id,
      actif: true,
      motDePasseHash: await bcrypt.hash(motDePasse, 10),
      codeChiffre: chiffrerCode(code),
      codeCreeLe: new Date(),
    });
    await this.journal.log(
      u,
      'CREATION_UTILISATEUR',
      'utilisateur',
      compte.id,
      {
        email,
        role: 'STRUCTURE',
        structure: s.sigle,
      },
    );
    return { email, nom: a.nom, motDePasse, code, structure: s.nom };
  }

  /**
   * Postes vacants dont une fiche rattachée à la structure porte déjà la fonction du chef : par
   * structure, le poste et les fiches proposées (une seule : on peut nommer sans hésiter ; plusieurs :
   * le DG choisit). Une personne déjà responsable ailleurs, ou sortie de la base, n'est pas proposée.
   */
  async responsablesProposes() {
    const lignes = await this.structures.query<
      {
        id: number;
        type: string;
        sigle: string;
        nom: string;
        cycle: string | null;
        departementId: number | null;
        agentId: number;
        agent: string;
        matricule: string | null;
        fonction: string;
      }[]
    >(
      `SELECT s.id, s.type, s.sigle, s.nom, s.cycle, s."departementId",
              a.id AS "agentId", a."nomComplet" AS agent, a.matricule,
              a.donnees->>'FONCTION_STRUCTURE' AS fonction
         FROM structure s
         JOIN agent_recense a ON a."structureId" = s.id
        WHERE s.actif AND s."responsableId" IS NULL AND a.retrait IS NULL
          AND coalesce(trim(a.donnees->>'FONCTION_STRUCTURE'), '') <> ''
          AND NOT EXISTS (SELECT 1 FROM structure x WHERE x."responsableId" = a.id)`,
    );
    const parStructure = new Map<
      number,
      {
        structureId: number;
        type: string;
        sigle: string;
        nom: string;
        departementId: number | null;
        poste: string;
        candidats: {
          agentId: number;
          nom: string;
          matricule: string | null;
          fonction: string;
        }[];
      }
    >();
    for (const l of lignes) {
      if (!estLaFonctionDuChef(l.fonction, l)) continue;
      const e = parStructure.get(l.id) ?? {
        structureId: l.id,
        type: l.type,
        sigle: l.sigle,
        nom: l.nom,
        departementId: l.departementId,
        poste: posteResponsable(l),
        candidats: [],
      };
      e.candidats.push({
        agentId: l.agentId,
        nom: l.agent,
        matricule: l.matricule,
        fonction: l.fonction,
      });
      parStructure.set(l.id, e);
    }
    const ordre = new Map(
      (await this.structures.find())
        .sort(parPreseance)
        .map((s, i) => [s.id, i]),
    );
    return [...parStructure.values()].sort(
      (a, b) =>
        (ordre.get(a.structureId) ?? 0) - (ordre.get(b.structureId) ?? 0),
    );
  }

  /**
   * Nomme les proposés sans hésitation (une seule fiche pour le poste), sur les structures données
   * (toutes s'il n'y en a pas). Chaque nomination passe par `nommerResponsable` : la fiche suit.
   */
  async nommerProposes(u: UtilisateurConnecte, structures: number[] | null) {
    const proposes = await this.responsablesProposes();
    const choisis = proposes.filter(
      (p) =>
        p.candidats.length === 1 &&
        (!structures || structures.includes(p.structureId)),
    );
    for (const p of choisis)
      await this.nommerResponsable(
        u,
        p.structureId,
        p.candidats[0].agentId,
        false,
      );
    return {
      nommes: choisis.length,
      aChoisir: proposes.filter(
        (p) =>
          p.candidats.length > 1 &&
          (!structures || structures.includes(p.structureId)),
      ).length,
    };
  }

  /**
   * Responsable en poste (ou intérim) ; vide : poste vacant. La fiche du personnel suit
   * (05/12/2026) : le titulaire reçoit la fonction du poste (« Directrice de cabinet ») dans
   * « Fonction dans la structure », et sa fiche est rattachée à la structure ; l'ancien titulaire
   * perd cette fonction. Un intérim garde sa fiche telle quelle (il a son propre poste). Le titulaire qui
   * dirigeait une autre structure y laisse son poste vacant (29/12/2026).
   */
  async nommerResponsable(
    u: UtilisateurConnecte,
    id: number,
    agentId: number | null,
    interim: boolean,
  ) {
    const r = await this.structures.manager.transaction(async (m) => {
      const s = await m.findOne(Structure, { where: { id } });
      if (!s) throw new NotFoundException('Structure introuvable');
      const titre = posteResponsable(s);
      const a = agentId
        ? await m.findOne(AgentRecense, { where: { id: agentId } })
        : null;
      if (agentId && !a)
        throw new BadRequestException(
          'Agent introuvable dans la base du personnel.',
        );
      if (a?.retrait)
        throw new BadRequestException(
          `La fiche de ${a.nomComplet} est sortie de la base (${a.retrait.motif}) : choisissez une autre personne.`,
        );
      const ancienId = s.responsableId;
      const ancienInterim = s.responsableInterim;
      s.responsableId = agentId || null;
      s.responsableInterim = !!agentId && interim;
      s.ancienResponsable = null;
      await m.save(Structure, s);

      const fiche: {
        fonction?: string;
        rattachee?: boolean;
        retiree?: string;
        /** Les postes qu'il laisse vacants en venant ici (« Directeur d'école, EP Exemple »). */
        laisses?: string[];
      } = {};
      const avant = {
        structureId: a?.structureId ?? null,
        fonction: a?.donnees?.FONCTION_STRUCTURE,
      };
      // L'ancien titulaire n'occupe plus le poste : sa fiche ne le dit plus
      if (ancienId && ancienId !== agentId && !ancienInterim) {
        const ancien = await m.findOne(AgentRecense, {
          where: { id: ancienId },
        });
        if (
          ancien &&
          estLaFonctionDuChef(ancien.donnees?.FONCTION_STRUCTURE, s)
        ) {
          const donnees = { ...ancien.donnees };
          delete donnees.FONCTION_STRUCTURE;
          ancien.donnees = donnees;
          ancien.modifiePar = SOURCE_RESPONSABLE;
          await m.save(AgentRecense, ancien);
          fiche.retiree = ancien.nomComplet;
        }
      }
      // Le titulaire : la fonction du poste (au féminin pour une femme), la structure, le lieu
      if (a && !interim) {
        const donnees = { ...a.donnees };
        // Ce qui est déjà écrit et dit la même chose est gardé (« DIRCAB », « Directrice »…)
        if (!estLaFonctionDuChef(donnees.FONCTION_STRUCTURE, s)) {
          donnees.FONCTION_STRUCTURE = titreSelonGenre(
            titre,
            donnees.GENRE ?? donnees.SEXE,
          );
          fiche.fonction = donnees.FONCTION_STRUCTURE as string;
        }
        if (a.structureId !== s.id) {
          a.structureId = s.id;
          donnees.LIEU_SERVICE = s.nom;
          if (s.departementId && a.departementId !== s.departementId) {
            const dep = await m.findOne(Departement, {
              where: { id: s.departementId },
            });
            if (dep) {
              a.departementId = dep.id;
              donnees.DEPARTEMENT = dep.code;
            }
          }
          fiche.rattachee = true;
        }
        if (fiche.fonction || fiche.rattachee) {
          a.donnees = donnees;
          a.modifiePar = SOURCE_RESPONSABLE;
          await m.save(AgentRecense, a);
        }
        await quitterSesAutresPostes(m, { id: a.id, ...avant }, s.id);
      }
      const poste = a
        ? titreSelonGenre(titre, a.donnees?.GENRE ?? a.donnees?.SEXE)
        : titre;
      return { s, titre, poste, nom: a?.nomComplet ?? null, fiche };
    });
    const laisses = agentId
      ? await signerLesDeparts(this.structures, { journal: this.journal, u }, [
          agentId,
        ])
      : [];
    if (laisses.length) r.fiche.laisses = laisses.map(posteEnClair);
    await this.journal.log(
      u,
      'STRUCTURE_RESPONSABLE',
      'structure',
      String(id),
      {
        sigle: r.s.sigle,
        poste: r.titre,
        responsable: r.nom,
        interim: r.s.responsableInterim,
        fiche: r.fiche,
      },
    );
    return { ok: true, poste: r.poste, fiche: r.fiche };
  }

  /** Structures du même niveau : même structure supérieure (ou, à la racine, même type et département). */
  private async freres(s: Structure) {
    const tous = await this.structures.find({
      where: s.parentId
        ? { parentId: s.parentId }
        : {
            parentId: IsNull(),
            type: s.type,
            departementId: s.departementId ?? IsNull(),
          },
    });
    return tous.sort(parPreseance);
  }

  /**
   * Monte ou descend une structure d'un rang parmi celles du même niveau (`sens`), ou la place à
   * une position donnée (`position`, à partir de 0 : glisser-déposer).
   */
  async deplacerStructure(
    u: UtilisateurConnecte,
    id: number,
    sens: 'haut' | 'bas' | null,
    position: number | null = null,
  ) {
    const s = await this.structures.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Structure introuvable');
    const freres = await this.freres(s);
    const i = freres.findIndex((x) => x.id === id);
    const j =
      position !== null
        ? Math.max(0, Math.min(freres.length - 1, position))
        : sens === 'haut'
          ? i - 1
          : i + 1;
    if (j < 0 || j >= freres.length)
      throw new BadRequestException(
        sens === 'haut'
          ? 'Elle est déjà en premier.'
          : 'Elle est déjà en dernier.',
      );
    freres.splice(j, 0, ...freres.splice(i, 1));
    // Rangs renumérotés 1, 2, 3… : l'ordre affiché reste stable
    for (const [k, x] of freres.entries())
      if (x.ordre !== k + 1)
        await this.structures.update(x.id, { ordre: k + 1 });
    await this.journal.log(u, 'STRUCTURE_DEPLACEE', 'structure', String(id), {
      sigle: s.sigle,
      sens: sens ?? `position ${j + 1}`,
    });
    return { ok: true };
  }

  /** Structures proposées sur le portail (voie hiérarchique seulement). */
  structuresPubliques() {
    return this.structures.find({
      where: {
        actif: true,
        type: In([
          'ETABLISSEMENT',
          'INSPECTION',
          'DDEPPSA',
          'SERVICE_DEPARTEMENTAL',
          'SERVICE',
          'BUREAU',
          'DIRECTION_CENTRALE',
          'DIRECTION_GENERALE',
          'INSPECTION_GENERALE',
          'ORGANISME_TUTELLE',
          'CABINET',
        ]),
      },
      select: ['id', 'type', 'sigle', 'nom', 'parentId', 'departementId'],
      order: { nom: 'ASC' },
    });
  }

  /**
   * Organisation de la DGRHAS pour le site public : la direction générale, ses directions,
   * services et bureaux (noms et sigles seulement, aucune personne), dans l'ordre des textes.
   */
  organisationDgrhas(): Promise<
    {
      id: number;
      type: string;
      sigle: string;
      nom: string;
      parentId: number | null;
    }[]
  > {
    return this.structures.query(
      `WITH RECURSIVE arbre AS (
         SELECT id, type, sigle, nom, "parentId", ordre FROM structure WHERE type = 'DGRHAS' AND actif
         UNION ALL
         SELECT s.id, s.type, s.sigle, s.nom, s."parentId", s.ordre
           FROM structure s JOIN arbre a ON s."parentId" = a.id
          WHERE s.actif AND s.type <> 'ETABLISSEMENT'
       )
       SELECT id, type, sigle, nom, "parentId" FROM arbre ORDER BY ordre, nom`,
    );
  }

  async enregistrerStructure(
    u: UtilisateurConnecte,
    id: number | null,
    dto: {
      type: string;
      nom: string;
      sigle?: string | null;
      parentId?: number | null;
      departementId?: number | null;
      cycle?: string | null;
      typeLocalite?: string | null;
      localite?: string | null;
      quartier?: string | null;
      adresse?: string | null;
      actif?: boolean;
    },
  ) {
    if (!TYPES_STRUCTURE[dto.type])
      throw new BadRequestException('Type de structure inconnu.');
    const nom = dto.nom?.replace(/\s+/g, ' ').trim();
    if (!nom) throw new BadRequestException('Écrivez le nom de la structure.');
    if (dto.parentId && dto.parentId === id)
      throw new BadRequestException(
        'Une structure ne peut pas être sa propre structure supérieure.',
      );
    const parent = dto.parentId
      ? await this.structures.findOne({ where: { id: dto.parentId } })
      : null;
    // Pas sous une structure qui dépend d'elle (la voie hiérarchique tournerait en rond)
    if (id && parent)
      for (let x: Structure | null = parent, k = 0; x && k < 20; k++) {
        if (x.id === id)
          throw new BadRequestException(
            'Impossible : cette structure dépend déjà de celle que vous déplacez.',
          );
        x = x.parentId
          ? await this.structures.findOne({ where: { id: x.parentId } })
          : null;
      }
    const ancienne = id
      ? await this.structures.findOneOrFail({ where: { id } })
      : null;
    const valeurs = {
      type: dto.type,
      nom,
      sigle: dto.sigle?.trim() || nom,
      parentId: parent?.id ?? null,
      // Le département se reprend de la structure supérieure s'il n'est pas donné
      departementId: dto.departementId ?? parent?.departementId ?? null,
      cycle: CYCLES_STRUCTURE[dto.cycle ?? ''] ? dto.cycle! : null,
      typeLocalite: TYPES_LOCALITE[dto.typeLocalite ?? '']
        ? dto.typeLocalite!
        : null,
      localite: dto.localite?.replace(/\s+/g, ' ').trim() || null,
      // (absents de la demande : on garde ce qu'a noté le recensement)
      ...(dto.quartier !== undefined
        ? { quartier: dto.quartier?.replace(/\s+/g, ' ').trim() || null }
        : {}),
      ...(dto.adresse !== undefined
        ? { adresse: dto.adresse?.replace(/\s+/g, ' ').trim() || null }
        : {}),
      actif: dto.actif ?? true,
    };
    // Une école dépend de l'inspection de son cycle : un CEG d'une ICEG, pas d'une IEPA (DG, 14/12/2026).
    // Seulement quand on change l'inspection ou le cycle : une autre correction reste possible.
    if (
      valeurs.type === 'ETABLISSEMENT' &&
      parent?.type === 'INSPECTION' &&
      !inspectionConvient(valeurs.cycle, parent.cycle) &&
      (!ancienne ||
        ancienne.parentId !== valeurs.parentId ||
        ancienne.cycle !== valeurs.cycle)
    )
      throw new BadRequestException(
        `${parent.sigle} ne gère pas les écoles ${duCycle(valeurs.cycle)} : rattachez cette école à une ${prefixeAttendu(valeurs.cycle)}.`,
      );
    // Inspection : le préfixe de son cycle se met tout seul (abonné). Si l'inspection préfixée existe
    // déjà dans le département, c'est la même : on le dit au lieu d'en faire un doublon (DG, 04/12/2026).
    if (
      valeurs.type === 'INSPECTION' &&
      valeurs.cycle &&
      (!ancienne ||
        ancienne.cycle !== valeurs.cycle ||
        ancienne.sigle !== valeurs.sigle)
    ) {
      const r = prefixerInspection(valeurs.sigle, valeurs.cycle, nom);
      if (r && 'conflit' in r)
        throw new BadRequestException(
          `« ${valeurs.sigle} » : ${r.conflit}. Corrigez le cycle ou le nom.`,
        );
      if (r) {
        const [{ n }] = await this.structures.query<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM structure WHERE type = 'INSPECTION' AND id <> $1
             AND "departementId" IS NOT DISTINCT FROM $2 AND upper(sigle) = upper($3)`,
          [id ?? 0, valeurs.departementId, r.sigle],
        );
        if (n)
          throw new BadRequestException(
            `${r.sigle} existe déjà dans ce département : c’est la même inspection. Fondez-la dedans avec « Inspections à fondre ».`,
          );
      }
    }
    // Rattachée ailleurs : à la fin des structures de son nouveau supérieur
    const nouveauRang =
      ancienne && ancienne.parentId !== valeurs.parentId
        ? (await this.freres({ ...ancienne, ...valeurs }))
            .filter((x) => x.id !== ancienne.id)
            .reduce((m, x) => Math.max(m, x.ordre), 0) + 1
        : null;
    const s = ancienne
      ? await this.structures.save({
          ...ancienne,
          ...valeurs,
          ...(nouveauRang !== null ? { ordre: nouveauRang } : {}),
        })
      : await this.structures.save({
          ...valeurs,
          // Nouvelle structure : à la fin de son niveau
          ordre:
            (await this.freres({ ...valeurs, id: 0 } as Structure)).reduce(
              (m, x) => Math.max(m, x.ordre),
              0,
            ) + 1,
        });
    // Ce qui a changé (DG, 08/11/2026), la structure supérieure par son sigle
    const sigleDe = async (pid: number | null | undefined) =>
      pid
        ? ((await this.structures.findOne({ where: { id: pid } }))?.sigle ??
          String(pid))
        : '';
    await this.journal.log(
      u,
      id ? 'STRUCTURE_MODIFIEE' : 'STRUCTURE_AJOUTEE',
      'structure',
      String(s.id),
      {
        type: s.type,
        sigle: s.sigle,
        nom: s.nom,
        ...(ancienne
          ? {
              changements: ecarts(
                { ...ancienne, parent: await sigleDe(ancienne.parentId) },
                { ...s, parent: await sigleDe(s.parentId) },
                {
                  nom: 'nom',
                  sigle: 'sigle',
                  type: 'niveau',
                  parent: 'structure supérieure',
                  departementId: 'département',
                  cycle: 'cycle',
                  typeLocalite: 'type de localité',
                  localite: 'localité',
                  actif: 'active',
                },
              ),
            }
          : {}),
      },
    );
    return s;
  }

  /**
   * Préfixe du cycle devant le nom de chaque inspection (IEPA, ICEG, ILZ, IP). `essai` : la liste
   * « avant → après », sans rien enregistrer. Ni le rattachement ni le personnel ne changent.
   * L'alphabétisation et les inspections sans cycle se fondent dans leur IEPA (inspectionsAFondre).
   */
  async prefixerInspections(u: UtilisateurConnecte, essai: boolean) {
    const [inspections, departements] = await Promise.all([
      this.structures.find({ where: { type: 'INSPECTION' } }),
      this.deps.find(),
    ]);
    const dep = new Map(departements.map((d) => [d.id, d.nom]));
    const changees: {
      id: number;
      departement: string | null;
      cycle: string;
      avant: string;
      apres: string;
      nomAvant: string;
      nomApres: string;
    }[] = [];
    const aVerifier: {
      id: number;
      departement: string | null;
      cycle: string;
      sigle: string;
      raison: string;
    }[] = [];
    let deja = 0;
    let alphabetisation = 0;
    let sansCycle = 0;
    for (const s of inspections.sort(parPreseance)) {
      if (!s.cycle) {
        sansCycle++;
        continue;
      }
      const r = prefixerInspection(s.sigle, s.cycle, s.nom);
      if (!r) {
        if (s.cycle === 'ALPHABETISATION') alphabetisation++;
        continue;
      }
      const departement = s.departementId
        ? (dep.get(s.departementId) ?? null)
        : null;
      if ('conflit' in r) {
        aVerifier.push({
          id: s.id,
          departement,
          cycle: s.cycle,
          sigle: s.sigle,
          raison: r.conflit,
        });
        continue;
      }
      if (r.sigle === s.sigle && r.nom === s.nom) {
        deja++;
        continue;
      }
      changees.push({
        id: s.id,
        departement,
        cycle: s.cycle,
        avant: s.sigle,
        apres: r.sigle,
        nomAvant: s.nom,
        nomApres: r.nom,
      });
    }
    if (!essai && changees.length) {
      await this.structures.manager.transaction(async (m) => {
        for (const c of changees)
          await m.update(Structure, c.id, { sigle: c.apres, nom: c.nomApres });
      });
      await this.journal.log(u, 'INSPECTIONS_PREFIXEES', 'structure', null, {
        inspections: changees.length,
        exemples: changees.slice(0, 5).map((c) => `${c.avant} → ${c.apres}`),
      });
    }
    return {
      essai,
      changees,
      aVerifier,
      deja,
      enAttente: { alphabetisation, sansCycle },
    };
  }

  /**
   * Structures à compléter (DG, 26/10/2026) : ce qui manque à une structure pour que les calculs et
   * le circuit des demandes marchent (cycle, inspection, département, structure supérieure, préfixe).
   * Une liste par problème ; l'organigramme ouvre directement la fiche à corriger.
   */
  async structuresACompleter() {
    const [liste, departements] = await Promise.all([
      this.structures.find({ where: { actif: true } }),
      this.deps.find(),
    ]);
    const dep = new Map(departements.map((d) => [d.id, d.nom]));
    const parId = new Map(liste.map((s) => [s.id, s]));
    const groupes: {
      code: string;
      libelle: string;
      aide: string;
      test: (s: Structure) => boolean;
    }[] = [
      {
        code: 'INSPECTION_SANS_CYCLE',
        libelle: 'Inspections sans cycle',
        aide: 'C’est la même que l’inspection du même nom (« Abala » = « IEPA Abala », DG, 04/12/2026) : fondez-la avec « Inspections à fondre ».',
        test: (s) => s.type === 'INSPECTION' && !s.cycle,
      },
      {
        code: 'ECOLE_SANS_CYCLE',
        libelle: 'Écoles sans cycle',
        aide: 'Sans cycle, le besoin en enseignants de l’école ne se calcule pas.',
        test: (s) => s.type === 'ETABLISSEMENT' && !s.cycle,
      },
      {
        code: 'ECOLE_INSPECTION_AUTRE_CYCLE',
        libelle: 'Écoles rattachées à l’inspection d’un autre cycle',
        aide: 'Un CEG dépend d’une ICEG, un lycée d’une ILZ, une école préscolaire d’une IP, pas d’une IEPA (DG, 14/12/2026) : corrigez-les en série dans Structures et besoins › Écoles sous une autre inspection.',
        test: (s) => {
          const p = s.parentId ? parId.get(s.parentId) : undefined;
          return (
            s.type === 'ETABLISSEMENT' &&
            p?.type === 'INSPECTION' &&
            !inspectionConvient(s.cycle, p.cycle)
          );
        },
      },
      {
        code: 'ECOLE_SANS_INSPECTION',
        libelle: 'Écoles sans inspection',
        aide: 'Leurs demandes passent directement au DDEPPSA, sans l’avis de l’inspection.',
        test: (s) => s.type === 'ETABLISSEMENT' && !s.parentId,
      },
      {
        code: 'INSPECTION_SANS_DDEPPSA',
        libelle: 'Inspections sans DDEPPSA',
        aide: 'Leur circuit s’arrête : rattachez-les à la DDEPPSA de leur département.',
        test: (s) => s.type === 'INSPECTION' && !s.parentId,
      },
      {
        code: 'SANS_DEPARTEMENT',
        libelle: 'Structures départementales sans département',
        aide: 'Elles n’apparaissent dans aucun département (listes, statistiques, besoins).',
        test: (s) =>
          [
            'DDEPPSA',
            'SERVICE_DEPARTEMENTAL',
            'INSPECTION',
            'ETABLISSEMENT',
          ].includes(s.type) && !s.departementId,
      },
      {
        code: 'SANS_SUPERIEURE',
        libelle: 'Directions, services et bureaux sans structure supérieure',
        aide: 'Une demande qui part de chez eux ne peut pas remonter.',
        test: (s) =>
          [
            'DIRECTION_CENTRALE',
            'SERVICE',
            'SERVICE_DEPARTEMENTAL',
            'BUREAU',
            'DIRECTION_DGRHAS',
            'SERVICE_DGRHAS',
            'BUREAU_DGRHAS',
          ].includes(s.type) && !s.parentId,
      },
      {
        code: 'PREFIXE_A_VERIFIER',
        libelle: 'Inspections dont le préfixe ne correspond pas au cycle',
        aide: 'Leur nom porte le préfixe d’un autre cycle (par exemple IEP pour une inspection du préscolaire) : le cycle ou le nom est faux.',
        test: (s) => {
          const r =
            s.type === 'INSPECTION'
              ? prefixerInspection(s.sigle, s.cycle, s.nom)
              : null;
          return !!r && 'conflit' in r;
        },
      },
    ];
    liste.sort(parPreseance);
    return groupes
      .map((g) => {
        const toutes = liste.filter(g.test);
        return {
          code: g.code,
          libelle: g.libelle,
          aide: g.aide,
          total: toutes.length,
          structures: toutes.slice(0, 300).map((s) => ({
            id: s.id,
            sigle: s.sigle,
            type: s.type,
            departement: s.departementId
              ? (dep.get(s.departementId) ?? null)
              : null,
            superieure: s.parentId
              ? (parId.get(s.parentId)?.sigle ?? null)
              : null,
          })),
        };
      })
      .filter((g) => g.total > 0);
  }

  async supprimerStructure(u: UtilisateurConnecte, id: number) {
    if (await this.structures.exist({ where: { parentId: id } }))
      throw new BadRequestException(
        'Cette structure a des structures rattachées : déplacez-les ou désactivez-la.',
      );
    const [{ n }] = await this.structures.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM agent_recense WHERE "structureId" = $1`,
      [id],
    );
    if (n)
      throw new BadRequestException(
        `${n} agent(s) de la base du personnel y sont rattachés : désactivez-la plutôt.`,
      );
    if (await this.users.exist({ where: { structureId: id } }))
      throw new BadRequestException(
        'Des comptes sont rattachés à cette structure : désactivez-la plutôt.',
      );
    const s = await this.structures.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Structure introuvable');
    await this.structures.delete(id);
    await this.journal.log(u, 'STRUCTURE_SUPPRIMEE', 'structure', String(id), {
      sigle: s.sigle,
    });
    return { ok: true };
  }

  /* ------------------ Écoles sous l'inspection d'un autre cycle ------------------ */

  /**
   * Écoles rattachées à l'inspection d'un autre cycle (DG, 14/12/2026 : un CEG sous « IEPA
   * Madingo-Kayes »), par département et par cycle, avec les inspections de leur cycle où les mettre :
   * celles du département ; pour un lycée, les ILZ (par zone) de tout le pays. Proposée : celle qui
   * porte le même nom que l'inspection actuelle (« ICEG Madingo-Kayes »), sinon la seule du département.
   */
  async ecolesAutreInspection() {
    const [liste, departements] = await Promise.all([
      this.structures.find({ where: { actif: true } }),
      this.deps.find(),
    ]);
    const dep = new Map(departements.map((d) => [d.id, d.nom]));
    const parId = new Map(liste.map((s) => [s.id, s]));
    const ecoles = liste.filter((s) => {
      const p = s.parentId ? parId.get(s.parentId) : undefined;
      return (
        s.type === 'ETABLISSEMENT' &&
        p?.type === 'INSPECTION' &&
        !inspectionConvient(s.cycle, p.cycle)
      );
    });
    const agents = new Map(
      (
        await this.structures.query<{ id: number; n: number }[]>(
          `SELECT "structureId" AS id, count(*)::int AS n FROM agent_recense
            WHERE "structureId" = ANY($1) GROUP BY 1`,
          [ecoles.map((s) => s.id)],
        )
      ).map((x) => [x.id, x.n]),
    );
    const enfants = new Map<number, number>();
    for (const s of liste)
      if (s.parentId && s.type === 'ETABLISSEMENT')
        enfants.set(s.parentId, (enfants.get(s.parentId) ?? 0) + 1);
    const groupes = new Map<string, Structure[]>();
    for (const s of ecoles) {
      const k = `${s.departementId ?? ''}|${s.cycle}`;
      groupes.set(k, [...(groupes.get(k) ?? []), s]);
    }
    return [...groupes.values()]
      .map((g) => {
        const { departementId, cycle } = g[0];
        const cycleInsp = cycleInspectionDe(cycle);
        const inspections = liste
          .filter(
            (i) =>
              i.type === 'INSPECTION' &&
              i.cycle === cycleInsp &&
              (i.departementId === departementId || cycle === 'LYCEE'),
          )
          .sort(
            (a, b) =>
              Number(b.departementId === departementId) -
                Number(a.departementId === departementId) ||
              a.sigle.localeCompare(b.sigle, 'fr'),
          );
        const memeDep = inspections.filter(
          (i) => i.departementId === departementId,
        );
        const proposee = (s: Structure) => {
          const actuelle = parId.get(s.parentId!)!;
          const nom = nomPropreInspection(actuelle.sigle);
          return (
            memeDep.find((i) => nomPropreInspection(i.sigle) === nom)?.id ??
            (memeDep.length === 1 ? memeDep[0].id : null)
          );
        };
        return {
          departementId,
          departement: departementId ? (dep.get(departementId) ?? null) : null,
          // Pour créer l'inspection qui manque, sous la DDEPPSA du département
          ddeppsaId:
            liste.find(
              (x) => x.type === 'DDEPPSA' && x.departementId === departementId,
            )?.id ?? null,
          cycle,
          cycleLibelle: CYCLES_STRUCTURE[cycle ?? ''] ?? cycle,
          prefixe: prefixeAttendu(cycle),
          inspections: inspections.map((i) => ({
            id: i.id,
            sigle: i.sigle,
            departement: i.departementId
              ? (dep.get(i.departementId) ?? null)
              : null,
            memeDepartement: i.departementId === departementId,
            ecoles: enfants.get(i.id) ?? 0,
          })),
          ecoles: g
            .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
            .map((s) => ({
              id: s.id,
              nom: s.nom,
              localite: s.localite,
              inspection: parId.get(s.parentId!)!.sigle,
              agents: agents.get(s.id) ?? 0,
              proposee: proposee(s),
            })),
        };
      })
      .sort(
        (a, b) =>
          (a.departement ?? '~').localeCompare(b.departement ?? '~', 'fr') ||
          (a.cycle ?? '').localeCompare(b.cycle ?? '', 'fr'),
      );
  }

  /**
   * Rattache des écoles à l'inspection de leur cycle (DG, 14/12/2026). Les fiches du personnel de
   * ces écoles prennent le nom de la nouvelle inspection (rubrique Inspection).
   */
  async rattacherEcoles(
    u: UtilisateurConnecte,
    ids: number[],
    inspectionId: number,
  ) {
    const insp = await this.structures.findOne({
      where: { id: inspectionId, type: 'INSPECTION' },
    });
    if (!insp) throw new BadRequestException('Inspection introuvable.');
    const ecoles = await this.structures.find({
      where: { id: In(ids), type: 'ETABLISSEMENT' },
    });
    if (!ecoles.length) throw new BadRequestException('Aucune école choisie.');
    for (const s of ecoles) {
      if (!inspectionConvient(s.cycle, insp.cycle))
        throw new BadRequestException(
          `${insp.sigle} ne gère pas ${s.nom} (école ${duCycle(s.cycle)}) : choisissez une ${prefixeAttendu(s.cycle)}.`,
        );
      // Une ILZ couvre une zone de plusieurs départements ; les autres restent dans le leur
      if (
        s.cycle !== 'LYCEE' &&
        s.departementId &&
        insp.departementId !== s.departementId
      )
        throw new BadRequestException(
          `${s.nom} et ${insp.sigle} ne sont pas dans le même département.`,
        );
    }
    const resultat = await this.structures.manager.transaction(async (m) => {
      const [{ max }] = await m.query<{ max: number | null }[]>(
        `SELECT max(ordre)::int AS max FROM structure WHERE "parentId" = $1`,
        [insp.id],
      );
      let ordre = max ?? 0;
      for (const s of ecoles)
        await m.update(Structure, s.id, { parentId: insp.id, ordre: ++ordre });
      const [{ n }] = await m.query<{ n: number }[]>(
        `WITH f AS (UPDATE agent_recense SET donnees = jsonb_set(donnees, '{INSPECTION}', to_jsonb($2::text))
          WHERE "structureId" = ANY($1) AND donnees ? 'INSPECTION' RETURNING 1)
         SELECT count(*)::int AS n FROM f`,
        [ecoles.map((s) => s.id), insp.nom],
      );
      return { ecoles: ecoles.length, fiches: n };
    });
    await this.journal.log(
      u,
      'ECOLES_RATTACHEES',
      'structure',
      String(insp.id),
      {
        inspection: insp.sigle,
        ecoles: ecoles.map((s) => ({
          nom: s.nom,
          avant: s.parentId,
        })),
        fiches: resultat.fiches,
      },
    );
    return { ...resultat, inspection: insp.sigle };
  }

  /* ------------------------- Inspections à fondre ------------------------- */

  /**
   * Inspections sans cycle et inspections de l'alphabétisation (DG, 04/12/2026) : « Abala doit se
   * fondre avec IEPA Abala, parce que c'est forcément la même chose ». Pour chacune, les inspections
   * du même département, la jumelle proposée d'abord (même nom propre, cycle de son préfixe, sinon
   * le primaire).
   */
  async inspectionsAFondre() {
    const [inspections, departements] = await Promise.all([
      this.structures.find({ where: { type: 'INSPECTION' } }),
      this.deps.find(),
    ]);
    const dep = new Map(departements.map((d) => [d.id, d.nom]));
    const ids = inspections.map((s) => s.id);
    const compter = async (sql: string) =>
      new Map(
        (
          await this.structures.query<{ id: number; n: number }[]>(sql, [ids])
        ).map((r) => [r.id, r.n]),
      );
    const [ecoles, agents, comptes] = await Promise.all([
      compter(
        `SELECT "parentId" AS id, count(*)::int AS n FROM structure WHERE "parentId" = ANY($1) GROUP BY 1`,
      ),
      compter(
        `SELECT "structureId" AS id, count(*)::int AS n FROM agent_recense WHERE "structureId" = ANY($1) GROUP BY 1`,
      ),
      compter(
        `SELECT "structureId" AS id, count(*)::int AS n FROM utilisateur WHERE "structureId" = ANY($1) GROUP BY 1`,
      ),
    ]);
    const compact = (t: string) =>
      t
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    // Nom propre, avec et sans la précision entre parenthèses (« Bouenza 1 (Madingou) »)
    const cles = (s: Structure) => {
      const k = new Set<string>();
      for (const t of [s.sigle, s.nom]) {
        const p = nomPropreInspection(t ?? '');
        if (!p) continue;
        k.add(compact(p));
        k.add(compact(p.replace(/\(.*?\)/g, '')));
      }
      k.delete('');
      return [...k];
    };
    const decrire = (s: Structure) => ({
      id: s.id,
      sigle: s.sigle,
      nom: s.nom,
      cycle: s.cycle,
      ecoles: ecoles.get(s.id) ?? 0,
      agents: agents.get(s.id) ?? 0,
      comptes: comptes.get(s.id) ?? 0,
    });
    const aFondre = inspections
      .filter((s) => !s.cycle || s.cycle === 'ALPHABETISATION')
      .sort(parPreseance);
    return aFondre.map((a) => {
      const vise = cycleDuPrefixe(a.sigle) ?? 'PRIMAIRE';
      const ka = cles(a);
      const candidates = inspections
        .filter(
          (b) =>
            b.id !== a.id &&
            b.departementId === a.departementId &&
            b.cycle &&
            b.cycle !== 'ALPHABETISATION',
        )
        .map((b) => {
          const kb = cles(b);
          const meme = ka.some((x) => kb.includes(x));
          const proche =
            !meme &&
            ka.some((x) =>
              kb.some(
                (y) =>
                  Math.min(x.length, y.length) >= 3 &&
                  (x.startsWith(y) || y.startsWith(x)),
              ),
            );
          return { b, meme, proche, bonCycle: b.cycle === vise };
        })
        .sort(
          (x, y) =>
            Number(y.meme) - Number(x.meme) ||
            Number(y.proche) - Number(x.proche) ||
            Number(y.bonCycle) - Number(x.bonCycle) ||
            x.b.sigle.localeCompare(y.b.sigle, 'fr'),
        );
      const memes = candidates.filter((c) => c.meme);
      const proposee =
        memes.filter((c) => c.bonCycle).length === 1
          ? memes.find((c) => c.bonCycle)!.b.id
          : memes.length === 1
            ? memes[0].b.id
            : null;
      return {
        ...decrire(a),
        departement: a.departementId
          ? (dep.get(a.departementId) ?? null)
          : null,
        cycleVise: vise,
        proposee,
        candidates: candidates.map((c) => ({
          ...decrire(c.b),
          ressemblance: c.meme ? 'MEME_NOM' : c.proche ? 'PROCHE' : null,
        })),
      };
    });
  }

  /**
   * Fond l'inspection `id` dans `dansId` : ses écoles, ses agents, ses comptes, ses demandes
   * (circuit compris) et tout ce qui la désigne passent à l'autre ; son nom reste reconnu (anciens
   * noms) ; elle disparaît. `essai` : tout est fait puis annulé, pour les chiffres. Les deux sont du
   * même département, ou de l'ancien et du nouveau (« IEPA Ngabé 1 » du Pool dans l'IEPA Ngabé de la
   * Djoué-Léfini, 26/12/2026) : les écoles qui la suivent changent alors de département.
   */
  async fondreStructure(
    u: UtilisateurConnecte,
    id: number,
    dansId: number,
    essai: boolean,
  ) {
    if (id === dansId)
      throw new BadRequestException('Choisissez une autre inspection.');
    const [a, b] = await Promise.all([
      this.structures.findOne({ where: { id } }),
      this.structures.findOne({ where: { id: dansId } }),
    ]);
    if (!a || !b) throw new NotFoundException('Structure introuvable');
    if (a.type !== 'INSPECTION' || b.type !== 'INSPECTION')
      throw new BadRequestException(
        'Seules deux inspections peuvent être fondues.',
      );
    const autreDepartement = a.departementId !== b.departementId;
    if (autreDepartement) {
      const codes = new Map(
        (await this.deps.find()).map((d) => [d.id, d.code]),
      );
      const [de, vers] = [a, b].map((s) => codes.get(s.departementId!) ?? '');
      if (!departementsVoisins(de).includes(vers))
        throw new BadRequestException(
          'Les deux inspections ne sont pas du même département.',
        );
      if (a.cycle !== b.cycle)
        throw new BadRequestException(
          `${a.sigle} et ${b.sigle} n’ont pas le même cycle : choisissez l’inspection du même cycle.`,
        );
    }
    const LIBELLES: Record<string, string> = {
      agent_recense: 'fiches du personnel',
      structure: 'écoles et structures rattachées',
      utilisateur: 'comptes',
      demande_mutation: 'demandes de mutation',
      demande_prestation: 'demandes de prestation',
      alerte: 'alertes',
      cadre_organique: 'postes du cadre organique',
      emploi_du_temps: 'emplois du temps',
      semaine_presence: 'semaines de présence',
      constat_agent: 'constats du recensement (agents)',
      constat_ecole: 'constats du recensement (écoles)',
    };
    const libelle = (t: string) => LIBELLES[t] ?? t.replace(/_/g, ' ');
    const qr = this.structures.manager.connection.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    const compte = new Map<string, number>();
    const ajouter = (t: string, n: number) =>
      n && compte.set(t, (compte.get(t) ?? 0) + n);
    const maj = async (sql: string, p: unknown[]) =>
      ((await qr.query(sql, p)) as [unknown, number])[1] ?? 0;
    try {
      // Colonnes entières qui désignent une structure (structureId, structureOrigineId…)
      const colonnes = (await qr.query(
        `SELECT table_name, column_name, data_type FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND (column_name ~ '^structure[A-Za-z]*Id$' AND data_type = 'integer' AND table_name <> 'structure'
              OR column_name = 'circuit' AND data_type = 'jsonb'
              OR column_name = 'structures' AND data_type = 'jsonb'
              OR column_name = 'agent' AND data_type = 'jsonb')`,
      )) as { table_name: string; column_name: string; data_type: string }[];
      const siennes = (
        (await qr.query(
          `SELECT id FROM structure WHERE "parentId" = $1 AND actif`,
          [a.id],
        )) as { id: number }[]
      ).map((s) => s.id);
      ajouter(
        'structure',
        await maj(
          `UPDATE structure SET "parentId" = $2 WHERE "parentId" = $1`,
          [a.id, b.id],
        ),
      );
      if (autreDepartement) {
        // Les agents suivent leur école (déclencheur de la base) ; leur rubrique Inspection aussi
        await qr.query(
          `UPDATE structure SET "departementId" = $2 WHERE id = ANY($1::int[]) AND "departementId" = $3`,
          [siennes, b.departementId, a.departementId],
        );
        await qr.query(
          `UPDATE agent_recense SET donnees = jsonb_set(donnees, '{INSPECTION}', to_jsonb($2::text))
            WHERE "structureId" = ANY($1::int[]) AND donnees ? 'INSPECTION'`,
          [[...siennes, a.id], b.nom],
        );
      }
      for (const c of colonnes) {
        const t = `"${c.table_name}"`;
        const k = `"${c.column_name}"`;
        if (c.data_type === 'integer')
          ajouter(
            c.table_name,
            await maj(`UPDATE ${t} SET ${k} = $2 WHERE ${k} = $1`, [
              a.id,
              b.id,
            ]),
          );
        else if (c.column_name === 'circuit')
          // Étapes du circuit : l'inspection fondue devient l'autre (visas et dates gardés)
          ajouter(
            c.table_name,
            await maj(
              `UPDATE ${t} SET ${k} = (
                 SELECT jsonb_agg(CASE WHEN e->>'structureId' = $1::text
                   THEN e || jsonb_build_object('structureId', $2::int, 'sigle', $3::text, 'nom', $4::text)
                   ELSE e END ORDER BY o)
                 FROM jsonb_array_elements(${k}) WITH ORDINALITY AS x(e, o))
               WHERE jsonb_typeof(${k}) = 'array' AND ${k} @> jsonb_build_array(jsonb_build_object('structureId', $1::int))`,
              [a.id, b.id, b.sigle, b.nom],
            ),
          );
        else if (c.column_name === 'structures')
          ajouter(
            c.table_name,
            await maj(
              `UPDATE ${t} SET ${k} = (
                 SELECT coalesce(jsonb_agg(DISTINCT CASE WHEN v = $1::text THEN $2::int ELSE v::int END), '[]'::jsonb)
                 FROM jsonb_array_elements_text(${k}) AS v)
               WHERE jsonb_typeof(${k}) = 'array' AND ${k} @> jsonb_build_array($1::int)`,
              [a.id, b.id],
            ),
          );
        else
          // Fiche de l'agent recopiée dans la demande
          ajouter(
            c.table_name,
            await maj(
              `UPDATE ${t} SET ${k} = jsonb_set(${k}, '{structureId}', to_jsonb($2::int))
               WHERE jsonb_typeof(${k}) = 'object' AND ${k}->>'structureId' = $1::text`,
              [a.id, b.id],
            ),
          );
      }
      // L'autre garde le nom d'avant (fichiers, lieux de service écrits) et, s'il n'en a pas, le responsable
      await qr.query(
        `UPDATE structure SET
           "anciensNoms" = (SELECT coalesce(jsonb_agg(DISTINCT n), '[]'::jsonb) FROM (
               SELECT jsonb_array_elements_text(coalesce("anciensNoms", '[]'::jsonb)) AS n
               UNION SELECT unnest(ARRAY[$2::text, $3::text])
               UNION SELECT jsonb_array_elements_text($4::jsonb)) x
             WHERE n IS NOT NULL AND n <> '' AND n <> structure.nom AND n <> structure.sigle),
           "responsableId" = coalesce("responsableId", $5::int),
           "responsableInterim" = CASE WHEN "responsableId" IS NULL AND $5::int IS NOT NULL THEN $6::boolean ELSE "responsableInterim" END,
           "ancienResponsable" = CASE WHEN coalesce("responsableId", $5::int) IS NULL THEN coalesce("ancienResponsable", $7::jsonb) END
         WHERE id = $1`,
        [
          b.id,
          a.nom,
          a.sigle,
          JSON.stringify(a.anciensNoms ?? []),
          a.responsableId,
          a.responsableInterim,
          a.ancienResponsable && JSON.stringify(a.ancienResponsable),
        ],
      );
      await qr.query(`DELETE FROM structure WHERE id = $1`, [a.id]);
      if (essai) await qr.rollbackTransaction();
      else await qr.commitTransaction();
    } catch (e) {
      await qr.rollbackTransaction();
      const err = e as { code?: string; table?: string };
      if (err.code === '23505')
        throw new BadRequestException(
          `Fusion impossible : les deux inspections ont chacune une ligne pour la même chose dans « ${libelle(err.table ?? '')} ». Supprimez celle de ${a.sigle}, puis recommencez.`,
        );
      throw e;
    } finally {
      await qr.release();
    }
    const deplaces = [...compte.entries()]
      .map(([table, n]) => ({ table, libelle: libelle(table), n }))
      .sort((x, y) => y.n - x.n);
    if (!essai)
      await this.journal.log(u, 'STRUCTURE_FONDUE', 'structure', String(b.id), {
        fondue: { id: a.id, sigle: a.sigle, nom: a.nom },
        dans: b.sigle,
        deplaces: Object.fromEntries(compte),
      });
    return {
      essai,
      de: { id: a.id, sigle: a.sigle },
      dans: { id: b.id, sigle: b.sigle },
      deplaces,
    };
  }

  /** Inspection sans jumelle : elle devient l'IEPA de son nom (cycle primaire, préfixe). */
  async enIepa(u: UtilisateurConnecte, id: number) {
    const a = await this.structures.findOne({ where: { id } });
    if (!a || a.type !== 'INSPECTION')
      throw new NotFoundException('Inspection introuvable');
    if (a.cycle && a.cycle !== 'ALPHABETISATION')
      throw new BadRequestException('Cette inspection a déjà un cycle.');
    const r = prefixerInspection(a.sigle, 'PRIMAIRE', a.nom);
    if (!r || 'conflit' in r)
      throw new BadRequestException(
        `${a.sigle} porte le préfixe d’un autre cycle : fondez-la dans l’inspection de ce cycle.`,
      );
    const [{ n }] = await this.structures.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM structure WHERE type = 'INSPECTION' AND id <> $1
         AND "departementId" IS NOT DISTINCT FROM $2 AND upper(sigle) = upper($3)`,
      [a.id, a.departementId, r.sigle],
    );
    if (n)
      throw new BadRequestException(
        `${r.sigle} existe déjà dans ce département : fondez plutôt ${a.sigle} dedans.`,
      );
    await this.structures.update(a.id, {
      cycle: 'PRIMAIRE',
      sigle: r.sigle,
      nom: r.nom,
    });
    await this.journal.log(u, 'INSPECTION_EN_IEPA', 'structure', String(a.id), {
      avant: a.sigle,
      apres: r.sigle,
      cycleAvant: a.cycle,
    });
    return { id: a.id, sigle: r.sigle, nom: r.nom };
  }

  /* ------------------------------- Catalogue ------------------------------- */

  listeTypes(actifs = false) {
    return this.types.find({
      where: actifs ? { actif: true } : {},
      order: { ordre: 'ASC' },
    });
  }

  /**
   * « Circuits des prestations » : pour une prestation du module, le nom et les pièces sont ceux
   * que le module demande vraiment (definitions.ts), montrés sans être modifiables ici.
   */
  async typesPourReglage(actifs = false) {
    const defs = new Map(PRESTATIONS.map((p) => [p.code, p]));
    return (await this.listeTypes(actifs)).map((t) => {
      const d = defs.get(t.code);
      if (!d) return { ...t, module: false };
      return {
        ...t,
        module: true,
        numero: d.numero,
        libelle: d.libelle,
        acte: d.acte,
        famille: d.famille,
        pieces: d.pieces.map((x) => x.libelle),
        piecesModule: d.pieces.map((x) => ({
          libelle: x.libelle,
          obligatoire: !!x.obligatoire,
        })),
        niveauDecision: d.niveauDecision,
      };
    });
  }

  async modifierType(
    u: UtilisateurConnecte,
    code: string,
    dto: Partial<
      Pick<
        TypePrestation,
        | 'libelle'
        | 'pieces'
        | 'circuitExterne'
        | 'etapesInternes'
        | 'decision'
        | 'actif'
      >
    >,
  ) {
    const t = await this.types.findOne({ where: { code } });
    if (!t) throw new NotFoundException('Type de prestation introuvable');
    if (
      dto.decision &&
      !['LIEU_SERVICE', 'DDEPPSA', 'DGRHAS'].includes(dto.decision)
    )
      throw new BadRequestException('Niveau de décision invalide.');
    if (dto.etapesInternes) {
      const connues = new Set(
        (
          await this.structures.find({
            where: {
              type: In([
                'BUREAU_DGRHAS',
                'SERVICE_DGRHAS',
                'DIRECTION_DGRHAS',
                'DGRHAS',
              ]),
            },
          })
        ).map((s) => s.sigle),
      );
      const inconnues = dto.etapesInternes.filter((x) => !connues.has(x));
      if (inconnues.length)
        throw new BadRequestException(
          `Sigle(s) absent(s) de l’organigramme : ${inconnues.join(', ')}.`,
        );
    }
    // Le nom et les pièces d'une prestation du module se règlent dans le module, pas ici
    const duModule = PRESTATIONS.some((p) => p.code === code);
    const reglage = duModule
      ? { ...dto, libelle: undefined, pieces: undefined }
      : dto;
    Object.assign(t, {
      ...reglage,
      libelle: reglage.libelle?.trim() || t.libelle,
      pieces: reglage.pieces?.map((p) => p.trim()).filter(Boolean) ?? t.pieces,
    });
    await this.types.save(t);
    await this.journal.log(
      u,
      'TYPE_PRESTATION_MODIFIE',
      'type_prestation',
      code,
      { actif: t.actif, decision: t.decision },
    );
    return t;
  }

  /* ------------------------- Construction du circuit ------------------------- */

  /**
   * Circuit d'une demande : la voie hiérarchique depuis la structure de l'agent, puis, si
   * la DGRHAS décide, ses étapes internes. Une mutation à l'intérieur du département est
   * décidée par le DDEPPSA.
   */
  async construire(codeType: string, o: OrigineCircuit, papier = false) {
    const type = await this.types.findOne({ where: { code: codeType } });
    if (!type) throw new BadRequestException('Type de demande inconnu.');
    const memeDepartement =
      !!o.departementOrigineId &&
      o.departementOrigineId === o.departementSolliciteId;
    const decideur =
      type.decision === 'DGRHAS' &&
      memeDepartement &&
      type.code !== 'PERMUTATION'
        ? 'DDEPPSA'
        : type.decision === 'LIEU_SERVICE'
          ? 'LIEU_SERVICE'
          : type.decision;
    const arrivee = maintenant();
    const circuit: EtapeCircuit[] = [];

    // Voie hiérarchique : de la structure de l'agent jusqu'au DDEPPSA ou à la direction générale
    if (type.circuitExterne && !papier) {
      const vus = new Set<number>();
      let s = o.structureId
        ? await this.structures.findOne({ where: { id: o.structureId } })
        : null;
      while (s && !vus.has(s.id)) {
        vus.add(s.id);
        // Le bureau est trop bas : dans une direction, la demande entre par le chef de SERVICE,
        // puis le directeur, puis le directeur général (DG, 04/12/2026). Un agent d'un bureau
        // commence donc à son service ; un bureau sans parent reste sa seule étape.
        if (!BUREAUX.includes(s.type) || !s.parentId)
          circuit.push(this.etape('EXTERNE', s, null));
        // Jusqu'au DDEPPSA ou à la direction générale (pas au cabinet ni au ministère)
        if (
          s.type === 'DDEPPSA' ||
          (TYPES_STRUCTURE[s.type]?.niveau ?? 9) <= NIVEAU_FIN_CIRCUIT
        )
          break;
        // Décidée sur place : c'est le chef de la STRUCTURE qui signe (directeur d'école, chef
        // d'établissement, directeur), jamais un chef de service ou de bureau, qui transmet
        // seulement (DG, 01/12/2026). Un agent d'un service ou d'un bureau monte donc à sa direction.
        if (
          decideur === 'LIEU_SERVICE' &&
          ![
            'SERVICE',
            'SERVICE_DGRHAS',
            'SERVICE_DEPARTEMENTAL',
            'BUREAU',
            'BUREAU_DGRHAS',
          ].includes(s.type)
        )
          break;
        s = s.parentId
          ? await this.structures.findOne({ where: { id: s.parentId } })
          : null;
      }
      const centrale = circuit.some(
        (e) =>
          TYPES_STRUCTURE[e.type]?.perimetre === 'CENTRAL' ||
          TYPES_STRUCTURE[e.type]?.perimetre === 'POLITIQUE',
      );
      if (
        !centrale &&
        decideur !== 'LIEU_SERVICE' &&
        !circuit.some((e) => e.type === 'DDEPPSA')
      ) {
        const dd = o.departementOrigineId
          ? await this.structures.findOne({
              where: { type: 'DDEPPSA', departementId: o.departementOrigineId },
            })
          : null;
        if (dd) circuit.push(this.etape('EXTERNE', dd, null));
      }
    }
    if (decideur === 'DDEPPSA' && !circuit.some((e) => e.type === 'DDEPPSA')) {
      const dd = o.departementOrigineId
        ? await this.structures.findOne({
            where: { type: 'DDEPPSA', departementId: o.departementOrigineId },
          })
        : null;
      if (!dd)
        throw new BadRequestException(
          o.departementOrigineId
            ? 'Le département actuel choisi n’a pas encore de direction départementale (DDEPPSA) dans l’organigramme : la demande ne peut pas lui être envoyée. Signalez-le à la DGRHAS (Administration › Organigramme).'
            : 'Choisissez votre département actuel.',
        );
      circuit.push(this.etape('EXTERNE', dd, null));
    }
    if (decideur === 'DGRHAS')
      for (const s of await this.unitesInternes(type.etapesInternes))
        circuit.push(this.etape('INTERNE', s, null));
    if (!circuit.length)
      throw new BadRequestException(
        'Le circuit de cette demande est vide : vérifiez l’organigramme.',
      );
    circuit[0].arriveeLe = arrivee;
    return { circuit, decideur, etapeCourante: 0 };
  }

  /* ---------------------------- Qui peut agir ? ---------------------------- */

  /** Structures dont le compte voit les dossiers (la sienne, ou celles de son rôle). */
  /**
   * Structures dont le compte voit et traite les dossiers : les siennes, plus celles des
   * collègues absents qui lui ont donné délégation (jusqu'à la date de fin).
   */
  async structuresDe(u: UtilisateurConnecte): Promise<number[]> {
    const propres = await this.structuresPropres(u);
    const titulaires = await this.delegationsRecues(u.id);
    const autres: number[] = [];
    for (const t of titulaires)
      autres.push(...(await this.structuresPropres(this.profil(t))));
    return [...new Set([...propres, ...autres])];
  }

  /** Comptes absents qui ont donné délégation à ce compte, encore valable aujourd'hui. */
  async delegationsRecues(id: string) {
    const aujourdhui = new Date().toISOString().slice(0, 10);
    return (
      await this.users.find({ where: { delegueId: id, actif: true } })
    ).filter((t) => !!t.delegationFin && t.delegationFin >= aujourdhui);
  }

  private profil(t: Utilisateur): UtilisateurConnecte {
    return {
      id: t.id,
      email: t.email,
      nom: t.nom,
      initiales: t.initiales,
      role: t.role,
      departementId: t.departementId,
      structureId: t.structureId,
    };
  }

  private async structuresPropres(u: UtilisateurConnecte): Promise<number[]> {
    const compte = await this.users.findOne({ where: { id: u.id } });
    if (compte?.structureId) return [compte.structureId];
    if (u.role === 'DDEPPSA' && u.departementId)
      return (
        await this.structures.find({
          where: { type: 'DDEPPSA', departementId: u.departementId },
        })
      ).map((s) => s.id);
    const types = Object.entries(ROLE_PAR_TYPE)
      .filter(([, roles]) => roles.includes(u.role))
      .map(([t]) => t);
    if (u.role === 'ADMIN')
      return (await this.structures.find({ select: ['id'] })).map((s) => s.id);
    if (!types.length) return [];
    return (
      await this.structures.find({ where: { type: In(types) }, select: ['id'] })
    ).map((s) => s.id);
  }

  /**
   * Nom écrit sous le visa d'une étape : celui du compte, ou « X, par délégation de Y » quand il
   * vise pour un collègue absent (utilisé par le module des demandes de prestations).
   */
  async nomDuVisa(u: UtilisateurConnecte, structureId: number | null) {
    if (
      u.role === 'ADMIN' ||
      !structureId ||
      (await this.structuresPropres(u)).includes(structureId)
    )
      return u.nom;
    for (const t of await this.delegationsRecues(u.id))
      if ((await this.structuresPropres(this.profil(t))).includes(structureId))
        return `${u.nom}, par délégation de ${t.nom}`;
    return u.nom;
  }

  /** Le compte peut-il viser et donner son avis à l'étape en cours ? */
  async peutAgir(u: UtilisateurConnecte, d: DemandeMutation) {
    if (d.etapeCourante === null || !d.circuit || d.retiree || d.noteId)
      return false;
    const e = d.circuit[d.etapeCourante];
    if (u.role === 'ADMIN') return true;
    const mes = await this.structuresDe(u);
    return !!e.structureId && mes.includes(e.structureId);
  }

  /**
   * Avis porté sur papier (cachet et visa du formulaire) recopié par la DGRHAS : seulement
   * pour une étape externe dont la structure n'a pas de compte, ou un dossier papier.
   */
  async peutRecopier(u: UtilisateurConnecte, d: DemandeMutation) {
    if (d.etapeCourante === null || !d.circuit || d.retiree) return false;
    const e = d.circuit[d.etapeCourante];
    if (
      e.phase !== 'EXTERNE' ||
      ![
        'ADMIN',
        'AGENT',
        'CHEF_SERVICE',
        'DIRECTEUR',
        'BUREAU_ETUDES',
        'DG',
      ].includes(u.role)
    )
      return false;
    if (d.canal !== 'PORTAIL') return true;
    // Demande en ligne : seulement si personne ne peut viser à cette étape (aucun compte)
    return (await this.responsables(d)).mode === 'AUCUN';
  }

  /* --------------------------------- Agir --------------------------------- */

  /**
   * Visa et avis motivé à l'étape en cours. Favorable ou non, le dossier monte toujours :
   * la rétention est proscrite. À la dernière étape, c'est la décision.
   */
  async agir(
    u: UtilisateurConnecte,
    id: string,
    dto: {
      avis?: 'FAVORABLE' | 'REJET';
      decision?: 'ACCORDEE' | 'REJETEE' | 'EN_INSTANCE';
      motivation: string;
      surPapier?: boolean;
    },
  ) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d) throw new NotFoundException('Demande introuvable');
    if (d.noteId)
      throw new BadRequestException('Demande déjà dans une note validée.');
    if (d.retiree) throw new BadRequestException('Demande retirée.');
    if (d.etapeCourante === null || !d.circuit)
      throw new BadRequestException('La décision est déjà prise.');
    const papier = !!dto.surPapier;
    if (
      papier ? !(await this.peutRecopier(u, d)) : !(await this.peutAgir(u, d))
    )
      throw new ForbiddenException(
        'Ce n’est pas encore à vous de traiter ce dossier : il attend l’avis d’une autre structure.',
      );

    const motivation = dto.motivation?.trim();
    if (!motivation || motivation.length < 3)
      throw new BadRequestException(
        'La motivation est obligatoire, que l’avis soit favorable ou non.',
      );
    const circuit = [...d.circuit];
    const i = d.etapeCourante;
    const derniere = i === circuit.length - 1;
    const e = { ...circuit[i] };
    if (derniere) {
      if (
        !dto.decision ||
        !['ACCORDEE', 'REJETEE', 'EN_INSTANCE'].includes(dto.decision)
      )
        throw new BadRequestException(
          'Choisissez la décision : accordée, rejetée ou en instance.',
        );
    } else if (!dto.avis || !['FAVORABLE', 'REJET'].includes(dto.avis))
      throw new BadRequestException('Choisissez un avis : favorable ou rejet.');

    // Visé par délégation : on le note (« X, par délégation de Y »)
    let par = u.nom;
    if (
      !papier &&
      u.role !== 'ADMIN' &&
      e.structureId &&
      !(await this.structuresPropres(u)).includes(e.structureId)
    )
      for (const t of await this.delegationsRecues(u.id))
        if (
          (await this.structuresPropres(this.profil(t))).includes(e.structureId)
        ) {
          par = `${u.nom}, par délégation de ${t.nom}`;
          break;
        }
    e.visaPar = papier ? `${u.nom} (recopié du formulaire papier)` : par;
    e.visaLe = maintenant();
    e.avis = derniere
      ? dto.decision === 'ACCORDEE'
        ? 'FAVORABLE'
        : dto.decision === 'REJETEE'
          ? 'REJET'
          : null
      : dto.avis!;
    e.motivation = motivation;
    e.surPapier = papier || undefined;
    circuit[i] = e;

    const maj: Partial<DemandeMutation> = { circuit };
    // Compatibilité : avis DDEPPSA et DGRHAS (statistiques, fiche, notes)
    if (e.type === 'DDEPPSA' && e.avis)
      Object.assign(maj, {
        avisDdeppsa: e.avis === 'FAVORABLE' ? 'FAVORABLE' : 'DEFAVORABLE',
        avisDdeppsaCommentaire: motivation,
        avisDdeppsaPar: e.visaPar,
      });
    if (e.type === 'DGRHAS' && e.avis)
      Object.assign(maj, {
        avisDgrhas: e.avis === 'FAVORABLE' ? 'FAVORABLE' : 'DEFAVORABLE',
        avisDgrhasCommentaire: motivation,
        avisDgrhasPar: e.visaPar,
      });

    let texteAlerte: string;
    let destinataires: number[];
    if (derniere) {
      Object.assign(maj, {
        decision: dto.decision,
        decisionMotivation: motivation,
        decisionPar: par,
        decisionLe: new Date(),
        etapeCourante: dto.decision === 'EN_INSTANCE' ? i : null,
        instructionMinistre:
          dto.decision === 'ACCORDEE'
            ? 'ACCORDEE'
            : dto.decision === 'REJETEE'
              ? 'REFUSEE'
              : null,
        instructionCommentaire: motivation,
        instructionPar: u.nom,
      });
      texteAlerte = `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : ${dto.decision === 'ACCORDEE' ? 'accordée' : dto.decision === 'REJETEE' ? 'rejetée' : 'mise en instance'} par ${e.sigle}.`;
      destinataires = circuit
        .map((x) => x.structureId)
        .filter((x): x is number => !!x);
    } else {
      circuit[i + 1] = { ...circuit[i + 1], arriveeLe: maintenant() };
      maj.etapeCourante = i + 1;
      texteAlerte = `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : ${e.sigle} a donné un avis ${e.avis === 'FAVORABLE' ? 'favorable' : 'de rejet'}. C’est à ${circuit[i + 1].sigle} de traiter.`;
      destinataires = [circuit[i + 1].structureId].filter(
        (x): x is number => !!x,
      );
    }
    await this.demandes.update(id, maj);
    await this.alerter(
      id,
      derniere ? 'DECISION' : 'A_TRAITER',
      texteAlerte,
      destinataires,
    );
    // Clôture : la réponse retourne au demandeur, c'est-à-dire au chef d'établissement qui a déposé
    // la demande et la remet à l'agent (DG, 27/10/2026). Une mutation accordée attend sa note de
    // service : l'alerte part quand la note signée est scannée.
    if (derniere && dto.decision !== 'EN_INSTANCE') {
      const type = d.typePrestation
        ? await this.types.findOne({ where: { code: d.typePrestation } })
        : null;
      const mutation =
        !!type?.motifMutation ||
        /^(MUTATION|PERMUTATION)/.test(d.typePrestation ?? 'MUTATION');
      const origine = [d.structureOrigineId, circuit[0]?.structureId].filter(
        (x): x is number => !!x,
      );
      if (origine.length && (dto.decision === 'REJETEE' || !mutation))
        await this.alerter(
          id,
          'CLOTURE',
          dto.decision === 'ACCORDEE'
            ? `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : accordée, dossier clos et archivé. ${type?.acte ? `L’acte (${type.acte.toLowerCase()})` : 'L’acte'} est prêt : imprimez-le depuis la demande et remettez-le à l’agent.`
            : `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : rejetée, dossier clos et archivé. Informez l’agent de la décision et de son motif : « ${motivation} ».`,
          origine,
        );
    }
    await this.journal.log(
      u,
      derniere ? 'DECISION_DEMANDE' : 'AVIS_CIRCUIT',
      'demande_mutation',
      id,
      {
        etape: e.sigle,
        avis: e.avis,
        decision: dto.decision ?? null,
        surPapier: papier,
      },
    );
    return { ok: true };
  }

  /**
   * Compléter le circuit en série, depuis la liste des demandes (DG, 07/11/2026) : pour les demandes
   * cochées, toutes les étapes restantes reçoivent le même avis (favorable ou défavorable) avec la
   * même motivation, puis, si on le demande, la décision finale (accordée ou rejetée). Chaque étape
   * porte « complété en série par … » ; tout est inscrit au journal, et le circuit est prévenu.
   * Les demandes déjà décidées, dans une note ou retirées sont laissées (et comptées).
   */
  async completerEnSerie(
    u: UtilisateurConnecte,
    o: {
      ids: string[];
      sens: 'FAVORABLE' | 'DEFAVORABLE';
      motivation: string;
      jusquaDecision: boolean;
    },
  ) {
    if (!['ADMIN', 'DG'].includes(u.role))
      throw new ForbiddenException('Réservé au DG.');
    if (o.sens !== 'FAVORABLE' && o.sens !== 'DEFAVORABLE')
      throw new BadRequestException('Choisissez : favorable ou défavorable.');
    const motivation = o.motivation?.trim();
    if (!motivation || motivation.length < 3)
      throw new BadRequestException('La motivation est obligatoire.');
    if (!o.ids?.length) throw new BadRequestException('Aucune demande cochée.');
    const favorable = o.sens === 'FAVORABLE';
    const bilan = { completees: 0, decidees: 0, laissees: [] as string[] };
    const alertes: {
      demandeId: string;
      type: string;
      texte: string;
      structures: number[];
    }[] = [];
    for (const d of await this.demandes.find({ where: { id: In(o.ids) } })) {
      if (d.retiree || d.noteId || !d.circuit || d.etapeCourante === null) {
        bilan.laissees.push(
          `${d.nomComplet} : ${d.retiree ? 'retirée' : d.noteId ? 'dans une note' : 'déjà décidée'}`,
        );
        continue;
      }
      const circuit = [...d.circuit];
      const derniere = circuit.length - 1;
      const fin = o.jusquaDecision ? derniere : derniere - 1;
      const visa = `${u.nom} (circuit complété en série)`;
      const maj: Partial<DemandeMutation> = {};
      for (let i = d.etapeCourante; i <= fin; i++) {
        const e = {
          ...circuit[i],
          visaPar: visa,
          visaLe: maintenant(),
          motivation,
        };
        e.avis = favorable ? 'FAVORABLE' : 'REJET';
        if (!e.arriveeLe) e.arriveeLe = maintenant();
        circuit[i] = e;
        if (e.type === 'DDEPPSA')
          Object.assign(maj, {
            avisDdeppsa: favorable ? 'FAVORABLE' : 'DEFAVORABLE',
            avisDdeppsaCommentaire: motivation,
            avisDdeppsaPar: visa,
          });
        if (e.type === 'DGRHAS')
          Object.assign(maj, {
            avisDgrhas: favorable ? 'FAVORABLE' : 'DEFAVORABLE',
            avisDgrhasCommentaire: motivation,
            avisDgrhasPar: visa,
          });
      }
      const decide = fin === derniere;
      if (decide) {
        const decision = favorable ? 'ACCORDEE' : 'REJETEE';
        Object.assign(maj, {
          decision,
          decisionMotivation: motivation,
          decisionPar: visa,
          decisionLe: new Date(),
          etapeCourante: null,
          instructionMinistre: favorable ? 'ACCORDEE' : 'REFUSEE',
          instructionCommentaire: motivation,
          instructionPar: u.nom,
        });
        bilan.decidees++;
      } else {
        // Arrêté avant la décision : la demande attend la dernière étape
        circuit[derniere] = { ...circuit[derniere], arriveeLe: maintenant() };
        maj.etapeCourante = derniere;
      }
      maj.circuit = circuit;
      await this.demandes.update(d.id, maj);
      // Alertes gardées pour un seul enregistrement à la fin (base distante : moins d'allers-retours)
      alertes.push({
        demandeId: d.id,
        type: decide ? 'DECISION' : 'A_TRAITER',
        texte: decide
          ? `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : circuit complété en série, ${favorable ? 'accordée' : 'rejetée'} (${u.nom}).`
          : `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : circuit complété en série (avis ${favorable ? 'favorables' : 'défavorables'}). C’est à ${circuit[derniere].sigle} de décider.`,
        structures: [
          ...new Set(
            circuit.map((x) => x.structureId).filter((x): x is number => !!x),
          ),
        ],
      });
      bilan.completees++;
    }
    for (let k = 0; k < alertes.length; k += 500)
      await this.alertes.save(alertes.slice(k, k + 500));
    await this.journal.log(
      u,
      'CIRCUIT_COMPLETE_EN_SERIE',
      'demande_mutation',
      null,
      {
        sens: o.sens,
        jusquaDecision: o.jusquaDecision,
        completees: bilan.completees,
        decidees: bilan.decidees,
        laissees: bilan.laissees.length,
        motivation,
      },
    );
    return bilan;
  }

  /** Une étape sans responsable (structure fermée…) : la DGRHAS la franchit en le justifiant. */
  async sauter(u: UtilisateurConnecte, id: string, motif: string) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d?.circuit || d.etapeCourante === null)
      throw new BadRequestException('Rien à franchir.');
    if (!['ADMIN', 'DG'].includes(u.role))
      throw new ForbiddenException('Réservé au DG.');
    const i = d.etapeCourante;
    if (i === d.circuit.length - 1)
      throw new BadRequestException(
        'La dernière étape est la décision : elle ne se franchit pas.',
      );
    if (!motif?.trim())
      throw new BadRequestException(
        'Écrivez pourquoi l’étape est franchie sans avis.',
      );
    const circuit = [...d.circuit];
    circuit[i] = {
      ...circuit[i],
      sautee: motif.trim(),
      visaLe: maintenant(),
      visaPar: u.nom,
    };
    circuit[i + 1] = { ...circuit[i + 1], arriveeLe: maintenant() };
    await this.demandes.update(id, { circuit, etapeCourante: i + 1 });
    await this.alerter(
      id,
      'A_TRAITER',
      `Demande n° ${d.numeroEnregistrement} (${d.nomComplet}) : c’est à ${circuit[i + 1].sigle} de traiter.`,
      [circuit[i + 1].structureId!].filter(Boolean),
    );
    await this.journal.log(u, 'ETAPE_FRANCHIE', 'demande_mutation', id, {
      etape: circuit[i].sigle,
      motif,
    });
    return { ok: true };
  }

  /* -------------------------- Alertes et instructions -------------------------- */

  async alerter(
    demandeId: string,
    type: string,
    texte: string,
    structures: number[],
  ) {
    await this.alertes.save({
      demandeId,
      type,
      texte,
      structures: [...new Set(structures)],
    });
  }

  /** À l'arrivée d'une demande : tout le circuit est prévenu, et la première étape doit traiter. */
  async alerterNouvelle(d: DemandeMutation) {
    const tous = (d.circuit ?? [])
      .map((e) => e.structureId)
      .filter((x): x is number => !!x);
    await this.alerter(
      d.id,
      'NOUVELLE',
      `Nouvelle demande n° ${d.numeroEnregistrement} : ${d.nomComplet} (${d.objet ?? 'mutation'}). Elle est chez ${d.circuit?.[0]?.sigle}.`,
      tous,
    );
  }

  async instruire(
    u: UtilisateurConnecte,
    id: string,
    texte: string,
    echeance: string | null,
  ) {
    const d = await this.demandes.findOne({ where: { id } });
    if (!d?.circuit || d.etapeCourante === null)
      throw new BadRequestException('Cette demande n’est plus en cours.');
    if (!texte?.trim()) throw new BadRequestException('Écrivez l’instruction.');
    // Seul un niveau au-dessus de l'étape en cours (ou le DG) donne une instruction
    const mes = await this.structuresDe(u);
    const rang = d.circuit.findIndex(
      (e, i) =>
        i > d.etapeCourante! && !!e.structureId && mes.includes(e.structureId),
    );
    if (rang < 0 && !['DG', 'ADMIN'].includes(u.role))
      throw new ForbiddenException(
        'Seul un supérieur dans le circuit peut donner une instruction.',
      );
    const de =
      rang >= 0
        ? d.circuit[rang].sigle
        : u.role === 'DG'
          ? 'DGRHAS'
          : 'Administration';
    const e = d.circuit[d.etapeCourante];
    await this.instructions.save({
      demandeId: id,
      etape: d.etapeCourante,
      texte: texte.trim(),
      echeance: echeance || null,
      par: u.nom,
      parStructure: de,
    });
    await this.alerter(
      id,
      'INSTRUCTION',
      `Instruction de ${de} pour ${e.sigle} : « ${texte.trim()} »${echeance ? ` (pour le ${echeance.split('-').reverse().join('/')})` : ''} — demande n° ${d.numeroEnregistrement} (${d.nomComplet}).`,
      [e.structureId!].filter(Boolean),
    );
    await this.journal.log(u, 'INSTRUCTION_DEMANDE', 'demande_mutation', id, {
      pour: e.sigle,
      echeance,
    });
    return { ok: true };
  }

  instructionsDe(id: string) {
    return this.instructions.find({
      where: { demandeId: id },
      order: { creeLe: 'DESC' },
    });
  }

  /* ------------------------------ Alertes ------------------------------ */

  /**
   * Alertes du compte : celles de ses structures (et de ses délégations). Une alerte plus
   * ancienne que le compte compte comme lue : un nouvel arrivant ne trouve pas des
   * centaines d'alertes passées « non lues ».
   * Liste par pages de 50 (de la plus récente à la plus ancienne) ; `avant` : suite.
   */
  /**
   * Alertes du compte, par pages de 50 ; `du` et `au` (AAAA-MM-JJ, inclus) limitent à une période
   * (cette semaine, ce mois… : DG, 27/10/2026).
   */
  async mesAlertes(
    u: UtilisateurConnecte,
    avant?: number,
    periode: { du?: string; au?: string } = {},
  ) {
    const date = (d?: string) =>
      d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
    const mes = await this.structuresDe(u);
    if (!mes.length) return { nonLues: 0, alertes: [], suite: false };
    const PAGE = 50;
    const lignes: (Alerte & { lue: boolean })[] = await this.alertes.query(
      `SELECT a.id, a."demandeId", a.type, a.texte, a.structures, a."creeLe",
              (l."alerteId" IS NOT NULL OR a."creeLe" < u."creeLe") AS lue
         FROM alerte a
         JOIN utilisateur u ON u.id = $2
    LEFT JOIN alerte_lue l ON l."alerteId" = a.id AND l."utilisateurId" = $2
        WHERE ${SQL_ALERTE_A_MOI}
          AND ($3::int IS NULL OR a.id < $3)
          AND ($4::date IS NULL OR a."creeLe" >= $4::date)
          AND ($5::date IS NULL OR a."creeLe" < $5::date + 1)
     ORDER BY a.id DESC
        LIMIT ${PAGE + 1}`,
      [mes, u.id, avant ?? null, date(periode.du), date(periode.au)],
    );
    const suite = lignes.length > PAGE;
    const page = lignes.slice(0, PAGE);
    // Une alerte raconte ce qui s'est passé ; on y joint où en est la demande aujourd'hui
    const demandes = new Map(
      (page.length
        ? await this.demandes.find({
            where: { id: In([...new Set(page.map((a) => a.demandeId))]) },
            select: ['id', 'retiree', 'decision', 'circuit', 'etapeCourante'],
          })
        : []
      ).map((d) => [d.id, d]),
    );
    // Alertes des demandes de prestations (module à part) : même suivi, autre page
    const absentes = [...new Set(page.map((a) => a.demandeId))].filter(
      (id) => !demandes.has(id),
    );
    const prestations = new Map(
      (absentes.length
        ? await this.prestations.find({
            where: { id: In(absentes) },
            select: ['id', 'retiree', 'decision', 'circuit', 'etapeCourante'],
          })
        : []
      ).map((d) => [d.id, d]),
    );
    const aujourdhui = (id: string) => {
      const d = demandes.get(id) ?? prestations.get(id);
      if (!d) return 'Demande supprimée';
      if (d.retiree) return 'Demande retirée';
      if (d.decision === 'ACCORDEE') return 'Accordée';
      if (d.decision === 'REJETEE') return 'Rejetée';
      if (d.decision === 'EN_INSTANCE') return 'Mise en instance';
      if (d.circuit && d.etapeCourante !== null)
        return `En cours : chez ${d.circuit[d.etapeCourante]?.sigle ?? '?'}`;
      return null;
    };
    return {
      nonLues: await this.nombreAlertesNonLues(u, mes),
      alertes: page.map((a) => ({
        ...a,
        lue: !!a.lue,
        aujourdhui: aujourdhui(a.demandeId),
        lien: prestations.has(a.demandeId)
          ? `/prestations/${a.demandeId}`
          : `/mutation/${a.demandeId}`,
      })),
      suite,
    };
  }

  /** Alertes non lues du compte (toutes, pas seulement la première page). */
  private async nombreAlertesNonLues(u: UtilisateurConnecte, mes: number[]) {
    if (!mes.length) return 0;
    const [r] = await this.alertes.query<{ n: number }[]>(
      `SELECT count(*)::int AS n
         FROM alerte a
         JOIN utilisateur u ON u.id = $2
        WHERE ${SQL_ALERTE_A_MOI}
          AND a."creeLe" >= u."creeLe"
          AND NOT EXISTS (SELECT 1 FROM alerte_lue l
                           WHERE l."alerteId" = a.id AND l."utilisateurId" = $2)`,
      [mes, u.id],
    );
    return r?.n ?? 0;
  }

  /** Marque comme lues ces alertes, ou toutes celles du compte (`tout`). */
  async marquerLues(u: UtilisateurConnecte, ids: number[], tout = false) {
    const mes = await this.structuresDe(u);
    if (!mes.length || (!tout && !ids.length)) return { ok: true };
    // Seulement ses propres alertes, en une requête ; déjà lues : rien ne change
    await this.lues.query(
      `INSERT INTO alerte_lue ("alerteId", "utilisateurId")
       SELECT a.id, $2 FROM alerte a
        WHERE ${SQL_ALERTE_A_MOI} AND ($3::bool OR a.id = ANY($4::int[]))
       ON CONFLICT DO NOTHING`,
      [mes, u.id, tout, ids],
    );
    return { ok: true };
  }

  /* ------------------------- Dossiers à traiter ------------------------- */

  /**
   * Dossiers du compte, page par page : « à traiter » (l'étape en cours est chez lui) ou
   * « à suivre » (il intervient plus loin dans le circuit ; un dossier à traiter n'y est pas
   * répété). Du plus ancien au plus récent. Recherche (nom, n°, objet), filtres par type de
   * demande, par étape en cours et « en retard » (plus de 7 jours à l'étape).
   */
  async aTraiter(u: UtilisateurConnecte, f: FiltresDossiers = {}) {
    const mes = await this.structuresDe(u);
    const onglet = f.onglet === 'aSuivre' ? 'aSuivre' : 'aTraiter';
    const taille = Math.min(Math.max(f.taille ?? 50, 1), 100);
    const page = Math.max(f.page ?? 1, 1);
    const vide = {
      onglet,
      page,
      taille,
      total: 0,
      lignes: [],
      compte: { aTraiter: 0, aSuivre: 0, enRetard: 0 },
      filtres: { types: [], etapes: [] },
    };
    if (!mes.length) return vide;

    const params: unknown[] = [mes];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const conditions = [onglet === 'aTraiter' ? SQL_A_TRAITER : SQL_A_SUIVRE];
    const mots = (f.recherche ?? '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6);
    for (const m of mots)
      conditions.push(
        `lower(d."nomComplet" || ' ' || coalesce(d.objet, '') || ' ' || d."numeroEnregistrement") LIKE ${p(`%${m.replace(/[\\%_]/g, '\\$&')}%`)}`,
      );
    // Choix des filtres : sur l'onglet et la recherche, sans les filtres eux-mêmes
    const filtresSeuls = [...conditions];
    const paramsFiltres = [...params];
    if (f.type) conditions.push(`d."typePrestation" = ${p(f.type)}`);
    if (f.etape) conditions.push(`${SQL_ETAPE} ->> 'sigle' = ${p(f.etape)}`);
    if (f.retard) conditions.push(SQL_EN_RETARD);
    const ou = conditions.join(' AND ');

    const [{ total }] = await this.demandes.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM demande_mutation d WHERE ${ou}`,
      params,
    );
    const lignes = await this.demandes.query<LigneDossier[]>(
      `SELECT d.id, d."numeroEnregistrement" AS numero, d."nomComplet", d.objet,
              d."typePrestation", d.canal, d.decision, d."etapeCourante",
              jsonb_array_length(d.circuit) AS etapes, ${SQL_ETAPE} AS etape
         FROM demande_mutation d
        WHERE ${ou}
     ORDER BY ${SQL_ARRIVEE} ASC NULLS LAST, d."numeroEnregistrement" ASC
        LIMIT ${taille} OFFSET ${(page - 1) * taille}`,
      params,
    );

    // Compteurs des onglets et choix des filtres (sur l'onglet, recherche comprise)
    const [compte] = await this.demandes.query<
      { aTraiter: number; aSuivre: number; enRetard: number }[]
    >(
      `SELECT count(*) FILTER (WHERE ${SQL_A_TRAITER})::int AS "aTraiter",
              count(*) FILTER (WHERE ${SQL_A_SUIVRE})::int AS "aSuivre",
              count(*) FILTER (WHERE ${SQL_A_TRAITER} AND ${SQL_EN_RETARD})::int AS "enRetard"
         FROM demande_mutation d WHERE ${SQL_EN_CIRCUIT}`,
      [mes],
    );
    const ouFiltres = filtresSeuls.join(' AND ');
    const types = await this.demandes.query<
      { code: string; libelle: string; n: number }[]
    >(
      `SELECT d."typePrestation" AS code, coalesce(t.libelle, d."typePrestation") AS libelle, count(*)::int AS n
         FROM demande_mutation d LEFT JOIN type_prestation t ON t.code = d."typePrestation"
        WHERE ${ouFiltres} AND d."typePrestation" IS NOT NULL
     GROUP BY 1, 2 ORDER BY 3 DESC`,
      paramsFiltres,
    );
    const etapes = await this.demandes.query<{ sigle: string; n: number }[]>(
      `SELECT ${SQL_ETAPE} ->> 'sigle' AS sigle, count(*)::int AS n
         FROM demande_mutation d WHERE ${ouFiltres}
     GROUP BY 1 ORDER BY 2 DESC`,
      paramsFiltres,
    );

    // Instructions en cours (la dernière donnée à l'étape actuelle), pour la page seulement
    const instr = lignes.length
      ? await this.instructions.find({
          where: { demandeId: In(lignes.map((d) => d.id)) },
          order: { creeLe: 'DESC' },
        })
      : [];
    return {
      onglet,
      page,
      taille,
      total,
      compte,
      filtres: { types, etapes: etapes.filter((e) => e.sigle) },
      lignes: lignes.map((d) => ({
        id: d.id,
        numero: d.numero,
        nomComplet: d.nomComplet,
        objet: d.objet,
        typePrestation: d.typePrestation,
        canal: d.canal,
        etape: {
          sigle: d.etape?.sigle,
          nom: d.etape?.nom,
          phase: d.etape?.phase,
        },
        rang: d.etapeCourante + 1,
        etapes: d.etapes,
        arriveeLe: d.etape?.arriveeLe ?? null,
        depuis: joursDepuis(d.etape?.arriveeLe),
        decision: d.decision,
        instruction:
          instr.find(
            (x) => x.demandeId === d.id && x.etape === d.etapeCourante,
          ) ?? null,
      })),
    };
  }

  /** Compteurs du menu : dossiers à traiter et alertes non lues (calculés en base). */
  async compteur(u: UtilisateurConnecte) {
    const mes = await this.structuresDe(u);
    if (!mes.length) return { aTraiter: 0, alertes: 0 };
    const [r] = await this.demandes.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM demande_mutation d WHERE ${SQL_A_TRAITER}`,
      [mes],
    );
    return {
      aTraiter: r?.n ?? 0,
      alertes: await this.nombreAlertesNonLues(u, mes),
    };
  }

  /**
   * Tableau de bord des comptes du circuit (DDEPPSA, cabinet, secrétariat…) : leurs dossiers
   * et les demandes où leurs structures interviennent. Sans structure : toutes les demandes.
   */
  async tableau(u: UtilisateurConnecte) {
    const mes = await this.structuresDe(u);
    const sigles = mes.length
      ? (await this.structures.find({ where: { id: In(mes) } }))
          .map((s) => s.sigle || s.nom)
          .sort()
      : [];
    const perimetre = mes.length
      ? `EXISTS (SELECT 1 FROM jsonb_array_elements(d.circuit) x WHERE (x ->> 'structureId')::int = ANY($1))`
      : 'TRUE';
    const [m] = await this.demandes.query<Record<string, number>[]>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE ${SQL_ETAT_ACCORDEE})::int AS accordees,
              count(*) FILTER (WHERE ${SQL_ETAT_REFUSEE})::int AS refusees,
              count(*) FILTER (WHERE d.decision = 'EN_INSTANCE')::int AS "enInstance",
              count(*) FILTER (WHERE NOT (${SQL_ETAT_ACCORDEE}) AND NOT (${SQL_ETAT_REFUSEE})
                                 AND d.decision IS DISTINCT FROM 'EN_INSTANCE')::int AS "enCours"
         FROM demande_mutation d WHERE NOT d.retiree AND ${perimetre}`,
      mes.length ? [mes] : [],
    );
    const dossiers = mes.length
      ? await this.aTraiter(u, { onglet: 'aTraiter', taille: 5 })
      : null;
    return {
      perimetre: mes.length
        ? { national: false, structures: sigles }
        : { national: true, structures: [] },
      dossiers: dossiers?.compte ?? { aTraiter: 0, aSuivre: 0, enRetard: 0 },
      plusAnciens: dossiers?.lignes ?? [],
      alertesNonLues: await this.nombreAlertesNonLues(u, mes),
      mutations: m,
    };
  }

  /** Comptes qui peuvent agir à l'étape en cours (pour l'afficher). */
  /**
   * Qui peut agir à l'étape en cours, et comment : comptes rattachés à la structure
   * (STRUCTURE), comptes du rôle sans structure (ROLE : ils peuvent agir à toutes les étapes
   * de ce type), ou personne (AUCUN : le dossier attend). Avec les délégations en cours.
   */
  async responsables(d: DemandeMutation): Promise<{
    mode: 'STRUCTURE' | 'ROLE' | 'AUCUN';
    noms: string[];
    delegations: string[];
  }> {
    const vide = { mode: 'AUCUN' as const, noms: [], delegations: [] };
    if (d.etapeCourante === null || !d.circuit) return vide;
    const e = d.circuit[d.etapeCourante];
    if (!e.structureId) return vide;
    const aujourdhui = new Date().toISOString().slice(0, 10);
    const delegations = async (liste: Utilisateur[]) => {
      const res: string[] = [];
      for (const x of liste)
        if (x.delegueId && x.delegationFin && x.delegationFin >= aujourdhui) {
          const dl = await this.users.findOne({ where: { id: x.delegueId } });
          if (dl)
            res.push(
              `${x.nom} est absent(e) : ${dl.nom} le (la) remplace jusqu’au ${x.delegationFin.split('-').reverse().join('/')}`,
            );
        }
      return res;
    };
    const direct = await this.users.find({
      where: { structureId: e.structureId, actif: true },
    });
    if (direct.length)
      return {
        mode: 'STRUCTURE',
        noms: direct.map((x) => x.nom),
        delegations: await delegations(direct),
      };
    if (e.type === 'DDEPPSA') {
      const s = await this.structures.findOne({ where: { id: e.structureId } });
      const dd = (
        await this.users.find({
          where: {
            role: 'DDEPPSA',
            departementId: s?.departementId ?? -1,
            actif: true,
          },
        })
      ).filter((x) => !x.structureId);
      return dd.length
        ? {
            mode: 'STRUCTURE',
            noms: dd.map((x) => x.nom),
            delegations: await delegations(dd),
          }
        : vide;
    }
    const roles = ROLE_PAR_TYPE[e.type];
    const parRole = roles
      ? (
          await this.users.find({ where: { role: In(roles), actif: true } })
        ).filter((x) => !x.structureId)
      : [];
    return parRole.length
      ? {
          mode: 'ROLE',
          noms: parRole.map((x) => x.nom),
          delegations: await delegations(parRole),
        }
      : vide;
  }
}
