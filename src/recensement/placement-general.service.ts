import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';
import { Structure } from '../entities';
import {
  type Decision,
  type EcoleACreer,
  type FicheAPlacer,
  placerFiches,
  type Regle,
  type StructurePlacement,
} from './placement-general';
import { SansEcoleService } from './sans-ecole.service';

/** Ce que l'opération a fait : affiché sur la page (« Lieu de service »). */
export interface ResumePlacement {
  /** Fiches actives de la base du personnel, et combien ont une structure après l'opération. */
  total: number;
  avecStructure: number;
  placees: number;
  parRegle: Partial<Record<Regle, number>>;
  ecolesCreees: number;
  /** Où les écoles créées ont été mises (inspection écrite, du lieu, de la localité, du cycle). */
  ecolesSous: Partial<Record<EcoleACreer['sous'], number>>;
  /** Lieux écrits qui contredisaient la structure : structure gardée, ou fiche déplacée. */
  lieuxGardes: number;
  lieuxDeplaces: number;
  /** Départements touchés (nom → fiches placées). */
  parDepartement: Record<string, number>;
  duree: number;
}

const lignes = (r: unknown) =>
  (Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r) as { id: number }[];

/** La table de l'opération existe et l'opération a été faite (sinon : l'ancienne règle prudente). */
export async function placementFait(m: EntityManager | DataSource) {
  try {
    const [x] = await m.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM placement_operation`,
    );
    return (x?.n ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * Place les fiches sans structure (toutes, ou celles de `ids`) : décide (placement-general.ts), crée
 * les écoles inconnues sous leur inspection, rattache, et garde la trace de chaque fiche.
 */
export async function placerSansStructure(
  m: EntityManager | DataSource,
  ids: number[] | null,
  operationId: number | null,
  ecrire = true,
) {
  const fiches = await m.query<FicheAPlacer[]>(
    `SELECT a.id, a."departementId", nullif(trim(a.donnees->>'LIEU_SERVICE'), '') AS lieu,
            a.donnees->>'CYCLE' AS cycle, nullif(trim(a.donnees->>'INSPECTION'), '') AS inspection,
            nullif(trim(coalesce(a.donnees->>'VILLE', a.donnees->>'DISTRICT')), '') AS ville,
            (a.liaison->'detache'->>'ancienne')::int AS "detacheeDe"
       FROM agent_recense a
      WHERE a."structureId" IS NULL AND a.retrait IS NULL
        AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE'
        ${ids ? 'AND a.id = ANY($1)' : ''}`,
    ids ? [ids] : [],
  );
  const vide = {
    decisions: [] as Decision[],
    ecoles: [] as EcoleACreer[],
    placees: [] as { id: number; structureId: number; regle: Regle }[],
  };
  if (!fiches.length) return vide;
  const structures = await m.query<StructurePlacement[]>(
    `SELECT id, type, nom, coalesce(sigle, nom) AS sigle, cycle, "departementId", "parentId",
            "anciensNoms", localite
       FROM structure WHERE actif`,
  );
  const { decisions, ecoles } = placerFiches(fiches, structures);
  if (!ecrire) return { ...vide, decisions, ecoles };

  // Les écoles inconnues : créées sous leur inspection (nom normé par le NomEcoleSubscriber)
  const idEcole = new Map<string, number>();
  const rangs = new Map<number, number>();
  for (const e of ecoles) {
    if (!rangs.has(e.parentId)) {
      const [x] = await m.query<{ n: number }[]>(
        `SELECT coalesce(max(ordre), 0)::int AS n FROM structure WHERE "parentId" = $1`,
        [e.parentId],
      );
      rangs.set(e.parentId, x?.n ?? 0);
    }
    rangs.set(e.parentId, rangs.get(e.parentId)! + 1);
    const s = await (m instanceof DataSource ? m.manager : m).save(Structure, {
      type: 'ETABLISSEMENT',
      nom: e.nom,
      sigle: e.nom.slice(0, 80),
      parentId: e.parentId,
      departementId: e.departementId,
      cycle: e.cycle,
      anciensNoms: [...new Set(e.ecritures)],
      actif: true,
      ordre: rangs.get(e.parentId)!,
    });
    idEcole.set(e.cle, s.id);
  }

  // Les fiches : rattachées (le lieu de service suit : déclencheur lieu_suit_structure)
  const lieuDe = new Map(fiches.map((f) => [f.id, f.lieu]));
  const aFaire = decisions
    .map((d) => ({
      id: d.id,
      structureId: d.ecole ? (idEcole.get(d.ecole) ?? null) : d.structureId,
      regle: d.regle,
    }))
    .filter(
      (d): d is { id: number; structureId: number; regle: Regle } =>
        !!d.structureId,
    );
  const placees: { id: number; structureId: number; regle: Regle }[] = [];
  for (let i = 0; i < aFaire.length; i += 2000) {
    const lot = aFaire.slice(i, i + 2000);
    const faits = new Set(
      lignes(
        await m.query(
          `UPDATE agent_recense a
              SET "structureId" = v.s,
                  "departementId" = coalesce(a."departementId", st."departementId"),
                  liaison = coalesce(a.liaison, '{}'::jsonb) - 'detache'
             FROM unnest($1::int[], $2::int[]) AS v(id, s)
             JOIN structure st ON st.id = v.s
            WHERE a.id = v.id AND a."structureId" IS NULL
            RETURNING a.id`,
          [lot.map((d) => d.id), lot.map((d) => d.structureId)],
        ),
      ).map((x) => x.id),
    );
    const ok = lot.filter((d) => faits.has(d.id));
    placees.push(...ok);
    if (ok.length)
      await m.query(
        `INSERT INTO placement_fiche ("operationId", "agentId", avant, apres, regle, lieu)
         SELECT $1, v.id, NULL, v.s, v.r, v.l
           FROM unnest($2::int[], $3::int[], $4::text[], $5::text[]) AS v(id, s, r, l)`,
        [
          operationId,
          ok.map((d) => d.id),
          ok.map((d) => d.structureId),
          ok.map((d) => d.regle),
          ok.map((d) => lieuDe.get(d.id) ?? null),
        ],
      );
  }
  return { decisions, ecoles, placees };
}

/** Le calcul en cours (aperçu) ou l'opération en cours : gardés hors de l'instance. */
let apercuMemo: { le: number; calcul: Promise<unknown> } | null = null;
let operation: {
  debut: number;
  par: string;
  erreur?: string;
  promesse: Promise<unknown>;
} | null = null;

/**
 * Placement général (DG, 30/11/2026) : chaque agent reçoit une structure réelle, école ou
 * administration ; les lieux écrits qui contredisaient la structure sont tranchés ; les écoles que
 * l'organigramme ne connaît sous aucune forme sont créées sous leur inspection. Une fois fait, les
 * nouvelles fiches sans structure sont placées de la même façon (rattacherAutomatiquement).
 */
@Injectable()
export class PlacementGeneralService {
  constructor(
    private readonly ds: DataSource,
    private readonly journal: JournalService,
    private readonly sansEcole: SansEcoleService,
  ) {}

  /** L'état de la page : fait (avec le compte rendu), en cours, ou l'aperçu de ce qui sera fait. */
  async etat() {
    const [fait] = await this.ds
      .query<{ le: Date; par: string | null; resume: ResumePlacement }[]>(
        `SELECT le, par, resume FROM placement_operation ORDER BY id DESC LIMIT 1`,
      )
      .catch(() => []);
    const compte = await this.comptes();
    if (operation && !operation.erreur)
      return { etat: 'EN_COURS' as const, depuis: operation.debut, ...compte };
    if (fait) {
      const [{ auto }] = await this.ds.query<{ auto: number }[]>(
        `SELECT count(*)::int AS auto FROM placement_fiche WHERE "operationId" IS NULL AND le > $1 AND coalesce(lieu, '') NOT LIKE 'Recensement · %'`,
        [fait.le],
      );
      return {
        etat: 'FAIT' as const,
        le: fait.le,
        par: fait.par,
        resume: fait.resume,
        depuis: auto,
        ...compte,
        erreur: operation?.erreur ?? null,
      };
    }
    // L'aperçu (long sur la base en ligne : calculé en arrière-plan, gardé 2 minutes)
    if (!apercuMemo || Date.now() - apercuMemo.le > 120_000) {
      const m = { le: Date.now(), calcul: this.apercu() };
      m.calcul.catch(() => {
        if (apercuMemo === m) apercuMemo = null;
      });
      apercuMemo = m;
    }
    const pret = await Promise.race([
      apercuMemo.calcul.then((x) => ({ x })),
      new Promise<null>((r) => setTimeout(() => r(null), 20_000)),
    ]);
    return {
      etat: 'A_FAIRE' as const,
      apercu: pret ? pret.x : null,
      ...compte,
      erreur: operation?.erreur ?? null,
    };
  }

  private async comptes() {
    const [c] = await this.ds.query<
      { total: number; sans: number; ecrits: number }[]
    >(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE "structureId" IS NULL)::int AS sans,
              count(*) FILTER (WHERE "lieuEcrit" IS NOT NULL)::int AS ecrits
         FROM agent_recense
        WHERE retrait IS NULL AND coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE'`,
    );
    return c;
  }

  /** Ce que l'opération fera, sans rien écrire. */
  private async apercu() {
    const tranche = await this.sansEcole.apercuTranche();
    const { decisions, ecoles } = await placerSansStructure(
      this.ds,
      null,
      null,
      false,
    );
    const parRegle: ResumePlacement['parRegle'] = {};
    for (const d of decisions)
      if (d.structureId || d.ecole)
        parRegle[d.regle] = (parRegle[d.regle] ?? 0) + 1;
    const ecolesSous: ResumePlacement['ecolesSous'] = {};
    for (const e of ecoles) ecolesSous[e.sous] = (ecolesSous[e.sous] ?? 0) + 1;
    return {
      parRegle,
      placees: Object.values(parRegle).reduce((n, x) => n + (x ?? 0), 0),
      ecolesCreees: ecoles.length,
      ecolesSous,
      lieuxDeplaces: tranche.deplacees,
      lieuxGardes: tranche.ecrits - tranche.deplacees,
      ecoles: ecoles
        .slice()
        .sort((a, b) => b.fiches - a.fiches)
        .slice(0, 30)
        .map((e) => ({ nom: e.nom, fiches: e.fiches, cycle: e.cycle })),
    };
  }

  /** Le travail, dans une transaction (aperçu : annulée ; opération : validée). */
  private async executer(m: EntityManager, operationId: number | null) {
    const t0 = Date.now();
    const tranche = await this.sansEcole.trancherDeForce(m);
    for (const d of tranche.deplacees)
      await m.query(
        `INSERT INTO placement_fiche ("operationId", "agentId", avant, apres, regle, lieu)
         VALUES ($1, $2, $3, $4, 'LIEU_ECRIT', $5)`,
        [operationId, d.id, d.avant, d.apres, d.lieu],
      );
    const { ecoles, placees } = await placerSansStructure(m, null, operationId);
    const parRegle: ResumePlacement['parRegle'] = {};
    for (const p of placees) parRegle[p.regle] = (parRegle[p.regle] ?? 0) + 1;
    const ecolesSous: ResumePlacement['ecolesSous'] = {};
    for (const e of ecoles) ecolesSous[e.sous] = (ecolesSous[e.sous] ?? 0) + 1;
    const parDepartement: Record<string, number> = {};
    if (placees.length) {
      const deps = await m.query<{ nom: string | null; n: number }[]>(
        `SELECT d.nom, count(*)::int AS n FROM agent_recense a LEFT JOIN departement d ON d.id = a."departementId"
          WHERE a.id = ANY($1) GROUP BY d.nom ORDER BY d.nom`,
        [placees.map((p) => p.id)],
      );
      for (const d of deps)
        parDepartement[d.nom ?? 'Administration centrale'] = d.n;
    }
    const [c] = await m.query<{ total: number; avec: number }[]>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE "structureId" IS NOT NULL)::int AS avec
         FROM agent_recense
        WHERE retrait IS NULL AND coalesce(contentieux->>'etat', 'CONFIRME') <> 'REJETE'`,
    );
    const resume: ResumePlacement = {
      total: c.total,
      avecStructure: c.avec,
      placees: placees.length,
      parRegle,
      ecolesCreees: ecoles.length,
      ecolesSous,
      lieuxGardes: tranche.gardees,
      lieuxDeplaces: tranche.deplacees.length,
      parDepartement,
      duree: Math.round((Date.now() - t0) / 1000),
    };
    return { resume };
  }

  /** Lance l'opération (DG et administrateurs) ; la page suit son avancement. */
  lancer(u: UtilisateurConnecte) {
    if (operation && !operation.erreur)
      throw new BadRequestException('L’opération est déjà en cours.');
    apercuMemo = null;
    const par = u.nom;
    const op: NonNullable<typeof operation> = {
      debut: Date.now(),
      par,
      promesse: Promise.resolve(),
    };
    operation = op;
    op.promesse = this.ds
      .transaction(async (m) => {
        const [{ id }] = await m.query<{ id: number }[]>(
          `INSERT INTO placement_operation (par) VALUES ($1) RETURNING id`,
          [par],
        );
        const { resume } = await this.executer(m, id);
        await m.query(
          `UPDATE placement_operation SET resume = $2, le = now() WHERE id = $1`,
          [id, JSON.stringify(resume)],
        );
        return resume;
      })
      .then(async (resume) => {
        await this.journal.log(u, 'PLACEMENT_GENERAL', 'agent_recense', null, {
          ...resume,
        });
        if (operation === op) operation = null;
      })
      .catch((e: Error) => {
        op.erreur = e.message;
      });
    return { lance: true };
  }
}
