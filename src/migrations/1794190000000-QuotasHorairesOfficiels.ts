import { MigrationInterface, QueryRunner } from 'typeorm';
import { normaliser } from '../common/texte';

/**
 * 12/12/2026 : quotas horaires officiels dans le référentiel (Référentiels › Quotas horaires).
 * Primaire : Livre-programme du primaire (répartition des masses horaires, cycles d'éveil et de
 * fixation) ; collège et lycée : « MASSES HORAIRES ET COEFFICIENTS AU SECONDAIRE.xlsx ». Les
 * matières du primaire nommées par le programme et absentes sont créées. Pour chaque niveau, ses
 * lignes sont remplacées (une matière qui n'y figure plus est désactivée, jamais effacée), sauf si
 * quelqu'un a déjà enregistré ce niveau à la main (journal QUOTA_HORAIRE_MODIFIE) : il est gardé.
 */
const NOUVELLES_MATIERES: [string, string][] = [
  ['LECC_PRI', 'Lecture compréhension'],
  ['LECM_PRI', 'Lecture communication'],
  ['JLEC_PRI', 'Jeux de lecture'],
  ['VOC_PRI', 'Vocabulaire'],
  ['CONJ_PRI', 'Conjugaison'],
  ['MATHS_PRI', 'Mathématiques'],
  ['HIST_PRI', 'Histoire'],
  ['GEOG_PRI', 'Géographie'],
  ['ST_PRI', 'Sciences et technologie'],
  ['IP_PRI', 'Initiation à la production'],
  ['EVF_PRI', 'Éducation à la vie familiale'],
  ['ECMP_PRI', 'Éducation civique, morale et éducation pour la paix'],
];

