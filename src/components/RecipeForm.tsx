"use client";

import Link from "next/link";
import { MoldPicker } from "./MoldPicker";
import type { Mold } from "@/lib/mold";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChefHat,
  CircleAlert,
  FileText,
  Heading,
  Layers,
  ListPlus,
  MoveHorizontal,
  Plus,
  Save,
  Scale,
  Star,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { parseIngredientsText } from "@/lib/parseIngredientsText";
import { recipeMass } from "@/lib/massAdjust";
import { formatG } from "@/lib/format";
import { Help } from "@/components/ui/Help";
import { useCan, useModule } from "@/components/auth/Permissions";
import { MoreButton, type MenuSpec } from "@/components/ui/Menu";
import { CategoryCombobox } from "./CategoryCombobox";
import { IngredientNameInput } from "./IngredientNameInput";
import { htmlToPlainText } from "@/lib/stepsText";
import { AddSubRecipeDialog, type PickedSubRecipe } from "./AddSubRecipeModal";
import { demander } from "@/components/ui/demander";
import { useEnvoi } from "@/components/ui/Formulaire";
import { useQuitterSansPerdre } from "@/components/ui/quitterSansPerdre";
import { CooklogSteps, RaccourcisPerso, blocsDepuisTexte, type IngredientPesable } from "@/components/cooklog/CooklogSteps";
import type { Bloc, Machine } from "@/lib/cooklog/programmes";

/** Une sous-recette déjà liée (modification d'une recette), affichée pour mémoire. */
type ExistingSubRecipe = { label: string; childName: string; calcMode: string; calcValue: number };

/** « 500 g », « × 0,5 » ou « pivot 200 g » selon le mode de calcul. */
function subQtyText(mode: string, value: number, pivotName?: string) {
  const v = value.toLocaleString("fr-FR");
  if (mode === "coefficient") return `× ${v}`;
  if (mode === "pivot_ingredient") return `${pivotName ?? "pivot"} : ${v} g`;
  return `${v} g`;
}

type IngredientUnit = "g" | "L" | "cc" | "cs" | "pièce" | "QS" | "titre";
/** Unités proposées dans la liste ; « titre » = intertitre, ajouté par son propre bouton. */
const UNITS: IngredientUnit[] = ["g", "L", "cc", "cs", "pièce", "QS"];
const isUnit = (u: string | undefined): u is IngredientUnit => u === "titre" || UNITS.includes(u as IngredientUnit);

type IngredientRow = {
  /** Clé stable pour React (les lignes peuvent être réordonnées). */
  key: number;
  name: string;
  quantity: string;
  /** Quantité max, utilisée seulement si `range` est vrai. */
  quantityMax: string;
  range: boolean;
  unit: IngredientUnit;
};

type IngredientMode = "list" | "text";

export type RecipeFormInitial = {
  id?: number;
  name?: string;
  source?: string | null;
  notesTips?: string | null;
  steps?: string | null;
  favorite?: boolean;
  rating?: number | null;
  tags?: string[];
  categoryIds?: number[];
  folderId?: number | null;
  yieldCount?: number | null;
  yieldLabel?: string | null;
  /** Case « Produit vendu » (page Produits vendus). */
  sold?: boolean;
  mold?: Mold | null;
  ingredients?: { name: string; quantityG: number; quantityGMax?: number | null; unit?: string }[];
  subRecipes?: ExistingSubRecipe[];
};

let nextKey = 1;
const emptyRow = (): IngredientRow => ({ key: nextKey++, name: "", quantity: "", quantityMax: "", range: false, unit: "g" });

