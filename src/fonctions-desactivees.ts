/**
 * Fonctions désactivées (DG, vocal du 05/12/2026) : des écrans qui ne servent plus, retirés du menu
 * et fermés sur le serveur, mais gardés dans le code (rien n'est supprimé). Le serveur refuse leurs
 * adresses (AuthGuard) ; Administration › Fonctions désactivées les montre.
 *
 * Pour réactiver une fonction : retirer sa ligne ici ET dans `PAGES_DESACTIVEES`
 * (frontend/lib/espaces.tsx), puis redéployer le serveur et l'interface.
 */
export interface FonctionDesactivee {
  /** Adresse de la page dans l'interface. */
  page: string;
  libelle: string;
  /** Adresses du serveur refusées (début de l'adresse après /api/). */
  api: string[];
  /** Date de la désactivation (AAAA-MM-JJ). */
  depuis: string;
  /** Pourquoi, en une phrase. */
  motif: string;
  /** Ce qui continue de marcher sans cet écran. */
  cequiReste: string;
}

export const FONCTIONS_DESACTIVEES: FonctionDesactivee[] = [
  {
    page: '/ecoles/repertoire',
    libelle: 'Répertoire officiel des écoles',
    api: ['ecoles-repertoire'],
    depuis: '2026-12-06',
    motif:
      'Demande du DG (vocal du 05/12/2026) : le répertoire a déjà été appliqué, les écoles se gèrent dans Structures scolaires.',
    cequiReste:
      'Les écoles renommées ou ajoutées d’après le répertoire restent telles quelles.',
  },
  {
    page: '/ecoles/classes-du-fichier',
    libelle: 'Classes du fichier des allocations',
    api: ['classes-declarees'],
    depuis: '2026-12-06',
    motif:
      'Demande du DG (vocal du 05/12/2026) : le fichier des allocations a déjà été chargé.',
    cequiReste:
      'Les nombres de classes déjà enregistrés servent toujours au besoin en enseignants.',
  },
  {
    page: '/ecoles/noms',
    libelle: 'Noms des écoles',
    api: ['ecoles-noms'],
    depuis: '2026-12-06',
    motif:
      'Demande du DG (vocal du 05/12/2026) : les noms ont déjà été mis à la règle.',
    cequiReste:
      'Le préfixe du cycle (CEP, EP, CEG, LEG, CA) se met toujours tout seul quand on enregistre une école.',
  },
];

/** Adresse du serveur (en minuscules, avec /api/) refusée parce que sa fonction est désactivée. */
export function fonctionDesactiveeDe(adresse: string) {
  return (
    FONCTIONS_DESACTIVEES.find((f) =>
      f.api.some(
        (a) => adresse === `/api/${a}` || adresse.startsWith(`/api/${a}/`),
      ),
    ) ?? null
  );
}
