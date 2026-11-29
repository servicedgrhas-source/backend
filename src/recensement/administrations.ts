import { normaliser } from '../common/texte';
import { ressemblanceEcoles } from '../etablissements/repertoire-ecoles.service';
import type { StructureRattachable } from './rattachement';

/**
 * Reconnaître les ADMINISTRATIONS écrites en toutes lettres sur les fiches (29/11/2026 : « le
 * personnel travaille soit dans une école, soit dans une administration ») : la DGRHAS et les
 * directions centrales (« CABINET DE LA DIRECTION GENERALE DES RESSOURCES HUMAINES… »), la DDEPPSA
 * sous son ancien nom (« INSPECTION DEPARTEMENTALE DE L'ENSEIGNEMENT PRIMAIRE SECONDAIRE ET
 * ALPHABETISATION DE BRAZZAVILLE »), l'inspection générale, et les inspections écrites autrement
 * que dans l'organigramme (« INSPECTION ENSEIGNEMT PRIMAIRE OUENZE 1 » = IEPA Ouenzé 1).
 * Sans base de données : testable seul.
 */

export interface Reconnue {
  structureId: number;
  etat: 'SUR' | 'PROBABLE';
  /** Autres structures possibles (à confirmer). */
  autres: number[];
}

const plat = (s: unknown) =>
  ` ${normaliser(s)
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/([A-Z])(\d)/g, '$1 $2')
    .trim()} `;

/**
 * Les directions et organismes centraux : un motif du texte écrit → le sigle de la structure dans
 * l'organigramme. Le premier qui convient l'emporte (du plus précis au plus général).
 */
const CENTRALES: [RegExp, string[]][] = [
  [/ INSPECTION GENERALE /, ['IGEPSA']],
  [/ FORMATION CONTINUE /, ['DFC']],
  [/ COORDINATION DES DIRECTIONS DEPARTEMENTALES /, ['DCDD']],
  [
    / (AFFAIRES ADMINISTRATIVES ET FINANCIERES|ADMINISTRATIVE ET FINANCIERE|DAAF) /,
    ['DAAF', 'DAAF-DGEB'],
  ],
  [/ (RESSOURCES HUMAINES|DGRHAS) /, ['DGRHAS']],
  [/ (ALPHABETISATION ET (DE L )?EDUCATION NON FORMELLE|DGAENF) /, ['DGAENF']],
  [/ (DIRECTION GENERALE?|DGES) (DE L )?ENSEIGNEMENT SECONDAIRE /, ['DGES']],
  [/ ((EDUCATION|ENSEIGNEMENT) DE BASE|DGEB) /, ['DGEB']],
  [/ (RECHERCHE ET D ACTION PEDAGOGIQUE|INRAP) /, ['INRAP']],
  [/ (CONFEMEN|CONFERENCE DES MINISTRES) /, ['ANTENNE CONFEMEN']],
  [/ (SYSTEMES? D INFORMATION|DSIC) /, ['DSIC']],
  [/ ETUDES ET (DE LA )?PLANIFICATION /, ['DEP']],
  [/ AGREMENT /, ['DACEPEG']],
  [/ FRAUDE /, ['DLCFMS']],
  [/ ALIMENTATION SCOLAIRE /, ['DAS']],
  [/ EXAMENS ET CONCOURS /, ['DEC']],
  [/ PATRIMOINE ET (DE L )?EQUIPEMENT /, ['DPE']],
  [/ COOPERATION /, ['DCOOP']],
  [/ ORIENTATION ET (DES )?OEUVRES /, ['DOOS']],
  [/ DIRECTION (DE L )?(EDUCATION )?PRE ?SCOLAIRE /, ['DEDP']],
  [/ DIRECTION (DE L )?ENSEIGNEMENT PRIMAIRE /, ['DENP']],
  [/ CABINET DU MINISTRE /, ['CAB']],
  [/ MINISTERE /, ['MEPPSA']],
];

/** Les mots qui disent « inspection de quel ordre », sans le nom du lieu. */
const MOTS_INSPECTION = new Set(
  'INSPECTION INSPECTIONS INSPECTEUR ENSEIGNEMENT ENSEIGNEMT ENSIGNEMENT ENSEIGN ENSIGN ENS PRIMAIRE PRIMAIRES ALPHABETISATION ALPHABESISATION ALPHA ET DE DES DU D L LA LE LES CEG COLLEGE COLLEGES LYCEE LYCEES PRESCOLAIRE IEP IEPA ICEG ICGE ILZ IP IDP COMMUNE CIRCONSCRIPTION SCOLAIRE GENERAL ZONE'.split(
    ' ',
  ),
);
const ROMAINS: Record<string, string> = { I: '1', II: '2', III: '3', IV: '4' };

/** Le nom propre d'une inspection : « INSPECTION ENSEIGNEMT PRIMAIRE MAKELEKELE1 » → « MAKELEKELE 1 ». */
export function coeurInspection(texte: string) {
  return plat(texte)
    .trim()
    .split(/\s+/)
    .filter((m) => m && !MOTS_INSPECTION.has(m))
    .map((m) => ROMAINS[m] ?? m)
    .join(' ');
}

