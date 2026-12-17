import { MigrationInterface, QueryRunner } from 'typeorm';

const LIEU =
  'Recensement · mise à disposition de la DGRHAS (lieu écrit imprécis, décision du 17/12/2026)';

/**
 * Décision du 17/12/2026. Le placement général du 30/11 avait rangé à la DGRHAS des fiches importées
 * dont le lieu écrit ne dit pas où la personne travaille vraiment :
 * - « Cabinet de la Direction générale des ressources humaines et de l'administration scolaire »
 *   (environ 1 170 fiches, presque toutes des enseignants sans fonction), règle LIEU ;
 * - « Direction administrative et financière » (201 fiches) sans dire de quelle direction générale
 *   (il y a 5 DAAF), rangées à la DAAF de la DGRHAS par la règle PROCHE.
 * Elles passent « à la disposition de la DGRHAS » (une ligne de placement de règle DGRHAS, comme un
 * retrait du terrain) et sortent des tablettes du recensement. Rien n'est supprimé ; seules les
 * fiches de la DAAF changent de structure (DAAF → DGRHAS). Seules sont prises les fiches dont la
 * DERNIÈRE ligne de placement est ce placement
 * (une fiche déplacée depuis n'est pas touchée).
 */
export class DgrhasFichesADisposition1794375000000 implements MigrationInterface {
  name = 'DgrhasFichesADisposition1794375000000';

  public async up(q: QueryRunner): Promise<void> {
    const derniere = `JOIN LATERAL (
          SELECT pd.regle, upper(translate(coalesce(pd.lieu, ''), 'éèêÉÈÊ', 'eeeEEE')) AS lieu
            FROM placement_fiche pd WHERE pd."agentId" = a.id ORDER BY pd.le DESC, pd.id DESC LIMIT 1
        ) d ON true`;
    // Cabinet de la DGRHAS
    await q.query(
      `INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu)
       SELECT a.id, a."structureId", a."structureId", 'DGRHAS', $1
         FROM agent_recense a
         JOIN structure s ON s.id = a."structureId" AND s.type = 'DGRHAS'
         ${derniere}
        WHERE a.retrait IS NULL AND d.regle = 'LIEU'
          AND d.lieu LIKE 'CABINET DE LA DIRECTION GENERALE DES RESSOURCES HUMAINES%'`,
      [LIEU],
    );
    // DAAF de la DGRHAS, lieu écrit sans direction générale : la fiche revient à la DGRHAS
    // (comme un retrait du terrain), à sa disposition
    await q.query(
      `WITH cibles AS (
         SELECT a.id, a."structureId" AS avant,
                (SELECT g.id FROM structure g WHERE g.type = 'DGRHAS' AND g.actif ORDER BY g.id LIMIT 1) AS apres
           FROM agent_recense a
           JOIN structure s ON s.id = a."structureId" AND s.type = 'DIRECTION_DGRHAS' AND s.sigle = 'DAAF'
           ${derniere}
          WHERE a.retrait IS NULL AND d.regle = 'PROCHE'
            AND d.lieu = 'DIRECTION ADMINISTRATIVE ET FINANCIERE'
       ), lignes AS (
         INSERT INTO placement_fiche ("agentId", avant, apres, regle, lieu)
         SELECT id, avant, apres, 'DGRHAS', $1 FROM cibles WHERE apres IS NOT NULL
       )
       UPDATE agent_recense a SET "structureId" = c.apres, "modifieLe" = now()
         FROM cibles c WHERE a.id = c.id AND c.apres IS NOT NULL`,
      [LIEU],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // Les fiches venues de la DAAF y retournent, puis les lignes sont retirées
    await q.query(
      `UPDATE agent_recense a SET "structureId" = p.avant, "modifieLe" = now()
         FROM placement_fiche p
        WHERE p.lieu = $1 AND p."agentId" = a.id AND p.avant <> p.apres AND a."structureId" = p.apres`,
      [LIEU],
    );
    await q.query(`DELETE FROM placement_fiche WHERE lieu = $1`, [LIEU]);
  }
}
