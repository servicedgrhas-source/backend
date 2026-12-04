import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le secrétariat de direction de la DGAENF était rangé comme « direction centrale ». L'arrêté
 * n° 8268/MEPSA-CAB du 21 septembre 2018 (article 3) dit que le secrétaire a rang de chef de
 * service : il devient un « service », comme les secrétariats de la DGES, de la DGEB et de l'IGEPSA
 * (décision de l'utilisateur, 05/12/2026). Ses trois bureaux restent sous lui.
 */
export class SecretariatDgaenfService1793950000000 implements MigrationInterface {
  name = 'SecretariatDgaenfService1793950000000';

  public async up(q: QueryRunner): Promise<void> {
    const [, n] = (await q.query(
      `UPDATE structure SET type = 'SERVICE'
        WHERE sigle = 'SD-DGAENF' AND type = 'DIRECTION_CENTRALE' AND "departementId" IS NULL`,
    )) as [unknown, number];
    console.log(
      `Secrétariat de la DGAENF : ${n ? 'rangé comme service' : 'déjà un service (rien à faire)'}`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE structure SET type = 'DIRECTION_CENTRALE'
        WHERE sigle = 'SD-DGAENF' AND type = 'SERVICE' AND "departementId" IS NULL`,
    );
  }
}
