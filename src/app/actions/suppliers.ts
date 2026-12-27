"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/auth/guard";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/lib/actionResult";
import {
  addManualPrice,
  chooseProductForIngredient,
  createProduct,
  createSupplier,
  deletePriceLine,
  deleteProduct,
  deletePurchaseOrder,
  deleteSupplier,
  supplierDeletionInfo,
  updatePriceLine,
  updateProduct,
  updatePurchaseOrder,
  updateSupplier,
  type ProductInput,
  linkProductToIngredient,
  productChoicesFor,
  searchableProducts,
  type ProductChoice,
  type SearchableProduct,
  type JoursInput,
  loadProductsByIds,
  loadProductsToSort,
} from "@/lib/purchaseOrders";
import { INVOICE_MAX_BYTES, invoiceExt, removeInvoiceFile, saveInvoiceFile } from "@/lib/invoiceFiles";
import { deballerFichier } from "@/lib/envoiFichier";
import { verifierPlace } from "@/lib/limites";
import { moduleActif } from "@/lib/droits";

const refresh = () => revalidatePath("/", "layout");
const fail = (e: unknown): ActionResult => ({ ok: false, error: e instanceof Error ? e.message : "Erreur inattendue." });

/** Produits possibles pour les ingrédients d'une recette (fenêtre du coût matière). */
export async function getProductChoices(names: string[]): Promise<ProductChoice[]> {
  await requireAccess("costs.view", "fournisseurs", "cout");
  return productChoicesFor(names.slice(0, 300));
}

/** Tous les produits des fournisseurs avec un prix (recherche depuis le coût d'une recette). */
export async function getSearchableProducts(): Promise<SearchableProduct[]> {
  await requireAccess("costs.view", "fournisseurs", "cout");
  return searchableProducts();
}

/** Fenêtre d'historique : ces produits avec tous leurs prix, et les ingrédients auxquels les relier. */
export async function lireProduits(ids: number[]) {
  await requireAccess("costs.view", "fournisseurs");
  const propres = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
  const [products, bases] = await Promise.all([
    loadProductsByIds(propres),
    // Relier un produit à un ingrédient des recettes : seulement avec « Coût de revient ».
    moduleActif("cout").then((oui) => (oui ? prisma.ingredientBase.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : null)),
  ]);
  return { products, bases };
}

/** Fenêtres « Regrouper » et « Doublons » d'un fournisseur. */
export async function lireProduitsARanger(supplierId: number) {
  await requireAccess("costs.view", "fournisseurs");
  return Number.isInteger(supplierId) ? loadProductsToSort(supplierId) : [];
}

/** L'ingrédient utilise le prix de ce produit (null : plus de produit choisi). */
export async function chooseIngredientProduct(baseId: number, productId: number | null): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs", "cout");
  try {
    await chooseProductForIngredient(baseId, productId);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: true };
}

/** Relie un produit à un ingrédient des recettes (null pour le détacher). */
export async function linkProduct(productId: number, baseId: number | null): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs", "cout");
  try {
    await linkProductToIngredient(productId, baseId);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: true };
}

/** Article (nom pour comparer) et famille d'un produit. */
export async function updateProductInfo(productId: number, data: { article?: string; family?: string }): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  const clean = (v: string | undefined) => (v === undefined ? undefined : v.trim().slice(0, 200) || null);
  const { count } = await prisma.supplierProduct.updateMany({
    where: { id: productId },
    data: { article: clean(data.article), family: clean(data.family) },
  });
  if (!count) return { ok: false, error: "Ce produit n'existe plus." };
  refresh();
  return { ok: true };
}

export async function renameSupplier(id: number, name: string): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => updateSupplier(id, { name }));
}

/** Runs a library call (after the permission check): error message, page refresh. */
async function edit(fn: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await fn();
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: true };
}

export async function addSupplier(data: { name: string; note?: string | null } & JoursInput): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  await requireAccess("costs.edit", "fournisseurs");
  try {
    const s = await createSupplier(data);
    refresh();
    return { ok: true, id: s.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur inattendue." };
  }
}

export async function editSupplier(id: number, data: { name?: string; note?: string | null } & JoursInput): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => updateSupplier(id, data));
}

export async function getSupplierDeletionInfo(id: number) {
  await requireAccess("costs.edit", "fournisseurs");
  return supplierDeletionInfo(id);
}

export async function removeSupplier(id: number): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  try {
    const { filePaths } = await deleteSupplier(id);
    for (const f of filePaths) await removeInvoiceFile(f);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: true };
}

export async function addProduct(
  supplierId: number,
  data: ProductInput & { name: string; price?: number | null; date?: string | null },
): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => createProduct(supplierId, data));
}

export async function editProduct(id: number, data: ProductInput): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => updateProduct(id, data));
}

export async function removeProduct(id: number): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => deleteProduct(id));
}

export async function addPrice(productId: number, data: { price: number; date: string; quantity?: number | null }): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => addManualPrice(productId, data));
}

export async function editPrice(lineId: number, data: { price?: number; quantity?: number | null; date?: string }): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => updatePriceLine(lineId, data));
}

export async function removePrice(lineId: number): Promise<ActionResult> {
  await requireAccess("costs.edit", "fournisseurs");
  return edit(() => deletePriceLine(lineId));
}

export async function editInvoice(
  id: number,
  data: { date?: string; number?: string | null; total?: number | null; note?: string | null },
): Promise<ActionResult> {
  await requireAccess("costs.edit", "factures");
  return edit(() => updatePurchaseOrder(id, data));
}

/** Supprime une facture (ses prix sortent de l'historique). */
export async function deleteInvoice(id: number): Promise<ActionResult> {
  await requireAccess("costs.edit", "factures");
  try {
    const { filePath } = await deletePurchaseOrder(id);
    await removeInvoiceFile(filePath);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { ok: true };
}

/** Joint (ou remplace) la photo ou le PDF d'une facture. */
export async function uploadInvoiceFile(id: number, fd: FormData): Promise<ActionResult> {
  await requireAccess("costs.edit", "factures");
  const file = deballerFichier(fd.get("file"));
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Aucun fichier." };
  if (file.size > INVOICE_MAX_BYTES) return { ok: false, error: "Fichier trop lourd." };
  const ext = invoiceExt(file.name, file.type);
  if (!ext) return { ok: false, error: "Photo (JPG, PNG, WebP) ou PDF seulement." };
  const order = await prisma.purchaseOrder.findUnique({ where: { id }, select: { filePath: true } });
  if (!order) return { ok: false, error: "Facture introuvable." };
  try {
    await verifierPlace(file.size);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const rel = await saveInvoiceFile(id, Buffer.from(await file.arrayBuffer()), ext);
  await prisma.purchaseOrder.update({ where: { id }, data: { filePath: rel } });
  await removeInvoiceFile(order.filePath);
  refresh();
  return { ok: true };
}

export async function removeInvoiceAttachment(id: number): Promise<ActionResult> {
  await requireAccess("costs.edit", "factures");
  const order = await prisma.purchaseOrder.findUnique({ where: { id }, select: { filePath: true } });
  if (!order) return { ok: false, error: "Facture introuvable." };
  await prisma.purchaseOrder.update({ where: { id }, data: { filePath: null } });
  await removeInvoiceFile(order.filePath);
  refresh();
  return { ok: true };
}
