import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L'organigramme complété d'après les textes officiels (29/11/2026) :
 * - décret 2017-514 (organisation du ministère) et décrets 2017-515 à 2017-518 (DGES, DGEB, DGRHAS,
 *   DGAENF) : les services des directions ;
 * - décret 2018-399 et arrêté 9646 du 17/10/2018 : divisions, sections et bureaux de l'inspection
 *   générale ;
 * - arrêté 15188 du 3/10/2013 : services et bureaux de la DGEB ;
 * - arrêté 15351 du 11/07/2024 : secrétariat et 13 services de chaque DDEPPSA.
 * Rien n'est ajouté deux fois (même nom sous la même structure) ; une structure parente absente est
 * passée. Quelques noms provisoires (« intitulé à compléter ») prennent leur nom officiel ; l'ancien
 * nom reste reconnu (anciensNoms).
 * Hiérarchie : direction → service → bureau ; inspection générale : inspection → division → section.
 */

/** [sigles possibles du parent], sigle, nom, type ; les enfants suivent. */
type Noeud = [string, string, string, Noeud[]?];

const SERVICE = 'SERVICE';
const BUREAU = 'BUREAU';
const SERVICE_DGRHAS = 'SERVICE_DGRHAS';

const bureauxDaaf = (p: string): Noeud[] => [
  [
    `${p}-SAARH`,
    'Service des affaires administratives et des ressources humaines',
    SERVICE,
  ],
  [`${p}-SFM`, 'Service des finances et du matériel', SERVICE],
  [`${p}-SAD`, 'Service des archives et de la documentation', SERVICE],
];

