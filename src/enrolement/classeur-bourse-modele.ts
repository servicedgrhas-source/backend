import ExcelJS from 'exceljs';

/**
 * Le classeur de la bourse copié à l'identique sur « Bourse Octobre 2026 Final.xlsx » (DGRHAS,
 * 03/12/2026) : « Liste générale » (en-tête du cabinet), une feuille par département (« 1-Bouenza »…,
 * en-tête de la DGRHAS, un bloc par cycle avec son total et la signature), « RECAP » (trois lignes
 * par département, formules) et « RETRAITS » (liste des enseignants retirés). Mêmes textes, polices
 * (Gill Sans MT Condensed, Calibri), largeurs, hauteurs, marges et pieds de page que le modèle.
 * Le même document sert à l'Excel et à l'impression (PDF).
 */

/** Une personne d'une liste de paiement (liste générale, département, ajoutés). */
export interface LigneListeModele {
  nom: string;
  cycle: string;
  departement: string;
  etablissement: string;
  vague: string;
  montant: number;
  telephone: string;
  obs: string;
}

export interface BlocModele {
  /** « CYCLES : PRESCOLAIRE-PRIMAIRE-DEMA-ADM. SCOLAIRE (120) » ; sans titre pour la liste générale. */
  titre: string | null;
  lignes: LigneListeModele[];
}

export interface FeuilleListeModele {
  type: 'LISTE';
  nom: string;
  /** CABINET : en-tête court de la liste générale ; DGRHAS : celui des feuilles des départements. */
  entete: 'CABINET' | 'DGRHAS';
  titre: string;
  periode: string;
  /** « LISTE GENERALE / EFF : 2915 » (liste générale seulement). */
  sousTitre: string | null;
  blocs: BlocModele[];
  signature: boolean;
  pied: { gauche: string; droite: string } | null;
}

/** Une personne retirée de la bourse (feuille RETRAITS). */
export interface LigneRetraitModele {
  nom: string;
  cycle: string;
  departement: string;
  montant: number;
  /** Mois de bourse payés alors que la personne était déjà prise en charge. */
  mois: number;
  obs: string;
  date: string;
  /** Pour l'écran seulement (pas dans l'Excel) : la personne au registre. */
  volontaireId?: string | null;
  /** Écran seulement : qui l'a retiré, et comment (import, pointage d'avant le 03/12…). */
  par?: string | null;
  comment?: string | null;
}

export interface FeuilleRetraitsModele {
  type: 'RETRAITS';
  nom: string;
  titre: string;
  /** Une ligne sous le titre (bottin, état des demandes) ; le modèle n'en a pas. */
  sousTitre: string | null;
  lignes: LigneRetraitModele[];
  pied: { gauche: string; droite: string };
}

export interface FeuilleRecapModele {
  type: 'RECAP';
  nom: string;
  titre: string;
  periode: string;
  departements: {
    nom: string;
    cycles: { libelle: string; effectif: number; montant: number }[];
  }[];
  arrete: string;
  pied: { gauche: string; droite: string };
}

export type FeuilleModele =
  FeuilleListeModele | FeuilleRetraitsModele | FeuilleRecapModele;

export interface ClasseurModele {
  nomFichier: string;
  feuilles: FeuilleModele[];
  signature: { titre: string; nom: string };
}

/** Le format comptable du modèle. */
export const FORMAT_MONTANT =
  '_-* #,##0\\ _€_-;\\-* #,##0\\ _€_-;_-* "-"??\\ _€_-;_-@_-';
const GILL = 'Gill Sans MT Condensed';
const CALIBRI = 'Calibri';
const fin: Partial<ExcelJS.Border> = { style: 'thin' };
const bord: Partial<ExcelJS.Borders> = {
  top: fin,
  left: fin,
  bottom: fin,
  right: fin,
};

export const COLONNES_LISTE = [
  'N°',
  'Noms et prénoms',
  'Cycle',
  'Départ.',
  'Etablissement          (à compléter',
  'Vague',
  'Montant',
  'CNI',
  'Emargement',
  'Téléphone',
  'Obs.',
];
export const COLONNES_RETRAITS = [
  'N°',
  'Noms et prénoms',
  'Cycle',
  'Départ.',
  'Montant par mois',
  'Nombre de mois',
  'Total',
  'Obs',
  'Date Prise en charge',
];

