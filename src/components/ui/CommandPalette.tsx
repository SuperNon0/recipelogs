"use client";

import { foldText } from "@/lib/textSearch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  ClipboardList,
  FileText,
  FolderOpen,
  History,
  Library,
  Package,
  Palette,
  Plus,
  Receipt,
  Search,
  Settings2,
  ShoppingBasket,
  ShoppingCart,
  Star,
  Store,
  Wheat,
  type LucideIcon,
} from "lucide-react";
import { STOP } from "./Menu";
import { useAdresseOuverte, useCan } from "@/components/auth/Permissions";
import type { Permission } from "@/lib/auth/permissions";
import { peutQuitter } from "./quitterSansPerdre";

/** Événement global pour ouvrir la recherche depuis n'importe quel bouton. */
export const OPEN_SEARCH_EVENT = "recipelog:search";

export function openSearch() {
  // Version du hub : la même recherche que Ctrl K et « Rechercher… » de la barre (components/hub/Commun.tsx).
  const hub = (window as Window & { Encre?: { recherche?: { chercher?: unknown; ouvrir?: () => unknown } } }).Encre?.recherche;
  if (hub && typeof hub.chercher === "function" && typeof hub.ouvrir === "function") {
    hub.ouvrir();
    return;
  }
  window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
}

type Item = {
  key: string;
  group: string;
  label: string;
  /** Ligne sous le nom : extrait du texte trouvé, ou l'ingrédient et sa quantité. */
  detail?: React.ReactNode;
  href: string;
  icon: LucideIcon;
  side?: string;
  color?: string | null;
};

type Results = {
  recipes: { id: number; name: string; folder: string | null; color: string | null }[];
  folders: { id: number; name: string; color: string; count: number }[];
  ingredients: { id: number; name: string; uses: number }[];
  cookbooks: { id: number; name: string }[];
  lists: { id: number; name: string }[];
  suppliers: { id: number; name: string }[];
  products: { id: number; name: string; supplierId: number; supplier: string }[];
  withIngredient: { id: number; name: string; detail: string }[];
  inText: { id: number; name: string; where: string; before: string; match: string; after: string }[];
};

const ACTIONS: (Item & { needs?: Permission })[] = [
  { key: "a-new", group: "Actions", label: "Nouvelle recette", href: "/recipes/new", icon: Plus, needs: "recipes.edit" },
  { key: "a-rec", group: "Actions", label: "Toutes les recettes", href: "/recipes", icon: BookOpen },
  { key: "a-fav", group: "Actions", label: "Favoris", href: "/favorites", icon: Star },
  { key: "a-hist", group: "Actions", label: "Historique (recettes ouvertes)", href: "/history", icon: History },
  { key: "a-cb", group: "Actions", label: "Nouveau cahier", href: "/cookbooks/new", icon: Library, needs: "cookbooks.edit" },
  { key: "a-sh", group: "Actions", label: "Nouvelle liste de courses", href: "/shopping/new", icon: ShoppingBasket, needs: "shopping.edit" },
  { key: "a-prod", group: "Actions", label: "Fiche de production", href: "/production", icon: ClipboardList },
  { key: "a-four", group: "Actions", label: "Prix fournisseurs", href: "/fournisseurs", icon: Store, needs: "costs.view" },
  { key: "a-fact", group: "Actions", label: "Factures", href: "/factures", icon: Receipt, needs: "costs.view" },
  { key: "a-com", group: "Actions", label: "Commandes fournisseurs", href: "/fournisseurs/commandes", icon: ShoppingCart, needs: "costs.view" },
  { key: "a-th", group: "Actions", label: "Thèmes PDF", href: "/settings/themes", icon: Palette, needs: "organize.edit" },
  { key: "a-set", group: "Actions", label: "Paramètres", href: "/parametres", icon: Settings2 },
];