/** L'ordre d'enseignement d'une inspection écrite. */
function cycleInspection(texte: string) {
  const t = plat(texte);
  if (/ (CEG|COLLEGES?|ICEG|ICGE) /.test(t)) return 'COLLEGE';
  if (/ (LYCEES?|ILZ) /.test(t)) return 'LYCEE';
  if (/ (PRESCOLAIRE|IP|IDP) /.test(t)) return 'PRESCOLAIRE';
  if (/ (PRIMAIRE|IEP|IEPA) /.test(t)) return 'PRIMAIRE';
  return null;
}

/**
 * La structure d'un lieu écrit d'administration, ou null (ce n'est pas une administration, ou rien
 * ne convient). `departementId` : celui de la fiche.
 */
export function reconnaitreAdministration(
  texte: string,
  departementId: number | null,
  structures: StructureRattachable[],
): Reconnue | null {
  const t = plat(texte);
  const parSigle = (sigle: string) =>
    structures.find(
      (s) =>
        s.type !== 'ETABLISSEMENT' && normaliser(s.sigle) === normaliser(sigle),
    );
  // 1. La DDEPPSA, aussi sous son ancien nom (« inspection départementale… »)
  const ddeppsas = structures.filter((s) => s.type === 'DDEPPSA');
  const depEcrit = ddeppsas.find((s) => {
    const m = /\(([^)]+)\)\s*$/.exec(s.nom);
    return m && t.includes(plat(m[1]));
  });
  const ancienNomDD =
    / INSPECTION DEPARTEMENTALE (DE L )?ENSEIGNEMENT PRIMAIRE (ET )?SECONDAIRE /.test(
      t,
    ) || / (DIRECTION DEPARTEMENTALE|DDEPPSA|DDEP) /.test(t);
  if (ancienNomDD) {
    const dd =
      depEcrit ?? ddeppsas.find((s) => s.departementId === departementId);
    if (!dd) return null;
    // Sûr quand le texte nomme le département (et que ce n'est pas un autre que celui de la fiche)
    const sur =
      !!depEcrit &&
      (!departementId || depEcrit.departementId === departementId);
    return { structureId: dd.id, etat: sur ? 'SUR' : 'PROBABLE', autres: [] };
  }
  // L'ancienne « inspection départementale de l'enseignement primaire » : la direction départementale
  if (/ INSPECTION DEPARTEMENTALE (DE L )?ENSEIGNEMENT PRIMAIRE /.test(t)) {
    const dd =
      depEcrit ?? ddeppsas.find((s) => s.departementId === departementId);
    return dd ? { structureId: dd.id, etat: 'PROBABLE', autres: [] } : null;
  }
  // 2. Les directions et organismes centraux
  for (const [re, sigles] of CENTRALES) {
    if (!re.test(t)) continue;
    const l = sigles
      .map(parSigle)
      .filter((s): s is StructureRattachable => !!s);
    if (!l.length) return null;
    // Une antenne de l'INRAP dans un département (« INRAP NIARI ») : l'INRAP, à confirmer
    const antenne = sigles[0] === 'INRAP' && !!depEcrit;
    return {
      structureId: l[0].id,
      etat: l.length === 1 && !antenne ? 'SUR' : 'PROBABLE',
      autres: l.slice(1).map((s) => s.id),
    };
  }
  // 3. Une inspection écrite en toutes lettres : son nom propre, parmi les inspections du département
  if (!/ (INSPECTION|INSPECTIONS|IEP|IEPA|ICEG|ICGE|ILZ|IP|IDP) /.test(t))
    return null;
  const dep = depEcrit?.departementId ?? departementId;
  const cycle = cycleInspection(texte);
  const candidats = structures.filter(
    (s) =>
      s.type === 'INSPECTION' &&
      (!dep || s.departementId === dep) &&
      (!cycle || !s.cycle || s.cycle === cycle),
  );
  // L'inspection départementale du préscolaire : celle du département, si elle est seule
  const coeur = coeurInspection(texte.replace(/DEPARTEMENTALE/i, ''));
  // Un simple numéro (« INSPECTION ZONE I ») sans ordre d'enseignement : trop vague
  if (coeur && !/[A-Z]{3}/.test(coeur) && !cycle) return null;
  if (!coeur) {
    if (cycle && candidats.length === 1 && dep)
      return { structureId: candidats[0].id, etat: 'SUR', autres: [] };
    // Plusieurs inspections de cet ordre et aucun nom écrit : rien n'est proposé au hasard
    return null;
  }
  const notes = candidats
    .map((s) => ({
      s,
      r: Math.max(
        ...[s.nom, s.sigle, ...(s.anciensNoms ?? [])]
          .filter(Boolean)
          .map((n) => ressemblanceEcoles(coeur, coeurInspection(n))),
      ),
    }))
    .filter((x) => x.r >= 0.78)
    .sort((a, b) => b.r - a.r);
  const [m, deux] = notes;
  if (!m) return null;
  return {
    structureId: m.s.id,
    etat:
      dep && m.r >= 0.9 && (!deux || m.r - deux.r >= 0.05) ? 'SUR' : 'PROBABLE',
    autres: notes.slice(1, 4).map((x) => x.s.id),
  };
}
