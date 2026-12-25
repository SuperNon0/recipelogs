import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as droits from "../plateforme/panel/droits.mjs";

// La fiche de droits de chaque client : écrite par le panel (droits.mjs), lue par la passerelle (modules.mjs).
let d = "";
const ecrire = (f: string, j: object) => writeFileSync(join(d, "ia", f), JSON.stringify(j));
const lire = (f: string) => JSON.parse(readFileSync(join(d, "ia", f), "utf8"));
const sans = (modules: string[]) => droits.CLES.filter((k: string) => !modules.includes(k));

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), "droits-"));
  mkdirSync(join(d, "ia"));
});
afterAll(() => vi.unstubAllEnvs());

/** La passerelle, sur le même dossier. */
async function passerelle() {
  vi.stubEnv("IA_DIR", join(d, "ia"));
  vi.resetModules();
  return { m: await import("../plateforme/passerelle/modules.mjs"), ia: await import("../plateforme/passerelle/ia.mjs") };
}

describe("reprise des réglages d'avant", () => {
  const clients = [
    { nom: "noe", mcp: true, mcpCle: true },
    { nom: "maison", mcp: true, mcpCle: false },
    { nom: "petit", mcp: false, mcpCle: false },
  ];
  const avant = () => {
    ecrire("modules.json", {
      clients: { maison: { cahiers: false, "import-json": false }, petit: { "import-json": false, "import-video": false, "import-recipekeeper": false } },
      limites: { maison: { recettes: 200, marquePdf: true } },
      offres: { maison: "Équipe" },
    });
    ecrire("reglages.json", { defaut: 30, clients: { maison: 0, petit: 12 }, factures: { clients: { maison: { attente: 5 } } }, analyse: { defaut: "les-deux", clients: { maison: "mcp" } } });
  };

  it("fait une fiche à chacun, sans rien changer à ce qu'il a", async () => {
    avant();
    // Avant la reprise, la passerelle lit encore les anciens fichiers.
    const p = await passerelle();
    expect(await p.m.modulesPour("maison")).toEqual({ coupes: ["cahiers", "import-json"], limites: { recettes: 200, marquePdf: true } });
    expect(await p.m.comptesPour("maison")).toBeNull();
    const quotas = await Promise.all(["noe", "maison", "petit"].map((c) => p.ia.quota(c)));

    expect(await droits.aPreparer(d, clients)).toBe(true);
    expect(await droits.preparer(d, clients, { noe: null, maison: 8, petit: 1 })).toEqual({ nouveaux: ["noe", "maison", "petit"] });
    expect(await droits.aPreparer(d, clients)).toBe(false);

    const { clients: f } = await droits.resume(d);
    expect(sans(f.noe.modules)).toEqual([]);
    expect(f.noe).toMatchObject({ limites: { mcpCle: true }, offre: null });
    expect(sans(f.maison.modules)).toEqual(["cahiers", "ia"]);
    expect(f.maison).toMatchObject({ limites: { recettes: 200, marquePdf: true, comptes: 8, lectures: 0, facturesAttente: 5 }, offre: "Équipe" });
    expect(sans(f.petit.modules)).toEqual(["imports", "mcp"]);
    expect(f.petit.limites).toEqual({ comptes: 1, lectures: 12 });

    // Même réponse qu'avant pour l'IA, sauf « petit » : son accès de Claude était coupé dans son instance.
    const apres = await Promise.all(["noe", "maison", "petit"].map((c) => p.ia.quota(c)));
    expect(apres).toEqual([quotas[0], quotas[1], { ...quotas[2], analyse: "ia" }]);
    expect(await p.m.comptesPour("maison")).toEqual({ max: 8 });
  });

  it("ne relit plus jamais les anciens fichiers", async () => {
    avant();
    await droits.preparer(d, [clients[0]]);
    // « maison » a été supprimé puis recréé en ligne de commande : il ne retrouve pas ses vieux réglages.
    await droits.preparer(d, clients.slice(0, 2), { maison: 3 });
    const f = (await droits.ficheDe(d, "maison"))!;
    expect(sans(f.modules)).toEqual([]);
    expect(f.limites).toEqual({ comptes: 3 });
  });

  it("un client créé en ligne de commande a tout, et le plafond noté dans Authentik, en attendant sa fiche", async () => {
    await droits.preparer(d, [clients[0]]);
    const { m } = await passerelle();
    expect(await m.modulesPour("tout-neuf")).toMatchObject({ compris: droits.CLES, coupes: [] });
    expect(await m.comptesPour("tout-neuf")).toBeNull();
  });
});

describe("nouveaux modules", () => {
  const fiches = [{ cle: "recettes", avant: "*" }, { cle: "cahiers" }, { cle: "fournisseurs" }, { cle: "cout", avant: "fournisseurs" }, { cle: "marge", avant: "cout" }, { cle: "caisse" }];
  const connus = ["cahiers", "fournisseurs"];

  it("un morceau détaché reste à ceux qui l'avaient, un vrai nouveau module reste éteint", () => {
    expect(droits.suivre(["fournisseurs"], connus, fiches)).toEqual(["recettes", "fournisseurs", "cout", "marge"]);
    expect(droits.suivre(["cahiers"], connus, fiches)).toEqual(["recettes", "cahiers"]);
  });

  it("un morceau coupé à la main après coup n'est pas rendu", () => {
    expect(droits.suivre(["fournisseurs"], [...connus, "recettes", "cout"], fiches)).toEqual(["fournisseurs"]);
  });
});

