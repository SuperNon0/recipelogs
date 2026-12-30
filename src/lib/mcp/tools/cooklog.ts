import { z } from "zod";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { McpTool } from "../protocol";
import { READ, WRITE, id, js, parseArgs, text } from "./helpers";
import { blocsDeLaRecette } from "@/lib/cooklog/donnees";
import { dossierCooklog } from "@/lib/cooklog/dossier";
import { PROGRAMMES, lireBlocs, reperesDesEtapes, resumeMachine, tempsTotal, texteDesEtapes, duree } from "@/lib/cooklog/programmes";

/** Limites de chaque programme, données à Claude dans la description de l'outil d'écriture. */
const LIMITES = PROGRAMMES.map((p) => {
  const t = p.temperatures.length === 0 ? "sans chauffe" : p.temperatures.length === 1 ? `${p.temperatures[0]} °C fixe` : `${p.temperatures.filter((x) => x > 0)[0]}–${p.temperatures.at(-1)} °C`;
  return p.cle === "turbo" ? "turbo : 1 à 20 impulsions (pulses), jamais avec le fouet ni à chaud" : `${p.cle} : ${duree(p.min)}–${duree(p.max)}, ${t}`;
}).join(" ; ");

async function recetteDuDossier(recetteId: number) {
  const dossier = await dossierCooklog();
  const r = await prisma.recipe.findUnique({ where: { id: recetteId }, select: { id: true, name: true, folderId: true, ingredients: { orderBy: { position: "asc" }, select: { name: true, unit: true } } } });
  if (!r || dossier == null || r.folderId !== dossier) throw new Error("Cette recette n'est pas dans le dossier CookLog (utilise d'abord le menu « Faire une version CookLog » ou ranger_recettes_dans_dossier).");
  return r;
}

export const COOKLOG_TOOLS: McpTool[] = [
  {
    name: "lire_etapes_cooklog",
    title: "Lire les étapes CookLog",
    description:
      "Donne les étapes en blocs d'une recette du dossier CookLog (robot Monsieur Cuisine) : parties, consignes et, pour chaque étape, le programme du robot (machine), la pesée (weigh) ou le minuteur (timer), avec le repère « partie.étape » vu par le robot et le temps total. Quantités à ×1.",
    inputSchema: { type: "object", properties: { recette_id: js.int("Id de la recette (dossier CookLog)") }, required: ["recette_id"] },
    annotations: READ,
    run: async (args) => {
      const a = parseArgs(z.object({ recette_id: id }), args);
      const r = await recetteDuDossier(a.recette_id);
      const blocs = (await blocsDeLaRecette(r.id)) ?? [];
      const reperes = reperesDesEtapes(blocs);
      const t = tempsTotal(blocs);
      return text({
        recette: { id: r.id, nom: r.name },
        temps: { programmes: duree(t.robot), minuteurs: duree(t.minuteurs) },
        etapes: blocs.map((b, i) => (b.type === "partie" ? b : { repere: reperes[i], ...b, ...(b.machine ? { resume: resumeMachine(b.machine) } : {}) })),
      });
    },
  },
  {
    name: "ecrire_etapes_cooklog",
    title: "Écrire les étapes CookLog",
    description:
      "Remplace toutes les étapes d'une recette du dossier CookLog par des blocs. Chaque bloc : {type:\"partie\", name} ou {type:\"etape\", text, et au plus un de machine | weigh | timer}. " +
      "machine = {program, seconds, speed, tempC, reverse, accessory:\"blade\"|\"whisk\", pulses, preheat}. weigh = {label: nom exact d'un ingrédient de la recette, grams: 1 à 5000 à ×1}. timer = {seconds: 1 à 86400}. " +
      "Règles du robot : speed 1–10 seulement en manuel ; vitesse 3 au plus avec chauffe (tempC > 0) ou sens inverse ; vitesse 4 au plus avec le fouet ; vitesses 7–10 : 10 min au plus ; reverse seulement en manuel ; preheat seulement pour vapeur. " +
      `Programmes : ${LIMITES}. Un réglage hors limites est refusé avec la raison : corrige-le, ne l'arrondis pas en silence.`,
    inputSchema: {
      type: "object",
      properties: {
        recette_id: js.int("Id de la recette (dossier CookLog)"),
        etapes: { type: "array", description: "Blocs dans l'ordre", items: { type: "object" } },
      },
      required: ["recette_id", "etapes"],
    },
    annotations: WRITE,
    besoins: ["recettes"],
    run: async (args) => {
      const a = parseArgs(z.object({ recette_id: id, etapes: z.array(z.record(z.unknown())).max(300) }), args);
      const r = await recetteDuDossier(a.recette_id);
      const noms = r.ingredients.filter((i) => i.unit !== "titre" && i.name).map((i) => i.name!);
      const lu = lireBlocs(a.etapes, noms);
      if (!lu.ok) throw new Error(lu.erreurs.join(" ; "));
      const texte = texteDesEtapes(lu.blocs);
      await prisma.$transaction(async (tx) => {
        // La recette d'abord, ses blocs ensuite : les blocs restent « à jour » (voir synchroniser).
        await tx.recipe.update({ where: { id: r.id }, data: { updatedAt: new Date() } });
        if (texte) await tx.stepsBlock.upsert({ where: { recipeId: r.id }, update: { content: texte }, create: { recipeId: r.id, content: texte } });
        else await tx.stepsBlock.deleteMany({ where: { recipeId: r.id } });
        await tx.cooklogRecipe.upsert({
          where: { recipeId: r.id },
          update: { steps: lu.blocs as unknown as Prisma.InputJsonValue, version: { increment: 1 }, editedBy: null },
          create: { recipeId: r.id, steps: lu.blocs as unknown as Prisma.InputJsonValue },
        });
      });
      revalidatePath(`/recipes/${r.id}`);
      return text({ ok: true, recette_id: r.id, blocs: lu.blocs.length, temps_programmes: duree(tempsTotal(lu.blocs).robot) });
    },
  },
];