/** « Département de la Bouenza », « du Pool », « des Plateaux », « de Brazzaville » (pieds du modèle). */
export function departementDe(nom: string) {
  const n = nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (/BRAZZAVILLE|POINTE-NOIRE/.test(n)) return `Département de ${nom}`;
  if (/PLATEAUX/.test(n)) return `Département des ${nom}`;
  if (/DJOUE|KOUILOU|NIARI|NKENI|POOL/.test(n)) return `Département du ${nom}`;
  return `Département de la ${nom}`;
}

type Ws = ExcelJS.Worksheet;

const ecrire = (
  ws: Ws,
  l: number,
  c1: number,
  c2: number,
  v: string,
  font: Partial<ExcelJS.Font>,
  horizontal: 'center' | 'left' = 'center',
) => {
  if (c2 > c1) ws.mergeCells(l, c1, l, c2);
  const cell = ws.getCell(l, c1);
  cell.value = v;
  cell.font = font;
  cell.alignment = { horizontal, vertical: 'middle' };
};

const hauteurs = (ws: Ws, h: [number, number][]) => {
  for (const [l, x] of h) ws.getRow(l).height = x;
};

const pied = (
  p: { gauche: string; droite: string } | null,
  centre = 'Page &P sur &N',
) =>
  p
    ? `&L&"-,Gras"&10${p.gauche}&C${centre}&R&"-,Gras"&10${p.droite}`
    : `&C${centre}`;

/** La ligne des titres d'un tableau. */
function titres(ws: Ws, l: number, colonnes: string[], hauteur: number) {
  const r = ws.getRow(l);
  r.height = hauteur;
  colonnes.forEach((t, i) => {
    const c = r.getCell(i + 1);
    c.value = t;
    c.font = { name: GILL, size: 11, bold: true };
    c.alignment = {
      horizontal: 'center',
      vertical: 'middle',
      wrapText: /Etablissement|Vague|Montant|mois|Date/.test(t),
    };
    c.border = bord;
  });
}

