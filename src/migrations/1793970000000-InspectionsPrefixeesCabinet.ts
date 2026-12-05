import { MigrationInterface, QueryRunner } from 'typeorm';
import { prefixerInspection } from '../circuit/catalogue';

/**
 * 1. Préfixe du cycle (IP, IEPA, ICEG, ILZ ; DG, 26/10/2026) devant les inspections qui ont reçu leur
 *    cycle après la correction du 22/11 (« Modifier » ne le mettait pas : 19 en ligne le 05/12/2026).
 *    Une inspection dont le nom préfixé existe déjà dans le département est laissée : c'est la même,
 *    elle se fond avec « Inspections à fondre ».
 * 2. Le Cabinet (vocal du DG du 04/12/2026) : secrétariat central, protocole et sécurité, en tête,
 *    avant les directions rattachées et les organismes sous tutelle.
 */
export class InspectionsPrefixeesCabinet1793970000000 implements MigrationInterface {
  name = 'InspectionsPrefixeesCabinet1793970000000';

  public async up(q: QueryRunner): Promise<void> {
    const inspections = (await q.query(
      `SELECT id, sigle, nom, cycle, "departementId" AS d, "anciensNoms" AS anciens
         FROM structure WHERE type = 'INSPECTION' AND cycle IS NOT NULL`,
    )) as {
      id: number;
      sigle: string;
      nom: string;
      cycle: string;
      d: number | null;
      anciens: string[] | null;
    }[];
    const pris = new Set(
      inspections.map((s) => `${s.d}|${s.sigle.toUpperCase()}`),
    );
    let prefixees = 0;
    const laissees: string[] = [];
    for (const s of inspections) {
      const r = prefixerInspection(s.sigle, s.cycle, s.nom);
      if (!r || 'conflit' in r) continue;
      if (r.sigle === s.sigle && r.nom === s.nom) continue;
      const cle = `${s.d}|${r.sigle.toUpperCase()}`;
      if (r.sigle !== s.sigle && pris.has(cle)) {
        laissees.push(`${s.sigle} (${r.sigle} existe déjà)`);
        continue;
      }
      pris.add(cle);
      const anciens = [...new Set([...(s.anciens ?? []), s.sigle])].filter(
        (x) => x !== r.sigle,
      );
      await q.query(
        `UPDATE structure SET sigle = $2, nom = $3, "anciensNoms" = $4::jsonb WHERE id = $1`,
        [s.id, r.sigle, r.nom, JSON.stringify(anciens)],
      );
      prefixees++;
    }
    console.log(
      `Inspections préfixées : ${prefixees}${laissees.length ? ` ; laissées (à fondre) : ${laissees.join(', ')}` : ''}`,
    );

    // Le Cabinet : un seul, sinon on ne devine pas lequel
    const cabinets = (await q.query(
      `SELECT id FROM structure WHERE type = 'CABINET'`,
    )) as { id: number }[];
    if (cabinets.length !== 1) {
      console.log('Cabinet : introuvable ou en double, rien ajouté.');
      return;
    }
    const cab = cabinets[0].id;
    const [{ premier }] = (await q.query(
      `SELECT coalesce(min(ordre), 0)::int AS premier FROM structure WHERE "parentId" = $1`,
      [cab],
    )) as { premier: number }[];
    const aAjouter: [string, string][] = [
      ['SEC-CENTRAL', 'Secrétariat central'],
      ['PROTOCOLE', 'Protocole'],
      ['SECURITE', 'Sécurité'],
    ];
    let ajoutees = 0;
    for (const [k, [sigle, nom]] of aAjouter.entries()) {
      const deja = (await q.query(
        `SELECT 1 FROM structure WHERE "parentId" = $1 AND (upper(nom) = upper($2) OR upper(sigle) = upper($3))`,
        [cab, nom, sigle],
      )) as unknown[];
      if (deja.length) continue;
      await q.query(
        `INSERT INTO structure (type, nom, sigle, "parentId", ordre) VALUES ('SERVICE', $1, $2, $3, $4)`,
        [nom, sigle, cab, premier - aAjouter.length + k],
      );
      ajoutees++;
    }
    console.log(`Cabinet : ${ajoutees} structure(s) ajoutée(s).`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Seulement les trois structures du Cabinet, et si rien n'y est rattaché
    await q.query(
      `DELETE FROM structure s
        WHERE s.type = 'SERVICE' AND s.sigle IN ('SEC-CENTRAL', 'PROTOCOLE', 'SECURITE')
          AND s."parentId" IN (SELECT id FROM structure WHERE type = 'CABINET')
          AND NOT EXISTS (SELECT 1 FROM structure x WHERE x."parentId" = s.id)
          AND NOT EXISTS (SELECT 1 FROM agent_recense a WHERE a."structureId" = s.id)
          AND NOT EXISTS (SELECT 1 FROM utilisateur u WHERE u."structureId" = s.id)`,
    );
  }
}
