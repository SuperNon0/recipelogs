import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { hiddenCookbookIds } from "./auth/visibility";

/** Lignes de cahier qui partent avec la recette : « liées », ou « figées » sans copie enregistrée. */
export function linkedEntriesWhere(recipeIds: number[]): Prisma.CookbookRecipeWhereInput {
  return {
    recipeId: { in: recipeIds },
    OR: [{ linkMode: "linked" }, { snapshotData: { equals: Prisma.AnyNull } }],
  };
}

export type DeletionImpact = {
  /** Cahiers que la recette quitte (elle y était liée). */
  leaves: string[];
  /** Cahiers qui gardent sa copie figée. */
  keeps: string[];
  /** Listes de courses dont elle fait partie. */
  shopping: string[];
  /** Elle est sur la fiche de production. */
  production: boolean;
  /** Notes et essais effacés avec elle. */
  notes: number;
};

/** Ce qui change ailleurs quand ces recettes sont supprimées : à montrer avant de confirmer. */
export async function recipeDeletionImpact(recipeIds: number[]): Promise<DeletionImpact> {
  const recipeId = { in: recipeIds };
  const [entries, leaving, lists, production, notes, hidden] = await Promise.all([
    prisma.cookbookRecipe.findMany({ where: { recipeId }, select: { id: true, cookbookId: true, cookbook: { select: { name: true } } }, orderBy: { cookbookId: "asc" } }),
    prisma.cookbookRecipe.findMany({ where: linkedEntriesWhere(recipeIds), select: { id: true } }),
    prisma.shoppingListRecipe.findMany({ where: { recipeId }, select: { shoppingList: { select: { name: true } } }, orderBy: { shoppingListId: "asc" } }),
    prisma.productionItem.count({ where: { recipeId } }),
    prisma.comment.count({ where: { recipeId } }),
    hiddenCookbookIds(),
  ]);
  const out = new Set(leaving.map((e) => e.id));
  // Rôle limité : le nom d'un cahier qu'il ne voit pas ne lui est pas donné.
  const names = (list: typeof entries) =>
    [...new Map(list.map((e) => [e.cookbookId, hidden.has(e.cookbookId) ? "un cahier que tu ne vois pas" : `« ${e.cookbook.name} »`])).values()];
  return {
    leaves: names(entries.filter((e) => out.has(e.id))),
    keeps: names(entries.filter((e) => !out.has(e.id))),
    shopping: [...new Set(lists.map((l) => `« ${l.shoppingList.name} »`))],
    production: production > 0,
    notes,
  };
}

function enumerate(items: string[], max = 4): string {
  const shown = items.length > max ? [...items.slice(0, max - 1), `${items.length - max + 1} autres`] : items;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} et ${shown[shown.length - 1]}`;
}

/** Phrases pour la fenêtre de confirmation ("" : rien d'autre n'est touché). `count` : nombre de recettes supprimées. */
export function deletionImpactText(i: DeletionImpact, count = 1): string {
  const many = count > 1;
  const from = [
    ...(i.leaves.length ? [`${i.leaves.length > 1 ? "des cahiers" : "du cahier"} ${enumerate(i.leaves)}`] : []),
    ...(i.shopping.length ? [`${i.shopping.length > 1 ? "des listes de courses" : "de la liste de courses"} ${enumerate(i.shopping)}`] : []),
    ...(i.production ? ["de la fiche de production"] : []),
  ];
  return [
    from.length ? `${many ? "Elles seront aussi retirées" : "Elle sera aussi retirée"} ${enumerate(from)}.` : "",
    i.keeps.length ? `${many ? "Les copies figées restent" : "Sa copie figée reste"} dans ${i.keeps.length > 1 ? "les cahiers" : "le cahier"} ${enumerate(i.keeps)}.` : "",
    i.notes ? `${many ? "Leurs" : "Ses"} notes et essais (${i.notes}) seront effacés.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
