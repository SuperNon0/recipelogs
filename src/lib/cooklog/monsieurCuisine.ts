import { normalizeForSearch } from "@/lib/recipes";
import { machineParDefaut, normaliser, type Bloc, type Machine, type ProgrammeCle } from "./programmes";
import { unite, type IngredientEcrit, type RecetteEcrite } from "./format";

/**
 * Recettes officielles du site public monsieur-cuisine.com (API mc-api.tecpal.com, sans compte),
 * comme CookLog les lit (McOnline.kt). Ici pour « Partir d'une recette Monsieur Cuisine » : on
 * cherche par nom, puis on copie la recette choisie dans le dossier CookLog pour l'adapter.
 */

const API = "https://mc-api.tecpal.com";
/** Monsieur Cuisine Smart. */
const APPAREIL = "MC3.0";
const ENTETES = { Accept: "application/json", "Accept-Language": "fr-FR", "device-type": "web" };
const PAR_PAGE = 100;
const PAGES_MAX = 30;

async function lire(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: ENTETES, signal: AbortSignal.timeout(15_000), redirect: "error", cache: "no-store" });
  if (!r.ok) throw new Error(`le site Monsieur Cuisine répond ${r.status}`);
  return r.json();
}

type Fiche = { id: number; nom: string; note: number; avis: number; cle: string };
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const liste = (v: unknown) => (Array.isArray(v) ? v : []);

/** Une page de la liste (id, nom, note). */
export function lirePage(json: unknown): { fiches: Fiche[]; pages: number } {
  const d = obj(obj(json).data);
  const fiches = liste(d.recipes).flatMap((x) => {
    const r = obj(x);
    const id = Number(r.id);
    const nom = typeof r.name === "string" ? r.name.trim() : "";
    return Number.isInteger(id) && nom ? [{ id, nom, note: Number(r.rating) || 0, avis: Number(r.totalRating) || 0, cle: normalizeForSearch(nom) }] : [];
  });
  return { fiches, pages: Math.max(1, Number(d.totalPage) || 1) };
}

/* Liste des ~1 700 recettes, gardée 12 h en mémoire : l'API ne sait pas chercher par nom. */
let index: { quand: number; fiches: Fiche[] } | null = null;
let enCours: Promise<Fiche[]> | null = null;

async function toutesLesFiches(): Promise<Fiche[]> {
  if (index && Date.now() - index.quand < 12 * 3600_000) return index.fiches;
  enCours ??= (async () => {
    const url = (p: number) => `${API}/api/v2/recipes/page/${p}/size/${PAR_PAGE}?filters%5BdeviceTypes%5D%5B%5D=${APPAREIL}&filters%5Bsource%5D%5B%5D=official`;
    const premiere = lirePage(await lire(url(1)));
    const fiches = [...premiere.fiches];
    for (let p = 2; p <= Math.min(premiere.pages, PAGES_MAX); p++) fiches.push(...lirePage(await lire(url(p))).fiches);
    index = { quand: Date.now(), fiches };
    return fiches;
  })().finally(() => { enCours = null; });
  return enCours;
}

export async function chercherRecettesMC(q: string): Promise<{ id: number; nom: string; note: number; avis: number }[]> {
  const mots = normalizeForSearch(q).split(/\s+/).filter((m) => m.length > 1);
  if (!mots.length) return [];
  return (await toutesLesFiches())
    .filter((f) => mots.every((m) => f.cle.includes(m)))
    .sort((a, b) => b.avis - a.avis)
    .slice(0, 30)
    .map(({ id, nom, note, avis }) => ({ id, nom, note, avis }));
}

/* ---------- Une recette ---------- */

const PROGRAMME: Record<string, ProgrammeCle> = {
  customized: "manuel", ramp: "manuel", turbo: "turbo", steaming: "vapeur", roasting: "rissoler",
  puree: "mixer", smoothie: "smoothie", sous_vide: "sous-vide", slow_cooking: "mijoter", fermentation: "fermenter",
};

function reglage(mode: string, st: Record<string, unknown>, inverse: boolean, texte: string): Machine | null {
  const cle = mode.startsWith("kneading") ? "petrir" : PROGRAMME[mode];
  if (!cle) return null;
  const secondes = Math.max(0, Number(st.time) || 0);
  const temp = Math.max(0, Number(st.temperature) || 0);
  const m: Machine = { ...machineParDefaut(cle), seconds: secondes || machineParDefaut(cle).seconds };
  if (cle === "manuel") {
    m.speed = Math.max(1, Math.ceil(Number(st.speedFloat ?? st.speed) || 1));
    m.tempC = temp;
    m.reverse = inverse;
    m.accessory = /fouet/i.test(texte) && m.speed <= 4 ? "whisk" : "blade";
  } else if (cle === "turbo") m.pulses = Math.max(1, secondes);
  else if (temp) m.tempC = temp;
  // Ramené aux limites du Smart (vitesse 3 au plus à chaud…) : l'étape est à vérifier de toute façon.
  return normaliser(m);
}

