import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { Repository } from 'typeorm';
import { ParametresService } from '../core/core.service';
import { Departement } from '../entities';
import { ConfigEnrolementService } from './configuration';
import type { FiltresVolontaires } from './volontaires.service';
import { VolontairesService } from './volontaires.service';

/**
 * « Liste officielle » des communautaires (ou des volontaires) en poste (07/12/2026) : la mise en
 * page de la « LISTE DES ENSEIGNANTS COMMUNAUTAIRES 2026-2027 » de la DGRHAS (feuille « Liste
 * traitée ») : en-tête du ministère et de la République, titre, année scolaire, mois, classement
 * par département puis par cycle puis par nom, « Arrêté la présente liste à … noms », signature du
 * Directeur général, paysage, pied de page « Liste des …/année | Page | MEPPSA/MOIS ».
 *
 * Les colonnes que tient le registre des personnes en poste (choix de l'utilisateur), sauf le lieu
 * de service et la circonscription, pris dans l'école et l'inspection de la fiche (07/12/2026).
 */

const POLICE = 'Gill Sans MT Condensed';
const MOIS = [
  'JANVIER',
  'FÉVRIER',
  'MARS',
  'AVRIL',
  'MAI',
  'JUIN',
  'JUILLET',
  'AOÛT',
  'SEPTEMBRE',
  'OCTOBRE',
  'NOVEMBRE',
  'DÉCEMBRE',
];

/** Les cycles des communautaires, numérotés comme dans la liste de la DGRHAS (ordre du classement). */
const CYCLES_COMMUNAUTAIRES: Record<string, [number, string]> = {
  COM_PRESCOLAIRE: [1, '1-Préscolaire'],
  COM_PRIMAIRE: [2, '2-Primaire'],
  COM_ALPHABETISATION: [3, '3-Alphab.'],
  COM_POST_ALPHA: [3, '3-Alphab.'],
  COM_ADMINISTRATION: [4, '4-Admin.'],
  COM_COLLEGE: [5, '5-Collège'],
  COM_LYCEE: [6, '6-Lycée'],
};

/** Colonnes : titre (celui du fichier de la DGRHAS), largeur, taille du titre, taille du texte, centré. */
const COLONNES: [string, number, number, number, boolean][] = [
  ['N°', 5, 8, 8, true],
  ['NOMS ET PRÉNOMS', 32, 9, 10, false],
  ['DATE DE NAISS.', 10, 8, 9, true],
  ['LIEU DE NAIS.', 13, 8, 9, false],
  ['SEXE', 5, 8, 10, true],
  ['DIPLÔME', 14, 9, 9, false],
  ['SPÉCIALITÉ', 14, 9, 9, false],
  ['CYCLE', 10, 9, 9, false],
  ['DÉPARTEMENT', 13, 9, 10, false],
  ['LIEU DE SERVICE', 30, 9, 9, false],
  ['CIRCONSCRIPTION', 20, 9, 9, false],
  ['DATE DE PRISE DE SERVICE', 10, 8, 8, true],
  ['TÉLÉPHONE', 12, 8, 9, true],
];
/** Colonnes de dates (format jour/mois/année). */
const DATES = new Set([3, 12]);
/** Dernière colonne (titres fusionnés jusqu'à elle) et colonnes de la République et de la signature. */
const DERNIERE = COLONNES.length;
const REPUBLIQUE = DERNIERE - 2;
const SIGNATURE = 10;

type Cellule = string | number | Date | null;

const dateExcel = (iso: string | null | undefined) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const [a, m, j] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, j));
};

@Injectable()
export class ListeOfficielleService {
  constructor(
    private readonly volontaires: VolontairesService,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    private readonly config: ConfigEnrolementService,
    private readonly params: ParametresService,
  ) {}

