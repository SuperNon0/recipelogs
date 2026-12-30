import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { readFileSync, readdirSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ModuleCle } from "@/lib/modules";

/**
 * Un module coupé dans le panel est fermé partout, pas seulement caché : ses actions, ses
 * fichiers et ses outils Claude refusent, et les prix ne partent pas dans la page.
 */

let coupes = new Set<ModuleCle>();
let lecture: "essai" | null = null;
vi.mock("@/lib/droits", () => ({
  droits: async () => ({ off: coupes, limites: {}, cleMcp: true, lecture }),
  lectureSeule: async () => lecture !== null,
  modulesCoupes: async () => coupes,
  moduleActif: async (m: ModuleCle) => !coupes.has(m),
  limites: async () => ({}),
}));

const recherches: unknown[] = [];
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pendingInvoice: {
      count: async (q: unknown) => (recherches.push(q), 0),
      findMany: async (q: unknown) => (recherches.push(q), []),
      findFirst: async (q: unknown) => (recherches.push(q), null),
    },
  },
}));

const { modulesEffectifs, moduleDeLaPage, besoinCoupe, DOCUMENTS } = await import("@/lib/modules");
const { requireAccess, requireModule, apiDenied, MESSAGE_LECTURE, MESSAGE_MODULE } = await import("@/lib/auth/guard");
const { getViewer, roleCan, viewerCan, viewerPermissions } = await import("@/lib/auth/viewer");
const { runAsService } = await import("@/lib/auth/service");
const { ALL_PERMISSIONS, PERMISSIONS_ECRITURE } = await import("@/lib/auth/permissions");
const { MCP_TOOLS, outilOuvert } = await import("@/lib/mcp/tools");
const { listPendingInvoices, getPendingInvoice, compterEnAttente } = await import("@/lib/pendingInvoices");
const { lireAvecIA } = await import("@/lib/ia/appel");

const couper = (...m: ModuleCle[]) => (coupes = modulesEffectifs(m));
/** Comme un outil Claude, ou un site sans comptes : tous les droits. */
const avecTousLesDroits = <T,>(fn: () => Promise<T>) => runAsService("test", fn);

beforeEach(() => {
  coupes = new Set();
  lecture = null;
  recherches.length = 0;
});