const net = (h: unknown) =>
  typeof h === "string" ? h.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&rsquo;/g, "’").replace(/[ \t]+/g, " ").trim() : "";

/** Fiche complète de l'API → recette CookLog (ingrédients du nombre de parts par défaut). */
export function recetteMC(json: unknown): RecetteEcrite & { titre: string } {
  const r = obj(obj(obj(json).data).recipe);
  const tailles = liste(r.servingSizes).map(obj);
  const t = tailles.find((s) => s.id === r.defaultServingSizeId) ?? tailles[0] ?? {};

  const groupes = new Map(liste(t.ingredientGroups).map(obj).sort((a, b) => Number(a.order) - Number(b.order)).map((g) => [g.id, net(g.name)]));
  const parGroupe = new Map<unknown, IngredientEcrit[]>([[null, []], ...[...groupes.keys()].map((k) => [k, []] as [unknown, IngredientEcrit[]])]);
  for (const i of liste(t.ingredients).map(obj).sort((a, b) => Number(a.order) - Number(b.order))) {
    const nom = net(i.name);
    if (!nom) continue;
    const g = groupes.has(i.ingredientGroupId) ? i.ingredientGroupId : null;
    const qte = Number(String(i.amount ?? "").replace(",", ".")) || 0;
    // Sans unité sur le site = à la pièce (« 1 oignon »).
    const u = net(i.unit);
    parGroupe.get(g)!.push({ name: nom.charAt(0).toUpperCase() + nom.slice(1), ...(u ? unite(qte, u) : { quantityG: qte, unit: "pièce" as const }) });
  }
  const ingredients: IngredientEcrit[] = [];
  for (const [g, items] of parGroupe) {
    if (!items.length) continue;
    if (g != null && groupes.get(g)) ingredients.push({ name: groupes.get(g)!, quantityG: 0, unit: "titre" });
    ingredients.push(...items);
  }

  // Étapes : un réglage « Mode » sans texte se rattache à l'étape d'avant qui décrit le geste.
  const blocs: Bloc[] = [];
  const pesables = ingredients.filter((i) => i.unit === "g");
  for (const s of liste(t.steps).map(obj).sort((a, b) => Number(a.order) - Number(b.order))) {
    const desc = net(s.description);
    const nom = net(s.name);
    const ds = obj(s.deviceSetting);
    const avecReglage = Object.keys(ds).length > 0;
    const texte = desc || (avecReglage ? "" : nom);
    if (!avecReglage) {
      if (texte) blocs.push({ type: "etape", text: texte });
      continue;
    }
    const mode = String(ds.mode ?? "").toLowerCase();
    const reglages = liste(ds.settings).map(obj).sort((a, b) => Number(a.order) - Number(b.order));
    for (const [k, st] of (reglages.length ? reglages : [{}]).entries()) {
      const consigne = k === 0 ? texte : "";
      if (mode === "scale") {
        const g = Number(st.weight) || 0;
        const ing = pesables.find((i) => i.quantityG === g && consigne.toLowerCase().includes(i.name.toLowerCase())) ?? pesables.find((i) => consigne.toLowerCase().includes(i.name.toLowerCase()));
        if (g > 0 && g <= 5000 && ing) blocs.push({ type: "etape", text: consigne, weigh: { label: ing.name, grams: g } });
        else if (consigne || g) blocs.push({ type: "etape", text: consigne || `Peser ${g} g` });
        continue;
      }
      const m = reglage(mode, st, ds.reverse === true, texte || nom);
      if (!m) {
        blocs.push({ type: "etape", text: `${consigne ? `${consigne} ` : ""}(programme « ${mode} » à refaire à la main)`.trim() });
        continue;
      }
      const prec = blocs.at(-1);
      if (!consigne && prec && prec.type === "etape" && !prec.machine && !prec.weigh && !prec.timer && prec.text) prec.machine = m;
      else blocs.push({ type: "etape", text: consigne, machine: m });
    }
  }

  const titre = net(r.name) || "Recette Monsieur Cuisine";
  const notes = [net(r.description), net(r.hintsAndTips)].filter(Boolean).join("\n\n");
  return {
    titre,
    title: `${titre} (Monsieur Cuisine)`.slice(0, 200),
    ingredients,
    blocs: blocs.slice(0, 300),
    notes: notes ? notes.slice(0, 5000) : null,
    source: `monsieur-cuisine.com, recette n° ${Number(r.id) || "?"}`,
  };
}

export async function recetteMCEnLigne(id: number) {
  return recetteMC(await lire(`${API}/api/v2/recipes/${id}`));
}
