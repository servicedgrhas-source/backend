import {
  estLangueLycee,
  etatSpecialite,
  noteEnrolementDe,
  regleDiplome,
  specialiteStat,
} from './enrolement.service';
import { matiereEnseignee } from './repartition-regles';
import { specialiteEnrolement } from './specialites';

/** Les écritures trouvées dans la base en ligne le 07/12/2026, avec leur diplôme (sans aucun nom). */
const EN_LIGNE: [string, string, string][] = [
  // [écriture, diplôme, écriture unique attendue]
  ['Adm. Scolaire', 'DCAF', 'Administration scolaire'],
  ['Administration', 'DCAF', 'Administration'],
  ['Administtration', 'DCAF', 'Administration'],
  ['Administration Generale', 'DCAF', 'Administration générale'],
  ['Administration Générale', 'DCAF', 'Administration générale'],
  ['Administration Scolaire', 'DCAF', 'Administration scolaire'],
  ['Gestion scolaire', 'DCAF', 'Gestion scolaire'],
  ['Gestion Scolaire', 'DCAF', 'Gestion scolaire'],
  ['Gestion scoloaire', 'DCAF', 'Gestion scolaire'],
  ['Gestion-Scolaire', 'DCAF', 'Gestion scolaire'],
  ['Philosophie', 'DCAF', 'Philosophie'],
  ['Préscolaire', 'DCAF', 'Préscolaire'],
  ['Allemand', 'LICENCE', 'Allemand'],
  ['Allemand', 'MASTER', 'Allemand'],
  ['Anglais', 'LICENCE', 'Anglais'],
  ['Anglais', 'MASTER', 'Anglais'],
  ['Art Plastiques', 'DEMA', 'Arts plastiques'],
  ['Arts Plastique', 'DEMA', 'Arts plastiques'],
  ['Arts plastiques', 'DEMA', 'Arts plastiques'],
  ['Arts Plastiques', 'DEMA', 'Arts plastiques'],
  ['Arts-Plastique', 'DEMA', 'Arts plastiques'],
  ['Arts-Plastiques', 'DEMA', 'Arts plastiques'],
  ['Musique', 'DEMA', 'Musique'],
  ['Éducation musicale', 'DEMA', 'Musique'],
  ['Chinois', 'LICENCE', 'Chinois'],
  ['Communications', 'MASTER', 'Communications'],
  ['E,P,S', 'LICENCE', 'Éducation physique et sportive'],
  ['E,P,S', 'MASTER', 'Éducation physique et sportive'],
  ['E.P.S', 'AUTRE', 'Éducation physique et sportive'],
  ['Éducation physique et sportive', 'LICENCE', 'Éducation physique et sportive'],
  ['Economie', 'LICENCE', 'Économie'],
  ['Economie Sociale et Spcealité prescolaire', 'BET', 'Préscolaire'],
  ['Economie Sociale et Specialité Prescolaire', 'BET', 'Préscolaire'],
  ['Economie Sociale et Specialitéité Prescolaire', 'BET', 'Préscolaire'],
  ['Espagnol', 'LICENCE', 'Espagnol'],
  ['Espagnol', 'MASTER', 'Espagnol'],
  ['Espagnole', 'LICENCE', 'Espagnol'],
  ['Français', 'LICENCE', 'Français'],
  ['Français', 'MASTER', 'Français'],
  ['Géographie', 'LICENCE', 'Histoire-Géographie'],
  ['Géologie', 'LICENCE', 'Géologie'],
  ['H,G', 'LICENCE', 'Histoire-Géographie'],
  ['H,G', 'MASTER', 'Histoire-Géographie'],
  ['H.G', 'LICENCE', 'Histoire-Géographie'],
  ['H.G', 'MASTER', 'Histoire-Géographie'],
  ['HG', 'LICENCE', 'Histoire-Géographie'],
  ['HG', 'MASTER', 'Histoire-Géographie'],
  ['Histoire-Geo', 'MASTER', 'Histoire-Géographie'],
  ['Histoire-Géo', 'LICENCE', 'Histoire-Géographie'],
  ['Histoire-Géo.', 'MASTER', 'Histoire-Géographie'],
  ['Histoire-Geographie', 'LICENCE', 'Histoire-Géographie'],
  ['Histoire-Géographie', 'MASTER', 'Histoire-Géographie'],
  ['Mathématique', 'MASTER', 'Mathématiques'],
  ['Mathématiques', 'LICENCE', 'Mathématiques'],
  ['Maths', 'LICENCE', 'Mathématiques'],
  ['Maths', 'MASTER', 'Mathématiques'],
  ['P,C', 'LICENCE', 'Sciences physiques'],
  ['P.C', 'LICENCE', 'Sciences physiques'],
  ['P.C', 'MASTER', 'Sciences physiques'],
  ['PC', 'LICENCE', 'Sciences physiques'],
  ['PC', 'MASTER', 'Sciences physiques'],
  ['Physique', 'LICENCE', 'Sciences physiques'],
  ['Physique-Chimie', 'LICENCE', 'Sciences physiques'],
  ['Physiques', 'MASTER', 'Sciences physiques'],
  ['Science-physique', 'LICENCE', 'Sciences physiques'],
  ['Sciences physique', 'LICENCE', 'Sciences physiques'],
  ['Sciences-Physique', 'MASTER', 'Sciences physiques'],
  ['Sciences-Physiques', 'LICENCE', 'Sciences physiques'],
  ['philosophie', 'MASTER', 'Philosophie'],
  ['Philosophie', 'LICENCE', 'Philosophie'],
  ['Philosophie', 'MASTER', 'Philosophie'],
  ['Precolaire', 'BET', 'Préscolaire'],
  ['Précolaire', 'BET', 'Préscolaire'],
  ['prescolaire', 'BET', 'Préscolaire'],
  ['Prescolaire', 'BET', 'Préscolaire'],
  ['Prescolaire', 'CFEEN', 'Préscolaire'],
  ['PRESCOLAIRE', 'BET', 'Préscolaire'],
  ['PRESCOLAIRE', 'CFEEN', 'Préscolaire'],
  ['Préscolaire', 'BET', 'Préscolaire'],
  ['Préscolaire', 'CFEEN', 'Préscolaire'],
  ['Prèscolaire', 'BET', 'Préscolaire'],
  ['primaire', 'CFEEN', 'Primaire'],
  ['Primaire', 'BET', 'Primaire'],
  ['Primaire', 'CFEEN', 'Primaire'],
  ['Russe', 'LICENCE', 'Russe'],
  ['Russe', 'MASTER', 'Russe'],
  ['S,V,T', 'LICENCE', 'Sciences de la vie et de la terre'],
  ['S,V,T', 'MASTER', 'Sciences de la vie et de la terre'],
  ['S.V.T', 'LICENCE', 'Sciences de la vie et de la terre'],
  ['SVT', 'MASTER', 'Sciences de la vie et de la terre'],
  ['Sciences de la vie et de la terre', 'LICENCE', 'Sciences de la vie et de la terre'],
  ['Sociologie', 'LICENCE', 'Sociologie'],
  ['STATISTIQUE', 'AUTRE', 'Statistique'],
];

