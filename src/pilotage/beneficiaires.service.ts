import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AffectationService } from '../affectation/affectation.service';
import { salaireBrut } from '../affectation/calcul';
import type { UtilisateurConnecte } from '../auth/auth';
import { CYCLES, LIBELLE_CYCLE, type Cycle } from '../common/referentiels';
import { normaliser } from '../common/texte';
import { JournalService } from '../core/core.service';
import {
  Agent,
  Beneficiaire,
  Enveloppe,
  OrigineDossier,
  PlaceBeneficiaire,
} from '../entities';

export const NOM_COMMISSION = 'Commission de recrutement';

/** Places d'un cycle : prévues par le DG, utilisées par les fiches saisies. */
export interface PlacesCycle {
  prevues: number;
  utilisees: number;
}

/**
 * Planification du quota : le quota reçu de la FP (enveloppe et places par catégorie, il ne
 * change pas), puis le quota réajusté par le DG, réparti entre les bénéficiaires (ministre,
 * syndicats, commission…) par cycle. Ce qui compte, c'est la consommation (l'incidence) :
 * on peut échanger des places d'un cycle contre un autre tant que l'enveloppe tient.
 */
@Injectable()
export class BeneficiairesService {
  constructor(
    @InjectRepository(Beneficiaire)
    private readonly beneficiaires: Repository<Beneficiaire>,
    @InjectRepository(PlaceBeneficiaire)
    private readonly places: Repository<PlaceBeneficiaire>,
    @InjectRepository(Enveloppe)
    private readonly enveloppes: Repository<Enveloppe>,
    @InjectRepository(OrigineDossier)
    private readonly origines: Repository<OrigineDossier>,
    @InjectRepository(Agent) private readonly agents: Repository<Agent>,
    private readonly affectation: AffectationService,
    private readonly journal: JournalService,
  ) {}

  /** Bénéficiaire d'une origine écrite sur une fiche (« DDEPPSA du Pool » → origine « DDEPPSA du département »). */
  private beneficiaireDeOrigine(
    origineBrute: string | null,
    parLibelle: Map<string, number>,
  ): number | null {
    if (!origineBrute) return null;
    const k = normaliser(origineBrute);
    return (
      parLibelle.get(k) ??
      (k.startsWith('DDEPPSA')
        ? parLibelle.get(normaliser('DDEPPSA du département'))
        : undefined) ??
      null
    );
  }

