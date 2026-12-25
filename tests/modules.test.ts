import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FICHES, GROUPES, type Fiche } from "@/lib/fiches";
import { fichesPourLePanel } from "@/lib/fichesPanel";
import { MODULE_CLES, besoinCoupe, lireLimites, moduleDeLaPage, moduleDeLOutil, modulesEffectifs, modulesHorsOffre, permissionsSansModules } from "@/lib/modules";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { MEMBRE_PERMISSIONS } from "@/lib/auth/roleMembre";

describe("modules en option", () => {
  it("couper un parent coupe ses sous-modules", () => {
    const off = modulesEffectifs(["fournisseurs"]);
    expect([...off].sort()).toEqual(["commandes", "factures", "fournisseurs", "ia", "mercuriales"]);
  });
  it("sans les recettes, il reste les achats, les comptes et Claude", () => {
    const off = modulesEffectifs(["recettes"]);
    expect(MODULE_CLES.filter((m) => !off.has(m))).toEqual(["fournisseurs", "factures", "mercuriales", "commandes", "utilisateurs", "roles", "ia", "mcp"]);
  });
  it("le coût de revient marche sans les fournisseurs, et les fournisseurs sans lui", () => {
    expect([...modulesEffectifs(["cout"])].sort()).toEqual(["cout", "ventes"]);
    expect(modulesEffectifs(["fournisseurs"]).has("cout")).toBe(false);
  });
  it("un sous-module seul ne coupe pas son parent", () => {
    expect([...modulesEffectifs(["mercuriales"])]).toEqual(["mercuriales"]);
  });
  it("la lecture par IA reste tant qu'il y a des factures ou des mercuriales à lire", () => {
    expect(modulesEffectifs(["factures"]).has("ia")).toBe(false);
    expect(modulesEffectifs(["factures", "mercuriales"]).has("ia")).toBe(true);
  });
  it("un module absent de l'offre est éteint", () => {
    const off = modulesHorsOffre(["fournisseurs", "factures"], MODULE_CLES);
    expect(off.has("factures")).toBe(false);
    expect(off.has("cahiers")).toBe(true);
    expect(modulesHorsOffre([], MODULE_CLES).size).toBe(MODULE_CLES.length);
  });
  it("une liste de modules : un seul suffit", () => {
    expect(besoinCoupe([["factures", "mercuriales"]], modulesEffectifs(["factures"]))).toBe(false);
    expect(besoinCoupe([["factures", "mercuriales"]], modulesEffectifs(["factures", "mercuriales"]))).toBe(true);
    expect(besoinCoupe(["courses", "cahiers"], modulesEffectifs(["cahiers"]))).toBe(true);
    expect(besoinCoupe([], modulesEffectifs(["cahiers"]))).toBe(false);
  });
  it("ignore les clés inconnues", () => {
    expect(modulesEffectifs(["truc", "courses"]).size).toBe(1);
  });
  it("retrouve le module d'une page", () => {
    expect(moduleDeLaPage("/fournisseurs/12/commande")).toBe("commandes");
    expect(moduleDeLaPage("/fournisseurs/commandes/3")).toBe("commandes");
    expect(moduleDeLaPage("/fournisseurs/12")).toBe("fournisseurs");
    expect(moduleDeLaPage("/factures/4")).toBe("factures");
    expect(moduleDeLaPage("/cookbooks")).toBe("cahiers");
    // L'export reste toujours possible : ses recettes sont à lui.
    expect(moduleDeLaPage("/settings/export")).toBeNull();
    expect(moduleDeLaPage("/")).toBeNull();
    expect(moduleDeLaPage("/settings/ia")).toEqual(["factures", "mercuriales"]);
    expect(moduleDeLaPage("/api/factures/a-traiter/3/1")).toEqual(["factures", "mercuriales"]);
    expect(moduleDeLaPage("/settings/ingredients")).toBe("recettes");
    expect(moduleDeLaPage("/settings/ingredients/prix")).toBe("cout");
    expect(moduleDeLaPage("/recipes")).toBe("recettes");
    expect(moduleDeLaPage("/recipes/3?from=/")).toBe("recettes");
    expect(moduleDeLaPage("/recipes/3/compare")).toBe("variantes");
    expect(moduleDeLaPage("/history")).toBe("historique");
  });
  it("retrouve le module d'un outil MCP", () => {
    expect(moduleDeLOutil("passer_commande")).toBe("commandes");
    expect(moduleDeLOutil("lire_recette")).toBe("recettes");
    expect(moduleDeLOutil("infos_recipelog")).toBeNull();
  });
  it("retire les permissions des modules coupés", () => {
    const perms = ["read" as never, "costs.view" as const, "cookbooks.edit" as const];
    expect(permissionsSansModules(perms, modulesEffectifs(["fournisseurs", "cout"]))).toEqual(["read", "cookbooks.edit"]);
    // Les prix servent aux achats et au coût de revient : la permission reste tant que l'un des deux est là.
    expect(permissionsSansModules(perms, modulesEffectifs(["fournisseurs"]))).toEqual(perms);
    expect(permissionsSansModules(perms, modulesEffectifs(["cout", "cahiers"]))).toEqual(["read", "costs.view"]);
  });
});

