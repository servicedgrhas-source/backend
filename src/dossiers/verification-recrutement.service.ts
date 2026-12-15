import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UtilisateurConnecte } from '../auth/auth';
import { InjectDataSource } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import {
  reparerMiseEnFormeConditionnelle,
  valeurCellule,
} from '../common/excel';
import { motsDuNom, ressemblance } from '../common/ressemblance';
import { cleCompacte, lireDate, nettoyer } from '../common/texte';
import { COLONNE_NOM } from './rapprochement.service';

/**
 * Qui peut être recruté (14/12/2026) : chaque personne d'un fichier Excel cherchée dans toutes les
 * bases du système (personnel, recrutés, recrutés des années passées, registre des volontaires et
 * communautaires, enrôlés, bourse). Pour chacune : sa situation (déjà agent de l'État, recruté
 * affecté ou en attente de texte, volontaire ou communautaire pas encore recruté, inconnu…) et si
 * elle peut être recrutée, avec la règle d'âge du recrutement.
 *
 * Aucune base n'est modifiée. La vérification est gardée (table verification_fichier, 14/12/2026) :
 * on la retrouve en revenant, sans réimporter le fichier ; on peut la refaire quand les bases ont
 * changé, la télécharger (le fichier reçu avec 7 colonnes à droite et une feuille « Synthèse ») ou
 * la supprimer.
 */

type Base =
  'PERSONNEL' | 'RECRUTES' | 'ANCIENS' | 'REGISTRE' | 'ENROLES' | 'BOURSE';

const LIBELLE_BASE: Record<Base, string> = {
  PERSONNEL: 'Base du personnel',
  RECRUTES: 'Base des recrutés',
  ANCIENS: 'Recrutés des années passées',
  REGISTRE: 'Registre des volontaires et communautaires',
  ENROLES: 'Base des enrôlés',
  BOURSE: 'États de la bourse',
};

interface Fiche {
  base: Base;
  nom: string;
  mots: string[];
  cle: string;
  naissance: string | null;
  statut?: string | null;
  matricule?: string | null;
  texte?: string | null;
  lieu?: string | null;
  dep?: string | null;
  quota?: number | null;
  feuille?: string | null;
  transmis?: boolean;
  recu?: boolean;
  affectation?: string | null;
  note?: string | number | null;
  annee?: number | null;
  source?: string | null;
  population?: string | null;
  vague?: string | null;
  etat?: string | null;
  etats?: number;
}

export type Decision = 'NON' | 'OUI' | 'A_VERIFIER';

export interface LigneVerifiee {
  feuille: string;
  ligne: number;
  nom: string;
  naissance: string | null;
  age: number | null;
  situation: string;
  groupe: string;
  decision: Decision;
  recrutable: string;
  surete: string;
  bases: string[];
  detail: string[];
  homonymes: string[];
  /** Les autres colonnes du fichier sur cette ligne (en-tête → valeur), pour les voir à l'écran. */
  valeurs: Record<string, string>;
  /**
   * « À vérifier » (nom écrit autrement, 15/12/2026) : ce que la personne devient si c'est la même
   * que celle trouvée dans la base, ou si ce n'en est pas une ; `initial` pour revenir en arrière.
   */
  choix?: { initial: Etat; meme: Etat; autre: Etat };
  /** La réponse donnée par la DGRHAS : même personne ou non, par qui, quand. */
  tranche?: Tranche;
}

type Etat = Pick<
  LigneVerifiee,
  'decision' | 'recrutable' | 'situation' | 'groupe' | 'surete'
>;
export interface Tranche {
  meme: boolean;
  par: string;
  le: string;
}
/** Les réponses gardées, par ligne du fichier (« feuille|ligne ») : elles survivent à « Revérifier ». */
type Tranches = Record<string, Tranche>;
const cleLigne = (l: { feuille: string; ligne: number }) =>
  `${l.feuille}|${l.ligne}`;

const COLONNES = [
  'Situation dans le système',
  'Peut être recruté ?',
  'Sûreté de la correspondance',
  'Trouvé dans',
  'Détail',
  'Homonymes (même nom, autre date)',
];
const VERT = 'FF0F5132';
/**
 * La couleur de TOUTE la ligne dans l'Excel (15/12/2026, demande de l'utilisateur) : recrutable =
 * sans couleur, non recrutable = rouge, à vérifier = jaune. Les couleurs du fichier reçu sont
 * remplacées sur ces lignes.
 */
const COULEUR: Record<Decision, string | null> = {
  NON: 'FFF4A6A6',
  OUI: null,
  A_VERIFIER: 'FFFFE69C',
};
const remplissage = (argb: string | null): ExcelJS.Fill =>
  argb
    ? { type: 'pattern', pattern: 'solid', fgColor: { argb } }
    : { type: 'pattern', pattern: 'none' };
const fr = (d: string | null) => (d ? d.split('-').reverse().join('/') : '');
// Les dates arrivent en texte (::text dans les requêtes)
const jour = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : null);

