"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireVisibleRecipe } from "@/lib/auth/visibility";
import { verifierRecettes } from "@/lib/limites";
import { htmlToPlainText } from "@/lib/stepsText";
import { copyRecipe } from "@/lib/recipeCopy";
import { blocsAvecReglages, texteDesEtapes } from "@/lib/cooklog/programmes";
import { requireAccess } from "@/lib/auth/guard";
import { ErreurAffichable, enClair } from "@/lib/actionResult";
import { prisma } from "@/lib/prisma";
import { DROITS, DROITS_DE_BASE, type Droit } from "@/lib/cooklog/robot";
import {
  HORS_LIGNE_S,
  TYPES,
  accepterLiaison,
  blocageGestion,
  blocageLancement,
  estGestion,
  creerOrdre,
  refuserLiaison,
  suiviOrdre,
  type ChargeOrdre,
  type EtatRobot,
  type TypeOrdre,
} from "@/lib/cooklog/ordres";
import { enregistrerRaccourcis, type Raccourci } from "@/lib/cooklog/raccourcis";
import { EcritureRefusee, creerDepuisRobot, restaurerAvantRobot } from "@/lib/cooklog/donnees";
import { recetteDepuisSchema } from "@/lib/cooklog/importLien";
import { chercherRecettesMC, recetteMCEnLigne } from "@/lib/cooklog/monsieurCuisine";
import { extractUrl, readPage } from "@/lib/videoImport";
import { dossierCooklog } from "@/lib/cooklog/dossier";

/* Toutes ces actions demandent « Relier et piloter le robot CookLog » et le module CookLog. */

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
  /** Pourquoi redémarrer ou mettre à jour est impossible maintenant (null : possible). */
  gestion: string | null;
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
    gestion: blocageGestion(r),
  }));
}

/** Robots reliés et leur dernier état (la télécommande le relit toutes les quelques secondes). */
export async function robotsCooklog(): Promise<RobotVu[]> {
  await requireAccess("cooklog.manage", "cooklog");
  return robotsVus();
}

export async function accepterRobot(code: string, nom: string) {
  return enClair(async () => {
    await requireAccess("cooklog.manage", "cooklog");
    const r = await accepterLiaison(code, nom);
    if (!r) throw new ErreurAffichable("Ce code a expiré ou a déjà servi : demandes-en un nouveau sur le robot.");
    revalidatePath("/settings/cooklog");
    return { ok: true as const, id: r.id, droits: DROITS_DE_BASE };
  });
}

export async function refuserRobot(code: string) {
  await requireAccess("cooklog.manage", "cooklog");
  await refuserLiaison(code);
}

export async function changerDroitsRobot(id: number, droits: string[]) {
  return enClair(async () => {
    await requireAccess("cooklog.manage", "cooklog");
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
    await requireAccess("cooklog.manage", "cooklog");
    const n = nom.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!n) throw new ErreurAffichable("Donne un nom au robot.");
    await prisma.cooklogRobot.updateMany({ where: { id }, data: { name: n } });
    revalidatePath("/settings/cooklog");
    return { ok: true as const };
  });
}

/** Coupe le robot : sa clé ne marche plus, il faudra le relier de nouveau. */
export async function couperRobot(id: number) {
  await requireAccess("cooklog.manage", "cooklog");
  await prisma.cooklogRobot.deleteMany({ where: { id } });
  revalidatePath("/settings/cooklog");
}

