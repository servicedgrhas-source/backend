import { motsDuNom, ressemblance } from '../common/ressemblance';
import { souffle } from '../common/souffle';

/** Ce qu'il faut d'une fiche pour la comparer aux autres. */
export interface FicheComparee {
  id: number;
  nomComplet: string;
  nomNormalise: string;
  dateNaissance: string | null;
  distinctes: number[] | null;
}

/** Tous les mots du nom le plus court se retrouvent tels quels, sans faute, dans l'autre nom. */
export function motsExacts(a: string, b: string) {
  return memesMots(motsDuNom(a), motsDuNom(b));
}

function memesMots(ma: string[], mb: string[]) {
  const [court, long] = ma.length <= mb.length ? [ma, mb] : [mb, ma];
  const libres = [...long];
  return (
    court.length > 0 &&
    court.every((m) => {
      const i = libres.indexOf(m);
      if (i < 0) return false;
      libres.splice(i, 1);
      return true;
    })
  );
}

/**
 * Les paires « même personne probable sous deux fiches » (contrôle MEME_PERSONNE).
 * - Même nom écrit pareil et même date : ce n'est pas ici, c'est « DOUBLON ».
 * - Fiches déclarées différentes : jamais proposées.
 * - Une date de naissance manque : les mots du nom doivent être les mêmes, sans faute
 *   (01/12/2026 : « SAMBA Hervé » et « KAMBA Hervé », sans date, dans deux départements, sont
 *   presque toujours deux personnes ; 87 paires de ce genre encombraient la liste).
 *
 * Rapide (01/12/2026 : 7 s pour 32 000 fiches), et le serveur répond aux autres pendant ce calcul
 * (23/12/2026).
 * On ne compare que les fiches qui PEUVENT former une paire :
 * - deux dates connues : la même date, et un mot (de 4 lettres ou plus) en commun ;
 * - une date manque : tous les mots du nom le plus court sont dans l'autre, donc aussi son mot le
 *   plus rare ; on ne cherche que par ce mot-là, jamais par un nom que portent des milliers d'agents.
 */
export async function pairesMemePersonne<T extends FicheComparee>(
  lignes: T[],
): Promise<[T, T][]> {
  const souffler = souffle();
  type Entree = { l: T; mots: string[]; cles: string[]; rang: number };
  const entrees: Entree[] = lignes.map((l, rang) => {
    const mots = motsDuNom(l.nomComplet);
    const cles = [...new Set(mots.filter((m) => m.length >= 4))];
    return { l, mots, cles, rang };
  });
  const frequence = new Map<string, number>();
  for (const e of entrees)
    for (const m of e.cles) frequence.set(m, (frequence.get(m) ?? 0) + 1);
  const plusRare = (cles: string[]) =>
    cles.reduce((a, b) =>
      (frequence.get(b) ?? 0) < (frequence.get(a) ?? 0) ? b : a,
    );

  /** Même mot et même date de naissance. */
  const parMotEtDate = new Map<string, Entree[]>();
  /** Sans date / toutes : par chaque mot, et par le mot le plus rare du nom. */
  const sansDateParMot = new Map<string, Entree[]>();
  const sansDateParRare = new Map<string, Entree[]>();
  const tousParMot = new Map<string, Entree[]>();
  const tousParRare = new Map<string, Entree[]>();

  const paires: [T, T][] = [];
  for (const e of entrees) {
    await souffler();
    if (!e.cles.length) continue;
    const { l, mots, cles } = e;
    const rare = plusRare(cles);
    const trouves = new Map<number, Entree>();
    const essayer = (liste: Entree[] | undefined, exacts: boolean) => {
      for (const x of liste ?? [])
        if (
          !trouves.has(x.rang) &&
          (!exacts || memesMots(mots, x.mots)) &&
          ressemblance(mots, l.dateNaissance, x.mots, x.l.dateNaissance) ===
            'PROBABLE'
        )
          trouves.set(x.rang, x);
    };
    if (l.dateNaissance)
      for (const m of cles)
        essayer(parMotEtDate.get(`${m}|${l.dateNaissance}`), false);
    const parMot = l.dateNaissance ? sansDateParMot : tousParMot;
    const parRare = l.dateNaissance ? sansDateParRare : tousParRare;
    // L'autre nom contient tous les mots de celui-ci… ou celui-ci contient tous les mots de l'autre
    essayer(parMot.get(rare), true);
    for (const m of cles) essayer(parRare.get(m), true);

    // (dans l'ordre des fiches, comme avant)
    for (const { l: x } of [...trouves.values()].sort(
      (a, b) => a.rang - b.rang,
    ))
      if (
        !(l.distinctes ?? []).includes(x.id) &&
        !(x.distinctes ?? []).includes(l.id) &&
        !(
          x.nomNormalise === l.nomNormalise &&
          x.dateNaissance &&
          x.dateNaissance === l.dateNaissance
        )
      )
        paires.push([x, l]);

    for (const m of cles) {
      if (l.dateNaissance) pousser(parMotEtDate, `${m}|${l.dateNaissance}`, e);
      else pousser(sansDateParMot, m, e);
      pousser(tousParMot, m, e);
    }
    if (!l.dateNaissance) pousser(sansDateParRare, rare, e);
    pousser(tousParRare, rare, e);
  }
  return paires;
}

function pousser<E>(m: Map<string, E[]>, cle: string, e: E) {
  const liste = m.get(cle);
  if (liste) liste.push(e);
  else m.set(cle, [e]);
}
