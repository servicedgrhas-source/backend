/**
 * La toute première prise de service (30/12/2026) : d'elle partent les années de service. Celle qui est
 * notée sur la fiche passe toujours avant (« Oui, c'est l'actuelle », ou sa date) ; sinon, la plus ancienne
 * prise de service écrite : l'actuelle, une affectation ou une nomination successive.
 *
 * Seuls les fonctionnaires et les contractuels en ont : le temps de volontaire ou de communautaire ne compte
 * pas. Une date d'avant leur recrutement n'est donc jamais prise, même notée ; et aucune n'est prise toute
 * seule pour un ancien volontaire ou communautaire dont la date de recrutement n'est pas écrite.
 */
export const QUESTION_PREMIERE_PRISE = 'PREMIERE_PRISE_SERVICE';
export const DATE_PREMIERE_PRISE = 'DATE_PREMIERE_PRISE_SERVICE';

/** Ceux qui ont des années de service. */
export const SQL_ANCIENNETE_CONCERNE = `a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL')`;

/** En SQL (« a » : agent_recense) : AAAA-MM-JJ, ou NULL. L'écran suit la même règle (frontend, lib/premiere-prise.ts). */
const EST_UNE_DATE = `~ '^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}$'`;
const LIRE = (v: string) => `CASE WHEN ${v} ${EST_UNE_DATE} THEN ${v} END`;
const lignesSql = (k: string) =>
  `SELECT l->>'DATE' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.donnees->'${k}') = 'array' THEN a.donnees->'${k}' ELSE '[]'::jsonb END) l`;
/** Celle qui est notée sur la fiche, si elle n'est pas d'avant son recrutement. */
const DEPUIS_RECRUTEMENT = (d: string) =>
  `(coalesce(a.donnees->>'DATE_RECRUTEMENT', '') !${EST_UNE_DATE} OR ${d} >= a.donnees->>'DATE_RECRUTEMENT')`;
const SQL_NOTEE = `CASE WHEN a.donnees->>'${QUESTION_PREMIERE_PRISE}' = 'OUI' THEN ${LIRE(`(a.donnees->>'DATE_PRISE_SERVICE')`)}
  ELSE ${LIRE(`(a.donnees->>'${DATE_PREMIERE_PRISE}')`)} END`;
/** La plus ancienne écrite. */
const SQL_PLUS_ANCIENNE = `(SELECT min(p.d) FROM (SELECT a.donnees->>'DATE_PRISE_SERVICE'
    UNION ALL ${lignesSql('AFFECTATIONS_SUCCESSIVES')}
    UNION ALL ${lignesSql('NOMINATIONS')}) p(d)
  WHERE p.d ${EST_UNE_DATE}
    AND CASE WHEN coalesce(a.donnees->>'DATE_RECRUTEMENT', '') ${EST_UNE_DATE} THEN p.d >= a.donnees->>'DATE_RECRUTEMENT'
      -- (sans date de recrutement, rien ne dit si cette date est d'avant ou d'après)
      ELSE NOT coalesce(a.parcours @> '[{"statut":"VOLONTAIRE"}]'::jsonb OR a.parcours @> '[{"statut":"COMMUNAUTAIRE"}]'::jsonb, false) END)`;
/** (la plupart des fiches n'ont aucune de ces rubriques : vu d'abord, le total va bien plus vite) */
const RUBRIQUES = [
  'DATE_PRISE_SERVICE',
  DATE_PREMIERE_PRISE,
  'AFFECTATIONS_SUCCESSIVES',
  'NOMINATIONS',
];
export const SQL_PREMIERE_PRISE = `CASE WHEN NOT ${SQL_ANCIENNETE_CONCERNE} OR NOT a.donnees ?| ARRAY[${RUBRIQUES.map((x) => `'${x}'`).join(', ')}] THEN NULL
  ELSE coalesce((SELECT n.d FROM (SELECT ${SQL_NOTEE}) n(d) WHERE ${DEPUIS_RECRUTEMENT('n.d')}), ${SQL_PLUS_ANCIENNE}) END`;
