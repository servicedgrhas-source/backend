import type { UtilisateurConnecte } from '../auth/auth';
import { posteResponsable } from '../circuit/catalogue';
import { estLaFonctionDuChef } from '../circuit/fonctions-responsables';
import { enTexte } from '../common/texte';
import type { JournalService } from '../core/core.service';
import type { AncienResponsable } from '../entities';
import { A_LA_DISPOSITION, sqlALaDisposition } from './types-personnel';

/**
 * Le chef qui s'en va laisse son poste (utilisateur, 29/12/2026 : « Oui, vacant ») : mis « à la
 * disposition », muté ailleurs, retraité ou décédé, il restait affiché comme directeur de son ancienne
 * école. La base le rend vacant toute seule, quel que soit le chemin (déclencheur poste_suit_chef, migration
 * PosteSuitLeChef), et la structure garde qui le tenait : l'écran dit pourquoi il est vacant, et le chef le
 * retrouve si c'était une erreur, tant que personne n'a été nommé.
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
  /** Où sa fiche était en partant. */
  de: number | null;
}

const avecPoste = <T extends LigneStructure>(s: T) => ({
  ...s,
  poste: posteResponsable(s),
});
/** Les lignes d'un UPDATE … RETURNING (TypeORM rend « [lignes, nombre] »). */
const lignesDe = <T>(r: unknown) =>
  (Array.isArray((r as unknown[])[0]) ? (r as unknown[])[0] : r) as T[];
const nette = (fonction: unknown) => enTexte(fonction).trim();
/** Une école par son nom, une administration par son sigle. */
export const nomCourt = (s: { type: string; sigle: string; nom: string }) =>
  s.type === 'ETABLISSEMENT' ? s.nom : s.sigle || s.nom;
/** « Directeur d'école, EP Exemple » : le poste et sa structure (l'écran le montre tel quel). */
export const posteEnClair = (p: PosteDuChef) => `${p.poste}, ${nomCourt(p)}`;

/**
 * Ses postes dans ces structures deviennent vacants, même si sa fiche n'a pas changé de structure (« Ne
 * travaille plus ici », nommé ailleurs) ; un poste qu'on lui a donné ailleurs reste le sien.
 */
export async function libererLesPostes(
  q: Requetes,
  /** Sa structure et sa fonction AVANT de partir : s'il les retrouve, il retrouve le poste. */
  agent: { id: number; structureId: number | null; fonction: unknown },
  motif: AncienResponsable['motif'],
  dans: number[],
) {
  if (dans.length)
    await q.query(
      `UPDATE structure
          SET "responsableId" = NULL, "responsableInterim" = false,
              "ancienResponsable" = jsonb_build_object('agentId', $1::int, 'structureId', $2::int, 'fonction', $3::text,
                'interim', "responsableInterim", 'motif', $4::text, 'le', now(), 'aSigner', true)
        WHERE "responsableId" = $1::int AND id = ANY($5::int[])`,
      [agent.id, agent.structureId, nette(agent.fonction), motif, dans],
    );
}

/**
 * Nommé ici : les postes qu'il tenait ailleurs, même si sa fiche était déjà ici (la base, elle, n'a rien vu
 * bouger). Un intérim ailleurs reste le sien.
 */
export async function quitterSesAutresPostes(
  q: Requetes,
  agent: Parameters<typeof libererLesPostes>[1],
  ici: number,
) {
  const l = (await q.query(`SELECT postes_quittes($1, $2, $2) AS id`, [
    agent.id,
    ici,
  ])) as { id: number }[];
  await libererLesPostes(
    q,
    agent,
    'MUTE',
    l.map((x) => x.id),
  );
}

/** Un poste que son chef vient de laisser : qui, pourquoi, et où il est maintenant. */
export interface Depart extends PosteDuChef {
  agentId: number;
  titulaire: string;
  motif: AncienResponsable['motif'];
  vers: string | null;
}
/** Où écrire un changement, et au nom de qui. */
interface AuJournal {
  journal: Pick<JournalService, 'log'>;
  u: UtilisateurConnecte;
}
/**
 * Les postes que ces agents viennent de laisser, à dire à l'écran : la base les a rendus vacants, le journal
 * dit maintenant qui a fait le changement. `motif` : ce que l'équipe a dit (« ne travaille plus ici »),
 * quand la base ne voit qu'un changement de structure.
 */
