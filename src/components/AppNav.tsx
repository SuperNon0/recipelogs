"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  ChefHat,
  ClipboardList,
  History,
  House,
  MoreHorizontal,
  Library,
  Palette,
  Plus,
  Receipt,
  Search,
  Settings2,
  ShoppingBasket,
  ShoppingCart,
  Star,
  Store,
  SunMoon,
  Wheat,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAdresseOuverte, useCan } from "@/components/auth/Permissions";
import type { Permission } from "@/lib/auth/permissions";
import { fullVersion } from "@/lib/version";
import { openSearch } from "@/components/ui/CommandPalette";
import { useEscape } from "@/components/ui/useMedia";
import { useOverlayOpen } from "@/components/ui/overlay";

export type NavCounts = {
  recipes: number;
  favorites: number;
  cookbooks: number;
  lists: number;
  production: number;
  noFolder: number;
  folders: { id: number; name: string; color: string; count: number }[];
};

type NavItem = {
  href: string;
  /** Permission nécessaire (lien masqué sinon, voir styles/auth.css). */
  needs?: Permission;
  label: string;
  /** Nom court, sous l'icône de la barre du téléphone. */
  court?: string;
  icon: LucideIcon;
  match: (p: string, folder: string | null) => boolean;
  count?: (c: NavCounts) => number;
  /** Seulement pour un site sans recettes : avec elles, la page s'ouvre depuis « Prix fournisseurs ». */
  sansRecettes?: true;
};

const ACCUEIL: NavItem = { href: "/", label: "Accueil", icon: House, match: (p) => p === "/" };
const RECETTES: NavItem = { href: "/recipes", label: "Recettes", icon: BookOpen, match: (p, f) => p.startsWith("/recipes") && !f, count: (c) => c.recipes };
const FAVORIS: NavItem = { href: "/favorites", label: "Favoris", icon: Star, match: (p) => p.startsWith("/favorites"), count: (c) => c.favorites };
const HISTORIQUE: NavItem = { href: "/history", label: "Historique", icon: History, match: (p) => p.startsWith("/history") };
const CAHIERS: NavItem = { href: "/cookbooks", label: "Cahiers", icon: Library, match: (p) => p.startsWith("/cookbooks"), count: (c) => c.cookbooks };
const COURSES: NavItem = { href: "/shopping", label: "Courses", icon: ShoppingBasket, match: (p) => p.startsWith("/shopping"), count: (c) => c.lists };
const PRODUCTION: NavItem = { href: "/production", label: "Production", icon: ClipboardList, match: (p) => p.startsWith("/production"), count: (c) => c.production };
const INGREDIENTS: NavItem = { href: "/settings/ingredients", needs: "organize.edit", label: "Ingrédients", icon: Wheat, match: (p) => p.startsWith("/settings/ingredients") };
const FOURNISSEURS: NavItem = { href: "/fournisseurs", needs: "costs.view", label: "Prix fournisseurs", court: "Fournisseurs", icon: Store, match: (p) => p.startsWith("/fournisseurs") || p.startsWith("/factures") };
const FACTURES: NavItem = { href: "/factures", needs: "costs.view", label: "Factures", icon: Receipt, match: (p) => p.startsWith("/factures"), sansRecettes: true };
const COMMANDES: NavItem = { href: "/fournisseurs/commandes", needs: "costs.view", label: "Commandes", icon: ShoppingCart, match: (p) => p.startsWith("/fournisseurs/commandes"), sansRecettes: true };
const THEMES: NavItem = { href: "/settings/themes", needs: "organize.edit", label: "Thèmes PDF", icon: Palette, match: (p) => p.startsWith("/settings/themes") };
const SETTINGS: NavItem = {
  href: "/settings",
  label: "Réglages",
  icon: Settings2,
  match: (p) => p.startsWith("/settings") && !p.startsWith("/settings/themes") && !p.startsWith("/settings/ingredients"),
};

/** Menu de gauche. */
const NAV = [ACCUEIL, RECETTES, FAVORIS, HISTORIQUE, CAHIERS, COURSES, PRODUCTION, INGREDIENTS, FOURNISSEURS, FACTURES, COMMANDES];
const PIED = [THEMES, SETTINGS];

/**
 * Barre flottante du téléphone : les 4 premières pages ouvertes de cette liste, puis « Plus »
 * (encre : 5 cases au plus). Sans les recettes, les achats prennent leur place.
 */
