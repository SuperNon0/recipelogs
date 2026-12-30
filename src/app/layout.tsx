import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { preparerDepart } from "@/lib/depart";
import { droits } from "@/lib/droits";
import { moduleDeLaPage, moduleEteint, pageExplication, permissionsSansModules } from "@/lib/modules";
import { Commun } from "@/components/hub/Commun";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { ZoomReset } from "@/components/ZoomReset";
import { AppGuard } from "@/components/AppGuard";
import { HorsLigne } from "@/components/HorsLigne";
import { getViewer, viewerCan, viewerPermissions } from "@/lib/auth/viewer";
import { PATH_HEADER } from "@/lib/auth/path";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionsProvider } from "@/components/auth/Permissions";
import { AccessGate } from "@/components/auth/AccessGate";
import { loadNavCounts } from "@/lib/navCounts";

/**
 * Version du hub : les barres, les couleurs, les polices et les animations viennent de l'interface commune
 * (/commun/v1/, servie par le kit dans hub/serveur.ts). RecipeLog n'écrit que le contenu de ses pages.
 */

// Les dossiers de la barre sont lus en base : jamais de page figée au build.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RecipeLog",
  description: "Gestion de recettes de pâtisserie",
  // Manifeste, icônes et réglages iPhone : ceux du kit (icônes dans hub/icones).
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/icone-192.png", type: "image/png" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }] },
  appleWebApp: { capable: true, title: "RecipeLog", statusBarStyle: "black-translucent" },
  other: { "apple-mobile-web-app-capable": "yes" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/* Avant l'affichage : couleur, thème, taille du texte choisis dans le hub (cookie partagé par tous les sites, ou cet
   appareil). Mêmes règles que commun/v1/tete.js, qui ne peut pas être chargé ici (voir components/hub/Commun.tsx). */
const APPARENCE_AVANT_AFFICHAGE = `(function(){var h=document.documentElement,d=h.dataset;try{
var m=location.hostname.split(".");if(m.length>2&&!/^[0-9.]+$/.test(location.hostname))d.encrePartage=m.slice(-2).join(".");
var p=JSON.parse(localStorage.getItem("encre-apparence")||"{}")||{},k,x=document.cookie.match(/(?:^|;\\s*)encre-apparence=([^;]*)/);
if(x){var c=JSON.parse(decodeURIComponent(x[1]))||{};if((c.t||0)>=(p.t||0))for(k in c)p[k]=c[k]}
d.accent=p.accent==="menthe"?"rose":(p.accent||d.accentDefaut);
if(p.theme==="sombre")d.theme="dark";else if(p.theme==="clair")d.theme="light";
else{d.theme=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";d.encreAuto=""}
if(/^(grande|plus-grande|tres-grande)$/.test(p.taille))d.taille=p.taille;
if(p.contraste==="renforce")d.contraste="renforce";
if(p.mouvement==="reduit")d.mouvement="reduit"}catch(e){}})()`;

function HubHtml({ children, no }: { children: React.ReactNode; no?: string }) {
  return (
    <html
      lang="fr"
      data-accent="lavande"
      data-accent-defaut="lavande"
      // Le bouton Retour est géré par Next.js : les feuilles du hub n'ajoutent pas d'étape dans l'historique.
      data-encre-sans-retour=""
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPARENCE_AVANT_AFFICHAGE }} />
        <meta name="color-scheme" content="dark light" />
        {/* Avant les styles de RecipeLog, qui s'y ajoutent : « precedence » range les feuilles dans l'ordre où React
            les trouve, celle-ci ici, celle de RecipeLog dans template.tsx. */}
        {/* eslint-disable-next-line @next/next/no-css-tags */}
        <link rel="stylesheet" href="/commun/v1/commun.css" precedence="commun" />
      </head>
      <body data-no={no} suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get(PATH_HEADER) ?? "";
  const viewer = await getViewer();
  const partage = path.startsWith("/share");

  // Ne devrait pas arriver : la façade et le middleware ne laissent entrer qu'une personne vérifiée par le hub.
  if (!partage && !viewerCan(viewer, "read")) {
    return (
      <HubHtml>
        <AccessGate viewer={viewer} logout={false} />
      </HubHtml>
    );
  }

  const { off } = await droits();
  const moduleIci = moduleDeLaPage(path);
  const eteint = moduleIci && moduleEteint([moduleIci], off);
  if (eteint) redirect(pageExplication(eteint));

  await preparerDepart();
  const nombres = partage || off.has("recettes") ? null : await loadNavCounts();
  const perms = permissionsSansModules(viewerPermissions(viewer), off);
  // Permissions absentes : les boutons marqués data-needs="…" sont masqués (styles/auth.css).
  const missing = ALL_PERMISSIONS.filter((p) => !perms.includes(p));

  return (
    <HubHtml no={missing.length ? missing.join(" ") : undefined}>
      {/* Un partage public n'a pas la barre du hub : la personne n'est pas connectée. */}
      {!partage && (
        <Suspense fallback={null}>
          <Commun nombres={nombres} />
        </Suspense>
      )}
      <PermissionsProvider permissions={perms} modulesOff={[...off]}>
        <div className="app">
          <div className="main">
            <main className="pages">
              <section className="page on app-content">{children}</section>
            </main>
          </div>
        </div>
        <CommandPalette />
      </PermissionsProvider>
      <ZoomReset />
      <AppGuard />
      <HorsLigne />
    </HubHtml>
  );
}
