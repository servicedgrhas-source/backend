import { HttpException, NotFoundException } from '@nestjs/common';
import { EssaisRates } from './essais-rates';

/** Portail public : un numéro et son code ne se trouvent pas en essayant au hasard (03/12/2026). */
describe('Essais ratés du portail', () => {
  const rate = () => Promise.reject(new NotFoundException('Aucune demande'));
  const statut = (p: Promise<unknown>) =>
    p.then(
      () => 200,
      (e: HttpException) => e.getStatus(),
    );

  it('bloque un appareil après trop d’essais ratés, sur tous les dossiers', async () => {
    const e = new EssaisRates(3, 100);
    for (let i = 0; i < 3; i++)
      expect(await statut(e.essayer('1.1.1.1', `d${i}`, rate))).toBe(404);
    expect(await statut(e.essayer('1.1.1.1', 'autre', rate))).toBe(429);
    // Même la bonne réponse attend : l'appareil est bloqué
    expect(
      await statut(e.essayer('1.1.1.1', 'autre', () => Promise.resolve(1))),
    ).toBe(429);
    // Un autre appareil n'est pas touché
    expect(
      await statut(e.essayer('2.2.2.2', 'autre', () => Promise.resolve(1))),
    ).toBe(200);
  });

  it('bloque un dossier essayé depuis plusieurs appareils', async () => {
    const e = new EssaisRates(100, 2);
    expect(await statut(e.essayer('a', 'P-12', rate))).toBe(404);
    expect(await statut(e.essayer('b', 'P-12', rate))).toBe(404);
    expect(await statut(e.essayer('c', 'P-12', rate))).toBe(429);
    expect(await statut(e.essayer('c', 'P-13', rate))).toBe(404);
  });

  it('ne compte ni les réussites ni les autres refus', async () => {
    const e = new EssaisRates(2, 2);
    for (let i = 0; i < 5; i++) {
      expect(
        await statut(e.essayer('x', 'd', () => Promise.resolve('ok'))),
      ).toBe(200);
      expect(
        await statut(
          e.essayer('x', 'd', () =>
            Promise.reject(new HttpException('Pas encore accordée', 400)),
          ),
        ),
      ).toBe(400);
    }
  });

  it('oublie les essais ratés au bout de la fenêtre', async () => {
    const e = new EssaisRates(1, 1, 50);
    expect(await statut(e.essayer('x', 'd', rate))).toBe(404);
    expect(await statut(e.essayer('x', 'd', rate))).toBe(429);
    await new Promise((r) => setTimeout(r, 60));
    expect(await statut(e.essayer('x', 'd', rate))).toBe(404);
  });
});
