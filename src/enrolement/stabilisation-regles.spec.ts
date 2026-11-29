import {
  comparerInfo,
  comparerMatricule,
  comparerNaissance,
  comparerNoms,
  telephoneValide,
} from './stabilisation-regles';

const JOUR = new Date(Date.UTC(2026, 10, 29));
const avis = (c: { avis: string } | null) => c?.avis ?? 'RIEN';

describe('Stabilisation : mettre une fiche à jour par un état nominatif, sans aveuglement', () => {
  describe('nom', () => {
    it('prend le nom plus complet de l’état', () =>
      expect(
        avis(
          comparerNoms(
            'IBAKAYILA NGOMA Richy',
            'IBAKAYILA NGOMA Richy Dieuveille',
          ),
        ),
      ).toBe('PRENDRE'));
    it('garde notre nom quand l’état l’abrège', () =>
      expect(
        avis(
          comparerNoms(
            'BIENE KIVOUTIKI Claise Kevin Phlaizer',
            'BIENE KIVOUTIKI Claise Kevin',
          ),
        ),
      ).toBe('GARDER'));
    it('garde notre nom quand l’état met une initiale', () =>
      expect(
        avis(
          comparerNoms(
            'MBATSUA née ONDZIE Celden Pelvie',
            'MBATSUA Née ONDZIE Celden P.',
          ),
        ),
      ).toBe('GARDER'));
    it('prend l’état quand il développe notre initiale', () =>
      expect(
        avis(
          comparerNoms(
            'MBATSUA ONDZIE Celden P.',
            'MBATSUA ONDZIE Celden Pelvie',
          ),
        ),
      ).toBe('PRENDRE'));
    it('ne propose rien pour le même nom dans un autre ordre', () =>
      expect(
        avis(comparerNoms('Frédéric César BAYONNE', 'BAYONNE Frédéric César')),
      ).toBe('RIEN'));
    it('un nom coupé autrement n’est pas une différence', () =>
      expect(
        avis(
          comparerNoms(
            'ASSAYI BANDOKOUBA Christelle',
            'ASSAYI BANDO - KOUBA Christelle',
          ),
        ),
      ).toBe('RIEN'));
    it('nom coupé autrement et prénom en plus chez nous : garder', () =>
      expect(
        avis(
          comparerNoms(
            'ASSAYI BANDOKOUBA CHRISTELLE LHETYCIA',
            'ASSAYI BANDO - KOUBA Christelle',
          ),
        ),
      ).toBe('GARDER'));
    it('fait regarder une orthographe différente', () =>
      expect(
        avis(comparerNoms('NDOUZI TEBOKA Wiloff', 'NDOUNZI TEBOKA WILLOFF')),
      ).toBe('A_VOIR'));
    it('fait regarder deux noms différents', () =>
      expect(avis(comparerNoms('MOUSSIENGO Daila', 'KOUMBA Jean'))).toBe(
        'A_VOIR',
      ));
  });

  describe('date de naissance', () => {
    it('une année seule ne remplace pas une vraie date', () =>
      expect(avis(comparerNaissance('1987-02-06', null, 1987, JOUR))).toBe(
        'RIEN',
      ));
    it('une année seule différente se regarde', () =>
      expect(avis(comparerNaissance('1987-02-06', null, 2007, JOUR))).toBe(
        'A_VOIR',
      ));
    it('une date impossible de l’état (2007 : 19 ans… 2015 : 11 ans) est refusée', () =>
      expect(
        avis(comparerNaissance('1987-02-06', '2015-03-01', 2015, JOUR)),
      ).toBe('GARDER'));
    it('remplit une fiche sans date', () =>
      expect(avis(comparerNaissance(null, '1987-02-06', 1987, JOUR))).toBe(
        'PRENDRE',
      ));
    it('remplace un 1er janvier posé faute de mieux, même année', () =>
      expect(
        avis(comparerNaissance('1987-01-01', '1987-06-14', 1987, JOUR)),
      ).toBe('PRENDRE'));
    it('garde notre date précise contre un 1er janvier de l’état', () =>
      expect(
        avis(comparerNaissance('1987-06-14', '1987-01-01', 1987, JOUR)),
      ).toBe('GARDER'));
    it('deux vraies dates différentes : à voir', () =>
      expect(
        avis(comparerNaissance('1987-06-14', '1988-03-02', 1988, JOUR)),
      ).toBe('A_VOIR'));
    it('notre date impossible est remplacée', () =>
      expect(
        avis(comparerNaissance('2020-05-05', '1987-06-14', 1987, JOUR)),
      ).toBe('PRENDRE'));
  });

  describe('matricule', () => {
    it('remplit une fiche sans matricule', () =>
      expect(avis(comparerMatricule(null, '285 768 N'))).toBe('PRENDRE'));
    it('même matricule écrit autrement : rien', () =>
      expect(avis(comparerMatricule('285768N', '285 768 N'))).toBe('RIEN'));
    it('deux matricules valables : à voir, jamais d’office', () =>
      expect(avis(comparerMatricule('285768N', '154307M'))).toBe('A_VOIR'));
    it('le nôtre mal écrit : on prend celui de l’état', () =>
      expect(avis(comparerMatricule('302R302', '302302R'))).toBe('PRENDRE'));
    it('un matricule de l’état mal formé n’est pas pris', () =>
      expect(avis(comparerMatricule(null, '/'))).toBe('RIEN'));
  });

  describe('autres rubriques', () => {
    it('téléphone : un faux numéro chez nous est remplacé', () =>
      expect(
        avis(comparerInfo('TELEPHONE_1', '00 000 00 00', '06 861 26 09')),
      ).toBe('PRENDRE'));
    it('téléphone : le numéro de l’état est plus récent', () =>
      expect(
        avis(comparerInfo('TELEPHONE_1', '05 123 45 67', '06 861 26 09')),
      ).toBe('PRENDRE'));
    it('téléphone : un faux numéro de l’état est ignoré', () =>
      expect(
        avis(comparerInfo('TELEPHONE_1', '05 123 45 67', '20170925')),
      ).toBe('RIEN'));
    it('échelon : avancement pris, recul à voir', () => {
      expect(avis(comparerInfo('ECHELON', '3', '5'))).toBe('PRENDRE');
      expect(avis(comparerInfo('ECHELON', '5', '3'))).toBe('A_VOIR');
    });
    it('catégorie : promotion (II → I) prise, l’inverse à voir', () => {
      expect(avis(comparerInfo('CATEGORIE', 'II', 'I'))).toBe('PRENDRE');
      expect(avis(comparerInfo('CATEGORIE', 'I', 'II'))).toBe('A_VOIR');
    });
    it('genre différent : à voir', () =>
      expect(avis(comparerInfo('GENRE', 'M', 'F'))).toBe('A_VOIR'));
    it('fonction : enseignante / institutrice / E.A sont la même fonction', () => {
      expect(
        avis(comparerInfo('FONCTION', 'ENSEIGNANTE', 'Enseignant actif')),
      ).toBe('RIEN');
      expect(avis(comparerInfo('FONCTION', 'INSTITUTRICE', 'E.A'))).toBe(
        'RIEN',
      );
      expect(comparerInfo('FONCTION', null, 'EA')?.etat).toBe('Enseignant');
    });
    it('fonction : une matière écrite à la place est ignorée', () =>
      expect(avis(comparerInfo('FONCTION', null, 'Français'))).toBe('RIEN'));
    it('fonction : l’état, plus récent', () =>
      expect(avis(comparerInfo('FONCTION', 'ENSEIGNANT', 'DIRECTEUR'))).toBe(
        'PRENDRE',
      ));
    it('rubrique vide chez nous : remplie', () =>
      expect(avis(comparerInfo('LIEU_NAISSANCE', null, 'Pointe-Noire'))).toBe(
        'PRENDRE',
      ));
    it('lieu de naissance différent : à voir', () =>
      expect(
        avis(comparerInfo('LIEU_NAISSANCE', 'BRAZZAVILLE', 'Pointe-Noire')),
      ).toBe('A_VOIR'));
    it('diplôme académique : seulement si la fiche n’en a pas', () =>
      expect(avis(comparerInfo('AUTRES_DIPLOMES', ['BEPC'], ['BAC']))).toBe(
        'RIEN',
      ));
    it('numéros de téléphone', () => {
      expect(telephoneValide('+242 06 861 26 09')).toBe(true);
      expect(telephoneValide('06 000 00 00')).toBe(false);
    });
  });
});
