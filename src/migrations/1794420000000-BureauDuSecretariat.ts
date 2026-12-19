import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * « Bureau du Secrétariat » (BS) dans chaque direction centrale (DGRHAS, 19/12/2026 : « selon
 * l'article 60 de l'arrêté 8271, le secrétariat de chaque direction centrale s'appelle Bureau du
 * Secrétariat ; l'appellation Secrétariat de direction est réservée au secrétariat de la direction
 * générale ; corriger depuis la DGRHAS jusqu'aux autres directions générales, y compris l'IGEPSA »).
 * Les textes disent la même chose partout : son secrétaire a rang de chef de bureau (arrêtés 8271
 * art. 60, 8267 art. 69, 8268 art. 45, 9646 art. 10 et 47, décret 2017-516 art. 14).
 *
 * - le secrétariat déjà là est renommé, passe au sigle BS et au rang de bureau ; ses agents y restent,
 *   l'ancien nom reste reconnu ; la direction qui n'en avait pas le reçoit, vide ;
 * - les bureaux vides « (intitulé à compléter) », revenus quand les sigles SD, BC et BR ont été
 *   changés, s'en vont (seulement si personne ni rien n'y est rattaché) ;
 * - les circuits qui citaient ces anciens sigles citent les nouveaux.
 * Les secrétariats des directions générales, des DDEPPSA et les directions du Cabinet ne changent pas.
 */
const CLE = 'MIGRATION_BUREAU_SECRETARIAT_20261219';
const ANCIENNE_FONCTION = 'Chef du secrétariat de direction';
const FONCTION = 'Chef du bureau du secrétariat';
const CIRCUITS: [string, string[], string[]][] = [
  [
    'ENROLEMENT_VOLONTAIRES',
    ['BR', 'SR', 'DRSC', 'DGRHAS'],
    ['BCRP', 'SR', 'DRSC', 'DGRHAS'],
  ],
  [
    'RECTIFICATIF_NOTE',
    ['BC', 'SD', 'DRSC', 'DGRHAS'],
    ['BS', 'DRSC', 'DGRHAS'],
  ],
];
interface Unite {
  id: number;
  type: string;
  sigle: string;
  nom: string;
  anciensNoms: string[] | null;
}
interface Avant {
  unites: Unite[];
  creees: number[];
  fonctions: number[];
}

export class BureauDuSecretariat1794420000000 implements MigrationInterface {
  name = 'BureauDuSecretariat1794420000000';

  /** Rien n'y est rattaché : ni agent, ni compte, ni unité, ni constat, ni demande. */
  private async estVide(q: QueryRunner, id: number): Promise<boolean> {
    const colonnes = (await q.query(
      `SELECT c.table_name AS t, c.column_name AS c
         FROM information_schema.columns c
         JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name
        WHERE c.table_schema = current_schema() AND x.table_type = 'BASE TABLE' AND c.data_type = 'integer'
          AND (c.column_name = 'structureId' OR (c.table_name = 'structure' AND c.column_name = 'parentId')
               OR (c.table_name = 'nomination' AND c.column_name = 'origineId')
               OR (c.table_name = 'demande_mutation' AND c.column_name = 'structureOrigineId'))`,
    )) as { t: string; c: string }[];
    for (const { t, c } of colonnes) {
      const [r] = (await q.query(
        `SELECT EXISTS (SELECT 1 FROM "${t}" WHERE "${c}" = $1) AS x`,
        [id],
      )) as { x: boolean }[];
      if (r.x) return false;
    }
    for (const t of ['demande_mutation', 'demande_prestation']) {
      const [r] = (await q.query(
        `SELECT EXISTS (SELECT 1 FROM ${t} WHERE circuit @> $1::jsonb) AS x`,
        [JSON.stringify([{ structureId: id }])],
      )) as { x: boolean }[];
      if (r.x) return false;
    }
    return true;
  }

