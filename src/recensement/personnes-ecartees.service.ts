import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { DataSource, EntityManager } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';

/**
 * Personnes mises à l'écart (DG, 14/12/2026). Le DG veut les mêmes chiffres partout : les volontaires
 * et communautaires non payés (sur aucune bourse) ne doivent plus apparaître, sans être perdus. Leur
 * fiche quitte la base du personnel pour une table isolée (`personne_ecartee`) ; on peut la faire
 * revenir, avec le même numéro et tout ce qui lui était rattaché.
 */
export const MOTIFS_ECART: Record<string, string> = {
  VOLONTAIRE_NON_PAYE: 'Volontaire non payé',
  COMMUNAUTAIRE_NON_PAYE: 'Communautaire non payé',
  AUTRE: 'Autre raison',
};

/** Ce qui est rangé avec la fiche, puis retiré de la base (rendu au retour). */
const TABLES_RANGEES = [
  'presence',
  'horaire_agent',
  'evaluation_agent',
  'evenement_carriere',
  'piece_recensement',
  'modification_recensement',
  'constat_agent',
  'signalement_terrain',
  'placement_fiche',
];

/** Volontaire ou communautaire payé par aucune bourse (pas d'inscription en poste au registre). */
const NON_PAYE = `a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
  AND NOT EXISTS (SELECT 1 FROM volontaire v WHERE v.id = a."volontaireId" AND v.statut = 'EN_POSTE')`;

/**
 * Ce qui empêche de mettre une fiche à l'écart : un signe qu'elle sert ailleurs. On ne la sort pas,
 * on le dit (la fiche reste dans la base).
 */
const GARDEE = `CASE
  WHEN nullif(trim(a.matricule), '') IS NOT NULL THEN 'a un matricule'
  WHEN EXISTS (SELECT 1 FROM nomination n WHERE n."agentId" = a.id) THEN 'a une nomination'
  WHEN EXISTS (SELECT 1 FROM demande_mutation m WHERE m."agentId" = a.id) THEN 'a une demande de mutation'
  WHEN EXISTS (SELECT 1 FROM demande_prestation p WHERE p."agentId" = a.id) THEN 'a une demande de prestation'
  WHEN EXISTS (SELECT 1 FROM agent g WHERE g."agentRecenseId" = a.id) THEN 'est lié à un dossier de recrutement'
  WHEN EXISTS (SELECT 1 FROM structure s WHERE s."responsableId" = a.id) THEN 'est responsable d’une structure'
END`;

const LOT = 300;

/**
 * Une personne de la table des écartés qui ressemble à celle que l'on va créer : même nom et même
 * date de naissance (ou même nom sans date des deux côtés). Sert de garde-fou à la création d'une
 * fiche (saisie, propositions des états nominatifs).
 */
export async function ecarteeSemblable(
  ds: DataSource | EntityManager,
  nomNormalise: string,
  dateNaissance?: string | null,
  annee?: number | null,
) {
  if (!nomNormalise) return null;
  const [p] = await ds.query<
    { id: number; numeroFiche: string | null; nomComplet: string }[]
  >(
    `SELECT id, "numeroFiche", "nomComplet" FROM personne_ecartee
      WHERE "nomNormalise" = $1
        AND (($2::date IS NOT NULL AND "dateNaissance" = $2::date)
          OR ($2::date IS NULL AND $3::int IS NOT NULL AND extract(year FROM "dateNaissance") = $3)
          OR ($2::date IS NULL AND $3::int IS NULL))
      LIMIT 1`,
    [nomNormalise, dateNaissance || null, annee ?? null],
  );
  return p ?? null;
}

export function messageEcartee(p: {
  numeroFiche: string | null;
  nomComplet: string;
}) {
  return `${p.nomComplet}${p.numeroFiche ? ` (${p.numeroFiche})` : ''} est parmi les personnes mises à l’écart : faites-la revenir (Personnel › Personnes mises à l’écart) au lieu de créer une autre fiche.`;
}

@Injectable()
export class PersonnesEcarteesService {
  constructor(
    private readonly ds: DataSource,
    private readonly journal: JournalService,
  ) {}