  /**
   * Les personnes comptées au tableau de bord (fiche volontaire ou communautaire, admise, hors
   * retraits), avec l'école et l'inspection de la structure de leur fiche (07/12/2026 : « les
   * circonscriptions ne sont que les inspections »). Le lieu de service est le nom de l'école ; la
   * circonscription, la première inspection en remontant l'organigramme. Fiche rattachée plus haut
   * (DDEPPSA) : le texte du registre est gardé.
   */
  private async placement(ids: string[]) {
    const resultat = new Map<
      string,
      { ecole: string | null; inspection: string | null }
    >();
    if (!ids.length) return resultat;
    const fiches: { volontaireId: string; structureId: number | null }[] =
      await this.deps.manager.query(
        `SELECT DISTINCT ON ("volontaireId") "volontaireId", "structureId"
           FROM agent_recense
          WHERE "volontaireId" = ANY($1) AND statut IN ('VOLONTAIRE', 'COMMUNAUTAIRE')
            AND retrait IS NULL AND coalesce(contentieux->>'etat', 'CONFIRME') = 'CONFIRME'
          ORDER BY "volontaireId", ("structureId" IS NULL), id`,
        [ids],
      );
    const structures = new Map<
      number,
      {
        type: string;
        nom: string;
        sigle: string | null;
        parentId: number | null;
      }
    >(
      (
        await this.deps.manager.query<
          {
            id: number;
            type: string;
            nom: string;
            sigle: string | null;
            parentId: number | null;
          }[]
        >(`SELECT id, type, nom, sigle, "parentId" FROM structure`)
      ).map((x) => [x.id, x]),
    );
    for (const f of fiches) {
      const s =
        f.structureId != null ? structures.get(f.structureId) : undefined;
      if (!s) {
        resultat.set(f.volontaireId, { ecole: null, inspection: null });
        continue;
      }
      let inspection: string | null = null;
      // Remonter jusqu'à la première inspection (garde-fou contre une boucle)
      let x: typeof s | undefined = s;
      for (let i = 0; x && i < 10; i++) {
        if (x.type === 'INSPECTION') {
          // Le sigle, avec le préfixe du cycle (« IEPA Mfouati », « ICEG Bouenza 1 », « ILZ 5 »,
          // « IP Zabata ») plutôt que le nom en toutes lettres (07/12/2026)
          inspection = x.sigle?.trim() || x.nom;
          break;
        }
        x = x.parentId != null ? structures.get(x.parentId) : undefined;
      }
      resultat.set(f.volontaireId, {
        ecole: s.type === 'ETABLISSEMENT' ? s.nom : null,
        inspection,
      });
    }
    return resultat;
  }

  /** Le classeur Excel (mois : AAAA-MM). */
  async classeur(f: FiltresVolontaires, mois: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mois))
      throw new BadRequestException('Choisissez le mois de la liste.');
    const communautaires = f.population === 'COMMUNAUTAIRE';
    // Toujours les personnes en poste : la liste de ceux qui sont à leur poste ce mois-là
    const registre = await this.volontaires
      .requete({ ...f, statut: 'EN_POSTE', motif: undefined })
      .take(30000)
      .getMany();
    const nomDep = new Map(
      (await this.deps.find()).map((d) => [d.id, d.nom] as const),
    );
    const placement = await this.placement(registre.map((v) => v.id));
    // Les mêmes personnes que la carte « payés en bourse » du tableau de bord (07/12/2026) : sans
    // celles dont la fiche du personnel est devenue fonctionnaire ou contractuel, ou est retirée
    const comptes = registre.filter((v) => placement.has(v.id));

    const lignes = comptes.map((v) => {
      const cycle: [number, string] = communautaires
        ? (CYCLES_COMMUNAUTAIRES[v.categorie ?? ''] ?? [9, v.cycleBrut ?? ''])
        : [
            0,
            this.config.categorie(v.categorie, v.population)?.libelle ??
              v.cycleBrut ??
              '',
          ];
      const departement =
        (v.departementId ? nomDep.get(v.departementId) : null) ??
        v.departementBrut ??
        '';
      const valeurs: Cellule[] = [
        0,
        v.nomComplet,
        dateExcel(v.dateNaissance),
        v.lieuNaissance || null,
        v.genre ? v.genre.toUpperCase() : null,
        v.diplome || null,
        v.specialite || null,
        cycle[1] || null,
        departement || null,
        placement.get(v.id)?.ecole || v.etablissement || null,
        placement.get(v.id)?.inspection || v.circonscription || null,
        dateExcel(v.datePriseService),
        v.telephone || null,
      ];
      return { tri: [departement, cycle[0], v.nomNormalise] as const, valeurs };
    });
    // Département, puis cycle, puis nom (comme la liste de la DGRHAS)
    lignes.sort(
      (x, y) =>
        x.tri[0].localeCompare(y.tri[0], 'fr') ||
        x.tri[1] - y.tri[1] ||
        x.tri[2].localeCompare(y.tri[2], 'fr'),
    );

    const qui = communautaires ? 'COMMUNAUTAIRES' : 'VOLONTAIRES';
    const annee = this.params.get('ANNEE_SCOLAIRE');
    const [an, m] = mois.split('-').map(Number);
    const maintenant = new Date();
    const contenu = await construire({
      titre: `LISTE DES ENSEIGNANTS ${qui}`,
      annee,
      mois: `MOIS DE ${MOIS[m - 1]} ${an}`,
      piedGauche: `Liste des enseignants ${qui.toLowerCase()}/${annee}`,
      piedDroite: `MEPPSA/${MOIS[maintenant.getMonth()]} ${maintenant.getFullYear()}`,
      signataireTitre: this.params.get('DG_TITRE') || 'Le Directeur général,',
      signataireNom: this.params.get('DG_NOM') || '',
      lignes: lignes.map((l) => l.valeurs),
    });
    return {
      contenu,
      nom: `Liste des enseignants ${qui.toLowerCase()} ${annee} - ${MOIS[m - 1].toLowerCase()} ${an}.xlsx`,
    };
  }
}

