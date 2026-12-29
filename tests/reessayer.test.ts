import { describe, expect, it, vi } from "vitest";
import { garderLesEnvois } from "@/lib/reessayer";

const ACTION = { method: "POST", headers: { "Next-Action": "abc" } };
const attendre = () => new Promise((r) => setTimeout(r, 0));

function monter(reponses: (Response | Error)[], enLigne = true) {
  const envois = vi.fn(async () => {
    const r = reponses.shift()!;
    if (r instanceof Error) throw r;
    return r;
  });
  const reseau = { enLigne };
  const nombres: number[] = [];
  const g = garderLesEnvois(envois as unknown as typeof fetch, () => reseau.enLigne, (n) => nombres.push(n));
  return { g, envois, reseau, nombres };
}

describe("coupure de réseau pendant un enregistrement", () => {
  it("un envoi jamais parti repart tout seul au retour du réseau", async () => {
    const { g, envois, reseau, nombres } = monter([new TypeError("Failed to fetch"), new Response("ok")], false);
    const p = g.fetch("/", ACTION);
    await attendre();
    expect(nombres).toEqual([1]);
    reseau.enLigne = true;
    g.reseauRevenu();
    expect(await (await p).text()).toBe("ok");
    expect(envois).toHaveBeenCalledTimes(2);
    expect(nombres.at(-1)).toBe(0);
  });
  it("un envoi peut-être arrivé attend « Réessayer » : il n'est pas doublé", async () => {
    const { g, envois } = monter([new TypeError("Failed to fetch"), new Response("ok")]);
    const p = g.fetch("/", ACTION);
    await attendre();
    g.reseauRevenu();
    await attendre();
    expect(envois).toHaveBeenCalledTimes(1);
    g.reessayer();
    expect((await p).status).toBe(200);
  });
  it("site qui redémarre (502) : gardé aussi ; abandonner rend la main", async () => {
    const { g } = monter([new Response("Bad Gateway", { status: 502 })]);
    const p = g.fetch("/", ACTION);
    await attendre();
    g.abandonner();
    expect((await p).status).toBe(502);
  });
  it("les autres requêtes ne sont pas touchées", async () => {
    const { g, nombres } = monter([new TypeError("Failed to fetch")]);
    await expect(g.fetch("/api/recipes")).rejects.toThrow("Failed to fetch");
    expect(nombres).toEqual([]);
  });
});