  /** Les non payés que l'on peut mettre à l'écart, et ceux qui restent (avec la raison). */
  async apercu() {
    const lignes = await this.ds.query<
      {
        statut: string;
        departement: string | null;
        garde: string | null;
        n: number;
      }[]
    >(
      `SELECT a.statut, d.nom AS departement, ${GARDEE} AS garde, count(*)::int AS n
         FROM agent_recense a LEFT JOIN departement d ON d.id = a."departementId"
        WHERE ${NON_PAYE}
        GROUP BY 1, 2, 3`,
    );
    const somme = (f: (l: (typeof lignes)[number]) => boolean) =>
      lignes.filter(f).reduce((t, l) => t + l.n, 0);
    const parDep = new Map<string, number>();
    for (const l of lignes.filter((x) => !x.garde))
      parDep.set(
        l.departement ?? 'Sans département',
        (parDep.get(l.departement ?? 'Sans département') ?? 0) + l.n,
      );
    const gardes = new Map<string, number>();
    for (const l of lignes.filter((x) => x.garde))
      gardes.set(l.garde!, (gardes.get(l.garde!) ?? 0) + l.n);
    return {
      volontaires: somme((l) => !l.garde && l.statut === 'VOLONTAIRE'),
      communautaires: somme((l) => !l.garde && l.statut === 'COMMUNAUTAIRE'),
      parDepartement: [...parDep]
        .map(([k, n]) => ({ k, n }))
        .sort((x, y) => y.n - x.n),
      gardes: [...gardes].map(([raison, n]) => ({ raison, n })),
    };
  }

  /** Mettre à l'écart tous les volontaires et communautaires non payés (DG). */
  async ecarterNonPayes(u: UtilisateurConnecte) {
    const ids = (
      await this.ds.query<{ id: number }[]>(
        `SELECT a.id FROM agent_recense a WHERE ${NON_PAYE} AND (${GARDEE}) IS NULL`,
      )
    ).map((x) => x.id);
    if (!ids.length)
      throw new BadRequestException(
        'Aucun volontaire ni communautaire non payé à mettre à l’écart.',
      );
    return this.ecarter(u, ids, null, null);
  }

  /**
   * Mettre des fiches à l'écart. `motif` null : d'après le statut (volontaire ou communautaire non
   * payé, sinon « autre »).
   */
  async ecarter(
    u: UtilisateurConnecte,
    ids: number[],
    motif: string | null,
    note: string | null,
  ) {
    if (motif && !(motif in MOTIFS_ECART))
      throw new BadRequestException('Raison inconnue.');
    const fiches = await this.ds.query<
      { id: number; nomComplet: string; garde: string | null }[]
    >(
      `SELECT a.id, a."nomComplet", ${GARDEE} AS garde FROM agent_recense a WHERE a.id = ANY($1::int[])`,
      [ids],
    );
    if (!fiches.length) throw new NotFoundException('Fiche introuvable.');
    const bloquees = fiches.filter((f) => f.garde);
    if (fiches.length === 1 && bloquees.length)
      throw new BadRequestException(
        `${bloquees[0].nomComplet} ${bloquees[0].garde} : sa fiche reste dans la base du personnel.`,
      );
    const aSortir = fiches.filter((f) => !f.garde).map((f) => f.id);
    const tables = await this.tablesPresentes();
    let faites = 0;
    for (let i = 0; i < aSortir.length; i += LOT) {
      const lot = aSortir.slice(i, i + LOT);
      await this.ds.transaction(async (m) => {
        const liens = new Map<number, Record<string, unknown[]>>();
        const ajouter = (id: number, t: string, x: unknown) => {
          const l = liens.get(id) ?? {};
          (l[t] ??= []).push(x);
          liens.set(id, l);
        };
        for (const t of tables) {
          const rangs = await m.query<{ agentId: number; j: unknown }[]>(
            `SELECT "agentId", to_jsonb(t) AS j FROM ${t} t WHERE "agentId" = ANY($1::int[])`,
            [lot],
          );
          for (const r of rangs) ajouter(r.agentId, t, r.j);
          await m.query(`DELETE FROM ${t} WHERE "agentId" = ANY($1::int[])`, [
            lot,
          ]);
        }
        // États nominatifs : la ligne reste, elle ne désigne plus la fiche (rendue au retour)
        const lignes = await m.query<
          {
            id: number;
            agentId: number;
            resultat: string;
            decision: string | null;
            methode: string | null;
          }[]
        >(
          `SELECT id, "agentId", resultat, decision, methode FROM ligne_rapport_personnel WHERE "agentId" = ANY($1::int[])`,
          [lot],
        );
        for (const l of lignes)
          ajouter(l.agentId, 'ligne_rapport_personnel', {
            id: l.id,
            resultat: l.resultat,
            decision: l.decision,
            methode: l.methode,
          });
        await m.query(
          `UPDATE ligne_rapport_personnel
              SET "agentId" = NULL, resultat = 'ABSENT',
                  decision = CASE WHEN decision IN ('CONFIRME', 'AUTRE_FICHE') THEN NULL ELSE decision END
            WHERE "agentId" = ANY($1::int[])`,
          [lot],
        );
        await m.query(
          `INSERT INTO personne_ecartee ("agentId", "numeroFiche", "nomComplet", "nomNormalise", "dateNaissance",
                  statut, "departementId", motif, note, "ecartePar", fiche, liens)
           SELECT a.id, a."numeroFiche", a."nomComplet", a."nomNormalise", a."dateNaissance", a.statut,
                  a."departementId",
                  coalesce($2, CASE a.statut WHEN 'VOLONTAIRE' THEN 'VOLONTAIRE_NON_PAYE'
                                             WHEN 'COMMUNAUTAIRE' THEN 'COMMUNAUTAIRE_NON_PAYE' ELSE 'AUTRE' END),
                  $3, $4, to_jsonb(a), coalesce($5::jsonb -> a.id::text, '{}'::jsonb)
             FROM agent_recense a WHERE a.id = ANY($1::int[])`,
          [
            lot,
            motif,
            note?.trim() || null,
            u.nom,
            JSON.stringify(Object.fromEntries(liens)),
          ],
        );
        await m.query(`DELETE FROM agent_recense WHERE id = ANY($1::int[])`, [
          lot,
        ]);
      });
      faites += lot.length;
    }
    await this.journal.log(u, 'PERSONNES_ECARTEES', 'agent_recense', null, {
      fiches: faites,
      motif,
      gardees: bloquees.length,
    });
    return {
      ecartees: faites,
      gardees: bloquees.map((b) => ({ nom: b.nomComplet, raison: b.garde })),
    };
  }

