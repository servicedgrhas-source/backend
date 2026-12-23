import { RecensementService } from './recensement.service';
import { souffle } from '../common/souffle';

/**
 * Contrôles de la base du personnel (23/12/2026) : gardés tant que rien n'a changé, jamais périmés
 * après un enregistrement, et un seul calcul à la fois quand plusieurs fiches s'enregistrent.
 */
type Controles = (u: unknown) => Promise<{ version: number }>;

function essai(perimetre: string) {
  const etat = {
    version: 1,
    calculs: 0,
    ensemble: 0,
    max: 0,
    panne: false,
    // Le calcul attend cette porte pour finir
    porte: Promise.resolve(),
  };
  const faux = {
    perimetre: () => Promise.resolve(perimetre),
    filtrePerimetre: (p: string) => ({ sql: p, params: [] }),
    agents: {
      query: () => Promise.resolve([{ e: `v${etat.version}` }]),
    },
    async calculerControles() {
      const version = etat.version;
      etat.calculs++;
      etat.max = Math.max(etat.max, ++etat.ensemble);
      await etat.porte;
      etat.ensemble--;
      if (etat.panne) throw new Error('panne');
      return { version };
    },
  };
  Object.setPrototypeOf(faux, RecensementService.prototype);
  const controles = (faux as unknown as { controles: Controles }).controles;
  const lire = () => controles.call(faux, {}) as ReturnType<Controles>;
  return { etat, lire };
}

describe('Contrôles gardés', () => {
  it('rien n’a changé : pas de nouveau calcul', async () => {
    const { etat, lire } = essai('A');
    await lire();
    await lire();
    expect(etat.calculs).toBe(1);
  });

  it('après un enregistrement : jamais l’ancien résultat', async () => {
    const { etat, lire } = essai('B');
    expect((await lire()).version).toBe(1);
    etat.version = 2;
    expect((await lire()).version).toBe(2);
    etat.version = 3;
    expect((await lire()).version).toBe(3);
  });

  it('cinq enregistrements coup sur coup : un calcul à la fois, et personne ne lit plus vieux que ce qu’il a écrit', async () => {
    const { etat, lire } = essai('C');
    let ouvrir = () => {};
    etat.porte = new Promise((r) => (ouvrir = r));
    const reponses: Promise<[number, number]>[] = [];
    for (let v = 1; v <= 5; v++) {
      etat.version = v;
      reponses.push(lire().then((r) => [v, r.version]));
      await new Promise((r) => setTimeout(r, 3));
    }
    ouvrir();
    for (const [ecrit, lu] of await Promise.all(reponses))
      expect(lu).toBeGreaterThanOrEqual(ecrit);
    expect(etat.max).toBe(1);
    // Le premier, puis un seul pour tous ceux qui attendaient
    expect(etat.calculs).toBe(2);
  });

  it('un calcul en panne n’est pas gardé, et ne bloque pas le suivant', async () => {
    const { etat, lire } = essai('D');
    etat.panne = true;
    await expect(lire()).rejects.toThrow('panne');
    etat.panne = false;
    expect((await lire()).version).toBe(1);
  });
});

describe('Un long calcul laisse le serveur répondre', () => {
  it('une autre demande passe pendant le calcul', async () => {
    let passee = false;
    setTimeout(() => (passee = true), 0);
    const souffler = souffle(5);
    const fin = Date.now() + 200;
    while (Date.now() < fin) await souffler();
    expect(passee).toBe(true);
  });
});
