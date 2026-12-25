// Lecture des factures par IA (lot 7), côté panel : la clé d'IA de la plateforme, les nombres par
// défaut (reglages.json, lu par la passerelle) et les compteurs tenus par la passerelle
// (usage/<client>.json). Ce que chaque client a le droit de faire est dans sa fiche (droits.mjs).
// Le moteur sert ces routes :
//   GET  /ia          état de la clé, lectures du mois et du mois d'avant
//   POST /ia/defauts  { lectures: 30, attente: 30, pages: 10 }  pour les clients sans nombre à eux :
//                     lectures par mois, documents en attente, pages par facture
//   POST /ia/cle      { fournisseur: "anthropic"|"gemini"|"openai", modele, cle, prix: { entree, sortie, ensuite? } }
//                     prix.ensuite = { des: "2027-01-01", entree, sortie } : le prix change tout seul ce jour-là ;
//                     règle l'IA de la plateforme (clé et modèle essayés avant) ; cle vide = garder celle
//                     déjà mise pour la même IA (changer seulement de modèle) ; { cle: null } la retire.
//                     La clé est écrite dans ia/cle.json (droits 600, lue par la passerelle seule) et
//                     n'est jamais renvoyée au navigateur : le panel n'en voit que les 4 derniers caractères.
import { chown, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const NOM_RE = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;
// Prix de Claude Opus 5.5 en dollars par million de mots-jetons : estimation des lectures
// comptées avant que la passerelle ne note elle-même le coût (« cout » dans usage).
const PRIX_ENTREE = Number(process.env.IA_PRIX_ENTREE ?? 4);
const PRIX_SORTIE = Number(process.env.IA_PRIX_SORTIE ?? 20);

// IA proposées pour la clé de la plateforme, avec des modèles conseillés et leur prix
// (dollars par million de jetons lus / écrits, à vérifier chez le fournisseur : modifiables dans le panel).
// societe et pays : écrits dans les textes légaux (vente.mjs) tant que cette IA est choisie. C'est la société
// qui signe avec un client européen ; pour Gemini, le nom exact est sur le compte de facturation Google.
export const IA_PROPOSEES = {
  anthropic: {
    nom: "Claude (Anthropic)",
    societe: "Anthropic Ireland, Limited",
    pays: "Irlande et États-Unis",
    ou: "https://platform.claude.com/settings/keys",
    modeles: [
      { id: "claude-haiku-5-5", nom: "Claude Haiku 5.5", note: "le moins cher, rapide", prix: { entree: 0.1, sortie: 0.5 } },
      { id: "claude-sonnet-5-5", nom: "Claude Sonnet 5.5", note: "plus précis", prix: { entree: 2, sortie: 10 } },
      { id: "claude-opus-5-5", nom: "Claude Opus 5.5", note: "le plus précis, le plus cher", prix: { entree: 4, sortie: 20 } },
    ],
  },
  gemini: {
    nom: "Gemini (Google)",
    societe: "Google LLC",
    pays: "États-Unis",
    ou: "https://aistudio.google.com/apikey",
    modeles: [
      // Les modèles Gemini 2.5 sont en fin de vie chez Google (2026) : Gemini 3.8 Flash est le modèle stable actuel.
      // Prix de lancement jusqu'au 31/12/2026, puis le double (d'après les annonces : à vérifier chez Google).
      { id: "gemini-3.8-flash", nom: "Gemini 3.8 Flash", note: "bon sur les photos et les PDF", prix: { entree: 0.75, sortie: 3.75, ensuite: { des: "2027-01-01", entree: 1.5, sortie: 7.5 } } },
    ],
  },
  openai: {
    nom: "ChatGPT (OpenAI)",
    societe: "OpenAI Ireland Limited",
    pays: "Irlande et États-Unis",
    ou: "https://platform.openai.com/api-keys",
    modeles: [
      { id: "gpt-5-mini", nom: "GPT-5 mini", note: "pas cher", prix: { entree: 0.25, sortie: 2 } },
      { id: "gpt-5-nano", nom: "GPT-5 nano", note: "le moins cher, moins précis", prix: { entree: 0.05, sortie: 0.4 } },
      { id: "gpt-5", nom: "GPT-5", note: "plus précis", prix: { entree: 1.25, sortie: 10 } },
    ],
  },
};

export class RefusIA extends Error {}

const dossier = (donnees) => `${donnees}/ia`;

async function lire(f, defaut) {
  try {
    return JSON.parse(await readFile(f, "utf8"));
  } catch {
    return defaut;
  }
}

const moisDe = (d) => d.toISOString().slice(0, 7);
function moisPrecedent(d = new Date()) {
  return moisDe(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15)));
}