import { MCP_TOOLS, outilOuvert } from "@/lib/mcp/tools";
describe("outils de Claude", () => {
  const outil = (nom: string) => MCP_TOOLS.find((t) => t.name === nom)!;
  it("un outil qui sert deux modules demande les deux", () => {
    expect(outilOuvert(outil("relier_produit_ingredient"), modulesEffectifs([]))).toBe(true);
    expect(outilOuvert(outil("relier_produit_ingredient"), modulesEffectifs(["cout"]))).toBe(false);
    expect(outilOuvert(outil("relier_produit_ingredient"), modulesEffectifs(["fournisseurs"]))).toBe(false);
  });
  it("tout éteint sauf Claude : il ne reste que les outils du site", () => {
    const off = modulesEffectifs(MODULE_CLES.filter((m) => m !== "mcp"));
    expect(MCP_TOOLS.filter((t) => outilOuvert(t, off)).map((t) => moduleDeLOutil(t.name)).filter(Boolean)).toEqual([]);
  });
});

describe("les fiches", () => {
  const fiches: readonly Fiche[] = FICHES;
  it("ne parlent que de modules, de groupes, de permissions et d'outils qui existent", () => {
    const outils = new Set(MCP_TOOLS.map((t) => t.name));
    for (const f of fiches) {
      expect(GROUPES, f.cle).toContain(f.groupe);
      for (const m of [...(f.besoins ?? []), ...(f.unSuffit ?? []), ...(f.avant && f.avant !== "*" ? [f.avant] : [])]) expect(MODULE_CLES, f.cle).toContain(m);
      for (const p of f.permissions ?? []) expect(ALL_PERMISSIONS, f.cle).toContain(p);
      expect((f.outils ?? []).filter((o) => !outils.has(o)), f.cle).toEqual([]);
    }
  });
  it("chaque limite a sa propre clé", () => {
    const cles = fiches.flatMap((f) => (f.limites ?? []).map((l) => l.cle));
    expect(new Set(cles).size).toBe(cles.length);
  });
  it("la liste du panel est à jour (sinon : pnpm fiches)", () => {
    expect(readFileSync("plateforme/panel/fiches.json", "utf8")).toBe(fichesPourLePanel());
  });
});

describe("utilisateurs, rôles et limites", () => {
  it("couper Utilisateurs coupe Rôles et retire la gestion des comptes", () => {
    const off = modulesEffectifs(["utilisateurs"]);
    expect(off.has("roles")).toBe(true);
    expect(permissionsSansModules(["accounts.manage", "recipes.edit"], off)).toEqual(["recipes.edit"]);
    expect(moduleDeLaPage("/settings/comptes")).toBe("utilisateurs");
  });

  it("ne garde que les limites valables", () => {
    expect(lireLimites({ recettes: 200, fichiersMo: 0, roles: -1, cahiers: 2.5, marquePdf: true, videosMois: "3", x: 1 })).toEqual({ recettes: 200, marquePdf: true });
    expect(lireLimites(null)).toEqual({});
  });

  it("le rôle Membre a tout sauf comptes, clé Claude et mise à jour", () => {
    expect(MEMBRE_PERMISSIONS).toContain("recipes.edit");
    expect(MEMBRE_PERMISSIONS).not.toContain("accounts.manage");
    expect(MEMBRE_PERMISSIONS).not.toContain("mcp.manage");
    expect(MEMBRE_PERMISSIONS).not.toContain("site.update");
  });
});
