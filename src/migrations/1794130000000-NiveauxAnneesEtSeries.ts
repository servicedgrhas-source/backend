import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DG (11/12/2026) : un niveau est une année d'études de son cycle (6e = 1re année du collège,
 * terminale = 3e année du lycée) et, au lycée, une série. Deux écritures d'une même année ne font
 * qu'un niveau. Cette migration :
 * - marque les cycles qui ont des séries (lycée et post-alphabétisation du second degré) ;
 * - crée le référentiel des séries (A2, A4, C, D, celles qui existent dans les niveaux) ;
 * - donne à chaque niveau son année d'études (d'après son rang dans la numérotation des cycles,
 *   collège 7 à 10, lycée 11 à 13…) et sa série, lue dans son nom (« Terminale A4 », « TC »).
 * Les doublons restent : la page Référentiels › Niveaux les signale, le DG choisit lequel garder.
 */
export class NiveauxAnneesEtSeries1794130000000 implements MigrationInterface {
  name = 'NiveauxAnneesEtSeries1794130000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE referentiel SET donnees = donnees || '{"avecSeries": true}'::jsonb
        WHERE type = 'CYCLE' AND code IN ('LYCEE', 'POST-ALPHA S2')`,
    );
    const series: [string, string][] = [
      ['A2', 'Littéraire, avec le latin'],
      ['A4', 'Littéraire, avec une langue vivante (espagnol, chinois, russe, allemand)'],
      ['C', 'Scientifique, dominante mathématiques'],
      ['D', 'Scientifique, dominante sciences de la vie et de la Terre'],
    ];
    for (const [i, [code, description]] of series.entries())
      await q.query(
        `INSERT INTO referentiel (type, code, libelle, "libelleNormalise", parent, "departementId", donnees, actif, ordre, source)
         SELECT 'SERIE', $1::varchar, $1::varchar, $1::varchar, NULL, NULL, $2::jsonb, true, $3::int, 'SAISIE'
          WHERE NOT EXISTS (SELECT 1 FROM referentiel WHERE type = 'SERIE' AND code = $1::varchar)`,
        [code, JSON.stringify({ description }), i],
      );

    const cycles = new Map<string, { min: number; series: boolean }>(
      (
        await q.query(
          `SELECT code, coalesce((donnees->>'niveauMin')::int, 0) AS min, coalesce((donnees->>'avecSeries')::boolean, false) AS series
             FROM referentiel WHERE type = 'CYCLE'`,
        )
      ).map((c: { code: string; min: number; series: boolean }) => [c.code, { min: Number(c.min), series: c.series }]),
    );
    const niveaux: { id: number; code: string; libelle: string; parent: string; ordre: number; donnees: Record<string, unknown> }[] =
      await q.query(`SELECT id, code, libelle, parent, ordre, donnees FROM referentiel WHERE type = 'NIVEAU'`);
    // L'année se lit d'abord dans le nom (« Première A4 », et pour la post-alphabétisation la classe
    // entre parenthèses de la description, « (2nde A2) ») : l'ancien système range mal certains niveaux
    const ANNEES: [RegExp, number][] = [
      [/\b(2NDE|SECONDE)\b/, 1],
      [/\b(1ERE|PREMIERE)\b/, 2],
      [/\b(TERMINALE|T ?A\d|TC|TD)\b/, 3],
      [/\b(6EME|SIXIEME)\b/, 1],
      [/\b(5EME|CINQUIEME)\b/, 2],
      [/\b(4EME|QUATRIEME)\b/, 3],
      [/\b(3EME|TROISIEME)\b/, 4],
    ];
    const cle = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase();
    for (const n of niveaux) {
      if (n.donnees?.annee) continue;
      const c = cycles.get(n.parent);
      const entreParentheses = /\(([^)]*)\)/.exec(String(n.donnees?.description ?? ''))?.[1] ?? '';
      const texte = cle(`${n.libelle} ${entreParentheses}`);
      let annee: number | null = ANNEES.find(([r]) => r.test(texte))?.[1] ?? null;
      if (!annee && c && c.min > 0 && n.ordre >= c.min) annee = n.ordre - c.min + 1;
      // Préscolaire (rang 0) : le chiffre du code (P-1, P-2, P-3)
      if (!annee) {
        const m = /^[A-Z]+-?(\d{1,2})$/.exec(n.code);
        if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) annee = Number(m[1]);
      }
      let serie: string | null = null;
      if (c?.series) {
        const dernier = n.libelle.trim().toUpperCase().split(/\s+/).pop() ?? '';
        const m = /^T?(A\d|C|D)$/.exec(dernier);
        if (m) serie = m[1];
      }
      // L'ordre d'affichage suit l'année (rang dans la numérotation des cycles, comme à la saisie)
      const ordre = annee ? (c && c.min > 0 ? c.min - 1 : 0) + annee : n.ordre;
      await q.query(`UPDATE referentiel SET donnees = donnees || $2::jsonb, ordre = $3 WHERE id = $1`, [
        n.id,
        JSON.stringify({ ...(annee ? { annee } : {}), serie }),
        ordre,
      ]);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE referentiel SET donnees = donnees - 'annee' - 'serie' WHERE type = 'NIVEAU'`);
    await q.query(`DELETE FROM referentiel WHERE type = 'SERIE'`);
    await q.query(`UPDATE referentiel SET donnees = donnees - 'avecSeries' WHERE type = 'CYCLE'`);
  }
}
