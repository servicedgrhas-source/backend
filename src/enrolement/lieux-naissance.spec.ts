import { FAUTES_LIEUX, LIEUX_NAISSANCE, lieuNaissanceEnrolement } from './lieux-naissance';
import { normaliser } from '../common/texte';

describe('Lieu de naissance : écriture unique (08/12/2026)', () => {
  it.each([
    // Capitales et minuscules
    ['BRAZZAVILLE', 'Brazzaville'],
    ['brazzaville', 'Brazzaville'],
    ['owando', 'Owando'],
    // Traits d'union et espaces
    ['Pointe noire', 'Pointe-Noire'],
    ['POINTE NOIRE', 'Pointe-Noire'],
    ['pointe-noire', 'Pointe-Noire'],
    ['BOKO SONGHO', 'Boko-Songho'],
    ['Kimongo Poste', 'Kimongo-Poste'],
    ['MOUNGOUNDOU- SUD', 'Moungoundou Sud'],
    // Accents (Wikipédia, ou la forme accentuée de la base)
    ['Loutete', 'Loutété'],
    ['loutete', 'Loutété'],
    ['Lekana', 'Lékana'],
    ['Sembe', 'Sembé'],
    ['Kelle', 'Kellé'],
    ['Kéllé', 'Kellé'],
    ['Okouesse', 'Okouessé'],
    ['Divenie', 'Divénié'],
    ['Epena', 'Épéna'],
    ['Allembe', 'Allembé'],
    ['Loubetsi', 'Loubétsi'],
    ['Goma tse-tse', 'Goma Tsé-Tsé'],
    ["M'fouati", 'Mfouati'],
    ["N'Kayi", 'Nkayi'],
    // Fautes claires
    ['Brazaville', 'Brazzaville'],
    ['Brazzavillle', 'Brazzaville'],
    ['Oeusso', 'Ouesso'],
    ['Gomboma', 'Gamboma'],
    ['Mbanza-Ndounga', 'Mbandza-Ndounga'],
    // Inconnus : gardés, mis au propre, les noms connus qu'ils contiennent bien écrits
    ['ABILI (LEKANA)', 'Abili (Lékana)'],
    ['Etoro(gamboma)', 'Etoro (Gamboma)'],
    ['Tchitondo (pointe-Noire)', 'Tchitondo (Pointe-Noire)'],
    ["Disp D'Adzié", "Disp d'Adzié"],
    ['Massembo-Lou', 'Massembo-Lou'],
    ['Kipanda II', 'Kipanda II'],
    ['MATOLO 2', 'Matolo 2'],
    ['Kingouala-louari', 'Kingouala-Louari'],
    ['Centre ya Dom', 'Centre ya Dom'],
    // Tranchés par l'utilisateur (08/12/2026)
    ['Bouensa', 'Bouenza'],
    ['Bouanza', 'Bouansa'],
    ['Nyanga', 'Nianga'],
    ['NYANGA', 'Nianga'],
    ['Moudingou', 'Madingou'],
    ['Etombi', 'Etoumbi'],
    ['Mont Bela', 'Mont-Bélo'],
    ['Mont-Mbelo', 'Mont-Bélo'],
    ['Koukolela', 'Loukolela'],
    ['Kigoue', 'Kingoué'],
    ['Mouulamba', 'Moulamba'],
    ['Mpellla', 'Mpella'],
    ['Loubestilkibangon', 'Loubétsi'],
    ["MAT D'INFONDO", "Mat d'Impfondo"],
    ['Kimpambou-K', 'Kimpambou-Kayes'],
    ['Massembo-L', 'Massembo Loubaki'],
    ['Tchibanga', 'Tchibanga'],
    // Rien n'est deviné
    ['Loubomo', 'Loubomo'],
    ['Mbounou 1', 'Mbounou 1'],
  ])('« %s » → « %s »', (brut, attendu) => {
    expect(lieuNaissanceEnrolement(brut)).toBe(attendu);
  });

  it('rien d’écrit → null', () => {
    for (const v of [null, undefined, '', '   ', '-']) expect(lieuNaissanceEnrolement(v)).toBeNull();
  });

  it('une écriture retenue ne bouge plus (une seconde fois donne la même chose)', () => {
    for (const l of LIEUX_NAISSANCE) expect(lieuNaissanceEnrolement(l)).toBe(l);
    for (const l of Object.values(FAUTES_LIEUX)) {
      const une = lieuNaissanceEnrolement(l);
      expect(lieuNaissanceEnrolement(une)).toBe(une);
    }
  });

  it('deux écritures retenues ne se confondent jamais', () => {
    const cles = LIEUX_NAISSANCE.map((l) => normaliser(l).replace(/[^A-Z0-9]/g, ''));
    const vues = new Map<string, string>();
    for (const [i, c] of cles.entries()) {
      if (vues.has(c)) expect(vues.get(c)).toBe(LIEUX_NAISSANCE[i]);
      vues.set(c, LIEUX_NAISSANCE[i]);
    }
  });
});
