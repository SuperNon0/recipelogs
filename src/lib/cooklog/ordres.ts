import { randomBytes, randomInt } from "node:crypto";
import { Prisma, type CooklogCommand, type CooklogRobot } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DROITS_DE_BASE, empreinte, idCommande, memeEmpreinte, nouvelleCle } from "./robot";
import { normaliser, problemes, programme, type Machine } from "./programmes";

/* ---------- Liaison par QR code (contrat §2) ---------- */

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sans 0/O, 1/I/L
export const LIAISON_MINUTES = 5;

export async function nouvelleLiaison(nom: string, modele: string | null, version: string | null, ip: string | null) {
  const heure = new Date(Date.now() - 3600_000);
  // Ménage : les liaisons de plus d'un jour ne servent plus à rien.
  await prisma.cooklogPairing.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } } });
  if (ip && (await prisma.cooklogPairing.count({ where: { ip, createdAt: { gt: heure } } })) >= 5) return null;
  const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const secret = randomBytes(24).toString("base64url"); // 32 caractères
  const expire = new Date(Date.now() + LIAISON_MINUTES * 60_000);
  await prisma.cooklogPairing.create({
    data: { code, secretHash: empreinte(secret), name: nom, model: modele, appVersion: version, ip, expiresAt: expire },
  });
  return { code, secret, expire };
}

export type EtatLiaison =
  | { etat: "attente" }
  | { etat: "relie"; cle: string; robot: number }
  | { etat: "refuse" | "expire" | "inconnu" };

/** Le robot vient voir si on a accepté. La clé n'est donnée qu'une fois. */
export async function suiviLiaison(code: string, secret: string): Promise<EtatLiaison> {
  const l = await prisma.cooklogPairing.findUnique({ where: { code } });
  if (!l || !memeEmpreinte(empreinte(secret), l.secretHash)) return { etat: "inconnu" };
  if (l.state === "refuse") return { etat: "refuse" };
  if (l.state === "relie" && l.keyOnce && l.robotId) {
    const pris = await prisma.cooklogPairing.updateMany({ where: { code, state: "relie" }, data: { state: "remis", keyOnce: null } });
    if (pris.count === 1) return { etat: "relie", cle: l.keyOnce, robot: l.robotId };
    return { etat: "expire" };
  }
  if (l.state === "attente" && l.expiresAt > new Date()) return { etat: "attente" };
  return { etat: "expire" };
}

/** Liaison encore ouverte (pour la page « Relier ce robot ? »). */
export async function liaisonOuverte(code: string) {
  const l = await prisma.cooklogPairing.findUnique({ where: { code } });
  if (!l || l.state !== "attente" || l.expiresAt <= new Date()) return null;
  return l;
}

/** Accord donné dans RecipeLog : le robot est créé ; sa clé attend qu'il vienne la chercher. */
export async function accepterLiaison(code: string, nom: string): Promise<CooklogRobot | null> {
  const l = await liaisonOuverte(code);
  if (!l) return null;
  const cle = nouvelleCle();
  return prisma.$transaction(async (tx) => {
    const robot = await tx.cooklogRobot.create({
      data: { name: nom.trim().slice(0, 80) || l.name, model: l.model, appVersion: l.appVersion, keyHash: empreinte(cle), rights: DROITS_DE_BASE },
    });
    const ok = await tx.cooklogPairing.updateMany({ where: { code, state: "attente" }, data: { state: "relie", robotId: robot.id, keyOnce: cle } });
    if (ok.count !== 1) throw new Error("liaison déjà utilisée");
    return robot;
  });
}

export async function refuserLiaison(code: string) {
  await prisma.cooklogPairing.updateMany({ where: { code, state: "attente" }, data: { state: "refuse" } });
}

/* ---------- Ordres (contrat §6) ---------- */

export const TYPES = [
  "ouvrir", "lancer", "reprendre", "pause", "arreter", "veille", "demander_distance", "fin_distance",
  "redemarrer_appli", "redemarrer_robot", "mettre_a_jour",
] as const;
export type TypeOrdre = (typeof TYPES)[number];

/** Gestion du robot (contrat §6 bis) : sans contrôle à distance, jamais pendant une cuisson, une pause ou une pesée. */
export const GESTION = ["redemarrer_appli", "redemarrer_robot", "mettre_a_jour"] as const satisfies readonly TypeOrdre[];
export const estGestion = (t: string): boolean => (GESTION as readonly string[]).includes(t);

/** Durée de vie d'un ordre, en secondes. */
export const expiration = (t: TypeOrdre) =>
  t === "lancer" || t === "reprendre" ? 30 : t === "demander_distance" || estGestion(t) ? 120 : 300;

