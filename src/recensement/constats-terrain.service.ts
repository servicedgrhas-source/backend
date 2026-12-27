import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { Structure } from '../entities';
import { CircuitService } from '../circuit/circuit.service';
import { parPreseance, TYPES_STRUCTURE } from '../circuit/catalogue';
import { cycleInspectionDe } from '../circuit/inspection-du-cycle';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';
import { auteurDe, RecensementService } from './recensement.service';

/*
 * Le terrain, pour de vrai (22/11/2026). Ce que l'équipe constate est GARDÉ, par recensement :
 * - pour chaque agent, dans chaque école : présent, absent (et pourquoi), parti, inconnu, décédé,
 *   même personne qu'une autre ligne, vient aussi ici (deux écoles) ;
 * - pour chaque école : elle fonctionne, fermée, introuvable, a déménagé ; son nom sur place, le
 *   responsable trouvé ; « école terminée » ; et les écoles absentes de la liste.
 * Le BILAN du recensement en tire, département par département : écoles visitées et terminées,
 * agents vus, et ceux qu'aucune équipe n'a vus (la liste à vérifier : agents fictifs, partis…).
 */

/** Le recensement ouvert (0 : aucun), en SQL. */
export const CAMPAGNE_OUVERTE_SQL = `coalesce((SELECT id FROM campagne_recensement WHERE "clotureLe" IS NULL ORDER BY debut DESC, id DESC LIMIT 1), 0)`;

export const PRESENCES_CONSTAT = [
  'PRESENT',
  'ABSENT',
  'PARTI',
  'INCONNU',
  'DECEDE',
  'DOUBLON',
  'AUSSI_ICI',
] as const;

export const ETATS_ECOLE: Record<string, string> = {
  FONCTIONNE: 'L’école fonctionne',
  FERMEE: 'Fermée (plus de classes)',
  INTROUVABLE: 'Introuvable à cet endroit',
  DEMENAGEE: 'A déménagé',
  // Une unité de l'organigramme (direction, service, bureau) qu'on ne trouve pas sur place
  // (protocole des structures administratives, 17/12/2026)
  NEXISTE_PAS: 'N’existe pas sur place',
  AUTRE: 'Autre (voir l’observation)',
};

/** Les mêmes, dits d'une direction, d'un service, d'une inspection (comme sur le téléphone). */
const ETATS_STRUCTURE: Record<string, string> = {
  ...ETATS_ECOLE,
  FONCTIONNE: 'La structure fonctionne',
  FERMEE: 'Fermée (n’existe plus)',
};

/** Les unités qu'une équipe peut proposer dans l'organigramme d'une structure administrative. */
export const NIVEAUX_UNITE: Record<string, string> = {
  DIRECTION: 'Direction',
  SERVICE: 'Service',
  BUREAU: 'Bureau',
  SECRETARIAT: 'Secrétariat',
};

/**
 * Le type d'une unité créée sous cette structure : celui de sa famille (DGRHAS, administration
 * centrale, département). Un secrétariat est une unité du rang d'un bureau. null : impossible ici.
 */
export function typeUnite(typeParent: string, niveau: string): string | null {
  const dgrhas = [
    'DGRHAS',
    'DIRECTION_DGRHAS',
    'SERVICE_DGRHAS',
    'BUREAU_DGRHAS',
  ].includes(typeParent);
  const departemental = [
    'DDEPPSA',
    'SERVICE_DEPARTEMENTAL',
    'INSPECTION',
  ].includes(typeParent);
  if (typeParent === 'ETABLISSEMENT') return null;
  if (niveau === 'DIRECTION')
    return dgrhas
      ? 'DIRECTION_DGRHAS'
      : departemental
        ? null
        : 'DIRECTION_CENTRALE';
  if (niveau === 'SERVICE')
    return dgrhas
      ? 'SERVICE_DGRHAS'
      : departemental
        ? 'SERVICE_DEPARTEMENTAL'
        : 'SERVICE';
  if (niveau === 'BUREAU' || niveau === 'SECRETARIAT')
    return dgrhas ? 'BUREAU_DGRHAS' : 'BUREAU';
  return null;
}

const LIBELLES_PRESENCE: Record<string, string> = {
  PRESENT: 'Présent',
  ABSENT: 'Absent ce jour',
  PARTI: 'Parti de l’école',
  INCONNU: 'Inconnu ici',
  DECEDE: 'Décédé',
  DOUBLON: 'Même personne qu’une autre ligne',
  AUSSI_ICI: 'Vient aussi dans cette école',
};

const texte = (v: unknown, max: number) =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null
    : null;
const nombreOuNull = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Le temps moyen par agent, en minutes (une décimale) ; vide sans mesure. */
const minutesParAgent = (secondes: number, agents: number) =>
  agents ? Math.round((secondes / agents / 60) * 10) / 10 : '';

export interface SaisieConstatEcole {
  etat?: string | null;
  nomSurPlace?: string | null;
  /** Une unité de l'organigramme renommée sur place : le nom change tout de suite (17/12/2026). */
  renommer?: boolean;
  /** Le sigle de l'unité tel qu'on l'écrit sur place (avec « renommer ») ; vide : plus de sigle (18/12/2026). */
  sigleSurPlace?: string | null;
  responsable?: string | null;
  telephone?: string | null;
  observation?: string | null;
  /** L'équipe a fini cette école (true), ou la rouvre (false). */
  terminee?: boolean;
  /**
   * La signature du chef de la structure, au doigt sur le téléphone, qui confirme la fin
   * (17/12/2026) : une image PNG (data:image/png;base64,…), et son nom.
   */
  signature?: string | null;
  signataire?: string | null;
  /**
   * La base se trompe sur l'école : ce qui est vu sur place (localité, département, inspection,
   * cycle), et la position de l'équipe. Proposé au contrôle, jamais appliqué directement.
   */
  correction?: {
    localite?: string | null;
    departementId?: number | null;
    inspectionId?: number | null;
    /**
     * L'inspection n'est pas dans la liste du département : son nom, tel qu'écrit par l'équipe
     * (15/12/2026). Le DG la crée en appliquant la correction.
     */
    inspectionNouvelle?: string | null;
    cycle?: string | null;
    /** Une direction, un service… : son sigle (vide : plus de sigle) et son type, vus sur place (18/12/2026). */
    sigle?: string | null;
    type?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    precision?: number | null;
  } | null;
}

/**
 * Le nom d'une inspection pour la comparer : sans « Inspection de », sans accents ni ponctuation, le
 * préfixe de cycle écrit d'une seule façon (IEP → IEPA). Le préfixe compte : l'ICEG et l'IEPA d'une
 * même ville sont deux inspections.
 */
