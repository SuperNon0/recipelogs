import { cache } from "react";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import type { Account, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authMode, getAuthSettings } from "./config";
import { SESSION_COOKIE, sessionSecret, verifySession } from "./session";
import { audit } from "./audit";
import { isResponsableEmail } from "./responsable";
import { personneHub } from "./hub";
import { currentService } from "./service";
import { tokenFromRequest, verifyCloudflareJwt } from "./cloudflare";
import { PERMISSIONS_ECRITURE, rolePermissions, type Access, type Permission } from "./permissions";
import { demoBlocks } from "@/lib/demo";
import { isMaintenanceEmail } from "./maintenance";
import { droits, modulesCoupes } from "@/lib/droits";
import { permissionsCoupees } from "@/lib/modules";

/**
 * Qui fait la requête.
 * - open : comptes désactivés, tout le monde a tous les droits (comme avant).
 * - anonymous : pas de jeton Cloudflare valable (accès direct au serveur…).
 * - unknown : jeton valable, mais adresse sans compte → « Demander un accès ».
 * - account : compte connu (en attente, actif, refusé ou bloqué). Pendant
 *   « Voir comme », account est le compte regardé et realAccount l'administrateur.
 *
 * coupees : permissions d'un module coupé dans le panel, et celles qui modifient quand le site est
 * en lecture seule. Personne ne les a, administrateur compris : viewerCan() répond non, et les
 * prix d'un module coupé ne partent pas dans la page.
 */
export type Viewer =
  | { kind: "open"; coupees?: Permission[] }
  | { kind: "anonymous"; error: string }
  | { kind: "unknown"; email: string; seulResponsable?: boolean }
  | { kind: "account"; account: AccountWithRole; perms: Permission[]; realAccount: AccountWithRole | null; seulResponsable?: boolean; coupees?: Permission[] };

export type AccountWithRole = Account & { role: Role | null };

export const VIEW_AS_COOKIE = "rl_view_as";
const SECRET_KEY = "authSecret";
const SEEN_EVERY_MS = 5 * 60 * 1000;