/** Combien de temps RecipeLog attend un résultat avant d'afficher un échec (s). */
export const ATTENTE_RESULTAT = 45;

/** Ce que le robot refuse toujours à distance (contrat §6) ; RecipeLog ne le propose donc pas. */
export function refusADistance(m: Machine): string | null {
  if (m.program === "turbo") return "Le Turbo ne se lance jamais à distance.";
  if (m.speed >= 4 && m.tempC >= 60) return "Vitesse 4 ou plus avec un contenu chaud : seulement sur le robot.";
  if (m.program === "vapeur" && !m.preheat) return "À distance, la vapeur se lance avec le préchauffage.";
  return null;
}

export type ChargeOrdre = { recette?: number; etape?: string; multiplier?: number; machine?: Machine };

export async function creerOrdre(robotId: number, type: TypeOrdre, charge: ChargeOrdre = {}): Promise<CooklogCommand> {
  if (charge.machine) {
    const m = normaliser(charge.machine);
    const pb = problemes(m)[0] ?? refusADistance(m);
    if (pb) throw new Error(pb);
    charge = { ...charge, machine: m };
  }
  if (charge.multiplier != null && !(charge.multiplier > 0 && charge.multiplier <= 20)) throw new Error("Multiplicateur de 0,1 à 20.");
  // Un seul démarrage en attente à la fois : le nouveau remplace l'ancien.
  if (type === "lancer" || type === "reprendre") {
    await prisma.cooklogCommand.updateMany({
      where: { robotId, type: { in: ["lancer", "reprendre"] }, doneAt: null, result: null },
      data: { doneAt: new Date(), result: "annule", message: "Remplacé par un ordre plus récent." },
    });
  }
  return prisma.cooklogCommand.create({
    data: {
      robotId,
      type,
      payload: charge as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + expiration(type) * 1000),
    },
  });
}

/** Format envoyé au robot. */
export function ordrePourRobot(c: CooklogCommand) {
  const p = (c.payload ?? {}) as ChargeOrdre;
  return {
    id: idCommande(c.id),
    type: c.type,
    ...(p.recette != null ? { recette: p.recette } : {}),
    ...(p.etape ? { etape: p.etape } : {}),
    ...(p.multiplier != null ? { multiplier: p.multiplier } : {}),
    ...(p.machine ? { machine: p.machine } : {}),
    creee: c.createdAt.toISOString(),
    expire: c.expiresAt.toISOString(),
    expireDansS: Math.max(0, Math.round((c.expiresAt.getTime() - Date.now()) / 1000)),
  };
}

/**
 * Ordres à donner au robot : pas encore traités, pas expirés. Un ordre déjà donné revient
 * après 20 s sans résultat (le robot a pu redémarrer) : il reconnaît son id et ne le refait pas.
 */
export async function ordresEnAttente(robotId: number): Promise<CooklogCommand[]> {
  const maintenant = new Date();
  const liste = await prisma.cooklogCommand.findMany({
    where: {
      robotId,
      doneAt: null,
      result: null,
      expiresAt: { gt: maintenant },
      OR: [{ deliveredAt: null }, { deliveredAt: { lt: new Date(maintenant.getTime() - 20_000) } }],
    },
    orderBy: { id: "asc" },
    take: 20,
  });
  if (liste.length) await prisma.cooklogCommand.updateMany({ where: { id: { in: liste.map((c) => c.id) } }, data: { deliveredAt: maintenant } });
  return liste;
}

export const RESULTATS = ["recu", "ok", "refuse", "expire"] as const;

export async function noterResultat(robotId: number, id: number, resultat: (typeof RESULTATS)[number], message: string | null) {
  const c = await prisma.cooklogCommand.findFirst({ where: { id, robotId } });
  if (!c) return false;
  if (c.doneAt) return true; // déjà réglé : on ne change rien
  await prisma.cooklogCommand.update({
    where: { id },
    data: resultat === "recu" ? { result: "recu", message } : { result: resultat, message, doneAt: new Date() },
  });
  return true;
}

/** Où en est un ordre, pour l'affichage dans RecipeLog. */
export function suiviOrdre(c: CooklogCommand): { etat: "envoi" | "recu" | "ok" | "refuse" | "expire" | "annule" | "sans_reponse"; message: string | null } {
  if (c.result === "ok" || c.result === "refuse" || c.result === "expire" || c.result === "annule") return { etat: c.result, message: c.message };
  const age = (Date.now() - c.createdAt.getTime()) / 1000;
  const limite = c.type === "lancer" || c.type === "reprendre" ? ATTENTE_RESULTAT : expiration(c.type as TypeOrdre) + 15;
  if (age > limite) return { etat: "sans_reponse", message: null };
  return { etat: c.result === "recu" ? "recu" : "envoi", message: c.message };
}

