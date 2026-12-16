import { cleInspection } from './constats-terrain.service';

describe('Inspection écrite sur le terrain (15/12/2026)', () => {
  it('reconnaît la même inspection, écrite autrement', () => {
    expect(cleInspection('ICEG bzv 3')).toBe(
      cleInspection('Inspection ICEG BZV 3'),
    );
    expect(cleInspection('IEP Mfilou-Ngamaba')).toBe(
      cleInspection('IEPA MFILOU NGAMABA'),
    );
    expect(cleInspection('Inspection de Kintélé')).toBe(
      cleInspection('KINTELE'),
    );
  });
  it('l’ICEG et l’IEPA d’une même ville sont deux inspections', () => {
    expect(cleInspection('ICEG Mfilou Ngamaba')).not.toBe(
      cleInspection('Inspection IEP MFILOU-NGAMABA'),
    );
    expect(cleInspection('ICEG Mfilou Ngamaba')).not.toBe(
      cleInspection('Inspection MFILOU NGAMABA'),
    );
  });
});
