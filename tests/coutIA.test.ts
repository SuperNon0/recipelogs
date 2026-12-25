import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

// Le coût des lectures par IA : ratées comprises, prix daté, et rien n'est relayé pour un
// client dont l'offre ne comprend pas le module.
const donnees = mkdtempSync(join(tmpdir(), "cout-ia-"));
const dossier = join(donnees, "ia");
let amont: Server;
let passerelle: Server;
let adresse = "";
let suite: "fini" | "trop-long" | "coupe" = "fini";
let appels = 0;
const mois = new Date().toISOString().slice(0, 7);
const usage = (c: string) => JSON.parse(readFileSync(join(dossier, "usage", `${c}.json`), "utf8"))[mois];

beforeAll(async () => {
  mkdirSync(dossier, { recursive: true });
  amont = createServer((_req, res) => {
    appels += 1;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "{" }] } }], usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 100_000 } })}\n\n`);
    setTimeout(() => {
      if (suite === "coupe") return res.destroy();
      res.end(`data: ${JSON.stringify({ candidates: [{ finishReason: suite === "fini" ? "STOP" : "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 200_000 } })}\n\n`);
    }, 20);
  });
  await new Promise<void>((r) => amont.listen(0, "127.0.0.1", () => r()));
  process.env.IA_DIR = dossier;
  process.env.IA_GEMINI_URL = `http://127.0.0.1:${(amont.address() as AddressInfo).port}`;
  writeFileSync(join(dossier, "cle.json"), JSON.stringify({ fournisseur: "gemini", modele: "m", cle: "AIza-test", prix: { entree: 1, sortie: 5 } }));
  const { relayerAutre } = await import("../plateforme/passerelle/ia.mjs");
  passerelle = createServer((req, res) => relayerAutre(String(req.headers["x-client"]), req, res, "gemini", "m", true));
  await new Promise<void>((r) => passerelle.listen(0, "127.0.0.1", () => r()));
  adresse = `http://127.0.0.1:${(passerelle.address() as AddressInfo).port}`;
});
afterAll(() => {
  amont?.close();
  passerelle?.close();
});

const lire = async (client: string, entetes: Record<string, string> = {}) => {
  const r = await fetch(adresse, { method: "POST", headers: { "x-client": client, ...entetes }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Lis" }] }] }) });
  return { statut: r.status, texte: await r.text().catch(() => "coupé") };
};

describe("coût des lectures par IA", () => {
  it("note une lecture ratée à part, sans la compter au client", async () => {
    suite = "fini";
    await lire("maison");
    expect(usage("maison")).toMatchObject({ lectures: 1, cout: 2 });
    suite = "trop-long";
    await lire("maison");
    suite = "coupe";
    await lire("maison");
    await new Promise((r) => setTimeout(r, 50));
    // 2 $ pour la lecture finie ; ratées : 2 $ (trop longue) + 1,50 $ (coupée en route).
    expect(usage("maison")).toMatchObject({ lectures: 1, cout: 2, ratees: 2, coutRate: 3.5 });
    const { resume } = await import("../plateforme/panel/ia.mjs");
    const u = (await resume(donnees)).usage as Record<string, { mois: object }>;
    expect(u.maison.mois).toMatchObject({ lectures: 1, ratees: 2, cout: 5.5 });
  });

  it("ne relaie rien quand le module est coupé", async () => {
    suite = "fini";
    writeFileSync(join(dossier, "modules.json"), JSON.stringify({ clients: { sans: { fournisseurs: false }, factures: { mercuriales: false } } }));
    const avant = appels;
    const r = await lire("sans");
    expect(r.statut).toBe(403);
    expect(JSON.parse(r.texte)).toMatchObject({ error: "module" });
    expect((await lire("factures", { "x-recipelog-document": "mercuriale" })).statut).toBe(403);
    expect(appels).toBe(avant);
    expect((await lire("factures", { "x-recipelog-document": "facture" })).statut).toBe(200);
    // Une appli d'avant, qui ne dit pas ce qu'elle lit : un seul des deux modules suffit.
    expect((await lire("factures")).statut).toBe(200);
    const { quota } = await import("../plateforme/passerelle/ia.mjs");
    expect(await quota("sans")).toMatchObject({ disponible: false, limite: 0 });
  });

  it("change de prix à la date prévue", async () => {
    const { prixDuJour } = await import("../plateforme/passerelle/ia.mjs");
    const prix = { entree: 0.75, sortie: 3.75, ensuite: { des: "2027-01-01", entree: 1.5, sortie: 7.5 } };
    expect(prixDuJour(prix, "2026-12-31")).toEqual({ entree: 0.75, sortie: 3.75 });
    expect(prixDuJour(prix, "2027-01-01")).toEqual({ entree: 1.5, sortie: 7.5 });
    expect(prixDuJour({ entree: 1, sortie: 2, ensuite: null }, "2030-01-01")).toEqual({ entree: 1, sortie: 2 });
    expect(prixDuJour(null)).toBeNull();
  });

  it("ajoute le changement de prix connu à une IA déjà réglée, sauf si le prix a été corrigé", async () => {
    const { completerPrix, IA_PROPOSEES } = await import("../plateforme/panel/ia.mjs");
    const d = mkdtempSync(join(tmpdir(), "prix-ia-"));
    mkdirSync(join(d, "ia"));
    const f = join(d, "ia", "cle.json");
    const conseil = IA_PROPOSEES.gemini.modeles[0].prix as { entree: number; sortie: number; ensuite?: object };
    const base = { fournisseur: "gemini", modele: "gemini-3.8-flash", cle: "AIza-test" };
    writeFileSync(f, JSON.stringify({ ...base, prix: { entree: conseil.entree, sortie: conseil.sortie } }));
    expect(await completerPrix(d)).toBe(true);
    expect(JSON.parse(readFileSync(f, "utf8"))).toMatchObject({ cle: "AIza-test", prix: conseil });
    for (const prix of [{ entree: 1, sortie: 3.75 }, { entree: conseil.entree, sortie: conseil.sortie, ensuite: null }]) {
      writeFileSync(f, JSON.stringify({ ...base, prix }));
      expect(await completerPrix(d)).toBe(false);
    }
  });
});
