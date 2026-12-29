/*
 * Fondre des écoles enregistrées deux fois (26/12/2026) : tout ce qui cite la fiche en double passe
 * à la vraie école (agents, classes, emplois du temps, présences, constats du recensement…). Les
 * tables sont lues dans la base, pas dans une liste : une table ajoutée demain sera suivie aussi.
 */

/** Le gestionnaire d'une transaction, ou un QueryRunner. */
export interface Requetes {
  query(sql: string, parametres?: unknown[]): Promise<any>;
}

/** Lignes changées par un UPDATE (TypeORM rend « [lignes, nombre] »). */
const maj = async (q: Requetes, sql: string, p: unknown[]) =>
  Number(((await q.query(sql, p)) as [unknown, number])[1] ?? 0);

const PAIRES = `p(de, vers) AS (SELECT * FROM unnest($1::int[], $2::int[]))`;
const tableau = (colonne: string) =>
  `CASE WHEN jsonb_typeof(${colonne}) = 'array' THEN ${colonne} ELSE '[]'::jsonb END`;

/**
 * Fait passer de `de` à `vers` tout ce qui cite une structure. Une table qui n'admet qu'une ligne par
 * école (l'emploi du temps d'une année, les classes déclarées…) : la ligne de `vers` est gardée, celle
 * de `de` reste sur l'ancienne fiche (`restes`).
 */