export function RecipeForm({
  initial,
  categories,
  folders,
  action,
  submitLabel = "Enregistrer",
  pieceWeights = {},
  cooklog,
}: {
  /**
   * Module CookLog : numéro de son dossier, et les blocs déjà enregistrés de cette recette.
   * L'éditeur en blocs remplace les étapes tapées pour une recette CookLog ou rangée dans son dossier.
   */
  cooklog?: { folderId: number | null; blocs: Bloc[] | null; raccourcis?: { nom: string; machine: Machine }[] };
  initial?: RecipeFormInitial;
  categories: { id: number; name: string; color: string }[];
  folders: { id: number; name: string; color: string }[];
  /** Poids d'une pièce par ingrédient (nom en minuscules), pour la masse totale. */
  pieceWeights?: Record<string, number>;
  action: (formData: FormData) => Promise<void | { ok: boolean; error?: string }>;
  submitLabel?: string;
}) {
  const [ingredients, setIngredients] = useState<IngredientRow[]>(() =>
    initial?.ingredients?.length
      ? initial.ingredients.map((i) => {
          const unit = isUnit(i.unit) ? i.unit : "g";
          return {
            key: nextKey++,
            name: i.name,
            quantity: unit === "QS" ? "" : String(i.quantityG),
            quantityMax: i.quantityGMax != null ? String(i.quantityGMax) : "",
            range: i.quantityGMax != null && unit !== "QS",
            unit,
          };
        })
      : [emptyRow()],
  );
  const [folderId, setFolderId] = useState<number | "">(initial?.folderId ?? "");
  const [favorite, setFavorite] = useState(initial?.favorite ?? false);
  const [rating, setRating] = useState<number | null>(initial?.rating ?? null);
  const { envoyer, envoi: submitting, erreur: error, setErreur: setError } = useEnvoi(action);
  const [dirty, setDirty] = useState(false);
  const [ingredientMode, setIngredientMode] = useState<IngredientMode>("list");
  const [freeText, setFreeText] = useState("");
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef<HTMLTextAreaElement>(null);

  // Insère une quantité liée « {100 g} » au curseur, nombre sélectionné pour le retaper.
  const insertStepQty = () => {
    const ta = stepsRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    const picked = ta.value.slice(start, end).trim();
    const num = /^\d+(?:[.,]\d+)?$/.test(picked) ? picked : "100";
    ta.focus();
    ta.setRangeText(`{${num} g}`, start, end, "end");
    ta.setSelectionRange(start + 1, start + 1 + num.length);
    setDirty(true);
  };

  const markDirty = useCallback(() => setDirty(true), []);
  const enBlocs = !!cooklog && (cooklog.blocs != null || (cooklog.folderId != null && folderId === cooklog.folderId));
  // Pesées : les ingrédients de la recette en grammes (à ×1), quand on peut le savoir.
  const pesables: IngredientPesable[] = ingredients
    .filter((r) => r.unit !== "titre" && r.name.trim())
    .map((r) => {
      const q = Number(String(r.quantity).replace(",", ".")) || 0;
      const piece = pieceWeights[r.name.trim().toLowerCase()];
      const grams = r.unit === "g" ? q : r.unit === "L" ? q * 1000 : r.unit === "pièce" && piece ? q * piece : null;
      return { name: r.name.trim(), grams: grams && grams > 0 ? grams : null };
    });
  // Prix de vente : il faut le droit et le module « Produits vendus et marges » (panel admin).
  const canEditCosts = useCan()("costs.edit");
  const canSell = useModule()("ventes") && canEditCosts;
  const [mold, setMold] = useState<Mold | null>(initial?.mold ?? null);
  const existingSubs = initial?.subRecipes ?? [];
  const [pendingSubs, setPendingSubs] = useState<(PickedSubRecipe & { key: number })[]>([]);
  const [subDialog, setSubDialog] = useState<null | "pick" | "new">(null);
  const [subDefaults, setSubDefaults] = useState<{ folderId?: number | null; categoryIds?: number[] }>({});
  const formRef = useRef<HTMLFormElement>(null);

  const openSubDialog = (mode: "pick" | "new") => {
    // Une recette créée ici va dans le même dossier et les mêmes catégories.
    const fd = formRef.current ? new FormData(formRef.current) : null;
    setSubDefaults({
      folderId: folderId === "" ? null : folderId,
      categoryIds: fd ? fd.getAll("categoryIds").map(Number).filter((n) => n > 0) : [],
    });
    setSubDialog(mode);
  };

  // Prévient avant de quitter la page avec des modifications non enregistrées.
  useQuitterSansPerdre(dirty && !submitting, "Cette recette n'est pas enregistrée.");

  // Place le curseur dans le nom d'un ingrédient qu'on vient d'ajouter.
  useEffect(() => {
    if (focusKey == null) return;
    const idx = ingredients.findIndex((r) => r.key === focusKey);
    rowsRef.current?.querySelector<HTMLInputElement>(`[data-row="${idx}"] .rf-ing-name input`)?.focus();
    setFocusKey(null);
  }, [focusKey, ingredients]);

  const mass = recipeMass(
    ingredients.map((r) => ({
      quantityG: Number(r.quantity) || 0,
      quantityGMax: r.range && r.quantityMax ? Number(r.quantityMax) || 0 : null,
      unit: r.unit,
      pieceG: r.unit === "pièce" ? pieceWeights[r.name.trim().toLowerCase()] ?? null : null,
    })),
  );

  // Numéros des lignes d'ingrédients (les intertitres ne sont pas comptés).
  const numbers = ingredients.reduce<{ n: number; out: number[] }>(
    (acc, r) => {
      if (r.unit !== "titre") acc.n++;
      acc.out.push(acc.n);
      return acc;
    },
    { n: 0, out: [] },
  ).out;

  const updateRow = (idx: number, patch: Partial<IngredientRow>) => {
    setIngredients((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setDirty(true);
  };

  const addRow = (title = false) => {
    const row: IngredientRow = { ...emptyRow(), unit: title ? "titre" : "g" };
    setIngredients((rows) => [...rows, row]);
    setFocusKey(row.key);
    setDirty(true);
  };

  const removeRow = (idx: number) => {
    setIngredients((rows) => (rows.length === 1 ? [emptyRow()] : rows.filter((_, i) => i !== idx)));
    setDirty(true);
  };

  const moveRow = (idx: number, dir: -1 | 1) => {
    setIngredients((rows) => {
      const target = idx + dir;
      if (target < 0 || target >= rows.length) return rows;
      const next = rows.slice();
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
    setDirty(true);
  };

  const setUnit = (idx: number, unit: IngredientUnit) =>
    updateRow(idx, unit === "QS" ? { unit, quantity: "", quantityMax: "", range: false } : { unit });

  const toggleRange = (idx: number, row: IngredientRow) => {
    if (row.range) return updateRow(idx, { range: false, quantityMax: "" });
    updateRow(idx, { range: true, quantityMax: "", unit: row.unit === "QS" ? "g" : row.unit });
    // Place le curseur dans la nouvelle case « max ».
    setTimeout(() => rowsRef.current?.querySelector<HTMLInputElement>(`[data-row="${idx}"] input[aria-label="Quantité max"]`)?.focus(), 50);
  };

  const importFreeText = (append: boolean) => {
    const parsed = parseIngredientsText(freeText);
    if (parsed.length === 0) {
      setError("Aucun ingrédient trouvé dans le texte.");
      return;
    }
    setError(null);
    const rows: IngredientRow[] = parsed.map((p) => {
      const unit = isUnit(p.unit) ? p.unit : "g";
      return {
        key: nextKey++,
        name: p.name,
        quantity: unit !== "QS" && p.quantityG > 0 ? String(p.quantityG) : "",
        quantityMax: p.quantityGMax != null ? String(p.quantityGMax) : "",
        range: p.quantityGMax != null,
        unit,
      };
    });
    setIngredients((cur) => {
      const kept = cur.filter((r) => r.name.trim() || r.quantity);
      return append ? [...kept, ...rows] : rows;
    });
    setFreeText("");
    setIngredientMode("list");
    setDirty(true);
  };

  const onSubmit = (formData: FormData) => {
    setError(null);
    if (!formData.get("name")?.toString().trim()) {
      setError("Le nom de la recette est obligatoire.");
      return;
    }
    const hasValidIngredient = ingredients.some(
      (r) => r.name.trim() && (r.unit === "QS" || Number(r.quantity) > 0),
    );
    if (!hasValidIngredient && pendingSubs.length === 0 && existingSubs.length === 0) {
      setError("Ajoute au moins un ingrédient avec une quantité (ou QS), ou une sous-recette.");
      return;
    }
    const badRange = ingredients.findIndex(
      (r) => r.name.trim() && r.range && r.quantityMax !== "" && Number(r.quantityMax) <= Number(r.quantity),
    );
    if (badRange >= 0) {
      setError(`Ligne ${badRange + 1} : la quantité max doit être plus grande que la quantité min.`);
      return;
    }
    envoyer(formData);
  };

  const rowMenu = (idx: number, row: IngredientRow): MenuSpec => ({
    title: row.name.trim() || `Ingrédient ${idx + 1}`,
    items: [
      ...(row.unit === "titre"
        ? []
        : [
            {
              label: row.range ? "Quantité simple" : "Fourchette (min – max)",
              icon: MoveHorizontal,
              disabled: row.unit === "QS",
              onSelect: () => toggleRange(idx, row),
            },
          ]),
      {
        label: row.unit === "titre" ? "Transformer en ingrédient" : "Transformer en intertitre",
        icon: Heading,
        onSelect: () =>
          updateRow(idx, row.unit === "titre" ? { unit: "g" } : { unit: "titre", quantity: "", quantityMax: "", range: false }),
      },
      { separator: true },
      { label: "Monter", icon: ArrowUp, disabled: idx === 0, onSelect: () => moveRow(idx, -1) },
      { label: "Descendre", icon: ArrowDown, disabled: idx === ingredients.length - 1, onSelect: () => moveRow(idx, 1) },
      { separator: true },
      { label: "Supprimer", icon: Trash2, danger: true, onSelect: () => removeRow(idx) },
    ],
  });

  const cancelHref = initial?.id ? `/recipes/${initial.id}` : "/recipes";

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        if (!submitting) onSubmit(new FormData(e.currentTarget));
      }}
      onInput={markDirty}
      className="rf-form"
    >
      {/* ─── Informations ─────────────────────────────────────────── */}
      <Section icon={FileText} title="Informations">
        <Field label="Nom de la recette">
          <input
            name="name"
            className="fl-input"
            required
            maxLength={200}
            defaultValue={initial?.name ?? ""}
            placeholder="Ex. Tarte citron meringuée"
            autoFocus={!initial?.id}
          />
        </Field>

        <div className="rf-grid2">
          {folders.length > 0 && (
            <Field label="Dossier">
              <select
                name="folderId"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value === "" ? "" : Number(e.target.value))}
                className="fl-input"
              >
                <option value="">Aucun dossier</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Source" hint="Livre, site, chef…">
            <input name="source" className="fl-input" defaultValue={initial?.source ?? ""} placeholder="Ex. Pâtisserie, Christophe Felder" />
          </Field>
        </div>

        <Field
          label="Rendement"
          hint="Facultatif. Ex. 40 financiers, 8 parts, 1 cadre 40×60."
          help={{
            title: "Rendement",
            text: "Ce que donne la recette telle qu'elle est écrite (×1). La fiche affiche alors le poids d'une pièce, et le multiplicateur gagne un mode « Pièces » pour viser un nombre de pièces.",
            example: "40 financiers pour 1 000 g de pâte : 25 g la pièce. Pour 60 financiers, le multiplicateur passe à ×1,5.",
          }}
        >
          <div className="rf-yield">
            <input
              name="yieldCount"
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              className="fl-input num"
              defaultValue={initial?.yieldCount ?? ""}
              placeholder="40"
              aria-label="Nombre de pièces"
            />
            <input
              name="yieldLabel"
              className="fl-input"
              maxLength={80}
              defaultValue={initial?.yieldLabel ?? ""}
              placeholder="financiers"
              aria-label="Nom des pièces"
            />
          </div>
        </Field>

        {canSell && (
          <div className="rf-sold">
            <input type="hidden" name="soldShown" value="1" />
            <label>
              <input type="checkbox" name="sold" defaultChecked={!!initial?.sold} onChange={markDirty} />
              Produit vendu
            </label>
            <Help
              title="Produit vendu"
              example="Croissant acheté congelé 0,39 € + 5 g de dorure : coût 0,42 €. Vendu 1,30 € : coche « Produit vendu », il apparaît dans Paramètres → Produits vendus avec sa marge."
            >
              Coche cette case pour un produit fini que tu vends. Il apparaît alors dans la page « Produits vendus » (dans les Paramètres),
              qui montre pour chaque produit le coût de revient, le prix de vente et la marge en euros et en %. Le prix de vente se tape
              sur la fiche de la recette, dans la carte du coût.
            </Help>
          </div>
        )}

        <Field
          label="Moule d'origine"
          hint="Facultatif. Le moule pour lequel la recette est écrite."
          help={{
            title: "Moule d'origine",
            text: "Le moule ou le cadre de la recette telle qu'elle est écrite (×1). Le mode « Moule » du multiplicateur part de lui pour passer à un autre moule. La hauteur est facultative : si les deux moules en ont une, le calcul se fait au volume.",
            example: "Recette pour un cercle Ø18 : pour un Ø24, le multiplicateur passe à ×1,78.",
          }}
        >
          <MoldPicker
            value={mold}
            allowNone
            label="Moule d'origine"
            onChange={(m) => {
              setMold(m);
              markDirty();
            }}
          />
          <input type="hidden" name="mold" value={mold ? JSON.stringify(mold) : ""} />
        </Field>

        <Field
          label="Catégories"
          help={{
            title: "Catégories ou tags ?",
            text: "Les catégories sont une liste commune, avec une couleur, qui sert à filtrer et à ranger tes recettes (ex. Tartes, Entremets). Tape un nom qui n'existe pas pour créer une nouvelle catégorie. Les tags sont des mots libres, propres à cette recette (ex. framboise, été).",
          }}
        >
          <CategoryCombobox allCategories={categories} initialSelected={initial?.categoryIds ?? []} onChange={markDirty} />
        </Field>

        <Field
          label="Tags"
          hint="Sépare les tags par une virgule."
          help={{
            title: "Tags",
            text: "Mots libres pour retrouver la recette avec la recherche. Contrairement aux catégories, ils n'ont pas de couleur et ne servent pas au classement.",
            example: "framboise, été, sans gluten",
          }}
        >
          <input name="tags" className="fl-input" defaultValue={initial?.tags?.join(", ") ?? ""} placeholder="framboise, été, tarte" />
        </Field>

        <div className="rf-grid2">
          <div className="rf-field">
            <Label
              text="Note"
              help={{
                title: "Note",
                text: "Ton avis sur la recette, de 1 à 5 étoiles. Clique sur l'étoile déjà choisie pour retirer la note. Elle sert au tri et peut être imprimée sur le PDF.",
              }}
            />
            <div className="rf-stars" role="radiogroup" aria-label="Note">
              {[1, 2, 3, 4, 5].map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={rating === v}
                  aria-label={`${v} étoile${v > 1 ? "s" : ""}`}
                  className="rf-star"
                  data-on={rating != null && v <= rating}
                  onClick={() => {
                    setRating(rating === v ? null : v);
                    setDirty(true);
                  }}
                >
                  <Star size={20} fill={rating != null && v <= rating ? "currentColor" : "none"} />
                </button>
              ))}
              {rating == null && <span className="rf-hint" style={{ marginLeft: 6 }}>Pas de note</span>}
            </div>
            <input type="hidden" name="rating" value={rating ?? ""} />
          </div>
          <div className="rf-field">
            <Label text="Favori" />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 36 }}>
              <span style={{ fontSize: 13.5, color: "var(--soft)" }}>Mettre dans les favoris</span>
              <input
                type="checkbox"
                role="switch"
                checked={favorite}
                aria-label="Favori"
                className="sw"
                onChange={() => {
                  setFavorite(!favorite);
                  setDirty(true);
                }}
              />
            </div>
            {favorite && <input type="hidden" name="favorite" value="on" />}
          </div>
        </div>
      </Section>

      {/* ─── Ingrédients ──────────────────────────────────────────── */}
      <Section
        icon={Scale}
        title="Ingrédients"
        extra={
          <span className="rf-mass">
            Masse totale <b className="num">{formatG(mass.avg)}</b>
            <Help
              title="Masse totale"
              calc={"g      = quantité\ncc     = quantité × 5 g\ncs     = quantité × 15 g\nL      = quantité × 1000 g\npièce  = quantité × poids d'une pièce\nQS     = non compté"}
              example={
                mass.min !== mass.max ? (
                  <>
                    Avec tes fourchettes : entre {formatG(mass.min)} et {formatG(mass.max)}, la moyenne ({formatG(mass.avg)}) est affichée.
                  </>
                ) : (
                  "200 g de farine + 2 cs de sucre (30 g) + 3 œufs (50 g pièce) = 380 g."
                )
              }
            >
              Somme des quantités de la recette, recalculée pendant que tu tapes. Sert à adapter
              la recette à une autre masse. Pour une fourchette, c&apos;est la moyenne entre min et max.
            </Help>
          </span>
        }
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div className="seg fl-seg" role="group" aria-label="Mode de saisie">
            <button type="button" aria-pressed={ingredientMode === "list"} className={ingredientMode === "list" ? "on" : undefined} onClick={() => setIngredientMode("list")}>
              Liste
            </button>
            <button type="button" aria-pressed={ingredientMode === "text"} className={ingredientMode === "text" ? "on" : undefined} onClick={() => setIngredientMode("text")}>
              Saisie en lot
            </button>
          </div>
          <Help
            title="Saisie en lot"
            example={
              <span style={{ whiteSpace: "pre-line", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                {"200g farine\n100-120g sucre\n2 cs huile\n3 oeufs\n\nou format fiche :\nFarine\n- 200g"}
              </span>
            }
          >
            Colle une liste d&apos;ingrédients (un par ligne) : les quantités, unités (g, kg, ml, cc, cs,
            pièces) et fourchettes sont reconnues, puis la liste est remplie automatiquement. Vérifie le
            résultat avant d&apos;enregistrer.
          </Help>
        </div>

        {ingredientMode === "text" ? (
          <div className="rf-bulk">
            <textarea
              className="fl-input"
              rows={10}
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              aria-label="Ingrédients en texte libre"
              placeholder={"Un ingrédient par ligne :\n\n200g farine\n100g beurre\n3 oeufs"}
            />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
              <button type="button" className="fl-btn fl-btn-secondary" disabled={!freeText.trim()} onClick={() => importFreeText(true)}>
                <ListPlus size={16} /> Ajouter à la suite
              </button>
              <button
                type="button"
                className="fl-btn fl-btn-primary"
                disabled={!freeText.trim()}
                onClick={async () => {
                  const hasRows = ingredients.some((r) => r.name.trim());
                  if (hasRows && !await demander("Remplacer les ingrédients déjà saisis par ceux du texte ?")) return;
                  importFreeText(false);
                }}
              >
                Remplir la liste
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className="rf-ings"
              ref={rowsRef}
              onKeyDown={(e) => {
                // Entrée dans une ligne ne doit pas envoyer le formulaire.
                if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
              }}
            >
              <div className="rf-ing-head fl-label">
                <span />
                <span>Ingrédient</span>
                <span>
                  Quantité
                  <RangeHelp />
                </span>
                <span>
                  Unité
                  <UnitHelp />
                </span>
                <span />
                <span />
              </div>

              {ingredients.map((row, idx) =>
                row.unit === "titre" ? (
                  <div key={row.key} className="rf-ing rf-ing-title" data-row={idx}>
                    <span className="rf-ing-num"><Heading size={13} /></span>
                    <div className="rf-ing-name">
                      <input
                        className="fl-input"
                        value={row.name}
                        maxLength={200}
                        aria-label="Intertitre"
                        placeholder="Intertitre (ex. Pâte, Crème, Montage)"
                        onChange={(e) => updateRow(idx, { name: e.target.value })}
                      />
                    </div>
                    <button
                      type="button"
                      className="fl-btn fl-btn-ghost fl-btn-icon rf-ing-del"
                      aria-label="Supprimer l'intertitre"
                      title="Supprimer"
                      onClick={() => removeRow(idx)}
                    >
                      <X size={16} />
                    </button>
                    <div className="rf-ing-more">
                      <MoreButton spec={() => rowMenu(idx, row)} label="Actions pour l'intertitre" />
                    </div>
                  </div>
                ) : (
                <div key={row.key} className="rf-ing" data-row={idx}>
                  <span className="rf-ing-num">{numbers[idx]}</span>
                  <div className="rf-ing-name">
                    <IngredientNameInput
                      value={row.name}
                      ariaLabel={`Ingrédient ${idx + 1}`}
                      onChange={(name) => updateRow(idx, { name })}
                    />
                  </div>
                  <div className="rf-ing-qty">
                    {row.unit === "QS" ? (
                      <div className="rf-ing-qs">selon le goût</div>
                    ) : (
                      <>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          inputMode="decimal"
                          className="fl-input num"
                          placeholder={row.range ? "min" : "0"}
                          aria-label={row.range ? "Quantité min" : "Quantité"}
                          value={row.quantity}
                          onChange={(e) => updateRow(idx, { quantity: e.target.value })}
                        />
                        {row.range && (
                          <>
                            <span className="rf-dash">–</span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              inputMode="decimal"
                              className="fl-input num"
                              placeholder="max"
                              aria-label="Quantité max"
                              value={row.quantityMax}
                              onChange={(e) => updateRow(idx, { quantityMax: e.target.value })}
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>
                  <select
                    className="fl-input rf-ing-unit"
                    aria-label="Unité"
                    value={row.unit}
                    onChange={(e) => setUnit(idx, e.target.value as IngredientUnit)}
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u} disabled={u === "QS" && row.range}>
                        {u}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="fl-btn fl-btn-ghost fl-btn-icon rf-ing-del"
                    aria-label={`Supprimer l'ingrédient ${idx + 1}`}
                    title="Supprimer"
                    onClick={() => removeRow(idx)}
                  >
                    <X size={16} />
                  </button>
                  <div className="rf-ing-more">
                    <MoreButton spec={() => rowMenu(idx, row)} label={`Actions pour l'ingrédient ${idx + 1}`} />
                  </div>
                </div>
                ),
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <button type="button" onClick={() => addRow()} className="fl-btn fl-btn-secondary">
                <Plus size={16} /> Ajouter un ingrédient
              </button>
              <button type="button" onClick={() => addRow(true)} className="fl-btn fl-btn-ghost">
                <Heading size={15} /> Intertitre
              </button>
              <Help title="Intertitre" example="Pâte · farine, beurre, sucre… puis Crème · lait, jaunes…">
                Un titre pour regrouper les ingrédients (« Pâte », « Crème », « Montage ») sans créer de
                sous-recette. Il s&apos;affiche sur la fiche et dans le PDF, et n&apos;entre dans aucun calcul.
              </Help>
              {/* Sur téléphone, les aides des colonnes (masquées) sont ici. */}
              <span className="rf-hint rf-ing-mobhelp">
                Unités <UnitHelp />
                <span style={{ marginLeft: 12 }}>Fourchette</span> <RangeHelp />
              </span>
            </div>
          </>
        )}

        {/* ─── Sous-recettes, sous les ingrédients ─── */}
        <div className="rf-subs">
          <div className="rf-subs-head">
            <Layers size={15} /> Sous-recettes
            <Help title="Sous-recettes" example="Entremets : Biscuit (× 1) + Mousse chocolat (600 g) + Glaçage (300 g).">
              Ajoute ici les éléments de la recette qui sont eux-mêmes des recettes (biscuit,
              mousse, glaçage…), avec la quantité voulue, comme depuis la fiche. « Existante »
              prend une recette déjà enregistrée ; « Nouvelle » te laisse l&apos;écrire tout de suite
              dans une fenêtre, sans quitter cette page. Elles sont ajoutées quand tu enregistres
              la recette. Une recette faite seulement de sous-recettes n&apos;a pas besoin
              d&apos;ingrédient.
            </Help>
          </div>
          {existingSubs.length + pendingSubs.length > 0 && (
            <ul className="rf-subs-list">
              {existingSubs.map((sr, i) => (
                <li key={`e${i}`} className="rf-sub">
                  <span className="rf-sub-name">
                    <b>{sr.label}</b>
                    {sr.childName !== sr.label && <span className="rf-hint"> · {sr.childName}</span>}
                  </span>
                  <span className="rf-sub-qty num">{subQtyText(sr.calcMode, sr.calcValue)}</span>
                  <span className="rf-hint rf-sub-tag">déjà liée</span>
                </li>
              ))}
              {pendingSubs.map((sr) => (
                <li key={sr.key} className="rf-sub" data-new>
                  <span className="rf-sub-name">
                    <b>{sr.label}</b>
                    {sr.childName !== sr.label && <span className="rf-hint"> · {sr.childName}</span>}
                  </span>
                  <span className="rf-sub-qty num">{subQtyText(sr.calcMode, sr.calcValue, sr.pivotName)}</span>
                  <button
                    type="button"
                    className="fl-btn fl-btn-ghost fl-btn-icon"
                    aria-label={`Retirer la sous-recette ${sr.label}`}
                    title="Retirer"
                    onClick={() => {
                      setPendingSubs((l) => l.filter((x) => x.key !== sr.key));
                      setDirty(true);
                    }}
                  >
                    <X size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {existingSubs.length > 0 && (
            <p className="rf-hint">Les sous-recettes déjà liées se règlent ou se retirent depuis la fiche de la recette.</p>
          )}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="fl-btn fl-btn-secondary" onClick={() => openSubDialog("pick")}>
              <Layers size={16} /> Sous-recette existante
            </button>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={() => openSubDialog("new")}>
              <Plus size={16} /> Nouvelle sous-recette
            </button>
          </div>
          <input
            type="hidden"
            name="subRecipes"
            value={JSON.stringify(
              pendingSubs.map(({ childId, label, calcMode, calcValue, pivotIngredientId }) => ({ childId, label, calcMode, calcValue, pivotIngredientId })),
            )}
          />
        </div>
        {subDialog && (
          <AddSubRecipeDialog
            parentId={initial?.id}
            startWithNew={subDialog === "new"}
            newDefaults={subDefaults}
            onClose={() => setSubDialog(null)}
            onPicked={(p) => {
              setPendingSubs((l) => [...l, { ...p, key: nextKey++ }]);
              setDirty(true);
            }}
          />
        )}

        {/* Champs envoyés avec le formulaire (une entrée par ligne, dans l'ordre) */}
        {ingredients.map((row) => (
          <div key={row.key} hidden>
            <input type="hidden" name="ingredientName" value={row.name} />
            <input type="hidden" name="ingredientQty" value={row.unit === "QS" || row.unit === "titre" ? "0" : row.quantity} />
            <input type="hidden" name="ingredientQtyMax" value={row.range ? row.quantityMax : ""} />
            <input type="hidden" name="ingredientUnit" value={row.unit} />
          </div>
        ))}
      </Section>

      {/* ─── Préparation ──────────────────────────────────────────── */}
      {enBlocs ? (
        <Section
          icon={ChefHat}
          title="Étapes pour le robot"
          help="Recette CookLog : chaque étape est un bloc, avec sa consigne et, si tu veux, un programme du robot (chauffer, mijoter, pétrir…), une pesée ou un minuteur. Reste appuyé sur un bloc pour le déplacer. Le robot reçoit ces étapes ; la fiche, le mode labo et le PDF les affichent aussi."
        >
          <RaccourcisPerso.Provider value={cooklog?.raccourcis ?? []}>
            <CooklogSteps initial={cooklog?.blocs ?? blocsDepuisTexte(htmlToPlainText(initial?.steps ?? ""))} ingredients={pesables} onChange={markDirty} />
          </RaccourcisPerso.Provider>
        </Section>
      ) : (
      <Section
        icon={ChefHat}
        title="Préparation"
        help="Écris une étape par ligne. La numérotation (1, 2, 3…) est ajoutée automatiquement à l'affichage et dans le PDF. Commence une ligne par # pour en faire un intertitre (« # Crème ») : il n'est pas numéroté."
      >
        <div className="rf-steps-tools">
          <button type="button" className="fl-btn fl-btn-ghost" onClick={insertStepQty}>
            <Scale size={15} /> Quantité liée
          </button>
          <Help title="Quantité liée" example="« Verser {167 g} de lait chaud » : à ×2, la fiche affiche « Verser 334 g de lait chaud ».">
            Une quantité écrite entre accolades suit le multiplicateur de la recette, comme les
            ingrédients (et l&apos;option Entiers). Le bouton en insère une au curseur : tape le nombre,
            et change l&apos;unité si besoin (g, kg, ml, cl, L, cc, cs, pièces).
          </Help>
        </div>
        <textarea
          ref={stepsRef}
          name="steps"
          className="fl-input rf-textarea"
          rows={10}
          aria-label="Étapes de préparation"
          defaultValue={htmlToPlainText(initial?.steps ?? "")}
          placeholder={"Une étape par ligne, # pour un intertitre :\n\n# Pâte sablée\nSabler la farine et le beurre\nCuire 20 min à 180 °C\n# Montage\nGarnir et laisser refroidir"}
        />
      </Section>
      )}

      {/* ─── Notes ────────────────────────────────────────────────── */}
      <Section icon={StickyNote} title="Notes et astuces">
        <textarea
          name="notesTips"
          className="fl-input rf-textarea"
          rows={4}
          aria-label="Notes et astuces"
          defaultValue={initial?.notesTips ?? ""}
          placeholder="Conservation, variantes, conseils…"
        />
      </Section>

      <div className="theme-savebar">
        <span style={{ fontSize: 13, marginRight: "auto", minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}>
          {error ? (
            <span style={{ color: "var(--danger)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <CircleAlert size={15} style={{ flex: "none" }} /> {error}
            </span>
          ) : dirty ? (
            <span style={{ color: "var(--accent)" }}>Modifications non enregistrées</span>
          ) : (
            <span style={{ color: "var(--muted)" }}>{initial?.id ? "Aucune modification" : "Nom et un ingrédient minimum"}</span>
          )}
        </span>
        <Link href={cancelHref} className="fl-btn fl-btn-ghost desk-only">
          Annuler
        </Link>
        <button type="submit" disabled={submitting} className="fl-btn fl-btn-primary">
          <Save size={16} /> {submitting ? "Enregistrement…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

function RangeHelp() {
  return (
    <Help title="Quantité et fourchette" example="« 100 à 120 g de sucre » : saisis 100 et 120. La masse totale compte 110 g.">
      La quantité dans l&apos;unité choisie. Si la recette donne une fourchette, ouvre le menu de la
      ligne (bouton à trois points) et choisis « Fourchette » : une case « max » apparaît. La masse
      totale utilise alors la moyenne entre min et max.
    </Help>
  );
}

function UnitHelp() {
  return (
    <Help
      title="Unités"
      calc={"g      gramme\nL      litre ≈ 1000 g\ncc     cuillère à café ≈ 5 g\ncs     cuillère à soupe ≈ 15 g\npièce  à l'unité (œufs…)\nQS     quantité suffisante, non comptée"}
    >
      L&apos;unité de chaque ingrédient. Les litres et les cuillères sont convertis en grammes pour la
      masse totale. Une pièce compte si son poids est réglé sur la fiche de l&apos;ingrédient
      (Paramètres → Ingrédients) ; « QS » (selon le goût) ne compte pas.
    </Help>
  );
}

// ─── Petits composants de formulaire ─────────────────────────────────────────

type HelpSpec = { title: string; text: string; calc?: string; example?: React.ReactNode };

function Section({
  icon: Icon,
  title,
  help,
  extra,
  children,
}: {
  icon: React.ComponentType<{ size?: number }>;
  title: string;
  help?: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="fl-card rf-section">
      <h2 className="rf-section-head">
        <span className="rf-ic">
          <Icon size={17} />
        </span>
        {title}
        {help && <Help title={title}>{help}</Help>}
        {extra}
      </h2>
      {children}
    </section>
  );
}

function Label({ text, help }: { text: string; help?: HelpSpec }) {
  return (
    <span className="fl-label rf-label">
      {text}
      {help && (
        <Help title={help.title} calc={help.calc} example={help.example}>
          {help.text}
        </Help>
      )}
    </span>
  );
}

function Field({ label, help, hint, children }: { label: string; help?: HelpSpec; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rf-field">
      <Label text={label} help={help} />
      {children}
      {hint && <p className="rf-hint">{hint}</p>}
    </div>
  );
}
