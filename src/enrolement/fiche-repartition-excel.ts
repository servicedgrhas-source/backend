import type ExcelJS from 'exceljs';

/**
 * La fiche de répartition en Excel, à l'identique de celle du chef (07/12/2026) : « Fiche relative à
 * la répartition de N volontaires de l'enseignement à recruter et incidence mensuelle ». En-tête du
 * ministère à gauche, République à droite ; une ligne par cycle et spécialité, une colonne par
 * département, puis effectif total, taux de bourse, montants mensuel et annuel, reçus ; un total gris
 * par groupe et le total général. Une seule page A4 en paysage.
 */

interface CaseFiche {
  quota: number;
}
interface LigneFiche {
  cycle: string;
  specialite: string;
  taux: number;
  recus: number;
  effectif: number;
  montantMensuel: number;
  montantAnnuel: number;
  cases: CaseFiche[];
}
interface SommeFiche {
  parDepartement: number[];
  effectif: number;
  montantMensuel: number;
  montantAnnuel: number;
  recus: number;
}
export interface FicheRepartition {
  volontaires: number;
  anneeScolaire: string;
  departements: { court: string }[];
  groupes: {
    code: string;
    total: string;
    lignes: LigneFiche[];
    somme: SommeFiche;
  }[];
  general: SommeFiche;
}

const POLICE = 'Calibri';
const majuscules = (t: string) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

