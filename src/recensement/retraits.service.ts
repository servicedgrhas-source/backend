import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';
import { etape, parcoursDe, RecensementService } from './recensement.service';
import { RapprochementRapportsService } from '../enrolement/rapprochement-rapports.service';
import type { EtapeStatut } from '../entities';

/**
 * Base des retraits (DG, 23/11/2026 : « les retraits ne doivent plus apparaître parmi les
 * effectifs… ils auront leur base, on peut la consulter ; on ne les supprime pas, il y a encore des
 * contrôles à faire »).
 *
 * Volontaires et communautaires qui ne sont pas payés en bourse : sortis du registre (retirés par
 * la DDEPPSA, doublons), en double d'un boursier qui a déjà sa fiche, ou absents du registre. La
 * fiche n'est ni supprimée ni déplacée : elle est marquée (`retrait`), garde son numéro, son
 * historique et ses liens (nominations, rapports), et ne compte plus dans les effectifs, les listes
 * ni les statistiques. Réintégrer efface la marque.
 *
 * Gardés dans la base (comptés), même non payés en bourse, parce qu'un signe dit qu'ils sont réels :
 * une nomination, un matricule solde, ou un passage par le contrôle du recensement.
 */
export const MOTIFS_RETRAIT: Record<string, string> = {
  RETIRE_DDEPPSA: 'Sorti de la bourse : retiré par la DDEPPSA',
  DOUBLON_REGISTRE: 'Sorti de la bourse : en double dans le registre',
  SORTI_AUTRE: 'Sorti de la bourse (autre motif)',
  DOUBLON_BOURSIER: 'En double d’un boursier qui a déjà sa fiche',
  ABSENT_REGISTRE: 'Absent du registre de la bourse (pas payé en bourse)',
};

/**
 * Une fiche de volontaire ou de communautaire qui double la fiche d'une inscription EN POSTE au
 * registre (même nom, même naissance) : supprimée, ses informations rejoignent la fiche du registre
 * (DG, 30/11/2026 : « on supprime le doublon qui est hors, pas celui du registre » ; « les doublons
 * probables, on les fusionne sans état d'âme »). La fiche absorbée est hors registre, ou liée à une
 * inscription sortie du registre comme doublon.
 */
const DOUBLE_DE_B = `b.id <> a.id AND b."volontaireId" IS NOT NULL AND b.retrait IS NULL
     AND b."nomNormalise" = a."nomNormalise" AND b."dateNaissance" = a."dateNaissance"
     AND EXISTS (SELECT 1 FROM volontaire vb WHERE vb.id = b."volontaireId" AND vb.statut <> 'SORTI')
     AND (a."volontaireId" IS NULL OR EXISTS (
       SELECT 1 FROM volontaire va WHERE va.id = a."volontaireId" AND va.statut = 'SORTI' AND va."motifSortie" = 'DOUBLON'))`;
const DOUBLON_DU_REGISTRE = `EXISTS (SELECT 1 FROM agent_recense b WHERE ${DOUBLE_DE_B})`;
export const DOUBLONS_FICHE_REGISTRE = 'DOUBLON_FICHE_REGISTRE';

/**
 * Les doublons cachés dans la base des retraits (01/12/2026 : « MOUSSIENGO Daila Padol » 1986 en poste,
 * « MOUSSIENGO DAILA PADOLVI YRIEL » 1996 en retrait : même téléphone, même école) : une fiche de
 * volontaire ou de communautaire en retrait (hors registre, ou d'une inscription sortie comme doublon)
 * qui est la même personne qu'une fiche active d'une inscription en poste :
 * - même téléphone, même nom de famille, et même jour et mois de naissance ou mêmes deux premiers noms
 *   (deux frères ou sœurs peuvent partager un téléphone et un nom) ;
 * - ou même nom de famille, même jour et mois de naissance, et un nom qui commence comme l'autre.
 */