  public async up(q: QueryRunner): Promise<void> {
    const avant: Avant = { unites: [], creees: [], fonctions: [] };
    const directions = (await q.query(
      `SELECT d.id, d.type, d.sigle, d."departementId" FROM structure d JOIN structure g ON g.id = d."parentId"
        WHERE d.actif AND d.type IN ('DIRECTION_DGRHAS', 'DIRECTION_CENTRALE')
          AND g.type IN ('DGRHAS', 'DIRECTION_GENERALE', 'INSPECTION_GENERALE') ORDER BY d.id`,
    )) as {
      id: number;
      type: string;
      sigle: string;
      departementId: number | null;
    }[];
    for (const d of directions) {
      const type = d.type === 'DIRECTION_DGRHAS' ? 'BUREAU_DGRHAS' : 'BUREAU';
      const nom = `Bureau du Secrétariat de ${/^[AEIOUY]/i.test(d.sigle) ? 'l’' : 'la '}${d.sigle}`;
      // Le secrétariat de la direction : le plus peuplé s'il y en a deux
      const [s] = (await q.query(
        `SELECT s.id, s.type, s.sigle, s.nom, s."anciensNoms" FROM structure s
          WHERE s."parentId" = $1 AND s.actif AND s.type IN ('SERVICE', 'SERVICE_DGRHAS', 'BUREAU', 'BUREAU_DGRHAS')
            AND (s.sigle = 'BS' OR s.nom ~* '^(bureau du )?secr[ée]tariat' OR (s.sigle = 'SD' AND s.nom !~* 'compléter'))
          ORDER BY (SELECT count(*) FROM agent_recense a WHERE a."structureId" = s.id) DESC, s.id LIMIT 1`,
        [d.id],
      )) as Unite[];
      if (!s) {
        const [c] = (await q.query(
          `INSERT INTO structure (type, sigle, nom, "parentId", "departementId", ordre)
           SELECT $1, 'BS', $2, $3, $4, coalesce(max(ordre), 0) + 1 FROM structure WHERE "parentId" = $3
           RETURNING id`,
          [type, nom, d.id, d.departementId],
        )) as { id: number }[];
        avant.creees.push(c.id);
        continue;
      }
      // Un « Bureau du Secrétariat » vide sous ce secrétariat : c'est le même, il s'en va
      for (const e of (await q.query(
        `SELECT id FROM structure WHERE "parentId" = $1
            AND (nom ~* '^bureau du secr[ée]tariat' OR nom ~* 'intitulé à compléter')`,
        [s.id],
      )) as { id: number }[])
        if (await this.estVide(q, e.id))
          await q.query(`DELETE FROM structure WHERE id = $1`, [e.id]);
      if (s.type === type && s.sigle === 'BS' && s.nom === nom) continue;
      avant.unites.push(s);
      const anciens = [
        ...new Set([
          ...(s.anciensNoms ?? []),
          ...(s.nom !== nom ? [s.nom] : []),
          ...(s.sigle && s.sigle !== 'BS' && s.sigle !== s.nom
            ? [s.sigle]
            : []),
          // (celui de la DRSC avait été renommé à la main : son ancien nom se cherche encore)
          ...(type === 'BUREAU_DGRHAS'
            ? [`Secrétariat de direction de la ${d.sigle}`]
            : []),
        ]),
      ];
      await q.query(
        `UPDATE structure SET type = $2, sigle = 'BS', nom = $3, "anciensNoms" = $4::jsonb WHERE id = $1`,
        [s.id, type, nom, JSON.stringify(anciens)],
      );
      // Son chef : la fonction de sa fiche suit (écrite avec le répertoire de la DGRHAS, 17/12/2026)
      const chefs = (await q.query(
        `SELECT a.id FROM agent_recense a JOIN structure s ON s."responsableId" = a.id
          WHERE s.id = $1 AND a.donnees->>'FONCTION_STRUCTURE' = $2`,
        [s.id, ANCIENNE_FONCTION],
      )) as { id: number }[];
      for (const a of chefs) {
        await q.query(
          `UPDATE agent_recense SET donnees = jsonb_set(donnees, '{FONCTION_STRUCTURE}', to_jsonb($2::text)) WHERE id = $1`,
          [a.id, FONCTION],
        );
        avant.fonctions.push(a.id);
      }
    }
    // Les unités vides revenues au démarrage, de bas en haut (BC avant SD)
    for (const v of (await q.query(
      `SELECT id FROM structure WHERE type IN ('SERVICE_DGRHAS', 'BUREAU_DGRHAS') AND sigle IN ('SD', 'BC', 'BR')
          AND nom ~* 'intitulé à compléter' ORDER BY (type = 'BUREAU_DGRHAS') DESC, id`,
    )) as { id: number }[])
      if (await this.estVide(q, v.id))
        await q.query(`DELETE FROM structure WHERE id = $1`, [v.id]);
    // Les circuits encore écrits avec les anciens sigles
    for (const [code, ancien, nouveau] of CIRCUITS)
      await q.query(
        `UPDATE type_prestation SET "etapesInternes" = $3::jsonb
          WHERE code = $1 AND "etapesInternes" = $2::jsonb
            AND EXISTS (SELECT 1 FROM structure WHERE sigle = $4 AND type = 'BUREAU_DGRHAS')`,
        [code, JSON.stringify(ancien), JSON.stringify(nouveau), nouveau[0]],
      );
    if (avant.unites.length || avant.creees.length)
      await q.query(
        `INSERT INTO parametre (cle, valeur, description) VALUES ($1, $2, $3) ON CONFLICT (cle) DO NOTHING`,
        [
          CLE,
          JSON.stringify(avant),
          'Secrétariats des directions centrales avant « Bureau du Secrétariat » (19/12/2026)',
        ],
      );
  }

  public async down(q: QueryRunner): Promise<void> {
    const [p] = (await q.query(`SELECT valeur FROM parametre WHERE cle = $1`, [
      CLE,
    ])) as { valeur: string }[];
    for (const [code, ancien, nouveau] of CIRCUITS)
      await q.query(
        `UPDATE type_prestation SET "etapesInternes" = $3::jsonb WHERE code = $1 AND "etapesInternes" = $2::jsonb`,
        [code, JSON.stringify(nouveau), JSON.stringify(ancien)],
      );
    if (!p) return;
    const avant = JSON.parse(p.valeur) as Avant;
    for (const id of avant.creees)
      if (await this.estVide(q, id))
        await q.query(`DELETE FROM structure WHERE id = $1`, [id]);
    for (const u of avant.unites)
      await q.query(
        `UPDATE structure SET type = $2, sigle = $3, nom = $4, "anciensNoms" = $5::jsonb WHERE id = $1`,
        [u.id, u.type, u.sigle, u.nom, JSON.stringify(u.anciensNoms ?? [])],
      );
    for (const id of avant.fonctions)
      await q.query(
        `UPDATE agent_recense SET donnees = jsonb_set(donnees, '{FONCTION_STRUCTURE}', to_jsonb($2::text)) WHERE id = $1 AND donnees->>'FONCTION_STRUCTURE' = $3`,
        [id, ANCIENNE_FONCTION, FONCTION],
      );
    await q.query(`DELETE FROM parametre WHERE cle = $1`, [CLE]);
  }
}