/** Ce que les lectures d'un mois ont coûté, ratées comprises (gratuites pour le client, facturées par l'IA). */
export const cout = (u) => {
  const comptees = typeof u.cout === "number" ? u.cout : ((u.entree ?? 0) * PRIX_ENTREE + (u.sortie ?? 0) * PRIX_SORTIE) / 1_000_000;
  return Math.round((comptees + (u.coutRate ?? 0)) * 100) / 100;
};

// Ce qu'on montre d'une clé : jamais plus que ses 4 derniers caractères.
const masquer = (c) => `…${c.slice(-4)}`;

/** L'IA que nomment les textes légaux, { societe, pays }, ou null si la plateforme n'en fournit pas. */
export async function iaLegale(donnees) {
  const { fournisseur } = (await resume(donnees)).cleInfo;
  const ia = fournisseur && IA_PROPOSEES[fournisseur];
  return ia ? { societe: ia.societe, pays: ia.pays } : null;
}

export async function resume(donnees) {
  const d = dossier(donnees);
  const [etat, fichierCle] = await Promise.all([lire(`${d}/etat.json`, {}), lire(`${d}/cle.json`, null)]);
  const clePanel = typeof fichierCle?.cle === "string" && fichierCle.cle.trim() ? fichierCle.cle.trim() : null;
  const maintenant = moisDe(new Date());
  const avant = moisPrecedent();
  const usage = {};
  let fichiers = [];
  try {
    fichiers = (await readdir(`${d}/usage`)).filter((f) => f.endsWith(".json"));
  } catch {
    fichiers = [];
  }
  for (const f of fichiers) {
    const nom = f.slice(0, -5);
    if (!NOM_RE.test(nom)) continue;
    const u = await lire(`${d}/usage/${f}`, {});
    const vide = { lectures: 0, entree: 0, sortie: 0 };
    const m = { ...vide, ...(u[maintenant] ?? {}) };
    const p = { ...vide, ...(u[avant] ?? {}) };
    usage[nom] = { mois: { ...m, cout: cout(m) }, precedent: { ...p, cout: cout(p) } };
  }
  return {
    // cle : la plateforme fournit-elle l'IA ? source : « panel » (réglée ici) ou « installation » (IA_ANTHROPIC_CLE).
    cle: !!clePanel || etat.cle === true,
    cleInfo: clePanel
      ? {
          source: "panel",
          fournisseur: IA_PROPOSEES[fichierCle.fournisseur] ? fichierCle.fournisseur : "anthropic",
          modele: typeof fichierCle.modele === "string" ? fichierCle.modele : "claude-opus-5-5",
          prix: fichierCle.prix ?? null,
          fin: masquer(clePanel),
          depuis: typeof fichierCle.depuis === "string" ? fichierCle.depuis : null,
          installationAussi: etat.cle === true,
        }
      : etat.cle === true
        ? { source: "installation", fournisseur: "anthropic", modele: Array.isArray(etat.modeles) ? etat.modeles[0] ?? "claude-opus-5-5" : "claude-opus-5-5", prix: { entree: PRIX_ENTREE, sortie: PRIX_SORTIE }, fin: null, depuis: null, installationAussi: true }
        : { source: null, fournisseur: null, modele: null, prix: null, fin: null, depuis: null, installationAussi: false },
    proposees: IA_PROPOSEES,
    modeles: Array.isArray(etat.modeles) ? etat.modeles : [],
    passerelleVue: typeof etat.depuis === "string" ? etat.depuis : null,
    mois: maintenant,
    usage,
  };
}