/** Parent (sigles possibles : en ligne d'abord, puis la base d'essai) → structures à ajouter. */
const AJOUTS: [string[], Noeud[], string[]?][] = [
  // Cabinet : direction de la lutte contre la fraude (décret 2017-514, art. 15)
  [
    ['DLCFMS'],
    [
      [
        'DLCFMS-SGRI',
        'Service de la gestion des risques informatiques',
        SERVICE,
      ],
    ],
  ],
  // DGEB (décret 2017-516 ; arrêté 15188 du 3/10/2013)
  [
    ['SD-DGEB', 'DGEB-SD'],
    [
      ['DGEB-BCAD', 'Bureau du courrier arrivée et départ', BUREAU],
      [
        'DGEB-BCPP',
        'Bureau de la coordination, de la planification et de la programmation des activités de la direction générale',
        BUREAU,
      ],
      [
        'DGEB-BSR',
        'Bureau de la saisie et de la reprographie des documents administratifs',
        BUREAU,
      ],
    ],
  ],
  ...(['DEDP', 'DENP'] as const).map((d): [string[], Noeud[]] => [
    [d],
    [
      [
        `${d}-SP`,
        'Service pédagogique',
        SERVICE,
        [
          [`${d}-SP-BEF`, 'Bureau de l’encadrement et de la formation', BUREAU],
          [
            `${d}-SP-BASD`,
            'Bureau des analyses et synthèses des documents',
            BUREAU,
          ],
          [
            `${d}-SP-BERPE`,
            'Bureau des études, de la recherche et des projets éducatifs',
            BUREAU,
          ],
          ...(d === 'DENP'
            ? [
                [
                  `${d}-SP-BSS`,
                  'Bureau du suivi de la scolarité',
                  BUREAU,
                ] as Noeud,
              ]
            : []),
        ],
      ],
      [
        `${d}-SE`,
        'Service de l’évaluation',
        SERVICE,
        [
          [
            `${d}-SE-BSAPA`,
            'Bureau du suivi des activités pédagogiques et des apprentissages',
            BUREAU,
          ],
          [
            `${d}-SE-BSEPE`,
            'Bureau du suivi de l’exécution des programmes d’enseignement',
            BUREAU,
          ],
          [`${d}-SE-BS`, 'Bureau des statistiques', BUREAU],
        ],
      ],
    ],
  ]),
  [
    ['DAAF-DGEB', 'DGEB-DAAF'],
    [
      [
        'DAAF-DGEB-SAARH',
        'Service des affaires administratives et des ressources humaines',
        SERVICE,
        [
          ['DAAF-DGEB-BPC', 'Bureau du personnel et du contentieux', BUREAU],
          [
            'DAAF-DGEB-BSP',
            'Bureau des statistiques et de la planification',
            BUREAU,
          ],
        ],
      ],
      [
        'DAAF-DGEB-SFM',
        'Service des finances et du matériel',
        SERVICE,
        [
          ['DAAF-DGEB-BF', 'Bureau des finances', BUREAU],
          ['DAAF-DGEB-BM', 'Bureau du matériel', BUREAU],
        ],
      ],
      [
        'DAAF-DGEB-SAD',
        'Service des archives et de la documentation',
        SERVICE,
        [
          ['DAAF-DGEB-BA', 'Bureau des archives', BUREAU],
          ['DAAF-DGEB-BD', 'Bureau de la documentation', BUREAU],
        ],
      ],
    ],
  ],
  // DGES (décret 2017-515)
  ...(['DCEG', 'DLEG'] as const).map((d): [string[], Noeud[]] => [
    [d],
    [
      [`${d}-SP`, 'Service pédagogique', SERVICE],
      [`${d}-SE`, 'Service de l’évaluation', SERVICE],
    ],
  ]),
  [
    ['DOOS'],
    [
      [
        'DOOS-SOSS',
        'Service de l’orientation scolaire et de la scolarité',
        SERVICE,
      ],
      ['DOOS-SBAS', 'Service des bourses et aides scolaires', SERVICE],
      [
        'DOOS-SACS',
        'Service des activités culturelles et sportives, des loisirs et des activités productives',
        SERVICE,
      ],
      [
        'DOOS-SHAS',
        'Service de l’hygiène, de l’assainissement et du suivi sanitaire en milieu scolaire',
        SERVICE,
      ],
    ],
  ],
  [['DAAF-DGES', 'DGES-DAAF'], bureauxDaaf('DAAF-DGES')],
  // DGAENF (décret 2017-518)
  [
    ['DENFES'],
    [
      ['DENFES-SENF', 'Service de l’éducation non formelle', SERVICE],
      [
        'DENFES-SAPEQ',
        'Service de l’alphabétisation professionnalisante et de l’éducation qualifiante',
        SERVICE,
      ],
    ],
  ],
  [
    ['DAA'],
    [
      ['DAA-SA', 'Service de l’andragogie', SERVICE],
      ['DAA-SPLN', 'Service de la promotion des langues nationales', SERVICE],
    ],
  ],
  [['DAAF-DGAENF'], bureauxDaaf('DAAF-DGAENF')],
  // DGRHAS (décret 2017-517)
  [
    ['DFC'],
    [
      [
        'DFC-SFP',
        'Service de la formation et du perfectionnement',
        SERVICE_DGRHAS,
      ],
    ],
    ['DIRECTION_DGRHAS'],
  ],
  [
    ['DAAF'],
    [
      [
        'DAAF-SAD',
        'Service des archives et de la documentation',
        SERVICE_DGRHAS,
      ],
    ],
    ['DIRECTION_DGRHAS'],
  ],
  [
    ['DCDD'],
    [
      [
        'DCDD-SCRH',
        'Service de la coordination des ressources humaines',
        SERVICE_DGRHAS,
      ],
      [
        'DCDD-SCAS',
        'Service de la coordination de l’administration scolaire',
        SERVICE_DGRHAS,
      ],
    ],
    ['DIRECTION_DGRHAS'],
  ],
  // Inspection générale (décret 2018-399 ; arrêté 9646 du 17/10/2018)
  [
    ['SDIGEPSA'],
    [
      ['IGEPSA-BC', 'Bureau du courrier', BUREAU],
      ['IGEPSA-BE', 'Bureau des études', BUREAU],
      ['IGEPSA-BRP', 'Bureau des relations publiques', BUREAU],
    ],
  ],
  [
    ['IPA'],
    [
      [
        'IPA-DCP',
        'Division du contrôle pédagogique',
        SERVICE,
        [
          ['IPA-DCP-SCP', 'Section du contrôle pédagogique', BUREAU],
          ['IPA-DCP-SEP', 'Section de l’encadrement pédagogique', BUREAU],
        ],
      ],
      [
        'IPA-DCAENF',
        'Division du contrôle andragogique et de l’éducation non formelle',
        SERVICE,
        [
          [
            'IPA-DCAENF-SAEA',
            'Section de l’alphabétisation et de l’éducation des adultes',
            BUREAU,
          ],
          [
            'IPA-DCAENF-SREQ',
            'Section de la rescolarisation et de l’éducation qualifiante',
            BUREAU,
          ],
        ],
      ],
      [
        'IPA-DE',
        'Division de l’évaluation',
        SERVICE,
        [
          [
            'IPA-DE-SSERC',
            'Section du suivi et de l’évaluation des rapports, des curricula et des projets éducatifs',
            BUREAU,
          ],
          [
            'IPA-DE-SAERS',
            'Section de l’analyse et de l’évaluation des résultats scolaires',
            BUREAU,
          ],
        ],
      ],
    ],
  ],
  [
    ['IAFP'],
    [
      [
        'IAFP-DCA',
        'Division du contrôle administratif',
        SERVICE,
        [
          ['IAFP-DCA-SCA', 'Section du contrôle administratif', BUREAU],
          [
            'IAFP-DCA-SESE',
            'Section de l’étude, du suivi et de l’évaluation',
            BUREAU,
          ],
        ],
      ],
      [
        'IAFP-DCF',
        'Division du contrôle financier',
        SERVICE,
        [
          ['IAFP-DCF-SCF', 'Section du contrôle financier', BUREAU],
          [
            'IAFP-DCF-SESE',
            'Section de l’étude, du suivi et de l’évaluation',
            BUREAU,
          ],
        ],
      ],
      [
        'IAFP-DCP',
        'Division du contrôle du patrimoine',
        SERVICE,
        [
          ['IAFP-DCP-SCP', 'Section du contrôle du patrimoine', BUREAU],
          [
            'IAFP-DCP-SPPL',
            'Section de la préservation du patrimoine et des litiges',
            BUREAU,
          ],
        ],
      ],
    ],
  ],
  [
    ['DAAF-IGEPSA', 'IGEPSA-DAAF'],
    [
      [
        'DAAF-IGEPSA-SAARH',
        'Service des affaires administratives et des ressources humaines',
        SERVICE,
        [
          [
            'DAAF-IGEPSA-BAAPC',
            'Bureau des affaires administratives, du personnel et du contentieux',
            BUREAU,
          ],
          [
            'DAAF-IGEPSA-BSP',
            'Bureau des statistiques et de la planification',
            BUREAU,
          ],
        ],
      ],
      [
        'DAAF-IGEPSA-SFM',
        'Service des finances et du matériel',
        SERVICE,
        [
          ['DAAF-IGEPSA-BF', 'Bureau des finances', BUREAU],
          ['DAAF-IGEPSA-BM', 'Bureau du matériel', BUREAU],
        ],
      ],
      [
        'DAAF-IGEPSA-SAD',
        'Service des archives et de la documentation',
        SERVICE,
        [
          ['DAAF-IGEPSA-BA', 'Bureau des archives', BUREAU],
          ['DAAF-IGEPSA-BD', 'Bureau de la documentation', BUREAU],
        ],
      ],
    ],
  ],
];

