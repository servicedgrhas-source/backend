import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le chef qui s'en va laisse son poste, quel que soit le chemin (utilisateur, 29/12/2026 : « Un chef muté
 * ailleurs, retraité ou décédé : son ancien poste devient-il vacant aussi ? Oui »). Une fiche change de
 * structure par vingt chemins (fiche, terrain, note de nomination, Excel, écoles réunies, placement…) : la
 * base s'en charge, un ancien directeur ne reste plus affiché. La structure garde qui l'a quittée, comment
 * et quand (`ancienResponsable`) ; `aSigner` : l'application n'a pas encore dit qui a fait ce changement.
 *
 * Muté : il est rangé dans une autre structure. Ne quitte pas son poste celui qu'on range dans un service
 * ou un bureau de la structure qu'il dirige ; ni celui qui était noté ailleurs et qu'on range au-dessus de
 * la sienne ; ni un intérim tenu ailleurs que là d'où il part. Mis à la DDEPPSA ou à la DGRHAS faute de
 * savoir où il est, il ne quitte que là d'où il part.
 */
export class PosteSuitLeChef1794480000000 implements MigrationInterface {
  name = 'PosteSuitLeChef1794480000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_structure_responsable" ON "structure" ("responsableId") WHERE "responsableId" IS NOT NULL`,
    );
    // La structure et celles qui la contiennent ; `unites` : on ne remonte que d'un service, d'un bureau… à
    // la structure dont il fait partie (une école se visite pour elle-même : son inspection n'est pas elle)
    await q.query(`
      CREATE OR REPLACE FUNCTION structure_et_dessus(depart int, unites boolean) RETURNS int[] AS $$
        WITH RECURSIVE h AS (
          SELECT s.id, s."parentId", s.type::text AS type, 0 AS n FROM structure s WHERE s.id = depart
          UNION ALL
          SELECT p.id, p."parentId", p.type::text, h.n + 1 FROM h JOIN structure p ON p.id = h."parentId"
           WHERE h.n < 10 AND (NOT unites OR h.type IN
             ('CABINET', 'DIRECTION_DGRHAS', 'SERVICE_DGRHAS', 'BUREAU_DGRHAS', 'SERVICE', 'BUREAU', 'SERVICE_DEPARTEMENTAL'))
        )
        SELECT coalesce(array_agg(h.id), '{}'::int[]) FROM h
      $$ LANGUAGE sql STABLE`);
    // Les postes qu'il quitte en passant d'une structure à une autre
    await q.query(`
      CREATE OR REPLACE FUNCTION postes_quittes(agent int, de int, vers int) RETURNS SETOF int AS $$
        SELECT p.id FROM structure p
         WHERE p."responsableId" = agent
           AND NOT p.id = ANY (structure_et_dessus(vers, true))
           AND (p.id = ANY (structure_et_dessus(de, true))
                OR (NOT p."responsableInterim"
                    AND NOT vers = ANY (structure_et_dessus(p.id, false))
                    AND NOT EXISTS (SELECT 1 FROM structure v WHERE v.id = vers AND v.type IN ('DDEPPSA', 'DGRHAS'))))
      $$ LANGUAGE sql STABLE`);
    await q.query(`
      CREATE OR REPLACE FUNCTION poste_suit_chef() RETURNS trigger AS $$
      DECLARE
        depart text;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM structure s WHERE s."responsableId" = NEW.id) THEN
          RETURN NULL;
        END IF;
        depart := CASE
          WHEN NEW.donnees->>'POSITION' = 'DECEDE' THEN 'DECEDE'
          WHEN NEW.donnees->>'POSITION' = 'RETRAITE' THEN 'RETRAITE'
          WHEN NEW.donnees->>'STATUT_ACTIVITE' = 'A_LA_DISPOSITION' THEN 'DISPOSITION'
          ELSE 'MUTE' END;
        UPDATE structure s
           SET "responsableId" = NULL, "responsableInterim" = false,
               "ancienResponsable" = jsonb_build_object('agentId', NEW.id, 'structureId', OLD."structureId",
                 'fonction', trim(coalesce(OLD.donnees->>'FONCTION_STRUCTURE', '')),
                 'interim', s."responsableInterim", 'motif', depart, 'le', now(), 'aSigner', true)
         WHERE s."responsableId" = NEW.id
           AND (depart <> 'MUTE' OR s.id IN (SELECT postes_quittes(NEW.id, OLD."structureId", NEW."structureId")));
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS poste_suit_chef ON agent_recense`);
    await q.query(
      `CREATE TRIGGER poste_suit_chef AFTER UPDATE OF "structureId", donnees ON agent_recense
         FOR EACH ROW WHEN (
           (NEW."structureId" IS NOT NULL AND NEW."structureId" IS DISTINCT FROM OLD."structureId")
           OR (NEW.donnees->>'POSITION' IN ('RETRAITE', 'DECEDE')
               AND NEW.donnees->>'POSITION' IS DISTINCT FROM OLD.donnees->>'POSITION')
           OR (NEW.donnees->>'STATUT_ACTIVITE' = 'A_LA_DISPOSITION'
               AND OLD.donnees->>'STATUT_ACTIVITE' IS DISTINCT FROM 'A_LA_DISPOSITION'))
         EXECUTE FUNCTION poste_suit_chef()`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS poste_suit_chef ON agent_recense`);
    await q.query(`DROP FUNCTION IF EXISTS poste_suit_chef()`);
    await q.query(`DROP FUNCTION IF EXISTS postes_quittes(int, int, int)`);
    await q.query(`DROP FUNCTION IF EXISTS structure_et_dessus(int, boolean)`);
    await q.query(`DROP INDEX IF EXISTS "IDX_structure_responsable"`);
  }
}
