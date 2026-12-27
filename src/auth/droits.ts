import { BadRequestException } from '@nestjs/common';
import { ROLES, type Role } from '../entities';

/**
 * Droits par rubrique (réunion DG du 26/10/2026) : pour chaque rôle, et pour une personne en
 * particulier, le DG choisit les rubriques du menu que l'on voit et ce qu'on peut y faire.
 *
 * - MASQUE : la rubrique n'apparaît pas ; ses lectures et ses enregistrements sont refusés
 *   (lecture comprise depuis le 03/12/2026, sauf ce dont une page encore ouverte a besoin) ;
 * - LECTURE : on la consulte, mais tout enregistrement est refusé ;
 * - MODIFICATION : on la voit et on y travaille, même si le rôle ne l'a pas d'origine.
 * Sans réglage, la rubrique suit les droits d'origine du rôle.
 * Le réglage d'une personne passe avant celui de son rôle. L'administrateur et le DG voient tout.
 */
export type Niveau = 'MASQUE' | 'LECTURE' | 'MODIFICATION';
export const NIVEAUX: Niveau[] = ['MASQUE', 'LECTURE', 'MODIFICATION'];

export interface ConfigDroits {
  /** Réglages par rôle : rôles du système et rôles personnalisés (« PERSO_… »). */
  roles: Partial<Record<Role, Record<string, Niveau>>> &
    Record<string, Record<string, Niveau>>;
  utilisateurs: Record<string, Record<string, Niveau>>;
  /**
   * Rôles créés par le DG (« Secrétariat DRSC ») : un nom et un rôle de départ (ses actions) ; ses
   * rubriques sont réglées dans `roles` comme pour un rôle du système.
   */
  rolesPerso?: Record<
    string,
    {
      libelle: string;
      base: Role;
      /**
       * Compte vide (21/11/2026) : le rôle part de rien ; le compte ne voit et ne fait que les
       * rubriques ouvertes à ce rôle (ou à la personne), tout le reste lui est fermé, lecture comprise.
       */
      vide?: boolean;
    }
  >;
  /** Rôle personnalisé de chaque compte (id du compte → code du rôle). */
  attributions?: Record<string, string>;
  /**
   * Administrateurs à qui le compte de départ ou le DG a confié le réglage des droits (04/12/2026) ;
   * par défaut, personne d'autre qu'eux deux.
   */
  gestionnaires?: string[];
}

/** Rôles qui ne peuvent pas servir de départ à un rôle personnalisé. */
export const BASES_INTERDITES: Role[] = [
  'ADMIN',
  'INFORMATIQUE',
  'DG',
  'STRUCTURE',
  'VISITEUR',
];
const CODE_PERSO = /^PERSO_[A-Z0-9_]{1,40}$/;

/** Rôles que l'on ne règle pas : ils voient et font tout. */
export const ROLES_LIBRES: Role[] = ['ADMIN', 'DG'];

/**
 * Chaque rubrique du menu (son adresse, sans « ?… ») et les adresses du serveur qui lui
 * appartiennent (« /api/… » sans le préfixe). Une adresse appartient à la rubrique dont
 * l'adresse serveur est la plus précise ; une adresse partagée par plusieurs rubriques
 * reste permise dès que l'une d'elles l'est. Les lectures communes (paramètres, référentiels,
 * organigramme) ne sont pas citées : elles servent à toutes les pages.
 */
