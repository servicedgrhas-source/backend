import * as fs from 'fs';
import * as path from 'path';

/**
 * Garde-fou (08/12/2026) : TypeORM prend pour une migration TOUT ce qu'un fichier de migration
 * exporte, et refuse de démarrer si le nom n'a pas de date (« corrigerContenuFige migration name is
 * wrong ») : le serveur en ligne ne démarrait plus. Chaque fichier n'exporte donc qu'une classe dont
 * le nom finit par la date du fichier ; une fonction partagée va ailleurs (ex. notes/).
 */
describe('Fichiers de migration', () => {
  const dossier = __dirname;
  const fichiers = fs
    .readdirSync(dossier)
    .filter((f) => /^\d{13}-.+\.ts$/.test(f) && !f.endsWith('.spec.ts'));

  it.each(fichiers)('%s n’exporte qu’une classe datée', (f) => {
    const date = f.slice(0, 13);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(dossier, f)) as Record<string, unknown>;
    const exports = Object.entries(mod);
    expect(exports).toHaveLength(1);
    const [nom, valeur] = exports[0];
    expect(typeof valeur).toBe('function');
    expect(nom.endsWith(date)).toBe(true);
    expect((new (valeur as new () => { name?: string })()).name ?? nom).toBe(nom);
  });
});
