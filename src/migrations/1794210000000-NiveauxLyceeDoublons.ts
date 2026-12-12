import { MigrationInterface, QueryRunner } from 'typeorm';
import { normaliser } from '../common/texte';

/**
 * 12/12/2026 : deux niveaux du lycée en double, sans classe ni quota horaire en ligne.
 * - « Terminale A4 » (code T A4) double « TERMINALE A4 » (TA4, qui porte le quota officiel) : retiré.
 * - « PREMIERE » (1ERE), 2e année sans série alors que les Premières sont par série : retiré.
 * TA4 prend le nom « Terminale A4 » et la description de l'ancien doublon. Les classes ou heures
 * qui porteraient un niveau retiré passent à TA4 (pour T A4) ; un niveau encore utilisé par des
 * classes (1ERE) est gardé, par prudence.
 */
export class NiveauxLyceeDoublons1794210000000 implements MigrationInterface {
  name = 'NiveauxLyceeDoublons1794210000000';

  public async up(q: QueryRunner): Promise<void> {
    // T A4 → TA4 : ses classes passent à TA4 ; ses lignes de quota (aucune en ligne) sont retirées
    await q.query(
      `UPDATE "classe" c SET "niveau" = 'TA4' FROM "structure" s WHERE s."id" = c."structureId" AND c."niveau" = 'T A4' AND s."cycle" = 'LYCEE'`,
    );
    await q.query(
      `DELETE FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'LYCEE' AND "donnees"->>'niveau' = 'T A4'`,
    );
    await q.query(
      `DELETE FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = 'LYCEE' AND "code" = 'T A4'`,
    );

    // PREMIERE sans série : retirée si aucune classe ne la porte
    const classes = (await q.query(
      `SELECT count(*)::int AS n FROM "classe" WHERE "niveau" = '1ERE'`,
    )) as { n: number }[];
    if (!classes[0]?.n) {
      await q.query(
        `DELETE FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'LYCEE' AND "donnees"->>'niveau' = '1ERE'`,
      );
      await q.query(
        `DELETE FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = 'LYCEE' AND "code" = '1ERE'`,
      );
    }

    // TA4 : nom et description lisibles, repris dans le libellé de ses lignes de quota
    const libelle = 'Terminale A4';
    await q.query(
      `UPDATE "referentiel" SET "libelle" = $1, "libelleNormalise" = $2,
              "donnees" = "donnees" || $3::jsonb, "modifieLe" = now()
        WHERE "type" = 'NIVEAU' AND "parent" = 'LYCEE' AND "code" = 'TA4'`,
      [
        libelle,
        normaliser(libelle),
        JSON.stringify({
          description:
            'Troisième année littéraire Espagnole/Chinois/Russe/Allemand du lycée',
        }),
      ],
    );
    const lignes = (await q.query(
      `SELECT "id", "libelle" FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'LYCEE' AND "donnees"->>'niveau' = 'TA4'`,
    )) as { id: number; libelle: string }[];
    for (const l of lignes) {
      const nouveau = `${libelle} · ${l.libelle.split(' · ')[1] ?? ''}`;
      await q.query(
        `UPDATE "referentiel" SET "libelle" = $2, "libelleNormalise" = $3 WHERE "id" = $1`,
        [l.id, nouveau, normaliser(nouveau)],
      );
    }
  }

  public async down(): Promise<void> {
    // Rien à défaire : les niveaux se recréent dans Référentiels › Niveaux
  }
}