export const RUBRIQUES_API: Record<string, string[]> = {
  '/': ['tableau-de-bord'],
  '/candidats': ['candidats'],
  '/transmission': [
    'transmissions',
    'envois',
    'recrutes/sans-lot',
    'recrutes/oublies',
  ],
  '/reception': ['reception'],
  '/recrutement': ['agents', 'import/base', 'recrutes/export'],
  '/commission': ['commission'],
  '/pilotage': ['pilotage'],
  '/lots': ['lots'],
  '/affectations': [
    'affectations',
    'deport',
    'recrutes/sans-lot',
    'recrutes/oublies',
  ],
  '/doublons': ['doublons'],
  '/recommandations': ['recommandations'],
  '/enrolement/recommandations': ['recommandations', 'enrolement/dossiers'],
  '/statistiques': ['statistiques', 'agents/statistiques'],
  '/enrolement/campagne': ['enrolement/campagnes', 'enrolement/membres'],
  '/enrolement/saisie': [
    'enrolement/dossiers',
    'enrolement/specialites',
    'enrolement/import',
    'enrolement/controler',
    'enrolement/decider',
    'enrolement/doublons',
    'enrolement/deja-connus',
    'enrolement/ecartes',
    'enrolement/listes',
    'enrolement/enroles',
    'doublons',
  ],
  '/enrolement/base': [
    'enrolement/dossiers',
    'enrolement/origines',
    'enrolement/listes',
    'enrolement/enroles',
    'enrolement/specialites',
  ],
  '/enrolement/statistiques': [
    'enrolement/statistiques',
    'enrolement/base-definitive',
  ],
  '/enrolement/repartition': ['enrolement/repartition'],
  '/notes/enrolement': ['notes', 'notes/preparer/enrolement'],
  '/enrolement/volontaires': [
    'enrolement/volontaires',
    'enrolement/volontaires-correction',
    'enrolement/volontaires-valeurs',
  ],
  '/enrolement/bottin': ['enrolement/bottin'],
  // Volet des communautaires (03/12/2026) : rubrique à part, pour un autre compte
  '/enrolement/bottin/communautaires': ['enrolement/bottin/communautaires'],
  '/enrolement/bourse': ['enrolement/bourse'],
  // Suivi de l'intégration (Banque mondiale, 16/11/2026) : lecture seule
  '/enrolement/suivi-integration': ['enrolement/suivi-integration'],
  '/enrolement/effectifs-ecoles': ['enrolement/effectifs-ecoles'],
  '/enrolement/rapprochement-rapports': ['enrolement/rapprochement-rapports'],
  // Base du personnel › États nominatifs (ajouter, mettre à jour, placer) : les mêmes rapports (29/11/2026)
  '/personnel/etats-nominatifs': ['enrolement/rapprochement-rapports'],
  '/enrolement/mise-en-route': ['enrolement/mises-en-route'],
  '/enrolement/regularisations': ['enrolement/regularisations'],
  '/enrolement/tableau': ['enrolement/tableau', 'enrolement/guide'],
  '/enrolement/configuration': ['enrolement/configuration'],
  '/recensement': [
    'recensement/tableau',
    'recensement/modifications',
    'propositions-ajout',
  ],
  // Contrôle des données du recensement (18/12/2026) : rubrique à part dans le menu, pour qu'un
  // compte vide (« Contrôleur du recensement ») puisse l'ouvrir
  '/recensement/controle': [
    'recensement/tableau',
    'recensement/modifications',
    'propositions-ajout',
  ],
  '/personnel': [],
  // Agents sans école (21/11/2026) : lieux écrits à rattacher à leur école
  '/personnel/sans-ecole': ['recensement/sans-ecole'],
  // Base des retraits (23/11/2026) : hors des effectifs, consultable, réintégrable
  '/personnel/retraits': ['recensement/retraits', 'recensement/ecartees'],
  // Recensement sur le terrain (21/11/2026) : paquet d'une école, envoi
  '/recensement/terrain': ['recensement/terrain'],
  // Recenseurs de la mission (22/11/2026) : comptes, départements, dates, effacement
  '/recensement/recenseurs': ['recensement/recenseurs'],
  // Suivi des recenseurs : à part, pour l'ouvrir à un compte en plus du DG (18/12/2026)
  '/recensement/recenseurs/suivi': ['recensement/recenseurs/suivi'],
  '/recensement/campagnes': ['recensement/campagnes'],
  // Rubriques demandées sur le terrain (18/12/2026) : un choix de la configuration de la fiche
  '/recensement/rubriques': ['recensement/configuration'],
  '/personnel/agents': [
    'recensement/agents',
    'rattachement/fiches',
    'recensement/pieces',
    'recensement/export',
    'recensement/bottin',
  ],
  '/personnel/presence': ['presence'],
  '/personnel/evaluations': ['evaluations'],
  '/personnel/retards-echelons': [
    'recensement/retards-echelons',
    'recensement/carrieres',
  ],
  '/structures/besoins-administratifs': ['besoins-administratifs'],
  '/personnel/import': [
    'recensement/import',
    'recensement/analyse',
    'recensement/modele',
  ],
  '/personnel/configuration': ['recensement/configuration'],
  '/mutations/nouvelle': ['mutations'],
  '/mutations': ['mutations', 'rattachement/MUTATION'],
  '/mutations/statistiques': ['mutations/statistiques'],
  '/mutations/recommandations': ['recommandations', 'mutations'],
  '/demandes/nouvelle': ['demandes', 'demandes-prestation/agents'],
  '/prestations': ['demandes-prestation'],
  '/structures': [],
  // Écoles à contrôler (ressemblances, noms, hors organigramme) : dans Structures scolaires
  '/ecoles': ['etablissements'],
  // Volet Banque mondiale : décisions de comptage, n'écrit pas dans nos bases
  '/ecoles/a-controler': ['ecoles-controle'],
  // Répertoire officiel des établissements (20/11/2026) : noms et écoles manquantes
  '/ecoles/repertoire': ['ecoles-repertoire'],
  '/ecoles/classes-du-fichier': ['classes-declarees'],
  // Noms des écoles : préfixe du cycle + nom propre (21/11/2026)
  '/ecoles/noms': ['ecoles-noms'],
  // Écoles sous l'inspection d'un autre cycle (14/12/2026)
  '/ecoles/autre-inspection': ['structures/ecoles'],
  // Écoles et inspections enregistrées deux fois, à fondre (26/12/2026)
  '/ecoles/doublons': ['ecoles-doublons'],
  '/ecoles/besoins': ['etablissements/besoins'],
  '/enrolement/besoins': ['enrolement/besoins'],
  '/notes/affectation': ['notes', 'notes/preparer/affectation'],
  '/notes/mutation': ['notes', 'notes/preparer/mutation'],
  '/notes/nomination': ['notes', 'notes/preparer/nomination'],
  '/nominations': ['nominations', 'rattachement/NOMINATION'],
  '/nominations/placer': ['nominations-placement'],
  '/rapprochement': ['rapprochement', 'anciens', 'controle-affectations'],
  '/administration': ['utilisateurs'],
  '/administration/parametres': ['parametres'],
  '/administration/regles': ['configuration'],
  '/administration/organigramme': ['structures', 'propositions-ecoles'],
  '/administration/referentiels': [
    'referentiels/valeurs',
    'referentiels/import-ancien',
    'referentiels/quota-horaire',
    'referentiels/niveaux',
  ],
  '/administration/prestations': ['prestations'],
  '/administration/origines': ['origines'],
  '/administration/menu': ['menu/configuration'],
  '/journal': ['journal'],
  '/administration/securite': ['securite'],
  // Écrans désactivés, gardés dans le code (DG, 05/12/2026)
  '/administration/fonctions-desactivees': ['fonctions-desactivees'],
  '/administration/comptes-essai': ['comptes-essai'],
  // Contenu du site public (DG, 05/12/2026)
  '/administration/portail': ['portail-contenu'],
};

