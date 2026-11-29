/**
 * Mise à jour d'une fiche par un état nominatif de DDEPPSA (stabilisation des bases, 29/11/2026).
 *
 * L'état nominatif est plus récent que nos bases : on le prend, mais pas aveuglément (consigne de
 * l'utilisateur). Pour chaque rubrique, on compare notre fiche et l'état, et on dit :
 * - PRENDRE : la valeur de l'état est meilleure (la fiche n'en a pas, ou elle est plus complète,
 *   plus récente, ou la nôtre est visiblement fausse) — proposée d'office ;
 * - GARDER : notre fiche est meilleure (l'état ne donne qu'une année, un nom abrégé, une date
 *   impossible…) — rien n'est proposé ;
 * - A_VOIR : les deux sont vraisemblables et se contredisent — une personne choisit.
 * Chaque avis a sa raison, en clair. Sans base de données : testable seul.
 */

import { enTexte, normaliser } from '../common/texte';
import {
  codeMatricule,
  motsDuNom,
  motSemblable,
} from './rapprochement-rapports-regles';

export type Avis = 'PRENDRE' | 'GARDER' | 'A_VOIR';

export interface Comparaison {
  rubrique: string;
  base: unknown;
  etat: unknown;
  avis: Avis;
  raison: string;
  /** Lieu de service : la structure de l'organigramme proposée. */
  structureId?: number;
}

const vide = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === 'string' && !v.trim()) ||
  (Array.isArray(v) && !v.length);

const plat = (v: unknown) =>
  normaliser(Array.isArray(v) ? v.join(' ') : v)
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

/** « 1987-02-06 » → [1987, 2, 6], si la date existe. */
function lireDate(v: unknown): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(enTexte(v));
  if (!m) return null;
  const [a, mo, j] = [+m[1], +m[2], +m[3]];
  const d = new Date(Date.UTC(a, mo - 1, j));
  return d.getUTCFullYear() === a &&
    d.getUTCMonth() === mo - 1 &&
    d.getUTCDate() === j
    ? [a, mo, j]
    : null;
}

/** Une date posée faute de mieux : 1er janvier, 31 décembre, 1er du mois en janvier ou juillet. */
const approximative = (d: [number, number, number]) =>
  (d[1] === 1 && d[2] === 1) ||
  (d[1] === 12 && d[2] === 31) ||
  (d[1] === 7 && d[2] === 1);

const dateFr = (d: [number, number, number]) =>
  `${String(d[2]).padStart(2, '0')}/${String(d[1]).padStart(2, '0')}/${d[0]}`;

/** Âge vraisemblable d'un agent en service (17 à 70 ans). */
function naissancePlausible(d: [number, number, number], aujourdhui: Date) {
  const age = aujourdhui.getUTCFullYear() - d[0];
  return age >= 17 && age <= 70;
}

/** Le nom : le plus complet l'emporte ; une autre orthographe se regarde. */
export function comparerNoms(base: string, etat: string): Comparaison | null {
  // Un nom coupé autrement (« BANDO - KOUBA » / « BANDOKOUBA ») : les deux mots se recollent
  const recoller = (a: string[], autre: string[]) => {
    const r: string[] = [];
    for (let i = 0; i < a.length; i++) {
      const deux = a[i] + (a[i + 1] ?? '');
      if (
        i + 1 < a.length &&
        !autre.includes(a[i]) &&
        autre.some((x) => x.length >= 6 && motSemblable(deux, x) >= 0.9)
      ) {
        r.push(deux);
        i++;
      } else r.push(a[i]);
    }
    return r;
  };
  const b0 = motsDuNom(base);
  const e0 = motsDuNom(etat);
  const b = recoller(b0, e0);
  const e = recoller(e0, b0);
  if (!e.length || !b.length) return null;
  if (b.join('') === e.join('')) return null;
  // Un mot est « dans » l'autre nom : le même, à une faute près, ou son initiale (« P. » / « PELVIE »)
  const dans = (m: string, l: string[]) =>
    l.some((x) =>
      m.length === 1 || x.length === 1
        ? m[0] === x[0]
        : motSemblable(m, x) >= 0.9,
    );
  const eDansB = e.every((m) => dans(m, b));
  const bDansE = b.every((m) => dans(m, e));
  const lettres = (l: string[]) =>
    l.filter((m) => m.length > 1).join('').length;
  const c = (avis: Avis, raison: string): Comparaison => ({
    rubrique: 'NOMS_PRENOMS',
    base,
    etat,
    avis,
    raison,
  });
  if (plat(base) === plat(etat)) return null;
  if (eDansB && bDansE) {
    // Mêmes mots : l'ordre, une faute ou une initiale développée
    const initiales = (l: string[]) => l.filter((m) => m.length === 1).length;
    if (initiales(b) > initiales(e) && lettres(e) > lettres(b))
      return c(
        'PRENDRE',
        'L’état écrit le nom en entier (initiales développées).',
      );
    if (initiales(e) > initiales(b))
      return c(
        'GARDER',
        'Notre fiche a le nom en entier : l’état l’abrège (initiales).',
      );
    if (e.some((m) => !b.includes(m)) && b.some((m) => !e.includes(m)))
      return c(
        'A_VOIR',
        'Même nom, orthographe un peu différente : choisissez la bonne.',
      );
    return null;
  }
  if (bDansE)
    return c('PRENDRE', 'Le nom de l’état est plus complet (prénoms en plus).');
  if (eDansB)
    return c('GARDER', 'Notre fiche a le nom plus complet : l’état l’abrège.');
  return c(
    'A_VOIR',
    'Les noms diffèrent : vérifiez que c’est la même personne et la bonne écriture.',
  );
}

