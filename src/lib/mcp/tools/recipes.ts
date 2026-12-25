import { getVariantFamily } from "@/lib/variants";
import { parseMold } from "@/lib/mold";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { buildRecipeSnapshot } from "@/lib/cookbooks";
import { modulesCoupes } from "@/lib/modules";
import { requireAccess } from "@/lib/auth/guard";
import { DEFAULT_SALE_COEF, DEFAULT_SALE_VAT, costOf, saleMargin } from "@/lib/cost";
import { ingMass } from "@/lib/massAdjust";
import { getRecipeDetail, listRecipes, loadRecipeTree } from "@/lib/recipes";
import { treeBaseMass } from "@/lib/recipeTree";
import { foldText } from "@/lib/textSearch";
import { htmlToPlainText } from "@/lib/stepsText";
import { INGREDIENT_UNITS } from "@/lib/validation";
import { deletionImpactText, recipeDeletionImpact } from "@/lib/recipeDeletion";
import {
  addComment,
  applyMultiplierToRecipe,
  createRecipe,
  deleteRecipes,
  duplicateRecipe,
  setRecipeSaleCoef,
  setRecipeSalePrice,
  setRecipeSold,
  updateRecipe,
} from "@/app/actions/recipes";
import { addSubRecipe, removeSubRecipe } from "@/app/actions/subRecipes";
import { DELETE, READ, WRITE, formData, id, idFromPath, js, parseArgs, runAction, text, type McpTool } from "./helpers";

const UNIT_HELP = "Unités : g, L, cc (cuillère à café), cs (cuillère à soupe), pièce, QS (quantité suffisante, sans quantité), titre (intertitre de section comme « Pâte » ou « Crème », quantité 0, ignoré des calculs). Dans les étapes (une par ligne), une ligne qui commence par « # » est un intertitre, et une quantité entre accolades (« verser {167 g} de lait ») suit le multiplicateur.";

const ingredientSchema = z.object({
  nom: z.string().trim().min(1).max(200),
  quantite: z.number().nonnegative().max(1_000_000).default(0),
  quantite_max: z.number().nonnegative().max(1_000_000).nullable().optional(),
  unite: z.enum(INGREDIENT_UNITS).default("g"),
});
type IngredientArg = z.infer<typeof ingredientSchema>;

const ingredientsJs = {
  type: "array",
  description: `Ingrédients dans l'ordre. ${UNIT_HELP}`,
  items: {
    type: "object",
    properties: {
      nom: js.str("Nom de l'ingrédient"),
      quantite: js.num("Quantité dans l'unité choisie"),
      quantite_max: js.num("Haut d'une fourchette (ex. 100 à 120 g), facultatif"),
      unite: js.enum(INGREDIENT_UNITS, "Unité (g par défaut)"),
    },
    required: ["nom"],
  },
};

/** Champs communs à la création et à la modification. */
const recipeFields = {
  nom: z.string().trim().min(1).max(200),
  ingredients: z.array(ingredientSchema).min(1).max(100),
  etapes: z.string().max(50_000).optional(),
  source: z.string().max(500).optional(),
  notes: z.string().max(5000).optional(),
  dossier_id: id.nullable().optional(),
  categorie_ids: z.array(id).max(50).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  favori: z.boolean().optional(),
  note: z.number().int().min(1).max(5).nullable().optional(),
  rendement_nombre: z.number().int().positive().max(100_000).nullable().optional(),
  rendement_libelle: z.string().trim().max(60).optional(),
  coef_vente: z.number().positive().max(100).optional(),
  prix_vente: z.number().min(0.01).max(100_000).nullable().optional(),
  tva_vente: z.number().min(0).max(50).optional(),
  produit_vendu: z.boolean().optional(),
  moule: z
    .object({ forme: z.enum(["cercle", "cadre", "carre"]), a: z.number().min(1).max(1000), b: z.number().min(1).max(1000).optional(), h: z.number().min(1).max(1000).optional() })
    // Sans largeur, le cadre serait effacé en silence.
    .refine((m) => m.forme !== "cadre" || m.b != null, { message: "un cadre a besoin de sa largeur b (cm)" })
    .nullable()
    .optional(),
};

