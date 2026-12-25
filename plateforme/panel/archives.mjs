// Clients supprimés : leurs archives, la date où elles s'effacent, et le nettoyage de la nuit.
// « Supprimer » un client (recipelog-instance supprimer) range sa base, ses fichiers et ses
// sauvegardes dans archives/<nom>-<AAAAMMJJ-HHMMSS>/. Le panel (Clients → Clients supprimés)
// les montre, et peut les faire revenir ou les effacer.
//
//   archives/reglages.json        { jours: 180 }   durée de garde, réglée dans le panel
//   archives/<id>/suivi.json      { prevenuLe, garderJusque }
//   archives/<id>/droits.json     modules, limites, offre, lectures IA et places du client,
//                                 notés au moment de la suppression pour les lui rendre s'il revient
//
// Rien ne s'efface sans prévenir : une notification part PREAVIS jours avant, et l'archive
// attend toujours ces jours-là en entier, même si la durée de garde vient d'être raccourcie.
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { taille } from "./surveillance.mjs";

const ID_RE = /^([a-z0-9][a-z0-9-]{0,30}[a-z0-9])-([0-9]{4})([0-9]{2})([0-9]{2})-([0-9]{2})([0-9]{2})([0-9]{2})$/;
const JOUR = 86400000;
export const PREAVIS = 7;
/** Durées proposées. 180 jours au plus : les conditions de vente promettent 6 mois. */
export const DUREES = [30, 90, 180];
const DUREE_DEFAUT = 180;

export class RefusArchive extends Error {}

const dossier = (donnees) => `${donnees}/archives`;

