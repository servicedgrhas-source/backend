import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { CircuitService } from '../circuit/circuit.service';
import { departementsVoisins } from '../common/referentiels';
import { JournalService } from '../core/core.service';
import {
  Districts,
  type District,
  type EcoleComparee,
  ecolesMalRangees,
  inspectionsEnDouble,
  pairesEnDouble,
} from './doublons-ecoles';
import { fondreEcoles } from './fonte-ecoles';

interface Ligne {
  id: number;
  type: 'ETABLISSEMENT' | 'INSPECTION';
  nom: string;
  sigle: string;
  anciensNoms: string[] | null;
  cycle: string | null;
  parentId: number | null;
  departementId: number | null;
  localite: string | null;
  responsableId: number | null;
  creeLe: string;
}

export interface PaireDemandee {
  fermer: number;
  garder: number;
}

/** Base des paires « deux écoles différentes », dans la table des doublons tranchés. */
const BASE = 'ECOLES';
/** Au journal : les paires fondues, avec les agents venus de chaque fiche en double. */
const ACTION = 'ECOLES_EN_DOUBLE_FONDUES';

/**
 * Écoles et inspections enregistrées deux fois (26/12/2026) : la liste des paires, ce que la DGRHAS
 * en décide (fondre, garder l'autre, deux écoles), et la fusion. Rien n'est fondu sans un clic.
 */
@Injectable()
export class DoublonsEcolesService {
  constructor(
    private readonly ds: DataSource,
    private readonly journal: JournalService,
    private readonly circuit: CircuitService,
  ) {}

  async analyse() {
    const compte = async (sql: string) =>
      new Map(
        (await this.ds.query<{ id: number; n: number }[]>(sql)).map((r) => [
          r.id,
          r.n,
        ]),
      );
    const [
      structures,
      departements,
      districts,
      agents,
      classes,
      decisions,
      fondues,
    ] = await Promise.all([
      this.ds.query<Ligne[]>(
        `SELECT id, type, nom, sigle, "anciensNoms", cycle, "parentId", "departementId", localite, "responsableId",
                  to_char("creeLe", 'YYYY-MM-DD') AS "creeLe"
             FROM structure WHERE actif AND type IN ('ETABLISSEMENT', 'INSPECTION') ORDER BY id`,
      ),
      this.ds.query<{ id: number; code: string; nom: string }[]>(
        `SELECT id, code, nom FROM departement ORDER BY nom`,
      ),
      this.ds.query<District[]>(
        `SELECT libelle AS nom, parent AS departement FROM referentiel
            WHERE type = 'LOCALITE' AND actif AND parent IS NOT NULL ORDER BY id`,
      ),
      compte(
        `SELECT "structureId" AS id, count(*)::int AS n FROM agent_recense WHERE "structureId" IS NOT NULL GROUP BY 1`,
      ),
      compte(
        `SELECT DISTINCT ON ("structureId") "structureId" AS id, nombre AS n FROM classes_declarees
            ORDER BY "structureId", "anneeScolaire" DESC`,
      ),
      this.ds.query<
        {
          id: number;
          a: string;
          b: string;
          par: string | null;
          creeLe: Date;
        }[]
      >(
        `SELECT id, a, b, par, "creeLe" FROM doublon_distinct WHERE base = $1 ORDER BY id DESC`,
        [BASE],
      ),
      // Les écoles déjà fondues disent encore où est passée leur ancienne inspection
      this.ds.query<{ parentId: number | null; vraie: number }[]>(
        `SELECT s."parentId", (p->'gardee'->>'id')::int AS vraie
             FROM journal j CROSS JOIN LATERAL jsonb_array_elements(j.details->'paires') p
             JOIN structure s ON s.id = (p->'fermee'->>'id')::int AND NOT s.actif
            WHERE j.action = $1`,
        [ACTION],
      ),
    ]);
    const dep = new Map(departements.map((d) => [d.id, d]));
    const noms = Object.fromEntries(departements.map((d) => [d.code, d.nom]));
    const parId = new Map(structures.map((s) => [s.id, s]));
    const codeDep = (s: Ligne) =>
      s.departementId ? (dep.get(s.departementId)?.code ?? null) : null;

    const ecoles: EcoleComparee[] = structures.flatMap((s) => {
      const departement = codeDep(s);
      if (s.type !== 'ETABLISSEMENT' || !s.cycle || !departement) return [];
      return [
        {
          id: s.id,
          nom: s.nom,
          anciensNoms: s.anciensNoms ?? [],
          cycle: s.cycle,
          departement,
          localite: s.localite,
          parentId: s.parentId,
          inspection: s.parentId ? (parId.get(s.parentId)?.nom ?? null) : null,
          agents: agents.get(s.id) ?? 0,
          creeLe: s.creeLe,
        },
      ];
    });
    const inspections = structures.flatMap((s) => {
      const departement = codeDep(s);
      return s.type === 'INSPECTION' && departement
        ? [{ id: s.id, nom: s.nom, cycle: s.cycle, departement }]
        : [];
    });
    const liste = new Districts(districts);
    const paires = pairesEnDouble(
      ecoles,
      liste,
      noms,
      new Set(decisions.map((d) => `${d.a}-${d.b}`)),
    );
    const doubles = inspectionsEnDouble(
      inspections,
      ecoles,
      liste,
      paires,
      noms,
      fondues,
    );
    const aFondre = new Set(doubles.map((i) => i.id));

    const fiche = (id: number) => {
      const s = parId.get(id)!;
      return {
        id,
        nom: s.nom,
        cycle: s.cycle,
        departement: s.departementId
          ? (dep.get(s.departementId)?.nom ?? null)
          : null,
        inspection: s.parentId ? (parId.get(s.parentId)?.sigle ?? null) : null,
        localite: s.localite,
        agents: agents.get(id) ?? 0,
        classes: classes.get(id) ?? 0,
        responsable: !!s.responsableId,
      };
    };
    const surLInspection = (id: number, sure: boolean) =>
      paires.filter(
        (p) => p.sure === sure && parId.get(p.fermer)!.parentId === id,
      ).length;
    return {
      paires: paires.map((p) => ({
        ...p,
        fermer: fiche(p.fermer),
        garder: fiche(p.garder),
      })),
      inspections: doubles
        .map((i) => ({
          ...i,
          sigle: parId.get(i.id)!.sigle,
          departement: fiche(i.id).departement,
          agents: agents.get(i.id) ?? 0,
          // Ses écoles encore en double : à fondre d'abord, sinon elles changeraient de département avec elle
          doubles: surLInspection(i.id, true),
          aVerifier: surLInspection(i.id, false),
          choix: i.choix
            .map((c) => ({ id: c, sigle: parId.get(c)!.sigle }))
            .sort((a, b) => a.sigle.localeCompare(b.sigle, 'fr')),
        }))
        .sort(
          (a, b) =>
            (a.departement ?? '').localeCompare(b.departement ?? '', 'fr') ||
            a.sigle.localeCompare(b.sigle, 'fr'),
        ),
      // Sans double, hors du département de leur district : elles suivent leur inspection, sauf celles-ci
      malRangees: ecolesMalRangees(ecoles, liste, paires)
        .filter((m) => !aFondre.has(parId.get(m.id)!.parentId ?? 0))
        .map((m) => ({
          ...fiche(m.id),
          district: m.district.nom,
          attendu: noms[m.district.departement] ?? m.district.departement,
        })),
      distinctes: decisions
        .filter((d) => parId.has(Number(d.a)) && parId.has(Number(d.b)))
        .map((d) => ({
          id: d.id,
          a: fiche(Number(d.a)),
          b: fiche(Number(d.b)),
          par: d.par,
          le: d.creeLe,
        })),
    };
  }