/** Les cycles que portent les dossiers selon leur diplôme (le cycle n'est pas touché). */
const CYCLES: Record<string, (string | null)[]> = {
  LICENCE: ['Collège', 'Lycée'],
  MASTER: ['Lycée'],
  CFEEN: ['Primaire', 'Préscolaire'],
  BET: ['Préscolaire'],
  DEMA: ['Collège'],
  DCAF: ['Administration'],
  AUTRE: [null, 'Collège'],
};

describe('Une seule écriture par spécialité (07/12/2026)', () => {
  it.each(EN_LIGNE)('« %s » (%s) → « %s »', (brut, _d, attendu) => {
    expect(specialiteEnrolement(brut)).toBe(attendu);
  });

  it('rien d’écrit : null', () => {
    for (const x of [null, undefined, '', '   ', '.'])
      expect(specialiteEnrolement(x)).toBeNull();
  });

  it('une écriture unique ne change plus (on peut la repasser sans risque)', () => {
    for (const [brut] of EN_LIGNE) {
      const une = specialiteEnrolement(brut);
      expect(specialiteEnrolement(une)).toBe(une);
    }
  });

  it('la H.G, la HG et l’Histoire-Géographie ne font plus qu’une', () => {
    const valeurs = new Set(EN_LIGNE.map(([b]) => specialiteEnrolement(b)));
    // 104 écritures en ligne → une par matière
    expect([...valeurs].sort()).toEqual(
      [
        'Administration',
        'Administration générale',
        'Administration scolaire',
        'Allemand',
        'Anglais',
        'Arts plastiques',
        'Chinois',
        'Communications',
        'Éducation physique et sportive',
        'Économie',
        'Espagnol',
        'Français',
        'Géologie',
        'Gestion scolaire',
        'Histoire-Géographie',
        'Mathématiques',
        'Musique',
        'Philosophie',
        'Sciences physiques',
        'Préscolaire',
        'Primaire',
        'Russe',
        'Sciences de la vie et de la terre',
        'Sociologie',
        'Statistique',
      ].sort(),
    );
  });

  // Ce qui compte : passer à l'écriture unique ne change la note, le cycle, la matière, ni le
  // contrôle du diplôme de personne.
  const cas = EN_LIGNE.flatMap(([brut, diplome]) =>
    (CYCLES[diplome] ?? [null]).flatMap((cycle) =>
      [null, 'BET', 'MASTER', 'LICENCE'].map((noteForcee) => ({
        brut,
        diplome,
        cycle,
        noteForcee,
      })),
    ),
  );

  it.each(cas)(
    'mêmes note, cycle, matière et contrôle : $brut ($diplome, $cycle, $noteForcee)',
    ({ brut, diplome, cycle, noteForcee }) => {
      const une = specialiteEnrolement(brut);
      const avant = { diplome, cycle, specialite: brut, noteForcee };
      const apres = { ...avant, specialite: une };
      expect(noteEnrolementDe(apres)).toBe(noteEnrolementDe(avant));
      expect(estLangueLycee(une)).toBe(estLangueLycee(brut));
      // « Economie sociale et spécialité préscolaire » (BET) n'est plus pris pour l'économie
      if (une === 'Préscolaire')
        expect(matiereEnseignee(une)).toBe('Autres matières');
      else expect(matiereEnseignee(une)).toBe(matiereEnseignee(brut));
      // Un BET préscolaire envoyé à la main au collège ou au lycée : « Economie sociale… » passait
      // pour une matière ; on demande maintenant de la préciser (signalé, sans bloquer)
      if (une === 'Préscolaire' && /ECONOMIE/i.test(brut) && (noteForcee === 'MASTER' || noteForcee === 'LICENCE'))
        expect(etatSpecialite(apres)?.etat).toBe('aPreciser');
      else expect(etatSpecialite(apres)?.etat).toBe(etatSpecialite(avant)?.etat);
      expect(Object.keys(regleDiplome(diplome, null, une))).toEqual(
        Object.keys(regleDiplome(diplome, null, brut)),
      );
      // Les statistiques : une matière reconnue reste la même ; le reste (préscolaire, administration,
      // « Éducation musicale »…) n'a plus qu'une ligne, celle de l'écriture unique
      const STAT_CONNUES = ['Anglais', 'Français', 'Histoire-Géographie', 'Mathématiques', 'Sciences physiques', 'SVT', 'Philosophie', 'EPS', 'Espagnol', 'Allemand', 'Russe', 'Chinois', 'Arabe', 'Musique', 'Arts plastiques', 'Informatique'];
      if (STAT_CONNUES.includes(specialiteStat(brut)))
        expect(specialiteStat(une)).toBe(specialiteStat(brut));
      // Toutes les écritures d'une même spécialité tombent sur la même ligne des statistiques
      expect(new Set(EN_LIGNE.filter(([b]) => specialiteEnrolement(b) === une).map(([b]) => specialiteStat(specialiteEnrolement(b)))).size).toBe(1);
    },
  );
});