/* ---------- État du robot (contrat §7) ---------- */

export const HORS_LIGNE_S = 90;

export type EtatRobot = {
  etat?: string;
  recette?: { id?: number; etape?: string; total?: number; multiplier?: number } | null;
  programme?: string | null;
  tempC?: number | null;
  consigneC?: number | null;
  vitesse?: number | null;
  poidsG?: number | null;
  resteS?: number | null;
  couvercle?: string | null;
  bol?: string | null;
  distance?: { actif?: boolean; jusqua?: string } | null;
  alerte?: string | null;
  /** Version de l'appli CookLog (contrat §7), pour voir qu'une mise à jour a marché. */
  appli?: { version?: string } | null;
  quand?: string;
};

const ETATS = ["repos", "pesee", "cuisson", "pause", "alerte"];

/** Garde seulement les champs connus, avec des valeurs raisonnables (le robot n'est pas cru sur parole). */
export function etatPropre(brut: unknown): EtatRobot | null {
  if (!brut || typeof brut !== "object") return null;
  const o = brut as Record<string, unknown>;
  const n = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);
  const t = (v: unknown, max = 40) => (typeof v === "string" ? v.slice(0, max) : null);
  const r = o.recette && typeof o.recette === "object" ? (o.recette as Record<string, unknown>) : null;
  const d = o.distance && typeof o.distance === "object" ? (o.distance as Record<string, unknown>) : null;
  const a = o.appli && typeof o.appli === "object" ? (o.appli as Record<string, unknown>) : null;
  const version = a ? t(a.version, 20) : null;
  const prog = t(o.programme);
  return {
    etat: ETATS.includes(String(o.etat)) ? String(o.etat) : "repos",
    recette: r ? { id: n(r.id, 1, 1e9) ?? undefined, etape: t(r.etape, 12) ?? undefined, total: n(r.total, 0, 1000) ?? undefined, multiplier: n(r.multiplier, 0, 100) ?? undefined } : null,
    programme: prog && programme(prog as Machine["program"]) ? prog : null,
    tempC: n(o.tempC, 0, 200),
    consigneC: n(o.consigneC, 0, 200),
    vitesse: n(o.vitesse, 0, 10),
    poidsG: n(o.poidsG, -10000, 10000),
    resteS: n(o.resteS, 0, 86400 * 2),
    couvercle: t(o.couvercle, 12),
    bol: t(o.bol, 12),
    distance: d ? { actif: d.actif === true, jusqua: t(d.jusqua, 40) ?? undefined } : { actif: false },
    alerte: t(o.alerte, 120),
    appli: version ? { version } : null,
    quand: t(o.quand, 40) ?? undefined,
  };
}

/** Peut-on redémarrer ou mettre à jour le robot d'après son dernier état ? Sinon, pourquoi. */
export function blocageGestion(robot: Pick<CooklogRobot, "rights" | "status" | "statusAt">): string | null {
  if (!robot.rights.includes("piloter")) return "Ce robot n'a pas le droit « piloter » (Paramètres → CookLog).";
  if (!robot.statusAt || Date.now() - robot.statusAt.getTime() > HORS_LIGNE_S * 1000) return "Le robot est hors ligne.";
  const e = (robot.status ?? {}) as EtatRobot;
  if (e.etat === "cuisson") return "Une cuisson est en cours : attends la fin ou arrête-la.";
  if (e.etat === "pause") return "Une cuisson est en pause : arrête-la d'abord.";
  if (e.etat === "pesee") return "Une pesée est en cours.";
  return null;
}

/** Le robot peut-il lancer à distance d'après son dernier état ? Sinon, pourquoi (en français). */
export function blocageLancement(robot: Pick<CooklogRobot, "rights" | "status" | "statusAt">): string | null {
  if (!robot.rights.includes("piloter")) return "Ce robot n'a pas le droit « piloter » (Paramètres → CookLog).";
  if (!robot.statusAt || Date.now() - robot.statusAt.getTime() > HORS_LIGNE_S * 1000) return "Le robot est hors ligne.";
  const e = (robot.status ?? {}) as EtatRobot;
  if (!e.distance?.actif) return "Active le contrôle à distance sur le robot (ou demande-le d'ici).";
  if (e.couvercle !== "ferme") return "Le couvercle n'est pas fermé.";
  if (e.bol !== "en_place") return "Le bol n'est pas en place.";
  if (e.alerte) return `Alerte sur le robot : ${e.alerte}`;
  return null;
}
