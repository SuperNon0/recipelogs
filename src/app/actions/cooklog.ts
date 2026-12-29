"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/auth/guard";
import { ErreurAffichable, enClair } from "@/lib/actionResult";
import { prisma } from "@/lib/prisma";
import { DROITS, DROITS_DE_BASE, type Droit } from "@/lib/cooklog/robot";
import {
  HORS_LIGNE_S,
  TYPES,
  accepterLiaison,
  blocageLancement,
  creerOrdre,
  refuserLiaison,
  suiviOrdre,
  type ChargeOrdre,
  type EtatRobot,
  type TypeOrdre,
} from "@/lib/cooklog/ordres";
import { enregistrerRaccourcis, type Raccourci } from "@/lib/cooklog/raccourcis";
import { restaurerAvantRobot } from "@/lib/cooklog/donnees";
import { dossierCooklog } from "@/lib/cooklog/dossier";

/* Toutes ces actions demandent « Relier et piloter le robot CookLog » et le module CookLog. */
const garde = () => requireAccess("cooklog.manage", "cooklog");

export type RobotVu = {
  id: number;
  nom: string;
  modele: string | null;
  version: string | null;
  droits: Droit[];
  enLigne: boolean;
  vu: string | null;
  etat: EtatRobot | null;
  /** Pourquoi « Lancer » est impossible maintenant (null : possible). */
  blocage: string | null;
};

async function robotsVus(): Promise<RobotVu[]> {
  const liste = await prisma.cooklogRobot.findMany({ where: { revokedAt: null }, orderBy: { id: "asc" } });
  return liste.map((r) => ({
    id: r.id,
    nom: r.name,
    modele: r.model,
    version: r.appVersion,
    droits: DROITS.filter((d) => r.rights.includes(d)),
    enLigne: !!r.statusAt && Date.now() - r.statusAt.getTime() < HORS_LIGNE_S * 1000,
    vu: (r.lastSeenAt ?? r.statusAt)?.toISOString() ?? null,
    etat: (r.status as EtatRobot | null) ?? null,
    blocage: blocageLancement(r),
  }));
}

/** Robots reliés et leur dernier état (la télécommande le relit toutes les quelques secondes). */
export async function robotsCooklog(): Promise<RobotVu[]> {
  await garde();
  return robotsVus();
}

export async function accepterRobot(code: string, nom: string) {
  return enClair(async () => {
    await garde();
    const r = await accepterLiaison(code, nom);
    if (!r) throw new ErreurAffichable("Ce code a expiré ou a déjà servi : demandes-en un nouveau sur le robot.");
    revalidatePath("/settings/cooklog");
    return { ok: true as const, id: r.id, droits: DROITS_DE_BASE };
  });
}

export async function refuserRobot(code: string) {
  await garde();
  await refuserLiaison(code);
}

export async function changerDroitsRobot(id: number, droits: string[]) {
  return enClair(async () => {
    await garde();
    const propres = DROITS.filter((d) => droits.includes(d));
    const r = await prisma.cooklogRobot.updateMany({ where: { id, revokedAt: null }, data: { rights: propres } });
    if (!r.count) throw new ErreurAffichable("Robot introuvable.");
    // Plus le droit « piloter » : les ordres en attente sont abandonnés.
    if (!propres.includes("piloter")) {
      await prisma.cooklogCommand.updateMany({ where: { robotId: id, doneAt: null }, data: { doneAt: new Date(), result: "annule", message: "Droit « piloter » retiré." } });
    }
    revalidatePath("/settings/cooklog");
    return { ok: true as const };
  });
}

export async function renommerRobot(id: number, nom: string) {
  return enClair(async () => {
    await garde();
    const n = nom.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!n) throw new ErreurAffichable("Donne un nom au robot.");
    await prisma.cooklogRobot.updateMany({ where: { id }, data: { name: n } });
    revalidatePath("/settings/cooklog");
    return { ok: true as const };
  });
}

/** Coupe le robot : sa clé ne marche plus, il faudra le relier de nouveau. */
export async function couperRobot(id: number) {
  await garde();
  await prisma.cooklogRobot.deleteMany({ where: { id } });
  revalidatePath("/settings/cooklog");
}

/** Envoie un ordre au robot (contrat §6). Le robot revérifie toujours ses sécurités lui-même. */
export async function envoyerOrdre(robotId: number, type: string, charge: ChargeOrdre = {}) {
  return enClair(async () => {
    await garde();
    if (!(TYPES as readonly string[]).includes(type)) throw new ErreurAffichable("Ordre inconnu.");
    const t = type as TypeOrdre;
    const robot = await prisma.cooklogRobot.findFirst({ where: { id: robotId, revokedAt: null } });
    if (!robot) throw new ErreurAffichable("Robot introuvable.");
    if (!robot.rights.includes("piloter")) throw new ErreurAffichable("Ce robot n'a pas le droit « piloter » : coche-le dans Réglages → CookLog.");
    if (t === "lancer" || t === "reprendre") {
      const b = blocageLancement(robot);
      if (b) throw new ErreurAffichable(b);
    }
    if (charge.recette != null) {
      const dossier = await dossierCooklog();
      const r = await prisma.recipe.findUnique({ where: { id: charge.recette }, select: { folderId: true } });
      if (!r || r.folderId !== dossier) throw new ErreurAffichable("Seules les recettes du dossier CookLog vont sur le robot.");
    }
    try {
      const c = await creerOrdre(robot.id, t, {
        ...(charge.recette != null ? { recette: Number(charge.recette) } : {}),
        ...(charge.etape ? { etape: String(charge.etape).slice(0, 12) } : {}),
        ...(charge.multiplier != null ? { multiplier: Number(charge.multiplier) } : {}),
        ...(charge.machine ? { machine: charge.machine } : {}),
      });
      return { ok: true as const, id: c.id };
    } catch (e) {
      throw new ErreurAffichable(e instanceof Error ? e.message : "Ordre refusé.");
    }
  });
}

/** Où en est un ordre envoyé (pour afficher « reçu », « lancé », « refusé : couvercle ouvert »…). */
export async function suiviDeLOrdre(id: number) {
  await garde();
  const c = await prisma.cooklogCommand.findUnique({ where: { id } });
  return c ? suiviOrdre(c) : null;
}

export async function enregistrerRaccourcisCooklog(liste: Raccourci[]) {
  return enClair(async () => {
    await garde();
    const pb = await enregistrerRaccourcis(Array.isArray(liste) ? liste : []);
    if (pb) throw new ErreurAffichable(pb);
    revalidatePath("/settings/cooklog");
    return { ok: true as const };
  });
}

/** Remet une recette comme avant la dernière modification faite sur le robot. */
export async function restaurerVersionAvantRobot(recipeId: number) {
  return enClair(async () => {
    await requireAccess("recipes.edit", "cooklog");
    if (!(await restaurerAvantRobot(recipeId))) throw new ErreurAffichable("Aucune version d'avant le robot à remettre.");
    revalidatePath(`/recipes/${recipeId}`);
    return { ok: true as const };
  });
}
