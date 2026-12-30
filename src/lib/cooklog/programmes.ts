/**
 * Programmes du Monsieur Cuisine Smart et leurs limites, pour les recettes du module CookLog.
 *
 * Plages : celles que CookLog et la notice Lidl acceptent toutes les deux (liste de Noë du
 * 29/12/2026, /mnt/project-files/cooklog/). Le robot revérifie avec ses propres règles avant de
 * lancer : ces limites évitent seulement d'écrire une étape qu'il refuserait.
 *
 * Partagé entre le formulaire (navigateur) et le serveur (enregistrement, adresses du robot) :
 * aucune dépendance au serveur ici.
 */

export type ProgrammeCle =
  | "manuel" | "petrir" | "vapeur" | "rissoler" | "turbo" | "mixer" | "smoothie"
  | "sous-vide" | "mijoter" | "fermenter" | "riz" | "oeufs" | "bouilloire";

/** Réglage machine d'une étape : mêmes noms que le format envoyé au robot. */
export type Machine = {
  program: ProgrammeCle;
  seconds: number;
  speed: number;
  tempC: number;
  reverse: boolean;
  accessory: "blade" | "whisk";
  pulses: number;
  /** Vapeur seulement : 10 min à 120 °C avant la durée (non comprises dans seconds). */
  preheat: boolean;
};

/** Pesée : un ingrédient de la recette (par son nom) et un poids à ×1. */
export type Pesee = { label: string; grams: number };

/** Un bloc de l'éditeur : une partie (titre) ou une étape. */
export type Bloc =
  | { type: "partie"; name: string }
  | { type: "etape"; text: string; machine?: Machine; weigh?: Pesee; timer?: { seconds: number } };

export type Programme = {
  cle: ProgrammeCle;
  nom: string;
  /** Ce que fait le robot, pour l'aide « ? ». */
  aide: string;
  /** Durée en secondes (min, max, pas, défaut). Turbo : pas de durée. */
  min: number;
  max: number;
  pas: number;
  defaut: number;
  /** Températures permises (vide : sans réglage ; une seule valeur : fixe). 0 = sans chauffe. */
  temperatures: number[];
  tempDefaut: number;
};

const de = (a: number, b: number, s: number) => {
  const r: number[] = [];
  for (let v = a; v <= b; v += s) r.push(v);
  return r;
};

export const VITESSE_MAX = 10;
export const VITESSE_MAX_CHAUFFE = 3;
export const VITESSE_MAX_FOUET = 4;
/** Aux vitesses 7 à 10 : 10 min au plus. */
export const VITESSE_RAPIDE = 7;
export const DUREE_MAX_RAPIDE = 10 * 60;
export const PESEE_MAX = 5000;
export const IMPULSIONS_MAX = 20;
export const MINUTEUR_MAX = 24 * 3600;
/** Préchauffage de la vapeur, avant sa durée. */
export const PRECHAUFFAGE = 10 * 60;