  /**
   * Consommation du quota réajusté : chaque fiche saisie du quota compte pour un bénéficiaire
   * (la commission si elle vient d'un membre, sinon le bénéficiaire de son origine) dans le
   * cycle de son diplôme. `exclure` : la fiche en cours de modification.
   */
  async consommation(perimetre: string, exclure?: string) {
    const quota = Number(perimetre);
    const benefs = await this.liste();
    const commission = benefs.find((b) => b.commission) ?? null;
    const origines = await this.origines.find({
      order: { ordre: 'ASC', libelle: 'ASC' },
    });
    const parLibelle = new Map(
      origines
        .filter((o) => o.beneficiaireId)
        .map((o) => [normaliser(o.libelle), o.beneficiaireId!]),
    );
    const regles = await this.affectation.reglesParCode();
    const places = await this.places.find({ where: { perimetre } });
    const fiches = Number.isInteger(quota)
      ? await this.agents.find({
          where: { quota, feuille: 'MEPPSA' },
          select: [
            'id',
            'membreCommissionId',
            'origineBrute',
            'diplomeCode',
            'contentieuxAge',
            'departementId',
          ],
          loadEagerRelations: false,
        })
      : [];
    const vide = () =>
      Object.fromEntries(
        CYCLES.map((c) => [c, { prevues: 0, utilisees: 0 }]),
      ) as Record<string, PlacesCycle>;
    const conso = new Map<number, Record<string, PlacesCycle>>(
      benefs.map((b) => [b.id, vide()]),
    );
    // Le même détail par département (clé '' : département non précisé)
    const parDep = new Map<number, Map<string, Record<string, PlacesCycle>>>(
      benefs.map((b) => [b.id, new Map()]),
    );
    const caseDep = (b: number, dep: number | null, cycle: string) => {
      const m = parDep.get(b);
      if (!m) return null;
      const k = dep === null ? '' : String(dep);
      if (!m.has(k)) m.set(k, vide());
      return m.get(k)![cycle] ?? null;
    };
    // Le détail par département et par diplôme (places données par diplôme, 13/12/2026)
    const parDip = new Map<number, Map<string, Record<string, PlacesCycle>>>(
      benefs.map((b) => [b.id, new Map()]),
    );
    const caseDip = (b: number, dep: number | null, code: string) => {
      const m = parDip.get(b);
      if (!m) return null;
      const k = dep === null ? '' : String(dep);
      if (!m.has(k)) m.set(k, {});
      const r = m.get(k)!;
      return (r[code] ??= { prevues: 0, utilisees: 0 });
    };
    for (const p of places) {
      const c = conso.get(p.beneficiaireId)?.[p.cycle];
      if (c) c.prevues += p.places;
      const d = caseDep(p.beneficiaireId, p.departementId, p.cycle);
      if (d) d.prevues += p.places;
      if (p.diplomeCode) {
        const x = caseDip(p.beneficiaireId, p.departementId, p.diplomeCode);
        if (x) x.prevues += p.places;
      }
    }
    const sans = new Map<string, number>();
    let sansCycle = 0;
    for (const f of fiches) {
      if (f.id === exclure || f.contentieuxAge === 'REJETE') continue;
      const b = f.membreCommissionId
        ? (commission?.id ?? null)
        : this.beneficiaireDeOrigine(f.origineBrute, parLibelle);
      const cycle = f.diplomeCode
        ? regles.get(f.diplomeCode)?.cycle
        : undefined;
      if (!b) {
        const o = f.origineBrute?.trim() || 'Origine non précisée';
        sans.set(o, (sans.get(o) ?? 0) + 1);
        continue;
      }
      if (!cycle || !conso.get(b)?.[cycle]) {
        sansCycle++;
        continue;
      }
      conso.get(b)![cycle].utilisees++;
      const d = caseDep(b, f.departementId, cycle);
      if (d) d.utilisees++;
      if (f.diplomeCode) {
        const x = caseDip(b, f.departementId, f.diplomeCode);
        if (x) x.utilisees++;
      }
    }
    return {
      perimetre,
      beneficiaires: benefs.map((b) => {
        const cycles = conso.get(b.id)!;
        const prevues = Object.values(cycles).reduce(
          (t, c) => t + c.prevues,
          0,
        );
        const utilisees = Object.values(cycles).reduce(
          (t, c) => t + c.utilisees,
          0,
        );
        return {
          id: b.id,
          nom: b.nom,
          actif: b.actif,
          commission: b.commission,
          // Depuis le 13/12, la commission est un bénéficiaire comme les autres (origines, places)
          origines: origines
            .filter((o) => o.beneficiaireId === b.id)
            .map((o) => ({ id: o.id, libelle: o.libelle })),
          cycles,
          departements: [...parDep.get(b.id)!.entries()].map(([k, c]) => ({
            departementId: k ? Number(k) : null,
            cycles: c,
            diplomes: parDip.get(b.id)!.get(k) ?? {},
          })),
          prevues,
          utilisees,
        };
      }),
      originesSansBeneficiaire: origines
        .filter((o) => !o.beneficiaireId && o.actif)
        .map((o) => ({ id: o.id, libelle: o.libelle })),
      fichesSansBeneficiaire: {
        total: [...sans.values()].reduce((t, n) => t + n, 0),
        parOrigine: [...sans.entries()]
          .map(([origine, n]) => ({ origine, n }))
          .sort((a, b) => b.n - a.n)
          .slice(0, 12),
      },
      fichesSansCycle: sansCycle,
      libellesCycles: Object.fromEntries(
        CYCLES.map((c) => [c, LIBELLE_CYCLE[c]]),
      ),
    };
  }

