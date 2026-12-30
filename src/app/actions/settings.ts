"use server";

import { estDossierCooklog } from "@/lib/cooklog/dossier";
import { requireAccess } from "@/lib/auth/guard";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/lib/actionResult";
import { ensureIngredientBases } from "@/lib/ingredientBases";
import { cleanAllergens } from "@/lib/allergens";
import { isPriceUnit } from "@/lib/cost";

/** Couleur saisie, limitée au format hexadécimal (#abc ou #aabbcc). */
function parseColor(raw: FormDataEntryValue | null): string {
  const c = String(raw ?? "").trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c) ? c : "#888888";
}

/** Vrai si l'erreur Prisma vient d'une contrainte d'unicité (nom déjà pris). */
function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/**
 * Fait pointer vers la base `toId` tous les ingrédients de recette liés à
 * `fromId` OU portant le nom `fromName` (sans casse), et leur donne le nom `toName`.
 * Sert au renommage, à la mise en majuscule et à la fusion.
 */
async function relinkIngredients(
  tx: Prisma.TransactionClient,
  fromId: number,
  fromName: string,
  toId: number,
  toName: string,
) {
  await tx.ingredient.updateMany({
    where: { ingredientBaseId: fromId },
    data: { ingredientBaseId: toId, name: toName },
  });
  await tx.$executeRaw`
    UPDATE ingredients
    SET name = ${toName}, ingredient_base_id = ${toId}
    WHERE LOWER(name) = LOWER(${fromName}) AND ingredient_base_id IS NULL
  `;
}

export async function createCategory(formData: FormData): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const name = String(formData.get("name") ?? "").trim();
  const color = parseColor(formData.get("color"));
  if (!name) return { ok: false, error: "Le nom est obligatoire." };

  const exists = await prisma.category.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
  if (exists) return { ok: false, error: "Cette catégorie existe déjà." };

  await prisma.category.create({ data: { name: name.slice(0, 100), color } });
  revalidatePath("/settings");
  return { ok: true };
}

/**
 * Création rapide depuis le formulaire de recette : renvoie la catégorie
 * (existante si le nom est déjà pris) pour la cocher directement.
 */
export async function createCategoryInline(
  name: string,
  color: string,
): Promise<{ ok: true; category: { id: number; name: string; color: string } } | { ok: false; error: string }> {
  await requireAccess("recipes.edit", "recettes");
  const clean = name.trim().slice(0, 100);
  if (!clean) return { ok: false, error: "Le nom est obligatoire." };
  const select = { id: true, name: true, color: true } as const;
  const exists = await prisma.category.findFirst({
    where: { name: { equals: clean, mode: "insensitive" } },
    select,
  });
  if (exists) return { ok: true, category: exists };
  const category = await prisma.category.create({
    data: { name: clean, color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#888888" },
    select,
  });
  revalidatePath("/settings");
  return { ok: true, category };
}

export async function updateCategory(
  id: number,
  formData: FormData,
): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const name = String(formData.get("name") ?? "").trim();
  const color = parseColor(formData.get("color"));
  if (!name) return { ok: false, error: "Le nom est obligatoire." };

  try {
    await prisma.category.update({
      where: { id },
      data: { name: name.slice(0, 100), color },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "Cette catégorie existe déjà." };
    throw e;
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteCategory(id: number): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  await prisma.category.deleteMany({ where: { id } });
  revalidatePath("/settings");
  return { ok: true };
}

// ─── Dossiers ───────────────────────────────────────────────────────────────

export async function createFolder(formData: FormData): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const name = String(formData.get("name") ?? "").trim();
  const color = parseColor(formData.get("color"));
  if (!name) return { ok: false, error: "Le nom est obligatoire." };

  const exists = await prisma.folder.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
  if (exists) return { ok: false, error: "Ce dossier existe déjà." };

  await prisma.folder.create({ data: { name: name.slice(0, 100), color } });
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

export async function updateFolder(
  id: number,
  formData: FormData,
): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const name = String(formData.get("name") ?? "").trim();
  const color = parseColor(formData.get("color"));
  if (!name) return { ok: false, error: "Le nom est obligatoire." };

  try {
    await prisma.folder.update({
      where: { id },
      data: { name: name.slice(0, 100), color },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "Ce dossier existe déjà." };
    throw e;
  }
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

export async function deleteFolder(id: number): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  if (await estDossierCooklog(id)) {
    return { ok: false, error: "C'est le dossier des recettes du robot (module CookLog) : il ne peut pas être supprimé tant que le module est allumé. Tu peux le renommer." };
  }
  // ON DELETE SET NULL : les recettes du dossier passent en « Sans dossier »,
  // elles ne sont pas supprimées.
  await prisma.folder.deleteMany({ where: { id } });
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

// ─── Base d'ingrédients ──────────────────────────────────────────────────────

export async function capitalizeIngredientBase(id: number): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const current = await prisma.ingredientBase.findUnique({ where: { id } });
  if (!current) return { ok: false, error: "Ingrédient introuvable." };

  const newName = current.name.charAt(0).toUpperCase() + current.name.slice(1);
  if (newName === current.name) return { ok: true };

  const exists = await prisma.ingredientBase.findFirst({ where: { name: newName, NOT: { id } } });
  if (exists) return { ok: false, error: "Cet ingrédient existe déjà avec cette casse." };

  await prisma.$transaction(async (tx) => {
    await tx.ingredientBase.update({ where: { id }, data: { name: newName } });
    await relinkIngredients(tx, id, current.name, id, newName);
  });

  revalidatePath("/settings/ingredients");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

export async function renameIngredientBase(
  id: number,
  formData: FormData,
): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };

  const current = await prisma.ingredientBase.findUnique({ where: { id } });
  if (!current) return { ok: false, error: "Ingrédient introuvable." };

  // Sans casse : la base met toujours la majuscule (« lait » deviendrait « Lait »).
  const exists = await prisma.ingredientBase.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, NOT: { id } },
  });
  if (exists) return { ok: false, error: "Cet ingrédient existe déjà." };

  const newName = name.slice(0, 200);
  const oldName = current.name;

  await prisma.$transaction(async (tx) => {
    await tx.ingredientBase.update({ where: { id }, data: { name: newName } });
    await relinkIngredients(tx, id, oldName, id, newName);
  });

  revalidatePath("/settings/ingredients");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