const APP = join(__dirname, "..", "src", "app");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("chaque action dit de quel module elle fait partie", () => {
  /** Fichiers d'actions qui appartiennent en entier à un module (ou à plusieurs, selon l'action). */
  const ACTIONS: Record<string, string[]> = {
    "accounts.ts": ["utilisateurs"],
    "cookbooks.ts": ["cahiers"],
    "cooklog.ts": ["cooklog"],
    "facturesATraiter.ts": ["DOCUMENTS"],
    "history.ts": ["historique"],
    "ia.ts": ["DOCUMENTS", "factures", "mercuriales"],
    "mcp.ts": ["mcp"],
    "modals.ts": ["recettes", "cahiers", "courses"],
    "import.ts": ["imports"],
    "pdfThemes.ts": ["themes"],
    "production.ts": ["production"],
    "recipes.ts": ["recettes", "cout", "ventes"],
    "share.ts": ["recettes"],
    "shopping.ts": ["courses"],
    "subRecipes.ts": ["recettes"],
    "supplierOrders.ts": ["commandes", "fournisseurs"],
    "suppliers.ts": ["fournisseurs", "factures"],
    "variants.ts": ["variantes"],
  };
  /** Le reste du site, toujours là (certaines actions y demandent quand même un module). */
  const COMMUNES = ["export.ts", "settings.ts", "support.ts"];

  it("tout fichier d'actions est rangé : dans un module, ou dans le commun", () => {
    expect(readdirSync(join(APP, "actions")).sort()).toEqual([...Object.keys(ACTIONS), ...COMMUNES].sort());
  });

  it("chaque action d'un module le donne à sa garde", () => {
    const manque: string[] = [];
    for (const [fichier, modules] of Object.entries(ACTIONS)) {
      const src = readFileSync(join(APP, "actions", fichier), "utf8");
      const debuts = [...src.matchAll(/^export async function (\w+)/gm)];
      debuts.forEach((m, i) => {
        const corps = src.slice(m.index!, debuts[i + 1]?.index);
        // Demander un accès et quitter « Voir comme » restent possibles, module coupé ou non.
        if (["requestAccess", "stopViewAs"].includes(m[1])) return;
        const garde = corps.match(/requireAccess\("[a-z._]+"((?:, (?:DOCUMENTS|"[a-z-]+"))*)\)/);
        const donnes = (garde?.[1] ?? "").split(", ").map((x) => x.replaceAll('"', "")).filter(Boolean);
        if (!donnes.some((d) => modules.includes(d))) manque.push(`${fichier}: ${m[1]}`);
      });
    }
    expect(manque).toEqual([]);
  });

  it("les prix de vente et la case « Produit vendu » demandent « Produits vendus »", () => {
    const src = readFileSync(join(APP, "actions", "recipes.ts"), "utf8");
    for (const f of ["setRecipeSalePrice", "setRecipeSold"]) {
      expect(src.slice(src.indexOf(`export async function ${f}(`)).slice(0, 400)).toContain('requireAccess("costs.edit", "ventes")');
    }
  });

  it("chaque fichier d'un module (PDF, photos, export) le donne à sa garde", () => {
    const FICHIERS: [string, string][] = [
      ["api/commandes/[id]/pdf", '"commandes"'],
      ["api/cookbooks/[id]/preview-pdf", '"cahiers"'],
      ["api/cookbooks/[id]/entries/[entryId]/snapshot", '"cahiers"'],
      ["cookbooks/[id]/pdf", '"cahiers"'],
      ["api/factures/[id]/fichier", '"factures"'],
      ["api/factures/a-traiter/[id]/[page]", "DOCUMENTS"],
      ["api/pdf-preview", '"themes"'],
      ["production/pdf", '"production"'],
      ["recipes/[id]/pdf", '"recettes"'],
      ["recipes/[id]/production", '"production"'],
      ["shopping/[id]/pdf", '"courses"'],
    ];
    for (const [route, module] of FICHIERS) {
      expect(readFileSync(join(APP, route, "route.ts"), "utf8"), route).toMatch(new RegExp(`apiDenied\\("[a-z.]+", ${module}\\)`));
    }
  });

  it("chaque page rangée sous un module est fermée avec lui", () => {
    const dossiers: [string, ModuleCle][] = [
      ["recipes", "recettes"],
      ["favorites", "recettes"],
      ["settings/folders", "recettes"],
      ["settings/categories", "recettes"],
      ["settings/ingredients", "recettes"],
      ["history", "historique"],
      ["cookbooks", "cahiers"],
      ["shopping", "courses"],
      ["production", "production"],
      ["factures", "factures"],
      ["fournisseurs", "fournisseurs"],
      ["produits-vendus", "ventes"],
      ["settings/themes", "themes"],
      ["settings/comptes", "utilisateurs"],
      ["settings/ia", "fournisseurs"],
    ];
    for (const [dossier, m] of dossiers) {
      for (const f of walk(join(APP, dossier)).filter((x) => x.endsWith("page.tsx"))) {
        const adresse = `/${f.slice(APP.length + 1).replace(/\/page\.tsx$/, "").replaceAll(/\[\w+\]/g, "12")}`;
        const besoin = moduleDeLaPage(adresse);
        expect(besoin && besoinCoupe([besoin], modulesEffectifs([m])), adresse).toBe(true);
      }
    }
  });
});