  /** Rattache une origine à un bénéficiaire (ou la détache). */
  async rattacherOrigine(
    u: UtilisateurConnecte,
    origineId: number,
    beneficiaireId: number | null,
  ) {
    const o = await this.origines.findOne({ where: { id: origineId } });
    if (!o) throw new NotFoundException('Origine introuvable');
    if (beneficiaireId) {
      const b = await this.beneficiaires.findOne({
        where: { id: beneficiaireId },
      });
      if (!b) throw new NotFoundException('Bénéficiaire introuvable');
    }
    await this.origines.update(origineId, { beneficiaireId });
    await this.journal.log(
      u,
      'ORIGINE_BENEFICIAIRE',
      'origine',
      String(origineId),
      {
        origine: o.libelle,
        beneficiaireId,
      },
    );
    return { ok: true };
  }

  /** Places de la commission dans le quota réajusté (0 : pas encore réparti). */
  async placesCommission(perimetre: string) {
    const c = await this.beneficiaires.findOne({ where: { commission: true } });
    if (!c) return 0;
    return (
      await this.places.find({ where: { perimetre, beneficiaireId: c.id } })
    ).reduce((t, p) => t + p.places, 0);
  }

  liste() {
    return this.beneficiaires.find({ order: { ordre: 'ASC', nom: 'ASC' } });
  }

  async enregistrer(
    u: UtilisateurConnecte,
    id: number | null,
    dto: { nom: string; actif?: boolean },
  ) {
    const nom = dto.nom?.replace(/\s+/g, ' ').trim();
    if (!nom) throw new BadRequestException('Écrivez le nom du bénéficiaire.');
    const meme = await this.beneficiaires.findOne({ where: { nom } });
    if (meme && meme.id !== id)
      throw new BadRequestException('Ce bénéficiaire existe déjà.');
    const b = id
      ? await this.beneficiaires.save({
          ...(await this.beneficiaires.findOneOrFail({ where: { id } })),
          nom,
          actif: dto.actif ?? true,
        })
      : await this.beneficiaires.save({
          nom,
          ordre: (await this.beneficiaires.count()) + 1,
        });
    await this.journal.log(
      u,
      'BENEFICIAIRE_QUOTA',
      'beneficiaire',
      String(b.id),
      { nom },
    );
    return b;
  }

  async supprimer(u: UtilisateurConnecte, id: number) {
    const b = await this.beneficiaires.findOne({ where: { id } });
    if (!b) throw new NotFoundException('Bénéficiaire introuvable');
    // Tout bénéficiaire se supprime (13/12) : ses origines sont détachées et ses places retirées
    const detachees = (
      await this.origines.update(
        { beneficiaireId: id },
        { beneficiaireId: null },
      )
    ).affected;
    const places = (await this.places.delete({ beneficiaireId: id })).affected;
    await this.beneficiaires.delete(id);
    await this.journal.log(
      u,
      'BENEFICIAIRE_SUPPRIME',
      'beneficiaire',
      String(id),
      {
        nom: b.nom,
        originesDetachees: detachees ?? 0,
        lignesDePlaces: places ?? 0,
      },
    );
    return { ok: true };
  }

  /** Coût annuel d'une place par cycle : l'indice du diplôme le plus recruté dans ce cycle. */
  private async couts() {
    const regles = [...(await this.affectation.reglesParCode()).values()];
    const p = this.affectation.parametresCalcul();
    const usage = await this.enveloppes.query<{ code: string; n: number }[]>(
      `SELECT "diplomeCode" AS code, count(*)::int AS n FROM agent WHERE "diplomeCode" IS NOT NULL GROUP BY 1`,
    );
    const n = new Map(usage.map((x) => [x.code, x.n]));
    return CYCLES.map((c) => {
      const du = regles.filter((r) => r.cycle === c && r.indice);
      const r = [...du].sort(
        (a, b) => (n.get(b.code) ?? 0) - (n.get(a.code) ?? 0),
      )[0];
      const salaire = salaireBrut(r?.indice, p) ?? 0;
      return {
        cycle: c,
        libelle: LIBELLE_CYCLE[c],
        categorie: r ? `${r.categorie ?? '?'}-${r.echelle ?? '?'}` : null,
        diplome: r?.libelle ?? null,
        indice: r?.indice ?? null,
        coutAnnuel: salaire * 12,
      };
    });
  }

