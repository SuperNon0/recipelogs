import { describe, expect, it } from "vitest";
import { enClair, ErreurAffichable } from "@/lib/actionResult";

describe("erreurs lisibles des actions", () => {
  it("une erreur écrite pour l'utilisateur revient en résultat", async () => {
    expect(await enClair(async () => { throw new ErreurAffichable("Le nom est obligatoire."); })).toEqual({ ok: false, error: "Le nom est obligatoire." });
  });
  it("une redirection ou une vraie panne suit son cours", async () => {
    await expect(enClair(async () => { throw new Error("NEXT_REDIRECT"); })).rejects.toThrow("NEXT_REDIRECT");
    expect(await enClair(async () => 3)).toBe(3);
  });
});
