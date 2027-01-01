import { prisma } from "@/lib/prisma";
import { normalizeForSearch } from "@/lib/recipes";

/** Unités qu'un ingrédient peut avoir sur le robot, avec leur nom à l'écran (contrat §5 bis). */
export const UNITES_ROBOT = [
  { code: "g", nom: "g" },
  { code: "L", nom: "L" },
  { code: "cc", nom: "c. à café" },
  { code: "cs", nom: "c. à soupe" },
  { code: "pièce", nom: "pièce" },
  { code: "QS", nom: "QS (selon le goût)" },
] as const;

const CODES = new Set<string>(UNITES_ROBOT.map((u) => u.code));
const MAX_LISTE = 3000;
export const MAX_PROPOSES = 10;

type Base = { name: string; defaultUnit: string; pieceG: { toNumber(): number } | number | null };

/**
 * Tri des propositions : le nom qui commence par le texte d'abord, puis un mot qui commence par lui,
 * puis le reste ; à égalité, l'ordre alphabétique. Accents et majuscules ignorés.
 */
export function proposer<T extends { name: string }>(bases: T[], q: string, max = MAX_PROPOSES): T[] {
  const cherche = normalizeForSearch(q);
  if (cherche.length < 2) return [];
  const rang = (n: string) => (n.startsWith(cherche) ? 0 : n.split(/[\s'’-]+/).some((m) => m.startsWith(cherche)) ? 1 : n.includes(cherche) ? 2 : -1);
  return bases
    .map((b) => ({ b, r: rang(normalizeForSearch(b.name)) }))
    .filter((x) => x.r >= 0)
    .sort((x, y) => x.r - y.r || x.b.name.localeCompare(y.b.name, "fr"))
    .slice(0, max)
    .map((x) => x.b);
}

export function ingredientVersRobot(b: Base) {
  const p = b.pieceG == null ? null : typeof b.pieceG === "number" ? b.pieceG : b.pieceG.toNumber();
  return { name: b.name, unit: CODES.has(b.defaultUnit) ? b.defaultUnit : "g", pieceG: p && p > 0 ? p : null };
}

export async function ingredientsPourRobot(q: string | null) {
  const bases = await prisma.ingredientBase.findMany({
    select: { name: true, defaultUnit: true, pieceG: true },
    orderBy: { name: "asc" },
    take: MAX_LISTE,
  });
  const choisis = q != null && q.trim() ? proposer(bases, q) : bases.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return { ingredients: choisis.map(ingredientVersRobot), unites: UNITES_ROBOT };
}