  /** Coût annuel d'une place de chaque diplôme (son indice) ; places données par diplôme. */
  private async coutsDiplomes() {
    const regles = [...(await this.affectation.reglesParCode()).values()];
    const p = this.affectation.parametresCalcul();
    return regles
      .filter((r) => CYCLES.includes(r.cycle as Cycle))
      .map((r) => ({
        code: r.code,
        libelle: r.libelle,
        cycle: r.cycle as Cycle,
        indice: r.indice ?? null,
        coutAnnuel: (salaireBrut(r.indice, p) ?? 0) * 12,
      }))
      .sort(
        (a, b) =>
          CYCLES.indexOf(a.cycle) - CYCLES.indexOf(b.cycle) ||
          a.libelle.localeCompare(b.libelle, 'fr'),
      );
  }

  /** Coût annuel d'une ligne de places : celui de son diplôme, sinon celui de son cycle. */
  private async tarif() {
    const parCycle = new Map(
      (await this.couts()).map((c) => [c.cycle as string, c.coutAnnuel]),
    );
    const parDiplome = new Map(
      (await this.coutsDiplomes()).map((d) => [d.code, d.coutAnnuel]),
    );
    return (x: {
      cycle: string;
      diplomeCode?: string | null;
      places: number;
    }) =>
      x.places *
      ((x.diplomeCode ? parDiplome.get(x.diplomeCode) : 0) ||
        parCycle.get(x.cycle) ||
        0);
  }

  async planification(perimetre: string) {
    const env = await this.enveloppes.findOne({ where: { perimetre } });
    const cycles = await this.couts();
    const diplomes = await this.coutsDiplomes();
    const cout = await this.tarif();
    const benefs = await this.liste();
    const places = await this.places.find({ where: { perimetre } });
    const conso = await this.consommation(perimetre);
    const departements = await this.enveloppes.query<
      { id: number; nom: string }[]
    >(`SELECT id, nom FROM departement ORDER BY ordre, nom`);
    const lignes = benefs.map((b) => {
      // Toutes ses lignes (un département, un cycle ou un diplôme chacune) : on les additionne
      const siennes = places.filter((x) => x.beneficiaireId === b.id);
      const p = Object.fromEntries(
        CYCLES.map((c) => [
          c,
          siennes
            .filter((x) => x.cycle === c)
            .reduce((t, x) => t + x.places, 0),
        ]),
      );
      const incidence = siennes.reduce((t, x) => t + cout(x), 0);
      const c = conso.beneficiaires.find((x) => x.id === b.id)!;
      return {
        id: b.id,
        nom: b.nom,
        actif: b.actif,
        commission: b.commission,
        origines: c.origines,
        // Places données par diplôme (sinon par cycle)
        parDiplome: siennes.some((x) => x.diplomeCode),
        places: p,
        utilisees: Object.fromEntries(
          CYCLES.map((x) => [x, c.cycles[x].utilisees]),
        ),
        totalUtilisees: c.utilisees,
        // Places et fiches de chaque département (seulement ceux qui en ont)
        departements: c.departements
          .map((x) => ({
            departementId: x.departementId,
            places: Object.fromEntries(
              CYCLES.map((cy) => [cy, x.cycles[cy].prevues]),
            ),
            utilisees: Object.fromEntries(
              CYCLES.map((cy) => [cy, x.cycles[cy].utilisees]),
            ),
            diplomes: Object.fromEntries(
              Object.entries(x.diplomes).map(([k, v]) => [
                k,
                { places: v.prevues, utilisees: v.utilisees },
              ]),
            ),
          }))
          .filter((x) => CYCLES.some((cy) => x.places[cy] || x.utilisees[cy])),
        total: Object.values(p).reduce((t, x) => t + x, 0),
        incidence,
      };
    });
    const incidence = lignes.reduce((t, l) => t + l.incidence, 0);
    const enveloppe = env ? Number(env.montantAnnuel) : null;
    return {
      perimetre,
      quotaRecu: env
        ? {
            enveloppe,
            placesCatI: env.placesCatI,
            placesCatII: env.placesCatII,
            placesCatIII: env.placesCatIII,
          }
        : null,
      cycles,
      diplomes,
      departements,
      lignes,
      originesSansBeneficiaire: conso.originesSansBeneficiaire,
      fichesSansBeneficiaire: conso.fichesSansBeneficiaire,
      fichesSansCycle: conso.fichesSansCycle,
      totaux: {
        places: lignes.reduce((t, l) => t + l.total, 0),
        parCycle: Object.fromEntries(
          CYCLES.map((c) => [
            c,
            lignes.reduce((t, l) => t + (l.places[c] ?? 0), 0),
          ]),
        ),
        incidence,
        reste: enveloppe !== null ? enveloppe - incidence : null,
      },
    };
  }