export function feuilleFiche(wb: ExcelJS.Workbook, f: FicheRepartition) {
  const nDep = f.departements.length;
  // Colonnes : cycle, spécialité, départements, effectif, taux, mensuel, annuel, reçus
  const COL_DEP = 3;
  const COL_EFFECTIF = COL_DEP + nDep;
  const DERNIERE = COL_EFFECTIF + 4;
  const ws = wb.addWorksheet('Fiche de répartition', {
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      horizontalCentered: true,
      margins: {
        left: 0.25,
        right: 0.25,
        top: 0.4,
        bottom: 0.4,
        header: 0.2,
        footer: 0.2,
      },
    },
    headerFooter: { oddFooter: '&CPage &P sur &N' },
  });
  const police = (taille: number, gras = false): Partial<ExcelJS.Font> => ({
    name: POLICE,
    size: taille,
    bold: gras,
  });
  ws.getColumn(1).width = 13;
  ws.getColumn(2).width = 17;
  for (let i = 0; i < nDep; i++) ws.getColumn(COL_DEP + i).width = 8;
  [10, 10, 14, 15, 8].forEach(
    (w, i) => (ws.getColumn(COL_EFFECTIF + i).width = w),
  );

  // En-tête : ministère à gauche, République à droite
  const gauche = [
    'MINISTERE DE L’ENSEIGNEMENT PRESCOLAIRE, PRIMAIRE,',
    'SECONDAIRE ET DE L’ALPHABETISATION',
    '-----------',
    'CABINET',
    '-----------',
    'DIRECTION GENERALE DES RESSOURCES HUMAINES ET',
    'DE L’ADMINISTRATION SCOLAIRE',
    '-----------',
  ];
  gauche.forEach((t, i) => {
    ws.mergeCells(i + 1, 1, i + 1, 7);
    const c = ws.getCell(i + 1, 1);
    c.value = t;
    c.font = police(i === 3 ? 12 : 10, true);
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  ['REPUBLIQUE DU CONGO', 'Unité - Travail - Progrès', '-----------'].forEach(
    (t, i) => {
      ws.mergeCells(i + 1, COL_EFFECTIF, i + 1, DERNIERE);
      const c = ws.getCell(i + 1, COL_EFFECTIF);
      c.value = t;
      c.font = police(i === 1 ? 10 : 11, true);
      c.alignment = { horizontal: 'center', vertical: 'middle' };
    },
  );
  for (const [ligne, texte, taille] of [
    [10, `FICHE RELATIVE A LA REPARTITION DE ${f.volontaires} VOLONTAIRES`, 14],
    [11, 'DE L’ENSEIGNEMENT A RECRUTER ET INCIDENCE MENSUELLE', 14],
    [13, `ANNEE SCOLAIRE ${f.anneeScolaire}`, 12],
  ] as const) {
    ws.mergeCells(ligne, 1, ligne, DERNIERE);
    const c = ws.getCell(ligne, 1);
    c.value = texte;
    c.font = police(taille, true);
    c.alignment = { horizontal: 'center' };
    ws.getRow(ligne).height = taille === 14 ? 19 : 17;
  }

  const bord: Partial<ExcelJS.Borders> = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };
  const gris: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFBFBFBF' },
  };
  const ecrire = (
    l: number,
    col: number,
    valeur: ExcelJS.CellValue,
    o: {
      gras?: boolean;
      centre?: boolean;
      nombre?: boolean;
      fond?: boolean;
      taille?: number;
    } = {},
  ) => {
    const c = ws.getCell(l, col);
    c.value = valeur;
    c.font = police(o.taille ?? 10, o.gras);
    c.border = bord;
    c.alignment = {
      horizontal: o.centre === false ? 'left' : 'center',
      vertical: 'middle',
      wrapText: true,
    };
    if (o.nombre) c.numFmt = '#,##0';
    if (o.fond) c.fill = gris;
  };

  // Titres du tableau (deux lignes : « DEPARTEMENTS » au-dessus des noms)
  const T1 = 15;
  const T2 = 16;
  const titre2 = (col: number, texte: string) => {
    ws.mergeCells(T1, col, T2, col);
    ecrire(T1, col, texte, { gras: true });
  };
  titre2(1, 'CYCLE');
  titre2(2, 'SPECIALITE');
  ws.mergeCells(T1, COL_DEP, T1, COL_EFFECTIF - 1);
  ecrire(T1, COL_DEP, 'DEPARTEMENTS', { gras: true, taille: 11 });
  f.departements.forEach((d, i) =>
    ecrire(T2, COL_DEP + i, majuscules(d.court), { gras: true, taille: 9 }),
  );
  titre2(COL_EFFECTIF, 'EFFECTIF TOTAL');
  titre2(COL_EFFECTIF + 1, 'TAUX DE BOURSE');
  titre2(COL_EFFECTIF + 2, 'MONTANT MENSUEL');
  titre2(COL_EFFECTIF + 3, 'MONTANT ANNUEL');
  titre2(COL_EFFECTIF + 4, 'Reçus');
  ws.getRow(T1).height = 18;
  ws.getRow(T2).height = 30;

  let l = T2 + 1;
  const ligneTotal = (texte: string, s: SommeFiche) => {
    ws.mergeCells(l, 1, l, 2);
    ecrire(l, 1, majuscules(texte), { gras: true, fond: true });
    s.parDepartement.forEach((n, i) =>
      ecrire(l, COL_DEP + i, n, { gras: true, fond: true, nombre: true }),
    );
    ecrire(l, COL_EFFECTIF, s.effectif, {
      gras: true,
      fond: true,
      nombre: true,
    });
    ecrire(l, COL_EFFECTIF + 1, null, { fond: true });
    ecrire(l, COL_EFFECTIF + 2, s.montantMensuel, {
      gras: true,
      fond: true,
      nombre: true,
    });
    ecrire(l, COL_EFFECTIF + 3, s.montantAnnuel, {
      gras: true,
      fond: true,
      nombre: true,
    });
    ecrire(l, COL_EFFECTIF + 4, s.recus, {
      gras: true,
      fond: true,
      nombre: true,
    });
    ws.getRow(l).height = 26;
    l++;
  };
  for (const g of f.groupes) {
    // Colonne « Cycle » : une seule case pour les lignes qui se suivent avec le même cycle
    let debut = l;
    g.lignes.forEach((x, i) => {
      ecrire(l, 1, majuscules(x.cycle), { gras: true });
      ecrire(l, 2, majuscules(x.specialite), { centre: false, taille: 9 });
      x.cases.forEach((c, j) =>
        ecrire(l, COL_DEP + j, c.quota, { nombre: true, taille: 11 }),
      );
      ecrire(l, COL_EFFECTIF, x.effectif, { nombre: true, taille: 11 });
      ecrire(l, COL_EFFECTIF + 1, x.taux || null, { nombre: true });
      ecrire(l, COL_EFFECTIF + 2, x.montantMensuel || (x.taux ? 0 : '-'), {
        nombre: true,
      });
      ecrire(l, COL_EFFECTIF + 3, x.montantAnnuel || (x.taux ? 0 : '-'), {
        nombre: true,
      });
      ecrire(l, COL_EFFECTIF + 4, x.recus, { nombre: true });
      ws.getRow(l).height = 17;
      const suivant = g.lignes[i + 1];
      if (!suivant || suivant.cycle !== x.cycle) {
        if (l > debut) ws.mergeCells(debut, 1, l, 1);
        debut = l + 1;
      }
      l++;
    });
    ligneTotal(g.total, g.somme);
  }
  ligneTotal('Total général', f.general);
  return ws;
}
