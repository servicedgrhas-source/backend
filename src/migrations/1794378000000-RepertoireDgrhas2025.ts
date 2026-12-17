import { MigrationInterface, QueryRunner } from 'typeorm';
import { posteResponsable } from '../circuit/catalogue';
import {
  estLaFonctionDuChef,
  titreSelonGenre,
} from '../circuit/fonctions-responsables';

const LIEU =
  'Répertoire du personnel de la DGRHAS 2025 (décision du 17/12/2026)';

/** Secrétariats de direction qui manquaient à l'organigramme (répertoire DGRHAS 2025). */
const SECRETARIATS: [string, string, string][] = [
  ['SD-DFC', 'Secrétariat de direction de la DFC', 'DFC'],
  ['SD-DAAF', 'Secrétariat de direction de la DAAF', 'DAAF'],
  ['SD-DCDD', 'Secrétariat de direction de la DCDD', 'DCDD'],
];

/**
 * Décision du 17/12/2026 : les agents du « Répertoire du personnel de la DGRHAS 2025 » sont placés
 * dans leur direction, leur service ou leur bureau, avec leur fonction de chef quand ils en ont une.
 * Ils quittent ainsi la simple « mise à disposition de la DGRHAS ».
 *
 * Chaque ligne : [numéro de la fiche, empreinte du nom (md5 de nomNormalise, 10 premiers
 * caractères : aucun nom dans le code), sigle de la structure, rôle]. Rôle : G directeur général,
 * R directeur, S chef de service, B chef de bureau (ou du secrétariat de sa direction),
 * I inspecteur itinérant, C collaborateur. 165 agents retrouvés (matricule ou nom) sur 203 ; les
 * autres sont à vérifier sur place pendant la collecte pilote.
 * - une fiche dont le nom ne correspond plus à l'empreinte, ou sortie de la base, n'est pas touchée ;
 * - un chef ne remplace jamais un responsable déjà nommé ; sa fonction déjà écrite est gardée si
 *   elle dit la même chose ;
 * - le département de la fiche suit la structure (déclencheur lieu_suit_structure).
 */
export class RepertoireDgrhas20251794378000000 implements MigrationInterface {
  name = 'RepertoireDgrhas20251794378000000';

