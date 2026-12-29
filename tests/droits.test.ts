import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as droits from "../plateforme/panel/droits.mjs";
import { FORMULES } from "../plateforme/panel/vente.mjs";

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
    expect(await droits.preparer(d, clients, { noe: null, maison: 8, petit: 1 }, { offres: FORMULES })).toEqual({ nouveaux: ["noe", "maison", "petit"] });
    expect(await droits.aPreparer(d, clients)).toBe(false);

    const { clients: f } = await droits.resume(d);
    // CookLog (robot cuiseur) n'est dans aucune formule : il se donne client par client.
    expect(sans(f.noe.modules)).toEqual(["cooklog"]);
    expect(f.noe).toMatchObject({ limites: { mcpCle: true } });
    // Chacun suit la formule du même nom que son offre, sinon « Complet » ; le reste devient des exceptions.
    expect(f.noe).toMatchObject({ formule: "complet", offre: "Complet", plus: [], moins: [], ajustes: { mcpCle: true } });
    expect(f.maison).toMatchObject({ formule: "equipe", moins: ["cahiers", "ia"], ajustes: { recettes: 200, comptes: 8, lectures: 0 } });
    expect(sans(f.maison.modules)).toEqual(["cooklog", "cahiers", "ia"]);
    expect(f.maison).toMatchObject({ limites: { recettes: 200, marquePdf: true, comptes: 8, lectures: 0, facturesAttente: 5 }, offre: "Équipe" });
    expect(sans(f.petit.modules)).toEqual(["imports", "cooklog", "mcp"]);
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
    expect(sans(f.modules)).toEqual(["cooklog"]);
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

