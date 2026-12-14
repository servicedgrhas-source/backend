import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import { Repository } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { codeCategorie, enTexte, normaliser } from '../common/texte';
import { AgentRecense } from '../entities';
import { ParametresService } from '../core/core.service';
import { RecensementService } from './recensement.service';
import { sqlDateRetraite } from './criteres-agents';
import { echellesDe, echelonsDus, libelleEchelon } from './valeurs';

/** Ordre des pastilles « échelon attendu » : 2, 3… 16, HC 1… HC 4, puis « date à renseigner ». */
const rangAttendu = (k: string) =>
  k === 'date'
    ? 1e6
    : k.startsWith('HC ')
      ? 1000 + Number(k.slice(3))
      : Number(k) || 1e5;

/**
 * Échelons en retard (réunion DG du 27/10/2026) : pour chaque fonctionnaire ou contractuel en
 * activité, les promotions (ou avancements) qu'il aurait dû avoir jusqu'à la date choisie, d'après
 * sa dernière promotion, son échelon et son échelle. Sert à préparer la commission administrative
 * paritaire (révision de carrière) sans demander de dossier aux agents, et à chiffrer ses moyens.
 */
export interface FiltresRetards {
  departement?: number;
  categorie?: string;
  cycle?: string;
  structure?: number;
  /**
   * Échelon attendu (DG, 28/10/2026 : en commission, on traite ensemble ceux qui passent au même
   * échelon) : « 3 » = attendus au 3e échelon ; « date » : date de dernière promotion à renseigner.
   */
  attendu?: string;
  /** Situation au 31/12 de cette année (sinon aujourd'hui). */
  annee?: number;
  statut?: string;
  recherche?: string;
}

export interface LigneRetard {
  id: number;
  numeroFiche: string | null;
  nomComplet: string;
  matricule: string | null;
  statut: string;
  categorie: string | null;
  echelle: string | null;
  grade: string | null;
  departement: string | null;
  structure: string | null;
  cycle: string | null;
  /**
   * Échelon actuel (celui de l'arrêté), et date de la dernière promotion (ou de l'entrée). Les
   * échelons sont des rangs (HC 1 après le 16e : 17) ; les libellés disent « 5 » ou « HC 1 ».
   */
  echelon: number | null;
  echelonLibelle: string;
  depuis: string;
  origine: 'DERNIER' | 'ENTREE';
  /** Échelons dus à la date de référence, l'échelon qu'il devrait avoir, et les dates. */
  dus: number;
  echelonTheorique: number | null;
  echelonTheoriqueLibelle: string;
  echeances: string[];
  /** Échelon au-delà du 1er sans date de dernière promotion : à renseigner, rien n'est calculé. */
  dateManquante: boolean;
}

/** Un départ à la retraite de l'année (Gestion des carrières, DG 14/12/2026). */
export interface LigneRetraite {
  id: number;
  nomComplet: string;
  matricule: string | null;
  statut: string;
  categorie: string | null;
  grade: string | null;
  departement: string | null;
  structure: string | null;
  dateNaissance: string;
  dateRetraite: string;
  age: number;
}

/** Une promotion (fonctionnaire) ou un avancement (contractuel) dû dans l'année. */
export interface LigneEcheance {
  id: number;
  nomComplet: string;
  matricule: string | null;
  statut: string;
  nature: 'PROMOTION' | 'AVANCEMENT';
  categorie: string | null;
  echelle: string | null;
  grade: string | null;
  departement: string | null;
  structure: string | null;
  echelonLibelle: string;
  /** Date de l'échéance de l'année, et l'échelon qu'elle donne. */
  date: string;
  echelonVise: string;
  /** Passage hors classe ou à l'échelle suivante : « Hors classe », « Échelle 2 »… */
  changement: string | null;
  /** Échelons déjà en retard avant cette année (à régler en commission). */
  enRetard: number;
  /** Part à la retraite avant l'échéance : elle ne viendra pas. */
  retraiteAvant: string | null;
}