/** Le classeur, mis en page comme la « Liste traitée » de la DGRHAS. */
async function construire(o: {
  titre: string;
  annee: string;
  mois: string;
  piedGauche: string;
  piedDroite: string;
  signataireTitre: string;
  signataireNom: string;
  lignes: Cellule[][];
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIGRHAS-MEPPSA';
  // Pas de volets figés (25/11/2026) : la page défile en entier
  const ws = wb.addWorksheet('Liste', {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      margins: {
        left: 0.25,
        right: 0.08,
        top: 0.49,
        bottom: 0.42,
        header: 0.3,
        footer: 0.3,
      },
    },
    headerFooter: {
      oddFooter: `&L${o.piedGauche}&CPage &P sur &N&R${o.piedDroite}`,
    },
  });
  const police = (taille: number, gras = false): Partial<ExcelJS.Font> => ({
    name: POLICE,
    size: taille,
    bold: gras,
  });
  COLONNES.forEach(([, l], i) => (ws.getColumn(i + 1).width = l));

  // En-tête : ministère à gauche (4 premières colonnes), République à droite (3 dernières)
  const gauche = [
    'MINISTERE DE L’ENSEIGNEMENT PRESCOLAIRE,',
    'PRIMAIRE, SECONDAIRE ET DE L’ALPHABETISATION',
    '-----------',
    'CABINET',
    '-----------',
    'DIRECTION GENERALE DES RESSOURCES HUMAINES ET',
    'DE L’ADMINISTRATION SCOLAIRE',
    '-----------',
  ];
  gauche.forEach((t, i) => {
    ws.mergeCells(i + 1, 1, i + 1, 4);
    const c = ws.getCell(i + 1, 1);
    c.value = t;
    c.font = police(11, true);
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  ['REPUBLIQUE DU CONGO', 'Unité - Travail - Progrès', '-----------'].forEach(
    (t, i) => {
      ws.mergeCells(i + 1, REPUBLIQUE, i + 1, DERNIERE);
      const c = ws.getCell(i + 1, REPUBLIQUE);
      c.value = t;
      c.font = police(10, true);
      c.alignment = { horizontal: 'center', vertical: 'middle' };
    },
  );
  for (const [ligne, texte, taille, hauteur] of [
    [10, o.titre, 14, 20.25],
    [11, `ANNEE SCOLAIRE ${o.annee}`, 12, 16.5],
    [13, o.mois, 12, 16.5],
  ] as const) {
    ws.mergeCells(ligne, 1, ligne, DERNIERE);
    const c = ws.getCell(ligne, 1);
    c.value = texte;
    c.font = police(taille, true);
    c.alignment = { horizontal: 'center' };
    ws.getRow(ligne).height = hauteur;
  }

  // Titres des colonnes (ligne 15)
  const bord: Partial<ExcelJS.Borders> = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };
  const titres = ws.getRow(15);
  COLONNES.forEach(([t, , taille], i) => {
    const c = titres.getCell(i + 1);
    c.value = t;
    c.font = police(taille, true);
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = bord;
  });
  titres.height = 38.25;

  // Les personnes (à partir de la ligne 16)
  o.lignes.forEach((valeurs, i) => {
    const r = ws.getRow(16 + i);
    valeurs.forEach((v, j) => {
      const c = r.getCell(j + 1);
      c.value = j === 0 ? i + 1 : v;
      const [, , , taille, centre] = COLONNES[j];
      c.font = police(taille);
      c.alignment = {
        vertical: 'middle',
        wrapText: true,
        ...(centre ? { horizontal: 'center' as const } : {}),
      };
      c.border = bord;
      if (DATES.has(j + 1)) c.numFmt = 'dd/mm/yyyy';
    });
  });
  const fin = 15 + o.lignes.length;
  ws.autoFilter = {
    from: { row: 15, column: 1 },
    to: { row: Math.max(fin, 16), column: DERNIERE },
  };

  // Arrêté de la liste et signature du Directeur général
  // Espace ordinaire entre les milliers (« 11 580 ») : l'espace fine de Intl s'affiche mal en Gill Sans
  const n = new Intl.NumberFormat('fr-FR')
    .format(o.lignes.length)
    .replace(/\s/g, ' ');
  const texte = (ligne: number, col: number, t: string, gras = false) => {
    const c = ws.getCell(ligne, col);
    c.value = t;
    c.font = police(12, gras);
  };
  texte(fin + 2, 2, `Arrêté la présente liste à ${n} noms.`);
  texte(fin + 3, SIGNATURE, 'Fait à Brazzaville, le');
  texte(fin + 5, SIGNATURE, o.signataireTitre);
  if (o.signataireNom) texte(fin + 10, SIGNATURE, o.signataireNom, true);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
