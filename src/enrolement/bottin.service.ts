import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { lireClasseur } from '../common/excel';
import { estPdf, lireListePriseEnCharge } from '../common/pdf-pris-en-charge';
import { IndexNoms } from '../common/index-noms';
import { MOIS_RE, moisEnClair } from '../common/mois';
import { motsDuNom, ressemblance } from '../common/ressemblance';
import {
  memeDepartementLarge,
  reconnaitreDiplome,
} from '../common/referentiels';
import { ageRevolu, enTexte, lireDate, normaliser } from '../common/texte';
import { JournalService, ParametresService } from '../core/core.service';
import { StockageService } from '../common/stockage';
import {
  AgentRecense,
  Departement,
  ImportBottin,
  LigneBottin,
  RegleDiplome,
  Volontaire,
} from '../entities';
import { etape, parcoursDe } from '../recensement/recensement.service';
import { VolontairesService } from './volontaires.service';

/**
 * Bottin de la solde : la liste des agents payés chaque mois (nom, matricule, département, indice,
 * brut, banque). Le DG l'a demandé le 23/10/2026 : la bourse d'un volontaire ne s'arrête pas au texte
 * de la Fonction Publique mais à son premier salaire, que l'on voit dans le bottin. Le pointage, fait
 * jusqu'ici à la main, compare les volontaires en poste au bottin et propose leur sortie du registre.
 */

/** Volet du pointage (DG, 03/12/2026) : les volontaires et les communautaires ont chacun le leur. */
export type Population = 'VOLONTAIRE' | 'COMMUNAUTAIRE';
export const volet = (p: unknown): Population =>
  p === 'COMMUNAUTAIRE' ? 'COMMUNAUTAIRE' : 'VOLONTAIRE';
const autreVolet = (p: Population): Population =>
  p === 'VOLONTAIRE' ? 'COMMUNAUTAIRE' : 'VOLONTAIRE';

/** Colonnes reconnues (titres sans accents ni espaces). */
const COLONNES = {
  nom: [
    'NOMSETPRENOMS',
    'NOMETPRENOMS',
    'NOMSPRENOMS',
    'NOMPRENOMS',
    'NOMS',
    'NOM',
  ],
  prenom: ['PRENOMS', 'PRENOM'],
  matricule: [
    'MATRICULESOLDE',
    'MATRICULE',
    'MLE',
    'NUMEROMATRICULE',
    'NMATRICULE',
  ],
  naissance: ['DATEDENAISSANCE', 'DATENAISSANCE', 'NELE', 'NEELE'],
  departement: ['DEPARTEMENT', 'DEPT', 'LOCALITE'],
  grade: ['GRADE', 'EMPLOI'],
  indice: ['INDICESOLDE', 'INDICE'],
  brut: [
    'SALAIREBRUT',
    'BRUT',
    'MONTANTBRUT',
    'TOTALBRUT',
    'NETAPAYER',
    'NET',
    'MONTANT',
  ],
  banque: [
    'BANQUE',
    'DOMICILIATION',
    'ETABLISSEMENTBANCAIRE',
    'MDR',
    'MODEDEREGLEMENT',
  ],
};