const ONGLETS = [ACCUEIL, RECETTES, CAHIERS, COURSES, FOURNISSEURS, FACTURES, COMMANDES, PRODUCTION, FAVORIS];
const NB_ONGLETS = 4;
/** « Plus » : toutes les autres, en grandes tuiles. */
const PLUS = [FAVORIS, PRODUCTION, HISTORIQUE, RECETTES, CAHIERS, COURSES, INGREDIENTS, FOURNISSEURS, FACTURES, COMMANDES, THEMES, SETTINGS];

/** Les pages d'un module éteint, ou interdites au rôle du visiteur, ne sont pas dans les menus. */
function useMenus() {
  const adresse = useAdresseOuverte();
  const can = useCan();
  const recettes = adresse(RECETTES.href);
  const ouvertes = (liste: NavItem[]) => liste.filter((i) => adresse(i.href) && (!i.needs || can(i.needs)) && !(i.sansRecettes && recettes));
  const onglets = ouvertes(ONGLETS).slice(0, NB_ONGLETS);
  return { recettes, menu: ouvertes(NAV), pied: ouvertes(PIED), onglets, plus: ouvertes(PLUS).filter((i) => !onglets.includes(i)) };
}

/** La page du menu où l'on est : la plus précise (« Commandes » plutôt que « Prix fournisseurs »). */
function pageActive(liste: NavItem[], pathname: string, folder: string | null): NavItem | undefined {
  const precise = (i: NavItem) => (pathname.startsWith(i.href) ? i.href.length : 0);
  return liste.filter((i) => i.match(pathname, folder)).sort((a, b) => precise(b) - precise(a))[0];
}

const currentVersion = fullVersion();

/** Nom du site façon « encre » : « Log » en italique, couleur d'accent. */
function Brand({ href, external, version }: { href: string; external?: boolean; version?: boolean }) {
  return (
    <Link
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      className="brand"
    >
      <span className="mk" aria-hidden="true">
        <ChefHat size={17} />
      </span>
      <span className="wm">
        Recipe<b>Log</b>
      </span>
      {version && <span className="ver">{currentVersion}</span>}
    </Link>
  );
}

/** Menu de gauche (ordinateur, ≥ 900 px). */
export function AppSidebar(props: { siteUrl: string | null; counts: NavCounts }) {
  return (
    <Suspense fallback={<SidebarInner {...props} folder={null} pathname="" />}>
      <SidebarWithParams {...props} />
    </Suspense>
  );
}

function SidebarWithParams(props: { siteUrl: string | null; counts: NavCounts }) {
  const pathname = usePathname();
  const folder = useSearchParams().get("folder");
  return <SidebarInner {...props} folder={folder} pathname={pathname} />;
}

function SidebarInner({
  siteUrl,
  counts,
  folder,
  pathname,
}: {
  siteUrl: string | null;
  counts: NavCounts;
  folder: string | null;
  pathname: string;
}) {
  const isHome = pathname === "/";
  const { recettes, menu, pied } = useMenus();
  const active = pageActive([...menu, ...pied], pathname, folder);
  const dossier = pathname === "/recipes" ? folder : null;
  const external = Boolean(isHome && siteUrl);
  return (
    <aside className="side" aria-label="Navigation">
      <Brand href={external && siteUrl ? siteUrl : "/"} external={external} version />

      <button type="button" className="side-search" onClick={openSearch}>
        <Search size={16} />
        <span>Rechercher…</span>
        <span className="kbd">Ctrl K</span>
      </button>

      {menu.map((item) => (
        <SideLink key={item.href} item={item} counts={counts} active={item === active} />
      ))}

      {recettes && <div className="side-lbl">
        Dossiers
        <Link href="/settings/folders" data-needs="organize.edit" aria-label="Gérer les dossiers" title="Gérer les dossiers" className="side-lbl-a">
          <Plus size={14} />
        </Link>
      </div>}
      <div className="side-listes">
        {counts.folders.map((f) => {
          const ici = dossier === String(f.id);
          return (
            <Link key={f.id} href={`/recipes?folder=${f.id}`} className={ici ? "side-it on" : "side-it"} aria-current={ici ? "page" : undefined}>
              <span className="dot" style={{ background: f.color }} />
              <span className="nom">{f.name}</span>
              <span className="n">{f.count}</span>
            </Link>
          );
        })}
        {counts.noFolder > 0 && (
          <Link
            href="/recipes?folder=none"
            className={dossier === "none" ? "side-it on" : "side-it"}
            aria-current={dossier === "none" ? "page" : undefined}
          >
            <span className="dot" />
            <span className="nom">Sans dossier</span>
            <span className="n">{counts.noFolder}</span>
          </Link>
        )}
      </div>

      <div className="side-foot">
        {pied.map((item) => (
          <SideLink key={item.href} item={item} counts={counts} active={item === active} />
        ))}
      </div>
    </aside>
  );
}

