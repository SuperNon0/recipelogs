import { describe, expect, it } from "vitest";
import type { MenuSpec } from "@/components/ui/Menu";
import { menuPermis } from "@/components/ui/menuPermis";

const spec: MenuSpec = {
  title: "Carte boutique",
  quick: [{ label: "PDF" }, { label: "Section", needs: "cookbooks.edit" }],
  items: [
    { label: "Ouvrir" },
    { separator: true },
    { label: "Monter", needs: "cookbooks.edit" },
    { separator: true },
    { label: "Supprimer", needs: "cookbooks.edit" },
  ],
};

describe("menuPermis : un menu ne propose que ce que le compte peut faire", () => {
  it("garde tout quand le compte a la permission", () => {
    expect(menuPermis(spec, () => true)).toEqual(spec);
  });

  it("retire les actions refusées et les séparateurs qui ne séparent plus rien", () => {
    const menu = menuPermis(spec, () => false);
    expect(menu.items).toEqual([{ label: "Ouvrir" }]);
    expect(menu.quick).toEqual([{ label: "PDF" }]);
  });

  it("garde un seul séparateur entre deux actions restantes", () => {
    const menu = menuPermis({ items: [...spec.items, { separator: true }, { label: "Aide" }] }, () => false);
    expect(menu.items).toEqual([{ label: "Ouvrir" }, { separator: true }, { label: "Aide" }]);
  });
});