async function ecrireReglages(donnees, r) {
  const d = dossier(donnees);
  const f = `${d}/reglages.json`;
  await mkdir(d, { recursive: true });
  const tmp = `${f}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(r, null, 1), { mode: 0o644 });
  await rename(tmp, f);
}

/** Les nombres par défaut, pour les clients dont la fiche (droits.mjs) n'en donne pas un à elle. */
export async function reglerDefauts(donnees, corps) {
  const verifier = (v, min, max, quoi) => {
    if (!(Number.isInteger(v) && v >= min && v <= max)) throw new RefusIA(`${quoi} : un entier de ${min} à ${max.toLocaleString("fr-FR")}.`);
    return v;
  };
  const lectures = verifier(corps?.lectures, 0, 100_000, "Lectures par mois");
  const attente = verifier(corps?.attente, 0, 10_000, "Documents en attente");
  const pages = verifier(corps?.pages, 1, 20, "Pages par facture");
  const r = await lire(`${dossier(donnees)}/reglages.json`, {});
  r.defaut = lectures;
  r.factures = { ...(r.factures && typeof r.factures === "object" ? r.factures : {}), defaut: { attente, pages } };
  await ecrireReglages(donnees, r);
}

const ANTHROPIC = (process.env.IA_ANTHROPIC_URL || "https://api.anthropic.com").replace(/\/+$/, "");
const OPENAI = (process.env.IA_OPENAI_URL || "https://api.openai.com").replace(/\/+$/, "");
const GEMINI = (process.env.IA_GEMINI_URL || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
const NOM_IA = { anthropic: "Anthropic", gemini: "Google", openai: "OpenAI" };
const FORMES = {
  anthropic: { re: /^sk-ant-[A-Za-z0-9_-]{20,300}$/, aide: "Une clé Claude commence par « sk-ant- »." },
  openai: { re: /^sk-[A-Za-z0-9_-]{20,300}$/, aide: "Une clé ChatGPT commence par « sk- »." },
  // Google donne maintenant des clés « AQ.Ab8R… » (avec des points) en plus des anciennes « AIza… ».
  gemini: { re: /^(?:AIza[A-Za-z0-9_-]{30,100}|AQ\.[A-Za-z0-9_.-]{20,300})$/, aide: "Une clé Gemini commence par « AQ. » ou « AIza » (aistudio.google.com → Get API key)." },
};
const MODELE_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Demande au fournisseur la fiche du modèle avec cette clé : gratuit, et dit si la clé
 * est acceptée et si le modèle existe.
 */
export async function essayerCle(fournisseur, cle, modele, f = fetch) {
  const m = encodeURIComponent(modele);
  const [url, headers] =
    fournisseur === "anthropic"
      ? [`${ANTHROPIC}/v1/models/${m}`, { "x-api-key": cle, "anthropic-version": "2023-06-01" }]
      : fournisseur === "openai"
        ? [`${OPENAI}/v1/models/${m}`, { authorization: `Bearer ${cle}` }]
        : [`${GEMINI}/v1beta/models/${m}`, { "x-goog-api-key": cle }];
  try {
    const r = await f(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (r.ok) return { ok: true };
    const texte = await r.text().catch(() => "");
    // Google répond 400 « API_KEY_INVALID » pour une fausse clé.
    // Google répond 401 « ACCESS_TOKEN_TYPE_UNSUPPORTED » pour une clé « AQ. » coupée ou pas encore liée à l'API Gemini.
    if (fournisseur === "gemini" && r.status === 401 && /ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(texte)) return { ok: false, refusee: true, cleAQ: true };
    if (r.status === 401 || r.status === 403 || (fournisseur === "gemini" && r.status === 400 && /API_KEY/i.test(texte))) return { ok: false, refusee: true };
    if (r.status === 404) return { ok: false, modeleInconnu: true };
    return { ok: false, detail: `${NOM_IA[fournisseur]} a répondu ${r.status}` };
  } catch (e) {
    return { ok: false, detail: `${NOM_IA[fournisseur]} injoignable (${e.message})` };
  }
}

const prixValide = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1000;
const jourValide = (v) => typeof v === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Prix propre ({ entree, sortie, ensuite? }) ; null si les deux nombres manquent. */
function nettoyerPrix(p) {
  if (!prixValide(p?.entree) || !prixValide(p?.sortie)) return null;
  const sortie = { entree: p.entree, sortie: p.sortie };
  if (p.ensuite === undefined || p.ensuite === null) return sortie;
  if (!jourValide(p.ensuite.des) || !prixValide(p.ensuite.entree) || !prixValide(p.ensuite.sortie)) throw new RefusIA("Changement de prix : donne la date et les deux nouveaux prix.");
  return { ...sortie, ensuite: { des: p.ensuite.des, entree: p.ensuite.entree, sortie: p.ensuite.sortie } };
}

// La passerelle tourne en « node » (1000) : elle seule doit pouvoir lire la clé.
async function ecrireCle(fichier, contenu) {
  const tmp = `${fichier}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(contenu), { mode: 0o600 });
  await chown(tmp, 1000, 1000).catch(() => {});
  await rename(tmp, fichier);
}

