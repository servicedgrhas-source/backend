import { MigrationInterface, QueryRunner } from 'typeorm';
import { normaliser } from '../common/texte';

/**
 * Quotas horaires de l'alphabétisation et de la rescolarisation (26/12/2026), d'après le « Cadre
 * indicatif des niveaux, disciplines et masses horaires des centres d'alphabétisation, de
 * rescolarisation et de post-alphabétisation » (DGAENF, Brazzaville, 21/08/2026).
 *
 * Le texte donne, pour chaque niveau, UNE masse horaire par semaine et la liste de ses disciplines,
 * sans heures par discipline : la masse et les jours de cours vont sur le niveau, les disciplines
 * sont « enseignées », sans heures. Rien n'est réparti à la place de la DGAENF.
 *
 * Post-alphabétisation : les heures du texte sont déjà celles du système, sauf au niveau VII (3e),
 * où il manquait Dessin (1 h) et Musique (1 h).
 *
 * Un niveau qui a déjà des lignes (ou déjà enregistré à la main) n'est pas touché ; une base sans
 * ces niveaux non plus.
 */

const FR = 'Français';
const MA = 'Mathématiques';

/** [code, libellé, fait partie de, type si elle est à créer] dans l'ordre du texte. */
const MATIERES: Record<string, [string, string, string?, string?][]> = {
  ALPHABETISATION: [
    ['EOR_ALPHA', 'Expression Orale', FR],
    ['EEC_ALPHA', 'Expression Ecrite', FR],
    ['LEC_ALPHA', 'Lecture', FR],
    ['ECR_ALPHA', 'Ecriture', FR],
    ['ORT_ALPHA', 'Orthographe d’usage', FR, 'Générale'],
    ['ORTG_ALPHA', 'Orthographe Grammaticale', FR, 'Générale'],
    ['GRM_ALPHA', 'Grammaire', FR, 'Générale'],
    ['CONJ_ALPHA', 'Conjugaison', FR],
    ['VOC_ALPHA', 'Vocabulaire', FR],
    ['EDUC_ALPHA', 'Education Civique'],
    ['EDUM_ALPHA', 'Education Morale'],
    ['EPP_ALPHA', 'Education Pour la Paix'],
    ['TOP_ALPHA', 'Topologie', MA],
    ['GEO_ALPHA', 'Géométrie', MA],
    ['MES_ALPHA', 'Mesure', MA],
    ['NUM_ALPHA', 'Numération', MA],
    ['OPE_ALPHA', 'Opération', MA],
    ['PROP_ALPHA', 'Proportionnalité', MA, 'Générale'],
    ['PROB_ALPHA', 'Problème', MA],
    ['IP_ALPHA', 'Initiation à la Production'],
    ['EDUS_ALPHA', 'Education Pour la Santé'],
    ['EVF_ALPHA', 'Education à la vie familiale'],
    ['HG_ALPHA', 'Histoire-Géographie'],
    ['SVT_ALPHA', 'S.V.T.'],
  ],
  RESCOLARISATION: [
    ['EOR_RESCO', 'Expression Orale', FR, 'Générale'],
    ['EEC_RESCO', 'Expression Ecrite', FR, 'Générale'],
    ['LEC_RESCO', 'Lecture', FR],
    ['LANG_RESCO', 'Langage', FR],
    ['EC_RESCO', 'Ecriture-Copie', FR],
    ['ORT_RESCO', 'Orthographe d’usage', FR, 'Générale'],
    ['ORTG_RESCO', 'Orthographe Grammaticale', FR, 'Générale'],
    ['GRM_RESCO', 'Grammaire', FR, 'Générale'],
    ['CONJ_RESCO', 'Conjugaison', FR, 'Générale'],
    ['VOC_RESCO', 'Vocabulaire', FR, 'Générale'],
    ['EDUC_RESCO', 'Education Civique'],
    ['EDUM_RESCO', 'Education Morale'],
    ['EPP_RESCO', 'Education Pour la Paix'],
    ['TOP_RESCO', 'Topologie', MA],
    ['PROP_RESCO', 'Proportionnalité', MA, 'Générale'],
    ['GEO_RESCO', 'Géométrie', MA],
    ['MES_RESCO', 'Mesure', MA],
    ['NUM_RESCO', 'Numération', MA],
    ['OP_RESCO', 'Opération', MA],
    ['PBM_RESCO', 'Problème', MA],
    ['IP_RESCO', 'Initiation à la Production'],
    ['EDUS_RESCO', 'Education Pour la Santé'],
    ['ART_RESCO', 'Education Artistique', undefined, 'Beaux-Arts'],
    ['EVF_RESCO', 'Education à la Vie Familiale'],
    ['EPS_RESCO', 'E.P.S.'],
    ['SP_RESCO', 'Sciences Physiques'],
    ['HG_RESCO', 'Histoire-Géographie'],
    ['SVT_RESCO', 'S.V.T.'],
    ['TEC_RESCO', 'Technologie'],
  ],
};

