"use client";

import { memo, useEffect, useMemo, useState, useTransition } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Circle,
  CircleDot,
  ExternalLink,
  Layers,
  ListTree,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { formatCoef, formatG, formatGDecimal, formatYield } from "@/lib/format";
import { resolveLink, treeCoefficientForMass, treeScaledMass, type TreeNode } from "@/lib/recipeTree";
import { adjustToTarget, ingMass, recipeMass, roundScaled, scaledUnit, type AdjIngredient } from "@/lib/massAdjust";
import {
  moveSubRecipe,
  removeSubRecipe,
  toggleSubRecipeLock,
  updateSubRecipe,
} from "@/app/actions/subRecipes";
import { applyMultiplierToRecipe, setRecipeSaleCoef, setRecipeSalePrice, setRecipeSold } from "@/app/actions/recipes";
import { MOLD_PRESETS, moldCoef, moldLabel, moldsFilled, type Mold } from "@/lib/mold";
import { MoldPicker } from "./MoldPicker";
import { DEFAULT_SALE_COEF, DEFAULT_SALE_VAT, SALE_VATS, costOf, formatEuro, formatVat, saleMargin, type IngredientPrice } from "@/lib/cost";
import { ModalOverlay } from "./ModalOverlay";
import { CostDetail } from "./suppliers/CostDetail";
import { Help } from "./ui/Help";
import { useCan, useModule } from "./auth/Permissions";
import { ContextArea, MoreButton, type MenuSpec } from "./ui/Menu";
import { AddSubRecipeDialog, SUB_MODE_HELP } from "./AddSubRecipeModal";
import { demander } from "@/components/ui/demander";

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

export type IngredientRow = {
  id: number;
  name: string;
  quantityG: number;
  quantityGMax?: number | null;
  unit?: string;
  /** Poids d'une pièce (fiche de l'ingrédient). */
  pieceG?: number | null;
  /** Prix d'achat (fiche de l'ingrédient). */
  cost?: IngredientPrice | null;
};

/** Rendement de la recette à ×1 : « 40 financiers ». */
export type YieldInfo = { count: number; label: string };

/** Échelle courante de la fiche, pour les quantités liées des étapes. */
export type RecipeScale = {
  coef: number;
  wholeNumbers: boolean;
  /** Coefficient effectif de chaque sous-recette (par id du lien). */
  subCoefs: Record<number, number>;
};

export type SubRecipeRow = {
  id: number;
  childId: number;
  childName: string;
  label: string;
  calcMode: "coefficient" | "mass_target" | "pivot_ingredient";
  calcValue: number;
  pivotIngredientId: number | null;
  isLocked: boolean;
  isExact: boolean;
  childIngredients: IngredientRow[];
  childSteps: string | null;
  childTree: TreeNode;
};

type Mode = "coefficient" | "mass_target" | "pivot_ingredient";
/** Modes du multiplicateur : ceux des sous-recettes + « Pièces » (viser un rendement) et « Moule ». */
type MultMode = Mode | "pieces" | "mold";

/** Moule proposé par défaut en arrivée : le modèle courant suivant (Ø18 → Ø20). */
function nextMold(from: Mold): Mold {
  const same = MOLD_PRESETS.filter((p) => p.shape === from.shape && p.a > from.a);
  return same[0] ?? MOLD_PRESETS.find((p) => p.shape === "cercle" && p.a === 24)!;
}
const DEFAULT_FROM: Mold = { shape: "cercle", a: 18 };

/** Lien de sous-recette au format du calcul (arbre de l'enfant). */
const linkOf = (sr: SubRecipeRow) => ({
  calcMode: sr.calcMode,
  calcValue: sr.calcValue,
  pivotIngredientId: sr.pivotIngredientId,
  isLocked: sr.isLocked,
  isExact: sr.isExact,
  child: sr.childTree,
});

/** Quantité du pivot en grammes, pré-remplie sans arrondi (2,5 g reste 2,5 : le multiplicateur démarre à ×1). */
const pivotPrefill = (ing: IngredientRow) =>
  String(Math.round(ingMass(ing.quantityG, ing.unit ?? "g", ing.pieceG) * 100) / 100).replace(".", ",");

const fmtNum = (n: number, max = 2) => n.toLocaleString("fr-FR", { maximumFractionDigits: max });

// ─────────────────────────────────────────────
// Composant principal : indicateurs + tableau
// ─────────────────────────────────────────────

/**
 * Onglet « Recette » : masse totale, multiplicateur, base, puis le tableau des
 * ingrédients avec les sous-recettes dépliables (menu « ⋯ » / clic droit sur
 * chaque sous-recette).
 */
