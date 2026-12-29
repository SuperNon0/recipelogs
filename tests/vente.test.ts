import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vente from "../plateforme/panel/vente.mjs";
import { CLES } from "../plateforme/panel/droits.mjs";

const opts = { domaine: "recipelog.cc", cssUrl: "https://admin.recipelog.cc/panel.css" };

describe("vente : réglages", () => {
  it("part de prix d'exemple, tout à compléter, en brouillon", async () => {
    const v = await vente.lire(mkdtempSync(join(tmpdir(), "vente-")));
    expect(v.publie).toBe(false);
    expect(v.offres.filter((o: { visible: boolean }) => o.visible).map((o: { nom: string }) => o.nom)).toEqual(["Essentiel", "Équipe", "Sur mesure"]);
    expect(v.essaiFormule).toBe("essai");
    expect(vente.manques(v)).toContain("le SIREN");
  });

  it("enregistre et contrôle les textes légaux, sans toucher aux formules", async () => {
    const d = mkdtempSync(join(tmpdir(), "vente-"));
    const v = await vente.regler(d, {
      identite: { nom: " Noé Martin ", statut: "EI", siren: "123456789", adresse: "1 rue des Fleurs, 30000 Nîmes", email: "contact@recipelog.cc", telephone: "06", ville: "Nîmes" },
      tva: "franchise",
      essai: "14",
      annuel: 2,
      offres: [],
      enVigueur: "2026-12-01",
      publie: true,
    });
    expect(v.identite.nom).toBe("Noé Martin");
    expect(v.offres).toEqual(vente.FORMULES);
    expect(v.manques).toEqual([]);
    expect(JSON.parse(readFileSync(join(d, "vente", "vente.json"), "utf8")).essai).toBe(14);
    expect(() => vente.nettoyer({ ...v, identite: { email: "pas-un-mail" } })).toThrow(/e-mail/);
    expect(() => vente.nettoyer({ ...v, identite: { siren: "abc" } })).toThrow(/SIREN/);
    expect(() => vente.nettoyer({ ...v, tva: "x" })).toThrow(/TVA/);
  });

  it("ajoute, change, déplace et retire une formule", async () => {
    const d = mkdtempSync(join(tmpdir(), "vente-"));
    const solo = { nom: "Été solo", prix: "19.5", texte: "", modules: ["mcp", "cahiers", "cahiers"], limites: { recettes: 200, comptes: 1, cahiers: null, marquePdf: true }, essai: true };
    const voulu = await vente.avecFormule(d, solo);
    expect((await vente.lire(d)).offres).toHaveLength(vente.FORMULES.length); // rien d'enregistré
    await vente.enregistrerFormules(d, voulu);
    let v = await vente.lire(d);
    expect(v.offres.at(-1)).toEqual({ id: "ete-solo", nom: "Été solo", prix: 19.5, texte: "", visible: false, modules: ["cahiers", "mcp"], limites: { recettes: 200, comptes: 1, marquePdf: true } });
    expect(v.essaiFormule).toBe("ete-solo");
    // Un autre nom : même formule, ses clients la suivent toujours.
    v = await vente.enregistrerFormules(d, await vente.avecFormule(d, { ...solo, id: "ete-solo", nom: "Solo", visible: true, essai: false }));
    expect(v.offres.at(-1)).toMatchObject({ id: "ete-solo", nom: "Solo", visible: true });
    expect(v.essaiFormule).toBe("essai");
    v = await vente.monterFormule(d, "ete-solo");
    expect(v.offres.at(-2)!.id).toBe("ete-solo");
    for (const [faux, message] of [
      [{ nom: "" }, /nom/],
      [{ nom: "Équipe" }, /existe déjà/],
      [{ id: "partie" }, /n'existe plus/],
      [{ modules: ["inconnu"] }, /Module inconnu/],
      [{ limites: { cahiers: -1 } }, /Cahiers au plus/],
    ] as [object, RegExp][]) await expect(vente.avecFormule(d, { ...solo, ...faux })).rejects.toThrow(message);
    expect((await vente.retirerFormule(d, "ete-solo")).offres).toEqual(vente.FORMULES);
  });

  it("comprend les offres d'avant les fiches de droits", async () => {
    const d = mkdtempSync(join(tmpdir(), "vente-"));
    mkdirSync(join(d, "vente"));
    const offres = [
      { nom: "Essentiel", prix: 29, utilisateurs: 3, lectures: 30, mcp: false, texte: "", modules: { coupes: ["cahiers", "import-json", "import-video", "import-recipekeeper"], limites: { recettes: 200 } } },
      { nom: "Main", prix: 19, utilisateurs: 1, lectures: 0, mcp: true, texte: "" },
      { nom: "Sur mesure", prix: null, utilisateurs: 0, lectures: 0, mcp: true, texte: "" },
    ];
    writeFileSync(join(d, "vente", "vente.json"), JSON.stringify({ offres }));
    const v = await vente.lire(d);
    const sans = (o: { modules: string[] }) => CLES.filter((k: string) => !o.modules.includes(k));
    // Celles d'avant restent montrées ; les nouvelles formules arrivent cachées.
    expect(v.offres.map((o: { id: string; visible: boolean }) => [o.id, o.visible])).toEqual([["essentiel", true], ["main", true], ["sur-mesure", true], ["recettes", false], ["achats", false], ["complet", false], ["essai", false]]);
    // CookLog (robot cuiseur) est arrivé après : dans aucune formule d'avant.
    expect(v.offres.slice(0, 3).map(sans)).toEqual([["imports", "cooklog", "cahiers", "mcp"], ["cooklog", "ia"], ["cooklog"]]);
    expect(v.offres.slice(0, 3).map((o: { limites: object }) => o.limites)).toEqual([{ recettes: 200, comptes: 3, lectures: 30 }, { comptes: 1 }, {}]);
    expect(v.offres[0]).not.toHaveProperty("utilisateurs");
    const h = vente.page("tarifs", v, opts);
    for (const t of ["Jusqu&#39;à 3 utilisateurs", "30 lectures de factures par IA par mois", "Saisie des factures à la main", "Lectures de factures par IA selon le besoin", "Claude branché sur votre RecipeLog"]) expect(h).toContain(t);
  });
});

describe("vente : options en plus d'une formule", () => {
  it("ajoute, change et retire une option, sans rien perdre des formules ni des textes", async () => {
    const d = mkdtempSync(join(tmpdir(), "vente-"));
    const cent = { nom: "100 lectures de plus", prix: 9, texte: "", modules: ["ia"], ajoute: { lectures: 100, comptes: 0 } };
    await vente.enregistrerFormules(d, await vente.avecOption(d, cent));
    let v = await vente.lire(d);
    expect(v.options.at(-1)).toEqual({ id: "100-lectures-de-plus", nom: cent.nom, prix: 9, texte: "", visible: false, modules: ["ia"], ajoute: { lectures: 100 } });
    expect(v.offres).toEqual(vente.FORMULES);
    await vente.regler(d, { ...v, essai: 14 });
    v = await vente.lire(d);
    expect(v.options).toHaveLength(vente.OPTIONS.length + 1);
    for (const [faux, message] of [
      [{ nom: "Claude" }, /existe déjà/],
      [{ modules: [], ajoute: {} }, /ce qu'elle apporte/],
      [{ ajoute: { mcpCle: true } }, /ne s'ajoute pas/],
      [{ ajoute: { lectures: -3 } }, /lectures par mois/],
      [{ prix: null, visible: true }, /prix/],
      [{ id: "partie" }, /n'existe plus/],
    ] as [object, RegExp][]) await expect(vente.avecOption(d, { ...cent, ...faux })).rejects.toThrow(message);
    expect((await vente.retirerOption(d, "claude")).options.map((o: { id: string }) => o.id)).not.toContain("claude");
  });
});

describe("vente : pages publiques", () => {
  const recettes = { id: "r", nom: "Solo", prix: 9, texte: "", visible: true, modules: ["recettes", "production", "ventes", "themes"], limites: { recettes: 1500 } };
  const achats = { id: "a", nom: "Achats", prix: 19, texte: "", visible: true, modules: ["fournisseurs", "factures", "commandes", "ia", "utilisateurs"], limites: { comptes: 3, lectures: 30 } };

  it("écrit chaque formule à partir de ses modules, avec ou sans recettes", () => {
    // « Produits vendus » a besoin du coût de revient, qui n'y est pas : pas annoncé.
    expect(vente.pointsForts(recettes)).toEqual(["Un compte", expect.stringMatching(/^Jusqu'à 1.500 recettes$/), "Production", "Sauvegarde chaque nuit, mises à jour et support compris"]);
    expect(vente.pointsForts(achats).slice(0, 3)).toEqual(["Jusqu'à 3 utilisateurs", "Fournisseurs, factures et commandes fournisseurs", "30 lectures de factures par IA par mois"]);
    const h = vente.page("tarifs", { ...vente.PAR_DEFAUT, offres: [recettes, achats, { ...achats, id: "c", nom: "Cachée", visible: false }] }, opts)!;
    expect(h).not.toContain("Cachée");
    expect(h).toContain("Thèmes PDF personnalisés");
    expect(h).not.toContain("Mercuriales");
    expect(vente.page("tarifs", { ...vente.PAR_DEFAUT, offres: [achats] }, opts)).not.toContain("Comparer");
  });

  it("donne à la vitrine les formules montrées, une fois publié", () => {
    const v = { ...vente.PAR_DEFAUT, offres: [recettes, { ...achats, visible: false }] };
    expect(vente.offresPubliques(v)).toEqual({ publie: false, essai: 30, annuel: 2, tva: "franchise", offres: [], options: [] });
    expect(vente.offresPubliques({ ...v, publie: true }).offres).toEqual([{ nom: "Solo", prix: 9, texte: "", points: vente.pointsForts(recettes) }]);
    // Une option se montre quand elle a un prix et qu'on l'a voulu.
    const options = [{ ...vente.OPTIONS[0], prix: 8, visible: true }, { ...vente.OPTIONS[1], visible: true }, { ...vente.OPTIONS[2], prix: 4 }];
    expect(vente.offresPubliques({ ...v, publie: true, options }).options).toEqual([{ nom: "Claude", prix: 8, texte: vente.OPTIONS[0].texte }]);
    expect(vente.page("tarifs", { ...v, options }, opts)).toContain("<b>Claude</b> : 8 € / mois.");
    expect(vente.page("tarifs", v, opts)).not.toContain("En plus, avec");
  });

  it("affiche « à compléter » et le bandeau brouillon tant que rien n'est rempli", () => {
    const h = vente.page("mentions-legales", vente.PAR_DEFAUT, opts);
    expect(h).toContain("<mark>à compléter</mark>");
    expect(h).toContain("Brouillon");
    expect(h).toContain('name="robots" content="noindex"');
    expect(h).toContain("Cloudflare, Inc.");
    expect(vente.page("inconnue", vente.PAR_DEFAUT, opts)).toBeNull();
  });

  it("remplit les textes, échappe et retire le bandeau une fois publié", () => {
    const v = { ...vente.PAR_DEFAUT, publie: true, identite: { ...vente.PAR_DEFAUT.identite, nom: "<b>Noé</b>", siren: "123456789", ville: "Nîmes" } };
    const m = vente.page("mentions-legales", v, opts);
    expect(m).toContain("&lt;b&gt;Noé&lt;/b&gt;");
    expect(m).not.toContain("Brouillon");
    expect(m).toContain("293 B");
    expect(vente.page("cgv", v, opts)).toContain("tribunaux de Nîmes");
    const t = vente.page("tarifs", v, opts);
    expect(t).toContain("29 €");
    expect(t).toContain("Sur devis");
    expect(t).toContain("Essai gratuit de 30 jours");
    const s = vente.page("sous-traitance", { ...v, identite: { ...v.identite, sauvegardesExternes: "OVH SAS" } }, opts);
    expect(s).toContain("OVH SAS");
  });

  it("nomme l'IA choisie dans le panel dans les textes légaux, ou aucune", () => {
    const ia = { societe: "OpenAI Ireland Limited", pays: "Irlande et États-Unis" };
    for (const nom of ["cgv", "confidentialite", "sous-traitance"]) {
      expect(vente.page(nom, { ...vente.PAR_DEFAUT, ia }, opts)).toContain(ia.societe);
      expect(vente.page(nom, vente.PAR_DEFAUT, opts)).not.toMatch(/OpenAI|Anthropic|undefined/);
    }
  });
});
