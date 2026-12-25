import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/visibility", () => ({ hiddenCookbookIds: async () => new Set() }));

import { deletionImpactText } from "@/lib/recipeDeletion";
import { entryName } from "@/lib/cookbooks";

const vide = { leaves: [], keeps: [], shopping: [], production: false, notes: 0 };

describe("ce qu'emporte la suppression d'une recette", () => {
  it("ne dit rien quand rien d'autre n'est touché", () => {
    expect(deletionImpactText(vide)).toBe("");
  });

  it("cite les cahiers, les courses et la production", () => {
    expect(deletionImpactText({ ...vide, leaves: ["« Automne »"], shopping: ["« Samedi »", "« Lundi »"], production: true })).toBe(
      "Elle sera aussi retirée du cahier « Automne », des listes de courses « Samedi » et « Lundi » et de la fiche de production.",
    );
  });

  it("dit quels cahiers gardent leur copie figée", () => {
    expect(deletionImpactText({ ...vide, keeps: ["« Noël »"], notes: 2 })).toBe(
      "Sa copie figée reste dans le cahier « Noël ».\nSes notes et essais (2) seront effacés.",
    );
    expect(deletionImpactText({ ...vide, keeps: ["« A »", "« B »"] }, 3)).toBe("Les copies figées restent dans les cahiers « A » et « B ».");
  });

  it("raccourcit les longues listes", () => {
    const noms = ["1", "2", "3", "4", "5", "6"].map((n) => `« ${n} »`);
    expect(deletionImpactText({ ...vide, leaves: noms })).toBe("Elle sera aussi retirée des cahiers « 1 », « 2 », « 3 » et 3 autres.");
  });
});

describe("nom d'une recette dans un cahier", () => {
  it("prend celui de la copie quand la recette a été supprimée", () => {
    expect(entryName({ recipe: { name: "Flan" }, snapshotData: { name: "Ancien flan" } })).toBe("Flan");
    expect(entryName({ recipe: null, snapshotData: { name: "Ancien flan" } })).toBe("Ancien flan");
    expect(entryName({ recipe: null, snapshotData: null })).toBe("Recette supprimée");
  });
});
