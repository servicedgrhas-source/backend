import { Injectable } from '@nestjs/common';
import {
  DataSource,
  type EntitySubscriberInterface,
  type InsertEvent,
} from 'typeorm';
import { Structure } from '../entities';
import { nomPropreInspection } from '../circuit/catalogue';
import {
  cycleInspectionDe,
  inspectionConvient,
} from '../circuit/inspection-du-cycle';

/**
 * Une école créée par n'importe quelle page (import, répertoire, placement, nominations…) sous
 * l'inspection d'un autre cycle va sous l'inspection de son cycle (DG, 14/12/2026 : un CEG sous une
 * ICEG, pas sous une IEPA) : celle du même nom dans le département (« IEPA Madingo-Kayes » →
 * « ICEG Madingo-Kayes »), sinon la seule de son cycle dans le département. Faute de mieux, elle
 * reste où elle est et apparaît dans « Écoles sous une autre inspection ».
 */
@Injectable()
export class InspectionEcoleSubscriber implements EntitySubscriberInterface<Structure> {
  constructor(ds: DataSource) {
    ds.subscribers.push(this);
  }

  listenTo() {
    return Structure;
  }

  async beforeInsert(e: InsertEvent<Structure>) {
    const s = e.entity;
    if (s?.type !== 'ETABLISSEMENT' || !s.parentId || !s.cycle) return;
    const parent = await e.manager.findOne(Structure, {
      where: { id: s.parentId },
    });
    if (
      parent?.type !== 'INSPECTION' ||
      inspectionConvient(s.cycle, parent.cycle)
    )
      return;
    const departementId = s.departementId ?? parent.departementId;
    if (!departementId) return;
    const cycle = cycleInspectionDe(s.cycle);
    if (!cycle) return;
    const candidates = await e.manager.find(Structure, {
      where: { type: 'INSPECTION', actif: true, cycle, departementId },
    });
    const nom = nomPropreInspection(parent.sigle);
    const choisie =
      candidates.find((i) => nomPropreInspection(i.sigle) === nom) ??
      (candidates.length === 1 ? candidates[0] : null);
    if (choisie) s.parentId = choisie.id;
  }
}
