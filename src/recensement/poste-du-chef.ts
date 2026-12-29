import { posteResponsable } from '../circuit/catalogue';
import { estLaFonctionDuChef } from '../circuit/fonctions-responsables';
import { enTexte } from '../common/texte';
import type { AncienResponsable } from '../entities';
import { A_LA_DISPOSITION, sqlALaDisposition } from './types-personnel';

/**
 * Le chef qui s'en va laisse son poste (utilisateur, 29/12/2026 : « Oui, vacant ») : mis « à la
 * disposition » de la DGRHAS ou d'une DDEPPSA, il restait affiché comme directeur de son ancienne
 * école. Son poste devient vacant tout seul, et la structure garde qui le tenait : l'écran dit pourquoi
 * il est vacant, et le chef le retrouve si c'était une erreur, tant que personne n'a été nommé.
 */

/** La base, le gestionnaire d'une transaction ou un dépôt. */
interface Requetes {
  query(sql: string, parametres?: unknown[]): Promise<unknown>;
}

/** Une structure dont le poste de chef change de main. */
export interface PosteDuChef {
  id: number;
  type: string;
  sigle: string;
  nom: string;
  cycle: string | null;
  /** « Directeur d'école », « Chef de service »… */
  poste: string;
}
type LigneStructure = Omit<PosteDuChef, 'poste'>;
/** … laissé vacant par un agent. */
export interface PosteLaisse extends PosteDuChef {
  motif: AncienResponsable['motif'];
  le: string;
}

const avecPoste = <T extends LigneStructure>(s: T) => ({
  ...s,
  poste: posteResponsable(s),
});
/** Les lignes d'un UPDATE … RETURNING (TypeORM rend « [lignes, nombre] »). */
const lignesDe = <T>(r: unknown) =>
  (Array.isArray((r as unknown[])[0]) ? (r as unknown[])[0] : r) as T[];
const nette = (fonction: unknown) => enTexte(fonction).trim();

/**
 * Ses postes deviennent vacants. `dans` : seulement ceux de ces structures (« Ne travaille plus ici » :
 * il a pu être nommé ailleurs, ce poste-là reste le sien) ; sans `dans`, tous : il n'a plus de poste.
 */
export async function libererLesPostes(
  q: Requetes,
  /** Sa structure et sa fonction AVANT de partir : s'il les retrouve, il retrouve le poste. */
  agent: { id: number; structureId: number | null; fonction: unknown },
  motif: AncienResponsable['motif'],
  dans?: number[],
): Promise<PosteDuChef[]> {
  const r = await q.query(
    `UPDATE structure
        SET "responsableId" = NULL, "responsableInterim" = false,
            "ancienResponsable" = jsonb_build_object('agentId', $1::int, 'structureId', $2::int,
              'fonction', $3::text, 'interim', "responsableInterim", 'motif', $4::text, 'le', now())
      WHERE "responsableId" = $1::int AND ($5::int[] IS NULL OR id = ANY($5::int[]))
      RETURNING id, type, sigle, nom, cycle`,
    [agent.id, agent.structureId, nette(agent.fonction), motif, dans ?? null],
  );
  return lignesDe<LigneStructure>(r).map(avecPoste);
}

/**
 * Est-il revenu à son poste ? Il a retrouvé la structure et la fonction qu'il avait en partant, ou il
 * est de nouveau dans cette structure avec la fonction de son chef. Remis ici comme simple enseignant,
 * le poste reste vacant.
 */
export function retrouveSonPoste(
  s: LigneStructure,
  ancien: Pick<AncienResponsable, 'structureId' | 'fonction'>,
  agent: { structureId: number | null; fonction: unknown },
) {
  const fonction = nette(agent.fonction);
  return (
    (agent.structureId === ancien.structureId &&
      fonction === ancien.fonction) ||
    (agent.structureId === s.id && estLaFonctionDuChef(fonction, s))
  );
}

