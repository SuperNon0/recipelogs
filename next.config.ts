import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { parseGitLog, type MergedPr } from "./src/lib/pr-log";

// Liste des PR fusionnées, lue dans git au moment du build et affichée dans
// Réglages → « Version et nouveautés ». Sans git (image Docker) : on lit
// .git-log.txt, que le workflow docker-image.yml écrit avant le build avec la
// même commande. Sans l'un ni l'autre : liste vide.
function mergedPrs(): MergedPr[] {
  try {
    const raw = execSync("git log --first-parent -200 --format=%cs%x1f%s%x1f%b%x1e", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseGitLog(raw);
  } catch {
    try {
      return parseGitLog(readFileSync(path.join(__dirname, ".git-log.txt"), "utf8"));
    } catch {
      return [];
    }
  }
}

const prs = mergedPrs();

const nextConfig: NextConfig = {
  // deploy.sh construit dans un dossier à part (NEXT_DIST_DIR=.next-build)
  // puis l'échange avec .next : un build raté ne casse plus le site en ligne.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  env: {
    NEXT_PUBLIC_MERGED_PRS: JSON.stringify(prs),
    // Dernier nombre du numéro de version, « V2.3.88 » (src/lib/version.ts).
    NEXT_PUBLIC_LAST_PR: prs[0] ? String(prs[0].number) : "",
    // Numéro propre à chaque build : une page ouverte avant une mise à jour le
    // compare à /api/health et se recharge (src/components/AppGuard.tsx).
    NEXT_PUBLIC_BUILD_ID: process.env.NEXT_PUBLIC_BUILD_ID || String(Date.now()),
  },
  experimental: {
    // Une mercuriale de 20 pages en photos dépasse vite 10 Mo au total.
    // Les deux limites doivent suivre : sans middlewareClientMaxBodySize,
    // Next.js coupe tout envoi de plus de 10 Mo (src/middleware.ts) et le
    // navigateur affiche « L'envoi n'a pas marché ». Chaque fichier reste
    // limité à 10 Mo (UPLOAD_MAX_BYTES, src/lib/invoiceFiles.ts).
    serverActions: {
      bodySizeLimit: "40mb",
    },
    middlewareClientMaxBodySize: "40mb",
  },
  images: {
    remotePatterns: [],
  },
  // On vérifie déjà types + lint avant chaque commit (pnpm typecheck / pnpm test).
  // On désactive ici pour que le build prod (LXC 2 Go) ne soit pas plombé par
  // ces étapes — il restait bloqué pendant ~10 min à « Linting and checking
  // validity of types ».
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Le moteur d'aperçu PDF (pdf.js) charge un « worker » publié par défaut en
  // .mjs. nginx ne connaît pas cette extension et l'envoie comme un fichier
  // binaire : le navigateur refuse alors de l'exécuter et l'aperçu échoue.
  // On le publie donc en .js, extension que tous les serveurs servent bien.
  webpack: (config) => {
    config.module.rules.push({
      test: /pdf\.worker\.min\.mjs$/,
      type: "asset/resource",
      generator: { filename: "static/media/[name].[hash].js" },
    });
    // Les briques de RecipeLog portent les classes du hub (boutons, cartes, puces).
    config.module.rules.push({
      test: /\.tsx$/,
      include: path.resolve(__dirname, "src"),
      enforce: "pre",
      use: [{ loader: path.resolve(__dirname, "hub/classes-communes.cjs") }],
    });
    // Le CSS (Tailwind) est toujours reconstruit, même quand le reste du build
    // vient du cache : le cache webpack a déjà resservi un ancien CSS sur le
    // serveur. Ça ne coûte que quelques secondes.
    config.module.rules.push({
      test: /[\\/]src[\\/]app[\\/]globals\.css$/,
      use: [{ loader: path.resolve(__dirname, "scripts/no-cache-loader.cjs") }],
    });
    return config;
  },
};

export default nextConfig;
