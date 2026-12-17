import { MigrationInterface, QueryRunner } from 'typeorm';

const LIEU =
  'Import des agents de la DGRHAS : bureau écrit dans le fichier (décision du 17/12/2026)';

/**
 * 17/12/2026 : dans le fichier d'import des 27 agents de la DGRHAS sans fiche, les accents de 9
 * lieux de service étaient abîmés (« SecrÃ©tariat… ») ; l'import n'a pas reconnu le bureau et le
 * placement général a mis ces fiches à la disposition de la DGRHAS, au sommet. Elles vont dans
 * le bureau, le service ou le secrétariat écrit dans le fichier.
 *
 * Chaque ligne : [numéro de la fiche, empreinte du nom (md5 de nomNormalise, 10 premiers
 * caractères : aucun nom dans le code), sigle de la structure]. Une fiche dont le nom ne
 * correspond plus, sortie de la base ou déjà placée ailleurs qu'au sommet n'est pas touchée.
 */
export class ImportDgrhasBureaux1794380000000 implements MigrationInterface {
  name = 'ImportDgrhasBureaux1794380000000';

  static lignes: [number, string, string][] = [
    [46721, '25d1eafe58', 'SD-DFC'],
    [46722, 'c2c3245838', 'SD-DFC'],
    [46719, '5253c428e9', 'DFC-SFP-BEPF'],
    [46714, '78cd165ec4', 'BPIPCS'],
    [46718, '5eb0aac6ba', 'SSC-BIAP'],
    [46715, '166ad7a95f', 'SSC-BI3'],
    [46713, 'ff71df9d02', 'BSCIP'],
    [46730, '2a3f041312', 'SD-DCDD'],
    [46712, '182fbf55a1', 'SSC'],
  ];

  public async up(q: QueryRunner): Promise<void> {
    let placees = 0;
    for (const [
      agentId,
      empreinte,
      sigle,
    ] of ImportDgrhasBureaux1794380000000.lignes) {
      const [s] = (await q.query(
        `SELECT id FROM structure
          WHERE actif AND sigle = $1::varchar
            AND type IN ('DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS')`,
        [sigle],
      )) as { id: number }[];
      const [a] = (await q.query(
        `SELECT a.id, a."structureId"
           FROM agent_recense a JOIN structure r ON r.id = a."structureId" AND r.type = 'DGRHAS'
          WHERE a.id = $1 AND a.retrait IS NULL AND left(md5(a."nomNormalise"), 10) = $2::varchar`,
        [agentId, empreinte],
      )) as { id: number; structureId: number }[];
      if (!s || !a) continue;
      await q.query(
        `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu)
         VALUES ($1, $2, $3, 'REPERTOIRE', $4)`,
        [a.id, a.structureId, s.id, LIEU],
      );
      await q.query(
        `UPDATE agent_recense SET "structureId" = $2, "modifieLe" = now() WHERE id = $1`,
        [a.id, s.id],
      );
      placees++;
    }
    console.log(
      `Import DGRHAS : ${placees} fiche(s) placée(s) dans leur bureau sur ${ImportDgrhasBureaux1794380000000.lignes.length}.`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    const ids = ImportDgrhasBureaux1794380000000.lignes.map((l) => l[0]);
    await q.query(
      `UPDATE agent_recense a SET "structureId" = p.avant, "modifieLe" = now()
         FROM placement_fiche p
        WHERE p."agentId" = a.id AND p.regle = 'REPERTOIRE' AND p.lieu = $2 AND a.id = ANY($1)`,
      [ids, LIEU],
    );
    await q.query(
      `DELETE FROM placement_fiche WHERE regle = 'REPERTOIRE' AND lieu = $2 AND "agentId" = ANY($1)`,
      [ids, LIEU],
    );
  }
}
