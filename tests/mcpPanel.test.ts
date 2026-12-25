import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import * as oauthJs from "../plateforme/panel/mcp-oauth.mjs";
import * as mcpJs from "../plateforme/panel/mcp.mjs";
import * as outilsJs from "../plateforme/panel/mcp-outils.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any -- modules JS du panel, lus sans types */
const oauth: any = oauthJs;
const traiter: any = mcpJs.traiter;
const { OUTILS, executer }: any = outilsJs;

const CLE = oauth.cleOauth("x".repeat(40));
const BASE = "https://admin.recipelog.cc";

type Appel = { methode: string; chemin: string; corps?: unknown };

/** Faux moteur : rend les réponses données par chemin, garde la trace des appels. */
function fauxMoteur(reponses: Record<string, unknown>, statuts: Record<string, number> = {}) {
  const appels: Appel[] = [];
  const appel = async (methode: string, chemin: string, corps?: unknown) => {
    appels.push({ methode, chemin, corps });
    const cle = `${methode} ${chemin}`;
    const r = reponses[cle] ?? reponses[chemin];
    const json = typeof r === "function" ? (r as (c: unknown) => unknown)(corps) : r;
    return { statut: statuts[cle] ?? (json === undefined ? 404 : 200), json: json ?? { message: "introuvable" } };
  };
  return { appel, appels, ecritures: () => appels.filter((a) => a.methode === "POST") };
}

describe("connexion OAuth de Claude au panel", () => {
  const retour = "https://claude.ai/api/mcp/auth_callback";

  it("fiches de découverte", () => {
    expect(oauth.ficheRessource(BASE)).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
    const s = oauth.ficheServeur(BASE);
    expect(s.code_challenge_methods_supported).toEqual(["S256"]);
    expect(s.client_id_metadata_document_supported).toBe(true);
    expect(oauth.enteteRefus(BASE, true)).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  });

  it("inscription (DCR), code avec PKCE, jetons et renouvellement", async () => {
    const ins = oauth.inscrire({ client_name: "Claude", redirect_uris: [retour], token_endpoint_auth_method: "none" }, CLE);
    expect(ins.ok).toBe(true);
    const trouve = await oauth.trouverClient(ins.reponse.client_id, CLE);
    expect(trouve.ok && trouve.client.nom).toBe("Claude");
    expect(oauth.retourPermis(trouve.client, retour)).toBe(true);
    expect(oauth.retourPermis(trouve.client, "https://mechant.example/cb")).toBe(false);

    const verifieur = "v".repeat(50);
    const defi = createHash("sha256").update(verifieur).digest("base64url");
    const demande = { clientId: ins.reponse.client_id, retour, state: "s1", defi };
    const accord = oauth.lireAccord(oauth.signerAccord(demande, "noe@exemple.fr", "Claude", CLE), CLE);
    expect(accord?.email).toBe("noe@exemple.fr");
    const code = oauth.creerCode(accord, "noe@exemple.fr", 3, CLE);

    expect(oauth.echangerCode(code, { clientId: demande.clientId, retour, verifieur: "w".repeat(50) }, CLE).ok).toBe(false);
    const r = oauth.echangerCode(code, { clientId: demande.clientId, retour, verifieur }, CLE);
    expect(r.ok).toBe(true);
    // Un code ne sert qu'une fois.
    expect(oauth.echangerCode(code, { clientId: demande.clientId, retour, verifieur }, CLE).ok).toBe(false);

    const j = oauth.creerJetons(r.accord, CLE);
    expect(oauth.lireAcces(j.access_token, CLE)).toEqual({ email: "noe@exemple.fr", generation: 3 });
    expect(oauth.lireAcces(j.refresh_token, CLE)).toBeNull();
    expect(oauth.lireAcces(j.access_token, oauth.cleOauth("y".repeat(40)))).toBeNull();
    const rr = oauth.lireRenouvellement(j.refresh_token, demande.clientId, CLE);
    expect(rr.ok && rr.accord.generation).toBe(3);
    expect(oauth.lireRenouvellement(j.refresh_token, "autre", CLE).ok).toBe(false);
  });

  it("application avec secret (client_secret_basic)", async () => {
    const ins = oauth.inscrire({ redirect_uris: [retour] }, CLE);
    const { client } = await oauth.trouverClient(ins.reponse.client_id, CLE);
    expect(oauth.clientAuthentifie(client, ins.reponse.client_secret, CLE)).toBe(true);
    expect(oauth.clientAuthentifie(client, "faux", CLE)).toBe(false);
    expect(oauth.clientAuthentifie(client, null, CLE)).toBe(false);
  });

  it("fiche publique (CIMD)", async () => {
    const id = "https://claude.ai/oauth/claude-code-client-metadata";
    const lue = async () => ({ client_id: id, client_name: "Claude", redirect_uris: [retour] });
    const r = await oauth.trouverClient(id, CLE, lue);
    expect(r.ok && r.client.retours).toEqual([retour]);
    const autre = "https://exemple.fr/fiche";
    expect((await oauth.trouverClient(autre, CLE, async () => ({ client_id: "x", redirect_uris: [retour] }))).ok).toBe(false);
  });

  it("refuse les adresses de retour douteuses et les adresses internes", () => {
    expect(oauth.retourValable("http://localhost:3000/cb")).toBe(true);
    expect(oauth.retourValable("http://exemple.fr/cb")).toBe(false);
    expect(oauth.retourValable("https://exemple.fr/cb#x")).toBe(false);
    expect(oauth.adressePrivee("192.168.0.10")).toBe(true);
    expect(oauth.adressePrivee("::ffff:10.0.0.1")).toBe(true);
    expect(oauth.adressePrivee("104.18.0.1")).toBe(false);
  });

  it("un billet ou un jeton modifié est refusé", () => {
    const b = oauth.signerAccord({ clientId: "c", retour, state: null, defi: "d".repeat(43) }, "noe@exemple.fr", "Claude", CLE);
    const [corps, sig] = b.split(".");
    const faux = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(corps, "base64url").toString()), email: "autre@x.fr" })).toString("base64url");
    expect(oauth.lireAccord(`${faux}.${sig}`, CLE)).toBeNull();
  });
});

