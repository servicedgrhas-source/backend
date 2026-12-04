import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bureaux de la DGES et de la DGAENF, et ce qui manquait à l'IGEPSA, d'après les arrêtés envoyés
 * par le DG le 04/12/2026 (dossier « DECRET ET ARRETE/PEUT ETRE NOUVEAU » : « sers-toi des arrêtés,
 * pas des décrets ») :
 * - arrêté n° 8267/MEPSA-CAB du 21 septembre 2018 : services et bureaux de la DGES ;
 * - arrêté n° 8268/MEPSA-CAB du 21 septembre 2018 : services et bureaux de la DGAENF ;
 * - arrêté n° 9646/MEPSA-CAB du 17 octobre 2018 (IGEPSA) : le secrétariat (rang de chef de bureau)
 *   et le collège d'inspecteurs itinérants (rang de chef de service) de chacune des deux
 *   inspections, oubliés jusqu'ici.
 * Les services existaient déjà (décrets 2017-515 et 2017-518) : seuls leurs bureaux manquaient.
 * Rien n'est ajouté deux fois (même nom sous le même parent) ; un parent absent est passé.
 */

type Noeud = [string, string, string];

const SECRETARIAT = (p: string): Noeud[] => [
  [`${p}-BC`, 'Bureau du courrier', 'BUREAU'],
  [`${p}-BE`, 'Bureau des études', 'BUREAU'],
  [`${p}-BRP`, 'Bureau des relations publiques', 'BUREAU'],
];
const DAAF = (p: string): [string[], Noeud[]][] => [
  [
    [`${p}-SAARH`],
    [
      [`${p}-SAARH-BAA`, 'Bureau des affaires administratives', 'BUREAU'],
      [`${p}-SAARH-BRH`, 'Bureau des ressources humaines', 'BUREAU'],
    ],
  ],
  [
    [`${p}-SFM`],
    [
      [`${p}-SFM-BF`, 'Bureau des finances', 'BUREAU'],
      [`${p}-SFM-BM`, 'Bureau du matériel', 'BUREAU'],
    ],
  ],
  [
    [`${p}-SAD`],
    [
      [`${p}-SAD-BA`, 'Bureau des archives', 'BUREAU'],
      [`${p}-SAD-BD`, 'Bureau de la documentation', 'BUREAU'],
    ],
  ],
];
const PEDAGOGIQUE = (p: string): Noeud[] => [
  [
    `${p}-BEFP`,
    'Bureau de l’encadrement et de la formation pédagogique',
    'BUREAU',
  ],
  [`${p}-BASD`, 'Bureau des analyses et synthèses des documents', 'BUREAU'],
  [`${p}-BRPE`, 'Bureau de la recherche et des projets éducatifs', 'BUREAU'],
];