const TEL = `nullif(right(regexp_replace(coalesce(x.donnees->>'TELEPHONE_1', x.telephone, ''), '\\D', '', 'g'), 9), '')`;
const NOMS = `x."nomNormalise" AS nn, split_part(x."nomNormalise", ' ', 1) AS n1,
              split_part(x."nomNormalise", ' ', 1) || ' ' || split_part(x."nomNormalise", ' ', 2) AS n2,
              to_char(x."dateNaissance", 'MMDD') AS md, ${TEL} AS t`;
const DOUBLONS_PROBABLES = `
  WITH a AS (SELECT x.id, ${NOMS} FROM agent_recense x LEFT JOIN volontaire va ON va.id = x."volontaireId"
              WHERE x.retrait IS NOT NULL AND x.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
                AND (x."volontaireId" IS NULL OR (va.statut = 'SORTI' AND va."motifSortie" = 'DOUBLON'))),
       b AS (SELECT x.id, ${NOMS} FROM agent_recense x JOIN volontaire vb ON vb.id = x."volontaireId" AND vb.statut <> 'SORTI'
              WHERE x.retrait IS NULL)
  SELECT DISTINCT ON (hors) hors, registre FROM (
    SELECT a.id AS hors, b.id AS registre, 1 AS rang FROM a JOIN b ON b.t = a.t AND b.n1 = a.n1
     WHERE length(a.t) >= 8 AND (b.md = a.md OR b.n2 = a.n2)
    UNION ALL
    SELECT a.id, b.id, 0 FROM a JOIN b ON b.n1 = a.n1 AND b.md = a.md
     WHERE position(b.nn in a.nn) = 1 OR position(a.nn in b.nn) = 1
  ) p WHERE hors <> registre ORDER BY hors, rang, registre`;

/** Le motif de chaque fiche candidate (volontaire ou communautaire non payé en bourse). */
const CANDIDATS = `
  SELECT a.id,
         CASE
           WHEN v.id IS NOT NULL AND v."motifSortie" = 'RETIRE_DDEPPSA' THEN 'RETIRE_DDEPPSA'
           WHEN v.id IS NOT NULL AND v."motifSortie" = 'DOUBLON' THEN 'DOUBLON_REGISTRE'
           WHEN v.id IS NOT NULL THEN 'SORTI_AUTRE'
           WHEN EXISTS (SELECT 1 FROM volontaire r
                         WHERE r."nomNormalise" = a."nomNormalise"
                           AND EXISTS (SELECT 1 FROM agent_recense x WHERE x."volontaireId" = r.id AND x.id <> a.id))
             THEN 'DOUBLON_BOURSIER'
           ELSE 'ABSENT_REGISTRE'
         END AS motif,
         EXISTS (SELECT 1 FROM nomination n WHERE n."agentId" = a.id) AS nomination,
         coalesce(nullif(trim(a.matricule), ''), nullif(trim(a.donnees->>'MATRICULE_SOLDE'), '')) IS NOT NULL AS matricule,
         a.contentieux IS NOT NULL AS recensement
    FROM agent_recense a
    LEFT JOIN volontaire v ON v.id = a."volontaireId"
   WHERE a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
     AND a.retrait IS NULL
     AND (a."volontaireId" IS NULL OR v.statut = 'SORTI')
     -- (les doublons d'une fiche du registre sont supprimés, pas mis en retrait)
     AND NOT ${DOUBLON_DU_REGISTRE}`;

/**
 * L'opération longue en cours (01/12/2026 : 413 fusions = 3 min 30 ; l'hébergeur coupe une demande
 * après ~100 s, la page tournait sans fin) : lancée en arrière-plan, la page suit son avancement.
 */
let operation: {
  quoi: 'RETRAITS' | 'STATUTS' | 'MEMES_PERSONNES' | 'SUPPRESSION';
  debut: number;
  fin?: number;
  resultat?: unknown;
  erreur?: string;
} | null = null;

