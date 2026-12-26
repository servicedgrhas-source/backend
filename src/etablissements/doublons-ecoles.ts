import { DECOUPAGE_2024, departementsVoisins } from '../common/referentiels';
import { normaliser } from '../common/texte';
import { cleEcole, cleInspection } from '../nominations/placement';
import { cleDoublon } from './noms-ecoles.service';
import { ressemblanceEcoles } from './repertoire-ecoles.service';

/*
 * Écoles enregistrées deux fois, dans deux départements (26/12/2026). Des fichiers suivent encore
 * l'ancien découpage (Gamboma dans les Plateaux, Ngabé dans le Pool, Mossaka dans la Cuvette…) : la
 * même école se retrouve alors dans l'ancien et dans le nouveau département, et son double reste
 * « poste vacant ». Le district dit laquelle garder : celle qui est dans le département de son
 * district. L'inverse existe aussi (écoles de Lékana ajoutées dans la Nkéni-Alima) : on ne fond
 * jamais « l'ancien dans le nouveau » sans regarder. Règles pures : aucun accès à la base ici.
 */

/**
 * Districts du nouveau découpage, et ceux sous lesquels les fichiers d'avant écrivent leurs écoles :
 * « Ngabé » dans le fichier et « Odziba » dans la base, ce n'est pas une contradiction.
 */
const NOUVEAUX_DISTRICTS: Record<string, string[]> = {
  ODZIBA: ['NGABE', 'IGNIE'],
  BOKOMA: ['LOUKOLELA', 'MOSSAKA'],
  BONIALA: ['MOSSAKA', 'LOUKOLELA'],
  KINTELE: ['IGNIE'],
};
/** Bouemba, tiré de Gamboma : aux Plateaux dans le référentiel, écrit aussi dans la Nkéni-Alima. */
const DISTRICT_DISPUTE = 'BOUEMBA';

/* ------------------------------- Districts ------------------------------- */

export interface District {
  nom: string;
  /** Code du département où il est (référentiel des localités). */
  departement: string;
}

const cleLieu = (t: string) => normaliser(t).replace(/[^A-Z0-9]/g, '');

/** Une seule lettre de différence (« Alembé » / « Allembé », « Ongoni » / « Ongogni »). */
function aUneLettrePres(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1)
    return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.length === b.length
    ? a.slice(i + 1) === b.slice(i + 1)
    : a.length > b.length
      ? a.slice(i + 1) === b.slice(i)
      : a.slice(i) === b.slice(i + 1);
}

/** Les districts du référentiel, retrouvés malgré l'écriture (« Makotipoko », « CU Boundji »). */
export class Districts {
  private readonly liste: (District & { cle: string })[];
  private readonly vus = new Map<string, District | null>();
  private readonly nomsVus = new Map<string, District | null>();

  constructor(districts: District[]) {
    this.liste = districts
      .map((d) => ({ ...d, cle: this.cle(d.nom) }))
      .filter((d) => d.cle.length >= 3);
  }