/** Secrétariat et 13 services de chaque DDEPPSA (arrêté 15351 du 11/07/2024, art. 2 et 4). */
const SERVICES_DDEPPSA: [string, string][] = [
  ['SECR', 'Secrétariat de la direction départementale'],
  ['SPAA', 'Service du personnel et des affaires administratives'],
  ['SEPS', 'Service de l’enseignement préscolaire'],
  ['SEPR', 'Service de l’enseignement primaire'],
  ['SES', 'Service de l’enseignement secondaire'],
  ['SEP', 'Service des études et de la planification'],
  ['SOOS', 'Service de l’orientation et des œuvres scolaires'],
  ['SEC', 'Service des examens et concours'],
  ['SAENF', 'Service de l’alphabétisation et de l’éducation non formelle'],
  ['SPE', 'Service du patrimoine et de l’équipement'],
  ['SAS', 'Service de l’alimentation scolaire'],
  ['SEPEG', 'Service des établissements privés de l’enseignement général'],
  ['SI', 'Service informatique'],
  ['SFM', 'Service des finances et du matériel'],
];

/** Noms provisoires → noms officiels (l'ancien reste reconnu). */
const RENOMMAGES: [string, string, string][] = [
  // [sigle, type, nom officiel]
  [
    'ANTENNE PME',
    'ORGANISME_TUTELLE',
    'Antenne du Partenariat mondial pour l’éducation',
  ],
  [
    'SAARH',
    'SERVICE_DGRHAS',
    'Service des affaires administratives et des ressources humaines',
  ],
  ['SFM', 'SERVICE_DGRHAS', 'Service des finances et du matériel'],
  ['SSS', 'SERVICE_DGRHAS', 'Service du suivi des stages'],
];