function feuilleListe(
  wb: ExcelJS.Workbook,
  f: FeuilleListeModele,
  sig: ClasseurModele['signature'],
) {
  const cabinet = f.entete === 'CABINET';
  const ws = wb.addWorksheet(f.nom.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '), {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      margins: cabinet
        ? {
            left: 0.4166666666666667,
            right: 0.21666666666666667,
            top: 0.75,
            bottom: 0.4895833333333333,
            header: 0.3,
            footer: 0.3,
          }
        : {
            left: 0.4895833333333333,
            right: 0.375,
            top: 0.375,
            bottom: 0.75,
            header: 0.3,
            footer: 0.3,
          },
    },
    headerFooter: { oddFooter: pied(f.pied) },
  });
  ws.views = [{ style: 'pageLayout' }];
  const g12 = { name: cabinet ? GILL : CALIBRI, size: 12, bold: true };
  const d11 = { ...g12, size: cabinet ? 11 : 12 };
  // L'en-tête : le ministère à gauche, la République à droite
  const [g2, d1, d2] = cabinet ? [4, 9, 10] : [5, 8, 10];
  ecrire(ws, 1, 1, g2, "MINISTERE DE L'ENSEIGNEMENT PRESCOLAIRE, ", g12);
  ecrire(ws, 1, d1, d2, 'REPUBLIQUE DU CONGO', g12);
  ecrire(ws, 2, 1, g2, "PRIMAIRE, SECONDAIRE ET DE L'ALPHABETISATION", g12);
  ecrire(ws, 2, d1, d2, 'Unité - Travail - Progrès', d11);
  ecrire(ws, 3, 1, g2, '-----------', g12);
  ecrire(ws, 3, d1, d2, '-----------', d11);
  ecrire(ws, 4, 1, g2, 'CABINET', g12);
  ecrire(ws, 5, 1, g2, '-----------', g12);
  const t14 = { name: cabinet ? GILL : CALIBRI, size: 14, bold: true };
  let l: number;
  if (cabinet) {
    hauteurs(ws, [
      [1, 16.5],
      [2, 16.5],
      [3, 16.5],
      [4, 16.5],
      [5, 16.5],
      [6, 16.5],
      [7, 15.75],
      [8, 8.25],
      [9, 16.15],
      [10, 15.75],
      [11, 20.25],
      [12, 15.75],
    ]);
    ecrire(ws, 7, 1, 10, f.titre, t14);
    ecrire(ws, 9, 1, 10, f.periode, t14);
    if (f.sousTitre) ecrire(ws, 11, 1, 10, f.sousTitre, t14);
    l = 13;
  } else {
    const c11 = { name: CALIBRI, size: 11, bold: true };
    ecrire(ws, 6, 1, 5, 'DIRECTION GENERALE DES RESSOURCES HUMAINES ', c11);
    ecrire(ws, 7, 1, 5, "ET DE L'ADMINISTRATION SCOLAIRE", c11);
    ecrire(ws, 8, 1, 5, '-----------', c11);
    hauteurs(ws, [
      [1, 14.1],
      [2, 14.1],
      [3, 9],
      [4, 13.5],
      [5, 9.75],
      [6, 14.1],
      [7, 14.1],
      [8, 7.5],
      [9, 7.5],
      [10, 15.75],
      [11, 8.25],
      [12, 20.25],
      [13, 15.75],
      [14, 15.75],
      [15, 11.25],
      [16, 11.25],
      [18, 15],
    ]);
    ecrire(ws, 10, 1, 10, f.titre, t14);
    ecrire(ws, 12, 1, 10, f.periode, t14);
    if (f.sousTitre) ecrire(ws, 14, 1, 10, f.sousTitre, t14);
    l = 17;
  }
  let dernierTotal = l;
  for (const b of f.blocs) {
    if (b.titre) {
      ecrire(ws, l, 1, 10, b.titre, { name: GILL, size: 14, bold: true });
      ws.getRow(l).height = 15;
      l += 2;
    }
    titres(ws, l, COLONNES_LISTE, 31.5);
    const premiere = l + 1;
    b.lignes.forEach((p, i) => {
      const r = ws.getRow(premiere + i);
      r.height = cabinet ? 13.5 : 15.75;
      [
        i + 1,
        p.nom,
        p.cycle,
        p.departement,
        p.etablissement,
        p.vague,
        p.montant,
        '',
        '',
        p.telephone,
        p.obs,
      ].forEach((v, k) => {
        const c = r.getCell(k + 1);
        c.value = v;
        c.font = { name: GILL, size: 11 };
        c.border = bord;
        c.alignment = {
          vertical: 'middle',
          horizontal: [0, 5, 7].includes(k)
            ? 'center'
            : [2, 3, 4, 8].includes(k)
              ? 'left'
              : undefined,
          wrapText: [1, 3, 5, 6].includes(k),
        };
        if (k === 6) c.numFmt = FORMAT_MONTANT;
      });
    });
    const derniere = premiere + b.lignes.length - 1;
    const lt = premiere + b.lignes.length;
    const rt = ws.getRow(lt);
    rt.height = 15.2;
    for (let k = 1; k <= COLONNES_LISTE.length; k++) {
      const c = rt.getCell(k);
      c.font = { name: GILL, size: 11, bold: k === 2 || k === 7 };
      c.border = bord;
    }
    rt.getCell(2).value = 'TOTAL';
    const total = b.lignes.reduce((s, p) => s + p.montant, 0);
    const ct = rt.getCell(7);
    ct.value = b.lignes.length
      ? { formula: `SUM(G${premiere}:G${derniere})`, result: total }
      : 0;
    ct.numFmt = FORMAT_MONTANT;
    ct.alignment = { horizontal: 'center' };
    dernierTotal = lt;
    l = lt + 2;
  }
  if (f.signature) {
    const s = (ligne: number, v: string, gras = false) => {
      const c = ws.getCell(ligne, 8);
      c.value = v;
      c.font = { name: CALIBRI, size: 12, bold: gras };
    };
    s(dernierTotal + 2, 'Fait à Brazzaville, le');
    s(dernierTotal + 4, sig.titre);
    s(dernierTotal + 10, sig.nom, true);
  }
  const largeurs = cabinet
    ? [5.7, 30.4, 9.4, 8, 11.3, 12.4, 13.4, 30.1, 10.3, 9.7, 11.7]
    : [4.9, 31, 11, 7, 15.9, 8.3, 12.4, 23.3, 9.7, 13.1, 12.4];
  largeurs.forEach((w, i) => (ws.getColumn(i + 1).width = w));
}

