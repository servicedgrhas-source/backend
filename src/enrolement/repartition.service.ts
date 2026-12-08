import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { In, IsNull, Not, Repository } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import { JournalService } from '../core/core.service';
import {
  CampagneEnrolement,
  Departement,
  Enrole,
  RepartitionEnrolement,
} from '../entities';
import { CYCLES_ENROLEMENT } from './enrolement.service';
import {
  OriginesEnrolementService,
  voitOrigine,
} from './origines-enrolement.service';
import { ConfigEnrolementService } from './configuration';
import { feuilleFiche } from './fiche-repartition-excel';
import {
  AUTRES_MATIERES,
  FICHE_REPARTITION,
  type GroupeFicheModele,
  type LigneFicheModele,
  PASSES_PROPOSITION,
  aMatiere,
  changementsDuBrouillon,
  comparerCandidats,
  decouperValeur,
  departementOccupe,
  groupeDeValeur,
  nomCourtDepartement,
  ordrePromotion,
  placerDansBrouillon,
  rangDuChoix,
  valeurCycleMatiere,
  cycleDeLaFiche,
} from './repartition-regles';

/**
 * Répartition des retenus par département (commission, réunion DG du 06/11/2026). « On fixe les
 * quotas par département, puis on dit quel nom dans quel département, sur un brouillon. » Le critère
 * croisé avec le département : le cycle (et, au collège et au lycée, la matière enseignée, DG
 * 07/12/2026), le diplôme, ou aucun. Les candidats sont les retenus qui ne sont pas encore dans une
 * note ; leur origine (qui a transmis le dossier) se voit, et la commission peut privilégier des
 * origines. Rien ne change dans la base avant la validation du DG.
 */

export const CRITERES_REPARTITION: Record<string, string> = {
  CYCLE: 'Cycle et spécialité',
  DIPLOME: 'Diplôme',
  AUCUN: 'Sans autre critère',
};

const DIPLOMES: Record<string, string> = {
  BET: 'BET',
  CFEEN: 'CFEEN',
  DEMA: 'DEMA',
  DCAF: 'DCAF',
  LICENCE: 'Licence',
  MASTER: 'Master',
  AUTRE: 'Autre',
};

/** Une case de la grille : places fixées, placés dans le brouillon, ceux qui ont demandé. */
export interface Case {
  valeur: string;
  quota: number;
  places: number;
  /** Parmi les placés : ceux dont c'est déjà le département retenu (validé, ou dans une note). */
  retenus: number;
  demandeurs: number;
  premierChoix: number;
}

const ordreCycle = (v: string) => {
  const i = (CYCLES_ENROLEMENT as readonly string[]).indexOf(v);
  return i < 0 ? 99 : i;
};

@Injectable()
export class RepartitionService {
  constructor(
    @InjectRepository(RepartitionEnrolement)
    private readonly repartitions: Repository<RepartitionEnrolement>,
    @InjectRepository(Enrole) private readonly enroles: Repository<Enrole>,
    @InjectRepository(CampagneEnrolement)
    private readonly campagnes: Repository<CampagneEnrolement>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    private readonly journal: JournalService,
    private readonly originesService: OriginesEnrolementService,
    private readonly config: ConfigEnrolementService,
  ) {}

  private async charger(campagneId: number) {
    const c = await this.campagnes.findOne({ where: { id: campagneId } });
    if (!c) throw new NotFoundException('Campagne introuvable');
    let r = await this.repartitions.findOne({ where: { campagneId } });
    if (!r)
      r = await this.repartitions.save(
        this.repartitions.create({ campagneId, critere: 'CYCLE' }),
      );
    // « Spécialité » n'est plus proposé (07/12/2026) : il mêlait collège et lycée
    if (!CRITERES_REPARTITION[r.critere]) r.critere = 'CYCLE';
    r.originesPrivilegiees ??= [];
    return { c, r };
  }

  /**
   * Écrit seulement ce qui a changé entre `avant` et `apres` (places ou brouillon), en une seule
   * requête : PostgreSQL l'applique d'un bloc sur la valeur du moment. Avant (constaté en ligne le
   * 08/12/2026), chaque case relisait puis réécrivait toute la fiche : des cases tapées vite (Tab,
   * Tab…) partaient ensemble, et la dernière arrivée effaçait les autres.
   */
  private async ecrireChangements(
    id: number,
    colonne: 'quotas' | 'placements',
    avant: Record<string, number>,
    apres: Record<string, number>,
    u: UtilisateurConnecte,
  ) {
    const poser: Record<string, number> = {};
    for (const [k, v] of Object.entries(apres)) if (avant[k] !== v) poser[k] = v;
    const retirer = Object.keys(avant).filter((k) => !(k in apres));
    if (!retirer.length && !Object.keys(poser).length) return;
    await this.repartitions.query(
      `UPDATE "repartition_enrolement"
          SET "${colonne}" = ("${colonne}" - $2::text[]) || $3::jsonb,
              "modifiePar" = $4,
              "modifieLe" = now()
        WHERE id = $1`,
      [id, retirer, JSON.stringify(poser), u.nom],
    );
  }

