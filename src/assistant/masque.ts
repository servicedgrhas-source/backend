import { normaliser } from '../common/texte';

/**
 * Avant l'envoi d'une question à l'IA (01/12/2026) : tout ce qui peut désigner une personne est
 * remplacé. Aucun nom, matricule, téléphone, adresse ou date de naissance ne sort du système.
 *
 * Un mot part tel quel s'il est dans le vocabulaire des questions. Sinon il est remplacé quand il est
 * un mot d'un nom de nos bases, ou quand il s'écrit comme un nom propre (majuscule).
 */
const MOTS_COURANTS = `
a ai ait aller alors an annee annees ans apres as au aucun aucune aujourd hui aura auront aussi autre autres aux
avait avant avec avoir avons base bases beaucoup bien bonjour bonsoir bon bonne c ca ce ceci cela celle celles celui
cent certains ces cet cette ceux chaque chez chiffre chiffres combien comme comment compte compter comptent
connaitre connais contre d dans de debut depuis derniere dernier dernieres derniers des dessous dessus deux dire dis
dit dix doit doivent donc donne donner donnez dont du e egal elle elles en encore enfin ensemble entre environ est et
ete etes etre eu eux existe existent faire fais fait faut fin font fois general gens grand grande gros ici il ils j
jamais je jour jours jusqu jusque l la laquelle le lequel les lesquelles lesquels leur leurs liste lister lui m ma
maintenant mais mal me meme memes merci mes mieux mille moi moins mois mon monsieur montre montrer montrez moyen
moyenne n ne ni nom nombre nombres non nos notre nous nouveau nouveaux nouvelle on ont or ou oui par parmi part partir
pas passe pendant personne personnes petit peu peut plus plusieurs plutot point pour pourcentage pourquoi pouvez
premier premiere prochain prochaine prochaines prochains proportion qu quand quart que quel quelle quelles quelque
quels question qui quoi quota rapport reste restent resume s sa sais sait sans sauf savoir se selon sera seront ses
seul seule seulement si situation soit sommes son sont sous souvent suivant sur t ta taux tel telle temps tes tiers
toi ton total totale totaux tous tout toute toutes tranche tranches tres trois trop trouve trouver tu un une vers veux
voir vont vos votre voudrais vous y
janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi
ii iii iv hors zero un deux trois quatre cinq six sept huit neuf vingt trente quarante cinquante soixante
quinze seize treize quatorze douze onze centaine millier moitie
`;

/** Les mots du métier et des pages. */
const MOTS_METIER = `
absent absents accorde accordee accordees accordes active actifs actif activite administratif administratifs
administration administrations administrative affectation affectations affecte affectes age agee agees ages agent
agente agentes agents aine alphabetisation ancien anciennete anciens annuel arrivee arrivees arrivent attente avancement
avancements autorisation beneficiaires besoin besoins bourse bourses boursiers brouillon bureau bureaux cabinet cadre
cadres campagne candidat candidats carriere categorie categories ceg cep central centrale centre centres chef chefs
collaborateurs college colleges collegue commission communautaire communautaires complet complete completes complets
concerne concernes conge conges congo contentieux contractuel contractuelle contractuelles contractuels controle
controler creation cycle cycles ddeppsa date dates demande demandees demandent demandes depart departement departementale
departementales departements departs depasse depassent depassee detachement detaches detail dg dgrhas diplome diplomes
directeur directeurs direction directions directrice directrices disponibilite dossier dossiers doublon doublons ecart
echelle echelon echelons ecole ecoles effectif effectifs eleve eleves embauche emploi emplois enrole enrolement
enrolements enroles enseigne enseignant enseignante enseignantes enseignants ep equipe etablissement etablissements
etat etats etranger evolue evolution femme femmes feminin fille filles fiche fiches finaliste finalistes fonction
fonctionnaire fonctionnaires fonctions fp gagne gagnent garcon genre genres gestionnaire grade grades hommes homme hors
identifies igame incomplet incomplete incompletes incomplets incoherence incoherences inspecteur inspecteurs inspection
inspections instance integration integre integres intendant jeune jeunes leg lieu lieux lot lots lycee lycees maitre
maitres majorite manque manquant manquants manquent masculin matricule matricules mensuel ministere ministre motif
motifs mutation mutations mute mutes naissance national nationale nombreux nommes nomination nominations note notes
occupe officiel organigramme organisme organismes paie paiement paiements paye payee payees payes pays perd perdent
personnel personnels place placees places position positions poste postes prescolaire presence present presents
primaire prime primes probleme problemes professeur professeurs prof profs promotion promotions proposees public
publique publiques qualite quitte quittent quittera rattache rattaches recense recensement recrute recrutement
recrutements recrutes region registre rejete rejetee rejetees rejetes rempli remplies repartition repartis responsable
responsables retard retards retenu retenue retenues retenus retraite retraites salaire salaires scolaire scolaires
secondaire secretaire service services sexe solde sollicite sortent sorti sortie sorties sortis specialite specialites
statistique statistiques statut statuts structure structures suivi superieur surveillant surveillants systeme
tableau temporaire titulaire titulaires travaille travaillent travail trimestre tutelle type types vacant vacants
vacataire vacataires valide validee validees valides vieux volontaire volontaires zone
inferieur plein partiel proche proches bientot prevu prevus prevision previsions futur cours suite liee lies
mathematiques maths math francais anglais espagnol philosophie philo physique chimie svt histoire geographie eps
sport musique dessin informatique biologie sciences lettres matiere matieres allemand
bzv pn ok svp stp info infos rh
essaie essaye essayer essayez refais refaire refaites recommence recommencer affiche afficher affichez calcule calculer
calculez classe classer regroupe regrouper separe separer detaille detailler ventile ventiler presente presenter
presentez pareil idem egalement precedent precedente precedentes ensuite puis compare comparer comparaison
difference differences version autrement plutot
`;