type BaseFacts = {
  id: number;
  pieceG: Prisma.Decimal | null;
  price: Prisma.Decimal | null;
  priceUnit: string | null;
  allergens: string[];
};

/**
 * La fiche fusionnée garde ce que la cible n'avait pas encore : poids d'une
 * pièce, prix, et TOUS les allergènes (un allergène perdu fausserait la
 * déclaration). L'historique des prix des sources passe sur la cible si
 * c'est son prix qui est repris.
 */
async function mergeFacts(tx: Prisma.TransactionClient, target: BaseFacts, sources: BaseFacts[]) {
  const priced = sources.find((s) => s.price != null);
  await tx.ingredientBase.update({
    where: { id: target.id },
    data: {
      pieceG: target.pieceG ?? sources.find((s) => s.pieceG != null)?.pieceG ?? null,
      ...(target.price == null && priced ? { price: priced.price, priceUnit: priced.priceUnit } : {}),
      allergens: cleanAllergens([...target.allergens, ...sources.flatMap((s) => s.allergens)]),
    },
  });
  // L'historique suit le prix gardé : celui des sources seulement si la cible n'avait pas de prix
  // (sinon on mélangerait deux produits dans une même courbe).
  const ids = sources.map((s) => s.id);
  // Les produits fournisseurs reliés aux sources passent sur la cible.
  await tx.supplierProduct.updateMany({ where: { baseId: { in: ids } }, data: { baseId: target.id } });
  if (target.price == null) await tx.ingredientPrice.updateMany({ where: { baseId: { in: ids } }, data: { baseId: target.id } });
  else await tx.ingredientPrice.deleteMany({ where: { baseId: { in: ids } } });
}

export async function mergeIngredientBases(
  sourceId: number,
  targetId: number,
): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  if (sourceId === targetId) return { ok: false, error: "Impossible de fusionner un ingrédient avec lui-même." };

  const [source, target] = await Promise.all([
    prisma.ingredientBase.findUnique({ where: { id: sourceId } }),
    prisma.ingredientBase.findUnique({ where: { id: targetId } }),
  ]);
  if (!source || !target) return { ok: false, error: "Ingrédient introuvable." };

  await prisma.$transaction(async (tx) => {
    await relinkIngredients(tx, sourceId, source.name, targetId, target.name);
    await mergeFacts(tx, target, [source]);
    await tx.ingredientBase.delete({ where: { id: sourceId } });
  });

  revalidatePath("/settings/ingredients");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