/** [cycle, niveau, [[matière, minutes par semaine, coefficient?]]] */
const QUOTAS: [string, string, [string, number, number?][]][] = [
  [
    'PRIMAIRE',
    'CP1',
    [
      ['AOE_PRI', 80],
      ['POE_PRI', 40],
      ['LEC-PRI', 600],
      ['LNG_PRI', 400],
      ['ECR_PRI', 100],
      ['MATHS_PRI', 250],
      ['EDUS_PRI', 30],
      ['EPS_PRI', 30],
      ['ART_PRI', 30],
      ['MSQ_PRI', 30],
      ['ECMP_PRI', 30],
    ],
  ],
  [
    'PRIMAIRE',
    'CP2',
    [
      ['AOE_PRI', 80],
      ['POE_PRI', 40],
      ['LEC-PRI', 600],
      ['LNG_PRI', 400],
      ['ECR_PRI', 100],
      ['MATHS_PRI', 250],
      ['EDUS_PRI', 30],
      ['EPS_PRI', 30],
      ['ART_PRI', 30],
      ['MSQ_PRI', 30],
      ['ECMP_PRI', 30],
    ],
  ],
  [
    'PRIMAIRE',
    'CPU',
    [
      ['AOE_PRI', 80],
      ['POE_PRI', 40],
      ['LEC-PRI', 600],
      ['LNG_PRI', 400],
      ['ECR_PRI', 100],
      ['MATHS_PRI', 250],
      ['EDUS_PRI', 30],
      ['EPS_PRI', 30],
      ['ART_PRI', 30],
      ['MSQ_PRI', 30],
      ['ECMP_PRI', 30],
    ],
  ],
  [
    'PRIMAIRE',
    'CE1',
    [
      ['AOE_PRI', 80],
      ['POE_PRI', 60],
      ['LECC_PRI', 180],
      ['LECM_PRI', 150],
      ['ECR_PRI', 30],
      ['EOR_PRI', 30],
      ['EEC_PRI', 60],
      ['GRM_PRI', 60],
      ['JLEC_PRI', 20],
      ['ORTG_PRI', 60],
      ['ORT_PRI', 60],
      ['VOC_PRI', 60],
      ['CONJ_PRI', 60],
      ['DOS_PRI', 30],
      ['MATHS_PRI', 300],
      ['EDUS_PRI', 35],
      ['EPS_PRI', 60],
      ['ART_PRI', 60],
      ['MSQ_PRI', 60],
      ['ECMP_PRI', 60],
    ],
  ],
  [
    'PRIMAIRE',
    'CE2',
    [
      ['LECC_PRI', 180],
      ['LECM_PRI', 120],
      ['ECR_PRI', 40],
      ['EOR_PRI', 30],
      ['EEC_PRI', 30],
      ['GRM_PRI', 60],
      ['JLEC_PRI', 20],
      ['ORTG_PRI', 30],
      ['ORT_PRI', 30],
      ['VOC_PRI', 60],
      ['CONJ_PRI', 50],
      ['DOS_PRI', 30],
      ['MATHS_PRI', 300],
      ['HIST_PRI', 60],
      ['GEOG_PRI', 60],
      ['ST_PRI', 100],
      ['EDUS_PRI', 30],
      ['IP_PRI', 90],
      ['EVF_PRI', 60],
      ['EPS_PRI', 60],
      ['ECMP_PRI', 60],
      ['ART_PRI', 60],
      ['MSQ_PRI', 60],
    ],
  ],
  [
    'PRIMAIRE',
    'CM1',
    [
      ['LECC_PRI', 180],
      ['LECM_PRI', 30],
      ['ECR_PRI', 20],
      ['EOR_PRI', 30],
      ['EEC_PRI', 60],
      ['GRM_PRI', 80],
      ['JLEC_PRI', 40],
      ['ORTG_PRI', 30],
      ['ORT_PRI', 30],
      ['VOC_PRI', 60],
      ['CONJ_PRI', 30],
      ['DOS_PRI', 30],
      ['MATHS_PRI', 300],
      ['HIST_PRI', 80],
      ['GEOG_PRI', 80],
      ['ST_PRI', 120],
      ['EDUS_PRI', 30],
      ['IP_PRI', 90],
      ['EVF_PRI', 60],
      ['EPS_PRI', 60],
      ['ECMP_PRI', 60],
      ['ART_PRI', 45],
      ['MSQ_PRI', 54],
    ],
  ],
  [
    'PRIMAIRE',
    'CM2',
    [
      ['LECC_PRI', 180],
      ['LECM_PRI', 30],
      ['ECR_PRI', 20],
      ['EOR_PRI', 30],
      ['EEC_PRI', 60],
      ['GRM_PRI', 80],
      ['JLEC_PRI', 40],
      ['ORTG_PRI', 30],
      ['ORT_PRI', 30],
      ['VOC_PRI', 60],
      ['CONJ_PRI', 30],
      ['DOS_PRI', 30],
      ['MATHS_PRI', 300],
      ['HIST_PRI', 80],
      ['GEOG_PRI', 80],
      ['ST_PRI', 120],
      ['EDUS_PRI', 30],
      ['IP_PRI', 90],
      ['EVF_PRI', 60],
      ['EPS_PRI', 60],
      ['ECMP_PRI', 60],
      ['ART_PRI', 45],
      ['MSQ_PRI', 54],
    ],
  ],
  [
    'COLLEGE',
    '6EME',
    [
      ['FR_COL', 480, 2],
      ['ANG_COL', 240, 2],
      ['HG_COL', 180, 2],
      ['MATHS_COL', 300, 2],
      ['PC_COL', 120, 2],
      ['SVT_COL', 120, 2],
      ['MUS_COL', 60, 2],
      ['ART-COL', 60, 2],
      ['EPS_COL', 120, 2],
    ],
  ],
  [
    'COLLEGE',
    '5EME',
    [
      ['FR_COL', 420, 2],
      ['ANG_COL', 240, 2],
      ['HG_COL', 180, 2],
      ['MATHS_COL', 300, 2],
      ['PC_COL', 120, 2],
      ['SVT_COL', 120, 2],
      ['MUS_COL', 60, 2],
      ['ART-COL', 60, 2],
      ['EPS_COL', 120, 2],
    ],
  ],
  [
    'COLLEGE',
    '4EME',
    [
      ['FR_COL', 360, 2],
      ['ANG_COL', 240, 2],
      ['HG_COL', 180, 2],
      ['MATHS_COL', 300, 2],
      ['PC_COL', 240, 2],
      ['SVT_COL', 120, 2],
      ['MUS_COL', 60, 2],
      ['ART-COL', 60, 2],
      ['EPS_COL', 120, 2],
    ],
  ],
  [
    'COLLEGE',
    '3EME',
    [
      ['FR_COL', 360],
      ['ANG_COL', 240, 2],
      ['HG_COL', 180, 2],
      ['MATHS_COL', 300, 4],
      ['PC_COL', 360, 2],
      ['SVT_COL', 120, 2],
      ['EPS_COL', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '2NDE A2',
    [
      ['FR_LYC', 300, 4],
      ['ANG_LYC', 240, 4],
      ['HG_LYC', 240, 4],
      ['PHILO_LYC', 120, 2],
      ['LVE_LYCÉE', 180, 3],
      ['MATHS_LYC', 180, 2],
      ['PC_LYC', 120],
      ['SVT_LYC', 120, 2],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '2NDE A4',
    [
      ['FR_LYC', 300, 4],
      ['ANG_LYC', 240, 4],
      ['HG_LYC', 240, 4],
      ['PHILO_LYC', 120, 2],
      ['LVE_LYCÉE', 180, 3],
      ['MATHS_LYC', 180, 2],
      ['PC_LYC', 120],
      ['SVT_LYC', 120, 2],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '2NDE C',
    [
      ['FR_LYC', 120, 3],
      ['ANG_LYC', 180, 2],
      ['HG_LYC', 120, 2],
      ['PHILO_LYC', 120, 2],
      ['MATHS_LYC', 360, 5],
      ['PC_LYC', 360, 5],
      ['SVT_LYC', 240, 4],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '1ÈRE A2',
    [
      ['FR_LYC', 360, 4],
      ['ANG_LYC', 240, 3],
      ['HG_LYC', 240, 3],
      ['PHILO_LYC', 240, 4],
      ['LVE_LYCÉE', 240, 3],
      ['MATHS_LYC', 120, 2],
      ['SVT_LYC', 120, 2],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '1ÈRE A4',
    [
      ['FR_LYC', 360, 4],
      ['ANG_LYC', 240, 3],
      ['HG_LYC', 240, 3],
      ['PHILO_LYC', 240, 4],
      ['LVE_LYCÉE', 240, 3],
      ['MATHS_LYC', 120, 2],
      ['SVT_LYC', 120, 2],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '1ÈRE C',
    [
      ['FR_LYC', 180, 3],
      ['ANG_LYC', 180, 2],
      ['HG_LYC', 180, 2],
      ['PHILO_LYC', 120, 2],
      ['MATHS_LYC', 420, 5],
      ['PC_LYC', 360, 5],
      ['SVT_LYC', 240, 4],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    '1ÈRE D',
    [
      ['FR_LYC', 180, 3],
      ['ANG_LYC', 180, 2],
      ['HG_LYC', 180, 2],
      ['PHILO_LYC', 120, 2],
      ['MATHS_LYC', 300, 4],
      ['PC_LYC', 360, 5],
      ['SVT_LYC', 360, 5],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    'TA2',
    [
      ['FR_LYC', 360, 5],
      ['ANG_LYC', 300, 4],
      ['HG_LYC', 300, 3],
      ['PHILO_LYC', 360, 5],
      ['LVE_LYCÉE', 240, 3],
      ['MATHS_LYC', 120, 3],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    'TA4',
    [
      ['FR_LYC', 360, 5],
      ['ANG_LYC', 300, 4],
      ['HG_LYC', 300, 3],
      ['PHILO_LYC', 360, 5],
      ['LVE_LYCÉE', 240, 3],
      ['MATHS_LYC', 120, 3],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    'TC',
    [
      ['FR_LYC', 180, 3],
      ['ANG_LYC', 120, 3],
      ['HG_LYC', 180, 3],
      ['PHILO_LYC', 180, 3],
      ['MATHS_LYC', 540, 5],
      ['PC_LYC', 300, 5],
      ['SVT_LYC', 180, 4],
      ['EPS_LYC', 120, 2],
    ],
  ],
  [
    'LYCEE',
    'TD',
    [
      ['FR_LYC', 180, 3],
      ['ANG_LYC', 120, 3],
      ['HG_LYC', 180, 3],
      ['PHILO_LYC', 180, 3],
      ['MATHS_LYC', 360, 4],
      ['PC_LYC', 300, 5],
      ['SVT_LYC', 360, 5],
      ['EPS_LYC', 120, 2],
    ],
  ],
];

export class QuotasHorairesOfficiels1794190000000 implements MigrationInterface {
  name = 'QuotasHorairesOfficiels1794190000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [code, libelle] of NOUVELLES_MATIERES)
      await q.query(
        `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
         SELECT 'MATIERE', $1::varchar, $2::varchar, $3::varchar, 'PRIMAIRE', $4::jsonb, true, 0, 'PROGRAMME_OFFICIEL'
          WHERE NOT EXISTS (SELECT 1 FROM "referentiel" WHERE "type" = 'MATIERE' AND "code" = $1::varchar)`,
        [
          code,
          libelle,
          normaliser(libelle),
          JSON.stringify({
            type: 'Générale',
            description: `${libelle} (programme du primaire)`,
            specialiste: false,
          }),
        ],
      );
    const refs = (await q.query(
      `SELECT "type", "code", "libelle", "parent" FROM "referentiel" WHERE "type" IN ('NIVEAU', 'MATIERE')`,
    )) as {
      type: string;
      code: string;
      libelle: string;
      parent: string;
    }[];
    const libelle = (type: string, parent: string, code: string) =>
      refs.find(
        (r) => r.type === type && r.parent === parent && r.code === code,
      )?.libelle;
    for (const [cycle, niveau, lignes] of QUOTAS) {
      const nomNiveau = libelle('NIVEAU', cycle, niveau);
      if (!nomNiveau) continue;
      const saisi = (await q.query(
        `SELECT 1 FROM "journal" WHERE "action" = 'QUOTA_HORAIRE_MODIFIE' AND "entiteId" = $1 LIMIT 1`,
        [`${cycle}|${niveau}`],
      )) as unknown[];
      if (saisi.length) continue;
      const codes = lignes.map(([m]) =>
        `${niveau}|${m}`.toUpperCase().slice(0, 60),
      );
      // Les matières qui ne sont plus au programme de ce niveau
      await q.query(
        `UPDATE "referentiel" SET "actif" = false, "modifieLe" = now()
          WHERE "type" = 'PROGRAMME' AND "parent" = $1 AND "donnees"->>'niveau' = $2 AND "actif" AND NOT ("code" = ANY($3))`,
        [cycle, niveau, codes],
      );
      for (const [i, [matiere, minutes, coefficient]] of lignes.entries()) {
        const nomMatiere = libelle('MATIERE', cycle, matiere);
        if (!nomMatiere) continue;
        const lib = `${nomNiveau} · ${nomMatiere}`;
        const donnees = JSON.stringify({
          niveau,
          matiere,
          heures: Math.round((minutes / 60) * 10000) / 10000,
          coefficient: coefficient ?? null,
        });
        const ex = (await q.query(
          `SELECT "id" FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "code" = $1`,
          [codes[i]],
        )) as { id: number }[];
        if (ex.length)
          await q.query(
            `UPDATE "referentiel" SET "libelle" = $2, "libelleNormalise" = $3, "parent" = $4, "donnees" = "donnees" || $5::jsonb,
                    "actif" = true, "source" = 'PROGRAMME_OFFICIEL', "modifieLe" = now()
              WHERE "id" = $1`,
            [ex[0].id, lib, normaliser(lib), cycle, donnees],
          );
        else
          await q.query(
            `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
             VALUES ('PROGRAMME', $1, $2, $3, $4, $5::jsonb, true, 0, 'PROGRAMME_OFFICIEL')`,
            [codes[i], lib, normaliser(lib), cycle, donnees],
          );
      }
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire : les quotas se corrigent dans Référentiels › Quotas horaires
  }
}