export async function deplacerVers(
  q: Requetes,
  paires: { de: number; vers: number }[],
): Promise<{
  deplaces: Record<string, number>;
  restes: Record<string, number>;
}> {
  const p = [paires.map((x) => x.de), paires.map((x) => x.vers)];
  const deplaces: Record<string, number> = {};
  const restes: Record<string, number> = {};
  const ajouter = (r: Record<string, number>, table: string, n: number) => {
    if (n) r[table] = (r[table] ?? 0) + n;
  };
  const colonnes = (await q.query(
    `SELECT c.table_name AS "table", c.column_name AS colonne, c.data_type AS type,
            coalesce((SELECT json_agg((SELECT json_agg(a.attname ORDER BY a.attnum) FROM pg_attribute a
                                        WHERE a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)))
                        FROM pg_index i
                       WHERE i.indisunique AND i.indrelid = format('%I.%I', c.table_schema, c.table_name)::regclass), '[]') AS uniques
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = current_schema()
        AND (c.column_name ~ '^structure[A-Za-z]*Id$' AND c.data_type = 'integer' AND c.table_name <> 'structure'
          OR c.column_name IN ('circuit', 'structures', 'agent') AND c.data_type = 'jsonb')
      ORDER BY 1, 2`,
  )) as { table: string; colonne: string; type: string; uniques: string[][] }[];

  for (const c of colonnes) {
    const t = `"${c.table}"`;
    const k = `"${c.colonne}"`;
    if (c.type === 'integer') {
      const uniques = c.uniques
        .filter((u) => u.includes(c.colonne))
        .map((u) => u.filter((x) => x !== c.colonne));
      if (!uniques.length) {
        ajouter(
          deplaces,
          c.table,
          await maj(
            q,
            `WITH ${PAIRES} UPDATE ${t} t SET ${k} = p.vers FROM p WHERE t.${k} = p.de`,
            p,
          ),
        );
        continue;
      }
      ajouter(
        deplaces,
        c.table,
        await maj(
          q,
          `WITH ${PAIRES}, l AS (
             SELECT t.ctid AS ligne, p.vers, ${uniques
               .map(
                 (u, i) =>
                   `row_number() OVER (PARTITION BY p.vers${u.map((x) => `, t."${x}"`).join('')} ORDER BY p.de) AS r${i}`,
               )
               .join(', ')}
               FROM ${t} t JOIN p ON p.de = t.${k}
              WHERE ${uniques
                .map(
                  (u) =>
                    `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.${k} = p.vers${u.map((x) => ` AND x."${x}" = t."${x}"`).join('')})`,
                )
                .join(' AND ')})
           UPDATE ${t} t SET ${k} = l.vers FROM l
            WHERE t.ctid = l.ligne AND ${uniques.map((_, i) => `l.r${i} = 1`).join(' AND ')}`,
          p,
        ),
      );
      const [{ n }] = (await q.query(
        `SELECT count(*)::int AS n FROM ${t} WHERE ${k} = ANY($1::int[])`,
        [p[0]],
      )) as { n: number }[];
      ajouter(restes, c.table, n);
    } else if (c.colonne === 'circuit')
      // Étapes d'une demande : l'école en double devient la vraie (visas et dates gardés)
      ajouter(
        deplaces,
        c.table,
        await maj(
          q,
          `WITH ${PAIRES} UPDATE ${t} t SET ${k} = (
             SELECT jsonb_agg(CASE WHEN p.vers IS NULL THEN e
                                   ELSE e || jsonb_build_object('structureId', p.vers, 'sigle', s.sigle, 'nom', s.nom) END ORDER BY o)
               FROM jsonb_array_elements(${tableau(`t.${k}`)}) WITH ORDINALITY AS x(e, o)
               LEFT JOIN p ON p.de::text = e->>'structureId' LEFT JOIN structure s ON s.id = p.vers)
           WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(${tableau(`t.${k}`)}) e JOIN p ON p.de::text = e->>'structureId')`,
          p,
        ),
      );
    else if (c.colonne === 'structures')
      ajouter(
        deplaces,
        c.table,
        await maj(
          q,
          `WITH ${PAIRES} UPDATE ${t} t SET ${k} = (
             SELECT jsonb_agg(DISTINCT coalesce(p.vers, v::int))
               FROM jsonb_array_elements_text(${tableau(`t.${k}`)}) v LEFT JOIN p ON p.de::text = v)
           WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(${tableau(`t.${k}`)}) v JOIN p ON p.de::text = v)`,
          p,
        ),
      );
    // Fiche de l'agent recopiée dans une demande
    else
      ajouter(
        deplaces,
        c.table,
        await maj(
          q,
          `WITH ${PAIRES} UPDATE ${t} t SET ${k} = jsonb_set(t.${k}, '{structureId}', to_jsonb(p.vers))
             FROM p WHERE jsonb_typeof(t.${k}) = 'object' AND t.${k}->>'structureId' = p.de::text`,
          p,
        ),
      );
  }
  ajouter(
    deplaces,
    'structure',
    await maj(
      q,
      `WITH ${PAIRES} UPDATE structure t SET "parentId" = p.vers FROM p WHERE t."parentId" = p.de`,
      p,
    ),
  );
  return { deplaces, restes };
}

interface FicheEcole {
  id: number;
  nom: string;
  anciensNoms: string[] | null;
  [colonne: string]: unknown;
}

/** Ce que la vraie école prend à son double si elle ne l'a pas : la première colonne décide. */
const A_COMPLETER: [string, string][][] = [
  [['code', 'text']],
  [['zone', 'text']],
  [
    ['localite', 'text'],
    ['typeLocalite', 'text'],
  ],
  [['quartier', 'text']],
  [['adresse', 'text']],
  [
    ['latitude', 'float8'],
    ['longitude', 'float8'],
    ['precisionGps', 'real'],
    ['localiseLe', 'timestamptz'],
    ['localisePar', 'text'],
  ],
  [
    ['photo', 'text'],
    ['photoMime', 'text'],
    ['photoLe', 'timestamptz'],
    ['photoPar', 'text'],
  ],
  [['reglagesEdt', 'jsonb']],
  [
    ['responsableId', 'int'],
    ['responsableInterim', 'boolean'],
    ['ancienResponsable', 'jsonb'],
  ],
];
const COLONNES = A_COMPLETER.flat();