/** Date de naissance : une vraie date l'emporte sur une année seule ou une date posée au 1er janvier. */
export function comparerNaissance(
  base: unknown,
  etatDate: string | null,
  etatAnnee: number | null,
  aujourdhui = new Date(),
): Comparaison | null {
  const b = lireDate(base);
  const e = lireDate(etatDate);
  const c = (avis: Avis, raison: string): Comparaison => ({
    rubrique: 'DATE_NAISSANCE',
    base: base ?? null,
    etat: etatDate ?? etatAnnee,
    avis,
    raison,
  });
  if (!e) {
    if (!etatAnnee) return null;
    if (!b) return null; // une année seule ne remplit pas une date
    if (b[0] === etatAnnee) return null;
    return c(
      'A_VOIR',
      `L’état ne donne que l’année ${etatAnnee}, notre fiche dit ${dateFr(b)} : années différentes.`,
    );
  }
  if (!naissancePlausible(e, aujourdhui))
    return b || !vide(base)
      ? c(
          'GARDER',
          `La date de l’état (${dateFr(e)}) donnerait un âge impossible pour un agent.`,
        )
      : null;
  if (!b)
    return c('PRENDRE', 'Notre fiche n’a pas de date de naissance complète.');
  if (b[0] === e[0] && b[1] === e[1] && b[2] === e[2]) return null;
  if (!naissancePlausible(b, aujourdhui))
    return c(
      'PRENDRE',
      `Notre date (${dateFr(b)}) donne un âge impossible ; celle de l’état est vraisemblable.`,
    );
  if (b[0] === e[0] && approximative(b) && !approximative(e))
    return c(
      'PRENDRE',
      `Notre date (${dateFr(b)}) semble posée faute de mieux ; l’état donne le jour exact.`,
    );
  if (b[0] === e[0] && approximative(e) && !approximative(b))
    return c(
      'GARDER',
      `La date de l’état (${dateFr(e)}) semble posée faute de mieux ; la nôtre est précise.`,
    );
  return c(
    'A_VOIR',
    b[0] === e[0]
      ? `Même année, jour différent (${dateFr(b)} chez nous, ${dateFr(e)} dans l’état).`
      : `Années différentes (${dateFr(b)} chez nous, ${dateFr(e)} dans l’état).`,
  );
}

/** Un matricule de solde bien formé : 5 à 7 chiffres et une lettre (« 285768N »). */
export const matriculeValide = (m: unknown) =>
  /^\d{5,7}[A-Z]$/.test(codeMatricule(m));

/** Matricule : jamais remplacé d'office par un autre matricule valable (c'est la paie). */
export function comparerMatricule(
  base: unknown,
  etat: unknown,
): Comparaison | null {
  if (!matriculeValide(etat)) return null;
  const c = (avis: Avis, raison: string): Comparaison => ({
    rubrique: 'MATRICULE_SOLDE',
    base: base ?? null,
    etat: codeMatricule(etat),
    avis,
    raison,
  });
  if (vide(base)) return c('PRENDRE', 'Notre fiche n’a pas de matricule.');
  if (codeMatricule(base) === codeMatricule(etat)) return null;
  if (!matriculeValide(base))
    return c(
      'PRENDRE',
      'Notre matricule est mal écrit ; celui de l’état est bien formé.',
    );
  return c(
    'A_VOIR',
    'Deux matricules différents : vérifiez sur le bulletin de solde.',
  );
}

/** Un numéro de téléphone réel (pas « 00 000 00 00 », pas une date tapée à la place). */
export function telephoneValide(v: unknown) {
  const ch = enTexte(v).replace(/\D/g, '');
  const n = ch.startsWith('242') && ch.length > 9 ? ch.slice(3) : ch;
  return n.length === 9 && /^0[4-6]/.test(n) && !/^0[4-6]0{7}$/.test(n);
}

const ROMAINS: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4 };
const nombre = (v: unknown) => {
  const m = /\d+/.exec(enTexte(v));
  return m ? +m[0] : null;
};

/**
 * Les autres rubriques (bottin) : l'état est plus récent pour ce qui change avec le temps
 * (téléphone, fonction, situation, enfants, échelon, indice), mais ce qui ne change pas (genre, lieu
 * de naissance, nationalité, diplômes, catégorie) ne se remplace pas sans regarder.
 */