/** `memo` : un minuteur du mode labo qui tourne ne redessine pas toute la fiche chaque seconde. */
export const RecipeBody = memo(function RecipeBody({
  recipeId,
  ingredients,
  subRecipes,
  yieldInfo,
  mold,
  saleCoef,
  salePrice,
  saleVat,
  sold,
  onScaleChange,
}: {
  recipeId: number;
  ingredients: IngredientRow[];
  subRecipes: SubRecipeRow[];
  yieldInfo?: YieldInfo | null;
  /** Moule d'origine de la recette (mode « Moule »). */
  mold?: Mold | null;
  /** Coefficient de vente enregistré sur la recette (null = défaut). */
  saleCoef?: number | null;
  /** Prix de vente enregistré (produit fini) et TVA comprise dedans. */
  salePrice?: number | null;
  saleVat?: number | null;
  sold?: boolean;
  /** Prévient la fiche quand le multiplicateur change (étapes). */
  onScaleChange?: (s: RecipeScale) => void;
}) {
  const can = useCan();
  const mod = useModule();
  const baseTotalG = useMemo(() => recipeMass(ingredients).avg, [ingredients]);
  // Ingrédients utilisables comme pivot (les intertitres n'en sont pas).
  const weighable = useMemo(() => ingredients.filter((i) => i.unit !== "titre"), [ingredients]);
  const [locks, setLocks] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(subRecipes.map((s) => [s.id, s.isLocked])),
  );
  // Même arbre et même calcul que les cahiers, y compris les paliers des
  // masses cibles imbriquées et les inserts verrouillés.
  const massTree = useMemo<TreeNode>(() => ({
    id: recipeId, name: "", steps: null,
    ingredients: ingredients.map((i) => ({ ...i, quantityGMax: i.quantityGMax ?? null, unit: i.unit ?? "g" })),
    subLinks: subRecipes.map((sr) => ({ ...linkOf(sr), id: sr.id, childId: sr.childId,
      childName: sr.childName, label: sr.label, isLocked: locks[sr.id] ?? sr.isLocked })),
  }), [recipeId, ingredients, subRecipes, locks]);
  const massParts = useMemo(() => ({ total: treeScaledMass(massTree, 1) }), [massTree]);

  const [mode, setMode] = useState<MultMode>("coefficient");
  const [coefInput, setCoefInput] = useState("1");
  const [piecesInput, setPiecesInput] = useState(String(yieldInfo?.count ?? ""));
  const [massInput, setMassInput] = useState(String(Math.round(massParts.total)));
  const [pivotId, setPivotId] = useState<number | null>(weighable[0]?.id ?? null);
  const [pivotInput, setPivotInput] = useState(weighable[0] ? pivotPrefill(weighable[0]) : "0");
  const [moldFrom, setMoldFrom] = useState<Mold | null>(mold ?? DEFAULT_FROM);
  const [moldTo, setMoldTo] = useState<Mold | null>(nextMold(mold ?? DEFAULT_FROM));
  const [moldCount, setMoldCount] = useState("1");
  const [decimals, setDecimals] = useState(true);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [adding, setAdding] = useState(false);

  const num = (s: string) => Number(s.replace(",", "."));

  const globalCoef = useMemo(() => {
    if (mode === "coefficient") {
      const v = num(coefInput);
      return Number.isFinite(v) && v > 0 ? v : 1;
    }
    if (mode === "mass_target") {
      const target = num(massInput);
      const { total } = massParts;
      if (!Number.isFinite(target) || target <= 0) return 1;
      // Valeur pré-remplie (arrondie au gramme) : on reste à ×1 exact.
      if (Math.abs(target - total) < 0.5) return 1;
      try { return treeCoefficientForMass(massTree, target); }
      catch { return 1; }
    }
    if (mode === "pieces") {
      const wanted = num(piecesInput);
      if (!yieldInfo || !Number.isFinite(wanted) || wanted <= 0) return 1;
      return wanted / yieldInfo.count;
    }
    if (mode === "mold") {
      const count = num(moldCount);
      if (!moldFrom || !moldTo || !Number.isFinite(count) || count <= 0) return 1;
      return moldCoef(moldFrom, moldTo, count);
    }
    const pivot = ingredients.find((i) => i.id === pivotId);
    const target = num(pivotInput);
    // La quantité voulue est saisie en grammes : on compare à la masse en
    // grammes du pivot (ingMass convertit L/cc/cs/pièces), pas à sa valeur brute.
    const pivotBaseG = pivot ? ingMass(pivot.quantityG, pivot.unit ?? "g", pivot.pieceG) : 0;
    if (!pivot || !Number.isFinite(target) || target <= 0 || pivotBaseG <= 0) return 1;
    return target / pivotBaseG;
  }, [mode, coefInput, massInput, piecesInput, yieldInfo, pivotId, pivotInput, ingredients, massParts, massTree, moldFrom, moldTo, moldCount]);

  const reset = () => {
    setMode("coefficient");
    setCoefInput("1");
    setMassInput(String(Math.round(massParts.total)));
    setPiecesInput(String(yieldInfo?.count ?? ""));
    setMoldFrom(mold ?? DEFAULT_FROM);
    setMoldTo(nextMold(mold ?? DEFAULT_FROM));
    setMoldCount("1");
    if (weighable[0]) {
      setPivotId(weighable[0].id);
      setPivotInput(pivotPrefill(weighable[0]));
    }
  };

  // Sous-recettes au multiplicateur courant, et à ×1 (pour la « base »)
  const subs = useMemo(
    () =>
      subRecipes.map((sr) => ({
        sr,
        calc: resolveLink({ ...linkOf(sr), isLocked: locks[sr.id] ?? sr.isLocked }, globalCoef),
      })),
    [subRecipes, globalCoef, locks],
  );
  const subBase = useMemo(
    () =>
      subRecipes.reduce((s, sr) => {
        const c = resolveLink({ ...linkOf(sr), isLocked: locks[sr.id] ?? sr.isLocked }, 1);
        return s + (c.min + c.max) / 2;
      }, 0),
    [subRecipes, locks],
  );

  const subsAvgAt = subs.reduce((s, x) => s + (x.calc.min + x.calc.max) / 2, 0);

  // Quantités des ingrédients de la recette elle-même
  const own = useMemo(() => {
    const scaled: AdjIngredient[] = ingredients.map((ing) => {
      const r = decimals ? (x: number) => x : (x: number) => roundScaled(x, ing.unit);
      const k = ing.unit === "L" ? globalCoef * 1000 : globalCoef;
      return {
        name: ing.name,
        quantityG: r(ing.quantityG * k),
        quantityGMax: ing.quantityGMax != null ? r(ing.quantityGMax * k) : null,
        unit: scaledUnit(ing.unit),
        pieceG: ing.pieceG ?? null,
        cost: ing.cost ?? null,
      };
    });
    if (mode === "mass_target" && !decimals) {
      const target = num(massInput);
      if (Number.isFinite(target) && target > 0) {
        // La masse visée couvre toute la recette : on retire celle des sous-recettes.
        const a = adjustToTarget(scaled, Math.max(0, target - subsAvgAt));
        return { rows: a.ingredients, min: a.totalMassGMin, max: a.totalMassGMax };
      }
    }
    const { min, max } = recipeMass(scaled);
    return { rows: scaled, min, max };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ingredients, globalCoef, decimals, mode, massInput, subsAvgAt]);

  useEffect(() => {
    onScaleChange?.({
      coef: globalCoef,
      wholeNumbers: !decimals,
      subCoefs: Object.fromEntries(subs.map((x) => [x.sr.id, x.calc.effectiveCoef])),
    });
  }, [globalCoef, decimals, subs, onScaleChange]);

  const ownAvg = (own.min + own.max) / 2;
  const subsAvg = subsAvgAt;
  const grandTotal = ownAvg + subsAvg;
  const grandBase = baseTotalG + subBase;
  const fmt = decimals ? formatGDecimal : formatG;
  const pct = (g: number) => (grandTotal > 0 ? `${Math.round((g / grandTotal) * 100)} %` : "");

  const massCalc = [
    `Ingrédients ${formatCoef(globalCoef)}`.padEnd(26) + fmt(ownAvg),
    ...subs.map((x) =>
      `${x.sr.label}${locks[x.sr.id] ? " (fixe)" : ` ${formatCoef(x.calc.effectiveCoef)}`}`.slice(0, 25).padEnd(26) +
      formatG((x.calc.min + x.calc.max) / 2),
    ),
    "─".repeat(32),
    "Total".padEnd(26) + fmt(grandTotal),
  ].join("\n");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-l">
            Masse totale
            <Help
              title="Masse totale"
              calc={massCalc}
              example={<>Au multiplicateur ×2, une recette de 570 g passe à 1 140 g (sauf les sous-recettes verrouillées, qui gardent leur poids).</>}
            >
              Le poids de tout ce qui se pèse dans la recette, sous-recettes comprises, avec le
              multiplicateur appliqué. 1 cc ≈ 5 g, 1 cs ≈ 15 g, 1 L = 1 000 g. Une pièce (œuf…)
              compte si son poids est réglé sur la fiche de l&apos;ingrédient ; « QS » ne compte pas.
            </Help>
          </div>
          <div className="kpi-v num">
            {own.min !== own.max && subs.length === 0 ? (
              <>
                {fmt(own.min)}
                <small>à {fmt(own.max)}</small>
              </>
            ) : (
              fmt(grandTotal)
            )}
          </div>
          {subs.length > 0 && (
            <div className="kpi-s">
              dont {fmt(ownAvg)} d&apos;ingrédients · {formatG(subsAvg)} de sous-recettes
            </div>
          )}
          {yieldInfo && (
            <div className="kpi-s" style={{ color: "var(--soft)" }}>
              Rendement : {formatYield(Math.round(yieldInfo.count * globalCoef * 10) / 10, yieldInfo.label, grandTotal)}
            </div>
          )}
        </div>

        <MultiplierCard
          recipeId={recipeId}
          hasSubRecipes={subRecipes.length > 0}
          mode={mode}
          setMode={setMode}
          coefInput={coefInput}
          setCoefInput={setCoefInput}
          massInput={massInput}
          setMassInput={setMassInput}
          pivotId={pivotId}
          setPivotId={setPivotId}
          pivotInput={pivotInput}
          setPivotInput={setPivotInput}
          ingredients={weighable}
          yieldInfo={yieldInfo ?? null}
          piecesInput={piecesInput}
          setPiecesInput={setPiecesInput}
          moldFrom={moldFrom}
          setMoldFrom={setMoldFrom}
          moldTo={moldTo}
          setMoldTo={setMoldTo}
          moldCount={moldCount}
          setMoldCount={setMoldCount}
          hasOriginMold={!!mold}
          globalCoef={globalCoef}
          onReset={reset}
          decimals={decimals}
          setDecimals={setDecimals}
        />

        <div className="kpi">
          <div className="kpi-l">
            Base (×1)
            <Help title="Base de la recette" calc={`Ingrédients`.padEnd(26) + formatG(baseTotalG) + (subRecipes.length ? `\nSous-recettes`.padEnd(27) + formatG(subBase) : "")}>
              La masse de la recette telle qu&apos;elle est enregistrée, sans multiplicateur. «
              Enregistrer comme base » dans le multiplicateur remplace ces quantités.
              {subRecipes.length > 0 && (
                <>
                  {" "}Les sous-recettes qui suivent le multiplicateur gardent alors la quantité
                  affichée ; les verrouillées ne bougent pas.
                </>
              )}
            </Help>
          </div>
          <div className="kpi-v num">{formatG(grandBase)}</div>
          {globalCoef !== 1 && <div className="kpi-s">{formatCoef(globalCoef)} appliqué</div>}
          {mold && <div className="kpi-s">Moule : {moldLabel(mold)}</div>}
        </div>
      </div>

      <div className="itable">
        <div className="irow ihead">
          <span />
          <span>Ingrédient</span>
          <span className="qte">Quantité</span>
          <span className="p">
            <span className="desk-only">% masse</span>
            <span className="mob-only">%</span>
            <Help title="% de la masse" calc="% = masse de la ligne ÷ masse totale × 100" example="300 g de purée dans une recette de 1 500 g : 20 %.">
              La part de chaque ingrédient ou sous-recette dans la masse totale (sous-recettes
              comprises). Pratique pour comparer deux recettes. Les ingrédients d&apos;une
              sous-recette dépliée affichent leur part dans cette sous-recette.
            </Help>
          </span>
          <span />
        </div>

        {ingredients.length === 0 && subRecipes.length === 0 && (
          <div className="irow">
            <span />
            <span style={{ color: "var(--muted)" }}>Aucun ingrédient.</span>
          </div>
        )}

        {ingredients.map((ing, idx) => (
          <OwnRow key={ing.id} ing={ing} adj={own.rows[idx]} decimals={decimals} pct={pct} />
        ))}

        {subs.map(({ sr, calc }, i) => (
          <SubRows
            key={sr.id}
            parentId={recipeId}
            sr={sr}
            calc={calc}
            locked={locks[sr.id] ?? sr.isLocked}
            setLocked={(v) => setLocks((p) => ({ ...p, [sr.id]: v }))}
            open={!!open[sr.id]}
            setOpen={(v) => setOpen((p) => ({ ...p, [sr.id]: v }))}
            pct={pct}
            first={i === 0}
            last={i === subs.length - 1}
          />
        ))}

        <button type="button" className="irow iadd" data-needs="recipes.edit" onClick={() => setAdding(true)}>
          <Plus size={15} />
          <span>Ajouter une sous-recette</span>
        </button>

        <div className="irow itotal">
          <span />
          <span>Total</span>
          <span className="qte num">
            {own.min !== own.max && subs.length === 0 ? `${fmt(own.min)} à ${fmt(own.max)}` : fmt(grandTotal)}
          </span>
          <span className="p num">{grandTotal > 0 ? "100 %" : ""}</span>
          <span />
        </div>
      </div>

      {can("costs.view") && mod("cout") && <CostCard
        recipeId={recipeId}
        lines={[...own.rows, ...subs.flatMap((x) => x.calc.ingredients)]}
        pieces={yieldInfo ? { count: yieldInfo.count * globalCoef, label: yieldInfo.label } : null}
        scale={globalCoef}
        initialCoef={saleCoef ?? DEFAULT_SALE_COEF}
        initialPrice={salePrice ?? null}
        initialVat={saleVat ?? DEFAULT_SALE_VAT}
        initialSold={!!sold}
        canEditCoef={can("costs.edit")}
      />}

      {adding && <AddSubRecipeDialog parentId={recipeId} onClose={() => setAdding(false)} />}
    </div>
  );
});

