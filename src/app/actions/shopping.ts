"use server";

import { requireAccess } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { enClair, ErreurAffichable, type ActionResult } from "@/lib/actionResult";
import { visibleShoppingListWhere } from "@/lib/shopping";
import { regenererListe } from "@/lib/shoppingRegen";
import { requireVisibleCookbook, visibleRecipeWhere } from "@/lib/auth/visibility";

async function requireShoppingList(id: number) {
  if (!(await prisma.shoppingList.findFirst({ where: { id, ...(await visibleShoppingListWhere()) }, select: { id: true } }))) {
    throw new ErreurAffichable("Liste introuvable.");
  }
}


export async function createShoppingList(formData: FormData) {
  return enClair(async () => {
    await requireAccess("shopping.edit", "courses");
    const name = String(formData.get("name") ?? "").trim();
    if (!name) throw new ErreurAffichable("Le nom est obligatoire.");

    const list = await prisma.shoppingList.create({
      data: { name: name.slice(0, 200) },
    });

    revalidatePath("/shopping");
    redirect(`/shopping/${list.id}`);
  });
}

export async function deleteShoppingList(id: number) {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(id);
  await prisma.shoppingList.deleteMany({ where: { id } });
  revalidatePath("/shopping");
  redirect("/shopping");
}

export async function addRecipeToList(
  listId: number,
  recipeId: number,
  coefficient: number,
): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  if (!(await prisma.recipe.findFirst({ where: { AND: [{ id: recipeId }, await visibleRecipeWhere()] }, select: { id: true } }))) {
    return { ok: false, error: "Recette introuvable." };
  }
  if (!Number.isFinite(coefficient) || coefficient <= 0) return { ok: false, error: "Le coefficient doit être positif." };

  await prisma.shoppingListRecipe.upsert({
    where: { shoppingListId_recipeId: { shoppingListId: listId, recipeId } },
    create: { shoppingListId: listId, recipeId, coefficient },
    update: { coefficient },
  });

  await regenererListe(listId);
  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function removeRecipeFromList(
  listId: number,
  recipeId: number,
): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  await prisma.shoppingListRecipe.deleteMany({
    where: { shoppingListId: listId, recipeId },
  });

  await regenererListe(listId);
  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function addManualItem(
  listId: number,
  name: string,
  quantityG: number | null,
): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Le nom est obligatoire." };
  if (quantityG != null && !(Number.isFinite(quantityG) && quantityG > 0 && quantityG < 10_000_000)) return { ok: false, error: "Quantité invalide." };

  const maxPos = await prisma.shoppingListItem.aggregate({
    where: { shoppingListId: listId },
    _max: { position: true },
  });

  await prisma.shoppingListItem.create({
    data: {
      shoppingListId: listId,
      name: trimmed.slice(0, 200),
      quantityG: quantityG ?? null,
      position: (maxPos._max.position ?? -1) + 1,
    },
  });

  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

/** Coche ou décoche : l'état voulu est envoyé (deux téléphones, ou deux touches de suite, ne s'annulent pas). */
export async function setItemChecked(itemId: number, listId: number, checked: boolean): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  const { count } = await prisma.shoppingListItem.updateMany({ where: { id: itemId, shoppingListId: listId }, data: { checked: checked === true } });
  if (!count) return { ok: false, error: "Cet article n'est plus dans la liste." };

  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function removeItem(itemId: number, listId: number): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  await prisma.shoppingListItem.deleteMany({ where: { id: itemId, shoppingListId: listId } });
  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function uncheckAll(listId: number): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  await prisma.shoppingListItem.updateMany({
    where: { shoppingListId: listId },
    data: { checked: false },
  });
  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function removeChecked(listId: number): Promise<ActionResult> {
  await requireAccess("shopping.edit", "courses");
  await requireShoppingList(listId);
  await prisma.shoppingListItem.deleteMany({
    where: { shoppingListId: listId, checked: true },
  });
  revalidatePath(`/shopping/${listId}`);
  return { ok: true };
}

export async function addCookbookRecipesToList(
  cookbookId: number,
  targetListId: number | null,
  newListName: string | null,
): Promise<{ ok: true; listId: number } | { ok: false; error: string }> {
  await requireAccess("shopping.edit", "courses", "cahiers");
  await requireVisibleCookbook(cookbookId);
  const entries = await prisma.cookbookRecipe.findMany({
    where: { cookbookId },
    select: { recipeId: true },
  });

  // Copie figée d'une recette supprimée : plus de recette à suivre dans une liste de courses.
  const recipeIds = [...new Set(entries.flatMap((e) => (e.recipeId == null ? [] : [e.recipeId])))];
  if (recipeIds.length === 0) {
    return { ok: false, error: entries.length ? "Les recettes de ce cahier ont été supprimées : il ne reste que leurs copies." : "Ce cahier ne contient aucune recette." };
  }

  let listId: number;

  if (targetListId) {
    await requireShoppingList(targetListId);
    listId = targetListId;
  } else {
    const name = (newListName ?? "").trim();
    if (!name) return { ok: false, error: "Le nom de la liste est obligatoire." };
    const list = await prisma.shoppingList.create({
      data: { name: name.slice(0, 200) },
    });
    listId = list.id;
  }

  await prisma.shoppingListRecipe.createMany({
    data: recipeIds.map((recipeId) => ({ shoppingListId: listId, recipeId, coefficient: 1 })),
    skipDuplicates: true,
  });

  await regenererListe(listId);
  revalidatePath(`/shopping/${listId}`);
  revalidatePath("/shopping");
  return { ok: true, listId };
}