export async function signerLesDeparts(
  q: Requetes,
  { journal, u }: AuJournal,
  agentIds: number[],
  motif?: AncienResponsable['motif'],
): Promise<Depart[]> {
  if (!agentIds.length) return [];
  const r = await q.query(
    `UPDATE structure s
        SET "ancienResponsable" = (s."ancienResponsable" - 'aSigner')
              || jsonb_build_object('motif', coalesce($2::text, s."ancienResponsable"->>'motif'))
       FROM agent_recense a LEFT JOIN structure v ON v.id = a."structureId"
      WHERE a.id = ANY($1::int[]) AND (s."ancienResponsable"->>'agentId')::int = a.id
        AND s."responsableId" IS NULL AND s.actif AND (s."ancienResponsable"->>'aSigner')::boolean
        AND (s."ancienResponsable"->>'le')::timestamptz > now() - interval '15 minutes'
      RETURNING s.id, s.type, s.sigle, s.nom, s.cycle, a.id AS "agentId", a."nomComplet" AS titulaire,
        s."ancienResponsable"->>'motif' AS motif,
        CASE WHEN v.type = 'ETABLISSEMENT' THEN v.nom ELSE coalesce(nullif(v.sigle, ''), v.nom) END AS vers`,
    [[...new Set(agentIds)], motif ?? null],
  );
  const departs = lignesDe<Omit<Depart, 'poste'>>(r).map(avecPoste);
  for (const p of departs)
    await journal.log(u, 'STRUCTURE_POSTE_VACANT', 'structure', String(p.id), {
      type: p.type,
      sigle: p.sigle,
      poste: p.poste,
      responsable: p.titulaire,
      motif: p.motif,
      ...(p.motif === 'MUTE' && p.vers ? { vers: p.vers } : {}),
    });
  return departs;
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
 * dans la base, et si personne n'a été nommé entre-temps ; le journal le dit.
 */
export async function rendreLesPostes(
  q: Requetes,
  { journal, u }: AuJournal,
  agentId: number,
) {
  const laisses = (await q.query(
    `SELECT s.id, s.type, s.sigle, s.nom, s.cycle, s."ancienResponsable" AS ancien, a."nomComplet" AS titulaire,
            a."structureId", a.donnees->>'FONCTION_STRUCTURE' AS fonction
       FROM structure s JOIN agent_recense a ON a.id = (s."ancienResponsable"->>'agentId')::int
      WHERE a.id = $1 AND a.retrait IS NULL AND s.actif AND s."responsableId" IS NULL
        AND a.donnees->>'STATUT_ACTIVITE' IS DISTINCT FROM '${A_LA_DISPOSITION}'
        AND coalesce(a.donnees->>'POSITION', '') NOT IN ('RETRAITE', 'DECEDE')
        AND NOT ${sqlALaDisposition('a.id', 'a."structureId"')}`,
    [agentId],
  )) as (LigneStructure & {
    ancien: AncienResponsable;
    titulaire: string;
    structureId: number | null;
    fonction: string | null;
  })[];
  const siens = laisses.filter((s) => retrouveSonPoste(s, s.ancien, s));
  if (!siens.length) return;
  await q.query(
    `UPDATE structure
        SET "responsableId" = $1, "ancienResponsable" = NULL,
            "responsableInterim" = coalesce(("ancienResponsable"->>'interim')::boolean, false)
      WHERE id = ANY($2::int[]) AND "responsableId" IS NULL`,
    [agentId, siens.map((s) => s.id)],
  );
  for (const s of siens)
    await journal.log(u, 'STRUCTURE_POSTE_RENDU', 'structure', String(s.id), {
      type: s.type,
      sigle: s.sigle,
      poste: posteResponsable(s),
      responsable: s.titulaire,
    });
}

/** Un poste de chef que quelqu'un tient aujourd'hui, en clair. */
export interface PosteTenu {
  id: number;
  poste: string;
  /** Intérim tenu ailleurs que là où il est : changer de structure ne le lui retire pas. */
  ailleurs: boolean;
}
/** Les postes de chef de ces agents, par agent : dits avant de les déplacer. */
export async function postesTenus(q: Requetes, agentIds: number[]) {
  const par = new Map<number, PosteTenu[]>();
  if (!agentIds.length) return par;
  const l = (await q.query(
    `SELECT s.id, s.type, s.sigle, s.nom, s.cycle, a.id AS "agentId",
            (s."responsableInterim" AND s.id IS DISTINCT FROM a."structureId") AS ailleurs
       FROM structure s JOIN agent_recense a ON a.id = s."responsableId"
      WHERE a.id = ANY($1::int[]) AND s.actif
      ORDER BY s.id`,
    [[...new Set(agentIds)]],
  )) as (LigneStructure & { agentId: number; ailleurs: boolean })[];
  for (const { agentId, ailleurs, ...s } of l)
    par.set(agentId, [
      ...(par.get(agentId) ?? []),
      { id: s.id, poste: posteEnClair(avecPoste(s)), ailleurs },
    ]);
  return par;
}

/** Ceux qu'il laisserait en passant dans cette structure : la règle de la base elle-même. */
export async function postesQuittes(
  q: Requetes,
  agent: { id: number; structureId: number | null },
  vers: number,
) {
  const l = (await q.query(
    `SELECT id, type, sigle, nom, cycle FROM structure
      WHERE actif AND id IN (SELECT postes_quittes($1, $2, $3)) ORDER BY id`,
    [agent.id, agent.structureId, vers],
  )) as LigneStructure[];
  return l.map((s) => posteEnClair(avecPoste(s)));
}

/**
 * Beaucoup de fiches d'un coup (import, écoles rattachées, décision annulée) : les postes laissés sont dits,
 * ceux où leur chef est revenu lui sont rendus.
 */
export async function suivreLesChefs(
  q: Requetes,
  qui: AuJournal,
  agentIds: number[],
) {
  const laisses = await signerLesDeparts(q, qui, agentIds);
  if (!agentIds.length) return laisses;
  const partis = (await q.query(
    `SELECT DISTINCT ("ancienResponsable"->>'agentId')::int AS id FROM structure
      WHERE actif AND "responsableId" IS NULL AND ("ancienResponsable"->>'agentId')::int = ANY($1::int[])`,
    [agentIds],
  )) as { id: number }[];
  for (const p of partis) await rendreLesPostes(q, qui, p.id);
  return laisses;
}

/** Les postes que ces agents ont laissés et qui sont encore vacants, par agent (contrôle, fiche). */
export async function postesLaisses(q: Requetes, agentIds: number[]) {
  const par = new Map<number, PosteLaisse[]>();
  if (!agentIds.length) return par;
  const l = (await q.query(
    `SELECT id, type, sigle, nom, cycle, "ancienResponsable"->>'motif' AS motif, "ancienResponsable"->>'le' AS le,
            ("ancienResponsable"->>'structureId')::int AS de, ("ancienResponsable"->>'agentId')::int AS "agentId"
       FROM structure
      WHERE actif AND "responsableId" IS NULL AND ("ancienResponsable"->>'agentId')::int = ANY($1::int[])
      ORDER BY id`,
    [[...new Set(agentIds)]],
  )) as (Omit<PosteLaisse, 'poste'> & { agentId: number })[];
  for (const { agentId, ...s } of l)
    par.set(agentId, [...(par.get(agentId) ?? []), avecPoste(s)]);
  return par;
}

/** Est-ce cette modification de sa fiche qui lui a fait laisser ce poste ? La rejeter le lui rend. */
export const laisseParCeChangement = (
  champs: Record<string, { avant: unknown; apres: unknown }>,
  p: Pick<PosteLaisse, 'motif' | 'de'>,
) =>
  p.motif === 'MUTE'
    ? !!champs.STRUCTURE && (champs.STRUCTURE.avant ?? null) === p.de
    : p.motif === 'RETRAITE' || p.motif === 'DECEDE'
      ? champs.POSITION?.apres === p.motif
      : champs.STATUT_ACTIVITE?.apres === A_LA_DISPOSITION;

/** Pourquoi le poste d'une structure est vacant : qui l'a laissé, comment et quand. */
export interface DepartDuChef {
  id: number;
  nom: string;
  motif: AncienResponsable['motif'];
  le: string;
  /** Muté : où il est aujourd'hui. */
  vers: string | null;
}
/** Vide : quelqu'un est en poste, ou personne ne sait qui y était. */
export const departDuChef = (
  s: {
    id: number;
    responsableId: number | null;
    ancienResponsable?: AncienResponsable | null;
  },
  qui: { nom: string } | null | undefined,
  /** Sa structure d'aujourd'hui. */
  ou:
    { id: number; type: string; sigle: string; nom: string } | null | undefined,
): DepartDuChef | null =>
  !s.responsableId && s.ancienResponsable && qui
    ? {
        id: s.ancienResponsable.agentId,
        nom: qui.nom,
        motif: s.ancienResponsable.motif,
        le: s.ancienResponsable.le,
        vers:
          s.ancienResponsable.motif === 'MUTE' && ou && ou.id !== s.id
            ? nomCourt(ou)
            : null,
      }
    : null;
