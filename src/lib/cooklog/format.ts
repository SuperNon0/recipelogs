import { INGREDIENT_UNITS, type IngredientUnit } from "@/lib/validation";
import { parseIngredientsText } from "@/lib/parseIngredientsText";
import { lireBlocs, tempsTotal, type Bloc } from "./programmes";

/**
 * Passage entre une recette RecipeLog et le format du robot (contrat §4 et §8, calqué sur
 * EditorRecipe de l'éditeur CookLog). Les quantités sont toujours à ×1.
 */

type IngredientLu = { name: string | null; quantityG: number | { toNumber(): number }; quantityGMax?: unknown; unit: string };

export type RecetteLue = {
  id: number;
  name: string;
  notesTips: string | null;
  source: string | null;
  yieldCount: number | null;
  yieldLabel: string | null;
  updatedAt: Date;
  ingredients: IngredientLu[];
  tags: { name: string }[];
  categories: { category: { name: string } }[];
};

const nombre = (q: IngredientLu["quantityG"]) => (typeof q === "number" ? q : q.toNumber());
const arrondi = (n: number) => Math.round(n * 100) / 100;

function ligneIngredient(qty: number, unit: string, name: string): string {
  const q = arrondi(qty).toLocaleString("fr-FR");
  if (unit === "QS") return `QS ${name}`;
  if (unit === "pièce") return `${q} ${name}`;
  return `${q} ${unit} ${name}`;
}

export function recetteVersRobot(r: RecetteLue, blocs: Bloc[], version: number, versionDate: Date) {
  const detail: { name: string; qty: number; unit: string; group: string }[] = [];
  let groupe = "";
  let masse = 0;
  for (const i of r.ingredients) {
    if (i.unit === "titre") {
      groupe = i.name ?? "";
      continue;
    }
    if (!i.name) continue;
    const qty = arrondi(nombre(i.quantityG));
    detail.push({ name: i.name, qty, unit: i.unit, group: groupe });
    if (i.unit === "g") masse += qty;
    else if (i.unit === "L") masse += qty * 1000;
  }
  const indexDe = new Map<string, number>();
  detail.forEach((d, k) => { if (!indexDe.has(d.name.toLowerCase())) indexDe.set(d.name.toLowerCase(), k); });

  const sections: { name: string; steps: Record<string, unknown>[] }[] = [];
  let courante: (typeof sections)[number] | null = null;
  for (const b of blocs) {
    if (b.type === "partie") {
      courante = { name: b.name, steps: [] };
      sections.push(courante);
      continue;
    }
    if (!courante) {
      courante = { name: "", steps: [] };
      sections.push(courante);
    }
    const etape: Record<string, unknown> = { text: b.text };
    if (b.machine) etape.machine = { ...b.machine, preheat: b.machine.preheat === true };
    else if (b.weigh) {
      const k = indexDe.get(b.weigh.label.toLowerCase());
      etape.weigh = { label: b.weigh.label, grams: b.weigh.grams, ...(k != null ? { ingredient: k } : {}) };
    } else if (b.timer) etape.timer = { seconds: b.timer.seconds };
    courante.steps.push(etape);
  }

  const t = tempsTotal(blocs);
  const dateMax = r.updatedAt > versionDate ? r.updatedAt : versionDate;
  return {
    id: r.id,
    version,
    updated: dateMax.toISOString(),
    title: r.name,
    author: null,
    category: r.categories[0]?.category.name ?? null,
    tags: r.tags.map((x) => x.name),
    servings: r.yieldCount ?? 0,
    yield: r.yieldCount ? { count: r.yieldCount, label: r.yieldLabel ?? "" } : null,
    totalMassG: Math.round(masse),
    multiplier: 1,
    prepMinutes: Math.round(t.robot / 60),
    totalMinutes: Math.round((t.robot + t.minuteurs) / 60),
    hasImage: false,
    notes: r.notesTips || null,
    source: r.source || null,
    ingredients: detail.map((d) => ligneIngredient(d.qty, d.unit, d.name)),
    ingredientsDetail: detail,
    sections,
  };
}

/* ---------- Du robot vers RecipeLog ---------- */

export type IngredientEcrit = { name: string; quantityG: number; unit: IngredientUnit };
export type RecetteEcrite = {
  title?: string;
  ingredients?: IngredientEcrit[];
  blocs?: Bloc[];
  notes?: string | null;
  source?: string | null;
};
export type Refus = { erreur: string; message: string; details?: { etape: string | null; message: string }[] };