/** Ce que l'on ne peut jamais fermer : la page des droits elle-même. */
const RUBRIQUES_FIXES = new Set(['/administration/droits']);

/**
 * Rubriques que l'on peut fermer ou mettre en lecture seule, mais jamais ouvrir au-delà du rôle :
 * les comptes (sinon un compte ouvert pourrait se donner plus de droits).
 */
export const RUBRIQUES_NON_OUVRABLES = new Set(['/administration']);

/**
 * Configuration du système (DG, 08/11/2026) : rubriques en lecture seule pour le rôle Informatique,
 * et adresses du serveur dont l'enregistrement lui est refusé quoi qu'il arrive.
 */
export const RUBRIQUES_CONFIGURATION = [
  '/administration/parametres',
  '/administration/regles',
  '/administration/organigramme',
  '/administration/referentiels',
  '/administration/prestations',
  '/administration/origines',
  '/administration/menu',
  '/enrolement/configuration',
  '/personnel/configuration',
];
/**
 * Comptes, droits par rubrique, sauvegarde de la base et journal des actions (DG, 08/11/2026) : le
 * rôle Informatique ne les voit pas du tout (rubriques masquées, adresses refusées même en lecture),
 * et le DG ne peut pas les lui ouvrir.
 */
export const RUBRIQUES_INTERDITES_INFORMATIQUE = [
  '/administration',
  '/administration/droits',
  '/administration/sauvegarde',
  '/administration/securite',
  '/journal',
];
const ADRESSES_INTERDITES_INFORMATIQUE = [
  'utilisateurs',
  'droits',
  'sauvegarde',
  'securite',
  'journal',
];
const ECRITURES_CONFIGURATION = [
  'parametres',
  'configuration',
  'structures',
  'ecoles-doublons',
  'referentiels',
  'prestations',
  'origines',
  'menu/configuration',
  'enrolement/configuration',
  'recensement/configuration',
  'amorcage',
];
/** Enregistrement permis malgré tout : aperçu d'une règle (rien n'est enregistré). */
const ECRITURES_CONFIGURATION_PERMISES = ['configuration/apercu'];

