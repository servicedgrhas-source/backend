import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vocal du DG du 04/12/2026 :
 * - les services d'une DDEPPSA ne sont pas des services centraux : ils deviennent des « services
 *   départementaux » (secrétariat et 13 services de chaque DDEPPSA, arrêté 15351) ;
 * - les organismes sous tutelle sont rattachés au Cabinet, comme les directions qui lui sont
 *   rattachées (ils l'étaient au ministère).
 */
export class ServicesDepartementaux1793960000000 implements MigrationInterface {
  name = 'ServicesDepartementaux1793960000000';

  public async up(q: QueryRunner): Promise<void> {
    const [, services] = (await q.query(
      `UPDATE structure s SET type = 'SERVICE_DEPARTEMENTAL'
         FROM structure p
        WHERE p.id = s."parentId" AND p.type = 'DDEPPSA' AND s.type = 'SERVICE'`,
    )) as [unknown, number];
    // Un seul cabinet : sinon on ne devine pas lequel
    const [, organismes] = (await q.query(
      `UPDATE structure o SET "parentId" = c.id
         FROM structure c
        WHERE c.type = 'CABINET' AND (SELECT count(*) FROM structure WHERE type = 'CABINET') = 1
          AND o.type = 'ORGANISME_TUTELLE'
          AND (o."parentId" IS NULL OR o."parentId" IN (SELECT id FROM structure WHERE type = 'MINISTERE'))`,
    )) as [unknown, number];
    console.log(
      `Services départementaux : ${services} ; organismes sous tutelle rattachés au Cabinet : ${organismes}`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE structure SET type = 'SERVICE' WHERE type = 'SERVICE_DEPARTEMENTAL'`,
    );
    await q.query(
      `UPDATE structure o SET "parentId" = m.id
         FROM structure m
        WHERE m.type = 'MINISTERE' AND (SELECT count(*) FROM structure WHERE type = 'MINISTERE') = 1
          AND o.type = 'ORGANISME_TUTELLE'
          AND o."parentId" IN (SELECT id FROM structure WHERE type = 'CABINET')`,
    );
  }
}