  private cle(nom: string) {
    return cleLieu(
      normaliser(nom).replace(
        /^(C\.? ?U\.?|COMMUNAUTE URBAINE|COMMUNE|DISTRICT) (DE |D')?/,
        '',
      ),
    );
  }

  trouver(texte: string | null | undefined): District | null {
    if (!texte) return null;
    const vu = this.vus.get(texte);
    if (vu !== undefined) return vu;
    const c = this.cle(texte);
    const d =
      c.length < 3
        ? null
        : (this.liste.find((x) => x.cle === c) ??
          this.liste.find((x) => aUneLettrePres(x.cle, c)) ??
          null);
    this.vus.set(texte, d);
    return d;
  }

  /** Un district écrit dans un nom (« CEG MICHEL ONGOUELE D'ALLEMBE » → Allembé). */
  dansLeNom(nom: string): District | null {
    let d = this.nomsVus.get(nom);
    if (d === undefined) {
      d =
        cleEcole(nom)
          .split(' ')
          .reverse()
          .map((m) => m.length >= 4 && this.liste.find((x) => x.cle === m))
          .find((x) => !!x) || null;
      this.nomsVus.set(nom, d);
    }
    return d;
  }

  /** Le district que tient une inspection du primaire (« IEPA Gamboma 1 » → Gamboma). */
  deLInspection(nom: string | null | undefined): District | null {
    return this.trouver(
      cleInspection(nom)
        .replace(/\b(\d+|VILLAGE|CENTRE)\b/g, '')
        .trim(),
    );
  }
}

/* --------------------------------- Écoles --------------------------------- */

export interface EcoleComparee {
  id: number;
  nom: string;
  anciensNoms: string[];
  cycle: string;
  /** Code du département où elle est rangée. */
  departement: string;
  localite: string | null;
  parentId: number | null;
  /** Nom de son inspection. */
  inspection: string | null;
  agents: number;
  /** Date de création (AAAA-MM-JJ). */
  creeLe: string;
}

/** Où l'école se trouve vraiment, et d'où on le sait. */
export interface Lieu {
  district: District;
  source: 'DISTRICT' | 'INSPECTION' | 'NOM';
}

/** Une IEPA tient un district ; une ICEG, une ILZ ou une IP en tient plusieurs. */
const tientUnDistrict = (cycle: string | null) =>
  cycle === 'PRIMAIRE' || cycle === 'ALPHABETISATION';

export function lieuDe(
  e: Pick<EcoleComparee, 'nom' | 'cycle' | 'localite' | 'inspection'>,
  districts: Districts,
): Lieu | null {
  const nom = districts.dansLeNom(e.nom);
  // « CEP KINTÉLÉ », district « Ignié » : le fichier d'avant ne connaissait pas Kintélé
  if (nom && NOUVEAUX_DISTRICTS[cleLieu(nom.nom)])
    return { district: nom, source: 'NOM' };
  const ecrit = districts.trouver(e.localite);
  if (ecrit) return { district: ecrit, source: 'DISTRICT' };
  if (tientUnDistrict(e.cycle)) {
    const i = districts.deLInspection(e.inspection);
    if (i) return { district: i, source: 'INSPECTION' };
  }
  return nom ? { district: nom, source: 'NOM' } : null;
}

/**
 * Le département où est vraiment une école qu'un fichier range dans l'ancien découpage (« Plateaux,
 * district de Gamboma » : la Nkéni-Alima) ; null : celui du fichier est le bon, ou rien ne le dit.
 */
export function departementReel(
  e: Pick<
    EcoleComparee,
    'nom' | 'cycle' | 'departement' | 'localite' | 'inspection'
  >,
  districts: Districts,
): string | null {
  const reel = lieuDe(e, districts)?.district.departement;
  return reel &&
    reel !== e.departement &&
    departementsVoisins(e.departement).includes(reel)
    ? reel
    : null;
}

/** Noms portés par beaucoup d'écoles : le même dans deux endroits ne prouve rien à lui seul. */
const NOM_COURANT =
  /\b(MARS|MAI|JUIN|JUILLET|AOUT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DECEMBRE|JANVIER|FEVRIER|SAINTE?|NOTRE DAME|CATHOLIQUE|EVANGELIQUE|KIMBANGUISTE|SALUTISTE|LIBERTE|UNITE|SOLIDARITE|INDEPENDANCE|MARIEN|PAIX|PROGRES|AMITIE|MARTYRS?)\b/;

export interface PaireEcoles {
  /** L'école en double, à fermer. */
  fermer: number;
  /** La vraie école, qui reçoit tout. */
  garder: number;
  /** Ressemblance des noms, sur 100. */
  ressemblance: number;
  sure: boolean;
  /** Ce qui le montre, en mots simples. */
  pourquoi: string;
}

export const clePaire = (a: number, b: number) =>
  `${Math.min(a, b)}-${Math.max(a, b)}`;

/** Nom d'école (`cleEcole`) préparé une fois : ses lettres comptées écartent presque toutes les paires. */
export interface NomCompare {
  cle: string;
  serre: string;
  /** Sans « CENTRE » à la fin (« Okoyo Centre » et « Okoyo » se ressemblent). */
  taille: number;
  lettres: Uint8Array;
}
export const nomCompare = (cle: string): NomCompare => {
  const nu = cle.replace(/ CENTRE$/, '');
  const lettres = new Uint8Array(37);
  for (const c of nu) {
    const n = c.charCodeAt(0);
    lettres[n >= 65 && n <= 90 ? n - 65 : n >= 48 && n <= 57 ? n - 22 : 36]++;
  }
  return { cle, serre: cle.replace(/ /g, ''), taille: nu.length, lettres };
};
const SEUIL = 0.82;
/** `ressemblanceEcoles`, ou 0 quand elle ne peut pas atteindre le seuil. */
export function ressemblanceRapide(
  x: NomCompare,
  y: NomCompare,
  seuil: number,
): number {
  if (x.cle === y.cle) return 1;
  // Trop de lettres de l'une manquent à l'autre : elles ne peuvent pas atteindre le seuil
  let marge = (1 - seuil) * (x.taille + y.taille);
  for (let i = 0; i < 37 && marge >= 0; i++)
    marge -= Math.abs(x.lettres[i] - y.lettres[i]);
  if (marge < 0) {
    // … sauf un nom raccourci (« SOSSOLO », « SOSSOLO ANDRÉ BOPOLA »)
    const contenu =
      x.serre.length > y.serre.length
        ? x.serre.includes(y.serre)
        : y.serre.includes(x.serre);
    if (!contenu) return 0;
  }
  return ressemblanceEcoles(x.cle, y.cle);
}

/** Même district ; ou district créé en 2024, que les fichiers d'avant écrivent sous le voisin. */
type Proximite = 'MEME' | 'VOISIN' | null;
function proximite(x: Lieu | null, y: Lieu | null): Proximite {
  if (!x || !y) return null;
  const [a, b] = [cleLieu(x.district.nom), cleLieu(y.district.nom)];
  if (a === b) return 'MEME';
  return NOUVEAUX_DISTRICTS[a]?.includes(b) ||
    NOUVEAUX_DISTRICTS[b]?.includes(a)
    ? 'VOISIN'
    : null;
}

interface Candidate {
  a: EcoleComparee;
  b: EcoleComparee;
  r: number;
  /** L'un des noms est l'autre avec des mots en moins (« SOSSOLO », « SOSSOLO ANDRÉ BOPOLA »). */
  raccourci: boolean;
  la: Lieu | null;
  lb: Lieu | null;
  /** Même nom : au moins 95 %. */
  memeNom: boolean;
  proche: Proximite;
  score: number;
}
interface Jugement {
  x: EcoleComparee;
  y: EcoleComparee;
  sure: boolean;
  pourquoi: string;
  /** Chacune à sa place : rien d'autre que le nom ne les rapproche. */
  homonymes?: boolean;
}

/**
 * Les paires d'écoles du même nom et du même cycle, l'une dans un ancien département, l'autre dans
 * un nouveau. « Sûre » : le district prouve laquelle est mal rangée, ou l'une a été ajoutée après,
 * sans district, alors que l'autre existait. Le reste est à vérifier, jamais fondu d'office.
 * `distinctes` : les paires que la DGRHAS a déclarées « deux écoles » (clePaire).
 */
export function pairesEnDouble(
  ecoles: EcoleComparee[],
  districts: Districts,
  nomsDepartements: Record<string, string>,
  distinctes: Set<string> = new Set(),
): PaireEcoles[] {
  const parDep = new Map<string, EcoleComparee[]>();
  for (const e of ecoles) {
    const k = `${e.departement}|${e.cycle}`;
    const l = parDep.get(k);
    if (l) l.push(e);
    else parDep.set(k, [e]);
  }
  const noms = new Map<number, NomCompare[]>();
  const lieux = new Map<number, Lieu | null>();
  const preparer = (e: EcoleComparee) => {
    if (noms.has(e.id)) return;
    noms.set(
      e.id,
      [...new Set([e.nom, ...e.anciensNoms].map(cleEcole))]
        .filter(Boolean)
        .map(nomCompare),
    );
    lieux.set(e.id, lieuDe(e, districts));
  };
  const enPlace = (e: EcoleComparee) => {
    const l = lieux.get(e.id);
    return l?.source === 'DISTRICT' && l.district.departement === e.departement;
  };
  const candidates: Candidate[] = [];
  for (const [nouveau, anciens] of Object.entries(DECOUPAGE_2024))
    for (const ancien of anciens)
      for (const [k, liste] of parDep) {
        const [dep, cycle] = k.split('|');
        const autres = parDep.get(`${nouveau}|${cycle}`);
        if (dep !== ancien || !autres) continue;
        liste.forEach(preparer);
        autres.forEach(preparer);
        const nomsAutres = autres.map((b) => noms.get(b.id)!);
        // Kintélé seule est passée à Brazzaville : chacune dans son district, ce sont deux écoles
        const passees = autres.map(
          (b) => nouveau === 'BRAZZAVILLE' && enPlace(b),
        );
        for (const a of liste) {
          const nomsA = noms.get(a.id)!;
          const aEnPlace = enPlace(a);
          for (let i = 0; i < autres.length; i++) {
            if (aEnPlace && passees[i]) continue;
            const b = autres[i];
            let r = 0;
            let raccourci = false;
            for (const x of nomsA)
              for (const y of nomsAutres[i]) {
                const n = r < 1 ? ressemblanceRapide(x, y, SEUIL) : 0;
                if (n <= r) continue;
                r = n;
                raccourci =
                  Math.abs(x.serre.length - y.serre.length) > 2 &&
                  (x.serre.includes(y.serre) || y.serre.includes(x.serre));
              }
            if (r < SEUIL || distinctes.has(clePaire(a.id, b.id))) continue;
            const la = lieux.get(a.id) ?? null;
            const lb = lieux.get(b.id) ?? null;
            const proche = proximite(la, lb);
            const bonus = proche === 'MEME' ? 0.08 : proche ? 0.04 : 0;
            candidates.push({
              ...{ a, b, r, raccourci, la, lb, proche },
              memeNom: r >= 0.95,
              score: r + bonus,
            });
          }
        }
      }
  // Les meilleures d'abord (même nom, même district) ; une école n'est le double que d'une seule
  candidates.sort(
    (x, y) => y.score - x.score || x.a.id - y.a.id || x.b.id - y.b.id,
  );
  const nomDep = (c: string) => nomsDepartements[c] ?? c;
  const possibles = new Map<number, { y: EcoleComparee; score: number }[]>();
  const juges = candidates.flatMap((c) => {
    const j = juger(c, nomDep);
    if (!j) return [];
    const l = possibles.get(j.x.id) ?? [];
    l.push({ y: j.y, score: c.score });
    possibles.set(j.x.id, l);
    return [{ ...j, c }];
  });
  const fermees = new Set<number>();
  const gardees = new Set<number>();
  const retenus: typeof juges = [];
  for (const j of juges) {
    const { x, y, c } = j;
    if (fermees.has(x.id) || fermees.has(y.id) || gardees.has(x.id)) continue;
    // Une école déjà gardée ne reçoit une autre fiche que si elle porte vraiment le même nom
    if (gardees.has(y.id) && !c.memeNom) {
      if (c.proche !== 'MEME' || c.r < 0.88) continue;
      j.sure = false;
    }
    if (gardees.has(y.id) && j.homonymes) continue;
    fermees.add(x.id);
    gardees.add(y.id);
    retenus.push(j);
  }
  const sorties = retenus.map(({ x, y, c, sure, pourquoi }) => {
    // Deux écoles possibles, aussi proches l'une que l'autre : c'est à la DGRHAS de dire laquelle
    const autre = possibles
      .get(x.id)!
      .find(
        (p) =>
          p.y.id !== y.id && !fermees.has(p.y.id) && p.score > c.score - 0.02,
      );
    return {
      fermer: x.id,
      garder: y.id,
      ressemblance: Math.round(c.r * 100),
      sure: sure && !autre,
      pourquoi: autre
        ? `${pourquoi} ; ce peut être aussi ${autre.y.nom}`
        : pourquoi,
    };
  });
  return [
    ...sorties,
    ...doublesDuDepartement(
      ecoles.filter((e) => !fermees.has(e.id)),
      districts,
      distinctes,
    ),
  ];
}

/**
 * Le même nom, le même cycle et le même district dans un même département (« EP BOUYA ANTOINE »,
 * « EP ANTOINE BOUYA ») : celle qui a le plus d'agents est gardée. Sûre si les deux ont leur
 * district écrit ; à vérifier si l'une n'en a pas ; dans deux districts, ce sont deux écoles.
 */
function doublesDuDepartement(
  ecoles: EcoleComparee[],
  districts: Districts,
  distinctes: Set<string>,
): PaireEcoles[] {
  const groupes = new Map<string, EcoleComparee[]>();
  for (const e of ecoles) {
    const nom = cleDoublon(e.nom);
    if (!nom) continue;
    const k = `${e.departement}|${e.cycle}|${nom}`;
    const l = groupes.get(k);
    if (l) l.push(e);
    else groupes.set(k, [e]);
  }
  return [...groupes.values()].flatMap((g) => {
    if (g.length < 2) return [];
    const [y, ...autres] = [...g].sort(
      (a, b) =>
        b.agents - a.agents || a.creeLe.localeCompare(b.creeLe) || a.id - b.id,
    );
    const dy = districts.trouver(y.localite);
    return autres.flatMap((x) => {
      const dx = districts.trouver(x.localite);
      if (dx && dy && dx.nom !== dy.nom) return [];
      if (distinctes.has(clePaire(x.id, y.id))) return [];
      return [
        {
          fermer: x.id,
          garder: y.id,
          ressemblance: 100,
          sure: !!dx && !!dy,
          pourquoi:
            dx && dy
              ? `même nom, même district (${dy.nom})`
              : 'même nom dans le même département ; l’une n’a pas de district',
        },
      ];
    });
  });
}

/** Laquelle garder, et si c'est sûr ; null : ce sont deux écoles. */
function juger(c: Candidate, nomDep: (c: string) => string): Jugement | null {
  const { a, b, r, la, lb, memeNom, proche } = c;
  const courant = NOM_COURANT.test(cleEcole(a.nom));
  const dispute = [la, lb].some(
    (l) => l && cleLieu(l.district.nom) === DISTRICT_DISPUTE,
  );
  const sens = [
    { x: a, y: b, lx: la, ly: lb },
    { x: b, y: a, lx: lb, ly: la },
  ];
  const apres = (x: EcoleComparee, y: EcoleComparee) => x.creeLe > y.creeLe;

  // 1. x est rangée hors du département de son district, et y est dans ce département
  for (const { x, y, lx, ly } of sens) {
    if (lx?.district.departement !== y.departement) continue;
    const autreDistrict =
      !proche && !!ly && ly.district.departement === y.departement;
    const sure = autreDistrict
      ? // Deux districts du même département : le même nom exact (pas un ancien nom), ni courant ni
        // court (« BÉNÉ »)
        cleEcole(x.nom) === cleEcole(y.nom) &&
        !courant &&
        cleEcole(x.nom).length >= 6
      : memeNom || (proche === 'MEME' && r >= 0.88 && !c.raccourci);
    return {
      ...{ x, y },
      sure: sure && !dispute,
      pourquoi: `${lx.district.nom} est dans ${nomDep(y.departement)}${
        autreDistrict ? ` ; l’autre est à ${ly.district.nom}` : ''
      }`,
    };
  }
  if (!memeNom) return null;

  // 2. Le nom même de x dit le district de y (« CEP DE IGNIE », écrite à Kinkala)
  for (const { x, y, lx, ly } of sens) {
    const dit = ly && cleLieu(ly.district.nom);
    if (
      !dit ||
      dit === cleLieu(lx?.district.nom ?? '') ||
      ly.district.departement !== y.departement ||
      !` ${cleEcole(x.nom)} `.includes(` ${dit} `)
    )
      continue;
    return {
      ...{ x, y },
      sure: r === 1 && apres(x, y) && !dispute,
      pourquoi: `son nom dit ${ly.district.nom}, qui est dans ${nomDep(y.departement)}`,
    };
  }
  // 3. x n'a pas de district écrit ; y est dans le département du sien
  for (const { x, y, lx, ly } of sens) {
    if (lx?.source === 'DISTRICT' || ly?.source !== 'DISTRICT') continue;
    return {
      ...{ x, y },
      // Kintélé seule est passée du Pool à Brazzaville : ailleurs, un humain regarde
      sure:
        apres(x, y) &&
        r === 1 &&
        !courant &&
        !dispute &&
        b.departement !== 'BRAZZAVILLE',
      pourquoi: `${apres(x, y) ? 'ajoutée après l’autre, ' : ''}sans district ; l’autre est à ${ly.district.nom}`,
    };
  }
  // 4. Aucun district écrit des deux côtés : la plus récente est le double
  if (la?.source !== 'DISTRICT' && lb?.source !== 'DISTRICT') {
    const [x, y] = apres(a, b) ? [a, b] : [b, a];
    return {
      ...{ x, y },
      sure:
        apres(x, y) && r === 1 && !courant && b.departement !== 'BRAZZAVILLE',
      pourquoi: 'même nom, ajoutée après l’autre, sans district',
    };
  }
  // 5. Chacune à sa place, dans deux districts : deux villages peuvent porter le même nom. À vérifier
  //    seulement pour Bouemba (deux départements), ou si l'une, ajoutée après, n'a aucun agent.
  if (!la || !lb) return null;
  if (dispute) {
    const [x, y] =
      cleLieu(la.district.nom) === DISTRICT_DISPUTE ? [b, a] : [a, b];
    return {
      ...{ x, y },
      sure: false,
      pourquoi: `même nom à ${(x === a ? la : lb).district.nom} et à Bouemba`,
      homonymes: true,
    };
  }
  if (b.departement === 'BRAZZAVILLE') return null;
  for (const { x, y, lx, ly } of sens)
    if (apres(x, y) && !x.agents && y.agents)
      return {
        ...{ x, y },
        sure: false,
        pourquoi: `même nom, sans agent, à ${lx!.district.nom} ; l’autre est à ${ly!.district.nom}`,
        homonymes: true,
      };
  return null;
}

/** Écoles sans double, rangées dans un ancien ou un nouveau département qui n'est pas celui de leur district. */
export function ecolesMalRangees(
  ecoles: EcoleComparee[],
  districts: Districts,
  paires: PaireEcoles[],
): { id: number; district: District }[] {
  const prises = new Set(paires.flatMap((p) => [p.fermer, p.garder]));
  return ecoles.flatMap((e) => {
    return !prises.has(e.id) && departementReel(e, districts)
      ? [{ id: e.id, district: lieuDe(e, districts)!.district }]
      : [];
  });
}

/* ------------------------------- Inspections ------------------------------- */

export interface InspectionComparee {
  id: number;
  nom: string;
  cycle: string | null;
  departement: string;
}

export interface InspectionEnDouble {
  id: number;
  /** Le nouveau département, en toutes lettres. */
  vers: string;
  /** Où la fondre : la même inspection dans le nouveau département ; null : à choisir. */
  dans: number | null;
  /** Celles du même cycle, dans le bon département. */
  choix: number[];
  sure: boolean;
  /** Écoles qui lui restent une fois les paires sûres fondues. */
  reste: number;
  pourquoi: string;
}

/**
 * Inspections de l'ancien découpage (« IEPA Ngabé 1 » dans le Pool) : celles dont le district est
 * dans un autre département, et celles dont toutes les écoles sont des doubles ou sont mal rangées.
 * Leur jumelle : le même nom ; sinon celle qui tient les vraies écoles. `fondues` : les écoles en
 * double déjà fondues (l'inspection qu'elles avaient, et la vraie école), qui le disent encore.
 */
export function inspectionsEnDouble(
  inspections: InspectionComparee[],
  ecoles: EcoleComparee[],
  districts: Districts,
  paires: PaireEcoles[],
  nomsDepartements: Record<string, string>,
  fondues: { parentId: number | null; vraie: number }[] = [],
): InspectionEnDouble[] {
  const parId = new Map(ecoles.map((e) => [e.id, e]));
  const jumelle = new Map(paires.map((p) => [p.fermer, p]));
  const siennes = new Map<number, EcoleComparee[]>();
  for (const e of ecoles)
    if (e.parentId)
      siennes.set(e.parentId, [...(siennes.get(e.parentId) ?? []), e]);
  const sorties: InspectionEnDouble[] = [];
  for (const i of inspections) {
    const voisins = departementsVoisins(i.departement);
    if (!voisins.length || !i.cycle) continue;
    const liste = siennes.get(i.id) ?? [];
    const votes = new Map<number, number>();
    const vers = new Map<string, number>();
    let ici = 0;
    let reste = 0;
    const compter = (
      dep: string | undefined,
      vraie: EcoleComparee | undefined,
    ) => {
      if (dep === i.departement) ici++;
      else if (dep) vers.set(dep, (vers.get(dep) ?? 0) + 1);
      if (vraie?.parentId && vraie.departement !== i.departement)
        votes.set(vraie.parentId, (votes.get(vraie.parentId) ?? 0) + 1);
    };
    for (const e of liste) {
      const p = jumelle.get(e.id);
      const vraie = p?.sure ? parId.get(p.garder) : undefined;
      if (!vraie) reste++;
      compter(
        vraie?.departement ?? lieuDe(e, districts)?.district.departement,
        vraie,
      );
    }
    for (const f of fondues)
      if (f.parentId === i.id) {
        const vraie = parId.get(f.vraie);
        if (vraie && vraie.departement !== i.departement)
          compter(vraie.departement, vraie);
      }
    const unDistrict = tientUnDistrict(i.cycle);
    const parNom = unDistrict
      ? districts.deLInspection(i.nom)
      : districts.dansLeNom(i.nom);
    // Son nom dit un district d'ici : elle est à sa place, quoi que tiennent ses écoles
    if (parNom?.departement === i.departement) continue;
    // Une ICEG, une ILZ ou une IP tient plusieurs districts : elle reste si une seule de ses écoles est d'ici
    if (!unDistrict && (ici || !votes.size)) continue;
    const [versDep] = [...vers].sort((a, b) => b[1] - a[1])[0] ?? [];
    const dep =
      parNom && voisins.includes(parNom.departement)
        ? parNom.departement
        : !ici && votes.size && versDep;
    if (!dep || !voisins.includes(dep)) continue;
    const choix = inspections.filter(
      (j) => j.id !== i.id && j.departement === dep && j.cycle === i.cycle,
    );
    const k = cleInspection(i.nom);
    const memes = choix.filter((j) => cleInspection(j.nom) === k);
    const [premiere, seconde] = [...votes]
      .filter(([id]) => choix.some((j) => j.id === id))
      .sort((a, b) => b[1] - a[1]);
    const elue =
      memes.length === 1
        ? memes[0].id
        : (premiere?.[0] ?? (choix.length === 1 ? choix[0].id : null));
    const nomDep = nomsDepartements[dep] ?? dep;
    sorties.push({
      id: i.id,
      vers: nomDep,
      dans: elue,
      choix: choix.map((j) => j.id),
      sure:
        elue !== null &&
        (memes.length === 1 ||
          (!!premiere &&
            premiere[1] >= 3 &&
            premiere[1] > 3 * (seconde?.[1] ?? 0))),
      reste,
      pourquoi: parNom
        ? `${parNom.nom} est dans ${nomDep}`
        : `toutes ses écoles sont dans ${nomDep}`,
    });
  }
  return sorties;
}