const recipeFieldsJs = {
  nom: js.str("Nom de la recette"),
  ingredients: ingredientsJs,
  etapes: js.str("Étapes de préparation en texte simple, une étape par ligne, sans numéro (l'appli numérote toute seule). Pas de HTML ni de Markdown."),
  source: js.str("Source (livre, site, chef…)"),
  notes: js.str("Notes et astuces"),
  dossier_id: js.int("Id du dossier (voir lister_dossiers_et_categories), null pour aucun"),
  categorie_ids: js.ints("Ids des catégories (remplace les catégories actuelles)"),
  tags: js.strs("Étiquettes libres (remplace les actuelles)"),
  favori: js.bool("Recette favorite"),
  note: js.int("Note de 1 à 5, null pour aucune"),
  rendement_nombre: js.int("Rendement : nombre de pièces ou de portions que donne la recette (ex. 60), null pour aucun"),
  rendement_libelle: js.str("Ce que compte le rendement (« financiers », « parts »… ; « pièces » par défaut)"),
  coef_vente: js.num(`Coefficient de vente : prix conseillé = coût matière × coef (${DEFAULT_SALE_COEF} par défaut)`),
  prix_vente: js.num("Prix de vente réel du produit fini en € : par pièce si la recette a un rendement, sinon la recette entière. null pour l'enlever. Sert à calculer la marge"),
  tva_vente: js.num(`TVA comprise dans prix_vente, en % (${DEFAULT_SALE_VAT} par défaut, 10 sur place, 0 si le prix est HT)`),
  produit_vendu: js.bool("Case « Produit vendu » : la recette apparaît dans la page Produits vendus avec sa marge (voir produits_vendus)"),
  moule: {
    type: ["object", "null"],
    description: "Moule d'origine de la recette, en cm : cercle (a = diamètre), carre (a = côté) ou cadre (a × b), hauteur h facultative. null pour aucun.",
    properties: {
      forme: js.enum(["cercle", "cadre", "carre"] as const, "Forme du moule"),
      a: js.num("Diamètre (cercle), côté (carré) ou longueur (cadre), en cm"),
      b: js.num("Largeur du cadre en cm"),
      h: js.num("Hauteur en cm, facultative"),
    },
    required: ["forme", "a"],
  },
};

type RecipeValues = {
  nom: string;
  ingredients: IngredientArg[];
  etapes?: string;
  source?: string;
  notes?: string;
  dossier_id?: number | null;
  categorie_ids?: number[];
  tags?: string[];
  favori?: boolean;
  note?: number | null;
  rendement_nombre?: number | null;
  rendement_libelle?: string;
  coef_vente?: number;
  prix_vente?: number | null;
  tva_vente?: number;
  produit_vendu?: boolean;
  moule?: { forme: "cercle" | "cadre" | "carre"; a: number; b?: number; h?: number } | null;
};

/** Construit le même formulaire que l'écran de saisie d'une recette. */
function recipeForm(v: RecipeValues): FormData {
  const fd = formData({
    name: v.nom,
    source: v.source ?? "",
    notesTips: v.notes ?? "",
    // Même format que le formulaire de l'appli : texte simple, une étape par ligne.
    steps: htmlToPlainText(v.etapes ?? ""),
    favorite: v.favori ?? false,
    rating: v.note ?? undefined,
    tags: (v.tags ?? []).join(","),
    categoryIds: v.categorie_ids ?? [],
    folderId: v.dossier_id ?? undefined,
    yieldCount: v.rendement_nombre ?? "",
    yieldLabel: v.rendement_libelle ?? "",
    mold: v.moule ? JSON.stringify({ shape: v.moule.forme, a: v.moule.a, b: v.moule.b, h: v.moule.h }) : "",
  });
  for (const ing of v.ingredients) {
    fd.append("ingredientName", ing.nom);
    fd.append("ingredientQty", String(ing.quantite));
    fd.append("ingredientUnit", ing.unite);
    fd.append("ingredientQtyMax", ing.quantite_max != null ? String(ing.quantite_max) : "");
  }
  return fd;
}