  /** Les candidats : retenus, pas encore dans une note. */
  private candidats(campagneId: number) {
    return this.enroles.find({
      where: { campagneId, etat: 'RETENU', noteId: IsNull() },
      order: { nomNormalise: 'ASC' },
    });
  }

  /**
   * Les candidats, plus les retenus déjà dans une note avec leur département : ils occupent une place
   * (DG, 07/12/2026 : compter tous ceux qui ont déjà un département).
   */
  private async occupants(campagneId: number) {
    return (
      await this.enroles.find({
        where: { campagneId, etat: 'RETENU' },
        order: { nomNormalise: 'ASC' },
      })
    ).filter((e) => !e.noteId || e.departementRetenuId);
  }

  /** La valeur d'un candidat pour le critère (la case de la grille). */
  private valeur(critere: string, e: Enrole) {
    if (critere === 'CYCLE')
      return valeurCycleMatiere(cycleDeLaFiche(e), e.specialite);
    if (critere === 'DIPLOME') return DIPLOMES[e.diplome] ?? e.diplome;
    return 'Tous';
  }

  private cle(critere: string, depId: number, valeur: string) {
    return `${critere}|${depId}|${valeur}`;
  }

  /** Les places d'un critère : « dép|valeur » → nombre (les places d'un cycle entier au collège ou au lycée, d'avant les matières, sont ignorées). */
  private quotasDe(critere: string, r: RepartitionEnrolement) {
    const quotas = new Map<string, number>();
    for (const [k, n] of Object.entries(r.quotas ?? {})) {
      const [crit, dep, ...reste] = k.split('|');
      if (crit !== critere || !n) continue;
      const v = reste.join('|');
      if (critere === 'CYCLE') {
        const { cycle, matiere } = decouperValeur(v);
        if (aMatiere(cycle) && !matiere) continue;
      }
      quotas.set(`${dep}|${v}`, n);
    }
    return quotas;
  }

  /** Origine regroupée de chaque candidat, et ceux des origines privilégiées. */
  private async originesDe(campagneId: number, r: RepartitionEnrolement) {
    const parEnrole = await this.originesService.libellesParEnrole(campagneId);
    const privilegiees = new Set(r.originesPrivilegiees ?? []);
    const privilegie = (id: string) => {
      const o = parEnrole.get(id);
      return !!o && privilegiees.has(o.cle);
    };
    return { parEnrole, privilegie };
  }

  /**
   * Les compteurs d'un critère, en un seul passage sur les candidats : pour chaque département et
   * chaque valeur, les places fixées, les placés, ceux qui ont demandé (et en 1er choix).
   */
  private compter(critere: string, liste: Enrole[], r: RepartitionEnrolement) {
    const valeurDe = new Map(
      liste.map((e) => [e.id, this.valeur(critere, e)] as const),
    );
    const compte = new Map<
      string,
      {
        places: number;
        retenus: number;
        demandeurs: number;
        premierChoix: number;
      }
    >();
    const parValeur = new Map<string, { candidats: number; places: number }>();
    const plus = (k: string) => {
      let x = compte.get(k);
      if (!x)
        compte.set(
          k,
          (x = { places: 0, retenus: 0, demandeurs: 0, premierChoix: 0 }),
        );
      return x;
    };
    for (const e of liste) {
      const v = valeurDe.get(e.id)!;
      const pv = parValeur.get(v) ?? { candidats: 0, places: 0 };
      // Les reçus : pas encore dans une note
      if (!e.noteId) pv.candidats++;
      const place = departementOccupe(r.placements, e);
      if (place) {
        pv.places++;
        const x = plus(`${place}|${v}`);
        x.places++;
        if (place === e.departementRetenuId) x.retenus++;
      }
      parValeur.set(v, pv);
      if (e.noteId) continue;
      for (const [i, d] of [
        ...new Set(e.departementsSouhaites ?? []),
      ].entries()) {
        const x = plus(`${d}|${v}`);
        x.demandeurs++;
        if (i === 0 && e.departementsSouhaites?.[0] === d) x.premierChoix++;
      }
    }
    const quotas = this.quotasDe(critere, r);
    const valeurs = new Set<string>([
      ...valeurDe.values(),
      ...[...quotas.keys()].map((k) => k.slice(k.indexOf('|') + 1)),
    ]);
    /** La case d'un département pour une ou plusieurs valeurs (un cycle = la somme de ses matières). */
    const caseDe = (depId: number, vs: string[], affichee: string): Case => {
      const c: Case = {
        valeur: affichee,
        quota: 0,
        places: 0,
        retenus: 0,
        demandeurs: 0,
        premierChoix: 0,
      };
      for (const v of vs) {
        c.quota += quotas.get(`${depId}|${v}`) ?? 0;
        const x = compte.get(`${depId}|${v}`);
        if (!x) continue;
        c.places += x.places;
        c.retenus += x.retenus;
        c.demandeurs += x.demandeurs;
        c.premierChoix += x.premierChoix;
      }
      return c;
    };
    const totalDe = (vs: string[], deps: Departement[]) => ({
      candidats: vs.reduce((t, v) => t + (parValeur.get(v)?.candidats ?? 0), 0),
      places: vs.reduce((t, v) => t + (parValeur.get(v)?.places ?? 0), 0),
      quota: vs.reduce(
        (t, v) =>
          t + deps.reduce((s, d) => s + (quotas.get(`${d.id}|${v}`) ?? 0), 0),
        0,
      ),
    });
    return { valeurDe, valeurs, caseDe, totalDe, parValeur };
  }

