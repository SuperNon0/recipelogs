import { describe, expect, it, vi } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { couperEnDeux, couperTexte, lireAvecHub, type DemandeIA } from "@/lib/ia/hub";
import { photosEnPdf } from "@/lib/photosPdf";
import { getReglagesIA } from "@/lib/ia/reglages";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC", "base64");
const ligne = (produit: string) => ({ produit, unite_prix: "kg", prix_unitaire: 2 });
const ctx = { articles: [] };

async function pdfTexte(pages: number, lignes: number) {
  const pdf = await PDFDocument.create();
  const police = await pdf.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = pdf.addPage([595, 842]);
    for (let i = 0; i < lignes; i++) page.drawText(`Produit ${p + 1}-${i + 1} carton de 5 kg 12,50`, { x: 40, y: 800 - i * 14, size: 10, font: police });
  }
  return Buffer.from(await pdf.save());
}

describe("IA du hub", () => {
  it("est la seule IA de cette version, sans clé", async () => {
    vi.stubEnv("RECIPELOG_AUTH_MODE", "hub");
    expect(await getReglagesIA()).toEqual({ mode: "hub", fournisseur: "anthropic", cle: "", modele: "" });
    vi.unstubAllEnvs();
  });

  it("envoie une photo telle quelle, avec le schéma", async () => {
    const vues: DemandeIA[] = [];
    const r = await lireAvecHub({ data: PNG, mime: "image/png", nom: "f.png" }, "facture", ctx, async (d) => {
      vues.push(d);
      return { ok: true, donnees: { fournisseur: "Ribera", date: "2026-12-30", lignes: [ligne("Fraise")] } };
    });
    expect(r.ok && r.document.fournisseur).toBe("Ribera");
    expect(vues).toHaveLength(1);
    expect(vues[0].images).toEqual([PNG.toString("base64")]);
    expect(vues[0].schema).toBeTruthy();
  });

  it("lit un PDF numérique en texte, par morceaux, et réunit les lignes", async () => {
    const vues: DemandeIA[] = [];
    const r = await lireAvecHub({ data: await pdfTexte(3, 50), mime: "application/pdf", nom: "m.pdf" }, "mercuriale", ctx, async (d) => {
      vues.push(d);
      return { ok: true, donnees: { fournisseur: vues.length === 1 ? "Soframa" : null, total_ht: vues.length === 3 ? 99 : null, lignes: [ligne(`P${vues.length}`)] } };
    });
    expect(vues).toHaveLength(3);
    expect(vues.every((v) => !v.images && v.texte!.includes("carton de 5 kg"))).toBe(true);
    expect(vues[1].consigne).toContain("partie 2");
    expect(r.ok && r.document.fournisseur).toBe("Soframa");
    expect(r.ok && r.document.total).toBe(99);
    expect(r.ok && r.document.lignes.map((l) => l.produit)).toEqual(["P1", "P2", "P3"]);
  });

  it("ne garde rien d'une lecture à moitié, et propose Claude si c'est trop long", async () => {
    let n = 0;
    const r = await lireAvecHub({ data: await pdfTexte(2, 50), mime: "application/pdf", nom: "m.pdf" }, "facture", ctx, async () =>
      ++n === 1 ? { ok: true, donnees: { lignes: [ligne("A")] } } : { ok: false, raison: "incomplete", message: "x" },
    );
    expect(r).toMatchObject({ ok: false, code: "trop_long" });
    expect(!r.ok && r.message).toContain("Claude");
    const long = await lireAvecHub({ data: await pdfTexte(8, 55), mime: "application/pdf", nom: "m.pdf" }, "mercuriale", ctx, async () => { throw new Error("ne doit pas payer"); });
    expect(long).toMatchObject({ ok: false, code: "trop_long" });
  });

  it("recoupe en deux un morceau dont la réponse est coupée, sans perdre ni mélanger une ligne", async () => {
    const lus: string[] = [];
    const r = await lireAvecHub({ data: await pdfTexte(2, 50), mime: "application/pdf", nom: "m.pdf" }, "facture", ctx, async (d) => {
      const n = d.texte!.split("\n").length;
      if (n > 30) return { ok: false, raison: "incomplete" };
      lus.push(d.texte!);
      return { ok: true, donnees: { lignes: d.texte!.split("\n").map(ligne) } };
    });
    expect(lus).toHaveLength(4);
    expect(r.ok && r.document.lignes).toHaveLength(100);
    expect(r.ok && r.document.lignes[0].produit).toContain("Produit 1-1 ");
    expect(r.ok && r.document.lignes[99].produit).toContain("Produit 2-50 ");
  });

  it("coupe deux photos, mais pas une seule, et s'arrête de payer", async () => {
    expect(couperEnDeux({ images: [PNG, PNG] })).toEqual([{ images: [PNG] }, { images: [PNG] }]);
    expect(couperEnDeux({ images: [PNG] })).toBeNull();
    let n = 0;
    const r = await lireAvecHub({ data: await pdfTexte(6, 50), mime: "application/pdf", nom: "m.pdf" }, "mercuriale", ctx, async () => { n++; return { ok: false, raison: "incomplete" }; });
    expect(r).toMatchObject({ ok: false, code: "trop_long" });
    expect(n).toBeLessThanOrEqual(14);
  });

  it("dit clairement le plafond atteint et une panne", async () => {
    const f = { data: PNG, mime: "image/png", nom: "f.png" };
    const plafond = await lireAvecHub(f, "facture", ctx, async () => ({ ok: false, raison: "plafond", message: "Le plafond de dépense de l'IA est atteint pour ce mois." }));
    expect(plafond).toMatchObject({ ok: false, code: "quota_ia" });
    expect(!plafond.ok && plafond.message).toContain("à la main");
    const panne = await lireAvecHub(f, "facture", ctx, async () => { throw new Error("ECONNREFUSED"); });
    expect(panne).toMatchObject({ ok: false, code: "injoignable" });
  });

  it("coupe le texte sans perdre une ligne", () => {
    const pages = [30, 40, 130].map((n, p) => ({ page: p + 1, texte: Array.from({ length: n }, (_, i) => `${p}.${i}`).join("\n") }));
    const m = couperTexte(pages, 60);
    expect(m.every((t) => t.split("\n").length <= 60)).toBe(true);
    expect(m.join("\n")).toBe(pages.map((p) => p.texte).join("\n"));
  });
});

/** Demande pdftoppm (paquet poppler-utils), posé par deploy/hub/installer.sh. */
import { execFileSync } from "node:child_process";
const poppler = (() => { try { execFileSync("pdftoppm", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();
describe.skipIf(!poppler)("IA du hub : PDF scanné", () => {
  it("envoie les pages en photos JPEG, deux par deux", async () => {
    const pdf = await photosEnPdf([1, 2, 3].map(() => ({ bytes: PNG, type: "image/png" })));
    const vues: DemandeIA[] = [];
    const r = await lireAvecHub({ data: pdf, mime: "application/pdf", nom: "s.pdf" }, "facture", ctx, async (d) => { vues.push(d); return { ok: true, donnees: { lignes: [ligne("A")] } }; });
    expect(r.ok).toBe(true);
    expect(vues.map((v) => v.images!.length)).toEqual([2, 1]);
    expect(Buffer.from(vues[0].images![0], "base64").subarray(0, 3).toString("hex")).toBe("ffd8ff");
  });
});
