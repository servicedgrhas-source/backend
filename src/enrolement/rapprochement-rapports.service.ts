import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { enTexte, lireDate, normaliser } from '../common/texte';
import { JournalService } from '../core/core.service';
import { LigneRapportPersonnel, RapportPersonnel } from '../entities';
import { IndexStructures } from '../recensement/rattachement';
import { RecensementService } from '../recensement/recensement.service';
import { lireValeur, valeurLisible } from '../recensement/valeurs';
import { PropositionsBmService } from './propositions-bm.service';
import {
  type Comparaison,
  comparerInfo,
  comparerMatricule,
  comparerNaissance,
  comparerNoms,
} from './stabilisation-regles';
import { cleEcole, paires, ressemblance } from './effectifs-ecoles-regles';
import {
  codeMatricule,
  colonneDe,
  type ColonneRapport,
  compareNoms,
  INFOS_AGENTS_ETAT,
  INFOS_BOTTIN,
  infosDuRapport,
  motsDuNom,
  naissanceDe,
  partieDe,
  statutDe,
  vide,
} from './rapprochement-rapports-regles';

/*
 * Rapprochement des rapports de fin d'année des DDEPPSA (Banque mondiale, 17/11/2026).
 *
 * Les bases du système datent de l'enrôlement biométrique (2022-2023) ; les rapports annuels des
 * DDEPPSA donnent l'état nominatif récent du personnel. On importe ces états (fichier Excel de la
 * DDEPPSA, ou tiré des photos du rapport), et chaque personne est cherchée dans TOUTE la base du
 * personnel et tout le registre des volontaires et des communautaires :
 * 1. par le matricule de solde (si le nom ou l'année de naissance concordent : sinon, le matricule
 *    du rapport est celui d'une autre personne, et c'est signalé) ;
 * 2. par le nom (tous les mots, dans n'importe quel ordre, à une faute près) et l'année ;
 * 3. par un nom proche (fautes d'orthographe), même année de naissance : « probable ».
 * Les écarts avec la fiche trouvée sont listés ; une décision prise à l'écran (c'est bien elle,
 * une autre fiche, absente) est gardée quand on recalcule.
 *
 * Volet Banque mondiale : ce travail LIT nos bases et n'y écrit JAMAIS (DG, 17/11/2026). Les
 * corrections (« Corriger la liste ») et les personnes gardées hors de nos bases (« Garder dans la
 * liste ») restent sur les lignes du rapport ; l'export Excel les reprend.
 */

/** Une fiche de la base (personnel ou registre), ce qu'il faut pour rapprocher et afficher. */
interface Fiche {
  cle: string;
  type: 'PERSONNEL' | 'REGISTRE';
  id: number | string;
  nom: string;
  mots: string[];
  annee: number | null;
  dateNaissance: string | null;
  matricule: string | null;
  code: string;
  chiffres: string;
  statut: string;
  /** Registre : EN_POSTE ou SORTI. */
  etat: string | null;
  departementId: number | null;
  departement: string | null;
  lieu: string | null;
  priseService: string | null;
  /** Les paires de lettres du nom (tri rapide avant la comparaison fine). */
  lettres: Set<string>;
  /** Personnel : la fiche est dans la base des retraits. */
  retrait?: boolean;
  /** Registre : la fiche du personnel reliée à cette inscription (c'est la même personne). */
  fiche?: number | null;
}

/** Les paires de lettres d'un nom (« MBAMA » → MB, BA, AM, MA). */
function pairesDe(mots: string[]) {
  const s = new Set<string>();
  for (const m of mots)
    for (let i = 0; i < m.length - 1; i++) s.add(m.slice(i, i + 2));
  return s;
}

/** Part des paires de lettres communes à deux noms (0 à 1). */
function communes(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}

const STATUTS: Record<string, string> = {
  FONCTIONNAIRE: 'fonctionnaire',
  CONTRACTUEL: 'contractuel',
  VOLONTAIRE: 'volontaire',
  COMMUNAUTAIRE: 'communautaire',
};

export const RESULTATS: Record<string, string> = {
  TROUVE: 'Trouvé',
  ECARTS: 'Trouvé, à vérifier',
  PROBABLE: 'Probable',
  ABSENT: 'Absent de la base',
};

export const DECISIONS: Record<string, string> = {
  CONFIRME: 'Confirmé',
  AUTRE_FICHE: 'Autre fiche choisie',
  ABSENT: 'Absent confirmé',
  AJOUTE: 'Gardé dans la liste Banque mondiale',
};

/** Les rubriques que l'on peut corriger dans la liste Banque mondiale. */
export const RUBRIQUES_APPLICABLES = [
  'NOMS_PRENOMS',
  'MATRICULE_SOLDE',
  'LIEU_SERVICE',
  'DATE_NAISSANCE',
  'DATE_PRISE_SERVICE',
  'DEPARTEMENT',
] as const;

/**
 * Les rubriques qu'on peut proposer à la base du personnel (17/11/2026) : le rapport récent y est
 * fiable. Jamais le nom ; la date de naissance seulement quand la fiche n'en a pas (DG, 18/11).
 */
export const RUBRIQUES_PROPOSABLES = [
  'LIEU_SERVICE',
  'DATE_PRISE_SERVICE',
  'DEPARTEMENT',
  'MATRICULE_SOLDE',
] as const;

/** Les rubriques de la liste Banque mondiale que l'on peut prendre du rapport en série (pas le nom). */
export const RUBRIQUES_PRENDRE = [
  'LIEU_SERVICE',
  'MATRICULE_SOLDE',
  'DATE_NAISSANCE',
  'DATE_PRISE_SERVICE',
  'DEPARTEMENT',
] as const;

/** Les écarts que règle la correction d'une rubrique (début du message). */
const ECARTS_DE: Record<string, string[]> = {
  NOMS_PRENOMS: ['Nom écrit autrement'],
  DATE_NAISSANCE: ['Année de naissance'],
  MATRICULE_SOLDE: [
    'Matricule :',
    'Pas de matricule',
    'Le matricule du rapport',
  ],
  LIEU_SERVICE: ['Lieu de service', 'Pas de lieu de service'],
  DEPARTEMENT: ['Département dans la base'],
};

/** Les autres informations d'une ligne telles que l'écran les montre (sans les valeurs brutes). */
const pourEcran = (x: {
  infos: Record<string, string>;
  infosNouvelles: string[];
  infosDifferentes: string[];
}) => ({
  infos: x.infos,
  infosNouvelles: x.infosNouvelles,
  infosDifferentes: x.infosDifferentes,
});

/** Une fiche sans ses valeurs brutes (seulement pour les calculs du serveur). */
const sansBrutes = <T extends { brutes: unknown }>(
  f: T | undefined,
): Omit<T, 'brutes'> | null => {
  if (!f) return null;
  const x: Partial<T> = { ...f };
  delete x.brutes;
  return x as Omit<T, 'brutes'>;
};

const dateFr = (d: string | null | undefined) =>
  d && /^\d{4}-\d{2}-\d{2}/.test(d)
    ? d.slice(0, 10).split('-').reverse().join('/')
    : (d ?? '');

@Injectable()
export class RapprochementRapportsService {
  constructor(
    private readonly ds: DataSource,
    private readonly journal: JournalService,
    // Seulement pour PROPOSER au contrôle des modifications : jamais d'écriture dans une fiche
    private readonly recensement: RecensementService,
    // Proposer l'ajout d'une personne absente : rien n'est créé avant la validation
    private readonly propositions: PropositionsBmService,
  ) {}

  /** Proposer d'ajouter à la base du personnel une personne absente de nos bases (18/11/2026). */
  async proposerAjout(
    u: UtilisateurConnecte,
    ligneId: number,
    statut?: string,
  ) {
    const l = await this.ds
      .getRepository(LigneRapportPersonnel)
      .findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    const r = await this.propositions.proposerAgents(u, [l], statut);
    if (r.erreurs.length) throw new BadRequestException(r.erreurs[0].message);
    return { ok: true };
  }

  /* ------------------------------ Lecture du fichier ------------------------------ */