// ─────────────────────────────────────────────
// Ligne d'ingrédient
// ─────────────────────────────────────────────

function OwnRow({
  ing,
  adj,
  decimals,
  pct,
}: {
  ing: IngredientRow;
  adj: AdjIngredient;
  decimals: boolean;
  pct: (g: number) => string;
}) {
  const show = (n: number) => (decimals ? fmtNum(n) : roundScaled(n, adj.unit).toLocaleString("fr-FR"));
  const spoon = ing.unit === "cc" ? 5 : ing.unit === "cs" ? 15 : ing.unit === "pièce" ? (ing.pieceG ?? 0) : 0;
  const avg = (adj.quantityG + (adj.quantityGMax ?? adj.quantityG)) / 2;
  const mass = ingMass(avg, adj.unit, adj.pieceG);
  if (ing.unit === "titre") return <SectionRow name={ing.name} />;
  return (
    <div className="irow">
      <span />
      <span className="n">{ing.name}</span>
      <span className="qte num">
        {ing.unit === "QS" ? (
          <b style={{ color: "var(--accent)" }}>QS</b>
        ) : (
          <>
            {show(adj.quantityG)}
            {adj.quantityGMax != null && <>–{show(adj.quantityGMax)}</>} <span className="u">{adj.unit}</span>
            {spoon > 0 && <span className="u"> (≈ {fmtNum(avg * spoon, 0)} g)</span>}
          </>
        )}
      </span>
      <span className="p num">{mass > 0 ? pct(mass) : ""}</span>
      <span />
    </div>
  );
}

/** Intertitre dans la liste d'ingrédients (« Pâte », « Crème »…), hors calculs. */
function SectionRow({ name, child }: { name: string; child?: boolean }) {
  return (
    <div className={`irow isection${child ? " ichild" : ""}`}>
      <span />
      <span className="n">{name}</span>
    </div>
  );
}

// ─────────────────────────────────────────────
// Sous-recette : ligne + ingrédients dépliés + menu
// ─────────────────────────────────────────────