/**
 * Au démarrage du moteur : une IA réglée avant que son changement de prix soit connu le reçoit,
 * si elle est encore au prix conseillé (un prix corrigé à la main n'est pas touché).
 */
export async function completerPrix(donnees) {
  const fichier = `${dossier(donnees)}/cle.json`;
  const c = await lire(fichier, null);
  const conseil = IA_PROPOSEES[c?.fournisseur]?.modeles.find((m) => m.id === c.modele)?.prix;
  if (!c?.cle || !conseil?.ensuite || c.prix?.ensuite !== undefined || c.prix?.entree !== conseil.entree || c.prix?.sortie !== conseil.sortie) return false;
  await ecrireCle(fichier, { ...c, prix: conseil });
  return true;
}

/**
 * Règle l'IA de la plateforme, ou la retire ({ cle: null }).
 * Rend { avertissement } quand la clé n'a pas pu être essayée (elle est quand même gardée).
 */
export async function reglerCle(donnees, corps, f = fetch) {
  const d = dossier(donnees);
  const fichier = `${d}/cle.json`;
  if (corps?.cle === null) {
    await unlink(fichier).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    return { avertissement: null };
  }
  const fournisseur = corps?.fournisseur ?? "anthropic";
  if (!IA_PROPOSEES[fournisseur]) throw new RefusIA("IA inconnue : Claude, Gemini ou ChatGPT.");
  const modele = typeof corps?.modele === "string" && corps.modele.trim() ? corps.modele.trim() : IA_PROPOSEES[fournisseur].modeles[0].id;
  if (!MODELE_RE.test(modele)) throw new RefusIA("Nom de modèle invalide (lettres, chiffres, points et tirets).");
  let cle = typeof corps?.cle === "string" ? corps.cle.trim() : "";
  if (!cle) {
    // Garder la clé déjà mise, si c'est la même IA (on change seulement de modèle ou de prix).
    const avant = await lire(fichier, null);
    if (avant?.fournisseur === fournisseur || (!avant?.fournisseur && fournisseur === "anthropic")) cle = typeof avant?.cle === "string" ? avant.cle : "";
    if (!cle) throw new RefusIA(`Colle la clé ${IA_PROPOSEES[fournisseur].nom}.`);
  } else if (!FORMES[fournisseur].re.test(cle)) {
    throw new RefusIA(`Ce n'est pas une clé ${IA_PROPOSEES[fournisseur].nom}. ${FORMES[fournisseur].aide}`);
  }
  const conseil = IA_PROPOSEES[fournisseur].modeles.find((m) => m.id === modele)?.prix ?? null;
  // « ensuite: null » dit exprès qu'aucun changement n'est prévu : gardé, pour ne pas le remettre au démarrage.
  const donne = nettoyerPrix(corps?.prix);
  const prix = donne ? (corps.prix.ensuite === null ? { ...donne, ensuite: null } : donne) : conseil;
  const essai = await essayerCle(fournisseur, cle, modele, f);
  if (essai.cleAQ) throw new RefusIA("Google refuse cette clé « AQ. » : elle est peut-être coupée au copier-coller, ou l'API Gemini n'est pas activée sur son projet. Recrée une clé sur aistudio.google.com → Get API key et colle-la en entier. Rien n'a été changé.");
  if (essai.refusee) throw new RefusIA(`${NOM_IA[fournisseur]} refuse cette clé (fausse, supprimée ou désactivée). Rien n'a été changé.`);
  if (essai.modeleInconnu) throw new RefusIA(`La clé marche, mais le modèle « ${modele} » n'existe pas chez ${NOM_IA[fournisseur]}. Rien n'a été changé.`);
  const avant = await iaLegale(donnees);
  await mkdir(d, { recursive: true });
  await ecrireCle(fichier, { fournisseur, modele, cle, ...(prix ? { prix } : {}), depuis: new Date().toISOString() });
  const { societe } = IA_PROPOSEES[fournisseur];
  const avertissements = [
    essai.ok ? "" : `Gardée, mais pas pu l'essayer (${essai.detail}). Fais une lecture de test pour vérifier.`,
    !avant || avant.societe === societe ? "" : `Tes textes légaux nomment maintenant ${societe}. Ils promettent de prévenir tes clients par e-mail 30 jours avant un nouveau sous-traitant : si tu as déjà des clients, écris-leur (page Maintenance et messages).`,
  ].filter(Boolean);
  return { avertissement: avertissements.join(" ") || null };
}
