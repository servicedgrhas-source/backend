import { posteResponsable } from './catalogue';
import { estLaFonctionDuChef, titreSelonGenre } from './fonctions-responsables';
import { typeDuTexte } from '../recensement/types-personnel';

describe('fonction du chef sur la fiche (05/12/2026)', () => {
  const cab = { type: 'CABINET', sigle: 'CAB' };
  it('le titre suit le genre de la fiche', () => {
    expect(titreSelonGenre('Directeur de cabinet', 'F')).toBe(
      'Directrice de cabinet',
    );
    expect(titreSelonGenre('Directeur de cabinet', 'Féminin')).toBe(
      'Directrice de cabinet',
    );
    expect(titreSelonGenre('Directeur de cabinet', 'M')).toBe(
      'Directeur de cabinet',
    );
    expect(titreSelonGenre('Directeur central', 'F')).toBe(
      'Directrice centrale',
    );
    expect(titreSelonGenre('Inspecteur général', 'F')).toBe(
      'Inspectrice générale',
    );
    expect(titreSelonGenre('Chef du secrétariat central', 'F')).toBe(
      'Chef du secrétariat central',
    );
    expect(titreSelonGenre('Ministre', 'F')).toBe('Ministre');
  });
  it('services du Cabinet : un chef à leur nom', () => {
    expect(posteResponsable({ type: 'SERVICE', sigle: 'PROTOCOLE' })).toBe(
      'Chef du protocole',
    );
    expect(posteResponsable({ type: 'SERVICE', sigle: 'SEC-CENTRAL' })).toBe(
      'Chef du secrétariat central',
    );
    expect(posteResponsable({ type: 'SERVICE', sigle: 'DSIC-SE' })).toBe(
      'Chef de service',
    );
  });
  it('le Bureau du Secrétariat d’une direction centrale a son chef (arrêté 8271, art. 60)', () => {
    const bs = { type: 'BUREAU_DGRHAS', sigle: 'BS' };
    expect(posteResponsable(bs)).toBe('Chef du bureau du secrétariat');
    expect(posteResponsable({ type: 'BUREAU', sigle: 'BS' })).toBe(
      'Chef du bureau du secrétariat',
    );
    expect(estLaFonctionDuChef('Chef du secrétariat de direction', bs)).toBe(
      true,
    );
    expect(estLaFonctionDuChef('Secrétaire', bs)).toBe(false);
    // Celui de la direction générale reste un service
    expect(
      posteResponsable({ type: 'SERVICE_DGRHAS', sigle: 'SD-DGRHAS' }),
    ).toBe('Chef de service');
  });
  it('reconnaît la fonction du chef, au féminin, en capitales, abrégée', () => {
    expect(estLaFonctionDuChef('DIRECTRICE DE CABINET', cab)).toBe(true);
    expect(estLaFonctionDuChef('Directeur de Cabinet', cab)).toBe(true);
    expect(estLaFonctionDuChef('Attaché au cabinet', cab)).toBe(false);
    expect(estLaFonctionDuChef('Ministre', { type: 'MINISTERE' })).toBe(true);
    expect(
      estLaFonctionDuChef('Directrice centrale', {
        type: 'DIRECTION_CENTRALE',
      }),
    ).toBe(true);
    expect(
      estLaFonctionDuChef('Chef de bureau', { type: 'DIRECTION_CENTRALE' }),
    ).toBe(false);
    expect(
      estLaFonctionDuChef('Directrice', {
        type: 'ETABLISSEMENT',
        cycle: 'PRIMAIRE',
      }),
    ).toBe(true);
    expect(
      estLaFonctionDuChef('Enseignant', {
        type: 'ETABLISSEMENT',
        cycle: 'PRIMAIRE',
      }),
    ).toBe(false);
    expect(
      estLaFonctionDuChef('ICS', { type: 'INSPECTION', cycle: 'PRIMAIRE' }),
    ).toBe(true);
    expect(
      estLaFonctionDuChef('Chef du protocole', {
        type: 'SERVICE',
        sigle: 'PROTOCOLE',
      }),
    ).toBe(true);
  });
  it('les fonctions du Cabinet sont du personnel administratif', () => {
    expect(typeDuTexte('Directrice de cabinet')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Chef du protocole')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Chef de la sécurité')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Ministre')).toBe('ADMINISTRATIF');
    expect(typeDuTexte('Agent de sécurité')).not.toBe('ADMINISTRATIF');
  });
});