@Injectable()
export class VerificationRecrutementService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /* ------------------------------ Les bases ------------------------------ */

  private async lireBases() {
    const fiches: Fiche[] = [];
    const ajouter = (
      base: Base,
      nom: string | null,
      naissance: unknown,
      info: Partial<Fiche>,
    ) => {
      const mots = motsDuNom(nom ?? '');
      if (mots.length < 2) return;
      fiches.push({
        ...info,
        base,
        nom: nom!,
        mots,
        cle: [...mots].sort().join(' '),
        naissance: jour(naissance),
      });
    };
    const q = <T>(sql: string) => this.db.query<T[]>(sql);
    type L = Partial<Fiche> & { nom: string; naissance: string | null };
    // Dates converties en texte dans la requête : pas de décalage de fuseau
    for (const a of await q<L>(
      `SELECT r."nomComplet" AS nom, r."dateNaissance"::text AS naissance, r.statut,
              coalesce(r.matricule, r.donnees->>'MATRICULE_SOLDE') AS matricule,
              r.donnees->>'TEXTE_RECRUTEMENT' AS texte, r.donnees->>'LIEU_SERVICE' AS lieu, d.nom AS dep
         FROM agent_recense r LEFT JOIN departement d ON d.id = r."departementId"`,
    ))
      ajouter('PERSONNEL', a.nom, a.naissance, a);
    for (const a of await q<L>(
      `SELECT a."nomComplet" AS nom, a."dateNaissance"::text AS naissance, a.quota, a.feuille,
              a."numeroTexte" AS texte, a."transmissionNumero" IS NOT NULL AS transmis,
              a."lotPublicationId" IS NOT NULL AS recu, f.statut AS affectation, n.numero AS note,
              coalesce(f.etablissement, f.structure) AS lieu
         FROM agent a LEFT JOIN affectation f ON f."agentId" = a.id
         LEFT JOIN note_service n ON n.id = f."noteId"`,
    ))
      ajouter('RECRUTES', a.nom, a.naissance, a);
    for (const a of await q<L>(
      `SELECT "nomComplet" AS nom, "dateNaissance"::text AS naissance, annee, source FROM ancien_recrute`,
    ))
      ajouter('ANCIENS', a.nom, a.naissance, a);
    for (const a of await q<L>(
      `SELECT v."nomComplet" AS nom, v."dateNaissance"::text AS naissance, v.population, v.statut,
              v.vague, coalesce(d.nom, v."departementBrut") AS dep
         FROM volontaire v LEFT JOIN departement d ON d.id = v."departementId"`,
    ))
      ajouter('REGISTRE', a.nom, a.naissance, a);
    for (const a of await q<L>(
      `SELECT e."nomComplet" AS nom, e."dateNaissance"::text AS naissance, e.etat, n.numero AS note, d.nom AS dep
         FROM enrole e LEFT JOIN note_service n ON n.id = e."noteId"
         LEFT JOIN departement d ON d.id = e."departementRetenuId"`,
    ))
      ajouter('ENROLES', a.nom, a.naissance, a);
    // Une personne payée plusieurs mois n'est comptée qu'une fois
    for (const a of await q<L>(
      `SELECT l."nomComplet" AS nom, NULL AS naissance, count(DISTINCT l."etatId")::int AS etats, max(d.nom) AS dep
         FROM ligne_bourse l LEFT JOIN departement d ON d.id = l."departementId" GROUP BY 1`,
    ))
      ajouter('BOURSE', a.nom, null, a);

    const parCle = new Map<string, number[]>();
    const parMot = new Map<string, number[]>();
    fiches.forEach((f, i) => {
      const c = parCle.get(f.cle);
      if (c) c.push(i);
      else parCle.set(f.cle, [i]);
      for (const m of new Set(f.mots)) {
        if (m.length < 4) continue;
        const l = parMot.get(m);
        if (l) l.push(i);
        else parMot.set(m, [i]);
      }
    });
    const comptes = {} as Record<Base, number>;
    for (const f of fiches) comptes[f.base] = (comptes[f.base] ?? 0) + 1;
    return { fiches, parCle, parMot, comptes };
  }

  private decrire(b: Fiche) {
    switch (b.base) {
      case 'PERSONNEL':
        return `${b.statut?.toLowerCase()}${b.matricule ? `, matricule ${b.matricule}` : ', sans matricule'}${b.texte ? `, texte ${b.texte}` : ''}${b.lieu ? ` — ${b.lieu}` : ''}`;
      case 'RECRUTES':
        return `${b.feuille === 'QUOTA_AUTRES' ? 'quota « Autres »' : b.quota ? `quota ${b.quota}` : 'sans quota'}, ${
          b.affectation === 'AFFECTE'
            ? `affecté${b.note ? ` (note n° ${b.note})` : ''}${b.lieu ? ` — ${b.lieu}` : ''}`
            : b.recu
              ? `texte reçu${b.texte ? ` n° ${b.texte}` : ''}, pas encore affecté`
              : b.transmis
                ? 'envoyé à la FP, en attente de texte'
                : 'dossier en cours'
        }`;
      case 'ANCIENS':
        return `recruté en ${b.annee ?? '?'}${b.source ? ` (liste « ${b.source} »)` : ''}`;
      case 'REGISTRE':
        return `${b.population?.toLowerCase()} ${b.statut === 'SORTI' ? 'sorti' : 'en poste'}${b.vague ? `, vague ${b.vague}` : ''}${b.dep ? `, ${b.dep}` : ''}`;
      case 'ENROLES':
        return `${b.etat === 'RETENU' ? 'retenu' : b.etat === 'NON_RETENU' ? 'non retenu' : 'en cours'}${b.note ? `, note n° ${b.note}` : ''}${b.dep ? `, ${b.dep}` : ''}`;
      case 'BOURSE':
        return `payé sur ${b.etats} état(s)${b.dep ? `, ${b.dep}` : ''}`;
    }
  }

  /* ------------------------------ Le fichier ------------------------------ */

  /** Feuilles à vérifier : celles qui ont une colonne « Noms et prénoms » dans leurs 60 premières lignes. */
  private feuilles(wb: ExcelJS.Workbook, masquees: boolean) {
    const alternatives = COLONNE_NOM.split('|');
    const res: {
      ws: ExcelJS.Worksheet;
      entete: number;
      colNom: number;
      colNaissance: number | null;
    }[] = [];
    for (const ws of wb.worksheets) {
      if (ws.state !== 'visible' && !masquees) continue;
      for (let r = 1; r <= Math.min(60, ws.rowCount); r++) {
        let colNom: number | null = null;
        let colNaissance: number | null = null;
        ws.getRow(r).eachCell((cel, col) => {
          const k = cleCompacte(valeurCellule(cel.value));
          if (colNom === null && alternatives.some((a) => k.startsWith(a)))
            colNom = col;
          if (
            colNaissance === null &&
            (k.startsWith('DATEDENAIS') || k.startsWith('DATEETLIEU'))
          )
            colNaissance = col;
        });
        if (colNom !== null) {
          res.push({ ws, entete: r, colNom, colNaissance });
          break;
        }
      }
    }
    return res;
  }

  private naissance(v: unknown): string | null {
    const d = lireDate(v);
    if (d) return d;
    const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(
      typeof v === 'string' ? v : '',
    );
    return m ? lireDate(`${m[1]}/${m[2]}/${m[3]}`) : null;
  }

  /* ------------------------------ Analyse ------------------------------ */

  private async analyser(contenu: Buffer, masquees: boolean) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(contenu as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException(
        'Ce fichier Excel ne peut pas être lu : ouvrez-le dans Excel, faites « Enregistrer sous » (format .xlsx), puis réessayez.',
      );
    }
    const feuilles = this.feuilles(wb, masquees);
    if (!feuilles.length)
      throw new BadRequestException(
        'Aucune feuille avec une colonne « Noms et prénoms » (ou « Nom et prénom ») dans ses 60 premières lignes. Renommez l’en-tête de la colonne des noms, puis réessayez.',
      );
    const { fiches, parCle, parMot, comptes } = await this.lireBases();
    const annee = new Date().getFullYear();
    const lignes: LigneVerifiee[] = [];
    // Colonnes du fichier montrées à l'écran : toutes sauf celles du nom et de la naissance
    const colonnes: string[] = [];
    const sorties: {
      ws: ExcelJS.Worksheet;
      ligne: number;
      l: LigneVerifiee;
    }[] = [];

    for (const f of feuilles) {
      const titres = new Map<number, string>();
      f.ws.getRow(f.entete).eachCell((cel, col) => {
        if (col === f.colNom || col === f.colNaissance) return;
        let t = nettoyer(valeurCellule(cel.value));
        if (!t) return;
        // Deux colonnes du même nom : la seconde reçoit « (2) »
        for (let n = 2; [...titres.values()].includes(t); n++)
          t = `${nettoyer(valeurCellule(cel.value))} (${n})`;
        titres.set(col, t);
        if (!colonnes.includes(t)) colonnes.push(t);
      });
      for (let r = f.entete + 1; r <= f.ws.rowCount; r++) {
        const row = f.ws.getRow(r);
        const nom = nettoyer(valeurCellule(row.getCell(f.colNom).value));
        if (!nom || /^noms?\s*(et\s*)?pr[ée]nom/i.test(nom)) continue;
        const mots = motsDuNom(nom);
        if (mots.length < 2) continue;
        const naissance = f.colNaissance
          ? this.naissance(valeurCellule(row.getCell(f.colNaissance).value))
          : null;
        const l = this.situation(nom, mots, naissance, annee, {
          fiches,
          parCle,
          parMot,
        });
        l.feuille = f.ws.name;
        l.ligne = r;
        for (const [col, t] of titres) {
          const v = valeurCellule(row.getCell(col).value);
          const texte =
            v instanceof Date
              ? v.toISOString().slice(0, 10).split('-').reverse().join('/')
              : nettoyer(v);
          if (texte) l.valeurs[t] = texte;
        }
        lignes.push(l);
        sorties.push({ ws: f.ws, ligne: r, l });
      }
    }
    // Une colonne vide sur toutes les lignes n'est pas montrée
    const remplies = colonnes.filter((t) => lignes.some((l) => t in l.valeurs));
    return {
      wb,
      feuilles,
      lignes,
      sorties,
      comptes,
      annee,
      colonnes: remplies,
    };
  }

  private situation(
    nom: string,
    mots: string[],
    naissance: string | null,
    annee: number,
    b: {
      fiches: Fiche[];
      parCle: Map<string, number[]>;
      parMot: Map<string, number[]>;
    },
  ): LigneVerifiee {
    const cle = [...mots].sort().join(' ');
    const candidats = new Set(b.parCle.get(cle) ?? []);
    for (const m of new Set(mots))
      if (m.length >= 4)
        for (const i of b.parMot.get(m) ?? []) candidats.add(i);
    // Sûreté : 3 même nom et même date ; 2 même nom, date absente d'un côté (ou nom proche et même date) ; 1 nom écrit autrement
    const trouves: { f: Fiche; surete: number }[] = [];
    const homonymes: Fiche[] = [];
    for (const i of candidats) {
      const f = b.fiches[i];
      const deuxDates = !!naissance && !!f.naissance;
      if (f.cle === cle) {
        if (deuxDates && naissance !== f.naissance) {
          homonymes.push(f);
          continue;
        }
        trouves.push({ f, surete: deuxDates ? 3 : 2 });
      } else if (
        ressemblance(mots, naissance, f.mots, f.naissance) === 'PROBABLE'
      )
        trouves.push({
          f,
          surete: deuxDates && naissance === f.naissance ? 2 : 1,
        });
    }
    trouves.sort((x, y) => y.surete - x.surete);
    const premier = (t: (f: Fiche) => boolean) => trouves.find((x) => t(x.f));
    const agentEtat = (f: Fiche) =>
      f.base === 'PERSONNEL' &&
      ['FONCTIONNAIRE', 'CONTRACTUEL'].includes(f.statut ?? '');

    let situation = 'Inconnu du système';
    let groupe = 'Inconnu du système';
    let decision: Decision = 'OUI';
    let recrutable = homonymes.length
      ? 'Oui, mais voir les homonymes'
      : 'Oui : personne inconnue (contrôler âge et diplôme)';
    let t: { f: Fiche; surete: number } | undefined;
    if ((t = premier((f) => agentEtat(f) && !!f.matricule))) {
      situation = `Déjà agent de l’État : ${t.f.statut!.toLowerCase()}, matricule ${t.f.matricule}`;
      groupe = 'Déjà agent de l’État (avec matricule)';
      decision = 'NON';
      recrutable = 'Non : déjà agent de l’État';
    } else if ((t = premier((f) => f.base === 'RECRUTES'))) {
      const f = t.f;
      [situation, groupe] =
        f.affectation === 'AFFECTE'
          ? [
              `Déjà recruté, affecté${f.note ? ` (note n° ${f.note})` : ''}`,
              'Déjà recruté, affecté',
            ]
          : f.recu
            ? [
                `Déjà recruté, texte reçu${f.texte ? ` n° ${f.texte}` : ''}, en attente d’affectation`,
                'Déjà recruté, texte reçu, en attente d’affectation',
              ]
            : f.transmis
              ? [
                  'Déjà recruté, en attente de texte (envoyé à la FP)',
                  'Déjà recruté, en attente de texte',
                ]
              : [
                  'Déjà dans la base des recrutés (dossier en cours)',
                  'Dossier en cours dans la base des recrutés',
                ];
      decision = 'NON';
      recrutable = 'Non : déjà recruté';
    } else if ((t = premier(agentEtat))) {
      const s = t.f.statut!.toLowerCase();
      situation = `Déjà ${s} dans la base du personnel, sans matricule${t.f.texte ? ` (texte ${t.f.texte})` : ', en attente de texte'}`;
      groupe = t.f.texte
        ? `Déjà ${s}, sans matricule (texte connu)`
        : `Déjà ${s}, en attente de texte`;
      decision = 'NON';
      recrutable = 'Non : déjà recruté';
    } else if ((t = premier((f) => f.base === 'ANCIENS'))) {
      situation = `Déjà recruté en ${t.f.annee ?? '?'}${t.f.source ? ` (liste « ${t.f.source} »)` : ''}`;
      groupe = 'Recruté une année passée';
      decision = 'NON';
      recrutable = 'Non : déjà recruté';
    } else if (
      (t = premier(
        (f) =>
          (f.base === 'PERSONNEL' &&
            ['VOLONTAIRE', 'COMMUNAUTAIRE'].includes(f.statut ?? '')) ||
          (f.base === 'REGISTRE' && f.statut !== 'SORTI'),
      ))
    ) {
      const pop = (
        (t.f.base === 'PERSONNEL' ? t.f.statut : t.f.population) ?? ''
      ).toLowerCase();
      const Pop = pop.charAt(0).toUpperCase() + pop.slice(1);
      situation = `${Pop} en poste, pas encore recruté${t.f.base === 'REGISTRE' && t.f.vague ? ` (vague ${t.f.vague})` : ''}`;
      groupe = `${Pop} en poste, pas encore recruté`;
      recrutable = `Oui : ${pop} non recruté`;
    } else if (
      (t = premier((f) => f.base === 'ENROLES' && f.etat === 'RETENU'))
    ) {
      situation = `Enrôlé comme volontaire (retenu${t.f.note ? `, note n° ${t.f.note}` : ''}), pas encore recruté`;
      groupe = 'Enrôlé comme volontaire, pas encore recruté';
      recrutable = 'Oui : enrôlé non recruté';
    } else if (
      (t = premier((f) => f.base === 'REGISTRE' && f.statut === 'SORTI'))
    ) {
      situation = `Ancien ${t.f.population?.toLowerCase()} (sorti du registre), pas recruté`;
      groupe = 'Ancien volontaire ou communautaire (sorti)';
      recrutable = 'Oui : à contrôler (sorti du registre)';
    } else if ((t = premier((f) => f.base === 'BOURSE'))) {
      situation = 'Payé sur les états de la bourse, pas recruté';
      groupe = 'Payé sur la bourse, pas recruté';
      recrutable = 'Oui : volontaire non recruté';
    }
    // Règle d'âge du recrutement : moins de 18 ans refusé, plus de 45 ans en contentieux
    const age = naissance ? annee - Number(naissance.slice(0, 4)) : null;
    const regleAge = (e: Etat): Etat => {
      const x = { ...e };
      if (x.decision === 'NON') return x;
      if (age !== null && age < 18) {
        x.decision = 'NON';
        x.recrutable = 'Non : moins de 18 ans';
        x.groupe = 'Moins de 18 ans (refusé)';
      } else if (age !== null && age > 45)
        x.recrutable = `${x.decision === 'A_VERIFIER' ? 'À vérifier' : 'Oui'}, mais plus de 45 ans (contentieux)`;
      else if (age === null) x.recrutable += ' — date de naissance manquante';
      return x;
    };
    let etat: Etat = { decision, recrutable, situation, groupe, surete: '' };
    let choix: LigneVerifiee['choix'];
    if (t) {
      const base: Etat = {
        ...etat,
        surete:
          t.surete === 3
            ? 'Même nom et même date de naissance'
            : t.surete === 2
              ? 'Même nom, date absente d’un côté'
              : 'Nom écrit autrement : à vérifier',
      };
      etat = base;
      if (t.surete === 1) {
        etat = {
          ...base,
          decision: 'A_VERIFIER',
          recrutable: `À vérifier (${recrutable})`,
        };
        const trouve = `« ${t.f.nom}${t.f.naissance ? `, né(e) le ${fr(t.f.naissance)}` : ''} » (${LIBELLE_BASE[t.f.base]})`;
        choix = {
          initial: regleAge(etat),
          meme: regleAge({
            ...base,
            surete: `Vérifié : même personne que ${trouve}`,
          }),
          autre: regleAge({
            decision: 'OUI',
            recrutable: 'Oui : ce n’est pas la personne trouvée',
            situation: `Pas la même personne que ${trouve} : inconnue du système`,
            groupe: 'Pas la même personne (vérifié)',
            surete: 'Vérifié : autre personne',
          }),
        };
      }
    }
    const final = regleAge(etat);
    return {
      feuille: '',
      ligne: 0,
      nom,
      naissance,
      age,
      ...final,
      ...(choix ? { choix } : {}),
      bases: [...new Set(trouves.map((x) => LIBELLE_BASE[x.f.base]))],
      detail: trouves
        .slice(0, 6)
        .map(
          (x) =>
            `${LIBELLE_BASE[x.f.base]} : ${x.f.nom}${x.f.naissance ? ` (${fr(x.f.naissance)})` : ''} — ${this.decrire(x.f)}`,
        ),
      valeurs: {},
      homonymes: homonymes
        .slice(0, 4)
        .map(
          (f) =>
            `${LIBELLE_BASE[f.base]} : ${f.nom}${f.naissance ? ` (${fr(f.naissance)})` : ''}`,
        ),
    };
  }

  private synthese(lignes: LigneVerifiee[]) {
    const m = new Map<
      string,
      { decision: Decision; groupe: string; personnes: number }
    >();
    for (const l of lignes) {
      const k = `${l.decision}|${l.groupe}`;
      const x = m.get(k) ?? {
        decision: l.decision,
        groupe: l.groupe,
        personnes: 0,
      };
      x.personnes++;
      m.set(k, x);
    }
    const ordre: Decision[] = ['NON', 'A_VERIFIER', 'OUI'];
    return [...m.values()].sort(
      (a, b) =>
        ordre.indexOf(a.decision) - ordre.indexOf(b.decision) ||
        b.personnes - a.personnes,
    );
  }

  /** Résultat : chiffres, colonnes du fichier, et chaque ligne avec sa situation. */
  private async resultat(
    contenu: Buffer,
    masquees: boolean,
    tranches: Tranches = {},
  ) {
    const { feuilles, lignes, comptes, annee, colonnes } = await this.analyser(
      contenu,
      masquees,
    );
    this.appliquer(lignes, tranches);
    return {
      feuilles: feuilles.map((f) => ({
        nom: f.ws.name,
        ligneEntete: f.entete,
        dateDeNaissance: f.colNaissance !== null,
      })),
      bases: (Object.keys(LIBELLE_BASE) as Base[]).map((b) => ({
        nom: LIBELLE_BASE[b],
        fiches: comptes[b] ?? 0,
      })),
      annee,
      ...this.chiffres(lignes),
      colonnes,
      lignes,
    };
  }

  /** Les chiffres et la synthèse, recomptés sur les lignes. */
  private chiffres(lignes: LigneVerifiee[]) {
    const total = (d: Decision) =>
      lignes.filter((l) => l.decision === d).length;
    return {
      personnes: lignes.length,
      non: total('NON'),
      oui: total('OUI'),
      aVerifier: total('A_VERIFIER'),
      plusDe45: lignes.filter((l) => l.decision !== 'NON' && (l.age ?? 0) > 45)
        .length,
      synthese: this.synthese(lignes),
    };
  }

  /** Les réponses « même personne » / « autre personne » données pour les lignes à vérifier. */
  private appliquer(lignes: LigneVerifiee[], tranches: Tranches) {
    for (const l of lignes) {
      const t = tranches[cleLigne(l)];
      if (!l.choix) continue;
      Object.assign(
        l,
        t ? l.choix[t.meme ? 'meme' : 'autre'] : l.choix.initial,
      );
      if (t) l.tranche = t;
      else delete l.tranche;
    }
  }

  /**
   * « À vérifier » tranché (15/12/2026) : c'est la même personne que celle trouvée dans la base
   * (elle prend sa situation), ou non (elle est inconnue du système) ; `meme: null` revient à
   * « à vérifier ». Les bases ne sont pas touchées ; la réponse reste après « Revérifier ».
   */
  async trancher(
    u: UtilisateurConnecte,
    id: number,
    corps: { feuille?: string; ligne?: number; meme?: boolean | null },
  ) {
    await this.meta(id);
    const [{ resultat, tranches }] = await this.db.query<
      {
        resultat: { lignes: LigneVerifiee[] } & Record<string, unknown>;
        tranches: Tranches;
      }[]
    >(`SELECT resultat, tranches FROM verification_fichier WHERE id = $1`, [
      id,
    ]);
    const l = resultat.lignes.find(
      (x) => x.feuille === corps.feuille && x.ligne === Number(corps.ligne),
    );
    if (!l)
      throw new NotFoundException(
        'Cette ligne n’est pas dans la vérification.',
      );
    if (!l.choix)
      throw new BadRequestException(
        l.decision === 'A_VERIFIER'
          ? 'Cette vérification a été faite avant le 15/12/2026 : cliquez d’abord sur « Revérifier avec les bases d’aujourd’hui ».'
          : 'Cette personne n’est pas « à vérifier ».',
      );
    const cle = cleLigne(l);
    if (corps.meme === null || corps.meme === undefined) delete tranches[cle];
    else
      tranches[cle] = {
        meme: !!corps.meme,
        par: u.nom,
        le: new Date().toISOString(),
      };
    this.appliquer(resultat.lignes, tranches);
    const c = this.chiffres(resultat.lignes);
    await this.db.query(
      `UPDATE verification_fichier SET resultat = $2, tranches = $3, personnes = $4, non = $5, oui = $6, "aVerifier" = $7
        WHERE id = $1`,
      [
        id,
        JSON.stringify({ ...resultat, ...c }),
        JSON.stringify(tranches),
        c.personnes,
        c.non,
        c.oui,
        c.aVerifier,
      ],
    );
    return this.lire(id);
  }

  private async tranches(id: number) {
    const [v] = await this.db.query<{ tranches: Tranches | null }[]>(
      `SELECT tranches FROM verification_fichier WHERE id = $1`,
      [id],
    );
    return v?.tranches ?? {};
  }

  /* --------------------- Vérifications gardées (14/12/2026) --------------------- */

  /** Vérifie un fichier et garde le résultat. */
  async verifier(
    u: UtilisateurConnecte,
    nomFichier: string,
    contenu: Buffer,
    masquees: boolean,
  ) {
    const r = await this.resultat(contenu, masquees);
    const [{ id }] = await this.db.query<{ id: number }[]>(
      `INSERT INTO verification_fichier ("nomFichier", masquees, contenu, resultat, personnes, non, oui, "aVerifier", "creeParId", "creePar")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        nomFichier,
        masquees,
        contenu,
        JSON.stringify(r),
        r.personnes,
        r.non,
        r.oui,
        r.aVerifier,
        u.id,
        u.nom,
      ],
    );
    return this.lire(id);
  }

  /** Les vérifications gardées, la plus récente d'abord (sans leur contenu). */
  liste() {
    return this.db.query<unknown[]>(
      `SELECT id, "nomFichier", personnes, non, oui, "aVerifier", "creePar", "creeLe", "verifieLe"
         FROM verification_fichier ORDER BY "verifieLe" DESC`,
    );
  }

  private async meta(id: number) {
    const [v] = await this.db.query<
      {
        id: number;
        nomFichier: string;
        masquees: boolean;
        creeParId: string | null;
      }[]
    >(
      `SELECT id, "nomFichier", masquees, "creeParId" FROM verification_fichier WHERE id = $1`,
      [id],
    );
    if (!v)
      throw new NotFoundException(
        'Cette vérification n’existe plus (elle a été supprimée).',
      );
    return v;
  }

  private async contenu(id: number) {
    const [{ contenu }] = await this.db.query<{ contenu: Buffer }[]>(
      `SELECT contenu FROM verification_fichier WHERE id = $1`,
      [id],
    );
    return contenu;
  }

  /** Une vérification gardée, telle qu'elle a été faite. */
  async lire(id: number) {
    const [v] = await this.db.query<Record<string, unknown>[]>(
      `SELECT id, "nomFichier", "creePar", "creeLe", "verifieLe", resultat
         FROM verification_fichier WHERE id = $1`,
      [id],
    );
    if (!v)
      throw new NotFoundException(
        'Cette vérification n’existe plus (elle a été supprimée).',
      );
    const { resultat, ...meta } = v;
    return { ...(resultat as object), ...meta };
  }

  /** Refait la vérification du même fichier avec les bases d'aujourd'hui. */
  async reverifier(id: number) {
    const v = await this.meta(id);
    const r = await this.resultat(
      await this.contenu(id),
      v.masquees,
      await this.tranches(id),
    );
    await this.db.query(
      `UPDATE verification_fichier SET resultat = $2, personnes = $3, non = $4, oui = $5, "aVerifier" = $6, "verifieLe" = now()
        WHERE id = $1`,
      [id, JSON.stringify(r), r.personnes, r.non, r.oui, r.aVerifier],
    );
    return this.lire(id);
  }

  /** Le fichier gardé, avec la situation de chacun. */
  async excelGarde(id: number) {
    const v = await this.meta(id);
    return {
      nom: v.nomFichier,
      contenu: await this.excel(
        await this.contenu(id),
        v.masquees,
        await this.tranches(id),
      ),
    };
  }

  /** Supprimer : celui qui l'a faite, le DG ou l'administrateur. */
  async supprimer(u: UtilisateurConnecte, id: number) {
    const v = await this.meta(id);
    if (v.creeParId !== u.id && !['DG', 'ADMIN'].includes(u.role))
      throw new ForbiddenException(
        'Seuls celui qui a fait la vérification, le DG ou l’administrateur peuvent la supprimer.',
      );
    await this.db.query(`DELETE FROM verification_fichier WHERE id = $1`, [id]);
    return { supprimee: v.nomFichier };
  }

  /** Le fichier reçu, avec la situation de chaque personne à droite et une feuille « Synthèse ». */
  async excel(contenu: Buffer, masquees: boolean, tranches: Tranches = {}) {
    const { wb, feuilles, lignes, sorties, comptes, annee, colonnes } =
      await this.analyser(contenu, masquees);
    this.appliquer(lignes, tranches);
    const entetes = [...COLONNES, `Âge au 31/12/${annee}`];
    const debut = new Map<ExcelJS.Worksheet, number>();
    for (const f of feuilles) {
      const d = f.ws.columnCount + 1;
      debut.set(f.ws, d);
      entetes.forEach((t, k) => {
        const cel = f.ws.getRow(f.entete).getCell(d + k);
        cel.value = t;
        // (un style À ELLE : ExcelJS partage un même objet entre les cellules d'un fichier lu)
        cel.style = {
          ...cel.style,
          font: { bold: true, color: { argb: 'FFFFFFFF' } },
          fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } },
          alignment: { wrapText: true, vertical: 'middle' },
        };
        f.ws.getColumn(d + k).width = [42, 24, 26, 34, 70, 40, 12][k];
      });
      // Jamais de haut bloqué au défilement (25/11/2026)
      // (une vue normale, sans volets : SANS vue du tout, Excel affiche les lignes aux 2/3
      // de leur hauteur, 15/12/2026)
      f.ws.views = [{ state: 'normal' }];
    }
    for (const { ws, ligne, l } of sorties) {
      const d = debut.get(ws)!;
      const row = ws.getRow(ligne);
      const fond = remplissage(COULEUR[l.decision]);
      [
        l.situation,
        l.recrutable,
        l.surete,
        l.bases.join(', '),
        l.detail.join(' · '),
        l.homonymes.join(' · '),
        l.age,
      ].forEach((v, k) => {
        const cel = row.getCell(d + k);
        cel.value = v === '' ? null : v;
        // Une seule ligne par personne : les rangées gardent la hauteur du fichier reçu ;
        // le texte entier se lit en cliquant sur la cellule (15/12/2026)
        cel.style = { ...cel.style, alignment: { vertical: 'middle' } };
      });
      // Toute la ligne, case par case, chacune avec son propre style (un style partagé
      // colorerait d'autres lignes) ; puis le style de la ligne, pour les cases vides à droite
      for (let c = 1; c < d + 7; c++) {
        const cel = row.getCell(c);
        cel.style = { ...cel.style, fill: fond };
      }
      const rangee = row as unknown as { style: Partial<ExcelJS.Style> };
      rangee.style = { ...rangee.style, fill: fond };
    }
    // Les couleurs automatiques du fichier reçu (doublons en rouge…) sont retirées : le rouge dit
    // maintenant « ne peut pas être recruté »
    for (const f of feuilles)
      (
        f.ws as unknown as { conditionalFormattings?: unknown[] }
      ).conditionalFormattings = [];
    // Une feuille par réponse (15/12/2026) : les éligibles, les non éligibles, les « à vérifier »
    const libre = (nom: string) =>
      wb.getWorksheet(nom) ? `${nom} (vérification)` : nom;
    for (const [nom, d] of [
      ['Éligibles', 'OUI'],
      ['Non éligibles', 'NON'],
      ['À vérifier', 'A_VERIFIER'],
    ] as [string, Decision][]) {
      const choisies = lignes.filter((l) => l.decision === d);
      if (!choisies.length) continue;
      const w = wb.addWorksheet(libre(nom));
      w.views = [{ state: 'normal' }];
      const titres = [
        'Ligne du fichier',
        'Noms et prénoms',
        'Date de naissance',
        `Âge au 31/12/${annee}`,
        'Peut être recruté ?',
        'Situation dans le système',
        'Trouvé dans',
        'Détail',
        ...colonnes,
      ];
      w.columns = titres.map((t, k) => ({
        header: t,
        width: [10, 36, 14, 10, 34, 52, 30, 70][k] ?? 18,
      }));
      w.getRow(1).eachCell((cel) => {
        cel.style = {
          font: { bold: true, color: { argb: 'FFFFFFFF' } },
          fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } },
          alignment: { wrapText: true, vertical: 'middle' },
        };
      });
      for (const l of choisies)
        w.addRow([
          feuilles.length > 1 ? `${l.feuille} · ${l.ligne}` : l.ligne,
          l.nom,
          fr(l.naissance),
          l.age,
          l.recrutable,
          l.situation,
          l.bases.join(', '),
          l.detail.join(' · '),
          ...colonnes.map((c) => l.valeurs[c] ?? ''),
        ]);
      w.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: titres.length },
      };
    }
    const nomSynthese = wb.getWorksheet('Synthèse')
      ? 'Synthèse (vérification)'
      : 'Synthèse';
    const s = wb.addWorksheet(nomSynthese);
    s.columns = [
      { header: 'Peut être recruté ?', width: 20 },
      { header: 'Situation dans le système', width: 62 },
      { header: 'Personnes', width: 12 },
    ];
    s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: VERT },
    };
    const libelle: Record<Decision, string> = {
      NON: 'Non',
      OUI: 'Oui',
      A_VERIFIER: 'À vérifier',
    };
    for (const x of this.synthese(lignes)) {
      const r = s.addRow([libelle[x.decision], x.groupe, x.personnes]);
      for (const k of [1, 2, 3])
        r.getCell(k).fill = remplissage(COULEUR[x.decision]);
    }
    s.addRow([]);
    s.addRow(['Total', '', lignes.length]).font = { bold: true };
    s.addRow([]);
    s.addRow([
      '',
      `Vérifié le ${new Date().toLocaleDateString('fr-FR')} : ${(
        Object.keys(LIBELLE_BASE) as Base[]
      )
        .map((b) => `${LIBELLE_BASE[b]} ${comptes[b] ?? 0}`)
        .join(
          ' · ',
        )}. Règle d’âge : moins de 18 ans refusé, plus de 45 ans en contentieux.`,
    ]);
    // (les couleurs des doublons du fichier reçu : sinon Excel dit le fichier abîmé)
    reparerMiseEnFormeConditionnelle(wb);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
