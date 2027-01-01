import { describe, expect, it } from "vitest";
import { liensDossiers, resultatsPourLeHub, styleCouleursDossiers } from "../src/lib/hub/barre";

describe("barre du hub : dossiers", () => {
  it("donne chaque dossier avec son nombre, puis « Sans dossier » s'il en reste", () => {
    const liens = liensDossiers({ folders: [{ id: 3, name: "Tartes", color: "#e87c47", count: 2 }], noFolder: 4 });
    expect(liens).toEqual([
      { nom: "Tartes", adresse: "/recipes?folder=3", icone: "dot", page: "dossier-3", pastille: 2 },
      { nom: "Sans dossier", adresse: "/recipes?folder=none", icone: "dot", page: "dossier-none", pastille: 4 },
    ]);
    expect(liensDossiers({ folders: [], noFolder: 0 })).toEqual([]);
  });

  it("colore chaque dossier, et refuse une couleur qui casserait la feuille de style", () => {
    const css = styleCouleursDossiers([
      { id: 3, color: "#e87c47" },
      { id: 4, color: "red}body{display:none" },
    ]);
    expect(css).toContain('[data-page="dossier-3"]');
    expect(css).toContain("color:#e87c47");
    expect(css).toContain('a.li[href="/recipes?folder=3"]');
    expect(css).not.toContain("dossier-4");
    expect(css).not.toContain("display:none");
  });
});

describe("barre du hub : recherche", () => {
  it("garde l'ordre et les groupes de l'ancienne recherche", () => {
    const r = resultatsPourLeHub(
      {
        recipes: [{ id: 1, name: "Tarte", folder: "Tartes", color: null }],
        folders: [{ id: 2, name: "Tartes", color: "#000000", count: 1 }],
        ingredients: [],
        cookbooks: [],
        lists: [],
        suppliers: [],
        products: [{ id: 5, name: "Beurre", supplierId: 9, supplier: "Cash" }],
        withIngredient: [{ id: 7, name: "Sablé", detail: "Beurre 200 g" }],
        inText: [],
      },
      "beurre",
    );
    expect(r.map((x) => x.groupe)).toEqual(["Recettes", "Recettes avec cet ingrédient", "Dossiers", "Produits achetés"]);
    expect(r.map((x) => x.href)).toEqual(["/recipes/1", "/recipes/7", "/recipes?folder=2", "/fournisseurs/9"]);
    expect(r[3].sous).toBe("Cash");
  });
});
