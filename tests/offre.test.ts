import { describe, expect, it } from "vitest";
import { enCsv, estTableau } from "@/lib/achatsExport";
import { RECETTES_DU_PACK } from "@/lib/depart";
import { DEMO_RECIPES } from "@/lib/demoExamples/data";
import { FICHES } from "@/lib/fiches";
import { moduleEteint, modulesEffectifs, pageExplication } from "@/lib/modules";
import { jourEnLettres, phraseDemande } from "@/lib/offre";

describe("Mon offre", () => {
  it("une page coupée dit quel module la ferme", () => {
    const off = modulesEffectifs(["cahiers", "factures", "mercuriales"]);
    expect(moduleEteint(["recettes", "cahiers"], off)).toBe("cahiers");
    expect(moduleEteint([["factures", "mercuriales"]], off)).toBe("factures");
    expect(moduleEteint([["factures", "mercuriales"]], modulesEffectifs(["factures"]))).toBeNull();
    expect(pageExplication("cahiers")).toBe("/settings/offre?module=cahiers");
  });

  it("chaque module a sa phrase, et la demande dit son nom", () => {
    for (const f of FICHES) expect(f.phrase, f.cle).toMatch(/^[A-ZÀÉÊ].{15,100}\.$/);
    expect(phraseDemande("cahiers")).toBe("Je voudrais ajouter « Cahiers de recettes » à mon offre.");
    expect(jourEnLettres("2027-01-12")).toBe("12 janvier 2027");
  });
});

describe("pack de départ", () => {
  it("contient chaque sous-recette de ses recettes", () => {
    const pack = DEMO_RECIPES.filter((r) => RECETTES_DU_PACK.includes(r.key));
    expect(pack.map((r) => r.key).sort()).toEqual([...RECETTES_DU_PACK].sort());
    for (const r of pack) for (const s of r.subs ?? []) expect(RECETTES_DU_PACK).toContain(s.recipe);
    expect(pack.some((r) => r.variantOf)).toBe(false);
  });
});

describe("export des achats", () => {
  it("s'ouvre bien dans un Excel français", () => {
    const csv = enCsv([["Produit", "Prix", "Date"], ["Beurre ; 82 %", 7.5, new Date("2026-12-24T00:00:00Z")], ['Sac "25 kg"', null, null]]);
    expect(csv).toBe('\uFEFFProduit;Prix;Date\r\n"Beurre ; 82 %";7,5;24/12/2026\r\n"Sac ""25 kg""";;\r\n');
  });

  it("un nom de produit n'est jamais calculé comme une formule", () => {
    expect(enCsv([["=1+1", "+33 6", "-5 %", "@a"]])).toBe("\uFEFF'=1+1;'+33 6;'-5 %;'@a\r\n");
  });

  it("ne donne que les tableaux prévus", () => {
    expect(estTableau("produits")).toBe(true);
    for (const x of ["toString", "comptes", 3]) expect(estTableau(x)).toBe(false);
  });
});