describe("enregistrer une fiche", () => {
  const f = { client: "maison", modules: ["mcp", "cahiers"], limites: { cahiers: 3, marquePdf: false, lectures: 0, recettes: 0, mcpCle: true, comptes: null }, offre: " Pro " };

  it("tout passe, dans l'ordre et sans ce qui ne limite rien", async () => {
    const { avant, apres } = await droits.regler(d, f);
    expect(avant).toBeNull();
    expect(apres).toMatchObject({ modules: ["cahiers", "mcp"], limites: { cahiers: 3, lectures: 0, mcpCle: true }, offre: "Pro" });
    const suite = await droits.regler(d, { client: "maison", modules: ["cahiers", "courses"], limites: { lectures: 5 }, offre: null });
    expect(droits.differences(suite.avant, suite.apres)).toEqual({
      ajoutes: "Listes de courses",
      retires: "Claude",
      limites: "Cahiers au plus : sans limite, Lectures par mois : 5, Clé secrète : non",
      offre: "aucune",
    });
  });

  it("ou rien ne passe", async () => {
    await droits.regler(d, f);
    const avant = lire("droits.json");
    for (const [faux, message] of [
      [{ modules: ["cahiers", "inconnu"] }, /Module inconnu : inconnu/],
      [{ limites: { cahiers: 1, comptes: -1 } }, /Comptes au plus/],
      [{ limites: { facturesPages: 21 } }, /Pages par facture/],
      [{ limites: { autre: 1 } }, /Limite inconnue/],
      [{ client: "../maison" }, /Client inconnu/],
      [{ offre: 12 }, /Offre/],
    ] as [object, RegExp][]) await expect(droits.regler(d, { ...f, ...faux })).rejects.toThrow(message);
    expect(lire("droits.json")).toEqual(avant);
  });

  it("deux enregistrements en même temps ne se perdent pas", async () => {
    await Promise.all(["un", "deux", "trois"].map((client) => droits.regler(d, { ...f, client })));
    expect(Object.keys(lire("droits.json").clients).sort()).toEqual(["deux", "trois", "un"]);
  });
});

describe("la passerelle lit la fiche", () => {
  it("donne ce qui est compris, et ce qui est coupé pour les applis d'avant", async () => {
    await droits.preparer(d, []);
    await droits.regler(d, { client: "maison", modules: ["fournisseurs", "factures", "ia"], limites: { comptes: 2, lectures: 7, facturesPages: 3 }, offre: null });
    ecrire("reglages.json", { defaut: 30, factures: { defaut: { attente: 9, pages: 10 } }, clients: { maison: 1 }, analyse: { defaut: "aucun" } });
    ecrire("cle.json", { fournisseur: "gemini", modele: "g", cle: "AIza" });
    const { m, ia } = await passerelle();
    const r = await m.modulesPour("maison");
    expect(r).toMatchObject({ compris: ["fournisseurs", "factures", "ia"], connus: droits.CLES, limites: { comptes: 2, lectures: 7, facturesPages: 3 } });
    expect(r.coupes).toContain("cahiers");
    expect(r.coupes).not.toContain("factures");
    expect(await ia.quota("maison")).toMatchObject({ disponible: true, limite: 7, analyse: "ia", factures: { attente: 9, pages: 3 } });
    // Sans lecture par IA dans sa fiche : rien n'est relayé.
    await droits.regler(d, { client: "maison", modules: ["fournisseurs", "factures", "mcp"], limites: { lectures: 7 }, offre: null });
    expect(await ia.quota("maison")).toMatchObject({ disponible: false, limite: 0, analyse: "mcp" });
  });

  it("change la fiche depuis la ligne de commande", async () => {
    await droits.regler(d, { client: "maison", modules: ["cahiers", "mcp"], limites: { comptes: 2 }, offre: "Pro" });
    const { m } = await passerelle();
    expect(await m.changerFiche("maison", { modules: { mcp: false }, limites: { comptes: null, mcpCle: true } })).toBe(true);
    expect(await droits.ficheDe(d, "maison")).toMatchObject({ modules: ["cahiers"], limites: { mcpCle: true }, offre: "Pro" });
    expect(await m.changerFiche("inconnu", { limites: { comptes: 2 } })).toBe(false);
  });

  it("garde ce que chaque site annonce, pour le panel", async () => {
    const { m } = await passerelle();
    await m.noterAnnonce("maison", { "x-recipelog-modules": "cahiers,ia,<b>", "x-recipelog-version": "V3.0.227" });
    // Un site d'avant n'annonce rien : pas de fichier.
    await m.noterAnnonce("vieux", {});
    expect(existsSync(join(d, "ia", "sites", "vieux.json"))).toBe(false);
    expect((await droits.resume(d)).sites).toMatchObject({ maison: { version: "V3.0.227", modules: ["cahiers", "ia"] } });
  });
});
