import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeForSearch } from "@/lib/recipes";
import { ensureIngredientBases } from "@/lib/ingredientBases";
import { dossierCooklog } from "./dossier";
import { blocsDepuisTexte, blocsRecales, texteDesEtapes, type Bloc } from "./programmes";
import { blocsEnregistres } from "./recettes";
import { recetteVersRobot, type IngredientEcrit, type RecetteEcrite } from "./format";

/**
 * Recettes du dossier CookLog vues par le robot (contrat §4 et §5).
 * Le robot ne voit jamais rien d'autre que ce dossier.
 */

const LECTURE = {
  id: true,
  name: true,
  notesTips: true,
  source: true,
  yieldCount: true,
  yieldLabel: true,
  updatedAt: true,
  folderId: true,
  ingredients: { orderBy: { position: "asc" as const }, select: { id: true, name: true, quantityG: true, quantityGMax: true, unit: true, position: true } },
  tags: { select: { name: true } },
  categories: { select: { category: { select: { name: true } } } },
  stepsBlock: { select: { content: true } },
  cooklog: true,
} satisfies Prisma.RecipeSelect;

type Lue = Prisma.RecipeGetPayload<{ select: typeof LECTURE }>;

/**
 * Remet d'accord les blocs et le texte des étapes quand la recette a été changée ailleurs que
 * dans l'éditeur CookLog (outil de Claude, déplacement dans le dossier…), et fait monter la
 * version pour que le robot voie qu'elle a changé.
 */
export async function synchroniser(r: Pick<Lue, "id" | "updatedAt" | "stepsBlock" | "cooklog">): Promise<{ blocs: Bloc[]; version: number; date: Date }> {
  const texte = r.stepsBlock?.content ?? "";
  if (!r.cooklog) {
    const blocs = blocsDepuisTexte(texte);
    const c = await prisma.cooklogRecipe.upsert({
      where: { recipeId: r.id },
      update: {},
      create: { recipeId: r.id, steps: blocs as unknown as Prisma.InputJsonValue },
    });
    return { blocs: blocsEnregistres(c.steps), version: c.version, date: c.updatedAt };
  }
  const blocs = blocsEnregistres(r.cooklog.steps);
  if (r.updatedAt.getTime() <= r.cooklog.updatedAt.getTime() + 1000) {
    return { blocs, version: r.cooklog.version, date: r.cooklog.updatedAt };
  }
  const recales = blocsRecales(blocs, texte);
  const c = await prisma.cooklogRecipe.update({
    where: { recipeId: r.id },
    data: { version: { increment: 1 }, editedBy: null, ...(recales ? { steps: recales as unknown as Prisma.InputJsonValue } : {}) },
  });
  return { blocs: recales ?? blocs, version: c.version, date: c.updatedAt };
}

/** Blocs d'une recette pour la fiche et l'éditeur, remis d'accord avec son texte si besoin. */
export async function blocsDeLaRecette(id: number): Promise<Bloc[] | null> {
  const r = await prisma.recipe.findUnique({ where: { id }, select: { id: true, updatedAt: true, stepsBlock: { select: { content: true } }, cooklog: true } });
  if (!r) return null;
  return (await synchroniser(r)).blocs;
}

/** GET /recettes : les recettes du dossier, ou seulement celles changées depuis une date. */
export async function listeDuDossier(depuis: Date | null) {
  const maintenant = new Date();
  const dossier = await dossierCooklog();
  if (dossier == null) return { maintenant, recettes: [], ids: [] as number[], total: 0 };
  const toutes = await prisma.recipe.findMany({
    where: { folderId: dossier },
    orderBy: { name: "asc" },
    select: { id: true, name: true, updatedAt: true, stepsBlock: { select: { content: true } }, cooklog: true },
  });
  const recettes: { id: number; title: string; updated: string; version: number }[] = [];
  for (const r of toutes) {
    const changee = !depuis || r.updatedAt > depuis || (r.cooklog?.updatedAt ?? r.updatedAt) > depuis || !r.cooklog;
    if (!changee) continue;
    const s = await synchroniser(r);
    const date = r.updatedAt > s.date ? r.updatedAt : s.date;
    if (depuis && date <= depuis) continue;
    recettes.push({ id: r.id, title: r.name, updated: date.toISOString(), version: s.version });
  }
  return { maintenant, recettes, ids: toutes.map((r) => r.id), total: toutes.length };
}

/** Une recette du dossier au format du robot, ou null (absente ou hors du dossier). */
export async function recettePourRobot(id: number) {
  const dossier = await dossierCooklog();
  if (dossier == null) return null;
  const r = await prisma.recipe.findUnique({ where: { id }, select: LECTURE });
  if (!r || r.folderId !== dossier) return null;
  const s = await synchroniser(r);
  return recetteVersRobot(r, s.blocs, s.version, s.date);
}