  /** La bourse mensuelle d'une ligne de la fiche (DEMA : sa catégorie, sinon celle du collège). */
  private taux(c: CampagneEnrolement, cycle: string) {
    const parCycle = (cy: string) =>
      c.montantsParCycle?.[cy] ||
      this.config.categorieDepuisTexte(cy)?.bourse ||
      0;
    if (cycle === 'DEMA')
      return (
        this.config.categorieDepuisTexte('DEMA')?.bourse || parCycle('Collège')
      );
    return parCycle(cycle);
  }

  /**
   * La fiche de répartition, comme celle du chef (« Fiche relative à la répartition des volontaires
   * de l'enseignement à recruter et incidence mensuelle », 07/12/2026) : une ligne par cycle et
   * spécialité, une colonne par département, puis l'effectif total, le taux de bourse, les montants
   * mensuel et annuel, et les reçus (dossiers retenus à répartir). Un total par groupe et en bas.
   */
  private construireFiche(
    c: CampagneEnrolement,
    r: RepartitionEnrolement,
    calcul: ReturnType<RepartitionService['compter']>,
    deps: Departement[],
  ) {
    const prevues = new Set(
      FICHE_REPARTITION.flatMap((g) => g.lignes.map((l) => l.valeur)),
    );
    const extras = [...calcul.valeurs].filter((v) => !prevues.has(v));
    const modeles: GroupeFicheModele[] = [
      ...FICHE_REPARTITION,
      { code: 'AUTRES', total: 'Total des autres', lignes: [] },
    ];
    type Ligne = ReturnType<typeof ligneDe>;
    const ligneDe = (m: LigneFicheModele) => {
      const t = calcul.totalDe([m.valeur], deps);
      const taux = this.taux(
        c,
        m.cycle === 'DEMA' ? 'DEMA' : decouperValeur(m.valeur).cycle,
      );
      return {
        ...m,
        taux,
        recus: t.candidats,
        effectif: t.quota,
        places: t.places,
        montantMensuel: t.quota * taux,
        montantAnnuel: t.quota * taux * 12,
        cases: deps.map((d) => {
          const x = calcul.caseDe(d.id, [m.valeur], m.valeur);
          return {
            quota: x.quota,
            places: x.places,
            retenus: x.retenus,
            demandeurs: x.demandeurs,
            premierChoix: x.premierChoix,
          };
        }),
      };
    };
    const sommer = (lignes: Ligne[]) => ({
      parDepartement: deps.map((_, i) =>
        lignes.reduce((s, l) => s + l.cases[i].quota, 0),
      ),
      placesParDepartement: deps.map((_, i) =>
        lignes.reduce((s, l) => s + l.cases[i].places, 0),
      ),
      effectif: lignes.reduce((s, l) => s + l.effectif, 0),
      places: lignes.reduce((s, l) => s + l.places, 0),
      montantMensuel: lignes.reduce((s, l) => s + l.montantMensuel, 0),
      montantAnnuel: lignes.reduce((s, l) => s + l.montantAnnuel, 0),
      recus: lignes.reduce((s, l) => s + l.recus, 0),
    });
    const groupes = modeles
      .map((g) => {
        const ajoutees = extras
          .filter((v) => groupeDeValeur(v) === g.code)
          .map((v) => {
            const { cycle, matiere } = decouperValeur(v);
            return { valeur: v, cycle, specialite: matiere ?? cycle };
          })
          .sort(
            (a, b) =>
              Number(a.specialite === AUTRES_MATIERES) -
                Number(b.specialite === AUTRES_MATIERES) ||
              (calcul.parValeur.get(b.valeur)?.candidats ?? 0) -
                (calcul.parValeur.get(a.valeur)?.candidats ?? 0),
          );
        const lignes = [...g.lignes, ...ajoutees].map(ligneDe);
        // Places tapées pour tout le collège (ou tout le lycée) avant la fiche par matière : rappelées
        const cycle = { COLLEGE: 'Collège', LYCEE: 'Lycée' }[g.code as string];
        const prevu = cycle
          ? deps.map((d) => r.quotas?.[`CYCLE|${d.id}|${cycle}`] ?? 0)
          : [];
        return {
          code: g.code,
          total: g.total,
          lignes,
          somme: sommer(lignes),
          prevuParDepartement: prevu.some((n) => n > 0) ? prevu : null,
        };
      })
      .filter((g) => g.code !== 'AUTRES' || g.lignes.length);
    const general = sommer(groupes.flatMap((g) => g.lignes));
    return {
      volontaires: c.quota || general.effectif,
      anneeScolaire: c.anneeScolaire,
      departements: deps.map((d) => ({
        id: d.id,
        nom: d.nom,
        court: nomCourtDepartement(d.nom),
      })),
      groupes,
      general,
    };
  }

