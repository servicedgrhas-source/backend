import { CYCLE_DU_TYPE } from './export-liste';
import {
  anomaliesAJour,
  cleTexte,
  nomRessemblant,
  RESSEMBLE,
  TEXTE_PARTAGE,
} from '../common/anomalies';
import { LotsReceptionService } from './lots-reception.service';
import {
  GROUPES_QUOTA,
  groupeQuota,
  libelleLot,
  libellePaquet,
  sqlGroupeQuota,
  sqlLibelleLot,
} from '../common/lots';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Not, Repository } from 'typeorm';
import type { UtilisateurConnecte } from '../auth/auth';
import {
  codeCycle,
  cycleCompatible,
  LIBELLE_CYCLE,
  NOTES_AFFECTATION,
  TYPES_NOTE_AFFECTATION,
  type Cycle,
  type TypeNoteAffectation,
} from '../common/referentiels';

import {
  normaliser,
  siglesDesDirections,
  structureAbregee,
} from '../common/texte';
import { JournalService, ParametresService } from '../core/core.service';
import {
  Affectation,
  Agent,
  Departement,
  LotPublication,
  PaquetReception,
  Recommandation,
  ReferenceNote,
  Grade,
  RegleDiplome,
} from '../entities';
import {
  copieGrade,
  regleDeLAgent,
  deriver,
  estContractuel,
  referenceTexte,
  type ParametresCalcul,
} from './calcul';

const ANOMALIE_CYCLE = 'Cycle de la base différent de celui du diplôme';

export interface FiltreAffectations {
  lot?: number;
  /** Plusieurs lots à la fois (identifiants des lots de publication). */
  lotsIds?: number[];
  /** Plusieurs lots à la fois (n° des lots, comme `lot`). */
  lots?: number[];
  /** Groupes de quota : MEPPSA, AUTRES_AVEC, AUTRES_SANS (vide : tous). */
  groupes?: string[];
  typeNote?: string;
  departementId?: number;
  statut?: string;
  recherche?: string;
  probleme?: 'bloquant' | 'avertissement';
  /** Personnes placées par une répartition du quota « Autres ». */
  repartitionId?: string;
  /** Personnes encore sans département d'affectation (DG, 01/11/2026). */
  sansDepartement?: boolean;
  /** Cycle de la note : PRESCOLAIRE, PRIMAIRE, COLLEGE, LYCEE, ADMINISTRATION. */
  cycle?: string;
}

/**
 * Première étape d'une recommandation : le directeur donne son avis sur celle d'un chef de service
 * ou d'un agent ; proposée par un directeur ou par le DG, elle va directement à la décision du DG.
 */
export const etapeInitiale = (role: string) =>
  ['DIRECTEUR', 'DG', 'ADMIN'].includes(role)
    ? 'DECISION_DG'
    : 'AVIS_DIRECTEUR';

@Injectable()
export class AffectationService {
  constructor(
    @InjectRepository(Agent) private readonly agents: Repository<Agent>,
    @InjectRepository(Affectation)
    private readonly affectations: Repository<Affectation>,
    @InjectRepository(LotPublication)
    private readonly lots: Repository<LotPublication>,
    @InjectRepository(Recommandation)
    private readonly recos: Repository<Recommandation>,
    @InjectRepository(RegleDiplome)
    private readonly regles: Repository<RegleDiplome>,
    @InjectRepository(Departement)
    private readonly deps: Repository<Departement>,
    private readonly params: ParametresService,
    private readonly journal: JournalService,
    private readonly lotsReception: LotsReceptionService,
    @InjectRepository(ReferenceNote)
    private readonly refsNotes: Repository<ReferenceNote>,
  ) {}

  parametresCalcul(): ParametresCalcul {
    return {
      ageLimite: Number(this.params.get('CONTRACTUEL_AGE_LIMITE')) || 30,
      ageLimiteCatI:
        Number(this.params.get('CONTRACTUEL_AGE_LIMITE_CAT_I')) || 35,
      // Sans texte signé, l'âge est compté à aujourd'hui (prévision)
      dateReference: new Date().toISOString().slice(0, 10),
      pointIndiciaire: Number(this.params.get('POINT_INDICIAIRE')) || 300,
    };
  }

  async reglesParCode() {
    return new Map((await this.regles.find()).map((r) => [r.code, r]));
  }

  /* ------------------------------- Lots ------------------------------- */

