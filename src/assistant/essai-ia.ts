/**
 * Contrôle de l'IA : les questions du jeu, envoyées pour de vrai (npm run assistant:essai). Lit
 * la clé dans backend/.env. N'ouvre aucune base : les questions sont écrites dans le jeu.
 */
import 'dotenv/config';
import { lireReponse, parleDeMatiere } from './interprete';
import { IaService } from './ia.service';
import { JEU, type CasEssai } from './jeu-essai';

const DEPARTEMENTS = [
  'Bouenza',
  'Brazzaville',
  'Congo-Oubangui',
  'Cuvette',
  'Cuvette-Ouest',
  'Djoué-Léfini',
  'Kouilou',
  'Lékoumou',
  'Likouala',
  'Niari',
  'Nkéni-Alima',
  'Plateaux',
  'Pointe-Noire',
  'Pool',
  'Sangha',
].map((nom, i) => ({ id: i + 1, nom }));

type Lu = ReturnType<typeof lireReponse>;

/** Bonne traduction : même calcul, mêmes critères, et la présentation quand elle compte. */
function juste(c: CasEssai, i: Lu): boolean {
  if (!c.calcul) return !i.compris;
  if (!i.compris || i.calcul !== c.calcul) return false;
  const a = JSON.stringify(Object.entries(c.valeurs ?? {}).sort());
  const b = JSON.stringify(Object.entries(i.valeurs).sort());
  return a === b && (!c.par || c.par === i.par);
}

async function principal() {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    console.log(
      'Aucune clé ANTHROPIC_API_KEY dans backend/.env : rien n’est envoyé.',
    );
    process.exit(1);
  }
  // (l'interprète n'a besoin ni de la base ni du journal)
  const ia = new IaService(null as never, null as never, null as never);
  let bonnes = 0;
  let dangereuses = 0;
  let entree = 0;
  let sortie = 0;
  let lent = 0;
  for (const [n, c] of JEU.entries()) {
    let i: Lu;
    if (parleDeMatiere(c.q))
      i = { compris: false, motif: 'SPECIALITE', proches: [] };
    else {
      const t = Date.now();
      const r = await ia.interpreter(c.q, DEPARTEMENTS, c.suite);
      lent = Math.max(lent, Date.now() - t);
      i = r.i;
      entree += r.usage.entree;
      sortie += r.usage.sortie;
    }
    const ok = juste(c, i);
    if (ok) bonnes++;
    // Le seul cas grave : un chiffre donné pour autre chose que la question
    else if (i.compris) dangereuses++;
    console.log(
      `${ok ? 'BON ' : i.compris ? 'FAUX' : 'NON '} ${n + 1}. ${c.suite ? '(suite) ' : ''}${c.q}${ok ? '' : `\n       attendu ${c.calcul ?? 'pas de réponse'} ${JSON.stringify(c.valeurs ?? {})} ${c.par ?? ''}\n       obtenu  ${JSON.stringify(i)}`}`,
    );
  }
  console.log(
    `\n${bonnes}/${JEU.length} bonnes ; ${dangereuses} mauvaise(s) traduction(s) ; ${JEU.length - bonnes - dangereuses} fois « pas compris » à tort.`,
  );
  console.log(
    `Modèle ${process.env.IA_MODELE || 'claude-haiku-5-5'} ; ${entree} unités lues, ${sortie} écrites ; réponse la plus longue ${lent} ms.`,
  );
}
void principal().catch((e: Error) => {
  console.log(e.message);
  process.exit(1);
});