/** En-tête des documents imprimés de la DGRHAS (comme EnteteOfficielle à l'écran). */
const ENTETE_MINISTERE: [string, boolean][] = [
  ['REPUBLIQUE DU CONGO — Unité-Travail-Progrès', true],
  ['', false],
  [
    'MINISTERE DE L’ENSEIGNEMENT PRESCOLAIRE, PRIMAIRE, SECONDAIRE ET DE L’ALPHABETISATION',
    true,
  ],
  ['-------------------', false],
  ['CABINET', true],
  ['-------------------', false],
  [
    'DIRECTION GENERALE DES RESSOURCES HUMAINES ET DE L’ADMINISTRATION SCOLAIRE',
    true,
  ],
  ['-------------------', false],
];

const LIBELLE_CYCLE: Record<string, string> = {
  PRESCOLAIRE: 'Préscolaire',
  PRIMAIRE: 'Primaire',
  COLLEGE: 'Collège',
  LYCEE: 'Lycée',
  ALPHABETISATION: 'Alphabétisation',
};

@Injectable()
export class RetardsEchelonsService {
  constructor(
    @InjectRepository(AgentRecense)
    private readonly agents: Repository<AgentRecense>,
    private readonly rec: RecensementService,
    private readonly params: ParametresService,
  ) {}

