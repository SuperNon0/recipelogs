// Point d'accès MCP du panel (POST /mcp) : JSON-RPC 2.0, transport « Streamable HTTP » sans
// session (chaque demande reçoit sa réponse en JSON). Les outils sont dans mcp-outils.mjs.
import { OUTILS, executer } from "./mcp-outils.mjs";

export const VERSION_PROTOCOLE = "2025-06-18";
const PROTOCOLES = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Panel admin de la plateforme RecipeLog de Noë (admin.recipelog.cc). Réponds en français. Commence par plateforme action etat. " +
  'Lire ne change rien. Toute action qui change quelque chose rend d\'abord un APERÇU : montre-le à Noë, et seulement après son oui, refais la même demande avec confirm="OUI". ' +
  "Ne mets jamais confirm=\"OUI\" de toi-même. Une action longue rend un numéro de tâche : suis-la avec l'outil suivre. " +
  "Ordre d'une grosse mise à jour : plateforme, puis vitrine, puis chaque client (sa sauvegarde est faite avant, et il revient tout seul à l'ancienne version si ça rate).";

const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const ko = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Traite un message JSON-RPC ; null pour une notification (pas de réponse). */
async function unMessage(m, ctx) {
  if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") return ko(m?.id, -32600, "Demande invalide.");
  const notification = m.id === undefined || m.id === null;
  switch (m.method) {
    case "initialize": {
      const voulu = m.params?.protocolVersion;
      return ok(m.id, {
        protocolVersion: PROTOCOLES.includes(voulu) ? voulu : VERSION_PROTOCOLE,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "recipelog-panel", title: "Panel RecipeLog", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return notification ? null : ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: OUTILS });
    case "tools/call": {
      const nom = m.params?.name;
      let r;
      try {
        r = await executer(nom, m.params?.arguments, ctx);
      } catch (e) {
        console.error("MCP :", e);
        r = { texte: `Le panel n'a pas pu le faire : ${e.message}`, erreur: true };
      }
      return ok(m.id, { content: [{ type: "text", text: r.texte }], isError: Boolean(r.erreur) });
    }
    case "resources/list":
      return ok(m.id, { resources: [] });
    case "prompts/list":
      return ok(m.id, { prompts: [] });
    default:
      if (notification || m.method.startsWith("notifications/")) return null;
      return ko(m.id, -32601, `Méthode inconnue : ${m.method}`);
  }
}

/** corps : déjà lu en JSON (un message ou un lot). Rend { statut, corps } à envoyer. */
export async function traiter(corps, ctx) {
  if (Array.isArray(corps)) {
    if (!corps.length) return { statut: 400, corps: ko(null, -32600, "Lot vide.") };
    const r = (await Promise.all(corps.map((m) => unMessage(m, ctx)))).filter(Boolean);
    return r.length ? { statut: 200, corps: r } : { statut: 202, corps: null };
  }
  const r = await unMessage(corps, ctx);
  return r ? { statut: 200, corps: r } : { statut: 202, corps: null };
}
