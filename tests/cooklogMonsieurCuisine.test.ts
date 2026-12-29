import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lirePage, recetteMC } from "@/lib/cooklog/monsieurCuisine";
import { lireBlocs, problemes, type Bloc } from "@/lib/cooklog/programmes";

// Réponses d'essai de l'API monsieur-cuisine.com (inventées, même structure), reprises des tests de CookLog.
const fixture = (n: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", n), "utf8"));
const etapes = (b: Bloc[] | undefined) => (b ?? []).filter((x): x is Extract<Bloc, { type: "etape" }> => x.type === "etape");

describe("recettes Monsieur Cuisine", () => {
  it("lit une page de la liste", () => {
    const p = lirePage(fixture("mc-online-page.json"));
    expect(p.fiches.map((f) => f.id)).toEqual([900001, 900002, 900003]);
    expect(p.pages).toBe(1);
  });

  it("convertit une recette : groupes, pesée reliée à son ingrédient, réglages rattachés au geste", () => {
    const r = recetteMC(fixture("mc-online-recipe.json"));
    expect(r.titre).toBe("Soupe d'essai");
    expect(r.ingredients?.map((i) => `${i.unit}:${i.name}`)).toEqual(["pièce:Oignon", "g:Carottes", "titre:POUR LA GARNITURE", "g:Persil"]);
    const e = etapes(r.blocs);
    expect(e[0]).toMatchObject({ text: "Mettre l'oignon dans le bol mixeur.", machine: { program: "manuel", seconds: 5, speed: 5 } });
    expect(e[1].weigh).toEqual({ label: "Carottes", grams: 200 });
    expect(e.some((x) => x.machine?.program === "turbo")).toBe(true);
    expect(e.some((x) => x.machine?.program === "vapeur")).toBe(true);
    // Tout réglage converti est accepté par le robot, et l'ensemble passe la vérification de l'éditeur.
    for (const x of e) if (x.machine) expect(problemes(x.machine)).toEqual([]);
    const noms = (r.ingredients ?? []).filter((i) => i.unit !== "titre").map((i) => i.name);
    expect(lireBlocs(r.blocs, noms).ok).toBe(true);
  });

  it("recette du Smart : paliers de vitesse et mijoter", () => {
    const r = recetteMC(fixture("mc-online-recipe-smart.json"));
    const e = etapes(r.blocs);
    expect(e.slice(0, 3).map((x) => x.machine?.speed)).toEqual([5, 6, 8]);
    expect(e.find((x) => x.machine?.program === "mijoter")?.machine).toMatchObject({ tempC: 90, seconds: 14400 });
  });
});