export const PROGRAMMES: Programme[] = [
  { cle: "manuel", nom: "Manuel", aide: "Mélanger, hacher, cuire, remuer, fouetter : tu choisis la durée, la température et la vitesse.", min: 1, max: 99 * 60, pas: 1, defaut: 60, temperatures: [0, ...de(40, 130, 5)], tempDefaut: 0 },
  { cle: "bouilloire", nom: "Chauffer l'eau", aide: "Chauffe l'eau en remuant doucement en sens inverse.", min: 60, max: 30 * 60, pas: 60, defaut: 15 * 60, temperatures: de(40, 100, 5), tempDefaut: 100 },
  { cle: "mijoter", nom: "Mijoter", aide: "Cuisson lente : remue par moments les 10 premières minutes, puis sans remuer.", min: 60, max: 8 * 3600, pas: 60, defaut: 2 * 3600, temperatures: de(60, 95, 5), tempDefaut: 90 },
  { cle: "sous-vide", nom: "Sous-vide", aide: "Bain d'eau à température précise. Le minuteur part une fois la température atteinte.", min: 60, max: 12 * 3600, pas: 60, defaut: 3600, temperatures: de(40, 85, 1), tempDefaut: 60 },
  { cle: "fermenter", nom: "Fermenter", aide: "Yaourts, pâtes levées : remue 5 min au début, puis garde la température.", min: 60, max: 12 * 3600, pas: 60, defaut: 8 * 3600, temperatures: de(37, 50, 1), tempDefaut: 40 },
  { cle: "vapeur", nom: "Vapeur", aide: "Chauffe l'eau du bol pour les paniers vapeur, toujours à 120 °C.", min: 60, max: 60 * 60, pas: 60, defaut: 20 * 60, temperatures: [120], tempDefaut: 120 },
  { cle: "rissoler", nom: "Rissoler", aide: "Saisir : remue 5 s, s'arrête 30 s, en sens inverse.", min: 1, max: 14 * 60, pas: 1, defaut: 7 * 60, temperatures: de(40, 130, 5), tempDefaut: 130 },
  { cle: "petrir", nom: "Pétrir", aide: "Alterne sens inverse et sens normal. 1 kg de farine au plus.", min: 1, max: 120, pas: 1, defaut: 45, temperatures: [], tempDefaut: 0 },
  { cle: "mixer", nom: "Mixer", aide: "Purées, soupes, compotes : vitesse 8, sans chauffe.", min: 5, max: 120, pas: 5, defaut: 30, temperatures: [], tempDefaut: 0 },
  { cle: "smoothie", nom: "Smoothie", aide: "Fruits et glace : vitesse 10, sans chauffe.", min: 10, max: 120, pas: 5, defaut: 60, temperatures: [], tempDefaut: 0 },
  { cle: "turbo", nom: "Turbo", aide: "Impulsions à pleine vitesse, lancées à la main. Jamais avec le fouet ni sur un contenu chaud.", min: 0, max: 0, pas: 0, defaut: 0, temperatures: [], tempDefaut: 0 },
  { cle: "riz", nom: "Cuire du riz", aide: "Riz à 100 °C en remuant doucement en sens inverse.", min: 60, max: 40 * 60, pas: 60, defaut: 30 * 60, temperatures: [100], tempDefaut: 100 },
  { cle: "oeufs", nom: "Cuire des œufs", aide: "Œufs dans le panier vapeur, eau dans le bol.", min: 5 * 60, max: 20 * 60, pas: 60, defaut: 8 * 60, temperatures: [130], tempDefaut: 130 },
];

const PAR_CLE = new Map(PROGRAMMES.map((p) => [p.cle, p]));
export const programme = (cle: string): Programme | undefined => PAR_CLE.get(cle as ProgrammeCle);

/** Raccourcis : ils remplissent « Manuel », tout reste modifiable. */
export const RACCOURCIS: { nom: string; machine: Partial<Machine> }[] = [
  { nom: "Mélanger", machine: { speed: 1, reverse: true, tempC: 0, accessory: "blade" } },
  { nom: "Cuire en remuant", machine: { tempC: 100, speed: 1, reverse: true, accessory: "blade" } },
  { nom: "Hacher", machine: { seconds: 10, speed: 5, tempC: 0, reverse: false, accessory: "blade" } },
  { nom: "Fouetter", machine: { accessory: "whisk", speed: 4, tempC: 0, reverse: false } },
];

/** Vitesse la plus haute permise en cuisson manuelle avec ces réglages. */
export function vitesseMax(m: Pick<Machine, "tempC" | "reverse" | "accessory">): number {
  let v = VITESSE_MAX;
  if (m.tempC > 0 || m.reverse) v = Math.min(v, VITESSE_MAX_CHAUFFE);
  if (m.accessory === "whisk") v = Math.min(v, VITESSE_MAX_FOUET);
  return v;
}

/** Durée la plus longue permise avec ces réglages. */
export function dureeMax(m: Pick<Machine, "program" | "speed">): number {
  const p = programme(m.program);
  if (!p) return 0;
  return m.program === "manuel" && m.speed >= VITESSE_RAPIDE ? Math.min(p.max, DUREE_MAX_RAPIDE) : p.max;
}