  /**
   * Enregistre les places d'un bénéficiaire, par département et par cycle (12/12/2026).
   * Les autres bénéficiaires ne bougent pas. Refusé si le total dépasse l'enveloppe accordée.
   */
  async repartirBeneficiaire(
    u: UtilisateurConnecte,
    perimetre: string,
    beneficiaireId: number,
    lignes: {
      departementId: number | null;
      cycle: string;
      diplomeCode?: string | null;
      places: number;
    }[],
  ) {
    const b = await this.beneficiaires.findOne({
      where: { id: beneficiaireId },
    });
    if (!b) throw new NotFoundException('Bénéficiaire introuvable');
    const deps = new Set(
      (
        await this.enveloppes.query<{ id: number }[]>(
          `SELECT id FROM departement`,
        )
      ).map((d) => d.id),
    );
    const vues = new Set<string>();
    // Par diplôme ou par cycle : une seule façon par enregistrement
    const parDiplome = lignes.some((l) => l.diplomeCode);
    if (parDiplome && lignes.some((l) => !l.diplomeCode && l.places > 0))
      throw new BadRequestException(
        'Donnez les places soit par cycle, soit par diplôme, pas les deux à la fois.',
      );
    const regles = await this.affectation.reglesParCode();
    for (const l of lignes) {
      if (l.diplomeCode) {
        const r = regles.get(l.diplomeCode);
        if (!r || !CYCLES.includes(r.cycle as Cycle))
          throw new BadRequestException('Diplôme inconnu.');
        l.cycle = r.cycle; // le cycle est celui du diplôme
      }
      if (!CYCLES.includes(l.cycle as Cycle))
        throw new BadRequestException('Cycle inconnu.');
      if (l.departementId !== null && !deps.has(l.departementId))
        throw new BadRequestException('Département inconnu.');
      if (!Number.isInteger(l.places) || l.places < 0)
        throw new BadRequestException(
          'Le nombre de places doit être un entier positif.',
        );
      const k = `${l.departementId}|${l.cycle}|${l.diplomeCode ?? ''}`;
      if (vues.has(k))
        throw new BadRequestException(
          'Une même case (département et cycle ou diplôme) est envoyée deux fois.',
        );
      vues.add(k);
    }
    const cout = await this.tarif();
    const autres = (await this.places.find({ where: { perimetre } })).filter(
      (p) => p.beneficiaireId !== beneficiaireId,
    );
    const incidence =
      autres.reduce((t, p) => t + cout(p), 0) +
      lignes.reduce((t, l) => t + cout(l), 0);
    const f = (n: number) => new Intl.NumberFormat('fr-FR').format(n);
    const env = await this.enveloppes.findOne({ where: { perimetre } });
    if (
      env &&
      Number(env.montantAnnuel) > 0 &&
      incidence > Number(env.montantAnnuel)
    )
      throw new BadRequestException(
        `Avec ces places, le quota consomme ${f(incidence)} F par an : c’est plus que l’enveloppe de ${f(Number(env.montantAnnuel))} F. Retirez des places, ou mettez des places moins chères à la place des plus chères.`,
      );
    await this.places.delete({ perimetre, beneficiaireId });
    const aGarder = lignes.filter((l) => l.places > 0);
    if (aGarder.length)
      await this.places.insert(
        aGarder.map((l) => ({
          perimetre,
          beneficiaireId,
          departementId: l.departementId,
          cycle: l.cycle,
          diplomeCode: l.diplomeCode || null,
          places: l.places,
        })),
      );
    await this.journal.log(u, 'QUOTA_REAJUSTE', 'enveloppe', perimetre, {
      beneficiaire: b.nom,
      places: lignes.reduce((t, l) => t + l.places, 0),
      incidence,
    });
    return this.planification(perimetre);
  }
}
