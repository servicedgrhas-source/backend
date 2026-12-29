import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { voitToutLePays, type UtilisateurConnecte } from '../auth/auth';
import { parPreseance, posteResponsable } from '../circuit/catalogue';
import { ecolesGardees } from '../etablissements/ecole-gardee';
import { ETATS } from '../etablissements/etablissements.service';
import {
  chercher,
  noter,
  type Prepare,
  preparer,
} from '../common/recherche-souple';
import { JournalService } from '../core/core.service';
import { EtablissementsService } from '../etablissements/etablissements.service';
import { createHash } from 'crypto';
import type { PlageEnseignant, Structure } from '../entities';
import {
  EmploisDuTempsService,
  PAR_MATIERE,
} from '../etablissements/emplois-du-temps.service';
import {
  CAMPAGNE_OUVERTE_SQL,
  ConstatsTerrainService,
  heureDuConstat,
  PRESENCES_CONSTAT,
} from './constats-terrain.service';
import {
  auteurDe,
  type FicheDto,
  RecensementService,
  type RubriqueRefusee,
} from './recensement.service';
import { CarriereService } from './carriere.service';
import { demandeeSurLeTerrain, placer } from './configuration';
import { CATEGORIE } from '../nominations/categories';
import { postesLaisses, postesTenus } from './poste-du-chef';
import {
  A_LA_DISPOSITION,
  sqlALaDisposition,
  sqlAttendUnPoste,
  TYPES_DE_DISPOSITION,
} from './types-personnel';
import { SANS_OBJET_SANS_POSTE } from './valeurs';

/**
 * Recensement sur le terrain (DG, 21/11/2026) : les équipes partent avec des tablettes ou des
 * smartphones, école par école. Elles téléchargent le « paquet » d'une école (ses agents, ce qui
 * manque), complètent et corrigent sur une grille rapide (une ligne par agent, comme dans Excel),
 * même sans connexion, puis envoient. Rien n'est saisi deux fois : on part de nos bases.
 */

/** Les colonnes de la grille, dans l'ordre de la saisie (celles que la configuration a actives). */
/**
 * Les agents envoyés aux tablettes (DG, 22/11/2026 : le travail des recenseurs est effectif tout de
 * suite, le contrôle valide ou défait) : tous sauf les rejetés. Un agent ajouté par une équipe est
 * dans son école dès l'envoi, marqué « en contrôle » jusqu'à la décision du DG ; rejeté, il disparaît.
 */
/** Ce que garde l'index de recherche pour chaque agent (nom, école, naissance, genre, grade). */
const SELECT_INDEX = `SELECT a.id, a."nomComplet", a.statut, a.matricule, a."structureId", a."departementId",
              CASE WHEN ${sqlAttendUnPoste('a.donnees', 's.type')} THEN 'À la disposition de la ' || coalesce(nullif(s.sigle, ''), s.nom) ELSE s.nom END AS "structureNom",
              to_char(a."dateNaissance", 'YYYY-MM-DD') AS "dateNaissance",
              a.donnees->>'GENRE' AS genre, a.donnees->>'GRADE' AS grade
           FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId"`;
const SUR_LES_TABLETTES = `coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE'`;
/**
 * La liste d'une structure sur les tablettes : ceux qui y travaillent. Ceux qui y sont seulement
 * « à la disposition » (DDEPPSA ou DGRHAS faute d'école connue, ou retirés par une équipe) n'y
 * sont pas ; on les retrouve par leur nom (« Il travaille ici »). 15/12/2026.
 */
/**
 * Les unités d'une structure administrative dont les agents se recensent avec elle (17/12/2026 :
 * à la DGRHAS, ses directions, services et bureaux) : jamais une inspection, une école, un
 * organisme ou une direction centrale, qui se visitent pour eux-mêmes.
 */
const TYPES_UNITES_AGENTS = `('DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS', 'SERVICE', 'BUREAU', 'SERVICE_DEPARTEMENTAL')`;
/** Chaque structure (racine) et ses unités sur 4 niveaux : (id de l'unité, racine, profondeur). */
const unitesSql = (racines: string) => `RECURSIVE u AS (
    SELECT s.id, s.id AS racine, 0 AS n FROM structure s WHERE ${racines}
    UNION ALL
    SELECT t.id, u.racine, u.n + 1 FROM structure t JOIN u ON t."parentId" = u.id
     WHERE t.actif AND t.type IN ${TYPES_UNITES_AGENTS} AND u.n < 4
  )`;
/** Les colonnes ajoutées : l'unité de l'agent quand il n'est pas dans la structure elle-même. */
const UNITE_DE_L_AGENT = `CASE WHEN u.n > 0 THEN agent_recense."structureId" END AS "uniteId",
                  CASE WHEN u.n > 0 THEN (SELECT su.nom FROM structure su WHERE su.id = agent_recense."structureId") END AS unite`;
const PAS_A_LA_DISPOSITION = `NOT ${sqlALaDisposition('agent_recense.id', 'agent_recense."structureId"')}`;
/** Ligne de placement écrite par le recensement (lieu commence ainsi : pas compté par le placement automatique). */
/** Les papiers déjà photographiés de l'agent (le recenseur ne les reprend pas, 15/12/2026). */
// (l'acte d'un enfant compte aussi avec son numéro, « ACTE_NAISSANCE_ENFANT:2 », 18/12/2026)
const PIECES_PRISES = `coalesce((SELECT array_agg(DISTINCT x) FROM piece_recensement pr,
     LATERAL unnest(ARRAY[pr.type] || CASE WHEN pr.ligne IS NOT NULL THEN ARRAY[pr.type || ':' || pr.ligne] ELSE '{}'::text[] END) x
    WHERE pr."agentId" = agent_recense.id), '{}') AS "piecesPrises"`;

const LIEU_RECENSEMENT = 'Recensement · ';
const LIEU_DISPOSITION = `${LIEU_RECENSEMENT}à la disposition, dit sur place`;
/** « Relevé de ses fonctions » : sa mise à la disposition, dite avec ce retrait (`pf`), et où il attend. */
const DISPOSITION_DU_RETRAIT = `LEFT JOIN LATERAL (
  SELECT m.id, px.apres AS vers FROM modification_recensement m JOIN placement_fiche px ON px."agentId" = m."agentId"
   WHERE m."agentId" = pf."agentId" AND m.etat <> 'REJETEE' AND NOT m.proposition
     AND m.champs->'STATUT_ACTIVITE'->>'apres' = '${A_LA_DISPOSITION}'
     AND px.id > pf.id AND px.lieu = '${LIEU_DISPOSITION}' AND px.avant = pf.apres
   ORDER BY m.id DESC, px.id DESC LIMIT 1) d ON true`;
/** De quoi reconnaître une fiche au contrôle, à côté de celle à garder. */
export interface FicheASignaler {
  id: number;
  nomComplet: string;
  numeroFiche: string | null;
  statut: string;
  matricule: string | null;
  dateNaissance: string | null;
  lieuNaissance: string | null;
  specialite: string | null;
  ecole: string | null;
  statutLibelle?: string;
}
const FICHE_A_SIGNALER = (t: string) =>
  `jsonb_build_object('id', ${t}.id, 'nomComplet', ${t}."nomComplet", 'numeroFiche', ${t}."numeroFiche", 'statut', ${t}.statut, 'matricule', ${t}.matricule, 'dateNaissance', to_char(${t}."dateNaissance", 'YYYY-MM-DD'), 'lieuNaissance', ${t}.donnees->>'LIEU_NAISSANCE', 'specialite', ${t}.donnees->>'SPECIALITE', 'ecole', (SELECT se.nom FROM structure se WHERE se.id = ${t}."structureId"))`;
const EN_CONTROLE = `coalesce(contentieux->>'etat', 'CONFIRME') IN ('EN_COURS', 'CONTROLE')`;
/** Un texte de la fiche en majuscules, sans accents (pour reconnaître une fonction). */
const aPlat = (code: string) =>
  `upper(translate(coalesce(agent_recense.donnees->>'${code}', ''), 'àâäáéèêëíîïóôöúûüùçÀÂÄÁÉÈÊËÍÎÏÓÔÖÚÛÜÙÇ’''', 'aaaaeeeeiiiooouuuucAAAAEEEEIIIOOOUUUUC  '))`;
/**
 * Le rang de l'agent dans sa structure (DG, 14/12/2026 : « commencer par les directeurs, chefs de
 * service et chefs de bureau ») : 0 le responsable de la structure, 1 un directeur (ou chef
 * d'établissement, inspecteur), 2 un chef de service, 3 un chef de bureau, 4 les collaborateurs.
 * Celui qui y est « à la disposition » (28/12/2026) n'y dirige rien.
 */
export const RANG_DANS_LA_STRUCTURE = `(CASE WHEN agent_recense.donnees->>'STATUT_ACTIVITE' = '${A_LA_DISPOSITION}' THEN 4
  WHEN agent_recense.id = (SELECT "responsableId" FROM structure WHERE id = agent_recense."structureId") THEN 0
  ELSE (SELECT CASE
    WHEN r.x ~ 'CHEF(FE)? D[EU] BUREAU' THEN 3
    WHEN r.x ~ 'CHEF(FE)? D[EU] SERVICE' THEN 2
    WHEN r.x ~ '(^|[^A-Z])(DIRECTEUR|DIRECTRICE|PROVISEUR|PRINCIPAL|INSPECTEUR|INSPECTRICE|COORDONNATEUR|COORDONNATRICE|CHEF(FE)? D.(ETABLISSEMENT|INSPECTION|ECOLE))' THEN 1
    ELSE 4 END
  FROM (SELECT ${aPlat('FONCTION_STRUCTURE')} || ' | ' || ${aPlat('FONCTION')} AS x) r) END)`;
/** Le département où l'équipe trouve la structure : 0 pour l'administration centrale (sans département). */
export const ADMINISTRATION_CENTRALE = 0;
/** Le constat déjà fait pour l'agent, dans son école, pendant le recensement ouvert. */
const CONSTAT_DE_L_AGENT = `(SELECT jsonb_build_object('presence', k.presence, 'observation', k.observation, 'par', k.par, 'le', k.le)
     FROM constat_agent k WHERE k."agentId" = agent_recense.id AND k."structureId" = agent_recense."structureId"
      AND k."campagneId" = ${CAMPAGNE_OUVERTE_SQL}) AS constat`;

/**
 * Les rubriques du terrain viennent de la configuration de la fiche (18/12/2026) : toutes celles qui
 * ne se remplissent pas toutes seules, sauf celles que le DG retire (« Demandée sur le terrain »).
 */

/**
 * Rubriques sans type d'agent « obligatoire » que le terrain exige quand même (depuis le début du
 * recensement) ; les autres rubriques sans obligation sont facultatives, comme dans la fiche.
 */
export const EXIGEES_SUR_LE_TERRAIN = [
  'TELEPHONE_1',
  'FONCTION',
  'FONCTION_STRUCTURE',
  'ENFANTS',
  'CYCLE_DIPLOME',
];

/**
 * Toujours envoyées au téléphone, même si le DG ne les demande pas sur le terrain : elles y sont alors
 * seulement lues (le statut d'activité dit qui est « à la disposition », 28/12/2026).
 */
export const LUES_SUR_LE_TERRAIN = ['FONCTION_STRUCTURE', 'STATUT_ACTIVITE'];

export interface ModificationTerrain {
  /** Clé de la ligne sur la tablette (pour dire ce qui est passé). */
  cle: string;
  agentId?: number | null;
  statut?: string;
  donnees?: Record<string, unknown>;
  /** L'agent travaille dans cette école (rattachement). */
  structureId?: number | null;
  /** Ce que l'équipe constate : présent, absent ce jour, parti, inconnu ici. */
  presence?:
    | 'PRESENT'
    | 'ABSENT'
    | 'PARTI'
    | 'INCONNU'
    | 'DECEDE'
    | 'DOUBLON'
    | 'AUSSI_ICI'
    | null;
  /** L'école où l'équipe travaille (pour un signalement). */
  ecoleId?: number | null;
  observation?: string | null;
  /** Décédé : la date du décès, AAAA-MM-JJ (19/12/2026). */
  dateDeces?: string | null;
  /** Même personne qu'une autre ligne : la fiche à garder (celle où l'équipe a fusionné). */
  garderId?: number | null;
  /** Quand l'équipe a fait le constat (heure de l'appareil ; il peut partir bien plus tard). */
  constateLe?: string | null;
  /** « Ce n'est pas lui » : créer quand même, malgré un agent qui lui ressemble. */
  forcer?: boolean;
  /** Le temps passé sur l'agent depuis le dernier envoi (secondes, mesuré par la tablette). */
  dureeSecondes?: number | null;
  /**
   * L'unité où il travaille n'est pas sûre (protocole du 17/12/2026) : signalée au contrôle, avec
   * l'observation, plutôt que choisie au hasard.
   */
  aVerifier?: boolean;
  /** Ce qui n'est pas sûr, écrit par l'équipe. */
  noteAVerifier?: string | null;
  /**
   * Le bureau (direction, service…) où il travaille vraiment, choisi sur place parmi ceux de la
   * structure visitée (ou la structure elle-même) : il y est rangé tout de suite (17/12/2026).
   */
  uniteId?: number | null;
  /**
   * Il n'a plus de poste (relevé de ses fonctions…) et attend qu'on le réutilise (28/12/2026) : la
   * DGRHAS, ou la DDEPPSA, à la disposition de laquelle il est.
   */
  dispositionId?: number | null;
  /** Par type de pièce : les lignes du tableau (enfants, promotions…) qui restent (20/12/2026). */
  lignes?: FicheDto['lignes'];
}

/** Un agent de la base qui ressemble à celui que l'équipe veut créer. */
export interface Semblable {
  id: number;
  nomComplet: string;
  ecole: string | null;
  dateNaissance: string | null;
  matricule: string | null;
}

/**
 * Ce que l'équipe constate devant un agent. DOUBLON : la même personne écrite deux fois dans la base
 * (deux lignes au même nom dans l'école) ; un signalement que la DGRHAS règle dans « Doublons probables ».
 */
export const PRESENCES = PRESENCES_CONSTAT;

@Injectable()
export class TerrainService implements OnApplicationBootstrap {
  /** L'index de recherche des agents se prépare peu après le démarrage (la première recherche n'attend pas). */
  onApplicationBootstrap() {
    setTimeout(() => {
      this.reconstruction ??= this.construireIndex()
        .catch(() => undefined)
        .finally(() => (this.reconstruction = null));
    }, 20_000).unref?.();
  }

  constructor(
    private readonly ds: DataSource,
    private readonly rec: RecensementService,
    private readonly ecoles: EtablissementsService,
    private readonly journal: JournalService,
    private readonly constats: ConstatsTerrainService,
    private readonly edt: EmploisDuTempsService,
    private readonly carriere: CarriereService,
  ) {}

  /**
   * L'emploi du temps d'une école à remplir sur place, sans réseau (DG, 14/12/2026) : ses jours et
   * créneaux (ou ceux d'Administration › Paramètres), et les plages déjà notées de ses enseignants.
   */
  private edtDe(
    s: {
      type: string;
      cycle: string | null;
      reglagesEdt?: Structure['reglagesEdt'];
    },
    plages: Map<number, PlageEnseignant[]>,
  ) {
    // Une structure administrative a aussi ses jours et heures de travail (protocole du 17/12/2026),
    // sans cours ni plages d'enseignants
    const ecole = s.type === 'ETABLISSEMENT';
    const r = this.edt.reglages({
      cycle: s.cycle,
      reglagesEdt: s.reglagesEdt ?? null,
    });
    return {
      ...r,
      administratif: !ecole,
      parMatiere: ecole && PAR_MATIERE.includes(s.cycle ?? ''),
      plages: ecole ? Object.fromEntries(plages) : {},
    };
  }

