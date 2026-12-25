"use client";

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Check, Eye, History, KeyRound, Mail, Pencil, Plus, Power, Shield, Trash2, UserCheck, UserPlus, Users, X } from "lucide-react";
import {
  approveAccount,
  deleteAccount,
  deleteRole,
  disableAccounts,
  enableAccounts,
  inviteMember,
  resendInvitation,
  refuseAccount,
  saveCloudflareSettings,
  saveRole,
  setAccountBlocked,
  setAccountRole,
  startViewAs,
  testCloudflare,
} from "@/app/actions/accounts";
import type { ActionResult } from "@/lib/actionResult";
import { PERMISSIONS, permissionGroups, STATUS_LABEL } from "@/lib/auth/permissions";
import { ModalOverlay } from "@/components/ModalOverlay";
import { useModule, usePermissionsCoupees } from "@/components/auth/Permissions";
import { Help } from "@/components/ui/Help";
import { demander } from "@/components/ui/demander";

export type RoleInfo = {
  id: number;
  name: string;
  isAdmin: boolean;
  permissions: string[];
  categoryIds: number[];
  accounts: number;
};
export type CategoryInfo = { id: number; name: string; color: string | null };
export type AccountInfo = {
  id: number;
  email: string;
  roleId: number | null;
  status: keyof typeof STATUS_LABEL;
  createdAt: string;
  lastSeenAt: string | null;
  isMe: boolean;
};
export type AuditInfo = { id: number; at: string; text: string; detail: string | null };
/** Plateforme (connexion par Authentik) : places de l'offre, lues auprès de la passerelle. */
export type TeamInfo = { used: number | null; max: number | null; error: string | null };

const DAY = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" });
const DAY_TIME = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });

/** Réglages → Comptes : connexion Cloudflare, demandes, comptes, rôles et journal. */
export function AccountsManager({
  platform,
  enabled,
  forcedOff,
  team,
  aud,
  roles,
  categories,
  accounts,
  log,
  rolesFixes = false,
  rolesMax = null,
}: {
  /** null : installation classique (Cloudflare). */
  platform: TeamInfo | null;
  enabled: boolean;
  forcedOff: boolean;
  team: string;
  aud: string;
  roles: RoleInfo[];
  categories: CategoryInfo[];
  accounts: AccountInfo[];
  log: AuditInfo[];
  /** Plateforme, module « Rôles » coupé : seulement Administrateur et Membre. */
  rolesFixes?: boolean;
  /** Plateforme : nombre de rôles (hors Administrateur) permis par l'offre. */
  rolesMax?: number | null;
}) {
  const router = useRouter();
  const recettes = useModule()("recettes");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<RoleInfo | "new" | null>(null);

  /** Lance une action, affiche son erreur éventuelle et recharge la page. */
  const run = async (fn: () => Promise<ActionResult & { notice?: string }>, confirmText?: string) => {
    if (confirmText && !await demander(confirmText)) return;
    setError(null);
    setNotice(null);
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) setError(r.error);
        else if (r.notice) setNotice(r.notice);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      router.refresh();
    });
  };

  // Rôles que l'on peut donner (sans le module « Rôles » : Administrateur et Membre).
  const choix = rolesFixes ? roles.filter((r) => r.isAdmin || r.name === "Membre") : roles;
  const defaultRole = choix.find((r) => !r.isAdmin) ?? choix[0];
  const rolesCrees = roles.filter((r) => !r.isAdmin).length;
  const plein = rolesMax != null && rolesCrees >= rolesMax;
  const requests = accounts.filter((a) => a.status === "pending");
  const members = accounts.filter((a) => a.status === "active" || a.status === "blocked");
  const refused = accounts.filter((a) => a.status === "refused");
  const roleName = (id: number | null) => roles.find((r) => r.id === id)?.name ?? "Sans rôle";

  return (
    <>
      {platform ? (
        <Team info={platform} enabled={enabled} roles={choix} defaultRoleId={defaultRole?.id} run={run} pending={pending} />
      ) : (
        <Connection enabled={enabled} forcedOff={forcedOff} team={team} aud={aud} run={run} pending={pending} />
      )}

      {error && <p className="acct-msg err" role="alert">{error}</p>}
      {notice && <p className="acct-msg ok" role="status">{notice}</p>}

      <div className="sect-title">
        <h2>Demandes en attente</h2>
        <span className="acct-count">{requests.length}</span>
      </div>
      {requests.length === 0 ? (
        <p className="set-note">
          {platform
            ? "Aucune demande. Les personnes que tu invites ont leur compte tout de suite : elles n'apparaissent pas ici."
            : "Aucune demande. Une personne autorisée dans Cloudflare qui arrive sur le site pour la première fois apparaît ici."}
        </p>
      ) : (
        <div className="fl-list">
          {requests.map((a) => (
            <RequestRow key={a.id} account={a} roles={choix} defaultRoleId={defaultRole?.id} run={run} pending={pending} />
          ))}
        </div>
      )}

      <div className="sect-title">
        <h2>Comptes</h2>
        <span className="acct-count">{members.length}</span>
        {platform && (
          <Help title="Comptes de l'équipe">
            « Renvoyer l&apos;invitation » envoie de nouveau à la personne l&apos;e-mail « Choisis ton mot de passe »
            (s&apos;il est perdu, arrivé dans les indésirables, ou trop ancien). Supprimer un compte retire aussi la
            personne de l&apos;équipe : elle ne peut plus se connecter et sa place se libère. Bloquer la garde dans
            l&apos;équipe (sa place reste prise) mais l&apos;empêche d&apos;entrer.
          </Help>
        )}
      </div>
      {members.length === 0 ? (
        <p className="set-note">Aucun compte pour l&apos;instant : le tien est créé quand tu actives les comptes.</p>
      ) : (
        <div className="fl-list">
          {members.map((a) => (
            <div key={a.id} className="fl-row acct-row">
              <span className="acct-av">{a.email[0]}</span>
              <span className="acct-main">
                <span className="acct-mail">
                  {a.email}
                  {a.isMe && " (toi)"}
                </span>
                <span className="acct-sub">
                  {a.status === "blocked" ? "Bloqué · " : ""}
                  {a.lastSeenAt ? `Vu le ${DAY_TIME.format(new Date(a.lastSeenAt))}` : "Jamais venu"}
                </span>
              </span>
              <span className="acct-actions">
                <select
                  className="acct-select"
                  aria-label={`Rôle de ${a.email}`}
                  value={a.roleId ?? ""}
                  disabled={pending || a.isMe}
                  title={a.isMe ? "Tu ne peux pas changer ton propre rôle" : undefined}
                  onChange={(e) => run(() => setAccountRole(a.id, Number(e.target.value)))}
                >
                  {a.roleId === null && <option value="">Sans rôle</option>}
                  {roles.filter((r) => choix.includes(r) || r.id === a.roleId).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {!a.isMe && (
                  <>
                    {a.status === "active" && !roles.find((r) => r.id === a.roleId)?.isAdmin && a.roleId !== null && (
                      <button
                        type="button"
                        className="fl-btn fl-btn-secondary"
                        disabled={pending || !enabled}
                        title={enabled ? `Voir le site avec les permissions de ${roleName(a.roleId)}` : "Active d'abord les comptes"}
                        onClick={() =>
                          run(async () => {
                            const r = await startViewAs(a.id);
                            if (r.ok) window.location.href = "/";
                            return r;
                          })
                        }
                      >
                        <Eye size={14} /> Voir comme
                      </button>
                    )}
                    <button
                      type="button"
                      className="fl-btn fl-btn-secondary"
                      disabled={pending}
                      onClick={() =>
                        a.status === "blocked"
                          ? run(() => setAccountBlocked(a.id, false))
                          : run(() => setAccountBlocked(a.id, true), `Bloquer ${a.email} ? Il ne pourra plus entrer tant que tu ne le débloques pas.`)
                      }
                    >
                      {a.status === "blocked" ? <UserCheck size={14} /> : <Ban size={14} />}
                      {a.status === "blocked" ? "Débloquer" : "Bloquer"}
                    </button>
                    {platform && (
                      <button
                        type="button"
                        className="fl-btn fl-btn-secondary"
                        disabled={pending}
                        title="Renvoyer l'e-mail « Choisis ton mot de passe »"
                        onClick={() =>
                          run(async () => {
                            const r = await resendInvitation(a.id);
                            return r.ok ? { ok: true, notice: `Invitation renvoyée à ${a.email}.` } : r;
                          })
                        }
                      >
                        <Mail size={14} /> Renvoyer l&apos;invitation
                      </button>
                    )}
                    <button
                      type="button"
                      className="fl-btn fl-btn-danger fl-btn-icon"
                      aria-label={`Supprimer ${a.email}`}
                      title="Supprimer"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => deleteAccount(a.id),
                          platform
                            ? `Supprimer le compte de ${a.email} ? Il est aussi retiré de l'équipe : il ne pourra plus se connecter, et sa place se libère.`
                            : `Supprimer le compte de ${a.email} ? S'il revient, il devra redemander un accès.`,
                        )
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {refused.length > 0 && (
        <>
          <div className="sect-title">
            <h2>Demandes refusées</h2>
            <span className="acct-count">{refused.length}</span>
          </div>
          <div className="fl-list">
            {refused.map((a) => (
              <RequestRow key={a.id} account={a} roles={choix} defaultRoleId={defaultRole?.id} run={run} pending={pending} refused />
            ))}
          </div>
        </>
      )}

      <div className="sect-title">
        <h2>Rôles</h2>
        {!rolesFixes && (
          <button
            type="button"
            className="fl-btn fl-btn-secondary"
            disabled={plein}
            title={plein ? `Ton offre comprend ${rolesMax} rôle${rolesMax! > 1 ? "s" : ""} en plus d'Administrateur` : undefined}
            onClick={() => setEditing("new")}
          >
            <Plus size={14} /> Nouveau rôle
          </button>
        )}
      </div>
      {rolesFixes && (
        <p className="set-note">
          Ton offre comprend deux rôles : Administrateur (tout) et Membre (tout sauf les comptes, la clé Claude et la mise à jour du site).
          Pour créer tes propres rôles (Apprenti, Chef…), demande les rôles personnalisés à RecipeLog.
        </p>
      )}
      {!rolesFixes && plein && (
        <p className="set-note">Tu as atteint les {rolesMax} rôles de ton offre : supprime-en un ou demande-en plus à RecipeLog.</p>
      )}
      <div className="fl-list">
        {(rolesFixes ? roles.filter((r) => choix.includes(r) || r.accounts > 0) : roles).map((r) => (
          <div key={r.id} className="fl-row acct-row">
            <span className="acct-av">{r.isAdmin ? <Shield size={16} /> : <KeyRound size={16} />}</span>
            <span className="acct-main">
              <span className="acct-mail">{r.name}</span>
              <span className="acct-sub">
                {r.isAdmin ? "Toutes les permissions" : `${r.permissions.length} permission${r.permissions.length > 1 ? "s" : ""} sur ${PERMISSIONS.length}`}
                {" · "}
                {r.accounts} compte{r.accounts > 1 ? "s" : ""}
                {recettes && !r.isAdmin && !r.permissions.includes("recipes.view_all") && (
                  <>
                    <br />
                    {r.categoryIds.length
                      ? `Voit seulement : ${categories.filter((c) => r.categoryIds.includes(c.id)).map((c) => c.name).join(", ")}`
                      : "Ne voit aucune recette (aucune catégorie cochée)"}
                  </>
                )}
              </span>
            </span>
            {!r.isAdmin && !rolesFixes && (
              <span className="acct-actions">
                <button type="button" className="fl-btn fl-btn-secondary" onClick={() => setEditing(r)}>
                  <Pencil size={14} /> Modifier
                </button>
                <button
                  type="button"
                  className="fl-btn fl-btn-danger fl-btn-icon"
                  aria-label={`Supprimer le rôle ${r.name}`}
                  title="Supprimer"
                  disabled={pending}
                  onClick={() => run(() => deleteRole(r.id), `Supprimer le rôle « ${r.name} » ?`)}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
      {roles.length <= 1 && !rolesFixes && (
        <p className="set-note">Crée un rôle (Apprenti, Chef…) et coche ce qu&apos;il permet ; tu le donnes ensuite aux comptes.</p>
      )}

      <div className="sect-title">
        <h2>Journal</h2>
      </div>
      {log.length === 0 ? (
        <p className="set-note">Rien pour l&apos;instant.</p>
      ) : (
        <div className="fl-card acct-log">
          {log.map((l) => (
            <div key={l.id}>
              <History size={12} style={{ display: "inline", marginRight: 6, color: "var(--muted)" }} />
              <time>{DAY_TIME.format(new Date(l.at))}</time>
              {l.text}
              {l.detail && <span style={{ color: "var(--muted)" }}> ({l.detail})</span>}
            </div>
          ))}
        </div>
      )}

      {editing && <RoleEditor role={editing === "new" ? null : editing} categories={categories} onClose={() => setEditing(null)} />}
    </>
  );
}

function RequestRow({
  account: a,
  roles,
  defaultRoleId,
  run,
  pending,
  refused,
}: {
  account: AccountInfo;
  roles: RoleInfo[];
  defaultRoleId: number | undefined;
  run: (fn: () => Promise<ActionResult>, confirmText?: string) => void;
  pending: boolean;
  refused?: boolean;
}) {
  const [roleId, setRoleId] = useState<number | undefined>(defaultRoleId);
  return (
    <div className="fl-row acct-row">
      <span className="acct-av">{a.email[0]}</span>
      <span className="acct-main">
        <span className="acct-mail">{a.email}</span>
        <span className="acct-sub">Demande du {DAY.format(new Date(a.createdAt))}</span>
      </span>
      <span className="acct-actions">
        <select
          className="acct-select"
          aria-label="Rôle à donner"
          value={roleId ?? ""}
          onChange={(e) => setRoleId(Number(e.target.value))}
        >
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="fl-btn fl-btn-primary"
          disabled={pending || roleId === undefined}
          onClick={() => roleId !== undefined && run(() => approveAccount(a.id, roleId))}
        >
          <Check size={14} /> Accepter
        </button>
        {refused ? (
          <button
            type="button"
            className="fl-btn fl-btn-danger fl-btn-icon"
            aria-label={`Supprimer ${a.email}`}
            disabled={pending}
            onClick={() => run(() => deleteAccount(a.id), `Effacer la demande de ${a.email} ? S'il revient, il pourra redemander un accès.`)}
          >
            <Trash2 size={14} />
          </button>
        ) : (
          <button type="button" className="fl-btn fl-btn-secondary" disabled={pending} onClick={() => run(() => refuseAccount(a.id))}>
            <X size={14} /> Refuser
          </button>
        )}
      </span>
    </div>
  );
}

/** Plateforme : connexion par RecipeLog en ligne, places de l'offre et « Inviter un collaborateur ». */
function Team({
  info,
  enabled,
  roles,
  defaultRoleId,
  run,
  pending,
}: {
  info: TeamInfo;
  enabled: boolean;
  roles: RoleInfo[];
  defaultRoleId: number | undefined;
  run: (fn: () => Promise<ActionResult & { notice?: string }>, confirmText?: string) => void;
  pending: boolean;
}) {
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState<number | undefined>(defaultRoleId);
  const full = info.max !== null && info.used !== null && info.used >= info.max;

  return (
    <>
      <div className="sect-title" style={{ marginTop: 0 }}>
        <h2>Équipe</h2>
      </div>
      <div className="acct-card">
        <p className="acct-msg" style={{ color: enabled ? "var(--accent-2)" : "var(--soft)" }}>
          <Users size={14} style={{ display: "inline", marginRight: 6 }} />
          {enabled
            ? "Chaque personne se connecte avec son e-mail et son mot de passe, et ne fait que ce que son rôle permet."
            : "Comptes coupés par le serveur (RECIPELOG_AUTH_OFF=1) : tout le monde a tous les droits."}
        </p>
        <p className="acct-msg">
          <b>Places utilisées : </b>
          {info.error
            ? "inconnues pour l'instant"
            : `${info.used} / ${info.max === null ? "sans limite" : `${info.max} utilisateurs`}`}{" "}
          <Help title="Places utilisées">
            Le nombre de personnes de ton équipe qui peuvent se connecter, sur le nombre de places compris dans ton
            offre. Une place se libère quand tu supprimes un compte. Il te faut plus de places ? Demande-les à
            RecipeLog.
          </Help>
        </p>
        {info.error && <p className="acct-msg err">{info.error}</p>}
        {full && (
          <p className="acct-msg err">
            Toutes les places sont prises : retire quelqu&apos;un de l&apos;équipe, ou demande plus de places à RecipeLog.
          </p>
        )}
        <form
          className="acct-invite"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            const value = email.trim();
            if (!value || roleId === undefined) return;
            run(async () => {
              const r = await inviteMember(value, roleId);
              if (r.ok) setEmail("");
              return r.ok ? { ok: true, notice: r.notice ?? `Invitation envoyée à ${value.toLowerCase()}.` } : r;
            });
          }}
        >
          <label>
            <span>
              E-mail du collaborateur{" "}
              <Help title="E-mail du collaborateur">
                L&apos;adresse de la personne à inviter. Elle reçoit un e-mail « Choisis ton mot de passe » de
                auth.recipelog.cc, puis se connecte au site avec cette adresse et ce mot de passe.
              </Help>
            </span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="prenom@exemple.fr"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          <label>
            <span>
              Rôle{" "}
              <Help title="Rôle du collaborateur">
                Ce que la personne pourra faire sur le site (voir la liste des rôles plus bas). Tu peux le changer plus
                tard dans la liste des comptes.
              </Help>
            </span>
            <select
              className="acct-select"
              aria-label="Rôle du collaborateur"
              value={roleId ?? ""}
              onChange={(e) => setRoleId(Number(e.target.value))}
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <div className="acct-actions">
            <button type="submit" className="fl-btn fl-btn-primary" disabled={pending || !enabled || !email.trim() || roleId === undefined || full}>
              <UserPlus size={14} /> {pending ? "Envoi…" : "Inviter un collaborateur"}
            </button>
            <Help title="Inviter un collaborateur">
              Crée le compte de connexion de la personne, la met dans ton équipe (elle prend une place) et lui envoie
              l&apos;e-mail pour choisir son mot de passe. Son compte est actif tout de suite, avec le rôle choisi. Si
              elle oublie son mot de passe, elle clique sur « Mot de passe oublié » sur la page de connexion.
            </Help>
          </div>
        </form>
      </div>
    </>
  );
}

/** Connexion Cloudflare (équipe + AUD), test, activation des comptes. */
function Connection({
  enabled,
  forcedOff,
  team: initialTeam,
  aud: initialAud,
  run,
  pending,
}: {
  enabled: boolean;
  forcedOff: boolean;
  team: string;
  aud: string;
  run: (fn: () => Promise<ActionResult>, confirmText?: string) => void;
  pending: boolean;
}) {
  const [team, setTeam] = useState(initialTeam);
  const [aud, setAud] = useState(initialAud);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, startTest] = useTransition();
  const saved = team.trim() === initialTeam && aud.trim() === initialAud && !!initialTeam && !!initialAud;

  return (
    <>
      <div className="sect-title" style={{ marginTop: 0 }}>
        <h2>Connexion</h2>
      </div>
      <div className="acct-card">
        <p className="acct-msg" style={{ color: enabled ? "var(--accent-2)" : "var(--soft)" }}>
          <Users size={14} style={{ display: "inline", marginRight: 6 }} />
          {enabled
            ? "Comptes activés : chaque personne doit être acceptée, et ne fait que ce que son rôle permet."
            : forcedOff
              ? "Comptes coupés par le serveur (RECIPELOG_AUTH_OFF=1 dans le .env) : tout le monde a tous les droits."
              : "Comptes désactivés : toute personne autorisée par Cloudflare a tous les droits, comme avant."}
        </p>
        <label>
          <span>
            Équipe Cloudflare{" "}
            <Help title="Équipe Cloudflare">
              Le nom de ton équipe Zero Trust. Dans Cloudflare Zero Trust → Réglages (Settings) → Team name and
              domain, c&apos;est le début de l&apos;adresse « <b>monequipe</b>.cloudflareaccess.com ». Tu peux coller
              l&apos;adresse entière.
            </Help>
          </span>
          <input value={team} onChange={(e) => setTeam(e.target.value)} placeholder="monequipe" autoCapitalize="none" spellCheck={false} />
        </label>
        <label>
          <span>
            AUD de l&apos;application{" "}
            <Help title="AUD de l'application">
              L&apos;identifiant de l&apos;application RecipeLog dans Cloudflare. Dans Zero Trust → Access →
              Applications → RecipeLog → Configurer (Overview), copie « Application Audience (AUD) Tag » : une
              longue suite de lettres et de chiffres. Il permet de vérifier que chaque visiteur est bien passé par
              Cloudflare : sans lui, quelqu&apos;un sur le réseau local pourrait se faire passer pour toi.
            </Help>
          </span>
          <input value={aud} onChange={(e) => setAud(e.target.value)} placeholder="4f3a…" autoCapitalize="none" spellCheck={false} />
        </label>
        {test && <p className={`acct-msg ${test.ok ? "ok" : "err"}`}>{test.text}</p>}
        <div className="acct-actions">
          <button
            type="button"
            className="fl-btn fl-btn-secondary"
            disabled={testing || !team.trim() || !aud.trim()}
            onClick={() =>
              startTest(async () => {
                try {
                  const r = await testCloudflare(team, aud);
                  setTest(
                    r.ok
                      ? { ok: true, text: `Ça marche : Cloudflare t'a reconnu comme ${r.email}.` }
                      : { ok: false, text: `Échec : ${r.error}` },
                  );
                } catch (e) {
                  setTest({ ok: false, text: e instanceof Error ? e.message : String(e) });
                }
              })
            }
          >
            {testing ? "Test…" : "Tester"}
          </button>
          <button
            type="button"
            className="fl-btn fl-btn-secondary"
            disabled={pending || saved || !team.trim() || !aud.trim()}
            onClick={() => run(() => saveCloudflareSettings(team, aud))}
          >
            Enregistrer
          </button>
          {enabled ? (
            <button
              type="button"
              className="fl-btn fl-btn-danger"
              disabled={pending}
              onClick={() =>
                run(
                  () => disableAccounts(),
                  "Désactiver les comptes ? Toute personne autorisée par Cloudflare aura de nouveau tous les droits. Les comptes et les rôles sont gardés.",
                )
              }
            >
              <Power size={14} /> Désactiver les comptes
            </button>
          ) : (
            <button
              type="button"
              className="fl-btn fl-btn-primary"
              disabled={pending || !saved || forcedOff}
              title={saved ? undefined : "Enregistre d'abord l'équipe et l'AUD"}
              onClick={() =>
                run(
                  () => enableAccounts(),
                  "Activer les comptes ? Ton adresse devient Administrateur ; les autres personnes devront demander un accès.",
                )
              }
            >
              <Power size={14} /> Activer les comptes
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** Fenêtre « Nouveau rôle » / « Modifier le rôle » : un nom et les permissions cochées. */
function RoleEditor({ role, categories, onClose }: { role: RoleInfo | null; categories: CategoryInfo[]; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(role?.name ?? "");
  // Nouveau rôle : « Voir toutes les recettes » coché d'office, à décocher pour un apprenti.
  const [checked, setChecked] = useState<Set<string>>(new Set(role?.permissions ?? ["recipes.view_all"]));
  const [cats, setCats] = useState<Set<number>>(new Set(role?.categoryIds ?? []));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = (key: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // Les permissions d'un module coupé ne sont pas proposées ; un rôle qui les avait les garde.
  const coupees = usePermissionsCoupees();
  const recettes = useModule()("recettes");
  const groupes = permissionGroups()
    .map((g) => ({ ...g, items: g.items.filter((p) => !coupees.includes(p.key) && (recettes || p.key !== "recipes.view_all")) }))
    .filter((g) => g.items.length > 0);

  return (
    <ModalOverlay title={role ? `Rôle « ${role.name} »` : "Nouveau rôle"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            try {
              const r = await saveRole(role?.id ?? null, name, [...checked], [...cats]);
              if (!r.ok) return setError(r.error);
              router.refresh();
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          });
        }}
        className="role-form"
      >
        <label className="role-name">
          <span className="fl-label">Nom du rôle</span>
          <input
            className="fl-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Apprenti, Chef, Patronne…"
            maxLength={60}
            autoFocus
          />
        </label>
        <p className="set-note">
          Coche ce que ce rôle peut faire ; ce qui reste décoché lui est interdit.{recettes && <> Tout compte actif peut consulter les recettes qu&apos;il voit.</>}
        </p>
        {groupes.map((g) => (
          <fieldset key={g.group} className="role-group">
            <legend>{g.group}</legend>
            {g.items.map((p) => (
              <Fragment key={p.key}>
              <div className="role-perm">
                <label>
                  <input type="checkbox" checked={checked.has(p.key)} onChange={() => toggle(p.key)} />
                  <span>{p.label}</span>
                </label>
                <Help title={p.label}>{p.help}</Help>
              </div>
              {p.key === "recipes.view_all" && !checked.has("recipes.view_all") && (
                <div className="role-cats">
                  <span className="fl-label">Catégories visibles</span>
                  {categories.length === 0 ? (
                    <p className="set-note">Aucune catégorie : crées-en une dans Réglages → Catégories (ex. « Boutique »).</p>
                  ) : (
                    <div className="role-cat-list">
                      {categories.map((c) => (
                        <label key={c.id} className={`role-cat${cats.has(c.id) ? " on" : ""}`}>
                          <input
                            type="checkbox"
                            checked={cats.has(c.id)}
                            onChange={() =>
                              setCats((prev) => {
                                const next = new Set(prev);
                                if (next.has(c.id)) next.delete(c.id);
                                else next.add(c.id);
                                return next;
                              })
                            }
                          />
                          <span className="dot" style={{ background: c.color ?? "var(--muted)" }} />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  )}
                  <p className="set-note">
                    Ce rôle ne voit que les recettes de ces catégories, et les sous-recettes qu&apos;elles utilisent.
                  </p>
                </div>
              )}
              </Fragment>
            ))}
          </fieldset>
        ))}
        {error && <p className="acct-msg err">{error}</p>}
        <div className="set-foot">
          <button type="button" className="fl-btn fl-btn-secondary" onClick={onClose} disabled={pending}>
            Annuler
          </button>
          <button type="submit" className="fl-btn fl-btn-primary" disabled={pending || !name.trim()}>
            {pending ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </form>
    </ModalOverlay>
  );
}
