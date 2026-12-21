import type { ListeExportee } from '../common/export-liste';
import {
  type ChampFiche,
  type ConfigRecensement,
  demandeeSurLeTerrain,
} from './configuration';
import { EXIGEES_SUR_LE_TERRAIN } from './terrain.service';

/**
 * Rubriques recensées sur le terrain, à imprimer (DG, 21/12/2026) : pour que les agents sachent ce
 * que les recenseurs vont leur demander. Seulement les rubriques cochées (et enregistrées), dans
 * l'ordre de la fiche, avec ce qui est écrit à l'écran (« obligatoire pour tous », « facultative »…).
 */

export interface LigneRubriqueTerrain {
  partie: string;
  rubrique: string;
  obligation: string;
}

const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function rubriquesTerrain(c: ConfigRecensement) {
  const statutsActifs = c.statuts.filter((s) => s.actif).length;
  const libelleStatut = (code: string) =>
    c.statuts.find((s) => s.code === code)?.libelle.toLowerCase() ?? code;
  const obligation = (ch: ChampFiche) => {
    const t = !ch.obligatoirePour.length
      ? EXIGEES_SUR_LE_TERRAIN.includes(ch.code)
        ? 'exigée sur le terrain'
        : 'facultative'
      : ch.obligatoirePour.length >= statutsActifs
        ? 'obligatoire pour tous'
        : `obligatoire : ${ch.obligatoirePour.map(libelleStatut).join(', ')}`;
    // Un tableau (enfants, diplômes…) : ce qu'on demande pour chaque ligne
    const cases =
      ch.type === 'TABLEAU' ? ch.colonnes.map((x) => x.libelle) : [];
    return (
      majuscule(t) +
      (cases.length
        ? ` ; pour chaque ligne : ${cases.join(', ').toLowerCase()}`
        : '')
    );
  };
  const lignes: LigneRubriqueTerrain[] = [];
  for (const sec of c.sections)
    for (const ch of c.champs)
      if (ch.section === sec.code && demandeeSurLeTerrain(ch))
        lignes.push({
          partie: sec.libelle,
          rubrique: ch.libelle,
          obligation: obligation(ch),
        });
  const n = lignes.length;
  const sousTitre = `Ce que les recenseurs demandent à chaque agent sur place : ${n} rubrique${n > 1 ? 's' : ''}.`;
  const fin =
    'Les autres rubriques de la fiche se remplissent au bureau. Le lieu de service, le département, l’inspection et les rattachements viennent de la structure où l’agent est recensé.';
  const liste: ListeExportee = {
    titre: 'RUBRIQUES RECENSÉES SUR LE TERRAIN',
    sousTitre,
    entetes: ['N°', 'Partie de la fiche', 'Rubrique demandée', 'Obligation'],
    lignes: lignes.map((l, i) => [i + 1, l.partie, l.rubrique, l.obligation]),
    largeurs: [5, 22, 36, 40],
    nombres: [0],
    nomFeuille: 'Rubriques',
    fin,
    portrait: true,
    figer: false,
  };
  return { lignes, sousTitre, fin, liste };
}
