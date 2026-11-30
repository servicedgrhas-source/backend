import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L'organigramme complété d'après les arrêtés envoyés par le DG (30/11/2026, dossier « DECRET ET
 * ARRETE ») :
 * - arrêté 8271/MEPSA-CAB (2018) : services et bureaux de la DGRHAS (secrétariat de direction, DRSC,
 *   DFC, DAAF, DCDD) ; les bureaux « intitulé à compléter » prennent leur nom officiel ;
 * - arrêté du cabinet (2021) : bureaux des services des directions rattachées au cabinet (examens et
 *   concours, systèmes d'information et de communication, coopération, agrément et contrôle des
 *   établissements privés, lutte contre la fraude, patrimoine et équipement).
 * Les décrets (2017-514 à 518, 2018-399) et l'arrêté 15351 (DDEPPSA) étaient déjà appliqués
 * (migration OrganigrammeTextesOfficiels). Rien n'est ajouté deux fois (même nom sous le même parent) ;
 * un parent absent est passé. L'ancien nom d'un bureau renommé reste reconnu (anciensNoms).
 */

/** Sigle, nom, type. */
type Noeud = [string, string, string];

/** Parent (sigles possibles), structures à ajouter, types permis du parent, sigles permis de son propre parent. */
const AJOUTS: [string[], Noeud[], string[]?, string[]?][] = [
  // DGRHAS : arrêté 8271/MEPSA-CAB (services et bureaux)
  [
    ['SD-DGRHAS'],
    [
      ['SD-DGRHAS-BC', 'Bureau du courrier', 'BUREAU_DGRHAS'],
      ['SD-DGRHAS-BE', 'Bureau des études', 'BUREAU_DGRHAS'],
      ['SD-DGRHAS-BRP', 'Bureau des relations publiques', 'BUREAU_DGRHAS'],
    ],
  ],
  [
    ['SSC'],
    [
      [
        'SSC-BIAP',
        'Bureau du suivi des carrières des instituteurs adjoints et autres enseignants du préscolaire',
        'BUREAU_DGRHAS',
      ],
      [
        'SSC-BI1',
        'Bureau du suivi des carrières des instituteurs I : de A à L',
        'BUREAU_DGRHAS',
      ],
      [
        'SSC-BI2',
        'Bureau du suivi des carrières des instituteurs II : de M à N',
        'BUREAU_DGRHAS',
      ],
      [
        'SSC-BI3',
        'Bureau du suivi des carrières des instituteurs III : de O à Z',
        'BUREAU_DGRHAS',
      ],
      [
        'SSC-BPCL',
        'Bureau du suivi des carrières des professeurs des collèges et des lycées',
        'BUREAU_DGRHAS',
      ],
      [
        'SSC-BPAT',
        'Bureau du suivi des carrières des personnels administratifs et techniques',
        'BUREAU_DGRHAS',
      ],
      ['SSC-BC', 'Bureau du contentieux', 'BUREAU_DGRHAS'],
    ],
    ['SERVICE_DGRHAS'],
    ['DRSC'],
  ],
  [
    ['SSS'],
    [
      [
        'SSS-BSDF',
        'Bureau du suivi du déroulement de la formation',
        'BUREAU_DGRHAS',
      ],
    ],
    ['SERVICE_DGRHAS'],
    ['DFC'],
  ],
  [
    ['DFC-SFP'],
    [
      [
        'DFC-SFP-BFP',
        'Bureau de la formation et du perfectionnement',
        'BUREAU_DGRHAS',
      ],
      [
        'DFC-SFP-BEPF',
        'Bureau de l’élaboration des plans de formation',
        'BUREAU_DGRHAS',
      ],
    ],
    ['SERVICE_DGRHAS'],
  ],
  [
    ['SAARH'],
    [['SAARH-BAA', 'Bureau des affaires administratives', 'BUREAU_DGRHAS']],
    ['SERVICE_DGRHAS'],
    ['DAAF'],
  ],
  [
    ['SFM'],
    [
      ['SFM-BF', 'Bureau des finances', 'BUREAU_DGRHAS'],
      ['SFM-BM', 'Bureau du matériel', 'BUREAU_DGRHAS'],
    ],
    ['SERVICE_DGRHAS'],
    ['DAAF'],
  ],
  [
    ['DAAF-SAD'],
    [
      ['DAAF-SAD-BA', 'Bureau des archives', 'BUREAU_DGRHAS'],
      ['DAAF-SAD-BD', 'Bureau de la documentation', 'BUREAU_DGRHAS'],
    ],
    ['SERVICE_DGRHAS'],
  ],
  [
    ['DCDD-SCRH'],
    [
      [
        'DCDD-SCRH-BAS',
        'Bureau des analyses et des synthèses',
        'BUREAU_DGRHAS',
      ],
      ['DCDD-SCRH-BR', 'Bureau de la recherche', 'BUREAU_DGRHAS'],
    ],
    ['SERVICE_DGRHAS'],
  ],
  [
    ['DCDD-SCAS'],
    [
      [
        'DCDD-SCAS-BCS',
        'Bureau de la coordination et du suivi',
        'BUREAU_DGRHAS',
      ],
      ['DCDD-SCAS-BC', 'Bureau de la centralisation', 'BUREAU_DGRHAS'],
    ],
    ['SERVICE_DGRHAS'],
  ],
  // Directions rattachées au cabinet : arrêté du cabinet (2021), services et bureaux
  [
    ['SBAC'],
    [
      ['SBAC-BL', 'Bureau du baccalauréat des séries littéraires', 'BUREAU'],
      ['SBAC-BS', 'Bureau du baccalauréat des séries scientifiques', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DEC'],
  ],
  [
    ['SBEPC'],
    [
      [
        'SBEPC-BU',
        'Bureau du brevet d’études du premier cycle des zones urbaines',
        'BUREAU',
      ],
      [
        'SBEPC-BR',
        'Bureau du brevet d’études du premier cycle des zones rurales',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DEC'],
  ],
  [
    ['SCEPEC'],
    [
      [
        'SCEPEC-BCEPE',
        'Bureau du certificat d’études primaires élémentaires',
        'BUREAU',
      ],
      ['SCEPEC-BC', 'Bureau des concours', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DEC'],
  ],
  [
    ['DEC-SD'],
    [
      ['DEC-SD-BCD', 'Bureau de collecte et de distribution', 'BUREAU'],
      ['DEC-SD-BETA', 'Bureau d’édition des titres d’admission', 'BUREAU'],
      [
        'DEC-SD-BCBEPC',
        'Bureau du contrôle, de l’authentification et du contentieux des titres d’admission au brevet d’études du premier cycle',
        'BUREAU',
      ],
      [
        'DEC-SD-BCBAC',
        'Bureau du contrôle, de l’authentification et du contentieux des titres d’admission au baccalauréat',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DEC'],
  ],
  [
    ['DEC-SFM'],
    [
      ['DEC-SFM-BF', 'Bureau des finances', 'BUREAU'],
      ['DEC-SFM-BM', 'Bureau du matériel', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DEC'],
  ],
  [
    ['SA'],
    [
      [
        'SA-BEDI',
        'Bureau des études, de développement et d’intégration',
        'BUREAU',
      ],
      [
        'SA-BESIEC',
        'Bureau d’exploitation du système d’information des examens et concours',
        'BUREAU',
      ],
      [
        'SA-BESIGE',
        'Bureau d’exploitation du système d’information de gestion de l’éducation',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DSIC'],
  ],
  [
    ['SISU'],
    [
      ['SISU-BMI', 'Bureau de la maintenance des infrastructures', 'BUREAU'],
      [
        'SISU-BFSU',
        'Bureau de la formation et du soutien aux utilisateurs',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DSIC'],
  ],
  [
    ['SPDDI'],
    [
      ['SPDDI-BPI', 'Bureau de la production de l’information', 'BUREAU'],
      [
        'SPDDI-BADI',
        'Bureau des archives et de la diffusion de l’information',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DSIC'],
  ],
  [
    ['DSIC-SFM'],
    [
      ['DSIC-SFM-BF', 'Bureau des finances', 'BUREAU'],
      ['DSIC-SFM-BM', 'Bureau du matériel', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DSIC'],
  ],
  [
    ['SCB'],
    [
      ['SCB-BAAMO', 'Bureau Afrique, Asie et Moyen-Orient', 'BUREAU'],
      [
        'SCB-BEA',
        'Bureau Europe, Amérique et suivi du personnel de l’assistance technique',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DCOOP'],
  ],
  [
    ['SCM'],
    [
      [
        'SCM-BNUF',
        'Bureau de la coopération avec les organismes du système des Nations unies et de la Francophonie',
        'BUREAU',
      ],
      [
        'SCM-BORS',
        'Bureau de la coopération avec les organisations régionales, sous-régionales, organisations non gouvernementales et fondations',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DCOOP'],
  ],
  [
    ['SCD'],
    [
      [
        'SCD-BU',
        'Bureau de la coopération décentralisée en zones urbaines',
        'BUREAU',
      ],
      [
        'SCD-BR',
        'Bureau de la coopération décentralisée en zones rurales',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DCOOP'],
  ],
  [
    ['SAS'],
    [
      ['SAS-BA', 'Bureau de l’agrément', 'BUREAU'],
      ['SAS-BS', 'Bureau des statistiques', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DACEPEG'],
  ],
  [
    ['SC'],
    [
      ['SC-BCAP', 'Bureau du contrôle administratif et pédagogique', 'BUREAU'],
      ['SC-BC', 'Bureau du contentieux', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DACEPEG'],
  ],
  [
    ['SGRNC'],
    [
      [
        'SGRNC-BIA',
        'Bureau de l’identification et de l’analyse des risques de non-conformité',
        'BUREAU',
      ],
      [
        'SGRNC-BSE',
        'Bureau du suivi et de l’évaluation des risques de non-conformité',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DLCFMS'],
  ],
  [
    ['DLCFMS-SGRI'],
    [
      [
        'SGRI-BIA',
        'Bureau de l’identification et de l’analyse des risques informatiques',
        'BUREAU',
      ],
      [
        'SGRI-BSE',
        'Bureau du suivi et de l’évaluation des risques informatiques',
        'BUREAU',
      ],
    ],
    ['SERVICE'],
    ['DLCFMS'],
  ],
  [
    ['SJC'],
    [
      ['SJC-BAJ', 'Bureau des affaires juridiques', 'BUREAU'],
      ['SJC-BC', 'Bureau du contentieux', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DLCFMS'],
  ],
  [
    ['SPE'],
    [
      [
        'SPE-BGPE',
        'Bureau de la gestion du patrimoine et de l’équipement',
        'BUREAU',
      ],
      ['SPE-BS', 'Bureau des statistiques', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DPE'],
  ],
  [
    ['SAJC'],
    [
      [
        'SAJC-BAJC',
        'Bureau des affaires juridiques et du contentieux',
        'BUREAU',
      ],
      ['SAJC-BD', 'Bureau de la documentation', 'BUREAU'],
    ],
    ['SERVICE'],
    ['DPE'],
  ],
];

/** Noms provisoires → noms officiels : [sigle, type, nom officiel]. */
const RENOMMAGES: [string, string, string][] = [
  // Bureaux de la DGRHAS « intitulé à compléter » : leur nom dans l'arrêté 8271
  ['BF', 'BUREAU_DGRHAS', 'Bureau du fichier des personnels'],
  ['BR', 'BUREAU_DGRHAS', 'Bureau du contrôle et du recensement physique'],
  ['BRS', 'BUREAU_DGRHAS', 'Bureau des recrutements et du suivi'],
  ['BMP', 'BUREAU_DGRHAS', 'Bureau du mouvement des personnels'],
  [
    'BPIPCS',
    'BUREAU_DGRHAS',
    'Bureau des primes, indemnités et prises en charge en solde',
  ],
  [
    'BSCIP',
    'BUREAU_DGRHAS',
    'Bureau du suivi des carrières des instituteurs principaux',
  ],
  [
    'BAMSFS',
    'BUREAU_DGRHAS',
    'Bureau des attestations de mise en stage et de fin de stage',
  ],
  ['BRH', 'BUREAU_DGRHAS', 'Bureau des ressources humaines'],
  ['SR', 'SERVICE_DGRHAS', 'Service des recrutements'],
  ['SSC', 'SERVICE_DGRHAS', 'Service du suivi des carrières'],
];

export class OrganigrammeArretesDG1793880000000 implements MigrationInterface {
  name = 'OrganigrammeArretesDG1793880000000';

  public async up(q: QueryRunner): Promise<void> {
    let ajoutes = 0;
    for (const [sigles, noeuds, types, sous] of AJOUTS) {
      const [p] = (await q.query(
        `SELECT id FROM structure WHERE "departementId" IS NULL AND type <> 'ETABLISSEMENT' AND sigle = ANY($1)
            AND ($2::text[] IS NULL OR type = ANY($2))
            AND ($3::text[] IS NULL OR "parentId" IN (SELECT id FROM structure WHERE sigle = ANY($3)))
          ORDER BY array_position($1::text[], sigle) LIMIT 1`,
        [sigles, types ?? null, sous ?? null],
      )) as { id: number }[];
      if (!p) continue;
      // Rangés dans l'ordre de l'arrêté, après ce qui existe sous ce parent
      const [{ n }] = (await q.query(
        `SELECT coalesce(max(ordre), 0)::int AS n FROM structure WHERE "parentId" = $1`,
        [p.id],
      )) as { n: number }[];
      for (const [i, [sigle, nom, type]] of noeuds.entries()) {
        const [deja] = (await q.query(
          `SELECT id FROM structure WHERE "parentId" = $1 AND lower(nom) = lower($2) LIMIT 1`,
          [p.id, nom],
        )) as { id: number }[];
        if (deja) continue;
        await q.query(
          `INSERT INTO structure (type, nom, sigle, "parentId", "departementId", ordre)
           VALUES ($1, $2, $3, $4, NULL, $5)`,
          [type, nom, sigle, p.id, n + 1 + i],
        );
        ajoutes++;
      }
    }
    for (const [sigle, type, nom] of RENOMMAGES)
      await q.query(
        `UPDATE structure
            SET "anciensNoms" = CASE WHEN "anciensNoms" ? nom THEN "anciensNoms" ELSE "anciensNoms" || to_jsonb(nom) END,
                nom = $3
          WHERE sigle = $1 AND type = $2 AND "departementId" IS NULL AND nom <> $3`,
        [sigle, type, nom],
      );
    console.log(
      `Organigramme : ${ajoutes} bureau(x) ajouté(s) d’après les arrêtés envoyés par le DG`,
    );
  }

  public async down(): Promise<void> {
    // Des agents peuvent avoir été rattachés aux nouveaux bureaux : rien n'est retiré d'office
  }
}
