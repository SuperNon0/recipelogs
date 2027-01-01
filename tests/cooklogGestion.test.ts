import { describe, expect, it } from "vitest";
import { ingredientVersRobot, proposer, UNITES_ROBOT } from "@/lib/cooklog/ingredients";
import { blocageGestion, estGestion, etatPropre, expiration, TYPES } from "@/lib/cooklog/ordres";

const bases = ["Lait entier", "Lait de coco", "Crème liquide", "Chocolat au lait", "Oeufs", "Œuf entier", "Sel"].map((name) => ({ name }));

describe("ingrédients pour le robot", () => {
  it("propose d'abord ce qui commence par le texte, sans accents ni majuscules", () => {
    expect(proposer(bases, "lait").map((b) => b.name)).toEqual(["Lait de coco", "Lait entier", "Chocolat au lait"]);
    expect(proposer(bases, "CREME").map((b) => b.name)).toEqual(["Crème liquide"]);
    expect(proposer(bases, "oeuf").map((b) => b.name)).toEqual(["Œuf entier", "Oeufs"]);
  });
  it("rien sous 2 lettres, 10 au plus", () => {
    expect(proposer(bases, "l")).toEqual([]);
    const beaucoup = Array.from({ length: 30 }, (_, k) => ({ name: `Sucre ${k}` }));
    expect(proposer(beaucoup, "sucre")).toHaveLength(10);
  });
  it("unité connue du robot, sinon g ; poids d'une pièce seulement s'il est utile", () => {
    expect(ingredientVersRobot({ name: "Oeufs", defaultUnit: "pièce", pieceG: 50 })).toEqual({ name: "Oeufs", unit: "pièce", pieceG: 50 });
    expect(ingredientVersRobot({ name: "X", defaultUnit: "kg", pieceG: 0 })).toEqual({ name: "X", unit: "g", pieceG: null });
    expect(UNITES_ROBOT.map((u) => u.code)).toEqual(["g", "L", "cc", "cs", "pièce", "QS"]);
  });
});

describe("gestion du robot à distance", () => {
  const enLigne = (etat: string) => ({ rights: ["lire", "etat", "piloter"], status: { etat }, statusAt: new Date() });
  it("trois ordres, valables 2 minutes", () => {
    for (const t of ["redemarrer_appli", "redemarrer_robot", "mettre_a_jour"] as const) {
      expect(TYPES).toContain(t);
      expect(estGestion(t)).toBe(true);
      expect(expiration(t)).toBe(120);
    }
    expect(estGestion("veille")).toBe(false);
  });
  it("refusés pendant une cuisson, une pause, une pesée, hors ligne ou sans « piloter »", () => {
    expect(blocageGestion(enLigne("repos"))).toBeNull();
    expect(blocageGestion(enLigne("cuisson"))).toMatch(/cuisson est en cours/);
    expect(blocageGestion(enLigne("pause"))).toMatch(/pause/);
    expect(blocageGestion(enLigne("pesee"))).toMatch(/pesée/);
    expect(blocageGestion({ ...enLigne("repos"), statusAt: new Date(Date.now() - 200_000) })).toMatch(/hors ligne/);
    expect(blocageGestion({ ...enLigne("repos"), rights: ["lire", "etat"] })).toMatch(/piloter/);
  });
  it("l'état garde la version de l'appli", () => {
    expect(etatPropre({ etat: "repos", appli: { version: "1.9.0" } })?.appli).toEqual({ version: "1.9.0" });
    expect(etatPropre({ etat: "repos" })?.appli).toBeNull();
  });
});