/** Réglage par défaut d'un programme. */
export function machineParDefaut(cle: ProgrammeCle): Machine {
  const p = programme(cle)!;
  if (cle === "turbo") return { program: cle, seconds: 0, speed: 0, tempC: 0, reverse: false, accessory: "blade", pulses: 3, preheat: false };
  return {
    program: cle,
    seconds: p.defaut,
    speed: cle === "manuel" ? 1 : 0,
    tempC: p.tempDefaut,
    reverse: false,
    accessory: "blade",
    pulses: 0,
    preheat: false,
  };
}

const proche = (v: number, liste: number[]) => liste.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), liste[0]);

/**
 * Réglage ramené à ce que permet son programme : champs sans objet remis à zéro, température de
 * la liste, vitesse plafonnée, durée bornée et arrondie au pas. Ne lève jamais.
 */
export function normaliser(m: Machine): Machine {
  const p = programme(m.program) ?? programme("manuel")!;
  if (p.cle === "turbo") {
    return { program: "turbo", seconds: 0, speed: 0, tempC: 0, reverse: false, accessory: "blade", pulses: borne(Math.round(m.pulses || 3), 1, IMPULSIONS_MAX), preheat: false };
  }
  const tempC = p.temperatures.length === 0 ? 0 : proche(Number(m.tempC) || 0, p.temperatures);
  const base: Machine = {
    program: p.cle,
    seconds: 0,
    speed: 0,
    tempC,
    // Hors manuel, le robot gère le sens lui-même (rissoler tourne toujours en sens inverse).
    reverse: p.cle === "manuel" ? !!m.reverse : false,
    accessory: p.cle === "manuel" && m.accessory === "whisk" ? "whisk" : "blade",
    pulses: 0,
    preheat: p.cle === "vapeur" ? !!m.preheat : false,
  };
  if (p.cle === "manuel") base.speed = borne(Math.round(Number(m.speed) || 1), 1, vitesseMax(base));
  let s = borne(Math.round(Number(m.seconds) || p.defaut), p.min, dureeMax(base));
  if (p.pas > 1) s = borne(Math.round(s / p.pas) * p.pas, p.min, dureeMax(base));
  base.seconds = s;
  return base;
}

const borne = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Problèmes d'un réglage, en français. Vide = le robot l'acceptera. */
export function problemes(m: Machine): string[] {
  const p = programme(m.program);
  if (!p) return ["Programme inconnu"];
  const out: string[] = [];
  if (p.cle === "turbo") {
    if (!Number.isInteger(m.pulses) || m.pulses < 1 || m.pulses > IMPULSIONS_MAX) out.push(`Turbo : 1 à ${IMPULSIONS_MAX} impulsions`);
    if (m.accessory === "whisk") out.push("Jamais de Turbo avec le fouet");
    if (m.tempC > 0) out.push("Pas de chauffe pendant le Turbo");
    return out;
  }
  const max = dureeMax(m);
  if (!Number.isInteger(m.seconds) || m.seconds < p.min || m.seconds > max || (p.pas > 1 && m.seconds % p.pas !== 0)) {
    out.push(`${p.nom} : durée de ${duree(p.min)} à ${duree(max)}${p.pas > 1 ? ` (de ${duree(p.pas)} en ${duree(p.pas)})` : ""}`);
  }
  if (p.temperatures.length === 0 ? m.tempC !== 0 : !p.temperatures.includes(m.tempC)) {
    out.push(p.temperatures.length > 1 ? `${p.nom} : température de ${p.temperatures.filter((t) => t > 0)[0]} à ${p.temperatures[p.temperatures.length - 1]} °C` : p.temperatures.length === 1 ? `${p.nom} : toujours ${p.temperatures[0]} °C` : `${p.nom} : sans chauffe`);
  }
  if (p.cle === "manuel") {
    if (!Number.isInteger(m.speed) || m.speed < 1 || m.speed > VITESSE_MAX) out.push("Vitesse de 1 à 10");
    else if (m.speed > vitesseMax(m)) out.push(m.accessory === "whisk" && m.tempC === 0 && !m.reverse ? "Vitesse 4 au plus avec le fouet" : "Vitesse 3 au plus en chauffe ou en sens inverse");
  } else if (m.speed !== 0) out.push("La vitesse se règle seulement en Manuel");
  if (p.cle !== "manuel" && m.accessory === "whisk") out.push("Le fouet se règle seulement en Manuel");
  if (m.pulses !== 0) out.push("Les impulsions sont pour le Turbo");
  if (p.cle !== "manuel" && m.reverse) out.push("Le sens se règle seulement en Manuel");
  if (p.cle !== "vapeur" && m.preheat) out.push("Le préchauffage est pour la vapeur");
  return out;
}

