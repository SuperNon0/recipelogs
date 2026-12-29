import { beforeEach, describe, expect, it, vi } from "vitest";

/** Les listes affichent la masse totale, sous-recettes comprises, comme en haut de la fiche. */
const h = vi.hoisted(() => ({ ingredients: [] as Record<string, unknown>[], liens: [] as Record<string, unknown>[] }));
vi.mock("@/lib/prisma", () => {
  type Ou = { where: Record<string, { in: number[] }> };
  return {
    prisma: {
      ingredient: { findMany: async ({ where }: Ou) => h.ingredients.filter((i) => where.recipeId.in.includes(i.recipeId as number)) },
      subRecipe: { findMany: async ({ where }: Ou) => h.liens.filter((l) => where.parentId.in.includes(l.parentId as number)) },
      ingredientBase: { findMany: async () => [{ name: "Oeufs", pieceG: 50, allergens: [], price: null, priceUnit: null }] },
    },
  };
});

import { massesDesRecettes } from "@/lib/recipes";

const ing = (id: number, recipeId: number, name: string, quantityG: number, unit = "g") => ({ id, recipeId, name, quantityG, quantityGMax: null, unit, ingredientBase: null });
const lien = (id: number, parentId: number, childId: number, calcMode: string, calcValue: number) => ({ id, parentId, childId, label: null, calcMode, calcValue, position: 0, isLocked: false, pivotIngredientId: null });

describe("masse des recettes dans les listes", () => {
  beforeEach(() => {
    // 1 = tarte (rien que des sous-recettes), 2 = pâte (500 g + 2 œufs), 3 = crème (400 g), 4 = boucle sur elle-même.
    h.ingredients = [ing(1, 2, "Farine", 500), ing(2, 2, "Oeufs", 2, "pièce"), ing(3, 3, "Lait", 400), ing(4, 4, "Sucre", 100)];
    h.liens = [lien(1, 1, 2, "coefficient", 0.5), lien(2, 1, 3, "mass_target", 200), lien(3, 4, 4, "coefficient", 1)];
  });

  it("compte les sous-recettes et les ingrédients à la pièce", async () => {
    const m = await massesDesRecettes([1, 2, 3]);
    expect(m.get(2)).toBeCloseTo(600);
    expect(m.get(3)).toBeCloseTo(400);
    expect(m.get(1)).toBeCloseTo(300 + 200);
  });

  it("s'arrête sur une boucle", async () => {
    expect((await massesDesRecettes([4])).get(4)).toBeCloseTo(100);
  });
});