  /**
   * La grille : départements × valeurs du critère ; chaque case dit les places fixées, les candidats
   * placés dans le brouillon, et ceux qui ont demandé ce département (1er, 2e ou 3e choix). Avec le
   * cycle, la case du collège et du lycée est la somme de leurs matières, détaillées à part.
   */
  async grille(
    campagneId: number,
    critere: string | undefined,
    u: UtilisateurConnecte,
  ) {
    const { c, r } = await this.charger(campagneId);
    const crit = critere && CRITERES_REPARTITION[critere] ? critere : r.critere;
    if (crit !== r.critere) {
      r.critere = crit;
      await this.repartitions.update(r.id, { critere: crit });
    }
    const liste = await this.occupants(campagneId);
    const sansNote = liste.filter((e) => !e.noteId);
    const deps = await this.deps.find({ order: { ordre: 'ASC' } });
    const calcul = this.compter(crit, liste, r);
    const colonneDe = (v: string) =>
      crit === 'CYCLE' ? decouperValeur(v).cycle : v;
    const parColonne = new Map<string, string[]>();
    for (const v of calcul.valeurs)
      parColonne.set(colonneDe(v), [
        ...(parColonne.get(colonneDe(v)) ?? []),
        v,
      ]);
    const colonnes = [...parColonne.keys()].sort(
      (a, b) =>
        (crit === 'CYCLE' ? ordreCycle(a) - ordreCycle(b) : 0) ||
        a.localeCompare(b, 'fr'),
    );
    const grille = deps.map((d) => ({
      departementId: d.id,
      departement: d.nom,
      cases: colonnes.map((col) => ({
        ...calcul.caseDe(d.id, parColonne.get(col)!, col),
        parMatiere: crit === 'CYCLE' && aMatiere(col),
      })),
    }));
    const places = sansNote.filter((e) =>
      departementOccupe(r.placements, e),
    ).length;
    return {
      campagne: { id: c.id, annee: c.annee, anneeScolaire: c.anneeScolaire },
      critere: crit,
      criteres: CRITERES_REPARTITION,
      colonnes,
      grille,
      parColonne: colonnes.map((col) => ({
        valeur: col,
        ...calcul.totalDe(parColonne.get(col)!, deps),
      })),
      fiche: crit === 'CYCLE' ? this.construireFiche(c, r, calcul, deps) : null,
      candidats: sansNote.length,
      places,
      nonPlaces: sansNote.length - places,
      /** Placés à leur département déjà retenu (validé, ou donné à la main). */
      dejaUnDepartement: sansNote.filter(
        (e) =>
          e.departementRetenuId &&
          departementOccupe(r.placements, e) === e.departementRetenuId,
      ).length,
      /** Ce que le brouillon change (ce que le DG valide). */
      changements: changementsDuBrouillon(r.placements, sansNote).length,
      /** Retenus déjà dans une note, comptés à leur département. */
      dansUneNote: liste.length - sansNote.length,
      // Dossiers non retenus qui gardent un département : comptés ni ici ni dans les notes
      nonRetenusAvecDepartement: await this.enroles.count({
        where: {
          campagneId,
          etat: Not('RETENU'),
          departementRetenuId: Not(IsNull()),
        },
      }),
      voitOrigine: voitOrigine(u),
      originesPrivilegiees: voitOrigine(u) ? r.originesPrivilegiees.length : 0,
      modifiePar: r.modifiePar,
      modifieLe: r.modifieLe,
      valideePar: r.valideePar,
      valideeLe: r.valideeLe,
    };
  }