function feuilleRetraits(wb: ExcelJS.Workbook, f: FeuilleRetraitsModele) {
  const ws = wb.addWorksheet(f.nom.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '), {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      margins: {
        left: 0.3229166666666667,
        right: 0.11458333333333333,
        top: 0.4791666666666667,
        bottom: 0.5208333333333334,
        header: 0.3,
        footer: 0.3,
      },
    },
    headerFooter: { oddFooter: pied(f.pied) },
  });
  ws.views = [{ style: 'pageLayout' }];
  const c12 = { name: CALIBRI, size: 12, bold: true };
  const c11 = { ...c12, size: 11 };
  ecrire(ws, 1, 1, 4, "MINISTERE DE L'ENSEIGNEMENT PRESCOLAIRE, ", c12);
  ecrire(ws, 1, 7, 9, 'REPUBLIQUE DU CONGO', c12);
  ecrire(ws, 2, 1, 4, "PRIMAIRE, SECONDAIRE ET DE L'ALPHABETISATION", c12);
  ecrire(ws, 2, 7, 9, 'Unité * Travail * Progrès', c11);
  ecrire(ws, 3, 1, 4, '*************', c12);
  ecrire(ws, 3, 7, 9, '-----------', c11);
  ecrire(ws, 4, 1, 4, 'CABINET', c12);
  ecrire(ws, 5, 1, 4, '*************', c12);
  ecrire(ws, 8, 1, 8, f.titre, { name: CALIBRI, size: 14, bold: true });
  ws.getRow(8).height = 18.75;
  if (f.sousTitre) {
    ecrire(ws, 9, 1, 8, f.sousTitre, c12);
    ws.getRow(9).height = 16.5;
  }
  titres(ws, 11, COLONNES_RETRAITS, 31.5);
  f.lignes.forEach((p, i) => {
    const l = 12 + i;
    const r = ws.getRow(l);
    [
      i + 1,
      p.nom,
      p.cycle,
      p.departement,
      p.montant,
      p.mois,
      { formula: `PRODUCT(E${l}*F${l})`, result: p.montant * p.mois },
      p.obs,
      p.date,
    ].forEach((v, k) => {
      const c = r.getCell(k + 1);
      c.value = v;
      c.font = { name: GILL, size: 11 };
      c.border = bord;
      c.alignment = {
        vertical: 'middle',
        horizontal:
          k === 1 || k === 2 ? undefined : k === 3 ? 'left' : 'center',
        wrapText: k === 1 || k === 7,
      };
      if (k === 4 || k === 6) c.numFmt = FORMAT_MONTANT;
    });
  });
  [7.3, 26.4, 8.9, 8.6, 8.3, 9.3, 8.6, 15.9, 11.7, 10.7].forEach(
    (w, i) => (ws.getColumn(i + 1).width = w),
  );
}

