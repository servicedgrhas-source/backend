import { Injectable } from '@nestjs/common';
import {
  DataSource,
  type EntitySubscriberInterface,
  type InsertEvent,
  type UpdateEvent,
} from 'typeorm';
import { Structure } from '../entities';
import { prefixerInspection } from '../circuit/catalogue';
import { nomStructureNorme, sansTypeEcole } from './nom-ecole';

/**
 * Chaque école enregistrée prend le nom normé (DG, 21/11/2026) : préfixe de son cycle + nom propre,
 * quelle que soit la page qui l'écrit (organigramme, répertoire, import, nominations…). Un cycle
 * changé change le préfixe. L'ancien nom reste reconnu (anciens noms).
 */
@Injectable()
export class NomEcoleSubscriber implements EntitySubscriberInterface<Structure> {
  constructor(ds: DataSource) {
    ds.subscribers.push(this);
  }

  listenTo() {
    return Structure;
  }

  beforeInsert(e: InsertEvent<Structure>) {
    const s = e.entity;
    if (s?.type === 'INSPECTION') return prefixer(s, null);
    if (!s || s.type !== 'ETABLISSEMENT' || !s.nom) return;
    const nouveau = nomStructureNorme(s);
    if (nouveau === s.nom) return;
    // Le sigle d'une école est son nom (sauf s'il dit autre chose)
    if (!s.sigle || sansTypeEcole(s.sigle) === sansTypeEcole(s.nom))
      s.sigle = nouveau.slice(0, 80);
    s.nom = nouveau;
  }

  beforeUpdate(e: UpdateEvent<Structure>) {
    const s = e.entity as Partial<Structure> | undefined;
    const avant = e.databaseEntity as Structure | undefined;
    if (!s) return;
    const type = s.type ?? avant?.type;
    if (type === 'INSPECTION') {
      if (s.nom === undefined && s.sigle === undefined && s.cycle === undefined)
        return;
      return prefixer(s, avant ?? null);
    }
    if (type !== 'ETABLISSEMENT') return;
    // Rien qui touche le nom ni le cycle : on ne change rien
    if (s.nom === undefined && s.cycle === undefined) return;
    const nomActuel = s.nom ?? avant?.nom;
    if (!nomActuel) return;
    const cycle = s.cycle !== undefined ? s.cycle : avant?.cycle;
    const nouveau = nomStructureNorme({ type, cycle, nom: nomActuel });
    if (nouveau === (avant?.nom ?? s.nom)) {
      if (s.nom !== undefined) s.nom = nouveau;
      return;
    }
    s.nom = nouveau;
    const sigle = s.sigle ?? avant?.sigle;
    if (!sigle || sansTypeEcole(sigle) === sansTypeEcole(nomActuel))
      s.sigle = nouveau.slice(0, 80);
    if (avant?.nom && avant.nom !== nouveau) {
      const anciens = new Set(s.anciensNoms ?? avant.anciensNoms ?? []);
      anciens.add(avant.nom);
      s.anciensNoms = [...anciens];
    }
  }
}

/**
 * Préfixe du cycle devant le nom d'une inspection (IP, IEPA, ICEG, ILZ ; DG, 26/10/2026), quelle que
 * soit la page qui l'écrit : un cycle donné avec « Modifier » met aussi le préfixe (05/12/2026). Le
 * sigle d'avant reste reconnu (anciens noms). Préfixe d'un autre cycle : rien n'est changé.
 */
function prefixer(s: Partial<Structure>, avant: Structure | null) {
  const sigle = s.sigle ?? avant?.sigle;
  const cycle = s.cycle !== undefined ? s.cycle : (avant?.cycle ?? null);
  if (!sigle || !cycle) return;
  const r = prefixerInspection(sigle, cycle, s.nom ?? avant?.nom ?? undefined);
  if (!r || 'conflit' in r) return;
  if (r.sigle === sigle && r.nom === (s.nom ?? avant?.nom)) return;
  s.sigle = r.sigle;
  s.nom = r.nom;
  if (avant?.sigle && avant.sigle !== r.sigle) {
    const anciens = new Set(s.anciensNoms ?? avant.anciensNoms ?? []);
    anciens.add(avant.sigle);
    s.anciensNoms = [...anciens];
  }
}