  async listeLots() {
    // Lectures indépendantes : en parallèle (et non l'une après l'autre)
    const [
      lots,
      paquetsListe,
      stats,
      agents,
      parQuota,
      notesOuvertes,
      aTraiter,
    ] = await Promise.all([
      this.lots.find({ order: { numero: 'ASC' } }),
      this.lots.manager.getRepository(PaquetReception).find(),
      this.affectations.query<{ lot: number; statut: string; n: number }[]>(`
        SELECT f."lotPublicationId" AS lot, f.statut, count(*)::int AS n
        FROM affectation f GROUP BY 1, 2`),
      this.agents.query<{ lot: number; type: string; n: number }[]>(`
        SELECT "lotPublicationId" AS lot, "typeTexte" AS type, count(*)::int AS n
        FROM agent WHERE "lotPublicationId" IS NOT NULL GROUP BY 1, 2`),
      // Répartition de chaque lot par quota (la FP mélange les quotas dans un lot)
      this.agents.query<{ lot: number; quota: string; n: number }[]>(`
        SELECT "lotPublicationId" AS lot,
          CASE WHEN feuille = 'QUOTA_AUTRES' THEN 'Autres'
               ELSE coalesce(quota::text, 'sans quota') END AS quota,
          count(*)::int AS n
        FROM agent WHERE "lotPublicationId" IS NOT NULL
        GROUP BY 1, 2`),
      // Détail des « pas encore affectés » : où en est chaque personne
      this.agents.query<{ lot: number; type: string; statut: string }[]>(`
        SELECT "lotPublicationId" AS lot, "typeNote" AS type, statut
        FROM note_service
        WHERE module = 'AFFECTATION' AND statut IN ('BROUILLON', 'SOUMISE')`),
      this.requete({ statut: 'A_TRAITER' }).getMany(),
    ]);
    // Groupes de quota de chaque lot (MEPPSA, Autres avec / sans département) et déport
    const groupes = await this.agents.query<
      { lot: number; g: string; statut: string | null; n: number }[]
    >(`
      SELECT a."lotPublicationId" AS lot, ${sqlGroupeQuota('a')} AS g, f.statut, count(*)::int AS n
      FROM agent a LEFT JOIN affectation f ON f."agentId" = a.id
      WHERE a."lotPublicationId" IS NOT NULL GROUP BY 1, 2, 3`);
    const aDeporter = await this.agents.query<{ lot: number; n: number }[]>(`
      SELECT f."lotPublicationId" AS lot, count(*)::int AS n FROM affectation f
      JOIN note_service n ON n.id = f."noteId" AND n.statut = 'SIGNEE'
      WHERE f.statut = 'AFFECTE' AND f."deporteLe" IS NULL GROUP BY 1`);
    const paquets = new Map(paquetsListe.map((p) => [p.id, p]));
    const enCours = await this.enrichir(aTraiter);
    const detail = new Map<
      number,
      {
        enValidation: number;
        enBrouillon: number;
        sansNote: number;
        aCompleter: number;
        raisons: Record<string, number>;
      }
    >();
    for (const x of enCours) {
      const lotId = x.agent.lotPublicationId!;
      const d = detail.get(lotId) ?? {
        enValidation: 0,
        enBrouillon: 0,
        sansNote: 0,
        aCompleter: 0,
        raisons: {},
      };
      detail.set(lotId, d);
      if (x.derive.bloquants.length) {
        d.aCompleter++;
        for (const r of x.derive.bloquants) {
          const k = r.split(' (')[0];
          d.raisons[k] = (d.raisons[k] ?? 0) + 1;
        }
        continue;
      }
      const note = notesOuvertes.filter(
        (n) => n.lot === lotId && n.type === x.typeNote,
      );
      if (note.some((n) => n.statut === 'SOUMISE')) d.enValidation++;
      else if (note.length) d.enBrouillon++;
      else d.sansNote++;
    }
    return lots.map((l) => {
      const s = (st: string) =>
        stats.find((x) => x.lot === l.id && x.statut === st)?.n ?? 0;
      const t = (ty: string) =>
        agents.find((x) => x.lot === l.id && x.type === ty)?.n ?? 0;
      const p = l.paquetId ? paquets.get(l.paquetId) : undefined;
      return {
        ...l,
        libelle: libelleLot(l),
        paquet: p
          ? {
              numero: p.numero,
              dateReception: p.dateReception,
              libelle: libellePaquet(p),
            }
          : null,
        arretes: t('ARRETE'),
        decrets: t('DECRET'),
        aTraiter: s('A_TRAITER'),
        quotas: parQuota
          .filter((q) => q.lot === l.id)
          .sort((x, y) =>
            // années d'abord (de la plus ancienne), puis « Autres », puis « sans quota »
            /^\d+$/.test(x.quota) && /^\d+$/.test(y.quota)
              ? Number(x.quota) - Number(y.quota)
              : /^\d+$/.test(x.quota)
                ? -1
                : /^\d+$/.test(y.quota)
                  ? 1
                  : x.quota.localeCompare(y.quota),
          )
          .map((q) => ({ quota: q.quota, n: q.n })),
        detailATraiter: detail.get(l.id) ?? {
          enValidation: 0,
          enBrouillon: 0,
          sansNote: 0,
          aCompleter: 0,
          raisons: {},
        },
        exclus: s('EXCLU'),
        affectes: s('AFFECTE'),
        groupes: Object.fromEntries(
          GROUPES_QUOTA.map((g) => {
            const ici = groupes.filter((x) => x.lot === l.id && x.g === g);
            const somme = (st?: string) =>
              ici
                .filter((x) => !st || x.statut === st)
                .reduce((n, x) => n + x.n, 0);
            return [
              g,
              {
                total: somme(),
                aTraiter: somme('A_TRAITER'),
                affectes: somme('AFFECTE'),
              },
            ];
          }),
        ),
        aDeporter: aDeporter.find((x) => x.lot === l.id)?.n ?? 0,
      };
    });
  }

  async modifierLot(
    u: UtilisateurConnecte,
    id: number,
    dto: Partial<
      Pick<
        LotPublication,
        | 'dateSignatureArretes'
        | 'dateSignatureDecrets'
        | 'dateReception'
        | 'observation'
        | 'archive'
      >
    >,
  ) {
    const lot = await this.lots.findOne({ where: { id } });
    if (!lot) throw new NotFoundException('Lot introuvable');
    await this.lots.update(id, dto);
    await this.journal.log(u, 'MODIFICATION_LOT', 'lot_publication', id, dto);
    return this.lots.findOne({ where: { id } });
  }

  /* ------------------------------ Agents ------------------------------ */

  async listeAgents(f: {
    recherche?: string;
    lot?: number;
    texte?: 'recu' | 'attente';
    feuille?: string;
    anomalies?: boolean;
    page?: number;
    taille?: number;
  }) {
    const taille = Math.min(f.taille ?? 50, 500);
    const page = Math.max(f.page ?? 1, 1);
    const q = this.agents
      .createQueryBuilder('a')
      .leftJoinAndSelect('a.departement', 'd')
      .leftJoinAndSelect('a.lotPublication', 'l')
      .orderBy('a.nomNormalise', 'ASC');
    if (f.recherche) {
      const r = `%${normaliser(f.recherche)}%`;
      q.andWhere(
        new Brackets((w) =>
          w
            .where('a.nomNormalise LIKE :r', { r })
            .orWhere('a.numeroTexte = :n', { n: f.recherche!.trim() }),
        ),
      );
    }
    if (f.lot) q.andWhere('l.numero = :lot', { lot: f.lot });
    if (f.texte === 'recu') q.andWhere('a.lotPublicationId IS NOT NULL');
    if (f.texte === 'attente') q.andWhere('a.lotPublicationId IS NULL');
    if (f.feuille) q.andWhere('a.feuille = :fe', { fe: f.feuille });
    if (f.anomalies) q.andWhere('jsonb_array_length(a.anomalies) > 0');
    const [items, total] = await q
      .skip((page - 1) * taille)
      .take(taille)
      .getManyAndCount();
    const p = this.parametresCalcul();
    const regles = await this.reglesParCode();
    return {
      total,
      page,
      taille,
      items: items.map((a) => ({
        ...a,
        // Seulement ce qui est encore vrai d'après la fiche (jamais un message périmé)
        anomalies: anomaliesAJour(a, (c) => regles.get(c)?.cycle),
        ...estContractuel(a, p, regleDeLAgent(a, regles)?.categorie),
        reference: referenceTexte(a).reference,
      })),
    };
  }

  /** Toute la base des recrutés, dans l'ordre de la fiche de suivi. */
  async toutesLesFiches() {
    return this.agents.find({
      order: {
        feuille: 'ASC',
        quota: 'ASC',
        numeroOrdre: 'ASC',
        nomNormalise: 'ASC',
      },
    });
  }