async function requireRecipe(recipeId: number) {
  const r = await getRecipeDetail(recipeId);
  if (!r) throw new Error(`recette ${recipeId} introuvable`);
  return r;
}

/**
 * Prix de vente et coefficient demandés : on vérifie avant d'écrire la recette, pour ne
 * pas en laisser une à moitié enregistrée si l'option ou le rôle manque.
 */
async function verifierPrix(a: { coef_vente?: unknown; prix_vente?: unknown; tva_vente?: unknown; produit_vendu?: unknown }) {
  if (a.coef_vente !== undefined) await requireAccess("costs.edit");
  if (a.prix_vente !== undefined || a.tva_vente !== undefined || a.produit_vendu !== undefined) await requireAccess("costs.edit", "ventes");
}

const qty = (v: unknown) => (v == null ? null : Number(v));

/** Moule enregistré → format MCP ({ forme, a, b, h }). */
function moldArg(raw: unknown): RecipeValues["moule"] {
  const m = parseMold(raw);
  return m ? { forme: m.shape, a: m.a, ...(m.b ? { b: m.b } : {}), ...(m.h ? { h: m.h } : {}) } : null;
}

export const RECIPE_TOOLS: McpTool[] = [
  {
    name: "chercher_recettes",
    title: "Chercher des recettes",
    description:
      "Cherche des recettes par nom, dossier, catégorie, étiquette, ingrédient ou favoris. Renvoie id, nom, favori, note, masse des ingrédients propres (g ; sans les sous-recettes, voir lire_recette pour le total), nombre de sous-recettes, dossier et catégories. Sans filtre : toutes les recettes, les plus récemment modifiées d'abord.",
    inputSchema: {
      type: "object",
      properties: {
        recherche: js.str("Texte dans le nom (sans accents ni casse)"),
        dossier_id: { description: "Id du dossier, ou \"sans\" pour les recettes sans dossier", type: ["integer", "string"] },
        categorie_id: js.int("Id de catégorie"),
        tag: js.str("Étiquette exacte"),
        ingredient: js.str("Ne garder que les recettes contenant cet ingrédient (texte dans le nom)"),
        favoris: js.bool("Seulement les favoris"),
        limite: { type: "integer", minimum: 1, maximum: 1000, description: "Nombre maximum de résultats (100 par défaut)" },
      },
    },
    annotations: READ,
    run: async (args) => {
      const a = parseArgs(
        z.object({
          recherche: z.string().optional(),
          dossier_id: z.union([id, z.literal("sans")]).optional(),
          categorie_id: id.optional(),
          tag: z.string().optional(),
          ingredient: z.string().trim().min(1).optional(),
          favoris: z.boolean().optional(),
          limite: z.number().int().min(1).max(1000).default(100),
        }),
        args,
      );
      let list = await listRecipes({
        q: a.recherche,
        tag: a.tag,
        categoryId: a.categorie_id,
        favoritesOnly: a.favoris,
        folderId: a.dossier_id === "sans" ? "none" : a.dossier_id,
        withVariants: true,
      });
      if (a.ingredient) {
        // Sans accents ni majuscules (« oeufs » trouve « Œufs »).
        const term = foldText(a.ingredient);
        const rows = await prisma.ingredient.findMany({ where: { name: { not: null } }, select: { recipeId: true, name: true } });
        const keep = new Set(rows.filter((r) => foldText(r.name ?? "").includes(term)).map((r) => r.recipeId));
        list = list.filter((r) => keep.has(r.id));
      }
      const folders = new Map((await prisma.folder.findMany({ select: { id: true, name: true } })).map((f) => [f.id, f.name]));
      return text({
        total: list.length,
        recettes: list.slice(0, a.limite).map((r) => ({
          id: r.id,
          nom: r.name,
          favori: r.favorite,
          note: r.rating,
          // Ingrédients propres seulement (rapide) ; lire_recette donne la masse totale avec les sous-recettes.
          masse_ingredients_g: Math.round(r.totalMassG),
          ...(r.subCount ? { sous_recettes: r.subCount } : {}),
          dossier: r.folderId ? folders.get(r.folderId) ?? null : null,
          categories: r.categories.map((c) => c.name),
          tags: r.tags,
          sous_recettes: r.subCount,
        })),
      });
    },
  },

  {
    name: "lire_recette",
    title: "Lire une recette",
    description:
      "Donne une recette complète : ingrédients, étapes, rendement, moule, variantes (essais reliés), allergènes (sous-recettes comprises), coût matière et prix de vente conseillé, notes, source, dossier, catégories, étiquettes, sous-recettes (avec leurs quantités calculées), commentaires et recettes qui l'utilisent. Un multiplicateur facultatif recalcule les quantités sans rien enregistrer.",
    inputSchema: {
      type: "object",
      properties: { id: js.int("Id de la recette"), multiplicateur: js.num("Coefficient appliqué aux quantités (1 par défaut)") },
      required: ["id"],
    },
    annotations: READ,
    run: async (args) => {
      const a = parseArgs(z.object({ id, multiplicateur: z.number().positive().max(1000).default(1) }), args);
      const r = await requireRecipe(a.id);
      const [snap, family, off] = await Promise.all([buildRecipeSnapshot(a.id, a.multiplicateur), getVariantFamily(a.id), modulesCoupes()]);
      // Module « Prix fournisseurs » (ou « Produits vendus ») coupé dans le panel : pas de coût ni
      // de marge, comme sur la fiche recette de l'appli.
      const sansCout = off.has("fournisseurs");
      const sansVente = sansCout || off.has("ventes");
      const cost = snap ? costOf([...snap.ingredients, ...snap.subRecipes.flatMap((s) => s.ingredients)]) : null;
      const coef = r.saleCoef != null ? Number(r.saleCoef) : DEFAULT_SALE_COEF;
      const round2 = (v: number) => Math.round(v * 100) / 100;
      // Prix de vente réel et marge : par pièce avec un rendement, sinon la recette entière.
      const saleInfo = () => {
        if (r.salePrice == null) return null;
        const price = Number(r.salePrice);
        const vat = r.saleVat != null ? Number(r.saleVat) : DEFAULT_SALE_VAT;
        const unit = snap?.yield ? snap.yield.count : a.multiplicateur;
        const out: Record<string, unknown> = { prix_vente_eur: price, tva_pourcent: vat, par: snap?.yield ? "pièce" : "recette entière" };
        if (cost && unit > 0) {
          const m = saleMargin(price, vat, cost.total / unit);
          Object.assign(out, {
            prix_ht_eur: round2(m.priceHT),
            cout_matiere_eur: round2(cost.total / unit),
            marge_eur: round2(m.margin),
            taux_marge_pourcent: m.rate != null ? Math.round(m.rate * 10) / 10 : null,
            coefficient_reel: m.coef != null ? round2(m.coef) : null,
            ...(cost.missing.length ? { calculee_sans_ingredients_sans_prix: cost.missing } : {}),
          });
        }
        return out;
      };
      // Part de chaque ligne dans la masse totale (sous-recettes comprises), comme la colonne % de l'appli.
      const grand = snap ? snap.totalMassG + snap.subRecipes.reduce((t, x) => t + x.totalMassG, 0) : 0;
      const pct = (i: { quantityG: number; quantityGMax?: number | null; unit: string | null; pieceG?: number | null }, total: number) => {
        if (i.unit === "titre" || i.unit === "QS" || !(total > 0)) return null;
        const g = ingMass((i.quantityG + (i.quantityGMax ?? i.quantityG)) / 2, i.unit ?? "g", i.pieceG);
        return g > 0 ? Math.round((g / total) * 1000) / 10 : null;
      };
      return text({
        id: r.id,
        nom: r.name,
        favori: r.favorite,
        note: r.rating,
        source: r.source,
        notes: r.notesTips,
        dossier: r.folder ? { id: r.folder.id, nom: r.folder.name } : null,
        categories: r.categories.map((c) => ({ id: c.category.id, nom: c.category.name })),
        tags: r.tags.map((t) => t.name),
        multiplicateur: a.multiplicateur,
        masse_totale_g: snap ? Math.round(grand) : null,
        masse_ingredients_g: snap ? Math.round(snap.totalMassG) : null,
        rendement: snap?.yield ? { nombre: snap.yield.count, libelle: snap.yield.label } : null,
        moule: moldArg(r.mold),
        variantes: family ? family.members.map((m) => ({ id: m.id, nom: m.name, essai: m.note, version_principale: m.isRoot })) : [],
        allergenes: snap?.allergens ?? [],
        cout:
          !sansCout && cost && cost.detail.length > 0
            ? {
                cout_matiere_eur: round2(cost.total),
                coef_vente: coef,
                prix_conseille_eur: round2(cost.total * coef),
                ...(snap?.yield ? { cout_par_piece_eur: round2(cost.total / snap.yield.count), prix_conseille_par_piece_eur: round2((cost.total * coef) / snap.yield.count) } : {}),
                ...(cost.missing.length ? { ingredients_sans_prix: cost.missing } : {}),
              }
            : null,
        ...(sansVente ? {} : { vente: saleInfo(), produit_vendu: r.sold }),
        ingredients: (snap?.ingredients ?? []).map((i, idx) => ({
          id: r.ingredients[idx]?.id,
          nom: i.name,
          quantite: i.quantityG,
          quantite_max: i.quantityGMax,
          unite: i.unit,
          pourcent: pct(i, grand),
        })),
        etapes: r.stepsBlock ? htmlToPlainText(r.stepsBlock.content) : null,
        sous_recettes: r.parentLinks.map((l, idx) => {
          const s = snap?.subRecipes[idx];
          return {
            lien_id: l.id,
            libelle: l.label,
            recette: { id: l.child.id, nom: l.child.name },
            mode: { coefficient: "coefficient", mass_target: "masse_cible", pivot_ingredient: "ingredient_pivot" }[l.calcMode],
            valeur: Number(l.calcValue),
            verrouillee: l.isLocked,
            masse_g: s ? Math.round(s.totalMassG) : null,
            pourcent: s && grand > 0 ? Math.round((s.totalMassG / grand) * 1000) / 10 : null,
            ingredients: (s?.ingredients ?? []).map((i) => ({ nom: i.name, quantite: i.quantityG, unite: i.unit, pourcent_de_la_sous_recette: pct(i, s?.totalMassG ?? 0) })),
          };
        }),
        utilisee_dans: r.childLinks.map((l) => ({ id: l.parent.id, nom: l.parent.name, libelle: l.label })),
        commentaires: r.comments.map((c) => ({ id: c.id, texte: c.content, date: c.createdAt.toISOString() })),
      });
    },
  },

  {
    name: "creer_recette",
    title: "Créer une recette",
    description: `Crée une nouvelle recette. Les nouveaux ingrédients sont ajoutés à la base automatiquement : AVANT, compare chaque ingrédient à ceux qui existent (lister_ingredients) et reprends le nom existant exact au lieu d'en créer un nouveau (« œuf entier » → « Oeufs » s'il existe, « huile » → « Huile de tournesol » si c'est la seule huile). Ne crée un ingrédient que s'il n'existe vraiment pas ; en cas de doute entre deux ingrédients existants, demande à l'utilisateur. ${UNIT_HELP}`,
    inputSchema: { type: "object", properties: recipeFieldsJs, required: ["nom", "ingredients"] },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(z.object(recipeFields), args);
      await verifierPrix(a);
      const { redirectTo } = await runAction(() => createRecipe(recipeForm(a)));
      const newId = idFromPath(redirectTo);
      if (a.coef_vente !== undefined && newId) await runAction(() => setRecipeSaleCoef(newId, a.coef_vente!));
      if ((a.prix_vente !== undefined || a.tva_vente !== undefined) && newId)
        await runAction(() => setRecipeSalePrice(newId, a.prix_vente ?? null, a.tva_vente ?? DEFAULT_SALE_VAT));
      if (a.produit_vendu !== undefined && newId) await runAction(() => setRecipeSold(newId, a.produit_vendu!));
      return text({ creee: a.nom, id: newId });
    },
  },

  {
    name: "modifier_recette",
    title: "Modifier une recette",
    description: `Modifie une recette. Seuls les champs donnés changent ; « ingredients », « categorie_ids » et « tags » remplacent la liste entière (relire la recette avant). ${UNIT_HELP}`,
    inputSchema: { type: "object", properties: { id: js.int("Id de la recette"), ...recipeFieldsJs }, required: ["id"] },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(z.object({ id, ...recipeFields }).partial().required({ id: true }), args);
      await verifierPrix(a);
      const r = await requireRecipe(a.id);
      const current: RecipeValues = {
        nom: r.name,
        ingredients: r.ingredients.map((i) => ({
          nom: i.name ?? i.ingredientBase?.name ?? "—",
          quantite: Number(i.quantityG),
          quantite_max: qty(i.quantityGMax),
          unite: (INGREDIENT_UNITS as readonly string[]).includes(i.unit) ? (i.unit as IngredientArg["unite"]) : "g",
        })),
        etapes: r.stepsBlock?.content ?? "",
        source: r.source ?? "",
        notes: r.notesTips ?? "",
        dossier_id: r.folderId,
        categorie_ids: r.categories.map((c) => c.categoryId),
        tags: r.tags.map((t) => t.name),
        favori: r.favorite,
        note: r.rating,
        rendement_nombre: r.yieldCount,
        rendement_libelle: r.yieldLabel ?? "",
        moule: moldArg(r.mold),
      };
      const next: RecipeValues = { ...current };
      for (const [k, v] of Object.entries(a)) if (k !== "id" && v !== undefined) Object.assign(next, { [k]: v });
      await runAction(() => updateRecipe(a.id, recipeForm(next)));
      if (a.coef_vente !== undefined) await runAction(() => setRecipeSaleCoef(a.id, a.coef_vente!));
      if (a.prix_vente !== undefined || a.tva_vente !== undefined) {
        const price = a.prix_vente !== undefined ? a.prix_vente : r.salePrice != null ? Number(r.salePrice) : null;
        const vat = a.tva_vente ?? (r.saleVat != null ? Number(r.saleVat) : DEFAULT_SALE_VAT);
        await runAction(() => setRecipeSalePrice(a.id, price, vat));
      }
      if (a.produit_vendu !== undefined) await runAction(() => setRecipeSold(a.id, a.produit_vendu!));
      return text({ modifiee: next.nom, id: a.id, champs: Object.keys(a).filter((k) => k !== "id") });
    },
  },

  {
    name: "mettre_en_favori",
    title: "Mettre ou enlever des favoris",
    description: "Met une recette en favori ou l'enlève des favoris.",
    inputSchema: {
      type: "object",
      properties: { id: js.int("Id de la recette"), favori: js.bool("true = favori, false = plus favori") },
      required: ["id", "favori"],
    },
    annotations: { ...WRITE, idempotentHint: true },
    run: async (args) => {
      const a = parseArgs(z.object({ id, favori: z.boolean() }), args);
      const r = await prisma.recipe.update({ where: { id: a.id }, data: { favorite: a.favori }, select: { name: true } });
      revalidatePath("/");
      revalidatePath("/favorites");
      revalidatePath(`/recipes/${a.id}`);
      return text({ recette: r.name, favori: a.favori });
    },
  },

  {
    name: "dupliquer_recette",
    title: "Dupliquer une recette",
    description: "Crée une copie d'une recette (nom suivi de « (copie) »), avec ses ingrédients, étapes et sous-recettes.",
    inputSchema: { type: "object", properties: { id: js.int("Id de la recette à copier") }, required: ["id"] },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(z.object({ id }), args);
      const { redirectTo } = await runAction(() => duplicateRecipe(a.id));
      return text({ copie_id: idFromPath(redirectTo) });
    },
  },

  {
    name: "ajuster_quantites_recette",
    title: "Multiplier les quantités",
    description:
      "Change pour de bon les quantités d'une recette : par un multiplicateur (ex. 1.5) ou pour viser une masse totale en grammes (sous-recettes comprises, comme le mode Masse de la fiche). Seuls les ingrédients propres sont réécrits : les sous-recettes gardent leurs réglages et suivent le multiplicateur, sauf si elles sont verrouillées. Pour un simple calcul sans enregistrer, utiliser lire_recette avec un multiplicateur.",
    inputSchema: {
      type: "object",
      properties: {
        id: js.int("Id de la recette"),
        multiplicateur: js.num("Coefficient (ex. 2 pour doubler)"),
        masse_cible_g: js.num("Ou masse totale visée, en grammes, sous-recettes comprises"),
      },
      required: ["id"],
    },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(
        z
          .object({ id, multiplicateur: z.number().positive().max(1000).optional(), masse_cible_g: z.number().positive().optional() })
          .refine((v) => v.multiplicateur || v.masse_cible_g, { message: "donne un multiplicateur ou une masse_cible_g" }),
        args,
      );
      // Masse de toute la recette (sous-recettes et poids des pièces compris), comme sur la fiche.
      const massNow = async () => {
        const tree = await loadRecipeTree(a.id);
        if (!tree) throw new Error(`recette ${a.id} introuvable`);
        const m = treeBaseMass(tree);
        return { total: m.avg, fixed: (m.fixedMin + m.fixedMax) / 2, hasSubs: tree.subLinks.length > 0 };
      };
      const before = await massNow();
      let mult = a.multiplicateur ?? 1;
      if (a.masse_cible_g && !a.multiplicateur) {
        // La part verrouillée ne bouge pas : le reste vise la masse demandée.
        const free = before.total - before.fixed;
        if (free <= 0) throw new Error("masse actuelle nulle : impossible de viser une masse");
        if (a.masse_cible_g <= before.fixed) throw new Error(`les sous-recettes verrouillées font déjà ${Math.round(before.fixed)} g`);
        mult = (a.masse_cible_g - before.fixed) / free;
      }
      // Ajustement au gramme près seulement sans sous-recette (elles ne sont pas réécrites).
      await runAction(() => applyMultiplierToRecipe(a.id, mult, before.hasSubs ? undefined : a.masse_cible_g));
      const after = await massNow();
      return text({ id: a.id, multiplicateur: Math.round(mult * 1000) / 1000, masse_avant_g: Math.round(before.total), masse_apres_g: Math.round(after.total) });
    },
  },

  {
    name: "ajouter_sous_recette",
    title: "Ajouter une sous-recette",
    description:
      "Utilise une recette comme sous-recette d'une autre (ex. une crème dans une tarte). Modes : coefficient (valeur = multiplicateur), masse_cible (valeur = grammes voulus), ingredient_pivot (valeur = grammes voulus de l'ingrédient pivot ; son id est dans lire_recette de la sous-recette).",
    inputSchema: {
      type: "object",
      properties: {
        recette_id: js.int("Recette qui reçoit la sous-recette"),
        sous_recette_id: js.int("Recette utilisée comme sous-recette"),
        libelle: js.str("Libellé affiché (ex. « Crème pâtissière »)"),
        mode: js.enum(["coefficient", "masse_cible", "ingredient_pivot"], "Mode de calcul (coefficient par défaut)"),
        valeur: js.num("Valeur selon le mode (1 par défaut)"),
        ingredient_pivot_id: js.int("Pour le mode ingredient_pivot : id de l'ingrédient dans la sous-recette"),
      },
      required: ["recette_id", "sous_recette_id", "libelle"],
    },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(
        z.object({
          recette_id: id,
          sous_recette_id: id,
          libelle: z.string().trim().min(1).max(200),
          mode: z.enum(["coefficient", "masse_cible", "ingredient_pivot"]).default("coefficient"),
          valeur: z.number().positive().default(1),
          ingredient_pivot_id: id.optional(),
        }),
        args,
      );
      const calcMode = { coefficient: "coefficient", masse_cible: "mass_target", ingredient_pivot: "pivot_ingredient" }[a.mode];
      await runAction(() =>
        addSubRecipe(
          a.recette_id,
          formData({
            childId: a.sous_recette_id,
            label: a.libelle,
            calcMode,
            calcValue: a.valeur,
            pivotIngredientId: a.ingredient_pivot_id,
          }),
        ),
      );
      return text({ ajoutee: a.libelle, dans: a.recette_id });
    },
  },

  {
    name: "retirer_sous_recette",
    title: "Retirer une sous-recette",
    description: "Retire une sous-recette d'une recette (la recette utilisée, elle, n'est pas supprimée). lien_id vient de lire_recette.",
    inputSchema: {
      type: "object",
      properties: { recette_id: js.int("Recette parente"), lien_id: js.int("lien_id de la sous-recette") },
      required: ["recette_id", "lien_id"],
    },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(z.object({ recette_id: id, lien_id: id }), args);
      const link = await prisma.subRecipe.findFirst({ where: { id: a.lien_id, parentId: a.recette_id }, select: { label: true } });
      if (!link) throw new Error("sous-recette introuvable dans cette recette");
      await runAction(() => removeSubRecipe(a.lien_id, a.recette_id));
      return text({ retiree: link.label });
    },
  },

  {
    name: "ajouter_commentaire",
    title: "Ajouter un commentaire",
    description: "Ajoute un commentaire daté à une recette (essai, remarque…).",
    inputSchema: {
      type: "object",
      properties: { recette_id: js.int("Id de la recette"), texte: js.str("Commentaire") },
      required: ["recette_id", "texte"],
    },
    annotations: WRITE,
    run: async (args) => {
      const a = parseArgs(z.object({ recette_id: id, texte: z.string().trim().min(1).max(5000) }), args);
      await requireRecipe(a.recette_id);
      await runAction(() => addComment(a.recette_id, formData({ content: a.texte })));
      return text({ ajoute: true });
    },
  },

  {
    name: "supprimer_recette",
    title: "Supprimer une recette",
    description:
      "Supprime définitivement une recette. Refusé si elle sert de sous-recette ailleurs. Les cahiers où elle est liée la perdent, ceux où elle est figée gardent leur copie. Toujours demander confirmation à l'utilisateur avant.",
    inputSchema: { type: "object", properties: { id: js.int("Id de la recette") }, required: ["id"] },
    annotations: DELETE,
    run: async (args) => {
      const a = parseArgs(z.object({ id }), args);
      const r = await requireRecipe(a.id);
      if (r.childLinks.length) {
        throw new Error(`« ${r.name} » sert de sous-recette dans : ${r.childLinks.map((l) => l.parent.name).join(", ")}. Retire-la d'abord.`);
      }
      const consequences = deletionImpactText(await recipeDeletionImpact([a.id]));
      await runAction(() => deleteRecipes([a.id]));
      return text({ supprimee: r.name, ...(consequences ? { consequences } : {}) });
    },
  },
];
