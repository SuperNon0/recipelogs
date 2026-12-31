import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Version du hub : sans personne vérifiée par la façade, aucun droit, où que ce soit dans l'appli. */
const CLE = "c".repeat(43);
let recus = new Headers();
vi.mock("next/headers", () => ({ headers: async () => recus, cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { setting: { findUnique: async () => null } } }));
vi.mock("react", async (vrai) => ({ ...(await vrai<typeof import("react")>()), cache: (f: unknown) => f }));

import { getViewer, viewerCan, viewerPermissions } from "@/lib/auth/viewer";
import { requireAccess, requirePage } from "@/lib/auth/guard";
import { regenerateMcpAccess } from "@/app/actions/mcp";
import { runAsService } from "@/lib/auth/service";

beforeEach(() => {
  vi.stubEnv("RECIPELOG_AUTH_MODE", "hub");
  vi.stubEnv("RECIPELOG_FRONT_CLE", CLE);
});
afterEach(() => vi.unstubAllEnvs());

describe("version du hub : droits de la requête", () => {
  const cas: [string, Record<string, string>][] = [
    ["chemin public (la façade n'envoie personne)", { "x-recipelog-front": CLE }],
    ["sans la clé de la façade", { "x-recipelog-email": "moi@exemple.fr", "x-recipelog-admin": "1" }],
  ];
  it.each(cas)("%s : rien n'est permis", async (_nom, h) => {
    recus = new Headers(h);
    const v = await getViewer();
    expect(v.kind).toBe("anonymous");
    expect(viewerCan(v, "read")).toBe(false);
    expect(viewerPermissions(v)).toEqual([]);
    await expect(requireAccess("read")).rejects.toThrow();
  });
  const personne = (admin: string) => new Headers({ "x-recipelog-front": CLE, "x-recipelog-email": "moi@exemple.fr", "x-recipelog-admin": admin });
  it("l'administrateur du hub a tous les droits", async () => {
    recus = personne("1");
    const v = await getViewer();
    expect(v.kind).toBe("open");
    expect(viewerCan(v, "mcp.manage")).toBe(true);
    await expect(requireAccess("mcp.manage", "mcp")).resolves.toBeTruthy();
  });
  it("une personne pas admin du hub se sert de RecipeLog, mais ne touche pas à l'administration", async () => {
    recus = personne("0");
    const v = await getViewer();
    expect(viewerCan(v, "read")).toBe(true);
    expect(viewerCan(v, "recipes.edit")).toBe(true);
    expect(viewerCan(v, "mcp.manage")).toBe(false);
    expect(viewerPermissions(v)).not.toContain("mcp.manage");
    await expect(requireAccess("mcp.manage", "mcp")).rejects.toThrow("administrateurs du hub");
    await expect(regenerateMcpAccess()).rejects.toThrow("administrateurs du hub");
    await expect(requirePage("mcp.manage")).rejects.toMatchObject({ digest: expect.stringContaining("/acces?besoin=mcp.manage") });
  });
  it("Claude, reconnu par sa clé, garde ses droits", async () => {
    recus = new Headers({ "x-recipelog-front": CLE });
    expect((await runAsService("mcp", getViewer)).kind).toBe("open");
  });
});