  /**
   * Fond les paires cochées, toutes ou aucune. `essai` : tout est fait puis annulé, pour montrer les
   * chiffres exacts avant de confirmer.
   */
  async fondre(
    u: UtilisateurConnecte,
    paires: PaireDemandee[],
    essai: boolean,
  ) {
    const ecoles = await this.verifier(paires);
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const r = await fondreEcoles(qr, paires);
      if (essai) await qr.rollbackTransaction();
      else await qr.commitTransaction();
      if (!essai) {
        const venus = new Map<number, number[]>();
        for (const a of r.agents)
          venus.set(a.ecole, [...(venus.get(a.ecole) ?? []), a.id]);
        // Qui est venu d'où : de quoi revenir en arrière, paire par paire
        await this.journal.log(u, ACTION, 'structure', null, {
          ecoles: r.ecoles,
          agents: r.agents.length,
          classes: r.classes,
          deplaces: r.deplaces,
          restes: r.restes,
          paires: paires.map((p) => ({
            fermee: { id: p.fermer, nom: ecoles.get(p.fermer)!.nom },
            gardee: { id: p.garder, nom: ecoles.get(p.garder)!.nom },
            agents: venus.get(p.fermer) ?? [],
          })),
        });
      }
      return {
        essai,
        ecoles: r.ecoles,
        agents: r.agents.length,
        classes: r.classes,
        deplaces: r.deplaces,
        restes: r.restes,
      };
    } catch (e) {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      throw e;
    } finally {
      await qr.release();
    }
  }

  /** Les écoles des paires, si la fusion a un sens ; sinon, dit laquelle ne va pas. */
  private async verifier(paires: PaireDemandee[]) {
    if (!paires.length)
      throw new BadRequestException('Cochez au moins une paire d’écoles.');
    const lignes = await this.ds.query<
      {
        id: number;
        nom: string;
        type: string;
        cycle: string | null;
        actif: boolean;
        code: string | null;
        departement: string | null;
      }[]
    >(
      `SELECT s.id, s.nom, s.type, s.cycle, s.actif, d.code, d.nom AS departement
         FROM structure s LEFT JOIN departement d ON d.id = s."departementId" WHERE s.id = ANY($1::int[])`,
      [paires.flatMap((p) => [p.fermer, p.garder])],
    );
    const parId = new Map(lignes.map((s) => [s.id, s]));
    const gardees = new Set(paires.map((p) => p.garder));
    const fermees = new Set<number>();
    for (const p of paires) {
      const [f, g] = [parId.get(p.fermer), parId.get(p.garder)];
      if (!f || !g || f.type !== 'ETABLISSEMENT' || g.type !== 'ETABLISSEMENT')
        throw new BadRequestException(
          'École introuvable : actualisez la liste.',
        );
      const deux = `« ${f.nom} » (${f.departement ?? 'sans département'}) et « ${g.nom} » (${g.departement ?? 'sans département'})`;
      if (!f.actif || !g.actif)
        throw new BadRequestException(
          `« ${(f.actif ? g : f).nom} » est déjà fermée : actualisez la liste.`,
        );
      if (f.cycle !== g.cycle)
        throw new BadRequestException(
          `${deux} n’ont pas le même cycle : ce sont deux écoles.`,
        );
      if (
        f.code !== g.code &&
        !departementsVoisins(f.code ?? '').includes(g.code ?? '')
      )
        throw new BadRequestException(
          `${deux} sont dans deux départements que le nouveau découpage n’a pas séparés : ce sont deux écoles.`,
        );
      if (gardees.has(f.id) || fermees.has(f.id))
        throw new BadRequestException(
          `« ${f.nom} » (${f.departement}) est dans deux paires cochées : décochez-en une.`,
        );
      fermees.add(f.id);
    }
    return parId;
  }

  /** « Ce sont deux écoles » : la paire n'est plus proposée. */
  async distinguer(u: UtilisateurConnecte, a: number, b: number) {
    if (a === b) throw new BadRequestException('Choisissez deux écoles.');
    const ecoles = await this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, nom FROM structure WHERE id = ANY($1::int[]) AND type = 'ETABLISSEMENT' ORDER BY id`,
      [[a, b]],
    );
    if (ecoles.length !== 2)
      throw new BadRequestException('École introuvable : actualisez la liste.');
    await this.ds.query(
      `INSERT INTO doublon_distinct (base, a, b, par) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [BASE, String(ecoles[0].id), String(ecoles[1].id), u.nom],
    );
    await this.journal.log(u, 'ECOLES_DIFFERENTES', 'structure', ecoles[0].id, {
      ecoles,
    });
    return { ok: true };
  }

  /** Revient sur « Ce sont deux écoles » : la paire est de nouveau proposée. */
  async rapprocher(u: UtilisateurConnecte, id: number) {
    const [d] = await this.ds.query<{ a: string; b: string }[]>(
      `SELECT a, b FROM doublon_distinct WHERE id = $1 AND base = $2`,
      [id, BASE],
    );
    if (!d) throw new BadRequestException('Décision déjà annulée.');
    await this.ds.query(`DELETE FROM doublon_distinct WHERE id = $1`, [id]);
    await this.journal.log(u, 'ECOLES_DIFFERENTES_ANNULEE', 'structure', d.a, {
      ecoles: [Number(d.a), Number(d.b)],
    });
    return { ok: true };
  }

  /** Fond des inspections de l'ancien découpage, une à une ; les écoles qui leur restent les suivent. */
  async fondreInspections(
    u: UtilisateurConnecte,
    choix: { id: number; dansId: number }[],
    essai: boolean,
  ) {
    const fondues = new Set(choix.map((c) => c.id));
    if (!choix.length || fondues.size < choix.length)
      throw new BadRequestException('Cochez au moins une inspection.');
    if (choix.some((c) => fondues.has(c.dansId)))
      throw new BadRequestException(
        'Une inspection cochée reçoit aussi une autre inspection : fondez-les l’une après l’autre.',
      );
    const faites: Awaited<ReturnType<CircuitService['fondreStructure']>>[] = [];
    for (const c of choix)
      faites.push(await this.circuit.fondreStructure(u, c.id, c.dansId, essai));
    return faites;
  }
}
