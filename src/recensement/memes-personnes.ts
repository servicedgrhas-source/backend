import { IndexNoms } from '../common/index-noms';
import { motsDuNom } from '../common/ressemblance';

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
  const ma = motsDuNom(a);
  const mb = motsDuNom(b);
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
 */
export function pairesMemePersonne<T extends FicheComparee>(
  lignes: T[],
): [T, T][] {
  const index = new IndexNoms<T>();
  const paires: [T, T][] = [];
  for (const l of lignes) {
    for (const x of index.probables(l.nomComplet, l.dateNaissance))
      if (
        !(l.distinctes ?? []).includes(x.id) &&
        !(x.distinctes ?? []).includes(l.id) &&
        !(
          x.nomNormalise === l.nomNormalise &&
          x.dateNaissance &&
          x.dateNaissance === l.dateNaissance
        ) &&
        ((!!l.dateNaissance && !!x.dateNaissance) ||
          motsExacts(l.nomComplet, x.nomComplet))
      )
        paires.push([x, l]);
    index.ajouter(l.nomComplet, l.dateNaissance, l);
  }
  return paires;
}