function colonne(entetes: string[], noms: string[]) {
  for (const n of noms) {
    const e = entetes.find((x) => x.replace(/_\d+$/, '') === n);
    if (e) return e;
  }
  return null;
}
const entier = (v: unknown) => {
  // Espaces des milliers (y compris l'espace fine insécable) et points retirés
  const t = enTexte(v)
    .split('')
    .filter((c) => !/[\s.]/.test(c) && c.charCodeAt(0) !== 0x202f)
    .join('')
    .replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export interface PointageBottin {
  volontaire: {
    id: string;
    nomComplet: string;
    dateNaissance: string | null;
    departement: string | null;
    etablissement: string | null;
    categorie: string | null;
    vague: string | null;
    population: string;
  };
  ligne: {
    id: number;
    mois: string;
    matricule: string | null;
    nomComplet: string;
    dateNaissance: string | null;
    departement: string | null;
    grade: string | null;
    indice: number | null;
    brut: number | null;
  };
  /** PROBABLE (même nom et date compatible) ou POSSIBLE (à regarder de près). */
  certitude: 'PROBABLE' | 'POSSIBLE';
  memeDepartement: boolean;
  memeNaissance: boolean;
  /** Autres lignes du bottin qui ressemblent aussi à ce volontaire (homonymes). */
  autres: number;
  /**
   * Statut proposé dans la base du personnel au premier salaire (réglages d'Administration ›
   * Paramètres) : contractuel au-delà de l'âge limite de sa catégorie, sinon fonctionnaire.
   */
  proposition: PropositionStatut;
}

/** Ligne du bottin lue pour le pointage (avec sa date d'import, pour les écarts déjà décidés). */
type LigneLue = PointageBottin['ligne'] & { creeLe: string };

export interface PropositionStatut {
  statut: 'FONCTIONNAIRE' | 'CONTRACTUEL';
  categorie: string | null;
  age: number | null;
  /** Date où l'âge est compté : intégration de la fiche, sinon le mois du premier salaire. */
  dateAge: string;
  ageLimite: number;
  explication: string;
}

/**
 * L'état d'une opération tel qu'un compte le voit : le contrôle voit l'état de revue ; le compte
 * qui pointe voit seulement « faite », « en cours » (ancienne demande) ou « annulée ».
 */
export function etatVu(etat: string, controle: boolean) {
  if (controle) return etat;
  return ['APPLIQUEE', 'VALIDEE'].includes(etat)
    ? 'FAITE'
    : etat === 'A_CONTROLER'
      ? 'EN_COURS'
      : 'ANNULEE';
}

@Injectable()
export class BottinService {
  constructor(
    @InjectRepository(LigneBottin)
    private readonly lignes: Repository<LigneBottin>,
    @InjectRepository(Volontaire)
    private readonly volontaires: Repository<Volontaire>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    @InjectRepository(AgentRecense)
    private readonly agents: Repository<AgentRecense>,
    @InjectRepository(RegleDiplome)
    private readonly regles: Repository<RegleDiplome>,
    @InjectRepository(ImportBottin)
    private readonly imports: Repository<ImportBottin>,
    private readonly registre: VolontairesService,
    private readonly journal: JournalService,
    private readonly params: ParametresService,
    private readonly stockage: StockageService,
  ) {}

  /**
   * Fonctionnaire ou contractuel au premier salaire (règle du DG, réglée dans les Paramètres) :
   * l'âge à l'entrée comparé à l'âge limite de la catégorie (catégorie I : sa propre limite).
   * La catégorie vient de la fiche, sinon du diplôme, sinon de l'indice du bottin.
   */
  private proposer(
    v: Pick<Volontaire, 'dateNaissance' | 'diplome'>,
    ligne: {
      mois: string;
      dateNaissance: string | null;
      indice: number | null;
    },
    fiche: { donnees: Record<string, unknown> } | undefined,
    regles: RegleDiplome[],
  ): PropositionStatut {
    const d = fiche?.donnees ?? {};
    const parDiplome = reconnaitreDiplome(d.DIPLOME_PRO ?? v.diplome, regles);
    const parIndice = ligne.indice
      ? [
          ...new Set(
            regles
              .filter((r) => r.indice === ligne.indice && r.categorie)
              .map((r) => r.categorie!),
          ),
        ]
      : [];
    const categorie =
      enTexte(d.CATEGORIE).trim().toUpperCase() ||
      regles.find((r) => r.code === parDiplome)?.categorie ||
      (parIndice.length === 1 ? parIndice[0] : null);
    const dateAge = lireDate(d.DATE_RECRUTEMENT) ?? `${ligne.mois}-01`;
    const naissance = v.dateNaissance ?? ligne.dateNaissance;
    const age = naissance ? ageRevolu(naissance, dateAge) : null;
    const catI = categorie === 'I';
    const ageLimite = catI
      ? Number(this.params.get('CONTRACTUEL_AGE_LIMITE_CAT_I')) || 35
      : Number(this.params.get('CONTRACTUEL_AGE_LIMITE')) || 30;
    const statut =
      age !== null && age > ageLimite ? 'CONTRACTUEL' : 'FONCTIONNAIRE';
    const quand = dateAge.split('-').reverse().join('/');
    return {
      statut,
      categorie,
      age,
      dateAge,
      ageLimite,
      explication:
        age === null
          ? 'Date de naissance inconnue : fonctionnaire par défaut, à vérifier.'
          : `${age} ans au ${quand} ; ${statut === 'CONTRACTUEL' ? 'au-delà de' : 'pas au-delà de'} ${ageLimite} ans (${catI ? 'catégorie I' : categorie ? `catégorie ${categorie}` : 'catégorie inconnue : règle des catégories II et III'}).`,
    };
  }

  /** Mois déjà importés dans ce volet (et bottins communs d'avant les volets), avec leur nombre de lignes. */
  async mois(population: Population = 'VOLONTAIRE') {
    // Sorties du pointage d'avant le 03/12/2026 (sans opération) : comptées dans leur bottin
    const anciennes = new Map(
      (
        await this.lignes.query<{ mois: string; n: number }[]>(
          `SELECT to_char(v."dateSortie", 'YYYY-MM') AS mois, count(*)::int AS n
             FROM volontaire v
             JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                            ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
            WHERE v.population = $1 AND v.statut = 'SORTI' AND v."motifSortie" = 'RECRUTE_FP'
              AND m.details->>'observation' LIKE 'Premier salaire au bottin%'
              AND NOT EXISTS (SELECT 1 FROM demande_bottin d WHERE d."volontaireId" = v.id AND d.type = 'SORTIE')
            GROUP BY 1`,
          [population],
        )
      ).map((x) => [x.mois, x.n]),
    );
    const mois = await this.lignes.query<
      {
        mois: string;
        n: number;
        sources: string[];
        le: string;
        par: string | null;
        enAttente: number;
        validees: number;
        refusees: number;
      }[]
    >(
      `SELECT l.mois, count(DISTINCT l.id)::int AS n, array_agg(DISTINCT split_part(l.source, ' · ', 1)) AS sources,
              max(l."creeLe") AS le, max(l."importePar") AS par,
              count(DISTINCT d.id) FILTER (WHERE d.etat IN ('A_CONTROLER', 'APPLIQUEE'))::int AS "enAttente",
              count(DISTINCT d.id) FILTER (WHERE d.etat IN ('APPLIQUEE', 'VALIDEE'))::int AS "validees",
              count(DISTINCT d.id) FILTER (WHERE d.etat IN ('REJETEE', 'ANNULEE'))::int AS "refusees"
         FROM ligne_bottin l
         LEFT JOIN demande_bottin d ON d."ligneId" = l.id AND d.type = 'SORTIE' AND d.population = $1
        WHERE l.population IS NULL OR l.population = $1
        GROUP BY l.mois ORDER BY l.mois DESC`,
      [population],
    );
    return mois.map((m) => ({
      ...m,
      validees: m.validees + (anciennes.get(m.mois) ?? 0),
    }));
  }

  /**
   * Import d'un bottin (Excel) pour un mois. Plusieurs fichiers peuvent compléter le même mois
   * (un par département) : une personne déjà importée ce mois (même matricule, ou même nom et
   * même date de naissance) est remplacée, pas doublée.
   */
  async importer(
    u: UtilisateurConnecte,
    contenu: Buffer,
    nomFichier: string,
    o: { mois: string; essai: boolean; population?: Population },
  ) {
    // Chaque volet importe son propre bottin (DG, 03/12/2026) : un import ne touche jamais l'autre liste
    const population = volet(o.population);
    if (!MOIS_RE.test(o.mois ?? ''))
      throw new BadRequestException('Choisissez le mois payé par ce bottin.');
    // PDF de la Solde « Liste des agents pris en charge » (premiers salaires), lu tel quel
    const pdf = estPdf(contenu) ? await lireListePriseEnCharge(contenu) : null;
    if (pdf && !pdf.lignes.length)
      throw new BadRequestException(
        'Ce PDF ne ressemble pas à la « Liste des agents pris en charge » de la Solde : aucune ligne avec un matricule sous les titres NOM, PRENOM, MATRI., DATE NAIS.',
      );
    const feuilles = pdf
      ? []
      : await lireClasseur(contenu, [COLONNES.nom.join('|')]);
    if (!pdf && !feuilles.length)
      throw new BadRequestException(
        'Aucune feuille avec une colonne « Nom » ou « Noms et prénoms ». Un PDF n’est lu que s’il s’agit de la « Liste des agents pris en charge » de la Solde ; un autre PDF se convertit d’abord en Excel.',
      );
    const lues: LigneBottin[] = [];
    const ignorees: string[] = [];
    const colonnesVues = new Set<string>();
    if (pdf) {
      for (const k of [
        'nom',
        'matricule',
        'naissance',
        'grade',
        'indice',
        'brut',
      ])
        colonnesVues.add(k);
      for (const l of pdf.lignes) {
        const nom = `${l.nom} ${l.prenom}`.replace(/\s+/g, ' ').trim();
        lues.push(
          this.lignes.create({
            mois: o.mois,
            matricule: normaliser(l.matricule),
            nomComplet: nom,
            nomNormalise: normaliser(nom),
            dateNaissance: l.dateNaissance,
            departement: l.service?.slice(0, 200) ?? null,
            grade: l.grade?.slice(0, 120) ?? null,
            indice: l.indice,
            brut: l.net,
            banque: l.mdr ? `MDR ${l.mdr}`.slice(0, 120) : null,
            source:
              `${nomFichier} · page ${l.page}${l.referenceTexte ? ` · texte ${l.referenceTexte}` : ''}`.slice(
                0,
                250,
              ),
            importePar: u.nom,
            population,
          }),
        );
      }
    }
    for (const f of feuilles) {
      const col = Object.fromEntries(
        Object.entries(COLONNES).map(([k, noms]) => [
          k,
          colonne(f.entetes, noms),
        ]),
      ) as Record<keyof typeof COLONNES, string | null>;
      if (col.prenom === col.nom) col.prenom = null;
      for (const [k, v] of Object.entries(col)) if (v) colonnesVues.add(k);
      for (const l of f.lignes) {
        const nom = [l[col.nom!], col.prenom ? l[col.prenom] : null]
          .map((x) => enTexte(x).trim())
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ');
        if (!nom || nom.length < 4 || /^(TOTAL|SOUS[- ]?TOTAL)/i.test(nom)) {
          if (nom)
            ignorees.push(
              `${f.nom}, ligne ${l._ligne} : « ${nom.slice(0, 40)} »`,
            );
          continue;
        }
        const mat = col.matricule
          ? enTexte(l[col.matricule]).replace(/\s/g, '')
          : '';
        lues.push(
          this.lignes.create({
            mois: o.mois,
            matricule: mat ? normaliser(mat) : null,
            nomComplet: nom,
            nomNormalise: normaliser(nom),
            dateNaissance: col.naissance ? lireDate(l[col.naissance]) : null,
            departement: col.departement
              ? enTexte(l[col.departement]).trim() || null
              : null,
            grade: col.grade
              ? enTexte(l[col.grade]).trim().slice(0, 120) || null
              : null,
            indice: col.indice ? entier(l[col.indice]) : null,
            brut: col.brut ? entier(l[col.brut]) : null,
            banque: col.banque
              ? enTexte(l[col.banque]).trim().slice(0, 120) || null
              : null,
            source: `${nomFichier} · ${f.nom} · ligne ${l._ligne}`,
            importePar: u.nom,
            population,
          }),
        );
      }
    }
    if (!lues.length)
      throw new BadRequestException('Aucune personne lue dans ce fichier.');
    const cle = (x: {
      matricule: string | null;
      nomNormalise: string;
      dateNaissance: string | null;
    }) => x.matricule ?? `${x.nomNormalise}|${x.dateNaissance ?? ''}`;
    const uniques = new Map<string, LigneBottin>();
    for (const x of lues) uniques.set(cle(x), x);
    const existantes = await this.lignes.query<
      {
        id: number;
        matricule: string | null;
        nomNormalise: string;
        dateNaissance: string | null;
        commune: boolean;
      }[]
    >(
      `SELECT id, matricule, "nomNormalise", to_char("dateNaissance", 'YYYY-MM-DD') AS "dateNaissance",
              population IS NULL AS commune
         FROM ligne_bottin WHERE mois = $1 AND (population IS NULL OR population = $2)`,
      [o.mois, population],
    );
    const remplacees = existantes.filter((x) => uniques.has(cle(x)));
    const rapport = {
      essai: o.essai,
      mois: o.mois,
      // PDF de la Solde : sa date d'édition, pour vérifier le mois choisi
      editeLe: pdf?.editeLe ?? null,
      lues: lues.length,
      enDoubleDansLeFichier: lues.length - uniques.size,
      nouvelles: uniques.size - remplacees.length,
      remplacees: remplacees.length,
      dejaCeMois: existantes.length,
      colonnes: [...colonnesVues],
      sansMatricule: [...uniques.values()].filter((x) => !x.matricule).length,
      ignorees: ignorees.slice(0, 10),
      /** Personnes de ce volet encore payées par la bourse retrouvées dans ce fichier. */
      retrouves: await this.apercuParPopulation(
        [...uniques.values()],
        population,
      ),
    };
    if (
      !rapport.colonnes.includes('matricule') &&
      !rapport.colonnes.includes('naissance')
    )
      throw new BadRequestException(
        'Ni matricule ni date de naissance dans ce fichier : impossible de distinguer les homonymes. Vérifiez les titres des colonnes.',
      );
    if (o.essai) return rapport;
    await this.lignes.manager.transaction(async (m) => {
      // Une ligne d'un bottin commun (d'avant les volets) n'est retirée que de ce volet : l'autre la garde
      const propres = remplacees.filter((x) => !x.commune).map((x) => x.id);
      const communes = remplacees.filter((x) => x.commune).map((x) => x.id);
      if (propres.length) await m.delete(LigneBottin, propres);
      if (communes.length)
        await m.update(
          LigneBottin,
          { id: In(communes) },
          { population: autreVolet(population) },
        );
      const t = [...uniques.values()];
      for (let i = 0; i < t.length; i += 1000)
        await m.save(t.slice(i, i + 1000));
    });
    // Le fichier lui-même est gardé, pour revenir le voir (historique des bottins, 03/12/2026)
    const fichier = await this.stockage
      .enregistrer(
        'justificatifs',
        {
          originalname: nomFichier,
          buffer: contenu,
          mimetype: pdf
            ? 'application/pdf'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        } as Express.Multer.File,
        { tableur: !pdf },
      )
      .catch(() => null);
    await this.imports.save(
      this.imports.create({
        mois: o.mois,
        population,
        nomFichier: nomFichier.slice(0, 250),
        fichier,
        lignes: uniques.size,
        nouvelles: rapport.nouvelles,
        remplacees: rapport.remplacees,
        importePar: u.nom,
      }),
    );
    await this.journal.log(u, 'BOTTIN_IMPORT', 'ligne_bottin', o.mois, {
      population,
      fichier: nomFichier,
      lignes: uniques.size,
      remplacees: remplacees.length,
    });
    return rapport;
  }

  async supprimerMois(
    u: UtilisateurConnecte,
    mois: string,
    population: Population = 'VOLONTAIRE',
  ) {
    if (!MOIS_RE.test(mois)) throw new BadRequestException('Mois invalide.');
    const r = await this.lignes.delete({ mois, population });
    // Bottin commun (d'avant les volets) : il ne reste que dans l'autre volet
    const c = await this.lignes.update(
      { mois, population: IsNull() },
      { population: autreVolet(population) },
    );
    const n = (r.affected ?? 0) + (c.affected ?? 0);
    await this.journal.log(u, 'BOTTIN_SUPPRESSION', 'ligne_bottin', mois, {
      population,
      lignes: n,
    });
    return { supprimees: n };
  }

  /**
   * Un bottin importé revu plus tard (03/12/2026) : les fichiers déposés pour ce mois, chaque
   * personne lue, et la suite donnée (sortie demandée, validée ou refusée, ou écartée).
   */
  async detailMois(mois: string, population: Population, controle = true) {
    if (!MOIS_RE.test(mois)) throw new BadRequestException('Mois invalide.');
    const fichiers = await this.imports.find({
      where: { mois, population },
      order: { importeLe: 'DESC' },
    });
    const lignes = await this.lignes.query<
      {
        id: number;
        nomComplet: string;
        matricule: string | null;
        dateNaissance: string | null;
        departement: string | null;
        grade: string | null;
        source: string | null;
        demande: number | null;
        etat: string | null;
        personne: string | null;
        statut: string | null;
        controlePar: string | null;
        note: string | null;
      }[]
    >(
      `SELECT l.id, l."nomComplet", l.matricule, to_char(l."dateNaissance", 'YYYY-MM-DD') AS "dateNaissance",
              l.departement, l.grade, split_part(l.source, ' · ', 1) AS source,
              d.id AS demande, d.etat, d."nomComplet" AS personne, d.statut, d."controlePar", d.note
         FROM ligne_bottin l
         LEFT JOIN LATERAL (SELECT * FROM demande_bottin d WHERE d."ligneId" = l.id AND d.population = $2
                             ORDER BY d."faiteLe" DESC LIMIT 1) d ON true
        WHERE l.mois = $1 AND (l.population IS NULL OR l.population = $2)
        ORDER BY (d.id IS NULL), l."nomComplet"`,
      [mois, population],
    );
    // Un mois sans bottin importé dans ce volet (adresse tapée à la main) : pas de bottin vide
    if (!fichiers.length && !lignes.length)
      throw new NotFoundException(
        `Aucun bottin de ${moisEnClair(mois)} n’a été importé ici.`,
      );
    // Sorties faites avant les opérations (pointage d'avant le 03/12/2026) : aucune opération ne
    // les relie à la ligne. On les retrouve par l'observation « Premier salaire au bottin de … »,
    // puis le matricule, sinon le nom exact — sinon l'onglet « Sortis » restait à 0 (04/12/2026).
    const anciennes = await this.lignes.query<
      {
        id: string;
        nomComplet: string;
        nomNormalise: string;
        obs: string | null;
        statut: string | null;
      }[]
    >(
      `SELECT v.id, v."nomComplet", v."nomNormalise", m.details->>'observation' AS obs,
              (SELECT a.statut FROM agent_recense a WHERE a."volontaireId" = v.id ORDER BY a.id LIMIT 1) AS statut
         FROM volontaire v
         JOIN LATERAL (SELECT * FROM mouvement_volontaire m WHERE m."volontaireId" = v.id AND m.type = 'SORTIE'
                        ORDER BY m."creeLe" DESC, m.id DESC LIMIT 1) m ON true
        WHERE v.population = $1 AND v.statut = 'SORTI' AND v."motifSortie" = 'RECRUTE_FP'
          AND m.details->>'observation' LIKE $2
          AND NOT EXISTS (SELECT 1 FROM demande_bottin d WHERE d."volontaireId" = v.id AND d.type = 'SORTIE')`,
      [population, `Premier salaire au bottin de ${moisEnClair(mois)}%`],
    );
    if (anciennes.length) {
      const prises = new Set<string>();
      const relier = (
        l: (typeof lignes)[number],
        v: (typeof anciennes)[number],
      ) => {
        prises.add(v.id);
        l.etat = 'VALIDEE';
        l.personne = v.nomComplet;
        l.statut = v.statut === 'CONTRACTUEL' ? 'CONTRACTUEL' : 'FONCTIONNAIRE';
      };
      const libres = lignes.filter((l) => !l.demande);
      for (const l of libres)
        if (l.matricule) {
          const v = anciennes.find(
            (x) =>
              !prises.has(x.id) &&
              (x.obs ?? '').includes(`(matricule ${l.matricule})`),
          );
          if (v) relier(l, v);
        }
      for (const l of libres)
        if (!l.etat) {
          const n = normaliser(l.nomComplet);
          const v = anciennes.find(
            (x) => !prises.has(x.id) && x.nomNormalise === n,
          );
          if (v) relier(l, v);
        }
    }
    return {
      mois,
      fichiers: fichiers.map((f) => ({
        id: f.id,
        nomFichier: f.nomFichier,
        garde: !!f.fichier,
        lignes: f.lignes,
        nouvelles: f.nouvelles,
        remplacees: f.remplacees,
        importePar: f.importePar,
        importeLe: f.importeLe,
      })),
      lignes: lignes.map((l) =>
        controle || !l.etat
          ? l
          : {
              ...l,
              etat: etatVu(l.etat, false),
              controlePar: null,
              note: null,
            },
      ),
    };
  }

  /** Le fichier d'origine d'un import (nom dans le stockage et nom affiché). */
  async fichierImport(id: number, population: Population) {
    const f = await this.imports.findOne({ where: { id, population } });
    if (!f?.fichier)
      throw new BadRequestException(
        'Ce fichier n’a pas été gardé (import fait avant le 03/12/2026).',
      );
    return f;
  }

  /**
   * Pointage : chaque volontaire en poste comparé au bottin (tous les mois importés). Pour chacun
   * retrouvé, le premier mois où il apparaît : c'est son premier salaire, la bourse s'arrête là.
   */
  async pointage(population: Population = 'VOLONTAIRE'): Promise<{
    resultats: PointageBottin[];
    enPoste: number;
    /** Encore payés par la bourse, dans ce volet. */
    enPosteParPopulation: Record<string, number>;
    lignes: number;
    /** Sorties déjà demandées, en attente du contrôle (plus proposées ici). */
    sortiesEnAttente: number;
  }> {
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    const enAttente = new Set(
      (
        await this.lignes.query<{ volontaireId: string }[]>(
          `SELECT "volontaireId" FROM demande_bottin
            WHERE type IN ('SORTIE', 'RETRAIT') AND etat = 'A_CONTROLER' AND "volontaireId" IS NOT NULL`,
        )
      ).map((d) => d.volontaireId),
    );
    const vols = (
      await this.volontaires.find({ where: { statut: 'EN_POSTE', population } })
    ).filter((v) => !enAttente.has(v.id));
    const lignes = await this.lignes.query<LigneLue[]>(
      `SELECT DISTINCT ON (coalesce(matricule, "nomNormalise" || coalesce("dateNaissance"::text, '')))
              id, mois, matricule, "nomComplet", to_char("dateNaissance", 'YYYY-MM-DD') AS "dateNaissance",
              departement, grade, indice, brut, "creeLe"
         FROM ligne_bottin WHERE population IS NULL OR population = $1
        ORDER BY coalesce(matricule, "nomNormalise" || coalesce("dateNaissance"::text, '')), mois`,
      [population],
    );
    const regles = await this.regles.find();
    const fiches = new Map(
      (
        await this.agents.find({
          where: { volontaireId: In(vols.map((v) => v.id)) },
          select: { id: true, volontaireId: true, donnees: true },
        })
      ).map((a) => [a.volontaireId, a]),
    );
    const resultats: PointageBottin[] = this.rapprocher(vols, lignes, deps).map(
      ({ v, l, dep, ...r }) => {
        const ligne: PointageBottin['ligne'] = { ...l };
        delete (ligne as Partial<LigneLue>).creeLe;
        return {
          volontaire: {
            id: v.id,
            nomComplet: v.nomComplet,
            dateNaissance: v.dateNaissance,
            departement: dep,
            etablissement: v.etablissement,
            categorie: v.categorie,
            vague: v.vague,
            population: v.population,
          },
          ligne,
          ...r,
          proposition: this.proposer(v, l, fiches.get(v.id), regles),
        };
      },
    );
    resultats.sort(
      (a, b) =>
        a.certitude.localeCompare(b.certitude) * -1 ||
        a.ligne.mois.localeCompare(b.ligne.mois) ||
        a.volontaire.nomComplet.localeCompare(b.volontaire.nomComplet),
    );
    // Encore payés par la bourse : y compris ceux dont la sortie attend le contrôle
    const sortiesEnAttente = (
      await this.volontaires.find({
        where: { id: In([...enAttente]), population, statut: 'EN_POSTE' },
        select: { id: true },
      })
    ).length;
    return {
      resultats,
      enPoste: vols.length + sortiesEnAttente,
      enPosteParPopulation: { [population]: vols.length + sortiesEnAttente },
      lignes: lignes.length,
      sortiesEnAttente,
    };
  }

  /**
   * Chaque personne encore payée par la bourse (volontaire ou communautaire) cherchée dans les
   * lignes du bottin : la ligne retenue (même département d'abord, puis le plus ancien mois).
   */
  private rapprocher(
    vols: Volontaire[],
    lignes: LigneLue[],
    deps: Map<number, string>,
  ) {
    const index = new IndexNoms<LigneLue>();
    for (const l of lignes) index.ajouter(l.nomComplet, l.dateNaissance, l);
    const res: {
      v: Volontaire;
      l: LigneLue;
      dep: string | null;
      certitude: 'PROBABLE' | 'POSSIBLE';
      memeDepartement: boolean;
      memeNaissance: boolean;
      autres: number;
    }[] = [];
    for (const v of vols) {
      const dep = v.departementId ? (deps.get(v.departementId) ?? null) : null;
      const verif = v.verifications?.BOTTIN;
      const candidats = index
        .probables(v.nomComplet, v.dateNaissance)
        // Une ligne déjà écartée (« pas la même personne ») ne revient qu'avec un nouveau bottin
        .filter((l) => !verif || new Date(l.creeLe) > new Date(verif.le));
      if (!candidats.length) continue;
      // La Solde garde les anciens découpages (« Kouilou » pour Pointe-Noire, « BZ/VILLE »)
      const memeDep = (l: LigneLue) =>
        !!dep &&
        !!l.departement &&
        (normaliser(l.departement).includes(normaliser(dep)) ||
          memeDepartementLarge(l.departement, dep));
      // Le nom exact et la même date passent avant un nom seulement proche
      const nomV = motsDuNom(v.nomComplet).slice().sort().join(' ');
      const memeNom = (l: LigneLue) =>
        motsDuNom(l.nomComplet).slice().sort().join(' ') === nomV;
      const memeDate = (l: LigneLue) =>
        !!v.dateNaissance && v.dateNaissance === l.dateNaissance;
      candidats.sort(
        (a, b) =>
          Number(memeNom(b)) - Number(memeNom(a)) ||
          Number(memeDate(b)) - Number(memeDate(a)) ||
          Number(memeDep(b)) - Number(memeDep(a)) ||
          a.mois.localeCompare(b.mois),
      );
      const l = candidats[0];
      const memeNaissance =
        !!v.dateNaissance && v.dateNaissance === l.dateNaissance;
      res.push({
        v,
        l,
        dep,
        certitude:
          ressemblance(
            motsDuNom(v.nomComplet),
            v.dateNaissance,
            motsDuNom(l.nomComplet),
            l.dateNaissance,
          ) === 'PROBABLE' &&
          (memeNaissance || memeDep(l))
            ? 'PROBABLE'
            : 'POSSIBLE',
        memeDepartement: memeDep(l),
        memeNaissance,
        autres: candidats.length - 1,
      });
    }
    return res;
  }

  /**
   * Avant d'enregistrer un fichier : combien de volontaires et de communautaires encore payés par la
   * bourse il contient (la Solde mélange les deux listes).
   */
  private async apercuParPopulation(
    lues: LigneBottin[],
    population: Population,
  ) {
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    const vols = await this.volontaires.find({
      where: { statut: 'EN_POSTE', population },
    });
    const lignes: LigneLue[] = lues.map((x, i) => ({
      id: -(i + 1),
      mois: x.mois,
      matricule: x.matricule,
      nomComplet: x.nomComplet,
      dateNaissance: x.dateNaissance,
      departement: x.departement,
      grade: x.grade,
      indice: x.indice,
      brut: x.brut,
      creeLe: new Date().toISOString(),
    }));
    const t: Record<string, { probables: number; aRegarder: number }> = {
      [population]: { probables: 0, aRegarder: 0 },
    };
    for (const r of this.rapprocher(vols, lignes, deps)) {
      const p = (t[r.v.population] ??= { probables: 0, aRegarder: 0 });
      if (r.certitude === 'PROBABLE') p.probables++;
      else p.aRegarder++;
    }
    return t;
  }

  /**
   * Sortie du registre des volontaires pointés : motif « Recruté à la Fonction Publique », à la
   * date de leur premier salaire. Leur fiche du personnel reçoit le matricule et passe fonctionnaire.
   * Appelée seulement à la validation d'une demande par un compte du contrôle (03/12/2026).
   */
  async appliquerSorties(
    u: UtilisateurConnecte,
    choix: { volontaireId: string; ligneId: number; statut?: string }[],
  ) {
    if (!Array.isArray(choix) || !choix.length)
      throw new BadRequestException(
        'Cochez les personnes retrouvées dans le bottin.',
      );
    const res = {
      sortis: 0,
      parPopulation: {} as Record<string, number>,
      erreurs: [] as string[],
      /** Volontaires bien sortis, et la raison de chaque échec. */
      faits: [] as string[],
      erreursPar: {} as Record<string, string>,
    };
    const populations = new Map(
      (
        await this.volontaires.find({
          where: { id: In(choix.map((c) => c.volontaireId)) },
          select: { id: true, population: true },
        })
      ).map((v) => [v.id, v.population]),
    );
    const sansFiche: (Parameters<BottinService['statutAuPremierSalaire']>[0] & {
      matricule: string | null;
    })[] = [];
    for (const c of choix.slice(0, 500)) {
      const l = await this.lignes.findOne({ where: { id: Number(c.ligneId) } });
      if (!l) {
        const m = `Ligne du bottin ${c.ligneId} introuvable (bottin retiré ?)`;
        res.erreurs.push(m);
        res.erreursPar[c.volontaireId] = m;
        continue;
      }
      try {
        // Base du personnel mise à jour une seule fois, après la série (13 s par personne sinon)
        await this.registre.sortir(
          u,
          c.volontaireId,
          {
            motif: 'RECRUTE_FP',
            date: `${l.mois}-01`,
            observation: `Premier salaire au bottin de ${moisEnClair(l.mois)}${l.matricule ? ` (matricule ${l.matricule})` : ''}`,
          },
          false,
        );
        if (l.matricule)
          await this.lignes.query(
            `UPDATE agent_recense
                SET donnees = jsonb_set(donnees, '{MATRICULE_SOLDE}', to_jsonb($2::text)), matricule = $2
              WHERE "volontaireId" = $1 AND coalesce(donnees->>'MATRICULE_SOLDE', '') = ''
                AND NOT EXISTS (SELECT 1 FROM agent_recense x WHERE x.matricule = $2)`,
            [c.volontaireId, l.matricule],
          );
        const statut: {
          volontaireId: string;
          statut: PropositionStatut['statut'];
          date: string;
          texte: string;
          matricule: string | null;
        } = {
          volontaireId: c.volontaireId,
          statut: (c.statut === 'CONTRACTUEL'
            ? 'CONTRACTUEL'
            : 'FONCTIONNAIRE') satisfies PropositionStatut['statut'],
          date: `${l.mois}-01`,
          texte: `Premier salaire au bottin de ${moisEnClair(l.mois)}`,
          matricule: l.matricule,
        };
        if (!(await this.statutAuPremierSalaire(statut)))
          sansFiche.push(statut);
        res.sortis++;
        res.faits.push(c.volontaireId);
        const p = populations.get(c.volontaireId) ?? 'VOLONTAIRE';
        res.parPopulation[p] = (res.parPopulation[p] ?? 0) + 1;
      } catch (e) {
        res.erreurs.push(`${(e as Error).message}`);
        res.erreursPar[c.volontaireId] = (e as Error).message;
      }
    }
    if (res.sortis) {
      await this.registre.lierApresSerie();
      // Inscription encore sans fiche du personnel : la liaison vient de la créer
      for (const s of sansFiche) {
        if (s.matricule)
          await this.lignes.query(
            `UPDATE agent_recense
                SET donnees = jsonb_set(donnees, '{MATRICULE_SOLDE}', to_jsonb($2::text)), matricule = $2
              WHERE "volontaireId" = $1 AND coalesce(donnees->>'MATRICULE_SOLDE', '') = ''
                AND NOT EXISTS (SELECT 1 FROM agent_recense x WHERE x.matricule = $2)`,
            [s.volontaireId, s.matricule],
          );
        await this.statutAuPremierSalaire(s);
      }
    }
    await this.journal.log(u, 'BOTTIN_POINTAGE', 'volontaire', null, {
      sortis: res.sortis,
      parPopulation: res.parPopulation,
      erreurs: res.erreurs.length,
    });
    return res;
  }

  /**
   * La fiche du personnel du volontaire sorti prend le statut choisi (fonctionnaire ou contractuel).
   * La liaison avec le registre la passe déjà « fonctionnaire » ; un contractuel est corrigé ici,
   * et l'étape de son parcours aussi.
   */
  private async statutAuPremierSalaire(s: {
    volontaireId: string;
    statut: 'FONCTIONNAIRE' | 'CONTRACTUEL';
    date: string;
    texte: string;
  }): Promise<boolean> {
    const { statut, date, texte } = s;
    const a = await this.agents.findOne({
      where: { volontaireId: s.volontaireId },
    });
    if (!a) return false;
    const parcours = parcoursDe(a);
    if (['VOLONTAIRE', 'COMMUNAUTAIRE'].includes(a.statut))
      parcours.push(etape(statut, 'Bottin de la solde', date, texte));
    else if (a.statut === 'FONCTIONNAIRE' && statut === 'CONTRACTUEL') {
      const der = parcours[parcours.length - 1];
      if (der?.statut === 'FONCTIONNAIRE') der.statut = 'CONTRACTUEL';
      else parcours.push(etape(statut, 'Bottin de la solde', date, texte));
    } else return true;
    await this.agents.update(a.id, { statut, parcours });
    return true;
  }

  /** « Pas la même personne » : le volontaire n'est plus proposé tant qu'un nouveau bottin ne le retrouve pas. */
  async ecarter(u: UtilisateurConnecte, volontaireId: string, note: string) {
    await this.registre.verifier(
      u,
      volontaireId,
      { controle: 'BOTTIN', note },
      false,
    );
    return { ecarte: true };
  }
}
