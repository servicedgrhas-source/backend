import { lieuDeLaStructure } from './lieu-service';
import {
  type CycleDUnDiplome,
  cyclesDesDiplomes,
  memeDiplome,
  suivreDiplome,
} from './cycle-diplome';
import { ecarteeSemblable, messageEcartee } from './personnes-ecartees.service';
import {
  placementFait,
  placerSansStructure,
} from './placement-general.service';
import { CampagnesRecensementService } from './campagnes-recensement.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { type UtilisateurConnecte, voitToutLePays } from '../auth/auth';
import { CalculMemorise } from '../common/calcul-memorise';
import {
  ENVOIS_SIMULTANES,
  parallele,
  StockageService,
} from '../common/stockage';
import {
  ageRevolu,
  cleCompacte,
  codeCategorie,
  enTexte,
  nettoyerNomPersonne,
  normaliser,
} from '../common/texte';
import { JournalService, ParametresService } from '../core/core.service';
import {
  AgentRecense,
  type AncienResponsable,
  Departement,
  type EtapeStatut,
  EvenementCarriere,
  ModificationRecensement,
  MouvementVolontaire,
  PieceRecensement,
  Structure,
} from '../entities';
import { motsDuNom, ressemblance } from '../common/ressemblance';
import { pairesMemePersonne } from './memes-personnes';
import { lignesSuivies, type SuiteLignes } from './pieces-lignes';
import { SQL_ANCIENNETE_CONCERNE } from './premiere-prise';
import { sansReponseNon } from './rectificatifs';
import {
  laisseParCeChangement,
  libererLesPostes,
  postesLaisses,
  postesQuittes,
  postesTenus,
  rendreLesPostes,
  signerLesDeparts,
  suivreLesChefs,
} from './poste-du-chef';
import { AffectationService } from '../affectation/affectation.service';
import { ControleEffectifsService } from './controle-effectifs.service';
import {
  ConfigRecensementService,
  type ConfigRecensement,
} from './configuration';
import {
  deduire,
  estVide,
  evaluer,
  echellesDe,
  echelonHorsGrille,
  rangEchelon,
  trouverEchelle,
  formaterNom,
  lireValeur,
  prochainAvancement,
  valeurLisible,
} from './valeurs';
import { createHash } from 'crypto';
import { IndexNoms } from '../common/index-noms';
import { souffle } from '../common/souffle';
import { IndexStructures } from './rattachement';
import {
  conditionsCriteres,
  SQL_CATEGORIE,
  SQL_CYCLE,
  SQL_GENRE,
  SQL_LIEU,
  SQL_RETRAITE_CONCERNE,
  SQL_TRANCHE_AGE,
  SQL_TRANCHE_ANCIENNETE,
  sqlAnneeRetraite,
  texteEcrit,
  type AgesRetraite,
  type CriteresAgents,
} from './criteres-agents';
import {
  SQL_TYPE_PERSONNEL,
  TYPES_PERSONNEL,
  typePersonnelDe,
  SQL_LIEU_DU_TYPE,
  SQL_NOM_DU_RATTACHEMENT,
  A_LA_DISPOSITION,
  TYPES_DE_DISPOSITION,
  type LieuDuType,
} from './types-personnel';

/** Périmètre d'un compte : tout (DGRHAS), un département (DDEPPSA), des structures (chef d'établissement, inspection…). */
export type Perimetre =
  | { tous: true }
  | { departementId: number }
  | { structures: number[]; principale: number };

export interface FiltresAgents extends CriteresAgents {
  recherche?: string;
  /** Un statut, ou plusieurs séparés par des virgules (l'un ou l'autre). */
  statut?: string;
  departement?: number;
  /**
   * Administration départementale (DDEPPSA, services départementaux, inspections, écoles) ou
   * administration centrale (qu'aucune DDEPPSA ne gère) : DG, 12/12/2026.
   */
  structures?: 'CENTRALE' | 'DEPARTEMENTALE';
  /** Plusieurs départements à la fois (assistant du DG, 05/12/2026). */
  departements?: number[];
  structure?: number;
  complet?: 'oui' | 'non';
  manque?: string;
  controle?: string;
  /** Toutes les fiches qui présentent au moins une anomalie (doublon, valeur fausse, incohérence…). */
  anomalies?: boolean;
  /** Agents ajoutés au recensement : A_CONTROLER, A_DECIDER, ACCEPTES ou REJETES. */
  ajout?: string;
  /** Agents ajoutés pendant ce recensement (campagne). */
  campagne?: number;
  /** Une catégorie du centre de contrôle des effectifs (« En attente de matricule »…). */
  effectif?: string;
  /**
   * Où la fiche est rattachée : un type de structure (ETABLISSEMENT, INSPECTION, DDEPPSA…), ou
   * SANS_LIEU (aucune structure, un lieu de service écrit), SANS_RIEN (ni structure ni lieu écrit),
   * A_LA_DISPOSITION (sans poste, attend une affectation à la DDEPPSA ou à la DGRHAS, 28/12/2026).
   */
  rattachement?: string;
  /**
   * Volontaires et communautaires selon la bourse (DG, 02/12/2026) : VOLONTAIRE ou COMMUNAUTAIRE
   * (payés par cette bourse), PAYE (par l'une ou l'autre), NON_PAYE (sur aucune des deux) ;
   * CONTROLES : les agents comptés au tableau de bord (DG, 04/12/2026), sans les volontaires et
   * communautaires non payés.
   */
  bourse?: string;
  page?: number;
}

export interface FicheDto {
  statut?: string;
  structureId?: number | null;
  donnees?: Record<string, unknown>;
  /** Par type de pièce : les lignes du tableau qui restent, vues par le téléphone (20/12/2026). */
  lignes?: Record<string, SuiteLignes>;
  forcer?: boolean;
  /**
   * Agent rencontré au recensement, absent des bases : la fiche est mise en contentieux (un texte :
   * le motif, par exemple « Ajouté depuis le rapport de fin d’année … de la DDEPPSA … »).
   */
  contentieux?: boolean | string;
  /** Modification faite depuis le Recensement : elle part au contrôle (DG, 30/10/2026). */
  recensement?: boolean;
  /** Création : une fiche rejetée par le DG ne compte pas comme « déjà recensé » (ajouts du terrain). */
  ignorerRejetes?: boolean;
}

/**
 * Une rubrique refusée à l'envoi du terrain (28/12/2026). Une seule case fausse (une adresse e-mail mal
 * écrite) retenait toute la fiche sur le téléphone : elle seule y reste à corriger, le reste est enregistré.
 */
export interface RubriqueRefusee {
  code: string;
  erreur: string;
  /** Cette identité est déjà celle d'un autre agent : l'équipe peut dire que c'est une autre personne. */
  deja?: boolean;
}

export interface ChangementStatutDto {
  statut: string;
  /** Date d'effet (texte d'intégration…). */
  date?: string | null;
  texte?: string | null;
  matricule?: string | null;
}

const PAR_PAGE = 50;
/** Contrôles qui sont des problèmes de fiche (l'avancement dû est une échéance, pas une erreur). */
const ANOMALIES_FICHE = (code: string) => code !== 'AVANCEMENT_DU';
const jourIso = () => new Date().toISOString().slice(0, 10);
/** 24 → « 2 ans », 28 → « 2 ans et 4 mois ». */
export const duree = (mois: number) => {
  const a = Math.floor(mois / 12);
  const m = mois % 12;
  return [a && `${a} an${a > 1 ? 's' : ''}`, m && `${m} mois`]
    .filter(Boolean)
    .join(' et ');
};
export const numeroFiche = (id: number) => `REC-${String(id).padStart(6, '0')}`;

/** Étape du parcours d'un agent (statut, date d'effet, texte). */
export function etape(
  statut: string,
  par: string | null,
  depuis: string | null = null,
  texte: string | null = null,
): EtapeStatut {
  return { statut, depuis, texte, par, le: new Date().toISOString() };
}

/** Parcours d'une fiche, avec le statut actuel en dernier (fiches antérieures à l'historique). */
export function parcoursDe(a: Pick<AgentRecense, 'parcours' | 'statut'>) {
  const p = [...(a.parcours ?? [])];
  if (!p.length || p[p.length - 1].statut !== a.statut)
    p.push({ statut: a.statut, depuis: null, texte: null, par: null, le: '' });
  return p;
}

const STATUTS_ETAT = ['FONCTIONNAIRE', 'CONTRACTUEL'];
/** La même valeur d'une rubrique ; « pas de rectificatif » et rien, c'est pareil (29/12/2026). */
const memeValeur = (code: string, x: unknown, y: unknown) =>
  JSON.stringify(sansReponseNon(code, x) ?? null) ===
  JSON.stringify(sansReponseNon(code, y) ?? null);

/** Fiche ajoutée au recensement qui attend encore le contrôle ou la décision du DG. */
export const enAttente = (c: { etat: string } | null | undefined) =>
  c?.etat === 'EN_COURS' || c?.etat === 'CONTROLE';

/** « Même personne probable » déjà calculé, par empreinte des fiches lues (voir `controles`). */
const MEMES_PERSONNES = new Map<string, number[]>();
/** Volontaires encore payés qui figurent aussi comme agents de l'État, par empreinte de ce qui est comparé. */
const VOLONTAIRES_ETAT = new Map<string, number[]>();
/** L'empreinte exacte de ce qu'un calcul lit : une seule lettre changée la change. */
const empreinteDe = async (lignes: Iterable<unknown>) => {
  const souffler = souffle();
  const h = createHash('sha1');
  for (const l of lignes) {
    await souffler();
    h.update(JSON.stringify(l));
  }
  return h.digest('hex');
};
/** Le résultat gardé pour cette empreinte ; sinon il est calculé, puis gardé. */
async function dejaCalcule(
  memoire: Map<string, number[]>,
  cle: string,
  calculer: () => Promise<number[]>,
) {
  const garde = memoire.get(cle);
  if (garde) return garde;
  const r = await calculer();
  memoire.delete(cle);
  memoire.set(cle, r);
  // Quelques périmètres seulement (DGRHAS, une DDEPPSA, une école…)
  const [ancienne] = memoire.keys();
  if (memoire.size > 8 && ancienne) memoire.delete(ancienne);
  return r;
}

/**
 * Contrôles déjà calculés, par périmètre (DG, 17/11/2026 : le tableau de bord ne doit pas tout
 * recalculer à chaque ouverture). Rendus seulement si l'empreinte exacte des lignes lues est la même
 * (xmin change à chaque modification) : jamais de chiffre périmé après une correction.
 */
const CONTROLES_GARDES = new Map<
  string,
  { empreinte: string; resultat: Promise<ControlesCalcules> }
>();
/** Contrôles en train de se calculer, par périmètre : un seul à la fois (voir `calculerAuTour`). */
const CONTROLES_EN_COURS = new Map<string, Promise<unknown>>();
/** Tableau de bord du personnel déjà calculé, par périmètre (voir `tableau`). */
const TABLEAUX_GARDES = new Map<
  string,
  { jour: string; memoire: CalculMemorise<TableauCalcule> }
>();
type TableauCalcule = Awaited<
  ReturnType<RecensementService['calculerTableau']>
>;
type ControlesCalcules = Awaited<
  ReturnType<RecensementService['calculerControles']>
>;

/** Qui a fait la modification, tel que le contrôle le lit : un recenseur avec son identifiant. */
export const auteurDe = (u: UtilisateurConnecte) =>
  /^rg-\d{3}-/i.test(u.email ?? '')
    ? `${u.nom} (recenseur ${u.email.toUpperCase()})`
    : u.nom;

@Injectable()
export class RecensementService {
  constructor(
    @InjectRepository(AgentRecense) readonly agents: Repository<AgentRecense>,
    @InjectRepository(PieceRecensement)
    readonly pieces: Repository<PieceRecensement>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    @InjectRepository(Structure)
    private readonly structures: Repository<Structure>,
    readonly config: ConfigRecensementService,
    private readonly journal: JournalService,
    private readonly stockage: StockageService,
    private readonly affectation: AffectationService,
    private readonly params: ParametresService,
    private readonly effectifs: ControleEffectifsService,
    private readonly campagnes: CampagnesRecensementService,
  ) {
    // Au démarrage : le tableau de tout le pays est préparé, le premier visiteur n'attend pas
    this.tableauMemorise(this.filtrePerimetre({ tous: true }), {
      role: 'ADMIN',
    } as UtilisateurConnecte).memoire.prechauffer(90_000);
    // Règles des pièces revues : ce qui manque à chaque fiche est recalculé une fois, en arrière-plan
    setTimeout(() => void this.reevaluerApresRevision(), 120_000).unref();
  }