export function cleInspection(t: string | null | undefined) {
  const p: Record<string, string> = { IEP: 'IEPA', ICGE: 'ICEG', IDP: 'IP' };
  return String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^\s*INSPECTION\s+(DE\s+LA|DE|DU|DES|D['’])?\s*/, '')
    .replace(
      /^\s*(IEPA|IEP|ICEG|ICGE|ILZ|IP|IDP)(?=[\s.-])/,
      (m) => p[m.trim()] ?? m.trim(),
    )
    .replace(/[^A-Z0-9]+/g, '');
}

/** Cycles d'une école (ceux de l'organigramme). */
const CYCLES_ECOLE_TERRAIN: Record<string, string> = {
  PRESCOLAIRE: 'Préscolaire',
  PRIMAIRE: 'Primaire',
  COLLEGE: 'Collège',
  LYCEE: 'Lycée',
  ALPHABETISATION: 'Alphabétisation',
};

export interface SaisiePropositionEcole {
  nom?: string;
  cycle?: string | null;
  localite?: string | null;
  departementId?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  precision?: number | null;
  agentsSurPlace?: number | null;
  /** Ce que c'est (18/12/2026) : une école, ou une structure administrative (service, inspection…). */
  nature?: string | null;
  responsable?: string | null;
  telephone?: string | null;
  observation?: string | null;
  /** Clé de la proposition sur l'appareil (un renvoi ne la crée pas deux fois). */
  cle?: string;
  /** Le sigle d'une unité qui manque, s'il y en a un (18/12/2026). */
  sigle?: string | null;
  /**
   * Une unité de l'organigramme qui manque (direction, service, bureau, secrétariat), sous une
   * structure de la base (parentId) ou sous une autre unité proposée dans la même visite (parentCle).
   */
  unite?: {
    niveau?: string;
    parentId?: number | null;
    parentCle?: string | null;
  } | null;
}

/**
 * L'heure du constat sur l'appareil (il peut partir des jours après) ; une heure impossible (horloge
 * fausse : dans le futur, ou de plus de 60 jours) : l'heure de l'envoi.
 */
export function heureDuConstat(constateLe?: string | null): string {
  const t = constateLe ? new Date(constateLe).getTime() : NaN;
  return Number.isFinite(t) &&
    t <= Date.now() + 3_600_000 &&
    t >= Date.now() - 60 * 86_400_000
    ? new Date(t).toISOString()
    : new Date().toISOString();
}

/** Échecs du mot de passe de secours, par compte (5, puis 15 minutes d'attente). */
const echecsSecours = new Map<string, { n: number; jusqua: number }>();

@Injectable()
export class ConstatsTerrainService {
  constructor(
    private readonly ds: DataSource,
    private readonly rec: RecensementService,
    private readonly journal: JournalService,
    private readonly modules: ModuleRef,
  ) {}

  /* ------------------------------ Agents ------------------------------ */

  /** Le constat d'un agent dans une école (le dernier remplace le précédent, pour ce recensement). */
  async noterAgent(
    u: UtilisateurConnecte,
    agentId: number,
    structureId: number,
    presence: string,
    observation: string | null,
    constateLe?: string | null,
    dureeSecondes?: unknown,
  ) {
    if (!PRESENCES_CONSTAT.includes(presence as never)) return;
    // Le temps passé sur l'agent depuis le dernier envoi (s'ajoute ; 2 heures au plus d'un coup)
    const d = Math.round(Number(dureeSecondes));
    const duree = Number.isFinite(d) && d > 0 ? Math.min(d, 7200) : null;
    const le = heureDuConstat(constateLe);
    await this.ds.query(
      `INSERT INTO constat_agent ("campagneId", "agentId", "structureId", presence, observation, par, "utilisateurId", le, "dureeSecondes")
       VALUES (${CAMPAGNE_OUVERTE_SQL}, $1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT ("campagneId", "agentId", "structureId")
       DO UPDATE SET presence = EXCLUDED.presence, observation = EXCLUDED.observation,
                     par = EXCLUDED.par, "utilisateurId" = EXCLUDED."utilisateurId", le = EXCLUDED.le,
                     "dureeSecondes" = CASE WHEN EXCLUDED."dureeSecondes" IS NULL THEN constat_agent."dureeSecondes"
                                            ELSE coalesce(constat_agent."dureeSecondes", 0) + EXCLUDED."dureeSecondes" END`,
      [
        agentId,
        structureId,
        presence,
        observation,
        auteurDe(u),
        u.id,
        le,
        duree,
      ],
    );
  }

  /* ------------------------------ Écoles ------------------------------ */

  /** Ce que l'équipe constate sur l'école (et « terminée ») ; à vérifier par la DGRHAS si besoin. */
  async ecole(u: UtilisateurConnecte, ecoleId: number, s: SaisieConstatEcole) {
    const p = await this.rec.perimetre(u);
    const [e] = await this.ds.query<
      { id: number; departementId: number | null; type: string }[]
    >(`SELECT id, "departementId", type FROM structure WHERE id = $1`, [
      ecoleId,
    ]);
    // (toute structure se recense sur le terrain : école, inspection, service… DG, 14/12/2026)
    if (!e) throw new NotFoundException('Structure introuvable.');
    const correction = await this.lireCorrection(s.correction, ecoleId);
    if (
      !('tous' in p) &&
      ('departementId' in p
        ? p.departementId !== e.departementId
        : !p.structures.includes(ecoleId))
    ) {
      // La base la met ailleurs, mais l'équipe est devant, dans un département de sa mission
      const ici =
        u.role === 'RECENSEUR' &&
        typeof correction?.departementId === 'number' &&
        (await this.missionDe(u)).includes(correction.departementId);
      if (!ici)
        throw new ForbiddenException(
          'Cette école n’est pas dans votre mission.',
        );
    }
    const etat = s.etat ? String(s.etat) : null;
    if (etat && !(etat in ETATS_ECOLE))
      throw new BadRequestException('État de l’école inconnu.');
    const nomSurPlace = texte(s.nomSurPlace, 200);
    const responsable = texte(s.responsable, 200);
    const telephone = texte(s.telephone, 40);
    const observation = texte(s.observation, 1000);
    // Une case vidée sur le téléphone efface l'ancien texte (18/12/2026) ; une case non envoyée garde le sien
    const effaces = [
      'etat',
      'nomSurPlace',
      'responsable',
      'telephone',
      'observation',
    ].filter((k) => {
      const x: unknown = (s as Record<string, unknown>)[k];
      return x === null || (typeof x === 'string' && x.trim() === '');
    });
    // À vérifier par la DGRHAS : tout ce qui n'est pas « elle fonctionne, rien à signaler »
    const aVerifier =
      (!!etat && etat !== 'FONCTIONNE') ||
      !!nomSurPlace ||
      !!responsable ||
      !!telephone ||
      !!observation ||
      !!correction;
    const terminee =
      s.terminee === undefined ? null : s.terminee ? 'now()' : 'NULL';
    const signature = s.signature ? String(s.signature) : null;
    if (
      signature &&
      (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature) ||
        signature.length > 600_000)
    )
      throw new BadRequestException(
        'Signature illisible ou trop lourde : faites-la signer de nouveau.',
      );
    const signataire = texte(s.signataire, 200);
    await this.ds.query(
      `INSERT INTO constat_ecole ("campagneId", "structureId", etat, "nomSurPlace", responsable, telephone, observation, "termineeLe", par, "utilisateurId", le, traite, correction)
       VALUES (${CAMPAGNE_OUVERTE_SQL}, $1, $2, $3, $4, $5, $6, ${terminee ?? 'NULL'}, $7, $8, now(), $9, $10::jsonb)
       ON CONFLICT ("campagneId", "structureId") WHERE "structureId" IS NOT NULL
       DO UPDATE SET etat = CASE WHEN 'etat' = ANY($13::text[]) THEN NULL ELSE coalesce(EXCLUDED.etat, constat_ecole.etat) END,
                     "nomSurPlace" = CASE WHEN 'nomSurPlace' = ANY($13::text[]) THEN NULL ELSE coalesce(EXCLUDED."nomSurPlace", constat_ecole."nomSurPlace") END,
                     responsable = CASE WHEN 'responsable' = ANY($13::text[]) THEN NULL ELSE coalesce(EXCLUDED.responsable, constat_ecole.responsable) END,
                     telephone = CASE WHEN 'telephone' = ANY($13::text[]) THEN NULL ELSE coalesce(EXCLUDED.telephone, constat_ecole.telephone) END,
                     observation = CASE WHEN 'observation' = ANY($13::text[]) THEN NULL ELSE coalesce(EXCLUDED.observation, constat_ecole.observation) END,
                     "termineeLe" = ${terminee === null ? 'constat_ecole."termineeLe"' : terminee},
                     par = EXCLUDED.par, "utilisateurId" = EXCLUDED."utilisateurId", le = now(),
                     correction = coalesce(EXCLUDED.correction, constat_ecole.correction),
                     decision = CASE WHEN EXCLUDED.correction IS NOT NULL THEN NULL ELSE constat_ecole.decision END,
                     traite = CASE WHEN $9 THEN constat_ecole.traite ELSE false END,
                     -- (rouverte : la signature tombe ; une nouvelle remplace l'ancienne)
                     signature = CASE WHEN ${terminee === 'NULL'} THEN NULL ELSE coalesce($11, constat_ecole.signature) END,
                     signataire = CASE WHEN ${terminee === 'NULL'} THEN NULL ELSE coalesce($12, constat_ecole.signataire) END,
                     "signeeLe" = CASE WHEN ${terminee === 'NULL'} THEN NULL WHEN $11::text IS NOT NULL THEN now() ELSE constat_ecole."signeeLe" END`,
      [
        ecoleId,
        etat,
        nomSurPlace,
        responsable,
        telephone,
        observation,
        auteurDe(u),
        u.id,
        !aVerifier,
        correction ? JSON.stringify(correction) : null,
        signature,
        signataire,
        effaces,
      ],
    );
    // (première fois : l'INSERT ne connaît pas encore la signature)
    if (signature)
      await this.ds.query(
        `UPDATE constat_ecole SET signature = $2, signataire = coalesce($3, signataire), "signeeLe" = now()
          WHERE "campagneId" = ${CAMPAGNE_OUVERTE_SQL} AND "structureId" = $1 AND signature IS DISTINCT FROM $2`,
        [ecoleId, signature, signataire],
      );
    // L'équipe a corrigé ce qu'elle avait dit (« fermée », puis « elle fonctionne ») et il ne reste
    // rien à vérifier : le constat quitte la liste du contrôle (27/12/2026) ; une correction déjà
    // appliquée ou refusée par la DGRHAS n'est plus à vérifier
    if (!aVerifier)
      await this.ds.query(
        `UPDATE constat_ecole SET traite = true, "traitePar" = $2, "traiteLe" = now()
          WHERE "campagneId" = ${CAMPAGNE_OUVERTE_SQL} AND "structureId" = $1 AND NOT traite
            AND coalesce(etat, 'FONCTIONNE') = 'FONCTIONNE' AND "nomSurPlace" IS NULL AND responsable IS NULL
            AND telephone IS NULL AND observation IS NULL AND (correction IS NULL OR decision IS NOT NULL)`,
        [ecoleId, `${u.nom} (corrigé par l’équipe : rien à vérifier)`],
      );
    // Une unité (direction, service, bureau) renommée dans l'organigramme : le nouveau nom vaut tout
    // de suite, l'ancien est gardé ; le contrôle vérifie après coup (rien n'attend, 17/12/2026)
    const unite =
      s.renommer && !['ETABLISSEMENT', 'INSPECTION'].includes(e.type);
    if (unite && nomSurPlace)
      await this.ds.query(
        `UPDATE structure
            SET "anciensNoms" = CASE WHEN coalesce("anciensNoms", '[]'::jsonb) ? nom THEN "anciensNoms"
                                     ELSE coalesce("anciensNoms", '[]'::jsonb) || to_jsonb(nom) END,
                nom = $2,
                -- (sans sigle, le sigle est le nom : il suit)
                sigle = CASE WHEN sigle = nom THEN $2 ELSE sigle END
          WHERE id = $1 AND upper(trim(nom)) <> upper(trim($2))`,
        [ecoleId, nomSurPlace],
      );
    // Son sigle aussi (18/12/2026) : l'ancien reste connu pour la recherche ; vide, plus de sigle
    if (unite && s.sigleSurPlace !== undefined) {
      const sigle = texte(s.sigleSurPlace, 30);
      const [x] = await this.ds.query<{ sigle: string; nom: string }[]>(
        `SELECT sigle, nom FROM structure WHERE id = $1`,
        [ecoleId],
      );
      const avant = x.sigle && x.sigle !== x.nom ? x.sigle : null;
      if ((sigle ?? '').toUpperCase() !== (avant ?? '').toUpperCase()) {
        await this.ds.query(
          `UPDATE structure
              SET "anciensNoms" = CASE WHEN $3::text IS NULL OR coalesce("anciensNoms", '[]'::jsonb) ? $3 THEN "anciensNoms"
                                       ELSE coalesce("anciensNoms", '[]'::jsonb) || to_jsonb($3::text) END,
                  sigle = coalesce($2, nom)
            WHERE id = $1`,
          [ecoleId, sigle, avant],
        );
        await this.journal.log(
          u,
          'UNITE_SIGLE_TERRAIN',
          'structure',
          String(ecoleId),
          { avant, apres: sigle },
        );
      }
    }
    return { ok: true };
  }

  /** Les départements de la mission d'un recenseur. */
  private async missionDe(u: UtilisateurConnecte): Promise<number[]> {
    const [r] = await this.ds.query<{ departements: number[] }[]>(
      `SELECT departements FROM recenseur WHERE "utilisateurId" = $1`,
      [u.id],
    );
    return r?.departements ?? [];
  }

  /**
   * Ce que l'équipe dit de faux dans la base sur l'école, vérifié : seulement ce qui diffère de la
   * base, avec ce que disait la base (« avant »). Rien de différent : pas de correction.
   */
  private async lireCorrection(
    c: SaisieConstatEcole['correction'],
    ecoleId: number,
  ) {
    if (!c || typeof c !== 'object') return null;
    const [s] = await this.ds.query<
      {
        localite: string | null;
        departementId: number | null;
        parentId: number | null;
        cycle: string | null;
        nom: string;
        sigle: string | null;
        type: string;
      }[]
    >(
      `SELECT localite, "departementId", "parentId", cycle, nom, sigle, type FROM structure WHERE id = $1`,
      [ecoleId],
    );
    if (!s) return null;
    const out: {
      localite?: string;
      departementId?: number;
      inspectionId?: number;
      inspectionNouvelle?: string;
      cycle?: string;
      sigle?: string;
      type?: string;
      latitude?: number;
      longitude?: number;
      precision?: number;
      avant: Record<string, unknown>;
    } = {
      avant: {
        localite: s.localite,
        departementId: s.departementId,
        inspectionId: s.parentId,
        cycle: s.cycle,
        sigle: s.sigle && s.sigle !== s.nom ? s.sigle : null,
        type: s.type,
      },
    };
    const meme = (a: string | null | undefined, b: string | null | undefined) =>
      (a ?? '').trim().toUpperCase() === (b ?? '').trim().toUpperCase();
    const localite = texte(c.localite, 120);
    if (localite && !meme(localite, s.localite)) out.localite = localite;
    const dep = nombreOuNull(c.departementId);
    if (dep !== null && dep !== s.departementId) {
      const [d] = await this.ds.query<{ id: number }[]>(
        `SELECT id FROM departement WHERE id = $1`,
        [dep],
      );
      if (!d) throw new BadRequestException('Département inconnu.');
      out.departementId = dep;
    }
    const insp = nombreOuNull(c.inspectionId);
    if (insp !== null && insp !== s.parentId) {
      const [i] = await this.ds.query<{ departementId: number | null }[]>(
        `SELECT "departementId" FROM structure WHERE id = $1 AND type = 'INSPECTION'`,
        [insp],
      );
      if (!i) throw new BadRequestException('Inspection inconnue.');
      if (i.departementId !== (out.departementId ?? s.departementId))
        throw new BadRequestException(
          'Cette inspection n’est pas dans le département de l’école.',
        );
      out.inspectionId = insp;
    }
    // Une inspection qui n'est pas dans la liste (15/12/2026) : si elle existe en fait sous ce nom dans
    // le département, c'est elle ; sinon le nom part au contrôle, et le DG la crée
    const nouvelle = texte(c.inspectionNouvelle, 120);
    if (nouvelle && insp === null) {
      const dep = out.departementId ?? s.departementId;
      const memes = (
        await this.ds.query<
          { id: number; nom: string; sigle: string | null }[]
        >(
          `SELECT id, nom, sigle FROM structure WHERE type = 'INSPECTION' AND "departementId" = $1`,
          [dep],
        )
      ).filter(
        (i) =>
          cleInspection(i.nom) === cleInspection(nouvelle) ||
          cleInspection(i.sigle) === cleInspection(nouvelle),
      );
      if (memes.length) {
        if (memes[0].id !== s.parentId) out.inspectionId = memes[0].id;
      } else out.inspectionNouvelle = nouvelle;
    }
    const cycle = c.cycle ? String(c.cycle) : null;
    if (cycle && cycle !== s.cycle) {
      if (!(cycle in CYCLES_ECOLE_TERRAIN))
        throw new BadRequestException('Cycle inconnu.');
      out.cycle = cycle;
    }
    // Une structure administrative : son sigle (vide : plus de sigle) et son type (18/12/2026)
    if (s.type !== 'ETABLISSEMENT') {
      if (c.sigle !== undefined) {
        const sigle = texte(c.sigle, 30) ?? '';
        if (!meme(sigle, out.avant.sigle as string | null)) out.sigle = sigle;
      }
      const type = c.type ? String(c.type) : null;
      if (type && type !== s.type) {
        if (!TYPES_STRUCTURE[type] || type === 'ETABLISSEMENT')
          throw new BadRequestException('Type de structure inconnu.');
        out.type = type;
      }
    }
    if (
      out.localite === undefined &&
      out.departementId === undefined &&
      out.inspectionId === undefined &&
      out.inspectionNouvelle === undefined &&
      out.cycle === undefined &&
      out.sigle === undefined &&
      out.type === undefined
    )
      return null;
    const lat = nombreOuNull(c.latitude);
    const lng = nombreOuNull(c.longitude);
    if (
      lat !== null &&
      lng !== null &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      out.latitude = lat;
      out.longitude = lng;
      const pr = nombreOuNull(c.precision);
      if (pr !== null) out.precision = pr;
    }
    return out;
  }

  /**
   * L'inspection écrite par l'équipe : celle du même nom dans le département de l'école si elle
   * existe déjà (créée depuis), sinon le DG la crée sous la DDEPPSA du département.
   */
  private async inspectionDuTerrain(
    u: UtilisateurConnecte,
    ecole: Structure,
    nom: string,
  ): Promise<{ id: number }> {
    const dep = ecole.departementId;
    const existantes = await this.ds.query<
      { id: number; nom: string; sigle: string | null }[]
    >(
      `SELECT id, nom, sigle FROM structure WHERE type = 'INSPECTION' AND "departementId" = $1`,
      [dep],
    );
    const deja = existantes.find(
      (i) =>
        cleInspection(i.nom) === cleInspection(nom) ||
        cleInspection(i.sigle) === cleInspection(nom),
    );
    if (deja) return deja;
    if (u.role !== 'DG')
      throw new BadRequestException(
        `L’inspection « ${nom} » n’existe pas encore : seul le DG peut la créer en appliquant cette correction.`,
      );
    const [dd] = await this.ds.query<{ id: number }[]>(
      `SELECT id FROM structure WHERE type = 'DDEPPSA' AND "departementId" = $1 ORDER BY id LIMIT 1`,
      [dep],
    );
    if (!dd)
      throw new BadRequestException(
        'Pas de DDEPPSA pour ce département : créez d’abord l’inspection dans l’organigramme.',
      );
    const circuit = this.modules.get(CircuitService, { strict: false });
    return circuit.enregistrerStructure(u, null, {
      type: 'INSPECTION',
      nom,
      cycle: cycleInspectionDe(ecole.cycle),
      departementId: dep,
      parentId: dd.id,
    });
  }

  /** Une école que l'équipe a trouvée mais qui n'est pas dans la liste : la DGRHAS la crée. */
  async proposer(u: UtilisateurConnecte, s: SaisiePropositionEcole) {
    const nom = texte(s.nom, 200);
    if (!nom || nom.length < 3)
      throw new BadRequestException(
        s.unite
          ? 'Donnez le nom de l’unité tel qu’on le dit sur place.'
          : 'Donnez le nom de l’école tel qu’écrit sur place.',
      );
    const unite = s.unite ? await this.lireUnite(u, s.unite) : null;
    const cle = texte(s.cle, 64);
    // (renvoyée après une coupure : déjà reçue)
    if (cle) {
      const [deja] = await this.ds.query<{ id: number }[]>(
        `SELECT id FROM constat_ecole WHERE "structureId" IS NULL AND "utilisateurId" = $1 AND proposition->>'cle' = $2`,
        [u.id, cle],
      );
      if (deja) return { ok: true, id: deja.id };
    }
    const lat = nombreOuNull(s.latitude);
    const lng = nombreOuNull(s.longitude);
    const proposition = {
      cle,
      nom,
      cycle: texte(s.cycle, 20),
      localite: texte(s.localite, 200),
      departementId: nombreOuNull(s.departementId),
      latitude: lat !== null && lat >= -90 && lat <= 90 ? lat : null,
      longitude: lng !== null && lng >= -180 && lng <= 180 ? lng : null,
      precision: nombreOuNull(s.precision),
      agentsSurPlace: nombreOuNull(s.agentsSurPlace),
      nature: texte(s.nature, 80),
      ...(unite
        ? {
            unite: unite.unite,
            departementId: unite.departementId,
            sigle: texte(s.sigle, 30),
          }
        : {}),
    };
    const [r] = await this.ds.query<{ id: number }[]>(
      `INSERT INTO constat_ecole ("campagneId", "structureId", proposition, responsable, telephone, observation, par, "utilisateurId")
       VALUES (${CAMPAGNE_OUVERTE_SQL}, NULL, $1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        JSON.stringify(proposition),
        texte(s.responsable, 200),
        texte(s.telephone, 40),
        texte(s.observation, 1000),
        auteurDe(u),
        u.id,
      ],
    );
    await this.journal.log(
      u,
      'ECOLE_SIGNALEE_TERRAIN',
      'constat_ecole',
      String(r.id),
      {
        nom,
      },
    );
    return { ok: true, id: r.id };
  }

  /**
   * L'unité proposée, vérifiée : son niveau, et la structure sous laquelle elle se place (dans le
   * périmètre de l'équipe), ou l'unité proposée au-dessus d'elle dans la même visite.
   */
  private async lireUnite(
    u: UtilisateurConnecte,
    x: NonNullable<SaisiePropositionEcole['unite']>,
  ) {
    const niveau = String(x.niveau ?? '');
    if (!NIVEAUX_UNITE[niveau])
      throw new BadRequestException(
        'Choisissez ce qu’est l’unité : direction, service, bureau ou secrétariat.',
      );
    const parentCle = texte(x.parentCle, 64);
    if (parentCle) {
      const [pp] = await this.ds.query<
        { departementId: number | null; nom: string; type: string | null }[]
      >(
        `SELECT (proposition->>'departementId')::int AS "departementId", proposition->>'nom' AS nom,
                proposition->'unite'->>'typeParent' AS type
           FROM constat_ecole WHERE "structureId" IS NULL AND "utilisateurId" = $1 AND proposition->>'cle' = $2`,
        [u.id, parentCle],
      );
      if (!pp)
        throw new BadRequestException(
          'L’unité au-dessus n’est pas encore arrivée : renvoyez.',
        );
      return {
        departementId: pp.departementId,
        unite: {
          niveau,
          parentId: null,
          parentCle,
          parentNom: pp.nom,
          typeParent: pp.type,
        },
      };
    }
    const parentId = nombreOuNull(x.parentId);
    const [p] = parentId
      ? await this.ds.query<
          {
            id: number;
            type: string;
            nom: string;
            sigle: string | null;
            departementId: number | null;
          }[]
        >(
          `SELECT id, type, nom, sigle, "departementId" FROM structure WHERE id = $1 AND actif`,
          [parentId],
        )
      : [];
    if (!p)
      throw new BadRequestException(
        parentId
          ? // (retirée par la DGRHAS pendant que l'appareil était sans réseau)
            'L’unité au-dessus a été retirée de l’organigramme : ajoutez-la sous une autre.'
          : 'Choisissez sous quelle structure se trouve l’unité.',
      );
    const per = await this.rec.perimetre(u);
    if (
      !('tous' in per) &&
      ('departementId' in per
        ? per.departementId !== p.departementId
        : !per.structures.includes(p.id))
    )
      throw new ForbiddenException(
        'Cette structure n’est pas dans votre mission.',
      );
    if (!typeUnite(p.type, niveau))
      throw new BadRequestException(
        `Une ${NIVEAUX_UNITE[niveau].toLowerCase()} ne se place pas sous ${p.sigle || p.nom}.`,
      );
    return {
      departementId: p.departementId,
      unite: {
        niveau,
        parentId: p.id,
        parentCle: null,
        parentNom:
          p.sigle && p.sigle !== p.nom ? `${p.sigle} — ${p.nom}` : p.nom,
        typeParent: p.type,
      },
    };
  }

  /**
   * Créer l'unité proposée par une équipe (la DGRHAS l'applique) : sous sa structure, ou sous
   * l'unité proposée au-dessus d'elle, qui doit être créée d'abord.
   */
  private async creerUnite(
    u: UtilisateurConnecte,
    c: {
      proposition: Record<string, unknown> | null;
      utilisateurId: number | null;
    },
  ) {
    const prop = c.proposition ?? {};
    const un = (prop.unite ?? {}) as {
      niveau?: string;
      parentId?: number | null;
      parentCle?: string | null;
      parentNom?: string;
    };
    let parentId = un.parentId ?? null;
    if (!parentId && un.parentCle) {
      const [pp] = await this.ds.query<{ creee: number | null }[]>(
        `SELECT (proposition->>'creee')::int AS creee FROM constat_ecole
          WHERE "structureId" IS NULL AND "utilisateurId" = $1 AND proposition->>'cle' = $2`,
        [c.utilisateurId, un.parentCle],
      );
      if (!pp?.creee)
        throw new BadRequestException(
          `Créez d’abord l’unité au-dessus : « ${un.parentNom ?? '?'} ».`,
        );
      parentId = pp.creee;
    }
    const [p] = await this.ds.query<{ type: string }[]>(
      `SELECT type FROM structure WHERE id = $1`,
      [parentId],
    );
    const type = p ? typeUnite(p.type, String(un.niveau)) : null;
    if (!type)
      throw new BadRequestException(
        'Cette unité ne peut pas se placer là : créez-la dans l’organigramme, puis marquez « Vu ».',
      );
    const circuit = this.modules.get(CircuitService, { strict: false });
    const creee = (await circuit.enregistrerStructure(u, null, {
      type,
      nom: String(prop.nom),
      sigle: typeof prop.sigle === 'string' ? prop.sigle : null,
      parentId,
    })) as { id: number };
    // (les unités d'à côté ont un rang : la nouvelle vient en dernier, pas en premier)
    await this.ds.query(
      `UPDATE structure SET ordre = sub.m + 1
         FROM (SELECT max(ordre) AS m FROM structure WHERE "parentId" = $2 AND id <> $1) sub
        WHERE id = $1 AND sub.m > 0`,
      [creee.id, parentId],
    );
    return creee.id;
  }

  /**
   * L'ordre des unités sous une structure, tel qu'on le voit sur place (« Monter / Descendre »,
   * 18/12/2026) : vaut tout de suite, comme dans Administration › Organigramme.
   */
  async ordonnerUnites(u: UtilisateurConnecte, parentId: number, ids: unknown) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 300)
      throw new BadRequestException('Donnez les unités dans leur ordre.');
    const [p] = await this.ds.query<
      { id: number; departementId: number | null }[]
    >(`SELECT id, "departementId" FROM structure WHERE id = $1 AND actif`, [
      parentId,
    ]);
    if (!p) throw new NotFoundException('Structure introuvable.');
    const per = await this.rec.perimetre(u);
    if (
      !('tous' in per) &&
      ('departementId' in per
        ? per.departementId !== p.departementId
        : !per.structures.includes(p.id))
    )
      throw new ForbiddenException(
        'Cette structure n’est pas dans votre mission.',
      );
    const freres = await this.ds.query<
      { id: number; ordre: number; type: string; sigle: string; nom: string }[]
    >(
      `SELECT id, ordre, type, sigle, nom FROM structure
        WHERE "parentId" = $1 AND actif AND type <> 'ETABLISSEMENT'`,
      [parentId],
    );
    freres.sort(parPreseance);
    // Une unité retirée ou déplacée entre-temps par la DGRHAS est laissée de côté : l'ordre que
    // l'équipe a donné aux autres est gardé (18/12/2026, l'appareil envoie quand il a du réseau)
    const voulus = ids
      .map(Number)
      .filter((x) => freres.some((f) => f.id === x));
    if (!voulus.length)
      throw new BadRequestException(
        'Ces unités ne sont plus sous cette structure : téléchargez-la de nouveau.',
      );
    // Les unités nommées d'abord, dans l'ordre donné ; les autres gardent leur rang après elles
    const suite = [
      ...voulus.map((x) => freres.find((f) => f.id === x)!),
      ...freres.filter((f) => !voulus.includes(f.id)),
    ];
    for (const [k, x] of suite.entries())
      if (x.ordre !== k + 1)
        await this.ds.query(`UPDATE structure SET ordre = $2 WHERE id = $1`, [
          x.id,
          k + 1,
        ]);
    await this.journal.log(
      u,
      'UNITES_ORDONNEES_TERRAIN',
      'structure',
      String(parentId),
      { ordre: suite.map((x) => x.id) },
    );
    return { ok: true };
  }

  /** La signature du chef de la structure (image), dans le périmètre de celui qui la regarde. */
  async signature(u: UtilisateurConnecte, id: number) {
    const [c] = await this.ds.query<
      {
        structureId: number | null;
        departementId: number | null;
        signature: string | null;
        signataire: string | null;
        signeeLe: string | null;
      }[]
    >(
      `SELECT c."structureId", s."departementId", c.signature, c.signataire, c."signeeLe"
         FROM constat_ecole c LEFT JOIN structure s ON s.id = c."structureId" WHERE c.id = $1`,
      [id],
    );
    if (!c?.signature) throw new NotFoundException('Pas de signature.');
    const p = await this.rec.perimetre(u);
    if (
      !('tous' in p) &&
      ('departementId' in p
        ? c.departementId !== p.departementId
        : c.structureId === null || !p.structures.includes(c.structureId))
    )
      throw new ForbiddenException(
        'Cette structure n’est pas dans votre périmètre.',
      );
    return {
      signature: c.signature,
      signataire: c.signataire,
      signeeLe: c.signeeLe,
    };
  }

  /** Les constats sur les écoles à vérifier (et les écoles signalées absentes de la liste). */
  async liste(u: UtilisateurConnecte, traites = false, campagneId?: number) {
    const p = await this.rec.perimetre(u);
    const lignes = await this.ds.query<
      {
        id: number;
        structureId: number | null;
        ecole: string | null;
        departementId: number | null;
        etat: string | null;
        nomSurPlace: string | null;
        responsable: string | null;
        telephone: string | null;
        observation: string | null;
        proposition: Record<string, unknown> | null;
        termineeLe: string | null;
        par: string | null;
        le: string;
        campagne: string | null;
        correction: Record<string, unknown> | null;
        decision: string | null;
        motif: string | null;
        ecoleLat: number | null;
        ecoleLng: number | null;
        typeEcole: string | null;
        signataire: string | null;
        signeeLe: string | null;
        signee: boolean;
        dejaId: number | null;
      }[]
    >(
      `SELECT c.id, c."structureId",
              -- L'école signalée absente est déjà dans l'organigramme (créée depuis) : pas deux fois
              CASE WHEN c."structureId" IS NULL AND c.proposition->>'unite' IS NULL THEN
                (SELECT min(sd.id) FROM structure sd WHERE sd.actif AND upper(trim(sd.nom)) = upper(trim(c.proposition->>'nom'))
                    AND sd."departementId" IS NOT DISTINCT FROM (c.proposition->>'departementId')::int) END AS "dejaId",
              s.nom AS ecole, s.type AS "typeEcole", c.signataire, c."signeeLe", c.signature IS NOT NULL AS signee,
              coalesce(s."departementId", (c.proposition->>'departementId')::int) AS "departementId",
              c.etat, c."nomSurPlace", c.responsable, c.telephone, c.observation, c.proposition,
              c."termineeLe", c.par, c.le, k.nom AS campagne, c.correction, c.decision, c.motif,
              s.latitude AS "ecoleLat", s.longitude AS "ecoleLng"
         FROM constat_ecole c
         LEFT JOIN structure s ON s.id = c."structureId"
         LEFT JOIN campagne_recensement k ON k.id = c."campagneId"
        WHERE c.traite = $1
          AND ($2::int IS NULL OR c."campagneId" = $2)
          AND ($3::int IS NULL OR coalesce(s."departementId", (c.proposition->>'departementId')::int) = $3 OR (c.correction->>'departementId')::int = $3)
          AND ($4::int[] IS NULL OR c."structureId" = ANY($4))
        ORDER BY c.le DESC LIMIT 500`,
      [
        traites,
        campagneId ?? null,
        'departementId' in p ? p.departementId : null,
        'structures' in p ? p.structures : null,
      ],
    );
    // Les noms lisibles (départements, inspections) de ce que disent la base et l'équipe
    const deps = new Map(
      (
        await this.ds.query<{ id: number; nom: string }[]>(
          `SELECT id, nom FROM departement`,
        )
      ).map((d) => [d.id, d.nom]),
    );
    const idsInsp = [
      ...new Set(
        lignes.flatMap((l) => [
          Number(l.correction?.inspectionId),
          Number(
            (l.correction?.avant as Record<string, unknown> | undefined)
              ?.inspectionId,
          ),
        ]),
      ),
    ].filter((x) => Number.isInteger(x) && x > 0);
    const insps = new Map(
      (idsInsp.length
        ? await this.ds.query<{ id: number; nom: string }[]>(
            `SELECT id, nom FROM structure WHERE id = ANY($1)`,
            [idsInsp],
          )
        : []
      ).map((x) => [x.id, x.nom]),
    );
    const distanceKm = (a: number, b: number, c: number, d: number) => {
      const r = (x: number) => (x * Math.PI) / 180;
      const h =
        Math.sin(r(c - a) / 2) ** 2 +
        Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
      return 6371 * 2 * Math.asin(Math.sqrt(h));
    };
    const lisible = (k: string, v: unknown): string => {
      if (k === 'sigle' && (v === null || v === '')) return 'pas de sigle';
      if (v === null || v === undefined || v === '') return '';
      const t =
        typeof v === 'string' || typeof v === 'number'
          ? String(v)
          : JSON.stringify(v);
      if (k === 'departementId') return deps.get(Number(v)) ?? `n° ${t}`;
      if (k === 'inspectionId') return insps.get(Number(v)) ?? `n° ${t}`;
      if (k === 'inspectionNouvelle')
        return `${t} (pas dans la liste : à créer)`;
      if (k === 'cycle') return CYCLES_ECOLE_TERRAIN[t] ?? t;
      if (k === 'type') return TYPES_STRUCTURE[t]?.libelle ?? t;
      return t;
    };
    const LIBELLES: Record<string, string> = {
      localite: 'Localité',
      departementId: 'Département',
      inspectionId: 'Inspection',
      inspectionNouvelle: 'Inspection',
      cycle: 'Cycle',
      sigle: 'Sigle',
      type: 'Type',
    };
    return lignes.map(({ correction, ecoleLat, ecoleLng, typeEcole, ...l }) => {
      const etats =
        (typeEcole ?? 'ETABLISSEMENT') === 'ETABLISSEMENT'
          ? ETATS_ECOLE
          : ETATS_STRUCTURE;
      const avant = (correction?.avant ?? {}) as Record<string, unknown>;
      const lat = Number(correction?.latitude);
      const lng = Number(correction?.longitude);
      return {
        ...l,
        departement: deps.get(l.departementId ?? -1) ?? null,
        etatLibelle: l.etat ? (etats[l.etat] ?? l.etat) : null,
        // Ce que l'équipe propose de corriger : rubrique, base, vu sur place
        corrections: correction
          ? Object.keys(LIBELLES)
              .filter((k) => correction[k] !== undefined)
              .map((k) => {
                // Une inspection à créer : « avant », c'est l'inspection de la base
                const ka = k === 'inspectionNouvelle' ? 'inspectionId' : k;
                return {
                  code: k,
                  libelle: LIBELLES[k],
                  avant: lisible(ka, avant[ka]),
                  apres: lisible(k, correction[k]),
                };
              })
          : [],
        // Où était l'équipe : à combien de l'école (position connue dans la base)
        distanceKm:
          correction &&
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          ecoleLat !== null &&
          ecoleLng !== null
            ? Math.round(distanceKm(lat, lng, ecoleLat, ecoleLng) * 10) / 10
            : null,
        positionEquipe:
          correction && Number.isFinite(lat) && Number.isFinite(lng)
            ? { latitude: lat, longitude: lng }
            : null,
      };
    });
  }

  /**
   * Décision du contrôle sur ce qu'une équipe a dit d'une école :
   * - APPLIQUER : la correction (localité, département, inspection, cycle) et le nom vu sur place
   *   passent dans l'organigramme ; les fiches rattachées à l'école suivent ;
   * - REFUSER : rien ne change, le motif est gardé (l'équipe le lit) ;
   * - VU : rien à changer (école qui fonctionne, responsable noté…).
   */
  async decider(
    u: UtilisateurConnecte,
    id: number,
    decision: string,
    motif?: string,
  ) {
    if (!['APPLIQUER', 'REFUSER', 'VU'].includes(decision))
      throw new BadRequestException(
        'Décision attendue : appliquer, refuser ou vu.',
      );
    const [c] = await this.ds.query<
      {
        id: number;
        structureId: number | null;
        correction: Record<string, unknown> | null;
        nomSurPlace: string | null;
        etat: string | null;
        proposition: Record<string, unknown> | null;
        utilisateurId: number | null;
      }[]
    >(
      `SELECT id, "structureId", correction, "nomSurPlace", etat, proposition, "utilisateurId" FROM constat_ecole WHERE id = $1 AND NOT traite`,
      [id],
    );
    if (!c) throw new NotFoundException('Constat introuvable ou déjà traité.');
    const m = texte(motif, 500);
    if (decision === 'REFUSER' && !m)
      throw new BadRequestException(
        'Dites pourquoi vous refusez : l’équipe le lira.',
      );
    let fiches = 0;
    // Une unité manquante de l'organigramme : créée à sa place (17/12/2026)
    if (decision === 'APPLIQUER' && !c.structureId && c.proposition?.unite) {
      const creee = await this.creerUnite(u, c);
      await this.ds.query(
        `UPDATE constat_ecole SET proposition = proposition || jsonb_build_object('creee', $2::int) WHERE id = $1`,
        [id, creee],
      );
      await this.journal.log(
        u,
        'UNITE_CREEE_RECENSEMENT',
        'structure',
        String(creee),
        { constat: id },
      );
    }
    // Une unité qui n'existe pas sur place : retirée de l'organigramme (désactivée, rien n'est effacé),
    // seulement si personne n'y est plus rattaché
    else if (
      decision === 'APPLIQUER' &&
      c.structureId &&
      c.etat === 'NEXISTE_PAS' &&
      !c.correction &&
      !c.nomSurPlace
    ) {
      const [n] = await this.ds.query<{ agents: number; unites: number }[]>(
        `SELECT (SELECT count(*)::int FROM agent_recense WHERE "structureId" = $1 AND retrait IS NULL) AS agents,
                (SELECT count(*)::int FROM structure WHERE "parentId" = $1 AND actif) AS unites`,
        [c.structureId],
      );
      if (n.agents || n.unites)
        throw new BadRequestException(
          `${n.agents ? `${n.agents} agent(s)` : ''}${n.agents && n.unites ? ' et ' : ''}${n.unites ? `${n.unites} unité(s)` : ''} y sont encore rattachés : déplacez-les d’abord, ou marquez « Vu ».`,
        );
      await this.ds.query(`UPDATE structure SET actif = false WHERE id = $1`, [
        c.structureId,
      ]);
      await this.journal.log(
        u,
        'UNITE_RETIREE_RECENSEMENT',
        'structure',
        String(c.structureId),
        { constat: id },
      );
    } else if (decision === 'APPLIQUER') {
      if (!c.structureId)
        throw new BadRequestException(
          'Une école absente de la liste se crée dans Structures › Écoles ; marquez ensuite « Vu ».',
        );
      const k = c.correction ?? {};
      const repo = this.ds.getRepository(Structure);
      const s = await repo.findOne({ where: { id: c.structureId } });
      if (!s) throw new NotFoundException('École introuvable.');
      const changes: string[] = [];
      if (typeof k.localite === 'string') {
        s.localite = k.localite;
        changes.push('localité');
      }
      if (typeof k.departementId === 'number') {
        s.departementId = k.departementId;
        changes.push('département');
      }
      if (typeof k.inspectionId === 'number') {
        s.parentId = k.inspectionId;
        changes.push('inspection');
      }
      if (typeof k.cycle === 'string') {
        s.cycle = k.cycle;
        changes.push('cycle');
      }
      // Une structure administrative : son sigle (l'ancien reste connu pour la recherche) et son type
      if (typeof k.sigle === 'string') {
        const avant = s.sigle && s.sigle !== s.nom ? s.sigle : null;
        if (avant)
          s.anciensNoms = [...new Set([...(s.anciensNoms ?? []), avant])];
        s.sigle = k.sigle || s.nom;
        changes.push('sigle');
      }
      if (typeof k.type === 'string' && TYPES_STRUCTURE[k.type]) {
        s.type = k.type;
        changes.push('type');
      }
      // Inspection absente de la liste : le DG la crée (sous la DDEPPSA du département, préfixe de
      // son cycle), puis l'école y est rattachée (15/12/2026)
      if (typeof k.inspectionNouvelle === 'string') {
        s.parentId = (
          await this.inspectionDuTerrain(u, s, k.inspectionNouvelle)
        ).id;
        changes.push('inspection');
      }
      if (
        c.nomSurPlace &&
        c.nomSurPlace.trim().toUpperCase() !== s.nom.trim().toUpperCase()
      ) {
        s.anciensNoms = [...new Set([...(s.anciensNoms ?? []), s.nom])];
        // (sans sigle, le sigle est le nom : il suit)
        if (s.sigle === s.nom) s.sigle = c.nomSurPlace.trim();
        s.nom = c.nomSurPlace.trim();
        changes.push('nom');
      }
      if (!changes.length)
        throw new BadRequestException(
          'Rien à appliquer sur cette structure : marquez-la « Vu ».',
        );
      // (enregistrée normalement : le nom reprend le préfixe de son cycle, EP, CEG…)
      await repo.save(s);
      fiches = await this.rec.realignerSurEcole(c.structureId, u.nom);
      await this.journal.log(
        u,
        'ECOLE_CORRIGEE_RECENSEMENT',
        'structure',
        String(c.structureId),
        {
          constat: id,
          changes,
          fiches,
        },
      );
    }
    await this.ds.query(
      `UPDATE constat_ecole SET traite = true, "traitePar" = $2, "traiteLe" = now(), decision = $3, motif = $4 WHERE id = $1`,
      [
        id,
        u.nom,
        decision === 'APPLIQUER'
          ? 'APPLIQUEE'
          : decision === 'REFUSER'
            ? 'REFUSEE'
            : 'VUE',
        decision === 'REFUSER' ? m : null,
      ],
    );
    if (decision !== 'APPLIQUER')
      await this.journal.log(
        u,
        'CONSTAT_ECOLE_TRAITE',
        'constat_ecole',
        String(id),
        { decision },
      );
    return { ok: true, fiches };
  }

  async traiter(u: UtilisateurConnecte, id: number) {
    const r = await this.ds.query<unknown[]>(
      `UPDATE constat_ecole SET traite = true, "traitePar" = $2, "traiteLe" = now() WHERE id = $1 AND NOT traite RETURNING id`,
      [id, u.nom],
    );
    if (!(Array.isArray(r[0]) ? r[0] : r).length)
      throw new NotFoundException('Constat introuvable ou déjà traité.');
    await this.journal.log(
      u,
      'CONSTAT_ECOLE_TRAITE',
      'constat_ecole',
      String(id),
    );
    return { ok: true };
  }

  /* ------------------------------ Bilan du recensement ------------------------------ */

  /**
   * Le bilan d'un recensement, département par département : écoles (visitées, terminées, fermées
   * ou introuvables), agents de la base (vus, et comment), agents ajoutés, et ceux qu'aucune équipe
   * n'a vus. Les agents comptés : ceux rattachés à une école en service.
   * Avec un département (compte DDEPPSA, audit du 03/12/2026) : seulement sa ligne, et le total
   * est celui de ce département.
   */
  async bilan(campagneId: number, departementId?: number) {
    const [c] = await this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, nom FROM campagne_recensement WHERE id = $1`,
      [campagneId],
    );
    if (!c) throw new NotFoundException('Recensement introuvable.');
    const agents = await this.ds.query<
      {
        departementId: number;
        agents: number;
        vus: number;
        presents: number;
        absents: number;
        partis: number;
        inconnus: number;
        decedes: number;
        doublons: number;
        aussi: number;
      }[]
    >(
      `WITH base AS (
         SELECT a.id, coalesce(s."departementId", 0) AS "departementId" FROM agent_recense a JOIN structure s ON s.id = a."structureId"
          WHERE s.actif AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE' AND a.retrait IS NULL
       ), dernier AS (
         SELECT DISTINCT ON ("agentId") "agentId", presence FROM constat_agent
          WHERE "campagneId" = $1 ORDER BY "agentId", (presence = 'PRESENT') DESC, le DESC
       )
       SELECT b."departementId", count(*)::int AS agents, count(d."agentId")::int AS vus,
              count(*) FILTER (WHERE d.presence = 'PRESENT')::int AS presents,
              count(*) FILTER (WHERE d.presence = 'ABSENT')::int AS absents,
              count(*) FILTER (WHERE d.presence = 'PARTI')::int AS partis,
              count(*) FILTER (WHERE d.presence = 'INCONNU')::int AS inconnus,
              count(*) FILTER (WHERE d.presence = 'DECEDE')::int AS decedes,
              count(*) FILTER (WHERE d.presence = 'DOUBLON')::int AS doublons,
              count(*) FILTER (WHERE d.presence = 'AUSSI_ICI')::int AS aussi
         FROM base b LEFT JOIN dernier d ON d."agentId" = b.id
        GROUP BY b."departementId"`,
      [campagneId],
    );
    const ecoles = await this.ds.query<
      {
        departementId: number;
        ecoles: number;
        visitees: number;
        terminees: number;
        fermees: number;
      }[]
    >(
      `SELECT coalesce(s."departementId", 0) AS "departementId", count(*)::int AS ecoles,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM constat_agent k WHERE k."structureId" = s.id AND k."campagneId" = $1)
                                  OR EXISTS (SELECT 1 FROM constat_ecole e WHERE e."structureId" = s.id AND e."campagneId" = $1))::int AS visitees,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM constat_ecole e WHERE e."structureId" = s.id AND e."campagneId" = $1 AND e."termineeLe" IS NOT NULL))::int AS terminees,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM constat_ecole e WHERE e."structureId" = s.id AND e."campagneId" = $1 AND e.etat IN ('FERMEE', 'INTROUVABLE')))::int AS fermees
         FROM structure s
        WHERE s.actif
        GROUP BY 1`,
      [campagneId],
    );
    const nouveaux = await this.ds.query<
      { departementId: number; n: number }[]
    >(
      `SELECT coalesce("departementId", 0) AS "departementId", count(*)::int AS n FROM agent_recense
        WHERE "campagneRecensementId" = $1 AND coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE' AND retrait IS NULL
        GROUP BY 1`,
      [campagneId],
    );
    const signalees = await this.ds.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM constat_ecole WHERE "campagneId" = $1 AND "structureId" IS NULL AND proposition->'unite' IS NULL
          ${departementId !== undefined ? `AND proposition->>'departementId' = $2::text` : ''}`,
      departementId !== undefined ? [campagneId, departementId] : [campagneId],
    );
    // Le temps passé par agent (mesuré par les tablettes), par département
    const temps = await this.ds.query<
      { departementId: number; mesures: number; secondes: number }[]
    >(
      `SELECT coalesce(s."departementId", 0) AS "departementId", count(*)::int AS mesures, sum(k."dureeSecondes")::int AS secondes
         FROM constat_agent k JOIN structure s ON s.id = k."structureId"
        WHERE k."campagneId" = $1 AND k."dureeSecondes" > 0
        GROUP BY 1`,
      [campagneId],
    );
    const parT = new Map(temps.map((x) => [x.departementId, x]));
    const deps = await this.ds.query<
      { id: number; nom: string; ordre: number }[]
    >(
      `SELECT id, nom, ordre FROM departement UNION ALL SELECT 0, 'Administration centrale', -1 ORDER BY ordre, nom`,
    );
    const parA = new Map(agents.map((x) => [x.departementId, x]));
    const parE = new Map(ecoles.map((x) => [x.departementId, x]));
    const parN = new Map(nouveaux.map((x) => [x.departementId, x.n]));
    const vide = {
      agents: 0,
      vus: 0,
      presents: 0,
      absents: 0,
      partis: 0,
      inconnus: 0,
      decedes: 0,
      doublons: 0,
      aussi: 0,
    };
    const lignes = deps
      .map((d) => {
        const a = parA.get(d.id) ?? { ...vide, departementId: d.id };
        const e = parE.get(d.id) ?? {
          ecoles: 0,
          visitees: 0,
          terminees: 0,
          fermees: 0,
        };
        return {
          departementId: d.id,
          departement: d.nom,
          ecoles: e.ecoles,
          visitees: e.visitees,
          terminees: e.terminees,
          fermees: e.fermees,
          agents: a.agents,
          vus: a.vus,
          presents: a.presents,
          absents: a.absents,
          partis: a.partis,
          inconnus: a.inconnus,
          decedes: a.decedes,
          doublons: a.doublons,
          aussi: a.aussi,
          nonVus: a.agents - a.vus,
          nouveaux: parN.get(d.id) ?? 0,
          // (secondes ; les agents dont la tablette a mesuré le temps)
          tempsMesures: parT.get(d.id)?.mesures ?? 0,
          tempsTotal: parT.get(d.id)?.secondes ?? 0,
        };
      })
      .filter(
        (l) =>
          (l.ecoles || l.agents || l.nouveaux) &&
          (departementId === undefined || l.departementId === departementId),
      );
    const somme = (k: keyof (typeof lignes)[number]) =>
      lignes.reduce((n, l) => n + (typeof l[k] === 'number' ? l[k] : 0), 0);
    return {
      campagne: c,
      lignes,
      total: {
        ecoles: somme('ecoles'),
        visitees: somme('visitees'),
        terminees: somme('terminees'),
        fermees: somme('fermees'),
        agents: somme('agents'),
        vus: somme('vus'),
        presents: somme('presents'),
        absents: somme('absents'),
        partis: somme('partis'),
        inconnus: somme('inconnus'),
        decedes: somme('decedes'),
        doublons: somme('doublons'),
        aussi: somme('aussi'),
        nonVus: somme('nonVus'),
        nouveaux: somme('nouveaux'),
        tempsMesures: somme('tempsMesures'),
        tempsTotal: somme('tempsTotal'),
        ecolesSignalees: signalees[0]?.n ?? 0,
      },
    };
  }

  /**
   * L'Excel du bilan : la synthèse par département, les agents qu'aucune équipe n'a vus (à
   * vérifier), et tous les constats (absent et pourquoi, parti, décédé…, avec la distance du recenseur à l’école : un constat fait loin est à vérifier).
   */
  async bilanExcel(campagneId: number, departementId?: number) {
    const b = await this.bilan(campagneId, departementId);
    const filtreDep =
      departementId !== undefined
        ? 'AND coalesce(s."departementId", 0) = $2'
        : '';
    const params: unknown[] =
      departementId !== undefined ? [campagneId, departementId] : [campagneId];
    const nonVus = await this.ds.query<
      {
        departement: string;
        inspection: string | null;
        ecole: string;
        numeroFiche: string | null;
        nomComplet: string;
        statut: string;
        matricule: string | null;
      }[]
    >(
      `SELECT coalesce(d.nom, 'Administration centrale') AS departement, i.nom AS inspection, s.nom AS ecole, a."numeroFiche", a."nomComplet", a.statut, a.matricule
         FROM agent_recense a
         JOIN structure s ON s.id = a."structureId"
         LEFT JOIN structure i ON i.id = s."parentId"
         LEFT JOIN departement d ON d.id = s."departementId"
        WHERE s.actif AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE' AND a.retrait IS NULL ${filtreDep}
          AND NOT EXISTS (SELECT 1 FROM constat_agent k WHERE k."agentId" = a.id AND k."campagneId" = $1)
        ORDER BY d.ordre NULLS FIRST, s.nom, a."nomComplet"`,
      params,
    );
    const constats = await this.ds.query<
      {
        departement: string;
        ecole: string;
        nomComplet: string;
        numeroFiche: string | null;
        matricule: string | null;
        presence: string;
        observation: string | null;
        par: string | null;
        le: Date;
        distance: number | null;
      }[]
    >(
      `SELECT coalesce(d.nom, 'Administration centrale') AS departement, s.nom AS ecole, a."nomComplet", a."numeroFiche", a.matricule,
              k.presence, k.observation, k.par, k.le,
              CASE WHEN s.latitude IS NOT NULL AND p.latitude IS NOT NULL THEN round((6371 * 2 * asin(sqrt(
                power(sin(radians(p.latitude - s.latitude) / 2), 2) +
                cos(radians(s.latitude)) * cos(radians(p.latitude)) * power(sin(radians(p.longitude - s.longitude) / 2), 2))))::numeric, 1)::float END AS distance
         FROM constat_agent k
         JOIN agent_recense a ON a.id = k."agentId"
         JOIN structure s ON s.id = k."structureId"
         LEFT JOIN departement d ON d.id = s."departementId"
         LEFT JOIN LATERAL (
           SELECT x.latitude, x.longitude FROM position_recenseur x
            WHERE x."utilisateurId" = k."utilisateurId" AND x.etat = 'OK'
              AND x.le BETWEEN k.le - interval '45 minutes' AND k.le + interval '15 minutes'
            ORDER BY abs(extract(epoch FROM x.le - k.le)) LIMIT 1
         ) p ON true
        WHERE k."campagneId" = $1 ${filtreDep}
        ORDER BY d.ordre NULLS FIRST, s.nom, a."nomComplet"`,
      params,
    );
    const wb = new ExcelJS.Workbook();
    const feuille = (
      nom: string,
      colonnes: { titre: string; cle: string; largeur: number }[],
      lignes: Record<string, unknown>[],
    ) => {
      // (jamais de volets figés dans un Excel exporté)
      const f = wb.addWorksheet(nom);
      f.columns = colonnes.map((c) => ({
        header: c.titre,
        key: c.cle,
        width: c.largeur,
      }));
      f.getRow(1).font = { bold: true };
      f.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE9F7EF' },
      };
      for (const l of lignes) f.addRow(l);
      f.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: colonnes.length },
      };
    };
    const lignesBilan =
      departementId !== undefined
        ? b.lignes.filter((l) => l.departementId === departementId)
        : [...b.lignes, { departement: 'TOTAL', ...b.total }];
    feuille(
      'Synthèse',
      [
        { titre: 'Département', cle: 'departement', largeur: 22 },
        {
          titre: 'Structures (écoles et services)',
          cle: 'ecoles',
          largeur: 12,
        },
        { titre: 'Visitées', cle: 'visitees', largeur: 9 },
        { titre: 'Terminées', cle: 'terminees', largeur: 10 },
        { titre: 'Fermées ou introuvables', cle: 'fermees', largeur: 12 },
        { titre: 'Agents de la base', cle: 'agents', largeur: 11 },
        { titre: 'Vus', cle: 'vus', largeur: 8 },
        { titre: 'Présents', cle: 'presents', largeur: 9 },
        { titre: 'Absents ce jour', cle: 'absents', largeur: 9 },
        { titre: 'Partis', cle: 'partis', largeur: 8 },
        { titre: 'Inconnus ici', cle: 'inconnus', largeur: 9 },
        { titre: 'Décédés', cle: 'decedes', largeur: 9 },
        { titre: 'Doublons', cle: 'doublons', largeur: 9 },
        { titre: 'Non vus', cle: 'nonVus', largeur: 9 },
        { titre: 'Agents ajoutés', cle: 'nouveaux', largeur: 9 },
        {
          titre: 'Temps moyen par agent (min)',
          cle: 'tempsMoyen',
          largeur: 12,
        },
      ],
      lignesBilan.map((l) => ({
        ...l,
        tempsMoyen: minutesParAgent(l.tempsTotal, l.tempsMesures),
      })),
    );
    feuille(
      'Non vus',
      [
        { titre: 'Département', cle: 'departement', largeur: 18 },
        { titre: 'Rattachée à', cle: 'inspection', largeur: 24 },
        { titre: 'Structure', cle: 'ecole', largeur: 32 },
        { titre: 'N° fiche', cle: 'numeroFiche', largeur: 12 },
        { titre: 'Noms et prénoms', cle: 'nomComplet', largeur: 34 },
        { titre: 'Statut', cle: 'statut', largeur: 16 },
        { titre: 'Matricule', cle: 'matricule', largeur: 14 },
      ],
      nonVus.map((x) => ({
        ...x,
        statut: this.rec.config.statut(x.statut)?.libelle ?? x.statut,
      })),
    );
    feuille(
      'Constats',
      [
        { titre: 'Département', cle: 'departement', largeur: 18 },
        { titre: 'Structure', cle: 'ecole', largeur: 32 },
        { titre: 'N° fiche', cle: 'numeroFiche', largeur: 12 },
        { titre: 'Noms et prénoms', cle: 'nomComplet', largeur: 34 },
        { titre: 'Matricule', cle: 'matricule', largeur: 14 },
        { titre: 'Constat', cle: 'presence', largeur: 22 },
        { titre: 'Précision', cle: 'observation', largeur: 30 },
        { titre: 'Par', cle: 'par', largeur: 30 },
        { titre: 'Le', cle: 'le', largeur: 12 },
        {
          titre: 'Recenseur à (km) de la structure',
          cle: 'distance',
          largeur: 14,
        },
        { titre: 'À vérifier', cle: 'loin', largeur: 26 },
      ],
      constats.map((x) => ({
        ...x,
        // Constat fait à plus de 3 km de l'école (position du recenseur à ce moment) : à vérifier
        loin:
          x.distance !== null && x.distance > 3
            ? 'Constat fait loin de la structure'
            : '',
        presence: LIBELLES_PRESENCE[x.presence] ?? x.presence,
        le: new Date(x.le).toLocaleDateString('fr-FR', {
          timeZone: 'Africa/Brazzaville',
        }),
      })),
    );
    // Le temps passé (DG, 14/12/2026) : par recenseur, puis par structure
    const tempsPar = await this.ds.query<
      {
        par: string | null;
        structures: number;
        agents: number;
        secondes: number;
      }[]
    >(
      `SELECT k.par, count(DISTINCT k."structureId")::int AS structures, count(*)::int AS agents, sum(k."dureeSecondes")::int AS secondes
         FROM constat_agent k JOIN structure s ON s.id = k."structureId"
        WHERE k."campagneId" = $1 AND k."dureeSecondes" > 0 ${filtreDep}
        GROUP BY k.par ORDER BY k.par`,
      params,
    );
    const tempsStructures = await this.ds.query<
      { departement: string; ecole: string; agents: number; secondes: number }[]
    >(
      `SELECT coalesce(d.nom, 'Administration centrale') AS departement, s.nom AS ecole, count(*)::int AS agents, sum(k."dureeSecondes")::int AS secondes
         FROM constat_agent k JOIN structure s ON s.id = k."structureId"
         LEFT JOIN departement d ON d.id = s."departementId"
        WHERE k."campagneId" = $1 AND k."dureeSecondes" > 0 ${filtreDep}
        GROUP BY d.ordre, d.nom, s.id, s.nom ORDER BY d.ordre NULLS FIRST, s.nom`,
      params,
    );
    feuille(
      'Temps par recenseur',
      [
        { titre: 'Recenseur', cle: 'par', largeur: 34 },
        { titre: 'Structures', cle: 'structures', largeur: 11 },
        { titre: 'Agents mesurés', cle: 'agents', largeur: 11 },
        { titre: 'Temps total (h)', cle: 'heures', largeur: 11 },
        { titre: 'Temps moyen par agent (min)', cle: 'moyen', largeur: 13 },
      ],
      tempsPar.map((x) => ({
        ...x,
        heures: Math.round((x.secondes / 3600) * 10) / 10,
        moyen: minutesParAgent(x.secondes, x.agents),
      })),
    );
    feuille(
      'Temps par structure',
      [
        { titre: 'Département', cle: 'departement', largeur: 20 },
        { titre: 'Structure', cle: 'ecole', largeur: 34 },
        { titre: 'Agents mesurés', cle: 'agents', largeur: 11 },
        { titre: 'Temps total (h)', cle: 'heures', largeur: 11 },
        { titre: 'Temps moyen par agent (min)', cle: 'moyen', largeur: 13 },
      ],
      tempsStructures.map((x) => ({
        ...x,
        heures: Math.round((x.secondes / 3600) * 10) / 10,
        moyen: minutesParAgent(x.secondes, x.agents),
      })),
    );
    return {
      nom: `Bilan ${b.campagne.nom}${departementId !== undefined ? ` - ${b.lignes.find((l) => l.departementId === departementId)?.departement ?? ''}` : ''}.xlsx`,
      contenu: Buffer.from(await wb.xlsx.writeBuffer()),
    };
  }

  /* ------------------------------ Clé de secours ------------------------------ */

  /**
   * Premier usage de l'appareil : sa clé de secours (32 octets au hasard), créée une seule fois.
   * Elle enferme aussi les données : code oublié, le mot de passe du compte les rouvre.
   * `manque` : l'appareil dit ne pas l'avoir reçue (réponse coupée) ; une autre remplace l'ancienne,
   * qui n'ouvre rien. La clé déjà donnée, elle, ne se redonne qu'avec le mot de passe.
   */
  async creerCleSecours(
    u: UtilisateurConnecte,
    appareil: string,
    manque = false,
  ) {
    const id = texte(appareil, 64);
    if (!id || id.length < 16)
      throw new BadRequestException('Appareil inconnu.');
    const cle = randomBytes(32).toString('base64');
    const r = await this.ds.query<{ cle: string }[]>(
      `INSERT INTO cle_terrain ("utilisateurId", appareil, cle) VALUES ($1, $2, $3)
       ON CONFLICT ("utilisateurId", appareil) ${manque ? 'DO UPDATE SET cle = EXCLUDED.cle, "creeLe" = now()' : 'DO NOTHING'} RETURNING cle`,
      [u.id, id, cle],
    );
    if (!r.length)
      throw new HttpException(
        'La clé de secours de cet appareil existe déjà : elle ne se donne qu’avec le mot de passe du compte.',
        HttpStatus.CONFLICT,
      );
    return { cle };
  }

  /** Code de l'appareil oublié : le mot de passe du compte rend la clé de secours. */
  async recupererCleSecours(
    u: UtilisateurConnecte,
    appareil: string,
    motDePasse: string,
  ) {
    const e = echecsSecours.get(u.id);
    if (e && e.n >= 5 && Date.now() < e.jusqua)
      throw new HttpException(
        `Trop d’essais : réessayez dans ${Math.ceil((e.jusqua - Date.now()) / 60_000)} minute(s), ou appelez la DGRHAS.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const [x] = await this.ds.query<{ h: string | null }[]>(
      `SELECT "motDePasseHash" AS h FROM utilisateur WHERE id = $1`,
      [u.id],
    );
    const bon =
      !!x?.h && !!motDePasse && (await bcrypt.compare(String(motDePasse), x.h));
    if (!bon) {
      const n = (e && Date.now() < e.jusqua ? e.n : 0) + 1;
      echecsSecours.set(u.id, { n, jusqua: Date.now() + 15 * 60_000 });
      await this.journal.log(u, 'CLE_SECOURS_REFUSEE', 'cle_terrain', null);
      throw new BadRequestException(
        n >= 5
          ? 'Mot de passe faux, 5 fois : attendez 15 minutes, ou appelez la DGRHAS.'
          : `Mot de passe faux (${5 - n} essai(s) avant une attente de 15 minutes). C’est le mot de passe de connexion du compte, pas le code de l’appareil.`,
      );
    }
    echecsSecours.delete(u.id);
    const [k] = await this.ds.query<{ cle: string }[]>(
      `SELECT cle FROM cle_terrain WHERE "utilisateurId" = $1 AND appareil = $2`,
      [u.id, texte(appareil, 64)],
    );
    if (!k)
      throw new NotFoundException(
        'Pas de clé de secours pour cet appareil (il n’avait pas de réseau à son premier usage). Les données ne peuvent pas être rouvertes sans le code.',
      );
    await this.journal.log(u, 'CLE_SECOURS_DONNEE', 'cle_terrain', null);
    return { cle: k.cle };
  }
}