function SubRows({
  parentId,
  sr,
  calc,
  locked,
  setLocked,
  open,
  setOpen,
  pct,
  first,
  last,
}: {
  parentId: number;
  sr: SubRecipeRow;
  calc: ReturnType<typeof resolveLink>;
  locked: boolean;
  setLocked: (v: boolean) => void;
  open: boolean;
  setOpen: (v: boolean) => void;
  pct: (g: number) => string;
  first: boolean;
  last: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [, startTransition] = useTransition();
  const avg = (calc.min + calc.max) / 2;
  const mass = calc.min !== calc.max ? `${formatG(calc.min)}–${formatG(calc.max)}` : formatG(calc.min);
  // Part d'un ingrédient dans sa sous-recette (pas dans la recette entière).
  const childPct = (ing: (typeof calc.ingredients)[number]) => {
    if (ing.unit === "QS" || avg <= 0) return "";
    const g = ingMass((ing.quantityG + (ing.quantityGMax ?? ing.quantityG)) / 2, ing.unit ?? "g", ing.pieceG);
    return g > 0 ? `${Math.round((g / avg) * 100)} %` : "";
  };
  const pivotName = sr.pivotIngredientId ? sr.childIngredients.find((i) => i.id === sr.pivotIngredientId)?.name : null;

  const setLock = (v: boolean) => {
    if (v === locked) return;
    setLocked(v);
    startTransition(() => toggleSubRecipeLock(sr.id, parentId));
  };

  const spec = (): MenuSpec => ({
    title: `Sous-recette : ${sr.label}`,
    icon: Layers,
    head: (
      <>
        <span style={{ width: 44, height: 44, borderRadius: 11, flex: "none", display: "grid", placeItems: "center", background: "var(--accent-dim)", color: "var(--accent)" }}>
          <Layers size={20} />
        </span>
        <div>
          <b>{sr.label}</b>
          <small>{sr.childName} · {mass}</small>
        </div>
      </>
    ),
    items: [
      { label: "Ouvrir la recette d'origine", icon: ExternalLink, href: `/recipes/${sr.childId}` },
      { label: open ? "Replier les ingrédients" : "Déplier les ingrédients", icon: ListTree, onSelect: () => setOpen(!open) },
      { section: "Quand on change le multiplicateur" },
      { label: "Suit le multiplicateur", icon: locked ? Circle : CircleDot, checked: !locked, onSelect: () => setLock(false) },
      { label: "Garde sa quantité (verrouillée)", icon: locked ? CircleDot : Circle, checked: locked, onSelect: () => setLock(true) },
      { separator: true },
      { label: "Régler la quantité…", icon: SlidersHorizontal, onSelect: () => setEditing(true) },
      { label: "Monter", icon: ArrowUp, disabled: first, onSelect: () => startTransition(async () => { await moveSubRecipe(sr.id, parentId, -1); }) },
      { label: "Descendre", icon: ArrowDown, disabled: last, onSelect: () => startTransition(async () => { await moveSubRecipe(sr.id, parentId, 1); }) },
      { separator: true },
      {
        label: "Retirer de la recette",
        icon: XCircle,
        danger: true,
        onSelect: async () => {
          if (await demander(`Retirer la sous-recette « ${sr.label} » ? La recette d'origine n'est pas supprimée.`)) {
            startTransition(() => removeSubRecipe(sr.id, parentId));
          }
        },
      },
    ],
  });

  const tag =
    locked ? (
      <span className="fl-tag" style={{ color: "var(--lock)", borderColor: "color-mix(in srgb, var(--prog) 35%, transparent)", background: "var(--prog-dim)" }}>
        <Lock size={11} /> fixe
      </span>
    ) : sr.calcMode === "pivot_ingredient" ? (
      <span className="fl-tag" title={pivotName ? `Pivot : ${pivotName}` : undefined}>pivot</span>
    ) : (
      <span className="fl-tag num">{formatCoef(calc.effectiveCoef)}</span>
    );

  return (
    <>
      <ContextArea spec={spec} className={`irow isub${locked ? " locked" : ""}`}>
        <button type="button" className="ichev" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Replier" : "Déplier"}>
          <ChevronRight size={15} style={{ transform: open ? "rotate(90deg)" : undefined, transition: "transform 120ms" }} />
        </button>
        <span className="n" onClick={() => setOpen(!open)}>
          <b>{sr.label}</b>
          {sr.label !== sr.childName && <small className="desk-only">{sr.childName}</small>}
          {tag}
        </span>
        <span className="qte num">{mass}</span>
        <span className="p num">{pct(avg)}</span>
        <MoreButton spec={spec} label={`Actions pour la sous-recette ${sr.label}`} />
      </ContextArea>
      {open &&
        calc.ingredients.map((ing, i) =>
          ing.unit === "titre" ? (
            <SectionRow key={i} name={ing.name} child />
          ) : (
          <div className="irow ichild" key={i}>
            <span />
            <span className="n">{ing.name}</span>
            <span className="qte num">
              {ing.unit === "QS" ? (
                <b style={{ color: "var(--accent)" }}>QS</b>
              ) : (
                <>
                  {ing.quantityG.toLocaleString("fr-FR")}
                  {ing.quantityGMax != null && <>–{ing.quantityGMax.toLocaleString("fr-FR")}</>} <span className="u">{ing.unit}</span>
                </>
              )}
            </span>
            <span className="p num" title={`de « ${sr.label} »`}>{childPct(ing)}</span>
            <span />
          </div>
          ),
        )}
      {editing && <EditSubRecipeModal subRecipe={sr} parentId={parentId} onClose={() => setEditing(false)} />}
    </>
  );
}

// ─────────────────────────────────────────────
// Coût de revient et prix de vente conseillé
// ─────────────────────────────────────────────

/** Singulier approximatif d'un nom de pièces (« financiers » → « financier »). */
const singular = (label: string) => (/[^s]s$/i.test(label) && !label.includes(" ") ? label.slice(0, -1) : label);

function CostCard({
  recipeId,
  lines,
  pieces,
  scale,
  initialCoef,
  initialPrice,
  initialVat,
  initialSold,
  canEditCoef,
}: {
  recipeId: number;
  lines: AdjIngredient[];
  pieces: { count: number; label: string } | null;
  /** Multiplicateur appliqué (le prix d'une recette entière le suit). */
  scale: number;
  initialCoef: number;
  initialPrice: number | null;
  initialVat: number;
  initialSold: boolean;
  /** Permission « Modifier les prix » : sinon le coefficient se lit sans se changer. */
  canEditCoef: boolean;
}) {
  const module = useModule();
  const ventes = module("ventes");
  const [coefInput, setCoefInput] = useState(String(initialCoef).replace(".", ","));
  const [savedCoef, setSavedCoef] = useState(initialCoef);
  const [, startTransition] = useTransition();
  const cost = useMemo(() => costOf(lines), [lines]);
  const priced = cost.detail.length > 0 || lines.some((l) => l.cost);

  const v = Number(coefInput.replace(",", "."));
  const coef = Number.isFinite(v) && v > 0 ? v : savedCoef;
  const saveCoef = () => {
    if (!canEditCoef) return;
    if (!Number.isFinite(v) || v <= 0 || v > 100 || v === savedCoef) return;
    setSavedCoef(v);
    startTransition(async () => { await setRecipeSaleCoef(recipeId, v); });
  };

  const per = pieces && pieces.count > 0 ? pieces : null;
  // Module « Produits vendus et marges » coupé dans le panel admin : pas de prix de vente ni de marge.
  const sale = !ventes ? null : (
    <SalePriceBlock
      recipeId={recipeId}
      cost={cost.total}
      missing={cost.missing}
      per={per}
      scale={scale}
      initialPrice={initialPrice}
      initialVat={initialVat}
      initialSold={initialSold}
      canEdit={canEditCoef}
    />
  );

  if (!priced) {
    return (
      <div className="fl-card cost-card cost-empty">
        <span className="kpi-l">Coût matière</span>
        <span>
          Renseigne le prix d&apos;achat des ingrédients (Paramètres → Prix des ingrédients){module("factures") ? " ou enregistre tes factures" : ""} pour voir le coût de revient et un prix de vente conseillé.
        </span>
        {sale}
        <CostDetail lines={lines} />
      </div>
    );
  }

  const each = per ? ` / ${singular(per.label)}` : "";
  const calc = [
    ...cost.detail
      .slice()
      .sort((a, b) => b.cost - a.cost)
      .map((d) => d.name.slice(0, 24).padEnd(26) + formatEuro(d.cost)),
    "─".repeat(34),
    "Coût matière".padEnd(26) + formatEuro(cost.total),
    ...(per ? [`÷ ${fmtNum(per.count, 1)} ${per.label}`.slice(0, 25).padEnd(26) + formatEuro(cost.total / per.count)] : []),
    `Prix conseillé (×${fmtNum(coef)})`.padEnd(26) + formatEuro(cost.total * coef),
  ].join("\n");

  return (
    <div className="fl-card cost-card">
      <div className="cost-cell">
        <div className="kpi-l">
          Coût matière
          <Help
            title="Coût matière"
            calc={calc}
            example="250 g de beurre à 7,90 €/kg = 1,98 €. Avec un coefficient ×4, le prix de vente conseillé est 4 fois le coût matière."
          >
            Le prix des ingrédients de la recette, sous-recettes comprises, avec le multiplicateur
            appliqué. Il vient des prix d&apos;achat des ingrédients (Paramètres → Prix des ingrédients). Hors main-d&apos;œuvre, énergie et emballage.
          </Help>
        </div>
        <div className="cost-v num">{formatEuro(cost.total)}</div>
        {per && <div className="kpi-s">{formatEuro(cost.total / per.count)}{each}</div>}
      </div>
      <div className="cost-cell">
        <div className="kpi-l">
          Prix conseillé
          <Help title="Prix de vente conseillé" calc={"prix conseillé = coût matière × coefficient"} example="Coût 12,40 € × 4 = 49,60 €.">
            Le coût matière multiplié par ton coefficient (souvent ×3 à ×5 en pâtisserie). Le
            coefficient est gardé pour cette recette.
          </Help>
          <span className="stepper cost-coef">
            <span className="x">×</span>
            <input
              value={coefInput}
              inputMode="decimal"
              aria-label="Coefficient de vente"
              onChange={(e) => setCoefInput(e.target.value)}
              onBlur={saveCoef}
              readOnly={!canEditCoef}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            />
          </span>
        </div>
        <div className="cost-v num" style={{ color: "var(--accent)" }}>{formatEuro(cost.total * coef)}</div>
        {per && <div className="kpi-s">{formatEuro((cost.total * coef) / per.count)}{each}</div>}
      </div>
      {sale}
      <CostDetail lines={lines} />
      {cost.missing.length > 0 && (
        <div className="cost-missing">
          {cost.missing.length} ingrédient{cost.missing.length > 1 ? "s" : ""} sans prix, non compté{cost.missing.length > 1 ? "s" : ""}
          <Help title="Ingrédients sans prix" calc={cost.missing.join("\n")}>
            Ces ingrédients n&apos;ont pas de prix d&apos;achat (ou sont à la pièce sans poids connu) : le coût
            affiché est donc un peu sous-estimé. Touche l&apos;ingrédient dans la liste au-dessus pour{" "}
            {module("fournisseurs") ? "lui choisir un produit de tes fournisseurs, ou règle son prix dans Paramètres → Prix des ingrédients." : "taper son prix."}
          </Help>
        </div>
      )}
    </div>
  );
}

/** Saisie d'un prix en euros : « 3,50 », « 3.5 », « 3,50 € ». */
const parseEuro = (s: string) => {
  const t = s.replace(/€/g, "").replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Prix de vente (produit fini) et marge, sous le coût matière.
 * Par pièce quand la recette a un rendement, sinon pour la recette entière.
 */
function SalePriceBlock({
  recipeId,
  cost,
  missing,
  per,
  scale,
  initialPrice,
  initialVat,
  initialSold,
  canEdit,
}: {
  recipeId: number;
  cost: number;
  /** Ingrédients sans prix : la marge est calculée sans eux. */
  missing: string[];
  per: { count: number; label: string } | null;
  scale: number;
  initialPrice: number | null;
  initialVat: number;
  initialSold: boolean;
  canEdit: boolean;
}) {
  const [sold, setSold] = useState(initialSold);
  const [priceInput, setPriceInput] = useState(initialPrice != null ? initialPrice.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "");
  const [saved, setSaved] = useState<{ price: number | null; vat: number }>({ price: initialPrice, vat: initialVat });
  const [vat, setVat] = useState(initialVat);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const parsed = parseEuro(priceInput);
  const price = parsed != null && Number.isFinite(parsed) && parsed > 0 ? parsed : null;

  const save = (nextPrice: number | null, nextVat: number) => {
    if (!canEdit) return;
    if (nextPrice === saved.price && nextVat === saved.vat) return;
    setSaved({ price: nextPrice, vat: nextVat });
    setError(null);
    startTransition(async () => {
      const r = await setRecipeSalePrice(recipeId, nextPrice, nextVat);
      if (!r.ok) setError(r.error);
    });
  };
  const onBlurPrice = () => {
    if (parsed != null && (!Number.isFinite(parsed) || parsed <= 0)) return setError("Prix de vente invalide.");
    save(price, vat);
  };

  // Ce qui est vendu : une pièce (rendement) ou la recette entière (multiplicateur compris).
  const unitLabel = per ? singular(per.label) : "la recette";
  const unitCost = per ? cost / per.count : cost / Math.max(scale, 1e-9);
  const qty = per ? per.count : scale;
  const m = price != null ? saleMargin(price, vat, unitCost) : null;
  const bad = m != null && m.margin < 0;
  const vatPart = vat > 0 && price != null ? price - price / (1 + vat / 100) : 0;

  const calc = m
    ? [
        `Prix de vente (${formatVat(vat)})`.padEnd(26) + formatEuro(price!),
        ...(vat > 0 ? [`− TVA ${fmtNum(vat)} %`.padEnd(26) + formatEuro(vatPart), "Prix HT".padEnd(26) + formatEuro(m.priceHT)] : []),
        `− Coût matière`.padEnd(26) + formatEuro(unitCost),
        "─".repeat(34),
        `Marge brute / ${unitLabel}`.slice(0, 25).padEnd(26) + formatEuro(m.margin),
        ...(m.rate != null ? ["Taux de marge".padEnd(26) + `${fmtNum(m.rate, 1)} %`] : []),
        ...(qty !== 1 ? [`× ${fmtNum(qty, 1)} ${per ? per.label : "(multiplicateur)"}`.slice(0, 25).padEnd(26) + formatEuro(m.margin * qty)] : []),
        ...(missing.length ? ["", "Sans prix, non comptés :", ...missing.map((n) => `  ${n}`)] : []),
      ].join("\n")
    : "Tape ton prix de vente pour voir le calcul.";

  return (
    <div className="cost-sale">
      <div className="cost-sale-in">
        <span className="kpi-l">
          Prix de vente
          <Help
            title="Prix de vente"
            example={per ? `Tu vends tes ${per.label} 3,50 € pièce : tape 3,50.` : "Tu vends l'entremets entier 32 € : tape 32."}
          >
            Le prix auquel tu vends ce produit fini. {per ? <>Comme la recette a un rendement ({per.label}), c&apos;est le prix d&apos;une pièce.</> : <>La recette n&apos;a pas de rendement : c&apos;est le prix de la recette entière (règle un rendement dans « Modifier » pour vendre à la pièce).</>}{" "}
            Choisis la TVA comprise dans ce prix (5,5 % pour la vente à emporter, 10 % sur place) ou
            « HT » si ton prix est déjà hors taxes. Laisse vide si la recette ne se vend pas.
          </Help>
        </span>
        <span className="cost-sale-fields">
          <span className="stepper cost-price">
            <input
              value={priceInput}
              inputMode="decimal"
              placeholder="—"
              aria-label="Prix de vente"
              readOnly={!canEdit}
              onChange={(e) => { setPriceInput(e.target.value); setError(null); }}
              onBlur={onBlurPrice}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            />
            <span className="x">€</span>
          </span>
          <span className="cost-sale-unit">/ {unitLabel}</span>
          <select
            className="cost-vat"
            value={String(vat)}
            aria-label="TVA comprise dans le prix"
            disabled={!canEdit}
            onChange={(e) => { const v = Number(e.target.value); setVat(v); save(price, v); }}
          >
            {SALE_VATS.map((v) => <option key={v} value={String(v)}>{formatVat(v)}</option>)}
          </select>
        </span>
      </div>
      {m && vat > 0 && (
        <div className="cost-sale-ht">
          Prix hors TVA : <b className="num">{formatEuro(m.priceHT)}</b> / {unitLabel}
          <span className="cost-sale-tva"> (TVA {formatEuro(vatPart)})</span>
        </div>
      )}
      <label className="cost-sold">
        <input
          type="checkbox"
          checked={sold}
          disabled={!canEdit}
          onChange={(e) => {
            const v = e.target.checked;
            setSold(v);
            startTransition(async () => {
              const r = await setRecipeSold(recipeId, v);
              if (!r.ok) {
                setSold(!v);
                setError(r.error);
              }
            });
          }}
        />
        Produit vendu
        <Help title="Produit vendu" example="Tes croissants vendus 1,30 € : coche la case, ils apparaissent dans Paramètres → Produits vendus avec leur marge.">
          Coche cette case si tu vends ce produit fini. Il apparaît alors dans la page « Produits vendus » (Paramètres), avec tous tes
          autres produits vendus : coût de revient, prix de vente et marge de chacun, en euros et en %.
        </Help>
      </label>
      {error && <div className="cost-sale-err">{error}</div>}
      {m && (
        <>
          <div className="cost-cell">
            <div className="kpi-l">
              Marge brute
              <Help
                title="Marge brute"
                calc={calc}
                example="Financier vendu 2,00 € TTC (TVA 5,5 %) : 1,90 € HT. Coût matière 0,45 € → marge 1,45 €."
              >
                Ce qu&apos;il te reste sur chaque vente une fois payés les ingrédients : prix de vente
                hors TVA moins le coût matière. La TVA n&apos;est pas à toi, elle est donc retirée
                avant. Hors main-d&apos;œuvre, énergie et emballage, qui restent à payer avec cette marge.
                Si un ingrédient n&apos;a pas encore de prix, la marge est quand même calculée sans
                lui (elle est alors un peu trop haute) et le nombre d&apos;ingrédients manquants est signalé.
              </Help>
            </div>
            <div className="cost-v num" style={{ color: bad ? "var(--danger)" : "var(--accent-2)" }}>{formatEuro(m.margin)}</div>
            <div className="kpi-s">
              / {unitLabel}
              {qty !== 1 && <> · {formatEuro(m.margin * qty)} {per ? `les ${fmtNum(qty, 1)}` : "en tout"}</>}
            </div>
          </div>
          <div className="cost-cell">
            <div className="kpi-l">
              Taux de marge
              <Help
                title="Taux de marge"
                calc={"taux = marge ÷ prix HT × 100\ncoefficient = prix de vente ÷ coût matière"}
                example="Marge 1,45 € sur 1,90 € HT : 76 %. Prix 2,00 € pour 0,45 € de coût : coefficient ×4,4."
              >
                La part du prix (hors TVA) qui te reste après les ingrédients. Plus il est haut,
                mieux c&apos;est : en pâtisserie on vise souvent 70 à 80 %. Le coefficient dit combien
                de fois le prix de vente couvre le coût matière, comme celui du prix conseillé.
              </Help>
            </div>
            <div className="cost-v num" style={{ color: bad ? "var(--danger)" : "var(--text)" }}>{m.rate != null ? `${fmtNum(m.rate, 1)} %` : "—"}</div>
            {m.coef != null && <div className="kpi-s">coefficient ×{fmtNum(m.coef, 1)}</div>}
          </div>
          {missing.length > 0 && (
            <div className="cost-sale-warn">
              Calculée sans {missing.length} ingrédient{missing.length > 1 ? "s" : ""} sans prix ({missing.slice(0, 3).join(", ")}{missing.length > 3 ? "…" : ""}) : marge un peu surestimée
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Multiplicateur
// ─────────────────────────────────────────────

function MultiplierCard({
  recipeId,
  hasSubRecipes,
  mode,
  setMode,
  coefInput,
  setCoefInput,
  massInput,
  setMassInput,
  pivotId,
  setPivotId,
  pivotInput,
  setPivotInput,
  ingredients,
  yieldInfo,
  piecesInput,
  setPiecesInput,
  moldFrom,
  setMoldFrom,
  moldTo,
  setMoldTo,
  moldCount,
  setMoldCount,
  hasOriginMold,
  globalCoef,
  onReset,
  decimals,
  setDecimals,
}: {
  recipeId: number;
  hasSubRecipes: boolean;
  mode: MultMode;
  setMode: (m: MultMode) => void;
  coefInput: string;
  setCoefInput: (v: string) => void;
  massInput: string;
  setMassInput: (v: string) => void;
  pivotId: number | null;
  setPivotId: (v: number) => void;
  pivotInput: string;
  setPivotInput: (v: string) => void;
  ingredients: IngredientRow[];
  yieldInfo: YieldInfo | null;
  piecesInput: string;
  setPiecesInput: (v: string) => void;
  moldFrom: Mold | null;
  setMoldFrom: (m: Mold | null) => void;
  moldTo: Mold | null;
  setMoldTo: (m: Mold | null) => void;
  moldCount: string;
  setMoldCount: (v: string) => void;
  hasOriginMold: boolean;
  globalCoef: number;
  onReset: () => void;
  decimals: boolean;
  setDecimals: (v: boolean) => void;
}) {
  const [savePending, startSave] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = Math.abs(globalCoef - 1) > 1e-4;

  const step = (d: number) => {
    const cur = Number(coefInput.replace(",", "."));
    const next = Math.max(0.1, Math.round(((Number.isFinite(cur) ? cur : 1) + d) * 100) / 100);
    setCoefInput(String(next).replace(".", ","));
  };

  const handleApply = async () => {
    if (!dirty) return;
    const k = globalCoef.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
    // Vers un seul moule : il devient le moule d'origine. Sinon le moule enregistré ne correspond plus.
    const newMold = mode === "mold" && moldTo && Number(moldCount.replace(",", ".")) === 1 ? moldTo : undefined;
    const moldNote = newMold
      ? `\n\nLe moule d'origine devient ${moldLabel(newMold)}.`
      : hasOriginMold
        ? "\n\nLe moule d'origine est effacé : les nouvelles quantités ne correspondent plus à ce moule."
        : "";
    const msg = `Enregistrer les quantités ×${k} comme nouvelle base de la recette ?${hasSubRecipes ? "\n\nLes sous-recettes qui suivent le multiplicateur gardent la quantité affichée (leur réglage dans cette recette est multiplié aussi). Les sous-recettes verrouillées ne bougent pas, et leurs recettes d'origine ne sont pas modifiées." : ""}\n\nSi cette recette sert dans une autre, l'autre garde ses quantités.${moldNote}`;
    if (!await demander(msg)) return;
    setSaveError(null);
    // La masse visée couvre aussi les sous-recettes, qui ne sont pas modifiées :
    // l'ajustement au gramme près ne vaut que pour une recette sans sous-recette.
    const targetG = mode === "mass_target" && !hasSubRecipes ? Number(massInput.replace(",", ".")) : undefined;
    startSave(async () => {
      const r = await applyMultiplierToRecipe(recipeId, globalCoef, targetG, newMold);
      if (!r.ok) return setSaveError(r.error);
      onReset();
    });
  };

  return (
    <div className="kpi kpi-mult">
      <div className="kpi-l">
        Multiplicateur
        <Help
          title="Multiplicateur"
          calc={"quantité affichée = quantité de base × multiplicateur"}
          example={<>Masse : passer de 1 400 g à 2 100 g donne ×1,5. Pivot : passer la purée de 300 g à 450 g donne aussi ×1,5.</>}
        >
          Agrandit ou réduit toute la recette sans la modifier. Trois façons de le régler :
          <br />• <b>Coef.</b> : tu tapes le multiplicateur.
          <br />• <b>Masse</b> : tu tapes la masse totale voulue
          {hasSubRecipes ? ", sous-recettes comprises (une sous-recette verrouillée garde sa quantité)" : ""}.
          <br />• <b>Pivot</b> : tu fixes la quantité d&apos;un ingrédient.
          {yieldInfo && (
            <>
              <br />• <b>Pièces</b> : tu tapes le nombre de {yieldInfo.label} voulu (rendement de la recette).
            </>
          )}
          <br />• <b>Moule</b> : tu passes d&apos;un moule à un autre (Ø18 → Ø24), ou à plusieurs
          moules plus petits. Le calcul se fait sur la surface, ou sur le volume si les deux
          hauteurs sont données.
          <br />
          <br />
          <b>Entiers</b> arrondit chaque quantité au gramme supérieur ; en mode Masse, l&apos;écart
          est réparti pour tomber pile sur la masse voulue.
        </Help>
        <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
          {dirty && (
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-icon" style={{ width: 28, height: 28 }} onClick={onReset} title="Revenir à ×1" aria-label="Revenir à ×1">
              <RotateCcw size={14} />
            </button>
          )}
        </span>
      </div>
      <div className="mrow">
        <div className="seg fl-seg">
          {(["coefficient", "mass_target", "pivot_ingredient", ...(yieldInfo ? (["pieces"] as const) : []), "mold"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? "on" : undefined} onClick={() => setMode(m)} disabled={m === "pivot_ingredient" && ingredients.length === 0}>
              {m === "coefficient" ? "Coef." : m === "mass_target" ? "Masse" : m === "pieces" ? "Pièces" : m === "mold" ? "Moule" : "Pivot"}
            </button>
          ))}
        </div>
        {mode === "coefficient" && (
          <div className="stepper">
            <button type="button" onClick={() => step(-0.1)} aria-label="Diminuer">
              <Minus size={14} />
            </button>
            <span className="x">×</span>
            <input value={coefInput} inputMode="decimal" onChange={(e) => setCoefInput(e.target.value)} aria-label="Multiplicateur" />
            <button type="button" onClick={() => step(0.1)} aria-label="Augmenter">
              <Plus size={14} />
            </button>
          </div>
        )}
        {mode === "mass_target" && (
          <div className="stepper" style={{ minWidth: 150 }}>
            <input value={massInput} inputMode="numeric" onChange={(e) => setMassInput(e.target.value)} aria-label="Masse voulue en grammes" style={{ width: 90 }} />
            <span className="x">g</span>
          </div>
        )}
        {mode === "pieces" && yieldInfo && (
          <div className="stepper" style={{ minWidth: 150 }}>
            <input value={piecesInput} inputMode="decimal" onChange={(e) => setPiecesInput(e.target.value)} aria-label={`Nombre de ${yieldInfo.label} voulu`} style={{ width: 70 }} />
            <span className="x">{yieldInfo.label}</span>
          </div>
        )}
      </div>
      {mode === "mold" && (
        <div className="mold-mult">
          <div className="mold-line">
            <span className="mold-tag">De</span>
            <MoldPicker compact label="Moule de départ" value={moldFrom} onChange={setMoldFrom} />
          </div>
          <div className="mold-line">
            <span className="mold-tag">Vers</span>
            <MoldPicker compact label="Moule voulu" value={moldTo} onChange={setMoldTo} />
          </div>
          <div className="mold-line">
            <span className="mold-tag">Nombre</span>
            <div className="stepper mold-count">
              <input value={moldCount} inputMode="numeric" onChange={(e) => setMoldCount(e.target.value)} aria-label="Nombre de moules voulus" />
            </div>
          </div>
          {(() => {
            const n = Number(moldCount.replace(",", "."));
            const why = !moldFrom ? "choisis le moule de départ" : !moldTo ? "choisis le moule voulu (dimension manquante)" : !(Number.isFinite(n) && n > 0) ? "le nombre de moules doit être au moins 1" : null;
            return why ? <p className="mold-hint mold-warn" role="alert">Reste à ×1 : {why}.</p> : null;
          })()}
          {moldFrom && moldTo && (
            <p className="mold-hint">
              À ×1, la recette remplit environ {fmtNum(moldsFilled(moldFrom, moldTo), 1)} × {moldLabel(moldTo, false)}
              {moldFrom.h && moldTo.h ? " (au volume)" : ""}.
              {!hasOriginMold && " Note le moule d'origine dans « Modifier » pour ne plus avoir à le choisir."}
            </p>
          )}
        </div>
      )}
      {mode === "pivot_ingredient" && (
        <div className="mrow" style={{ marginTop: 8 }}>
          <select className="fl-input" value={pivotId ?? ""} onChange={(e) => { const id = Number(e.target.value); setPivotId(id); const ing = ingredients.find((i) => i.id === id); if (ing) setPivotInput(pivotPrefill(ing)); }} style={{ flex: "2 1 150px", minHeight: 34, height: 34, padding: "0 30px 0 10px", fontSize: 13 }} aria-label="Ingrédient pivot">
            {ingredients.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
          <div className="stepper" style={{ flex: "1 1 100px" }}>
            <input value={pivotInput} inputMode="decimal" onChange={(e) => setPivotInput(e.target.value)} aria-label="Quantité voulue" style={{ width: "100%" }} />
            <span className="x">g</span>
          </div>
        </div>
      )}
      <div className="mrow" style={{ marginTop: 10, justifyContent: "space-between" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--soft)" }}>
            <input type="checkbox" role="switch" checked={!decimals} className="sw" onChange={() => setDecimals(!decimals)} aria-label="Arrondir au gramme supérieur" />
            Entiers
          </label>
          <Help
            title="Entiers"
            calc={"grammes : arrondi au gramme supérieur\npièces : à la pièce la plus proche (1 au moins)\ncuillères : à la ½ cuillère la plus proche"}
            example={<>×1,5 sur 2,5 g de gélatine donne 3,75 g. Avec Entiers : 4 g. En mode Masse 1 000 g, si les arrondis font 1 003 g, 3 g sont retirés sur les gros ingrédients pour tomber pile sur 1 000 g.</>}
          >
            Option activée, les quantités s&apos;affichent en nombres ronds, plus faciles à peser.
            Désactivée, elles gardent leurs décimales (le calcul exact).
            <br />
            <br />
            Ça vaut pour les ingrédients de la recette et pour les quantités écrites dans les étapes
            (mode labo compris). En mode <b>Masse</b>, l&apos;écart dû aux arrondis est repris sur les
            gros ingrédients (20 g et plus) pour garder pile la masse voulue.
            <br />
            <br />
            L&apos;option ne change que l&apos;affichage : la recette enregistrée ne bouge pas.
          </Help>
        </span>
        <span className="num" style={{ color: "var(--accent)", fontSize: 13, fontWeight: 600 }}>{formatCoef(globalCoef)}</span>
        {dirty && (
          <button type="button" className="fl-btn fl-btn-edit" data-needs="recipes.edit" style={{ height: 30, fontSize: 12.5, padding: "0 10px" }} onClick={handleApply} disabled={savePending} title="Écrit les quantités affichées comme nouvelle base de la recette">
            <Save size={14} /> {savePending ? "…" : "Enregistrer comme base"}
          </button>
        )}
      </div>
      {saveError && <p style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 6 }}>{saveError}</p>}
    </div>
  );
}

// ─────────────────────────────────────────────
// Réglage d'une sous-recette
// ─────────────────────────────────────────────

function EditSubRecipeModal({
  subRecipe,
  parentId,
  onClose,
}: {
  subRecipe: SubRecipeRow;
  parentId: number;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(subRecipe.label);
  const [calcMode, setCalcMode] = useState<Mode>(subRecipe.calcMode);
  const [calcValue, setCalcValue] = useState(String(subRecipe.calcValue).replace(".", ","));
  const usable = subRecipe.childIngredients.filter((i) => i.unit !== "QS" && i.quantityG > 0);
  const [pivotId, setPivotId] = useState<number | null>(subRecipe.pivotIngredientId ?? usable[0]?.id ?? null);
  const [isExact, setIsExact] = useState(subRecipe.isExact);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const fd = new FormData();
    fd.set("label", label);
    fd.set("calcMode", calcMode);
    fd.set("calcValue", calcValue.replace(",", "."));
    fd.set("isExact", String(isExact));
    if (calcMode === "pivot_ingredient" && pivotId) fd.set("pivotIngredientId", String(pivotId));
    const res = await updateSubRecipe(subRecipe.id, parentId, fd);
    setSubmitting(false);
    if (res.ok) onClose();
    else setError(res.error);
  };

  return (
    <ModalOverlay
      onClose={onClose}
      title={
        <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <SlidersHorizontal size={18} style={{ color: "var(--accent)" }} /> {subRecipe.label}
        </span>
      }
    >
      <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <p style={{ color: "var(--muted)", marginTop: -6 }}>Recette d&apos;origine : {subRecipe.childName}</p>
        <label style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          <span className="fl-label">Nom dans cette recette</span>
          <input className="fl-input" value={label} onChange={(e) => setLabel(e.target.value)} required maxLength={200} />
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          <span className="fl-label">Quantité</span>
          <div className="seg fl-seg" style={{ alignSelf: "flex-start" }}>
            {(["mass_target", "coefficient", "pivot_ingredient"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={calcMode === m} className={calcMode === m ? "on" : undefined} onClick={() => setCalcMode(m)} disabled={m === "pivot_ingredient" && usable.length === 0}>
                {m === "mass_target" ? "Masse cible" : m === "coefficient" ? "Coefficient" : "Pivot"}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {calcMode === "pivot_ingredient" && (
              <select className="fl-input" style={{ flex: "2 1 200px" }} value={pivotId ?? ""} onChange={(e) => setPivotId(Number(e.target.value))} aria-label="Ingrédient pivot">
                {usable.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} ({fmtNum(i.quantityG)} {i.unit ?? "g"})</option>
                ))}
              </select>
            )}
            <div style={{ position: "relative", flex: "1 1 120px" }}>
              <input type="text" inputMode="decimal" className="fl-input" value={calcValue} onChange={(e) => setCalcValue(e.target.value)} required style={{ paddingRight: 34 }} aria-label="Valeur" />
              <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: "var(--muted)", fontSize: 13 }}>
                {calcMode === "coefficient" ? "×" : "g"}
              </span>
            </div>
          </div>
          <p style={{ color: "var(--muted)", fontSize: 12.5 }}>{SUB_MODE_HELP[calcMode]}</p>
        </div>
        {calcMode === "mass_target" && (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <input type="checkbox" role="switch" checked={isExact} className="sw" onChange={() => setIsExact(!isExact)} aria-label="Masse exacte" />
            <span style={{ fontSize: 13.5, color: "var(--soft)", display: "flex", alignItems: "center" }}>
              Masse exacte
              <Help title="Masse exacte" example="Cible 250 g : sans masse exacte, les arrondis donnent 252 g ; avec, 250 g pile.">
                Les quantités sont arrondies au gramme supérieur, ce qui peut dépasser un peu la
                cible. Avec la masse exacte, l&apos;écart est retiré des plus gros ingrédients pour
                tomber pile.
              </Help>
            </span>
          </div>
        )}
        {error && <p style={{ color: "var(--danger)", fontSize: 13 }}>{error}</p>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button type="button" onClick={onClose} className="fl-btn fl-btn-secondary">Annuler</button>
          <button type="submit" disabled={submitting} className="fl-btn fl-btn-primary">{submitting ? "…" : "Enregistrer"}</button>
        </div>
      </form>
    </ModalOverlay>
  );
}