/** « 45 s », « 2 min », « 1 min 30 s », « 1 h 30 min ». */
export function duree(s: number): string {
  if (s < 60) return `${s} s`;
  if (s % 3600 === 0) return `${s / 3600} h`;
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
}

/** « Mijoter · 35 min · 90 °C », « Manuel · 8 min · 90 °C · vit. 1 · sens inverse ». */
export function resumeMachine(m: Machine): string {
  const p = programme(m.program);
  if (!p) return m.program;
  if (p.cle === "turbo") return `Turbo × ${m.pulses}`;
  const b = [p.nom, duree(m.seconds)];
  if (m.tempC > 0) b.push(`${m.tempC} °C`);
  if (p.cle === "manuel") b.push(`vit. ${m.speed}`);
  if (m.reverse && p.cle === "manuel") b.push("sens inverse");
  if (m.accessory === "whisk") b.push("fouet");
  if (m.preheat) b.push("préchauffage 10 min");
  return b.join(" · ");
}

const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

/**
 * Texte des étapes pour tout le reste de RecipeLog (fiche simple, mode labo, PDF, recherche,
 * export) : une ligne par étape, « # » pour une partie, et la pesée en quantité liée « {800 g} »
 * pour qu'elle suive le multiplicateur comme d'habitude.
 */
export function texteDesEtapes(blocs: Bloc[]): string {
  const lignes: string[] = [];
  for (const b of blocs) {
    if (b.type === "partie") {
      if (b.name.trim()) lignes.push(`# ${b.name.trim()}`);
      continue;
    }
    const t = b.text.replace(/\s+/g, " ").trim();
    let robot = "";
    if (b.machine) robot = `Robot : ${resumeMachine(b.machine)}`;
    else if (b.weigh) robot = `Peser {${fr(b.weigh.grams)} g} ${b.weigh.label}`.trim();
    else if (b.timer) robot = `Minuteur ${duree(b.timer.seconds)}`;
    const l = [t, robot].filter(Boolean).join(" — ");
    if (l) lignes.push(l);
  }
  return lignes.join("\n");
}

/** Une ligne de texte par bloc (même règle que texteDesEtapes), ou null pour un bloc sans texte. */
function ligneDuBloc(b: Bloc): string | null {
  const t = texteDesEtapes([b]);
  return t || null;
}

/** Étapes tapées en texte (une par ligne, « # » = partie) → blocs sans réglage du robot. */
export function blocsDepuisTexte(texte: string): Bloc[] {
  return texte
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l): Bloc => {
      const t = l.match(/^#+\s*(.+)$/);
      return t ? { type: "partie", name: t[1].trim() } : { type: "etape", text: l.replace(/^(\d+\s*[.)-]|[-•*])\s+/, "") };
    });
}

/**
 * Les étapes ont été changées ailleurs que dans l'éditeur CookLog (outil de Claude, import…) :
 * le texte gardé ne correspond plus aux blocs. On repart du texte, en gardant le réglage du robot
 * de chaque ligne restée identique. Renvoie null si tout est déjà d'accord.
 */
export function blocsRecales(blocs: Bloc[], texte: string | null | undefined): Bloc[] | null {
  const t = (texte ?? "").trim();
  if (texteDesEtapes(blocs) === t) return null;
  const connus = new Map<string, Bloc>();
  for (const b of blocs) {
    const l = ligneDuBloc(b);
    if (l && !connus.has(l)) connus.set(l, b);
  }
  return t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => connus.get(l) ?? blocsDepuisTexte(l)[0]);
}

/**
 * Repère « partie.étape » de chaque bloc, tel que le robot le voit (contrat §4 : chaque partie ouvre
 * une section ; les étapes d'avant la première partie forment une section sans nom). null pour une partie.
 */