  /**
   * Révision 14 (23/12/2026) : le papier « Prise de service » est demandé ; révision 15 (28/12/2026) :
   * la note d'affectation elle-même. Les fiches gardent ce qui leur manque : on le recalcule une seule
   * fois pour toutes, puis on le note dans les paramètres.
   */
  private async reevaluerApresRevision() {
    const CLE_FAIT = 'RECENSEMENT_REEVALUE';
    const REVISION_PIECES = 15;
    try {
      const fait = await this.agents.query<{ valeur: string }[]>(
        `SELECT valeur FROM parametre WHERE cle = $1`,
        [CLE_FAIT],
      );
      if (Number(fait[0]?.valeur ?? 0) >= REVISION_PIECES) return;
      // Seules les fiches qui changent ; par lots, avec une pause, sans charger le serveur
      const ids = (
        await this.agents.query<{ id: number }[]>(
          `SELECT id FROM agent_recense
            WHERE NOT coalesce(manques->'pieces' @> '[{"code":"NOTE_AFFECTATION"}]'::jsonb, false)
            ORDER BY id`,
        )
      ).map((x) => x.id);
      for (let i = 0; i < ids.length; i += 500) {
        await this.reevaluer(ids.slice(i, i + 500), true);
        await new Promise((r) => setTimeout(r, 150));
      }
      await this.agents.query(
        `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3)
         ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
        [
          CLE_FAIT,
          String(REVISION_PIECES),
          'Dernière révision des pièces pour laquelle les fiches ont été recalculées',
        ],
      );
    } catch (e) {
      console.error('Recalcul des fiches après révision', e);
    }
  }

  /** Le recensement ouvert : ce que le recensement produit est rangé sous lui. */
  async campagneOuverte() {
    return (await this.campagnes.ouverte())?.id ?? null;
  }

  /* ------------------------------ Périmètre ------------------------------ */

  async perimetre(u: UtilisateurConnecte): Promise<Perimetre> {
    if (voitToutLePays(u)) return { tous: true };
    // Visiteur limité à un département (ou à une structure, plus bas) par son compte
    if (u.role === 'VISITEUR' && u.departementId && !u.structureId)
      return { departementId: u.departementId };
    if (u.role === 'DDEPPSA') {
      if (!u.departementId)
        throw new ForbiddenException(
          'Compte DDEPPSA sans département : l’administrateur doit indiquer son département.',
        );
      return { departementId: u.departementId };
    }
    // Recenseur de la mission de terrain : les structures des départements de sa mission (0 :
    // l'administration centrale, sans département)
    if (u.role === 'RECENSEUR') {
      const lignes = await this.structures.query<{ id: number }[]>(
        `SELECT s.id FROM structure s JOIN recenseur r ON coalesce(s."departementId", 0) = ANY(r.departements)
          WHERE r."utilisateurId" = $1
         UNION
         SELECT c."structureId" FROM constat_ecole c JOIN recenseur r ON r."utilisateurId" = $1
          WHERE c."utilisateurId" = $1 AND c."structureId" IS NOT NULL
            AND (c.correction->>'departementId')::int = ANY(r.departements)
            AND coalesce(c.decision, '') <> 'REFUSEE'`,
        [u.id],
      );
      if (!lignes.length)
        throw new ForbiddenException(
          'Aucun département dans votre mission : la DGRHAS doit vous en donner un.',
        );
      return { structures: lignes.map((l) => l.id), principale: lignes[0].id };
    }
    if (u.role === 'STRUCTURE' || (u.role === 'VISITEUR' && u.structureId)) {
      if (!u.structureId)
        throw new ForbiddenException(
          'Compte de structure sans établissement : l’administrateur doit indiquer sa structure (Administration › Utilisateurs).',
        );
      // L'établissement du compte et ce qui est rattaché en dessous (une inspection voit ses écoles)
      const lignes = await this.structures.query<{ id: number }[]>(
        `WITH RECURSIVE s AS (SELECT id FROM structure WHERE id = $1
           UNION SELECT t.id FROM structure t JOIN s ON t."parentId" = s.id)
         SELECT id FROM s`,
        [u.structureId],
      );
      return { structures: lignes.map((l) => l.id), principale: u.structureId };
    }
    throw new ForbiddenException(
      'Vous n’avez pas les droits pour cette action',
    );
  }

  /**
   * Une école corrigée par le contrôle (localité, département, inspection) : les fiches qui lui
   * sont rattachées suivent (lieu de service, inspection, ville, département).
   */
  async realignerSurEcole(structureId: number, auteur: string) {
    const s = await this.structures.findOne({ where: { id: structureId } });
    if (!s) return 0;
    const agents = await this.agents.find({ where: { structureId } });
    for (const a of agents) {
      const d = { ...a.donnees };
      await this.completerDepuisStructure(d, s);
      if (!s.localite) delete d.VILLE;
      a.donnees = d;
      Object.assign(a, await this.colonnes(d), { modifiePar: auteur });
      await this.agents.save(a);
    }
    return agents.length;
  }

  dansPerimetre(
    p: Perimetre,
    a: Pick<AgentRecense, 'departementId' | 'structureId'>,
  ) {
    if ('tous' in p) return true;
    if ('departementId' in p) return a.departementId === p.departementId;
    return a.structureId !== null && p.structures.includes(a.structureId);
  }

  filtrePerimetre(
    p: Perimetre,
    alias = 'a',
  ): { sql: string; params: unknown[] } {
    // (les fiches de la base des retraits ne comptent plus nulle part : 23/11/2026)
    const hors = `${alias}.retrait IS NULL`;
    if ('tous' in p) return { sql: hors, params: [] };
    if ('departementId' in p)
      return {
        sql: `${hors} AND ${alias}."departementId" = $X`,
        params: [p.departementId],
      };
    return {
      sql: `${hors} AND ${alias}."structureId" = ANY($X)`,
      params: [p.structures],
    };
  }

  /** Structures où le compte peut rattacher un agent (pour la liste du formulaire). */
  async structuresPermises(u: UtilisateurConnecte) {
    const p = await this.perimetre(u);
    const toutes = await this.structures.find({
      where: { actif: true },
      order: { ordre: 'ASC', nom: 'ASC' },
    });
    // Toutes les structures, DGRHAS comprise : son personnel se rattache comme celui des autres
    // directions (DG, 24/10/2026 : « le personnel du cabinet, des directions… »)
    return toutes
      .filter((s) =>
        'tous' in p
          ? true
          : 'departementId' in p
            ? s.departementId === p.departementId
            : p.structures.includes(s.id),
      )
      .map((s) => ({
        id: s.id,
        nom: s.nom,
        sigle: s.sigle,
        type: s.type,
        departementId: s.departementId,
        parentId: s.parentId,
        cycle: s.cycle,
        localite: s.localite,
      }));
  }

  /* ------------------------------ Rattachement automatique ------------------------------ */

  /**
   * Fiches sans structure : rattachées à l'école, l'inspection ou la DDEPPSA de leur lieu de service
   * quand une seule correspond (rattachement.ts). Un rattachement choisi à la main n'est jamais
   * touché. Renvoie le nombre de fiches rattachées.
   */
  async rattacherAutomatiquement(ids?: number[]) {
    // Après le placement général (30/11/2026), toute fiche sans structure est placée de la même
    // façon (lieu reconnu, nom proche, école créée sous son inspection, sinon sa DDEPPSA) : plus
    // aucun agent ne flotte
    if (await placementFait(this.agents.manager))
      return this.agents.manager.transaction(
        async (m) =>
          (await placerSansStructure(m, ids ?? null, null)).placees.length,
      );
    const fiches = await this.agents.query<
      {
        id: number;
        lieu: string;
        departementId: number | null;
        cycle: string | null;
      }[]
    >(
      `SELECT id, donnees->>'LIEU_SERVICE' AS lieu, "departementId", donnees->>'CYCLE' AS cycle FROM agent_recense
        WHERE "structureId" IS NULL AND coalesce(donnees->>'LIEU_SERVICE', '') <> ''
          AND NOT (coalesce(liaison, '{}'::jsonb) ? 'detache')
          ${ids ? 'AND id = ANY($1)' : ''}`,
      ids ? [ids] : [],
    );
    if (!fiches.length) return 0;
    const index = new IndexStructures(
      await this.structures.find({
        where: {
          actif: true,
          type: In(['ETABLISSEMENT', 'INSPECTION', 'DDEPPSA']),
        },
        select: [
          'id',
          'type',
          'nom',
          'sigle',
          'cycle',
          'departementId',
          'anciensNoms',
        ],
      }),
    );
    const paires = fiches
      .map(
        (f) =>
          [f.id, index.trouver(f.lieu, f.departementId, f.cycle)?.id] as const,
      )
      .filter((p): p is readonly [number, number] => !!p[1]);
    for (let i = 0; i < paires.length; i += 1000) {
      const lot = paires.slice(i, i + 1000);
      await this.agents.query(
        `UPDATE agent_recense a SET "structureId" = v.s,
                liaison = coalesce(a.liaison, '{}'::jsonb) || '{"rattachementAuto": true}'::jsonb
           FROM unnest($1::int[], $2::int[]) AS v(id, s)
          WHERE a.id = v.id AND a."structureId" IS NULL`,
        [lot.map((p) => p[0]), lot.map((p) => p[1])],
      );
    }
    return paires.length;
  }

  /* ------------------------------ Référentiels ------------------------------ */

  private depsCache: {
    parCode: Map<string, number>;
    parId: Map<number, Departement>;
  } | null = null;
  async departements() {
    if (!this.depsCache) {
      const deps = await this.deps.find();
      this.depsCache = {
        parCode: new Map(deps.map((d) => [d.code, d.id])),
        parId: new Map(deps.map((d) => [d.id, d])),
      };
    }
    return this.depsCache;
  }

  /**
   * Le cycle de chaque diplôme, d'après la table de la DGRHAS (« Règles des diplômes et grades ») ;
   * gardé une minute : un import écrit des milliers de fiches.
   */
  private cyclesCache: { lu: number; cycles: CycleDUnDiplome[] } | null = null;
  async cyclesDesDiplomes() {
    if (!this.cyclesCache || Date.now() - this.cyclesCache.lu > 60_000)
      this.cyclesCache = {
        lu: Date.now(),
        cycles: cyclesDesDiplomes([
          ...(await this.affectation.reglesParCode()).values(),
        ]),
      };
    return this.cyclesCache.cycles;
  }

  /* ------------------------------ Lecture ------------------------------ */

  /** Conditions SQL des filtres de la base du personnel (liste, bottin, export). */
  private async filtres(u: UtilisateurConnecte, f: FiltresAgents) {
    const p = await this.perimetre(u);
    const conds: string[] = [];
    const params: unknown[] = [];
    const ajouter = (sql: string, ...vals: unknown[]) => {
      let s = sql;
      for (const v of vals) {
        params.push(v);
        s = s.replace('$X', `$${params.length}`);
      }
      conds.push(s);
    };
    const fp = this.filtrePerimetre(p);
    ajouter(fp.sql, ...fp.params);
    if (f.recherche?.trim()) {
      const brut = f.recherche.trim();
      // Date de naissance : « 05/03/1990 » ou « 1990-03-05 »
      const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(brut);
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(brut);
      if (fr || iso)
        ajouter(
          'a."dateNaissance" = $X::date',
          fr
            ? `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`
            : brut,
        );
      else {
        const t = `%${normaliser(brut)}%`;
        const chiffres = brut.replace(/\D/g, '');
        // Chaque mot du nom, dans n'importe quel ordre : « Jean Paul MOUANDA » trouve « MOUANDA Jean Paul »
        const mots = normaliser(brut)
          .split(/[\s,;-]+/)
          .filter((m) => m.length >= 2)
          .slice(0, 6);
        const parMots = mots.length
          ? `(${mots.map(() => `a."nomNormalise" LIKE $X`).join(' AND ')})`
          : 'false';
        ajouter(
          `(${parMots} OR a."nomNormalise" LIKE $X OR upper(coalesce(a."numeroFiche",'')) LIKE $X OR upper(coalesce(a.matricule,'')) LIKE $X OR translate(upper(coalesce(a.donnees->>'LIEU_SERVICE','')), 'ÀÁÂÄÇÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜ', 'AAAACEEEEIIIIOOOOUUUU') LIKE $X${chiffres.length >= 4 ? ` OR regexp_replace(coalesce(a.telephone,''),'\\D','','g') LIKE $X` : ''})`,
          ...mots.map((m) => `%${m}%`),
          t,
          t,
          t,
          t,
          ...(chiffres.length >= 4 ? [`%${chiffres}%`] : []),
        );
      }
    }
    // Agents ajoutés au recensement : à contrôler, à décider par le DG, acceptés, rejetés
    const etatAjout: Record<string, string> = {
      A_CONTROLER: 'EN_COURS',
      A_DECIDER: 'CONTROLE',
      ACCEPTES: 'CONFIRME',
      REJETES: 'REJETE',
    };
    if (f.ajout && etatAjout[f.ajout])
      ajouter(`a.contentieux->>'etat' = $X`, etatAjout[f.ajout]);
    if (f.campagne) ajouter('a."campagneRecensementId" = $X', f.campagne);
    if (f.statut) ajouter(`a.statut = ANY(string_to_array($X, ','))`, f.statut);
    if (f.departement) ajouter('a."departementId" = $X', f.departement);
    // Administration centrale ou départementale (DG, 12/12/2026)
    if (f.structures)
      ajouter(
        `EXISTS (SELECT 1 FROM structure sc WHERE sc.id = a."structureId" AND sc."departementId" IS ${f.structures === 'DEPARTEMENTALE' ? 'NOT NULL' : 'NULL'})`,
      );
    if (f.departements?.length)
      ajouter('a."departementId" = ANY($X::int[])', f.departements);
    if (f.structure) ajouter('a."structureId" = $X', f.structure);
    // Payé en bourse : lié à une inscription en poste du registre des volontaires et communautaires
    const enBourse = `EXISTS (SELECT 1 FROM volontaire vb WHERE vb.id = a."volontaireId" AND vb.statut = 'EN_POSTE'`;
    const vc = `a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')`;
    if (f.bourse === 'VOLONTAIRE' || f.bourse === 'COMMUNAUTAIRE')
      ajouter(`${vc} AND ${enBourse} AND vb.population = $X)`, f.bourse);
    else if (f.bourse === 'PAYE') conds.push(`${vc} AND ${enBourse})`);
    else if (f.bourse === 'NON_PAYE') conds.push(`${vc} AND NOT ${enBourse})`);
    else if (f.bourse === 'CONTROLES')
      conds.push(`NOT (${vc} AND NOT ${enBourse}))`);
    const lieuEcrit = `coalesce(trim(a.donnees->>'LIEU_SERVICE'), '') <> ''`;
    if (f.rattachement === 'SANS_LIEU')
      conds.push(`a."structureId" IS NULL AND ${lieuEcrit}`);
    else if (f.rattachement === 'SANS_RIEN')
      conds.push(`a."structureId" IS NULL AND NOT (${lieuEcrit})`);
    else if (f.rattachement === A_LA_DISPOSITION)
      ajouter(`a.donnees->>'STATUT_ACTIVITE' = $X`, A_LA_DISPOSITION);
    else if (f.rattachement && /^[A-Z_]{1,40}$/.test(f.rattachement))
      ajouter(
        `EXISTS (SELECT 1 FROM structure s WHERE s.id = a."structureId" AND s.type = $X)`,
        f.rattachement,
      );
    conditionsCriteres(
      f,
      f.retraite
        ? await this.agesRetraite()
        : { parCategorie: {}, defaut: null },
      ajouter,
    );
    if (f.complet === 'oui') conds.push('a.complet');
    if (f.complet === 'non') conds.push('NOT a.complet');
    if (f.manque) {
      if (f.manque.startsWith('piece:'))
        ajouter(
          `a.manques->'pieces' @> $X::jsonb`,
          JSON.stringify([{ code: f.manque.slice(6) }]),
        );
      else ajouter(`a.manques->'champs' ? $X`, f.manque);
    }
    let ctl: Awaited<ReturnType<RecensementService['controles']>> | null = null;
    if (f.controle || f.anomalies) {
      ctl = await this.controles(u);
      const ids = f.controle
        ? (ctl.ids.get(f.controle) ?? new Set<number>())
        : new Set(
            [...ctl.ids]
              .filter(([code]) => ANOMALIES_FICHE(code))
              .flatMap(([, s]) => [...s]),
          );
      ajouter('a.id = ANY($X)', [...ids]);
    }
    if (f.effectif)
      ajouter('a.id = ANY($X)', await this.effectifs.ids(f.effectif));
    return { where: conds.join(' AND ') || 'TRUE', params, ctl };
  }

  /** Âge de la retraite par catégorie (Référentiels › Catégories d'agents), et l'âge général. */
  async agesRetraite(): Promise<AgesRetraite> {
    const lignes = await this.agents.query<
      { code: string; age: string | null }[]
    >(
      `SELECT code, donnees->>'ageRetraite' AS age FROM referentiel WHERE type = 'CATEGORIE_AGENT' AND actif`,
    );
    return {
      parCategorie: Object.fromEntries(
        lignes
          .filter((x) => Number(x.age) > 0)
          .map((x) => [x.code, Number(x.age)]),
      ),
      defaut: this.config.get().ageRetraite || null,
    };
  }

  /**
   * Compter les agents (catalogue des calculs) : le total, et la répartition demandée. Les mêmes
   * conditions que la liste : ouvrir la liste donne exactement ce nombre de fiches.
   */
  async compter(
    u: UtilisateurConnecte,
    f: FiltresAgents,
    par?:
      | 'statut'
      | 'departement'
      | 'genre'
      | 'categorie'
      | 'cycle'
      | 'lieu'
      | 'age'
      | 'retraite'
      | 'typePersonnel'
      | 'grade'
      | 'diplome'
      | 'specialite'
      | 'anciennete',
  ): Promise<{ total: number; lignes: { cle: string; n: number }[] }> {
    const { where, params } = await this.filtres(u, f);
    const cle = !par
      ? null
      : {
          statut: 'a.statut',
          departement: `coalesce(a."departementId"::text, 'INCONNU')`,
          genre: SQL_GENRE,
          categorie: SQL_CATEGORIE,
          cycle: SQL_CYCLE,
          lieu: SQL_LIEU,
          age: SQL_TRANCHE_AGE,
          // Rubriques écrites librement (assistant, 05/12/2026) : regroupées telles qu'écrites
          typePersonnel: SQL_TYPE_PERSONNEL,
          grade: texteEcrit('GRADE'),
          diplome: texteEcrit('DIPLOME_PRO'),
          specialite: texteEcrit('SPECIALITE'),
          anciennete: SQL_TRANCHE_ANCIENNETE,
          retraite:
            par === 'retraite'
              ? sqlAnneeRetraite(await this.agesRetraite())
              : '',
        }[par];
    const concerne =
      par === 'retraite'
        ? ` AND ${SQL_RETRAITE_CONCERNE}`
        : par === 'anciennete'
          ? ` AND ${SQL_ANCIENNETE_CONCERNE}`
          : '';
    if (!cle) {
      const [{ n }] = await this.agents.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM agent_recense a WHERE ${where}`,
        params,
      );
      return { total: n, lignes: [] };
    }
    const lignes = await this.agents.query<{ cle: string; n: number }[]>(
      `SELECT ${cle} AS cle, count(*)::int AS n FROM agent_recense a WHERE ${where}${concerne} GROUP BY 1`,
      params,
    );
    return { total: lignes.reduce((s, l) => s + l.n, 0), lignes };
  }

  /** Les fiches d'une liste filtrée, dans son ordre (export Excel), en une seule requête. */
  async idsFiltres(u: UtilisateurConnecte, f: FiltresAgents, limite: number) {
    const { where, params } = await this.filtres(u, f);
    return (
      await this.agents.query<{ id: number }[]>(
        `SELECT a.id FROM agent_recense a WHERE ${where} ORDER BY a."nomNormalise", a.id LIMIT ${Math.max(1, Math.floor(limite))}`,
        params,
      )
    ).map((x) => x.id);
  }

  /**
   * Recherche rapide (« Retrouver un dossier » du tableau de bord, 17/11/2026) : le nom (tous les
   * mots, dans n'importe quel ordre), le matricule ou le n° de fiche, dans le périmètre du compte.
   * Sans le lieu de service (dans les rubriques de la fiche, long à lire) ; 8 fiches au plus.
   */
  async rechercheRapide(u: UtilisateurConnecte, texte: string) {
    const brut = (texte ?? '').trim().slice(0, 120);
    const mots = normaliser(brut)
      .split(/[\s,;-]+/)
      .filter((m) => m.length >= 2)
      .slice(0, 6);
    if (!mots.length) return { total: 0, lignes: [] };
    const fp = this.filtrePerimetre(await this.perimetre(u));
    const params: unknown[] = [...fp.params];
    let perimetre = fp.sql;
    fp.params.forEach(
      (_, i) => (perimetre = perimetre.replace('$X', `$${i + 1}`)),
    );
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const parNom = mots
      .map(
        (m) =>
          `a."nomNormalise" LIKE ${p(`%${m.replace(/[\\%_]/g, '\\$&')}%`)}`,
      )
      .join(' AND ');
    const code = p(`%${brut.toUpperCase().replace(/[\\%_]/g, '\\$&')}%`);
    const lignes = await this.agents.query<
      {
        id: number;
        nomComplet: string;
        statut: string;
        dateNaissance: string | null;
        matricule: string | null;
        lieuNaissance: string | null;
        structureNom: string | null;
        total: number;
      }[]
    >(
      `SELECT a.id, a."nomComplet", a.statut, a."dateNaissance", a.matricule, s.nom AS "structureNom",
              nullif(trim(a.donnees->>'LIEU_NAISSANCE'), '') AS "lieuNaissance",
              count(*) OVER ()::int AS total
         FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId"
        WHERE ${perimetre}
          AND ((${parNom}) OR upper(coalesce(a.matricule, '')) LIKE ${code}
               OR upper(coalesce(a."numeroFiche", '')) LIKE ${code})
        ORDER BY (${parNom}) DESC, a."nomNormalise", a.id
        LIMIT 8`,
      params,
    );
    return {
      total: lignes[0]?.total ?? 0,
      lignes: lignes.map(({ total, ...l }) => (void total, l)),
    };
  }

  async liste(u: UtilisateurConnecte, f: FiltresAgents) {
    const { where, params, ctl } = await this.filtres(u, f);
    const page = Math.max(1, f.page ?? 1);
    const lignes = await this.agents.query<Record<string, unknown>[]>(
      `SELECT a.id, a."numeroFiche", a.statut, a."nomComplet", a."dateNaissance", a.matricule, a.telephone,
              a."departementId", a."structureId", ${SQL_NOM_DU_RATTACHEMENT} AS "structureNom", a.donnees->>'LIEU_SERVICE' AS "lieuService",
              a.donnees->>'FONCTION' AS fonction, a.donnees->>'GENRE' AS genre, a.donnees->>'LIEU_NAISSANCE' AS "lieuNaissance",
              -- Volontaires et communautaires : la bourse qui les paie, ou NON_PAYE (DG, 02/12/2026)
              CASE WHEN a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE') THEN coalesce(
                (SELECT vl.population FROM volontaire vl WHERE vl.id = a."volontaireId" AND vl.statut = 'EN_POSTE'), 'NON_PAYE') END AS bourse,
              a.taux, a.complet, a.manques, a.source, a."modifieLe", a.contentieux->>'etat' AS contentieux,
              a.contentieux->>'ouvertLe' AS "ajouteLe", a.contentieux->>'ouvertPar' AS "ajoutePar",
              a.contentieux->>'motif' AS "motifAjout", a.contentieux->>'avisControle' AS "avisControle",
              a.contentieux->>'noteControle' AS "noteControle", a.contentieux->>'note' AS "noteDecision",
              a.contentieux->>'controlePar' AS "controlePar"
         FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId"
        WHERE ${where}
        ORDER BY a."nomNormalise", a.id
        LIMIT ${PAR_PAGE} OFFSET ${(page - 1) * PAR_PAGE}`,
      params,
    );
    // Une page incomplète donne déjà le total : on ne recompte que s'il peut y avoir une suite
    let n = (page - 1) * PAR_PAGE + lignes.length;
    if (lignes.length === PAR_PAGE || (!lignes.length && page > 1))
      [{ n }] = await this.agents.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM agent_recense a WHERE ${where}`,
        params,
      );
    // Agents ajoutés : combien dans chaque onglet, en une seule lecture (page « Contrôle des données »)
    const parAjout = f.ajout ? await this.compterAjouts(u, f.campagne) : null;
    if (!ctl)
      return {
        total: n,
        page,
        parPage: PAR_PAGE,
        lignes,
        ...(parAjout ? { parAjout } : {}),
      };
    // Fiches présentant des anomalies : leurs problèmes, et combien de fiches par problème
    const parFiche = await this.anomaliesDe(
      ctl,
      lignes.map((l) => Number(l.id)),
    );
    return {
      total: n,
      page,
      parPage: PAR_PAGE,
      lignes: lignes.map((l) => ({
        ...l,
        anomalies: parFiche.get(Number(l.id)) ?? [],
      })),
      parAnomalie: [...ctl.ids]
        .filter(([code, s]) => ANOMALIES_FICHE(code) && s.size)
        .map(([code, s]) => ({
          code,
          libelle: ctl.libelles[code] ?? code,
          n: s.size,
        }))
        .sort((a, b) => b.n - a.n),
    };
  }

  /** Agents ajoutés au recensement : le nombre à contrôler, à décider, acceptés et rejetés. */
  private async compterAjouts(u: UtilisateurConnecte, campagne?: number) {
    const { where, params } = await this.filtres(u, { campagne });
    const n = await this.agents.query<{ etat: string; n: number }[]>(
      `SELECT a.contentieux->>'etat' AS etat, count(*)::int AS n FROM agent_recense a
        WHERE ${where} AND a.contentieux->>'etat' IN ('EN_COURS', 'CONTROLE', 'CONFIRME', 'REJETE') GROUP BY 1`,
      params,
    );
    const de = (etat: string) => n.find((x) => x.etat === etat)?.n ?? 0;
    return {
      A_CONTROLER: de('EN_COURS'),
      A_DECIDER: de('CONTROLE'),
      ACCEPTES: de('CONFIRME'),
      REJETES: de('REJETE'),
    };
  }

  /**
   * Bottin du personnel à imprimer (DG, 24/10/2026) : la liste entière, par ordre alphabétique, avec
   * les filtres de la base (type d'agent, département…). Seules les fiches acceptées y figurent.
   */
  async bottin(u: UtilisateurConnecte, f: FiltresAgents) {
    const { where, params } = await this.filtres(u, { ...f, page: undefined });
    // Seulement ce qui s'imprime, déjà prêt (genre réduit à F/M) : rien à retravailler ensuite
    const lignes = await this.agents.query<
      {
        nomComplet: string;
        genre: 'F' | 'M' | null;
        statut: string;
        dateNaissance: string | null;
        lieuNaissance: string | null;
        matricule: string | null;
        lieuService: string | null;
        departement: string | null;
      }[]
    >(
      `SELECT a."nomComplet", CASE a.donnees->>'GENRE' WHEN 'F' THEN 'F' WHEN 'M' THEN 'M' END AS genre, a.statut,
              to_char(a."dateNaissance", 'YYYY-MM-DD') AS "dateNaissance", a.donnees->>'LIEU_NAISSANCE' AS "lieuNaissance",
              a.matricule, coalesce(s.nom, a.donnees->>'LIEU_SERVICE') AS "lieuService", d.nom AS departement
         FROM agent_recense a
         LEFT JOIN structure s ON s.id = a."structureId"
         LEFT JOIN departement d ON d.id = a."departementId"
        WHERE ${where} AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE'
        ORDER BY a."nomNormalise", a.id`,
      params,
    );
    const c = this.config.get();
    const libelleStatut = new Map(c.statuts.map((x) => [x.code, x.libelle]));
    const statut = f.statut ? c.statuts.find((x) => x.code === f.statut) : null;
    const dep = f.departement
      ? (await this.departements()).parId.get(f.departement)
      : null;
    // Ce que la liste contient, écrit sous le titre du bottin
    const portee = [
      statut ? `${statut.libelle}s` : 'Tout le personnel',
      dep && `département : ${dep.nom}`,
      f.recherche?.trim() && `recherche « ${f.recherche.trim()} »`,
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      portee,
      /**
       * Tous les noms, sans limite (DG, 01/12/2026). Une ligne = une liste de valeurs dans l'ordre
       * de `colonnes` (et non un objet) : le nom des champs n'est pas répété 30 000 fois.
       */
      colonnes: [
        'nomComplet',
        'genre',
        'statut',
        'dateNaissance',
        'lieuNaissance',
        'matricule',
        'lieuService',
        'departement',
      ],
      lignes: lignes.map((l) => [
        l.nomComplet,
        l.genre,
        libelleStatut.get(l.statut) ?? l.statut,
        l.dateNaissance,
        l.lieuNaissance,
        l.matricule,
        l.lieuService,
        l.departement,
      ]),
      signature: {
        titre: this.params.get('DG_TITRE'),
        nom: this.params.get('DG_NOM') || null,
        lieu: this.params.get('LIEU_SIGNATURE'),
      },
    };
  }

  async trouver(u: UtilisateurConnecte, id: number) {
    const a = await this.agents.findOne({ where: { id } });
    if (!a)
      throw new NotFoundException(
        'Fiche introuvable : elle a sans doute déjà été fusionnée dans une autre fiche.',
      );
    if (!this.dansPerimetre(await this.perimetre(u), a))
      throw new ForbiddenException(
        'Cet agent n’est pas rattaché à votre établissement ou à votre département.',
      );
    return a;
  }

  /** Avant de le mettre dans cette structure : les postes de chef qu'il laisserait vacants (29/12/2026). */
  async postesQuittes(u: UtilisateurConnecte, id: number, vers: number) {
    const a = await this.trouver(u, id);
    return { postes: await postesQuittes(this.agents, a, vers) };
  }

  async fiche(u: UtilisateurConnecte, id: number) {
    const a = await this.trouver(u, id);
    const [pieces, historique, structure, postes, tenus] = await Promise.all([
      this.pieces.find({
        where: { agentId: id },
        order: { type: 'ASC', creeLe: 'ASC' },
      }),
      this.journal.liste(50, 'agent_recense', String(id)),
      a.structureId
        ? this.structures.findOne({ where: { id: a.structureId } })
        : null,
      postesLaisses(this.agents, [id]),
      postesTenus(this.agents, [id]),
    ]);
    const volontaire = a.volontaireId
      ? ((
          await this.agents.query<
            {
              id: string;
              statut: string;
              motifSortie: string | null;
              dateSortie: string | null;
              categorie: string | null;
              etablissement: string | null;
            }[]
          >(
            `SELECT id, statut, "motifSortie", to_char("dateSortie", 'YYYY-MM-DD') AS "dateSortie", categorie, etablissement FROM volontaire WHERE id = $1`,
            [a.volontaireId],
          )
        )[0] ?? null)
      : null;
    // Type de personnel (DG, 04/12/2026 ; 15/12 : le lieu de travail compte) : déduit de la
    // fonction, du lieu, du grade ou du registre
    const lieu = a.structureId
      ? ((
          await this.agents.query<LieuDuType[]>(SQL_LIEU_DU_TYPE, [
            a.id,
            a.structureId,
          ])
        )[0] ?? null)
      : null;
    const type = typePersonnelDe({
      donnees: a.donnees,
      categorieRegistre:
        volontaire?.statut === 'EN_POSTE' ? volontaire.categorie : null,
      lieu,
    });
    return {
      agent: a,
      parcours: parcoursDe(a),
      volontaire,
      typePersonnel: {
        ...type,
        libelle:
          TYPES_PERSONNEL.find((t) => t.code === type.code)?.libelle ??
          type.code,
      },
      structure: structure
        ? {
            id: structure.id,
            nom: structure.nom,
            sigle: structure.sigle,
            // Rattaché faute d'école connue : « À la disposition de la DDEPPSA … » (15/12/2026)
            aLaDisposition: !!lieu?.inconnu,
          }
        : null,
      // Chef parti : le poste qu'il a laissé vacant ; chef en poste : celui qu'il laisserait (29/12/2026)
      postesLaisses: postes.get(id) ?? [],
      postesTenus: tenus.get(id) ?? [],
      pieces: pieces.map((p) => ({
        id: p.id,
        type: p.type,
        nomOrigine: p.nomOrigine,
        mime: p.mime,
        taille: p.taille,
        ligne: p.ligne,
        ajoutePar: p.ajoutePar,
        creeLe: p.creeLe,
      })),
      historique: historique.map((h) => ({
        date: h.date,
        utilisateurNom: h.utilisateurNom,
        action: h.action,
        details: h.details,
      })),
    };
  }

  /* ------------------------------ Écriture ------------------------------ */

  /**
   * Valeurs d'un formulaire, contrôlées une à une. Une valeur mal écrite est refusée avec son
   * explication ; avec « refus » (envoi du terrain), elle est mise de côté et les autres passent.
   */
  lireDonnees(
    c: ConfigRecensement,
    brutes: Record<string, unknown>,
    refus?: RubriqueRefusee[],
  ) {
    const donnees: Record<string, unknown> = {};
    for (const ch of c.champs) {
      if (!(ch.code in brutes)) continue;
      const lu = lireValeur(ch, brutes[ch.code]);
      if (lu.erreur) {
        if (!refus)
          throw new BadRequestException(`${ch.libelle} : ${lu.erreur}.`);
        refus.push({ code: ch.code, erreur: `${lu.erreur}.` });
        continue;
      }
      if (!estVide(lu.valeur))
        donnees[ch.code] =
          ch.code === 'NOMS_PRENOMS'
            ? formaterNom(String(lu.valeur))
            : lu.valeur;
    }
    return donnees;
  }

  /**
   * Colonnes recopiées des rubriques (recherche, doublons, périmètre). Les rubriques qui se
   * déduisent d'une autre sont remplies au passage (nature du texte de recrutement d'après sa
   * référence, cycle du diplôme d'après la table des diplômes), pour toutes les fiches : saisie,
   * import, notes de service.
   */
  async colonnes(donnees: Record<string, unknown>) {
    deduire(this.config.get(), donnees, await this.cyclesDesDiplomes());
    // Ni numéro de ligne ni « Mme » devant le nom (DG, 12/12/2026)
    const nom = nettoyerNomPersonne(donnees.NOMS_PRENOMS, donnees.GENRE);
    if (nom !== enTexte(donnees.NOMS_PRENOMS).replace(/\s+/g, ' ').trim())
      donnees.NOMS_PRENOMS = nom;
    const dep = donnees.DEPARTEMENT
      ? ((await this.departements()).parCode.get(
          enTexte(donnees.DEPARTEMENT),
        ) ?? null)
      : null;
    return {
      nomComplet: nom,
      nomNormalise: normaliser(nom),
      dateNaissance: (donnees.DATE_NAISSANCE as string) ?? null,
      matricule: donnees.MATRICULE_SOLDE
        ? normaliser(donnees.MATRICULE_SOLDE)
        : null,
      telephone: (donnees.TELEPHONE_1 as string) ?? null,
      departementId: dep,
    };
  }

  /** Par agent : combien de pièces de chaque type (« TYPE »), et de chaque ligne (« TYPE:2 »). */
  async piecesFournies(ids: number[]) {
    const m = new Map<number, Record<string, number>>();
    if (!ids.length) return m;
    const lignes = await this.pieces.query<
      { agentId: number; type: string; ligne: number | null; n: number }[]
    >(
      `SELECT "agentId", type, ligne, count(*)::int AS n FROM piece_recensement WHERE "agentId" = ANY($1) GROUP BY 1, 2, 3`,
      [ids],
    );
    for (const l of lignes) {
      const x = m.get(l.agentId) ?? {};
      x[l.type] = (x[l.type] ?? 0) + l.n;
      if (l.ligne) x[`${l.type}:${l.ligne}`] = l.n;
      m.set(l.agentId, x);
    }
    return m;
  }

  appliquerEvaluation(a: AgentRecense, fournies: Record<string, number>) {
    const e = evaluer(this.config.get(), a.statut, a.donnees ?? {}, fournies);
    a.manques = { champs: e.champs, pieces: e.pieces, aVerifier: e.aVerifier };
    a.taux = e.taux;
    a.complet = e.complet;
  }

  private async rattachement(
    u: UtilisateurConnecte,
    p: Perimetre,
    structureId: number | null | undefined,
    depId: number | null,
  ) {
    let sid = structureId ?? null;
    if ('structures' in p) {
      if (sid === null) sid = p.principale;
      if (!p.structures.includes(sid))
        throw new ForbiddenException(
          'Vous ne pouvez rattacher un agent qu’à votre établissement (ou à ce qui en dépend).',
        );
    }
    let s: Structure | null = null;
    if (sid !== null) {
      s = await this.structures.findOne({ where: { id: sid } });
      if (!s) throw new BadRequestException('Structure inconnue.');
    }
    // Rattachée à une structure : le département de la structure ; aucun pour l'administration
    // centrale, qu'aucune DDEPPSA ne gère (DG, 12/12/2026)
    const dep = s ? s.departementId : (depId ?? null);
    if ('departementId' in p && dep !== p.departementId)
      throw new ForbiddenException(
        'Vous ne gérez que les agents de votre département.',
      );
    return { structureId: sid, departementId: dep, structure: s };
  }

  /**
   * Rubriques tirées de l'organigramme quand l'agent est rattaché à une structure : lieu de service,
   * inspection, département, localité et cycle viennent de la liste, pas d'une saisie libre.
   */
  async completerDepuisStructure(
    d: Record<string, unknown>,
    s: Structure | null,
  ) {
    if (!s) return;
    const c = this.config.get();
    const existe = (code: string) =>
      c.champs.some((x) => x.code === code && x.actif);
    // Le lieu de service est la structure, quelle qu'elle soit (29/11/2026) ; « DDEPPSA Pool » plutôt
    // que le nom développé de la direction départementale (DG, 24/10/2026). La base fait de même
    // pour tout enregistrement (déclencheur lieu_suit_structure).
    d.LIEU_SERVICE = lieuDeLaStructure(s);
    // La structure et celles au-dessus d'elle dans l'organigramme
    const chaine: Structure[] = [s];
    for (let x = s; x.parentId && chaine.length < 12;) {
      const parent = await this.structures.findOne({
        where: { id: x.parentId },
      });
      if (!parent) break;
      chaine.push(parent);
      x = parent;
    }
    const dans = (...types: string[]) =>
      chaine.find((x) => types.includes(x.type))?.nom ?? null;
    // L'inspection est celle de l'école, jamais saisie à part : pas de contradiction (DG, 12/12/2026).
    // Sans inspection au-dessus : vide dans l'administration centrale, gardée ailleurs.
    const centrale = s.departementId == null;
    const inspection = dans('INSPECTION');
    if (existe('INSPECTION') && (inspection || centrale))
      d.INSPECTION = inspection;
    // Administration centrale : service et bureau (un chef de service n'a pas de bureau)
    // Centrale : la rubrique Département dit où l'agent travaille (Brazzaville si rien n'est écrit)
    if (centrale && existe('DEPARTEMENT') && estVide(d.DEPARTEMENT))
      d.DEPARTEMENT = 'BRAZZAVILLE';
    if (existe('SERVICE'))
      d.SERVICE = centrale ? dans('SERVICE', 'SERVICE_DGRHAS') : null;
    if (existe('BUREAU'))
      d.BUREAU = centrale ? dans('BUREAU', 'BUREAU_DGRHAS') : null;
    if (s.localite && existe('VILLE')) d.VILLE = s.localite;
    if (s.departementId) {
      const dep = (await this.departements()).parId.get(s.departementId);
      if (dep) d.DEPARTEMENT = dep.code;
    }
    const cycle = c.champs.find((x) => x.code === 'CYCLE' && x.actif);
    if (
      s.cycle &&
      cycle?.options.some((o) => o.code === s.cycle) &&
      estVide(d.CYCLE)
    )
      d.CYCLE = s.cycle;
  }

  /**
   * Ce que la fiche refuse au-delà du format : l'année d'obtention impossible, l'échelon hors de sa
   * grille. « lues » : ce qu'on écrit, « base » : ce que la fiche garde. Avec « refus » (envoi du terrain,
   * 28/12/2026), la rubrique fausse sort de ce qu'on écrit et le reste passe.
   */
  private async verifierSaisie(
    statut: string,
    lues: Record<string, unknown>,
    base: Record<string, unknown>,
    refus?: RubriqueRefusee[],
  ) {
    const ecarter = (code: string, libelle: string, erreur: string) => {
      if (!refus) throw new BadRequestException(`${libelle} : ${erreur}.`);
      delete lues[code];
      refus.push({ code, erreur: `${erreur}.` });
    };
    for (const f of this.anneesFausses({ ...base, ...lues }, base))
      ecarter(f.code, f.libelle, f.erreur);
    // (l'échelon est faux, ou c'est l'échelle choisie qui ne l'a pas : celle des deux qu'on écrit)
    for (const code of ['ECHELON', 'ECHELLE']) {
      if (refus && !(code in lues)) continue;
      const erreur = await this.echelonFaux(statut, { ...base, ...lues }, base);
      if (!erreur) break;
      ecarter(code, 'Échelon', erreur);
    }
  }

  /**
   * Échelon saisi qui n'existe pas (DG, 29/10/2026 : « l'échelon de plus de 16 n'existe pas, après 16
   * c'est hors classe ») : ce qu'il faut écrire. Une valeur déjà là et non modifiée ne bloque pas
   * l'enregistrement (elle reste signalée dans les anomalies).
   */
  private async echelonFaux(
    statut: string,
    donnees: Record<string, unknown>,
    avant: Record<string, unknown>,
  ): Promise<string | null> {
    if (!['FONCTIONNAIRE', 'CONTRACTUEL'].includes(statut)) return null;
    const v = enTexte(donnees.ECHELON);
    if (!v) return null;
    if (
      enTexte(avant.ECHELON) === v &&
      enTexte(avant.ECHELLE) === enTexte(donnees.ECHELLE)
    )
      return null;
    const echelles = echellesDe(
      await this.agents.query(
        `SELECT code, libelle, donnees FROM referentiel WHERE type = 'ECHELLE' AND actif`,
      ),
    );
    return echelonHorsGrille(v, trouverEchelle(echelles, donnees.ECHELLE));
  }

  /**
   * Années d'obtention (diplôme professionnel, autres diplômes) : une année de quatre chiffres, entre
   * 1940 et cette année (DG, 30/10/2026). Une valeur déjà là et non modifiée ne bloque pas.
   */
  private anneesFausses(
    donnees: Record<string, unknown>,
    avant: Record<string, unknown>,
  ) {
    const fausses: { code: string; libelle: string; erreur: string }[] = [];
    const fin = new Date().getFullYear();
    const fausse = (v: unknown) => {
      const t = enTexte(v).trim();
      return !!t && (!/^\d{4}$/.test(t) || +t < 1940 || +t > fin);
    };
    const message = (t: unknown) =>
      `« ${enTexte(t)} » n’est pas une année d’obtention : écrivez l’année sur quatre chiffres (ex. 2015), au plus ${fin}`;
    if (
      fausse(donnees.PROMOTION_FORMATION) &&
      enTexte(donnees.PROMOTION_FORMATION) !==
        enTexte(avant.PROMOTION_FORMATION)
    )
      fausses.push({
        code: 'PROMOTION_FORMATION',
        libelle: 'Année d’obtention',
        erreur: message(donnees.PROMOTION_FORMATION),
      });
    const lignes = (v: unknown) =>
      Array.isArray(v)
        ? (v as unknown[]).map((l) =>
            l && typeof l === 'object'
              ? (l as Record<string, unknown>).ANNEE
              : null,
          )
        : [];
    const anciennes = new Set(lignes(avant.AUTRES_DIPLOMES).map(enTexte));
    const f = lignes(donnees.AUTRES_DIPLOMES).find(
      (a) => fausse(a) && !anciennes.has(enTexte(a)),
    );
    if (f !== undefined)
      fausses.push({
        code: 'AUTRES_DIPLOMES',
        libelle: 'Autres diplômes',
        erreur: message(f),
      });
    return fausses;
  }

  /** « refus » (envoi du terrain) : les rubriques fausses y sont mises, l'agent est créé avec le reste. */
  async creer(
    u: UtilisateurConnecte,
    dto: FicheDto,
    refus?: RubriqueRefusee[],
  ) {
    const c = this.config.get();
    const p = await this.perimetre(u);
    const statut = this.config.statut(dto.statut);
    if (!statut?.actif)
      throw new BadRequestException(
        'Choisissez le type d’agent (fonctionnaire, contractuel, volontaire…).',
      );
    const donnees = this.lireDonnees(c, dto.donnees ?? {}, refus);
    await this.verifierSaisie(statut.code, donnees, {}, refus);
    const col = await this.colonnes(donnees);
    if (!col.nomComplet)
      throw new BadRequestException('Écrivez les noms et prénoms de l’agent.');
    const r = await this.rattachement(u, p, dto.structureId, col.departementId);
    // Un lieu écrit à la création est laissé à la base : s'il contredit la structure, il est gardé à
    // trancher (déclencheur lieu_suit_structure), et le lieu de service devient le nom de la structure
    const lieuEcrit = donnees.LIEU_SERVICE;
    await this.completerDepuisStructure(donnees, r.structure);
    if (r.structure && !estVide(lieuEcrit)) donnees.LIEU_SERVICE = lieuEcrit;
    if (r.departementId && !donnees.DEPARTEMENT) {
      const d = (await this.departements()).parId.get(r.departementId);
      if (d) donnees.DEPARTEMENT = d.code;
    }
    Object.assign(col, await this.colonnes(donnees));
    if (!dto.forcer) {
      const deja = await this.semblables(
        col.nomNormalise,
        col.dateNaissance,
        col.matricule,
        undefined,
        !!dto.ignorerRejetes,
      );
      if (deja.length)
        throw new BadRequestException(
          `Déjà recensé : ${deja.map((d) => `${d.nomComplet} (${d.numeroFiche})`).join(', ')}. Ouvrez sa fiche, ou confirmez s’il s’agit d’une autre personne.`,
        );
      // Mise à l'écart par le DG (14/12/2026) : on la fait revenir, on ne crée pas une autre fiche
      const ecartee = await ecarteeSemblable(
        this.agents.manager,
        col.nomNormalise,
        col.dateNaissance,
      );
      if (ecartee) throw new BadRequestException(messageEcartee(ecartee));
    }
    const contentieux = this.contentieuxPour(p, dto.contentieux, auteurDe(u));
    const a = this.agents.create({
      ...col,
      departementId: r.departementId,
      structureId: r.structureId,
      statut: statut.code,
      donnees,
      parcours: [etape(statut.code, u.nom)],
      contentieux,
      // Ajouté au recensement (absent de la base) : rangé sous le recensement ouvert
      campagneRecensementId: contentieux ? await this.campagneOuverte() : null,
      source: 'SAISIE',
      creePar: u.nom,
      modifiePar: u.nom,
    });
    this.appliquerEvaluation(a, {});
    const enr = await this.agents.save(a);
    enr.numeroFiche = numeroFiche(enr.id);
    await this.agents.update(enr.id, { numeroFiche: enr.numeroFiche });
    if (!enr.structureId) await this.rattacherAutomatiquement([enr.id]);
    else {
      // (le lieu de service tel que la base l'a écrit : le nom de la structure)
      const [relu] = await this.agents.query<
        { donnees: Record<string, unknown>; lieuEcrit: string | null }[]
      >(`SELECT donnees, "lieuEcrit" FROM agent_recense WHERE id = $1`, [
        enr.id,
      ]);
      if (relu) Object.assign(enr, relu);
    }
    await this.journal.log(u, 'RECENSEMENT_CREATION', 'agent_recense', enr.id, {
      nom: enr.nomComplet,
      numero: enr.numeroFiche,
    });
    return enr;
  }

  /**
   * Contentieux d'une nouvelle fiche : demandé à la saisie, ou automatique pour un DDEPPSA ou un
   * établissement (recensement sur le terrain d'un agent absent des bases de la DGRHAS).
   */
  contentieuxPour(
    p: Perimetre,
    demande: boolean | string | undefined,
    par: string,
  ) {
    const auto = !('tous' in p) && this.config.get().contentieuxHorsBase;
    if (!demande && !auto) return null;
    return {
      etat: 'EN_COURS' as const,
      motif:
        typeof demande === 'string'
          ? demande
          : demande
            ? 'Rencontré au recensement, absent de la base : à vérifier'
            : 'Fiche créée sur le terrain (DDEPPSA ou établissement), absente des bases de la DGRHAS : à vérifier',
      ouvertPar: par,
      ouvertLe: new Date().toISOString(),
    };
  }

  async semblables(
    nomNormalise: string,
    dateNaissance: string | null,
    matricule: string | null,
    sauf?: number,
    /** Sans les fiches rejetées par le DG (ajouts du terrain : une fiche rejetée n'existe plus). */
    sansRejetes = false,
  ) {
    const lignes = await this.agents.query<
      { id: number; nomComplet: string; numeroFiche: string }[]
    >(
      `SELECT id, "nomComplet", "numeroFiche" FROM agent_recense
        WHERE id <> $4 AND (("nomNormalise" = $1 AND ($2::date IS NULL OR "dateNaissance" IS NULL OR "dateNaissance" = $2::date))
           OR ($3::text IS NOT NULL AND matricule = $3))
          AND (NOT $5 OR coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE')
        LIMIT 3`,
      [nomNormalise, dateNaissance, matricule, sauf ?? 0, sansRejetes],
    );
    return lignes;
  }

  /**
   * L'identité corrigée sur le terrain est déjà celle d'un autre agent : ce qui est pris (le matricule ;
   * le nom et la date de naissance) reste comme avant et le reste de la fiche passe. L'équipe voit de qui
   * il s'agit, et peut confirmer que c'est une autre personne (28/12/2026). Un homonyme déjà connu ne
   * retient pas le matricule que l'on vient d'écrire.
   */
  private async garderIdentite(
    a: AgentRecense,
    avant: Record<string, unknown>,
    nouvelle: {
      nomNormalise: string;
      dateNaissance: string | null;
      matricule: string | null;
    },
    envoyees: Record<string, unknown>,
    refus: RubriqueRefusee[],
  ) {
    const changees = (codes: string[]) =>
      codes.filter((k) => enTexte(avant[k]) !== enTexte(a.donnees[k]));
    const garder = (
      codes: string[],
      pris: { nomComplet: string; numeroFiche: string }[],
      raison: string,
    ) => {
      if (!pris.length) return;
      const qui = pris
        .map((d) => `${d.nomComplet} (${d.numeroFiche})`)
        .join(', ');
      for (const code of codes) {
        if (estVide(avant[code])) delete a.donnees[code];
        else a.donnees[code] = avant[code];
        if (code in envoyees)
          refus.push({ code, erreur: `${raison} ${qui}.`, deja: true });
      }
    };
    const matricule = changees(['MATRICULE_SOLDE']);
    const nom = changees(['NOMS_PRENOMS', 'DATE_NAISSANCE']);
    if (matricule.length)
      garder(
        matricule,
        await this.semblables('', null, nouvelle.matricule, a.id),
        'Ce matricule est déjà celui de',
      );
    if (nom.length)
      garder(
        nom,
        await this.semblables(
          nouvelle.nomNormalise,
          nouvelle.dateNaissance,
          null,
          a.id,
        ),
        'Déjà recensé sous ce nom :',
      );
    return this.colonnes(a.donnees);
  }

  /** « refus » (envoi du terrain) : les rubriques fausses y sont mises et restent comme avant, le reste passe. */
  async modifier(
    u: UtilisateurConnecte,
    id: number,
    dto: FicheDto,
    refus?: RubriqueRefusee[],
  ) {
    const c = this.config.get();
    const p = await this.perimetre(u);
    const a = await this.trouver(u, id);
    const avant = {
      ...a.donnees,
      _statut: a.statut,
      _structure: a.structureId,
    };
    const identite = `${a.nomNormalise}|${a.dateNaissance}|${a.matricule}`;
    if (dto.statut !== undefined) {
      const s = this.config.statut(dto.statut);
      if (!s) throw new BadRequestException('Type d’agent inconnu.');
      if (s.code !== a.statut) {
        a.parcours = [...parcoursDe(a), etape(s.code, u.nom, jourIso())];
        a.statut = s.code;
      }
    }
    if (dto.donnees) {
      const donnees = this.lireDonnees(c, dto.donnees, refus);
      // Les rubriques envoyées vides sont effacées ; celles qui ne sont pas envoyées, ou refusées, restent
      for (const k of Object.keys(dto.donnees))
        if (!(k in donnees) && !refus?.some((x) => x.code === k))
          delete a.donnees[k];
      await this.verifierSaisie(a.statut, donnees, a.donnees, refus);
      a.donnees = { ...a.donnees, ...donnees };
      if (!('CYCLE_DIPLOME' in dto.donnees))
        suivreDiplome(await this.cyclesDesDiplomes(), avant, a.donnees);
    }
    let col = await this.colonnes(a.donnees);
    if (!col.nomComplet) {
      const erreur = 'Écrivez les noms et prénoms de l’agent.';
      const nom = (avant as Record<string, unknown>).NOMS_PRENOMS;
      if (!refus || estVide(nom)) throw new BadRequestException(erreur);
      refus.push({ code: 'NOMS_PRENOMS', erreur });
      a.donnees.NOMS_PRENOMS = nom;
      col = await this.colonnes(a.donnees);
    }
    const r = await this.rattachement(
      u,
      p,
      dto.structureId !== undefined ? dto.structureId : a.structureId,
      col.departementId,
    );
    // Structure choisie ou changée : ses rubriques (lieu, inspection, département…) suivent
    if (r.structureId !== avant._structure && r.structure) {
      await this.completerDepuisStructure(a.donnees, r.structure);
      // Placé dans une école, un bureau… : il n'est plus « à la disposition » (28/12/2026 ; la base fait
      // de même pour tout autre enregistrement, déclencheur disposition_suit_structure)
      if (
        a.donnees.STATUT_ACTIVITE === A_LA_DISPOSITION &&
        !TYPES_DE_DISPOSITION.includes(r.structure.type)
      )
        delete a.donnees.STATUT_ACTIVITE;
      col = await this.colonnes(a.donnees);
    }
    Object.assign(a, col, {
      departementId: r.departementId,
      structureId: r.structureId,
      modifiePar: u.nom,
    });
    // Doublon vérifié seulement si l'identité change (un homonyme confirmé ne bloque pas chaque correction)
    if (
      !dto.forcer &&
      identite !== `${col.nomNormalise}|${col.dateNaissance}|${col.matricule}`
    ) {
      const deja = await this.semblables(
        col.nomNormalise,
        col.dateNaissance,
        col.matricule,
        a.id,
      );
      if (deja.length && !refus)
        throw new BadRequestException(
          `Déjà recensé : ${deja.map((d) => `${d.nomComplet} (${d.numeroFiche})`).join(', ')}. Ouvrez sa fiche, ou confirmez s’il s’agit d’une autre personne.`,
        );
      if (deja.length && refus) {
        col = await this.garderIdentite(
          a,
          avant,
          col,
          dto.donnees ?? {},
          refus,
        );
        Object.assign(a, col, { departementId: r.departementId });
      }
    }
    this.appliquerEvaluation(
      a,
      (await this.piecesFournies([a.id])).get(a.id) ?? {},
    );
    await this.agents.save(a);
    await this.suivreLesPieces(a.id, avant, a.donnees, dto.lignes);
    if (!a.structureId && (await this.rattacherAutomatiquement([a.id])))
      a.structureId =
        (await this.agents.findOne({ where: { id: a.id } }))?.structureId ??
        null;
    await this.suivreSesPostes(u, a, avant, avant._structure);
    // (une rubrique absente qui devient vide, comme l'inspection à la DGRHAS, n'est pas un changement ;
    // répondre qu'il n'y a pas de rectificatif non plus)
    const changes = Object.keys({ ...avant, ...a.donnees }).filter(
      (k) =>
        !k.startsWith('_') &&
        !memeValeur(k, (avant as Record<string, unknown>)[k], a.donnees[k]),
    );
    if (avant._statut !== a.statut) changes.unshift('TYPE_AGENT');
    if (avant._structure !== a.structureId) changes.push('STRUCTURE');
    // Modifiée au recensement : au contrôle, avec l'ancienne et la nouvelle valeur (un agent ajouté
    // encore à contrôler ou à décider est contrôlé en entier : pas de contrôle à part)
    if (
      dto.recensement &&
      changes.length &&
      !['EN_COURS', 'CONTROLE'].includes(a.contentieux?.etat ?? '')
    )
      await this.agents.manager.save(ModificationRecensement, {
        agentId: a.id,
        faitePar: auteurDe(u),
        campagneId: await this.campagneOuverte(),
        champs: Object.fromEntries(
          changes.map((k) => [
            k,
            k === 'TYPE_AGENT'
              ? { avant: avant._statut, apres: a.statut }
              : k === 'STRUCTURE'
                ? { avant: avant._structure ?? null, apres: a.structureId }
                : {
                    avant: (avant as Record<string, unknown>)[k] ?? null,
                    apres: a.donnees[k] ?? null,
                  },
          ]),
        ),
      });
    await this.journal.log(
      u,
      'RECENSEMENT_MODIFICATION',
      'agent_recense',
      a.id,
      {
        champs: changes.map(
          (k) =>
            c.champs.find((x) => x.code === k)?.libelle ??
            (k === 'TYPE_AGENT'
              ? 'Type d’agent'
              : k === 'STRUCTURE'
                ? 'Établissement de rattachement'
                : k),
        ),
      },
    );
    return a;
  }

  /* ------------------------------ Le poste du chef qui s'en va (29/12/2026) ------------------------------ */

  /**
   * Muté ailleurs, mis « à la disposition », retraité ou décédé, le chef laisse ses postes ; remis là où il
   * était avec sa fonction (erreur corrigée sur place, modification rejetée au contrôle), il les retrouve.
   */
  private async suivreSesPostes(
    u: UtilisateurConnecte,
    a: Pick<AgentRecense, 'id' | 'structureId' | 'donnees'>,
    avant: Record<string, unknown>,
    structureAvant: number | null,
  ) {
    if (
      a.structureId !== structureAvant ||
      ['STATUT_ACTIVITE', 'POSITION', 'FONCTION_STRUCTURE'].some(
        (k) => enTexte(avant[k]) !== enTexte(a.donnees[k]),
      )
    )
      await this.suivreLesChefs(u, [a.id]);
  }

  /** Des fiches viennent de changer : les postes laissés sont dits, ceux où leur chef est revenu lui sont rendus. */
  suivreLesChefs(u: UtilisateurConnecte, agentIds: number[]) {
    return suivreLesChefs(this.agents, { journal: this.journal, u }, agentIds);
  }

  /** « Ne travaille plus ici », « inconnu ici » : ses postes dans ces structures deviennent vacants, avec ce motif. */
  async libererSesPostes(
    u: UtilisateurConnecte,
    agent: { id: number; structureId: number | null; fonction: unknown },
    motif: AncienResponsable['motif'],
    dans: number[],
  ) {
    await libererLesPostes(this.agents, agent, motif, dans);
    await signerLesDeparts(
      this.agents,
      { journal: this.journal, u },
      [agent.id],
      motif,
    );
  }

  /** … et lui reviennent s'il est de nouveau à son poste, d'après sa fiche dans la base. */
  async rendreSesPostes(u: UtilisateurConnecte, agentId: number) {
    await rendreLesPostes(this.agents, { journal: this.journal, u }, agentId);
  }

  /* ------------------------------ Contrôle des modifications du recensement ------------------------------ */

  /**
   * Proposer une modification d'une fiche (17/11/2026 : rapports de fin d'année des DDEPPSA, volet
   * Banque mondiale). La fiche n'est PAS modifiée : la proposition attend le contrôle des
   * modifications, qui la valide (les valeurs sont alors appliquées) ou la rejette (rien ne change).
   * Seules les rubriques qui diffèrent de la fiche sont proposées ; leurs valeurs sont contrôlées.
   */
  async proposer(
    u: UtilisateurConnecte,
    agentId: number,
    brutes: Record<string, unknown>,
    source: string,
    // La structure où placer la fiche, dans la même proposition (états nominatifs, 29/11/2026)
    structureId?: number,
  ) {
    const c = this.config.get();
    const a = await this.trouver(u, agentId);
    this.refuserRetrait(a);
    const donnees = this.lireDonnees(c, brutes);
    const champs: Record<string, { avant: unknown; apres: unknown }> =
      Object.fromEntries(
        Object.entries(donnees)
          .filter(
            ([k, v]) =>
              JSON.stringify(a.donnees[k] ?? null) !== JSON.stringify(v),
          )
          .map(([k, v]) => [k, { avant: a.donnees[k] ?? null, apres: v }]),
      );
    if (structureId && structureId !== a.structureId) {
      const s = await this.structures.findOne({ where: { id: structureId } });
      if (!s) throw new BadRequestException('Structure inconnue.');
      // Un placement déjà en attente pour cette fiche : pas deux fois
      const [deja] = await this.agents.query<{ id: number }[]>(
        `SELECT id FROM modification_recensement
          WHERE "agentId" = $1 AND etat = 'A_CONTROLER' AND champs ? 'STRUCTURE' LIMIT 1`,
        [a.id],
      );
      if (!deja)
        champs.STRUCTURE = { avant: a.structureId ?? null, apres: s.id };
    }
    if (!Object.keys(champs).length)
      throw new BadRequestException(
        'La fiche a déjà ces valeurs : rien à proposer.',
      );
    const m = await this.agents.manager.save(ModificationRecensement, {
      agentId: a.id,
      faitePar: auteurDe(u),
      campagneId: await this.campagneOuverte(),
      champs,
      proposition: true,
      source: source.slice(0, 500),
    });
    await this.journal.log(
      u,
      'RECENSEMENT_PROPOSITION',
      'agent_recense',
      a.id,
      {
        champs: Object.keys(champs),
        source,
      },
    );
    return { id: m.id, rubriques: Object.keys(champs) };
  }

  /**
   * Une fiche de la base des retraits ne reçoit pas de proposition (01/12/2026) : le contrôle ne montre
   * que les fiches de la base, la proposition attendrait là où personne ne la voit.
   */
  private refuserRetrait(a: AgentRecense) {
    if (a.retrait)
      throw new BadRequestException(
        'Fiche dans la base des retraits : le DG doit d’abord la réintégrer.',
      );
  }

  /**
   * Proposer de placer une fiche dans une structure (états nominatifs des DDEPPSA, 29/11/2026). La
   * fiche ne change PAS : la proposition attend le contrôle des modifications ; validée, la fiche est
   * rattachée à la structure (lieu de service, inspection, département suivent l'organigramme).
   */
  async proposerStructure(
    u: UtilisateurConnecte,
    agentId: number,
    structureId: number,
    source: string,
  ) {
    const a = await this.trouver(u, agentId);
    this.refuserRetrait(a);
    if (a.structureId === structureId)
      throw new BadRequestException('Déjà à sa place dans l’organigramme.');
    const s = await this.structures.findOne({ where: { id: structureId } });
    if (!s) throw new BadRequestException('Structure inconnue.');
    const [deja] = await this.agents.query<{ id: number }[]>(
      `SELECT id FROM modification_recensement
        WHERE "agentId" = $1 AND etat = 'A_CONTROLER' AND champs ? 'STRUCTURE' LIMIT 1`,
      [a.id],
    );
    if (deja)
      throw new BadRequestException(
        'Déjà proposée : un placement attend le contrôle des modifications.',
      );
    const m = await this.agents.manager.save(ModificationRecensement, {
      agentId: a.id,
      faitePar: auteurDe(u),
      campagneId: await this.campagneOuverte(),
      champs: { STRUCTURE: { avant: a.structureId ?? null, apres: s.id } },
      proposition: true,
      source: source.slice(0, 500),
    });
    await this.journal.log(
      u,
      'RECENSEMENT_PROPOSITION',
      'agent_recense',
      a.id,
      { champs: ['STRUCTURE'], structure: s.nom, source },
    );
    return { id: m.id };
  }

  /**
   * Modifications faites au recensement qui attendent le contrôle, dans le périmètre du compte :
   * l'agent, qui a modifié et quand, et chaque rubrique avec son ancienne et sa nouvelle valeur.
   */
  async modificationsAControler(
    u: UtilisateurConnecte,
    campagne?: number,
    recherche?: string,
  ) {
    const p = await this.perimetre(u);
    const fp = this.filtrePerimetre(p);
    let i = 0;
    let where = fp.sql.replace(/\$X/g, () => `$${++i}`);
    // Les modifications d'un seul recensement (page « Contrôle des données » de ce recensement)
    if (campagne) {
      fp.params.push(campagne);
      where = `${where ? `${where} AND ` : ''}m."campagneId" = $${++i}`;
    }
    // Un agent, une école ou une équipe, les mots dans n'importe quel ordre (19/12/2026)
    const net = (x: string) =>
      `upper(translate(coalesce(${x}, ''), 'àâäáéèêëíîïóôöúûüùçÀÂÄÁÉÈÊËÍÎÏÓÔÖÚÛÜÙÇ', 'aaaaeeeeiiiooouuuucAAAAEEEEIIIOOOUUUUC'))`;
    for (const mot of normaliser(recherche ?? '')
      .split(/[\s,;-]+/)
      .filter((m) => m.length >= 2)
      .slice(0, 6)) {
      fp.params.push(`%${mot}%`);
      where = `${where ? `${where} AND ` : ''}(${net('a."nomComplet"')} || ' ' || ${net('m."faitePar"')} || ' ' || ${net('(SELECT sq.nom FROM structure sq WHERE sq.id = a."structureId")')}) LIKE $${++i}`;
    }
    const lignes = await this.agents.query<
      {
        id: number;
        agentId: number;
        champs: Record<string, { avant: unknown; apres: unknown }>;
        faitePar: string | null;
        faiteLe: string;
        proposition: boolean;
        source: string | null;
        campagne: string | null;
        nomComplet: string;
        numeroFiche: string;
        statut: string;
        structure: string | null;
      }[]
    >(
      `SELECT m.id, m."agentId", m.champs, m."faitePar", m."faiteLe", m.proposition, m.source,
              (SELECT c.nom FROM campagne_recensement c WHERE c.id = m."campagneId") AS campagne, a."nomComplet", a."numeroFiche", a.statut, s.nom AS structure
         FROM modification_recensement m
         JOIN agent_recense a ON a.id = m."agentId"
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE m.etat = 'A_CONTROLER' AND ${where || 'TRUE'}
        ORDER BY m."faiteLe" LIMIT 500`,
      fp.params,
    );
    // Le vrai nombre à contrôler (la liste n'en montre que 500 à la fois)
    const [{ n: total }] = await this.agents.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM modification_recensement m
         JOIN agent_recense a ON a.id = m."agentId"
        WHERE m.etat = 'A_CONTROLER' AND ${where || 'TRUE'}`,
      fp.params,
    );
    // Celles des fiches de la base des retraits : pas à contrôler, mais on dit qu'elles attendent
    const [{ n: enRetrait }] = await this.agents.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM modification_recensement m
         JOIN agent_recense a ON a.id = m."agentId"
        WHERE m.etat = 'A_CONTROLER' AND ${where.replace('a.retrait IS NULL', 'a.retrait IS NOT NULL')}`,
      fp.params,
    );
    // Le chef muté ailleurs, à la disposition, retraité ou décédé : les postes que cela a rendus vacants
    // (rejeter les lui rend)
    const postes = await postesLaisses(
      this.agents,
      lignes
        .filter(
          (l) =>
            !l.proposition &&
            ['STRUCTURE', 'STATUT_ACTIVITE', 'POSITION'].some(
              (k) => k in l.champs,
            ),
        )
        .map((l) => l.agentId),
    );
    const c = this.config.get();
    const deps = await this.departements();
    const nomDep = (code: string) =>
      deps.parId.get(deps.parCode.get(code) ?? -1)?.nom;
    const ids = [
      ...new Set(
        lignes.flatMap((l) =>
          l.champs.STRUCTURE
            ? [l.champs.STRUCTURE.avant, l.champs.STRUCTURE.apres]
            : [],
        ),
      ),
    ].filter((x): x is number => typeof x === 'number');
    const trouvees = ids.length
      ? await this.structures.find({ where: { id: In(ids) } })
      : [];
    const structures = new Map(trouvees.map((s) => [s.id, s.nom]));
    const ecoles = new Set(
      trouvees.filter((s) => s.type === 'ETABLISSEMENT').map((s) => s.id),
    );
    const lisible = (k: string, v: unknown) => {
      if (v === null || v === undefined || v === '') return '';
      if (k === 'TYPE_AGENT')
        return this.config.statut(enTexte(v))?.libelle ?? enTexte(v);
      if (k === 'STRUCTURE')
        return structures.get(Number(v)) ?? `n° ${enTexte(v)}`;
      const ch = c.champs.find((x) => x.code === k);
      if (!ch) return enTexte(v);
      const texte = valeurLisible(ch, v, nomDep, true);
      // Une ligne de tableau sans ses cases vides (père et mère d'un enfant, pas demandés sur le terrain)
      return ch.type === 'TABLEAU'
        ? texte.replace(/\|(?:\s+\|)+/g, '|')
        : texte;
    };
    const libelle = (k: string, apres: unknown) =>
      k === 'TYPE_AGENT'
        ? 'Type d’agent'
        : k === 'STRUCTURE'
          ? ecoles.has(Number(apres))
            ? 'Établissement de rattachement'
            : 'Structure de rattachement'
          : (c.champs.find((x) => x.code === k)?.libelle ?? k);
    return {
      total,
      enRetrait,
      lignes: lignes.map((l) => ({
        ...l,
        postes: l.proposition
          ? undefined
          : postes
              .get(l.agentId)
              ?.filter((p) => laisseParCeChangement(l.champs, p)),
        champs: Object.entries(l.champs)
          .map(([k, x]) => ({
            code: k,
            libelle: libelle(k, x.apres),
            avant: lisible(k, x.avant),
            apres: lisible(k, x.apres),
          }))
          // (vide avant et après : rien à contrôler ; le rattachement d'abord, ce qui le suit ensuite)
          .filter((x) => x.avant || x.apres)
          .sort(
            (a, b) =>
              Number(b.code === 'STRUCTURE') - Number(a.code === 'STRUCTURE'),
          ),
      })),
    };
  }

  /**
   * Contrôle d'une ou plusieurs modifications : validée (elle reste), ou rejetée (la fiche reprend
   * l'ancienne valeur de chaque rubrique, sauf celles modifiées à nouveau depuis).
   * Une PROPOSITION (rapports des DDEPPSA) : validée, ses valeurs sont appliquées à la fiche (sauf
   * les rubriques changées depuis) ; rejetée, rien ne change.
   */
  async controlerModifications(
    u: UtilisateurConnecte,
    ids: number[],
    decision: string,
    note?: string,
    /**
     * Rubriques laissées de côté à la validation, par modification (02/12/2026) : une seule rubrique
     * qui pose problème (matricule déjà porté par une autre fiche…) ne bloque plus tout le reste.
     */
    retirer?: Record<string, string[]>,
  ) {
    if (!['VALIDER', 'REJETER'].includes(decision))
      throw new BadRequestException('Décision attendue : valider ou rejeter.');
    const n = note?.replace(/\s+/g, ' ').trim().slice(0, 500) || null;
    const retireesDe = (id: number) =>
      new Set(
        decision === 'VALIDER' && Array.isArray(retirer?.[id])
          ? retirer[id].map(String)
          : [],
      );
    if (decision === 'REJETER' && !n)
      throw new BadRequestException(
        'Dites pourquoi la modification est rejetée : la personne qui l’a faite le lira.',
      );
    const liste = (ids ?? []).length
      ? await this.agents.manager.find(ModificationRecensement, {
          where: { id: In(ids), etat: 'A_CONTROLER' },
          order: { faiteLe: 'DESC' },
        })
      : [];
    if (!liste.length)
      throw new BadRequestException(
        'Aucune modification à contrôler dans la sélection.',
      );
    let restaurees = 0;
    let gardees = 0;
    let appliquees = 0;
    let retirees = 0;
    const erreurs: {
      id: number;
      message: string;
      /** Rubriques qui causent le refus : la validation peut se refaire sans elles. */
      champs?: string[];
    }[] = [];
    const eq = (x: unknown, y: unknown) =>
      JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
    for (const m of liste) {
      const a = await this.trouver(u, m.agentId);
      const avant = { ...a.donnees };
      const structureAvant = a.structureId;
      const sans = retireesDe(m.id);
      // Le diplôme laissé de côté : son cycle aussi
      if (sans.has('DIPLOME_PRO') && m.champs.CYCLE_DIPLOME)
        sans.add('CYCLE_DIPLOME');
      if (sans.size && !m.proposition) {
        // Modification déjà dans la fiche : la rubrique retirée reprend son ancienne valeur
        for (const k of sans) {
          const x = m.champs[k];
          if (!x) continue;
          if (k === 'TYPE_AGENT') {
            if (a.statut === x.apres && typeof x.avant === 'string')
              a.statut = x.avant;
          } else if (k === 'STRUCTURE') {
            if (eq(a.structureId, x.apres))
              a.structureId = typeof x.avant === 'number' ? x.avant : null;
          } else if (memeValeur(k, a.donnees[k], x.apres)) {
            if (x.avant === null || x.avant === undefined) delete a.donnees[k];
            else a.donnees[k] = x.avant;
          }
          retirees++;
        }
        a.donnees = { ...a.donnees };
        Object.assign(a, await this.colonnes(a.donnees), { modifiePar: u.nom });
        await this.agents.save(a);
        await this.suivreLesPieces(a.id, avant, a.donnees);
        await this.suivreSesPostes(u, a, avant, structureAvant);
      }
      if (m.proposition && decision === 'VALIDER') {
        // Seules les rubriques encore telles qu'au moment de la proposition
        const donnees: Record<string, unknown> = {};
        // Le placement dans une structure (états nominatifs des DDEPPSA, 29/11/2026) : seulement si
        // la fiche est encore là où elle était quand on l'a proposé
        let structureId: number | undefined;
        for (const [k, x] of Object.entries(m.champs))
          if (sans.has(k)) retirees++;
          else if (k === 'STRUCTURE') {
            if (eq(a.structureId, x.avant) && typeof x.apres === 'number')
              structureId = x.apres;
            else gardees++;
          } else if (eq(a.donnees[k], x.avant)) donnees[k] = x.apres;
          else gardees++;
        const n =
          Object.keys(donnees).length + (structureId !== undefined ? 1 : 0);
        if (n)
          try {
            await this.modifier(u, a.id, {
              ...(Object.keys(donnees).length ? { donnees } : {}),
              ...(structureId !== undefined ? { structureId } : {}),
            });
            appliquees += n;
          } catch (e) {
            // Refusée (doublon, valeur…) : la proposition reste à contrôler, avec la rubrique en cause
            const message = (e as Error).message;
            erreurs.push({
              id: m.id,
              message: `${a.nomComplet} : ${message}`,
              champs: /Déjà recensé/i.test(message)
                ? await this.champsEnDoublon(a.id, donnees)
                : undefined,
            });
            continue;
          }
      } else if (decision === 'REJETER' && !m.proposition) {
        for (const [k, x] of Object.entries(m.champs)) {
          if (k === 'TYPE_AGENT') {
            if (a.statut === x.apres && typeof x.avant === 'string') {
              a.statut = x.avant;
              restaurees++;
            } else gardees++;
          } else if (k === 'STRUCTURE') {
            if (eq(a.structureId, x.apres)) {
              a.structureId = typeof x.avant === 'number' ? x.avant : null;
              restaurees++;
            } else gardees++;
          } else if (memeValeur(k, a.donnees[k], x.apres)) {
            if (x.avant === null || x.avant === undefined) delete a.donnees[k];
            else a.donnees[k] = x.avant;
            restaurees++;
          } else gardees++;
        }
        a.donnees = { ...a.donnees };
        Object.assign(a, await this.colonnes(a.donnees), { modifiePar: u.nom });
        this.appliquerEvaluation(
          a,
          (await this.piecesFournies([a.id])).get(a.id) ?? {},
        );
        await this.agents.save(a);
        await this.suivreLesPieces(a.id, avant, a.donnees);
        await this.suivreSesPostes(u, a, avant, structureAvant);
      }
      // Validée sans certaines rubriques : la note le dit (la personne qui a proposé le lira)
      const sansTexte = [...sans]
        .filter((k) => m.champs[k])
        .map((k) => this.libelleRubrique(k))
        .join(', ');
      m.etat = decision === 'VALIDER' ? 'VALIDEE' : 'REJETEE';
      m.controlePar = u.nom;
      m.controleLe = new Date();
      m.note = sansTexte
        ? `Validée sans : ${sansTexte}${n ? `. ${n}` : ''}`.slice(0, 500)
        : n;
      await this.agents.manager.save(m);
      await this.journal.log(
        u,
        decision === 'VALIDER'
          ? 'RECENSEMENT_MODIFICATION_VALIDEE'
          : 'RECENSEMENT_MODIFICATION_REJETEE',
        'agent_recense',
        m.agentId,
        {
          champs: Object.keys(m.champs),
          ...(sans.size ? { sans: [...sans] } : {}),
          note: m.note,
        },
      );
    }
    return {
      controlees: liste.length - erreurs.length,
      restaurees,
      gardees,
      appliquees,
      retirees,
      erreurs,
    };
  }

  /**
   * Doublon à la validation d'une proposition : la ou les rubriques qui le causent (le matricule
   * déjà porté par une autre fiche, ou le nom et la date de naissance d'une autre fiche).
   */
  private async champsEnDoublon(
    agentId: number,
    donnees: Record<string, unknown>,
  ): Promise<string[]> {
    const champs: string[] = [];
    if (donnees.MATRICULE_SOLDE) {
      const mat = normaliser(enTexte(donnees.MATRICULE_SOLDE));
      const [x] = await this.agents.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM agent_recense WHERE id <> $1 AND matricule = $2`,
        [agentId, mat],
      );
      if (x?.n) champs.push('MATRICULE_SOLDE');
    }
    if (!champs.length)
      for (const k of ['NOMS_PRENOMS', 'DATE_NAISSANCE'])
        if (k in donnees) champs.push(k);
    return champs;
  }

  /** Libellé d'une rubrique de la fiche (pour les notes). */
  private libelleRubrique(code: string) {
    if (code === 'STRUCTURE') return 'école ou structure';
    if (code === 'TYPE_AGENT') return 'type d’agent';
    return (
      this.config.get().champs.find((c) => c.code === code)?.libelle ?? code
    ).toLowerCase();
  }

  async supprimer(u: UtilisateurConnecte, id: number) {
    const a = await this.trouver(u, id);
    if (a.volontaireId)
      throw new BadRequestException(
        'Cette fiche est celle d’un volontaire du registre (enrôlement) : elle suit le registre et ne se supprime pas ici. Pour un doublon, sortez-le du registre avec le motif « Doublon ».',
      );
    const pieces = await this.pieces.find({ where: { agentId: id } });
    // Le dossier de carrière part avec la fiche (actes scannés compris)
    const actes = await this.agents.manager.find(EvenementCarriere, {
      where: { agentId: id },
    });
    await this.pieces.delete({ agentId: id });
    await this.agents.manager.delete(EvenementCarriere, { agentId: id });
    // Présences, horaire et évaluations partent aussi ; un poste de responsable redevient vacant
    for (const t of ['presence', 'horaire_agent', 'evaluation_agent'])
      await this.agents.query(`DELETE FROM ${t} WHERE "agentId" = $1`, [id]);
    await this.agents.query(
      `UPDATE structure SET "responsableId" = NULL, "responsableInterim" = false WHERE "responsableId" = $1`,
      [id],
    );
    await this.agents.delete(id);
    await Promise.all([
      ...pieces.map((p) => this.stockage.supprimer('recensement', p.fichier)),
      ...actes.map((e) => this.stockage.supprimer('recensement', e.fichier)),
    ]);
    await this.journal.log(u, 'RECENSEMENT_SUPPRESSION', 'agent_recense', id, {
      nom: a.nomComplet,
      numero: a.numeroFiche,
    });
    return { supprime: true };
  }

  /* ------------------------------ Statut, contentieux, mêmes personnes ------------------------------ */

  /**
   * Changement de statut de la même personne (intégration d'un volontaire ou d'un communautaire
   * comme fonctionnaire ou contractuel…) : la fiche reste la même, le parcours garde l'ancien statut.
   */
  async changerStatut(
    u: UtilisateurConnecte,
    id: number,
    dto: ChangementStatutDto,
  ) {
    const a = await this.trouver(u, id);
    const s = this.config.statut(dto.statut);
    if (!s?.actif)
      throw new BadRequestException('Choisissez le nouveau statut.');
    if (s.code === a.statut)
      throw new BadRequestException(
        `L’agent est déjà ${s.libelle.toLowerCase()}.`,
      );
    const date = dto.date?.trim() || null;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new BadRequestException('Date d’effet invalide.');
    const texte = dto.texte?.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    const ancien = a.statut;
    a.parcours = [...parcoursDe(a), etape(s.code, u.nom, date, texte)];
    a.statut = s.code;
    const d = { ...a.donnees };
    if (texte && STATUTS_ETAT.includes(s.code)) {
      if (this.config.get().champs.some((x) => x.code === 'TEXTE_RECRUTEMENT'))
        d.TEXTE_RECRUTEMENT = texte;
    }
    if (dto.matricule?.trim()) d.MATRICULE_SOLDE = dto.matricule.trim();
    a.donnees = d;
    Object.assign(a, await this.colonnes(d), { modifiePar: u.nom });
    if (a.matricule) {
      const deja = await this.semblables('', null, a.matricule, a.id);
      if (deja.length)
        throw new BadRequestException(
          `Ce matricule est déjà celui de ${deja[0].nomComplet} (${deja[0].numeroFiche}).`,
        );
    }
    this.appliquerEvaluation(
      a,
      (await this.piecesFournies([a.id])).get(a.id) ?? {},
    );
    await this.agents.save(a);
    await this.journal.log(u, 'PERSONNEL_STATUT', 'agent_recense', a.id, {
      nom: a.nomComplet,
      de: ancien,
      vers: s.code,
      date,
      texte,
    });
    return a;
  }

  /**
   * Statut d'un agent intégré par la Fonction Publique, d'après les règles des paramètres : au-delà
   * de l'âge limite (30 ans en catégories II et III, du CEPE au BAC ; 35 ans en catégorie I : BTS,
   * licence, master), âge révolu compté à la date du texte, l'agent est contractuel. L'arrêté fait foi
   * s'il dit autre chose : ce n'est qu'une proposition.
   */
  async statutPrevu(u: UtilisateurConnecte, id: number, date?: string) {
    const a = await this.trouver(u, id);
    const p = this.affectation.parametresCalcul();
    const jour = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : jourIso();
    // Catégorie : celle de la fiche, sinon celle du diplôme (règles des diplômes)
    const romain = (v: unknown) =>
      /\b(III|II|I)\b/.exec(normaliser(v))?.[1] ?? null;
    let categorie = romain(a.donnees.CATEGORIE);
    let diplome: string | null = null;
    if (!categorie && !estVide(a.donnees.DIPLOME_PRO)) {
      const k = cleCompacte(a.donnees.DIPLOME_PRO);
      const regles = [...(await this.affectation.reglesParCode()).values()];
      const r =
        regles.find((x) => cleCompacte(x.code) === k) ??
        regles.find((x) => cleCompacte(x.libelle) === k) ??
        regles.find(
          (x) =>
            cleCompacte(x.code).startsWith(k) ||
            cleCompacte(x.libelle).startsWith(k),
        );
      categorie = romain(r?.categorie);
      diplome = r?.libelle ?? null;
    }
    const limite = categorie === 'I' ? p.ageLimiteCatI : p.ageLimite;
    if (!a.dateNaissance)
      return {
        statut: null,
        explication:
          'Date de naissance inconnue : le statut ne peut pas être calculé. Choisissez-le d’après l’arrêté.',
      };
    const age = ageRevolu(a.dateNaissance, jour);
    if (!categorie)
      return {
        statut: null,
        age,
        explication: `${age} ans au ${jour.split('-').reverse().join('/')}, mais catégorie inconnue (ni catégorie ni diplôme reconnu sur la fiche) : limite ${p.ageLimite} ans (cat. II et III) ou ${p.ageLimiteCatI} ans (cat. I).`,
      };
    const contractuel = age > limite;
    return {
      statut: contractuel ? 'CONTRACTUEL' : 'FONCTIONNAIRE',
      age,
      categorie,
      limite,
      explication: `${age} ans révolus au ${jour.split('-').reverse().join('/')}, catégorie ${categorie}${diplome ? ` (${diplome})` : ''} : limite ${limite} ans, donc ${contractuel ? 'contractuel' : 'fonctionnaire'}. L’arrêté fait foi s’il dit autre chose.`,
    };
  }

  /**
   * Contrôle d'un agent ajouté au recensement (absent de la base) par le bureau du contrôle :
   * il vérifie les pièces et qu'il n'est pas déjà dans la base, puis transmet au DG avec son avis.
   */
  async controlerContentieux(
    u: UtilisateurConnecte,
    id: number,
    avis: string,
    note?: string,
  ) {
    const a = await this.trouver(u, id);
    if (a.contentieux?.etat !== 'EN_COURS')
      throw new BadRequestException(
        a.contentieux?.etat === 'CONTROLE'
          ? 'Cette fiche est déjà contrôlée : elle attend la décision du DG.'
          : 'Cette fiche n’est pas à contrôler.',
      );
    if (!['FAVORABLE', 'DEFAVORABLE'].includes(avis))
      throw new BadRequestException('Avis attendu : favorable ou défavorable.');
    const n = note?.replace(/\s+/g, ' ').trim().slice(0, 500) || null;
    if (avis === 'DEFAVORABLE' && !n)
      throw new BadRequestException(
        'Dites pourquoi l’avis est défavorable : le DG le lira avant de décider.',
      );
    a.contentieux = {
      ...a.contentieux,
      etat: 'CONTROLE',
      avisControle: avis as 'FAVORABLE' | 'DEFAVORABLE',
      noteControle: n,
      controlePar: u.nom,
      controleLe: new Date().toISOString(),
    };
    await this.agents.save(a);
    await this.journal.log(
      u,
      'PERSONNEL_CONTENTIEUX_CONTROLE',
      'agent_recense',
      a.id,
      { nom: a.nomComplet, avis, note: n },
    );
    return a;
  }

  /**
   * Décision du DG sur un agent ajouté au recensement : il existe (il entre dans la base) ou il est
   * rejeté. Normalement après le contrôle ; avant, le DG doit écrire pourquoi il décide seul.
   */
  async deciderContentieux(
    u: UtilisateurConnecte,
    id: number,
    decision: string,
    note?: string,
  ) {
    const a = await this.trouver(u, id);
    if (!enAttente(a.contentieux))
      throw new BadRequestException(
        'Cette fiche n’attend pas de décision (déjà acceptée ou rejetée).',
      );
    if (!['CONFIRMER', 'REJETER'].includes(decision))
      throw new BadRequestException(
        'Décision attendue : confirmer ou rejeter.',
      );
    const n = note?.replace(/\s+/g, ' ').trim().slice(0, 500) || null;
    if (decision === 'REJETER' && !n)
      throw new BadRequestException('Donnez le motif du rejet.');
    if (a.contentieux!.etat === 'EN_COURS' && !n)
      throw new BadRequestException(
        'Cette fiche n’a pas encore été contrôlée : pour décider sans le contrôle, écrivez pourquoi.',
      );
    a.contentieux = {
      ...a.contentieux!,
      etat: decision === 'CONFIRMER' ? 'CONFIRME' : 'REJETE',
      decidePar: u.nom,
      decideLe: new Date().toISOString(),
      note: n,
    };
    await this.agents.save(a);
    await this.journal.log(u, 'PERSONNEL_CONTENTIEUX', 'agent_recense', a.id, {
      nom: a.nomComplet,
      decision,
      note: n,
      sansControle: !a.contentieux.controleLe,
    });
    return a;
  }

  /** Fiches qui sont peut-être la même personne (nom proche ; date de naissance égale ou inconnue). */
  async memesPersonnes(u: UtilisateurConnecte, id: number) {
    const a = await this.trouver(u, id);
    const mots = motsDuNom(a.nomComplet).filter((m) => m.length >= 4);
    if (!mots.length) return [];
    const lignes = await this.agents.query<
      {
        id: number;
        numeroFiche: string;
        statut: string;
        nomComplet: string;
        dateNaissance: string | null;
        matricule: string | null;
        departementId: number | null;
        lieuService: string | null;
        volontaireId: string | null;
      }[]
    >(
      `SELECT id, "numeroFiche", statut, "nomComplet", to_char("dateNaissance", 'YYYY-MM-DD') AS "dateNaissance",
              matricule, "departementId", donnees->>'LIEU_SERVICE' AS "lieuService", "volontaireId"
         FROM agent_recense
        WHERE id <> $1 AND "nomNormalise" ~ $2 AND NOT (id = ANY($3::int[]))
        LIMIT 500`,
      [a.id, `\\m(${mots.join('|')})\\M`, a.distinctes ?? []],
    );
    const p = await this.perimetre(u);
    const motsA = motsDuNom(a.nomComplet);
    return (
      lignes
        .map((l) => ({
          ...l,
          ressemblance: ressemblance(
            motsA,
            a.dateNaissance,
            motsDuNom(l.nomComplet),
            l.dateNaissance,
          ),
          visible: this.dansPerimetre(p, l as unknown as AgentRecense),
        }))
        .filter((l) => l.ressemblance)
        .sort((x, y) =>
          x.ressemblance === y.ressemblance
            ? x.nomComplet.localeCompare(y.nomComplet)
            : x.ressemblance === 'PROBABLE'
              ? -1
              : 1,
        )
        .slice(0, 20)
        // Hors du périmètre du compte (audit du 03/12/2026) : seulement « une fiche semblable
        // existe ailleurs », sans nom, naissance, matricule ni lieu (un compte d'école pouvait
        // renommer sa fiche pour chercher n'importe qui). La DGRHAS les voit et tranche.
        .map((l) =>
          l.visible
            ? l
            : { visible: false as const, ressemblance: l.ressemblance },
        )
    );
  }

  /** Deux fiches de personnes différentes (homonymes vérifiés) : on ne les propose plus à la fusion. */
  async distinguer(u: UtilisateurConnecte, id: number, autreId: number) {
    const a = await this.trouver(u, id);
    const b = await this.trouver(u, autreId);
    a.distinctes = [...new Set([...(a.distinctes ?? []), b.id])];
    b.distinctes = [...new Set([...(b.distinctes ?? []), a.id])];
    await this.agents.save([a, b]);
    await this.journal.log(u, 'PERSONNEL_DISTINCTS', 'agent_recense', a.id, {
      nom: a.nomComplet,
      autre: `${b.nomComplet} (${b.numeroFiche})`,
    });
    return { ok: true };
  }

  /**
   * « Même personne probable sous deux fiches », rangé pour un traitement en série (01/12/2026 :
   * 538 fiches, 280 paires) :
   * - différentes : deux matricules différents, ou deux inscriptions différentes au registre ;
   * - mêmes : nom écrit pareil, rien de contraire, et chaque fiche dans une seule paire. La fiche
   *   gardée est la plus sûre (date de naissance, puis matricule, puis agent de l'État) ; l'autre
   *   est le plus souvent la fiche venue du registre de l'enrôlement, sans date ;
   * - le reste se regarde une paire à la fois (« Corriger » sur la fiche).
   */
  private async pairesEnSerie(u: UtilisateurConnecte) {
    const fp = this.filtrePerimetre(await this.perimetre(u));
    const lignes = await this.agents.query<
      {
        id: number;
        numeroFiche: string;
        nomComplet: string;
        nomNormalise: string;
        dateNaissance: string | null;
        distinctes: number[] | null;
        statut: string;
        matricule: string | null;
        volontaireId: string | null;
        structure: string | null;
        departementId: number | null;
      }[]
    >(
      `SELECT a.id, a."numeroFiche", a."nomComplet", a."nomNormalise",
              to_char(a."dateNaissance", 'YYYY-MM-DD') AS "dateNaissance", a.distinctes, a.statut,
              coalesce(nullif(trim(a.matricule), ''), nullif(trim(a.donnees->>'MATRICULE_SOLDE'), '')) AS matricule,
              a."volontaireId", s.nom AS structure, a."departementId"
         FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId"
        WHERE ${fp.sql.replace('$X', '$1')}
        ORDER BY a.id`,
      fp.params,
    );
    const paires = await pairesMemePersonne(lignes);
    const combien = new Map<number, number>();
    for (const [a, b] of paires)
      for (const x of [a, b]) combien.set(x.id, (combien.get(x.id) ?? 0) + 1);
    type L = (typeof lignes)[number];
    const mat = (x: L) =>
      x.matricule?.toUpperCase().replace(/\s+/g, '') || null;
    const vids = lignes
      .map((x) => x.volontaireId)
      .filter(
        (x): x is string =>
          !!x &&
          paires.some(([a, b]) => a.volontaireId === x || b.volontaireId === x),
      );
    const inscriptions = new Map(
      (vids.length
        ? await this.agents.query<
            {
              id: string;
              statut: string;
              motifSortie: string | null;
              population: string;
              etablissement: string | null;
            }[]
          >(
            `SELECT id, statut, "motifSortie", population, etablissement FROM volontaire WHERE id = ANY($1::uuid[])`,
            [vids],
          )
        : []
      ).map((v) => [v.id, v]),
    );
    const fiche = (x: L) => {
      const v = x.volontaireId ? inscriptions.get(x.volontaireId) : undefined;
      return {
        id: x.id,
        numeroFiche: x.numeroFiche,
        nomComplet: x.nomComplet,
        dateNaissance: x.dateNaissance,
        statut: x.statut,
        matricule: x.matricule,
        structure: x.structure,
        departementId: x.departementId,
        registre: !!x.volontaireId,
        // L'inscription au registre : « communautaire en poste », « volontaire sorti (recruté FP) »…
        inscription: v
          ? {
              population: v.population,
              statut: v.statut,
              motif: v.motifSortie,
              etablissement: v.etablissement,
            }
          : null,
      };
    };
    type F = ReturnType<typeof fiche>;
    // La fiche à garder : date de naissance, puis matricule, puis agent de l'État, puis la plus ancienne
    const poids = (x: L) =>
      (x.dateNaissance ? 4 : 0) +
      (mat(x) ? 2 : 0) +
      (STATUTS_ETAT.includes(x.statut) ? 1 : 0);
    // Deux matricules à un ou deux caractères près : souvent une faute de frappe (245806W / 245809W)
    const presque = (x: string, y: string) =>
      x.length === y.length && [...x].filter((c, i) => c !== y[i]).length <= 2;
    const memes: { garder: F; absorber: F }[] = [];
    const aDecider: { garder: F; absorber: F; indice: string }[] = [];
    for (const [a, b] of paires) {
      const ma = mat(a);
      const mb = mat(b);
      const [g, x] =
        poids(b) > poids(a) || (poids(b) === poids(a) && b.id < a.id)
          ? [b, a]
          : [a, b];
      const deuxInscriptions =
        !!a.volontaireId &&
        !!b.volontaireId &&
        a.volontaireId !== b.volontaireId;
      const deuxMatricules = !!ma && !!mb && ma !== mb;
      if (
        !deuxMatricules &&
        !deuxInscriptions &&
        a.nomNormalise === b.nomNormalise &&
        combien.get(a.id) === 1 &&
        combien.get(b.id) === 1
      ) {
        memes.push({ garder: fiche(g), absorber: fiche(x) });
        continue;
      }
      const indices: string[] = [];
      if (deuxMatricules)
        indices.push(
          presque(ma, mb)
            ? `matricules presque pareils (${a.matricule} / ${b.matricule}) : sans doute une faute de frappe`
            : `deux matricules (${a.matricule} / ${b.matricule}) : deux personnes, ou un matricule faux`,
        );
      if (deuxInscriptions)
        indices.push(
          'inscrite deux fois au registre : la fusion sort l’inscription en trop comme « Doublon »',
        );
      const etat = [a, b].some(
        (y) => STATUTS_ETAT.includes(y.statut) && !!mat(y),
      );
      const enPoste = [a, b].some(
        (y) =>
          !!y.volontaireId &&
          inscriptions.get(y.volontaireId)?.statut === 'EN_POSTE',
      );
      if (etat && enPoste)
        indices.push(
          'agent de l’État avec matricule solde : la fusion sort l’inscription en poste du registre (« Recruté à la Fonction Publique »)',
        );
      if (a.nomNormalise === b.nomNormalise) indices.push('nom écrit pareil');
      if (a.dateNaissance && a.dateNaissance === b.dateNaissance)
        indices.push('même date de naissance');
      else if (!a.dateNaissance || !b.dateNaissance)
        indices.push('une date de naissance manque');
      aDecider.push({
        garder: fiche(g),
        absorber: fiche(x),
        indice: indices.join(' · '),
      });
    }
    const tri = (x: { nomComplet: string }, y: { nomComplet: string }) =>
      x.nomComplet.localeCompare(y.nomComplet, 'fr');
    memes.sort((x, y) => tri(x.garder, y.garder));
    aDecider.sort((x, y) => tri(x.garder, y.garder));
    return { paires: paires.length, memes, aDecider };
  }

  memesPersonnesEnSerie(u: UtilisateurConnecte) {
    return this.pairesEnSerie(u);
  }

  /** Les paires sûrement la même personne, fusionnées une à une (la fiche la plus sûre est gardée). */
  async fusionnerEnSerie(u: UtilisateurConnecte) {
    const { memes } = await this.pairesEnSerie(u);
    let fusionnees = 0;
    const echecs: string[] = [];
    for (const p of memes)
      try {
        await this.fusionner(u, p.garder.id, p.absorber.id);
        fusionnees++;
      } catch (e) {
        echecs.push(`${p.garder.nomComplet} : ${(e as Error).message}`);
      }
    return { fusionnees, echecs };
  }

  /**
   * Fusion de deux fiches de la même personne (venue de deux bases : volontaire puis fonctionnaire…).
   * La fiche gardée prend ce qui lui manque dans l'autre ; pièces et parcours sont réunis ; un statut
   * d'agent de l'État l'emporte sur volontaire ou communautaire. L'autre fiche disparaît.
   */
  async fusionner(
    u: UtilisateurConnecte,
    id: number,
    autreId: number,
    /**
     * Les deux fiches sont liées au registre (la personne y est inscrite deux fois) : l'inscription
     * en poste reste celle de la fiche, l'autre sort du registre comme « Doublon » (01/12/2026).
     * Sans cela, une inscription sans fiche recrée une fiche au passage suivant de la liaison.
     */
    doublonRegistre = false,
  ) {
    if (id === autreId)
      throw new BadRequestException('Choisissez deux fiches différentes.');
    const a = await this.trouver(u, id);
    const b = await this.trouver(u, autreId);
    let inscriptionGardee: string | null = null;
    let inscriptionDoublon: {
      id: string;
      statut: string;
      motifSortie: string | null;
    } | null = null;
    if (a.volontaireId && b.volontaireId && a.volontaireId !== b.volontaireId) {
      const insc = await this.agents.query<
        { id: string; statut: string; motifSortie: string | null }[]
      >(
        `SELECT id, statut, "motifSortie" FROM volontaire WHERE id = ANY($1::uuid[])`,
        [[a.volontaireId, b.volontaireId]],
      );
      const ia = insc.find((x) => x.id === a.volontaireId);
      const ib = insc.find((x) => x.id === b.volontaireId);
      const estDoublon = (x?: { statut: string; motifSortie: string | null }) =>
        x?.statut === 'SORTI' && x.motifSortie === 'DOUBLON';
      if (!estDoublon(ib) || !ia) {
        if (!doublonRegistre)
          throw new BadRequestException(
            'Les deux fiches sont liées au registre des volontaires : la personne y est inscrite deux fois. Sortez le doublon du registre (motif « Doublon »), puis fusionnez en gardant la fiche de l’inscription en poste.',
          );
        // L'inscription gardée : celle qui est en poste (sinon celle de la fiche gardée)
        const [garde, autre] =
          ib?.statut === 'EN_POSTE' && ia?.statut !== 'EN_POSTE'
            ? [ib, ia]
            : [ia, ib];
        inscriptionGardee = garde?.id ?? null;
        inscriptionDoublon = autre && !estDoublon(autre) ? autre : null;
      }
    }
    const c = this.config.get();
    const d: Record<string, unknown> = { ...a.donnees };
    // Le cycle du diplôme de l'autre fiche ne vaut que pour le même diplôme
    const memeCycle = memeDiplome(
      await this.cyclesDesDiplomes(),
      a.donnees?.DIPLOME_PRO,
      b.donnees?.DIPLOME_PRO,
    );
    for (const [k, v] of Object.entries(b.donnees ?? {})) {
      if (estVide(v) || (k === 'CYCLE_DIPLOME' && !memeCycle)) continue;
      const ch = c.champs.find((x) => x.code === k);
      if (estVide(d[k])) d[k] = v;
      else if (
        ch &&
        ['LIGNES', 'LISTE_MULTIPLE', 'TABLEAU'].includes(ch.type) &&
        Array.isArray(d[k]) &&
        Array.isArray(v)
      ) {
        const vus = new Set((d[k] as unknown[]).map((x) => JSON.stringify(x)));
        d[k] = [
          ...(d[k] as unknown[]),
          ...(v as unknown[]).filter((x) => !vus.has(JSON.stringify(x))),
        ];
      }
    }
    // Parcours réunis, dans l'ordre des dates ; le statut d'agent de l'État l'emporte
    const etat =
      [a, b].find((x) => STATUTS_ETAT.includes(x.statut)) ??
      (a.statut === b.statut ? a : null);
    const statut = etat?.statut ?? a.statut;
    const cle = (e: EtapeStatut) => e.depuis ?? e.le ?? '';
    const parcours = [...parcoursDe(b), ...parcoursDe(a)]
      .sort((x, y) => cle(x).localeCompare(cle(y)))
      .filter((e, i, t) => i === 0 || t[i - 1].statut !== e.statut);
    if (parcours[parcours.length - 1]?.statut !== statut)
      parcours.push(etape(statut, u.nom, jourIso(), 'Fusion de deux fiches'));
    const volontaireId = inscriptionGardee ?? a.volontaireId ?? b.volontaireId;
    // Agent de l'État lié à une inscription encore en poste au registre (01/12/2026) : il sort du
    // registre, motif « Recruté à la Fonction Publique », SEULEMENT s'il a son matricule solde
    // (sinon il est « en attente de matricule » et reste au registre : règle de la DGRHAS, 02/12/2026)
    let inscriptionRecrutee: string | null = null;
    const matriculeSolde = [d.MATRICULE_SOLDE, a.matricule, b.matricule].some(
      (x) => typeof x === 'string' && x.trim() !== '',
    );
    if (STATUTS_ETAT.includes(statut) && volontaireId && matriculeSolde) {
      const [v] = await this.agents.query<{ statut: string }[]>(
        `SELECT statut FROM volontaire WHERE id = $1`,
        [volontaireId],
      );
      if (v?.statut === 'EN_POSTE') inscriptionRecrutee = volontaireId;
    }
    const contentieux =
      enAttente(a.contentieux) && !enAttente(b.contentieux)
        ? {
            ...a.contentieux,
            etat: 'CONFIRME' as const,
            decidePar: u.nom,
            decideLe: new Date().toISOString(),
            note: `Retrouvé dans la base (fiche ${b.numeroFiche})`,
          }
        : a.contentieux;
    // Pièces des deux fiches, comptées avant de les réunir
    const f = await this.piecesFournies([a.id, b.id]);
    const fournies: Record<string, number> = { ...(f.get(a.id) ?? {}) };
    for (const [k, n] of Object.entries(f.get(b.id) ?? {}))
      // (les lignes de l'autre fiche ne sont pas celles de celle-ci)
      if (!k.includes(':')) fournies[k] = (fournies[k] ?? 0) + n;
    await this.agents.manager.transaction(async (m) => {
      if (inscriptionRecrutee) {
        await m.query(
          `UPDATE volontaire SET statut = 'SORTI', "motifSortie" = 'RECRUTE_FP', "dateSortie" = CURRENT_DATE
            WHERE id = $1 AND statut = 'EN_POSTE'`,
          [inscriptionRecrutee],
        );
        await m.save(MouvementVolontaire, {
          volontaireId: inscriptionRecrutee,
          type: 'SORTIE',
          dateEffet: jourIso(),
          motif: 'RECRUTE_FP',
          details: {
            observation: `Agent de l’État (${statut.toLowerCase()}${a.matricule || b.matricule ? `, matricule ${a.matricule || b.matricule}` : ''}) : fusion des fiches ${a.numeroFiche} et ${b.numeroFiche}`,
          },
          par: u.nom,
        });
      }
      if (inscriptionDoublon) {
        await m.query(
          `UPDATE volontaire SET statut = 'SORTI', "motifSortie" = 'DOUBLON',
                  "dateSortie" = coalesce("dateSortie", CURRENT_DATE) WHERE id = $1`,
          [inscriptionDoublon.id],
        );
        await m.save(MouvementVolontaire, {
          volontaireId: inscriptionDoublon.id,
          type: 'SORTIE',
          dateEffet: jourIso(),
          motif: 'DOUBLON',
          details: {
            observation: `Inscrit deux fois : même personne que la fiche n° ${a.numeroFiche} (fusion des deux fiches)`,
            avant: {
              statut: inscriptionDoublon.statut,
              motif: inscriptionDoublon.motifSortie,
            },
          },
          par: u.nom,
        });
      }
      await m.update(PieceRecensement, { agentId: b.id }, { agentId: a.id });
      await m.update(EvenementCarriere, { agentId: b.id }, { agentId: a.id });
      // Suivi de la fiche absorbée : gardé sauf doublon (même jour, même année)
      await m.query(
        `UPDATE presence p SET "agentId" = $2 WHERE "agentId" = $1
           AND NOT EXISTS (SELECT 1 FROM presence q WHERE q."agentId" = $2 AND q.date = p.date)`,
        [b.id, a.id],
      );
      await m.query(
        `UPDATE evaluation_agent e SET "agentId" = $2 WHERE "agentId" = $1
           AND NOT EXISTS (SELECT 1 FROM evaluation_agent x WHERE x."agentId" = $2 AND x.annee = e.annee)`,
        [b.id, a.id],
      );
      for (const t of ['presence', 'horaire_agent', 'evaluation_agent'])
        await m.query(`DELETE FROM ${t} WHERE "agentId" = $1`, [b.id]);
      await m.query(
        `UPDATE structure SET "responsableId" = $2 WHERE "responsableId" = $1`,
        [b.id, a.id],
      );
      await m.query(
        `UPDATE structure SET "ancienResponsable" = jsonb_set("ancienResponsable", '{agentId}', to_jsonb($2::int))
          WHERE ("ancienResponsable"->>'agentId')::int = $1`,
        [b.id, a.id],
      );
      // Demandes de mutation, nominations, fiche de recrutement, historique des modifications
      for (const t of [
        'demande_mutation',
        'nomination',
        'modification_recensement',
      ])
        await m.query(`UPDATE ${t} SET "agentId" = $2 WHERE "agentId" = $1`, [
          b.id,
          a.id,
        ]);
      await m.query(
        `UPDATE agent SET "agentRecenseId" = $2 WHERE "agentRecenseId" = $1`,
        [b.id, a.id],
      );
      // Emplois du temps : l'enseignant des séances, des charges et des cours non placés
      const edts = await m.query<
        {
          id: string;
          seances: { agentId?: number }[];
          charges: { agentId?: number }[];
          nonPlaces: { agentId?: number }[];
        }[]
      >(
        `SELECT id, seances, charges, "nonPlaces" FROM emploi_du_temps
          WHERE seances @> $1::jsonb OR charges @> $1::jsonb OR "nonPlaces" @> $1::jsonb`,
        [JSON.stringify([{ agentId: b.id }])],
      );
      const remplacer = (l: { agentId?: number }[]) =>
        (l ?? []).map((x) =>
          x.agentId === b.id ? { ...x, agentId: a.id } : x,
        );
      for (const e of edts)
        await m.query(
          `UPDATE emploi_du_temps SET seances = $2, charges = $3, "nonPlaces" = $4 WHERE id = $1`,
          [
            e.id,
            JSON.stringify(remplacer(e.seances)),
            JSON.stringify(remplacer(e.charges)),
            JSON.stringify(remplacer(e.nonPlaces)),
          ],
        );
      await m.delete(AgentRecense, b.id);
      Object.assign(a, await this.colonnes(d), {
        donnees: d,
        statut,
        parcours,
        volontaireId,
        liaison: { ...(b.liaison ?? {}), ...(a.liaison ?? {}) },
        structureId: a.structureId ?? b.structureId,
        contentieux,
        distinctes: [
          ...new Set([...(a.distinctes ?? []), ...(b.distinctes ?? [])]),
        ].filter((x) => x !== a.id && x !== b.id),
        modifiePar: u.nom,
      });
      a.departementId = a.departementId ?? b.departementId;
      this.appliquerEvaluation(a, fournies);
      await m.save(a);
    });
    await this.journal.log(u, 'PERSONNEL_FUSION', 'agent_recense', a.id, {
      nom: a.nomComplet,
      fusionnee: `${b.nomComplet} (${b.numeroFiche}, ${b.statut})`,
      ...(inscriptionDoublon
        ? { inscriptionSortieCommeDoublon: inscriptionDoublon.id }
        : {}),
      ...(inscriptionRecrutee
        ? { inscriptionSortieRecruteeFP: inscriptionRecrutee }
        : {}),
    });
    return a;
  }

  /* ------------------------------ Pièces ------------------------------ */

  typePiece(code: string) {
    const p = this.config.get().pieces.find((x) => x.code === code);
    if (!p)
      throw new BadRequestException(
        'Choisissez le type de pièce dans la liste.',
      );
    return p;
  }

  /**
   * Un tableau enregistré avec une ligne en moins, en plus ou déplacée (enfants, promotions,
   * affectations) : chaque pièce suit sa ligne (19/12/2026). La pièce d'une ligne retirée n'est pas
   * perdue : elle reste parmi les pièces de l'agent, sans numéro.
   */
  private async suivreLesPieces(
    agentId: number,
    avant: Record<string, unknown>,
    apres: Record<string, unknown>,
    dit?: Record<string, SuiteLignes>,
  ) {
    const lignes = (v: unknown) =>
      Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
    let deplacees = false;
    for (const p of this.config.get().pieces) {
      if (!p.nombreSelon) continue;
      // (les actes de naissance se comptent sur « Nombre d'enfants », leurs lignes sont les enfants)
      const k = p.nombreSelon === 'NOMBRE_ENFANTS' ? 'ENFANTS' : p.nombreSelon;
      if (
        !lignes(avant[k]).length ||
        JSON.stringify(avant[k]) === JSON.stringify(apres[k])
      )
        continue;
      const suite = lignesSuivies(
        lignes(avant[k]),
        lignes(apres[k]),
        dit?.[p.code],
      );
      for (const x of await this.pieces.find({
        where: { agentId, type: p.code },
      })) {
        const n = x.ligne ? suite.get(x.ligne) : undefined;
        if (n !== undefined && n !== x.ligne) {
          await this.pieces.update(x.id, { ligne: n });
          deplacees = true;
        }
      }
    }
    // (l'arrêté de la promotion la plus récente a pu changer de ligne)
    if (deplacees) await this.reevaluer([agentId]);
  }

  async ajouterPiece(
    u: UtilisateurConnecte,
    id: number,
    type: string,
    f: Express.Multer.File,
    /** Pièce d'une ligne de tableau (l'acte de naissance du 2ᵉ enfant : 2). */
    ligne: number | null = null,
    /** Reprise sur le terrain : remplace le dernier scan du même papier fait par la même personne. */
    remplace = false,
  ) {
    const a = await this.trouver(u, id);
    const tp = this.typePiece(type);
    // Un enfant n'a qu'un acte de naissance : le nouveau scan remplace l'ancien. Un papier repris
    // remplace le sien ; celui qu'un autre a déposé (la DGRHAS) reste (19/12/2026)
    const ancienne = ligne
      ? await this.pieces.findOne({
          where: { agentId: id, type: tp.code, ligne },
        })
      : remplace
        ? await this.pieces.findOne({
            where: {
              agentId: id,
              type: tp.code,
              ligne: IsNull(),
              ajoutePar: u.nom,
            },
            order: { creeLe: 'DESC' },
          })
        : null;
    const nom = await this.stockage.enregistrer('recensement', f);
    const p = await this.pieces.save(
      this.pieces.create({
        agentId: id,
        type: tp.code,
        nomOrigine: f.originalname,
        fichier: nom,
        mime: f.mimetype,
        taille: f.size,
        ligne,
        ajoutePar: u.nom,
      }),
    );
    if (ancienne) {
      await this.pieces.delete(ancienne.id);
      await this.stockage.supprimer('recensement', ancienne.fichier);
    }
    // Une seule photo d'identité : la nouvelle remplace l'ancienne (c'est la photo de profil)
    if (tp.code === 'PHOTO')
      for (const x of await this.pieces.find({
        where: { agentId: id, type: 'PHOTO' },
      }))
        if (x.id !== p.id) {
          await this.pieces.delete(x.id);
          await this.stockage.supprimer('recensement', x.fichier);
        }
    await this.reevaluer([a.id]);
    await this.journal.log(u, 'RECENSEMENT_PIECE', 'agent_recense', id, {
      piece: tp.libelle,
      fichier: f.originalname,
    });
    return p;
  }

  /** Photo de profil : la photo d'identité de la fiche, si c'est une image. */
  async photo(u: UtilisateurConnecte, id: number) {
    await this.trouver(u, id);
    const p = await this.pieces.findOne({
      where: { agentId: id, type: 'PHOTO' },
      order: { creeLe: 'DESC' },
    });
    if (!p || !/^image\/(jpeg|png|webp)$/.test(p.mime))
      throw new NotFoundException('Pas de photo');
    return p;
  }

  async piece(u: UtilisateurConnecte, id: number, pieceId: string) {
    await this.trouver(u, id);
    const p = await this.pieces.findOne({
      where: { id: pieceId, agentId: id },
    });
    if (!p) throw new NotFoundException('Pièce introuvable');
    return p;
  }

  async supprimerPiece(u: UtilisateurConnecte, id: number, pieceId: string) {
    const p = await this.piece(u, id, pieceId);
    await this.pieces.delete(p.id);
    await this.stockage.supprimer('recensement', p.fichier);
    await this.reevaluer([id]);
    await this.journal.log(
      u,
      'RECENSEMENT_PIECE_RETIREE',
      'agent_recense',
      id,
      { piece: p.type, fichier: p.nomOrigine },
    );
    return { supprime: true };
  }

  /**
   * Pièces déposées en masse : chaque fichier est nommé « N° de fiche (ou matricule)_TYPE »,
   * ex. « REC-000123_CNI.pdf », « 179407Z_ACTE_NAISSANCE.jpg », « REC-000123_ACTE_NAISSANCE_ENFANT_2.pdf ».
   */
  async piecesEnMasse(u: UtilisateurConnecte, fichiers: Express.Multer.File[]) {
    const c = this.config.get();
    const p = await this.perimetre(u);
    const types = [...c.pieces].sort((x, y) => y.code.length - x.code.length);
    const resultats: { fichier: string; ok: boolean; message: string }[] = [];
    const refuser = (f: Express.Multer.File, message: string) =>
      resultats.push({ fichier: f.originalname, ok: false, message });
    // Un même agent a souvent plusieurs scans dans le lot : il n'est cherché qu'une fois
    const agentsParRef = new Map<string, AgentRecense | null>();
    const aDeposer: {
      i: number;
      f: Express.Multer.File;
      a: AgentRecense;
      tp: (typeof c.pieces)[number];
      ligne: number | null;
    }[] = [];

    // 1. Reconnaître chaque fichier (nom, type de pièce, agent, périmètre)
    for (const f of fichiers) {
      const base = f.originalname.replace(/\.[a-z0-9]{1,5}$/i, '');
      const k = normaliser(base).replace(/[^A-Z0-9]+/g, '_');
      const m = k.match(/^(REC_?\d+|\d+[A-Z]?|[A-Z0-9]+?)_(.+)$/);
      if (!m) {
        refuser(
          f,
          'Nom non reconnu : « N° de fiche_TYPE » attendu (ex. REC-000123_CNI.pdf).',
        );
        continue;
      }
      const ref = m[1].replace('_', '');
      const reste = m[2].replace(/_\d+$/, '');
      // « …_ACTE_NAISSANCE_ENFANT_2 » : l'acte du 2ᵉ enfant
      const rang = Number(/_(\d{1,2})$/.exec(m[2])?.[1]) || null;
      const tp = types.find(
        (t) =>
          reste === t.code ||
          cleCompacte(reste) === cleCompacte(t.libelle) ||
          cleCompacte(reste) === cleCompacte(t.code),
      );
      if (!tp) {
        refuser(
          f,
          `Type de pièce « ${m[2]} » inconnu (codes : ${c.pieces.map((x) => x.code).join(', ')}).`,
        );
        continue;
      }
      if (!agentsParRef.has(ref)) {
        const num = /^REC\d+$/.test(ref)
          ? numeroFiche(Number(ref.slice(3)))
          : /^\d{1,6}$/.test(ref)
            ? numeroFiche(Number(ref))
            : null;
        agentsParRef.set(
          ref,
          (num
            ? await this.agents.findOne({ where: { numeroFiche: num } })
            : null) ??
            (await this.agents.findOne({ where: { matricule: ref } })),
        );
      }
      const a = agentsParRef.get(ref);
      if (!a) {
        refuser(
          f,
          `Aucun agent avec le n° de fiche ou le matricule « ${ref} ».`,
        );
        continue;
      }
      if (!this.dansPerimetre(p, a)) {
        refuser(f, `${a.nomComplet} n’est pas dans votre établissement.`);
        continue;
      }
      if (!/\.(pdf|jpe?g|png)$/i.test(f.originalname)) {
        refuser(f, 'Seuls les PDF, JPG et PNG sont acceptés.');
        continue;
      }
      aDeposer.push({ i: resultats.length, f, a, tp, ligne: rang });
      resultats.push({ fichier: f.originalname, ok: false, message: '' });
    }

    // 2. Écarter les doublons : même agent, même type, même nom de fichier et même taille
    // (dossier de scans redéposé), déjà dans la base ou deux fois dans ce lot
    const cle = (agentId: number, type: string, nom: string, taille: number) =>
      `${agentId}|${type}|${nom}|${taille}`;
    const dejaLa = new Set(
      aDeposer.length
        ? (
            await this.pieces.find({
              where: { agentId: In([...new Set(aDeposer.map((x) => x.a.id))]) },
              select: {
                agentId: true,
                type: true,
                nomOrigine: true,
                taille: true,
              },
            })
          ).map((x) => cle(x.agentId, x.type, x.nomOrigine, x.taille))
        : [],
    );
    const nouveaux = aDeposer.filter(({ i, f, a, tp }) => {
      const k = cle(a.id, tp.code, f.originalname, f.size);
      if (!dejaLa.has(k)) return dejaLa.add(k);
      resultats[i] = {
        fichier: f.originalname,
        ok: false,
        message: `Déjà déposé : ${tp.libelle} de ${a.nomComplet} (${a.numeroFiche}).`,
      };
      return false;
    });

    // 3. Garder les fichiers, quelques-uns à la fois
    const touches = new Set<number>();
    await parallele(
      nouveaux,
      ENVOIS_SIMULTANES,
      async ({ i, f, a, tp, ligne }) => {
        try {
          const nom = await this.stockage.enregistrer('recensement', f);
          await this.pieces.save(
            this.pieces.create({
              agentId: a.id,
              type: tp.code,
              nomOrigine: f.originalname,
              fichier: nom,
              mime: f.mimetype,
              taille: f.size,
              ligne,
              ajoutePar: u.nom,
            }),
          );
          touches.add(a.id);
          resultats[i] = {
            fichier: f.originalname,
            ok: true,
            message: `${tp.libelle} de ${a.nomComplet} (${a.numeroFiche})`,
          };
        } catch (e) {
          resultats[i] = {
            fichier: f.originalname,
            ok: false,
            message: e instanceof Error ? e.message : 'Fichier non enregistré.',
          };
        }
      },
    );
    await this.reevaluer([...touches]);
    if (touches.size)
      await this.journal.log(
        u,
        'RECENSEMENT_PIECES_MASSE',
        'agent_recense',
        null,
        {
          fichiers: resultats.filter((r) => r.ok).length,
          agents: touches.size,
        },
      );
    return {
      resultats,
      deposees: resultats.filter((r) => r.ok).length,
      refusees: resultats.filter((r) => !r.ok).length,
    };
  }

  /**
   * Recalcule ce qui manque (après une pièce, un import ou un changement de la configuration).
   * « memeDate » : la fiche garde sa date de modification, personne ne l'a modifiée.
   */
  async reevaluer(ids?: number[], memeDate = false) {
    const pas = 500;
    let dernier = 0;
    for (;;) {
      const lot = ids
        ? await this.agents.find({
            where: { id: In(ids.slice(dernier, dernier + pas)) },
          })
        : await this.agents.query<AgentRecense[]>(
            `SELECT * FROM agent_recense WHERE id > $1 ORDER BY id LIMIT ${pas}`,
            [dernier],
          );
      if (!lot.length) break;
      const fournies = await this.piecesFournies(lot.map((a) => a.id));
      for (const a of lot)
        this.appliquerEvaluation(a, fournies.get(a.id) ?? {});
      // Le lot en une seule écriture (23/12/2026) : une par fiche, tout le pays prenait des minutes
      await this.agents.query(
        `UPDATE agent_recense a
            SET manques = x.manques, taux = x.taux, complet = x.complet
                ${memeDate ? '' : ', "modifieLe" = now()'}
           FROM jsonb_to_recordset($1::jsonb)
                AS x(id int, manques jsonb, taux int, complet boolean)
          WHERE a.id = x.id`,
        [
          JSON.stringify(
            lot.map(({ id, manques, taux, complet }) => ({
              id,
              manques,
              taux,
              complet,
            })),
          ),
        ],
      );
      if (ids) {
        dernier += pas;
        if (dernier >= ids.length) break;
      } else dernier = lot[lot.length - 1].id;
    }
  }

  /**
   * Les fiches à passer dans leur nouvelle DEPPSA (centre de contrôle), avec le nom de l'agent.
   */
  async agentsNouvelleDeppsa() {
    const liste = await this.ecolesReclassement();
    const noms = new Map(
      (liste.length
        ? await this.agents.query<
            {
              id: number;
              nom: string;
              numeroFiche: string | null;
              statut: string;
            }[]
          >(
            `SELECT id, "nomComplet" AS nom, "numeroFiche", statut FROM agent_recense WHERE id = ANY($1)`,
            [liste.map((x) => x.agentId)],
          )
        : []
      ).map((x) => [x.id, x]),
    );
    const fr = new Intl.Collator('fr');
    return liste
      .map((x) => ({ ...x, ...noms.get(x.agentId) }))
      .filter((x) => x.nom)
      .sort((a, b) => fr.compare(a.vers, b.vers) || fr.compare(a.nom!, b.nom!));
  }

  private ecolesReclassement() {
    return this.effectifs.agentsAReclasser();
  }

  /**
   * Passer des fiches dans leur nouvelle DEPPSA (DG, 17/11/2026) : seulement celles que le calcul
   * désigne encore, chacune comme une modification ordinaire de la fiche (journal).
   */
  async passerNouvelleDeppsa(u: UtilisateurConnecte, ids: number[]) {
    const liste = new Map(
      (await this.ecolesReclassement()).map((x) => [x.agentId, x]),
    );
    const codes = new Map(
      (
        await this.agents.query<{ id: number; code: string }[]>(
          `SELECT id, code FROM departement`,
        )
      ).map((d) => [d.id, d.code]),
    );
    let faits = 0;
    const erreurs: { id: number; message: string }[] = [];
    for (const id of [...new Set(ids)]) {
      const x = liste.get(id);
      const code = x ? codes.get(x.versId) : undefined;
      if (!x || !code) {
        erreurs.push({ id, message: 'N’est plus à reclasser.' });
        continue;
      }
      try {
        await this.modifier(u, id, { donnees: { DEPARTEMENT: code } });
        faits++;
      } catch (e) {
        erreurs.push({ id, message: (e as Error).message });
      }
    }
    this.effectifs.oublierEcoles();
    return { faits, erreurs };
  }

  /* ------------------------------ Contrôles et tableau de bord ------------------------------ */

  /** Contrôles sur les agents du périmètre : doublons, âges, téléphone partagé, valeurs et règles à vérifier. */
  async controles(u: UtilisateurConnecte): Promise<ControlesCalcules> {
    const fp = this.filtrePerimetre(await this.perimetre(u));
    const cle = JSON.stringify([fp.sql, fp.params, jourIso()]);
    const [{ e }] = await this.agents.query<{ e: string }[]>(
      `SELECT concat_ws('|',
              (SELECT md5(string_agg(id || ':' || xmin::text, ',' ORDER BY id)) FROM agent_recense),
              (SELECT md5(string_agg(id::text || ':' || xmin::text, ',' ORDER BY id)) FROM volontaire),
              (SELECT md5(string_agg(id::text || ':' || xmin::text, ',' ORDER BY id)) FROM referentiel),
              (SELECT md5(string_agg(cle || ':' || xmin::text, ',' ORDER BY cle)) FROM parametre)) AS e`,
    );
    const garde = CONTROLES_GARDES.get(cle);
    if (garde?.empreinte === e) return garde.resultat;
    const resultat = this.calculerAuTour(cle, e, u);
    CONTROLES_GARDES.delete(cle);
    CONTROLES_GARDES.set(cle, { empreinte: e, resultat });
    resultat.catch(() => {
      if (CONTROLES_GARDES.get(cle)?.empreinte === e)
        CONTROLES_GARDES.delete(cle);
    });
    const [ancienne] = CONTROLES_GARDES.keys();
    if (CONTROLES_GARDES.size > 8 && ancienne)
      CONTROLES_GARDES.delete(ancienne);
    return resultat;
  }

  /**
   * Un seul contrôle de la base à la fois par périmètre (23/12/2026) : plusieurs fiches enregistrées
   * coup sur coup ne lancent pas autant de calculs ensemble. Celui qui a attendu prend le calcul
   * demandé après lui, s'il y en a un : il lit des données encore plus récentes.
   */
  private async calculerAuTour(
    cle: string,
    empreinte: string,
    u: UtilisateurConnecte,
  ): Promise<ControlesCalcules> {
    let attendu = false;
    while (CONTROLES_EN_COURS.has(cle)) {
      await CONTROLES_EN_COURS.get(cle);
      attendu = true;
    }
    // (sans avoir attendu, ce qui est gardé est plus ancien : jamais rendu)
    const dernier = attendu ? CONTROLES_GARDES.get(cle) : undefined;
    if (dernier && dernier.empreinte !== empreinte) return dernier.resultat;
    const calcul = this.calculerControles(u);
    const fini = calcul
      .catch(() => undefined)
      .finally(() => CONTROLES_EN_COURS.delete(cle));
    CONTROLES_EN_COURS.set(cle, fini);
    return calcul;
  }

  private async calculerControles(u: UtilisateurConnecte) {
    const souffler = souffle();
    const c = this.config.get();
    const p = await this.perimetre(u);
    const fp = this.filtrePerimetre(p);
    const lignes = await this.agents.query<
      {
        id: number;
        nomNormalise: string;
        dateNaissance: string | null;
        matricule: string | null;
        telephone: string | null;
        position: string | null;
        categorie: string | null;
        statut: string;
        carriere: Record<string, unknown>;
        manques: AgentRecense['manques'];
        nomComplet: string;
        registre: string | null;
        contentieux: string | null;
        distinctes: number[];
      }[]
    >(
      `SELECT a.id, a."nomNormalise", to_char(a."dateNaissance", 'YYYY-MM-DD') AS "dateNaissance", a.matricule, a.telephone,
              a.donnees->>'POSITION' AS position, a.donnees->>'CATEGORIE' AS categorie, a.statut,
              jsonb_build_object('DATE_GRADE', a.donnees->'DATE_GRADE', 'PROMOTIONS', a.donnees->'PROMOTIONS',
                                 'DATE_RECRUTEMENT', a.donnees->'DATE_RECRUTEMENT',
                                 'ECHELON', a.donnees->'ECHELON', 'ECHELLE', a.donnees->'ECHELLE') AS carriere, a.manques, a."nomComplet", v.statut AS registre,
              a.contentieux->>'etat' AS contentieux, a.distinctes
         FROM agent_recense a LEFT JOIN volontaire v ON v.id = a."volontaireId"
        WHERE ${fp.sql.replace('$X', '$1')}
        ORDER BY a.id`,
      fp.params,
    );
    const ids = new Map<string, Set<number>>();
    const ajouter = (code: string, id: number) => {
      const s = ids.get(code) ?? new Set<number>();
      s.add(id);
      ids.set(code, s);
    };
    // Les autres fiches du même problème (même matricule, même personne…) : « code|id » → ids
    const liens = new Map<string, Set<number>>();
    const lier = (code: string, id: number, autres: number[]) => {
      const k = `${code}|${id}`;
      const s = liens.get(k) ?? new Set<number>();
      for (const x of autres) if (x !== id) s.add(x);
      liens.set(k, s);
    };
    const groupes = (
      cle: (l: (typeof lignes)[number]) => string | null,
      min: number,
      code: string,
    ) => {
      const m = new Map<string, number[]>();
      for (const l of lignes) {
        const k = cle(l);
        if (k) m.set(k, [...(m.get(k) ?? []), l.id]);
      }
      for (const g of m.values())
        if (g.length >= min)
          g.forEach((id) => {
            ajouter(code, id);
            lier(code, id, g);
          });
    };
    // Même nom et même date : doublon, sauf deux fiches déclarées « deux personnes différentes »
    {
      const parId = new Map(lignes.map((l) => [l.id, l]));
      const m = new Map<string, number[]>();
      for (const l of lignes)
        if (l.dateNaissance) {
          const k = `${l.nomNormalise}|${l.dateNaissance}`;
          m.set(k, [...(m.get(k) ?? []), l.id]);
        }
      for (const g of m.values())
        for (const id of g) {
          const autres = g.filter(
            (x) =>
              x !== id &&
              !(parId.get(id)?.distinctes ?? []).includes(x) &&
              !(parId.get(x)?.distinctes ?? []).includes(id),
          );
          if (autres.length) {
            ajouter('DOUBLON', id);
            lier('DOUBLON', id, [id, ...autres]);
          }
        }
    }
    groupes((l) => l.matricule, 2, 'MATRICULE_DOUBLE');
    // Même personne probable sous deux fiches (deux bases : volontaire puis fonctionnaire, nom écrit autrement…).
    // C'est le calcul le plus long : il est gardé tant que les noms, dates et fiches déclarées
    // différentes sont les mêmes (empreinte exacte de ce qu'il lit)
    // (même règle que le traitement en série : memes-personnes.ts)
    const memes = await dejaCalcule(
      MEMES_PERSONNES,
      await empreinteDe(
        lignes.map((l) => [
          l.id,
          l.nomComplet,
          l.nomNormalise,
          l.dateNaissance,
          l.distinctes ?? [],
        ]),
      ),
      async () =>
        (await pairesMemePersonne(lignes)).flatMap(([x, l]) => [l.id, x.id]),
    );
    for (let i = 0; i + 1 < memes.length; i += 2) {
      ajouter('MEME_PERSONNE', memes[i]);
      ajouter('MEME_PERSONNE', memes[i + 1]);
      lier('MEME_PERSONNE', memes[i], [memes[i + 1]]);
      lier('MEME_PERSONNE', memes[i + 1], [memes[i]]);
    }
    for (const l of lignes) {
      if (l.contentieux === 'EN_COURS') ajouter('CONTENTIEUX', l.id);
      if (l.contentieux === 'CONTROLE') ajouter('CONTENTIEUX_DG', l.id);
    }
    groupes(
      (l) => {
        const t = (l.telephone ?? '').replace(/\D/g, '');
        return t && !/^0+$/.test(t.slice(2)) ? t : null;
      },
      c.telephonePartage,
      'TELEPHONE_PARTAGE',
    );
    // Volontaire encore payé (en poste dans le registre) qui figure aussi comme agent de l'État
    const enPoste = lignes.filter((l) => l.registre === 'EN_POSTE');
    if (enPoste.length) {
      const etat = await this.agents.query<
        {
          nomComplet: string;
          dateNaissance: string | null;
          numeroFiche: string;
        }[]
      >(
        `SELECT "nomComplet", to_char("dateNaissance", 'YYYY-MM-DD') AS "dateNaissance", "numeroFiche"
           FROM agent_recense WHERE statut IN ('FONCTIONNAIRE', 'CONTRACTUEL') AND "volontaireId" IS NULL AND coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE'
          ORDER BY id`,
      );
      // Calcul long (6 s), gardé tant que les noms et les dates comparés sont les mêmes (23/12/2026)
      const aussiAgents = await dejaCalcule(
        VOLONTAIRES_ETAT,
        await empreinteDe([
          ...enPoste.map((l) => [l.id, l.nomComplet, l.dateNaissance]),
          'agents de l’État',
          ...etat.map((x) => [x.nomComplet, x.dateNaissance]),
        ]),
        async () => {
          const index = new IndexNoms<string>();
          for (const x of etat)
            index.ajouter(x.nomComplet, x.dateNaissance, x.numeroFiche);
          const trouves: number[] = [];
          for (const l of enPoste) {
            await souffler();
            if (index.aProbable(l.nomComplet, l.dateNaissance))
              trouves.push(l.id);
          }
          return trouves;
        },
      );
      for (const id of aussiAgents) ajouter('VOLONTAIRE_AGENT_ETAT', id);
    }
    const aujourdhui = jourIso();
    // Échelles de la grille : durée d'un échelon et dernier échelon (Administration › Référentiels)
    const echelles = echellesDe(
      await this.agents.query(
        `SELECT code, libelle, donnees FROM referentiel WHERE type = 'ECHELLE' AND actif`,
      ),
    );
    // Âge de la retraite de chaque catégorie (Administration › Référentiels › Catégories d'agents) ;
    // l'âge unique de la configuration sert quand la catégorie de l'agent est inconnue
    const ageCategorie = new Map(
      (
        await this.agents.query<{ code: string; age: string | null }[]>(
          `SELECT code, donnees->>'ageRetraite' AS age FROM referentiel WHERE type = 'CATEGORIE_AGENT' AND actif`,
        )
      )
        .filter((x) => Number(x.age) > 0)
        .map((x) => [x.code, Number(x.age)]),
    );
    for (const l of lignes) {
      await souffler();
      if (l.dateNaissance) {
        const age = ageRevolu(l.dateNaissance, aujourdhui);
        if (age < c.ageMinimum) ajouter('AGE_MINIMUM', l.id);
        const cat = codeCategorie(l.categorie);
        // Catégorie inconnue et aucun âge réglé : on ne suppose rien (la catégorie est signalée manquante)
        const limite = (cat && ageCategorie.get(cat)) || c.ageRetraite;
        if (
          limite &&
          age >= limite &&
          (!l.position || l.position === 'ACTIVITE')
        )
          ajouter('AGE_RETRAITE', l.id);
      }
      // Promotion ou avancement dû (DG, 24/10/2026) : agent en activité, accepté dans la base
      const av =
        (!l.position || l.position === 'ACTIVITE') &&
        (!l.contentieux || l.contentieux === 'CONFIRME')
          ? prochainAvancement(c, l.statut, l.carriere ?? {}, echelles)
          : null;
      // Échelon impossible : au-delà du 16e, c'est hors classe (DG, 29/10/2026)
      const echelle = trouverEchelle(echelles, l.carriere?.ECHELLE);
      if (
        ['FONCTIONNAIRE', 'CONTRACTUEL'].includes(l.statut) &&
        echelonHorsGrille(l.carriere?.ECHELON, echelle)
      )
        ajouter('ECHELON_HORS_GRILLE', l.id);
      // Échelon au-delà du 1er sans date de dernière promotion : la date manque (DG, 27/10/2026)
      const echelon = rangEchelon(l.carriere?.ECHELON, echelle) ?? 0;
      if (av && av.origine === 'ENTREE' && echelon > 1)
        ajouter('DATE_PROMOTION_MANQUANTE', l.id);
      else if (av && !av.fin && av.prochain <= aujourdhui)
        ajouter('AVANCEMENT_DU', l.id);
      for (const v of l.manques?.aVerifier ?? [])
        ajouter(v.startsWith('REGLE:') ? v : 'VALEUR_HORS_LISTE', l.id);
    }
    const libelles: Record<string, string> = {
      // Des phrases qui se lisent seules (DG, 30/10/2026 : « pas facile à comprendre »)
      DOUBLON:
        'Agents enregistrés deux fois : deux fiches au même nom et à la même date de naissance',
      MATRICULE_DOUBLE:
        'Matricule écrit sur plusieurs fiches : un des matricules est faux',
      TELEPHONE_PARTAGE: `Même numéro de téléphone sur ${c.telephonePartage} fiches ou plus (souvent celui de l’école, pas celui de l’agent)`,
      AGE_MINIMUM: `Agents qui auraient moins de ${c.ageMinimum} ans : leur date de naissance est sans doute mal écrite`,
      AGE_RETRAITE: c.ageRetraite
        ? `Agents qui ont l’âge de la retraite (celui de leur catégorie, sinon ${c.ageRetraite} ans) mais sont encore « en activité » sur la fiche`
        : 'Agents qui ont l’âge de la retraite de leur catégorie mais sont encore « en activité » sur la fiche',
      AVANCEMENT_DU: `Agents qui devraient déjà être passés à l’échelon suivant : la promotion (fonctionnaire, tous les ${duree(c.delaiPromotionMois)}) ou l’avancement (contractuel, tous les ${duree(c.delaiAvancementMois)}) est arrivé à date`,
      DATE_PROMOTION_MANQUANTE:
        'Échelon au-delà du 1er sans date de dernière promotion (ou du dernier avancement) : la date est à renseigner',
      ECHELON_HORS_GRILLE:
        'Échelon qui n’existe pas (au-delà du dernier : c’est hors classe, HC 1 à HC 4)',
      VALEUR_HORS_LISTE:
        'Une rubrique à choix contient une valeur qui n’est pas dans sa liste (à vérifier)',
      VOLONTAIRE_AGENT_ETAT:
        'Volontaire encore payé qui figure aussi comme fonctionnaire ou contractuel',
      MEME_PERSONNE:
        'Même personne probable sous deux fiches (à fusionner, ou à déclarer différentes)',
      CONTENTIEUX:
        'Ajouté au recensement, absent de la base : à contrôler par le bureau du contrôle',
      CONTENTIEUX_DG:
        'Ajouté au recensement et contrôlé : à décider par le DG (accepter ou rejeter)',
    };
    for (const r of c.regles)
      libelles[`REGLE:${r.code}`] = `Incohérence : ${r.libelle}`;
    return { ids, libelles, liens, total: lignes.length };
  }

  /**
   * Problèmes d'une liste de fiches (DG, 29/10/2026 : « nous montrer quels sont les gens qui ont des
   * problèmes avec leur fiche, et où corriger ») : pour chaque fiche, ses contrôles et les autres
   * fiches concernées (même matricule, même personne…). L'avancement dû n'est pas une erreur de fiche.
   */
  private async anomaliesDe(
    ctl: Awaited<ReturnType<RecensementService['controles']>>,
    fiches: number[],
  ) {
    const parFiche = new Map<
      number,
      { code: string; libelle: string; avec: number[] }[]
    >();
    for (const [code, s] of ctl.ids) {
      if (!ANOMALIES_FICHE(code)) continue;
      for (const id of fiches)
        if (s.has(id))
          parFiche.set(id, [
            ...(parFiche.get(id) ?? []),
            {
              code,
              libelle: ctl.libelles[code] ?? code,
              avec: [...(ctl.liens.get(`${code}|${id}`) ?? [])].slice(0, 10),
            },
          ]);
    }
    const autres = [
      ...new Set(
        [...parFiche.values()].flatMap((l) => l.flatMap((x) => x.avec)),
      ),
    ];
    const noms = new Map(
      (autres.length
        ? await this.agents.query<
            { id: number; numeroFiche: string; nomComplet: string }[]
          >(
            `SELECT id, "numeroFiche", "nomComplet" FROM agent_recense WHERE id = ANY($1)`,
            [autres],
          )
        : []
      ).map((x) => [x.id, x]),
    );
    return new Map(
      [...parFiche].map(([id, l]) => [
        id,
        l.map((x) => ({
          ...x,
          avec: x.avec.map((a) => noms.get(a)).filter((a) => !!a),
        })),
      ]),
    );
  }

  /** Les problèmes d'une fiche (carte « Problèmes de cette fiche »). */
  async anomaliesAgent(u: UtilisateurConnecte, id: number) {
    await this.trouver(u, id);
    const ctl = await this.controles(u);
    return { anomalies: (await this.anomaliesDe(ctl, [id])).get(id) ?? [] };
  }

  /** Le calcul gardé d'un périmètre (les comptes qui voient les mêmes fiches partagent le même). */
  private tableauMemorise(
    fp: { sql: string; params: unknown[] },
    u: UtilisateurConnecte,
  ) {
    const cle = JSON.stringify([fp.sql, fp.params]);
    const g = TABLEAUX_GARDES.get(cle) ?? {
      jour: jourIso(),
      memoire: new CalculMemorise(
        this.agents.manager.connection,
        [
          'agent_recense',
          'volontaire',
          'structure',
          'referentiel',
          'parametre',
        ],
        () => this.calculerTableau(u),
        'Tableau de bord du personnel',
      ),
    };
    // Le plus récemment ouvert en dernier : c'est le plus ancien qui part
    TABLEAUX_GARDES.delete(cle);
    TABLEAUX_GARDES.set(cle, g);
    const [ancienne] = TABLEAUX_GARDES.keys();
    if (TABLEAUX_GARDES.size > 12 && ancienne) TABLEAUX_GARDES.delete(ancienne);
    return g;
  }

  /**
   * Le tableau de bord du personnel, gardé en mémoire (01/12/2026) : rendu tout de suite, refait en
   * arrière-plan quand les données ont changé, ou quand le jour change (âges, avancements dus).
   */
  async tableau(u: UtilisateurConnecte) {
    const g = this.tableauMemorise(
      this.filtrePerimetre(await this.perimetre(u)),
      u,
    );
    if (g.jour !== jourIso()) {
      g.jour = jourIso();
      g.memoire.perimer();
    }
    const r = await g.memoire.lire();
    return {
      ...r.donnees,
      calculeLe: new Date(r.le).toISOString(),
      aJour: r.aJour,
    };
  }

  /** Le tableau refait maintenant : chiffres exacts (« Questions et chiffres »). */
  async calculerTableau(u: UtilisateurConnecte) {
    const c = this.config.get();
    const p = await this.perimetre(u);
    const fp = this.filtrePerimetre(p);
    const w = fp.sql.replace('$X', '$1');
    const q = <T>(sql: string) => this.agents.query<T[]>(sql, fp.params);
    // Deux lectures de la table seulement (avant : six en même temps, qui prenaient toutes les
    // connexions à la base et faisaient attendre les autres pages)
    const groupes = await q<{
      g: number;
      statut: string;
      departementId: number | null;
      rattachement: string;
      n: number;
      complets: number;
      taux: number | null;
    }>(
      // Où sont rattachées les fiches (DG, 24/11/2026 : « je ne sais même pas combien de fiches ont
      // des structures de rattachement ») : par type de structure, puis les fiches sans structure,
      // avec ou sans lieu de service écrit
      // Département 0 : administration centrale, qu'aucune DDEPPSA ne gère (DG, 12/12/2026)
      `SELECT grouping(statut, "departementId", rattachement)::int AS g, statut, "departementId", rattachement,
              count(*)::int AS n, count(*) FILTER (WHERE complet)::int AS complets, round(avg(taux))::int AS taux
         FROM (SELECT a.statut, coalesce(a."departementId", CASE WHEN s.id IS NOT NULL AND s."departementId" IS NULL THEN 0 END) AS "departementId", a.complet, a.taux,
                      coalesce(s.type, CASE WHEN coalesce(trim(a.donnees->>'LIEU_SERVICE'), '') <> '' THEN 'SANS_LIEU' ELSE 'SANS_RIEN' END) AS rattachement
                 FROM agent_recense a LEFT JOIN structure s ON s.id = a."structureId"
                WHERE ${w}) f
        GROUP BY GROUPING SETS ((), (statut), ("departementId"), (rattachement))
        ORDER BY n DESC`,
    );
    const manques = await q<{
      piece: boolean;
      code: string;
      n: number;
      total: number | null;
    }>(
      `SELECT x.piece, x.code, count(*)::int AS n, sum(x.manque)::int AS total
         FROM agent_recense a CROSS JOIN LATERAL (
           SELECT false AS piece, c AS code, NULL::int AS manque FROM jsonb_array_elements_text(coalesce(a.manques->'champs','[]'::jsonb)) c
           UNION ALL
           SELECT true, p->>'code', (p->>'manque')::int FROM jsonb_array_elements(coalesce(a.manques->'pieces','[]'::jsonb)) p
         ) x WHERE ${w} GROUP BY 1, 2 ORDER BY n DESC`,
    );
    const ctl = await this.controles(u);
    // Les groupes : 7 = tout, 3 = par statut, 5 = par département, 6 = par rattachement
    const totaux = groupes.find((x) => x.g === 7) ?? {
      n: 0,
      complets: 0,
      taux: null,
    };
    return {
      total: totaux.n,
      parRattachement: groupes
        .filter((x) => x.g === 6)
        .map((x) => ({ rattachement: x.rattachement, n: x.n })),
      complets: totaux.complets,
      tauxMoyen: totaux.taux ?? 0,
      parStatut: groupes
        .filter((x) => x.g === 3)
        .map((x) => ({ statut: x.statut, n: x.n, complets: x.complets })),
      parDepartement: groupes
        .filter((x) => x.g === 5)
        .map((x) => ({
          departementId: x.departementId,
          n: x.n,
          complets: x.complets,
        })),
      champsManquants: manques
        .filter((x) => !x.piece)
        .map((x) => ({
          code: x.code,
          n: x.n,
          libelle: c.champs.find((ch) => ch.code === x.code)?.libelle ?? x.code,
        })),
      piecesManquantes: manques
        .filter((x) => x.piece)
        .map((x) => ({
          code: x.code,
          n: x.n,
          total: x.total,
          libelle: c.pieces.find((pc) => pc.code === x.code)?.libelle ?? x.code,
        })),
      controles: [...ctl.ids.entries()]
        .map(([code, s]) => ({
          code,
          libelle: ctl.libelles[code] ?? code,
          n: s.size,
        }))
        .sort((a, b) => b.n - a.n),
    };
  }
}
