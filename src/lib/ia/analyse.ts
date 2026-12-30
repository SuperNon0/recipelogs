import { prisma } from "@/lib/prisma";
import { modulesCoupes } from "@/lib/droits";
import { getReglagesIA } from "./reglages";
import {  } from "@/lib/droits";

/**
 * Comment on fait lire une facture ou une mercuriale déposée sur le site :
 * - « ia » : l'IA la lit tout de suite (IA de RecipeLog ou propre clé du client) ;
 * - « mcp » : elle attend dans « À traiter » et Claude la remplit par le
 *   connecteur RecipeLog (MCP).
 * Sur la plateforme, les modules « Lecture par IA » et « Claude » disent ce que
 * le client a le droit d'utiliser. Avec les deux, le client choisit son mode préféré
 * dans Paramètres → Lecture des factures (table settings, clé « analyse ») :
 * c'est le bouton mis en avant à chaque dépôt. Hors plateforme : les deux.
 */
export type ModeAnalyse = "ia" | "mcp";
export type PermisPanel = "les-deux" | "ia" | "mcp" | "aucun";
export type ModesAnalyse = {
  /** Ce que le panel permet (« les-deux » hors plateforme). */
  panel: PermisPanel;
  ia: boolean;
  mcp: boolean;
  /** Le mode mis en avant : celui choisi dans les réglages, ou le seul permis. */
  prefere: ModeAnalyse;
};

const KEY = "analyse";

export async function getPrefere(): Promise<ModeAnalyse | null> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  const v = (row?.value ?? {}) as { prefere?: unknown };
  return v.prefere === "ia" || v.prefere === "mcp" ? v.prefere : null;
}

export async function savePrefere(prefere: ModeAnalyse): Promise<void> {
  const value = { prefere };
  await prisma.setting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
}

/** Ce que permet l'offre : les modules « Lecture par IA » et « Claude ». */
export async function permisPanel(): Promise<PermisPanel> {
  const off = await modulesCoupes();
  if (off.has("ia")) return off.has("mcp") ? "aucun" : "mcp";
  return off.has("mcp") ? "ia" : "les-deux";
}

/** Règle pure (testée) : ce qui est permis et le bouton mis en avant. */
export function calculerModes(panel: PermisPanel, modeIA: "plateforme" | "cle" | "off", choisi: ModeAnalyse | null): ModesAnalyse {
  const ia = panel === "les-deux" || panel === "ia";
  const mcp = panel === "les-deux" || panel === "mcp";
  // Sans choix : l'IA si elle est réglée, sinon Claude.
  const prefere: ModeAnalyse = !ia ? "mcp" : !mcp ? "ia" : (choisi ?? (modeIA === "off" ? "mcp" : "ia"));
  return { panel, ia, mcp, prefere };
}

export async function modesAnalyse(): Promise<ModesAnalyse> {
  const [panel, reglages, choisi] = await Promise.all([permisPanel(), getReglagesIA(), getPrefere()]);
  return calculerModes(panel, reglages.mode, choisi);
}