  /**
   * La fiche de répartition pour la fenêtre de la campagne (DG, 07/12/2026 : « on peut aussi donner
   * le nombre de places pour une matière pour un département, pour qu'on le voie quand on fera la
   * répartition »). Mêmes places que la répartition.
   */
  async ficheCampagne(campagneId: number) {
    const { c, r } = await this.charger(campagneId);
    const liste = await this.occupants(campagneId);
    const deps = await this.deps.find({ order: { ordre: 'ASC' } });
    return this.construireFiche(c, r, this.compter('CYCLE', liste, r), deps);
  }

  /** Les candidats d'une case : tous ceux de la valeur, ceux qui ont demandé ce département d'abord. */
  async candidatsCase(
    campagneId: number,
    departementId: number,
    valeur: string,
    u: UtilisateurConnecte,
  ) {
    const { r } = await this.charger(campagneId);
    const deps = new Map(
      (await this.deps.find()).map((d) => [d.id, d.nom] as const),
    );
    const avecOrigine = voitOrigine(u);
    const { parEnrole, privilegie } = await this.originesDe(campagneId, r);
    // Les candidats de la valeur, et ceux déjà dans une note pour ce département
    const placeDe = new Map<string, number | null>();
    const liste = (await this.occupants(campagneId)).filter((e) => {
      if (this.valeur(r.critere, e) !== valeur) return false;
      placeDe.set(e.id, departementOccupe(r.placements, e));
      return !e.noteId || e.departementRetenuId === departementId;
    });
    const lignes = liste
      .map((e) => ({
        id: e.id,
        nom: e.nomComplet,
        diplome: DIPLOMES[e.diplome] ?? e.diplome,
        specialite: e.specialite,
        promotion: e.promotion,
        cycle: cycleDeLaFiche(e),
        departementsSouhaites: e.departementsSouhaites ?? [],
        rang: rangDuChoix(e.departementsSouhaites, departementId),
        souhaits: (e.departementsSouhaites ?? []).map(
          (d) => deps.get(d) ?? '?',
        ),
        placeA: placeDe.get(e.id) ?? null,
        placeANom: deps.get(placeDe.get(e.id) ?? -1) ?? null,
        /** Le département retenu sur sa fiche (avant le brouillon). */
        retenuA: e.departementRetenuId,
        retenuANom: deps.get(e.departementRetenuId ?? -1) ?? null,
        dansNote: !!e.noteId,
        origine: avecOrigine ? (parEnrole.get(e.id)?.libelle ?? null) : null,
        origineCle: avecOrigine ? (parEnrole.get(e.id)?.cle ?? null) : null,
        privilegie: avecOrigine && privilegie(e.id),
      }))
      .sort(
        (a, b) =>
          comparerCandidats(departementId, (id) => placeDe.get(id))(a, b) ||
          a.nom.localeCompare(b.nom, 'fr'),
      );
    return {
      departement: deps.get(departementId) ?? '',
      valeur,
      quota: r.quotas[this.cle(r.critere, departementId, valeur)] ?? 0,
      voitOrigine: avecOrigine,
      lignes,
    };
  }

  /** Fixer les places d'une case (le critère : celui de la grille, ou « CYCLE » depuis la campagne). */
  async fixerQuota(
    u: UtilisateurConnecte,
    campagneId: number,
    departementId: number,
    valeur: string,
    places: number,
    critere?: string,
  ) {
    const { r } = await this.charger(campagneId);
    const crit = critere ?? r.critere;
    if (!valeur) throw new BadRequestException('Case inconnue.');
    if (crit === 'CYCLE') {
      const { cycle, matiere } = decouperValeur(valeur);
      // Retirer (0) les places tapées pour tout le cycle, d'avant la fiche, reste possible
      if (aMatiere(cycle) && !matiere && Number(places) > 0)
        throw new BadRequestException(
          `Au ${cycle.toLowerCase()}, les places se fixent matière par matière.`,
        );
    }
    if (!(await this.deps.count({ where: { id: departementId } })))
      throw new BadRequestException('Département inconnu.');
    const n = Math.max(0, Math.floor(Number(places) || 0));
    const k = this.cle(crit, departementId, valeur);
    const quotas = { ...r.quotas };
    if (n) quotas[k] = n;
    else delete quotas[k];
    // Cette case seulement : les autres cases tapées en même temps restent
    await this.ecrireChangements(r.id, 'quotas', r.quotas, quotas, u);
    return { ok: true, quota: n };
  }

