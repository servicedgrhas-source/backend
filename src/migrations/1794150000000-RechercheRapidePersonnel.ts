import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Base du personnel (DG, 11/12/2026) : la recherche « DAVID BOKE » lisait toutes les fiches
 * (0,8 s sur 38 000 fiches). Des index « trigrammes » sur ce que la recherche compare (nom, n° de
 * fiche, matricule, lieu de service) la ramènent à quelques centièmes de seconde. Si l’extension
 * pg_trgm n'est pas permise sur le serveur, rien n'est créé : la recherche marche comme avant.
 */
export class RechercheRapidePersonnel1794150000000 implements MigrationInterface {
  name = 'RechercheRapidePersonnel1794150000000';

  public async up(q: QueryRunner): Promise<void> {
    // Une erreur dans la transaction des migrations bloquerait tout : on regarde d'abord si elle existe
    const [dispo] = await q.query(`SELECT 1 AS ok FROM pg_available_extensions WHERE name = 'pg_trgm'`);
    if (!dispo) return;
    await q.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await q.query(`CREATE INDEX IF NOT EXISTS idx_agent_nom_trgm ON agent_recense USING gin ("nomNormalise" gin_trgm_ops)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS idx_agent_fiche_trgm ON agent_recense USING gin (upper(coalesce("numeroFiche", '')) gin_trgm_ops)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS idx_agent_matricule_trgm ON agent_recense USING gin (upper(coalesce(matricule, '')) gin_trgm_ops)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS idx_agent_lieu_trgm ON agent_recense USING gin (translate(upper(coalesce(donnees->>'LIEU_SERVICE', '')), 'ÀÁÂÄÇÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜ', 'AAAACEEEEIIIIOOOOUUUU') gin_trgm_ops)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const i of ['idx_agent_nom_trgm', 'idx_agent_fiche_trgm', 'idx_agent_matricule_trgm', 'idx_agent_lieu_trgm'])
      await q.query(`DROP INDEX IF EXISTS ${i}`);
  }
}