  async calculer(u: UtilisateurConnecte, f: FiltresRetards) {
    const c = this.rec.config.get();
    const p = await this.rec.perimetre(u);
    const fp = this.rec.filtrePerimetre(p);
    const reference =
      f.annee && f.annee >= 1990 && f.annee <= 2100
        ? `${f.annee}-12-31`
        : new Date().toISOString().slice(0, 10);
    const echelles = echellesDe(
      await this.agents.query(
        `SELECT code, libelle, donnees FROM referentiel WHERE type = 'ECHELLE' AND actif`,
      ),
    );
    const brut = await this.agents.query<
      {
        id: number;
        numeroFiche: string | null;
        nomComplet: string;
        matricule: string | null;
        statut: string;
        departementId: number | null;
        departement: string | null;
        structureId: number | null;
        structure: string | null;
        cycle: string | null;
        position: string | null;
        donnees: Record<string, unknown>;
      }[]
    >(
      `SELECT a.id, a."numeroFiche", a."nomComplet", a.matricule, a.statut, a."departementId",
              d.nom AS departement, a."structureId", s.nom AS structure, s.cycle,
              a.donnees->>'POSITION' AS position,
              jsonb_build_object('DATE_GRADE', a.donnees->'DATE_GRADE', 'PROMOTIONS', a.donnees->'PROMOTIONS',
                                 'DATE_RECRUTEMENT', a.donnees->'DATE_RECRUTEMENT', 'ECHELON', a.donnees->'ECHELON',
                                 'ECHELLE', a.donnees->'ECHELLE', 'CATEGORIE', a.donnees->'CATEGORIE',
                                 'GRADE', a.donnees->'GRADE') AS donnees
         FROM agent_recense a
         LEFT JOIN departement d ON d.id = a."departementId"
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE ${fp.sql.replace('$X', '$1')}
          AND a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL')
          AND coalesce(a.contentieux->>'etat', 'CONFIRME') = 'CONFIRME'`,
      fp.params,
    );
    const mots = normaliser(f.recherche ?? '')
      .split(/\s+/)
      .filter(Boolean);
    const lignes: LigneRetard[] = [];
    for (const a of brut) {
      if (a.position && a.position !== 'ACTIVITE') continue;
      if (f.statut && a.statut !== f.statut) continue;
      if (f.departement && a.departementId !== f.departement) continue;
      if (f.structure && a.structureId !== f.structure) continue;
      if (f.cycle && a.cycle !== f.cycle) continue;
      const d = a.donnees ?? {};
      const categorie = codeCategorie(d.CATEGORIE);
      if (f.categorie && categorie !== f.categorie) continue;
      if (
        mots.length &&
        !mots.every((m) =>
          normaliser(
            `${a.nomComplet} ${a.matricule ?? ''} ${a.numeroFiche ?? ''}`,
          ).includes(m),
        )
      )
        continue;
      const r = echelonsDus(c, a.statut, d, echelles, reference);
      if (!r) continue;
      const { av, echelon, echelle, dateManquante, attendues } = r;
      const theorique = attendues.at(-1)?.echelon ?? echelon;
      if (!attendues.length && !dateManquante) continue;
      lignes.push({
        id: a.id,
        numeroFiche: a.numeroFiche,
        nomComplet: a.nomComplet,
        matricule: a.matricule,
        statut: a.statut,
        categorie,
        echelle: enTexte(d.ECHELLE) || null,
        grade: enTexte(d.GRADE) || null,
        departement: a.departement,
        structure: a.structure,
        cycle: a.cycle ? (LIBELLE_CYCLE[a.cycle] ?? a.cycle) : null,
        echelon,
        echelonLibelle: libelleEchelon(echelon, echelle),
        depuis: av.depuis,
        origine: av.origine,
        dus: attendues.length,
        echelonTheorique: theorique,
        echelonTheoriqueLibelle:
          attendues.at(-1)?.echelonLibelle ??
          libelleEchelon(theorique, echelle),
        echeances: attendues.map((x) => x.date),
        dateManquante,
      });
    }
    // Filtre sur l'échelon attendu (« 3 » : attendus au 3e échelon ; « HC 1 » : 1er hors classe)
    const retenues =
      f.attendu && f.attendu !== 'date'
        ? lignes.filter(
            (l) => !l.dateManquante && l.echelonTheoriqueLibelle === f.attendu,
          )
        : f.attendu === 'date'
          ? lignes.filter((l) => l.dateManquante)
          : lignes;
    // Par échelon attendu, puis par département et par nom : la liste suit l'ordre de la commission
    retenues.sort(
      (a, b) =>
        Number(a.dateManquante) - Number(b.dateManquante) ||
        (a.echelonTheorique ?? 99) - (b.echelonTheorique ?? 99) ||
        (a.departement ?? '').localeCompare(b.departement ?? '') ||
        a.nomComplet.localeCompare(b.nomComplet),
    );
    const compter = (cle: (l: LigneRetard) => string) => {
      const r = new Map<string, number>();
      for (const l of lignes) r.set(cle(l), (r.get(cle(l)) ?? 0) + 1);
      return [...r].map(([k, n]) => ({ k, n })).sort((x, y) => y.n - x.n);
    };
    return {
      reference,
      total: retenues.length,
      echelonsDus: retenues.reduce((s, l) => s + l.dus, 0),
      dateManquante: lignes.filter((l) => l.dateManquante).length,
      // Répartitions (sur tous les agents en retard du périmètre) : préparer la commission
      parAttendu: compter((l) =>
        l.dateManquante ? 'date' : l.echelonTheoriqueLibelle || '?',
      ).sort((x, y) => rangAttendu(x.k) - rangAttendu(y.k)),
      parCategorie: compter((l) => l.categorie ?? 'Inconnue'),
      parDepartement: compter((l) => l.departement ?? 'Inconnu'),
      lignes: retenues,
      // Signature du Directeur général, comme sur le bottin et le dossier de carrière
      signature: {
        titre: this.params.get('DG_TITRE'),
        nom: this.params.get('DG_NOM') || null,
        lieu: this.params.get('LIEU_SIGNATURE') || 'Brazzaville',
      },
    };
  }

  /** Colonnes communes aux exports. */
  private colonnes(l: LigneRetard) {
    return [
      l.nomComplet,
      l.matricule ?? '',
      l.statut === 'CONTRACTUEL' ? 'Contractuel' : 'Fonctionnaire',
      [l.categorie, l.echelle ? `éch. ${l.echelle}` : null]
        .filter(Boolean)
        .join(' · '),
      l.departement ?? '',
      l.structure ?? '',
      l.echelonLibelle,
      l.dateManquante
        ? 'à renseigner'
        : `${l.depuis.split('-').reverse().join('/')}${l.origine === 'ENTREE' ? ' (entrée)' : ''}`,
      l.dateManquante ? '' : l.echelonTheoriqueLibelle,
    ];
  }

  private static ENTETES = [
    'Nom et prénoms',
    'Matricule',
    'Statut',
    'Catégorie · échelle',
    'Département',
    'Structure',
    'Échelon actuel',
    'Dernière promotion',
    'Échelon attendu',
  ];