  /** Places d'une ligne de la fiche pour un département, depuis la fenêtre de la campagne. */
  fixerPlacesFiche(
    u: UtilisateurConnecte,
    campagneId: number,
    departementId: number,
    valeur: string,
    places: number,
  ) {
    return this.fixerQuota(
      u,
      campagneId,
      departementId,
      String(valeur ?? '').trim(),
      places,
      'CYCLE',
    );
  }

  /** Placer (ou retirer : departementId null) des candidats dans le brouillon. */
  async placer(
    u: UtilisateurConnecte,
    campagneId: number,
    ids: string[],
    departementId: number | null,
  ) {
    const { r } = await this.charger(campagneId);
    if (!ids?.length) throw new BadRequestException('Aucun candidat choisi.');
    const valides = await this.enroles.find({
      where: { id: In(ids), campagneId, etat: 'RETENU', noteId: IsNull() },
      select: { id: true, departementRetenuId: true },
    });
    const placements = { ...r.placements };
    for (const e of valides)
      placerDansBrouillon(placements, e, departementId || null);
    await this.ecrireChangements(r.id, 'placements', r.placements, placements, u);
    return { ok: true, places: valides.length };
  }

  /**
   * Proposer (une aide, pas une décision) : chaque case encore incomplète reçoit d'abord les
   * candidats des origines privilégiées qui ont demandé ce département en 1er, 2e puis 3e choix, puis
   * les autres dans le même ordre (promotion la plus ancienne d'abord), parmi ceux pas encore placés.
   * Tout reste modifiable.
   */
  /**
   * « Proposer selon les choix » : remplit les cases encore incomplètes, partout ou seulement sur les
   * lignes choisies (valeurs de la fiche : « Primaire », « Collège · Français »…).
   */
  async proposer(
    u: UtilisateurConnecte,
    campagneId: number,
    seulement?: string[] | null,
  ) {
    const { r } = await this.charger(campagneId);
    const liste = await this.occupants(campagneId);
    const { privilegie } = await this.originesDe(campagneId, r);
    const valeurDe = new Map(
      liste.map((e) => [e.id, this.valeur(r.critere, e)] as const),
    );
    const placements = { ...r.placements };
    // Les places déjà prises : brouillon, départements déjà retenus, notes
    const pris = new Map<string, number>();
    for (const e of liste) {
      const d = departementOccupe(placements, e);
      if (d) {
        const k = `${d}|${valeurDe.get(e.id)}`;
        pris.set(k, (pris.get(k) ?? 0) + 1);
      }
    }
    const lignes = seulement?.length ? new Set(seulement) : null;
    const cases = [...this.quotasDe(r.critere, r).entries()]
      .map(([k, quota]) => ({
        k,
        depId: Number(k.slice(0, k.indexOf('|'))),
        valeur: k.slice(k.indexOf('|') + 1),
        quota,
      }))
      .filter((x) => !lignes || lignes.has(x.valeur));
    let ajoutes = 0;
    let dontPrivilegies = 0;
    for (const passe of PASSES_PROPOSITION)
      for (const x of cases) {
        let manque = x.quota - (pris.get(x.k) ?? 0);
        if (manque <= 0) continue;
        const choix = liste
          .filter(
            (e) =>
              !e.noteId &&
              !departementOccupe(placements, e) &&
              valeurDe.get(e.id) === x.valeur &&
              privilegie(e.id) === passe.privilegie &&
              e.departementsSouhaites?.[passe.rang - 1] === x.depId,
          )
          .sort(ordrePromotion);
        for (const e of choix) {
          if (manque <= 0) break;
          placerDansBrouillon(placements, e, x.depId);
          pris.set(x.k, (pris.get(x.k) ?? 0) + 1);
          manque--;
          ajoutes++;
          if (passe.privilegie) dontPrivilegies++;
        }
      }
    await this.ecrireChangements(r.id, 'placements', r.placements, placements, u);
    await this.journal.log(
      u,
      'REPARTITION_PROPOSEE',
      'campagne_enrolement',
      String(campagneId),
      { ajoutes, dontPrivilegies, seulement: seulement ?? null },
    );
    return { ajoutes, dontPrivilegies };
  }

  /* ---------------------------- Origines ---------------------------- */