/** Poids d'une pièce (g) d'un ingrédient ; null pour l'effacer. */
export async function setIngredientPieceWeight(id: number, pieceG: number | null): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  if (pieceG != null && (!Number.isFinite(pieceG) || pieceG <= 0 || pieceG > 100_000)) {
    return { ok: false, error: "Poids invalide." };
  }
  const exists = await prisma.ingredientBase.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return { ok: false, error: "Ingrédient introuvable." };
  await prisma.ingredientBase.update({ where: { id }, data: { pieceG } });
  revalidatePath(`/settings/ingredients/${id}`);
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

/**
 * Prix d'achat d'un ingrédient (€ par kg, L ou pièce) ; null pour l'effacer.
 * Chaque nouveau prix est ajouté à l'historique de l'ingrédient.
 */
export async function setIngredientPrice(id: number, price: number | null, unit: string): Promise<ActionResult> {
  await requireAccess("costs.edit", "cout");
  if (!isPriceUnit(unit)) return { ok: false, error: "Unité de prix invalide." };
  if (price != null && (!Number.isFinite(price) || price < 0 || price >= 1_000_000)) {
    return { ok: false, error: "Prix invalide." };
  }
  const current = await prisma.ingredientBase.findUnique({
    where: { id },
    select: { prices: { orderBy: { createdAt: "desc" }, take: 1, select: { price: true, priceUnit: true } } },
  });
  if (!current) return { ok: false, error: "Ingrédient introuvable." };
  // Comparé au dernier prix de l'historique : effacer puis remettre le même
  // prix n'ajoute pas de doublon.
  const lastPrice = current.prices[0];
  const changed = price != null && (!lastPrice || Number(lastPrice.price) !== price || lastPrice.priceUnit !== unit);
  await prisma.$transaction([
    // Un prix saisi à la main remplace le produit fournisseur choisi.
    prisma.ingredientBase.update({ where: { id }, data: { price, priceUnit: price != null ? unit : null, chosenProductId: null } }),
    ...(changed ? [prisma.ingredientPrice.create({ data: { baseId: id, price, priceUnit: unit } })] : []),
  ]);
  revalidatePath(`/settings/ingredients/${id}`);
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

/** Allergènes cochés d'un ingrédient (remplace la liste). */
export async function setIngredientAllergens(id: number, allergens: string[]): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const exists = await prisma.ingredientBase.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return { ok: false, error: "Ingrédient introuvable." };
  await prisma.ingredientBase.update({ where: { id }, data: { allergens: cleanAllergens(allergens) } });
  revalidatePath(`/settings/ingredients/${id}`);
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true };
}

export async function setIngredientCategory(
  id: number,
  category: "base" | "fruit" | "preparation" | null,
): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  const exists = await prisma.ingredientBase.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return { ok: false, error: "Ingrédient introuvable." };
  await prisma.ingredientBase.update({ where: { id }, data: { category } });
  revalidatePath("/settings/ingredients");
  return { ok: true };
}

export async function setIngredientCategoryBulk(
  ids: number[],
  category: "base" | "fruit" | "preparation" | null,
): Promise<ActionResult & { count?: number }> {
  await requireAccess("organize.edit", "recettes");
  if (ids.length === 0) return { ok: false, error: "Aucun ingrédient sélectionné." };
  const { count } = await prisma.ingredientBase.updateMany({
    where: { id: { in: ids } },
    data: { category },
  });
  revalidatePath("/settings/ingredients");
  return { ok: true, count };
}

/**
 * Suppression en lot d'ingrédients de la base (sélection multiple).
 * ON DELETE SET NULL : les ingrédients des recettes gardent leur name,
 * seul le lien vers la base est retiré.
 */
export async function deleteIngredientBasesBulk(
  ids: number[],
): Promise<ActionResult & { count?: number }> {
  await requireAccess("organize.edit", "recettes");
  const cleanIds = [...new Set(ids)].filter((n) => Number.isFinite(n) && n > 0);
  if (cleanIds.length === 0) return { ok: false, error: "Aucun ingrédient sélectionné." };
  const { count } = await prisma.ingredientBase.deleteMany({
    where: { id: { in: cleanIds } },
  });
  revalidatePath("/settings/ingredients");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true, count };
}

/**
 * Fusion en lot : réassigne plusieurs ingrédients sources vers une seule
 * cible, puis supprime les sources. La cible est ignorée si elle figure
 * dans la liste des sources.
 */