/** Fenêtre de recherche globale, ouverte par le champ « Rechercher » des pages (Ctrl K est gardé pour le hub). */
export function CommandPalette() {
  const ouvert = useAdresseOuverte();
  const can = useCan();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Results | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setRes(null);
    setActive(0);
  }, []);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    return () => {
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setRes(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d: Results) => {
          setRes(d);
          setActive(0);
        })
        .catch(() => {});
    }, 120);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const term = q.trim().toLowerCase();
    const permises = ACTIONS.filter((a) => ouvert(a.href) && (!a.needs || can(a.needs)));
    const actions = term ? permises.filter((a) => a.label.toLowerCase().includes(term)) : permises;
    if (!res) return actions;
    return [
      ...res.recipes.map((r) => ({
        key: `r${r.id}`, group: "Recettes", label: r.name, href: `/recipes/${r.id}`,
        icon: BookOpen, side: r.folder ?? undefined, color: r.color,
      })),
      ...res.withIngredient.map((r) => ({
        key: `ri${r.id}`, group: q.includes("+") ? "Recettes avec tous ces ingrédients" : "Recettes avec cet ingrédient", label: r.name, href: `/recipes/${r.id}`,
        icon: Wheat, detail: r.detail,
      })),
      ...res.inText.map((r) => ({
        key: `rt${r.id}`, group: "Trouvé dans le texte", label: r.name, href: `/recipes/${r.id}`,
        icon: FileText, side: r.where,
        detail: (
          <>
            {r.before}
            <mark>{r.match}</mark>
            {r.after}
          </>
        ),
      })),
      ...res.folders.map((f) => ({
        key: `f${f.id}`, group: "Dossiers", label: f.name, href: `/recipes?folder=${f.id}`,
        icon: FolderOpen, side: `${f.count} recette${f.count > 1 ? "s" : ""}`, color: f.color,
      })),
      ...res.ingredients.map((i) => ({
        key: `i${i.id}`, group: "Ingrédients", label: i.name, href: `/settings/ingredients/${i.id}`,
        icon: Wheat, side: `${i.uses} recette${i.uses > 1 ? "s" : ""}`,
      })),
      ...res.cookbooks.map((c) => ({
        key: `c${c.id}`, group: "Cahiers", label: c.name, href: `/cookbooks/${c.id}`, icon: FileText,
      })),
      ...res.lists.map((l) => ({
        key: `l${l.id}`, group: "Courses", label: l.name, href: `/shopping/${l.id}`, icon: ShoppingBasket,
      })),
      ...res.suppliers.map((s) => ({
        key: `s${s.id}`, group: "Fournisseurs", label: s.name, href: `/fournisseurs/${s.id}`, icon: Store,
      })),
      ...res.products.map((p) => ({
        key: `p${p.id}`, group: "Produits achetés", label: p.name, href: `/fournisseurs/${p.supplierId}`, icon: Package, side: p.supplier,
      })),
      ...actions,
    ];
  }, [res, q]);

  const go = (it: Item | undefined) => {
    if (!it) return;
    close();
    void peutQuitter().then((oui) => {
      if (!oui) return;
      // Paramètres est une page du hub : vrai chargement.
      if (it.href === "/parametres") window.location.assign(it.href);
      else router.push(it.href);
    });
  };

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open || typeof document === "undefined") return null;

  let lastGroup = "";
  return createPortal(
    <div style={{ display: "contents" }} {...STOP}>
      <div className="sheet-veil" style={{ zIndex: 89 }} onClick={close} />
      <div className="cmdk" role="dialog" aria-label="Rechercher">
        <div className="cmdk-in">
          <button type="button" className="mob-only" onClick={close} aria-label="Fermer" style={{ background: "none", border: "none", color: "var(--accent)", display: "grid" }}>
            <ArrowLeft size={20} />
          </button>
          <Search size={18} className="desk-only" style={{ color: "var(--muted)" }} />
          <input
            ref={inputRef}
            value={q}
            placeholder={ouvert("/recipes") ? "Recette, ingrédient (jaunes + crème), mot dans les étapes…" : "Fournisseur, produit…"}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(items[active]);
              }
            }}
            autoComplete="off"
            spellCheck={false}
          />
          <span className="fl-kbd desk-only">Échap</span>
        </div>
        <div className="cmdk-list" ref={listRef}>
          {q.trim() && res && items.length === 0 && (
            <div style={{ padding: "22px 18px", color: "var(--muted)", fontSize: 13.5 }}>
              Aucun résultat pour « {q.trim()} ».
            </div>
          )}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            const Icon = it.icon;
            return (
              <div key={it.key}>
                {header && <div className="cmdk-grp">{header}</div>}
                <button
                  type="button"
                  className="cmdk-it"
                  data-active={i === active ? "true" : undefined}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(it)}
                >
                  <Icon size={17} />
                  <span className="cmdk-label">
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <Highlight text={it.label} term={q.trim()} />
                    </span>
                    {it.detail && <small className="cmdk-detail">{it.detail}</small>}
                  </span>
                  {it.side && (
                    <small style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {it.color && <span className="dot" style={{ background: it.color }} />}
                      {it.side}
                    </small>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <div className="cmdk-foot">
          <span>Flèches : naviguer</span>
          <span>Entrée : ouvrir</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const norm = foldText;
  const i = norm(text).indexOf(norm(term));
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  );
}