describe("protocole MCP du panel", () => {
  it("initialize, tools/list, notification", async () => {
    const { appel } = fauxMoteur({});
    const init = await traiter({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, { appel });
    expect(init.corps.result.protocolVersion).toBe("2025-06-18");
    expect(init.corps.result.instructions).toContain('confirm="OUI"');
    const liste = await traiter({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { appel });
    expect(liste.corps.result.tools.map((t: { name: string }) => t.name)).toEqual(["plateforme", "clients", "offres", "messages", "vitrine", "ia", "archives", "suivre"]);
    expect((await traiter({ jsonrpc: "2.0", method: "notifications/initialized" }, { appel })).statut).toBe(202);
    expect((await traiter({ jsonrpc: "2.0", id: 3, method: "inconnue" }, { appel })).corps.error.code).toBe(-32601);
  });

  it("chaque outil a une description et une action", () => {
    for (const o of OUTILS) {
      expect(o.description.length).toBeGreaterThan(40);
      expect(o.inputSchema.required.length).toBe(1);
    }
  });
});

describe("outils du panel", () => {
  const clients = { canal: "instance", clients: [{ nom: "noe", version: "V3.0.221", canal: "beta-instance", etat: "healthy", suspendu: false, maj: { enRetard: 12 } }, { nom: "maison-chanca", version: "V3.0.218", canal: "beta-instance", etat: "healthy", maj: { enRetard: 14 } }] };

  it("lire ne change rien", async () => {
    const m = fauxMoteur({ "/clients": clients });
    const r = await executer("clients", { action: "liste" }, m);
    expect(r.texte).toContain("maison-chanca");
    expect(m.ecritures()).toHaveLength(0);
  });

  it("l'état de la plateforme reste court ; la console se lit à part, ou sa fin si ça a raté", async () => {
    const journal = Array.from({ length: 300 }, (_, i) => `ligne ${i}`).join("\n");
    const pf = (ok: boolean) => ({ version: { numero: "P1.0.235", historique: [{ titre: "vieille PR" }] }, maj: { etat: "fini", ok }, journal, avancement: { etapes: [], etape: 5, alertes: [] }, nouveautes: { enRetard: 0 } });
    const nv = { canaux: {}, vitrine: { enRetard: 0, historique: [{ titre: "vieille PR" }] } };
    const lu = async (ok: boolean, action: string) => (await executer("plateforme", { action }, fauxMoteur({ "/plateforme": pf(ok), "/nouveautes": nv }))).texte;
    const bon = await lu(true, "etat");
    expect(bon).toContain("P1.0.235");
    expect(bon).not.toMatch(/ligne \d|vieille PR/);
    const rate = await lu(false, "etat");
    expect(rate).toContain("ligne 299");
    expect(rate).not.toContain("ligne 200");
    expect(await lu(true, "console")).toContain("ligne 0");
    expect(await lu(true, "mettre_a_jour")).not.toMatch(/ligne \d|vieille PR/);
    expect(await lu(true, "nouveautes")).not.toContain("vieille PR");
  });

  it("une action sans confirm=OUI rend un aperçu et ne touche à rien", async () => {
    const m = fauxMoteur({ "/clients": clients });
    for (const action of ["mettre_a_jour", "pause", "supprimer", "redemarrer"]) {
      const r = await executer("clients", { action, client: "noe" }, m);
      expect(r.texte).toMatch(/^APERÇU/);
    }
    const tous = await executer("clients", { action: "tout_mettre_a_jour" }, m);
    expect(tous.texte).toContain("noe (V3.0.221, 12 changement(s))");
    const pf = await executer("plateforme", { action: "mettre_a_jour" }, fauxMoteur({ "/plateforme": { maj: null } }));
    expect(pf.texte).toMatch(/^APERÇU/);
    expect(m.ecritures()).toHaveLength(0);
  });

  it("avec confirm=OUI : lance l'action et suit la tâche jusqu'au bout", async () => {
    let tours = 0;
    const m = fauxMoteur(
      {
        "POST /clients/noe/mettre-a-jour": { tache: "0123456789abcdef" },
        "/taches/0123456789abcdef": () => (++tours < 2 ? { etat: "cours", etape: "Sauvegarde" } : { etat: "fini", ok: true, sortie: "noe est à jour (V3.2.232)." }),
      },
      { "POST /clients/noe/mettre-a-jour": 202 },
    );
    const r = await executer("clients", { action: "mettre_a_jour", client: "noe", confirm: "OUI" }, { ...m, pas: 1 });
    expect(r.erreur).toBe(false);
    expect(r.texte).toContain("V3.2.232");
  });

  it("tâche trop longue : rend le numéro pour l'outil suivre", async () => {
    const m = fauxMoteur({ "POST /tous/mettre-a-jour": { tache: "fedcba9876543210" }, "/taches/fedcba9876543210": { etat: "cours", etape: "noe" } }, { "POST /tous/mettre-a-jour": 202 });
    const r = await executer("clients", { action: "tout_mettre_a_jour", confirm: "OUI" }, { ...m, pas: 1, attenteMax: 5 });
    expect(r.texte).toContain('tache="fedcba9876543210"');
  });

  it("supprimer envoie la confirmation par le nom, comme le panel", async () => {
    const m = fauxMoteur({ "POST /clients/noe/supprimer": { ok: true, sortie: "Supprimé." } });
    await executer("clients", { action: "supprimer", client: "noe", confirm: "OUI" }, m);
    expect(m.ecritures()[0].corps).toEqual({ confirmation: "noe" });
  });

  it("modules : ne change que ce qui est demandé", async () => {
    const droits = { clients: { noe: { formule: "essentiel", offre: "Essentiel", modules: ["recettes", "couts"], limites: { comptes: 2 }, options: [{ id: "claude", nb: 1, nom: "Claude" }], prixConvenu: 0 } } };
    const vente = { offres: [{ id: "essentiel", nom: "Essentiel", modules: ["recettes"], limites: { comptes: 2 } }], options: [] };
    const m = fauxMoteur({ "/droits": droits, "/vente": vente, "POST /droits": { clients: droits.clients } });
    const ap = await executer("clients", { action: "modules", client: "noe", champs: { ajouter: ["factures"], limites: { comptes: 3 } } }, m);
    expect(ap.texte).toContain('"factures"');
    expect(ap.texte).toContain("2 → 3");
    expect(m.ecritures()).toHaveLength(0);
    await executer("clients", { action: "modules", client: "noe", champs: { ajouter: ["factures"], limites: { comptes: 3 } }, confirm: "OUI" }, m);
    expect(m.ecritures()[0].corps).toEqual({ client: "noe", formule: "essentiel", modules: ["recettes", "couts", "factures"], limites: { comptes: 3 }, options: [{ id: "claude", nb: 1 }], prixConvenu: 0 });
  });

  it("formule : l'aperçu dit qui change, puis enregistre la formule complète", async () => {
    const vente = { offres: [{ id: "essentiel", nom: "Essentiel", prix: 29, texte: "", visible: true, modules: ["recettes"], limites: {} }], options: [], essaiFormule: "essentiel" };
    const m = fauxMoteur({ "/vente": vente, "POST /formules/apercu": { touches: [{ client: "noe" }], prix: [] }, "POST /formules": { offres: [], touches: [] } });
    const ap = await executer("offres", { action: "formule", id: "essentiel", champs: { prix: 35 } }, m);
    expect(ap.texte).toContain('"client": "noe"');
    await executer("offres", { action: "formule", id: "essentiel", champs: { prix: 35 }, confirm: "OUI" }, m);
    expect(m.ecritures().at(-1)).toMatchObject({ chemin: "/formules", corps: { id: "essentiel", nom: "Essentiel", prix: 35, modules: ["recettes"], essai: true } });
  });

  it("refus clairs", async () => {
    const m = fauxMoteur({});
    expect((await executer("clients", { action: "voir" }, m)).erreur).toBe(true);
    expect((await executer("clients", { action: "pause", client: "../x" }, m)).erreur).toBe(true);
    expect((await executer("inconnu", { action: "x" }, m)).erreur).toBe(true);
    const r = await executer("clients", { action: "pause", client: "noe", confirm: "OUI" }, fauxMoteur({ "POST /clients/noe/suspendre": { message: "Client inconnu." } }, { "POST /clients/noe/suspendre": 400 }));
    expect(r).toMatchObject({ erreur: true, texte: "Refusé : Client inconnu." });
  });
});
