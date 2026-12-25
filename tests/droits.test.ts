import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODULE_CLES } from "@/lib/modules";

/** La fiche de droits : lue sur la passerelle, gardée dans la base, relue si la plateforme ne répond plus. */

const base = new Map<string, unknown>();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => (base.has(where.key) ? { key: where.key, value: base.get(where.key) } : null),
      upsert: async ({ where, update }: { where: { key: string }; update: { value: unknown } }) => void base.set(where.key, structuredClone(update.value)),
    },
  },
}));

let reponses: Record<string, unknown> = {};
let demandes: { url: string; entetes: Headers }[] = [];

/** Un site qui vient de démarrer : rien en mémoire. */
async function siteNeuf() {
  vi.resetModules();
  return import("@/lib/droits");
}

beforeEach(() => {
  base.clear();
  demandes = [];
  reponses = {};
  process.env.RECIPELOG_PASSERELLE_URL = "http://passerelle:8000/";
  process.env.RECIPELOG_PASSERELLE_CLE = "cle";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const chemin = new URL(url).pathname;
    demandes.push({ url: chemin, entetes: new Headers(init.headers) });
    if (!(chemin in reponses)) throw new Error("injoignable");
    return new Response(JSON.stringify(reponses[chemin]), { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["RECIPELOG_PASSERELLE_URL", "RECIPELOG_PASSERELLE_CLE", "RECIPELOG_MCP", "RECIPELOG_MCP_CLE"]) delete process.env[k];
});

describe("fiche de droits", () => {
  it("hors de la plateforme, tout est allumé et rien n'est demandé", async () => {
    delete process.env.RECIPELOG_PASSERELLE_URL;
    const d = await (await siteNeuf()).droits();
    expect([...d.off]).toEqual([]);
    expect(d.cleMcp).toBe(true);
    expect(demandes).toEqual([]);
  });

  it("ne garde que ce qui est compris, et annonce les modules du site", async () => {
    reponses["/v1/modules"] = { compris: ["fournisseurs", "factures", "mcp"], connus: MODULE_CLES, limites: { recettes: 50 } };
    const { droits } = await siteNeuf();
    const [d] = await Promise.all([droits(), droits(), droits()]);
    expect(d.off.has("factures")).toBe(false);
    expect(d.off.has("cahiers")).toBe(true);
    expect(d.off.has("ia")).toBe(true);
    expect(d.limites).toEqual({ recettes: 50 });
    // Claude est compris, mais pas l'ancienne clé secrète.
    expect(d.off.has("mcp")).toBe(false);
    expect(d.cleMcp).toBe(false);
    expect(demandes).toHaveLength(1);
    expect(demandes[0].entetes.get("x-recipelog-modules")).toBe(MODULE_CLES.join(","));
    expect(demandes[0].entetes.get("x-recipelog-version")).toMatch(/^V\d/);
    expect(demandes[0].entetes.get("x-recipelog-sait")).toBe("lecture");
  });

  it("dit le nom de la formule, la fin de l'essai et la lecture seule, même si la plateforme tombe ensuite", async () => {
    reponses["/v1/modules"] = { compris: ["recettes"], connus: MODULE_CLES, limites: {}, offre: "Essai", essaiFin: "2027-01-12", lecture: "essai", depart: "exemples", options: [{ nom: "Claude", nb: 1 }, { nom: "50 lectures", nb: 2 }] };
    const attendu = { offre: "Essai", options: [{ nom: "Claude", nb: 1 }, { nom: "50 lectures", nb: 2 }], essaiFin: "2027-01-12", lecture: "essai", depart: "exemples" };
    const site = await siteNeuf();
    expect(await site.droits()).toMatchObject(attendu);
    expect(await site.lectureSeule()).toBe(true);
    reponses = {};
    expect(await (await siteNeuf()).droits()).toMatchObject(attendu);
  });

  it("une réponse bizarre ne met jamais le site en lecture seule", async () => {
    reponses["/v1/modules"] = { compris: ["recettes"], connus: MODULE_CLES, limites: {}, offre: " ", essaiFin: "bientôt", lecture: true, depart: "tout", options: [{ nom: " " }, null, { nom: "Un compte", nb: "3" }] };
    expect(await (await siteNeuf()).droits()).toMatchObject({ offre: null, options: [{ nom: "Un compte", nb: 1 }], essaiFin: null, lecture: null, depart: null });
  });

  it("Claude suit la fiche, plus le réglage écrit dans l'instance", async () => {
    process.env.RECIPELOG_MCP = "0";
    process.env.RECIPELOG_MCP_CLE = "0";
    reponses["/v1/modules"] = { compris: ["mcp"], connus: MODULE_CLES, limites: { mcpCle: true } };
    const d = await (await siteNeuf()).droits();
    expect(d.off.has("mcp")).toBe(false);
    expect(d.cleMcp).toBe(true);
  });

  it("si la plateforme tombe et que le site redémarre, il garde les mêmes modules", async () => {
    reponses["/v1/modules"] = { compris: ["cahiers"], connus: MODULE_CLES, limites: { cahiers: 3 } };
    const avant = await (await siteNeuf()).droits();
    reponses = {};
    const apres = await (await siteNeuf()).droits();
    expect(apres).toEqual(avant);
    expect(apres.off.has("courses")).toBe(true);
    expect(apres.limites).toEqual({ cahiers: 3 });
  });

  it("jamais rien reçu et plateforme injoignable : rien n'est coupé par erreur", async () => {
    expect([...(await (await siteNeuf()).droits()).off]).toEqual([]);
  });

  it("plateforme qui ne connaît pas encore les recettes en option : le client garde ce qu'il avait", async () => {
    const neufs = ["recettes", "variantes", "labo", "historique", "cout"];
    const connus = MODULE_CLES.filter((m) => !neufs.includes(m));
    reponses["/v1/modules"] = { compris: ["fournisseurs", "cahiers"], connus, limites: {} };
    expect((await (await siteNeuf()).droits()).off.has("cout")).toBe(false);
    reponses["/v1/modules"] = { compris: ["cahiers"], connus, limites: {} };
    const { off } = await (await siteNeuf()).droits();
    // Pas de fournisseurs, donc pas de coût de revient jusqu'ici : ça ne change pas.
    expect(neufs.filter((m) => off.has(m as never))).toEqual(["cout"]);
    reponses["/v1/modules"] = { coupes: ["fournisseurs"], limites: {} };
    const ancienne = await (await siteNeuf()).droits();
    expect(neufs.filter((m) => ancienne.off.has(m as never))).toEqual(["cout"]);
  });

  it("ancienne plateforme : ce qui est coupé, l'analyse des documents et les imports", async () => {
    reponses["/v1/modules"] = { coupes: ["cahiers", "import-json"], limites: {} };
    reponses["/v1/ia/quota"] = { analyse: "ia" };
    const d = await (await siteNeuf()).droits();
    expect([...d.off].sort()).toEqual(["cahiers", "mcp"]);
    expect(d.cleMcp).toBe(true);
    reponses["/v1/modules"] = { coupes: ["import-json", "import-video", "import-recipekeeper"], limites: {} };
    reponses["/v1/ia/quota"] = { analyse: "mcp" };
    expect([...(await (await siteNeuf()).droits()).off].sort()).toEqual(["ia", "imports"]);
  });
});
