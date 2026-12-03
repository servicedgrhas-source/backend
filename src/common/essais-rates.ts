import { HttpException, HttpStatus } from '@nestjs/common';

const HEURE_MS = 60 * 60 * 1000;

/**
 * Essais ratés sur le portail public (audit du 03/12/2026) : un numéro de demande et son code de
 * suivi, ou un nom et une date de naissance, ne doivent pas se trouver en essayant au hasard.
 * - Seuls les essais ratés comptent (réponse « introuvable ») : l'agent qui suit son propre
 *   dossier n'est jamais bloqué.
 * - Deux compteurs : par appareil (adresse IP) et par dossier (le même dossier essayé depuis
 *   plusieurs appareils).
 * - Gardés en mémoire : ils repartent à zéro quand le serveur redémarre.
 */
export class EssaisRates {
  private readonly rates = new Map<string, number[]>();

  constructor(
    private readonly parAppareil: number,
    private readonly parDossier: number,
    private readonly fenetreMs = HEURE_MS,
  ) {}

  private recents(cle: string, maintenant: number) {
    const l = (this.rates.get(cle) ?? []).filter(
      (t) => maintenant - t < this.fenetreMs,
    );
    if (l.length) this.rates.set(cle, l);
    else this.rates.delete(cle);
    return l;
  }

  /** Lance l'essai ; une réponse « introuvable » (404) compte comme un essai raté. */
  async essayer<T>(
    appareil: string | undefined,
    dossier: string,
    f: () => Promise<T>,
  ): Promise<T> {
    const maintenant = Date.now();
    const cleAppareil = `a|${appareil || 'inconnu'}`;
    const cleDossier = `d|${dossier}`;
    if (
      this.recents(cleAppareil, maintenant).length >= this.parAppareil ||
      this.recents(cleDossier, maintenant).length >= this.parDossier
    )
      throw new HttpException(
        'Trop d’essais ratés pour ce dossier ou depuis cet appareil. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await f();
    } catch (e) {
      if (
        e instanceof HttpException &&
        e.getStatus() === Number(HttpStatus.NOT_FOUND)
      ) {
        for (const c of [cleAppareil, cleDossier])
          this.rates.set(c, [...this.recents(c, maintenant), maintenant]);
        // Ménage de temps en temps : les compteurs d'il y a plus d'une heure disparaissent
        if (this.rates.size > 5000)
          for (const c of [...this.rates.keys()]) this.recents(c, maintenant);
      }
      throw e;
    }
  }
}

/**
 * Suivi d'une demande et acte du portail (mutations et prestations) : un seul compteur, pour que
 * passer d'une page à l'autre ne donne pas plus d'essais.
 */
export const ESSAIS_SUIVI = new EssaisRates(20, 8);

/** Se faire reconnaître sur le portail (nom ou matricule, et date de naissance). */
export const ESSAIS_IDENTIFICATION = new EssaisRates(10, 6);
