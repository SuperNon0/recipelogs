/**
 * « pnpm fiches » : écrit la liste des modules pour le panel admin (plateforme/panel/fiches.json)
 * à partir des fiches du site (src/lib/fiches.ts). tests/modules.test.ts vérifie qu'elle est à jour.
 */
import { writeFileSync } from "node:fs";
import { fichesPourLePanel } from "../src/lib/fichesPanel";

writeFileSync("plateforme/panel/fiches.json", fichesPourLePanel());
console.log("plateforme/panel/fiches.json écrit.");
