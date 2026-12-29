import { beforeEach, describe, expect, it, vi } from "vitest";

/** Les arbres de recettes et les listes de courses se lisent en lot : mêmes résultats, bien moins de requêtes. */
type Lien = { id: number; childId: number; label: string; calcMode: string; calcValue: number; pivotIngredientId: null; isLocked: boolean; isExact: boolean };
const recettes = new Map<number, { id: number; name: string; ingredients: unknown[]; stepsBlock: null; parentLinks: Lien[]; tags: never[]; categories: never[] }>();
const recette = (id: number, enfants: number[], g = 100) =>
  recettes.set(id, {
    id, name: `R${id}`, stepsBlock: null, tags: [], categories: [],
    ingredients: [{ id: id * 10, name: `Ingrédient ${id}`, quantityG: g, quantityGMax: null, unit: "g", ingredientBase: null }],
    parentLinks: enfants.map((childId, i) => ({ id: id * 100 + i, childId, label: `R${childId}`, calcMode: "coefficient", calcValue: 1, pivotIngredientId: null, isLocked: false, isExact: false })),
  });

const db = vi.hoisted(() => ({ lectures: 0, liste: [] as { recipeId: number; coefficient: number }[], items: [] as Record<string, unknown>[], ecrit: [] as Record<string, unknown>[], supprime: null as unknown }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    recipe: { findMany: async ({ where }: { where: { id: { in: number[] } } }) => (db.lectures++, where.id.in.flatMap((id) => recettes.get(id) ?? [])) },
    shoppingListRecipe: { findMany: async ({ where }: { where: { recipeId: { notIn: number[] } } }) => db.liste.filter((l) => !where.recipeId.notIn.includes(l.recipeId)) },
    shoppingListItem: {
      findMany: async () => db.items,
      deleteMany: async (q: unknown) => (db.supprime = q),
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => (db.ecrit = data),
      update: async () => null,
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}));
vi.mock("@/lib/ingredientInfo", () => ({ loadIngredientInfo: async () => new Map(), pieceWeightOf: () => null, allergensOf: () => [], costOfIngredient: () => null }));
vi.mock("@/lib/auth/visibility", () => ({ hiddenCookbookIds: vi.fn(), visibleRecipeWhere: vi.fn(), visibleRecipeIds: vi.fn() }));

const { loadRecipeTrees, loadRecipeTree, treeNodes } = await import("@/lib/recipes");
const { regenererListe } = await import("@/lib/shoppingRegen");

beforeEach(() => {
  recettes.clear();
  Object.assign(db, { lectures: 0, liste: [], items: [], ecrit: [], supprime: null });
});

describe("arbres de recettes lus en lot", () => {
  it("lit chaque niveau en une requête, une recette partagée une seule fois", async () => {
    for (let i = 1; i <= 20; i++) recette(i, [100, 101]);
    recette(100, [101]);
    recette(101, []);
    const trees = await loadRecipeTrees([...Array(20)].map((_, i) => i + 1));
    expect(trees.size).toBe(20);
    expect(db.lectures).toBe(2);
    expect(treeNodes(trees.get(3)!).map((n) => n.id)).toEqual([3, 100, 101, 101]);
  });
  it("casse un cycle et ignore une recette disparue", async () => {
    recette(1, [2, 9]);
    recette(2, [1]);
    const t = (await loadRecipeTree(1))!;
    expect(treeNodes(t).map((n) => n.id)).toEqual([1, 2]);
    expect(await loadRecipeTree(9)).toBeNull();
  });
});

describe("liste de courses", () => {
  const items = () => db.ecrit.map((i) => i.name);
  it("une recette qu'on supprime part avec ses ingrédients, les autres et le cochage restent", async () => {
    recette(1, []);
    recette(2, []);
    db.liste = [{ recipeId: 1, coefficient: 1 }, { recipeId: 2, coefficient: 2 }];
    db.items = [
      { id: 1, name: "Ingrédient 1", unit: "g", quantityG: 100, recipeId: 1, checked: true, position: 0 },
      { id: 2, name: "Ingrédient 2", unit: "g", quantityG: 200, recipeId: 2, checked: true, position: 1 },
      { id: 3, name: "Sacs", unit: null, quantityG: null, recipeId: null, checked: false, position: 2 },
    ];
    await regenererListe(1, [1]);
    expect(items()).toEqual(["Ingrédient 2"]);
    expect(db.ecrit[0]).toMatchObject({ quantityG: 200, checked: true });
  });
  it("un reste d'une recette supprimée autrefois ne fait plus doublon, un article tapé à la main reste", async () => {
    recette(1, []);
    db.liste = [{ recipeId: 1, coefficient: 1 }];
    db.items = [
      { id: 7, name: "Ingrédient 1", unit: "g", quantityG: 50, recipeId: null, checked: false, position: 0 },
      { id: 8, name: "Ingrédient 1", unit: null, quantityG: null, recipeId: null, checked: false, position: 1 },
    ];
    await regenererListe(1);
    expect(JSON.stringify(db.supprime)).toContain('"in":[7]');
  });
});