/**
 * Adresse prête à comparer aux listes de ce fichier : sans « / » au début ni à la fin, en
 * minuscules. Le serveur trouve la route sans tenir compte des majuscules (« /api/Utilisateurs »
 * mène à « /api/utilisateurs ») : une comparaison qui en tiendrait compte se contournerait en
 * changeant une lettre (audit du 03/12/2026). Les préfixes des listes sont aussi comparés en
 * minuscules (« rattachement/MUTATION »).
 */
export const cheminCompare = (chemin: string) =>
  (chemin ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();

/** L'adresse (passée par `cheminCompare`) est ce préfixe, ou une adresse en dessous. */
const sousPrefixe = (c: string, p: string) => {
  const q = p.toLowerCase();
  return c === q || c.startsWith(`${q}/`);
};

/** Enregistrement de configuration permis malgré la lecture seule (aperçu d'une règle). */
export function permisInformatique(chemin: string): boolean {
  const c = cheminCompare(chemin);
  return ECRITURES_CONFIGURATION_PERMISES.some((p) => sousPrefixe(c, p));
}

/**
 * Refus pour un compte Informatique (null : permis) : les comptes et les droits par rubrique, même
 * en lecture ; tout enregistrement de la configuration.
 */
export function refusInformatique(
  chemin: string,
  methode: string,
): string | null {
  const c = cheminCompare(chemin);
  const dans = (p: string) => sousPrefixe(c, p);
  if (ADRESSES_INTERDITES_INFORMATIQUE.some(dans))
    return 'Compte Informatique : les utilisateurs, les droits par rubrique, la sauvegarde de la base et le journal des actions ne vous sont pas ouverts. Adressez-vous au DG ou à l’administrateur.';
  if (['GET', 'HEAD', 'OPTIONS'].includes(methode.toUpperCase())) return null;
  if (ECRITURES_CONFIGURATION_PERMISES.some(dans)) return null;
  return ECRITURES_CONFIGURATION.some(dans)
    ? 'Compte Informatique : la configuration du système (paramètres, référentiels, règles, organigramme, prestations, origines, menu) se consulte seulement. Demandez la modification au DG ou à l’administrateur.'
    : null;
}

const UUID = /^[0-9a-f-]{36}$/;

function niveaux(brut: unknown): Record<string, Niveau> {
  const sortie: Record<string, Niveau> = {};
  if (!brut || typeof brut !== 'object' || Array.isArray(brut)) return sortie;
  for (const [k, v] of Object.entries(brut as Record<string, unknown>)) {
    if (!(k in RUBRIQUES_API) || RUBRIQUES_FIXES.has(k)) continue;
    if (!NIVEAUX.includes(v as Niveau))
      throw new BadRequestException(`Niveau inconnu pour la rubrique ${k}.`);
    sortie[k] = v as Niveau;
  }
  return sortie;
}

/** Ne garde que ce qui a une forme valide (rubriques connues, niveaux connus). */
export function validerDroits(brut: unknown): ConfigDroits {
  const b = (brut && typeof brut === 'object' ? brut : {}) as {
    roles?: unknown;
    utilisateurs?: unknown;
    rolesPerso?: unknown;
    attributions?: unknown;
    gestionnaires?: unknown;
  };
  const objet = (v: unknown) =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<
      string,
      unknown
    >;
  const rolesPerso: NonNullable<ConfigDroits['rolesPerso']> = {};
  for (const [code, v] of Object.entries(objet(b.rolesPerso))) {
    const r = objet(v);
    const libelle = typeof r.libelle === 'string' ? r.libelle.trim() : '';
    if (!CODE_PERSO.test(code)) continue;
    if (!libelle || libelle.length > 60)
      throw new BadRequestException(
        'Nom de rôle vide ou trop long (60 caractères au plus).',
      );
    if (
      !ROLES.includes(r.base as Role) ||
      BASES_INTERDITES.includes(r.base as Role)
    )
      throw new BadRequestException(
        `Rôle de départ non permis pour « ${libelle} ».`,
      );
    rolesPerso[code] = {
      libelle,
      base: r.base as Role,
      ...(r.vide === true ? { vide: true } : {}),
    };
  }
  const libelles = Object.values(rolesPerso).map((r) =>
    r.libelle.toLowerCase(),
  );
  if (new Set(libelles).size !== libelles.length)
    throw new BadRequestException('Deux rôles portent le même nom.');
  const attributions: Record<string, string> = {};
  for (const [id, code] of Object.entries(objet(b.attributions)))
    if (UUID.test(id) && typeof code === 'string' && rolesPerso[code])
      attributions[id] = code;
  const roles: ConfigDroits['roles'] = {};
  for (const [r, v] of Object.entries(
    (b.roles && typeof b.roles === 'object' ? b.roles : {}) as Record<
      string,
      unknown
    >,
  )) {
    const systeme =
      ROLES.includes(r as Role) && !ROLES_LIBRES.includes(r as Role);
    if (!systeme && !rolesPerso[r]) continue;
    const n = niveaux(v);
    if (Object.keys(n).length) roles[r] = n;
  }
  const utilisateurs: ConfigDroits['utilisateurs'] = {};
  for (const [id, v] of Object.entries(
    (b.utilisateurs && typeof b.utilisateurs === 'object'
      ? b.utilisateurs
      : {}) as Record<string, unknown>,
  )) {
    if (!UUID.test(id)) continue;
    const n = niveaux(v);
    if (Object.keys(n).length) utilisateurs[id] = n;
  }
  const gestionnaires = [
    ...new Set(
      (Array.isArray(b.gestionnaires) ? b.gestionnaires : []).filter(
        (x): x is string => typeof x === 'string' && UUID.test(x),
      ),
    ),
  ];
  return { roles, utilisateurs, rolesPerso, attributions, gestionnaires };
}

/**
 * Réglages qui valent pour ce compte : ceux de son rôle, puis ceux de son rôle personnalisé, puis
 * les siens par-dessus.
 */
export function droitsDe(
  c: ConfigDroits,
  u: { id: string; role: Role },
): Record<string, Niveau> {
  if (ROLES_LIBRES.includes(u.role)) return {};
  const perso = c.attributions?.[u.id];
  // Compte vide : tout est fermé, puis on ouvre ce que le rôle et la personne ont reçu
  const vide = estCompteVide(c, u);
  const d: Record<string, Niveau> = {
    ...(vide
      ? Object.fromEntries(Object.keys(RUBRIQUES_API).map((r) => [r, 'MASQUE']))
      : (c.roles[u.role] ?? {})),
    ...(perso && c.rolesPerso?.[perso] ? (c.roles[perso] ?? {}) : {}),
    ...(c.utilisateurs[u.id] ?? {}),
  };
  // « Contrôle des données » suit « Recensement » tant qu'elle n'a pas son propre réglage : elle est
  // dans cette rubrique. Rubrique à part depuis le 18/12/2026, elle s'ouvrait par son adresse aux
  // comptes à qui « Recensement » est masqué (27/12/2026)
  if (d['/recensement'] === 'MASQUE' && !d['/recensement/controle'])
    d['/recensement/controle'] = 'MASQUE';
  // Informatique : la configuration se consulte, ne se modifie pas (le DG peut aussi la masquer)
  // Les utilisateurs et les droits par rubrique lui restent masqués, quel que soit le réglage
  if (u.role === 'INFORMATIQUE') {
    for (const r of RUBRIQUES_CONFIGURATION)
      if (d[r] !== 'MASQUE') d[r] = 'LECTURE';
    for (const r of RUBRIQUES_INTERDITES_INFORMATIQUE) d[r] = 'MASQUE';
  }
  // Un visiteur ne reçoit jamais plus que la lecture
  if (u.role === 'VISITEUR')
    for (const r of Object.keys(d))
      if (d[r] === 'MODIFICATION') d[r] = 'LECTURE';
  return d;
}

/**
 * Compte vide : ce qu'une rubrique ouverte en modification fait ailleurs. Le recensement complète
 * et ajoute des fiches (« Compléter la fiche », « L'agent n'existe pas ? ») dans la fiche du
 * personnel, rangée dans « Base du personnel ».
 */
const TRAVAIL_LIE_COMPTE_VIDE: Record<string, string[]> = {
  '/recensement': ['recensement/agents', 'recensement/pieces'],
};

/**
 * Ce que la page « Contrôle des données » décide, rangé à l'adresse du terrain : les agents signalés et
 * les écoles vues sur place. Un compte vide qui a cette page en modification le fait, même si
 * « Recensement sur le terrain » ne lui est ouvert qu'en lecture (27/12/2026 : le « Contrôleur du
 * recensement » voyait les boutons, le serveur les refusait).
 */
const CONTROLE_DU_TERRAIN = [
  'recensement/terrain/signalements',
  'recensement/terrain/constats-ecoles',
];

/** Le compte a un rôle personnalisé « compte vide » (il ne voit que ce qu'on lui ouvre). */
export function estCompteVide(
  c: ConfigDroits,
  u: { id: string; role: Role },
): boolean {
  if (ROLES_LIBRES.includes(u.role) || u.role === 'STRUCTURE') return false;
  const perso = c.attributions?.[u.id];
  return !!(perso && c.rolesPerso?.[perso]?.vide);
}

/**
 * Compte vide : une adresse rangée dans une rubrique qui ne lui est pas ouverte lui est refusée,
 * même en lecture (un compte ordinaire garde les lectures de son rôle). Les lectures dont ses
 * pages ont besoin, rangées ailleurs, lui restent permises.
 */
export function refusCompteVide(
  droits: Record<string, Niveau>,
  chemin: string,
  methode: string,
): string | null {
  const c = cheminCompare(chemin);
  const sous = (p: string) => sousPrefixe(c, p);
  const proprietaires = rubriquesDe(c);
  if (!proprietaires.length) return null;
  const ouverte = (r: string) =>
    droits[r] === 'LECTURE' || droits[r] === 'MODIFICATION';
  const lecture = ['GET', 'HEAD', 'OPTIONS'].includes(methode.toUpperCase());
  // Consulter : une rubrique ouverte ; enregistrer : une rubrique ouverte en modification
  const permise = (r: string) =>
    lecture ? ouverte(r) : droits[r] === 'MODIFICATION';
  if (proprietaires.some(permise)) return null;
  if (CONTROLE_DU_TERRAIN.some(sous) && permise('/recensement/controle'))
    return null;
  if (!lecture && proprietaires.some(ouverte))
    return 'Cette rubrique vous est ouverte en lecture seule : vous pouvez la consulter, pas la modifier.';
  if (lecture && LECTURES_VISITEUR.some(sous)) return null;
  if (
    Object.entries(TRAVAIL_LIE_COMPTE_VIDE).some(
      ([r, prefixes]) => droits[r] === 'MODIFICATION' && prefixes.some(sous),
    )
  )
    return null;
  if (
    lecture &&
    Object.entries(LECTURES_LIEES).some(
      ([r, prefixes]) => ouverte(r) && prefixes.some(sous),
    )
  )
    return null;
  return 'Cette fonction n’est pas ouverte à votre compte. Demandez-la à l’administrateur.';
}

/* ------------------------------ Compte visiteur ------------------------------ */

/** Ce qu'un visiteur peut enregistrer : seulement son propre compte. */
const ECRITURES_VISITEUR = ['auth/mot-de-passe', 'auth/deconnecter-ailleurs'];

/**
 * Lectures communes à toutes les pages (réglages et référentiels, sans liste de personnes) :
 * permises au visiteur quelles que soient ses rubriques.
 */
const LECTURES_VISITEUR = [
  'auth/moi',
  'auth/delegation',
  'referentiels',
  'parametres',
  'configuration',
  'menu',
  'structures',
  'enrolement/diplomes',
  'enrolement/referentiel',
  'enrolement/configuration',
  'recensement/configuration',
  'recensement/structures',
];

/**
 * Lectures dont la page d'une rubrique a besoin, rangées dans une autre rubrique : un visiteur qui
 * a la rubrique en lecture les obtient, sans que l'autre rubrique lui soit ouverte (relevé du
 * 04/11/2026, chaque rubrique ouverte seule).
 */
const LECTURES_LIEES: Record<string, string[]> = {
  '/affectations': ['lots'],
  '/candidats': ['origines', 'commission/membres'],
  '/commission': ['candidats/quota-beneficiaires'],
  '/demandes/nouvelle': ['demandes-prestation/catalogue'],
  '/enrolement/base': ['enrolement/campagnes'],
  '/enrolement/saisie': [
    'enrolement/campagnes',
    'enrolement/membres',
    'origines',
  ],
  '/enrolement/bourse': ['enrolement/volontaires'],
  '/mutations/nouvelle': ['prestations'],
  '/personnel': ['recensement/tableau'],
  '/personnel/agents': ['recensement/tableau'],
  '/recensement': ['recensement/agents'],
  '/recrutement': ['agents/statistiques'],
};

/**
 * Rubrique masquée pour un compte ordinaire (DG, 03/12/2026 : « Masquée » interdit aussi la
 * lecture). Restent lisibles les petites lectures dont la page d'une autre rubrique, non masquée,
 * a besoin : des chiffres, des listes de choix, ou les mêmes personnes que cette page montre déjà
 * (jamais la liste des personnes de la rubrique masquée). Relevé du 03/12/2026 dans les pages.
 */
const LECTURES_LIEES_MASQUE: Record<string, string[]> = {
  '/administration/origines': ['pilotage/beneficiaires'],
  '/affectations': ['lots', 'doublons/recrutes'],
  '/candidats': ['commission/membres', 'pilotage/budget'],
  '/commission': ['candidats/quota-beneficiaires'],
  '/demandes/nouvelle': ['demandes-prestation/catalogue'],
  '/enrolement/effectifs-ecoles': ['ecoles-controle'],
  '/enrolement/saisie': ['enrolement/membres'],
  '/enrolement/volontaires': ['doublons/volontaires'],
  // (04/12/2026) Les postes de la DGRHAS ont les notes masquées sauf le mouvement : leurs « Dossiers à
  // traiter » lisent quand même leur liste de notes à viser
  '/prestations': ['notes/a-faire'],
  '/personnel': ['recensement/tableau'],
  '/personnel/agents': [
    'recensement/tableau',
    'recensement/retraits/operation',
    'doublons/personnel',
  ],
  '/pilotage': ['lots'],
  '/recensement': ['propositions-ecoles'],
  '/recrutement': ['agents/statistiques'],
  '/structures': ['besoins-administratifs'],
};

/**
 * Listes de choix lues par beaucoup de pages, sans donnée de personne (l'adresse exacte, pas ce qui
 * est en dessous) : lisibles même si leur rubrique est masquée.
 */
const LISTES_DE_CHOIX = [
  'enrolement/campagnes',
  'enrolement/specialites',
  'enrolement/bottin/references',
  'recensement/campagnes',
  'prestations',
  'origines',
];

/** Lecture permise bien que toutes les rubriques de l'adresse soient masquées pour le compte. */
function lisibleMalgreMasque(
  droits: Record<string, Niveau>,
  chemin: string,
): boolean {
  const c = cheminCompare(chemin);
  const sous = (p: string) => sousPrefixe(c, p);
  if (LECTURES_VISITEUR.some(sous) || LISTES_DE_CHOIX.includes(c)) return true;
  return Object.entries(LECTURES_LIEES_MASQUE).some(
    ([r, prefixes]) => droits[r] !== 'MASQUE' && prefixes.some(sous),
  );
}

/** Téléchargements (Excel, Word, PDF, scans, pièces, modèles) : jamais pour un visiteur. */
const FICHIER =
  /(^|\/)(export|excel|word|pdf|scan|modele|fichier|justificatif|telecharger)(\/|$)|\/pieces\/[^/]+$/;

/** Libellé d'une rubrique pour le journal des consultations. */
export function rubriqueDuChemin(chemin: string): string | null {
  return rubriquesDe(chemin)[0] ?? null;
}

/**
 * Décision pour un compte visiteur (DG, 04/11/2026) : il consulte les rubriques ouvertes en
 * lecture, et rien d'autre ; aucun enregistrement, aucun téléchargement.
 */
export function deciderVisiteur(
  droits: Record<string, Niveau>,
  chemin: string,
  methode: string,
): { decision: 'permis' } | { decision: 'refuse'; message: string } {
  const c = cheminCompare(chemin);
  const sous = (p: string) => sousPrefixe(c, p);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(methode.toUpperCase()))
    return ECRITURES_VISITEUR.some(sous)
      ? { decision: 'permis' }
      : {
          decision: 'refuse',
          message:
            'Compte visiteur : vous pouvez consulter, pas enregistrer ni modifier.',
        };
  if (FICHIER.test(c))
    return {
      decision: 'refuse',
      message:
        'Compte visiteur : la consultation est permise, pas l’impression ni le téléchargement.',
    };
  if (LECTURES_VISITEUR.some(sous)) return { decision: 'permis' };
  const liee = Object.entries(LECTURES_LIEES).some(
    ([r, prefixes]) => droits[r] === 'LECTURE' && prefixes.some(sous),
  );
  return liee || rubriquesDe(c).some((r) => droits[r] === 'LECTURE')
    ? { decision: 'permis' }
    : {
        decision: 'refuse',
        message: 'Cette rubrique n’est pas ouverte à votre compte visiteur.',
      };
}