  /**
   * L'organigramme sous chaque structure administrative : ses unités (directions, services,
   * bureaux… jamais les écoles), sur 4 niveaux au plus, avec leurs agents et ce que les équipes en
   * ont dit pendant ce recensement (existe, n'existe pas).
   */
  private async unitesDe(ids: number[]) {
    const m = new Map<
      number,
      {
        id: number;
        parentId: number;
        niveau: number;
        type: string;
        nom: string;
        sigle: string | null;
        agents: number;
        etat: string | null;
        poste: string;
      }[]
    >();
    if (!ids.length) return m;
    const lignes = await this.ds.query<
      {
        racine: number;
        id: number;
        parentId: number;
        niveau: number;
        type: string;
        nom: string;
        sigle: string | null;
        agents: number;
        etat: string | null;
        ordre: number;
      }[]
    >(
      `WITH RECURSIVE t AS (
         SELECT s.id, s."parentId", s."parentId" AS racine, 1 AS niveau
           FROM structure s WHERE s."parentId" = ANY($1) AND s.actif AND s.type <> 'ETABLISSEMENT'
         UNION ALL
         SELECT s.id, s."parentId", t.racine, t.niveau + 1
           FROM structure s JOIN t ON s."parentId" = t.id
          WHERE s.actif AND s.type <> 'ETABLISSEMENT' AND t.niveau < 4
       )
       SELECT t.racine, t.id, t."parentId", t.niveau, s.type, s.nom, nullif(s.sigle, s.nom) AS sigle,
              (SELECT count(*)::int FROM agent_recense a WHERE a."structureId" = s.id AND a.retrait IS NULL) AS agents,
              (SELECT c.etat FROM constat_ecole c WHERE c."structureId" = s.id AND c."campagneId" = ${CAMPAGNE_OUVERTE_SQL}) AS etat,
              s.ordre
         FROM t JOIN structure s ON s.id = t.id
        ORDER BY t.racine, t.niveau, s.nom`,
      [ids],
    );
    // Dans l'ordre de l'organigramme, comme dans Administration › Organigramme (le rang donné avec
    // « Monter / Descendre », puis la préséance, puis le sigle), niveau par niveau (18/12/2026)
    lignes.sort(
      (a, b) =>
        a.racine - b.racine ||
        a.niveau - b.niveau ||
        parPreseance(
          { ...a, sigle: a.sigle ?? '' },
          { ...b, sigle: b.sigle ?? '' },
        ),
    );
    for (const { racine, ordre: _o, ...u } of lignes) {
      void _o;
      const l = m.get(racine) ?? [];
      // (le titre de son chef : proposé à qui travaille dans ce bureau, 19/12/2026)
      if (l.length < 300) l.push({ ...u, poste: posteResponsable(u) });
      m.set(racine, l);
    }
    return m;
  }

  /**
   * Les unités qui manquent, envoyées par les équipes et pas encore créées par la DGRHAS
   * (18/12/2026) : elles restent dans l'organigramme du téléphone, « envoyée », au lieu de
   * disparaître jusqu'au contrôle.
   */
  private async unitesProposeesDe(
    racines: number[],
    unites: Map<number, { id: number }[]>,
  ) {
    type Proposee = {
      cle: string;
      nom: string;
      sigle: string | null;
      niveau: string;
      parent: string;
    };
    const m = new Map<number, Proposee[]>();
    if (!racines.length) return m;
    const lignes = await this.ds.query<
      {
        cle: string | null;
        nom: string;
        sigle: string | null;
        niveau: string;
        parentId: number | null;
        parentCle: string | null;
        utilisateurId: number | null;
      }[]
    >(
      `SELECT proposition->>'cle' AS cle, proposition->>'nom' AS nom, proposition->>'sigle' AS sigle,
              proposition->'unite'->>'niveau' AS niveau,
              (proposition->'unite'->>'parentId')::int AS "parentId",
              proposition->'unite'->>'parentCle' AS "parentCle", "utilisateurId"
         FROM constat_ecole
        WHERE "campagneId" = ${CAMPAGNE_OUVERTE_SQL} AND "structureId" IS NULL
          AND proposition->'unite' IS NOT NULL AND NOT traite
        ORDER BY id`,
    );
    for (const r of racines) {
      const ids = new Set([r, ...(unites.get(r) ?? []).map((u) => u.id)]);
      const prises = new Set<string>();
      const l: Proposee[] = [];
      // (une unité proposée sous une autre proposée : on la prend après celle du dessus)
      for (let k = 0; k < 5; k++)
        for (const x of lignes) {
          const cle = `${x.utilisateurId}:${x.cle}`;
          if (!x.cle || prises.has(cle)) continue;
          const sous = x.parentId
            ? ids.has(x.parentId)
            : !!x.parentCle && prises.has(`${x.utilisateurId}:${x.parentCle}`);
          if (!sous) continue;
          prises.add(cle);
          l.push({
            cle: x.cle,
            nom: x.nom,
            sigle: x.sigle,
            niveau: x.niveau,
            parent: x.parentId ? `id:${x.parentId}` : `cle:${x.parentCle}`,
          });
        }
      if (l.length) m.set(r, l);
    }
    return m;
  }

  /** Les plages déjà notées des enseignants de ces écoles, par école puis par agent. */
  private async plagesDe(ids: number[]) {
    const r = await this.ds.query<
      { agentId: number; structureId: number; plages: PlageEnseignant[] }[]
    >(
      `SELECT "agentId", "structureId", plages FROM horaire_agent
        WHERE "structureId" = ANY($1) AND jsonb_array_length(plages) > 0`,
      [ids],
    );
    const m = new Map<number, Map<number, PlageEnseignant[]>>();
    for (const x of r) {
      const g = m.get(x.structureId) ?? new Map<number, PlageEnseignant[]>();
      g.set(x.agentId, x.plages);
      m.set(x.structureId, g);
    }
    return m;
  }

  private readonly log = new Logger('Terrain');

  /** Index de recherche des agents (noms préparés), gardé deux minutes. */
  private index: {
    le: number;
    lignes: {
      id: number;
      nomComplet: string;
      statut: string;
      matricule: string | null;
      structureId: number | null;
      departementId: number | null;
      structureNom: string | null;
      dateNaissance: string | null;
      genre: string | null;
      grade: string | null;
      prepare: Prepare;
    }[];
    /** Première lettre (du son) de chaque mot → les fiches qui ont un mot qui commence ainsi. */
    parLettre: Map<string, number[]>;
  } | null = null;

  private reconstruction: Promise<void> | null = null;

  /** Les noms de tous les agents, préparés pour la recherche (sons, mots collés, première lettre). */
  private async construireIndex() {
    const lignes = await this.ds.query<
      {
        id: number;
        nomComplet: string;
        statut: string;
        matricule: string | null;
        structureId: number | null;
        departementId: number | null;
        structureNom: string | null;
        dateNaissance: string | null;
        genre: string | null;
        grade: string | null;
      }[]
    >(
      `${SELECT_INDEX} WHERE coalesce(a.contentieux->>'etat', 'CONFIRME') IN ('CONFIRME', 'EN_COURS', 'CONTROLE') AND a.retrait IS NULL`,
    );
    const prepares = lignes.map((l) => ({
      ...l,
      prepare: preparer(l.nomComplet),
    }));
    const parLettre = new Map<string, number[]>();
    prepares.forEach((l, i) => {
      for (const lettre of new Set(l.prepare.sons.map((m) => m[0]))) {
        // (jamais [...ancien, i] dans une boucle : beaucoup trop lent sur 70 000 fiches)
        const l = parLettre.get(lettre);
        if (l) l.push(i);
        else parLettre.set(lettre, [i]);
      }
    });
    this.index = { le: Date.now(), lignes: prepares, parLettre };
  }

  /**
   * Un agent vient d'être créé par une équipe : il entre TOUT DE SUITE dans l'index (sinon il n'y
   * serait qu'à la reconstruction suivante, jusqu'à 10 minutes : un 2e recenseur qui tape la même
   * personne entre-temps créerait un doublon).
   */
  private async ajouterALIndex(id: number) {
    if (!this.index) return;
    const [l] = await this.ds.query<
      {
        id: number;
        nomComplet: string;
        statut: string;
        matricule: string | null;
        structureId: number | null;
        departementId: number | null;
        structureNom: string | null;
        dateNaissance: string | null;
        genre: string | null;
        grade: string | null;
      }[]
    >(`${SELECT_INDEX} WHERE a.id = $1`, [id]);
    const index = this.index;
    if (!l || index.lignes.some((x) => x.id === id)) return;
    const i = index.lignes.length;
    const ligne = { ...l, prepare: preparer(l.nomComplet) };
    index.lignes.push(ligne);
    for (const lettre of new Set(ligne.prepare.sons.map((m) => m[0]))) {
      const g = index.parLettre.get(lettre);
      if (g) g.push(i);
      else index.parLettre.set(lettre, [i]);
    }
  }

  /**
   * Recherche intelligente d'un agent (DG, 22/11/2026) : on tape le nom comme on l'entend, dans
   * n'importe quel ordre, avec des fautes ; ou le début du matricule. Dans le périmètre du compte.
   */
  async rechercherAgents(u: UtilisateurConnecte, texte: string) {
    const q = (texte ?? '').trim().slice(0, 120);
    if (q.length < 2) return { lignes: [] };
    // L'index se refait en arrière-plan toutes les 10 minutes : une recherche n'attend jamais
    if (
      this.index &&
      Date.now() - this.index.le > 600_000 &&
      !this.reconstruction
    )
      this.reconstruction = this.construireIndex().finally(
        () => (this.reconstruction = null),
      );
    if (!this.index)
      await (this.reconstruction ??= this.construireIndex().finally(
        () => (this.reconstruction = null),
      ));
    const index = this.index!;
    const p = await this.rec.perimetre(u);
    const dedans = (l: {
      departementId: number | null;
      structureId: number | null;
    }) =>
      'tous' in p ||
      ('departementId' in p
        ? l.departementId === p.departementId
        : l.structureId !== null && p.structures.includes(l.structureId));
    // On ne compare que les fiches qui ont un mot commençant par la même lettre (en son) que le
    // mot tapé le plus rare : la première lettre est presque toujours juste ; 50 fois plus rapide
    const sons = preparer(q).sons.filter(
      (m) => m.length >= 2 && !/^\d+$/.test(m),
    );
    const listes = sons
      .map((m) => index.parLettre.get(m[0]) ?? [])
      .sort((a, b) => a.length - b.length);
    const candidates = listes.length
      ? listes[0].map((i) => index.lignes[i])
      : index.lignes;
    const permis = candidates.filter(dedans);
    const tousPermis = /\d/.test(q) ? index.lignes.filter(dedans) : permis;
    // Un matricule (ou son début) : la correspondance exacte d'abord
    const code = q.toUpperCase().replace(/\s+/g, '');
    const parMatricule =
      /\d/.test(code) && code.length >= 3
        ? tousPermis
            .filter((l) =>
              (l.matricule ?? '')
                .toUpperCase()
                .replace(/\s+/g, '')
                .startsWith(code),
            )
            .slice(0, 5)
            .map((l) => ({ item: l, note: 1 }))
        : [];
    const parNom = chercher(
      q,
      permis.map((l) => ({ item: l, prepare: l.prepare })),
      12,
    );
    const vus = new Set<number>();
    const trouves = [...parMatricule, ...parNom]
      .filter((x) => !vus.has(x.item.id) && !!vus.add(x.item.id))
      .slice(0, 12);
    // L'index peut avoir jusqu'à 10 minutes : une fiche supprimée ou fusionnée depuis n'est plus proposée
    const encore = await this.existent(trouves.map((x) => x.item.id));
    return {
      lignes: trouves
        .filter((x) => encore.has(x.item.id))
        .map(({ item, note }) => ({
          id: item.id,
          nomComplet: item.nomComplet,
          statut: item.statut,
          matricule: item.matricule,
          structureId: item.structureId,
          structureNom: item.structureNom,
          note: Math.round(note * 100),
        })),
    };
  }

  /**
   * Les agents de la base qui ressemblent à un nouvel agent (même recherche intelligente) : le nom
   * presque pareil, et la même date de naissance quand on la connaît des deux côtés.
   */
  async semblables(
    nom: string,
    naissance: string | null,
  ): Promise<Semblable[]> {
    if (nom.trim().length < 3) return [];
    if (!this.index) await this.construireIndex();
    const q = preparer(nom);
    const r: Semblable[] = [];
    for (const l of this.index!.lignes) {
      const note = noter(q, l.prepare);
      if (note < 0.85) continue;
      const memeDate =
        naissance && l.dateNaissance
          ? naissance.slice(0, 10) === l.dateNaissance
          : null;
      // Une date différente : une autre personne ; sans date, il faut un nom presque identique
      if (memeDate === false) continue;
      if (memeDate === null && note < 0.95) continue;
      r.push({
        id: l.id,
        nomComplet: l.nomComplet,
        ecole: l.structureNom,
        dateNaissance: l.dateNaissance,
        matricule: l.matricule,
      });
      if (r.length >= 10) break;
    }
    if (!r.length) return r;
    // L'index peut avoir jusqu'à 10 minutes : un agent rejeté (ou supprimé) depuis ne compte plus
    const encore = await this.existent(r.map((x) => x.id));
    return r.filter((x) => encore.has(x.id)).slice(0, 5);
  }

  /** Parmi ces fiches, celles qui existent encore (ni supprimées, ni fusionnées, ni rejetées). */
  private async existent(ids?: number[]): Promise<Set<number>> {
    if (ids && !ids.length) return new Set();
    return new Set(
      (
        await this.ds.query<{ id: number }[]>(
          `SELECT id FROM agent_recense WHERE ${ids ? 'id = ANY($1) AND ' : ''}${SUR_LES_TABLETTES}`,
          ids ? [ids] : [],
        )
      ).map((x) => x.id),
    );
  }

  /** L'appareil garde l'annuaire un jour : il part d'un index de moins de 10 minutes (27/12/2026). */
  private async indexDuJour() {
    if (!this.index || Date.now() - this.index.le > 600_000)
      await (this.reconstruction ??= this.construireIndex().finally(
        () => (this.reconstruction = null),
      ));
  }

  /**
   * L'annuaire d'un département, pour chercher un agent SANS réseau (DG, 22/11/2026 : un agent
   * enregistré dans une école mais qui travaille dans une autre) : nom, école, matricule, naissance.
   */
  async annuaire(u: UtilisateurConnecte, departementId: number) {
    await this.indexDuJour();
    const p = await this.rec.perimetre(u);
    if ('departementId' in p && p.departementId !== departementId)
      throw new ForbiddenException(
        'Ce département n’est pas dans votre périmètre.',
      );
    const permis = (l: { structureId: number | null }) =>
      !('structures' in p) ||
      (l.structureId !== null && p.structures.includes(l.structureId));
    return {
      departementId,
      le: new Date().toISOString(),
      // Lignes compactes : [id, nom, école, matricule, naissance, statut]
      lignes: this.index!.lignes.filter(
        (l) =>
          (l.departementId ?? ADMINISTRATION_CENTRALE) === departementId &&
          permis(l),
      ).map((l) => [
        l.id,
        l.nomComplet,
        l.structureNom,
        l.matricule,
        l.dateNaissance,
        l.statut,
      ]),
    };
  }

  /**
   * Qui modifie la fiche : le compte lui-même, sauf pour un agent hors de son périmètre rattaché
   * à une école de son périmètre (il est alors modifié comme par la DGRHAS, au nom du compte).
   */
  /**
   * La structure où noter le constat d'un agent vu en visitant ecoleId : son unité (direction,
   * service, bureau) quand elle est sous la structure visitée, sinon la structure visitée.
   */
  /**
   * Range un agent de la structure visitée dans un de ses bureaux (ou à la structure elle-même) :
   * les deux doivent être dans l'arbre de la structure ; la fiche change tout de suite (modification
   * au contrôle) et le placement est tracé.
   */
  private async rangerDansSonBureau(
    u: UtilisateurConnecte,
    agentId: number,
    ecoleId: number,
    uniteId: number,
  ) {
    const [a] = await this.ds.query<{ avant: number; sansPoste: boolean }[]>(
      `WITH RECURSIVE ${unitesSql('s.id = $2').replace(/^RECURSIVE /, '')}
       SELECT a."structureId" AS avant, coalesce(a.donnees->>'STATUT_ACTIVITE' = '${A_LA_DISPOSITION}', false) AS "sansPoste"
         FROM agent_recense a
        WHERE a.id = $1 AND a."structureId" IN (SELECT id FROM u) AND $3::int IN (SELECT id FROM u)`,
      [agentId, ecoleId, uniteId],
    );
    if (!a)
      throw new BadRequestException(
        'Ce bureau n’est pas dans la structure visitée : rechargez la structure, puis choisissez de nouveau.',
      );
    if (a.avant === uniteId && !a.sansPoste) return;
    // (même compte que pour un rattachement : un agent noté hors de la mission reste modifiable ici)
    const qui = await this.auteurDuRattachement(u, agentId, ecoleId);
    await this.rec.modifier(qui, agentId, {
      structureId: uniteId,
      // Un poste retrouvé : il n'est plus « à la disposition » de la structure (28/12/2026)
      ...(a.sansPoste ? { donnees: { STATUT_ACTIVITE: '' } } : {}),
      recensement: true,
    });
    if (a.avant === uniteId) return;
    await this.ds.query(
      `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu) VALUES ($1, $2, $3, 'RECENSEMENT', $4)`,
      [agentId, a.avant, uniteId, `${LIEU_RECENSEMENT}bureau choisi sur place`],
    );
    // Il a été vu : le constat déjà fait le suit dans son bureau
    await this.ds.query(
      `UPDATE constat_agent k SET "structureId" = $3
        WHERE k."agentId" = $1 AND k."structureId" = $2 AND k."campagneId" = ${CAMPAGNE_OUVERTE_SQL}
          AND NOT EXISTS (SELECT 1 FROM constat_agent x WHERE x."agentId" = $1 AND x."structureId" = $3 AND x."campagneId" = k."campagneId")`,
      [agentId, a.avant, uniteId],
    );
  }

