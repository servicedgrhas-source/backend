import { MigrationInterface, QueryRunner } from 'typeorm';
import { nettoyerNomPersonne, normaliser } from '../common/texte';

/**
 * Vocal du DG, 12/12/2026 : plus de « Madame », « Mme » ni de numéro de ligne (« 01 ») devant
 * les noms (venus des bottins et des états numérotés) ; ils faussaient le classement.
 * Fiches du personnel, registre des volontaires et communautaires, nominations. Les fichiers
 * reçus tels quels (lignes des rapports, de la bourse) et les demandes de mutation ne bougent pas.
 */
export class NomsSansCivilite1794240000000 implements MigrationInterface {
  name = 'NomsSansCivilite1794240000000';

  public async up(q: QueryRunner): Promise<void> {
    const motif = `'^\\s*([0-9]{1,3}\\s*[-.)°]?\\s+|(mme|madame|mlle|melle|mademoiselle|monsieur|mr|mm)\\.?\\s+)'`;
    const fiches = (await q.query(
      `SELECT id, "nomComplet" AS nom, donnees->>'GENRE' AS genre FROM agent_recense WHERE "nomComplet" ~* ${motif}`,
    )) as { id: number; nom: string; genre: string | null }[];
    for (const f of fiches) {
      const nom = nettoyerNomPersonne(f.nom, f.genre);
      if (nom === f.nom) continue;
      await q.query(
        `UPDATE agent_recense SET "nomComplet" = $2::text, "nomNormalise" = $3,
           donnees = jsonb_set(donnees, '{NOMS_PRENOMS}', to_jsonb($2::text)) WHERE id = $1`,
        [f.id, nom, normaliser(nom)],
      );
    }
    for (const table of ['volontaire', 'nomination']) {
      const lignes = (await q.query(
        `SELECT id, "nomComplet" AS nom FROM ${table} WHERE "nomComplet" ~* ${motif}`,
      )) as { id: string; nom: string }[];
      for (const l of lignes) {
        const nom = nettoyerNomPersonne(l.nom);
        if (nom === l.nom) continue;
        await q.query(
          `UPDATE ${table} SET "nomComplet" = $2, "nomNormalise" = $3 WHERE id = $1`,
          [l.id, nom, normaliser(nom)],
        );
      }
    }
  }

  public async down(): Promise<void> {
    // Les anciens noms ne se remettent pas : ils étaient faux.
  }
}