@Injectable()
export class RetraitsService {
  constructor(
    private readonly ds: DataSource,
    private readonly journal: JournalService,
    private readonly rec: RecensementService,
    private readonly rapports: RapprochementRapportsService,
  ) {}

  /**
   * Les doublons et la fiche du registre qu'ils doublent (une paire par doublon). Un doublon déjà mis
   * dans la base des retraits est aussi fusionné : c'est la même personne (30/11/2026 : les 14 fiches
   * d'inscriptions sorties comme doublon, retirées avant que la fusion ne les prenne).
   */
  private async doublons() {
    const [sures, probables] = await Promise.all([
      this.ds.query<{ hors: number; registre: number }[]>(
        `SELECT DISTINCT ON (a.id) a.id AS hors, b.id AS registre
           FROM agent_recense a
           JOIN agent_recense b ON ${DOUBLE_DE_B}
          WHERE a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
          ORDER BY a.id, b.id`,
      ),
      // Les doublons cachés dans la base des retraits (01/12/2026)
      this.ds.query<{ hors: number; registre: number }[]>(DOUBLONS_PROBABLES),
    ]);
    // Une fiche fusionnée une seule fois ; une fiche gardée n'est jamais elle-même absorbée
    const vus = new Set(sures.map((x) => x.hors));
    const r = [...sures, ...probables.filter((x) => !vus.has(x.hors))];
    const absorbees = new Set(r.map((x) => x.hors));
    return r.filter((x) => !absorbees.has(x.registre));
  }

  /** Ce qui partirait dans la base des retraits, groupe par groupe, et ce qui reste gardé. */
  async apercu() {
    const lignes = await this.ds.query<
      {
        motif: string;
        garde: boolean;
        nomination: number;
        matricule: number;
        recensement: number;
        n: number;
      }[]
    >(
      `SELECT motif, (nomination OR matricule OR recensement) AS garde,
              count(*) FILTER (WHERE nomination)::int AS nomination,
              count(*) FILTER (WHERE matricule)::int AS matricule,
              count(*) FILTER (WHERE recensement)::int AS recensement,
              count(*)::int AS n
         FROM (${CANDIDATS}) c GROUP BY 1, 2`,
    );
    const groupes = Object.entries(MOTIFS_RETRAIT)
      .map(([code, libelle]) => ({
        code,
        libelle,
        aRetirer: lignes
          .filter((l) => l.motif === code && !l.garde)
          .reduce((s, l) => s + l.n, 0),
        gardes: lignes
          .filter((l) => l.motif === code && l.garde)
          .reduce((s, l) => s + l.n, 0),
      }))
      .filter((g) => g.aRetirer || g.gardes);
    const gardes = lignes.filter((l) => l.garde);
    const [{ deja }] = await this.ds.query<{ deja: number }[]>(
      `SELECT count(*)::int AS deja FROM agent_recense WHERE retrait IS NOT NULL`,
    );
    return {
      doublons: (await this.doublons()).length,
      groupes,
      aRetirer: groupes.reduce((s, g) => s + g.aRetirer, 0),
      gardes: {
        total: gardes.reduce((s, l) => s + l.n, 0),
        nomination: gardes.reduce((s, l) => s + l.nomination, 0),
        matricule: gardes.reduce((s, l) => s + l.matricule, 0),
        recensement: gardes.reduce((s, l) => s + l.recensement, 0),
      },
      dejaRetires: deja,
    };
  }