  /** La DGRHAS ou la DDEPPSA à la disposition de laquelle une équipe met un agent. */
  private async structureDeDisposition(id: number) {
    const [s] = await this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, coalesce(nullif(sigle, ''), nom) AS nom FROM structure WHERE id = $1 AND actif AND type = ANY($2)`,
      [id, TYPES_DE_DISPOSITION],
    );
    if (!s)
      throw new BadRequestException(
        '« À la disposition de » : choisissez la DGRHAS ou une DDEPPSA de la liste (actualisez l’application si elle n’y est plus).',
      );
    return s;
  }

  /**
   * « À la disposition de la DGRHAS » ou « de la DDEPPSA … » (28/12/2026) : relevé de ses fonctions,
   * il n'est plus dans son école ni dans son bureau et attend qu'on le réutilise. Sa fiche passe dans
   * cette structure sans fonction ni inspection, et le dit ; tout le reste de sa fiche est gardé. Une
   * seule modification au contrôle : la rejeter le remet où il était, avec sa fonction.
   */
  private async mettreALaDisposition(
    u: UtilisateurConnecte,
    agentId: number,
    ecoleId: number,
    dest: { id: number; nom: string },
  ) {
    const [a] = await this.ds.query<{ avant: number | null; deja: boolean }[]>(
      `SELECT a."structureId" AS avant, coalesce(a."structureId" = $2 AND a.donnees->>'STATUT_ACTIVITE' = $3
                AND NOT ${sqlALaDisposition('a.id', 'a."structureId"')}, false) AS deja
         FROM agent_recense a WHERE a.id = $1`,
      [agentId, dest.id, A_LA_DISPOSITION],
    );
    if (!a || a.deja) return;
    // (la structure visitée est dans le périmètre du compte ; la DGRHAS et les DDEPPSA n'y sont pas toujours)
    await this.rec.modifier({ ...u, role: 'AGENT' }, agentId, {
      structureId: dest.id,
      donnees: {
        STATUT_ACTIVITE: A_LA_DISPOSITION,
        FONCTION_STRUCTURE: '',
        PRESENCE_POSTE: '',
        INSPECTION: '',
      },
      recensement: true,
    });
    await this.tracerDisposition(agentId, a.avant, dest.id);
    // Vu sur place : son constat le suit là où sa fiche est rangée (« parti », « inconnu » restent où
    // ils ont été dits)
    await this.ds.query(
      `UPDATE constat_agent SET "structureId" = $3
        WHERE id = (SELECT k.id FROM constat_agent k WHERE k."agentId" = $1 AND k."structureId" = ANY($2::int[]) AND k."structureId" <> $3
                       AND k.presence = 'PRESENT' AND k."campagneId" = ${CAMPAGNE_OUVERTE_SQL} ORDER BY k.le DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM constat_agent x WHERE x."agentId" = $1 AND x."structureId" = $3 AND x."campagneId" = ${CAMPAGNE_OUVERTE_SQL})`,
      [agentId, [ecoleId, ...(a.avant ? [a.avant] : [])], dest.id],
    );
  }

  /** D'où il vient et où il attend : ce n'est plus « son école n'est pas connue », quelqu'un l'a dit. */
  private async tracerDisposition(
    agentId: number,
    avant: number | null,
    apres: number,
  ) {
    await this.ds.query(
      `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu) VALUES ($1, $2, $3, 'RECENSEMENT', $4)`,
      [agentId, avant, apres, LIEU_DISPOSITION],
    );
  }

  /** Il est « à la disposition » : il n'a pas de poste où être présent. */
  private async attendUnPoste(agentId: number) {
    const [r] = await this.ds.query<unknown[]>(
      `SELECT 1 FROM agent_recense WHERE id = $1 AND donnees->>'STATUT_ACTIVITE' = $2`,
      [agentId, A_LA_DISPOSITION],
    );
    return !!r;
  }

  private async uniteDeLAgent(agentId: number, ecoleId: number) {
    const [r] = await this.ds.query<{ id: number }[]>(
      `WITH RECURSIVE ${unitesSql('s.id = $2').replace(/^RECURSIVE /, '')}
       SELECT a."structureId" AS id FROM agent_recense a JOIN u ON u.id = a."structureId"
        WHERE a.id = $1 AND u.n > 0`,
      [agentId, ecoleId],
    );
    return r?.id ?? ecoleId;
  }

  private async auteurDuRattachement(
    u: UtilisateurConnecte,
    agentId: number,
    ecoleId: number | null,
  ): Promise<UtilisateurConnecte> {
    if (!ecoleId) return u;
    const p = await this.rec.perimetre(u);
    if ('tous' in p) return u;
    const [a] = await this.ds.query<
      { departementId: number | null; structureId: number | null }[]
    >(
      `SELECT "departementId", "structureId" FROM agent_recense WHERE id = $1`,
      [agentId],
    );
    if (!a || this.rec.dansPerimetre(p, a)) return u;
    // L'école doit être dans le périmètre du compte (sinon : refus ordinaire)
    await this.ecoles.structure(u, ecoleId);
    return { ...u, role: 'AGENT' };
  }

  /**
   * La liste nationale très courte (DG, 22/11/2026 : « l'annuaire est-il suffisant ? ») : chaque
   * agent du pays avec de quoi le reconnaître (nom, naissance, genre, grade, école, département),
   * pour retrouver SANS réseau un agent venu d'un autre département. Pas le reste de sa fiche.
   */
  /**
   * La fiche d'un agent pour le formulaire du terrain (colonnes du formulaire seulement) : celui
   * qu'une équipe retrouve dans une de ses écoles alors qu'il est enregistré ailleurs (autre
   * département). Hors des recenseurs et de la DGRHAS (école, DDEPPSA, visiteur) : seulement
   * dans son périmètre (audit du 03/12/2026). Avec ses papiers déjà pris, qu'on ne reprend pas, et les
   * postes de chef qu'il laisse en changeant de structure (29/12/2026).
   */
  async agent(u: UtilisateurConnecte, id: number) {
    const [a] = await this.ds.query<
      {
        id: number;
        nomComplet: string;
        statut: string;
        matricule: string | null;
        departementId: number | null;
        structureId: number | null;
        donnees: Record<string, unknown>;
        piecesPrises: string[];
      }[]
    >(
      `SELECT id, "nomComplet", statut, matricule, "departementId", "structureId", (
              SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(donnees) AS e(k, v) WHERE k = ANY($2)
            ) AS donnees, ${PIECES_PRISES}
         FROM agent_recense WHERE id = $1`,
      [
        id,
        [
          ...this.colonnes().colonnes.map((c) => c.code),
          ...LUES_SUR_LE_TERRAIN,
        ],
      ],
    );
    if (!a || !(await this.existent([id])).size)
      throw new NotFoundException(
        'Sa fiche n’existe plus (fusionnée avec une autre ou supprimée par la DGRHAS).',
      );
    if (
      !this.lectureNationale(u) &&
      !this.rec.dansPerimetre(await this.rec.perimetre(u), a)
    )
      throw new ForbiddenException('Cet agent n’est pas dans votre périmètre.');
    const { departementId: _d, structureId: _s, ...agent } = a;
    void _d;
    void _s;
    const nomination = (await this.nominationsDe([a.id])).get(a.id) ?? null;
    // Son ancien poste, s'il arrive ici (un intérim ailleurs reste le sien)
    const dirige = (
      (await postesTenus(this.ds, [a.id])).get(a.id) ?? []
    ).filter((p) => !p.ailleurs);
    return { agent: { ...agent, nomination, dirige } };
  }

  /**
   * La dernière nomination signée de chaque agent (« Directeur de CEG », année) : le téléphone la
   * montre à côté de la fonction (19/12/2026). Un agent relevé n'occupe plus le poste.
   */
  private async nominationsDe(ids: number[]) {
    const m = new Map<number, { fonction: string; annee: string }>();
    if (!ids.length) return m;
    const lignes = await this.ds.query<
      {
        agentId: number;
        categorie: string;
        annee: string;
        observation: string;
      }[]
    >(
      `SELECT DISTINCT ON ("agentId") "agentId", categorie, annee, observation
         FROM nomination WHERE "agentId" = ANY($1) AND statut = 'VALIDEE'
        ORDER BY "agentId", annee DESC, id DESC`,
      [ids],
    );
    for (const n of lignes) {
      const fonction = CATEGORIE.get(n.categorie)?.libelle;
      if (fonction && n.observation !== 'RELEVE')
        m.set(n.agentId, { fonction, annee: n.annee });
    }
    return m;
  }

  async annuaireNational(u: UtilisateurConnecte) {
    if (!this.lectureNationale(u))
      throw new ForbiddenException(
        'La liste nationale est réservée aux recenseurs et à la DGRHAS.',
      );
    await this.indexDuJour();
    // (sans les fiches supprimées ou fusionnées depuis la dernière préparation de l'index)
    const encore = await this.existent();
    return {
      le: new Date().toISOString(),
      // [id, nom, école, matricule, naissance, statut, genre, grade, département]
      lignes: this.index!.lignes.filter((l) => encore.has(l.id)).map((l) => [
        l.id,
        l.nomComplet,
        l.structureNom,
        l.matricule,
        l.dateNaissance,
        l.statut,
        l.genre,
        l.grade,
        l.departementId,
      ]),
    };
  }

  /**
   * Un recenseur part avec la base de TOUT le pays sur sa tablette (DG, 22/11/2026) : il lit tout
   * (reconnaître un agent venu d'ailleurs, voir sa fiche sans réseau), mais n'écrit que dans les
   * écoles de sa mission (vérifié à l'envoi). Un compte d'école ne lit que son école.
   * Réservé aux recenseurs et à la DGRHAS : une DDEPPSA téléchargeait aussi tout le pays
   * (naissances, téléphones, enfants), elle garde son département (audit du 03/12/2026).
   */
  private lectureNationale(u: UtilisateurConnecte) {
    return (
      u.role === 'RECENSEUR' || (u.role !== 'VISITEUR' && voitToutLePays(u))
    );
  }

  /**
   * L'empreinte de chaque école : elle change dès qu'un de ses agents, un de ses bâtiments ou
   * l'école elle-même change (xmin de Postgres : toute écriture, même faite en série). La tablette
   * compare et ne reprend que les écoles qui ont changé.
   */
  private async empreintes(ids?: number[]): Promise<Map<number, string>> {
    const r = await this.ds.query<{ id: number; e: string }[]>(
      // Les agents de ses unités comptent aussi (ils sont sur la tablette avec elle)
      `WITH ${unitesSql(`s.actif ${ids ? 'AND s.id = ANY($1)' : ''}`)},
       ag AS (SELECT u.racine, string_agg(a.id || ':' || a.xmin::text, ',' ORDER BY a.id) AS e
                FROM u JOIN agent_recense a ON a."structureId" = u.id
               WHERE coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE' AND a.retrait IS NULL
                 AND NOT ${sqlALaDisposition('a.id', 'a."structureId"')}
               GROUP BY u.racine),
       -- L'organigramme sous la structure (18/12/2026) : une unité créée, renommée, rangée,
       -- retirée, ce qu'une équipe en a dit, une unité envoyée ou décidée par la DGRHAS
       o AS (
         SELECT s.id, s.id AS racine, 0 AS n FROM structure s WHERE s.actif ${ids ? 'AND s.id = ANY($1)' : ''}
         UNION ALL
         SELECT t.id, o.racine, o.n + 1 FROM structure t JOIN o ON t."parentId" = o.id
          WHERE t.actif AND t.type <> 'ETABLISSEMENT' AND o.n < 4),
       org AS (
         SELECT o.racine, string_agg(t.id || ':' || t.xmin::text || ':' ||
                  coalesce((SELECT max(c.id || ':' || c.xmin::text) FROM constat_ecole c
                             WHERE c."structureId" = t.id AND c."campagneId" = ${CAMPAGNE_OUVERTE_SQL}), ''),
                  ',' ORDER BY t.id) AS e
           FROM o JOIN structure t ON t.id = o.id WHERE o.n > 0 GROUP BY o.racine),
       prop AS (
         SELECT o.racine, string_agg(c.id || ':' || c.xmin::text, ',' ORDER BY c.id) AS e
           FROM constat_ecole c
           JOIN o ON o.id = CASE WHEN c.proposition->'unite'->>'parentId' ~ '^[0-9]+$'
                                 THEN (c.proposition->'unite'->>'parentId')::int END
          WHERE c."campagneId" = ${CAMPAGNE_OUVERTE_SQL} AND c."structureId" IS NULL
            AND c.proposition->'unite' IS NOT NULL AND NOT c.traite
          GROUP BY o.racine),
       -- En jointures plutôt qu'une sous-requête par structure (18/12/2026) : les mêmes textes, donc
       -- les mêmes empreintes, en 2 s au lieu de 11 à 19 s pour tout le pays (chaque appareil, toutes
       -- les 5 minutes)
       bat AS (SELECT b."structureId" AS id, string_agg(b.id || ':' || b.xmin::text, ',' ORDER BY b.id) AS e
                 FROM batiment b ${ids ? 'WHERE b."structureId" = ANY($1)' : ''} GROUP BY 1),
       sal AS (SELECT x."structureId" AS id, string_agg(x.id || ':' || x.xmin::text, ',' ORDER BY x.id) AS e
                 FROM salle x ${ids ? 'WHERE x."structureId" = ANY($1)' : ''} GROUP BY 1),
       cla AS (SELECT x."structureId" AS id, string_agg(x.id || ':' || x.xmin::text, ',' ORDER BY x.id) AS e
                 FROM classe x ${ids ? 'WHERE x."structureId" = ANY($1)' : ''} GROUP BY 1),
       ka AS (SELECT k."structureId" AS id, string_agg(k.id || ':' || k.xmin::text, ',' ORDER BY k.id) AS e
                FROM constat_agent k WHERE k."campagneId" = ${CAMPAGNE_OUVERTE_SQL} ${ids ? 'AND k."structureId" = ANY($1)' : ''} GROUP BY 1),
       ke AS (SELECT c."structureId" AS id, max(c.id || ':' || c.xmin::text) AS e
                FROM constat_ecole c WHERE c."campagneId" = ${CAMPAGNE_OUVERTE_SQL} AND c."structureId" IS NOT NULL ${ids ? 'AND c."structureId" = ANY($1)' : ''} GROUP BY 1),
       -- Les heures de cours notées par une autre équipe (28/12/2026)
       hor AS (SELECT h."structureId" AS id, string_agg(h."agentId" || ':' || h.xmin::text, ',' ORDER BY h."agentId") AS e
                 FROM horaire_agent h WHERE jsonb_array_length(h.plages) > 0 ${ids ? 'AND h."structureId" = ANY($1)' : ''} GROUP BY 1)
       SELECT s.id, md5(s.xmin::text || '|' || coalesce(ag.e, '') || '|' || coalesce(bat.e, '') || '|' ||
              coalesce(sal.e, '') || '|' || coalesce(cla.e, '') || '|' || coalesce(ka.e, '') || '|' || coalesce(ke.e, '') ||
              -- (rien sous elle : l'empreinte reste celle d'avant, l'appareil ne reprend pas tout)
              coalesce('|org:' || nullif(coalesce(org.e, '') || '|' || coalesce(prop.e, ''), '|'), '') ||
              coalesce('|edt:' || hor.e, '')) AS e
         FROM structure s
         LEFT JOIN ag ON ag.racine = s.id
         LEFT JOIN bat ON bat.id = s.id
         LEFT JOIN sal ON sal.id = s.id
         LEFT JOIN cla ON cla.id = s.id
         LEFT JOIN ka ON ka.id = s.id
         LEFT JOIN ke ON ke.id = s.id
         LEFT JOIN org ON org.racine = s.id
         LEFT JOIN prop ON prop.racine = s.id
         LEFT JOIN hor ON hor.id = s.id
        WHERE s.actif ${ids ? 'AND s.id = ANY($1)' : ''}`,
      ids ? [ids] : [],
    );
    return new Map(r.map((x) => [x.id, x.e]));
  }

  /** Ce qu'une équipe a déjà constaté sur ces écoles pendant le recensement ouvert (terminée…). */
  private async constatsEcoles(ids: number[]) {
    const r = await this.ds.query<
      {
        structureId: number;
        etat: string | null;
        nomSurPlace: string | null;
        responsable: string | null;
        telephone: string | null;
        observation: string | null;
        termineeLe: string | null;
        par: string | null;
        le: string;
        signataire: string | null;
        signeeLe: string | null;
      }[]
    >(
      `SELECT "structureId", etat, "nomSurPlace", responsable, telephone, observation, "termineeLe", par, le, signataire, "signeeLe"
         FROM constat_ecole WHERE "structureId" = ANY($1) AND "campagneId" = ${CAMPAGNE_OUVERTE_SQL}`,
      [ids],
    );
    return new Map(r.map(({ structureId, ...c }) => [structureId, c]));
  }

  /** Les paquets de ces écoles (agents avec les colonnes du formulaire, bâtiments, GPS, chiffres). */
  private async paquetsDe(
    ecoles: {
      id: number;
      parentId: number | null;
      type: string;
      nom: string;
      cycle: string | null;
      localite: string | null;
      departementId: number | null;
      sigle?: string | null;
      responsableId: number | null;
      latitude: number | null;
      longitude: number | null;
      precisionGps: number | null;
      localiseLe: string | null;
      quartier?: string | null;
      adresse?: string | null;
      reglagesEdt?: Structure['reglagesEdt'];
    }[],
    nomStruct: Map<number, string>,
  ) {
    const codes = [
      ...this.colonnes().colonnes.map((c) => c.code),
      ...LUES_SUR_LE_TERRAIN,
    ];
    const ids = ecoles.map((e) => e.id);
    // (avant de lire : ce qu'une autre équipe envoie pendant la lecture se verra au passage suivant)
    const empreintes = await this.empreintes(ids);
    const [agents, batiments, salles, classes, responsables] =
      await Promise.all([
        this.ds.query<
          {
            id: number;
            structureId: number;
            nomComplet: string;
            statut: string;
            matricule: string | null;
            donnees: Record<string, unknown>;
            aControler: boolean;
            rang: number;
            piecesPrises: string[];
            uniteId: number | null;
            unite: string | null;
          }[]
        >(
          // Les agents de la structure, puis ceux de ses unités (directions, services, bureaux),
          // chacun avec son unité : on les recense en visitant la structure (17/12/2026)
          `WITH ${unitesSql('s.id = ANY($1)')}
           SELECT agent_recense.id, u.racine AS "structureId", "nomComplet", statut, matricule, (
                  SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(donnees) AS e(k, v) WHERE k = ANY($2)
                ) AS donnees, ${EN_CONTROLE} AS "aControler", ${CONSTAT_DE_L_AGENT}, ${RANG_DANS_LA_STRUCTURE} AS rang, ${PIECES_PRISES},
                  ${UNITE_DE_L_AGENT}
             FROM agent_recense JOIN u ON u.id = agent_recense."structureId"
            WHERE ${SUR_LES_TABLETTES} AND retrait IS NULL AND ${PAS_A_LA_DISPOSITION}
            ORDER BY u.racine, u.n, rang, "nomComplet"`,
          [ids, codes],
        ),
        this.ds.query<
          {
            id: number;
            structureId: number;
            nom: string;
            latitude: number | null;
            longitude: number | null;
            precisionGps: number | null;
            localiseLe: string | null;
          }[]
        >(
          `SELECT id, "structureId", nom, latitude, longitude, "precisionGps", "localiseLe" FROM batiment WHERE "structureId" = ANY($1) ORDER BY nom`,
          [ids],
        ),
        this.ds.query<
          {
            id: number;
            structureId: number;
            nom: string;
            batimentId: number | null;
            type: string | null;
            capacite: number | null;
            etat: string;
          }[]
        >(
          `SELECT id, "structureId", nom, "batimentId", type, capacite, etat FROM salle WHERE "structureId" = ANY($1) ORDER BY nom`,
          [ids],
        ),
        this.ds.query<
          {
            id: number;
            structureId: number;
            niveau: string;
            autresNiveaux: string[];
            nom: string;
            salleId: number | null;
            effectif: number | null;
            effectifFilles: number | null;
          }[]
        >(
          `SELECT id, "structureId", niveau, "autresNiveaux", nom, "salleId", effectif, "effectifFilles" FROM classe
            WHERE "structureId" = ANY($1) AND "anneeScolaire" = $2 ORDER BY nom`,
          [ids, this.ecoles.annee()],
        ),
        this.ds.query<{ id: number; nom: string }[]>(
          `SELECT id, "nomComplet" AS nom FROM agent_recense WHERE id = ANY($1)`,
          [ecoles.map((e) => e.responsableId).filter((x) => x !== null)],
        ),
      ]);
    const grouper = <T extends { structureId: number }>(l: T[]) => {
      const m = new Map<number, Omit<T, 'structureId'>[]>();
      for (const { structureId, ...x } of l) {
        const g = m.get(structureId);
        if (g) g.push(x);
        else m.set(structureId, [x]);
      }
      return m;
    };
    const dejaLa = new Set(agents.map((a) => `${a.structureId}:${a.id}`));
    const nominations = await this.nominationsDe(agents.map((a) => a.id));
    const parEcole = grouper([
      ...agents.map((a) =>
        nominations.has(a.id) ? { ...a, nomination: nominations.get(a.id) } : a,
      ),
      ...(await this.aussiIci(ids, codes)).filter(
        (a) => !dejaLa.has(`${a.structureId}:${a.id}`),
      ),
    ]);
    const batParEcole = grouper(batiments);
    const sallesParEcole = grouper(salles);
    const classesParEcole = grouper(classes);
    const nomResp = new Map(responsables.map((x) => [x.id, x.nom]));
    const constatsEcoles = await this.constatsEcoles(ids);
    const plages = await this.plagesDe(ids);
    const administratives = ecoles
      .filter((e) => e.type !== 'ETABLISSEMENT')
      .map((e) => e.id);
    const unitesParStructure = await this.unitesDe(administratives);
    const proposees = await this.unitesProposeesDe(
      administratives,
      unitesParStructure,
    );
    const telechargeLe = new Date().toISOString();
    return ecoles.map((s) => ({
      telechargeLe,
      empreinte: empreintes.get(s.id) ?? '',
      ecole: {
        id: s.id,
        type: s.type,
        nom: s.nom,
        sigle: s.sigle ?? null,
        cycle: s.cycle,
        localite: s.localite,
        departementId: s.departementId ?? ADMINISTRATION_CENTRALE,
        inspection: s.parentId ? (nomStruct.get(s.parentId) ?? null) : null,
        quartier: s.quartier ?? null,
        adresse: s.adresse ?? null,
        posteResponsable: posteResponsable(s),
        responsable: s.responsableId
          ? (nomResp.get(s.responsableId) ?? null)
          : null,
        latitude: s.latitude,
        longitude: s.longitude,
        precisionGps: s.precisionGps,
        localiseLe: s.localiseLe,
        salles: sallesParEcole.get(s.id)?.length ?? 0,
        classes: classesParEcole.get(s.id)?.length ?? 0,
        constat: constatsEcoles.get(s.id) ?? null,
      },
      batiments: batParEcole.get(s.id) ?? [],
      listeSalles: sallesParEcole.get(s.id) ?? [],
      listeClasses: classesParEcole.get(s.id) ?? [],
      // L'organigramme sous une structure administrative (directions, services, bureaux), à
      // confirmer sur place (protocole du 17/12/2026)
      unites: unitesParStructure.get(s.id) ?? [],
      unitesProposees: proposees.get(s.id) ?? [],
      edt: this.edtDe(
        s,
        plages.get(s.id) ?? new Map<number, PlageEnseignant[]>(),
      ),
      agents: parEcole.get(s.id) ?? [],
    }));
  }

  /**
   * Tout un département d'un coup : ses écoles et inspections, et le paquet de chaque école. Les
   * colonnes et les statuts ne viennent qu'une fois. Un recenseur peut prendre tous les
   * départements du pays (la base complète sur sa tablette).
   */
  async departement(u: UtilisateurConnecte, departementId: number) {
    const p = await this.rec.perimetre(u);
    const national = u.role === 'RECENSEUR';
    if (!national && 'departementId' in p && p.departementId !== departementId)
      throw new ForbiddenException(
        'Ce département n’est pas dans votre périmètre.',
      );
    if (!national && 'structures' in p)
      throw new ForbiddenException(
        'Un compte d’école télécharge son école, pas tout le département.',
      );
    const champs = this.colonnes();
    const structures = await this.ds.query<
      {
        id: number;
        parentId: number | null;
        type: string;
        nom: string;
        cycle: string | null;
        localite: string | null;
        departementId: number | null;
        sigle: string | null;
        responsableId: number | null;
        latitude: number | null;
        longitude: number | null;
        precisionGps: number | null;
        localiseLe: string | null;
      }[]
    >(
      `SELECT * FROM structure WHERE actif AND coalesce("departementId", 0) = $1
        ORDER BY nom`,
      [departementId],
    );
    const nomStruct = new Map(structures.map((x) => [x.id, x.nom]));
    // Toutes les structures (écoles, inspections, DDEPPSA, services, directions… DG, 14/12/2026)
    const paquets = await this.paquetsDe(structures, nomStruct);
    return {
      telechargeLe: new Date().toISOString(),
      departementId,
      ...champs,
      referentiels: await this.referentielsEcole(),
      structures: structures.map((s) => ({
        id: s.id,
        parentId: s.parentId,
        type: s.type,
        nom: s.nom,
        sigle: s.sigle ?? null,
        cycle: s.cycle,
        localite: s.localite,
        departementId: s.departementId ?? ADMINISTRATION_CENTRALE,
        actif: true,
      })),
      paquets,
    };
  }

  /**
   * Le plan du téléchargement de la base complète : chaque département avec ses écoles et ses
   * agents (la barre de progression compte les agents), les départements de la mission d'abord.
   */
  async planBase(u: UtilisateurConnecte) {
    if (!this.lectureNationale(u))
      throw new ForbiddenException(
        'La base complète est réservée aux recenseurs et à la DGRHAS.',
      );
    const deps = await this.ds.query<
      {
        id: number;
        nom: string;
        ecoles: number;
        agents: number;
        ids: number[];
      }[]
    >(
      `SELECT d.id, d.nom,
              (SELECT coalesce(array_agg(s.id ORDER BY s.nom), '{}') FROM structure s WHERE coalesce(s."departementId", 0) = d.id AND s.actif) AS ids,
              (SELECT count(*)::int FROM structure s WHERE coalesce(s."departementId", 0) = d.id AND s.actif) AS ecoles,
              (SELECT count(*)::int FROM agent_recense a JOIN structure s ON s.id = a."structureId"
                WHERE coalesce(s."departementId", 0) = d.id AND s.actif
                  AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE' AND a.retrait IS NULL) AS agents
         FROM (SELECT id, nom, ordre FROM departement UNION ALL SELECT 0, 'Administration centrale', -1) d ORDER BY d.ordre`,
    );
    const mission =
      u.role === 'RECENSEUR'
        ? ((
            await this.ds.query<{ departements: number[] }[]>(
              `SELECT departements FROM recenseur WHERE "utilisateurId" = $1`,
              [u.id],
            )
          )[0]?.departements ?? [])
        : [];
    return {
      le: new Date().toISOString(),
      mission,
      departements: [
        ...deps.filter((d) => mission.includes(d.id)),
        ...deps.filter((d) => !mission.includes(d.id)),
      ],
    };
  }

  /** Les empreintes de toutes les écoles du pays (la tablette compare avec les siennes). */
  async empreintesBase(u: UtilisateurConnecte) {
    if (!this.lectureNationale(u))
      throw new ForbiddenException(
        'La base complète est réservée aux recenseurs et à la DGRHAS.',
      );
    return {
      le: new Date().toISOString(),
      ecoles: Object.fromEntries(await this.empreintes()),
    };
  }

  /** Les paquets des écoles qui ont changé (400 au plus d'un coup). */
  async ecolesBase(u: UtilisateurConnecte, ids: number[]) {
    if (!this.lectureNationale(u))
      throw new ForbiddenException(
        'La base complète est réservée aux recenseurs et à la DGRHAS.',
      );
    const liste = [
      ...new Set((ids ?? []).map(Number).filter(Number.isInteger)),
    ].slice(0, 400);
    if (!liste.length) return { paquets: [] };
    const ecoles = await this.ds.query<
      {
        id: number;
        parentId: number | null;
        type: string;
        nom: string;
        cycle: string | null;
        localite: string | null;
        departementId: number | null;
        sigle: string | null;
        responsableId: number | null;
        latitude: number | null;
        longitude: number | null;
        precisionGps: number | null;
        localiseLe: string | null;
      }[]
    >(`SELECT * FROM structure WHERE actif AND id = ANY($1)`, [liste]);
    const parents = await this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, nom FROM structure WHERE id = ANY($1)`,
      [ecoles.map((e) => e.parentId).filter((x) => x !== null)],
    );
    return {
      paquets: await this.paquetsDe(
        ecoles,
        new Map(parents.map((x) => [x.id, x.nom])),
      ),
    };
  }