  async statistiquesAgents() {
    const [r] = await this.agents.query<Record<string, number>[]>(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE "lotPublicationId" IS NOT NULL)::int AS "textesRecus",
        count(*) FILTER (WHERE "lotPublicationId" IS NULL)::int AS "enAttente",
        count(*) FILTER (WHERE jsonb_array_length(anomalies) > 0)::int AS "avecAnomalies",
        count(*) FILTER (WHERE feuille = 'QUOTA_AUTRES')::int AS "quotaAutres"
      FROM agent`);
    return r;
  }

  async modifierAgent(
    u: UtilisateurConnecte,
    id: string,
    dto: Partial<
      Pick<
        Agent,
        | 'dateNaissance'
        | 'departementId'
        | 'diplomeCode'
        | 'numeroTexte'
        | 'typeTexte'
        | 'dateSignatureTexte'
        | 'contractuelForce'
        | 'anomaliesVerifiees'
        | 'nomComplet'
        | 'lieuNaissance'
        | 'specialite'
        | 'qualification'
        | 'cycleBrut'
        | 'statut'
        | 'source'
        | 'observation'
      >
    > & {
      /**
       * Cycle du fichier différent du diplôme : « j'ai vérifié », l'avertissement est masqué et le
       * cycle du fichier gardé (BEPC d'un homme envoyé à l'administration, DG 31/10/2026).
       */
      masquerCycle?: boolean;
      /**
       * Grade à la demande (DG, 31/10/2026) : un des autres grades possibles du diplôme ; null ou
       * le grade par défaut : retour au grade par défaut du diplôme.
       */
      gradeCode?: string | null;
    },
  ) {
    const a = await this.agents.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Agent introuvable');
    const aff = await this.affectations.findOne({
      where: { agentId: id },
      loadEagerRelations: false,
    });
    // Ce qui n'est pas imprimé sur la note (anomalie vérifiée, qualification, observation, lieu
    // de naissance, statut, source) se modifie même après validation
    const horsNote = new Set([
      'anomaliesVerifiees',
      'masquerCycle',
      'qualification',
      'observation',
      'lieuNaissance',
      'statut',
      'source',
    ]);
    // Seuls les champs envoyés comptent (la validation crée les autres, vides)
    const envoyes = Object.keys(dto).filter(
      (k) => (dto as Record<string, unknown>)[k] !== undefined,
    );
    const seulementVerification = envoyes.every((k) => horsNote.has(k));
    if (aff?.statut === 'AFFECTE' && !seulementVerification)
      throw new BadRequestException(
        'Agent déjà dans une note validée : modification impossible',
      );

    const avant: Record<string, unknown> = {};
    for (const k of Object.keys(dto))
      avant[k] = (a as unknown as Record<string, unknown>)[k];
    const {
      anomaliesVerifiees: verifiees,
      masquerCycle,
      gradeCode,
      ...champs
    } = dto;
    const maj: Partial<Agent> = { ...champs };
    // Textes : espaces retirés, case vidée → null ; le nom garde sa forme de recherche à jour
    for (const k of [
      'lieuNaissance',
      'specialite',
      'qualification',
      'cycleBrut',
      'statut',
      'source',
      'observation',
    ] as const)
      if (dto[k] !== undefined) maj[k] = (dto[k] ?? '').trim() || null;
      else delete maj[k];
    if (dto.nomComplet !== undefined) {
      const nom = (dto.nomComplet ?? '').replace(/\s+/g, ' ').trim();
      if (!nom) throw new BadRequestException('Noms et prénoms obligatoires');
      maj.nomComplet = nom;
      maj.nomNormalise = normaliser(nom);
    }
    // Grade : par défaut celui du diplôme, un autre à la demande parmi ceux permis par le diplôme
    const diplome = dto.diplomeCode ?? a.diplomeCode;
    if (gradeCode !== undefined) {
      const regle = diplome
        ? await this.regles.findOne({ where: { code: diplome } })
        : null;
      if (!gradeCode || gradeCode === regle?.gradeCode) maj.gradeChoisi = null;
      else {
        if (!regle?.gradesAutres?.includes(gradeCode))
          throw new BadRequestException(
            'Ce grade n’est pas permis pour ce diplôme (Règles des diplômes et grades)',
          );
        const g = await this.regles.manager.findOne(Grade, {
          where: { code: gradeCode },
        });
        if (!g) throw new NotFoundException('Grade introuvable');
        maj.gradeChoisi = copieGrade(g, u.nom);
      }
    } else if (
      dto.diplomeCode &&
      dto.diplomeCode !== a.diplomeCode &&
      a.gradeChoisi
    ) {
      // Autre diplôme : le grade choisi pour l'ancien ne vaut plus, retour au grade par défaut
      const regle = await this.regles.findOne({
        where: { code: dto.diplomeCode },
      });
      if (!regle?.gradesAutres?.includes(a.gradeChoisi.code))
        maj.gradeChoisi = null;
    }
    // Les anomalies corrigées à la main disparaissent
    let anomalies = a.anomalies ?? [];
    if (masquerCycle) {
      anomalies = anomalies.filter((x) => x !== ANOMALIE_CYCLE);
      maj.anomaliesVerifiees = [
        ...new Set([...(a.anomaliesVerifiees ?? []), ANOMALIE_CYCLE]),
      ];
    }
    if ('numeroTexte' in dto && dto.numeroTexte)
      anomalies = anomalies.filter(
        (x) => !x.startsWith('Lot de publication sans numéro'),
      );
    if (verifiees?.length) {
      const motif = (x: string) => x.split(' (')[0];
      const aRetirer = new Set(verifiees.map(motif));
      anomalies = anomalies.filter((x) => !aRetirer.has(motif(x)));
      maj.anomaliesVerifiees = [
        ...new Set([
          ...(maj.anomaliesVerifiees ?? a.anomaliesVerifiees ?? []),
          ...aRetirer,
        ]),
      ];
      // Cycle : la règle du diplôme fait foi, la fiche est alignée sur elle
      if ([...aRetirer].some((x) => x.startsWith('Cycle de la base'))) {
        const regle = a.diplomeCode
          ? await this.regles.findOne({ where: { code: a.diplomeCode } })
          : null;
        if (regle) maj.cycleBrut = LIBELLE_CYCLE[regle.cycle as Cycle];
      }
    }
    if ('dateNaissance' in dto && dto.dateNaissance)
      anomalies = anomalies.filter((x) => !x.startsWith('Date de naissance'));
    if ('departementId' in dto && dto.departementId)
      anomalies = anomalies.filter((x) => !x.startsWith('Département'));
    if ('diplomeCode' in dto && dto.diplomeCode)
      anomalies = anomalies.filter((x) => !x.startsWith('Diplôme'));
    // Cycle (comme dans la base) corrigé : l'avertissement suit (sauf s'il a été masqué)
    if (dto.cycleBrut !== undefined) {
      const regle = await this.regles.findOne({
        where: { code: dto.diplomeCode ?? a.diplomeCode ?? '' },
      });
      const lu = codeCycle(maj.cycleBrut);
      const differe = !!regle && !cycleCompatible(lu, regle.cycle);
      const masque = (
        maj.anomaliesVerifiees ??
        a.anomaliesVerifiees ??
        []
      ).includes(ANOMALIE_CYCLE);
      anomalies = anomalies.filter((x) => x !== ANOMALIE_CYCLE);
      if (differe && !masque) anomalies.push(ANOMALIE_CYCLE);
    }
    maj.anomalies = anomaliesAJour({ ...a, ...maj, anomalies });
    await this.agents.update(id, maj);

    // N° de texte corrigé : l'ancien numéro n'est peut-être plus partagé ; l'alerte « N° de texte
    // partagé » disparaît alors aussi de l'autre fiche
    if (
      'numeroTexte' in dto &&
      dto.numeroTexte &&
      a.numeroTexte &&
      cleTexte(dto.numeroTexte) !== cleTexte(a.numeroTexte)
    ) {
      const ancien = cleTexte(a.numeroTexte);
      const memes = (
        await this.agents.find({
          select: ['id', 'numeroTexte', 'anomalies'],
          where: { id: Not(id) },
          loadEagerRelations: false,
        })
      ).filter((x) => cleTexte(x.numeroTexte) === ancien);
      if (memes.length <= 1)
        for (const x of memes) {
          const restantes = (x.anomalies ?? []).filter(
            (y) =>
              !(
                y.startsWith(TEXTE_PARTAGE) &&
                cleTexte(/^[^(]*\(([^,)]+)/.exec(y)?.[1]) === ancien
              ),
          );
          if (restantes.length !== (x.anomalies ?? []).length)
            await this.agents.update(x.id, { anomalies: restantes });
        }
    }

    // Changement de diplôme -> type de note par défaut recalculé
    if (aff && dto.diplomeCode && dto.diplomeCode !== a.diplomeCode) {
      const regle = await this.regles.findOne({
        where: { code: dto.diplomeCode },
      });
      if (regle) {
        // Personnel administratif (« Sans diplôme »…) : structure par défaut, la DDEPPSA du département
        const depId = dto.departementId ?? aff.departementId;
        const dep =
          regle.typeNote === 'PERS_ADM' && !aff.structure && depId
            ? await this.deps.findOne({ where: { id: depId } })
            : null;
        await this.affectations.update(aff.id, {
          typeNote: regle.typeNote,
          ...(dep ? { structure: `DDEPPSA ${dep.nom}` } : {}),
        });
      }
    }
    // Cycle « Administration » sur la fiche : la personne va dans la note du personnel
    // administratif (avec la DDEPPSA de son département), même si son diplôme mène ailleurs ;
    // cycle d'enseignement remis : retour à la note de son diplôme. Seulement hors note.
    if (
      aff &&
      aff.statut === 'A_TRAITER' &&
      (dto.cycleBrut !== undefined || dto.diplomeCode !== undefined)
    ) {
      const actuelle = await this.affectations.findOne({
        where: { id: aff.id },
        loadEagerRelations: false,
      });
      const cycle = codeCycle(
        maj.cycleBrut !== undefined ? maj.cycleBrut : a.cycleBrut,
      );
      const regle = await this.regles.findOne({
        where: { code: dto.diplomeCode ?? a.diplomeCode ?? '' },
      });
      if (
        actuelle &&
        cycle === 'ADMINISTRATION' &&
        actuelle.typeNote !== 'PERS_ADM'
      ) {
        const dep = actuelle.departementId
          ? await this.deps.findOne({ where: { id: actuelle.departementId } })
          : null;
        await this.affectations.update(aff.id, {
          typeNote: 'PERS_ADM',
          ...(dep && !actuelle.structure
            ? { structure: `DDEPPSA ${dep.nom}` }
            : {}),
        });
      } else if (
        actuelle &&
        dto.cycleBrut !== undefined &&
        cycle !== 'ADMINISTRATION' &&
        cycle !== null &&
        actuelle.typeNote === 'PERS_ADM' &&
        regle &&
        regle.typeNote !== 'PERS_ADM'
      )
        await this.affectations.update(aff.id, {
          typeNote: regle.typeNote,
          // La DDEPPSA mise par défaut ne vaut que pour le personnel administratif
          ...(actuelle.structure?.startsWith('DDEPPSA ')
            ? { structure: null }
            : {}),
        });
    }
    // Spécialité corrigée sur la fiche : l'affectation pas encore dans une note validée la reprend
    if (aff && aff.statut === 'A_TRAITER' && dto.specialite !== undefined)
      await this.affectations.update(aff.id, {
        specialite: maj.specialite ?? null,
      });
    // Département corrigé dans la base : l'affectation pas encore dans une note validée suit
    // (la note en préparation se recalcule ; une note validée ne change plus)
    if (
      aff &&
      aff.statut === 'A_TRAITER' &&
      'departementId' in dto &&
      dto.departementId &&
      dto.departementId !== aff.departementId
    ) {
      const dep = await this.deps.findOne({ where: { id: dto.departementId } });
      await this.affectations.update(aff.id, {
        departementId: dto.departementId,
        // L'établissement était dans l'ancien département
        etablissement: null,
        ...(aff.typeNote === 'PERS_ADM' && dep
          ? { structure: `DDEPPSA ${dep.nom}` }
          : {}),
      });
    }

    // Type de texte ou diplôme changé (décret PM ↔ PR…) : la personne change de lot, même paquet
    if (
      a.lotPublicationId &&
      ((dto.typeTexte && dto.typeTexte !== a.typeTexte) ||
        (dto.diplomeCode && dto.diplomeCode !== a.diplomeCode))
    ) {
      const [p] = await this.lots.query<{ date: string | null }[]>(
        `SELECT p."dateReception"::text AS date FROM lot_publication l
         JOIN paquet_reception p ON p.id = l."paquetId" WHERE l.id = $1`,
        [a.lotPublicationId],
      );
      if (p) {
        await this.lotsReception.ranger([{ id, date: p.date }]);
        await this.lotsReception.nettoyer();
      }
    }

    await this.journal.log(u, 'CORRECTION_AGENT', 'agent', id, {
      avant,
      apres: dto,
    });
    return this.agents.findOne({ where: { id } });
  }

  /** Une fiche telle qu'elle est enregistrée (fenêtre « Corriger la fiche »). */
  ficheAgent(id: string) {
    return this.agents.findOne({ where: { id } });
  }

  /** Nombre de fiches par anomalie (pour les corrections groupées). */
  async resumeAnomalies() {
    return this.agents.query<{ anomalie: string; n: number }[]>(`
      SELECT split_part(x, ' (', 1) AS anomalie, count(*)::int AS n
      FROM agent, jsonb_array_elements_text(anomalies) x GROUP BY 1 ORDER BY 2 DESC`);
  }

  /**
   * Fiches dont le cycle du fichier differe de celui du diplôme : celles qui affichent
   * l'avertissement, et celles où il a été masqué (« j'ai vérifié », cycle du fichier gardé).
   */
  async cyclesDifferents() {
    const lignes = await this.agents.query<
      {
        id: string;
        nomComplet: string;
        diplomeBrut: string | null;
        cycleBrut: string | null;
        cycleDiplome: string;
        lot: Record<string, unknown> | null;
        alerte: boolean;
        masquee: boolean;
      }[]
    >(
      `SELECT a.id, a."nomComplet", a."diplomeBrut", a."cycleBrut", r.cycle AS "cycleDiplome",
              CASE WHEN l.id IS NULL THEN NULL ELSE jsonb_build_object('numero', l.numero, 'typeTexte', l."typeTexte",
                'quota', l.quota, 'autres', l.autres, 'rang', l.rang, 'numeroFichier', l."numeroFichier") END AS lot,
              a.anomalies ? $1 AS alerte, a."anomaliesVerifiees" ? $1 AS masquee
       FROM agent a JOIN regle_diplome r ON r.code = a."diplomeCode"
       LEFT JOIN lot_publication l ON l.id = a."lotPublicationId"
       WHERE a.anomalies ? $1 OR a."anomaliesVerifiees" ? $1
       ORDER BY a."nomComplet"`,
      [ANOMALIE_CYCLE],
    );
    const fiche = (x: (typeof lignes)[number]) => ({
      id: x.id,
      nomComplet: x.nomComplet,
      diplome: x.diplomeBrut,
      cycleFichier: x.cycleBrut,
      cycleDiplome: LIBELLE_CYCLE[x.cycleDiplome as Cycle] ?? x.cycleDiplome,
      lot: x.lot,
    });
    return {
      aVerifier: lignes.filter((x) => x.alerte).map(fiche),
      // Masquées : le cycle du fichier differe toujours (la règle appliquée les a alignées)
      masquees: lignes
        .filter(
          (x) =>
            !x.alerte &&
            x.masquee &&
            codeCycle(x.cycleBrut) !== null &&
            !cycleCompatible(codeCycle(x.cycleBrut), x.cycleDiplome),
        )
        .map(fiche),
    };
  }

  /** Masque l'avertissement des fiches cochées : le cycle du fichier est gardé. */
  async masquerCycles(u: UtilisateurConnecte, ids: string[]) {
    const r = await this.agents.query<unknown[]>(
      `UPDATE agent a SET
         anomalies = a.anomalies - $1,
         "anomaliesVerifiees" = CASE WHEN a."anomaliesVerifiees" ? $1 THEN a."anomaliesVerifiees"
                                     ELSE a."anomaliesVerifiees" || to_jsonb($1::text) END
       WHERE a.id = ANY($2::uuid[]) AND a.anomalies ? $1
       RETURNING a.id`,
      [ANOMALIE_CYCLE, ids],
    );
    const n = Array.isArray(r[0]) ? (r[0] as unknown[]).length : r.length;
    await this.journal.log(u, 'MASQUAGE_CYCLES', 'agent', null, {
      fiches: n,
    });
    return { fiches: n };
  }

  /** Réaffiche l'avertissement des fiches cochées (masqué par erreur, à revoir). */
  async reafficherCycles(u: UtilisateurConnecte, ids: string[]) {
    const r = await this.agents.query<unknown[]>(
      `UPDATE agent a SET
         "anomaliesVerifiees" = a."anomaliesVerifiees" - $1,
         anomalies = CASE WHEN a.anomalies ? $1 THEN a.anomalies ELSE a.anomalies || to_jsonb($1::text) END
       WHERE a.id = ANY($2::uuid[]) AND a."anomaliesVerifiees" ? $1
       RETURNING a.id`,
      [ANOMALIE_CYCLE, ids],
    );
    const n = Array.isArray(r[0]) ? (r[0] as unknown[]).length : r.length;
    await this.journal.log(u, 'REAFFICHAGE_CYCLES', 'agent', null, {
      fiches: n,
    });
    return { fiches: n };
  }

  /** Applique la règle du diplôme aux fiches dont le cycle Excel differe (toutes, ou celles cochées). */
  async appliquerReglesCycle(u: UtilisateurConnecte, ids?: string[]) {
    const ANOMALIE = ANOMALIE_CYCLE;
    const r = await this.agents.query<unknown[]>(
      `UPDATE agent a SET
         anomalies = a.anomalies - $1,
         "anomaliesVerifiees" = CASE WHEN a."anomaliesVerifiees" ? $1 THEN a."anomaliesVerifiees"
                                     ELSE a."anomaliesVerifiees" || to_jsonb($1::text) END,
         "cycleBrut" = CASE r.cycle WHEN 'PRESCOLAIRE' THEN 'Préscolaire' WHEN 'PRIMAIRE' THEN 'Primaire'
                         WHEN 'COLLEGE' THEN 'Collège' WHEN 'LYCEE' THEN 'Lycée' ELSE 'Administration' END
       FROM regle_diplome r
       WHERE r.code = a."diplomeCode" AND a.anomalies ? $1
         AND ($2::uuid[] IS NULL OR a.id = ANY($2::uuid[]))
       RETURNING a.id`,
      [ANOMALIE, ids ?? null],
    );
    const n = Array.isArray(r[0]) ? (r[0] as unknown[]).length : r.length;
    await this.journal.log(u, 'CORRECTION_CYCLES', 'agent', null, {
      fiches: n,
    });
    return { fiches: n };
  }

  /* --------------------------- Affectations --------------------------- */

  private requete(f: FiltreAffectations) {
    const q = this.affectations
      .createQueryBuilder('f')
      .leftJoinAndSelect('f.agent', 'a')
      .leftJoinAndSelect('a.lotPublication', 'l')
      .leftJoinAndSelect('a.departement', 'ad')
      .leftJoinAndSelect('f.departement', 'd');
    if (f.lot) q.andWhere('l.numero = :lot', { lot: f.lot });
    if (f.lots)
      q.andWhere('l.numero IN (:...lots)', {
        lots: f.lots.length ? f.lots : [-1],
      });
    if (f.groupes?.length)
      q.andWhere(`(${sqlGroupeQuota('a')}) IN (:...groupes)`, {
        groupes: f.groupes,
      });
    if (f.lotsIds)
      q.andWhere('a.lotPublicationId IN (:...lotsIds)', {
        lotsIds: f.lotsIds.length ? f.lotsIds : [-1],
      });
    if (f.typeNote) q.andWhere('f.typeNote = :t', { t: f.typeNote });
    if (f.departementId)
      q.andWhere('f.departementId = :d', { d: f.departementId });
    if (f.sansDepartement) q.andWhere('f.departementId IS NULL');
    if (f.cycle) {
      const types = Object.entries(CYCLE_DU_TYPE)
        .filter(([, c]) => c === f.cycle)
        .map(([t]) => t);
      q.andWhere('f.typeNote IN (:...typesCycle)', {
        typesCycle: types.length ? types : ['-'],
      });
    }
    if (f.statut) q.andWhere('f.statut = :s', { s: f.statut });
    if (f.repartitionId)
      q.andWhere('a.repartitionId = :rep', { rep: f.repartitionId });
    if (f.recherche) {
      const r = `%${normaliser(f.recherche)}%`;
      q.andWhere(
        new Brackets((w) =>
          w
            .where('a.nomNormalise LIKE :r', { r })
            .orWhere('a.numeroTexte = :n', { n: f.recherche!.trim() }),
        ),
      );
    }
    return q;
  }

  async enrichir(liste: Affectation[]) {
    const regles = await this.reglesParCode();
    const p = this.parametresCalcul();
    const attente = new Set(
      (
        await this.recos.find({
          where: { statut: 'EN_ATTENTE', operation: 'AFFECTATION' },
          select: ['affectationId'],
          loadEagerRelations: false,
        })
      ).map((r) => r.affectationId),
    );
    // Personnes déjà dans une note signée hors du système (fichier de contrôle des affectations)
    const dejaAffectes = new Map<string, string>();
    const ids = liste.map((a) => a.agentId);
    for (let i = 0; i < ids.length; i += 1000)
      for (const r of await this.refsNotes.find({
        where: { agentId: In(ids.slice(i, i + 1000)) },
        select: ['agentId', 'brut'],
      }))
        dejaAffectes.set(r.agentId, r.brut);
    const doublons = await this.doublonsActifs(liste);
    // Note où chaque affecté figure (n°, statut) : changer de département n'est offert qu'après signature
    const noteIds = [
      ...new Set(liste.map((x) => x.noteId).filter((x): x is string => !!x)),
    ];
    const notes = new Map(
      (noteIds.length
        ? await this.affectations.query<
            {
              id: string;
              numero: string | null;
              statut: string;
              date: string | null;
            }[]
          >(
            `SELECT id, numero, statut, to_char("dateSignature", 'YYYY-MM-DD') AS date FROM note_service WHERE id = ANY($1::uuid[])`,
            [noteIds],
          )
        : []
      ).map((n) => [n.id, n] as const),
    );
    return liste.map((aff) => {
      const d = deriver(aff, regles, p);
      const doublon = doublons.get(aff.agentId);
      if (aff.statut === 'A_TRAITER' && doublon)
        d.bloquants.push(
          `Doublon probable avec ${doublon} : cliquez pour comparer les deux fiches (supprimer celle en trop, ou deux personnes différentes)`,
        );
      if (attente.has(aff.id))
        d.bloquants.push('Recommandation en attente de décision du DG');
      if (aff.statut === 'A_TRAITER' && dejaAffectes.has(aff.agentId))
        d.bloquants.push(
          `Déjà dans la note n° ${dejaAffectes.get(aff.agentId)} (signée hors du système)`,
        );
      return {
        ...aff,
        derive: d,
        recommandationEnAttente: attente.has(aff.id),
        note: aff.noteId
          ? (() => {
              const n = notes.get(aff.noteId);
              return n
                ? { numero: n.numero, statut: n.statut, dateSignature: n.date }
                : null;
            })()
          : null,
      };
    });
  }

  /**
   * Fiches signalées « Ressemble à NOM » dont l'autre fiche est encore à affecter ou affectée :
   * la même personne ne doit pas sortir dans deux notes. Le blocage tombe dès que l'une des
   * deux est retirée de la note (exclue) ou que l'anomalie est déclarée vérifiée.
   */
  private async doublonsActifs(liste: Affectation[]) {
    const res = new Map<string, string>();
    const suspects = liste.filter((x) =>
      (x.agent?.anomalies ?? []).some((a) => a.startsWith(RESSEMBLE)),
    );
    if (!suspects.length) return res;
    const noms = new Set(
      suspects.flatMap((x) =>
        x.agent.anomalies
          .filter((a) => a.startsWith(RESSEMBLE))
          .map((a) => normaliser(nomRessemblant(a))),
      ),
    );
    const autres = await this.agents.query<
      {
        id: string;
        nom: string;
        nomNormalise: string;
        lot: string | null;
        verifiees: string[] | null;
      }[]
    >(
      `SELECT a.id, a."nomComplet" AS nom, a."nomNormalise", a."anomaliesVerifiees" AS verifiees,
              ${sqlLibelleLot('l')} AS lot
         FROM agent a
         JOIN affectation f ON f."agentId" = a.id AND f.statut <> 'EXCLU'
         LEFT JOIN lot_publication l ON l.id = f."lotPublicationId"
        WHERE a."nomNormalise" = ANY($1)`,
      [[...noms]],
    );
    for (const x of suspects)
      for (const a of x.agent.anomalies.filter((y) =>
        y.startsWith(RESSEMBLE),
      )) {
        const autre = autres.find(
          (o) =>
            o.id !== x.agentId &&
            o.nomNormalise === normaliser(nomRessemblant(a)) &&
            // « Ce n'est pas la même personne », déclaré sur l'autre fiche, vaut pour les deux
            !(o.verifiees ?? []).includes(`${RESSEMBLE}${x.agent.nomComplet}`),
        );
        if (autre) {
          res.set(
            x.agentId,
            `${autre.nom}${autre.lot ? ` (${autre.lot})` : ''}`,
          );
          break;
        }
      }
    return res;
  }

  async listeAffectations(f: FiltreAffectations) {
    const liste = await this.requete(f)
      .orderBy('d.ordre', 'ASC', 'NULLS LAST')
      .addOrderBy('a.nomNormalise')
      .getMany();
    let res = await this.enrichir(liste);
    if (f.probleme === 'bloquant')
      res = res.filter(
        (x) => x.derive.bloquants.length && x.statut === 'A_TRAITER',
      );
    if (f.probleme === 'avertissement')
      res = res.filter((x) => x.derive.avertissements.length);
    return res;
  }

  async resumeLot(lot: number) {
    const liste = await this.listeAffectations({ lot });
    const parType: Record<
      string,
      {
        total: number;
        prets: number;
        bloques: number;
        exclus: number;
        affectes: number;
      }
    > = {};
    for (const x of liste) {
      const t = (parType[x.typeNote] ??= {
        total: 0,
        prets: 0,
        bloques: 0,
        exclus: 0,
        affectes: 0,
      });
      t.total++;
      if (x.statut === 'EXCLU') t.exclus++;
      else if (x.statut === 'AFFECTE') t.affectes++;
      else if (x.derive.bloquants.length) t.bloques++;
      else t.prets++;
    }
    return parType;
  }

  /**
   * Résumé de lots choisis ensemble (« Décrets lots III et IV ») et de groupes de quota : par
   * groupe et par type de note, les personnes prêtes, à compléter (avec la raison), affectées.
   */
  async resumeSelection(lots: number[], groupes: string[]) {
    const liste = await this.listeAffectations({ lots, groupes });
    const vide = () => ({
      total: 0,
      prets: 0,
      bloques: 0,
      exclus: 0,
      affectes: 0,
    });
    const parType: Record<string, ReturnType<typeof vide>> = {};
    const parGroupe: Record<string, ReturnType<typeof vide>> = {};
    const raisons: Record<string, number> = {};
    let aDeporter = 0;
    let aRepartir = 0;
    let sansSpecialite = 0;
    for (const x of liste) {
      if (
        x.statut === 'A_TRAITER' &&
        !x.noteId &&
        ['PRIMAIRE', 'PRESCOLAIRE'].includes(x.typeNote) &&
        !x.specialite?.trim()
      )
        sansSpecialite++;
      const t = (parType[x.typeNote] ??= vide());
      const g = (parGroupe[groupeQuota(x.agent)] ??= vide());
      for (const c of [t, g]) {
        c.total++;
        if (x.statut === 'EXCLU') c.exclus++;
        else if (x.statut === 'AFFECTE') c.affectes++;
        else if (x.derive.bloquants.length) c.bloques++;
        else c.prets++;
      }
      if (x.statut === 'A_TRAITER')
        for (const r of x.derive.bloquants) {
          const k = r.split(' (')[0];
          raisons[k] = (raisons[k] ?? 0) + 1;
        }
      if (x.statut === 'AFFECTE' && !x.deporteLe) aDeporter++;
      // Quota « Autres » sans département retenu : à répartir (DG, 30/10/2026)
      if (
        x.statut === 'A_TRAITER' &&
        x.agent.feuille === 'QUOTA_AUTRES' &&
        !x.departementId &&
        !x.agent.departementId
      )
        aRepartir++;
    }
    return {
      parType,
      parGroupe,
      raisons,
      aDeporter,
      aRepartir,
      sansSpecialite,
    };
  }

  async obtenir(id: string) {
    const aff = await this.affectations.findOne({ where: { id } });
    if (!aff) throw new NotFoundException('Affectation introuvable');
    return aff;
  }

  private verifierModifiable(aff: Affectation) {
    if (aff.statut === 'AFFECTE')
      throw new BadRequestException(
        'Cet agent figure déjà dans une note validée par le DG',
      );
  }

  async modifier(
    u: UtilisateurConnecte,
    id: string,
    dto: Partial<
      Pick<Affectation, 'specialite' | 'structure' | 'etablissement' | 'obs'>
    >,
  ) {
    const aff = await this.obtenir(id);
    this.verifierModifiable(aff);
    const maj: Partial<Affectation> = { traitePar: u.initiales ?? u.nom };
    for (const k of [
      'specialite',
      'structure',
      'etablissement',
      'obs',
    ] as const)
      if (dto[k] !== undefined) maj[k] = dto[k]?.toString().trim() || null;
    // Sur la note : le sigle « DDEPPSA … », « DGEB »…, jamais le nom complet d'une direction
    if (maj.structure)
      maj.structure = structureAbregee(
        maj.structure,
        await siglesDesDirections(this.affectations),
      );
    await this.affectations.update(id, maj);
    await this.journal.log(
      u,
      'MODIFICATION_AFFECTATION',
      'affectation',
      id,
      dto,
    );
    return (await this.enrichir([await this.obtenir(id)]))[0];
  }

  async exclure(u: UtilisateurConnecte, id: string, motif: string) {
    const aff = await this.obtenir(id);
    this.verifierModifiable(aff);
    if (!motif?.trim())
      throw new BadRequestException("Le motif d'exclusion est obligatoire");
    await this.affectations.update(id, {
      statut: 'EXCLU',
      motifExclusion: motif.trim(),
      traitePar: u.initiales ?? u.nom,
    });
    await this.journal.log(u, 'EXCLUSION_AFFECTATION', 'affectation', id, {
      motif,
    });
    return { ok: true };
  }

  async reintegrer(u: UtilisateurConnecte, id: string) {
    const aff = await this.obtenir(id);
    if (aff.statut !== 'EXCLU')
      throw new BadRequestException("Cet agent n'est pas exclu");
    await this.affectations.update(id, {
      statut: 'A_TRAITER',
      motifExclusion: null,
    });
    await this.journal.log(u, 'REINTEGRATION_AFFECTATION', 'affectation', id);
    return { ok: true };
  }

  /**
   * Changer de département ou de note après la signature (DG, 11/12/2026) : la personne quitte la
   * note signée (le papier signé ne change pas, la note quittée est gardée dans « notesQuittees »)
   * et redevient prête : elle entre dans la note de son lot en préparation (celle de son nouveau
   * type, ex. personnel administratif), ou dans une nouvelle note. Déjà déportée dans la base du
   * personnel, sa fiche suivra quand la nouvelle note sera signée.
   */
  async changerDepartement(
    u: UtilisateurConnecte,
    id: string,
    dto: {
      departementId?: number | null;
      typeNote?: string | null;
      etablissement?: string | null;
      structure?: string | null;
      motif: string;
      gradeCode?: string | null;
    },
  ) {
    const aff = await this.obtenir(id);
    if (aff.statut !== 'AFFECTE' || !aff.noteId)
      throw new BadRequestException(
        'Cette personne n’est dans aucune note validée : changez son département ou sa note avec « Régler le problème » ou une recommandation.',
      );
    const [note] = await this.affectations.query<
      { numero: string | null; statut: string; date: string | null }[]
    >(
      `SELECT numero, statut, to_char("dateSignature", 'YYYY-MM-DD') AS date FROM note_service WHERE id = $1`,
      [aff.noteId],
    );
    if (note && note.statut !== 'SIGNEE')
      throw new BadRequestException(
        'Sa note est validée mais pas encore signée : rouvrez-la (bouton « Rouvrir » de la note), faites le changement, puis soumettez-la à nouveau.',
      );
    const motif = (dto.motif ?? '').trim();
    if (motif.length < 5)
      throw new BadRequestException(
        'Écrivez le motif du changement (il reste dans son dossier).',
      );
    const typeNote = dto.typeNote || aff.typeNote;
    if (!(TYPES_NOTE_AFFECTATION as readonly string[]).includes(typeNote))
      throw new BadRequestException('Choisissez la nouvelle note.');
    const dep = await this.deps.findOne({
      where: { id: Number(dto.departementId || aff.departementId || -1) },
    });
    if (!dep)
      throw new BadRequestException('Choisissez le nouveau département.');
    if (dep.id === aff.departementId && typeNote === aff.typeNote)
      throw new BadRequestException(
        `Elle est déjà dans la note « ${NOTES_AFFECTATION[typeNote as TypeNoteAffectation]?.libelle ?? typeNote} » du département ${dep.nom} : choisissez un autre département ou une autre note.`,
      );
    // Personnel administratif : une structure (par défaut la DDEPPSA du département) ; les autres notes n'en ont pas
    const structure =
      typeNote === 'PERS_ADM'
        ? structureAbregee(
            (dto.structure ?? '').trim() ||
              (aff.typeNote === 'PERS_ADM' && dep.id === aff.departementId
                ? (aff.structure ?? '')
                : '') ||
              `DDEPPSA ${dep.nom}`,
            await siglesDesDirections(this.affectations),
          )
        : null;
    // Grade (DG, 11/12/2026) : au personnel administratif, il est choisi parmi ceux que permet le
    // diplôme (ex. BAC : Inst., SPA, ASP) ; vers une note d'enseignants, retour au grade du diplôme
    const agent = aff.agent
      ? await this.agents.findOne({
          where: { id: aff.agent.id },
          loadEagerRelations: false,
        })
      : null;
    const regle = agent?.diplomeCode
      ? await this.regles.findOne({ where: { code: agent.diplomeCode } })
      : null;
    const gradeAvant = agent
      ? regleDeLAgent(agent, new Map(regle ? [[regle.code, regle]] : []))
      : null;
    let gradeChoisi: Agent['gradeChoisi'] | undefined;
    if (typeNote === 'PERS_ADM') {
      const permis = [regle?.gradeCode, ...(regle?.gradesAutres ?? [])].filter(
        Boolean,
      ) as string[];
      const code = (dto.gradeCode ?? '').trim();
      if (!code)
        throw new BadRequestException(
          'Choisissez son grade au personnel administratif (parmi ceux que permet son diplôme).',
        );
      if (!permis.includes(code))
        throw new BadRequestException(
          'Ce grade n’est pas permis pour son diplôme : rattachez-le au diplôme dans Règles des diplômes et grades.',
        );
      if (code === regle?.gradeCode) gradeChoisi = null;
      else {
        const g = await this.agents.manager.findOne(Grade, { where: { code } });
        if (!g) throw new NotFoundException('Grade introuvable');
        gradeChoisi = copieGrade(g, u.nom);
      }
    } else if (aff.typeNote === 'PERS_ADM' && agent?.gradeChoisi)
      gradeChoisi = null;
    const gradeApres =
      gradeChoisi === undefined
        ? gradeAvant
        : agent
          ? regleDeLAgent(
              { ...agent, gradeChoisi },
              new Map(regle ? [[regle.code, regle]] : []),
            )
          : null;
    const libelle = (t: string) =>
      NOTES_AFFECTATION[t as TypeNoteAffectation]?.libelle ?? t;
    const quittee = {
      noteId: aff.noteId,
      numero: note?.numero ?? null,
      dateSignature: note?.date ?? null,
      typeNote: libelle(aff.typeNote),
      departement: aff.departement?.nom ?? null,
      etablissement: aff.etablissement ?? aff.structure ?? null,
      motif,
      le: new Date().toISOString(),
      par: u.nom,
    };
    await this.affectations.update(id, {
      statut: 'A_TRAITER',
      noteId: null,
      typeNote,
      departementId: dep.id,
      etablissement: (dto.etablissement ?? '').trim() || null,
      structure,
      traitePar: u.initiales ?? u.nom,
      notesQuittees: [...(aff.notesQuittees ?? []), quittee],
    });
    if (agent && gradeChoisi !== undefined)
      await this.agents.update(agent.id, { gradeChoisi });
    await this.journal.log(
      u,
      'AFFECTATION_CHANGEMENT_APRES_SIGNATURE',
      'affectation',
      id,
      {
        personne: aff.agent?.nomComplet,
        noteQuittee: quittee.numero,
        avant: `${quittee.typeNote} – ${quittee.departement ?? '?'}`,
        apres: `${libelle(typeNote)} – ${dep.nom}`,
        ...(gradeAvant?.grade !== gradeApres?.grade
          ? {
              grade: `${gradeAvant?.grade ?? '?'} → ${gradeApres?.grade ?? '?'}`,
            }
          : {}),
        motif,
      },
    );
    return {
      ok: true,
      departement: dep.nom,
      note: libelle(typeNote),
      noteQuittee: quittee.numero,
      grade: gradeApres?.grade ?? null,
    };
  }

  /* ------------------------- Recommandations -------------------------- */

  async proposerRecommandation(
    u: UtilisateurConnecte,
    affectationId: string,
    dto: {
      typeNote?: string | null;
      departementId?: number | null;
      structure?: string | null;
      etablissement?: string | null;
      origine: string;
      motif?: string | null;
    },
  ) {
    const aff = await this.obtenir(affectationId);
    this.verifierModifiable(aff);
    if (!dto.origine?.trim())
      throw new BadRequestException(
        "L'origine de la recommandation est obligatoire",
      );
    if (dto.typeNote && !(dto.typeNote in NOTES_AFFECTATION))
      throw new BadRequestException('Type de note invalide');
    if (
      await this.recos.findOne({
        where: { affectationId, statut: 'EN_ATTENTE' },
        loadEagerRelations: false,
      })
    )
      throw new BadRequestException(
        'Une recommandation est déjà en attente pour cet agent',
      );
    const typeNote = dto.typeNote || null;
    if (typeNote === 'PERS_ADM' && !dto.structure?.trim() && !aff.structure)
      throw new BadRequestException('Précisez la structure administrative');
    if (typeNote === 'ETS' && !dto.etablissement?.trim())
      throw new BadRequestException("Précisez l'établissement");
    if (!typeNote && !dto.departementId && !dto.structure && !dto.etablissement)
      throw new BadRequestException('La recommandation ne change rien');

    const r = await this.recos.save({
      operation: 'AFFECTATION',
      affectationId,
      personne: aff.agent?.nomComplet ?? null,
      etape: etapeInitiale(u.role),
      typeNote,
      departementId: dto.departementId ?? null,
      structure: structureAbregee(
        dto.structure,
        await siglesDesDirections(this.affectations),
      ),
      etablissement: dto.etablissement?.trim() || null,
      origine: dto.origine.trim(),
      motif: dto.motif?.trim() || null,
      statut: 'EN_ATTENTE',
      soumisPar: u.nom,
      avant: {
        typeNote: aff.typeNote,
        departementId: aff.departementId,
        structure: aff.structure,
        etablissement: aff.etablissement,
      },
    });
    await this.journal.log(
      u,
      'RECOMMANDATION_PROPOSEE',
      'affectation',
      affectationId,
      dto,
    );
    return r;
  }

  async listeRecommandations(statut?: string) {
    const liste = await this.recos.find({
      where: {
        operation: 'AFFECTATION',
        ...(statut ? { statut: statut as Recommandation['statut'] } : {}),
      },
      order: { creeLe: 'DESC' },
    });
    const enrichies = await this.enrichir(liste.map((r) => r.affectation!));
    const deps = new Map((await this.deps.find()).map((d) => [d.id, d.nom]));
    return liste.map((r, i) => ({
      ...r,
      affectation: enrichies[i],
      departementPropose: r.departementId ? deps.get(r.departementId) : null,
      departementAvant: r.avant?.departementId
        ? deps.get(r.avant.departementId as number)
        : null,
    }));
  }

  async deciderRecommandation(
    u: UtilisateurConnecte,
    id: string,
    decision: 'VALIDEE' | 'REJETEE',
    commentaire?: string,
  ) {
    const r = await this.recos.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Recommandation introuvable');
    if (r.statut !== 'EN_ATTENTE')
      throw new BadRequestException('Recommandation déjà traitée');
    if (decision === 'VALIDEE') {
      const aff = await this.obtenir(r.affectationId!);
      this.verifierModifiable(aff);
      const maj: Partial<Affectation> = {
        origine: [aff.origine, r.origine].filter(Boolean).join(' ; '),
      };
      if (r.typeNote) maj.typeNote = r.typeNote;
      if (r.departementId) maj.departementId = r.departementId;
      // Autre département sans établissement précisé : l'ancien établissement ne vaut plus
      if (
        r.departementId &&
        r.departementId !== aff.departementId &&
        !r.etablissement
      )
        maj.etablissement = null;
      if (r.structure)
        maj.structure = structureAbregee(
          r.structure,
          await siglesDesDirections(this.affectations),
        );
      if (r.etablissement) maj.etablissement = r.etablissement;
      if (r.typeNote === 'ETS' && !aff.obs) maj.obs = 'Ens. actif';
      if (maj.typeNote === 'PERS_ADM' && !maj.structure && !aff.structure) {
        const dep = await this.deps.findOne({
          where: { id: maj.departementId ?? aff.departementId ?? -1 },
        });
        if (dep) maj.structure = `DDEPPSA ${dep.nom}`;
      }
      await this.affectations.update(aff.id, maj);
    }
    await this.recos.update(id, {
      statut: decision,
      decidePar: u.nom,
      dateDecision: new Date(),
      commentaireDecision: commentaire?.trim() || null,
    });
    await this.journal.log(
      u,
      decision === 'VALIDEE'
        ? 'RECOMMANDATION_VALIDEE'
        : 'RECOMMANDATION_REJETEE',
      'affectation',
      r.affectationId,
      { commentaire },
    );
    return { ok: true };
  }
}
