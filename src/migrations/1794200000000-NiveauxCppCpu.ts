import { MigrationInterface, QueryRunner } from 'typeorm';
import { normaliser } from '../common/texte';

/**
 * 12/12/2026 (demande de l'utilisateur, nouvelle loi) : au primaire, le CP1 devient le CPP et le
 * CP2 devient le CPU (cours préparatoire unique). Le CPP est la 1re année et reprend le quota
 * horaire du CP1 ; le CPU passe en 2e année. Les classes du CP1 passent au CPP, celles du CP2 au
 * CPU ; le CP1, le CP2 et leurs lignes de quota horaire sont retirés. CE1 à CM2 ne changent pas.
 */
export class NiveauxCppCpu1794200000000 implements MigrationInterface {
  name = 'NiveauxCppCpu1794200000000';

  public async up(q: QueryRunner): Promise<void> {
    const niveaux = (await q.query(
      `SELECT "code", "libelle", "ordre", "donnees" FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = 'PRIMAIRE'`,
    )) as {
      code: string;
      libelle: string;
      ordre: number;
      donnees: { annee?: number };
    }[];
    const cp1 = niveaux.find((n) => n.code === 'CP1');
    // Ordre des niveaux : comme le serveur le calcule (ordre = base + année d'études)
    const base = cp1 ? cp1.ordre - (Number(cp1.donnees?.annee) || 1) : 0;

    // CPP : 1re année du primaire
    if (!niveaux.some((n) => n.code === 'CPP'))
      await q.query(
        `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
         VALUES ('NIVEAU', 'CPP', 'CPP', 'CPP', 'PRIMAIRE', $1::jsonb, true, $2, 'SAISIE')`,
        [
          JSON.stringify({
            annee: 1,
            serie: null,
            description:
              'Cours préparatoire, à la place du CP1 (nom complet à confirmer)',
          }),
          base + 1,
        ],
      );
    // CPU : 2e année du primaire, à la place du CP2
    await q.query(
      `UPDATE "referentiel" SET "donnees" = "donnees" || '{"annee": 2}'::jsonb, "ordre" = $1, "modifieLe" = now()
        WHERE "type" = 'NIVEAU' AND "parent" = 'PRIMAIRE' AND "code" = 'CPU'`,
      [base + 2],
    );

    // Quota horaire du CPP : celui du CP1 (le CPU garde le sien)
    const lignesCp1 = (await q.query(
      `SELECT "libelle", "donnees", "actif" FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'PRIMAIRE' AND "donnees"->>'niveau' = 'CP1'`,
    )) as {
      libelle: string;
      donnees: Record<string, unknown>;
      actif: boolean;
    }[];
    for (const l of lignesCp1.filter((x) => x.actif)) {
      const matiere =
        typeof l.donnees.matiere === 'string' ? l.donnees.matiere : '';
      const code = `CPP|${matiere}`.toUpperCase().slice(0, 60);
      const libelle = `CPP · ${l.libelle.split(' · ')[1] ?? matiere}`;
      const deja = (await q.query(
        `SELECT 1 FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "code" = $1`,
        [code],
      )) as unknown[];
      if (deja.length) continue;
      await q.query(
        `INSERT INTO "referentiel" ("type", "code", "libelle", "libelleNormalise", "parent", "donnees", "actif", "ordre", "source")
         VALUES ('PROGRAMME', $1, $2, $3, 'PRIMAIRE', $4::jsonb, true, 0, 'PROGRAMME_OFFICIEL')`,
        [
          code,
          libelle,
          normaliser(libelle),
          JSON.stringify({ ...l.donnees, niveau: 'CPP' }),
        ],
      );
    }

    // Classes : CP1 → CPP, CP2 → CPU (seulement dans les écoles du primaire)
    for (const [ancien, nouveau] of [
      ['CP1', 'CPP'],
      ['CP2', 'CPU'],
    ])
      await q.query(
        `UPDATE "classe" c SET "niveau" = $1 FROM "structure" s WHERE s."id" = c."structureId" AND c."niveau" = $2 AND s."cycle" = 'PRIMAIRE'`,
        [nouveau, ancien],
      );

    // CP1 et CP2 retirés, avec leurs lignes de quota horaire
    await q.query(
      `DELETE FROM "referentiel" WHERE "type" = 'PROGRAMME' AND "parent" = 'PRIMAIRE' AND "donnees"->>'niveau' IN ('CP1', 'CP2')`,
    );
    await q.query(
      `DELETE FROM "referentiel" WHERE "type" = 'NIVEAU' AND "parent" = 'PRIMAIRE' AND "code" IN ('CP1', 'CP2')`,
    );
  }

  public async down(): Promise<void> {
    // Rien à défaire automatiquement : les niveaux se recréent dans Référentiels › Niveaux
  }
}
