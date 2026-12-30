import { parseIngredientsText } from "@/lib/parseIngredientsText";
import { blocsAvecReglages, type Bloc } from "./programmes";
import type { IngredientEcrit, RecetteEcrite } from "./format";
import { INGREDIENT_UNITS, type IngredientUnit } from "@/lib/validation";

/**
 * Recette schema.org (JSON-LD, publiée par Cookomix, Yummix, Marmiton et la plupart des blogs)
 * → recette CookLog : ingrédients lus ligne par ligne, étapes découpées, sections en parties, et les
 * réglages écrits façon Thermomix (« 5 min / 90 °C / vitesse 2 ») convertis pour le Smart.
 */

const texte = (v: unknown): string =>
  typeof v === "string" ? v.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() : "";

/** recipeInstructions : texte, liste de textes, HowToStep, HowToSection (itemListElement). */
function etapes(v: unknown): Bloc[] {
  const out: Bloc[] = [];
  const visiter = (x: unknown) => {
    if (typeof x === "string") {
      for (const b of blocsAvecReglages(x.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "))) out.push(b);
      return;
    }
    if (Array.isArray(x)) return x.forEach(visiter);
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    const type = Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]];
    if (type.includes("HowToSection")) {
      const nom = texte(o.name);
      if (nom) out.push({ type: "partie", name: nom.slice(0, 120) });
      visiter(o.itemListElement);
      return;
    }
    const t = texte(o.text) || texte(o.name);
    if (t) for (const b of blocsAvecReglages(t)) out.push(b);
  };
  visiter(v);
  return out.slice(0, 300);
}

export function recetteDepuisSchema(o: Record<string, unknown>, lien: string): RecetteEcrite {
  const lignes = (Array.isArray(o.recipeIngredient) ? o.recipeIngredient : Array.isArray(o.ingredients) ? o.ingredients : [])
    .map(texte)
    .filter(Boolean)
    .slice(0, 100);
  const ingredients: IngredientEcrit[] = parseIngredientsText(lignes.join("\n")).map((p) => ({
    name: p.name.slice(0, 200),
    quantityG: p.quantityG,
    unit: (INGREDIENT_UNITS as readonly string[]).includes(p.unit) ? (p.unit as IngredientUnit) : "pièce",
  }));
  return {
    title: (texte(o.name) || "Recette importée").slice(0, 200),
    ingredients,
    blocs: etapes(o.recipeInstructions),
    notes: texte(o.description).slice(0, 5000) || null,
    source: lien.slice(0, 500),
  };
}