  /**
   * Un bâtiment ou une annexe découvert sur place (DG, 22/11/2026 : les écoles, leurs bâtiments et
   * leurs annexes géolocalisés) : créé depuis le terrain, avec sa position si elle a été prélevée.
   * Seulement dans une école du périmètre du compte (la mission, pour un recenseur).
   */
  private refsEcole: { le: number; valeur: unknown } | null = null;
  /**
   * Ce que proposent les formulaires de l'école sur le terrain : les niveaux de chaque cycle (pour
   * ouvrir une classe), les types de salles et de bâtiments, les états, l'année scolaire.
   */
  async referentielsEcole() {
    if (this.refsEcole && Date.now() - this.refsEcole.le < 600_000)
      return this.refsEcole.valeur as {
        annee: string;
        niveaux: Record<string, { code: string; libelle: string }[]>;
        typesSalle: string[];
        typesBatiment: string[];
        etats: { code: string; libelle: string }[];
        dispositions: {
          id: number;
          type: string;
          nom: string;
          departementId: number | null;
        }[];
      };
    const refs = await this.ds.query<
      { type: string; code: string; libelle: string; parent: string | null }[]
    >(
      `SELECT type, code, libelle, parent FROM referentiel
        WHERE actif AND type IN ('NIVEAU', 'TYPE_SALLE', 'TYPE_BATIMENT') ORDER BY ordre, libelle`,
    );
    const niveaux: Record<string, { code: string; libelle: string }[]> = {};
    for (const r of refs.filter((x) => x.type === 'NIVEAU'))
      (niveaux[r.parent ?? ''] ??= []).push({
        code: r.code,
        libelle: r.libelle,
      });
    const valeur = {
      annee: this.ecoles.annee(),
      niveaux,
      typesSalle: refs
        .filter((x) => x.type === 'TYPE_SALLE')
        .map((x) => x.libelle),
      typesBatiment: refs
        .filter((x) => x.type === 'TYPE_BATIMENT')
        .map((x) => x.libelle),
      etats: Object.entries(ETATS).map(([code, libelle]) => ({
        code,
        libelle,
      })),
      // « À la disposition de… » (28/12/2026) : la DGRHAS, puis chaque DDEPPSA
      dispositions: await this.ds.query<
        {
          id: number;
          type: string;
          nom: string;
          departementId: number | null;
        }[]
      >(
        `SELECT id, type, coalesce(nullif(sigle, ''), nom) AS nom, "departementId" FROM structure
          WHERE actif AND type = ANY($1) ORDER BY (type = 'DGRHAS') DESC, 3, id`,
        [TYPES_DE_DISPOSITION],
      ),
    };
    this.refsEcole = { le: Date.now(), valeur };
    return valeur;
  }

  /**
   * Un ajout du terrain fait une seule fois : renvoyé après une coupure (même appareil, même
   * clé), il rend le même résultat sans créer un double.
   */
  private async uneFois<T extends { id: number }>(
    u: UtilisateurConnecte,
    sorte: string,
    cle: unknown,
    faire: () => Promise<T>,
  ): Promise<T | { id: number }> {
    const c =
      typeof cle === 'string' && cle.length >= 2 && cle.length <= 80
        ? createHash('sha256').update(`${u.id}|${sorte}|${cle}`).digest('hex')
        : null;
    if (c) {
      const [deja] = await this.ds.query<{ resultat: { id: number } }[]>(
        `SELECT resultat FROM envoi_terrain WHERE cle = $1`,
        [c],
      );
      if (deja) return { id: deja.resultat.id };
    }
    const r = await faire();
    if (c)
      await this.ds.query(
        `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO NOTHING`,
        [c, JSON.stringify({ id: r.id })],
      );
    return r;
  }

  /** Une salle vue sur place (avec son bâtiment, son type, sa capacité, son état). */
  async ajouterSalle(
    u: UtilisateurConnecte,
    ecoleId: number,
    d: Record<string, unknown>,
  ) {
    const r = await this.uneFois(u, `salle:${ecoleId}`, d.cle, () =>
      this.ecoles.enregistrerSalle(u, ecoleId, null, d),
    );
    return { id: r.id };
  }

  /** Une classe ouverte cette année (niveau, nom, effectifs, salle). */
  async ajouterClasse(
    u: UtilisateurConnecte,
    ecoleId: number,
    d: Record<string, unknown>,
  ) {
    const r = await this.uneFois(u, `classe:${ecoleId}`, d.cle, () =>
      this.ecoles.enregistrerClasse(u, ecoleId, null, d),
    );
    return { id: r.id };
  }

