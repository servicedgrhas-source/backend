import { normaliser } from '../common/texte';

/**
 * Une seule façon d'écrire chaque spécialité de l'enrôlement (07/12/2026). Les fichiers et la saisie
 * en donnaient plusieurs (« H.G », « HG », « H,G », « Histoire-Géographie » ; « S,V,T », « SVT »… ;
 * neuf écritures du préscolaire) : « Découper par spécialité » montrait alors la même matière en
 * plusieurs morceaux. Le nom retenu est celui de la liste officielle du système
 * (SPECIALITES_ENROLEMENT). Une spécialité inconnue est gardée, simplement mise au propre.
 *
 * Fonction pure, sans autre dépendance : la migration qui a nettoyé la base l'emploie aussi.
 */
const REGLES: [RegExp, string][] = [
  // Préscolaire : « Prescolaire », « Précolaire », « Economie sociale et spécialité préscolaire »…
  [/PRES?CO|PRECOLAIRE/, 'Préscolaire'],
  [/^PRIMAIRE$/, 'Primaire'],
  // Administration (DCAF) : mêmes familles que regleDiplome
  [/^GESTIONSCOL/, 'Gestion scolaire'],
  [/^(ADM|ADMINI?S?T+RATION)GENERALE$/, 'Administration générale'],
  [/^(ADM|ADMINI?S?T+RATION)SCOLAIRE$/, 'Administration scolaire'],
  // « Administration » seul (ou « Administtration ») : scolaire ou générale ? on ne devine pas
  [/^(ADM|ADMINI?S?T+RATION)$/, 'Administration'],
  // Matières enseignées
  [/^ANGL/, 'Anglais'],
  [/^FRAN/, 'Français'],
  [/^(HG|HISTGEO|HISTOIRE|GEOGRAPHIE)/, 'Histoire-Géographie'],
  [/^MATH/, 'Mathématiques'],
  [/^(PC|SCIENCESPHYSIQUE|SCIENCEPHYSIQUE|PHYSIQUE)/, 'Sciences physiques'],
  [/^(SVT|SCIENCESDELAVIE|SCIENCESNATURELLES)/, 'Sciences de la vie et de la terre'],
  [/^PHILO/, 'Philosophie'],
  [/^(EPS|EDUCATIONPHYSIQUE)/, 'Éducation physique et sportive'],
  [/^ESPAGN/, 'Espagnol'],
  [/^ALLEM/, 'Allemand'],
  [/^RUSS/, 'Russe'],
  [/^CHIN/, 'Chinois'],
  [/^ARAB/, 'Arabe'],
  [/^(MUSIQ|EDUCATIONMUSICALE)/, 'Musique'],
  [/^ARTS?PLAST/, 'Arts plastiques'],
  [/^INFORMAT/, 'Informatique'],
  [/^COMPTAB/, 'Comptabilité'],
  [/^ECONOM/, 'Économie'],
  [/^LETTRESMODERNES/, 'Lettres modernes'],
];

/** La spécialité écrite de la façon unique (null : rien d'écrit). */
export function specialiteEnrolement(brut: unknown): string | null {
  const t = String(brut ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const cle = normaliser(t).replace(/[^A-Z]/g, '');
  if (!cle) return null;
  const r = REGLES.find(([re]) => re.test(cle));
  if (r) return r[1];
  // Inconnue (géologie, sociologie…) : gardée, première lettre en capitale
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}
