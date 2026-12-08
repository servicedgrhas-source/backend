import { normaliser } from '../common/texte';

/**
 * Une seule façon d'écrire chaque lieu de naissance de l'enrôlement (08/12/2026). Les fichiers et la
 * saisie en donnaient plusieurs : « BRAZZAVILLE », « brazzaville », « Brazaville » ; « Pointe noire »,
 * « POINTE-NOIRE » ; « Loutete », « Loutété »…
 *
 * - L'écriture retenue est celle des pages des départements du Congo sur Wikipédia (départements,
 *   districts, communes : relevé du 08/12/2026) ; pour un lieu qui n'y figure pas, l'écriture de la
 *   base qui porte les accents s'il y en a une (« Allembé » plutôt que « Allembe »), sinon la plus
 *   employée.
 * - Une faute claire (« Brazaville », « Oeusso », « Gomboma »…) est corrigée ; un doute (« Bouensa » :
 *   Bouansa ou Bouenza ?) ne l'est pas.
 * - Un lieu inconnu est gardé, simplement mis au propre : capitale à chaque mot, accents conservés,
 *   et les noms connus qu'il contient bien écrits (« ABILI (LEKANA) » → « Abili (Lékana) »).
 *
 * Fonction pure, sans autre dépendance : la migration qui nettoie la base l'emploie aussi.
 */

/** Les écritures retenues. */
export const LIEUX_NAISSANCE = [
  // Départements
  'Bouenza', 'Brazzaville', 'Cuvette', 'Cuvette-Ouest', 'Kouilou', 'Lékoumou', 'Likouala', 'Niari',
  'Plateaux', 'Pointe-Noire', 'Pool', 'Sangha',
  // Districts et communes (Wikipédia)
  'Boko-Songho', 'Nkayi', 'Kingoué', 'Loudima', 'Mabombo', 'Madingou', 'Mfouati', 'Mouyondzi',
  'Tsiaki', 'Yamba', 'Boundji', 'Makoua', 'Ngoko', 'Ntokou', 'Owando', 'Oyo', 'Tchikapika', 'Etoumbi',
  'Ewo', 'Kellé', 'Mbama', 'Mbomo', 'Okoyo', 'Hinda', 'Kakamoéka', 'Madingo-Kayes', 'Mvouti', 'Nzambi',
  'Loango', 'Bambama', 'Komono', 'Mayéyé', 'Sibiti', 'Zanaga', 'Impfondo', 'Dongou', 'Épéna',
  'Enyellé', 'Bétou', 'Liranga', 'Bouanéla', 'Banda', 'Divénié', 'Kibangou', 'Kimongo',
  'Londéla-Kayes', 'Louvakou', 'Mbinda', 'Nianga', 'Moungoundou Nord', 'Moungoundou Sud', 'Moutamba', 'Mayoko',
  'Yaya', 'Dolisie', 'Mossendjo', 'Djambala', 'Lékana', 'Mbon', 'Mpouya', 'Ngo', 'Ollombo', 'Boko',
  'Goma Tsé-Tsé', 'Kindamba', 'Kinkala', 'Louingui', 'Loumo', 'Mindouli', 'Mbandza-Ndounga', 'Mokéko',
  'Ngbala', 'Pikounda', 'Sembé', 'Souanké', 'Kabo', 'Ouesso', 'Kintélé', 'Tchiamba-Nzassi',
  // Localités citées sur ces pages
  'Linzolo', 'Kibossi', 'Nganga-Lingolo', 'Kibouendé', 'Madzia', 'Matoumbou', 'Missafou',
  'Massembo Loubaki', 'Kinkembo', 'Loulombo',
  // Absents de ces pages : l'écriture accentuée de la base s'il y en a une, sinon la plus employée
  'Loutété', 'Loubomo', 'Mossaka', 'Bouansa', 'Makabana', 'Gamboma', 'Kimongo-Poste',
  'Abala', 'Kayes', 'Kolo', 'Kinsaka', 'Inkouélé', 'Mont-Bélo', 'Ngouédi', 'Moussanda', 'Allembé',
  'Pokola', 'Kimbédi', 'Kingoye', 'Loudima-Gare', 'Loudima-Poste', 'Mfila', 'Kengué', 'Mbounou',
  'Mbanza Nganga', 'Loubétsi', 'Nzangui', 'Nzassi', 'Moutéla', 'Yangui', 'Kimvembe', 'Kimba',
  'Osselé', 'La Mat Kinkala', 'Loukolela', 'Moutélé', 'Epana', 'Kimpambou-Kayes', 'Kibounda',
  'Tsimba', 'Kémouami', 'Konga', 'Midimba', 'Moulandou', 'Makotimpoko', 'Hidi', 'Mayama', 'Vindza',
  'Ignié', 'Ngabé', 'Ongogni', 'Okouessé', 'Kinshasa', 'Cameroun',
];