  async ajouterBatiment(
    u: UtilisateurConnecte,
    ecoleId: number,
    d: {
      cle?: unknown;
      nom?: unknown;
      type?: unknown;
      niveaux?: unknown;
      etat?: unknown;
      anneeConstruction?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      precision?: unknown;
    },
  ) {
    const nom = typeof d.nom === 'string' ? d.nom : '';
    const localise =
      d.latitude !== undefined &&
      d.latitude !== null &&
      d.longitude !== undefined &&
      d.longitude !== null;
    const r = await this.uneFois(u, `batiment:${ecoleId}`, d.cle, async () => {
      // La position se vérifie avant de créer : refusée après, elle laissait le bâtiment dans la
      // base, et chaque renvoi du téléphone en créait un de plus (27/12/2026)
      if (localise) this.ecoles.lirePosition(d);
      const b = await this.ecoles.enregistrerBatiment(u, ecoleId, null, {
        nom: d.nom,
        type: d.type,
        niveaux: d.niveaux,
        etat: d.etat,
        anneeConstruction: d.anneeConstruction,
      });
      if (localise)
        await this.ecoles.localiser(
          u,
          ecoleId,
          {
            latitude: d.latitude,
            longitude: d.longitude,
            precision: d.precision,
          },
          b.id,
        );
      return b;
    });
    return { id: r.id, nom };
  }

  /**
   * Renommer ou supprimer un bâtiment, une salle ou une classe déjà enregistré (18/12/2026) ; pour
   * une classe, aussi son nombre d'élèves et de filles (26/12/2026). Un renvoi après une coupure ne
   * fait pas d'erreur : ce qui est déjà supprimé l'est.
   */
  async changerInfrastructure(
    u: UtilisateurConnecte,
    ecoleId: number,
    quoi: 'batiment' | 'salle' | 'classe',
    id: number,
    d: {
      nom?: unknown;
      supprimer?: unknown;
      effectif?: unknown;
      effectifFilles?: unknown;
    },
  ) {
    if (d.supprimer === true)
      return this.ecoles.supprimer(u, ecoleId, quoi, id);
    const effectifs =
      quoi === 'classe' &&
      (d.effectif !== undefined || d.effectifFilles !== undefined);
    const nouveau = typeof d.nom === 'string' ? d.nom.trim() : '';
    if (!nouveau && !effectifs)
      throw new BadRequestException('Écrivez le nouveau nom.');
    // (les tables portent le même nom : batiment, salle, classe)
    const [ligne] = await this.ds.query<Record<string, unknown>[]>(
      `SELECT * FROM "${quoi}" WHERE id = $1 AND "structureId" = $2`,
      [id, ecoleId],
    );
    if (!ligne)
      throw new NotFoundException('Il n’existe plus : rechargez la structure.');
    const nom = nouveau || (ligne.nom as string);
    // (tout le reste comme il était : seulement le nom, ou les élèves de la classe)
    const enregistrer = {
      batiment: () =>
        this.ecoles.enregistrerBatiment(u, ecoleId, id, { ...ligne, nom }),
      salle: () =>
        this.ecoles.enregistrerSalle(u, ecoleId, id, { ...ligne, nom }),
      classe: () =>
        this.ecoles.enregistrerClasse(u, ecoleId, id, {
          ...ligne,
          nom,
          anneeScolaire: ligne.anneeScolaire,
          ...(d.effectif !== undefined ? { effectif: d.effectif } : {}),
          ...(d.effectifFilles !== undefined
            ? { effectifFilles: d.effectifFilles }
            : {}),
        }),
    }[quoi];
    const r = await enregistrer();
    return { id: r.id, nom };
  }

  /** Les signalements du terrain (absent, parti, inconnu ici), à traiter par la DGRHAS. */
  async signalements(
    u: UtilisateurConnecte,
    traites = false,
    campagneId?: number,
  ) {
    const p = await this.rec.perimetre(u);
    // (le périmètre et le recensement d'abord, la limite ensuite : un département voyait sa liste
    // coupée par les signalements des autres, 19/12/2026)
    const lignes = await this.ds.query<
      {
        id: number;
        agentId: number;
        nomComplet: string;
        statut: string;
        structureId: number;
        ecole: string;
        departementId: number | null;
        etat: string;
        observation: string | null;
        par: string | null;
        le: string;
        traitePar: string | null;
        traiteLe: string | null;
        retireVers: string | null;
        dateDeces: string | null;
        acteDeces: boolean;
        agent: FicheASignaler;
        garder: FicheASignaler | null;
      }[]
    >(
      `SELECT g.id, g."agentId", a."nomComplet", a.statut, g."structureId", s.nom AS ecole, s."departementId",
              g.etat, g.observation, g.par, g.le AT TIME ZONE current_setting('TimeZone') AS le, g."traitePar", g."traiteLe",
              -- Retiré de sa structure tout de suite (15/12/2026) : où il est, et si c'est encore vrai
              (SELECT coalesce(nullif(d.sigle, ''), d.nom) FROM placement_fiche pf JOIN structure d ON d.id = pf.apres
                WHERE pf.lieu = '${LIEU_RECENSEMENT}retrait · signalement ' || g.id AND a."structureId" = pf.apres
                  AND NOT EXISTS (SELECT 1 FROM placement_fiche px WHERE px.lieu = '${LIEU_RECENSEMENT}retrait annulé · signalement ' || g.id)
                ORDER BY pf.id DESC LIMIT 1) AS "retireVers",
              g.donnees->>'dateDeces' AS "dateDeces",
              EXISTS (SELECT 1 FROM piece_recensement pr WHERE pr."agentId" = a.id AND pr.type = 'ACTE_DECES') AS "acteDeces",
              ${FICHE_A_SIGNALER('a')} AS agent,
              (SELECT ${FICHE_A_SIGNALER('b')} FROM agent_recense b WHERE b.id = (g.donnees->>'garderId')::int AND b.id <> a.id) AS garder
         FROM signalement_terrain g
         JOIN agent_recense a ON a.id = g."agentId"
         JOIN structure s ON s.id = g."structureId"
        WHERE g.traite = $1
          AND ($2::int IS NULL OR g."campagneId" = $2)
          AND ($3::int IS NULL OR s."departementId" = $3)
          AND ($4::int[] IS NULL OR g."structureId" = ANY($4))
        ORDER BY g.le DESC
        LIMIT 500`,
      [
        traites,
        campagneId ?? null,
        'departementId' in p ? p.departementId : null,
        'structures' in p ? p.structures : null,
      ],
    );
    // Le chef parti : ses postes devenus vacants, « Annuler le retrait » les lui rend (29/12/2026)
    const postes = await postesLaisses(
      this.ds,
      lignes.filter((l) => l.retireVers).map((l) => l.agentId),
    );
    // Décédé, pas encore confirmé : ceux que la confirmation rendra vacants
    const tenus = await postesTenus(
      this.ds,
      traites
        ? []
        : lignes.filter((l) => l.etat === 'DECEDE').map((l) => l.agentId),
    );
    // Le statut en clair : deux fiches au même nom se départagent avant une fusion
    const enClair = (f: FicheASignaler) => ({
      ...f,
      statutLibelle: this.rec.config.statut(f.statut)?.libelle ?? f.statut,
    });
    return lignes.map((l) => ({
      ...l,
      postes: l.retireVers ? postes.get(l.agentId) : undefined,
      dirige:
        l.etat === 'DECEDE'
          ? tenus.get(l.agentId)?.map((p) => p.poste)
          : undefined,
      agent: enClair(l.agent),
      garder: l.garder && enClair(l.garder),
    }));
  }

