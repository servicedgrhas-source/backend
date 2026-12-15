import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { reparerMiseEnFormeConditionnelle } from './excel';

/**
 * 15/12/2026 : un fichier reçu avec « valeurs en double » en couleur, réécrit par ExcelJS, sortait
 * avec des mises en forme conditionnelles vides : Excel le disait abîmé.
 */
describe('reparerMiseEnFormeConditionnelle', () => {
  const xmlDe = async (wb: ExcelJS.Workbook) => {
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
    return zip.file('xl/worksheets/sheet1.xml')!.async('string');
  };
  const classeur = () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Feuil1');
    ['A', 'B', 'A', 'C'].forEach((v, i) => (ws.getCell(`E${i + 1}`).value = v));
    const regles = ws as unknown as {
      conditionalFormattings: { ref: string; rules: object[] }[];
    };
    const style = {
      fill: {
        type: 'pattern',
        pattern: 'solid',
        bgColor: { argb: 'FFFFC7CE' },
      },
    };
    regles.conditionalFormattings = [
      {
        ref: 'E1:E4',
        rules: [{ type: 'duplicateValues', priority: 1, style }],
      },
      {
        ref: 'E1:E2 E4:E4',
        rules: [{ type: 'uniqueValues', priority: 2, style }],
      },
      { ref: 'E3', rules: [{ type: 'inconnue', priority: 3, style }] },
    ];
    return wb;
  };

  it('sans réparation, ExcelJS écrit des mises en forme vides (le défaut)', async () => {
    const xml = await xmlDe(classeur());
    expect(xml).toMatch(/<conditionalFormatting sqref="E1:E4"\/>/);
  });

  it('refait les doublons en formule, sans aucune mise en forme vide', async () => {
    const wb = classeur();
    reparerMiseEnFormeConditionnelle(wb);
    const xml = await xmlDe(wb);
    expect(xml).not.toMatch(/<conditionalFormatting[^>]*\/>/);
    expect(xml).toContain(
      'AND(E1&lt;&gt;&quot;&quot;,COUNTIF($E$1:$E$4,E1)&gt;1)',
    );
    expect(xml).toContain(
      'AND(E1&lt;&gt;&quot;&quot;,COUNTIF($E$1:$E$2,E1)+COUNTIF($E$4:$E$4,E1)=1)',
    );
    // la règle inconnue est laissée de côté, sa plage aussi
    expect(xml).not.toContain('sqref="E3"');
  });
});