/** Nom du rôle personnalisé d'un compte (affiché à la place de son rôle), sinon null. */
export function rolePersoDe(c: ConfigDroits, id: string): string | null {
  const code = c.attributions?.[id];
  return (code && c.rolesPerso?.[code]?.libelle) || null;
}

/** Rubriques propriétaires d'une adresse du serveur (la correspondance la plus précise). */
export function rubriquesDe(chemin: string): string[] {
  const c = cheminCompare(chemin);
  let long = -1;
  let trouvees: string[] = [];
  for (const [r, prefixes] of Object.entries(RUBRIQUES_API))
    for (const p of prefixes)
      if (sousPrefixe(c, p)) {
        if (p.length > long) {
          long = p.length;
          trouvees = [r];
        } else if (p.length === long && !trouvees.includes(r)) trouvees.push(r);
      }
  return trouvees;
}

/**
 * Décision pour une requête :
 * - « permis » : un réglage ouvre la rubrique (le contrôle d'origine du rôle est levé) ;
 * - « refuse » : la rubrique est en lecture seule ou masquée, et c'est un enregistrement ; ou elle
 *   est masquée, et c'est une lecture dont aucune page ouverte n'a besoin ;
 * - « normal » : on applique les droits d'origine du rôle.
 */
export function decider(
  droits: Record<string, Niveau>,
  chemin: string,
  methode: string,
): { decision: 'permis' | 'normal' } | { decision: 'refuse'; message: string } {
  const proprietaires = rubriquesDe(chemin);
  if (!proprietaires.length) return { decision: 'normal' };
  const n = proprietaires.map((r) =>
    RUBRIQUES_NON_OUVRABLES.has(r) && droits[r] !== 'MASQUE'
      ? droits[r] === 'LECTURE'
        ? 'LECTURE_SEULE'
        : undefined
      : droits[r],
  );
  const lecture = ['GET', 'HEAD', 'OPTIONS'].includes(methode.toUpperCase());
  if (n.includes('MODIFICATION')) return { decision: 'permis' };
  if (n.includes(undefined)) return { decision: 'normal' };
  if (lecture) {
    if (n.includes('LECTURE')) return { decision: 'permis' };
    // Masquée (DG, 03/12/2026) : la lecture aussi est refusée, même par une autre adresse que la
    // page ; restent les listes de choix et ce dont une page encore ouverte a besoin
    if (n.every((x) => x === 'MASQUE') && !lisibleMalgreMasque(droits, chemin))
      return {
        decision: 'refuse',
        message:
          'Cette rubrique est masquée pour votre compte : demandez au DG de vous l’ouvrir.',
      };
    return { decision: 'normal' };
  }
  if (n.includes('LECTURE_SEULE'))
    return {
      decision: 'refuse',
      message:
        'Cette rubrique vous est ouverte en lecture seule : vous pouvez la consulter, pas la modifier.',
    };
  return {
    decision: 'refuse',
    message: n.includes('LECTURE')
      ? 'Cette rubrique vous est ouverte en lecture seule : vous pouvez la consulter, pas la modifier.'
      : 'Cette rubrique ne vous est pas ouverte.',
  };
}
