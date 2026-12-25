import { beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { echeance, garder, lireDroits, lireId, lister, noterDroits, regler, tour } from "../plateforme/panel/archives.mjs";
import * as modules from "../plateforme/panel/modules.mjs";
import * as ia from "../plateforme/panel/ia.mjs";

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

  it("garde les droits du client et les lui rend", async () => {
    const c = "maison-du-pain";
    await modules.regler(d, { client: c, modules: { cahiers: false }, limites: { recettes: 200 }, offre: "Pro" });
    await ia.reglerQuota(d, { client: c, limite: 12 });
    await ia.reglerFactures(d, { client: c, attente: 5, pages: null, analyse: "ia" });
    await noterDroits(d, c, { max: 5, modules: await modules.oublier(d, c), ia: await ia.oublier(d, c) });
    expect((await modules.resume(d)).clients).toEqual({});
    expect((await ia.resume(d)).clients).toEqual({});
    const droits = await lireDroits(d, ID);
    expect(droits.max).toBe(5);
    await modules.remettre(d, c, droits.modules);
    await ia.remettre(d, c, droits.ia);
    expect(await modules.resume(d)).toMatchObject({ clients: { [c]: { cahiers: false } }, valeurs: { [c]: { recettes: 200 } }, offres: { [c]: "Pro" } });
    expect(await ia.resume(d)).toMatchObject({ clients: { [c]: 12 }, factures: { clients: { [c]: { attente: 5 } } }, analyse: { clients: { [c]: "ia" } } });
    // Archive d'avant (sans droits notés) : le client revient avec les réglages de départ.
    await modules.remettre(d, "autre", undefined);
    await ia.remettre(d, "autre", undefined);
  });
});