describe("formules et exceptions", () => {
  const essentiel = { id: "essentiel", nom: "Essentiel", modules: ["recettes", "cahiers", "fournisseurs"], limites: { comptes: 3, recettes: 200 } };
  const poser = (client: string, modules: string[], limites: object) => droits.regler(d, { client, formule: "essentiel", modules, limites }, { offres: [essentiel] });

  it("note ce que le client a de différent", async () => {
    const { apres } = await poser("maison", ["recettes", "fournisseurs", "commandes"], { comptes: 5 });
    expect(apres).toMatchObject({ formule: "essentiel", offre: "Essentiel", plus: ["commandes"], moins: ["cahiers"], ajustes: { comptes: 5, recettes: null } });
    await expect(droits.regler(d, { client: "maison", formule: "partie", modules: [], limites: {} }, { offres: [essentiel] })).rejects.toThrow(/n'existe plus/);
  });

  it("une formule changée est suivie, sans toucher aux exceptions", async () => {
    await poser("maison", ["recettes", "fournisseurs", "commandes"], { comptes: 5 });
    await poser("petit", essentiel.modules, essentiel.limites);
    await droits.regler(d, { client: "libre", formule: null, modules: ["recettes"], limites: {} }, { offres: [essentiel] });
    const neuve = { ...essentiel, modules: ["recettes", "cahiers", "factures", "fournisseurs"], limites: { comptes: 4, recettes: 300 } };
    const avant = lire("droits.json");
    const vus = await droits.suivreFormules(d, { offres: [neuve] }, { apercu: true });
    expect(lire("droits.json")).toEqual(avant);
    expect(vus).toEqual([
      { client: "maison", formule: "Essentiel", differences: { ajoutes: "Factures" } },
      { client: "petit", formule: "Essentiel", differences: { ajoutes: "Factures", limites: "Comptes au plus : 4, Recettes au plus : 300" } },
    ]);
    expect(await droits.suivreFormules(d, { offres: [neuve] })).toEqual(vus);
    const { clients: f } = await droits.resume(d);
    expect(f.maison).toMatchObject({ modules: ["recettes", "fournisseurs", "factures", "commandes"], limites: { comptes: 5 } });
    expect(f.maison.limites).not.toHaveProperty("recettes");
    expect(f.petit).toMatchObject({ modules: neuve.modules.sort((a, b) => droits.CLES.indexOf(a) - droits.CLES.indexOf(b)), limites: neuve.limites });
    expect(f.libre.modules).toEqual(["recettes"]);
    expect(await droits.clientsDe(d, "essentiel")).toEqual(["maison", "petit"]);
    expect(await droits.suivreFormules(d, { offres: [neuve] })).toEqual([]);
  });
});

describe("options, facture du mois et historique", () => {
  const solo = { id: "solo", nom: "Solo", prix: 20, modules: ["recettes", "cahiers"], limites: { comptes: 1, lectures: 30 } };
  const options = [
    { id: "claude", nom: "Claude", prix: 8, modules: ["mcp"], ajoute: {} },
    { id: "lectures", nom: "50 lectures", prix: 5, modules: ["ia"], ajoute: { lectures: 50 } },
    { id: "compte", nom: "Un compte", prix: null, modules: ["utilisateurs"], ajoute: { comptes: 1 } },
  ];
  const vente: { offres: object[]; options: object[] } = { offres: [solo], options };
  const poser = (corps: object, v = vente) => droits.regler(d, { client: "maison", formule: "solo", modules: solo.modules, limites: solo.limites, ...corps }, v, { qui: "noe@exemple.fr" });

  it("les options s'ajoutent à ce qu'il a, sans devenir des exceptions", async () => {
    const { apres } = await poser({ options: [{ id: "lectures", nb: 2 }, { id: "claude", nb: 5 }, { id: "compte", nb: 2 }] });
    // La formule n'a pas la lecture par IA : ses 30 lectures ne comptent pas. Un module ne s'ajoute qu'une fois.
    expect(apres).toMatchObject({ plus: [], moins: [], ajustes: {}, limites: { comptes: 3, lectures: 100 }, sansOptions: { modules: solo.modules, limites: solo.limites } });
    expect(apres.modules).toEqual(expect.arrayContaining(["recettes", "cahiers", "utilisateurs", "ia", "mcp"]));
    expect(apres.options.map((o: { nom: string; nb: number }) => [o.nom, o.nb])).toEqual([["Claude", 1], ["50 lectures", 2], ["Un compte", 2]]);
    expect((await droits.resume(d, vente)).clients.maison.facture).toEqual({ total: 38, manque: ["Un compte"], etat: "client" });
    // Une demande qui n'en parle pas les garde ; une option inconnue est refusée.
    expect((await poser({})).apres.options).toEqual(apres.options);
    await expect(poser({ options: [{ id: "partie" }] })).rejects.toThrow(/n'existe plus/);
    await expect(poser({ prixConvenu: -1 })).rejects.toThrow(/Prix convenu/);
  });

  it("s'ajoute au nombre par défaut, et laisse illimité ce qui l'est", async () => {
    ecrire("reglages.json", { defaut: 12 });
    const { apres } = await poser({ formule: null, modules: ["fournisseurs", "factures", "ia", "utilisateurs"], limites: {}, options: [{ id: "lectures", nb: 1 }, { id: "compte", nb: 1 }] });
    expect(apres.limites).toEqual({ lectures: 62 });
    // Le nombre par défaut change : le client suit.
    ecrire("reglages.json", { defaut: 20 });
    expect(await droits.suivreFormules(d, vente)).toEqual([{ client: "maison", formule: null, differences: { limites: "Lectures par mois : 70" } }]);
  });

  it("garde une ligne par changement : formule, option, prix, essai", async () => {
    await poser({ prixConvenu: 15 });
    await poser({ prixConvenu: 15 });
    await poser({ prixConvenu: 15, options: [{ id: "claude" }], modules: ["recettes"] });
    // Un prix qui change ne touche pas ce qu'il a, mais ce qu'il doit.
    const cher = { offres: [solo], options: options.map((o) => (o.id === "claude" ? { ...o, prix: 10 } : o)) };
    expect(await droits.suivreFormules(d, cher, { qui: "noe@exemple.fr" })).toEqual([]);
    await droits.noterEssais(d, { maison: { essaiFin: "2027-01-01", lecture: "essai" } }, cher);
    const h = (await droits.ficheDe(d, "maison")).historique;
    expect(h.map((l: Record<string, unknown>) => [l.etat, l.offre, l.options, l.exceptions, l.mois, l.qui])).toEqual([
      ["client", "Solo", [], "", 15, "noe@exemple.fr"],
      ["client", "Solo", ["Claude"], "sans Cahiers de recettes", 23, "noe@exemple.fr"],
      ["client", "Solo", ["Claude"], "sans Cahiers de recettes", 25, "noe@exemple.fr"],
      ["lecture", "Solo", ["Claude"], "sans Cahiers de recettes", 25, null],
    ]);
    // Un prix convenu ne suit pas le client dans une autre formule.
    expect((await poser({ formule: null, limites: {} }, cher)).apres).not.toHaveProperty("prixConvenu");
  });

  it("commence l'historique des clients d'avant à la date de leur fiche", async () => {
    ecrire("droits.json", { v: 1, connus: droits.CLES, clients: { maison: { ...solo, formule: "solo", offre: "Solo", plus: [], moins: [], ajustes: {}, depuis: "2026-12-01T10:00:00.000Z" } } });
    expect(await droits.aPreparer(d, [])).toBe(true);
    await droits.preparer(d, [], {}, vente);
    expect((await droits.ficheDe(d, "maison")).historique).toEqual([{ depuis: "2026-12-01T10:00:00.000Z", qui: null, etat: "client", offre: "Solo", options: [], exceptions: "", mois: 20, manque: [] }]);
    expect(await droits.aPreparer(d, [])).toBe(false);
  });

  it("la passerelle les annonce au site, et la ligne de commande règle le total", async () => {
    await poser({ options: [{ id: "compte", nb: 2 }] });
    const { m } = await passerelle();
    expect(await m.modulesPour("maison")).toMatchObject({ offre: "Solo", options: [{ nom: "Un compte", nb: 2 }], limites: { comptes: 3 } });
    await m.changerFiche("maison", { limites: { comptes: 6 }, modules: { mcp: true } });
    expect(await droits.ficheDe(d, "maison")).toMatchObject({ limites: { comptes: 6 }, ajustes: { comptes: 4 }, plus: ["mcp"], sansOptions: { limites: { comptes: 4 } } });
    await droits.suivreFormules(d, vente);
    expect((await droits.ficheDe(d, "maison")).limites.comptes).toBe(6);
  });
});

describe("fin d'essai et lecture seule", () => {
  it("se note une fois, survit à un changement de formule, et la passerelle le dit", async () => {
    await droits.preparer(d, []);
    const f = { client: "maison", formule: null, modules: droits.CLES, limites: { lectures: 10 }, depart: "exemples" };
    await droits.regler(d, f);
    ecrire("cle.json", { fournisseur: "gemini", modele: "g", cle: "AIza" });
    const { m, ia } = await passerelle();
    expect(await m.modulesPour("maison")).toMatchObject({ lecture: null, essaiFin: null, depart: "exemples" });
    const fini = { maison: { essaiFin: "2026-12-20", lecture: "essai" }, inconnu: { essaiFin: "2026-12-20", lecture: "essai" } };
    expect(await droits.noterEssais(d, fini)).toEqual(["maison"]);
    const avant = lire("droits.json");
    expect(await droits.noterEssais(d, fini)).toEqual([]);
    expect(lire("droits.json")).toEqual(avant);
    await droits.regler(d, { ...f, depart: undefined, modules: ["cahiers", "ia", "fournisseurs", "factures"] });
    expect(await m.modulesPour("maison")).toMatchObject({ lecture: "essai", essaiFin: "2026-12-20", depart: "exemples" });
    // Plus de lecture par IA.
    expect(await ia.quota("maison")).toMatchObject({ disponible: false, limite: 0 });
    await droits.noterEssais(d, { maison: { essaiFin: null, lecture: null } });
    expect(await m.modulesPour("maison")).toMatchObject({ lecture: null, essaiFin: null });
    expect(await ia.quota("maison")).toMatchObject({ disponible: true, limite: 10 });
  });
});

describe("enregistrer une fiche", () => {
  const f = { client: "maison", modules: ["mcp", "cahiers"], limites: { cahiers: 3, marquePdf: false, lectures: 0, recettes: 0, mcpCle: true, comptes: null } };

  it("tout passe, dans l'ordre et sans ce qui ne limite rien", async () => {
    const { avant, apres } = await droits.regler(d, f);
    expect(avant).toBeNull();
    expect(apres).toMatchObject({ modules: ["cahiers", "mcp"], limites: { cahiers: 3, lectures: 0, mcpCle: true }, formule: null, offre: null, plus: [], moins: [], ajustes: {} });
    const suite = await droits.regler(d, { client: "maison", modules: ["cahiers", "courses"], limites: { lectures: 5 } });
    expect(droits.differences(suite.avant, suite.apres)).toEqual({
      ajoutes: "Listes de courses",
      retires: "Claude",
      limites: "Cahiers au plus : sans limite, Lectures par mois : 5, Clé secrète : non",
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
      [{ formule: 12 }, /formule/],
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
    await droits.regler(d, { client: "maison", modules: ["fournisseurs", "factures", "ia"], limites: { comptes: 2, lectures: 7, facturesPages: 3 } });
    ecrire("reglages.json", { defaut: 30, factures: { defaut: { attente: 9, pages: 10 } }, clients: { maison: 1 }, analyse: { defaut: "aucun" } });
    ecrire("cle.json", { fournisseur: "gemini", modele: "g", cle: "AIza" });
    const { m, ia } = await passerelle();
    const r = await m.modulesPour("maison");
    expect(r).toMatchObject({ compris: ["fournisseurs", "factures", "ia"], connus: droits.CLES, limites: { comptes: 2, lectures: 7, facturesPages: 3 } });
    expect(r.coupes).toContain("cahiers");
    expect(r.coupes).not.toContain("factures");
    expect(await ia.quota("maison")).toMatchObject({ disponible: true, limite: 7, analyse: "ia", factures: { attente: 9, pages: 3 } });
    // Sans lecture par IA dans sa fiche : rien n'est relayé.
    await droits.regler(d, { client: "maison", modules: ["fournisseurs", "factures", "mcp"], limites: { lectures: 7 } });
    expect(await ia.quota("maison")).toMatchObject({ disponible: false, limite: 0, analyse: "mcp" });
  });

  it("change la fiche depuis la ligne de commande", async () => {
    const pro = { id: "pro", nom: "Pro", modules: ["cahiers", "mcp"], limites: { comptes: 2 } };
    await droits.regler(d, { client: "maison", formule: "pro", ...pro }, { offres: [pro] });
    const { m } = await passerelle();
    expect(await m.changerFiche("maison", { modules: { mcp: false }, limites: { comptes: null, mcpCle: true } })).toBe(true);
    expect(await droits.ficheDe(d, "maison")).toMatchObject({ modules: ["cahiers"], limites: { mcpCle: true }, offre: "Pro", moins: ["mcp"], ajustes: { comptes: null, mcpCle: true } });
    // Remis comme dans sa formule : ce n'est plus une exception.
    await m.changerFiche("maison", { modules: { mcp: true } });
    expect(await droits.ficheDe(d, "maison")).toMatchObject({ plus: [], moins: [] });
    expect(await m.changerFiche("inconnu", { limites: { comptes: 2 } })).toBe(false);
  });

  it("garde ce que chaque site annonce, pour le panel", async () => {
    const { m } = await passerelle();
    await m.noterAnnonce("maison", { "x-recipelog-modules": "cahiers,ia,<b>", "x-recipelog-version": "V3.0.227", "x-recipelog-sait": "lecture" });
    // Un site d'avant n'annonce rien : pas de fichier.
    await m.noterAnnonce("vieux", {});
    expect(existsSync(join(d, "ia", "sites", "vieux.json"))).toBe(false);
    expect((await droits.resume(d)).sites).toMatchObject({ maison: { version: "V3.0.227", modules: ["cahiers", "ia"], sait: ["lecture"] } });
  });
});