export async function mergeIngredientBasesBulk(
  sourceIds: number[],
  targetId: number,
): Promise<ActionResult & { count?: number }> {
  await requireAccess("organize.edit", "recettes");
  const sources = [...new Set(sourceIds)].filter(
    (n) => Number.isFinite(n) && n > 0 && n !== targetId,
  );
  if (sources.length === 0) return { ok: false, error: "Aucun ingrédient à fusionner." };

  const target = await prisma.ingredientBase.findUnique({ where: { id: targetId } });
  if (!target) return { ok: false, error: "Ingrédient cible introuvable." };

  const sourceRows = await prisma.ingredientBase.findMany({
    where: { id: { in: sources } },
    select: { id: true, name: true, pieceG: true, price: true, priceUnit: true, allergens: true },
  });

  await prisma.$transaction(async (tx) => {
    for (const src of sourceRows) {
      await relinkIngredients(tx, src.id, src.name, targetId, target.name);
    }
    await mergeFacts(tx, target, sourceRows);
    await tx.ingredientBase.deleteMany({ where: { id: { in: sourceRows.map((s) => s.id) } } });
  });

  revalidatePath("/settings/ingredients");
  revalidatePath("/");
  revalidatePath("/recipes");
  return { ok: true, count: sourceRows.length };
}

export async function deleteIngredientBase(id: number): Promise<ActionResult> {
  await requireAccess("organize.edit", "recettes");
  // ON DELETE SET NULL : les ingrédients des recettes gardent leur name,
  // seul le lien vers la base est supprimé.
  await prisma.ingredientBase.deleteMany({ where: { id } });
  revalidatePath("/settings/ingredients");
  return { ok: true };
}

export async function syncAllIngredientBases(): Promise<ActionResult & { created?: number }> {
  await requireAccess("organize.edit", "recettes");
  const rows = await prisma.ingredient.findMany({
    // Les intertitres (« Pâte », « Crème ») ne sont pas des ingrédients.
    where: { name: { not: null }, unit: { not: "titre" } },
    select: { name: true },
    distinct: ["name"],
  });
  const created = await ensureIngredientBases(rows.map((r) => r.name!));
  revalidatePath("/settings/ingredients");
  return { ok: true, created };
}

// ─── Lien externe du logo ────────────────────────────────────────────────────

const SITE_URL_KEY = "siteUrl";

export async function getSiteUrl(): Promise<string | null> {
  await requireAccess("read");
  const row = await prisma.setting.findUnique({ where: { key: SITE_URL_KEY } });
  if (!row || typeof row.value !== "string") return null;
  return row.value || null;
}

export async function saveSiteUrl(formData: FormData): Promise<void> {
  await requireAccess("site.update");
  const url = String(formData.get("siteUrl") ?? "").trim();
  await prisma.setting.upsert({
    where: { key: SITE_URL_KEY },
    update: { value: url },
    create: { key: SITE_URL_KEY, value: url },
  });
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/recipes");
}

/**
 * Range plusieurs recettes dans un dossier en une seule transaction.
 * Si folderId = null, les recettes passent en « Sans dossier ».
 */
export async function assignRecipesToFolder(
  folderId: number | null,
  recipeIds: number[],
): Promise<ActionResult & { count?: number }> {
  await requireAccess("recipes.edit", "recettes");
  const ids = recipeIds
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length === 0) {
    return { ok: false, error: "Aucune recette sélectionnée." };
  }
  if (folderId !== null) {
    const exists = await prisma.folder.findUnique({
      where: { id: folderId },
      select: { id: true },
    });
    if (!exists) return { ok: false, error: "Dossier introuvable." };
  }

  const result = await prisma.recipe.updateMany({
    // Rôle limité à certaines catégories : seulement les recettes qu'il voit.
    where: { AND: [{ id: { in: ids } }, await visibleRecipeWhere()] },
    data: { folderId },
  });

  revalidatePath("/");
  revalidatePath("/recipes");
  revalidatePath("/settings");
  return { ok: true, count: result.count };
}

/** Relance la réparation des ingrédients importés (quantité sur une ligne à part). */
export async function repairImportedIngredientsAction(): Promise<
  { ok: true; recipes: number; fixed: number; basesRemoved: number } | { ok: false; error: string }
> {
  await requireAccess("organize.edit", "recettes");
  try {
    const { repairImportedIngredients } = await import("@/lib/ingredientRepairDb");
    const r = await repairImportedIngredients();
    revalidatePath("/");
    revalidatePath("/recipes");
    revalidatePath("/settings/ingredients");
    return { ok: true, ...r };
  } catch {
    return { ok: false, error: "La réparation a échoué. Réessaie dans un instant." };
  }
}