  /**
   * Supprimer les doublons d'une fiche du registre (fusionnés dans celle-ci), puis mettre en retrait
   * les groupes choisis (fiches non gardées).
   */
  /** Lance en arrière-plan une opération qui peut durer plusieurs minutes. */
  lancer(
    quoi: 'RETRAITS' | 'STATUTS' | 'MEMES_PERSONNES' | 'SUPPRESSION',
    travail: () => Promise<unknown>,
  ) {
    if (operation && !operation.fin)
      throw new BadRequestException(
        'Une opération est déjà en cours : attendez qu’elle finisse.',
      );
    const op: NonNullable<typeof operation> = { quoi, debut: Date.now() };
    operation = op;
    travail()
      .then((r) => (op.resultat = r))
      .catch((e: Error) => (op.erreur = e.message))
      .finally(() => (op.fin = Date.now()));
    return { lance: true };
  }

  /** Où en est l'opération lancée (la page la relit toutes les 3 secondes). */
  etatOperation() {
    if (!operation) return { enCours: false };
    const { quoi, debut, fin, resultat, erreur } = operation;
    return {
      quoi,
      enCours: !fin,
      depuis: Math.round(((fin ?? Date.now()) - debut) / 1000),
      resultat: resultat ?? null,
      erreur: erreur ?? null,
    };
  }

  /** Mise en retrait (et fusion des doublons), en arrière-plan. */
  lancerRetraits(u: UtilisateurConnecte, motifs: string[]) {
    if (
      !motifs.some((m) => m in MOTIFS_RETRAIT) &&
      !motifs.includes(DOUBLONS_FICHE_REGISTRE)
    )
      throw new BadRequestException('Choisissez au moins un groupe à retirer.');
    return this.lancer('RETRAITS', () => this.appliquer(u, motifs));
  }

  /**
   * Supprimer définitivement toutes les fiches de la base des retraits (DGRHAS, 02/12/2026 : « elles
   * posent énormément de problèmes »). Au 02/12 : 7 208 fiches, sans matricule, pièce, nomination ni
   * demande. Ce qui les citait est nettoyé : historique des modifications, suivi (présence, horaires,
   * évaluations, carrière), constats du terrain ; les lignes des états nominatifs qui les proposaient
   * sont détachées puis rapprochées de nouveau. Les inscriptions du registre qui leur étaient liées
   * (sorties : retirées par la DDEPPSA, doublons) restent au registre, sans fiche : la liaison ne
   * recrée pas de fiche pour une inscription sortie (sauf « Recruté à la Fonction Publique »).
   */
  lancerSuppression(u: UtilisateurConnecte) {
    return this.lancer('SUPPRESSION', () => this.supprimerTout(u));
  }

  async supprimerTout(u: UtilisateurConnecte) {
    const ids = (
      await this.ds.query<{ id: number }[]>(
        `SELECT id FROM agent_recense WHERE retrait IS NOT NULL`,
      )
    ).map((x) => x.id);
    if (!ids.length)
      throw new BadRequestException('La base des retraits est déjà vide.');
    const lignesEtats = await this.ds.query<
      { id: number; rapportId: number }[]
    >(
      `SELECT id, "rapportId" FROM ligne_rapport_personnel WHERE "agentId" = ANY($1)`,
      [ids],
    );
    const parMotif = await this.ds.query<{ motif: string; n: number }[]>(
      `SELECT coalesce(retrait->>'motif', '?') AS motif, count(*)::int AS n
         FROM agent_recense WHERE id = ANY($1) GROUP BY 1`,
      [ids],
    );
    await this.ds.transaction(async (m) => {
      for (const t of [
        'presence',
        'horaire_agent',
        'evaluation_agent',
        'evenement_carriere',
        'piece_recensement',
        'modification_recensement',
        'constat_agent',
        'signalement_terrain',
      ])
        await m.query(`DELETE FROM ${t} WHERE "agentId" = ANY($1)`, [ids]);
      // États nominatifs : la ligne ne propose plus de fiche ; elle est rapprochée de nouveau ensuite
      await m.query(
        `UPDATE ligne_rapport_personnel
            SET "agentId" = NULL, resultat = 'ABSENT',
                decision = CASE WHEN decision IN ('CONFIRME', 'AUTRE_FICHE') THEN NULL ELSE decision END
          WHERE "agentId" = ANY($1)`,
        [ids],
      );
      for (const [t, c] of [
        ['demande_mutation', 'agentId'],
        ['nomination', 'agentId'],
        ['agent', 'agentRecenseId'],
        ['structure', 'responsableId'],
      ])
        await m.query(`UPDATE ${t} SET "${c}" = NULL WHERE "${c}" = ANY($1)`, [
          ids,
        ]);
      await m.query(
        `DELETE FROM agent_recense WHERE id = ANY($1) AND retrait IS NOT NULL`,
        [ids],
      );
    });
    // Les lignes détachées retrouvent une fiche de la base, s'il y en a une
    const parRapport = new Map<number, number[]>();
    for (const l of lignesEtats)
      parRapport.set(l.rapportId, [
        ...(parRapport.get(l.rapportId) ?? []),
        l.id,
      ]);
    for (const [rapportId, lignes] of parRapport)
      await this.rapports.rapprocher(rapportId, lignes);
    await this.journal.log(u, 'RETRAITS_SUPPRIMES', 'agent_recense', null, {
      supprimees: ids.length,
      parMotif,
      lignesEtatsNominatifs: lignesEtats.length,
    });
    return { supprimees: ids.length, lignesEtats: lignesEtats.length };
  }