  /**
   * Ce que l'équipe précise (19/12/2026) : la date du décès, ou la fiche à garder quand deux lignes
   * sont la même personne. Vérifié, et dit en clair dans l'observation.
   */
  private async precisionDuConstat(
    m: ModificationTerrain,
    presence: string | null | undefined,
  ): Promise<{ texte: string; donnees: Record<string, unknown> | null }> {
    const rien = { texte: '', donnees: null };
    if (!m.agentId) return rien;
    if (presence === 'DECEDE' && m.dateDeces) {
      const d = String(m.dateDeces);
      const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d) : null;
      if (!t || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d)
        throw new BadRequestException('Date du décès invalide.');
      if (d > new Date().toISOString().slice(0, 10))
        throw new BadRequestException('La date du décès est dans le futur.');
      const [a] = await this.ds.query<{ ne: string | null }[]>(
        `SELECT to_char("dateNaissance", 'YYYY-MM-DD') AS ne FROM agent_recense WHERE id = $1`,
        [Number(m.agentId)],
      );
      if (a?.ne && d < a.ne)
        throw new BadRequestException(
          'La date du décès est avant sa date de naissance.',
        );
      return {
        texte: `Décédé le ${d.split('-').reverse().join('/')}`,
        donnees: { dateDeces: d },
      };
    }
    if (presence === 'DOUBLON' && m.garderId) {
      const garderId = Number(m.garderId);
      const [g] = await this.ds.query<{ nom: string }[]>(
        `SELECT "nomComplet" AS nom FROM agent_recense WHERE id = $1 AND id <> $2`,
        [garderId, Number(m.agentId)],
      );
      if (!g)
        throw new BadRequestException(
          'La fiche à garder n’existe plus : choisissez à nouveau la même personne.',
        );
      return { texte: `Même personne que ${g.nom}`, donnees: { garderId } };
    }
    return rien;
  }

  /**
   * La DGRHAS confirme d'un clic (19/12/2026) :
   * - décédé : « Sortie » au dossier de carrière à la date du décès, la position de la fiche devient
   *   « Décédé(e) » (supprimer l'événement remet la fiche comme avant) ;
   * - même personne : la fiche est fusionnée dans celle que l'équipe a gardée, puis disparaît.
   */
  async confirmer(u: UtilisateurConnecte, id: number) {
    const [g] = await this.ds.query<
      {
        agentId: number;
        etat: string;
        observation: string | null;
        dateDeces: string | null;
        garderId: number | null;
        enPoste: boolean;
      }[]
    >(
      `SELECT g."agentId", g.etat, g.observation, g.donnees->>'dateDeces' AS "dateDeces", (g.donnees->>'garderId')::int AS "garderId",
              EXISTS (SELECT 1 FROM agent_recense a JOIN volontaire v ON v.id = a."volontaireId" WHERE a.id = g."agentId" AND v.statut = 'EN_POSTE') AS "enPoste"
         FROM signalement_terrain g WHERE g.id = $1 AND NOT g.traite`,
      [id],
    );
    if (!g)
      throw new NotFoundException('Signalement introuvable ou déjà traité.');
    let message: string;
    if (g.etat === 'DOUBLON') {
      if (!g.garderId)
        throw new BadRequestException(
          'L’équipe n’a pas dit quelle fiche garder : ouvrez la fiche et fusionnez-la de là.',
        );
      await this.rec.fusionner(u, g.garderId, g.agentId, true);
      // Une autre ligne devait être fusionnée dans celle qui vient de disparaître : elle suit
      await this.ds.query(
        `UPDATE signalement_terrain SET donnees = jsonb_set(donnees, '{garderId}', to_jsonb($2::int))
          WHERE NOT traite AND etat = 'DOUBLON' AND (donnees->>'garderId')::int = $1`,
        [g.agentId, g.garderId],
      );
      message = 'Les deux fiches n’en font plus qu’une.';
    } else if (g.etat === 'DECEDE') {
      if (!g.dateDeces)
        throw new BadRequestException(
          'L’équipe n’a pas donné la date du décès : ouvrez sa fiche et ajoutez une « Sortie » à son dossier de carrière.',
        );
      const a = await this.rec.trouver(u, g.agentId);
      const postes = (await postesTenus(this.ds, [a.id])).get(a.id) ?? [];
      await this.carriere.ajouter(u, g.agentId, {
        type: 'SORTIE',
        dateEffet: g.dateDeces,
        nouveau: {
          POSITION: 'DECEDE',
          // (la règle de la fiche : un décédé n'est plus « à son poste »)
          ...(a.donnees.STATUT_ACTIVITE === 'ACTIF'
            ? { STATUT_ACTIVITE: 'ABSENT' }
            : {}),
        },
        commentaire: `Décès constaté au recensement${g.observation ? ` : ${g.observation}` : ''}`,
      });
      const apres = await this.rec.trouver(u, g.agentId);
      if (apres.donnees.POSITION !== 'DECEDE')
        await this.rec.modifier(u, g.agentId, {
          donnees: { POSITION: 'DECEDE' },
        });
      message = `Décès enregistré sur sa fiche.${postes.length ? ` Poste devenu vacant : ${postes.map((p) => p.poste).join(' ; ')}.` : ''}${g.enPoste ? ' Il est encore en poste au registre des volontaires : sortez-le du registre (motif « Décès »).' : ''}`;
    } else
      throw new BadRequestException(
        'Rien à confirmer pour ce signalement : marquez-le « Traité ».',
      );
    await this.traiter(u, id);
    return { ok: true, message };
  }

  /** Signalement vérifié et traité (la fiche a été corrigée, ou l'agent est bien à sa place). */
  async traiter(u: UtilisateurConnecte, id: number) {
    const r = await this.ds.query<unknown[]>(
      `UPDATE signalement_terrain SET traite = true, "traitePar" = $2, "traiteLe" = now() WHERE id = $1 AND NOT traite RETURNING id`,
      [id, u.nom],
    );
    if (!(Array.isArray(r[0]) ? r[0] : r).length)
      throw new NotFoundException('Signalement introuvable ou déjà traité.');
    await this.journal.log(
      u,
      'SIGNALEMENT_TERRAIN_TRAITE',
      'signalement_terrain',
      String(id),
    );
    return { ok: true };
  }

  /**
   * « Ne travaille plus ici » ou « inconnu ici » : l'agent quitte la structure tout de suite. Il
   * passe à la disposition de la DDEPPSA de son département (de la DGRHAS pour l'administration
   * centrale) ; la ligne de placement garde d'où il vient, pour annuler (15/12/2026).
   */
  /**
   * Absent, parti, inconnu, décédé, même personne : un signalement que le contrôle voit et traite.
   */
  private async signalerConstat(
    u: UtilisateurConnecte,
    agentId: number,
    ecole: number,
    presence: string,
    precision: {
      observation: string | null;
      donnees?: unknown;
      /** La structure visitée (`ecole` : son bureau, quand il en a un). */
      visitee: number;
    },
  ) {
    const { observation } = precision;
    // Noté « travaille aussi ici » par erreur, puis retiré (19/12/2026) : il garde son école, il n'y a
    // rien à retirer ni à confirmer, l'ancien signalement est réglé
    if (
      (presence === 'PARTI' || presence === 'INCONNU') &&
      (await this.plusAussiIci(u, agentId, ecole))
    )
      return;
    // Décédé, même personne : l'équipe corrige ce qu'elle a dit, un seul signalement reste à confirmer
    if (presence === 'DECEDE' || presence === 'DOUBLON')
      await this.ds.query(
        `DELETE FROM signalement_terrain WHERE "agentId" = $1 AND "structureId" = $2 AND NOT traite AND etat IN ('DECEDE', 'DOUBLON')`,
        [agentId, ecole],
      );
    // Le même constat déjà signalé et pas encore traité (ligne refusée pour une autre raison, puis
    // renvoyée) : il est mis à jour, un seul reste à traiter (19/12/2026)
    const [memeConstat] = await this.ds.query<{ id: number }[]>(
      `SELECT id FROM signalement_terrain
          WHERE "agentId" = $1 AND "structureId" = $2 AND etat = $3 AND NOT traite
          ORDER BY id DESC LIMIT 1`,
      [agentId, ecole, presence],
    );
    if (memeConstat)
      await this.ds.query(
        `UPDATE signalement_terrain SET observation = $2, par = $3 WHERE id = $1`,
        [memeConstat.id, observation, auteurDe(u)],
      );
    const [sig] = memeConstat
      ? [memeConstat]
      : await this.ds.query<{ id: number }[]>(
          `INSERT INTO signalement_terrain ("agentId", "structureId", etat, observation, par, donnees, "campagneId")
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, (SELECT id FROM campagne_recensement WHERE "clotureLe" IS NULL ORDER BY debut DESC, id DESC LIMIT 1))
         RETURNING id`,
          [
            agentId,
            ecole,
            presence,
            observation,
            auteurDe(u),
            precision.donnees ? JSON.stringify(precision.donnees) : null,
          ],
        );
    // Ne travaille plus ici, inconnu ici : retiré de la structure tout de suite (15/12/2026 :
    // « pas obligé d'être validé pour prendre effet ») ; le contrôle peut annuler
    if (presence === 'PARTI' || presence === 'INCONNU')
      await this.retirerDeLaStructure(u, agentId, ecole, sig.id, {
        motif: presence,
        visitee: precision.visitee,
      });
  }

  /** Vrai s'il n'était ici qu'« en plus » de son école (constat « travaille aussi ici »). */
  private async plusAussiIci(
    u: UtilisateurConnecte,
    agentId: number,
    ecole: number,
  ) {
    const r = await this.ds.query<{ id: number }[]>(
      `SELECT sg.id FROM signalement_terrain sg JOIN agent_recense a ON a.id = sg."agentId"
        WHERE sg."agentId" = $1 AND sg."structureId" = $2 AND sg.etat = 'AUSSI_ICI'
          AND a."structureId" IS DISTINCT FROM $2`,
      [agentId, ecole],
    );
    if (!r.length) return false;
    await this.ds.query(
      `UPDATE signalement_terrain SET traite = true, "traitePar" = $2, "traiteLe" = now()
        WHERE "agentId" = $1 AND "structureId" = $3 AND etat IN ('AUSSI_ICI', 'ABSENT') AND NOT traite`,
      [agentId, `${u.nom} (corrigé par l’équipe : ne vient pas ici)`, ecole],
    );
    return true;
  }

  /**
   * Ceux qui travaillent aussi dans la structure (deux écoles) sans y être rattachés : ils restent
   * dans la liste de l'appareil après une mise à jour (19/12/2026 : ils disparaissaient, l'équipe
   * les ajoutait de nouveau).
   */
  private aussiIci(ids: number[], codes: string[]) {
    return this.ds.query<
      {
        id: number;
        structureId: number;
        nomComplet: string;
        statut: string;
        matricule: string | null;
        donnees: Record<string, unknown>;
        modifieLe: string;
        aControler: boolean;
        constat: unknown;
        rang: number;
        piecesPrises: string[];
        uniteId: number | null;
        unite: string | null;
        aussi: boolean;
      }[]
    >(
      `SELECT agent_recense.id, ka."structureId", "nomComplet", statut, matricule, (
              SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(donnees) AS e(k, v) WHERE k = ANY($2)
            ) AS donnees, "modifieLe", ${EN_CONTROLE} AS "aControler",
              jsonb_build_object('presence', ka.presence, 'observation', ka.observation, 'par', ka.par, 'le', ka.le) AS constat,
              4 AS rang, ${PIECES_PRISES}, NULL::int AS "uniteId", NULL::text AS unite, true AS aussi
         FROM constat_agent ka JOIN agent_recense ON agent_recense.id = ka."agentId"
        WHERE ka."structureId" = ANY($1) AND ka."campagneId" = ${CAMPAGNE_OUVERTE_SQL}
          AND ka.presence IN ('AUSSI_ICI', 'ABSENT') AND ${SUR_LES_TABLETTES} AND retrait IS NULL
          AND agent_recense."structureId" IS DISTINCT FROM ka."structureId"
          AND EXISTS (SELECT 1 FROM signalement_terrain sg WHERE sg."agentId" = ka."agentId"
                       AND sg."structureId" = ka."structureId" AND sg.etat = 'AUSSI_ICI')
        ORDER BY "nomComplet"`,
      [ids, codes],
    );
  }

  private async retirerDeLaStructure(
    u: UtilisateurConnecte,
    agentId: number,
    structureId: number,
    signalementId: number,
    depart: { motif: 'PARTI' | 'INCONNU'; visitee: number },
  ) {
    const [a] = await this.ds.query<
      {
        structureId: number | null;
        departementId: number | null;
        nom: string;
        fonction: string | null;
      }[]
    >(
      // (fiche sans département : celui de son école ou de son service départemental, 19/12/2026 ;
      // une structure centrale n'en a pas : la DGRHAS)
      `SELECT a."structureId", a."nomComplet" AS nom, coalesce(a."departementId", s."departementId") AS "departementId",
              a.donnees->>'FONCTION_STRUCTURE' AS fonction
         FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId" WHERE a.id = $1`,
      [agentId],
    );
    // (déjà ailleurs : une autre équipe ou le bureau l'a déplacé entre-temps)
    if (!a || a.structureId !== structureId) return;
    const [dest] = await this.ds.query<
      { id: number; regle: string; nom: string }[]
    >(
      `SELECT id, type AS regle, coalesce(nullif(sigle, ''), nom) AS nom FROM structure
        WHERE actif AND ((type = 'DDEPPSA' AND "departementId" = $1) OR type = 'DGRHAS')
        ORDER BY (type = 'DDEPPSA') DESC, id LIMIT 1`,
      [a.departementId || null],
    );
    if (!dest) return;
    if (dest.id !== structureId)
      await this.ds.query(
        `UPDATE agent_recense SET "structureId" = $2, "modifieLe" = now() WHERE id = $1`,
        [agentId, dest.id],
      );
    await this.ds.query(
      `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu) VALUES ($1, $2, $3, $4, $5)`,
      [
        agentId,
        structureId,
        dest.id,
        dest.regle,
        `${LIEU_RECENSEMENT}retrait · signalement ${signalementId}`,
      ],
    );
    await this.journal.log(
      u,
      'RECENSEMENT_RETRAIT_STRUCTURE',
      'agent_recense',
      String(agentId),
      {
        nom: a.nom,
        de: structureId,
        vers: dest.id,
        resume: `Retiré par le recensement : à la disposition de la ${dest.nom}`,
        signalement: signalementId,
      },
    );
    // Le chef s'en va : son poste devient vacant, ici et dans les services et bureaux d'ici ; un poste
    // qu'on lui a donné ailleurs reste le sien (29/12/2026)
    const dici = await this.ds.query<{ id: number }[]>(
      `WITH ${unitesSql('s.id = ANY($1)')} SELECT DISTINCT id FROM u`,
      [[structureId, depart.visitee]],
    );
    await this.rec.libererSesPostes(
      u,
      { id: agentId, structureId, fonction: a.fonction },
      depart.motif,
      dici.map((x) => x.id),
    );
  }

  /**
   * « Ne travaille plus ici » mis par erreur, déjà parti avec l'envoi automatique, puis corrigé
   * (présent, absent ce jour) : l'agent revient dans l'école dont ce constat l'avait retiré
   * (20/12/2026 : il restait à la disposition de la DDEPPSA, ses heures étaient refusées).
   */
  private async corrigerDepart(
    u: UtilisateurConnecte,
    agentId: number,
    ecole: number,
  ) {
    const [sig] = await this.ds.query<{ id: number }[]>(
      `WITH ${unitesSql('s.id = $2')}
       SELECT sg.id FROM signalement_terrain sg JOIN u ON u.id = sg."structureId"
         JOIN placement_fiche pf ON pf."agentId" = sg."agentId" AND pf.lieu = $3 || sg.id
         JOIN agent_recense a ON a.id = sg."agentId"
         ${DISPOSITION_DU_RETRAIT}
        WHERE sg."agentId" = $1 AND sg.etat IN ('PARTI', 'INCONNU') AND NOT sg.traite
          AND a."structureId" = coalesce(d.vers, pf.apres)
        ORDER BY sg.id DESC LIMIT 1`,
      [agentId, ecole, `${LIEU_RECENSEMENT}retrait · signalement `],
    );
    if (sig)
      await this.annulerRetrait(
        u,
        sig.id,
        'corrigé par l’équipe : il travaille ici',
      );
  }

  /**
   * Le contrôle annule un retrait du recensement : l'agent revient dans sa structure. « Relevé de ses
   * fonctions » l'avait aussi mis à la disposition : cette modification s'annule avec, il retrouve sa
   * fonction et, s'il était le chef, son poste (29/12/2026).
   */
  async annulerRetrait(
    u: UtilisateurConnecte,
    id: number,
    pourquoi = 'retrait annulé',
  ) {
    const [r] = await this.ds.query<
      {
        agentId: number;
        avant: number;
        apres: number;
        structureId: number | null;
        /** La modification qui l'a mis à la disposition avec ce retrait, et où il attend. */
        disposition: number | null;
        attendA: number;
      }[]
    >(
      `SELECT pf."agentId", pf.avant, pf.apres, a."structureId", d.id AS disposition, coalesce(d.vers, pf.apres) AS "attendA"
         FROM placement_fiche pf JOIN agent_recense a ON a.id = pf."agentId"
         ${DISPOSITION_DU_RETRAIT}
        WHERE pf.lieu = $1 ORDER BY pf.id DESC LIMIT 1`,
      [`${LIEU_RECENSEMENT}retrait · signalement ${id}`],
    );
    if (!r)
      throw new NotFoundException(
        'Rien à annuler : ce signalement n’a retiré personne de sa structure.',
      );
    const [deja] = await this.ds.query<unknown[]>(
      `SELECT 1 FROM placement_fiche WHERE lieu = $1 LIMIT 1`,
      [`${LIEU_RECENSEMENT}retrait annulé · signalement ${id}`],
    );
    if (deja) throw new BadRequestException('Ce retrait est déjà annulé.');
    if (r.structureId !== r.attendA)
      throw new BadRequestException(
        'L’agent a déjà changé de structure depuis : ouvrez sa fiche pour choisir où il travaille.',
      );
    if (r.disposition) {
      // (déjà validée au contrôle : elle s'annule aussi, sinon il reviendrait sans fonction)
      await this.ds.query(
        `UPDATE modification_recensement SET etat = 'A_CONTROLER' WHERE id = $1`,
        [r.disposition],
      );
      await this.rec.controlerModifications(
        { ...u, role: 'AGENT' },
        [r.disposition],
        'REJETER',
        `Annulée avec son départ (${pourquoi})`,
      );
    }
    if (r.avant !== r.apres)
      await this.ds.query(
        `UPDATE agent_recense SET "structureId" = $2, "modifieLe" = now() WHERE id = $1`,
        [r.agentId, r.avant],
      );
    await this.ds.query(
      `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu) VALUES ($1, $2, $3, 'ANNULATION', $4)`,
      [
        r.agentId,
        r.apres,
        r.avant,
        `${LIEU_RECENSEMENT}retrait annulé · signalement ${id}`,
      ],
    );
    await this.ds.query(
      `UPDATE signalement_terrain SET traite = true, "traitePar" = $2, "traiteLe" = now() WHERE id = $1`,
      [id, `${u.nom} (${pourquoi})`],
    );
    await this.oublierDepart(r.agentId, r.avant);
    await this.rec.rendreSesPostes(u, r.agentId);
    await this.journal.log(
      u,
      'RECENSEMENT_RETRAIT_ANNULE',
      'agent_recense',
      String(r.agentId),
      { de: r.apres, vers: r.avant, signalement: id },
    );
    return { ok: true };
  }

  /**
   * Remis dans l'école qu'on lui avait dit quitter (19/12/2026) : le constat « parti » ou « inconnu »
   * ne tient plus, sinon l'appareil disait encore « Ne travaille plus ici ». La ligne redevient « à
   * voir » ; le signalement, lui, garde l'histoire.
   */
  private async oublierDepart(agentId: number, structureId: number) {
    await this.ds.query(
      `DELETE FROM constat_agent WHERE "agentId" = $1 AND "structureId" = $2 AND presence IN ('PARTI', 'INCONNU')`,
      [agentId, structureId],
    );
  }

  /** Les colonnes de la grille et les statuts possibles, d'après la configuration de la fiche. */
  colonnes() {
    const c = this.rec.config.get();
    return {
      // (le cycle du diplôme juste à côté de son diplôme, 28/12/2026)
      colonnes: placer(c.champs.filter(demandeeSurLeTerrain), 'CYCLE_DIPLOME', {
        apres: 'DIPLOME_PRO',
      }).map((ch) => ({
        code: ch.code,
        // La partie de la fiche (Identité, Famille…) : sur téléphone, une partie repliable
        section: ch.section,
        // « Profession (métier) » (18/12/2026) : le libellé de la fiche, le même partout
        libelle: ch.libelle,
        type: ch.type,
        options: (ch.options ?? []).map((o) => ({
          code: o.code,
          libelle: o.libelle,
        })),
        colonnes: (ch.colonnes ?? []).map((x) => ({
          code: x.code,
          libelle: x.libelle,
          type: x.type,
          // Une case « liste » d'un tableau (le diplôme) : ses choix
          options: (x.options ?? []).map((o) => ({
            code: o.code,
            libelle: o.libelle,
          })),
        })),
        obligatoirePour: ch.obligatoirePour ?? [],
        // Demandée sans être exigée (18/12/2026) : l'adresse e-mail, le téléphone 2…
        facultatif:
          !(ch.obligatoirePour ?? []).length &&
          !EXIGEES_SUR_LE_TERRAIN.includes(ch.code),
        // Demandée seulement si… (le conjoint : marié)
        si: ch.si ?? null,
        // Sans objet pour celui qui est « à la disposition » : il n'a pas de poste (28/12/2026)
        posteSeulement: SANS_OBJET_SANS_POSTE.champs.includes(ch.code),
        aide:
          ch.code === 'FONCTION'
            ? 'Son métier : enseignant, secrétaire, gardien… Ce qu’il fait ici (directeur, surveillant, collaborateur…) se choisit dans « Fonction dans la structure ».'
            : (ch.aide ?? ''),
      })),
      sections: c.sections.map((s) => ({ code: s.code, libelle: s.libelle })),
      statuts: c.statuts
        .filter((s) => s.actif)
        .map((s) => ({ code: s.code, libelle: s.libelle })),
      // Les pièces qu'on peut photographier sur place ; « nombreSelon » : une par ligne (l'acte de
      // chaque enfant, la note de chaque affectation), scannée devant sa ligne (19/12/2026)
      pieces: c.pieces
        // (l'acte de décès se scanne avec la date, dans la fenêtre « Décédé »)
        .filter((p) => p.actif && p.code !== 'ACTE_DECES')
        .map((p) => ({
          code: p.code,
          libelle: p.libelle,
          si: p.si ?? null,
          nombreSelon: p.nombreSelon ?? null,
          // (le bulletin de solde ne se met en avant que pour qui en a un, 20/12/2026)
          exigeePour: p.exigeePour,
          posteSeulement: SANS_OBJET_SANS_POSTE.pieces.includes(p.code),
        })),
    };
  }

  /**
   * Les retours du contrôle au recenseur (DG, 23/11/2026) : ce que la DGRHAS a refusé ou rejeté de
   * son travail, avec le motif, pour qu'il corrige pendant la mission. Seulement le sien.
   */
  async retours(u: UtilisateurConnecte) {
    const auteur = auteurDe(u);
    const c = this.rec.config.get();
    const libelle = (k: string) =>
      k === 'STRUCTURE'
        ? 'école'
        : k === 'TYPE_AGENT'
          ? 'statut'
          : (c.champs.find((x) => x.code === k)?.libelle ?? k).toLowerCase();
    const mods = await this.ds.query<
      {
        id: number;
        le: string | null;
        motif: string | null;
        par: string | null;
        sujet: string;
        ecole: string | null;
        champs: Record<string, unknown>;
      }[]
    >(
      `SELECT m.id, m."controleLe" AS le, m.note AS motif, m."controlePar" AS par,
              a."nomComplet" AS sujet, s.nom AS ecole, m.champs
         FROM modification_recensement m
         JOIN agent_recense a ON a.id = m."agentId"
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE m."faitePar" = $1 AND m.etat = 'REJETEE'
        ORDER BY m."controleLe" DESC NULLS LAST LIMIT 200`,
      [auteur],
    );
    const ajoutes = await this.ds.query<
      {
        id: number;
        sujet: string;
        ecole: string | null;
        contentieux: {
          etat?: string;
          avisControle?: string | null;
          noteControle?: string | null;
          controlePar?: string | null;
          controleLe?: string | null;
          note?: string | null;
          decidePar?: string | null;
          decideLe?: string | null;
        };
      }[]
    >(
      `SELECT a.id, a."nomComplet" AS sujet, s.nom AS ecole, a.contentieux
         FROM agent_recense a
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE a.contentieux->>'ouvertPar' = $1
          AND (a.contentieux->>'etat' = 'REJETE' OR a.contentieux->>'avisControle' = 'DEFAVORABLE')
        LIMIT 200`,
      [auteur],
    );
    const ecoles = await this.ds.query<
      {
        id: number;
        le: string | null;
        motif: string | null;
        par: string | null;
        ecole: string | null;
        absente: boolean;
        unite: boolean;
      }[]
    >(
      `SELECT c.id, c."traiteLe" AS le, c.motif, c."traitePar" AS par,
              c."structureId" IS NULL AS absente, c.proposition->>'unite' IS NOT NULL AS unite, coalesce(s.nom, c.proposition->>'nom') AS ecole
         FROM constat_ecole c
         LEFT JOIN structure s ON s.id = c."structureId"
        WHERE c."utilisateurId" = $1 AND c.decision = 'REFUSEE'
        LIMIT 200`,
      [u.id],
    );
    const lignes = [
      ...mods.map((m) => ({
        cle: `m${m.id}`,
        quoi: 'Correction refusée',
        sujet: m.sujet,
        ecole: m.ecole,
        detail: Object.keys(m.champs ?? {})
          .map(libelle)
          .join(', '),
        motif: m.motif,
        par: m.par,
        le: m.le,
      })),
      ...ajoutes.map((a) => {
        const rejete = a.contentieux.etat === 'REJETE';
        return {
          cle: `a${a.id}${rejete ? 'r' : 'd'}`,
          quoi: rejete
            ? 'Agent ajouté : rejeté par le DG'
            : 'Agent ajouté : avis défavorable du contrôle (le DG décidera)',
          sujet: a.sujet,
          ecole: a.ecole,
          detail: null,
          motif: rejete
            ? (a.contentieux.note ?? null)
            : (a.contentieux.noteControle ?? null),
          par: rejete
            ? (a.contentieux.decidePar ?? null)
            : (a.contentieux.controlePar ?? null),
          le: rejete
            ? (a.contentieux.decideLe ?? null)
            : (a.contentieux.controleLe ?? null),
        };
      }),
      ...ecoles.map((e) => ({
        cle: `e${e.id}`,
        quoi: e.unite
          ? 'Unité à ajouter : refusée'
          : e.absente
            ? 'École ou structure signalée : refusée'
            : 'Correction de la structure refusée',
        sujet: e.ecole ?? 'École',
        ecole: null,
        detail: null,
        motif: e.motif,
        par: e.par,
        le: e.le,
      })),
    ].sort((a, b) => String(b.le ?? '').localeCompare(String(a.le ?? '')));
    return { le: new Date().toISOString(), lignes };
  }

  /**
   * La photo d'une pièce prise sur place (diplôme, acte…) : rangée dans la fiche de l'agent. Un
   * agent d'ailleurs vu dans une école de la mission est permis, comme ses corrections ; un renvoi
   * (réseau coupé) ne la range pas deux fois.
   */
  async pieceTerrain(
    u: UtilisateurConnecte,
    agentId: number,
    s: {
      type?: string;
      cle?: string;
      ecoleId?: string;
      ligne?: string;
      /** « 1 » : reprise d'un papier déjà envoyé, la nouvelle remplace la sienne (19/12/2026). */
      remplace?: string;
    },
    f: Express.Multer.File | undefined,
  ) {
    if (!f)
      throw new BadRequestException(
        'La photo n’est pas arrivée : réessayez avec le réseau.',
      );
    if (!(await this.existent([agentId])).size)
      throw new BadRequestException(
        'Cette fiche n’existe plus dans la base (fusionnée ou supprimée) : la photo n’a pas été rangée.',
      );
    // Retiré de la liste par la DGRHAS entre la prise et l'envoi (20/12/2026)
    if (!this.rec.config.get().pieces.some((x) => x.code === s.type))
      throw new BadRequestException(
        'La DGRHAS ne demande plus ce papier : ouvrez la fiche, « Autres papiers », et retirez-le.',
      );
    const ecoleId = Number(s.ecoleId) || null;
    const qui = await this.auteurDuRattachement(
      u,
      agentId,
      (ecoleId && (await ecolesGardees(this.ds, [ecoleId])).get(ecoleId)) ??
        ecoleId,
    );
    return this.uneFois(u, `piece:${agentId}`, s.cle, async () => {
      // L'acte de naissance d'un enfant : rangé devant cet enfant (1 = le premier), 18/12/2026
      const ligne = Number(s.ligne);
      await this.rec.ajouterPiece(
        qui,
        agentId,
        String(s.type ?? ''),
        f,
        Number.isInteger(ligne) && ligne > 0 && ligne < 50 ? ligne : null,
        s.remplace === '1',
      );
      return { id: agentId };
    });
  }

  /**
   * L'école ouverte sur un appareil suit ce que les autres équipes et le bureau envoient (28/12/2026 : un
   * deuxième téléphone redemandait des papiers déjà reçus). « connue » : l'empreinte de ce que l'appareil
   * a déjà ; rien n'a changé, rien ne repart. Sans les listes communes : l'appareil a les siennes.
   */
  async paquetSiChange(u: UtilisateurConnecte, id: number, connue: string) {
    const s = await this.ecoles.structure(u, id);
    if (s.actif && connue && (await this.empreintes([id])).get(id) === connue)
      return { inchangee: true as const };
    const {
      colonnes: _colonnes,
      sections: _sections,
      statuts: _statuts,
      pieces: _pieces,
      referentiels: _referentiels,
      ...reste
    } = await this.paquet(u, id);
    void [_colonnes, _sections, _statuts, _pieces, _referentiels];
    return reste;
  }

  /**
   * Le paquet d'une structure (école, inspection, DDEPPSA, service, direction… DG, 14/12/2026) : de
   * quoi travailler sur place, même sans connexion.
   */
  async paquet(u: UtilisateurConnecte, id: number) {
    const gardee = (await ecolesGardees(this.ds, [id])).get(id);
    if (gardee) {
      const [g] = await this.ds.query<{ nom: string }[]>(
        `SELECT nom FROM structure WHERE id = $1`,
        [gardee],
      );
      throw new BadRequestException(
        `Cette structure était enregistrée deux fois : la DGRHAS l’a réunie avec « ${g?.nom} ». Cherchez « ${g?.nom} ».`,
      );
    }
    const s = await this.ecoles.structure(u, id);
    if (!s.actif)
      throw new BadRequestException(
        'Cette structure est fermée : elle ne se recense plus.',
      );
    // (avant de lire : ce qu'une autre équipe envoie pendant la lecture se verra au passage suivant)
    const empreinte = (await this.empreintes([id])).get(id) ?? '';
    const champs = this.colonnes();
    const codes = [
      ...champs.colonnes.map((c) => c.code),
      ...LUES_SUR_LE_TERRAIN,
    ];
    const [inspection, responsable, batiments, salles, classes, agents] =
      await Promise.all([
        s.parentId
          ? this.ds.query<{ nom: string }[]>(
              `SELECT nom FROM structure WHERE id = $1`,
              [s.parentId],
            )
          : [],
        s.responsableId
          ? this.ds.query<{ nom: string }[]>(
              `SELECT "nomComplet" AS nom FROM agent_recense WHERE id = $1`,
              [s.responsableId],
            )
          : [],
        this.ds.query<
          {
            id: number;
            nom: string;
            latitude: number | null;
            longitude: number | null;
            precisionGps: number | null;
            localiseLe: string | null;
          }[]
        >(
          `SELECT id, nom, latitude, longitude, "precisionGps", "localiseLe" FROM batiment WHERE "structureId" = $1 ORDER BY nom`,
          [id],
        ),
        this.ds.query<
          {
            id: number;
            nom: string;
            batimentId: number | null;
            type: string | null;
            capacite: number | null;
            etat: string;
          }[]
        >(
          `SELECT id, nom, "batimentId", type, capacite, etat FROM salle WHERE "structureId" = $1 ORDER BY nom`,
          [id],
        ),
        this.ds.query<
          {
            id: number;
            niveau: string;
            autresNiveaux: string[];
            nom: string;
            salleId: number | null;
            effectif: number | null;
            effectifFilles: number | null;
          }[]
        >(
          `SELECT id, niveau, "autresNiveaux", nom, "salleId", effectif, "effectifFilles" FROM classe
            WHERE "structureId" = $1 AND "anneeScolaire" = $2 ORDER BY nom`,
          [id, this.ecoles.annee()],
        ),
        this.ds.query<
          {
            id: number;
            nomComplet: string;
            statut: string;
            matricule: string | null;
            donnees: Record<string, unknown>;
            modifieLe: string;
            aControler: boolean;
            rang: number;
            piecesPrises: string[];
            uniteId: number | null;
            unite: string | null;
          }[]
        >(
          `WITH ${unitesSql('s.id = $1')}
           SELECT agent_recense.id, "nomComplet", statut, matricule, (
                  SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(donnees) AS e(k, v) WHERE k = ANY($2)
                ) AS donnees, "modifieLe", ${EN_CONTROLE} AS "aControler", ${CONSTAT_DE_L_AGENT}, ${RANG_DANS_LA_STRUCTURE} AS rang, ${PIECES_PRISES},
                  ${UNITE_DE_L_AGENT}
             FROM agent_recense JOIN u ON u.id = agent_recense."structureId"
            WHERE ${SUR_LES_TABLETTES} AND retrait IS NULL AND ${PAS_A_LA_DISPOSITION}
            ORDER BY u.n, rang, "nomComplet"`,
          [id, codes],
        ),
      ]);
    const nominations = await this.nominationsDe(agents.map((a) => a.id));
    return {
      telechargeLe: new Date().toISOString(),
      empreinte,
      ecole: {
        id: s.id,
        type: s.type,
        nom: s.nom,
        sigle: s.sigle ?? null,
        cycle: s.cycle,
        localite: s.localite,
        departementId: s.departementId ?? ADMINISTRATION_CENTRALE,
        inspection: inspection[0]?.nom ?? null,
        quartier: s.quartier,
        adresse: s.adresse,
        posteResponsable: posteResponsable(s),
        responsable: responsable[0]?.nom ?? null,
        latitude: s.latitude,
        longitude: s.longitude,
        precisionGps: s.precisionGps,
        localiseLe: s.localiseLe,
        salles: salles.length,
        classes: classes.length,
        constat: (await this.constatsEcoles([id])).get(id) ?? null,
      },
      batiments,
      listeSalles: salles,
      listeClasses: classes,
      ...(await (async () => {
        if (s.type === 'ETABLISSEMENT')
          return { unites: [], unitesProposees: [] };
        const m = await this.unitesDe([id]);
        return {
          unites: m.get(id) ?? [],
          unitesProposees:
            (await this.unitesProposeesDe([id], m)).get(id) ?? [],
        };
      })()),
      edt: this.edtDe(
        s,
        (await this.plagesDe([id])).get(id) ??
          new Map<number, PlageEnseignant[]>(),
      ),
      ...champs,
      referentiels: await this.referentielsEcole(),
      agents: [
        ...agents.map((a) => ({
          ...a,
          nomination: nominations.get(a.id) ?? null,
        })),
        ...(await this.aussiIci([id], codes)).filter(
          (a) => !agents.some((x) => x.id === a.id),
        ),
      ],
    };
  }

  /**
   * Ce que l'équipe envoie : chaque ligne passe par les mêmes règles que la fiche du personnel
   * (valeurs vérifiées, modifications au contrôle comme au recensement) ; un agent absent de nos
   * bases part au contrôle puis à la décision du DG. Une ligne refusée n'empêche pas les autres.
   */
  async envoyer(
    u: UtilisateurConnecte,
    liste: ModificationTerrain[],
    /**
     * L'appareil sait garder une rubrique refusée (28/12/2026) : une case fausse ne retient plus toute
     * la fiche. Une application pas encore mise à jour ne le dit pas : la ligne est refusée en entier.
     */
    partiel = false,
  ) {
    // Un envoi à la fois par compte (19/12/2026) : le réseau coupe, l'appareil renvoie pendant que
    // le serveur traite encore le premier envoi ; sans attendre, l'agent était créé deux fois
    const avant = this.envoisEnCours.get(u.id) ?? Promise.resolve();
    const celuiCi = avant
      .catch(() => undefined)
      .then(() => this.envoyerLignes(u, liste, partiel));
    this.envoisEnCours.set(u.id, celuiCi);
    try {
      return await celuiCi;
    } finally {
      if (this.envoisEnCours.get(u.id) === celuiCi)
        this.envoisEnCours.delete(u.id);
    }
  }
  private envoisEnCours = new Map<string, Promise<unknown>>();

  /** La clé d'un nouvel agent créé sur l'appareil (la même tant qu'il n'a pas reçu la réponse). */
  private cleNouvelAgent(u: UtilisateurConnecte, m: ModificationTerrain) {
    const cle = String(m?.cle ?? '');
    if (m?.agentId || cle.length < 6) return null;
    return createHash('sha256')
      .update(`${u.id}|nouvel-agent|${cle}`)
      .digest('hex');
  }

  private async envoyerLignes(
    u: UtilisateurConnecte,
    liste: ModificationTerrain[],
    partiel: boolean,
  ) {
    if (!Array.isArray(liste) || !liste.length)
      throw new BadRequestException('Rien à envoyer.');
    if (liste.length > 500)
      throw new BadRequestException('Trop de lignes d’un coup (500 au plus).');
    const resultats: {
      cle: string;
      ok: boolean;
      id?: number;
      erreur?: string;
      semblables?: Semblable[];
      /** Enregistrée, sauf ces rubriques : à corriger sur l'appareil. */
      refusees?: RubriqueRefusee[];
    }[] = [];
    // Un envoi rejoué (réseau coupé avant la réponse : la tablette renvoie la même ligne le même
    // jour) rend le même résultat sans rien refaire : pas d'agent créé deux fois, pas de doublon de
    // signalement
    const jour = new Date().toLocaleDateString('en-CA', {
      timeZone: 'Africa/Brazzaville',
    });
    // La fonction se choisit sur place, sauf si le DG l'a retirée des rubriques du terrain
    const demandees = new Set(this.colonnes().colonnes.map((c) => c.code));
    const pasEcrites = LUES_SUR_LE_TERRAIN.filter((k) => !demandees.has(k));
    const empreinte = (m: ModificationTerrain) =>
      createHash('sha256')
        .update(`${u.id}|${jour}|${JSON.stringify(m)}`)
        .digest('hex');
    // Une école réunie avec une autre au bureau depuis : ce travail va à l'école gardée (27/12/2026)
    const gardees = await ecolesGardees(
      this.ds,
      liste.flatMap((m) => [m?.ecoleId, m?.structureId]),
    );
    for (const ligne of liste) {
      let m = ligne;
      const cle = String(m?.cle ?? '');
      const cleEnvoi = empreinte(m);
      if (gardees.size)
        m = {
          ...m,
          ecoleId: gardees.get(Number(m.ecoleId)) ?? m.ecoleId,
          structureId: gardees.get(Number(m.structureId)) ?? m.structureId,
        };
      // Déjà créé par un envoi dont l'appareil n'a pas reçu la réponse, et complété depuis : ce qui
      // a été ajouté va dans SA fiche, il n'est pas créé une deuxième fois (19/12/2026)
      const cleNouveau = this.cleNouvelAgent(u, m);
      if (cleNouveau) {
        const [cree] = await this.ds.query<{ resultat: { id?: number } }[]>(
          `SELECT resultat FROM envoi_terrain WHERE cle = $1`,
          [cleNouveau],
        );
        const id = Number(cree?.resultat?.id) || null;
        if (id && (await this.existent([id])).has(id))
          m = { ...m, agentId: id, structureId: undefined };
      }
      const [deja] = await this.ds.query<
        { resultat: { id?: number; refusees?: RubriqueRefusee[] } }[]
      >(`SELECT resultat FROM envoi_terrain WHERE cle = $1`, [cleEnvoi]);
      // Seul ce qui ne se refait pas sans dommage est reconnu comme un renvoi : créer un agent, un
      // constat (signalement), un « à vérifier ». Une simple correction de la fiche se réapplique
      // (la même valeur ne change rien) : sinon A → B → A le même jour laissait B (18/12/2026)
      const aNePasRefaire = !m?.agentId || !!m?.presence || !!m?.aVerifier;
      if (deja && aNePasRefaire) {
        resultats.push({ cle, ok: true, ...deja.resultat });
        continue;
      }
      const avant = resultats.length;
      const refusees: RubriqueRefusee[] | undefined = partiel ? [] : undefined;
      try {
        const donnees: Record<string, unknown> | undefined =
          m.donnees && typeof m.donnees === 'object'
            ? { ...m.donnees }
            : undefined;
        if (donnees) for (const k of pasEcrites) delete donnees[k];
        const presence = PRESENCES.includes(m.presence as never)
          ? m.presence
          : null;
        // « À la disposition de… » (28/12/2026) : décédé, même personne ou « aussi ici », rien à y mettre
        const disposition =
          m.dispositionId &&
          !['DECEDE', 'DOUBLON', 'AUSSI_ICI'].includes(presence ?? '')
            ? await this.structureDeDisposition(Number(m.dispositionId))
            : null;
        if (disposition) {
          // (il ne travaille pas ici : sa fiche va droit là où il attend, sans passer par la structure visitée)
          const visitee = Number(m.ecoleId ?? m.structureId) || null;
          if (!visitee)
            throw new BadRequestException('Structure visitée inconnue.');
          await this.ecoles.structure(u, visitee);
          m = {
            ...m,
            ecoleId: visitee,
            structureId: undefined,
            uniteId: undefined,
          };
          // (écrites avec sa mise à la disposition : une seule modification au contrôle)
          for (const k of [
            'STATUT_ACTIVITE',
            'FONCTION_STRUCTURE',
            'PRESENCE_POSTE',
          ])
            delete donnees?.[k];
        }
        if (m.agentId && !(await this.existent([Number(m.agentId)])).size)
          throw new BadRequestException(
            'Cette fiche n’existe plus dans la base (fusionnée avec une autre ou supprimée par la DGRHAS). Retirez cette ligne, puis cherchez l’agent à nouveau.',
          );
        // Ce que l'équipe a constaté est gardé (bilan du recensement : qui a été vu, et comment)
        const ecoleConstat = Number(m.ecoleId ?? m.structureId) || null;
        const precision = await this.precisionDuConstat(m, presence);
        const observation =
          [
            precision.texte,
            m.observation
              ? String(m.observation).replace(/\s+/g, ' ').trim()
              : '',
          ]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 500) || null;
        // Un constat (présent, parti, inconnu…) ne se fait que dans une structure de sa mission ou
        // de son périmètre : sinon « Ne travaille plus ici » retirerait un agent de n'importe quelle
        // école du pays (vérification du 17/12/2026)
        if (presence && m.agentId) {
          if (!ecoleConstat)
            throw new BadRequestException('École du constat inconnue.');
          await this.ecoles.structure(u, ecoleConstat);
          if (
            !m.structureId &&
            (presence === 'PRESENT' || presence === 'ABSENT')
          )
            await this.corrigerDepart(u, Number(m.agentId), ecoleConstat);
        }
        // Son bureau choisi sur place : rangé tout de suite, le contrôle voit la modification après
        // coup (rien n'attend la validation, 17/12/2026)
        if (m.uniteId && m.agentId && !m.structureId) {
          if (!ecoleConstat)
            throw new BadRequestException('Structure visitée inconnue.');
          await this.ecoles.structure(u, ecoleConstat);
          await this.rangerDansSonBureau(
            u,
            Number(m.agentId),
            ecoleConstat,
            Number(m.uniteId),
          );
          if (
            !presence &&
            !m.aVerifier &&
            !m.statut &&
            (!donnees || !Object.keys(donnees).length)
          ) {
            resultats.push({ cle, ok: true, id: Number(m.agentId) });
            await this.ds.query(
              `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO NOTHING`,
              [cleEnvoi, JSON.stringify({ id: Number(m.agentId) })],
            );
            continue;
          }
        }
        // Un agent d'une unité de la structure visitée (un bureau de la DGRHAS…) : son constat est
        // noté dans son unité, là où il travaille (17/12/2026), celle qu'on vient de choisir
        const lieuDuConstat =
          m.agentId && ecoleConstat && !m.structureId
            ? await this.uniteDeLAgent(Number(m.agentId), ecoleConstat)
            : ecoleConstat;
        // Rattachement incertain : un signalement à vérifier, l'agent reste où il est
        if (m.aVerifier && m.agentId) {
          if (!ecoleConstat)
            throw new BadRequestException('Structure du signalement inconnue.');
          await this.ecoles.structure(u, ecoleConstat);
          await this.ds.query(
            `INSERT INTO signalement_terrain ("agentId", "structureId", etat, observation, par, "campagneId")
             SELECT $1, $2, 'A_VERIFIER', $3, $4, (SELECT id FROM campagne_recensement WHERE "clotureLe" IS NULL ORDER BY debut DESC, id DESC LIMIT 1)
              WHERE NOT EXISTS (SELECT 1 FROM signalement_terrain WHERE "agentId" = $1 AND "structureId" = $2 AND etat = 'A_VERIFIER' AND NOT traite)`,
            [
              Number(m.agentId),
              ecoleConstat,
              m.noteAVerifier
                ? String(m.noteAVerifier)
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 500) || null
                : observation,
              auteurDe(u),
            ],
          );
          if (
            !presence &&
            !disposition &&
            !m.structureId &&
            !m.statut &&
            (!donnees || !Object.keys(donnees).length)
          ) {
            resultats.push({ cle, ok: true, id: Number(m.agentId) });
            await this.ds.query(
              `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO NOTHING`,
              [cleEnvoi, JSON.stringify({ id: Number(m.agentId) })],
            );
            continue;
          }
        }
        if (presence && m.agentId && ecoleConstat)
          await this.constats.noterAgent(
            u,
            Number(m.agentId),
            lieuDuConstat ?? ecoleConstat,
            presence,
            observation,
            m.constateLe,
            m.dureeSecondes,
          );
        // Il était « à la disposition » (28/12/2026) : vu là où il attend, il n'est pas « présent au
        // poste » ; arrivé dans la structure visitée pour y travailler, il ne l'est plus
        const attendait =
          !!m.agentId &&
          !disposition &&
          (presence === 'PRESENT' || !!m.structureId) &&
          (await this.attendUnPoste(Number(m.agentId)));
        const activite = donnees?.STATUT_ACTIVITE;
        const auPoste =
          presence === 'PRESENT' &&
          !!m.agentId &&
          !disposition &&
          activite !== A_LA_DISPOSITION &&
          (!attendait || !!m.structureId || activite !== undefined);
        // Présent : « Présence au poste : Oui » ; absent, parti, inconnu : un signalement à traiter
        if (presence === 'PRESENT' && m.agentId) {
          // Dit « décédé » ou « même personne » par erreur, puis vu sur place : plus rien à confirmer
          await this.ds.query(
            `UPDATE signalement_terrain SET traite = true, "traitePar" = $3, "traiteLe" = now()
              WHERE "agentId" = $1 AND "structureId" = $2 AND NOT traite AND etat IN ('DECEDE', 'DOUBLON')`,
            [
              Number(m.agentId),
              lieuDuConstat ?? ecoleConstat,
              `${u.nom} (corrigé par l’équipe : présent)`,
            ],
          );
          // Dit « absent ce jour » puis vu le même jour : plus rien à traiter (27/12/2026). Vu un autre
          // jour : son absence reste vraie, et à traiter
          await this.ds.query(
            `UPDATE signalement_terrain SET traite = true, "traitePar" = $3, "traiteLe" = now()
              WHERE "agentId" = $1 AND "structureId" = $2 AND NOT traite AND etat = 'ABSENT'
                AND (le AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'Africa/Brazzaville')::date
                    = ($4::timestamptz AT TIME ZONE 'Africa/Brazzaville')::date`,
            [
              Number(m.agentId),
              lieuDuConstat ?? ecoleConstat,
              `${u.nom} (vu le même jour : présent)`,
              heureDuConstat(m.constateLe),
            ],
          );
          if (auPoste)
            Object.assign(donnees ?? (m.donnees = {}), {
              PRESENCE_POSTE: 'OUI',
            });
        }
        if (presence && presence !== 'PRESENT' && m.agentId) {
          const ecole = lieuDuConstat ?? Number(m.ecoleId ?? m.structureId);
          if (!ecole)
            throw new BadRequestException('École du signalement inconnue.');
          await this.signalerConstat(u, Number(m.agentId), ecole, presence, {
            observation,
            donnees: precision.donnees,
            visitee: ecoleConstat ?? ecole,
          });
          if (!disposition && (!donnees || !Object.keys(donnees).length)) {
            resultats.push({ cle, ok: true, id: Number(m.agentId) });
            // (gardé : un renvoi ne refait pas le signalement)
            await this.ds.query(
              `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO NOTHING`,
              [cleEnvoi, JSON.stringify({ id: Number(m.agentId) })],
            );
            continue;
          }
        }
        const aEcrire =
          auPoste || (attendait && m.structureId)
            ? {
                ...(attendait && m.structureId ? { STATUT_ACTIVITE: '' } : {}),
                ...(donnees ?? {}),
                ...(auPoste ? { PRESENCE_POSTE: 'OUI' } : {}),
              }
            : donnees;
        if (m.agentId) {
          // Un agent enregistré ailleurs (autre département, ou sans école) que l'équipe trouve
          // dans une de SES écoles : permis (DG, 22-23/11/2026 : « nos données ne sont pas fiables,
          // c'est pour ça qu'on recense »), qu'il y soit rattaché, qu'il y travaille aussi (deux
          // écoles) ou qu'on corrige seulement sa fiche ; puis contrôle comme toute modification
          const qui = await this.auteurDuRattachement(
            u,
            Number(m.agentId),
            Number(m.structureId ?? m.ecoleId) || null,
          );
          // (seulement mis à la disposition, ou vu là où il attend : rien d'autre à écrire sur sa fiche)
          if (
            m.structureId ||
            m.statut ||
            Object.keys(aEcrire ?? {}).length ||
            !(disposition || presence === 'PRESENT')
          )
            await this.rec.modifier(
              qui,
              Number(m.agentId),
              {
                ...(aEcrire ? { donnees: aEcrire } : {}),
                ...(m.structureId
                  ? { structureId: Number(m.structureId) }
                  : {}),
                ...(m.statut ? { statut: m.statut } : {}),
                ...(m.lignes && typeof m.lignes === 'object'
                  ? { lignes: m.lignes }
                  : {}),
                recensement: true,
                // (« C'est une autre personne » : même nom, ou même matricule, qu'un autre)
                forcer: !!m.forcer,
              },
              refusees,
            );
          // Vu sur place alors qu'il n'y était qu'« à la disposition » : il y travaille bien
          const ici = Number(m.structureId ?? m.ecoleId) || null;
          if (ici && !disposition && (m.structureId || presence === 'PRESENT'))
            await this.ds.query(
              `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu)
               SELECT a.id, a."structureId", a."structureId", 'RECENSEMENT', $3 FROM agent_recense a
                WHERE a.id = $1 AND a."structureId" = $2 AND ${sqlALaDisposition('a.id', 'a."structureId"')}`,
              [Number(m.agentId), ici, `${LIEU_RECENSEMENT}vu sur place`],
            );
          // Trouvé ici alors qu'une autre équipe l'avait dit « parti » ou « inconnu » ailleurs : réglé
          if (m.structureId)
            await this.ds.query(
              `UPDATE signalement_terrain SET traite = true, "traitePar" = CASE WHEN "structureId" = $2 THEN $4 ELSE $3 END, "traiteLe" = now()
                WHERE "agentId" = $1 AND NOT traite AND etat IN ('PARTI', 'INCONNU')`,
              [
                Number(m.agentId),
                Number(m.structureId),
                `${u.nom} (retrouvé dans une autre école par la mission)`,
                `${u.nom} (remis dans cette école par l’équipe)`,
              ],
            );
          if (m.structureId && !presence)
            await this.oublierDepart(Number(m.agentId), Number(m.structureId));
          // Il arrive ici, et l'équipe a dit dans quel bureau
          if (m.structureId && m.uniteId)
            await this.rangerDansSonBureau(
              u,
              Number(m.agentId),
              Number(m.structureId),
              Number(m.uniteId),
            );
          if (disposition) {
            await this.mettreALaDisposition(
              u,
              Number(m.agentId),
              Number(m.ecoleId),
              disposition,
            );
            // Dit « parti » ou « inconnu » par une autre équipe : on sait maintenant où il en est
            if (presence !== 'PARTI' && presence !== 'INCONNU')
              await this.ds.query(
                `UPDATE signalement_terrain SET traite = true, "traitePar" = $2, "traiteLe" = now()
                  WHERE "agentId" = $1 AND NOT traite AND etat IN ('PARTI', 'INCONNU')`,
                [
                  Number(m.agentId),
                  `${u.nom} (à la disposition de la ${disposition.nom}, dit par la mission)`.slice(
                    0,
                    200,
                  ),
                ],
              );
          }
          resultats.push({ cle, ok: true, id: Number(m.agentId) });
        } else {
          if (!m.statut)
            throw new BadRequestException(
              'Nouvel agent : choisissez son statut.',
            );
          // Déjà dans la base sous une autre école (ou un nom mal écrit) : on ne le recrée pas
          const texte = (v: unknown) =>
            typeof v === 'string' || typeof v === 'number' ? String(v) : '';
          const chercherSemblables = () =>
            this.semblables(
              texte(aEcrire?.NOMS_PRENOMS),
              texte(aEcrire?.DATE_NAISSANCE) || null,
            );
          const arreter = (deja: Semblable[]) =>
            resultats.push({
              cle,
              ok: false,
              erreur: `Déjà dans la base : ${deja
                .map(
                  (d) =>
                    `${d.nomComplet}${d.dateNaissance ? `, né(e) le ${d.dateNaissance.split('-').reverse().join('/')}` : ''} (${d.ecole ?? 'sans école'})`,
                )
                .join(' ; ')}. Si c'est lui : « Il travaille ici ».`,
              semblables: deja,
            });
          if (!m.forcer) {
            const deja = await chercherSemblables();
            if (deja.length) {
              arreter(deja);
              continue;
            }
          }
          let r: { id?: number } | undefined;
          try {
            // À la disposition : sa fiche naît là où il attend, rien ne vient de l'école où on l'a rencontré
            r = await this.rec.creer(
              disposition ? { ...u, role: 'AGENT' } : u,
              {
                statut: m.statut,
                structureId:
                  disposition?.id ??
                  (m.structureId ? Number(m.structureId) : null),
                donnees: {
                  ...(aEcrire ?? {}),
                  ...(disposition ? { STATUT_ACTIVITE: A_LA_DISPOSITION } : {}),
                },
                contentieux:
                  'Ajouté par la mission de recensement sur le terrain',
                recensement: true,
                forcer: !!m.forcer,
                // Une fiche rejetée par le DG n'existe plus pour les équipes (elle ne bloque pas)
                ignorerRejetes: true,
              },
              refusees,
            );
          } catch (e) {
            // La fiche l'a reconnu, mais la recherche du terrain (refaite toutes les 10 minutes) ne le
            // connaissait pas encore (ajouté depuis, par un import ou une saisie) : elle est refaite, et
            // l'équipe reçoit les mêmes choix (« C'est lui » / « Ce n'est pas lui ») qu'un semblable connu
            if (
              e instanceof BadRequestException &&
              /^Déjà recensé/.test(e.message)
            ) {
              await (this.reconstruction ??= this.construireIndex().finally(
                () => (this.reconstruction = null),
              ));
              const deja = await chercherSemblables();
              if (deja.length) {
                arreter(deja);
                continue;
              }
            }
            throw e;
          }
          if (r?.id && cleNouveau)
            await this.ds.query(
              `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO UPDATE SET resultat = EXCLUDED.resultat, le = now()`,
              [cleNouveau, JSON.stringify({ id: r.id })],
            );
          // Tout de suite reconnu par les autres équipes (pas de doublon dans les minutes qui suivent)
          if (r?.id) await this.ajouterALIndex(r.id);
          if (r?.id && disposition)
            await this.tracerDisposition(
              r.id,
              Number(m.ecoleId),
              disposition.id,
            );
          // Ajouté sur place : l'équipe l'a vu (présent) dans cette école
          const vuA = disposition?.id ?? Number(m.structureId);
          if (r?.id && vuA)
            await this.constats.noterAgent(
              u,
              r.id,
              vuA,
              'PRESENT',
              null,
              null,
              m.dureeSecondes,
            );
          // Le bureau où il travaille, choisi avant l'envoi (19/12/2026)
          if (r?.id && m.structureId && m.uniteId)
            await this.rangerDansSonBureau(
              u,
              r.id,
              Number(m.structureId),
              Number(m.uniteId),
            );
          resultats.push({ cle, ok: true, id: r?.id });
        }
      } catch (e) {
        // Une erreur de la base (valeur impossible…) : jamais de message technique en anglais
        const message =
          e instanceof HttpException
            ? ((e.getResponse() as { message?: string | string[] })?.message ??
              e.message)
            : 'Une valeur de cette ligne n’est pas acceptée (une date, un nombre ou un choix mal écrit). Vérifiez la ligne puis renvoyez ; si cela recommence, prévenez la DGRHAS.';
        if (!(e instanceof HttpException))
          this.log.warn(
            `Envoi du terrain refusé (${u.email}, ligne ${cle}) : ${(e as Error).message}`,
          );
        resultats.push({
          cle,
          ok: false,
          erreur: Array.isArray(message) ? message.join(' ; ') : message,
        });
      }
      const r = resultats[avant];
      if (r?.ok && refusees?.length) r.refusees = refusees;
      if (r?.ok)
        await this.ds.query(
          `INSERT INTO envoi_terrain (cle, resultat) VALUES ($1, $2) ON CONFLICT (cle) DO NOTHING`,
          [
            cleEnvoi,
            JSON.stringify({ id: r.id ?? null, refusees: r.refusees }),
          ],
        );
    }
    // (les envois de plus de 30 jours ne servent plus à rien)
    if (Math.random() < 0.02)
      await this.ds.query(
        `DELETE FROM envoi_terrain WHERE le < now() - interval '30 days'`,
      );
    await this.journal.log(u, 'RECENSEMENT_TERRAIN', 'agent_recense', null, {
      envoyees: liste.length,
      faites: resultats.filter((r) => r.ok).length,
      refusees: resultats.filter((r) => !r.ok).length,
      // (les rubriques, pas ce qui y était écrit : de quoi voir ce qui revient souvent à corriger)
      ...(resultats.some((r) => r.refusees)
        ? {
            rubriquesACorriger: [
              ...new Set(
                resultats.flatMap((r) =>
                  (r.refusees ?? []).map(
                    (x) =>
                      this.rec.config
                        .get()
                        .champs.find((c) => c.code === x.code)?.libelle ??
                      x.code,
                  ),
                ),
              ),
            ],
          }
        : {}),
    });
    return { resultats };
  }
}
