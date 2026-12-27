"use server";

import { requireVisibleRecipe } from "@/lib/auth/visibility";

import { requireAccess } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasCycle } from "@/lib/subRecipes";

export type SubRecipeActionResult = { ok: true } | { ok: false; error: string };

export async function addSubRecipe(
  parentId: number,
  formData: FormData,
): Promise<SubRecipeActionResult> {
  await requireAccess("recipes.edit", "recettes");
  await requireVisibleRecipe(parentId);
  const childId = Number(formData.get("childId"));
  const label = String(formData.get("label") ?? "").trim();
  const calcMode = String(formData.get("calcMode") ?? "coefficient") as
    | "coefficient"
    | "mass_target"
    | "pivot_ingredient";
  const calcValueRaw = Number(formData.get("calcValue"));
  const pivotIngredientIdRaw = formData.get("pivotIngredientId");
  const pivotIngredientId = pivotIngredientIdRaw
    ? Number(pivotIngredientIdRaw)
    : null;

  if (!Number.isFinite(childId) || childId <= 0) {
    return { ok: false, error: "Recette source invalide." };
  }
  if (!label) {
    return { ok: false, error: "Le label est obligatoire." };
  }
  if (!["coefficient", "mass_target", "pivot_ingredient"].includes(calcMode)) {
    return { ok: false, error: "Mode de calcul invalide." };
  }
  if (!Number.isFinite(calcValueRaw) || calcValueRaw <= 0) {
    return { ok: false, error: "La valeur doit être un nombre positif." };
  }
  if (calcMode === "pivot_ingredient" && !pivotIngredientId) {
    return { ok: false, error: "Sélectionnez un ingrédient pivot." };
  }

  await requireVisibleRecipe(childId);
  if (await hasCycle(parentId, childId)) {
    return {
      ok: false,
      error: "Cycle détecté : impossible d'ajouter cette sous-recette.",
    };
  }

  const maxPos = await prisma.subRecipe.aggregate({
    where: { parentId },
    _max: { position: true },
  });

  await prisma.subRecipe.create({
    data: {
      parentId,
      childId,
      label: label.slice(0, 200),
      calcMode,
      calcValue: calcValueRaw,
      pivotIngredientId,
      position: (maxPos._max.position ?? -1) + 1,
    },
  });

  revalidatePath(`/recipes/${parentId}`);
  return { ok: true };
}

export async function updateSubRecipe(
  id: number,
  parentId: number,
  formData: FormData,
): Promise<SubRecipeActionResult> {
  await requireAccess("recipes.edit", "recettes");
  await requireVisibleRecipe(parentId);
  const label = String(formData.get("label") ?? "").trim();
  const calcMode = String(formData.get("calcMode") ?? "coefficient") as
    | "coefficient"
    | "mass_target"
    | "pivot_ingredient";
  const calcValueRaw = Number(formData.get("calcValue"));
  const pivotIngredientIdRaw = formData.get("pivotIngredientId");
  const pivotIngredientId = pivotIngredientIdRaw
    ? Number(pivotIngredientIdRaw)
    : null;
  const isExact = formData.get("isExact") === "true";

  if (!label) return { ok: false, error: "Le label est obligatoire." };
  if (!Number.isFinite(calcValueRaw) || calcValueRaw <= 0) {
    return { ok: false, error: "Valeur invalide." };
  }
  if (calcMode === "pivot_ingredient" && !pivotIngredientId) {
    return { ok: false, error: "Sélectionnez un ingrédient pivot." };
  }

  await prisma.subRecipe.update({
    where: { id, parentId },
    data: {
      label: label.slice(0, 200),
      calcMode,
      calcValue: calcValueRaw,
      pivotIngredientId,
      isExact: calcMode === "mass_target" ? isExact : false,
    },
  });
  revalidatePath(`/recipes/${parentId}`);
  return { ok: true };
}

export async function removeSubRecipe(id: number, parentId: number) {
  await requireAccess("recipes.edit", "recettes");
  await requireVisibleRecipe(parentId);
  await prisma.subRecipe.deleteMany({ where: { id, parentId } });
  revalidatePath(`/recipes/${parentId}`);
}

export async function toggleSubRecipeLock(id: number, parentId: number) {
  await requireAccess("recipes.edit", "recettes");
  await requireVisibleRecipe(parentId);
  const current = await prisma.subRecipe.findUnique({
    where: { id, parentId },
    select: { isLocked: true },
  });
  if (!current) return;
  await prisma.subRecipe.update({
    where: { id, parentId },
    data: { isLocked: !current.isLocked },
  });
}

/** Monte (-1) ou descend (+1) une sous-recette dans la liste de sa recette parente. */
export async function moveSubRecipe(
  id: number,
  parentId: number,
  dir: -1 | 1,
): Promise<SubRecipeActionResult> {
  await requireAccess("recipes.edit", "recettes");
  await requireVisibleRecipe(parentId);
  const list = await prisma.subRecipe.findMany({
    where: { parentId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const i = list.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return { ok: true };
  [list[i], list[j]] = [list[j], list[i]];
  await prisma.$transaction(
    list.map((s, k) => prisma.subRecipe.update({ where: { id: s.id }, data: { position: k } })),
  );
  revalidatePath(`/recipes/${parentId}`);
  return { ok: true };
}