  /** Faire revenir des personnes dans la base du personnel (même numéro, tout ce qui était rattaché). */
  async revenir(u: UtilisateurConnecte, ids: number[]) {
    const personnes = await this.ds.query<
      {
        id: number;
        agentId: number;
        nomComplet: string;
        fiche: Record<string, unknown>;
        liens: Record<string, Record<string, unknown>[]>;
      }[]
    >(
      `SELECT id, "agentId", "nomComplet", fiche, liens FROM personne_ecartee WHERE id = ANY($1::int[])`,
      [ids],
    );
    if (!personnes.length) throw new NotFoundException('Personne introuvable.');
    const colonnes = new Map<string, Set<string>>();
    const colonnesDe = async (t: string) => {
      if (!colonnes.has(t))
        colonnes.set(
          t,
          new Set(
            (
              await this.ds.query<{ c: string }[]>(
                `SELECT column_name AS c FROM information_schema.columns
                  WHERE table_schema = current_schema() AND table_name = $1`,
                [t],
              )
            ).map((x) => x.c),
          ),
        );
      return colonnes.get(t)!;
    };
    const tables = await this.tablesPresentes();
    // Insère une rangée telle qu'elle était, avec les seules colonnes qui existent encore
    const remettre = async (
      m: EntityManager,
      t: string,
      rangs: Record<string, unknown>[],
    ) => {
      if (!rangs.length) return;
      const cols = [...(await colonnesDe(t))].filter((c) =>
        rangs.some((r) => c in r),
      );
      const liste = cols.map((c) => `"${c}"`).join(', ');
      await m.query(
        `INSERT INTO ${t} (${liste}) SELECT ${liste} FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)
           ON CONFLICT DO NOTHING`,
        [JSON.stringify(rangs)],
      );
    };
    let revenues = 0;
    for (const p of personnes) {
      await this.ds.transaction(async (m) => {
        const [deja] = await m.query<unknown[]>(
          `SELECT 1 FROM agent_recense WHERE id = $1`,
          [p.agentId],
        );
        if (!deja) await remettre(m, 'agent_recense', [p.fiche]);
        for (const t of tables) await remettre(m, t, p.liens?.[t] ?? []);
        for (const l of p.liens?.ligne_rapport_personnel ?? [])
          await m.query(
            `UPDATE ligne_rapport_personnel SET "agentId" = $2, resultat = $3, decision = $4, methode = $5
              WHERE id = $1 AND "agentId" IS NULL`,
            [l.id, p.agentId, l.resultat, l.decision, l.methode],
          );
        await m.query(`DELETE FROM personne_ecartee WHERE id = $1`, [p.id]);
      });
      revenues++;
    }
    // Les numéros des rangées remises restent au-dessus des compteurs (rien n'est renuméroté)
    await this.journal.log(u, 'PERSONNES_REVENUES', 'agent_recense', null, {
      fiches: revenues,
      ids: personnes.map((p) => p.agentId),
    });
    return { revenues };
  }