const VOCABULAIRE = new Set(
  `${MOTS_COURANTS} ${MOTS_METIER}`
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => m.toUpperCase()),
);

/**
 * Une faute de frappe sur un mot courant (05/12/2026, « Essaie dee faire ça » : « DEE » est aussi un
 * nom de nos bases) : le mot du vocabulaire à une lettre près (ajoutée, retirée, changée ou deux
 * lettres inversées). C'est ce mot-là qui part, jamais celui qui a été tapé.
 */
function motCorrige(p: string): string | null {
  if (p.length < 3) return null;
  for (const w of VOCABULAIRE)
    if (w.length >= 2 && Math.abs(w.length - p.length) <= 1 && unePres(p, w))
      return w;
  return null;
}

/** Les deux mots ne diffèrent que d'une lettre, ou de deux lettres voisines inversées. */
function unePres(a: string, b: string): boolean {
  if (a === b) return false;
  if (a.length === b.length) {
    const ecarts: number[] = [];
    for (let i = 0; i < a.length && ecarts.length <= 2; i++)
      if (a[i] !== b[i]) ecarts.push(i);
    if (ecarts.length === 1) return true;
    const [i, j] = ecarts;
    return ecarts.length === 2 && j === i + 1 && a[i] === b[j] && a[j] === b[i];
  }
  const [long, court] = a.length > b.length ? [a, b] : [b, a];
  for (let i = 0; i < long.length; i++)
    if (long.slice(0, i) + long.slice(i + 1) === court) return true;
  return false;
}

/** Un mot à plat : majuscules sans accents, lettres seulement. */
const aPlat = (m: string) => normaliser(m).replace(/[^A-Z]/g, '');

export interface QuestionMasquee {
  /** Ce qui peut sortir. */
  texte: string;
  masques: number;
  /** Deux mots de nom qui se suivent : la question porte sans doute sur une personne. */
  personne: boolean;
}

export const NOM = '[nom]';

/**
 * @param noms mots (à plat) des noms écrits dans nos bases
 * @param lieux mots (à plat) permis en plus : les départements
 */
export function masquer(
  question: string,
  noms: ReadonlySet<string>,
  lieux: ReadonlySet<string>,
): QuestionMasquee {
  let masques = 0;
  const remplace = (par: string) => () => {
    masques++;
    return par;
  };
  const texte = question
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\S+@\S+/g, remplace('[adresse]'))
    // Date complète (naissance) : « 05/03/1990 », « 1990-03-05 »
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, remplace('[date]'))
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, remplace('[date]'))
    // Matricule : 6 chiffres et une lettre ; puis toute suite d'au moins 5 chiffres, même espacés
    .replace(/\b\d{6}\s?[A-Za-z]\b/g, remplace('[numéro]'))
    .replace(/\+?\d(?:[\s.-]?\d){7,}/g, remplace('[numéro]'))
    .replace(/\d{5,}/g, remplace('[numéro]'));
  let premier = true;
  let suite = 0;
  let personne = false;
  const sortie = texte.replace(
    /\[[^\]]+\]|[\p{L}\p{M}]+|[^\p{L}\p{M}[]+|\[/gu,
    (m) => {
      if (m.startsWith('[') && m.length > 1) {
        premier = false;
        return m;
      }
      if (!/\p{L}/u.test(m)) {
        // Une ponctuation forte finit la phrase ; l'espace, le trait d'union et l'apostrophe non
        if (/[.?!:;,]/.test(m)) suite = 0;
        if (/[.?!]/.test(m)) premier = true;
        return m;
      }
      const p = aPlat(m);
      const debutPhrase = premier;
      premier = false;
      const connu = VOCABULAIRE.has(p) || lieux.has(p) || p.length < 2;
      const propre = /^\p{Lu}/u.test(m) && !debutPhrase;
      // Un mot de nom, écrit en minuscules, à une lettre d'un mot courant : une faute de frappe,
      // remplacée par le mot courant (le mot tapé ne part pas)
      if (!connu && !propre && noms.has(p)) {
        const corrige = motCorrige(p);
        if (corrige) {
          suite = 0;
          return corrige.toLowerCase();
        }
      }
      if (!connu && (noms.has(p) || propre)) {
        masques++;
        suite++;
        if (suite >= 2) personne = true;
        return NOM;
      }
      suite = 0;
      return m;
    },
  );
  return {
    texte: sortie
      .replace(/(\[nom\])(?:[\s'’-]+\[nom\])+/g, NOM)
      .replace(/\s+/g, ' ')
      .trim(),
    masques,
    personne,
  };
}