  /**
   * Les origines des candidats à répartir (qui a transmis le dossier), avec ce qui est déjà placé,
   * et celles que la commission privilégie. Pour la DGRHAS seulement.
   */
  async origines(campagneId: number) {
    const { r } = await this.charger(campagneId);
    const liste = await this.candidats(campagneId);
    const { parEnrole } = await this.originesDe(campagneId, r);
    const groupes = new Map<
      string,
      {
        cle: string;
        libelle: string;
        candidats: number;
        places: number;
        cycles: Record<string, number>;
      }
    >();
    let sansOrigine = 0;
    for (const e of liste) {
      const o = parEnrole.get(e.id);
      if (!o) {
        sansOrigine++;
        continue;
      }
      const g = groupes.get(o.cle) ?? {
        cle: o.cle,
        libelle: o.libelle,
        candidats: 0,
        places: 0,
        cycles: {},
      };
      g.candidats++;
      if (departementOccupe(r.placements, e)) g.places++;
      const cy = cycleDeLaFiche(e) || 'Sans cycle';
      g.cycles[cy] = (g.cycles[cy] ?? 0) + 1;
      groupes.set(o.cle, g);
    }
    // Une origine privilégiée qui n'a plus de candidat reste dans la liste (pour la retirer)
    for (const cle of r.originesPrivilegiees)
      if (!groupes.has(cle))
        groupes.set(cle, {
          cle,
          libelle: cle,
          candidats: 0,
          places: 0,
          cycles: {},
        });
    return {
      privilegiees: r.originesPrivilegiees,
      origines: [...groupes.values()].sort(
        (a, b) =>
          b.candidats - a.candidats || a.libelle.localeCompare(b.libelle, 'fr'),
      ),
      sansOrigine,
      candidats: liste.length,
    };
  }

  async privilegier(
    u: UtilisateurConnecte,
    campagneId: number,
    origines: string[],
  ) {
    const { r } = await this.charger(campagneId);
    const liste = [
      ...new Set(
        (Array.isArray(origines) ? origines : [])
          .map((o) => String(o ?? '').trim())
          .filter(Boolean),
      ),
    ].slice(0, 200);
    await this.repartitions.update(r.id, {
      originesPrivilegiees: liste,
      modifiePar: u.nom,
    });
    await this.journal.log(
      u,
      'REPARTITION_ORIGINES_PRIVILEGIEES',
      'campagne_enrolement',
      String(campagneId),
      { avant: r.originesPrivilegiees, apres: liste },
    );
    return { ok: true, privilegiees: liste };
  }

  /**
   * Vider le brouillon : ses changements sont annulés ; chacun retrouve son département retenu (ou
   * aucun). Les places fixées restent.
   */
  async vider(u: UtilisateurConnecte, campagneId: number) {
    const { r } = await this.charger(campagneId);
    const annules = changementsDuBrouillon(
      r.placements,
      await this.candidats(campagneId),
    ).length;
    await this.repartitions.update(r.id, { placements: {}, modifiePar: u.nom });
    return { ok: true, annules };
  }

  /**
   * Validation du DG : les changements du brouillon passent sur les fiches. Un candidat placé reçoit
   * son département retenu ; un candidat retiré perd le sien (sans département, il n'entre pas dans
   * les notes). Les autres gardent ce qu'ils ont. Le brouillon repart alors de zéro.
   */
  async valider(u: UtilisateurConnecte, campagneId: number) {
    const { r } = await this.charger(campagneId);
    const changes = changementsDuBrouillon(
      r.placements,
      await this.candidats(campagneId),
    );
    if (!changes.length)
      throw new BadRequestException(
        'Rien à valider : le brouillon ne change aucun département retenu.',
      );
    const parDep = new Map<number | null, string[]>();
    for (const e of changes) {
      const d = r.placements[e.id] || null;
      parDep.set(d, [...(parDep.get(d) ?? []), e.id]);
    }
    for (const [d, ids] of parDep)
      await this.enroles.update({ id: In(ids) }, { departementRetenuId: d });
    const retires = parDep.get(null)?.length ?? 0;
    const departements = [...parDep.keys()].filter((d) => d !== null).length;
    await this.repartitions.update(r.id, {
      placements: {},
      valideePar: u.nom,
      valideeLe: new Date(),
    });
    await this.journal.log(
      u,
      'REPARTITION_VALIDEE',
      'campagne_enrolement',
      String(campagneId),
      { departements, candidats: changes.length - retires, retires },
    );
    return { candidats: changes.length - retires, retires, departements };
  }