const ALPHA_16H = {
  masseHoraire: 16,
  horaire: '4 jours de cours, de 17 heures à 20 heures',
};
const RESCO_25H = {
  masseHoraire: 25,
  horaire: '5 jours de cours, de 8 heures à 12 heures',
};
/** Rescolarisation : les niveaux II et III ont les mêmes disciplines dans le texte. */
const RESCO_CE_CM =
  'EOR EEC LEC ORT ORTG GRM CONJ VOC EDUC EDUM EPP TOP PROP GEO MES NUM OP PBM IP EDUS ART EVF EPS SP HG SVT TEC';

/** Chaque niveau : sa masse horaire, et ses disciplines dans l'ordre du texte. */
const NIVEAUX: {
  cycle: string;
  code: string;
  classes: string;
  donnees: { masseHoraire: number; horaire: string };
  disciplines: string;
}[] = [
  {
    cycle: 'ALPHABETISATION',
    code: 'N I-ALPHA',
    classes: 'CP1 et CP2',
    donnees: ALPHA_16H,
    disciplines:
      'LEC EOR ECR CONJ VOC EDUC EDUM EPP TOP GEO MES NUM OPE PROB EDUS EVF',
  },
  {
    cycle: 'ALPHABETISATION',
    code: 'N II-ALPHA',
    classes: 'CE1 et CE2',
    donnees: ALPHA_16H,
    disciplines:
      'EOR EEC LEC ORT ORTG GRM CONJ VOC EDUC EDUM EPP TOP GEO MES NUM OPE PROB IP EVF',
  },
  {
    cycle: 'ALPHABETISATION',
    code: 'NIII-ALPHA',
    classes: 'CM1 et CM2',
    donnees: ALPHA_16H,
    disciplines:
      'EOR EEC LEC ORT ORTG GRM CONJ VOC EDUC EDUM EPP TOP GEO MES NUM OPE PROP PROB IP EVF HG SVT',
  },
  {
    cycle: 'RESCOLARISATION',
    code: 'N I-RESCO',
    classes: 'CP1 et CP2',
    donnees: RESCO_25H,
    disciplines:
      'LEC LANG EC EDUC EDUM EPP TOP GEO MES NUM OP PBM EDUS ART EPS',
  },
  {
    cycle: 'RESCOLARISATION',
    code: 'N II-RESCO',
    classes: 'CE1 et CE2',
    donnees: RESCO_25H,
    disciplines: RESCO_CE_CM,
  },
  {
    cycle: 'RESCOLARISATION',
    code: 'N III-RESC',
    classes: 'CM1 et CM2',
    donnees: RESCO_25H,
    disciplines: RESCO_CE_CM,
  },
];