/** Fautes claires, corrigées seulement quand c'est tout le lieu qui est écrit ainsi. */
export const FAUTES_LIEUX: Record<string, string> = {
  Brazaville: 'Brazzaville',
  Brazzavile: 'Brazzaville',
  Brazzavillle: 'Brazzaville',
  Brazzville: 'Brazzaville',
  Brazzzaville: 'Brazzaville',
  Brazzaviolle: 'Brazzaville',
  Braville: 'Brazzaville',
  Oeusso: 'Ouesso',
  Mossedjo: 'Mossendjo',
  Moussendjo: 'Mossendjo',
  Mouyodzi: 'Mouyondzi',
  Mounyondzi: 'Mouyondzi',
  Gaamboma: 'Gamboma',
  Gomboma: 'Gamboma',
  Madibgou: 'Madingou',
  Sibii: 'Sibiti',
  Dvenie: 'Divénié',
  Nkkayi: 'Nkayi',
  Kimdamba: 'Kindamba',
  'Bko-Songho': 'Boko-Songho',
  Makotipoko: 'Makotimpoko',
  Olombo: 'Ollombo',
  'Mougoundou-Sud': 'Moungoundou Sud',
  Bouanssa: 'Bouansa',
  Mfouaty: 'Mfouati',
  Mabomo: 'Mabombo',
  'Kimpabou-Kayes': 'Kimpambou-Kayes',
  'Madingou-Kayes': 'Madingo-Kayes',
  'Mbanza-Ndounga': 'Mbandza-Ndounga',
  'Mbanze-Ndounga': 'Mbandza-Ndounga',
  Panguui: 'Pangui',
  Cameroune: 'Cameroun',
  // Tranchés par l'utilisateur (08/12/2026) ; il veut aussi « Kellé » (Wikipédia : « Kéllé ») et « Okouessé »
  Bouensa: 'Bouenza',
  Bouanza: 'Bouansa',
  Nyanga: 'Nianga',
  Moudingou: 'Madingou',
  Etombi: 'Etoumbi',
  'Mont Bela': 'Mont-Bélo',
  'Mont-Mbelo': 'Mont-Bélo',
  Koukolela: 'Loukolela',
  Kigoue: 'Kingoué',
  Mouulamba: 'Moulamba',
  Mpellla: 'Mpella',
  Loubestilkibangon: 'Loubétsi',
  "Mat d'Infondo": "Mat d'Impfondo",
  'Kimpambou-K': 'Kimpambou-Kayes',
  'Massembo-L': 'Massembo Loubaki',
};

/** Lettres et chiffres seuls, sans accents : « Pointe noire » et « POINTE-NOIRE » se rejoignent. */
const cle = (t: string) => normaliser(t).replace(/[^A-Z0-9]/g, '');

const PAR_CLE = new Map<string, string>(LIEUX_NAISSANCE.map((l) => [cle(l), l]));
const FAUTES = new Map<string, string>(
  Object.entries(FAUTES_LIEUX).map(([f, l]) => [cle(f), l]),
);

/** Petits mots laissés en minuscules à l'intérieur d'un lieu (« Mat de Mfouati », « Centre ya Dom »). */
const PETITS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'ya', 'd', 'l']);

/**
 * Un mot mis au propre : capitale en tête ; un chiffre romain (« II ») reste en capitales. « d » et
 * « l » ne sont des petits mots que devant une apostrophe (« Massembo-L » garde sa capitale).
 */
function motAuPropre(mot: string, premier: boolean, toutChanger: boolean, apostrophe: boolean) {
  if (!mot) return mot;
  if (/^[IVX]+$/.test(mot)) return mot;
  const connu = mot.length >= 3 ? PAR_CLE.get(cle(mot)) : undefined;
  if (connu) return connu;
  const bas = toutChanger ? mot.toLowerCase() : mot;
  const petit = bas.toLowerCase();
  if (!premier && PETITS.has(petit) && (petit.length > 1 || apostrophe)) return petit;
  return bas.charAt(0).toUpperCase() + bas.slice(1);
}

/** Le lieu de naissance écrit de la façon unique (null : rien d'écrit). */
export function lieuNaissanceEnrolement(brut: unknown): string | null {
  const t = String(brut ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)/g, ')')
    .trim();
  const c = cle(t);
  if (!c) return null;
  const connu = PAR_CLE.get(c) ?? FAUTES.get(c);
  if (connu) return connu;
  // Inconnu : mot à mot (espaces, traits d'union, parenthèses, apostrophes)
  const toutChanger = t === t.toUpperCase() || t === t.toLowerCase();
  let premier = true;
  return t.replace(/[^\s\-()'’]+/g, (mot: string, ou: number) => {
    const m = motAuPropre(mot, premier, toutChanger, /['’]/.test(t.charAt(ou + mot.length)));
    premier = false;
    return m;
  });
}