function feuilleRecap(
  wb: ExcelJS.Workbook,
  f: FeuilleRecapModele,
  sig: ClasseurModele['signature'],
) {
  const ws = wb.addWorksheet(f.nom, {
    pageSetup: {
      orientation: 'portrait',
      paperSize: 9,
      margins: {
        left: 0.5,
        right: 0.13541666666666666,
        top: 0.53125,
        bottom: 1.0625,
        header: 0.3,
        footer: 0.3,
      },
    },
    headerFooter: { oddFooter: pied(f.pied) },
  });
  ws.views = [{ style: 'pageLayout' }];
  const c12 = { name: CALIBRI, size: 12, bold: true };
  ecrire(ws, 1, 1, 5, "MINISTERE DE L'ENSEIGNEMENT PRESCOLAIRE, ", c12);
  ecrire(ws, 1, 7, 8, 'REPUBLIQUE DU CONGO', c12);
  ecrire(ws, 2, 1, 5, "PRIMAIRE, SECONDAIRE ET DE L'ALPHABETISATION", c12);
  ecrire(ws, 2, 7, 8, 'Unité - Travail - Progrès', c12);
  ecrire(ws, 3, 1, 5, '-----------', c12);
  ecrire(ws, 3, 7, 8, '-----------', c12);
  ecrire(ws, 4, 1, 5, 'CABINET', c12);
  ecrire(ws, 5, 1, 5, '-----------', c12);
  ecrire(ws, 6, 1, 5, 'DIRECTION GENERALE DES RESSOURCES HUMAINES ', c12);
  ecrire(ws, 7, 1, 5, "ET DE L'ADMINISTRATION SCOLAIRE", c12);
  ecrire(ws, 8, 1, 5, '-----------', c12);
  const c14 = { name: CALIBRI, size: 14, bold: true };
  ecrire(ws, 12, 1, 8, f.titre, c14);
  ecrire(ws, 14, 1, 9, f.periode, c14);
  ecrire(ws, 16, 1, 8, 'RECAPITULATIF ', c14);
  hauteurs(ws, [
    [1, 15.75],
    [2, 15.75],
    [3, 15.75],
    [4, 13.5],
    [5, 17.25],
    [6, 15],
    [7, 18],
    [8, 16.5],
    [12, 18.75],
    [13, 9],
    [14, 18.75],
    [15, 15.75],
    [16, 18.75],
    [17, 18.75],
  ]);
  const cellule = (
    l: number,
    c: number,
    v: ExcelJS.CellValue,
    o: {
      taille?: number;
      gras?: boolean;
      h?: 'center' | 'left';
      fmt?: boolean;
    },
  ) => {
    const x = ws.getCell(l, c);
    x.value = v;
    x.font = { name: GILL, size: o.taille ?? 11, bold: o.gras };
    x.alignment = { horizontal: o.h, vertical: 'middle' };
    x.border = bord;
    if (o.fmt) x.numFmt = FORMAT_MONTANT;
  };
  [
    'N°',
    'Département',
    'Cycle',
    'Effectif',
    'Montant/mois',
    'Nbre de mois',
    'Total Cycle',
    'Total Département',
  ].forEach((t, i) =>
    cellule(19, i + 1, t, {
      gras: true,
      h: 'center',
      taille: i >= 3 && i <= 5 ? 12 : 11,
    }),
  );
  let l = 20;
  f.departements.forEach((d, i) => {
    const n = Math.max(1, d.cycles.length);
    const debut = l;
    d.cycles.forEach((c, k) => {
      const x = l + k;
      cellule(x, 1, k === 0 ? i + 1 : null, { h: 'center' });
      cellule(x, 2, k === 0 ? d.nom.toUpperCase() : null, { h: 'left' });
      cellule(x, 3, c.libelle, {});
      cellule(x, 4, c.effectif || null, { taille: 12, h: 'center' });
      cellule(x, 5, c.effectif ? c.montant : null, {
        taille: 12,
        h: 'center',
        fmt: true,
      });
      cellule(x, 6, c.effectif ? 1 : null, { taille: 12, h: 'center' });
      cellule(
        x,
        7,
        {
          formula: `PRODUCT(D${x}*E${x}*F${x})`,
          result: c.effectif * c.montant,
        },
        { fmt: true },
      );
      cellule(x, 8, null, { h: 'center', fmt: true });
    });
    const fin = l + n - 1;
    if (n > 1) {
      ws.mergeCells(debut, 1, fin, 1);
      ws.mergeCells(debut, 2, fin, 2);
      ws.mergeCells(debut, 8, fin, 8);
    }
    ws.getCell(debut, 8).value = {
      formula: `SUM(${d.cycles.map((_, k) => `G${debut + k}`).join('+')})`,
      result: d.cycles.reduce((s, c) => s + c.effectif * c.montant, 0),
    };
    l += n;
  });
  const lt = l;
  const tous = f.departements.flatMap((d) => d.cycles);
  const montantT = tous.reduce((s, c) => s + c.effectif * c.montant, 0);
  for (let c = 1; c <= 8; c++)
    cellule(lt, c, null, { gras: true, taille: c <= 6 ? 12 : 11, h: 'center' });
  ws.mergeCells(lt, 1, lt, 3);
  ws.getCell(lt, 1).value = 'TOTAL GENERAL';
  ws.getCell(lt, 4).value = {
    formula: `SUM(D20:D${lt - 1})`,
    result: tous.reduce((s, c) => s + c.effectif, 0),
  };
  for (const c of [7, 8]) {
    const x = ws.getCell(lt, c);
    x.value = {
      formula: `SUM(${c === 7 ? 'G' : 'H'}20:${c === 7 ? 'G' : 'H'}${lt - 1})`,
      result: montantT,
    };
    x.numFmt = FORMAT_MONTANT;
    x.alignment = {};
  }
  const a = ws.getCell(lt + 2, 1);
  a.value = f.arrete;
  a.font = { name: GILL, size: 11 };
  a.alignment = { horizontal: 'left' };
  const s = (ligne: number, v: string, gras = false) => {
    const c = ws.getCell(ligne, 6);
    c.value = v;
    c.font = { name: CALIBRI, size: 12, bold: gras };
  };
  s(lt + 5, 'Fait à Brazzaville, le');
  s(lt + 7, sig.titre);
  s(lt + 12, sig.nom, true);
  [4.57, 9.86, 25.71, 7.43, 9.71, 10.43, 13.71, 13.86].forEach(
    (w, i) => (ws.getColumn(i + 1).width = w),
  );
}

/** Le classeur Excel au modèle. */
export async function classeurModele(doc: ClasseurModele): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIGRHAS-MEPPSA';
  for (const f of doc.feuilles)
    if (f.type === 'LISTE') feuilleListe(wb, f, doc.signature);
    else if (f.type === 'RETRAITS') feuilleRetraits(wb, f);
    else feuilleRecap(wb, f, doc.signature);
  if (!wb.worksheets.length) wb.addWorksheet('Vide');
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