export class OrganigrammeTextesOfficiels1793850000000 implements MigrationInterface {
  name = 'OrganigrammeTextesOfficiels1793850000000';

  public async up(q: QueryRunner): Promise<void> {
    let ajoutes = 0;
    /**
     * Les structures d'un parent, dans l'ordre du texte ; rien si le même nom y est déjà. Rangées
     * après ce qui existe sous ce parent ; sous une DDEPPSA, avant les inspections (rangs négatifs,
     * renumérotés 1, 2, 3… dès que le DG range à la main).
     */
    const ajouterSous = async (
      parentId: number,
      departementId: number | null,
      noeuds: Noeud[],
      avantLeReste = false,
    ) => {
      const [{ n }] = (await q.query(
        `SELECT coalesce(max(ordre), 0)::int AS n FROM structure WHERE "parentId" = $1`,
        [parentId],
      )) as { n: number }[];
      const base = avantLeReste ? -noeuds.length : n + 1;
      for (const [i, [sigle, nom, type, enfants]] of noeuds.entries()) {
        const [deja] = (await q.query(
          `SELECT id FROM structure WHERE "parentId" = $1 AND lower(nom) = lower($2) LIMIT 1`,
          [parentId, nom],
        )) as { id: number }[];
        let id = deja?.id;
        if (!id) {
          const [r] = (await q.query(
            `INSERT INTO structure (type, nom, sigle, "parentId", "departementId", ordre)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [type, nom, sigle, parentId, departementId, base + i],
          )) as { id: number }[];
          id = r.id;
          ajoutes++;
        }
        if (enfants?.length) await ajouterSous(id, departementId, enfants);
      }
    };
    for (const [sigles, noeuds, types] of AJOUTS) {
      const [p] = (await q.query(
        `SELECT id FROM structure WHERE "departementId" IS NULL AND type <> 'ETABLISSEMENT' AND sigle = ANY($1)
            AND ($2::text[] IS NULL OR type = ANY($2))
          ORDER BY array_position($1::text[], sigle) LIMIT 1`,
        [sigles, types ?? null],
      )) as { id: number }[];
      if (p) await ajouterSous(p.id, null, noeuds);
    }
    // Les services de chaque DDEPPSA (dans son département), avant ses inspections
    const dd = (await q.query(
      `SELECT id, "departementId", sigle FROM structure WHERE type = 'DDEPPSA'`,
    )) as { id: number; departementId: number | null; sigle: string }[];
    for (const d of dd) {
      const lieu = d.sigle.replace(/^DDEPPSA\s*/i, '').trim();
      await ajouterSous(
        d.id,
        d.departementId,
        SERVICES_DDEPPSA.map(([abr, nom]): Noeud => [
          `${abr} ${lieu}`.trim(),
          nom,
          SERVICE,
        ]),
        true,
      );
    }
    for (const [sigle, type, nom] of RENOMMAGES)
      await q.query(
        `UPDATE structure
            SET "anciensNoms" = CASE WHEN "anciensNoms" ? nom THEN "anciensNoms" ELSE "anciensNoms" || to_jsonb(nom) END,
                nom = $3
          WHERE sigle = $1 AND type = $2 AND "departementId" IS NULL AND nom <> $3`,
        [sigle, type, nom],
      );
    // Trace (journal des migrations de la console)
    console.log(
      `Organigramme : ${ajoutes} structure(s) ajoutée(s) d’après les textes officiels`,
    );
  }

  public async down(): Promise<void> {
    // Des agents peuvent avoir été rattachés aux nouvelles structures : rien n'est retiré d'office
  }
}