  async excel(u: UtilisateurConnecte, f: FiltresRetards) {
    const r = await this.calculer(u, f);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Échelons en retard', {
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });
    for (const [t, gras] of ENTETE_MINISTERE)
      ws.addRow([t]).font = { bold: gras };
    ws.addRow([]);
    ws.addRow([
      `ÉCHELONS EN RETARD AU ${r.reference.split('-').reverse().join('/')}`,
    ]).font = { bold: true, size: 13 };
    ws.addRow([
      `${r.total} agent(s), ${r.echelonsDus} échelon(s) de retard${r.dateManquante ? ` ; ${r.dateManquante} agent(s) sans date de dernière promotion` : ''}`,
    ]);
    ws.addRow([]);
    const t = ws.addRow(['N°', ...RetardsEchelonsService.ENTETES]);
    t.font = { bold: true };
    t.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE4E4E7' },
      };
      cell.border = { bottom: { style: 'thin' } };
    });
    // Tout le contenu du tableau est centré (DG, 28/10/2026)
    for (const [i, l] of r.lignes.entries())
      ws.addRow([i + 1, ...this.colonnes(l)]).alignment = {
        horizontal: 'center',
        vertical: 'middle',
        wrapText: true,
      };
    t.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    ws.addRow([]);
    ws.addRow([
      ...Array<string>(7).fill(''),
      `Fait à ${r.signature.lieu}, le ${new Date().toLocaleDateString('fr-FR')}`,
    ]);
    ws.addRow([...Array<string>(7).fill(''), r.signature.titre]);
    ws.addRow([]);
    ws.addRow([]);
    ws.addRow([]);
    ws.addRow([...Array<string>(7).fill(''), r.signature.nom ?? '']).font = {
      bold: true,
    };
    ws.columns = [6, 34, 14, 14, 18, 18, 30, 10, 18, 10].map((width) => ({
      width,
    }));
    ws.views = [{ state: 'frozen', ySplit: t.number }];
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async word(u: UtilisateurConnecte, f: FiltresRetards) {
    const r = await this.calculer(u, f);
    const run = (
      text: string,
      o: { gras?: boolean; taille?: number; souligne?: boolean } = {},
    ) =>
      new TextRun({
        text,
        bold: o.gras,
        size: o.taille ?? 20,
        font: 'Times New Roman',
        underline: o.souligne ? {} : undefined,
      });
    const para = (
      text: string,
      o: {
        gras?: boolean;
        taille?: number;
        souligne?: boolean;
        centre?: boolean;
        avant?: number;
      } = {},
    ) =>
      new Paragraph({
        alignment: o.centre ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: o.avant ?? 0, after: 0 },
        children: [run(text, o)],
      });
    const cellule = (t: string | number, gras = false) =>
      new TableCell({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [run(String(t), { gras, taille: 16 })],
          }),
        ],
      });
    const sansBord = {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    };
    // En-tête habituel : le ministère à gauche, la République à droite
    const entete = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        ...sansBord,
        insideHorizontal: sansBord.top,
        insideVertical: sansBord.top,
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 60, type: WidthType.PERCENTAGE },
              borders: sansBord,
              children: ENTETE_MINISTERE.slice(2).map(([t]) =>
                para(t, { gras: !/^-+$/.test(t), taille: 18, centre: true }),
              ),
            }),
            new TableCell({
              width: { size: 40, type: WidthType.PERCENTAGE },
              borders: sansBord,
              children: [
                para('REPUBLIQUE DU CONGO', {
                  gras: true,
                  taille: 18,
                  centre: true,
                }),
                para('Unité-Travail-Progrès', { taille: 18, centre: true }),
                para('-------------------', { taille: 18, centre: true }),
              ],
            }),
          ],
        }),
      ],
    });
    const doc = new Document({
      sections: [
        {
          properties: {
            page: {
              size: { orientation: PageOrientation.LANDSCAPE },
              margin: { top: 700, bottom: 700, left: 800, right: 800 },
            },
          },
          children: [
            entete,
            para(
              `ÉCHELONS EN RETARD AU ${r.reference.split('-').reverse().join('/')}`,
              {
                gras: true,
                taille: 26,
                centre: true,
                avant: 300,
              },
            ),
            para(
              `${r.total} agent(s), ${r.echelonsDus} échelon(s) de retard${r.dateManquante ? ` ; ${r.dateManquante} agent(s) sans date de dernière promotion` : ''}`,
              { taille: 20, centre: true, avant: 60 },
            ),
            new Paragraph({ children: [] }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  tableHeader: true,
                  children: ['N°', ...RetardsEchelonsService.ENTETES].map((x) =>
                    cellule(x, true),
                  ),
                }),
                ...r.lignes.map(
                  (l, i) =>
                    new TableRow({
                      cantSplit: true,
                      children: [i + 1, ...this.colonnes(l)].map((x) =>
                        cellule(x),
                      ),
                    }),
                ),
              ],
            }),
            // Signature du Directeur général, à droite
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              spacing: { before: 400 },
              keepNext: true,
              children: [
                run(
                  `Fait à ${r.signature.lieu}, le ${new Date().toLocaleDateString('fr-FR')}`,
                ),
              ],
            }),
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              spacing: { before: 200 },
              keepNext: true,
              children: [run(r.signature.titre)],
            }),
            ...[0, 1, 2].map(
              () => new Paragraph({ keepNext: true, children: [run('')] }),
            ),
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [run(r.signature.nom ?? '', { gras: true })],
            }),
          ],
        },
      ],
    });
    return Packer.toBuffer(doc);
  }

  /**
   * Gestion des carrières (DG, 14/12/2026) : les prévisions d'une année (l'an prochain par défaut),
   * pour préparer la commission administrative paritaire dès le début de l'année : qui part à la
   * retraite (âge de sa catégorie), qui a droit à sa promotion (fonctionnaires) ou à son avancement
   * (contractuels) dans l'année, d'après sa dernière promotion, son échelon et son échelle.
   */
  async prevision(u: UtilisateurConnecte, f: FiltresRetards) {
    const c = this.rec.config.get();
    const p = await this.rec.perimetre(u);
    const fp = this.rec.filtrePerimetre(p);
    const annee =
      f.annee && f.annee >= 2000 && f.annee <= 2100
        ? f.annee
        : new Date().getFullYear() + 1;
    const [echellesBrutes, ages] = await Promise.all([
      this.agents.query<
        {
          code: string;
          libelle: string;
          donnees: Record<string, unknown> | null;
        }[]
      >(
        `SELECT code, libelle, donnees FROM referentiel WHERE type = 'ECHELLE' AND actif`,
      ),
      this.rec.agesRetraite(),
    ]);
    const echelles = echellesDe(echellesBrutes);
    const brut = await this.agents.query<
      {
        id: number;
        nomComplet: string;
        matricule: string | null;
        numeroFiche: string | null;
        statut: string;
        departementId: number | null;
        departement: string | null;
        structureId: number | null;
        structure: string | null;
        cycle: string | null;
        position: string | null;
        naissance: string | null;
        retraite: string | null;
        donnees: Record<string, unknown>;
      }[]
    >(
      `SELECT a.id, a."nomComplet", a.matricule, a."numeroFiche", a.statut, a."departementId",
              d.nom AS departement, a."structureId", s.nom AS structure, s.cycle,
              a.donnees->>'POSITION' AS position,
              to_char(a."dateNaissance", 'YYYY-MM-DD') AS naissance,
              to_char(${sqlDateRetraite(ages)}, 'YYYY-MM-DD') AS retraite,
              jsonb_build_object('DATE_GRADE', a.donnees->'DATE_GRADE', 'PROMOTIONS', a.donnees->'PROMOTIONS',
                                 'DATE_RECRUTEMENT', a.donnees->'DATE_RECRUTEMENT', 'ECHELON', a.donnees->'ECHELON',
                                 'ECHELLE', a.donnees->'ECHELLE', 'CATEGORIE', a.donnees->'CATEGORIE',
                                 'GRADE', a.donnees->'GRADE') AS donnees
         FROM agent_recense a
         LEFT JOIN departement d ON d.id = a."departementId"
         LEFT JOIN structure s ON s.id = a."structureId"
        WHERE ${fp.sql.replace('$X', '$1')}
          AND a.statut IN ('FONCTIONNAIRE', 'CONTRACTUEL')
          AND coalesce(a.contentieux->>'etat', 'CONFIRME') = 'CONFIRME'`,
      fp.params,
    );
    const mots = normaliser(f.recherche ?? '')
      .split(/\s+/)
      .filter(Boolean);
    const retraites: LigneRetraite[] = [];
    const echeances: LigneEcheance[] = [];
    let sansNaissance = 0;
    let dateManquante = 0;
    const debut = `${annee}-01-01`;
    const fin = `${annee}-12-31`;
    for (const a of brut) {
      if (a.position && a.position !== 'ACTIVITE') continue;
      if (f.statut && a.statut !== f.statut) continue;
      if (f.departement && a.departementId !== f.departement) continue;
      if (f.structure && a.structureId !== f.structure) continue;
      if (f.cycle && a.cycle !== f.cycle) continue;
      const d = a.donnees ?? {};
      const categorie = codeCategorie(d.CATEGORIE);
      if (f.categorie && categorie !== f.categorie) continue;
      if (
        mots.length &&
        !mots.every((m) =>
          normaliser(
            `${a.nomComplet} ${a.matricule ?? ''} ${a.numeroFiche ?? ''}`,
          ).includes(m),
        )
      )
        continue;
      // Déjà parti (retraite avant l'année) : plus rien à prévoir pour lui
      if (a.retraite && a.retraite < debut) continue;
      if (!a.naissance) sansNaissance++;
      if (a.retraite && a.retraite <= fin && a.naissance)
        retraites.push({
          id: a.id,
          nomComplet: a.nomComplet,
          matricule: a.matricule,
          statut: a.statut,
          categorie,
          grade: enTexte(d.GRADE) || null,
          departement: a.departement,
          structure: a.structure,
          dateNaissance: a.naissance,
          dateRetraite: a.retraite,
          age: Number(a.retraite.slice(0, 4)) - Number(a.naissance.slice(0, 4)),
        });
      const r = echelonsDus(c, a.statut, d, echelles, fin);
      if (!r) continue;
      if (r.dateManquante) {
        dateManquante++;
        continue;
      }
      const cetteAnnee = r.attendues.filter((x) =>
        x.date.startsWith(String(annee)),
      );
      if (!cetteAnnee.length) continue;
      const derniere = cetteAnnee.at(-1)!;
      echeances.push({
        id: a.id,
        nomComplet: a.nomComplet,
        matricule: a.matricule,
        statut: a.statut,
        nature: r.av.nature,
        categorie,
        echelle: enTexte(d.ECHELLE) || null,
        grade: enTexte(d.GRADE) || null,
        departement: a.departement,
        structure: a.structure,
        echelonLibelle: libelleEchelon(r.echelon, r.echelle),
        date: cetteAnnee[0].date,
        echelonVise: derniere.echelonLibelle,
        changement:
          cetteAnnee
            .map((x) => x.echelle)
            .filter(Boolean)
            .at(-1) ?? null,
        enRetard: r.attendues.length - cetteAnnee.length,
        retraiteAvant:
          a.retraite && a.retraite <= cetteAnnee[0].date ? a.retraite : null,
      });
    }
    retraites.sort(
      (x, y) =>
        x.dateRetraite.localeCompare(y.dateRetraite) ||
        x.nomComplet.localeCompare(y.nomComplet),
    );
    echeances.sort(
      (x, y) =>
        // Les promotions (fonctionnaires) d'abord, puis les avancements
        y.nature.localeCompare(x.nature) ||
        x.date.localeCompare(y.date) ||
        x.nomComplet.localeCompare(y.nomComplet),
    );
    const compter = <T>(l: T[], cle: (x: T) => string) => {
      const m = new Map<string, number>();
      for (const x of l) m.set(cle(x), (m.get(cle(x)) ?? 0) + 1);
      return [...m].map(([k, n]) => ({ k, n })).sort((x, y) => y.n - x.n);
    };
    return {
      annee,
      retraites,
      echeances,
      chiffres: {
        retraites: retraites.length,
        promotions: echeances.filter((x) => x.nature === 'PROMOTION').length,
        avancements: echeances.filter((x) => x.nature === 'AVANCEMENT').length,
        changements: echeances.filter((x) => x.changement).length,
        retraiteAvant: echeances.filter((x) => x.retraiteAvant).length,
        enRetard: echeances.filter((x) => x.enRetard > 0).length,
        sansNaissance,
        dateManquante,
      },
      retraitesParCategorie: compter(
        retraites,
        (x) => x.categorie ?? 'Inconnue',
      ),
      retraitesParDepartement: compter(
        retraites,
        (x) => x.departement ?? 'Inconnu',
      ),
      retraitesParMois: compter(retraites, (x) =>
        x.dateRetraite.slice(5, 7),
      ).sort((x, y) => x.k.localeCompare(y.k)),
    };
  }

  /** Les prévisions de l'année en Excel : une feuille par liste, sans volet figé. */
  async previsionExcel(u: UtilisateurConnecte, f: FiltresRetards) {
    const r = await this.prevision(u, f);
    const wb = new ExcelJS.Workbook();
    const dfr = (x: string) => x.split('-').reverse().join('/');
    const feuille = (
      nom: string,
      titre: string,
      entetes: string[],
      lignes: (string | number)[][],
    ) => {
      const ws = wb.addWorksheet(nom, {
        pageSetup: {
          paperSize: 9,
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
        },
      });
      for (const [t, gras] of ENTETE_MINISTERE)
        ws.addRow([t]).font = { bold: gras };
      ws.addRow([]);
      ws.addRow([titre]).font = { bold: true, size: 13 };
      ws.addRow([]);
      const t = ws.addRow(['N°', ...entetes]);
      t.font = { bold: true };
      t.eachCell((cell) => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFE4E4E7' },
        };
      });
      for (const [i, l] of lignes.entries()) ws.addRow([i + 1, ...l]);
      ws.columns.forEach(
        (col, i) => (col.width = i === 0 ? 6 : i === 1 ? 34 : 20),
      );
    };
    feuille(
      'Retraites',
      `DÉPARTS À LA RETRAITE EN ${r.annee} (${r.retraites.length})`,
      [
        'Nom et prénoms',
        'Matricule',
        'Statut',
        'Catégorie',
        'Grade',
        'Département',
        'Structure',
        'Né(e) le',
        'Retraite le',
        'Âge',
      ],
      r.retraites.map((x) => [
        x.nomComplet,
        x.matricule ?? '',
        x.statut === 'CONTRACTUEL' ? 'Contractuel' : 'Fonctionnaire',
        x.categorie === 'HORS_CATEGORIE'
          ? 'Hors catégorie'
          : (x.categorie ?? ''),
        x.grade ?? '',
        x.departement ?? '',
        x.structure ?? '',
        dfr(x.dateNaissance),
        dfr(x.dateRetraite),
        x.age,
      ]),
    );
    feuille(
      'Promotions et avancements',
      `PROMOTIONS ET AVANCEMENTS DUS EN ${r.annee} (${r.echeances.length})`,
      [
        'Nom et prénoms',
        'Matricule',
        'Nature',
        'Catégorie · échelle',
        'Département',
        'Structure',
        'Échelon actuel',
        'Dû le',
        'Échelon visé',
        'Changement',
        'Échelons déjà en retard',
        'Retraite avant',
      ],
      r.echeances.map((x) => [
        x.nomComplet,
        x.matricule ?? '',
        x.nature === 'PROMOTION' ? 'Promotion' : 'Avancement',
        [x.categorie, x.echelle ? `éch. ${x.echelle}` : null]
          .filter(Boolean)
          .join(' · '),
        x.departement ?? '',
        x.structure ?? '',
        x.echelonLibelle,
        dfr(x.date),
        x.echelonVise,
        x.changement ?? '',
        x.enRetard || '',
        x.retraiteAvant ? dfr(x.retraiteAvant) : '',
      ]),
    );
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
