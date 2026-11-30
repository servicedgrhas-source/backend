import { normaliser } from '../common/texte';
import { ressemblanceEcoles } from '../etablissements/repertoire-ecoles.service';
import { cleEcole } from '../nominations/placement';
import { coeurInspection, reconnaitreAdministration } from './administrations';
import {
  cycleDuLieu,
  natureDuLieu,
  rapprocherLieux,
  type StructureSansEcole,
} from './sans-ecole';

/**
 * Placement général (DG, 30/11/2026 : « que l'on n'ait plus d'agents qui flottent ; le recensement
 * de tout le pays s'assurera de tous ») : chaque fiche reçoit une structure réelle, école ou
 * administration, par une règle fixe, sans rien laisser « à confirmer » :
 * 1. LIEU : le lieu écrit désigne une structure à coup sûr ;
 * 2. PROCHE : il ressemble à une structure (la plus proche) ;
 * 3. ECOLE_CREEE : c'est une école que l'organigramme ne connaît sous aucune forme : elle est créée
 *    sous une inspection de son département, JAMAIS sous la DDEPPSA (DG, 30/11/2026) : l'inspection
 *    écrite sur les fiches, sinon celle dont le lieu est dans le nom de l'école, sinon celle des
 *    écoles de la même localité (district, commune), sinon une inspection du même cycle ; ses
 *    écritures voisines la rejoignent ;
 * 4. DDEPPSA : lieu vague (village, quartier) ou absent, département connu ;
 * 5. DGRHAS : ni lieu reconnaissable ni département.
 * Ce module ne fait que décider ; l'écriture en base est dans placement-general.service.ts.
 */

export type Regle = 'LIEU' | 'PROCHE' | 'ECOLE_CREEE' | 'DDEPPSA' | 'DGRHAS';

export interface FicheAPlacer {
  id: number;
  departementId: number | null;
  lieu: string | null;
  cycle: string | null;
  /** Inspection écrite sur la fiche (pour placer une école créée). */
  inspection: string | null;
  /** Ville, district ou commune écrits sur la fiche (pour trouver l'inspection proche). */
  ville: string | null;
  /** Structure dont la fiche a été détachée (rattachement jugé faux) : jamais reprise. */
  detacheeDe: number | null;
}

export interface StructurePlacement extends StructureSansEcole {
  parentId?: number | null;
}

export interface EcoleACreer {
  /** Clé provisoire (avant l'enregistrement). */
  cle: string;
  nom: string;
  /** Toutes les écritures rencontrées : gardées comme anciens noms (reconnues ensuite). */
  ecritures: string[];
  departementId: number;
  cycle: string | null;
  parentId: number;
  /** Comment l'inspection a été trouvée (pour le compte rendu). */
  sous:
    | 'INSPECTION_ECRITE'
    | 'INSPECTION_DU_LIEU'
    | 'INSPECTION_DE_LA_LOCALITE'
    | 'INSPECTION_DU_CYCLE';
  fiches: number;
}

export interface Decision {
  id: number;
  /** La structure, ou null quand c'est une école à créer (voir `ecole`). */
  structureId: number | null;
  ecole?: string;
  regle: Regle;
}

const CYCLES = new Set([
  'PRESCOLAIRE',
  'PRIMAIRE',
  'COLLEGE',
  'LYCEE',
  'ALPHABETISATION',
]);
const plat = (s: string) =>
  normaliser(s)
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
/** Écritures d'une même école nouvelle (« AGOSTNO » / « AGOSTINO ») ; « A » et « B » restent deux. */
const SEUIL_MEME_ECOLE = 0.88;