/** Parent (sigles possibles), structures à ajouter. */
const AJOUTS: [string[], Noeud[]][] = [
  // DGES : arrêté 8267
  [['SD-DGES'], SECRETARIAT('SD-DGES')],
  [['DCEG-SP'], PEDAGOGIQUE('DCEG-SP')],
  [
    ['DCEG-SE'],
    [
      [
        'DCEG-SE-BSAPA',
        'Bureau du suivi des activités pédagogiques et des apprentissages',
        'BUREAU',
      ],
      [
        'DCEG-SE-BSEP',
        'Bureau du suivi de l’exécution des programmes d’enseignement',
        'BUREAU',
      ],
      ['DCEG-SE-BS', 'Bureau des statistiques', 'BUREAU'],
    ],
  ],
  [['DLEG-SP'], PEDAGOGIQUE('DLEG-SP')],
  [
    ['DLEG-SE'],
    [
      ['DLEG-SE-BSAP', 'Bureau du suivi des activités pédagogiques', 'BUREAU'],
      [
        'DLEG-SE-BSEP',
        'Bureau du suivi de l’exécution des programmes d’enseignement',
        'BUREAU',
      ],
      ['DLEG-SE-BS', 'Bureau des statistiques', 'BUREAU'],
    ],
  ],
  [
    ['DOOS-SOSS'],
    [
      [
        'DOOS-SOSS-BDI',
        'Bureau de la documentation et de l’information',
        'BUREAU',
      ],
      [
        'DOOS-SOSS-BSEB',
        'Bureau du suivi de la scolarité à l’éducation de base et à l’éducation non formelle',
        'BUREAU',
      ],
      [
        'DOOS-SOSS-BOS1',
        'Bureau de l’orientation et du suivi de la scolarité au secondaire premier cycle',
        'BUREAU',
      ],
      [
        'DOOS-SOSS-BOS2',
        'Bureau de l’orientation et du suivi de la scolarité au secondaire deuxième cycle',
        'BUREAU',
      ],
    ],
  ],
  [
    ['DOOS-SBAS'],
    [
      [
        'DOOS-SBAS-BARB',
        'Bureau d’attribution et de renouvellement des bourses et des aides scolaires',
        'BUREAU',
      ],
      [
        'DOOS-SBAS-BGCB',
        'Bureau de la gestion comptable des bourses et des aides scolaires',
        'BUREAU',
      ],
      ['DOOS-SBAS-BC', 'Bureau du contentieux', 'BUREAU'],
    ],
  ],
  [
    ['DOOS-SACS'],
    [
      [
        'DOOS-SACS-BACA',
        'Bureau des activités culturelles et artistiques',
        'BUREAU',
      ],
      [
        'DOOS-SACS-BASL',
        'Bureau des activités sportives et des loisirs',
        'BUREAU',
      ],
      ['DOOS-SACS-BAP', 'Bureau des activités productives', 'BUREAU'],
    ],
  ],
  [
    ['DOOS-SHAS'],
    [
      ['DOOS-SHAS-BHA', 'Bureau de l’hygiène et de l’assainissement', 'BUREAU'],
      [
        'DOOS-SHAS-BSS',
        'Bureau du suivi sanitaire en milieu scolaire et des affaires sociales',
        'BUREAU',
      ],
    ],
  ],
  ...DAAF('DAAF-DGES'),
  // DGAENF : arrêté 8268
  [['SD-DGAENF'], SECRETARIAT('SD-DGAENF')],
  [
    ['DENFES-SENF'],
    [
      [
        'DENFES-SENF-BCMD',
        'Bureau des curricula et des matériels didactiques',
        'BUREAU',
      ],
      [
        'DENFES-SENF-BAEA',
        'Bureau d’appui à l’éducation des enfants autochtones et vulnérables',
        'BUREAU',
      ],
      [
        'DENFES-SENF-BRRS',
        'Bureau de rattrapage et de réinsertion scolaire',
        'BUREAU',
      ],
    ],
  ],
  [
    ['DENFES-SAPEQ'],
    [
      [
        'DENFES-SAPEQ-BAMD',
        'Bureau d’apprentissage et des moyens didactiques',
        'BUREAU',
      ],
      [
        'DENFES-SAPEQ-BAP',
        'Bureau de l’alphabétisation professionnalisante',
        'BUREAU',
      ],
      ['DENFES-SAPEQ-BAV', 'Bureau de l’audiovisuel', 'BUREAU'],
    ],
  ],
  [
    ['DAA-SA'],
    [
      [
        'DAA-SA-BDRA',
        'Bureau de développement des ressources en alphabétisation',
        'BUREAU',
      ],
      [
        'DAA-SA-BEAPA',
        'Bureau d’éducation des adultes et de post-alphabétisation',
        'BUREAU',
      ],
    ],
  ],
  [
    ['DAA-SPLN'],
    [
      [
        'DAA-SPLN-BALN',
        'Bureau d’alphabétisation en langues nationales',
        'BUREAU',
      ],
      [
        'DAA-SPLN-BPSLN',
        'Bureau des projets spécifiques en langues nationales et d’informations',
        'BUREAU',
      ],
    ],
  ],
  ...DAAF('DAAF-DGAENF'),
  // IGEPSA : arrêté 9646, le secrétariat et le collège d'inspecteurs itinérants de chaque inspection
  [
    ['IPA'],
    [
      [
        'IPA-SEC',
        'Secrétariat de l’inspection pédagogique et andragogique',
        'BUREAU',
      ],
      [
        'IPA-CII',
        'Collège d’inspecteurs itinérants (pédagogique et andragogique)',
        'SERVICE',
      ],
    ],
  ],
  [
    ['IAFP'],
    [
      [
        'IAFP-SEC',
        'Secrétariat de l’inspection administrative, financière et du patrimoine',
        'BUREAU',
      ],
      [
        'IAFP-CII',
        'Collège d’inspecteurs itinérants (administratif, financier et patrimoine)',
        'SERVICE',
      ],
    ],
  ],
];

export class OrganigrammeArretesDgesDgaenf1793940000000 implements MigrationInterface {
  name = 'OrganigrammeArretesDgesDgaenf1793940000000';

  public async up(q: QueryRunner): Promise<void> {
    let ajoutes = 0;
    for (const [sigles, noeuds] of AJOUTS) {
      const [p] = (await q.query(
        `SELECT id FROM structure WHERE "departementId" IS NULL AND type <> 'ETABLISSEMENT' AND sigle = ANY($1)
          ORDER BY array_position($1::text[], sigle) LIMIT 1`,
        [sigles],
      )) as { id: number }[];
      if (!p) continue;
      // Rangés dans l'ordre de l'arrêté, après ce qui existe sous ce parent
      const [{ n }] = (await q.query(
        `SELECT coalesce(max(ordre), 0)::int AS n FROM structure WHERE "parentId" = $1`,
        [p.id],
      )) as { n: number }[];
      for (const [i, [sigle, nom, type]] of noeuds.entries()) {
        const [deja] = (await q.query(
          `SELECT id FROM structure WHERE "parentId" = $1 AND (lower(nom) = lower($2) OR sigle = $3) LIMIT 1`,
          [p.id, nom, sigle],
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
    console.log(
      `Organigramme : ${ajoutes} structure(s) ajoutée(s) d’après les arrêtés 8267 (DGES), 8268 (DGAENF) et 9646 (IGEPSA)`,
    );
  }

  public async down(): Promise<void> {
    // Des agents peuvent avoir été rattachés aux nouveaux bureaux : rien n'est retiré d'office
  }
}
