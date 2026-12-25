/**
 * Écrit des recettes d'exemple (./data.ts) dans la base : sert à la démo (./index.ts) et au pack de
 * départ d'un nouveau client (src/lib/depart.ts).
 */
import { Prisma } from "@prisma/client";
import { normalizeForSearch } from "../recipes";
import { isSectionTitle } from "../validation";
import { DEMO_CATEGORIES, DEMO_FOLDERS, DEMO_INGREDIENTS, type DemoRecipe } from "./data";

type Db = Prisma.TransactionClient;
type Ids = ReadonlyMap<string, number>;

/** Dossiers et catégories de pâtisserie : leur nom → leur numéro. */
export async function creerRangement(db: Db): Promise<{ dossiers: Ids; categories: Ids }> {
  const dossiers = new Map<string, number>();
  for (const f of DEMO_FOLDERS) dossiers.set(f.name, (await db.folder.upsert({ where: { name: f.name }, update: { color: f.color }, create: f })).id);
  const categories = new Map<string, number>();
  for (const c of DEMO_CATEGORIES) categories.set(c.name, (await db.category.upsert({ where: { name: c.name }, update: { color: c.color }, create: c })).id);
  return { dossiers, categories };
}

/** Fiches des ingrédients (allergènes, poids d'une pièce) : leur nom → leur numéro. */
export async function creerIngredients(db: Db, noms: Iterable<string>): Promise<Ids> {
  const fiches = new Map<string, number>();
  for (const name of new Set(noms)) {
    const i = DEMO_INGREDIENTS.find((x) => x.name === name);
    const base = await db.ingredientBase.upsert({
      where: { name },
      update: {},
      create: { name, category: i?.category, allergens: i?.allergens ?? [], pieceG: i?.pieceG ?? null, price: i?.price?.price ?? null, priceUnit: i?.price?.unit ?? null },
    });
    if (i?.price) await db.ingredientPrice.create({ data: { baseId: base.id, price: i.price.price, priceUnit: i.price.unit } });
    fiches.set(name, base.id);
  }
  return fiches;
}

/** Ingrédients écrits dans ces recettes (sans les intertitres). */
export const ingredientsDe = (recettes: readonly DemoRecipe[]) => recettes.flatMap((r) => r.ingredients.filter(([, , unite]) => !isSectionTitle(unite)).map(([nom]) => nom));

/** Les recettes, dans l'ordre donné : une sous-recette est écrite avant la recette qui l'utilise. Clé → numéro. */
export async function creerRecettes(
  db: Db,
  recettes: readonly DemoRecipe[],
  { dossiers, categories, ingredients, source, etiquette }: { dossiers: Ids; categories: Ids; ingredients: Ids; source: string; etiquette?: string },
): Promise<Ids> {
  const ids = new Map<string, number>();
  for (const r of recettes) {
    const etiquettes = [...(etiquette ? [etiquette] : []), ...(r.tags ?? [])];
    const created = await db.recipe.create({
      data: {
        name: r.name,
        nameNormalized: normalizeForSearch(r.name),
        source: r.source ?? source,
        notesTips: r.notes ?? null,
        favorite: r.favorite ?? false,
        rating: r.rating ?? null,
        folderId: dossiers.get(r.folder) ?? null,
        yieldCount: r.yield?.count ?? null,
        yieldLabel: r.yield?.label ?? null,
        mold: r.mold ?? Prisma.DbNull,
        saleCoef: r.sale?.coef ?? null,
        salePrice: r.sale?.price ?? null,
        saleVat: r.sale ? (r.sale.vat ?? 5.5) : null,
        ingredients: {
          create: r.ingredients.map(([name, q, unit, qMax], position) => ({
            name,
            ingredientBaseId: isSectionTitle(unit) ? null : (ingredients.get(name) ?? null),
            quantityG: q,
            quantityGMax: qMax ?? null,
            unit: unit ?? "g",
            position,
          })),
        },
        tags: etiquettes.length ? { create: etiquettes.map((name) => ({ name })) } : undefined,
        categories: { create: r.categories.map((c) => ({ categoryId: categories.get(c)! })) },
        stepsBlock: r.steps ? { create: { content: r.steps } } : undefined,
        comments: r.comments?.length ? { create: r.comments.map((content) => ({ content })) } : undefined,
      },
    });
    ids.set(r.key, created.id);

    for (const [position, s] of (r.subs ?? []).entries()) {
      const childId = ids.get(s.recipe);
      if (!childId) throw new Error(`Sous-recette « ${s.recipe} » à écrire avant « ${r.name} »`);
      await db.subRecipe.create({ data: { parentId: created.id, childId, label: s.label, calcMode: s.mode, calcValue: s.value, position } });
    }
    if (r.variantOf) {
      const sourceId = ids.get(r.variantOf.key);
      if (!sourceId) throw new Error(`Recette d'origine « ${r.variantOf.key} » à écrire avant « ${r.name} »`);
      await db.variant.create({ data: { sourceRecipeId: sourceId, variantRecipeId: created.id, note: r.variantOf.note } });
    }
  }
  return ids;
}