  /** Remplaçable par les essais (la base d'essai n'a pas les mêmes numéros de fiche). */
  static lignes: [number, string, string, string][] = [
    [13739, 'a8d7ab578a', 'SD-DGRHAS', 'S'],
    [11743, '673c2d63b8', 'SD-DGRHAS-BC', 'B'],
    [14226, 'eae3f8f4e9', 'SD-DGRHAS-BRP', 'B'],
    [41536, 'e1df929672', 'SD-DGRHAS-BC', 'C'],
    [11874, '84881c9fe7', 'SD-DGRHAS-BC', 'C'],
    [12125, '8015ca9918', 'SD-DGRHAS-BC', 'C'],
    [12691, '6dd9381f79', 'SD-DGRHAS-BC', 'C'],
    [42122, '9cf4475652', 'SD-DGRHAS-BE', 'C'],
    [13364, '518e82abff', 'SD-DGRHAS-BC', 'C'],
    [13597, '177eae8a00', 'SD-DGRHAS-BC', 'C'],
    [13702, '1bcd6143c7', 'SD-DGRHAS-BRP', 'C'],
    [42512, '25996e91b7', 'SD-DGRHAS-BC', 'C'],
    [14280, '743373539e', 'SD-DGRHAS-BC', 'C'],
    [14651, 'c1983cd116', 'SD-DGRHAS-BC', 'C'],
    [15013, '2f19c3c290', 'SD-DGRHAS-BRP', 'C'],
    [15499, 'e42868b57e', 'SD-DGRHAS-BC', 'C'],
    [15729, '98a02cc59f', 'SD-DGRHAS-BC', 'C'],
    [16021, 'cbe62b6d01', 'SD-DGRHAS-BE', 'C'],
    [17308, '6d254ce875', 'SD-DGRHAS-BC', 'C'],
    [17466, '43805331d5', 'SD-DGRHAS-BC', 'C'],
    [18772, '659e158ee4', 'SD-DGRHAS-BC', 'C'],
    [19671, '9ba5f0626c', 'SD-DGRHAS-BRP', 'C'],
    [13535, '4e37cafa08', 'SD-DGRHAS-BC', 'C'],
    [19811, 'f0af22d20f', 'SD-DGRHAS-BRP', 'C'],
    [19845, 'd5f5ca8463', 'SD-DGRHAS-BC', 'C'],
    [17907, '52cb2d2095', 'DRSC', 'R'],
    [15350, 'adbe8c347e', 'SR', 'S'],
    [11937, '48be55117a', 'BRS', 'B'],
    [12169, '5b2af0aabd', 'SSC-BI2', 'B'],
    [19799, 'a990668927', 'SSC-BC', 'B'],
    [12072, 'dd5eeedd2b', 'BPIPCS', 'B'],
    [12352, '10655c9aa6', 'SSC-BI3', 'B'],
    [13011, '24f94ecaad', 'SD', 'B'],
    [15278, 'a1bf371a1e', 'BF', 'B'],
    [16227, '37e830a1b7', 'BMP', 'B'],
    [16272, '08e5d9601d', 'BR', 'B'],
    [18120, '70e74a9f4b', 'SSC-BPAT', 'B'],
    [18537, 'ce86799517', 'SSC-BPCL', 'B'],
    [11877, '4c541955b7', 'SD', 'C'],
    [41682, '52cdb1bc94', 'SD', 'C'],
    [12446, '66b82c7c57', 'BPIPCS', 'C'],
    [12515, 'd459699302', 'SSC-BPAT', 'C'],
    [12811, 'db8e8d3035', 'SSC-BI2', 'C'],
    [12879, 'e5f147aff7', 'BR', 'C'],
    [42056, '1f07c1050c', 'BPIPCS', 'C'],
    [13036, '17857f64dd', 'SD', 'C'],
    [13909, '1a9aff7f38', 'SD', 'C'],
    [42562, '23120599d6', 'BMP', 'C'],
    [12402, 'e1163ea2a2', 'BF', 'C'],
    [14918, '2f42ee1f4e', 'SSC-BPAT', 'C'],
    [43078, 'b35d9ce23b', 'SR', 'C'],
    [15050, '1e4e7ec4d9', 'SSC-BC', 'C'],
    [43282, 'f1a03a8e3c', 'SR', 'C'],
    [15455, '9fe1c8071a', 'BSCIP', 'C'],
    [15605, 'e9d4182363', 'SSC', 'C'],
    [16014, 'bad571b537', 'SSC-BI3', 'C'],
    [43890, 'eaf6d177f7', 'BMP', 'C'],
    [43957, '0a9c95f2a2', 'SSC', 'C'],
    [16656, '44c49bd3e6', 'BR', 'C'],
    [16928, '4ff228ed1f', 'DRSC', 'C'],
    [17000, '8265097f5e', 'SSC-BI1', 'C'],
    [44367, 'd14739773e', 'BF', 'C'],
    [44414, '21ea63e96b', 'SD', 'C'],
    [44625, 'faf9285f1a', 'SR', 'C'],
    [15958, 'ca6f14b62d', 'SSC-BPCL', 'C'],
    [19481, 'bab4113121', 'BF', 'C'],
    [19881, '5e1e268b17', 'SSC-BPCL', 'C'],
    [19886, 'd68a5b9612', 'SD', 'C'],
    [19982, '2fbc089529', 'BR', 'C'],
    [20210, '355ae81c4e', 'BSCIP', 'C'],
    [45734, '44d481a76b', 'SD', 'C'],
    [20463, '713a8b2835', 'SSC-BPCL', 'C'],
    [20491, '5c98fc671e', 'SSC-BIAP', 'C'],
    [20507, '909ddf029f', 'SSC-BI2', 'C'],
    [15569, '19cd95a920', 'DFC', 'R'],
    [12780, '53382fc030', 'SSS', 'S'],
    [12889, '2bcd1f25a8', 'DFC-SFP', 'S'],
    [14398, '21ac882fad', 'DFC-SFP', 'S'],
    [11880, '518dbf618b', 'DFC-SFP-BFP', 'B'],
    [14055, '4064e8a7bd', 'SSS-BSDF', 'B'],
    [14183, '834ae9134c', 'BAMSFS', 'B'],
    [17349, '71aecbeb6c', 'SD-DFC', 'B'],
    [11855, '8857eb2d7b', 'DFC', 'I'],
    [12412, 'a4ef3a70eb', 'DFC-SFP', 'I'],
    [12501, 'e2a5ceb3a9', 'DFC', 'I'],
    [21247, 'fd303a5ba0', 'DFC', 'I'],
    [12841, '7205089eb2', 'DFC', 'I'],
    [13196, '7fa7683adf', 'DFC', 'I'],
    [13387, 'a4614eb4b5', 'DFC', 'I'],
    [14214, 'f113f3ddcd', 'DFC', 'I'],
    [14890, '1f63861d61', 'DFC', 'I'],
    [14993, 'fa1e739217', 'DFC', 'I'],
    [15041, '339d4b9fe6', 'DFC', 'I'],
    [15191, 'cab77eff25', 'DFC', 'I'],
    [15523, 'cb344305f1', 'DFC-SFP', 'I'],
    [15541, 'fac18ac11f', 'DFC', 'I'],
    [15874, 'a7d5a01d3c', 'DFC', 'I'],
    [16374, 'e9410c1572', 'DFC', 'I'],
    [17411, 'b962bc8253', 'DFC', 'I'],
    [18453, 'e133059b0a', 'DFC', 'I'],
    [18912, 'd77cf3cad5', 'DFC-SFP', 'I'],
    [19206, '0bec7b775e', 'DFC-SFP', 'I'],
    [20000, '8f922b3b4f', 'DFC', 'I'],
    [20205, '5eb760f6ec', 'DFC', 'I'],
    [11938, 'bab63dfb7e', 'DFC-SFP-BEPF', 'C'],
    [42785, '1735692254', 'SD-DFC', 'C'],
    [43134, '00f3e18eb8', 'SD-DFC', 'C'],
    [15228, '225abb6f6b', 'SD-DFC', 'C'],
    [12408, '872e2fef7d', 'SD-DFC', 'C'],
    [17330, '6ae9ea2a44', 'DFC-SFP-BFP', 'C'],
    [15883, '900c52e130', 'BAMSFS', 'C'],
    [16594, '4eaff76c2b', 'BAMSFS', 'C'],
    [17331, 'a8788408eb', 'SD-DFC', 'C'],
    [44502, '537440c82f', 'SD-DFC', 'C'],
    [19040, '69e3ed90e9', 'SD-DFC', 'C'],
    [14408, '2c6e74f376', 'DAAF-SAD', 'S'],
    [16505, 'cd18d3ef62', 'SAARH', 'S'],
    [13602, 'dc63c2a4b1', 'SFM-BF', 'B'],
    [15161, '7e908035c2', 'SAARH-BAA', 'B'],
    [16118, '56e1d6dcc3', 'SFM-BM', 'B'],
    [16352, '661458d0c8', 'BRH', 'B'],
    [17942, '530d45799b', 'SD-DAAF', 'B'],
    [19776, '1d00aadd02', 'DAAF-SAD-BA', 'B'],
    [11976, '87f529fe3f', 'BRH', 'C'],
    [12573, 'cc4abd4586', 'BRH', 'C'],
    [12744, 'e44a9246a0', 'SD-DAAF', 'C'],
    [12839, '00e625c7f4', 'DAAF-SAD-BD', 'C'],
    [14925, 'ef45099c0f', 'SD-DAAF', 'C'],
    [15131, '95d63db8f8', 'SD-DAAF', 'C'],
    [15636, 'a8f6f0f6ef', 'SD-DAAF', 'C'],
    [15956, '1c92988e56', 'SAARH-BAA', 'C'],
    [43898, 'bb96cb9be5', 'SAARH-BAA', 'C'],
    [17200, '410295dd3a', 'SD-DAAF', 'C'],
    [17218, 'c70615af48', 'SAARH-BAA', 'C'],
    [17340, '1fc3e0646f', 'SAARH-BAA', 'C'],
    [44383, '94df396619', 'SD-DAAF', 'C'],
    [17748, '2117e10e9b', 'SD-DAAF', 'C'],
    [17842, 'b12038abf8', 'SAARH-BAA', 'C'],
    [17992, '4c55e18d6e', 'BRH', 'C'],
    [18018, '2350f454f1', 'SD-DAAF', 'C'],
    [18178, '874009702c', 'DAAF-SAD-BD', 'C'],
    [18586, '30c9688137', 'BRH', 'C'],
    [18867, '08b340a3ec', 'BRH', 'C'],
    [45358, '2bc433337f', 'BRH', 'C'],
    [20527, '8866c1ce70', 'SD-DAAF', 'C'],
    [18319, 'e7a3781882', 'DCDD', 'R'],
    [19778, '9c8521cfe8', 'DCDD-SCAS', 'S'],
    [18878, 'e091c6b5ed', 'DCDD-SCRH', 'S'],
    [13020, 'e33adc16fa', 'DCDD-SCAS-BCS', 'B'],
    [16498, 'f2101b68e9', 'SD-DCDD', 'B'],
    [16854, 'b3201f2ba0', 'DCDD-SCAS-BC', 'B'],
    [18518, '25f7be4bd7', 'DCDD-SCRH-BR', 'B'],
    [20012, 'd2389ab30e', 'DCDD-SCRH-BAS', 'B'],
    [11747, 'f3cb174129', 'DCDD-SCAS-BCS', 'C'],
    [41603, '4364de1353', 'DCDD-SCAS-BC', 'C'],
    [21282, '1d9a53f88a', 'DCDD-SCAS-BCS', 'C'],
    [42718, '29affbb233', 'DCDD-SCRH-BAS', 'C'],
    [15018, 'f7fc3b23df', 'SD-DCDD', 'C'],
    [43366, '6032ff5068', 'DCDD-SCRH-BR', 'C'],
    [43440, '5caf52517f', 'DCDD-SCRH-BAS', 'C'],
    [43917, '0f43fb9374', 'SD-DCDD', 'C'],
    [44191, 'c85de42ea3', 'DCDD-SCRH-BAS', 'C'],
    [44589, 'c745fb5ed7', 'DCDD-SCAS-BC', 'C'],
    [45650, 'dad31cc2bc', 'DCDD-SCAS-BC', 'C'],
    [20412, '55d09e2614', 'DCDD-SCRH-BAS', 'C'],
  ];