  /** Statuts alignés sur le registre, en arrière-plan. */
  lancerStatuts(u: UtilisateurConnecte) {
    return this.lancer('STATUTS', () => this.alignerStatuts(u));
  }

  async appliquer(u: UtilisateurConnecte, motifs: string[]) {
    const choisis = motifs.filter((m) => m in MOTIFS_RETRAIT);
    const fusionner = motifs.includes(DOUBLONS_FICHE_REGISTRE);
    if (!choisis.length && !fusionner)
      throw new BadRequestException('Choisissez au moins un groupe à retirer.');
    // La fiche du registre est gardée ; la fiche hors registre y est fusionnée puis supprimée
    let fusionnees = 0;
    if (fusionner)
      for (const d of await this.doublons()) {
        await this.rec.fusionner(u, d.registre, d.hors);
        fusionnees++;
      }
    if (!choisis.length) return { retires: 0, fusionnees };
    const r = await this.ds.query<unknown[]>(
      `UPDATE agent_recense a
          SET retrait = jsonb_build_object('motif', c.motif, 'le', now(), 'par', $2::text)
         FROM (${CANDIDATS}) c
        WHERE a.id = c.id AND c.motif = ANY($1)
          AND NOT (c.nomination OR c.matricule OR c.recensement)
        RETURNING a.id`,
      [choisis, u.nom],
    );
    const n = Array.isArray(r[0]) ? (r[0] as unknown[]).length : r.length;
    await this.journal.log(u, 'PERSONNEL_RETRAITS', 'agent_recense', null, {
      groupes: choisis,
      fiches: n,
      doublonsFusionnes: fusionnees,
    });
    return { retires: n, fusionnees };
  }