/**
 * Les postes qu'il avait laissés lui reviennent s'il y est revenu, d'après sa fiche telle qu'elle est
 * dans la base, et si personne n'a été nommé entre-temps.
 */
export async function rendreLesPostes(
  q: Requetes,
  agentId: number,
): Promise<(PosteDuChef & { titulaire: string })[]> {
  const laisses = (await q.query(
    `SELECT s.id, s.type, s.sigle, s.nom, s.cycle, s."ancienResponsable" AS ancien, a."nomComplet" AS titulaire,
            a."structureId", a.donnees->>'FONCTION_STRUCTURE' AS fonction
       FROM structure s JOIN agent_recense a ON a.id = (s."ancienResponsable"->>'agentId')::int
      WHERE a.id = $1 AND a.retrait IS NULL AND s.actif AND s."responsableId" IS NULL
        AND a.donnees->>'STATUT_ACTIVITE' IS DISTINCT FROM '${A_LA_DISPOSITION}'
        AND NOT ${sqlALaDisposition('a.id', 'a."structureId"')}`,
    [agentId],
  )) as (LigneStructure & {
    ancien: AncienResponsable;
    titulaire: string;
    structureId: number | null;
    fonction: string | null;
  })[];
  const siens = laisses.filter((s) => retrouveSonPoste(s, s.ancien, s));
  if (!siens.length) return [];
  await q.query(
    `UPDATE structure
        SET "responsableId" = $1, "ancienResponsable" = NULL,
            "responsableInterim" = coalesce(("ancienResponsable"->>'interim')::boolean, false)
      WHERE id = ANY($2::int[]) AND "responsableId" IS NULL`,
    [agentId, siens.map((s) => s.id)],
  );
  return siens.map(({ id, type, sigle, nom, cycle, titulaire }) =>
    avecPoste({ id, type, sigle, nom, cycle, titulaire }),
  );
}

/** Ceux dont le poste est resté vacant après leur départ (peu : lus d'un coup avant un import). */
export async function chefsQuiOntLaisseLeurPoste(q: Requetes) {
  const l = (await q.query(
    `SELECT DISTINCT ("ancienResponsable"->>'agentId')::int AS id FROM structure
      WHERE "responsableId" IS NULL AND "ancienResponsable" IS NOT NULL`,
  )) as { id: number }[];
  return new Set(l.map((x) => x.id));
}

/** Les postes que ces agents ont laissés et qui sont encore vacants, par agent (contrôle, fiche). */
export async function postesLaisses(q: Requetes, agentIds: number[]) {
  const par = new Map<number, PosteLaisse[]>();
  if (!agentIds.length) return par;
  const l = (await q.query(
    `SELECT id, type, sigle, nom, cycle, "ancienResponsable"->>'motif' AS motif, "ancienResponsable"->>'le' AS le,
            ("ancienResponsable"->>'agentId')::int AS "agentId"
       FROM structure
      WHERE actif AND "responsableId" IS NULL AND ("ancienResponsable"->>'agentId')::int = ANY($1::int[])
      ORDER BY id`,
    [[...new Set(agentIds)]],
  )) as (Omit<PosteLaisse, 'poste'> & { agentId: number })[];
  for (const { agentId, ...s } of l)
    par.set(agentId, [...(par.get(agentId) ?? []), avecPoste(s)]);
  return par;
}

/** Pourquoi le poste d'une structure est vacant : qui l'a laissé, comment et quand. */
export interface DepartDuChef {
  id: number;
  nom: string;
  motif: AncienResponsable['motif'];
  le: string;
}
/** Vide : quelqu'un est en poste, ou personne ne sait qui y était. */
export const departDuChef = (
  s: {
    responsableId: number | null;
    ancienResponsable?: AncienResponsable | null;
  },
  nom: string | null | undefined,
): DepartDuChef | null =>
  !s.responsableId && s.ancienResponsable && nom
    ? {
        id: s.ancienResponsable.agentId,
        nom,
        motif: s.ancienResponsable.motif,
        le: s.ancienResponsable.le,
      }
    : null;