  /** La liste (100 par page), avec recherche. */
  async liste(f: {
    motif?: string;
    departement?: string;
    recherche?: string;
    page?: number;
  }) {
    const { where, params } = this.filtre(f);
    const page = Math.max(1, Number(f.page) || 1);
    const [lignes, [{ total }], parMotif] = await Promise.all([
      this.ds.query<unknown[]>(
        `${this.select()} WHERE ${where}
          ORDER BY e."nomComplet" LIMIT 100 OFFSET ${(page - 1) * 100}`,
        params,
      ),
      this.ds.query<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM personne_ecartee e WHERE ${where}`,
        params,
      ),
      this.ds.query<{ motif: string; n: number }[]>(
        `SELECT motif, count(*)::int AS n FROM personne_ecartee GROUP BY 1`,
      ),
    ]);
    return {
      lignes,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / 100)),
      parMotif: Object.fromEntries(parMotif.map((x) => [x.motif, x.n])),
      tous: parMotif.reduce((t, x) => t + x.n, 0),
    };
  }

  async excel(f: { motif?: string; departement?: string; recherche?: string }) {
    const { where, params } = this.filtre(f);
    const lignes = await this.ds.query<
      {
        numeroFiche: string | null;
        nomComplet: string;
        statut: string;
        naissance: string | null;
        departement: string | null;
        lieu: string | null;
        telephone: string | null;
        motif: string;
        note: string | null;
        ecartePar: string | null;
        ecarteLe: string;
      }[]
    >(
      `${this.select()} WHERE ${where} ORDER BY d.nom NULLS LAST, e."nomComplet"`,
      params,
    );
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Mises à l’écart');
    ws.columns = [
      { header: 'N° de fiche', key: 'numeroFiche', width: 14 },
      { header: 'Noms et prénoms', key: 'nomComplet', width: 36 },
      { header: 'Type d’agent', key: 'statut', width: 16 },
      { header: 'Date de naissance', key: 'naissance', width: 16 },
      { header: 'Département', key: 'departement', width: 18 },
      { header: 'Lieu de service', key: 'lieu', width: 32 },
      { header: 'Téléphone', key: 'telephone', width: 16 },
      { header: 'Raison', key: 'raison', width: 26 },
      { header: 'Note', key: 'note', width: 30 },
      { header: 'Mis à l’écart par', key: 'ecartePar', width: 22 },
      { header: 'Le', key: 'le', width: 12 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const l of lignes)
      ws.addRow({
        ...l,
        naissance: l.naissance
          ? l.naissance.split('-').reverse().join('/')
          : '',
        raison: MOTIFS_ECART[l.motif] ?? l.motif,
        le: new Date(l.ecarteLe).toLocaleDateString('fr-FR'),
      });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private select() {
    return `SELECT e.id, e."agentId", e."numeroFiche", e."nomComplet", e.statut,
                   to_char(e."dateNaissance", 'YYYY-MM-DD') AS naissance, d.nom AS departement,
                   nullif(trim(e.fiche->'donnees'->>'LIEU_SERVICE'), '') AS lieu,
                   e.fiche->>'telephone' AS telephone, e.motif, e.note, e."ecartePar", e."ecarteLe"
              FROM personne_ecartee e LEFT JOIN departement d ON d.id = e."departementId"`;
  }

  private filtre(f: {
    motif?: string;
    departement?: string;
    recherche?: string;
  }) {
    const conds = ['TRUE'];
    const params: unknown[] = [];
    if (f.motif && f.motif in MOTIFS_ECART) {
      params.push(f.motif);
      conds.push(`e.motif = $${params.length}`);
    }
    if (f.departement && Number(f.departement)) {
      params.push(Number(f.departement));
      conds.push(`e."departementId" = $${params.length}`);
    }
    const r = f.recherche?.trim();
    if (r) {
      params.push(`%${r.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()}%`);
      conds.push(
        `(e."nomNormalise" LIKE $${params.length} OR e."numeroFiche" ILIKE $${params.length} OR e.fiche->>'telephone' LIKE $${params.length})`,
      );
    }
    return { where: conds.join(' AND '), params };
  }

  private async tablesPresentes() {
    const r = await this.ds.query<{ t: string }[]>(
      `SELECT t FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL`,
      [TABLES_RANGEES],
    );
    return r.map((x) => x.t);
  }
}