function SideLink({ item, counts, active }: { item: NavItem; counts: NavCounts; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link href={item.href} data-needs={item.needs} className={active ? "side-it on" : "side-it"} aria-current={active ? "page" : undefined}>
      <Icon size={18} />
      <span className="nom">{item.label}</span>
      {item.count && <span className="n">{item.count(counts)}</span>}
    </Link>
  );
}

/** Barre du haut en verre (téléphone et tablette). */
export function AppTopBar() {
  const { menu, pied } = useMenus();
  return (
    <header className="top">
      <Brand href="/" />
      <span className="esp" />
      <button type="button" className="ib" onClick={openSearch} aria-label="Rechercher">
        <Search size={19} />
      </button>
      {menu.includes(HISTORIQUE) && (
        <Link href={HISTORIQUE.href} className="ib" aria-label={HISTORIQUE.label}>
          <History size={19} />
        </Link>
      )}
      {pied.includes(THEMES) && (
        <Link href={THEMES.href} className="ib" aria-label={THEMES.label}>
          <Palette size={19} />
        </Link>
      )}
    </header>
  );
}

/** Barre d'onglets flottante en verre flouté (téléphone et tablette). */
export function AppTabBar() {
  const pathname = usePathname();
  const [plus, setPlus] = useState(false);
  const { onglets, plus: autres } = useMenus();
  // Un dossier de recettes ouvert reste dans l'onglet Recettes.
  const ici = pageActive([...onglets, ...autres], pathname, null);
  return (
    <>
      <nav className="tabbar" aria-label="Navigation principale">
        {onglets.map((t) => {
          const Icon = t.icon;
          const active = t === ici;
          return (
            <Link key={t.href} href={t.href} className={active ? "tab on" : "tab"} aria-current={active ? "page" : undefined}>
              <span className="ti">
                <Icon size={22} />
              </span>
              {t.court ?? t.label}
            </Link>
          );
        })}
        <button
          type="button"
          className={ici && onglets.includes(ici) ? "tab" : "tab on"}
          aria-haspopup="dialog"
          aria-expanded={plus}
          onClick={() => setPlus(true)}
        >
          <span className="ti">
            <MoreHorizontal size={22} />
          </span>
          Plus
        </button>
      </nav>
      {plus && <PlusSheet pages={autres} ici={ici} onClose={() => setPlus(false)} />}
    </>
  );
}

/**
 * Feuille « Plus » : les pages sans onglet, en grandes tuiles, puis la
 * recherche. Se ferme par la croix, Échap ou en touchant une page ;
 * jamais en touchant à côté (règle de RecipeLog pour toutes les fenêtres).
 */
function PlusSheet({ pages, ici, onClose }: { pages: NavItem[]; ici: NavItem | undefined; onClose: () => void }) {
  useEscape(true, onClose);
  useOverlayOpen(true);
  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className="voile" aria-hidden="true" />
      <div className="feuille" role="dialog" aria-modal="true" aria-label="Plus">
        <div className="grab" />
        <div className="feuille-t">
          <span className="tt">Plus</span>
          <span className="esp" />
          <button type="button" className="ib" onClick={onClose} aria-label="Fermer">
            <X size={18} />
          </button>
        </div>
        <div className="q-tuiles plus-t">
          {pages.map((item) => {
            const Icon = item.icon;
            const on = item === ici;
            return (
              <Link key={item.href} href={item.href} className={on ? "qt on" : "qt"} onClick={onClose}>
                <Icon size={22} />
                {item.label}
              </Link>
            );
          })}
        </div>
        <button
          type="button"
          className="q-ext"
          onClick={() => {
            onClose();
            openSearch();
          }}
        >
          <Search size={20} />
          Rechercher…
        </button>
        <Link href="/settings#apparence" className="q-ext" onClick={onClose}>
          <SunMoon size={20} />
          Apparence : thème et couleur
        </Link>
      </div>
    </>,
    document.body,
  );
}