export class QuotasAlphabetisationRescolarisation1794430000000 implements MigrationInterface {
  name = 'QuotasAlphabetisationRescolarisation1794430000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [cycle, matieres] of Object.entries(MATIERES)) {
      const niveaux = (await q.query(
        `SELECT 1 FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = $1 AND "code" = ANY($2)`,
        [cycle, NIVEAUX.filter((n) => n.cycle === cycle).map((n) => n.code)],
      )) as unknown[];
      if (!niveaux.length) continue;
      await this.matieres(q, cycle, matieres);
      for (const n of NIVEAUX.filter((x) => x.cycle === cycle))
        await this.niveau(q, n, matieres);
    }
    // « Quota par défaut » du cycle : 25 h dans le texte, l'ancien système disait 16
    await q.query(
      `UPDATE "referentiel" SET "donnees" = "donnees" || '{"quotaDefaut": 25}'::jsonb, "modifieLe" = now()
        WHERE "type" = 'CYCLE' AND "code" = 'RESCOLARISATION' AND "donnees"->>'quotaDefaut' = '16'`,
    );
    await this.dessinEtMusique(q);
  }

  /** Les disciplines du cycle : celles qui manquent sont créées, toutes sont rangées comme le texte. */
  private async matieres(
    q: QueryRunner,
    cycle: string,
    matieres: [string, string, string?, string?][],
  ) {
    const nomCycle =
      cycle === 'ALPHABETISATION'
        ? 'en Alphabétisation'
        : 'à la Rescolarisation';
    for (const [i, [code, libelle, groupe, type]] of matieres.entries()) {
      await q.query(
        `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
         SELECT 'MATIERE', $1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::jsonb, true, $6::int, 'PROGRAMME_OFFICIEL'
          WHERE NOT EXISTS (SELECT 1 FROM "referentiel" WHERE "type" = 'MATIERE' AND "code" = $1::varchar)`,
        [
          code,
          libelle,
          normaliser(libelle),
          cycle,
          JSON.stringify({
            type: type ?? 'Générale',
            description: `${libelle} ${nomCycle}`,
            specialiste: false,
          }),
          i + 1,
        ],
      );
      await q.query(
        `UPDATE "referentiel" SET "ordre" = $1, "donnees" = "donnees" || $2::jsonb, "modifieLe" = now()
          WHERE "type" = 'MATIERE' AND "code" = $3 AND "parent" = $4`,
        [i + 1, JSON.stringify(groupe ? { groupe } : {}), code, cycle],
      );
    }
    // « Numérisation » : la discipline s'appelle « Numération » (texte, et sa propre description)
    await q.query(
      `UPDATE "referentiel" SET "libelle" = 'Numération', "libelleNormalise" = $1, "modifieLe" = now()
        WHERE "type" = 'MATIERE' AND "code" = 'NUM_ALPHA' AND "libelle" = 'Numérisation'`,
      [normaliser('Numération')],
    );
  }

  private async niveau(
    q: QueryRunner,
    n: (typeof NIVEAUX)[number],
    matieres: [string, string, string?, string?][],
  ) {
    const [niveau] = (await q.query(
      `SELECT "id", "libelle", "donnees" FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = $1 AND "code" = $2`,
      [n.cycle, n.code],
    )) as {
      id: number;
      libelle: string;
      donnees: Record<string, unknown>;
    }[];
    if (!niveau) return;
    const deja = (await q.query(
      `SELECT 1 FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = $1 AND "donnees"->>'niveau' = $2
       UNION ALL
       SELECT 1 FROM "journal" WHERE "action" = 'QUOTA_HORAIRE_MODIFIE' AND "entiteId" = $3
       LIMIT 1`,
      [n.cycle, n.code, `${n.cycle}|${n.code}`],
    )) as unknown[];
    if (deja.length || niveau.donnees?.masseHoraire) return;
    // « Premier Niveau Alphabétisation (CP) » → « (CP1 et CP2) », comme dans le texte
    const description =
      typeof niveau.donnees?.description === 'string'
        ? niveau.donnees.description.replace(/\((CP|CE|CM)\)/, `(${n.classes})`)
        : n.classes;
    await q.query(
      `UPDATE "referentiel" SET "donnees" = "donnees" || $1::jsonb, "modifieLe" = now() WHERE "id" = $2`,
      [JSON.stringify({ ...n.donnees, description }), niveau.id],
    );
    const suffixe = n.cycle === 'ALPHABETISATION' ? 'ALPHA' : 'RESCO';
    for (const [i, court] of n.disciplines.split(' ').entries()) {
      const matiere = `${court}_${suffixe}`;
      const nom = matieres.find(([code]) => code === matiere)?.[1];
      if (!nom) throw new Error(`Discipline inconnue : ${matiere}`);
      await this.ligne(q, {
        cycle: n.cycle,
        niveau: n.code,
        nomNiveau: niveau.libelle,
        matiere,
        nomMatiere: nom,
        heures: null,
        coefficient: null,
        ordre: i + 1,
      });
    }
  }

  /** Post-alphabétisation, niveau VII (3e) : Dessin 1 h et Musique 1 h, comme aux trois autres niveaux. */
  private async dessinEtMusique(q: QueryRunner) {
    const cycle = 'POST-ALPHA S1';
    const code = 'N VII-P_A';
    const [niveau] = (await q.query(
      `SELECT "libelle" FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = $1 AND "code" = $2`,
      [cycle, code],
    )) as { libelle: string }[];
    if (!niveau) return;
    const matieres = (await q.query(
      `SELECT "code", "libelle" FROM "referentiel" WHERE "type" = 'MATIERE' AND "parent" = $1 AND "code" IN ('ART_PAI', 'MSQ_PAI')`,
      [cycle],
    )) as { code: string; libelle: string }[];
    for (const m of matieres)
      await this.ligne(q, {
        cycle,
        niveau: code,
        nomNiveau: niveau.libelle,
        matiere: m.code,
        nomMatiere: m.libelle,
        heures: 1,
        coefficient: null,
        ordre: 0,
      });
  }

  /** Une ligne du quota horaire ; déjà là (même retirée à la main) : elle n'est pas touchée. */
  private async ligne(
    q: QueryRunner,
    l: {
      cycle: string;
      niveau: string;
      nomNiveau: string;
      matiere: string;
      nomMatiere: string;
      heures: number | null;
      coefficient: number | null;
      ordre: number;
    },
  ) {
    const libelle = `${l.nomNiveau} · ${l.nomMatiere}`;
    await q.query(
      `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
       SELECT 'PROGRAMME', $1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::jsonb, true, $6::int, 'PROGRAMME_OFFICIEL'
        WHERE NOT EXISTS (SELECT 1 FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "code" = $1::varchar)`,
      [
        `${l.niveau}|${l.matiere}`.toUpperCase().slice(0, 60),
        libelle,
        normaliser(libelle),
        l.cycle,
        JSON.stringify({
          niveau: l.niveau,
          matiere: l.matiere,
          heures: l.heures,
          coefficient: l.coefficient,
        }),
        l.ordre,
      ],
    );
  }

  public async down(): Promise<void> {
    // Rien à défaire automatiquement : les quotas se corrigent dans Référentiels › Quotas horaires
  }
}