describe("un module coupé refuse, même appelé directement", () => {
  it("l'action d'un sous-module coupé est refusée alors que sa permission reste donnée", async () => {
    couper("factures");
    await avecTousLesDroits(async () => {
      await expect(requireAccess("costs.edit", "factures")).rejects.toThrow(MESSAGE_MODULE);
      await expect(requireAccess("costs.edit", "fournisseurs")).resolves.toBeTruthy();
      await expect(requireAccess("costs.edit", "mercuriales")).resolves.toBeTruthy();
    });
  });

  it("la file « À traiter » marche tant que les factures ou les mercuriales sont là", async () => {
    couper("factures");
    await avecTousLesDroits(async () => expect(await requireAccess("costs.edit", DOCUMENTS)).toBeTruthy());
    couper("factures", "mercuriales");
    await avecTousLesDroits(async () => {
      await expect(requireAccess("costs.edit", DOCUMENTS)).rejects.toThrow(MESSAGE_MODULE);
      await expect(requireModule(DOCUMENTS)).rejects.toThrow(MESSAGE_MODULE);
    });
  });

  it("ajouter un cahier aux courses demande les deux modules", async () => {
    for (const m of ["cahiers", "courses"] as const) {
      couper(m);
      await avecTousLesDroits(async () => await expect(requireAccess("shopping.edit", "courses", "cahiers")).rejects.toThrow(MESSAGE_MODULE));
    }
  });

  it("un fichier d'un module coupé répond « introuvable »", async () => {
    couper("cahiers");
    await avecTousLesDroits(async () => {
      const r = await apiDenied("pdf.export", "cahiers");
      expect(r?.status).toBe(404);
      expect(await r?.json()).toEqual({ error: MESSAGE_MODULE });
      expect(await apiDenied("pdf.export")).toBeNull();
    });
  });

  it("hors de la plateforme, rien n'est coupé", async () => {
    await avecTousLesDroits(async () => {
      await expect(requireAccess("costs.edit", "factures", "ventes")).resolves.toBeTruthy();
      expect(await apiDenied("pdf.export", "cahiers")).toBeNull();
    });
  });
});