/* ---------- Écriture depuis le robot ---------- */

/** Rapproche chaque nom d'un ingrédient déjà connu (sans accents ni majuscules), sinon le garde tel quel. */
async function nomsConnus(liste: IngredientEcrit[]): Promise<IngredientEcrit[]> {
  const bases = await prisma.ingredientBase.findMany({ select: { name: true } });
  const par = new Map(bases.map((b) => [normalizeForSearch(b.name), b.name]));
  return liste.map((i) => (i.unit === "titre" ? i : { ...i, name: par.get(normalizeForSearch(i.name)) ?? i.name }));
}

/** Les pesées suivent le nom rapproché de leur ingrédient. */
function peseesRenommees(blocs: Bloc[], avant: IngredientEcrit[], apres: IngredientEcrit[]): Bloc[] {
  const nom = new Map(avant.map((i, k) => [i.name.toLowerCase(), apres[k].name]));
  return blocs.map((b) => (b.type === "etape" && b.weigh ? { ...b, weigh: { ...b.weigh, label: nom.get(b.weigh.label.toLowerCase()) ?? b.weigh.label } } : b));
}

/** Photo de la recette avant une écriture du robot (restaurable depuis la fiche). */
function photo(r: Lue) {
  return {
    at: new Date().toISOString(),
    version: r.cooklog?.version ?? 1,
    name: r.name,
    notes: r.notesTips,
    source: r.source,
    steps: r.stepsBlock?.content ?? "",
    blocs: blocsEnregistres(r.cooklog?.steps),
    ingredients: r.ingredients.map((i) => ({ name: i.name, quantityG: Number(i.quantityG), quantityGMax: i.quantityGMax == null ? null : Number(i.quantityGMax), unit: i.unit })),
  };
}
export type Photo = ReturnType<typeof photo>;

export class EcritureRefusee extends Error {
  constructor(public status: number, public code: string, message: string, public plus: Record<string, unknown> = {}) {
    super(message);
  }
}

/** Remplace les ingrédients en gardant leurs id quand la place ne change pas (sous-recettes à pivot). */
async function remplacerIngredients(tx: Prisma.TransactionClient, recipeId: number, actuels: { id: number }[], liste: { name: string | null; quantityG: number; quantityGMax?: number | null; unit: string }[]) {
  const enTrop = actuels.slice(liste.length).map((i) => i.id);
  if (enTrop.length) {
    const pivot = await tx.subRecipe.count({ where: { pivotIngredientId: { in: enTrop } } });
    if (pivot) throw new EcritureRefusee(422, "pivot", "Un ingrédient retiré sert de pivot à une autre recette : retire-le depuis RecipeLog.");
    await tx.ingredient.deleteMany({ where: { id: { in: enTrop } } });
  }
  for (const [k, i] of liste.entries()) {
    const data = { name: i.name, quantityG: i.quantityG, quantityGMax: i.quantityGMax ?? null, unit: i.unit, position: k };
    if (actuels[k]) await tx.ingredient.update({ where: { id: actuels[k].id }, data });
    else await tx.ingredient.create({ data: { ...data, recipeId } });
  }
}

function texteEtapes(tx: Prisma.TransactionClient, recipeId: number, texte: string) {
  return texte.trim()
    ? tx.stepsBlock.upsert({ where: { recipeId }, update: { content: texte }, create: { recipeId, content: texte } })
    : tx.stepsBlock.deleteMany({ where: { recipeId } });
}

/** POST /recettes : nouvelle recette dans le dossier CookLog. */
export async function creerDepuisRobot(robotNom: string | null, rec: RecetteEcrite): Promise<number> {
  const dossier = await dossierCooklog();
  if (dossier == null) throw new EcritureRefusee(403, "module", "Le module CookLog n'est pas activé sur ce site.");
  if (!rec.title) throw new EcritureRefusee(422, "champ", "Le nom de la recette manque (« title »).");
  const brut = rec.ingredients ?? [];
  if (!brut.some((i) => i.unit !== "titre")) throw new EcritureRefusee(422, "champ", "Ajoute au moins un ingrédient.");
  const ingredients = await nomsConnus(brut);
  const blocs = peseesRenommees(rec.blocs ?? [], brut, ingredients);
  const texte = texteDesEtapes(blocs);
  const id = await prisma.$transaction(async (tx) => {
    const r = await tx.recipe.create({
      data: {
        name: rec.title!,
        nameNormalized: normalizeForSearch(rec.title!),
        notesTips: rec.notes ?? null,
        source: rec.source ?? null,
        folderId: dossier,
        ingredients: { create: ingredients.map((i, k) => ({ name: i.name, quantityG: i.quantityG, unit: i.unit, position: k })) },
        ...(texte ? { stepsBlock: { create: { content: texte } } } : {}),
      },
    });
    await tx.cooklogRecipe.create({ data: { recipeId: r.id, steps: blocs as unknown as Prisma.InputJsonValue, editedBy: robotNom } });
    return r.id;
  });
  await ensureIngredientBases(ingredients.filter((i) => i.unit !== "titre").map((i) => i.name));
  return id;
}