export function reperesDesEtapes(blocs: Bloc[]): (string | null)[] {
  let s = 0, e = 0;
  return blocs.map((b) => {
    if (b.type === "partie") {
      s++;
      e = 0;
      return null;
    }
    if (s === 0) s = 1;
    e++;
    return `${s}.${e}`;
  });
}

/** Temps des programmes et des minuteurs, en secondes (le Turbo et les pesées ne comptent pas). */
export function tempsTotal(blocs: Bloc[]): { robot: number; minuteurs: number; sansDuree: number } {
  let robot = 0, minuteurs = 0, sansDuree = 0;
  for (const b of blocs) {
    if (b.type !== "etape") continue;
    if (b.machine) robot += b.machine.seconds + (b.machine.preheat ? PRECHAUFFAGE : 0);
    else if (b.timer) minuteurs += b.timer.seconds;
    else if (!b.weigh) sansDuree++;
  }
  return { robot, minuteurs, sansDuree };
}

/**
 * Lit et vérifie des blocs venus du formulaire, de Claude ou du robot. Renvoie les blocs propres,
 * ou la liste des erreurs (« Étape 3 : Vitesse 3 au plus en chauffe »).
 */
export function lireBlocs(brut: unknown, ingredients: string[]): { ok: true; blocs: Bloc[] } | { ok: false; erreurs: string[] } {
  if (!Array.isArray(brut)) return { ok: false, erreurs: ["Étapes illisibles"] };
  if (brut.length > 300) return { ok: false, erreurs: ["300 blocs au plus"] };
  const erreurs: string[] = [];
  const blocs: Bloc[] = [];
  const noms = new Set(ingredients.map((n) => n.trim().toLowerCase()));
  let n = 0;
  for (const x of brut as Record<string, unknown>[]) {
    if (!x || typeof x !== "object") { erreurs.push("Bloc illisible"); continue; }
    if (x.type === "partie") {
      blocs.push({ type: "partie", name: texte(x.name, 120) });
      continue;
    }
    n++;
    const ici = `Étape ${n}`;
    const b: Bloc = { type: "etape", text: texte(x.text, 2000) };
    const nb = [x.machine, x.weigh, x.timer].filter((v) => v != null).length;
    if (nb > 1) erreurs.push(`${ici} : un seul programme, pesée ou minuteur par étape`);
    if (x.machine != null) {
      const m = x.machine as Record<string, unknown>;
      const machine: Machine = {
        program: String(m.program ?? "") as ProgrammeCle,
        seconds: Number(m.seconds ?? 0),
        speed: Number(m.speed ?? 0),
        tempC: Number(m.tempC ?? 0),
        reverse: m.reverse === true,
        accessory: m.accessory === "whisk" ? "whisk" : "blade",
        pulses: Number(m.pulses ?? 0),
        preheat: m.preheat === true,
      };
      for (const p of problemes(machine)) erreurs.push(`${ici} : ${p}`);
      b.machine = machine;
    } else if (x.weigh != null) {
      const w = x.weigh as Record<string, unknown>;
      const label = texte(w.label, 120);
      const grams = Number(w.grams);
      if (!label) erreurs.push(`${ici} : choisis l'ingrédient à peser`);
      else if (noms.size && !noms.has(label.toLowerCase())) erreurs.push(`${ici} : « ${label} » n'est pas dans les ingrédients`);
      if (!Number.isFinite(grams) || grams < 1 || grams > PESEE_MAX) erreurs.push(`${ici} : pesée de 1 à ${PESEE_MAX} g`);
      b.weigh = { label, grams: Math.round(grams * 10) / 10 };
    } else if (x.timer != null) {
      const s = Number((x.timer as Record<string, unknown>).seconds);
      if (!Number.isInteger(s) || s < 1 || s > MINUTEUR_MAX) erreurs.push(`${ici} : minuteur de 1 s à 24 h`);
      b.timer = { seconds: s };
    }
    if (!b.text && !b.machine && !b.weigh && !b.timer) { n--; continue; }
    blocs.push(b);
  }
  return erreurs.length ? { ok: false, erreurs } : { ok: true, blocs };
}