describe("site en lecture seule", () => {
  beforeEach(() => void (lecture = "essai"));

  it("ce qui modifie est refusé, ce qui lit reste ouvert", async () => {
    await avecTousLesDroits(async () => {
      for (const p of PERMISSIONS_ECRITURE) await expect(requireAccess(p), p).rejects.toThrow(MESSAGE_LECTURE);
      for (const p of ["read", "costs.view", "pdf.export"] as const) await expect(requireAccess(p), p).resolves.toBeTruthy();
      const r = await apiDenied("costs.edit", "factures");
      expect(r?.status).toBe(403);
      expect(await r?.json()).toEqual({ error: MESSAGE_LECTURE });
    });
  });

  it("chaque permission est rangée : elle modifie, ou elle reste ouverte", () => {
    const ouvertes = ["recipes.view_all", "costs.view", "pdf.export", "accounts.manage", "mcp.manage"];
    expect([...PERMISSIONS_ECRITURE, ...ouvertes].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it("les boutons qui modifient disparaissent, l'export garde ses droits", async () => {
    await avecTousLesDroits(async () => {
      const v = await getViewer();
      expect(viewerPermissions(v)).not.toContain("recipes.edit");
      expect(viewerPermissions(v)).toContain("costs.view");
      expect(roleCan(v, "import.run")).toBe(true);
    });
  });

  it("un module coupé s'explique avant la lecture seule", async () => {
    couper("cahiers");
    await avecTousLesDroits(async () => await expect(requireAccess("cookbooks.edit", "cahiers")).rejects.toThrow(MESSAGE_MODULE));
  });

  it("Claude ne garde que les outils qui lisent", () => {
    const outils = MCP_TOOLS.filter((t) => outilOuvert(t, new Set(), true));
    expect(outils.map((t) => t.name)).toContain("lire_recette");
    expect(outils.map((t) => t.name)).not.toContain("lire_video");
    expect(outils.filter((t) => !t.annotations?.readOnlyHint)).toEqual([]);
  });
});

describe("les prix ne partent plus dans la page", () => {
  it("personne ne voit les prix quand « Fournisseurs » et « Coût de revient » sont coupés, administrateur compris", async () => {
    couper("fournisseurs", "cout");
    await avecTousLesDroits(async () => {
      const v = await getViewer();
      expect(viewerCan(v, "costs.view")).toBe(false);
      expect(viewerCan(v, "costs.edit")).toBe(false);
      expect(viewerCan(v, "recipes.edit")).toBe(true);
      expect(viewerPermissions(v)).not.toContain("costs.view");
      // L'export garde les prix que le client a saisis lui-même.
      expect(roleCan(v, "costs.view")).toBe(true);
    });
  });

  it("ils reviennent dès que le module est rallumé", async () => {
    await avecTousLesDroits(async () => expect(viewerCan(await getViewer(), "costs.view")).toBe(true));
  });
});

describe("la file « À traiter » ne montre que ce que l'offre comprend", () => {
  const sortes = () => recherches.map((q) => (q as { where: { kind: { in: string[] } } }).where.kind.in);

  it("sans les mercuriales, il ne reste que les factures", async () => {
    couper("mercuriales");
    await compterEnAttente();
    await listPendingInvoices();
    await getPendingInvoice(4);
    expect(sortes()).toEqual([["facture"], ["facture"], ["facture"]]);
  });

  it("demander les mercuriales quand elles sont coupées ne rend rien", async () => {
    couper("mercuriales");
    await listPendingInvoices({ kind: "mercuriale" });
    expect(sortes()).toEqual([[]]);
  });

  it("avec les deux, tout est là", async () => {
    await compterEnAttente();
    expect(sortes()).toEqual([["facture", "mercuriale"]]);
  });
});

describe("la passerelle sait quel document est lu", () => {
  const recus: (string | undefined)[] = [];
  let faux: Server;
  const fichier = { data: Buffer.from("%PDF-1.4\n%%EOF\n"), mime: "application/pdf", nom: "doc.pdf" };
  const reglages = { mode: "plateforme", fournisseur: "anthropic", cle: "", modele: "x" } as const;

  beforeAll(async () => {
    faux = createServer((req, res) => {
      recus.push(req.headers["x-recipelog-document"] as string | undefined);
      req.resume().on("end", () => res.writeHead(500, { "Content-Type": "application/json" }).end("{}"));
    });
    await new Promise<void>((ok) => faux.listen(0, "127.0.0.1", ok));
    process.env.RECIPELOG_PASSERELLE_URL = `http://127.0.0.1:${(faux.address() as AddressInfo).port}`;
    process.env.RECIPELOG_PASSERELLE_CLE = "cle";
  });
  afterAll(() => {
    faux.close();
    delete process.env.RECIPELOG_PASSERELLE_URL;
    delete process.env.RECIPELOG_PASSERELLE_CLE;
  });

  it("avec Claude, ChatGPT et Gemini", async () => {
    for (const fournisseur of ["anthropic", "openai", "gemini"] as const) {
      for (const type of ["facture", "mercuriale"] as const) {
        await lireAvecIA(reglages, fichier, type, { articles: [] }, { plateforme: { fournisseur, modele: "x" } });
      }
    }
    expect(recus).toEqual(["facture", "mercuriale", "facture", "mercuriale", "facture", "mercuriale"]);
  });

  it("jamais avec la propre clé du client : l'en-tête ne sort pas de la plateforme", async () => {
    const vus: Headers[] = [];
    const f = (async (_u: string, init: RequestInit) => (vus.push(new Headers(init.headers)), new Response("{}", { status: 500 }))) as unknown as typeof fetch;
    for (const fournisseur of ["openai", "gemini"] as const) {
      await lireAvecIA({ mode: "cle", fournisseur, cle: "k", modele: "x" }, fichier, "facture", { articles: [] }, { fetch: f });
    }
    expect(vus.map((h) => h.has("x-recipelog-document"))).toEqual([false, false]);
  });
});
