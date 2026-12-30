import { describe, expect, it } from "vitest";
import { memeCle, personneHub, vientDeLaFacade } from "@/lib/auth/hub";
import { oauthSetup } from "@/lib/mcp/oauth";

const CLE = "c".repeat(43);
const env = { RECIPELOG_AUTH_MODE: "hub", RECIPELOG_FRONT_CLE: CLE } as unknown as NodeJS.ProcessEnv;
const entetes = (h: Record<string, string>) => new Headers(h);

describe("version du hub : en-têtes de la façade", () => {
  it("compare les clés à temps constant et refuse les clés courtes", () => {
    expect(memeCle(CLE, CLE)).toBe(true);
    expect(memeCle("c".repeat(42) + "d", CLE)).toBe(false);
    expect(memeCle("", "")).toBe(false);
    expect(memeCle("court", "court")).toBe(false);
  });

  it("ne croit la personne que si la clé de la façade est la bonne", () => {
    const h = { "x-recipelog-email": "Noe@Exemple.fr", "x-recipelog-nom": encodeURIComponent("Noë F."), "x-recipelog-admin": "1" };
    expect(personneHub(entetes(h), env)).toBeNull();
    expect(personneHub(entetes({ ...h, "x-recipelog-front": "faux" }), env)).toBeNull();
    expect(personneHub(entetes({ ...h, "x-recipelog-front": CLE }), env)).toEqual({ email: "noe@exemple.fr", nom: "Noë F.", admin: true });
    expect(vientDeLaFacade(entetes({ "x-recipelog-front": CLE }), { ...env, RECIPELOG_FRONT_CLE: "" })).toBe(false);
  });

  it("chemin public : la façade passe sans personne", () => {
    expect(personneHub(entetes({ "x-recipelog-front": CLE }), env)).toBeNull();
  });
});

describe("version du hub : OAuth de Claude", () => {
  const secret = "s".repeat(40);
  it("demande l'adresse https du site et le secret de session", () => {
    expect(oauthSetup({ ...env, RECIPELOG_SESSION_SECRET: secret } as NodeJS.ProcessEnv)).toBeNull();
    expect(oauthSetup({ ...env, PASSERELLE_URL_SITE: "http://x.fr", RECIPELOG_SESSION_SECRET: secret } as NodeJS.ProcessEnv)).toBeNull();
    const s = oauthSetup({ ...env, PASSERELLE_URL_SITE: "https://recettes.super-nono.cc/", RECIPELOG_SESSION_SECRET: secret } as NodeJS.ProcessEnv);
    expect(s?.base).toBe("https://recettes.super-nono.cc");
  });
});