  public async up(q: QueryRunner): Promise<void> {
    const types = `('DGRHAS', 'DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS')`;
    // L'organigramme : le service « SD » de la DRSC est son secrétariat de direction, et les
    // secrétariats des trois autres directions sont créés
    await q.query(
      `UPDATE structure SET nom = 'Secrétariat de direction de la DRSC'
        WHERE type = 'SERVICE_DGRHAS' AND sigle = 'SD' AND nom LIKE 'Service SD%'`,
    );
    for (const [sigle, nom, parent] of SECRETARIATS)
      await q.query(
        `INSERT INTO structure (type, nom, sigle, "parentId", "departementId", ordre)
         SELECT 'SERVICE_DGRHAS', $2::varchar, $1::varchar, p.id, NULL, 0
           FROM structure p
          WHERE p.type = 'DIRECTION_DGRHAS' AND p.sigle = $3::varchar AND p.actif
            AND NOT EXISTS (SELECT 1 FROM structure s WHERE s.sigle = $1::varchar AND s.type = 'SERVICE_DGRHAS')
          LIMIT 1`,
        [sigle, nom, parent],
      );
    const structures = (await q.query(
      `SELECT DISTINCT ON (coalesce(sigle, '')) id, type, sigle, cycle, nom, "responsableId"
         FROM structure WHERE actif AND type IN ${types}
        ORDER BY coalesce(sigle, ''), id`,
    )) as {
      id: number;
      type: string;
      sigle: string | null;
      cycle: string | null;
      nom: string;
      responsableId: number | null;
    }[];
    const parSigle = new Map(structures.map((s) => [s.sigle ?? '', s]));
    const racine = structures.find((s) => s.type === 'DGRHAS');
    if (racine) parSigle.set('DGRHAS', racine);

    let placees = 0;
    let chefs = 0;
    let ignorees = 0;
    for (const [
      agentId,
      empreinte,
      sigle,
      role,
    ] of RepertoireDgrhas20251794378000000.lignes) {
      const s = parSigle.get(sigle);
      const [a] = (await q.query(
        `SELECT a.id, a."structureId", a.donnees,
                coalesce((SELECT pd.regle IN ('DDEPPSA', 'DGRHAS') AND pd.apres = a."structureId"
                            FROM placement_fiche pd WHERE pd."agentId" = a.id
                           ORDER BY pd.le DESC, pd.id DESC LIMIT 1), false) AS dispo
           FROM agent_recense a
          WHERE a.id = $1 AND a.retrait IS NULL AND left(md5(a."nomNormalise"), 10) = $2`,
        [agentId, empreinte],
      )) as {
        id: number;
        structureId: number | null;
        donnees: Record<string, unknown> | null;
        dispo: boolean;
      }[];
      if (!s || !a) {
        ignorees++;
        continue;
      }
      if (a.structureId !== s.id || a.dispo) {
        await q.query(
          `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu)
           VALUES ($1, $2, $3, 'REPERTOIRE', $4)`,
          [a.id, a.structureId, s.id, LIEU],
        );
        if (a.structureId !== s.id)
          await q.query(
            `UPDATE agent_recense SET "structureId" = $2, "modifieLe" = now() WHERE id = $1`,
            [a.id, s.id],
          );
        placees++;
      }
      // La fonction dans la structure : le chef (s'il n'y en a pas déjà un), l'inspecteur itinérant
      const donnees = a.donnees ?? {};
      const genre = donnees.GENRE ?? donnees.SEXE;
      let fonction: string | null = null;
      if ('GRSB'.includes(role) && !s.responsableId) {
        await q.query(
          `UPDATE structure SET "responsableId" = $2 WHERE id = $1`,
          [s.id, a.id],
        );
        s.responsableId = a.id;
        chefs++;
        const titre = /^SD-|^SD$/.test(s.sigle ?? '')
          ? 'Chef du secrétariat de direction'
          : posteResponsable(s);
        if (!estLaFonctionDuChef(donnees.FONCTION_STRUCTURE, s))
          fonction = titreSelonGenre(titre, genre);
      } else if (
        role === 'I' &&
        !(
          typeof donnees.FONCTION_STRUCTURE === 'string' &&
          donnees.FONCTION_STRUCTURE.trim()
        )
      )
        fonction = titreSelonGenre('Inspecteur itinérant', genre).replace(
          'Inspectrice itinérant',
          'Inspectrice itinérante',
        );
      if (fonction)
        await q.query(
          `UPDATE agent_recense
              SET donnees = jsonb_set(coalesce(donnees, '{}'::jsonb), '{FONCTION_STRUCTURE}', to_jsonb($2::text)),
                  "modifieLe" = now()
            WHERE id = $1`,
          [a.id, fonction],
        );
    }
    console.log(
      `Répertoire DGRHAS 2025 : ${placees} fiche(s) placée(s), ${chefs} chef(s) nommé(s), ${ignorees} ligne(s) laissée(s).`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    const ids = RepertoireDgrhas20251794378000000.lignes.map((l) => l[0]);
    await q.query(
      `UPDATE structure SET "responsableId" = NULL
        WHERE "responsableId" = ANY($1)
          AND type IN ('DGRHAS', 'DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS')`,
      [ids],
    );
    await q.query(
      `UPDATE agent_recense a SET "structureId" = p.avant, "modifieLe" = now()
         FROM placement_fiche p
        WHERE p.lieu = $1 AND p."agentId" = a.id AND p.avant IS DISTINCT FROM p.apres
          AND a."structureId" = p.apres`,
      [LIEU],
    );
    await q.query(`DELETE FROM placement_fiche WHERE lieu = $1`, [LIEU]);
    await q.query(
      `DELETE FROM structure s
        WHERE s.type = 'SERVICE_DGRHAS' AND s.sigle = ANY($1)
          AND NOT EXISTS (SELECT 1 FROM agent_recense a WHERE a."structureId" = s.id)
          AND NOT EXISTS (SELECT 1 FROM structure e WHERE e."parentId" = s.id)`,
      [SECRETARIATS.map((x) => x[0])],
    );
    await q.query(
      `UPDATE structure SET nom = 'Service SD (intitulé à compléter)'
        WHERE type = 'SERVICE_DGRHAS' AND sigle = 'SD' AND nom = 'Secrétariat de direction de la DRSC'`,
    );
  }
}
