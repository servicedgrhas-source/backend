import { ATTRIBUTIONS_DGES_DGAENF } from './attributions-dges-dgaenf';

/** Sigles des directions, services et bureaux de la DGES et de la DGAENF dans l'organigramme en ligne (05/12/2026). */
const SIGLES =
  'DCEG DCEG-SP DCEG-SP-BEFP DCEG-SP-BASD DCEG-SP-BRPE DCEG-SE DCEG-SE-BSAPA DCEG-SE-BSEP DCEG-SE-BS DLEG DLEG-SP DLEG-SP-BEFP DLEG-SP-BASD DLEG-SP-BRPE DLEG-SE DLEG-SE-BSAP DLEG-SE-BSEP DLEG-SE-BS DOOS DOOS-SOSS DOOS-SOSS-BDI DOOS-SOSS-BSEB DOOS-SOSS-BOS1 DOOS-SOSS-BOS2 DOOS-SBAS DOOS-SBAS-BARB DOOS-SBAS-BGCB DOOS-SBAS-BC DOOS-SACS DOOS-SACS-BACA DOOS-SACS-BASL DOOS-SACS-BAP DOOS-SHAS DOOS-SHAS-BHA DOOS-SHAS-BSS DAAF-DGES DAAF-DGES-SAARH DAAF-DGES-SAARH-BAA DAAF-DGES-SAARH-BRH DAAF-DGES-SFM DAAF-DGES-SFM-BF DAAF-DGES-SFM-BM DAAF-DGES-SAD DAAF-DGES-SAD-BA DAAF-DGES-SAD-BD SD-DGES SD-DGES-BC SD-DGES-BE SD-DGES-BRP DENFES DENFES-SENF DENFES-SENF-BCMD DENFES-SENF-BAEA DENFES-SENF-BRRS DENFES-SAPEQ DENFES-SAPEQ-BAMD DENFES-SAPEQ-BAP DENFES-SAPEQ-BAV DAA DAA-SA DAA-SA-BDRA DAA-SA-BEAPA DAA-SPLN DAA-SPLN-BALN DAA-SPLN-BPSLN DAAF-DGAENF DAAF-DGAENF-SAARH DAAF-DGAENF-SAARH-BAA DAAF-DGAENF-SAARH-BRH DAAF-DGAENF-SFM DAAF-DGAENF-SFM-BF DAAF-DGAENF-SFM-BM DAAF-DGAENF-SAD DAAF-DGAENF-SAD-BA DAAF-DGAENF-SAD-BD SD-DGAENF SD-DGAENF-BC SD-DGAENF-BE SD-DGAENF-BRP'.split(
    ' ',
  );

const trouver = (sigle: string) =>
  ATTRIBUTIONS_DGES_DGAENF.find((a) => a.sigles.includes(sigle));

describe('Attributions DGES et DGAENF (arrêtés 8267 et 8268)', () => {
  it('chaque structure de l’organigramme a son texte, et rien de plus', () => {
    expect(SIGLES.filter((s) => !trouver(s))).toEqual([]);
    const tous = ATTRIBUTIONS_DGES_DGAENF.flatMap((a) => a.sigles);
    expect(tous.filter((s) => !SIGLES.includes(s))).toEqual([]);
    expect(new Set(tous).size).toBe(tous.length);
    expect(tous).toHaveLength(79);
  });

  it('chaque texte cite son arrêté et son article, et a des missions', () => {
    for (const a of ATTRIBUTIONS_DGES_DGAENF) {
      expect(a.texte).toMatch(
        /^Arrêté n° 826[78]\/MEPSA-CAB du 21 septembre 2018, article \d+$/,
      );
      expect(a.missions.length).toBeGreaterThan(0);
      for (const m of a.missions) expect(m).toMatch(/^[a-zœéèêà].*[^.;:,]$/);
    }
  });

  it('les bons articles et le bon arrêté', () => {
    expect(trouver('DOOS-SBAS-BGCB')?.texte).toContain(
      '8267/MEPSA-CAB du 21 septembre 2018, article 43',
    );
    expect(trouver('DAAF-DGES-SAD-BD')?.texte).toContain('article 67');
    expect(trouver('DAAF-DGAENF-SAD-BD')?.texte).toContain(
      '8268/MEPSA-CAB du 21 septembre 2018, article 43',
    );
    expect(trouver('DAAF-DGAENF-SAARH')?.texte).toContain('article 32');
    expect(trouver('DAA-SPLN-BPSLN')?.texte).toContain('article 29');
    expect(trouver('SD-DGAENF')?.chef).toContain('rang de chef de service');
    expect(trouver('DAAF-DGAENF-SAD-BD')?.missions).toContain(
      'publier et diffuser les textes relatifs à l’alphabétisation et à l’éducation non formelle susceptibles d’aider à la réalisation des tâches quotidiennes de la direction générale',
    );
    expect(trouver('SD-DGES-BE')?.missions[0]).toBe(
      'mener des études spécifiques sur les dossiers de la direction générale de l’enseignement secondaire',
    );
  });
});