async function lireJson(f, defaut) {
  try {
    const j = JSON.parse(await readFile(f, "utf8"));
    return j && typeof j === "object" ? j : defaut;
  } catch {
    return defaut;
  }
}
async function ecrireJson(f, v) {
  const tmp = `${f}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(v, null, 1), { mode: 0o600 });
  await rename(tmp, f);
}

/** « maison-20261224-101500 » → { nom, supprimeLe } ; null si ce n'est pas une archive. */
export function lireId(id) {
  const m = ID_RE.exec(String(id ?? ""));
  if (!m) return null;
  const [, nom, a, mo, j, h, mi, s] = m;
  // Heure locale : c'est « date » de la machine qui a donné son nom à l'archive.
  const d = new Date(Number(a), Number(mo) - 1, Number(j), Number(h), Number(mi), Number(s));
  return Number.isNaN(d.getTime()) ? null : { nom, supprimeLe: d };
}

/**
 * Quand l'archive s'efface. `prevenu` : la notification est partie pour cette date-là.
 * Sans notification, la date est au plus tôt dans PREAVIS jours.
 */
export function echeance(supprimeLe, suivi, jours, maintenant = Date.now()) {
  const garder = Date.parse(suivi?.garderJusque ?? "") || 0;
  const voulue = Math.max(supprimeLe.getTime() + jours * JOUR, garder);
  const le = Date.parse(suivi?.prevenuLe ?? "") || 0;
  // Une notification envoyée pour une date d'avant (durée rallongée depuis) ne compte plus.
  const prevenu = le > 0 && le >= voulue - PREAVIS * JOUR;
  return { prevenu, aPrevenir: !prevenu && maintenant >= voulue - PREAVIS * JOUR, date: new Date(Math.max(voulue, (prevenu ? le : maintenant) + PREAVIS * JOUR)) };
}

export async function reglage(donnees) {
  const r = await lireJson(`${dossier(donnees)}/reglages.json`, {});
  return DUREES.includes(r.jours) ? r.jours : DUREE_DEFAUT;
}

export async function regler(donnees, corps) {
  if (!DUREES.includes(corps?.jours)) throw new RefusArchive(`Durée de garde : ${DUREES.join(", ")} jours.`);
  await mkdir(dossier(donnees), { recursive: true });
  await ecrireJson(`${dossier(donnees)}/reglages.json`, { jours: corps.jours });
  return corps.jours;
}

// Une archive ne change plus : sa taille n'est mesurée qu'une fois (elle peut contenir des
// milliers de photos).
const tailles = new Map();
async function tailleDe(chemin, id) {
  if (!tailles.has(id)) tailles.set(id, await taille(chemin));
  return tailles.get(id);
}
const present = (f) => stat(f).then((s) => s.size > 0, () => false);

/** Toutes les archives, la plus récente d'abord. */
export async function lister(donnees, maintenant = Date.now()) {
  const racine = dossier(donnees);
  const jours = await reglage(donnees);
  const ids = (await readdir(racine, { withFileTypes: true }).catch(() => [])).filter((x) => x.isDirectory()).map((x) => x.name);
  const sortie = [];
  for (const id of ids) {
    const lu = lireId(id);
    if (!lu) continue;
    const chemin = `${racine}/${id}`;
    const [suivi, base, fichiers, sauvegardes, octets] = await Promise.all([
      lireJson(`${chemin}/suivi.json`, {}),
      present(`${chemin}/base.dump`),
      present(`${chemin}/fichiers.tar.gz`),
      readdir(`${chemin}/sauvegardes`).then((l) => l.filter((x) => /^[0-9]{8}-[0-9]{6}$/.test(x)).length, () => 0),
      tailleDe(chemin, id),
    ]);
    const e = echeance(lu.supprimeLe, suivi, jours, maintenant);
    sortie.push({
      id,
      nom: lu.nom,
      supprimeLe: lu.supprimeLe.toISOString(),
      effaceLe: e.date.toISOString(),
      prevenu: e.prevenu,
      aPrevenir: e.aPrevenir,
      complete: base && fichiers,
      sauvegardes,
      taille: octets,
    });
  }
  for (const id of tailles.keys()) if (!ids.includes(id)) tailles.delete(id);
  return sortie.sort((a, b) => b.supprimeLe.localeCompare(a.supprimeLe));
}

export async function resume(donnees) {
  return { archives: await lister(donnees), jours: await reglage(donnees), durees: DUREES, preavis: PREAVIS };
}

async function trouver(donnees, id) {
  const lu = lireId(id);
  if (!lu || !(await stat(`${dossier(donnees)}/${id}`).then((s) => s.isDirectory(), () => false))) throw new RefusArchive("Archive introuvable : elle a peut-être déjà été effacée.");
  return lu;
}
export const nomDe = async (donnees, id) => (await trouver(donnees, id)).nom;

/** Repousse l'effacement de `jours` jours ; une nouvelle notification partira avant. */
export async function garder(donnees, id, jours = 30) {
  await trouver(donnees, id);
  const a = (await lister(donnees)).find((x) => x.id === id);
  const f = `${dossier(donnees)}/${id}/suivi.json`;
  const suivi = await lireJson(f, {});
  const jusque = new Date(Date.parse(a.effaceLe) + jours * JOUR).toISOString();
  await ecrireJson(f, { ...suivi, garderJusque: jusque, prevenuLe: null });
  return jusque;
}

/** Après une suppression : garde les droits du client dans son archive la plus récente. */
export async function noterDroits(donnees, nom, droits) {
  const a = (await lister(donnees)).find((x) => x.nom === nom);
  if (a) await ecrireJson(`${dossier(donnees)}/${a.id}/droits.json`, droits);
}
export const lireDroits = (donnees, id) => lireJson(`${dossier(donnees)}/${id}/droits.json`, {});

/**
 * Le tour de la nuit : prévient PREAVIS jours avant, puis efface ce dont la date est passée.
 * prevenir(archive) envoie la notification ; effacer(archive) rend { ok }.
 */
export async function tour(donnees, { prevenir, effacer }, maintenant = Date.now()) {
  const prevenues = [];
  const effacees = [];
  for (const a of await lister(donnees, maintenant)) {
    if (a.aPrevenir) {
      const f = `${dossier(donnees)}/${a.id}/suivi.json`;
      await ecrireJson(f, { ...(await lireJson(f, {})), prevenuLe: new Date(maintenant).toISOString() });
      await prevenir(a);
      prevenues.push(a.nom);
    } else if (a.prevenu && Date.parse(a.effaceLe) <= maintenant) {
      const r = await effacer(a);
      if (r.ok) effacees.push(a.nom);
    }
  }
  return { prevenues, effacees };
}
