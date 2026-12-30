import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { RACCOURCIS, machineParDefaut, normaliser, problemes, type Machine } from "./programmes";

/** Raccourcis de la cuisson manuelle : les 4 de base, puis ceux ajoutés dans Paramètres → CookLog. */
const CLE = "cooklog.raccourcis";
export const RACCOURCIS_MAX = 12;

export type Raccourci = { nom: string; machine: Machine };

export const raccourcisDeBase = (): Raccourci[] =>
  RACCOURCIS.map((r) => ({ nom: r.nom, machine: normaliser({ ...machineParDefaut("manuel"), ...r.machine }) }));

export async function raccourcisPerso(): Promise<Raccourci[]> {
  const s = await prisma.setting.findUnique({ where: { key: CLE } });
  return Array.isArray(s?.value) ? (s.value as unknown as Raccourci[]) : [];
}

export async function tousLesRaccourcis(): Promise<Raccourci[]> {
  return [...raccourcisDeBase(), ...(await raccourcisPerso())];
}

/** Vérifie et enregistre les raccourcis perso ; renvoie le premier problème en français, sinon null. */
export async function enregistrerRaccourcis(liste: Raccourci[]): Promise<string | null> {
  if (liste.length > RACCOURCIS_MAX) return `${RACCOURCIS_MAX} raccourcis au plus.`;
  const propres: Raccourci[] = [];
  for (const r of liste) {
    const nom = String(r.nom ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!nom) return "Chaque raccourci a besoin d'un nom.";
    const m = normaliser({ ...machineParDefaut("manuel"), ...r.machine, program: "manuel" });
    const pb = problemes(m)[0];
    if (pb) return `« ${nom} » : ${pb}`;
    propres.push({ nom, machine: m });
  }
  await prisma.setting.upsert({ where: { key: CLE }, update: { value: propres as unknown as Prisma.InputJsonValue }, create: { key: CLE, value: propres as unknown as Prisma.InputJsonValue } });
  return null;
}