export function placerFiches(
  fiches: FicheAPlacer[],
  structures: StructurePlacement[],
): { decisions: Decision[]; ecoles: EcoleACreer[] } {
  const actives = structures;
  const dd = new Map<number, number>();
  for (const s of actives)
    if (s.type === 'DDEPPSA' && s.departementId && !dd.has(s.departementId))
      dd.set(s.departementId, s.id);
  const dgrhas = actives.find((s) => s.type === 'DGRHAS')?.id ?? null;
  const parDefaut = (dep: number | null): Decision['regle'] =>
    dep && dd.has(dep) ? 'DDEPPSA' : 'DGRHAS';
  const cibleParDefaut = (dep: number | null) =>
    dep && dd.has(dep) ? dd.get(dep)! : dgrhas;

  // Les lieux écrits, regroupés (département, texte, cycle) et rapprochés de l'organigramme
  const groupes = new Map<
    string,
    {
      cle: string;
      texte: string;
      departementId: number | null;
      cycle: string | null;
      fiches: FicheAPlacer[];
    }
  >();
  const decisions: Decision[] = [];
  for (const f of fiches) {
    const lieu = (f.lieu ?? '').trim();
    if (!lieu || /^[\d\s.\-/]*$/.test(lieu)) {
      decisions.push({
        id: f.id,
        structureId: cibleParDefaut(f.departementId),
        regle: parDefaut(f.departementId),
      });
      continue;
    }
    const cle = `${f.departementId ?? ''}|${plat(lieu)}|${f.cycle ?? ''}`;
    const g = groupes.get(cle) ?? {
      cle,
      texte: lieu,
      departementId: f.departementId,
      cycle: f.cycle,
      fiches: [],
    };
    g.fiches.push(f);
    groupes.set(cle, g);
  }
  const props = rapprocherLieux(
    [...groupes.values()].map((g) => ({
      cle: g.cle,
      texte: g.texte,
      departementId: g.departementId,
      cycleFiche: g.cycle,
    })),
    actives,
  );

  // Les écoles à créer : les écoles écrites que rien ne rapproche de l'organigramme
  const ecoles: (EcoleACreer & { cleNom: string })[] = [];
  const inspections = actives.filter((s) => s.type === 'INSPECTION');
  const parIdS = new Map(actives.map((s) => [s.id, s]));
  const compatible = (insp: StructurePlacement, cycle: string | null) =>
    !cycle || !insp.cycle || insp.cycle === cycle;
  // Les inspections de chaque localité (district, commune…) d'après les écoles qui y sont
  const parLocalite = new Map<string, Map<number, number>>();
  for (const s of actives) {
    if (s.type !== 'ETABLISSEMENT' || !s.departementId || !s.parentId) continue;
    const insp = parIdS.get(s.parentId);
    // (une école rattachée à l'inspection d'un autre département ne dit rien de sa localité)
    if (insp?.type !== 'INSPECTION' || insp.departementId !== s.departementId)
      continue;
    for (const l of [s.localite, insp.localite]) {
      const k = l ? `${s.departementId}|${plat(l)}` : '';
      if (!k || k.endsWith('|')) continue;
      const m = parLocalite.get(k) ?? new Map<number, number>();
      m.set(insp.id, (m.get(insp.id) ?? 0) + 1);
      parLocalite.set(k, m);
    }
  }
  // Le nombre d'écoles de chaque inspection (la plus grande l'emporte en dernier recours)
  const taille = new Map<number, number>();
  for (const s of actives)
    if (s.type === 'ETABLISSEMENT' && s.parentId)
      taille.set(s.parentId, (taille.get(s.parentId) ?? 0) + 1);
  const plusGrande = (l: StructurePlacement[]) =>
    [...l].sort(
      (a, b) =>
        (taille.get(b.id) ?? 0) - (taille.get(a.id) ?? 0) || a.id - b.id,
    )[0];
  const inspectionDe = (
    dep: number,
    cycle: string | null,
    cleNom: string,
    ecrites: (string | null)[],
    villes: (string | null)[],
  ): { id: number; sous: EcoleACreer['sous'] } | null => {
    const frequents = (l: (string | null)[]) => {
      const compte = new Map<string, number>();
      for (const t of l)
        if (t?.trim()) compte.set(t.trim(), (compte.get(t.trim()) ?? 0) + 1);
      return [...compte].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    };
    // 1. L'inspection écrite sur les fiches (la plus fréquente)
    for (const t of frequents(ecrites)) {
      const r = reconnaitreAdministration(t, dep, actives);
      const s = r ? parIdS.get(r.structureId) : undefined;
      if (
        r?.etat === 'SUR' &&
        s?.type === 'INSPECTION' &&
        s.departementId === dep
      )
        return { id: s.id, sous: 'INSPECTION_ECRITE' };
    }
    const duDep = inspections.filter(
      (s) => s.departementId === dep && compatible(s, cycle),
    );
    // 2. L'inspection dont le nom de lieu est dans le nom de l'école (« EP Bouansa 2 » → Bouansa)
    const mots = ` ${cleNom} `;
    const parLieu = duDep.filter((s) => {
      const coeur = coeurInspection(s.nom)
        .split(' ')
        .filter((m) => m.length > 2 && !/^\d+$/.test(m));
      return coeur.length > 0 && coeur.every((m) => mots.includes(` ${m} `));
    });
    if (parLieu.length === 1)
      return { id: parLieu[0].id, sous: 'INSPECTION_DU_LIEU' };
    // 3. L'inspection des écoles de la même localité : la ville ou le district écrits sur les
    // fiches, sinon une localité du département dont le nom est dans le nom de l'école
    const localites = frequents(villes).map((v) => plat(v));
    for (const k of parLocalite.keys()) {
      const [d, l] = k.split('|');
      if (Number(d) === dep && l.length > 3 && mots.includes(` ${l} `))
        localites.push(l);
    }
    for (const l of localites) {
      const m = parLocalite.get(`${dep}|${l}`);
      // Du même département ; une inspection du même cycle avant une inspection sans cycle
      const choix = m
        ? [...m]
            .filter(([id]) => {
              const s = parIdS.get(id);
              return !!s && s.departementId === dep && compatible(s, cycle);
            })
            .sort(
              (a, b) =>
                +(parIdS.get(b[0])?.cycle === cycle) -
                  +(parIdS.get(a[0])?.cycle === cycle) || b[1] - a[1],
            )[0]
        : undefined;
      if (choix) return { id: choix[0], sous: 'INSPECTION_DE_LA_LOCALITE' };
    }
    // 4. Une inspection du même cycle dans le département (la plus grande) ; à défaut, la plus
    // grande inspection du département. Jamais la DDEPPSA.
    const memeCycle = duDep.filter((s) => cycle && s.cycle === cycle);
    const choix =
      plusGrande(memeCycle) ??
      plusGrande(duDep) ??
      plusGrande(inspections.filter((s) => s.departementId === dep));
    return choix ? { id: choix.id, sous: 'INSPECTION_DU_CYCLE' } : null;
  };

  // Les plus nombreuses d'abord : leur écriture nomme l'école
  const ordonnes = [...groupes.values()].sort(
    (a, b) => b.fiches.length - a.fiches.length || a.cle.localeCompare(b.cle),
  );
  for (const g of ordonnes) {
    const p = props.get(g.cle);
    const parFiche = (cible: number | null, regle: Regle, ecole?: string) => {
      for (const f of g.fiches)
        decisions.push(
          cible !== null && f.detacheeDe === cible
            ? {
                id: f.id,
                structureId: cibleParDefaut(f.departementId),
                regle: parDefaut(f.departementId),
              }
            : {
                id: f.id,
                structureId: cible,
                regle,
                ...(ecole ? { ecole } : {}),
              },
        );
    };
    if (p && p.structureId && (p.etat === 'SUR' || p.etat === 'PROBABLE')) {
      parFiche(p.structureId, p.etat === 'SUR' ? 'LIEU' : 'PROCHE');
      continue;
    }
    const dep = g.departementId;
    const cycle =
      cycleDuLieu(g.texte) ?? (g.cycle && CYCLES.has(g.cycle) ? g.cycle : null);
    const cleNom = cleEcole(g.texte);
    if (natureDuLieu(g.texte) !== 'ECOLE' || !dep || !dd.has(dep) || !cleNom) {
      parFiche(cibleParDefaut(dep), parDefaut(dep));
      continue;
    }
    // Une école déjà prévue dans ce département, même cycle, écrite presque pareil
    const meme = ecoles
      .filter(
        (e) =>
          e.departementId === dep && (!e.cycle || !cycle || e.cycle === cycle),
      )
      .map((e) => ({ e, r: ressemblanceEcoles(cleNom, e.cleNom) }))
      .filter((x) => x.r >= SEUIL_MEME_ECOLE)
      .sort((a, b) => b.r - a.r)[0]?.e;
    if (meme) {
      if (!meme.ecritures.includes(g.texte)) meme.ecritures.push(g.texte);
      meme.cycle ??= cycle;
      meme.fiches += g.fiches.length;
      parFiche(null, 'ECOLE_CREEE', meme.cle);
      continue;
    }
    const insp = inspectionDe(
      dep,
      cycle,
      cleNom,
      g.fiches.map((f) => f.inspection),
      g.fiches.map((f) => f.ville),
    );
    // (aucune inspection dans le département : l'école n'est pas créée, les fiches vont à la DDEPPSA)
    if (!insp) {
      parFiche(cibleParDefaut(dep), parDefaut(dep));
      continue;
    }
    const { id: parentId, sous } = insp;
    const e = {
      cle: `N${ecoles.length + 1}`,
      cleNom,
      nom: g.texte.replace(/\s+/g, ' ').trim(),
      ecritures: [g.texte],
      departementId: dep,
      cycle,
      parentId,
      sous,
      fiches: g.fiches.length,
    };
    ecoles.push(e);
    parFiche(null, 'ECOLE_CREEE', e.cle);
  }
  return {
    decisions,
    ecoles: ecoles.map(({ cleNom: _c, ...e }) => (void _c, e)),
  };
}