  /** La base des retraits : par groupe, avec recherche (100 par page). */
  async liste(f: {
    motif?: string;
    statut?: string;
    recherche?: string;
    page?: number;
  }) {
    const conds = ['a.retrait IS NOT NULL'];
    const params: unknown[] = [];
    if (f.motif && f.motif in MOTIFS_RETRAIT) {
      params.push(f.motif);
      conds.push(`a.retrait->>'motif' = $${params.length}`);
    }
    if (f.statut === 'VOLONTAIRE' || f.statut === 'COMMUNAUTAIRE') {
      params.push(f.statut);
      conds.push(`a.statut = $${params.length}`);
    }
    if (f.recherche?.trim()) {
      params.push(`%${f.recherche.trim().toUpperCase()}%`);
      conds.push(
        `(a."nomNormalise" LIKE $${params.length} OR a.matricule ILIKE $${params.length})`,
      );
    }
    const page = Math.max(1, Number(f.page) || 1);
    const where = conds.join(' AND ');
    const [lignes, [{ total }], compte] = await Promise.all([
      this.ds.query<unknown[]>(
        `SELECT a.id, a."nomComplet" AS nom, a.statut, to_char(a."dateNaissance", 'YYYY-MM-DD') AS naissance,
                a.retrait->>'motif' AS motif, a.retrait->>'le' AS le, a.retrait->>'par' AS par,
                d.nom AS departement, coalesce(s.nom, nullif(trim(a.donnees->>'LIEU_SERVICE'), '')) AS lieu
           FROM agent_recense a
           LEFT JOIN departement d ON d.id = a."departementId"
           LEFT JOIN structure s ON s.id = a."structureId"
          WHERE ${where}
          ORDER BY a."nomComplet" LIMIT 100 OFFSET ${(page - 1) * 100}`,
        params,
      ),
      this.ds.query<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM agent_recense a WHERE ${where}`,
        params,
      ),
      this.ds.query<{ motif: string; statut: string; n: number }[]>(
        `SELECT retrait->>'motif' AS motif, statut, count(*)::int AS n FROM agent_recense
          WHERE retrait IS NOT NULL GROUP BY 1, 2`,
      ),
    ]);
    return {
      total,
      page,
      lignes: (lignes as Record<string, unknown>[]).map((l) => ({
        ...l,
        motifLibelle: MOTIFS_RETRAIT[String(l.motif)] ?? String(l.motif),
      })),
      parMotif: Object.entries(MOTIFS_RETRAIT)
        .map(([code, libelle]) => ({
          code,
          libelle,
          n: compte
            .filter((c) => c.motif === code)
            .reduce((s, c) => s + c.n, 0),
        }))
        .filter((x) => x.n),
      parStatut: ['VOLONTAIRE', 'COMMUNAUTAIRE'].map((s) => ({
        statut: s,
        n: compte.filter((c) => c.statut === s).reduce((t, c) => t + c.n, 0),
      })),
      totalRetraits: compte.reduce((s, c) => s + c.n, 0),
    };
  }

  /** Réintégrer des fiches : elles reviennent dans la base et les effectifs. */
  /**
   * Les statuts à aligner sur le registre (DG, 30/11/2026) : une fiche liée à une inscription en
   * poste prend la population du registre (volontaire ou communautaire : c'est le registre qui paie) ;
   * un communautaire qui n'est pas en poste au registre et qui est resté compté (nomination,
   * matricule, contrôle) devient fonctionnaire ; un volontaire qui n'est pas dans la bourse devient
   * fonctionnaire dans tous les cas (DG, 02/12/2026 : le tableau de bord ne compte comme volontaires
   * que ceux de la bourse).
   */
  private aAligner() {
    return this.ds.query<
      {
        id: number;
        statut: string;
        parcours: EtapeStatut[] | null;
        vers: string;
        registre: boolean;
        horsBourse: boolean;
      }[]
    >(
      `SELECT a.id, a.statut, a.parcours,
              CASE WHEN v.statut = 'EN_POSTE' THEN v.population ELSE 'FONCTIONNAIRE' END AS vers,
              coalesce(v.statut = 'EN_POSTE', false) AS registre,
              (a.statut = 'VOLONTAIRE' AND (v.id IS NULL OR v.statut <> 'EN_POSTE')) AS "horsBourse"
         FROM agent_recense a LEFT JOIN volontaire v ON v.id = a."volontaireId"
        WHERE a.retrait IS NULL AND a.statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
          AND coalesce(a.contentieux->>'etat', 'CONFIRME') = 'CONFIRME'
          AND (
            (v.statut = 'EN_POSTE' AND v.population <> a.statut)
            -- (volontaires hors de la bourse : tous, DG 02/12/2026)
            OR (a.statut = 'VOLONTAIRE' AND (v.id IS NULL OR v.statut <> 'EN_POSTE'))
            -- (fonctionnaires : seulement les gardés, ceux que la mise en retrait laisse comptés)
            OR ((v.id IS NULL OR v.statut <> 'EN_POSTE')
                AND (EXISTS (SELECT 1 FROM nomination n WHERE n."agentId" = a.id)
                     OR coalesce(nullif(trim(a.matricule), ''), nullif(trim(a.donnees->>'MATRICULE_SOLDE'), '')) IS NOT NULL
                     OR a.contentieux IS NOT NULL)))`,
    );
  }

  /** Combien de fiches changeraient de statut, et vers quoi. */
  async apercuStatuts() {
    const l = await this.aAligner();
    const n = (f: (x: (typeof l)[number]) => boolean) => l.filter(f).length;
    return {
      versVolontaire: n((x) => x.registre && x.vers === 'VOLONTAIRE'),
      versCommunautaire: n((x) => x.registre && x.vers === 'COMMUNAUTAIRE'),
      versFonctionnaire: n((x) => !x.registre),
      volontairesHorsBourse: n((x) => x.horsBourse),
    };
  }

  /** Aligner les statuts (DG) : le parcours de chaque fiche garde le changement. */
  async alignerStatuts(u: UtilisateurConnecte) {
    const l = await this.aAligner();
    const jour = new Date().toISOString().slice(0, 10);
    await this.ds.transaction(async (m) => {
      for (const x of l) {
        const parcours = [
          ...parcoursDe({
            parcours: x.parcours ?? [],
            statut: x.statut,
          }),
          etape(
            x.vers,
            u.nom,
            jour,
            x.registre
              ? 'Statut aligné sur le registre des volontaires (bourse)'
              : x.horsBourse
                ? 'Volontaire hors de la bourse : fonctionnaire (DG, 02/12/2026)'
                : 'Pas en poste au registre, gardé (nomination, matricule ou contrôle) : fonctionnaire (DG, 30/11/2026)',
          ),
        ];
        await m.query(
          `UPDATE agent_recense SET statut = $2, parcours = $3::jsonb, "modifiePar" = $4 WHERE id = $1 AND statut = $5`,
          [x.id, x.vers, JSON.stringify(parcours), u.nom, x.statut],
        );
      }
    });
    // Rubriques attendues du nouveau statut (matricule, grade…) : manques recalculés
    if (l.length) await this.rec.reevaluer(l.map((x) => x.id));
    const res = {
      versVolontaire: l.filter((x) => x.registre && x.vers === 'VOLONTAIRE')
        .length,
      versCommunautaire: l.filter(
        (x) => x.registre && x.vers === 'COMMUNAUTAIRE',
      ).length,
      versFonctionnaire: l.filter((x) => !x.registre).length,
      volontairesHorsBourse: l.filter((x) => x.horsBourse).length,
    };
    await this.journal.log(
      u,
      'PERSONNEL_STATUTS_REGISTRE',
      'agent_recense',
      null,
      res,
    );
    return res;
  }

  async reintegrer(u: UtilisateurConnecte, ids: number[]) {
    const liste = ids.filter((x) => Number.isInteger(x)).slice(0, 20000);
    if (!liste.length)
      throw new BadRequestException('Cochez au moins une fiche à réintégrer.');
    const r = await this.ds.query<unknown[]>(
      `UPDATE agent_recense SET retrait = NULL WHERE id = ANY($1) AND retrait IS NOT NULL RETURNING id`,
      [liste],
    );
    const n = Array.isArray(r[0]) ? (r[0] as unknown[]).length : r.length;
    await this.journal.log(
      u,
      'PERSONNEL_REINTEGRATION',
      'agent_recense',
      null,
      {
        fiches: n,
      },
    );
    return { reintegres: n };
  }
}