function texte(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Pesée multipliée qui dépasse ce que la balance du robot accepte. */
export const peseeTropLourde = (grams: number, coef: number) => grams * coef > PESEE_MAX;

/**
 * Réglage du robot écrit dans une consigne (« 5 min / 90 °C / vit. 2 », « Varoma 20 min »,
 * « 30 s vitesse 6 », « sens inverse »), comme dans les recettes Thermomix ou Monsieur Cuisine.
 * Renvoie un réglage ramené aux limites du robot, ou null si la consigne n'en contient pas.
 */
export function reglageDuTexte(texte: string): Machine | null {
  const t = texte.toLowerCase().replace(/,/g, ".");
  let secondes = 0;
  const h = t.match(/(\d+)\s*h(?:eures?)?\s*(\d+)?(?!\w)/);
  if (h) secondes += Number(h[1]) * 3600 + Number(h[2] ?? 0) * 60;
  const mn = t.match(/(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?|mn)\b/);
  if (mn) secondes += Math.round(Number(mn[1]) * 60);
  const sec = t.match(/(\d+)\s*(?:s|sec|secondes?)\b/);
  if (sec) secondes += Number(sec[1]);
  const vit = t.match(/(?:vit(?:esse)?\.?|vitesse)\s*(\d+(?:\.\d)?)/);
  const cuillere = /vitesse\s+cuill[eè]re|mijotage/.test(t);
  const temp = t.match(/(\d{2,3})\s*°\s*c?/);
  // Four, friteuse… : plus chaud que le robot, ce n'est pas une étape pour lui.
  if (temp && Number(temp[1]) > 130 && !/varoma/.test(t)) return null;
  const inverse = /sens\s+inverse|contre[- ]sens|[⟲↺]/.test(t);
  const varoma = /varoma|vapeur/.test(t);
  const petrin = /p[ée]trin|mode\s+[ée]pi|p[ée]trir/.test(t);
  const turbo = /\bturbo\b/.test(t);
  const fouet = /\bfouet\b/.test(t);

  let m: Machine;
  if (turbo) {
    const fois = t.match(/(\d+)\s*(?:fois|impulsions?|x)\b/);
    return normaliser({ ...machineParDefaut("turbo"), pulses: fois ? Number(fois[1]) : 3 });
  }
  if (petrin && secondes) m = { ...machineParDefaut("petrir"), seconds: secondes };
  else if (varoma && secondes) m = { ...machineParDefaut("vapeur"), seconds: secondes };
  else if (secondes && (vit || cuillere || temp || inverse)) {
    m = {
      ...machineParDefaut("manuel"),
      seconds: secondes,
      speed: vit ? Math.max(1, Math.round(Number(vit[1]))) : 1,
      tempC: temp ? Number(temp[1]) : 0,
      reverse: inverse || cuillere,
      accessory: fouet ? "whisk" : "blade",
    };
  } else return null;
  return normaliser(m);
}

/** Étapes d'une recette ordinaire → blocs, avec les réglages du robot trouvés dans le texte. */
export function blocsAvecReglages(texte: string): Bloc[] {
  return blocsDepuisTexte(texte).map((b) => {
    if (b.type !== "etape") return b;
    const m = reglageDuTexte(b.text);
    if (m) return { ...b, machine: m };
    // Four, repos, refroidissement : un minuteur sur le robot, sans moteur ni chauffe.
    const s = /\b(four|repos|reposer|refroidir|lever|pousser|frais|réfrigérateur|frigo)\b/i.test(b.text) ? dureeDuTexte(b.text) : 0;
    return s > 0 && s <= MINUTEUR_MAX ? { ...b, timer: { seconds: s } } : b;
  });
}

/** Durée écrite dans une consigne (« 1 h 30 », « 20 min », « 45 s »), en secondes ; 0 si aucune. */
export function dureeDuTexte(texte: string): number {
  const t = texte.toLowerCase().replace(/,/g, ".");
  let s = 0;
  const h = t.match(/(\d+)\s*h(?:eures?)?\s*(\d+)?(?!\w)/);
  if (h) s += Number(h[1]) * 3600 + Number(h[2] ?? 0) * 60;
  const mn = t.match(/(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?|mn)\b/);
  if (mn) s += Math.round(Number(mn[1]) * 60);
  const sec = t.match(/(\d+)\s*(?:s|sec|secondes?)\b/);
  if (sec) s += Number(sec[1]);
  return s;
}