/** Les manières d'écrire « enseignant » (EA = enseignant actif) : une seule fonction. */
const ENSEIGNE =
  /^(E ?A|ENS|ENSEIGNANTE?( ACTIF| ACTIVE)?|INSTITUTEUR|INSTITUTRICE|ENSEIGNANTE? COMMUNAUTAIRE( A)?|ENS COMMUNAUTAIRE( A)?|PROFESSEURE?|MAITRESSE|MAITRE)$/;
/** Une matière écrite à la place de la fonction (« Français ») : pas une fonction. */
const MATIERE =
  /^(FRANCAIS|ANGLAIS|MATHEMATIQUES?|MATHS?|SVT|PCT|PHYSIQUE|CHIMIE|HISTOIRE( GEOGRAPHIE)?|HG|EPS|PHILOSOPHIE|ESPAGNOL|ALLEMAND|ECM|LITTERATURE)$/;

export function comparerInfo(
  rubrique: string,
  base: unknown,
  etatBrut: unknown,
): Comparaison | null {
  let etat = etatBrut;
  if (vide(etat)) return null;
  if (rubrique === 'FONCTION') {
    const e = plat(etat);
    if (MATIERE.test(e)) return null;
    if (ENSEIGNE.test(e)) {
      if (ENSEIGNE.test(plat(base))) return null;
      etat = 'Enseignant';
    }
  }
  const c = (avis: Avis, raison: string): Comparaison => ({
    rubrique,
    base: base ?? null,
    etat,
    avis,
    raison,
  });
  const baseFausse =
    rubrique === 'TELEPHONE_1' ? !telephoneValide(base) : vide(base);
  if (rubrique === 'TELEPHONE_1' && !telephoneValide(etat)) return null;
  if (rubrique === 'AUTRES_DIPLOMES')
    return vide(base)
      ? c('PRENDRE', 'Notre fiche n’a pas de diplôme académique.')
      : null;
  if (rubrique === 'DATE_RECRUTEMENT') {
    const e = lireDate(etat);
    if (!e) return null;
    const b = lireDate(base);
    if (!b)
      return c(
        'PRENDRE',
        'Notre fiche n’a pas de date de recrutement complète.',
      );
    if (b.join() === e.join()) return null;
    if (b[0] === e[0] && approximative(b) && !approximative(e))
      return c(
        'PRENDRE',
        `Notre date (${dateFr(b)}) semble posée faute de mieux.`,
      );
    return c(
      'A_VOIR',
      `Dates de recrutement différentes (${dateFr(b)} chez nous, ${dateFr(e)} dans l’état).`,
    );
  }
  if (baseFausse)
    return c(
      'PRENDRE',
      rubrique === 'TELEPHONE_1' && !vide(base)
        ? 'Notre numéro n’est pas un vrai numéro.'
        : 'Notre fiche n’a pas cette information.',
    );
  if (plat(base) === plat(etat)) return null;
  switch (rubrique) {
    case 'TELEPHONE_1':
      return c('PRENDRE', 'Numéro plus récent (état nominatif).');
    case 'FONCTION':
    case 'SITUATION_MATRIMONIALE':
      return c('PRENDRE', 'Change avec le temps : l’état est plus récent.');
    case 'NOMBRE_ENFANTS': {
      const b = nombre(base);
      const e = nombre(etat);
      return b !== null && e !== null && e < b
        ? c(
            'A_VOIR',
            `L’état donne moins d’enfants (${e}) que notre fiche (${b}).`,
          )
        : c('PRENDRE', 'Change avec le temps : l’état est plus récent.');
    }
    case 'ECHELON':
    case 'INDICE_SOLDE': {
      const b = nombre(base);
      const e = nombre(etat);
      if (b === null || e === null) return c('A_VOIR', 'Valeurs différentes.');
      return e > b
        ? c(
            'PRENDRE',
            `Avancement : ${b} chez nous, ${e} dans l’état (plus récent).`,
          )
        : c(
            'A_VOIR',
            `L’état donne moins (${e}) que notre fiche (${b}) : un recul est rare, à vérifier.`,
          );
    }
    case 'CATEGORIE': {
      const b = ROMAINS[plat(base)];
      const e = ROMAINS[plat(etat)];
      return b && e && e < b
        ? c(
            'PRENDRE',
            `Catégorie plus haute dans l’état (${plat(etat)} au lieu de ${plat(base)}) : promotion.`,
          )
        : c(
            'A_VOIR',
            `Catégorie ${plat(etat)} dans l’état, ${plat(base)} chez nous : à vérifier.`,
          );
    }
    case 'GENRE':
      return c(
        'A_VOIR',
        'Le genre diffère : erreur de saisie d’un côté, à vérifier.',
      );
    default:
      return c('A_VOIR', 'Valeurs différentes : choisissez la bonne.');
  }
}