/** Unité envoyée par le robot → unité de RecipeLog (avec la quantité convertie). */
export function unite(qty: number, brute: string): { quantityG: number; unit: IngredientUnit } {
  const u = brute.trim().toLowerCase();
  if ((INGREDIENT_UNITS as readonly string[]).includes(brute.trim())) return { quantityG: qty, unit: brute.trim() as IngredientUnit };
  if (u === "" || u === "g" || u === "gr" || u === "grammes") return { quantityG: qty, unit: "g" };
  if (u === "kg") return { quantityG: qty * 1000, unit: "g" };
  if (u === "l") return { quantityG: qty, unit: "L" };
  if (u === "ml") return { quantityG: qty / 1000, unit: "L" };
  if (u === "cl") return { quantityG: qty / 100, unit: "L" };
  if (u === "dl") return { quantityG: qty / 10, unit: "L" };
  if (u === "qs") return { quantityG: 0, unit: "QS" };
  if (u === "c. à café" || u === "càc" || u === "cac") return { quantityG: qty, unit: "cc" };
  if (u === "c. à soupe" || u === "càs" || u === "cas") return { quantityG: qty, unit: "cs" };
  return { quantityG: qty, unit: "pièce" };
}

function texte(v: unknown, max: number): string | undefined {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : undefined;
}

/**
 * Corps envoyé par le robot (POST ou PUT). Seuls les champs présents sont lus : un PUT garde
 * tels quels les champs absents. Les étapes sont vérifiées avec les mêmes règles que l'éditeur.
 */
export function recetteDuRobot(brut: unknown, ingredientsActuels: string[]): { ok: true; recette: RecetteEcrite } | { ok: false; refus: Refus } {
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return { ok: false, refus: { erreur: "json", message: "Recette illisible." } };
  const o = brut as Record<string, unknown>;
  const out: RecetteEcrite = {};

  if (o.title !== undefined) {
    const t = texte(o.title, 200);
    if (!t) return { ok: false, refus: { erreur: "champ", message: "Le nom de la recette est vide." } };
    out.title = t;
  }
  if (o.notes !== undefined) out.notes = texte(o.notes, 5000) || null;
  if (o.source !== undefined) out.source = texte(o.source, 500) || null;

  if (Array.isArray(o.ingredientsDetail)) {
    const liste: IngredientEcrit[] = [];
    let groupe = "";
    for (const x of o.ingredientsDetail.slice(0, 100) as Record<string, unknown>[]) {
      const name = texte(x?.name, 200);
      if (!name) continue;
      const g = texte(x.group, 200) ?? "";
      if (g && g !== groupe) {
        liste.push({ name: g, quantityG: 0, unit: "titre" });
        groupe = g;
      }
      const qty = Number(x.qty ?? 0);
      if (!Number.isFinite(qty) || qty < 0 || qty > 1_000_000) {
        return { ok: false, refus: { erreur: "champ", message: `Quantité invalide pour « ${name} ».` } };
      }
      liste.push({ name, ...unite(qty, String(x.unit ?? "g")) });
    }
    out.ingredients = liste;
  } else if (Array.isArray(o.ingredients)) {
    out.ingredients = parseIngredientsText((o.ingredients as unknown[]).filter((l) => typeof l === "string").slice(0, 100).join("\n")).map((p) => ({
      name: p.name.slice(0, 200),
      ...unite(p.quantityG, p.unit),
    }));
  }

  if (o.sections !== undefined) {
    if (!Array.isArray(o.sections)) return { ok: false, refus: { erreur: "champ", message: "« sections » doit être une liste." } };
    const noms = (out.ingredients ?? []).filter((i) => i.unit !== "titre").map((i) => i.name);
    const nomsConnus = noms.length ? noms : ingredientsActuels;
    const plats: Record<string, unknown>[] = [];
    const reperes: string[] = []; // « 1.3 » pour chaque étape, dans l'ordre
    (o.sections as Record<string, unknown>[]).forEach((s, si) => {
      const nom = texte(s?.name, 120);
      if (nom) plats.push({ type: "partie", name: nom });
      const steps = Array.isArray(s?.steps) ? (s.steps as Record<string, unknown>[]) : [];
      steps.forEach((e, ei) => {
        const etape: Record<string, unknown> = { type: "etape", text: e?.text };
        if (e?.machine != null) etape.machine = e.machine;
        if (e?.weigh != null) {
          const w = e.weigh as Record<string, unknown>;
          const k = Number(w.ingredient);
          const label = Number.isInteger(k) && nomsConnus[k] ? nomsConnus[k] : w.label;
          etape.weigh = { label, grams: w.grams };
        }
        if (e?.timer != null) etape.timer = e.timer;
        plats.push(etape);
        if (texte(e?.text, 2000) || e?.machine != null || e?.weigh != null || e?.timer != null) reperes.push(`${si + 1}.${ei + 1}`);
      });
    });
    const r = lireBlocs(plats, nomsConnus);
    if (!r.ok) {
      const details = r.erreurs.map((m) => {
        const x = m.match(/^Étape (\d+) : (.+)$/);
        return x ? { etape: reperes[Number(x[1]) - 1] ?? null, message: x[2] } : { etape: null, message: m };
      });
      return { ok: false, refus: { erreur: "limites", message: "Certaines étapes dépassent ce que le robot accepte.", details } };
    }
    out.blocs = r.blocs;
  }
  return { ok: true, recette: out };
}