/**
 * Fond chaque école `fermer` dans `garder`. La fiche en double n'est pas effacée : elle est fermée, et
 * son nom reste reconnu sous la vraie école (anciens noms). À faire dans une transaction.
 */
export async function fondreEcoles(
  q: Requetes,
  paires: { fermer: number; garder: number }[],
) {
  const fermees = paires.map((p) => p.fermer);
  const fiches = new Map(
    (
      (await q.query(
        `SELECT id, nom, "anciensNoms", ${COLONNES.map(([c]) => `"${c}"`).join(', ')}
           FROM structure WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
        [[...fermees, ...paires.map((p) => p.garder)]],
      )) as FicheEcole[]
    ).map((s) => [s.id, s]),
  );
  const agents = (await q.query(
    `SELECT id, "structureId" AS ecole FROM agent_recense WHERE "structureId" = ANY($1::int[]) ORDER BY id`,
    [fermees],
  )) as { id: number; ecole: number }[];
  const classesDe = async () =>
    (
      (await q.query(
        `SELECT coalesce(sum(nombre), 0)::int AS n FROM classes_declarees WHERE "structureId" = ANY($1::int[])`,
        [fermees],
      )) as { n: number }[]
    )[0].n;
  const classes = await classesDe();

  const { deplaces, restes } = await deplacerVers(
    q,
    paires.map((p) => ({ de: p.fermer, vers: p.garder })),
  );
  // Le lieu de service et le département des agents suivent leur école (déclencheur de la base) ;
  // la rubrique Inspection prend celle de la vraie école
  await q.query(
    `UPDATE agent_recense a SET donnees = jsonb_set(a.donnees, '{INSPECTION}', to_jsonb(i.nom::text))
       FROM structure s JOIN structure i ON i.id = s."parentId" AND i.type = 'INSPECTION'
      WHERE a.id = ANY($1::int[]) AND s.id = a."structureId" AND a.donnees ? 'INSPECTION'
        AND a.donnees->>'INSPECTION' IS DISTINCT FROM i.nom`,
    [agents.map((a) => a.id)],
  );

  const vraies = new Map<number, FicheEcole>();
  for (const p of paires) {
    const f = fiches.get(p.fermer)!;
    const g = vraies.get(p.garder) ?? { ...fiches.get(p.garder)! };
    vraies.set(p.garder, g);
    g.anciensNoms = [
      ...new Set([...(g.anciensNoms ?? []), f.nom, ...(f.anciensNoms ?? [])]),
    ].filter((n) => n && n !== g.nom);
    for (const bloc of A_COMPLETER)
      if (g[bloc[0][0]] == null && f[bloc[0][0]] != null)
        for (const [c] of bloc) g[c] = f[c];
    // (poste vacant des deux côtés : on sait toujours qui l'a laissé, il le retrouve s'il revient)
    if (g.responsableId == null) g.ancienResponsable ??= f.ancienResponsable;
  }
  await q.query(
    `UPDATE structure s SET "anciensNoms" = v."anciensNoms", ${COLONNES.map(([c]) => `"${c}" = v."${c}"`).join(', ')}
       FROM jsonb_to_recordset($1::jsonb) AS v(id int, "anciensNoms" jsonb, ${COLONNES.map(([c, t]) => `"${c}" ${t}`).join(', ')})
      WHERE s.id = v.id`,
    [JSON.stringify([...vraies.values()])],
  );
  // (son chef est passé dans la vraie école avec les autres : la base a cru qu'il laissait son poste)
  await q.query(
    `UPDATE structure SET actif = false, "responsableId" = NULL, "responsableInterim" = false,
            "ancienResponsable" = CASE WHEN "ancienResponsable" ? 'aSigner' THEN NULL ELSE "ancienResponsable" END
      WHERE id = ANY($1::int[])`,
    [fermees],
  );
  return {
    ecoles: paires.length,
    agents,
    classes: classes - (await classesDe()),
    deplaces,
    restes,
  };
}