  /** Le brouillon en Excel : les places, puis une ligne par candidat (pour travailler aussi sur papier). */
  async excel(campagneId: number, u: UtilisateurConnecte) {
    const { c, r } = await this.charger(campagneId);
    const liste = await this.occupants(campagneId);
    const depsListe = await this.deps.find({ order: { ordre: 'ASC' } });
    const deps = new Map(depsListe.map((d) => [d.id, d.nom] as const));
    const avecOrigine = voitOrigine(u);
    const { parEnrole, privilegie } = await this.originesDe(campagneId, r);
    const calcul = this.compter(r.critere, liste, r);
    const parCycle = r.critere === 'CYCLE';
    const valeurs = [...calcul.valeurs].sort((a, b) => {
      const x = decouperValeur(a);
      const y = decouperValeur(b);
      return (
        (parCycle ? ordreCycle(x.cycle) - ordreCycle(y.cycle) : 0) ||
        a.localeCompare(b, 'fr')
      );
    });
    const wb = new ExcelJS.Workbook();
    // Le cycle et la spécialité : la fiche du chef, à l'identique ; sinon, une ligne par case
    if (parCycle)
      feuilleFiche(wb, this.construireFiche(c, r, calcul, depsListe));
    const recap = parCycle ? null : wb.addWorksheet('Places');
    if (recap) {
      recap.addRow([
        `Répartition ${c.anneeScolaire} — places par département (${CRITERES_REPARTITION[r.critere]})`,
      ]).font = { bold: true, size: 12 };
      recap.addRow([]);
      recap.addRow([
        'Département',
        ...(parCycle
          ? ['Cycle', 'Matière']
          : [CRITERES_REPARTITION[r.critere]]),
        'Places',
        'Placés',
        'Ont demandé le département',
        'dont en 1er choix',
      ]).font = { bold: true };
      for (const d of depsListe)
        for (const v of valeurs) {
          const x = calcul.caseDe(d.id, [v], v);
          if (!x.quota && !x.places && !x.demandeurs) continue;
          const { cycle, matiere } = decouperValeur(v);
          recap.addRow([
            d.nom,
            ...(parCycle ? [cycle, matiere ?? ''] : [v]),
            x.quota,
            x.places,
            x.demandeurs,
            x.premierChoix,
          ]);
        }
      recap.columns = [22, ...(parCycle ? [16, 22] : [22]), 10, 10, 16, 14].map(
        (width) => ({ width }),
      );
    }
    const brouillon = wb.addWorksheet('Brouillon');
    brouillon.addRow([
      'Département',
      'Situation',
      'N°',
      'Noms et prénoms',
      'Diplôme',
      'Spécialité',
      'Matière',
      'Promotion',
      'Cycle',
      ...(avecOrigine ? ['Origine', 'Origine privilégiée'] : []),
      'Choix 1',
      'Choix 2',
      'Choix 3',
    ]).font = { bold: true };
    // Retenu (déjà son département), changement à valider, ou déjà dans une note
    const situation = (x: Enrole) => {
      const d = departementOccupe(r.placements, x);
      if (x.noteId) return 'Dans une note';
      if (d === (x.departementRetenuId ?? null))
        return d ? 'Département retenu' : '';
      return d
        ? 'Changement à valider'
        : `Retiré de ${deps.get(x.departementRetenuId ?? -1) ?? '?'} (à valider)`;
    };
    const ligne = (dep: string, i: number, x: Enrole) =>
      brouillon.addRow([
        dep,
        situation(x),
        i + 1,
        x.nomComplet,
        DIPLOMES[x.diplome] ?? x.diplome,
        x.specialite ?? '',
        aMatiere(cycleDeLaFiche(x))
          ? (decouperValeur(valeurCycleMatiere(cycleDeLaFiche(x), x.specialite))
              .matiere ?? '')
          : '',
        x.promotion ?? '',
        cycleDeLaFiche(x) ?? '',
        ...(avecOrigine
          ? [parEnrole.get(x.id)?.libelle ?? '', privilegie(x.id) ? 'Oui' : '']
          : []),
        ...[0, 1, 2].map(
          (k) => deps.get(x.departementsSouhaites?.[k] ?? -1) ?? '',
        ),
      ]);
    for (const d of depsListe)
      liste
        .filter((x) => departementOccupe(r.placements, x) === d.id)
        .forEach((x, i) => ligne(d.nom, i, x));
    liste
      .filter((x) => !departementOccupe(r.placements, x))
      .forEach((x, i) => ligne('Pas encore placé', i, x));
    brouillon.columns = [
      22,
      24,
      6,
      34,
      10,
      22,
      20,
      10,
      14,
      ...(avecOrigine ? [24, 12] : []),
      16,
      16,
      16,
    ].map((width) => ({ width }));
    return {
      nom: `Répartition ${c.anneeScolaire}.xlsx`,
      contenu: Buffer.from(await wb.xlsx.writeBuffer()),
    };
  }
}
