import { MigrationInterface, QueryRunner } from 'typeorm';
import { POSTES_AJOUTES } from '../circuit/fonctions-responsables';
import { cleCompacte, normaliser } from '../common/texte';

/**
 * Liste « Poste » (Administration › Référentiels), proposée dans « Fonction dans la structure » de
 * la fiche du personnel : les postes du Cabinet (secrétariat central, protocole, sécurité…) et des
 * chefs d'établissement qui manquaient (05/12/2026). Un poste déjà là (même code) n'est pas touché.
 */
export class PostesDuCabinet1793980000000 implements MigrationInterface {
  name = 'PostesDuCabinet1793980000000';

  public async up(q: QueryRunner): Promise<void> {
    const [{ max }] = (await q.query(
      `SELECT coalesce(max(ordre), 0) AS max FROM referentiel WHERE type = 'POSTE'`,
    )) as { max: number }[];
    let ajoutes = 0;
    for (const [i, libelle] of POSTES_AJOUTES.entries()) {
      const r = (await q.query(
        `INSERT INTO referentiel (type, code, libelle, "libelleNormalise", ordre, source)
         VALUES ('POSTE', $1, $2, $3, $4, 'SAISIE')
         ON CONFLICT (type, code) DO NOTHING RETURNING id`,
        [
          cleCompacte(libelle),
          libelle,
          normaliser(libelle),
          Number(max) + i + 1,
        ],
      )) as unknown[];
      ajoutes += r.length;
    }
    console.log(`Postes ajoutés à la liste « Poste » : ${ajoutes}`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DELETE FROM referentiel WHERE type = 'POSTE' AND source = 'SAISIE' AND code = ANY($1)`,
      [POSTES_AJOUTES.map((l) => cleCompacte(l))],
    );
  }
}
