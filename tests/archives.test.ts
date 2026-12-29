import { beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { echeance, garder, lireDroits, lireId, lister, noterDroits, regler, tour } from "../plateforme/panel/archives.mjs";
import * as droits from "../plateforme/panel/droits.mjs";

// Archives des clients supprimés : jamais effacées sans une notification 7 jours avant.
const JOUR = 86400000;
let d = "";
const creer = (id: string) => {
  mkdirSync(join(d, "archives", id, "sauvegardes", "20261201-030000"), { recursive: true });
  for (const f of ["base.dump", "fichiers.tar.gz"]) writeFileSync(join(d, "archives", id, f), "x".repeat(100));
};
const supprimeLe = new Date(2026, 5, 1, 10, 0, 0).getTime();
const ID = "maison-du-pain-20260601-100000";

beforeEach(() => {
  d = mkdtempSync(join(tmpdir(), "archives-"));
  creer(ID);
});

/** Fait tourner le ménage chaque nuit de `de` à `a` (en jours après la suppression). */
async function nuits(de: number, a: number) {
  const vus: string[] = [];
  for (let j = de; j <= a; j++) {
    const r = await tour(
      d,
      {
        prevenir: async () => void vus.push(`prévenu ${j}`),
        effacer: async (x: { id: string }) => {
          vus.push(`effacé ${j}`);
          rmSync(join(d, "archives", x.id), { recursive: true });
          return { ok: true };
        },
      },
      supprimeLe + j * JOUR,
    );
    expect(r.prevenues.length + r.effacees.length).toBeLessThanOrEqual(1);
  }
  return vus;
}

describe("archives des clients supprimés", () => {
  it("lit le nom et la date, et ignore le reste", async () => {
    expect(lireId(ID)).toMatchObject({ nom: "maison-du-pain" });
    for (const x of ["reglages.json", "maison", "../instances", "maison-20261", ""]) expect(lireId(x)).toBeNull();
    mkdirSync(join(d, "archives", "autre chose"));
    const l = await lister(d, supprimeLe);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ nom: "maison-du-pain", complete: true, sauvegardes: 1, prevenu: false });
  });

  it("prévient 7 jours avant, puis efface à 6 mois", async () => {
    expect(await nuits(0, 200)).toEqual(["prévenu 173", "effacé 180"]);
    expect(existsSync(join(d, "archives", ID))).toBe(false);
  });

  it("laisse toujours 7 jours après la notification, même si la durée est raccourcie", async () => {
    await regler(d, { jours: 30 });
    expect(await nuits(100, 120)).toEqual(["prévenu 100", "effacé 107"]);
  });

  it("rallonger la durée annule l'ancienne notification", async () => {
    await regler(d, { jours: 30 });
    expect(await nuits(23, 25)).toEqual(["prévenu 23"]);
    await regler(d, { jours: 90 });
    expect(await nuits(26, 95)).toEqual(["prévenu 83", "effacé 90"]);
  });

  it("« garder plus longtemps » repousse de 30 jours et prévient de nouveau", async () => {
    await regler(d, { jours: 30 });
    const avant = Date.parse((await lister(d))[0].effaceLe);
    await garder(d, ID);
    expect(Date.parse((await lister(d))[0].effaceLe) - avant).toBeGreaterThanOrEqual(30 * JOUR - 1000);
    await expect(garder(d, "inconnu-20260601-100000")).rejects.toThrow(/introuvable/);
    await expect(regler(d, { jours: 3650 })).rejects.toThrow(/Durée/);
  });

  it("n'annonce jamais une date passée", () => {
    const e = echeance(new Date(supprimeLe), {}, 30, supprimeLe + 300 * JOUR);
    expect(e).toMatchObject({ prevenu: false, aPrevenir: true });
    expect(e.date.getTime()).toBe(supprimeLe + 307 * JOUR);
  });

  it("garde la fiche de droits du client et la lui rend", async () => {
    const c = "maison-du-pain";
    await droits.preparer(d, []);
    const pro = { id: "pro", nom: "Pro", modules: ["cahiers", "ia"], limites: { recettes: 200 } };
    await droits.regler(d, { client: c, formule: "pro", modules: ["cahiers", "ia", "fournisseurs", "factures"], limites: { recettes: 200, comptes: 5, lectures: 0 } }, { offres: [pro] });
    await noterDroits(d, c, { fiche: await droits.oublier(d, c) });
    expect(await droits.ficheDe(d, c)).toBeNull();
    await droits.remettre(d, c, await lireDroits(d, ID), { offres: [pro] });
    const eu = { modules: ["cahiers", "fournisseurs", "factures", "ia"], limites: { recettes: 200, comptes: 5, lectures: 0 } };
    expect(await droits.ficheDe(d, c)).toMatchObject({ ...eu, offre: "Pro", plus: ["fournisseurs", "factures"], ajustes: { comptes: 5, lectures: 0 } });
    // Sa formule n'existe plus : il garde ce qu'il avait, à la carte.
    await droits.remettre(d, c, await lireDroits(d, ID), { offres: [], options: [] });
    expect(await droits.ficheDe(d, c)).toMatchObject({ ...eu, formule: null, offre: null });
  });

  it("client supprimé avant que les recettes soient une option : il revient avec", async () => {
    await droits.remettre(d, "avant", { fiche: { modules: ["fournisseurs", "courses"], connus: droits.ANCIENS, limites: { recettes: 50 }, offre: null } });
    const f = (await droits.ficheDe(d, "avant"))!;
    expect(f.modules).toEqual(["recettes", "variantes", "labo", "historique", "courses", "cout", "fournisseurs"]);
    expect(f.limites).toEqual({ recettes: 50 });
  });

  it("comprend une archive d'avant les fiches de droits", async () => {
    await droits.remettre(d, "avant", {
      max: 5,
      modules: { clients: { cahiers: false }, limites: { recettes: 200 }, offres: "Pro" },
      ia: { quota: 12, factures: { attente: 5 }, analyse: "ia" },
      mcp: true,
      mcpCle: false,
    });
    const f = (await droits.ficheDe(d, "avant"))!;
    expect(f).toMatchObject({ limites: { recettes: 200, comptes: 5, lectures: 12, facturesAttente: 5 } });
    expect(f.limites).not.toHaveProperty("mcpCle");
    expect(droits.CLES.filter((k: string) => !f.modules.includes(k))).toEqual(["cooklog", "cahiers", "mcp"]);
    // Encore plus vieille, sans rien de noté : tout est compris, comme avant.
    await droits.remettre(d, "tres-avant", {});
    // (tout ce qui existait alors : pas CookLog, arrivé après)
    expect((await droits.ficheDe(d, "tres-avant"))!.modules).toEqual(droits.CLES.filter((k: string) => k !== "cooklog"));
  });
});