/** Envoie un ordre au robot (contrat §6). Le robot revérifie toujours ses sécurités lui-même. */
export async function envoyerOrdre(robotId: number, type: string, charge: ChargeOrdre = {}) {
  return enClair(async () => {
    await requireAccess("cooklog.manage", "cooklog");
    if (!(TYPES as readonly string[]).includes(type)) throw new ErreurAffichable("Ordre inconnu.");
    const t = type as TypeOrdre;
    const robot = await prisma.cooklogRobot.findFirst({ where: { id: robotId, revokedAt: null } });
    if (!robot) throw new ErreurAffichable("Robot introuvable.");
    if (!robot.rights.includes("piloter")) throw new ErreurAffichable("Ce robot n'a pas le droit « piloter » : coche-le dans Paramètres → CookLog.");
    if (t === "lancer" || t === "reprendre") {
      const b = blocageLancement(robot);
      if (b) throw new ErreurAffichable(b);
    }
    if (estGestion(t)) {
      const b = blocageGestion(robot);
      if (b) throw new ErreurAffichable(b);
      if (Object.keys(charge).length) throw new ErreurAffichable("Cet ordre ne prend rien d'autre.");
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
  await requireAccess("cooklog.manage", "cooklog");
  const c = await prisma.cooklogCommand.findUnique({ where: { id } });
  return c ? suiviOrdre(c) : null;
}

export async function enregistrerRaccourcisCooklog(liste: Raccourci[]) {
  return enClair(async () => {
    await requireAccess("cooklog.manage", "cooklog");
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

/**
 * « Faire une version CookLog » : copie la recette dans le dossier CookLog, ses étapes en blocs,
 * avec les réglages du robot trouvés dans le texte (« 7 min / 90 °C / vit. 2 »). La recette
 * d'origine ne change pas. On arrive sur l'éditeur pour vérifier.
 */
export async function versionCooklog(recipeId: number) {
  return enClair(async () => {
    await requireAccess("recipes.edit", "cooklog");
    await requireVisibleRecipe(recipeId);
    const dossier = await dossierCooklog();
    const source = await prisma.recipe.findUnique({ where: { id: recipeId }, select: { name: true, folderId: true, stepsBlock: { select: { content: true } } } });
    if (!source || dossier == null) throw new ErreurAffichable("Recette introuvable.");
    if (source.folderId === dossier) throw new ErreurAffichable("C'est déjà une recette CookLog.");
    await verifierRecettes();
    const id = await copyRecipe(recipeId, `${source.name} (CookLog)`.slice(0, 200));
    const blocs = blocsAvecReglages(htmlToPlainText(source.stepsBlock?.content ?? ""));
    const texte = texteDesEtapes(blocs);
    await prisma.$transaction(async (tx) => {
      await tx.recipe.update({ where: { id }, data: { folderId: dossier } });
      if (texte) await tx.stepsBlock.upsert({ where: { recipeId: id }, update: { content: texte }, create: { recipeId: id, content: texte } });
      await tx.cooklogRecipe.upsert({ where: { recipeId: id }, update: { steps: blocs as unknown as Prisma.InputJsonValue }, create: { recipeId: id, steps: blocs as unknown as Prisma.InputJsonValue } });
    });
    revalidatePath("/recipes");
    revalidatePath("/");
    redirect(`/recipes/${id}/edit`);
  });
}

/**
 * « Partir d'un lien » (Cookomix, Yummix, blog…) : lit la recette publiée par la page (format
 * schema.org) et la crée dans le dossier CookLog, réglages Thermomix convertis. On arrive sur
 * l'éditeur pour vérifier avant de s'en servir.
 */
export async function importerLienCooklog(lien: string) {
  return enClair(async () => {
    await requireAccess("recipes.edit", "cooklog");
    const url = extractUrl(String(lien ?? ""));
    if (!url) throw new ErreurAffichable("Colle l'adresse d'une page de recette (https://…).");
    await verifierRecettes();
    let page;
    try {
      page = await readPage(url);
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      // Les erreurs du réseau (getaddrinfo, ECONNREFUSED…) ne disent rien à personne.
      throw new ErreurAffichable(!m || /getaddrinfo|E[A-Z]{4,}|fetch failed|timeout|aborted/i.test(m) ? "Ce site ne répond pas : vérifie le lien, ou réessaie plus tard." : `Page illisible : ${m}`);
    }
    const schema = page.recettes_schema_org[0] as Record<string, unknown> | undefined;
    if (!schema) throw new ErreurAffichable("Cette page ne publie pas sa recette dans un format lisible. Demande à Claude de la lire (outil lire_video), ou recopie-la.");
    const rec = recetteDepuisSchema(schema, page.lien);
    let id: number;
    try {
      id = await creerDepuisRobot(null, rec);
    } catch (e) {
      if (e instanceof EcritureRefusee) throw new ErreurAffichable(e.message);
      throw e;
    }
    revalidatePath("/recipes");
    redirect(`/recipes/${id}/edit`);
  });
}

/** « Partir d'une recette Monsieur Cuisine » : cherche par nom dans les recettes officielles du Smart. */
export async function chercherMonsieurCuisine(q: string) {
  return enClair(async () => {
    await requireAccess("recipes.edit", "cooklog");
    try {
      return { ok: true as const, recettes: await chercherRecettesMC(String(q ?? "").slice(0, 80)) };
    } catch {
      throw new ErreurAffichable("Le site Monsieur Cuisine ne répond pas : réessaie dans un moment.");
    }
  });
}

/** Copie une recette Monsieur Cuisine dans le dossier CookLog (pour toi seul), puis ouvre l'éditeur. */
export async function copierMonsieurCuisine(apiId: number) {
  return enClair(async () => {
    await requireAccess("recipes.edit", "cooklog");
    if (!Number.isInteger(apiId) || apiId <= 0) throw new ErreurAffichable("Recette inconnue.");
    await verifierRecettes();
    let rec;
    try {
      rec = await recetteMCEnLigne(apiId);
    } catch {
      throw new ErreurAffichable("Le site Monsieur Cuisine ne répond pas : réessaie dans un moment.");
    }
    let id: number;
    try {
      id = await creerDepuisRobot(null, rec);
    } catch (e) {
      if (e instanceof EcritureRefusee) throw new ErreurAffichable(e.message);
      throw e;
    }
    revalidatePath("/recipes");
    redirect(`/recipes/${id}/edit`);
  });
}