/** Clé secrète de l'appli (signature du cookie « Voir comme »), créée au premier besoin. */
async function appSecret(): Promise<string> {
  const row = await prisma.setting.findUnique({ where: { key: SECRET_KEY } });
  if (typeof row?.value === "string" && row.value.length >= 32) return row.value;
  const secret = randomBytes(32).toString("base64url");
  await prisma.setting.upsert({
    where: { key: SECRET_KEY },
    update: {},
    create: { key: SECRET_KEY, value: secret },
  });
  const again = await prisma.setting.findUnique({ where: { key: SECRET_KEY } });
  return typeof again?.value === "string" ? again.value : secret;
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Valeur du cookie « Voir comme » : compte regardé, lié à l'administrateur qui regarde. */
export async function viewAsCookieValue(targetId: number, adminId: number): Promise<string> {
  const payload = `${targetId}.${adminId}`;
  return `${payload}.${sign(await appSecret(), payload)}`;
}

async function readViewAs(raw: string | undefined, adminId: number): Promise<number | null> {
  if (!raw) return null;
  const [target, admin, mac] = raw.split(".");
  if (!target || !admin || !mac || Number(admin) !== adminId) return null;
  const expected = Buffer.from(sign(await appSecret(), `${target}.${admin}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const id = Number(target);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** E-mail vérifié de la requête en cours (null si pas de jeton valable). */
export async function verifiedEmail(): Promise<{ email: string } | { error: string }> {
  const c = await cookies();
  // Plateforme : cookie de session posé par /auth/retour après la connexion par Authentik.
  if (authMode() === "oidc") {
    const secret = sessionSecret();
    if (!secret) return { error: "Connexion mal réglée sur le serveur (RECIPELOG_SESSION_SECRET manquant)." };
    const check = verifySession(c.get(SESSION_COOKIE)?.value, secret);
    if (check.ok) return { email: check.session.email };
    return {
      error:
        check.reason === "absent"
          ? "Tu n'es pas connecté."
          : "Ta session a expiré ou n'est plus valable : reconnecte-toi.",
    };
  }
  const settings = await getAuthSettings();
  const h = await headers();
  const token = tokenFromRequest(h.get("cf-access-jwt-assertion"), c.get("CF_Authorization")?.value);
  if (!token) return { error: "Aucun jeton Cloudflare reçu : le site n'a pas été ouvert par son adresse Cloudflare." };
  const check = await verifyCloudflareJwt(token, settings);
  return check.ok ? { email: check.email } : { error: check.error };
}

/** Version du hub : ce que la charte range dans Administration, réservé aux admins du hub. */
const ADMIN_DU_HUB: Permission[] = ["mcp.manage", "accounts.manage"];

export const getViewer = cache(async (): Promise<Viewer> => {
  const viewer = await quiVient();
  if (viewer.kind !== "open" && viewer.kind !== "account") return viewer;
  const { off, lecture } = await droits();
  const coupees = [...new Set([...((viewer.kind === "open" && viewer.coupees) || []), ...permissionsCoupees(off), ...(lecture ? PERMISSIONS_ECRITURE : [])])];
  return coupees.length ? { ...viewer, coupees } : viewer;
});

async function quiVient(): Promise<Viewer> {
  // Outils MCP appelés avec la clé secrète (voir lib/auth/service.ts).
  if (currentService()) return { kind: "open" };
  // Hub : la personne vérifiée par la façade.
  if (authMode() === "hub") {
    const personne = personneHub(await headers());
    if (!personne) return { kind: "anonymous", error: "Passe par la Passerelle." };
    return personne.admin ? { kind: "open" } : { kind: "open", coupees: ADMIN_DU_HUB };
  }
  const settings = await getAuthSettings();
  if (!settings.enabled) return { kind: "open" };

  const who = await verifiedEmail();
  if ("error" in who) return { kind: "anonymous", error: who.error };

  let account = await prisma.account.findUnique({ where: { email: who.email }, include: { role: true } });
  // Compte de maintenance (.env du serveur) : toujours administrateur actif.
  if (isMaintenanceEmail(who.email) && (!account || account.status !== "active" || !account.role?.isAdmin)) {
    account = await ensureMaintenanceAccount(who.email);
  }
  // Plateforme : le responsable du client devient administrateur à sa première connexion.
  if (
    authMode() === "oidc" &&
    isResponsableEmail(who.email) &&
    !isMaintenanceEmail(who.email) &&
    (!account || account.status === "pending") &&
    !(await responsableDejaPromu(who.email))
  ) {
    account = await ensureResponsableAccount(who.email);
  }
  // Plateforme, module « Utilisateurs » coupé dans le panel : seul le responsable (et les
  // administrateurs) entrent ; les autres comptes sont gardés mais ne peuvent plus se connecter.
  if (
    authMode() === "oidc" &&
    !isMaintenanceEmail(who.email) &&
    !isResponsableEmail(who.email) &&
    !(account?.status === "active" && account.role?.isAdmin) &&
    (await modulesCoupes()).has("utilisateurs")
  ) {
    if (!account) return { kind: "unknown", email: who.email, seulResponsable: true };
    return { kind: "account", account: { ...account, status: "blocked" }, perms: [], realAccount: null, seulResponsable: true };
  }
  if (!account) return { kind: "unknown", email: who.email };

  if (!account.lastSeenAt || Date.now() - account.lastSeenAt.getTime() > SEEN_EVERY_MS) {
    await prisma.account.update({ where: { id: account.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }

  const perms = account.status === "active" ? rolePermissions(account.role) : [];
  if (perms.includes("accounts.manage")) {
    const targetId = await readViewAs((await cookies()).get(VIEW_AS_COOKIE)?.value, account.id);
    if (targetId && targetId !== account.id) {
      const target = await prisma.account.findUnique({ where: { id: targetId }, include: { role: true } });
      if (target && canBeViewedAs(target)) {
        return { kind: "account", account: target, perms: rolePermissions(target.role), realAccount: account };
      }
    }
  }
  return { kind: "account", account, perms, realAccount: null };
}

/** Crée ou répare le compte de maintenance, sans rien écrire au journal. */
async function ensureMaintenanceAccount(email: string): Promise<AccountWithRole> {
  const role =
    (await prisma.role.findFirst({ where: { isAdmin: true }, orderBy: { id: "asc" } })) ??
    (await prisma.role.create({ data: { name: "Administrateur", isAdmin: true } }));
  return prisma.account.upsert({
    where: { email },
    update: { roleId: role.id, status: "active" },
    create: { email, roleId: role.id, status: "active", approvedAt: new Date() },
    include: { role: true },
  });
}

/**
 * La promotion automatique du responsable ne se fait qu'UNE fois : si son compte est
 * ensuite supprimé ou remis en attente par un autre administrateur, il ne revient pas
 * tout seul comme administrateur à sa prochaine visite.
 */
const RESPONSABLE_KEY = "responsablePromu";
async function responsableDejaPromu(email: string): Promise<boolean> {
  const row = await prisma.setting.findUnique({ where: { key: RESPONSABLE_KEY } });
  if (row?.value === email) return true;
  // Sites créés avant ce réglage : le journal des comptes garde la trace de la promotion.
  const trace = await prisma.auditLog.findFirst({ where: { actorEmail: email, action: { in: ["responsable", "responsable_active"] } }, select: { id: true } });
  return !!trace;
}

/**
 * Compte du responsable (RECIPELOG_RESPONSABLE_EMAIL) : actif, Administrateur,
 * visible dans la liste des comptes, une ligne au journal à sa création.
 * Ensuite il se gère comme les autres (le dernier administrateur reste protégé).
 */
async function ensureResponsableAccount(email: string): Promise<AccountWithRole> {
  const role =
    (await prisma.role.findFirst({ where: { isAdmin: true }, orderBy: { id: "asc" } })) ??
    (await prisma.role.create({ data: { name: "Administrateur", isAdmin: true } }));
  const existed = await prisma.account.findUnique({ where: { email }, select: { id: true } });
  const account = await prisma.account.upsert({
    where: { email },
    update: { roleId: role.id, status: "active", approvedAt: new Date() },
    create: { email, roleId: role.id, status: "active", approvedAt: new Date() },
    include: { role: true },
  });
  await prisma.setting
    .upsert({ where: { key: RESPONSABLE_KEY }, update: { value: email }, create: { key: RESPONSABLE_KEY, value: email } })
    .catch(() => {});
  await audit(email, existed ? "responsable_active" : "responsable");
  return account;
}

/** « Voir comme » : seulement un compte actif, avec un rôle, qui n'est pas administrateur. */
export function canBeViewedAs(target: AccountWithRole): boolean {
  return target.status === "active" && !!target.role && !target.role.isAdmin;
}

/** Le visiteur peut-il faire ça ? (son rôle le permet, le module est allumé et le site n'est pas en lecture seule) */
export function viewerCan(viewer: Viewer, access: Access): boolean {
  if (access !== "read" && (viewer.kind === "open" || viewer.kind === "account") && viewer.coupees?.includes(access)) return false;
  return roleCan(viewer, access);
}

/**
 * Ce que permet le rôle seul, sans regarder les modules ni la lecture seule. Sert à l'export : le
 * client récupère les prix qu'il a saisis même si le module n'est plus dans son offre.
 */
export function roleCan(viewer: Viewer, access: Access): boolean {
  // Mode démo : comptes, clé MCP et réglages du site fermés à tout le monde.
  if (demoBlocks(access)) return false;
  if (viewer.kind === "open") return true;
  if (viewer.kind !== "account" || viewer.account.status !== "active" || !viewer.account.role) return false;
  return access === "read" || viewer.perms.includes(access);
}

/** Permissions du visiteur (toutes quand les comptes sont désactivés). */
export function viewerPermissions(viewer: Viewer): Permission[] {
  const all =
    viewer.kind === "open"
      ? rolePermissions({ isAdmin: true, permissions: [] })
      : viewer.kind === "account" && viewerCan(viewer, "read")
        ? viewer.perms
        : [];
  const coupees = viewer.kind === "open" || viewer.kind === "account" ? viewer.coupees : undefined;
  return all.filter((p) => !demoBlocks(p) && !coupees?.includes(p));
}

/** Le vrai compte derrière la requête (l'administrateur pendant « Voir comme »). */
export function realAccountOf(viewer: Viewer): AccountWithRole | null {
  if (viewer.kind !== "account") return null;
  return viewer.realAccount ?? viewer.account;
}

/** Le vrai compte s'il peut gérer les comptes (même pendant « Voir comme »), sinon null. */
export function realManager(viewer: Viewer): AccountWithRole | null {
  const real = realAccountOf(viewer);
  return real && real.status === "active" && rolePermissions(real.role).includes("accounts.manage") ? real : null;
}
