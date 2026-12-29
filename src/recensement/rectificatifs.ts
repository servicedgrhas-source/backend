import { cleCompacte, enTexte } from '../common/texte';

/**
 * Le rectificatif d'une note (29/12/2026) : la note qui en corrige une autre, quand le nom, la date ou
 * le lieu y étaient mal écrits. On garde son numéro, ses lettres, sa date et son scan, pour information :
 * rien d'autre ne change dans le système. « Non » : la question a été posée, il n'y en a pas ; « Oui » :
 * il y en a un, sa référence reste à écrire.
 */
export const estRectificatif = (code: string) =>
  /^RECTIFICATIF(_|$)/.test(code);

/** « Non » : il n'y a pas de rectificatif (la question n'est plus posée, il n'y a rien à montrer). */
export const pasDeRectificatif = (code: string, v: unknown) =>
  estRectificatif(code) && cleCompacte(v) === 'NON';

/** Le rectificatif en clair (« Rectificatif n° 45/… du 12/03/2024 ») ; rien s'il n'y en a pas. */
export function rectificatifLisible(v: unknown): string | null {
  const t = enTexte(v).replace(/\s+/g, ' ').trim();
  const k = cleCompacte(t);
  if (!k || k === 'NON') return null;
  return k === 'OUI' ? 'Rectificatif (référence à écrire)' : t;
}

/**
 * La valeur d'une rubrique, sans les réponses « Non » : répondre à la question n'est pas une
 * modification à contrôler, écrire un rectificatif en est une. Les cases d'une ligne sont rendues
 * dans l'ordre de l'alphabet : la base ne les garde pas dans l'ordre de la saisie.
 */
export function sansReponseNon(code: string, v: unknown): unknown {
  if (pasDeRectificatif(code, v)) return null;
  if (!Array.isArray(v)) return v;
  return v.map((l: unknown) =>
    l && typeof l === 'object' && !Array.isArray(l)
      ? Object.fromEntries(
          Object.entries(l)
            .filter(([k, x]) => !pasDeRectificatif(k, x))
            .sort(([x], [y]) => (x < y ? -1 : 1)),
        )
      : l,
  );
}

/**
 * Un fichier Excel n'écrit pas « pas de rectificatif » : une ligne qu'il rend telle quelle garde la
 * réponse déjà donnée sur la fiche, la question n'est pas reposée.
 */
export function garderReponseNon(
  code: string,
  avant: unknown,
  v: unknown,
): unknown {
  if (!Array.isArray(avant) || !Array.isArray(v)) return v;
  const cle = (l: unknown) => JSON.stringify(sansReponseNon(code, [l]));
  const dites = new Map(avant.map((l: unknown) => [cle(l), l]));
  return v.map((l: unknown) => dites.get(cle(l)) ?? l);
}
