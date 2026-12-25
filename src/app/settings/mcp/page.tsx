import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { getMcpToken } from "@/lib/mcp/token";
import { MCP_TOOL_GROUPS } from "@/lib/mcp/tools";
import { droits } from "@/lib/droits";
import { besoinCoupe, moduleDeLOutil } from "@/lib/modules";
import { McpAccess, type ToolGroupInfo } from "@/components/settings/McpAccess";
import { requirePage } from "@/lib/auth/guard";
import { getOauthState, oauthSetup } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

export default async function McpSettingsPage() {
  await requirePage("mcp.manage");
  const token = await getMcpToken();
  // RecipeLog en ligne : Claude peut aussi se connecter avec un compte (OAuth).
  const oauth = oauthSetup() ? { connections: (await getOauthState()).connections } : null;
  // Outils des modules coupés dans le panel admin : pas listés (Claude ne les voit pas non plus).
  const { off, cleMcp } = await droits();
  const groups: ToolGroupInfo[] = MCP_TOOL_GROUPS.map((g) => ({
    title: g.title,
    tools: g.tools.filter((t) => {
      const m = moduleDeLOutil(t.name);
      return !m || !besoinCoupe([m], off);
    }).map((t) => ({
      name: t.title ?? t.name,
      description: t.description,
      kind: (t.annotations?.readOnlyHint ? "read" : t.annotations?.destructiveHint ? "delete" : "write") as "read" | "delete" | "write",
    })),
  })).filter((g) => g.tools.length > 0);

  return (
    <div className="set-page">
      <Link href="/settings" className="crumb">
        <ChevronLeft size={14} /> Réglages
      </Link>
      <div className="page-head">
        <h1>Accès MCP</h1>
        <p className="sub">Laisser Claude consulter et gérer RecipeLog</p>
      </div>
      <McpAccess token={token} groups={groups} oauth={oauth} keyAllowed={cleMcp} />
    </div>
  );
}