/** PUT /recettes/{id} : remplace nom, ingrédients et étapes envoyés ; garde le reste. */
export async function modifierDepuisRobot(robotNom: string, id: number, rec: RecetteEcrite, versionAttendue: number | null) {
  const dossier = await dossierCooklog();
  const r = await prisma.recipe.findUnique({ where: { id }, select: LECTURE });
  if (!r || dossier == null || r.folderId !== dossier) throw new EcritureRefusee(404, "introuvable", "Cette recette n'est pas dans le dossier CookLog.");
  const s = await synchroniser(r);
  if (versionAttendue == null) throw new EcritureRefusee(428, "version", "En-tête If-Match manquant : relis la recette avant de l'envoyer.");
  if (versionAttendue !== s.version) {
    throw new EcritureRefusee(409, "conflit", "La recette a changé dans RecipeLog entre-temps.", { serveur: recetteVersRobot(r, s.blocs, s.version, s.date) });
  }
  const avant = photo({ ...r, cooklog: r.cooklog ? { ...r.cooklog, steps: s.blocs as unknown as Prisma.JsonValue, version: s.version } : null });

  const brut = rec.ingredients;
  const ingredients = brut ? await nomsConnus(brut) : null;
  if (ingredients && !ingredients.some((i) => i.unit !== "titre")) throw new EcritureRefusee(422, "champ", "Ajoute au moins un ingrédient.");
  const blocs = rec.blocs ? (brut && ingredients ? peseesRenommees(rec.blocs, brut, ingredients) : rec.blocs) : null;

  const version = await prisma.$transaction(async (tx) => {
    // Écriture en deux temps : la version est relue dans la transaction pour ne jamais écraser une autre écriture.
    const verrou = await tx.cooklogRecipe.updateMany({ where: { recipeId: id, version: s.version }, data: { version: { increment: 1 } } });
    if (verrou.count !== 1) throw new EcritureRefusee(409, "conflit", "La recette a changé entre-temps : relis-la.");
    await tx.recipe.update({
      where: { id },
      data: {
        ...(rec.title ? { name: rec.title, nameNormalized: normalizeForSearch(rec.title) } : {}),
        ...(rec.notes !== undefined ? { notesTips: rec.notes } : {}),
        ...(rec.source !== undefined ? { source: rec.source } : {}),
      },
    });
    if (ingredients) await remplacerIngredients(tx, id, r.ingredients, ingredients);
    if (blocs) await texteEtapes(tx, id, texteDesEtapes(blocs));
    const c = await tx.cooklogRecipe.update({
      where: { recipeId: id },
      data: { previous: avant as unknown as Prisma.InputJsonValue, editedBy: robotNom, ...(blocs ? { steps: blocs as unknown as Prisma.InputJsonValue } : {}) },
    });
    return c.version;
  });
  if (ingredients) await ensureIngredientBases(ingredients.filter((i) => i.unit !== "titre").map((i) => i.name));
  return version;
}

/** Remet la recette comme avant la dernière écriture du robot (et garde l'actuelle à la place, pour revenir). */
export async function restaurerAvantRobot(id: number): Promise<boolean> {
  const r = await prisma.recipe.findUnique({ where: { id }, select: LECTURE });
  const prec = r?.cooklog?.previous as Photo | null | undefined;
  if (!r || !r.cooklog || !prec) return false;
  const actuelle = photo(r);
  await prisma.$transaction(async (tx) => {
    await tx.recipe.update({ where: { id }, data: { name: prec.name, nameNormalized: normalizeForSearch(prec.name), notesTips: prec.notes, source: prec.source } });
    await remplacerIngredients(tx, id, r.ingredients, prec.ingredients);
    await texteEtapes(tx, id, prec.steps);
    await tx.cooklogRecipe.update({
      where: { recipeId: id },
      data: { steps: prec.blocs as unknown as Prisma.InputJsonValue, previous: actuelle as unknown as Prisma.InputJsonValue, editedBy: null, version: { increment: 1 } },
    });
  });
  return true;
}