  /**
   * Les personnes d'un état nominatif : la ligne de titres (« Noms et prénoms »…), et la ligne en
   * dessous si elle précise (« Acad », « prof », « recr »…) ; les lignes de partie (« A2 - Secteur
   * privé ») donnent le secteur, le cycle, la rubrique des lignes suivantes ; les titres répétés
   * sont sautés.
   */
  async lireFichier(contenu: Buffer) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(contenu as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException('Fichier Excel illisible (.xlsx attendu).');
    }
    const texte = (v: ExcelJS.CellValue): string => {
      if (v === null || v === undefined) return '';
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (typeof v === 'object') {
        if ('richText' in v) return v.richText.map((r) => r.text).join('');
        if ('result' in v) return texte(v.result);
        if ('text' in v) return String(v.text);
        return '';
      }
      return String(v);
    };
    const lignes: {
      valeurs: Partial<Record<ColonneRapport, string>>;
      brut: Record<string, string>;
      secteur: string | null;
      cycle: string | null;
      rubrique: string | null;
    }[] = [];
    for (const ws of wb.worksheets) {
      const rangs: string[][] = [];
      ws.eachRow({ includeEmpty: true }, (row, n) => {
        const r: string[] = [];
        for (let c = 1; c <= ws.columnCount; c++)
          r[c - 1] = texte(row.getCell(c).value).replace(/\s+/g, ' ').trim();
        rangs[n - 1] = r;
      });
      let colonnes: (ColonneRapport | null)[] | null = null;
      let titres: string[] = [];
      let partie = { secteur: null, cycle: null, rubrique: null } as ReturnType<
        typeof partieDe
      >;
      for (let i = 0; i < rangs.length; i++) {
        const r = rangs[i] ?? [];
        const pleines = r.filter((x) => x);
        if (!pleines.length) continue;
        const cols = r.map(colonneDe);
        // Une ligne de titres : « Noms et prénoms » et au moins deux autres colonnes reconnues
        if (cols.includes('nom') && cols.filter(Boolean).length >= 3) {
          colonnes = cols;
          titres = [...r];
          // La ligne de dessous précise les colonnes groupées (Diplômes : Acad / prof…)
          const sous = rangs[i + 1] ?? [];
          const sousCols = sous.map(colonneDe);
          // (pas la première personne : sous « Noms et prénoms », une ligne de sous-titres est vide)
          const sousNom = sous[cols.indexOf('nom')];
          if (
            sousCols.filter(Boolean).length >= 2 &&
            !sousCols.includes('nom') &&
            vide(sousNom)
          ) {
            sous.forEach((t, k) => {
              if (sousCols[k]) {
                colonnes![k] = sousCols[k];
                titres[k] = t;
              }
            });
            i++;
          }
          continue;
        }
        // Une ligne de partie (une seule case écrite, ou un titre sans tableau)
        if (pleines.length <= 2 && !/^\d+\.?$/.test(pleines[0])) {
          const p = partieDe(pleines.join(' '));
          if (p.secteur || p.cycle || p.rubrique)
            partie = {
              secteur:
                p.secteur ?? (p.cycle || p.rubrique ? null : partie.secteur),
              cycle: p.cycle ?? partie.cycle,
              rubrique: p.rubrique ?? partie.rubrique,
            };
          if (p.secteur) partie.secteur = p.secteur;
          continue;
        }
        if (!colonnes) continue;
        const valeurs: Partial<Record<ColonneRapport, string>> = {};
        const brut: Record<string, string> = {};
        colonnes.forEach((c, k) => {
          const v = r[k] ?? '';
          if (titres[k] && !vide(v)) brut[titres[k]] = v;
          if (c && !vide(v) && !valeurs[c]) valeurs[c] = v;
        });
        if (!valeurs.nom || !/[A-Za-zÀ-ÿ]{2}/.test(valeurs.nom)) continue;
        // Les lignes du fichier donnent aussi la partie (fichier tiré des photos)
        const p = partieDe(
          `${valeurs.secteur ?? ''} ${valeurs.cycle ?? ''} ${valeurs.rubrique ?? ''}`,
        );
        lignes.push({
          valeurs,
          brut,
          secteur: p.secteur ?? partie.secteur,
          cycle: p.cycle ?? partie.cycle,
          rubrique: p.rubrique ?? partie.rubrique,
        });
      }
    }
    if (!lignes.length)
      throw new BadRequestException(
        'Aucune personne trouvée : le fichier doit avoir une ligne de titres avec « Noms et prénoms » (voir le modèle).',
      );
    return lignes;
  }

  /** Importer un état nominatif, puis le rapprocher de la base. */
  async importer(
    u: UtilisateurConnecte,
    contenu: Buffer,
    nomFichier: string,
    p: { departementId?: number; anneeScolaire?: string; usage?: string },
  ) {
    const lues = await this.lireFichier(contenu);
    const deps = await this.ds.query<{ id: number; nom: string }[]>(
      `SELECT id, nom FROM departement`,
    );
    // La DDEPPSA : choisie à l'import, sinon écrite dans le fichier
    let departementId = p.departementId ?? null;
    if (!departementId) {
      const ecrit = lues.find((l) => l.valeurs.departement)?.valeurs
        .departement;
      departementId =
        deps.find((d) => normaliser(d.nom) === normaliser(ecrit ?? ''))?.id ??
        null;
    }
    const id = await this.ds.transaction(async (em) => {
      const rapport = await em.getRepository(RapportPersonnel).save(
        em.getRepository(RapportPersonnel).create({
          departementId,
          anneeScolaire: (p.anneeScolaire ?? '').trim().slice(0, 20),
          nomFichier: nomFichier.slice(0, 200),
          lignes: lues.length,
          importePar: u.nom,
          usage: p.usage === 'PLACEMENT' ? 'PLACEMENT' : 'BANQUE_MONDIALE',
        }),
      );
      const repo = em.getRepository(LigneRapportPersonnel);
      await repo.save(
        lues.map((l, i) => {
          const v = l.valeurs;
          const n = naissanceDe(
            v.naissance &&
              /^\d+(\.\d+)?$/.test(v.naissance) &&
              +v.naissance > 3000
              ? lireDate(+v.naissance)
              : v.naissance,
          );
          return repo.create({
            rapportId: rapport.id,
            ordre: i + 1,
            rubrique: l.rubrique,
            cycle: l.cycle,
            secteur: l.secteur,
            numero: v.numero?.replace(/\.$/, '').slice(0, 20) ?? null,
            nomComplet: v.nom!.slice(0, 250),
            nomNormalise: normaliser(v.nom),
            anneeNaissance: n.annee,
            dateNaissance: n.date,
            statut: statutDe(v.statut),
            matricule: v.matricule?.slice(0, 40) ?? null,
            ecole: v.ecole?.slice(0, 250) ?? null,
            fonction: v.fonction?.slice(0, 250) ?? null,
            priseService: v.arrivee?.slice(0, 40) ?? null,
            donnees: l.brut,
          });
        }),
        { chunk: 200 },
      );
      return rapport.id;
    });
    await this.journal.log(
      u,
      'RAPPORT_DDEPPSA_IMPORTE',
      'rapport_personnel',
      id,
      {
        fichier: nomFichier,
        lignes: lues.length,
        departementId,
        usage: p.usage === 'PLACEMENT' ? 'PLACEMENT' : 'BANQUE_MONDIALE',
      },
    );
    await this.rapprocher(id);
    return { id, lignes: lues.length };
  }

  /* -------------------------------- Rapprochement -------------------------------- */

  /** Toute la base : le personnel (hors fiches rejetées) et le registre. */
  private async base() {
    const personnel = await this.ds.query<
      {
        id: number;
        nomComplet: string;
        dateNaissance: string | null;
        matricule: string | null;
        statut: string;
        departementId: number | null;
        departement: string | null;
        lieu: string | null;
        priseService: string | null;
        retrait: boolean;
      }[]
    >(
      `SELECT a.id, a."nomComplet", a."dateNaissance"::text AS "dateNaissance", a.matricule, a.statut,
              a.retrait IS NOT NULL AS retrait, a."departementId", d.nom AS departement,
              coalesce(s.nom, a.donnees->>'LIEU_SERVICE') AS lieu,
              a.donnees->>'DATE_PRISE_SERVICE' AS "priseService"
         FROM agent_recense a
         LEFT JOIN departement d ON d.id = a."departementId"
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE'`,
    );
    const registre = await this.ds.query<
      {
        id: string;
        nomComplet: string;
        dateNaissance: string | null;
        population: string;
        statut: string;
        departementId: number | null;
        departement: string | null;
        lieu: string | null;
        priseService: string | null;
        fiche: number | null;
      }[]
    >(
      `SELECT v.id, v."nomComplet", v."dateNaissance"::text AS "dateNaissance", v.population, v.statut,
              v."departementId", d.nom AS departement, v.etablissement AS lieu,
              v."datePriseService"::text AS "priseService",
              (SELECT a.id FROM agent_recense a WHERE a."volontaireId" = v.id
                  AND coalesce(a.contentieux->>'etat', 'CONFIRME') <> 'REJETE' LIMIT 1) AS fiche
         FROM volontaire v LEFT JOIN departement d ON d.id = v."departementId"`,
    );
    const fiches: Fiche[] = [
      ...personnel.map((a) => ({
        cle: `P${a.id}`,
        type: 'PERSONNEL' as const,
        id: a.id,
        nom: a.nomComplet,
        mots: motsDuNom(a.nomComplet),
        annee: a.dateNaissance ? +a.dateNaissance.slice(0, 4) : null,
        dateNaissance: a.dateNaissance,
        matricule: a.matricule,
        code: codeMatricule(a.matricule),
        chiffres: (a.matricule ?? '').replace(/\D/g, ''),
        statut: a.statut,
        etat: null,
        departementId: a.departementId,
        departement: a.departement,
        lieu: a.lieu,
        priseService: a.priseService,
        lettres: new Set<string>(),
        retrait: a.retrait,
      })),
      ...registre.map((v) => ({
        cle: `V${v.id}`,
        type: 'REGISTRE' as const,
        id: v.id,
        nom: v.nomComplet,
        mots: motsDuNom(v.nomComplet),
        annee: v.dateNaissance ? +v.dateNaissance.slice(0, 4) : null,
        dateNaissance: v.dateNaissance,
        matricule: null,
        code: '',
        chiffres: '',
        statut: v.population,
        etat: v.statut,
        departementId: v.departementId,
        departement: v.departement,
        lieu: v.lieu,
        priseService: v.priseService,
        lettres: new Set<string>(),
        fiche: v.fiche,
      })),
    ];
    for (const f of fiches) f.lettres = pairesDe(f.mots);
    // Index : par matricule, par mot du nom, par année de naissance
    const parCode = new Map<string, Fiche[]>();
    const parChiffres = new Map<string, Fiche[]>();
    const parMot = new Map<string, Fiche[]>();
    const parAnnee = new Map<number, Fiche[]>();
    // Le registre sans date de naissance, par DDEPPSA (pour les noms proches)
    const sansDateParDep = new Map<number | null, Fiche[]>();
    const ajouter = <K>(m: Map<K, Fiche[]>, k: K, f: Fiche) => {
      const l = m.get(k);
      if (l) l.push(f);
      else m.set(k, [f]);
    };
    for (const f of fiches) {
      if (f.code) ajouter(parCode, f.code, f);
      if (f.chiffres.length >= 5) ajouter(parChiffres, f.chiffres, f);
      for (const m of new Set(f.mots)) if (m.length >= 3) ajouter(parMot, m, f);
      if (f.annee) ajouter(parAnnee, f.annee, f);
      else if (f.type === 'REGISTRE')
        ajouter(sansDateParDep, f.departementId, f);
    }
    return { fiches, parCode, parChiffres, parMot, parAnnee, sansDateParDep };
  }

  /**
   * Rapprocher les lignes d'un rapport (toutes, ou seulement celles indiquées) ; les décisions
   * prises sont gardées.
   */
  async rapprocher(rapportId: number, seulement?: number[]) {
    const rapport = await this.ds
      .getRepository(RapportPersonnel)
      .findOne({ where: { id: rapportId } });
    if (!rapport) throw new NotFoundException('Rapport introuvable.');
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const toutes = await repo.find({
      where: { rapportId },
      order: { ordre: 'ASC' },
    });
    const garder = seulement ? new Set(seulement) : null;
    const lignes = garder ? toutes.filter((l) => garder.has(l.id)) : toutes;
    if (!lignes.length) return { lignes: 0 };
    const b = await this.base();
    const parCle = new Map(b.fiches.map((f) => [f.cle, f]));
    for (const l of lignes)
      Object.assign(l, this.rapprocherLigne(l, rapport, b, parCle));
    await repo.save(lignes, { chunk: 200 });
    if (!garder)
      await this.ds
        .getRepository(RapportPersonnel)
        .update(rapportId, { calculeLe: new Date(), lignes: toutes.length });
    return { lignes: lignes.length };
  }

  private rapprocherLigne(
    l: LigneRapportPersonnel,
    rapport: RapportPersonnel,
    b: Awaited<ReturnType<RapprochementRapportsService['base']>>,
    parCle: Map<string, Fiche>,
  ): Partial<LigneRapportPersonnel> {
    const mots = motsDuNom(l.nomComplet);
    const lettres = pairesDe(mots);
    const anneeOk = (f: Fiche) =>
      !l.anneeNaissance || !f.annee || f.annee === l.anneeNaissance;
    const ecarts: string[] = [];
    let methode: string | null = null;
    let probable = false;
    let choisie: Fiche | null = null;
    let autres: Fiche[] = [];

    // Gardée dans la liste Banque mondiale, sans fiche dans nos bases : rien à chercher
    if (l.decision === 'AJOUTE' && !l.agentId && !l.volontaireId)
      return {
        resultat: 'ABSENT',
        methode: 'AJOUT',
        agentId: null,
        volontaireId: null,
        ecarts: [],
        candidats: [],
      };

    // Une fiche choisie ou confirmée à l'écran reste la fiche de la ligne
    const fixee =
      l.decision === 'CONFIRME' ||
      l.decision === 'AUTRE_FICHE' ||
      l.decision === 'AJOUTE'
        ? parCle.get(
            l.agentId
              ? `P${l.agentId}`
              : l.volontaireId
                ? `V${l.volontaireId}`
                : '',
          )
        : undefined;
    if (fixee) {
      choisie = fixee;
      methode = l.methode ?? 'CHOIX';
    } else {
      // 1. Le matricule
      const code = codeMatricule(l.matricule);
      const chiffres = (l.matricule ?? '').replace(/\D/g, '');
      if (code.length >= 5) {
        const parMat = [
          ...(b.parCode.get(code) ?? []),
          ...(chiffres.length >= 5 ? (b.parChiffres.get(chiffres) ?? []) : []),
        ].filter((f, i, t) => t.indexOf(f) === i);
        for (const f of parMat) {
          const n = compareNoms(mots, f.mots);
          if (n.score >= 0.6 || (anneeOk(f) && f.annee && n.score >= 0.4)) {
            choisie = f;
            methode = 'MATRICULE';
            break;
          }
        }
        if (!choisie && parMat.length)
          ecarts.push(
            `Le matricule du rapport (${l.matricule}) est celui d’une autre personne dans la base : « ${parMat[0].nom} »${parMat[0].departement ? `, ${parMat[0].departement}` : ''}.`,
          );
      }
      // 2. Le nom (tous les mots retrouvés) et l'année
      const parNom = new Set<Fiche>();
      for (const m of mots)
        if (m.length >= 3) for (const f of b.parMot.get(m) ?? []) parNom.add(f);
      const tousComplets = [...parNom]
        .filter((f) => communes(lettres, f.lettres) >= 0.4)
        .map((f) => ({ f, n: compareNoms(mots, f.mots) }))
        .filter((x) => x.n.complet);
      const complets = tousComplets
        .filter((x) => anneeOk(x.f))
        .sort(
          (x, y) =>
            Number(!!(y.f.annee && y.f.annee === l.anneeNaissance)) -
              Number(!!(x.f.annee && x.f.annee === l.anneeNaissance)) ||
            Number(y.f.departementId === rapport.departementId) -
              Number(x.f.departementId === rapport.departementId) ||
            Number(y.f.type === 'PERSONNEL') -
              Number(x.f.type === 'PERSONNEL') ||
            y.n.score - x.n.score,
        );
      if (!choisie && complets.length) {
        choisie = complets[0].f;
        methode = 'NOM';
      }
      autres = complets.map((x) => x.f).filter((f) => f !== choisie);
      // Le même nom (tous les mots identiques) mais une autre année de naissance : probablement la
      // même personne, année mal écrite d'un côté (17/11/2026 : sinon « Ajouter » crée un doublon)
      if (!choisie) {
        const memeNom = tousComplets
          .filter((x) => !anneeOk(x.f) && x.n.score === 1)
          .sort(
            (x, y) =>
              Number(y.f.departementId === rapport.departementId) -
                Number(x.f.departementId === rapport.departementId) ||
              Number(y.f.type === 'PERSONNEL') -
                Number(x.f.type === 'PERSONNEL'),
          );
        if (memeNom.length) {
          choisie = memeNom[0].f;
          methode = 'NOM_AUTRE_ANNEE';
          probable = true;
          autres = memeNom.slice(1, 4).map((x) => x.f);
        }
      }
      // 3. Un nom proche (fautes), même année de naissance
      if (!choisie) {
        const memeAnnee = l.anneeNaissance
          ? (b.parAnnee.get(l.anneeNaissance) ?? [])
          : [];
        // Le registre n'a souvent pas la date de naissance : ses fiches de la même DDEPPSA aussi
        const sansDate = b.sansDateParDep.get(rapport.departementId) ?? [];
        const proches = [...memeAnnee, ...sansDate]
          .filter((f) => communes(lettres, f.lettres) >= 0.5)
          .map((f) => ({ f, n: compareNoms(mots, f.mots) }))
          .filter((x) => x.n.score >= 0.8)
          .sort((x, y) => y.n.score - x.n.score);
        if (proches.length) {
          choisie = proches[0].f;
          methode = 'NOM_PROCHE';
          probable = true;
          autres = proches.slice(1, 4).map((x) => x.f);
        }
      }
    }

    // Une inscription au registre reliée à une fiche du personnel, c'est cette fiche : la même
    // personne (01/12/2026 : 939 « autres fiches possibles » sur 1 209 n'étaient que la ligne du
    // registre de la fiche proposée, et faisaient croire à des doublons)
    const representant = (x: Fiche) =>
      x.type === 'REGISTRE' && x.fiche ? (parCle.get(`P${x.fiche}`) ?? x) : x;
    if (choisie) choisie = representant(choisie);
    autres = autres.map(representant).filter(
      (x, i, t) =>
        x !== choisie &&
        t.indexOf(x) === i &&
        // Une fiche de la base des retraits n'est pas une autre possibilité quand la personne a
        // déjà sa fiche dans la base (108 cas le 01/12/2026)
        !(x.retrait && choisie && !choisie.retrait),
    );
    // La fiche du personnel passe avant celle du registre ; le registre est rappelé à côté
    if (choisie?.type === 'REGISTRE') {
      const perso = autres.find((f) => f.type === 'PERSONNEL');
      if (perso && !fixee) {
        autres = [choisie, ...autres.filter((f) => f !== perso)];
        choisie = perso;
      }
    }
    const candidats = autres.slice(0, 4).map((f) => ({
      ...(f.type === 'PERSONNEL'
        ? { agentId: f.id as number }
        : { volontaireId: f.id as string }),
      nom: f.nom,
      detail: [
        f.type === 'REGISTRE'
          ? `registre (${STATUTS[f.statut] ?? f.statut}${f.etat === 'SORTI' ? ', sorti' : ''})`
          : (STATUTS[f.statut] ?? f.statut),
        f.annee ? `né(e) en ${f.annee}` : null,
        f.departement,
        f.matricule ? `matricule ${f.matricule}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    }));

    if (!choisie)
      return {
        resultat: 'ABSENT',
        methode: null,
        agentId: null,
        volontaireId: null,
        ecarts: l.decision === 'ABSENT' ? [] : ecarts,
        candidats,
      };

    // Les écarts entre le rapport et la fiche
    const f = choisie;
    const n = compareNoms(mots, f.mots);
    if (normaliser(f.nom) !== l.nomNormalise && !(n.complet && n.score === 1))
      ecarts.push(`Nom écrit autrement dans la base : « ${f.nom} ».`);
    if (l.anneeNaissance && f.annee && f.annee !== l.anneeNaissance)
      ecarts.push(
        `Année de naissance : ${l.anneeNaissance} dans le rapport, ${f.annee} dans la base.`,
      );
    if (
      l.matricule &&
      codeMatricule(l.matricule) !== f.code &&
      f.type === 'PERSONNEL'
    )
      ecarts.push(
        f.matricule
          ? `Matricule : ${l.matricule} dans le rapport, ${f.matricule} dans la base.`
          : `Pas de matricule dans la base (rapport : ${l.matricule}).`,
      );
    if (rapport.departementId && f.departementId !== rapport.departementId)
      ecarts.push(`Département dans la base : ${f.departement ?? 'aucun'}.`);
    // Le statut (fonctionnaire et contractuel : « presque pareils », DG 17/11/2026)
    const fc = (s: string | null) =>
      s === 'FONCTIONNAIRE' || s === 'CONTRACTUEL' ? 'FC' : s;
    if (l.statut && fc(l.statut) !== fc(f.statut))
      ecarts.push(
        `Statut : ${STATUTS[l.statut]} dans le rapport, ${STATUTS[f.statut] ?? f.statut.toLowerCase()} dans la base${f.type === 'REGISTRE' ? ' (registre)' : ''}.`,
      );
    if (f.type === 'REGISTRE' && f.etat === 'SORTI')
      ecarts.push(
        'Sorti(e) du registre des volontaires et des communautaires.',
      );
    if (!f.lieu) ecarts.push('Pas de lieu de service dans la base.');
    else if (l.ecole) {
      const a = cleEcole(l.ecole);
      const c = cleEcole(f.lieu);
      // « NDL A » : les initiales de « Notre Dame de Lourdes »
      const initiales = c
        .split(' ')
        .filter(
          (m) => !['DE', 'DU', 'D', 'DES', 'LA', 'LE', 'L', 'ET'].includes(m),
        )
        .map((m) => m[0])
        .join('');
      const sigle = a.split(' ')[0];
      const memeSigle = sigle.length >= 2 && initiales.includes(sigle);
      if (
        a &&
        c &&
        a !== c &&
        !memeSigle &&
        !c.includes(a) &&
        !a.includes(c) &&
        ressemblance(a, c, paires(a), paires(c)) < 0.6
      )
        ecarts.push(
          `Lieu de service : « ${l.ecole} » dans le rapport, « ${f.lieu} » dans la base.`,
        );
    }
    if (
      autres.filter((x) => x.type === 'PERSONNEL').length &&
      f.type === 'PERSONNEL'
    )
      ecarts.push(
        `${autres.filter((x) => x.type === 'PERSONNEL').length + 1} fiches possibles dans la base du personnel (homonymes ou doublon).`,
      );
    // Une rubrique corrigée dans la liste Banque mondiale : son écart est réglé
    const corrige = l.applique ?? {};
    const regles = Object.entries(ECARTS_DE)
      .filter(([k]) => k in corrige)
      .flatMap(([, debuts]) => debuts);
    ecarts.splice(
      0,
      ecarts.length,
      ...ecarts.filter((e) => !regles.some((d) => e.startsWith(d))),
    );
    return {
      resultat: probable ? 'PROBABLE' : ecarts.length ? 'ECARTS' : 'TROUVE',
      methode,
      agentId: f.type === 'PERSONNEL' ? (f.id as number) : null,
      volontaireId: f.type === 'REGISTRE' ? (f.id as string) : null,
      ecarts,
      candidats,
    };
  }

  /* ---------------------------------- Lecture ---------------------------------- */

  /** Les rapports importés, avec leurs résultats. */
  /** Les rapports d'une page : BANQUE_MONDIALE (rapprochement) ou PLACEMENT (placer le personnel). */
  async liste(usage = 'BANQUE_MONDIALE') {
    return this.ds.query<unknown[]>(
      `SELECT r.id, r."departementId", d.nom AS departement, r."anneeScolaire", r."nomFichier", r.lignes,
              r."importePar", r."importeLe", r."calculeLe",
              count(*) FILTER (WHERE l.resultat = 'TROUVE')::int AS trouves,
              count(*) FILTER (WHERE l.resultat = 'ECARTS')::int AS ecarts,
              count(*) FILTER (WHERE l.resultat = 'PROBABLE')::int AS probables,
              count(*) FILTER (WHERE l.resultat = 'ABSENT')::int AS absents,
              count(*) FILTER (WHERE l.decision IS NOT NULL)::int AS decides
         FROM rapport_personnel r
         LEFT JOIN departement d ON d.id = r."departementId"
         LEFT JOIN ligne_rapport_personnel l ON l."rapportId" = r.id
        WHERE r."usage" = $1
        GROUP BY r.id, d.nom
        ORDER BY r."importeLe" DESC`,
      [usage],
    );
  }

  /** Un rapport : ses lignes, chacune avec la fiche de la base qui lui correspond. */
  /**
   * Les « autres fiches possibles » gardées dans une ligne, sans ce qui n'en est pas une : la ligne
   * du registre de la fiche proposée (même personne), une fiche fusionnée depuis (disparue), une
   * fiche de la base des retraits quand la personne a déjà sa fiche ; une inscription reliée à une
   * autre fiche est montrée comme cette fiche.
   */
  private async candidatsUtiles(lignes: LigneRapportPersonnel[]) {
    type Candidat = {
      agentId?: number;
      volontaireId?: string;
      nom: string;
      detail: string;
    };
    const liste = (l: LigneRapportPersonnel) =>
      (l.candidats ?? []) as unknown as Candidat[];
    const ids = new Set<number>();
    const vols = new Set<string>();
    for (const l of lignes) {
      if (l.agentId) ids.add(l.agentId);
      for (const c of liste(l)) {
        if (c.agentId) ids.add(c.agentId);
        if (c.volontaireId) vols.add(c.volontaireId);
      }
    }
    const fiches =
      ids.size || vols.size
        ? await this.ds.query<
            {
              id: number;
              volontaireId: string | null;
              retrait: boolean;
              nomComplet: string;
              statut: string;
            }[]
          >(
            `SELECT id, "volontaireId", retrait IS NOT NULL AS retrait, "nomComplet", statut
               FROM agent_recense WHERE id = ANY($1::int[]) OR "volontaireId" = ANY($2::uuid[])`,
            [[...ids], [...vols]],
          )
        : [];
    const parId = new Map(fiches.map((f) => [f.id, f]));
    const parVol = new Map(
      fiches.filter((f) => f.volontaireId).map((f) => [f.volontaireId!, f]),
    );
    return (l: LigneRapportPersonnel): Candidat[] => {
      const proposee = l.agentId ? parId.get(l.agentId) : undefined;
      const vus = new Set<number>();
      const res: Candidat[] = [];
      for (const c of liste(l)) {
        const f = c.agentId
          ? parId.get(c.agentId)
          : c.volontaireId
            ? parVol.get(c.volontaireId)
            : undefined;
        if (c.agentId && !f) continue;
        if (f) {
          if (f.id === l.agentId || vus.has(f.id)) continue;
          if (f.retrait && proposee && !proposee.retrait) continue;
          vus.add(f.id);
          res.push(
            c.agentId
              ? c
              : {
                  agentId: f.id,
                  nom: f.nomComplet,
                  detail: `${STATUTS[f.statut] ?? f.statut} · ${c.detail}`,
                },
          );
        } else res.push(c);
      }
      return res;
    };
  }

  /**
   * Le rapport et ses lignes. Avec `seulement` : seulement ces lignes (relecture après une action sur
   * une personne, 02/12/2026 : relire 2 000 lignes après chaque clic faisait attendre la carte).
   */
  async detail(id: number, seulement?: number[]) {
    const rapport = await this.ds.query<
      (RapportPersonnel & { departement: string | null })[]
    >(
      `SELECT r.*, d.nom AS departement FROM rapport_personnel r
         LEFT JOIN departement d ON d.id = r."departementId" WHERE r.id = $1`,
      [id],
    );
    if (!rapport.length) throw new NotFoundException('Rapport introuvable.');
    const toutes = await this.ds
      .getRepository(LigneRapportPersonnel)
      .find({ where: { rapportId: id }, order: { ordre: 'ASC' } });
    const voulues = seulement?.length ? new Set(seulement) : null;
    const lignes = voulues ? toutes.filter((l) => voulues.has(l.id)) : toutes;
    // Le lieu d'une école se cherche avec toutes les lignes de cette école (leurs cycles)
    const ecoles = new Set(lignes.map((l) => l.ecole?.trim() ?? ''));
    const pourLieux = voulues
      ? toutes.filter((l) => ecoles.has(l.ecole?.trim() ?? ''))
      : toutes;
    const fiches = await this.fichesDe(lignes);
    const pids = lignes
      .map((l) => l.propositionId)
      .filter((x): x is number => !!x);
    const propositions = new Map(
      (pids.length
        ? await this.ds.query<
            {
              id: number;
              etat: string;
              controlePar: string | null;
              note: string | null;
            }[]
          >(
            `SELECT id, etat, "controlePar", note FROM modification_recensement WHERE id = ANY($1)`,
            [pids],
          )
        : []
      ).map((p) => [p.id, p]),
    );
    const ajouts = await this.propositions.enAttente(
      'AGENT',
      lignes.map((l) => `L${l.id}`),
    );
    const lieux = await this.lieuxDesLignes(rapport[0], pourLieux);
    const candidatsUtiles = await this.candidatsUtiles(lignes);
    const ajoutDe = (id: number) => {
      const p = ajouts.get(`L${id}`);
      return p
        ? { id: p.id, etat: p.etat, controlePar: p.controlePar, note: p.note }
        : null;
    };
    return {
      rapport: rapport[0],
      lignes: lignes.map((l) => ({
        ...l,
        candidats: candidatsUtiles(l),
        // Les autres informations du bottin (genre, téléphone, diplômes…), lisibles, et celles qui
        // manquent à la fiche du personnel (à proposer à nos bases)
        ...pourEcran(
          this.infosDeLigne(
            l,
            l.agentId ? fiches.get(`P${l.agentId}`) : undefined,
          ),
        ),
        propositionAjout: ajoutDe(l.id),
        // Stabilisation : ce que l'état nominatif changerait dans la fiche, rubrique par rubrique
        miseAJour:
          rapport[0].usage === 'PLACEMENT' && l.agentId
            ? this.lisiblesComparaisons(
                this.comparaisons(
                  l,
                  fiches.get(`P${l.agentId}`),
                  lieux.get(l.id),
                ),
              )
            : [],
        // Un placement (bouton « Placer… ») attend le contrôle : la personne est « envoyée »
        placementEnAttente: lieux.get(l.id)?.enAttente ?? false,
        proposition: l.propositionId
          ? (propositions.get(l.propositionId) ?? null)
          : null,
        base: sansBrutes(
          l.agentId
            ? fiches.get(`P${l.agentId}`)
            : l.volontaireId
              ? fiches.get(`V${l.volontaireId}`)
              : undefined,
        ),
      })),
    };
  }

  /**
   * Stabilisation des bases (29/11/2026) : chaque rubrique de la fiche comparée à l'état nominatif,
   * avec l'avis (prendre l'état, garder notre fiche, à voir) et sa raison. L'état est plus récent,
   * mais une année seule, un nom abrégé ou une date impossible ne remplacent pas ce qui est juste.
   */
  private comparaisons(
    l: LigneRapportPersonnel,
    fiche?: { statut: string; nom: string; brutes: Record<string, unknown> },
    lieu?: {
      etat: string;
      structureId: number | null;
      nom: string | null;
      actuelle: { id: number | null; nom: string | null };
      enAttente?: boolean;
    },
  ): Comparaison[] {
    if (!fiche) return [];
    // Le lieu de service : la structure de l'organigramme où l'état met la personne (29/11/2026)
    let place: Comparaison | null = null;
    if (
      lieu?.structureId &&
      lieu.structureId !== lieu.actuelle.id &&
      !lieu.enAttente
    )
      place = {
        rubrique: 'STRUCTURE',
        base: lieu.actuelle.nom ?? '',
        etat: lieu.nom ?? '',
        structureId: lieu.structureId,
        avis: lieu.etat === 'SURE' ? 'PRENDRE' : 'A_VOIR',
        raison:
          lieu.etat === 'SURE'
            ? lieu.actuelle.id
              ? `L’état la met dans une autre structure (écrit : « ${l.ecole ?? ''} ») : l’état est plus récent.`
              : `Notre fiche n’est rattachée à aucune structure (écrit : « ${l.ecole ?? ''} »).`
            : `Nom proche dans l’organigramme pour « ${l.ecole ?? ''} » : vérifiez que c’est la bonne structure.`,
      };
    const agentEtat = ['FONCTIONNAIRE', 'CONTRACTUEL'].includes(fiche.statut);
    const r: (Comparaison | null)[] = [
      comparerNoms(
        enTexte(fiche.brutes.NOMS_PRENOMS ?? fiche.nom),
        l.nomComplet,
      ),
      comparerNaissance(
        fiche.brutes.DATE_NAISSANCE,
        l.dateNaissance,
        l.anneeNaissance,
      ),
      agentEtat || fiche.brutes.MATRICULE_SOLDE
        ? comparerMatricule(fiche.brutes.MATRICULE_SOLDE, l.matricule)
        : null,
      ...Object.entries(this.infosDeLigne(l, fiche).valeursInfos).map(
        ([k, v]) => comparerInfo(k, fiche.brutes[k], v),
      ),
    ];
    return [place, ...r].filter((x): x is Comparaison => !!x);
  }

  /** Pour les comparaisons : la structure de l'état et la structure actuelle de chaque ligne. */
  private async lieuxDesLignes(
    rapport: RapportPersonnel,
    lignes: LigneRapportPersonnel[],
  ) {
    const r = new Map<
      number,
      {
        etat: string;
        structureId: number | null;
        nom: string | null;
        actuelle: { id: number | null; nom: string | null };
        /** Un placement attend déjà le contrôle des modifications pour cette fiche. */
        enAttente: boolean;
      }
    >();
    if (!rapport.departementId || rapport.usage !== 'PLACEMENT') return r;
    const { lieux, structures } = await this.lieuxDe(
      rapport.departementId,
      lignes,
    );
    const parLieu = new Map(lieux.map((x) => [x.lieu, x]));
    const ids = lignes.map((l) => l.agentId).filter((x): x is number => !!x);
    const actuelles = new Map(
      (ids.length
        ? await this.ds.query<
            { id: number; s: number | null; nom: string | null }[]
          >(
            `SELECT a.id, a."structureId" AS s, st.nom FROM agent_recense a
               LEFT JOIN structure st ON st.id = a."structureId" WHERE a.id = ANY($1)`,
            [ids],
          )
        : []
      ).map((x) => [x.id, x]),
    );
    const nomDe = new Map(structures.map((x) => [x.id, x.nom]));
    const placementsEnAttente = new Set(
      (ids.length
        ? await this.ds.query<{ id: number }[]>(
            `SELECT DISTINCT "agentId" AS id FROM modification_recensement
              WHERE "agentId" = ANY($1) AND etat = 'A_CONTROLER' AND champs ? 'STRUCTURE'`,
            [ids],
          )
        : []
      ).map((x) => x.id),
    );
    for (const l of lignes) {
      if (!l.agentId) continue;
      const x = parLieu.get(l.ecole?.trim() ?? '');
      const a = actuelles.get(l.agentId);
      r.set(l.id, {
        etat: x?.etat ?? 'A_CHOISIR',
        structureId: x?.structureId ?? null,
        nom: x?.structureId ? (nomDe.get(x.structureId) ?? null) : null,
        actuelle: { id: a?.s ?? null, nom: a?.nom ?? null },
        enAttente: placementsEnAttente.has(l.agentId),
      });
    }
    return r;
  }

  /** Les comparaisons pour l'écran : libellés et valeurs lisibles. */
  private lisiblesComparaisons(l: Comparaison[]) {
    const c = this.recensement.config.get();
    const texte = (k: string, v: unknown) => {
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
        return v.split('-').reverse().join('/');
      const ch = c.champs.find((x) => x.code === k);
      return ch ? valeurLisible(ch, v) : enTexte(v);
    };
    return l.map((x) => ({
      rubrique: x.rubrique,
      libelle:
        x.rubrique === 'STRUCTURE'
          ? 'Lieu de service (structure)'
          : (c.champs.find((y) => y.code === x.rubrique)?.libelle ??
            x.rubrique),
      base:
        x.rubrique === 'STRUCTURE'
          ? enTexte(x.base)
          : texte(x.rubrique, x.base),
      etat:
        x.rubrique === 'STRUCTURE'
          ? enTexte(x.etat)
          : texte(x.rubrique, x.etat),
      avis: x.avis,
      raison: x.raison,
    }));
  }

  /**
   * Mettre les fiches à jour par l'état nominatif (stabilisation, 29/11/2026) : pour chaque fiche du
   * personnel, une proposition part au contrôle des modifications avec les rubriques « à prendre »
   * (d'office), ou celles choisies à l'écran pour une personne (les « à voir » cochées).
   */
  private async mettreAJourLignes(
    u: UtilisateurConnecte,
    rapport: RapportPersonnel & { departement: string | null },
    lignes: LigneRapportPersonnel[],
    choisies?: string[],
  ) {
    this.pourPlacer(rapport);
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const erreurs: { ligneId: number; nom: string; message: string }[] = [];
    let faits = 0;
    const enCours = new Set(
      (
        await this.ds.query<{ id: number }[]>(
          `SELECT id FROM modification_recensement WHERE id = ANY($1) AND etat = 'A_CONTROLER'`,
          [lignes.map((l) => l.propositionId).filter((x): x is number => !!x)],
        )
      ).map((x) => x.id),
    );
    const fiches = await this.fichesDe(lignes.filter((l) => l.agentId));
    const lieux = await this.lieuxDesLignes(rapport, lignes);
    const RIEN =
      'Rien de nouveau : la fiche a déjà ce que donne l’état nominatif.';
    for (const l of lignes) {
      const erreur = (message: string) =>
        erreurs.push({ ligneId: l.id, nom: l.nomComplet, message });
      if (!l.agentId) {
        erreur('Pas de fiche dans la base du personnel.');
        continue;
      }
      if (l.resultat === 'PROBABLE' && !l.decision) {
        erreur(
          'Fiche seulement probable : confirmez d’abord que c’est la bonne personne.',
        );
        continue;
      }
      if (l.propositionId && enCours.has(l.propositionId)) {
        erreur('Déjà proposée : en attente du contrôle des modifications.');
        continue;
      }
      const comp = this.comparaisons(
        l,
        fiches.get(`P${l.agentId}`),
        lieux.get(l.id),
      );
      const retenues = comp.filter((x) =>
        choisies ? choisies.includes(x.rubrique) : x.avis === 'PRENDRE',
      );
      if (!retenues.length) {
        erreur(
          comp.some((x) => x.avis === 'A_VOIR')
            ? 'Rien de sûr à prendre : des rubriques sont « à voir », choisissez-les sur la fiche.'
            : RIEN,
        );
        continue;
      }
      const donnees = Object.fromEntries(
        retenues
          .filter((x) => x.rubrique !== 'STRUCTURE')
          .map((x) => [
            x.rubrique,
            x.rubrique === 'MATRICULE_SOLDE' ? codeMatricule(x.etat) : x.etat,
          ]),
      );
      const structureId = retenues.find(
        (x) => x.rubrique === 'STRUCTURE',
      )?.structureId;
      const source =
        `État nominatif ${rapport.anneeScolaire || ''} de la DDEPPSA ${rapport.departement ?? ''} (fichier « ${rapport.nomFichier} », n° ${l.numero ?? l.ordre})`
          .replace(/\s+/g, ' ')
          .trim();
      try {
        const p = await this.recensement.proposer(
          u,
          l.agentId,
          donnees,
          source,
          structureId,
        );
        await repo.update(l.id, { propositionId: p.id });
        l.propositionId = p.id;
        faits++;
      } catch (e) {
        const m = (e as Error).message;
        erreur(m.startsWith('La fiche a déjà') ? RIEN : m);
      }
    }
    return { faits, erreurs };
  }

  /** Une personne : mettre sa fiche à jour avec les rubriques choisies (dont les « à voir » cochées). */
  async mettreAJour(
    u: UtilisateurConnecte,
    ligneId: number,
    rubriques: string[],
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const l = await repo.findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    if (!rubriques.length)
      throw new BadRequestException(
        'Cochez au moins une rubrique à mettre à jour.',
      );
    const r = await this.mettreAJourLignes(
      u,
      await this.rapportAvecDep(l.rapportId),
      [l],
      rubriques,
    );
    if (r.erreurs.length) throw new BadRequestException(r.erreurs[0].message);
    await this.confirmerTraitees(u, [l]);
    return { ok: true };
  }

  /** Valeurs de fiche (codes) → texte lisible (« CELIBATAIRE » → « Célibataire »). */
  private lisibles(brutes: Record<string, unknown>) {
    const c = this.recensement.config.get();
    const r: Record<string, string> = {};
    for (const [k, v] of Object.entries(brutes)) {
      const ch = c.champs.find((x) => x.code === k);
      const t = ch
        ? valeurLisible(ch, v)
        : typeof v === 'string'
          ? v
          : JSON.stringify(v ?? '');
      if (t) r[k] = t;
    }
    return r;
  }

  /**
   * Les autres informations du bottin d'une ligne, au format de la fiche (valeurs refusées par la
   * fiche laissées de côté), et, s'il y a une fiche du personnel, ce qu'elle n'a pas encore.
   */
  private infosDeLigne(
    l: LigneRapportPersonnel,
    fiche?: { statut: string; brutes: Record<string, unknown> },
  ) {
    const c = this.recensement.config.get();
    const valeurs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(
      infosDuRapport(l.donnees, l.fonction),
    )) {
      const ch = c.champs.find((x) => x.code === k);
      if (!ch) continue;
      // Catégorie, échelon, indice : les agents de l'État seulement
      if (
        fiche &&
        INFOS_AGENTS_ETAT.includes(k) &&
        !['FONCTIONNAIRE', 'CONTRACTUEL'].includes(fiche.statut)
      )
        continue;
      const lu = lireValeur(ch, v);
      if (
        lu.erreur ||
        lu.valeur === null ||
        lu.valeur === undefined ||
        lu.valeur === ''
      )
        continue;
      valeurs[k] = lu.valeur;
    }
    const pareil = (a: unknown, b: unknown) =>
      normaliser(JSON.stringify(a ?? null)) ===
      normaliser(JSON.stringify(b ?? null));
    const videFiche = (k: string) => {
      const v = fiche?.brutes[k];
      return (
        v === undefined ||
        v === null ||
        v === '' ||
        (Array.isArray(v) && !v.length)
      );
    };
    return {
      infos: this.lisibles(valeurs),
      /** Ce que le rapport donne et que la fiche n'a pas. */
      infosNouvelles: fiche
        ? Object.keys(valeurs).filter((k) => videFiche(k))
        : [],
      /** Ce que le rapport donne autrement que la fiche (le rapport est plus récent). */
      infosDifferentes: fiche
        ? Object.keys(valeurs).filter(
            (k) =>
              !videFiche(k) &&
              k !== 'AUTRES_DIPLOMES' &&
              !pareil(valeurs[k], fiche.brutes[k]),
          )
        : [],
      valeursInfos: valeurs,
    };
  }

  /** Les fiches de la base citées par des lignes (ce qu'on affiche et exporte). */
  private async fichesDe(lignes: LigneRapportPersonnel[]) {
    const ids = [
      ...new Set(lignes.map((l) => l.agentId).filter((x): x is number => !!x)),
    ];
    const vids = [
      ...new Set(
        lignes.map((l) => l.volontaireId).filter((x): x is string => !!x),
      ),
    ];
    const m = new Map<
      string,
      {
        type: 'PERSONNEL' | 'REGISTRE';
        id: number | string;
        nom: string;
        lieu: string | null;
        dateNaissance: string | null;
        matricule: string | null;
        priseService: string | null;
        departement: string | null;
        statut: string;
        etat: string | null;
        /** Dans la base des retraits : hors des effectifs, pas mise à jour tant que pas réintégrée. */
        retrait?: { motif: string; le: string } | null;
        /** Les autres informations de la fiche (genre, téléphone…), lisibles ; et telles que gardées. */
        infos: Record<string, string>;
        brutes: Record<string, unknown>;
      }
    >();
    if (ids.length)
      for (const a of await this.ds.query<
        {
          id: number;
          nom: string;
          lieu: string | null;
          dateNaissance: string | null;
          matricule: string | null;
          priseService: string | null;
          departement: string | null;
          statut: string;
          retrait: { motif: string; le: string } | null;
          brutes: Record<string, unknown> | null;
        }[]
      >(
        `SELECT a.id, a."nomComplet" AS nom, coalesce(s.nom, a.donnees->>'LIEU_SERVICE') AS lieu,
                a."dateNaissance"::text AS "dateNaissance", a.matricule,
                a.donnees->>'DATE_PRISE_SERVICE' AS "priseService", d.nom AS departement, a.statut,
                a.retrait - 'par' AS retrait,
                (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(a.donnees) e
                  WHERE e.key = ANY($2)) AS brutes
           FROM agent_recense a LEFT JOIN departement d ON d.id = a."departementId"
           LEFT JOIN structure s ON s.id = a."structureId" WHERE a.id = ANY($1)`,
        // + le nom, la date de naissance et le matricule tels que dans la fiche (stabilisation)
        [
          ids,
          [
            ...Object.keys(INFOS_BOTTIN),
            'NOMS_PRENOMS',
            'DATE_NAISSANCE',
            'MATRICULE_SOLDE',
          ],
        ],
      )) {
        const { brutes, ...x } = a;
        m.set(`P${a.id}`, {
          type: 'PERSONNEL',
          etat: null,
          ...x,
          infos: this.lisibles(
            Object.fromEntries(
              Object.entries(brutes ?? {}).filter(([k]) => k in INFOS_BOTTIN),
            ),
          ),
          brutes: brutes ?? {},
        });
      }
    if (vids.length)
      for (const v of await this.ds.query<
        {
          id: string;
          nom: string;
          lieu: string | null;
          dateNaissance: string | null;
          priseService: string | null;
          departement: string | null;
          statut: string;
          etat: string;
        }[]
      >(
        `SELECT v.id, v."nomComplet" AS nom, v.etablissement AS lieu, v."dateNaissance"::text AS "dateNaissance",
                v."datePriseService"::text AS "priseService", d.nom AS departement, v.population AS statut, v.statut AS etat
           FROM volontaire v LEFT JOIN departement d ON d.id = v."departementId" WHERE v.id = ANY($1::uuid[])`,
        [vids],
      ))
        m.set(`V${v.id}`, {
          type: 'REGISTRE',
          matricule: null,
          ...v,
          infos: {},
          brutes: {},
        });
    return m;
  }

  /* --------------------------------- Décisions --------------------------------- */

  /**
   * Décider pour une ligne : CONFIRME (la fiche trouvée est la bonne), AUTRE_FICHE (une autre
   * fiche, choisie à la main), ABSENT (la personne n'est pas dans la base), ou null (annuler).
   */
  async decider(
    u: UtilisateurConnecte,
    ligneId: number,
    d: { decision: string | null; agentId?: number; volontaireId?: string },
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const l = await repo.findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    if (d.decision && !(d.decision in DECISIONS))
      throw new BadRequestException('Décision inconnue.');
    if (d.decision === 'CONFIRME' && !l.agentId && !l.volontaireId)
      throw new BadRequestException(
        'Aucune fiche à confirmer : choisissez une fiche.',
      );
    if (d.decision === 'AUTRE_FICHE') {
      if (!d.agentId && !d.volontaireId)
        throw new BadRequestException('Choisissez la fiche.');
      l.agentId = d.agentId ?? null;
      l.volontaireId = d.agentId ? null : (d.volontaireId ?? null);
      l.methode = 'CHOIX';
    }
    if (d.decision === 'ABSENT') {
      l.agentId = null;
      l.volontaireId = null;
    }
    l.decision = d.decision ?? null;
    l.decidePar = d.decision ? u.nom : null;
    l.decideLe = d.decision ? new Date() : null;
    await repo.save(l);
    // Les écarts sont refaits avec la fiche retenue
    const rapport = await this.ds
      .getRepository(RapportPersonnel)
      .findOneOrFail({ where: { id: l.rapportId } });
    const b = await this.base();
    const parCle = new Map(b.fiches.map((f) => [f.cle, f]));
    Object.assign(l, this.rapprocherLigne(l, rapport, b, parCle));
    if (l.decision === 'ABSENT') l.resultat = 'ABSENT';
    await repo.save(l);
    await this.journal.log(
      u,
      'RAPPORT_DDEPPSA_DECISION',
      'ligne_rapport_personnel',
      l.id,
      {
        rapportId: l.rapportId,
        decision: l.decision,
        agentId: l.agentId,
        volontaireId: l.volontaireId,
      },
    );
    return { ok: true };
  }

  /**
   * Corriger la liste Banque mondiale (17/11/2026) : les rubriques choisies (nom, matricule, lieu de
   * service, dates, département) sont gardées sur la ligne, avec la valeur de nos bases à côté.
   * Nos bases (fiches du personnel, registre) ne sont JAMAIS modifiées : seul l'export en tient compte.
   */
  async appliquer(
    u: UtilisateurConnecte,
    ligneId: number,
    champs: Record<string, unknown>,
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const l = await repo.findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    const donnees: Record<string, string> = {};
    for (const k of RUBRIQUES_APPLICABLES) {
      const v = champs?.[k];
      if (v === undefined || v === null || enTexte(v).trim() === '') continue;
      donnees[k] = enTexte(v).replace(/\s+/g, ' ').trim().slice(0, 250);
    }
    for (const k of ['DATE_NAISSANCE', 'DATE_PRISE_SERVICE'])
      // Une date complète, ou l'année seule (le rapport ne donne souvent que l'année, 18/11/2026)
      if (
        donnees[k] !== undefined &&
        !/^\d{4}(-\d{2}-\d{2})?$/.test(donnees[k])
      )
        throw new BadRequestException(
          'Date mal écrite : jj/mm/aaaa, ou l’année seule.',
        );
    // Le département : choisi par son numéro, gardé par son nom (ce qu'on exporte)
    if (donnees.DEPARTEMENT !== undefined) {
      const [d] = await this.ds.query<{ nom: string }[]>(
        `SELECT nom FROM departement WHERE id = $1`,
        [Number(donnees.DEPARTEMENT)],
      );
      if (!d) throw new BadRequestException('Département inconnu.');
      donnees.DEPARTEMENT = d.nom;
    }
    if (!Object.keys(donnees).length)
      throw new BadRequestException('Cochez au moins une rubrique à corriger.');
    // La valeur de nos bases, pour mémoire (lue, jamais écrite)
    const fiche = (await this.fichesDe([l])).get(
      l.agentId ? `P${l.agentId}` : l.volontaireId ? `V${l.volontaireId}` : '',
    );
    const dansLaBase: Record<string, string | null | undefined> = {
      NOMS_PRENOMS: fiche?.nom,
      MATRICULE_SOLDE: fiche?.matricule,
      LIEU_SERVICE: fiche?.lieu,
      DATE_NAISSANCE: fiche?.dateNaissance,
      DATE_PRISE_SERVICE: fiche?.priseService,
      DEPARTEMENT: fiche?.departement,
    };
    l.applique = {
      ...(l.applique ?? {}),
      ...Object.fromEntries(
        Object.entries(donnees).map(([k, v]) => [
          k,
          { avant: dansLaBase[k] ?? null, apres: v },
        ]),
      ),
    };
    l.appliquePar = u.nom;
    l.appliqueLe = new Date();
    // Corriger, c'est reconnaître la personne
    if (!l.decision && (l.agentId || l.volontaireId)) {
      l.decision = 'CONFIRME';
      l.decidePar = u.nom;
      l.decideLe = new Date();
    }
    await repo.save(l);
    await this.journal.log(
      u,
      'RAPPORT_DDEPPSA_CORRIGE',
      'ligne_rapport_personnel',
      l.id,
      {
        rapportId: l.rapportId,
        rubriques: Object.keys(donnees),
      },
    );
    // Les écarts réglés par la correction disparaissent
    const rapport = await this.ds
      .getRepository(RapportPersonnel)
      .findOneOrFail({ where: { id: l.rapportId } });
    const b = await this.base();
    Object.assign(
      l,
      this.rapprocherLigne(
        l,
        rapport,
        b,
        new Map(b.fiches.map((x) => [x.cle, x])),
      ),
    );
    await repo.save(l);
    return { ok: true, rubriques: Object.keys(donnees) };
  }

  /**
   * Proposer à la base du personnel les corrections d'une ligne (17/11/2026) : lieu de service, date
   * de prise de service, département, matricule. La fiche ne change PAS : la proposition part au
   * contrôle des modifications, avec sa source ; la base n'est modifiée que si le contrôle valide.
   */
  async proposer(
    u: UtilisateurConnecte,
    ligneId: number,
    opts: { infos?: string[]; remplacer?: boolean } = {},
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const l = await repo.findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    const r = await this.proposerLignes(
      u,
      await this.rapportAvecDep(l.rapportId),
      [l],
      opts,
    );
    if (r.erreurs.length) throw new BadRequestException(r.erreurs[0].message);
    await this.confirmerTraitees(u, [l]);
    return { ok: true };
  }

  private async rapportAvecDep(id: number) {
    const [r] = await this.ds.query<
      (RapportPersonnel & { departement: string | null })[]
    >(
      `SELECT r.*, d.nom AS departement FROM rapport_personnel r
         LEFT JOIN departement d ON d.id = r."departementId" WHERE r.id = $1`,
      [id],
    );
    if (!r) throw new NotFoundException('Rapport introuvable.');
    return r;
  }

  /**
   * Proposer à la base du personnel (contrôle des modifications) ce que le rapport apporte :
   * - les corrections de la liste Banque mondiale (lieu de service, prise de service, département,
   *   matricule ; la date de naissance seulement si la fiche n'en a pas, DG 18/11/2026) ;
   * - les autres informations du bottin (genre, téléphone, situation, enfants, fonction, diplômes,
   *   échelon…) : celles qui manquent à la fiche, ou aussi celles qui diffèrent si `remplacer`
   *   (le rapport 2025-2026 est plus récent que nos bases de 2022-2024, DG 18/11/2026).
   * Une valeur refusée par la fiche (téléphone mal écrit…) est laissée de côté, pas toute la ligne.
   * Une fiche seulement « probable » n'est pas touchée tant qu'on ne l'a pas confirmée.
   */
  private async proposerLignes(
    u: UtilisateurConnecte,
    rapport: RapportPersonnel & { departement: string | null },
    lignes: LigneRapportPersonnel[],
    opts: { rubriques?: string[]; infos?: string[]; remplacer?: boolean } = {},
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const erreurs: { ligneId: number; nom: string; message: string }[] = [];
    let faits = 0;
    const c = this.recensement.config.get();
    const deps = new Map(
      (
        await this.ds.query<{ nom: string; code: string }[]>(
          `SELECT nom, code FROM departement`,
        )
      ).map((d) => [d.nom, d.code]),
    );
    const enCours = new Set(
      (
        await this.ds.query<{ id: number }[]>(
          `SELECT id FROM modification_recensement WHERE id = ANY($1) AND etat = 'A_CONTROLER'`,
          [lignes.map((l) => l.propositionId).filter((x): x is number => !!x)],
        )
      ).map((x) => x.id),
    );
    const fiches = await this.fichesDe(lignes.filter((l) => l.agentId));
    const rubriques = opts.rubriques ?? [
      ...RUBRIQUES_PROPOSABLES,
      'DATE_NAISSANCE',
    ];
    const infos = opts.infos ?? Object.keys(INFOS_BOTTIN);
    for (const l of lignes) {
      const erreur = (message: string) =>
        erreurs.push({ ligneId: l.id, nom: l.nomComplet, message });
      if (!l.agentId) {
        erreur('Pas de fiche dans la base du personnel.');
        continue;
      }
      if (l.resultat === 'PROBABLE' && !l.decision) {
        erreur(
          'Fiche seulement probable : confirmez d’abord que c’est la bonne personne.',
        );
        continue;
      }
      if (l.propositionId && enCours.has(l.propositionId)) {
        erreur('Déjà proposée : en attente du contrôle des modifications.');
        continue;
      }
      const fiche = fiches.get(`P${l.agentId}`);
      if (!fiche) {
        erreur('Fiche introuvable dans la base du personnel.');
        continue;
      }
      const donnees: Record<string, unknown> = {};
      // 1. Les corrections de la liste Banque mondiale
      for (const k of RUBRIQUES_PROPOSABLES) {
        if (!rubriques.includes(k)) continue;
        const v = l.applique?.[k]?.apres;
        if (v === undefined || v === null || v === '') continue;
        // L'année seule ne va pas dans une fiche (date complète exigée) : gardée dans la liste seulement
        if (k === 'DATE_PRISE_SERVICE' && /^\d{4}$/.test(enTexte(v))) continue;
        donnees[k] =
          k === 'DEPARTEMENT' ? (deps.get(enTexte(v)) ?? '') : enTexte(v);
      }
      const naissance = l.applique?.DATE_NAISSANCE?.apres;
      if (
        rubriques.includes('DATE_NAISSANCE') &&
        naissance &&
        /^\d{4}-\d{2}-\d{2}$/.test(enTexte(naissance)) &&
        !fiche.dateNaissance
      )
        donnees.DATE_NAISSANCE = enTexte(naissance);
      // 2. Les autres informations du bottin
      const x = this.infosDeLigne(l, fiche);
      for (const k of infos) {
        if (!(k in x.valeursInfos)) continue;
        if (
          x.infosNouvelles.includes(k) ||
          (opts.remplacer && x.infosDifferentes.includes(k))
        )
          donnees[k] = x.valeursInfos[k];
      }
      // Une valeur refusée par la fiche est laissée de côté ; une valeur déjà dans la fiche aussi
      for (const [k, v] of Object.entries(donnees)) {
        const ch = c.champs.find((y) => y.code === k);
        const lu = ch
          ? lireValeur(ch, v)
          : { erreur: 'inconnue', valeur: null };
        if (
          lu.erreur ||
          JSON.stringify(lu.valeur ?? null) ===
            JSON.stringify(fiche.brutes[k] ?? null)
        )
          delete donnees[k];
      }
      if (!Object.keys(donnees).length) {
        erreur(
          'Rien de nouveau à proposer : la fiche a déjà ce que donne le rapport (ou corrigez d’abord la liste).',
        );
        continue;
      }
      const source =
        `Rapport de fin d’année ${rapport.anneeScolaire || ''} de la DDEPPSA ${rapport.departement ?? ''} (fichier « ${rapport.nomFichier} », n° ${l.numero ?? l.ordre})`
          .replace(/\s+/g, ' ')
          .trim();
      try {
        const p = await this.recensement.proposer(
          u,
          l.agentId,
          donnees,
          source,
        );
        await repo.update(l.id, { propositionId: p.id });
        l.propositionId = p.id;
        faits++;
      } catch (e) {
        erreur((e as Error).message);
      }
    }
    return { faits, erreurs };
  }

  /** Garder dans la liste Banque mondiale une personne absente de nos bases (statut du rapport, ou choisi). */
  async ajouter(
    u: UtilisateurConnecte,
    ligneId: number,
    statutChoisi?: string,
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const l = await repo.findOne({ where: { id: ligneId } });
    if (!l) throw new NotFoundException('Ligne introuvable.');
    const r = await this.garderLignes(u, [l], statutChoisi);
    if (r.erreurs.length) throw new BadRequestException(r.erreurs[0].message);
    return { ok: true };
  }

  /**
   * Garder des personnes dans la liste Banque mondiale : la ligne est marquée « gardée » (avec son
   * statut) ; AUCUNE fiche n'est créée dans nos bases. Elle figure dans l'export.
   */
  private async garderLignes(
    u: UtilisateurConnecte,
    lignes: LigneRapportPersonnel[],
    statutChoisi?: string,
  ) {
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const erreurs: { ligneId: number; nom: string; message: string }[] = [];
    let faits = 0;
    if (statutChoisi && !(statutChoisi in STATUTS))
      throw new BadRequestException('Statut inconnu.');
    for (const l of lignes) {
      if (l.agentId || l.volontaireId) {
        erreurs.push({
          ligneId: l.id,
          nom: l.nomComplet,
          message: 'A déjà une fiche dans nos bases : confirmez-la plutôt.',
        });
        continue;
      }
      if (l.decision === 'AJOUTE') continue;
      await repo.update(l.id, {
        statut: statutChoisi ?? l.statut,
        methode: 'AJOUT',
        decision: 'AJOUTE',
        decidePar: u.nom,
        decideLe: new Date(),
        resultat: 'ABSENT',
        ecarts: [],
        candidats: [],
      });
      faits++;
      await this.journal.log(
        u,
        'RAPPORT_DDEPPSA_GARDE',
        'ligne_rapport_personnel',
        l.id,
        {
          rapportId: l.rapportId,
        },
      );
    }
    return { faits, erreurs };
  }

  /**
   * Agir sur plusieurs lignes d'un coup (cochées à l'écran) :
   * - CONFIRMER : la fiche trouvée est la bonne ;
   * - AJOUTER : garder dans la liste Banque mondiale les personnes absentes de nos bases ;
   * - PROPOSER : proposer les corrections au contrôle des modifications (la fiche ne change pas) ;
   * - ABSENT : déclarer absentes.
   * La base n'est lue qu'une fois ; le rapport est rapproché à la fin.
   */
  /** Les actions en série en cours, par rapport : une seule à la fois (deux clics, deux onglets). */
  private readonly lotsEnCours = new Map<
    number,
    { action: string; par: string; depuis: Date }
  >();

  /**
   * Une action en série, une seule à la fois par rapport (19/11/2026 : un deuxième clic pendant la
   * première renvoyait des centaines de « déjà proposée »). Le résultat sépare ce qui a été fait, les
   * personnes laissées de côté pour une raison normale (déjà proposée, fiche probable…) regroupées
   * par raison, et les vraies erreurs.
   */
  async lot(
    u: UtilisateurConnecte,
    rapportId: number,
    action: string,
    ids: number[],
    options: {
      rubriques?: string[];
      infos?: string[];
      remplacer?: boolean;
      proposer?: boolean;
      structures?: Record<string, number>;
    } = {},
  ) {
    const deja = this.lotsEnCours.get(rapportId);
    if (deja)
      throw new ConflictException(
        `Une action en série est déjà en cours sur ce rapport (lancée par ${deja.par} à ${deja.depuis.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Brazzaville' })}) : attendez qu’elle se termine, la liste se mettra à jour toute seule.`,
      );
    this.lotsEnCours.set(rapportId, { action, par: u.nom, depuis: new Date() });
    try {
      const r = await this.lotSansVerrou(u, rapportId, action, ids, options);
      // Les raisons normales de ne rien faire ne sont pas des erreurs : regroupées, avec les noms
      const NORMALES = [
        'Déjà proposée',
        'Déjà ajoutée',
        'Fiche seulement probable',
        'Pas de fiche dans la base du personnel',
        'Rien de nouveau',
        'A déjà une fiche',
        'Type d’agent non écrit',
        'Déjà à sa place',
        'Pas de structure choisie',
        'Rien de sûr à prendre',
        'Fiche dans la base des retraits',
      ];
      const ignorees = new Map<
        string,
        { motif: string; n: number; noms: string[]; ligneIds: number[] }
      >();
      const erreurs: typeof r.erreurs = [];
      for (const e of r.erreurs) {
        if (!NORMALES.some((m) => e.message.startsWith(m))) {
          erreurs.push(e);
          continue;
        }
        const g = ignorees.get(e.message) ?? {
          motif: e.message,
          n: 0,
          noms: [],
          ligneIds: [],
        };
        g.n++;
        if (g.noms.length < 200) g.noms.push(e.nom);
        g.ligneIds.push(e.ligneId);
        ignorees.set(e.message, g);
      }
      return {
        ...r,
        erreurs,
        ignorees: [...ignorees.values()].sort((a, b) => b.n - a.n),
      };
    } finally {
      this.lotsEnCours.delete(rapportId);
    }
  }

  /** Recalculer tout le rapport : pas pendant une action en série (elle écrit les mêmes lignes). */
  async recalculer(u: UtilisateurConnecte, rapportId: number) {
    const deja = this.lotsEnCours.get(rapportId);
    if (deja)
      throw new ConflictException(
        'Une action en série est en cours sur ce rapport : recalculez quand elle sera terminée.',
      );
    this.lotsEnCours.set(rapportId, {
      action: 'RECALCULER',
      par: u.nom,
      depuis: new Date(),
    });
    try {
      return await this.rapprocher(rapportId);
    } finally {
      this.lotsEnCours.delete(rapportId);
    }
  }

  private async lotSansVerrou(
    u: UtilisateurConnecte,
    rapportId: number,
    action: string,
    ids: number[],
    options: {
      rubriques?: string[];
      infos?: string[];
      remplacer?: boolean;
      proposer?: boolean;
      structures?: Record<string, number>;
    } = {},
  ) {
    if (
      ![
        'PLACER',
        'METTRE_A_JOUR',
        'CONFIRMER',
        'AJOUTER',
        'ABSENT',
        'ANNULER',
        'PROPOSER',
        'PROPOSER_AJOUT',
        'COMPLETER_LISTE',
        'PRENDRE_RAPPORT',
      ].includes(action)
    )
      throw new BadRequestException('Action inconnue.');
    const uniques = [...new Set(ids.filter((x) => Number.isInteger(x)))];
    if (!uniques.length)
      throw new BadRequestException('Cochez au moins une personne.');
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const lignes = (await repo.find({ where: { rapportId } })).filter((l) =>
      uniques.includes(l.id),
    );
    let faits = 0;
    let proposees = 0;
    let confirmees = 0;
    const erreurs: { ligneId: number; nom: string; message: string }[] = [];
    const maintenant = new Date();
    if (action === 'CONFIRMER') {
      const a = lignes.filter(
        (l) => (l.agentId || l.volontaireId) && !l.decision,
      );
      if (a.length)
        await repo.update(
          a.map((l) => l.id),
          { decision: 'CONFIRME', decidePar: u.nom, decideLe: maintenant },
        );
      faits = a.length;
    } else if (action === 'ANNULER') {
      // La ligne revient « à traiter » (une fiche créée avant le volet Banque mondiale reste)
      const a = lignes.filter(
        (l) => l.decision && !(l.decision === 'AJOUTE' && l.agentId),
      );
      if (a.length)
        await repo.update(
          a.map((l) => l.id),
          { decision: null, decidePar: null, decideLe: null },
        );
      faits = a.length;
    } else if (action === 'ABSENT') {
      const a = lignes.filter((l) => !(l.decision === 'AJOUTE' && l.agentId));
      if (a.length)
        await repo.update(
          a.map((l) => l.id),
          {
            decision: 'ABSENT',
            decidePar: u.nom,
            decideLe: maintenant,
            agentId: null,
            volontaireId: null,
            resultat: 'ABSENT',
            methode: null,
            ecarts: [],
          },
        );
      faits = a.length;
    } else if (action === 'COMPLETER_LISTE') {
      faits = await this.completerListe(u, lignes);
    } else if (action === 'PRENDRE_RAPPORT') {
      const rubriques = (options.rubriques ?? []).filter((k) =>
        (RUBRIQUES_PRENDRE as readonly string[]).includes(k),
      );
      const infos = (options.infos ?? []).filter((k) => k in INFOS_BOTTIN);
      if (!rubriques.length && !(options.proposer && infos.length))
        throw new BadRequestException(
          'Cochez au moins une rubrique à prendre du rapport.',
        );
      faits = rubriques.length
        ? await this.prendreRapport(u, lignes, rubriques, !!options.remplacer)
        : 0;
      // La case « proposer aussi à nos bases » : les fiches du personnel, par le contrôle des modifications
      if (options.proposer) {
        const r = await this.proposerLignes(
          u,
          await this.rapportAvecDep(rapportId),
          lignes.filter((l) => l.agentId),
          { rubriques, infos, remplacer: !!options.remplacer },
        );
        proposees = r.faits;
        // « Rien de nouveau » n'est pas une erreur ici : la fiche a déjà tout
        erreurs.push(
          ...r.erreurs.filter((e) => !e.message.startsWith('Rien de nouveau')),
        );
      }
      confirmees = await this.confirmerTraitees(u, lignes);
    } else if (action === 'METTRE_A_JOUR') {
      const r = await this.mettreAJourLignes(
        u,
        await this.rapportAvecDep(rapportId),
        lignes,
      );
      faits = r.faits;
      erreurs.push(...r.erreurs);
      confirmees = await this.confirmerTraitees(u, lignes);
    } else if (action === 'PLACER') {
      const r = await this.placerLignes(
        u,
        await this.rapportAvecDep(rapportId),
        lignes,
        options.structures ?? {},
      );
      faits = r.faits;
      erreurs.push(...r.erreurs);
      confirmees = await this.confirmerTraitees(u, lignes);
    } else if (action === 'PROPOSER_AJOUT') {
      const r = await this.propositions.proposerAgents(u, lignes);
      faits = r.faits;
      erreurs.push(...r.erreurs);
    } else if (action === 'PROPOSER') {
      const r = await this.proposerLignes(
        u,
        await this.rapportAvecDep(rapportId),
        lignes,
        {
          infos: options.infos?.filter((k) => k in INFOS_BOTTIN),
          remplacer: !!options.remplacer,
        },
      );
      faits = r.faits;
      erreurs.push(...r.erreurs);
      confirmees = await this.confirmerTraitees(u, lignes);
    } else {
      const r = await this.garderLignes(u, lignes);
      faits = r.faits;
      erreurs.push(...r.erreurs);
    }
    await this.journal.log(
      u,
      'RAPPORT_DDEPPSA_LOT',
      'rapport_personnel',
      rapportId,
      {
        action,
        lignes: uniques.length,
        faits,
        proposees,
        confirmees,
        erreurs: erreurs.length,
        ...(action === 'PRENDRE_RAPPORT' || action === 'PLACER'
          ? { options }
          : {}),
      },
    );
    // Confirmer ou déclarer absent ne change pas la recherche : seules les fiches touchées sont refaites
    if (
      action === 'ANNULER' ||
      action === 'COMPLETER_LISTE' ||
      action === 'PRENDRE_RAPPORT'
    )
      await this.rapprocher(rapportId, uniques);
    return { faits, proposees, confirmees, erreurs };
  }

  /* ------------------- Placement dans la structure écrite dans le fichier ------------------- */

  /** Le placement ne vaut que pour un état importé dans « États nominatifs (ajouter, mettre à jour, placer) ». */
  private pourPlacer(rapport: RapportPersonnel) {
    if (rapport.usage !== 'PLACEMENT')
      throw new BadRequestException(
        'Cet état a été importé pour la Banque mondiale : pour la base du personnel, importez-le dans Base du personnel › États nominatifs (ajouter, mettre à jour, placer).',
      );
  }

  /**
   * Les structures du département du rapport (DDEPPSA, inspections, écoles), pour placer le
   * personnel là où l'état nominatif le dit (29/11/2026, Pointe-Noire).
   */
  private async structuresDe(departementId: number) {
    return this.ds.query<
      {
        id: number;
        nom: string;
        sigle: string;
        type: string;
        cycle: string | null;
        departementId: number | null;
        anciensNoms: string[] | null;
        parent: string | null;
      }[]
    >(
      `SELECT s.id, s.nom, coalesce(s.sigle, '') AS sigle, s.type, s.cycle, s."departementId", s."anciensNoms",
              p.nom AS parent
         FROM structure s LEFT JOIN structure p ON p.id = s."parentId"
        WHERE s."departementId" = $1 AND s.actif AND s.type IN ('DDEPPSA', 'INSPECTION', 'ETABLISSEMENT')
        ORDER BY s.type, s.nom`,
      [departementId],
    );
  }

  /**
   * La structure de l'organigramme de chaque lieu de service écrit (un groupe par lieu) : SÛRE, PROBABLE
   * (nom proche, nettement devant les autres) ou À CHOISIR ; et la structure actuelle des fiches.
   */
  private async lieuxDe(dep: number, lignes: LigneRapportPersonnel[]) {
    const structures = await this.structuresDe(dep);
    const index = new IndexStructures(structures);
    const plat = (s: unknown) =>
      normaliser(s)
        .replace(/[^A-Z0-9]+/g, ' ')
        .trim();
    const parNom = new Map<string, typeof structures>();
    for (const s of structures)
      for (const n of [s.nom, ...(s.anciensNoms ?? [])]) {
        const k = plat(n);
        parNom.set(k, [...(parNom.get(k) ?? []), s]);
      }
    const cles = structures
      .filter((s) => s.type === 'ETABLISSEMENT')
      .map((s) => ({ s, cle: cleEcole(s.nom) }))
      .map((x) => ({ ...x, p: paires(x.cle) }));
    // La structure de chaque fiche aujourd'hui (pour dire qui est déjà à sa place)
    const agentIds = lignes
      .map((l) => l.agentId)
      .filter((x): x is number => !!x);
    const ou = new Map(
      (agentIds.length
        ? await this.ds.query<{ id: number; s: number | null }[]>(
            `SELECT id, "structureId" AS s FROM agent_recense WHERE id = ANY($1)`,
            [agentIds],
          )
        : []
      ).map((x) => [x.id, x.s]),
    );
    const groupes = new Map<string, LigneRapportPersonnel[]>();
    for (const l of lignes) {
      const k = l.ecole?.trim() ?? '';
      groupes.set(k, [...(groupes.get(k) ?? []), l]);
    }
    const lieux = [...groupes.entries()].map(([lieu, ls]) => {
      const cycles = ls.map((l) => l.cycle).filter(Boolean);
      const cycle =
        cycles.sort(
          (a, b) =>
            cycles.filter((x) => x === b).length -
            cycles.filter((x) => x === a).length,
        )[0] ?? null;
      let etat: 'SURE' | 'PROBABLE' | 'A_CHOISIR' = 'A_CHOISIR';
      let structureId: number | null = null;
      let candidats: {
        id: number;
        nom: string;
        parent: string | null;
        r: number;
      }[] = [];
      if (lieu) {
        const memeNom = parNom.get(plat(lieu)) ?? [];
        const trouve =
          memeNom.length === 1 ? memeNom[0] : index.trouver(lieu, dep, cycle);
        if (trouve) {
          etat = 'SURE';
          structureId = trouve.id;
        } else {
          const cle = cleEcole(lieu);
          const p = paires(cle);
          candidats = cles
            .filter((x) => !cycle || !x.s.cycle || x.s.cycle === cycle)
            .map((x) => ({
              id: x.s.id,
              nom: x.s.nom,
              parent: x.s.parent,
              r: +ressemblance(cle, x.cle, p, x.p).toFixed(2),
            }))
            .filter((x) => x.r >= 0.6)
            .sort((a, b) => b.r - a.r)
            .slice(0, 4);
          // Un nom proche nettement devant les autres : proposé (à vérifier) ; deux écoles aussi
          // proches (doublon de l'organigramme, « A » / « B »…) : rien n'est choisi d'office
          if (
            candidats.length === 1 ||
            (candidats.length > 1 && candidats[0].r - candidats[1].r >= 0.1)
          ) {
            etat = 'PROBABLE';
            structureId = candidats[0].id;
          }
        }
      }
      return {
        lieu,
        cycle,
        lignes: ls.length,
        avecFiche: ls.filter((l) => l.agentId).length,
        // La structure actuelle de chaque fiche, pour compter celles déjà à leur place
        fiches: ls
          .filter((l) => l.agentId)
          .map((l) => ou.get(l.agentId!) ?? null),
        etat,
        structureId,
        candidats,
      };
    });
    return { lieux, structures };
  }

  /**
   * Où placer les personnes cochées : un groupe par lieu de service écrit dans le fichier, avec la
   * structure de l'organigramme qui lui correspond — SÛRE (même nom, ou une seule structure de cette
   * nature et de ce nom dans le département), PROBABLE (nom proche : à vérifier), ou à choisir. La
   * personne qui place peut changer chaque choix avant de lancer.
   */
  async placement(rapportId: number, ids?: number[]) {
    const rapport = await this.rapportAvecDep(rapportId);
    this.pourPlacer(rapport);
    if (!rapport.departementId)
      throw new BadRequestException(
        'La DDEPPSA de ce rapport n’est pas connue : impossible de chercher ses structures.',
      );
    const toutes = await this.ds
      .getRepository(LigneRapportPersonnel)
      .find({ where: { rapportId } });
    const lignes = ids?.length
      ? toutes.filter((l) => ids.includes(l.id))
      : toutes;
    const { lieux, structures } = await this.lieuxDe(
      rapport.departementId,
      lignes,
    );
    const ORDRE = { A_CHOISIR: 0, PROBABLE: 1, SURE: 2 };
    lieux.sort(
      (a, b) =>
        ORDRE[a.etat] - ORDRE[b.etat] || a.lieu.localeCompare(b.lieu, 'fr'),
    );
    return {
      departement: rapport.departement,
      lieux,
      structures: structures.map((s) => ({
        id: s.id,
        nom: s.nom,
        type: s.type,
        cycle: s.cycle,
        parent: s.parent,
      })),
    };
  }

  /**
   * Placer les personnes cochées dans la structure choisie pour leur lieu de service écrit : pour
   * chaque fiche du personnel, une PROPOSITION part au contrôle des modifications (la fiche ne change
   * que s'il valide ; volet Banque mondiale, DG 17/11/2026). Une fiche déjà à sa place, seulement
   * probable, ou déjà en attente d'un placement est laissée de côté.
   */
  private async placerLignes(
    u: UtilisateurConnecte,
    rapport: RapportPersonnel & { departement: string | null },
    lignes: LigneRapportPersonnel[],
    choix: Record<string, number>,
  ) {
    const erreurs: { ligneId: number; nom: string; message: string }[] = [];
    let faits = 0;
    this.pourPlacer(rapport);
    if (!rapport.departementId)
      throw new BadRequestException(
        'La DDEPPSA de ce rapport n’est pas connue : impossible de placer.',
      );
    const permises = new Set(
      (await this.structuresDe(rapport.departementId)).map((s) => s.id),
    );
    for (const l of lignes) {
      const erreur = (message: string) =>
        erreurs.push({ ligneId: l.id, nom: l.nomComplet, message });
      if (!l.agentId) {
        erreur('Pas de fiche dans la base du personnel.');
        continue;
      }
      if (l.resultat === 'PROBABLE' && !l.decision) {
        erreur(
          'Fiche seulement probable : confirmez d’abord que c’est la bonne personne.',
        );
        continue;
      }
      const lieu = l.ecole?.trim() ?? '';
      const sid = choix[lieu];
      if (!sid) {
        erreur(
          `Pas de structure choisie pour « ${lieu || 'lieu non écrit'} ».`,
        );
        continue;
      }
      if (!permises.has(sid)) {
        erreur(
          'Structure hors du département du rapport : choisissez-en une de la DDEPPSA.',
        );
        continue;
      }
      const source =
        `État nominatif ${rapport.anneeScolaire || ''} de la DDEPPSA ${rapport.departement ?? ''} (fichier « ${rapport.nomFichier} », n° ${l.numero ?? l.ordre}) : « ${lieu} »`
          .replace(/\s+/g, ' ')
          .trim();
      try {
        await this.recensement.proposerStructure(u, l.agentId, sid, source);
        faits++;
      } catch (e) {
        erreur((e as Error).message);
      }
    }
    return { faits, erreurs };
  }

  /**
   * Prendre le rapport ou proposer à la base, c'est reconnaître la fiche trouvée : les lignes encore
   * à traiter qui ont une fiche passent « confirmées » (« Déjà décidées »). Une fiche seulement
   * probable reste à traiter : quelqu'un doit d'abord dire que c'est la bonne personne.
   */
  private async confirmerTraitees(
    u: UtilisateurConnecte,
    lignes: LigneRapportPersonnel[],
  ) {
    const a = lignes.filter(
      (l) =>
        (l.agentId || l.volontaireId) &&
        !l.decision &&
        l.resultat !== 'PROBABLE',
    );
    if (!a.length) return 0;
    const maintenant = new Date();
    await this.ds.getRepository(LigneRapportPersonnel).update(
      a.map((l) => l.id),
      { decision: 'CONFIRME', decidePar: u.nom, decideLe: maintenant },
    );
    for (const l of a)
      Object.assign(l, {
        decision: 'CONFIRME',
        decidePar: u.nom,
        decideLe: maintenant,
      });
    return a.length;
  }

  /**
   * Compléter la liste Banque mondiale en série (18/11/2026) : pour chaque ligne cochée qui a une
   * fiche, les rubriques VIDES dans nos bases prennent la valeur du rapport (lieu de service,
   * matricule, date de naissance, date de prise de service — l'année seule si c'est tout ce que
   * donne le rapport —, département). Une valeur déjà dans nos bases n'est jamais remplacée, le nom
   * jamais touché, une correction déjà faite à la main gardée. Nos bases ne changent pas.
   */
  private completerListe(
    u: UtilisateurConnecte,
    lignes: LigneRapportPersonnel[],
  ) {
    return this.prendreRapport(u, lignes, [...RUBRIQUES_PRENDRE], false);
  }

  /**
   * Prendre le rapport dans la liste Banque mondiale, en série (DG, 18/11/2026 : le rapport 2025-2026
   * est plus récent que nos bases, il ne doit pas perdre d'office) : pour les rubriques choisies, la
   * valeur du rapport va dans la liste quand nos bases n'en ont pas, et aussi, si `remplacer`, quand
   * nos bases en ont une autre. Jamais le nom ; une correction déjà faite à la main est gardée ; une
   * date réduite à l'année ne remplace pas une date complète. Nos bases ne changent pas.
   */
  private async prendreRapport(
    u: UtilisateurConnecte,
    lignes: LigneRapportPersonnel[],
    rubriques: string[],
    remplacer: boolean,
  ) {
    const avecFiche = lignes.filter((l) => l.agentId || l.volontaireId);
    if (!avecFiche.length) return 0;
    const fiches = await this.fichesDe(avecFiche);
    const rapport = await this.rapportAvecDep(avecFiche[0].rapportId);
    const repo = this.ds.getRepository(LigneRapportPersonnel);
    const vide = (v: unknown) =>
      v === undefined || v === null || enTexte(v).trim() === '';
    const date = (v: string | null) => {
      if (!v) return null;
      const n = naissanceDe(v);
      return n.date ?? (n.annee ? String(n.annee) : null);
    };
    const pareil = (k: string, a: unknown, b: unknown) =>
      k === 'MATRICULE_SOLDE'
        ? codeMatricule(a) === codeMatricule(b)
        : k.startsWith('DATE')
          ? String(a).slice(0, 10) === String(b).slice(0, 10)
          : normaliser(a)
              .replace(/[^A-Z0-9]+/g, ' ')
              .trim() ===
            normaliser(b)
              .replace(/[^A-Z0-9]+/g, ' ')
              .trim();
    let faits = 0;
    const maintenant = new Date();
    for (const l of avecFiche) {
      const f = fiches.get(l.agentId ? `P${l.agentId}` : `V${l.volontaireId}`);
      if (!f) continue;
      const proposees: Record<string, [unknown, string | null]> = {
        LIEU_SERVICE: [f.lieu, l.ecole?.trim() || null],
        MATRICULE_SOLDE: [
          f.type === 'PERSONNEL' ? f.matricule : 'registre',
          l.matricule?.replace(/\s+/g, '') || null,
        ],
        DATE_NAISSANCE: [
          f.dateNaissance,
          l.dateNaissance ??
            (l.anneeNaissance ? String(l.anneeNaissance) : null),
        ],
        DATE_PRISE_SERVICE: [f.priseService, date(l.priseService)],
        DEPARTEMENT: [f.departement, rapport.departement],
      };
      const ajout: Record<string, { avant: unknown; apres: string }> = {};
      for (const [k, [base, rap]] of Object.entries(proposees)) {
        if (!rubriques.includes(k) || vide(rap) || l.applique?.[k]) continue;
        if (k === 'MATRICULE_SOLDE' && f.type !== 'PERSONNEL') continue;
        if (!vide(base)) {
          if (!remplacer || pareil(k, base, rap)) continue;
          if (k.startsWith('DATE') && /^\d{4}$/.test(String(rap))) continue;
        }
        ajout[k] = { avant: vide(base) ? null : base, apres: String(rap) };
      }
      if (!Object.keys(ajout).length) continue;
      l.applique = { ...(l.applique ?? {}), ...ajout };
      l.appliquePar = u.nom;
      l.appliqueLe = maintenant;
      // Seulement ces trois colonnes : une décision prise entre-temps sur la ligne n'est pas écrasée
      await repo.update(l.id, {
        applique: l.applique as never,
        appliquePar: l.appliquePar,
        appliqueLe: l.appliqueLe,
      });
      faits++;
    }
    return faits;
  }

  async supprimer(u: UtilisateurConnecte, id: number) {
    const r = await this.ds
      .getRepository(RapportPersonnel)
      .findOne({ where: { id } });
    if (!r) throw new NotFoundException('Rapport introuvable.');
    await this.ds.transaction(async (em) => {
      await em.getRepository(LigneRapportPersonnel).delete({ rapportId: id });
      await em.getRepository(RapportPersonnel).delete(id);
    });
    await this.journal.log(
      u,
      'RAPPORT_DDEPPSA_SUPPRIME',
      'rapport_personnel',
      id,
      {
        fichier: r.nomFichier,
      },
    );
    return { ok: true };
  }

  /* ----------------------------------- Excel ----------------------------------- */

  /**
   * L'export demandé (DG, 17/11/2026) : une ligne par personne, une seule valeur par colonne — nom,
   * lieu de service, date de naissance, matricule, date de prise de service, département, statut.
   * La valeur retenue : la correction faite dans la liste Banque mondiale, sinon celle de nos bases
   * quand la personne y a une fiche, sinon celle du rapport. La même personne sur plusieurs listes du
   * rapport (directeur et enseignant) n'a qu'une ligne.
   */
  async excel(id: number, demandees?: string[]) {
    const { rapport, lignes } = await this.detail(id);
    const SECTEURS: Record<string, string> = {
      PUBLIC: 'Public',
      CONVENTIONNE: 'Conventionné',
      PRIVE: 'Privé',
    };
    const STATUT_TITRE: Record<string, string> = {
      FONCTIONNAIRE: 'Fonctionnaire',
      CONTRACTUEL: 'Contractuel',
      VOLONTAIRE: 'Volontaire',
      COMMUNAUTAIRE: 'Communautaire',
    };
    const ou = (...v: (string | number | null | undefined)[]) =>
      v.find((x) => x !== null && x !== undefined && String(x).trim() !== '') ??
      '';
    // Une personne = une fiche (personnel ou registre) ; sans fiche : son nom et son année
    const vues = new Set<string>();
    const personnes = lignes.filter((l) => {
      const k = l.agentId
        ? `P${l.agentId}`
        : l.volontaireId
          ? `V${l.volontaireId}`
          : `R${l.nomNormalise}|${l.anneeNaissance ?? ''}`;
      if (vues.has(k)) return false;
      vues.add(k);
      return true;
    });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIGRHAS-MEPPSA';
    const ws = wb.addWorksheet('Personnel', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
    });
    const VERT = 'FF00692F';
    const bord = { style: 'thin' as const, color: { argb: 'FFD4D4D8' } };
    const cadre = { top: bord, left: bord, bottom: bord, right: bord };
    // Les colonnes choisies à l'export (18/11/2026) ; sans choix, les 9 colonnes habituelles
    type L = (typeof personnes)[number];
    const brut = (l: L, ...noms: string[]) => {
      const d = l.donnees ?? {};
      const k = Object.keys(d).find((x) =>
        noms.some((n) => x.trim().toLowerCase() === n.toLowerCase()),
      );
      return k ? d[k] : '';
    };
    const corr = (l: L, k: string) => {
      const v = l.applique?.[k]?.apres;
      return v === undefined || v === null ? null : enTexte(v);
    };
    const CATALOGUE: Record<
      string,
      [string, number, (l: L, i: number) => string | number]
    > = {
      NUMERO: ['N°', 6, (_l, i) => i + 1],
      NOM: [
        'Noms et prénoms',
        34,
        (l) => ou(corr(l, 'NOMS_PRENOMS'), l.base?.nom, l.nomComplet),
      ],
      LIEU: [
        'Lieu de service',
        32,
        (l) => ou(corr(l, 'LIEU_SERVICE'), l.base?.lieu, l.ecole),
      ],
      NAISSANCE: [
        'Date de naissance',
        13,
        (l) =>
          ou(
            dateFr(corr(l, 'DATE_NAISSANCE')),
            dateFr(l.base?.dateNaissance),
            l.dateNaissance ? dateFr(l.dateNaissance) : l.anneeNaissance,
          ),
      ],
      MATRICULE: [
        'Matricule',
        12,
        (l) => ou(corr(l, 'MATRICULE_SOLDE'), l.base?.matricule, l.matricule),
      ],
      PRISE_SERVICE: [
        'Date de prise de service',
        14,
        (l) =>
          ou(
            dateFr(corr(l, 'DATE_PRISE_SERVICE')),
            dateFr(l.base?.priseService),
            l.priseService,
          ),
      ],
      DEPARTEMENT: [
        'Département',
        14,
        (l) =>
          ou(corr(l, 'DEPARTEMENT'), l.base?.departement, rapport.departement),
      ],
      STATUT: [
        'Statut',
        15,
        (l) =>
          ou(
            l.base ? STATUT_TITRE[l.base.statut] : null,
            l.statut ? STATUT_TITRE[l.statut] : null,
          ),
      ],
      SECTEUR: ['Secteur', 13, (l) => SECTEURS[l.secteur ?? ''] ?? ''],
      GENRE: ['Genre', 7, (l) => ou(brut(l, 'Genre', 'Sexe', 'G'))],
      FONCTION: ['Fonction', 16, (l) => ou(l.fonction)],
      GRADE: [
        'Grade / échelon',
        12,
        (l) => ou(brut(l, 'G/E', 'Grade', 'Grade et échelon')),
      ],
      DIPLOME_ACAD: [
        'Diplôme académique',
        12,
        (l) => ou(brut(l, 'Acad', 'Acad.', 'Diplôme Acad.')),
      ],
      DIPLOME_PROF: [
        'Diplôme professionnel',
        12,
        (l) => ou(brut(l, 'Prof', 'Prof.', 'Diplôme Prof.')),
      ],
      RECRUTEMENT: [
        'Année de recrutement',
        12,
        (l) => ou(brut(l, 'Recr', 'Recrut', 'Date de recrutement')),
      ],
      INSPECTION: ['Inspection', 18, (l) => ou(brut(l, 'Inspection'))],
      CYCLE: [
        'Cycle',
        12,
        (l) =>
          ou(
            l.cycle ? l.cycle.charAt(0) + l.cycle.slice(1).toLowerCase() : null,
          ),
      ],
      RUBRIQUE: [
        'Personnel (administratif / enseignant)',
        14,
        (l) =>
          ou(
            l.rubrique
              ? l.rubrique.charAt(0) + l.rubrique.slice(1).toLowerCase()
              : null,
          ),
      ],
      NUMERO_RAPPORT: ['N° dans le rapport', 9, (l) => ou(l.numero)],
      RESULTAT: [
        'Résultat du rapprochement',
        16,
        (l) => ou(RESULTATS[l.resultat]),
      ],
      TELEPHONE: [
        'Téléphone',
        14,
        (l) =>
          ou(
            brut(
              l,
              'Téléphone',
              'Telephone',
              'Tél',
              'Tel',
              'Tél.',
              'Contact',
              'N° de téléphone',
            ),
          ),
      ],
      DECISION: [
        'Décision',
        18,
        (l) => ou(l.decision ? DECISIONS[l.decision] : 'À traiter'),
      ],
    };
    const cles = (demandees ?? []).filter((k) => k in CATALOGUE);
    const choisies = cles.length
      ? cles
      : [
          'NUMERO',
          'NOM',
          'LIEU',
          'NAISSANCE',
          'MATRICULE',
          'PRISE_SERVICE',
          'DEPARTEMENT',
          'STATUT',
          'SECTEUR',
        ];
    const cols: [string, number][] = choisies.map((k) => [
      CATALOGUE[k][0],
      CATALOGUE[k][1],
    ]);
    const colNom = choisies.indexOf('NOM') + 1;
    ws.columns = cols.map(([, w]) => ({ width: w }));
    ws.mergeCells(1, 1, 1, cols.length);
    const t = ws.getCell(1, 1);
    t.value = `Personnel — DDEPPSA ${rapport.departement ?? '?'} — rapport ${rapport.anneeScolaire || ''}`;
    t.font = { size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } };
    t.alignment = { vertical: 'middle', indent: 1 };
    ws.getRow(1).height = 26;
    ws.mergeCells(2, 1, 2, cols.length);
    ws.getCell(2, 1).value =
      `${personnes.length} personne(s), situation au ${new Date().toLocaleDateString('fr-FR')}.`;
    ws.getCell(2, 1).font = {
      size: 10,
      italic: true,
      color: { argb: 'FF52525B' },
    };
    const h = ws.getRow(3);
    cols.forEach(([l], i) => {
      const c = h.getCell(i + 1);
      c.value = l;
      c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } };
      c.alignment = {
        horizontal: 'center',
        vertical: 'middle',
        wrapText: true,
      };
      c.border = cadre;
    });
    h.height = 30;
    personnes.forEach((l, i) => {
      const row = ws.getRow(4 + i);
      row.values = choisies.map((k) => CATALOGUE[k][2](l, i));
      row.eachCell({ includeEmpty: true }, (c, k) => {
        if (k > cols.length) return;
        c.border = cadre;
        c.font = { size: 10, bold: k === colNom };
        c.alignment = {
          vertical: 'middle',
          wrapText: true,
          horizontal: choisies[k - 1] === 'NUMERO' ? 'center' : 'left',
        };
        if (i % 2)
          c.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF4F4F5' },
          };
      });
    });
    ws.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: 3 + personnes.length, column: cols.length },
    };
    ws.pageSetup = {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '3:3',
    };
    ws.headerFooter = {
      oddFooter:
        '&L&8Document généré par le Système d’Information de gestion des ressources humaines et de l’administration scolaire (SIGRHAS-MEPPSA)&R&8Page &P / &N',
    };
    const nom =
      `Personnel ${rapport.departement ?? 'DDEPPSA'} ${rapport.anneeScolaire || ''}`.trim();
    return {
      nom: `${nom}.xlsx`,
      contenu: Buffer.from(await wb.xlsx.writeBuffer()),
    };
  }

  /**
   * Le modèle à remplir (17/11/2026) : la feuille « Personnel » (une ligne de titres, une ligne par
   * personne) et la feuille « Consignes » (ce qu'on prend dans le rapport, ce qu'on ne prend pas,
   * comment écrire chaque colonne). Le même modèle sert à recopier les photos des rapports.
   */
  async modele() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIGRHAS-MEPPSA';
    const VERT = 'FF00692F';
    const OR = 'FFFDF6D2';
    const bord = { style: 'thin' as const, color: { argb: 'FFD4D4D8' } };
    const cadre = { top: bord, left: bord, bottom: bord, right: bord };
    // [titre, obligatoire, largeur, explication]
    const COLS: [string, boolean, number, string][] = [
      [
        'Département',
        false,
        14,
        'La DDEPPSA du rapport (sinon choisie à l’import).',
      ],
      ['Page', false, 6, 'La page du rapport (pour retrouver la ligne).'],
      [
        'Secteur',
        true,
        13,
        'Public ou Conventionné (le privé n’est pas pris).',
      ],
      ['Cycle', true, 12, 'Préscolaire ou Primaire.'],
      ['Rubrique', true, 13, 'Administratif ou Enseignant.'],
      ['N°', false, 5, 'Le numéro de la ligne dans le rapport.'],
      [
        'Noms et prénoms',
        true,
        32,
        'Comme écrit dans le rapport : NOM en majuscules, puis les prénoms. Ne pas corriger.',
      ],
      ['Genre', false, 7, 'F ou M.'],
      [
        'Année naiss',
        true,
        9,
        'L’année (1987), ou la date complète (06/02/1987) si elle est écrite.',
      ],
      ['Nat', false, 6, 'Comme écrit (C, Cg…).'],
      ['G/E', false, 9, 'Grade et échelon, comme écrits (IA 1er, IP 10e…).'],
      [
        'Stat',
        true,
        9,
        'Fonct, Contr, Com (communautaire), Final (finaliste = volontaire).',
      ],
      [
        'Fonct',
        false,
        18,
        'La fonction (Directrice, Gestionnaire, Enseignant…).',
      ],
      [
        'Ecole',
        true,
        22,
        'L’école ou le lieu de service, comme écrit (CEP Indo, NDL A…).',
      ],
      ['Situat matri', false, 9, 'Comme écrit (C2, M…).'],
      ['Code serv', false, 8, 'Comme écrit.'],
      ['Ind', false, 7, 'L’indice, comme écrit.'],
      [
        'Mle solde',
        true,
        11,
        'Le matricule de solde AVEC sa lettre (233792R). Vide si le rapport n’en donne pas.',
      ],
      ['Acad', false, 9, 'Diplôme académique.'],
      ['Prof', false, 9, 'Diplôme professionnel.'],
      ['Recr', false, 8, 'Année ou date de recrutement.'],
      ['Dern. promo', false, 9, 'Année ou date de la dernière promotion.'],
      [
        'Arrv départ',
        true,
        10,
        'Date (ou année) d’arrivée au poste = date de prise de service.',
      ],
    ];
    const ws = wb.addWorksheet('Personnel', {
      views: [{ state: 'frozen', ySplit: 1, xSplit: 7 }],
    });
    ws.columns = COLS.map(([, , w]) => ({ width: w }));
    const h = ws.addRow(COLS.map(([titre]) => titre));
    h.height = 32;
    h.eachCell((c, k) => {
      const [, oblig, , aide] = COLS[k - 1];
      c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      c.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: oblig ? VERT : 'FF71717A' },
      };
      c.alignment = {
        horizontal: 'center',
        vertical: 'middle',
        wrapText: true,
      };
      c.border = cadre;
      c.note = aide;
    });
    const exemples = [
      [
        'Lékoumou',
        17,
        'Public',
        'Préscolaire',
        'Administratif',
        1,
        'NOMEXEMPLE Prénom',
        'F',
        1987,
        'C',
        'IA 1er',
        'Fonct',
        'Directrice',
        'CEP Indo',
        'C2',
        2370,
        464,
        '000000R',
        'CEPE',
        'BET',
        2020,
        2022,
        2020,
      ],
      [
        'Lékoumou',
        44,
        'Conventionné',
        'Primaire',
        'Enseignant',
        1,
        'AUTRENOM Prénom Deuxième',
        'M',
        1968,
        'Cg',
        '',
        'Com',
        'Enseignant',
        'NDL B',
        'C6',
        '',
        '',
        '',
        'BEMG',
        '',
        2004,
        '',
        2004,
      ],
      [
        'Lékoumou',
        44,
        'Conventionné',
        'Primaire',
        'Enseignant',
        2,
        'TROISIEME Prénom',
        'F',
        1997,
        'C',
        '',
        'Final',
        'Enseignante',
        'NDL A',
        'C2',
        '',
        '',
        '',
        'BAC',
        'CFEEN',
        2024,
        '',
        2024,
      ],
    ];
    for (const e of exemples) {
      const r = ws.addRow(e);
      r.eachCell({ includeEmpty: true }, (c, k) => {
        if (k > COLS.length) return;
        c.border = cadre;
        c.font = { size: 10, italic: true, color: { argb: 'FF71717A' } };
      });
    }

    const wc = wb.addWorksheet('Consignes');
    wc.columns = [{ width: 4 }, { width: 120 }];
    let n = 1;
    const titre = (txt: string) => {
      const r = wc.getRow(n++);
      wc.mergeCells(r.number, 1, r.number, 2);
      r.getCell(1).value = txt;
      r.getCell(1).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
      r.getCell(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: VERT },
      };
      r.height = 22;
    };
    const point = (txt: string, fond?: string) => {
      const r = wc.getRow(n++);
      r.getCell(1).value = '•';
      r.getCell(2).value = txt;
      r.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      r.getCell(1).alignment = { horizontal: 'right', vertical: 'top' };
      if (fond)
        for (const k of [1, 2])
          r.getCell(k).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: fond },
          };
    };
    const blanc = () => n++;
    const r0 = wc.getRow(n++);
    wc.mergeCells(r0.number, 1, r0.number, 2);
    r0.getCell(1).value =
      'État nominatif du personnel — recopier un rapport de fin d’année de DDEPPSA (Banque mondiale)';
    r0.getCell(1).font = { bold: true, size: 14 };
    r0.height = 24;
    blanc();
    titre('1. La forme du fichier');
    point(
      'Un fichier par rapport de DDEPPSA. Tout dans la feuille « Personnel ».',
    );
    point(
      'Une seule ligne de titres, tout en haut (ne pas changer les titres), puis UNE LIGNE PAR PERSONNE. Pas de cellules fusionnées, pas de ligne vide au milieu, pas de ligne de total.',
    );
    point(
      'Colonnes en vert : obligatoires (à remplir quand le rapport les donne). Colonnes en gris : utiles, à remplir si le rapport les donne. Survolez un titre pour voir l’explication.',
    );
    point(
      'Secteur, Cycle et Rubrique sont écrits sur CHAQUE ligne. (Une ligne seule avec un titre de partie du rapport, par exemple « A1 - Secteur public », est aussi comprise : elle vaut pour les lignes en dessous.)',
    );
    point(
      'Une case vide dans le rapport (« / », « - », rien) : laissez la case vide.',
    );
    point(
      'Les 3 lignes grises en italique de la feuille « Personnel » sont des exemples : effacez-les.',
    );
    blanc();
    titre('2. Ce qu’on prend dans le rapport');
    point(
      'Les états nominatifs du PERSONNEL : personnel administratif ET personnel enseignant.',
      'FFE9F7EF',
    );
    point('Du secteur PUBLIC et du secteur CONVENTIONNÉ.', 'FFE9F7EF');
    point('Du PRÉSCOLAIRE et du PRIMAIRE.', 'FFE9F7EF');
    point(
      'Toutes les catégories : fonctionnaires, contractuels, communautaires, finalistes (= volontaires).',
      'FFE9F7EF',
    );
    blanc();
    titre('3. Ce qu’on NE prend PAS');
    point('Le secteur PRIVÉ.', OR);
    point('Les collèges et les lycées (pour l’instant).', OR);
    point(
      'Les tableaux qui ne sont pas des listes de personnes : effectifs d’élèves, classes, salles, tables-bancs, manuels, résultats d’examens, statistiques, tableaux de synthèse et totaux.',
      OR,
    );
    point(
      'Les lignes de total ou de sous-total, les titres répétés en haut de page, le pied de page (« Rapport de fin d’année scolaire… », « Page 17 »).',
      OR,
    );
    point(
      'Les marques ajoutées à la main sur le papier (coches ✓, traits, notes dans la marge).',
      OR,
    );
    point(
      'Les lignes coupées en haut ou en bas d’une photo : prenez-les sur la photo de la page où elles sont entières.',
      OR,
    );
    blanc();
    titre('4. Comment écrire');
    point(
      'RECOPIER EXACTEMENT ce qui est écrit, même s’il y a une faute (« TSOKO » et pas « NTSOKO ») : c’est le système qui fait le rapprochement et montre les écarts.',
    );
    point(
      'Ne rien inventer, ne rien compléter de mémoire : une information absente reste vide.',
    );
    point(
      'Matricule : avec sa lettre, sans espace (233792R). Une lettre illisible : écrivez les chiffres seuls.',
    );
    point(
      'Année de naissance : quatre chiffres (1987). Si la date complète est écrite, recopiez-la (06/02/1987).',
    );
    point('Statut : Fonct, Contr, Com ou Final, comme dans le rapport.');
    point(
      'École : comme écrite, abréviations comprises (CEP Indo, NDL A, Isaac BALENDE).',
    );
    point(
      'Un mot illisible : laissez la case vide plutôt que deviner, et notez le numéro de la ligne pour vérification.',
    );
    blanc();
    titre('5. Les photos du rapport (si on n’a pas le fichier Word)');
    point(
      'Une photo par page, la page entière, bien droite, à plat, à la lumière du jour, sans reflet ni ombre : tout le tableau doit être lisible (nom, matricule, dates).',
    );
    point(
      'Le mieux reste le fichier Word du rapport : demandez-le à la DDEPPSA (partie « personnel » seulement).',
    );
    blanc();
    titre('6. Ensuite');
    point(
      'Dans le système : Volontaires et communautaires › Suivi et réglages › Rapprochement des rapports des DDEPPSA › « Importer un état nominatif ».',
    );
    point(
      'Le système cherche chaque personne dans toute la base du personnel et le registre, montre les écarts, permet de confirmer, de compléter la fiche, ou d’ajouter la personne avec la mention « Ajouté depuis le rapport de la DDEPPSA ».',
    );
    wc.headerFooter = {
      oddFooter:
        '&L&8Document généré par le Système d’Information de gestion des ressources humaines et de l’administration scolaire (SIGRHAS-MEPPSA)',
    };
    wc.pageSetup = {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Pour l'écran : chercher une autre fiche (personnel et registre) par le nom. */
  async chercherFiche(texte: string) {
    const mots = motsDuNom(texte)
      .filter((m) => m.length >= 2)
      .slice(0, 6);
    if (!mots.length) return [];
    const like = mots
      .map((_, i) => `"nomNormalise" LIKE $${i + 1}`)
      .join(' AND ');
    const p = mots.map((m) => `%${m}%`);
    const perso = await this.ds.query<
      { id: number; nom: string; detail: string }[]
    >(
      `SELECT a.id, a."nomComplet" AS nom,
              concat_ws(' · ', initcap(lower(a.statut)), 'né(e) le ' || to_char(a."dateNaissance", 'DD/MM/YYYY'), d.nom,
                        CASE WHEN a.matricule IS NOT NULL THEN 'matricule ' || a.matricule END) AS detail
         FROM agent_recense a LEFT JOIN departement d ON d.id = a."departementId"
        WHERE ${like.replace(/"nomNormalise"/g, 'a."nomNormalise"')} ORDER BY a."nomNormalise" LIMIT 10`,
      p,
    );
    const reg = await this.ds.query<
      { id: string; nom: string; detail: string }[]
    >(
      `SELECT v.id, v."nomComplet" AS nom,
              concat_ws(' · ', 'registre (' || lower(v.population) || CASE WHEN v.statut = 'SORTI' THEN ', sorti' ELSE '' END || ')',
                        'né(e) le ' || to_char(v."dateNaissance", 'DD/MM/YYYY'), d.nom) AS detail
         FROM volontaire v LEFT JOIN departement d ON d.id = v."departementId"
        WHERE ${like.replace(/"nomNormalise"/g, 'v."nomNormalise"')} ORDER BY v."nomNormalise" LIMIT 10`,
      p,
    );
    return [
      ...perso.map((x) => ({ agentId: x.id, nom: x.nom, detail: x.detail })),
      ...reg.map((x) => ({ volontaireId: x.id, nom: x.nom, detail: x.detail })),
    ];
  }
}
