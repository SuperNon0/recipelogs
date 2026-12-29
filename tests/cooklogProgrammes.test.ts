import { describe, expect, it } from "vitest";
import { recetteDepuisSchema } from "@/lib/cooklog/importLien";
import {
  PROGRAMMES, blocsAvecReglages, lireBlocs, reglageDuTexte, machineParDefaut, normaliser, problemes, resumeMachine, texteDesEtapes, tempsTotal, type Bloc, type Machine,
} from "@/lib/cooklog/programmes";

const m = (x: Partial<Machine>): Machine => ({ program: "manuel", seconds: 60, speed: 1, tempC: 0, reverse: false, accessory: "blade", pulses: 0, preheat: false, ...x });

describe("programmes CookLog", () => {
  it("le réglage par défaut de chaque programme est accepté", () => {
    for (const p of PROGRAMMES) expect(problemes(machineParDefaut(p.cle)), p.cle).toEqual([]);
  });

  it("vitesse 3 au plus en chauffe ou en sens inverse, 4 au fouet", () => {
    expect(problemes(m({ tempC: 90, speed: 4 }))).toContain("Vitesse 3 au plus en chauffe ou en sens inverse");
    expect(problemes(m({ reverse: true, speed: 4 }))).toContain("Vitesse 3 au plus en chauffe ou en sens inverse");
    expect(problemes(m({ accessory: "whisk", speed: 5 }))).toContain("Vitesse 4 au plus avec le fouet");
    expect(problemes(m({ accessory: "whisk", speed: 4 }))).toEqual([]);
    expect(problemes(m({ tempC: 100, speed: 3, reverse: true }))).toEqual([]);
  });

  it("10 min au plus aux vitesses 7 à 10", () => {
    expect(problemes(m({ speed: 7, seconds: 601 })).length).toBe(1);
    expect(problemes(m({ speed: 6, seconds: 601 }))).toEqual([]);
    expect(normaliser(m({ speed: 8, seconds: 3000 })).seconds).toBe(600);
  });

  it("températures de 5 en 5 en manuel, au degré en sous-vide, fixes en vapeur", () => {
    expect(problemes(m({ tempC: 82 })).length).toBe(1);
    expect(problemes(m({ program: "sous-vide", seconds: 3600, speed: 0, tempC: 82 }))).toEqual([]);
    expect(problemes(m({ program: "vapeur", seconds: 600, speed: 0, tempC: 100 })).length).toBe(1);
    expect(normaliser(m({ program: "vapeur", seconds: 600, tempC: 0 })).tempC).toBe(120);
  });

  it("plages de la liste de Noë (plus prudentes que CookLog)", () => {
    expect(problemes(m({ program: "mijoter", seconds: 600, speed: 0, tempC: 100 })).length).toBe(1);
    expect(problemes(m({ program: "fermenter", seconds: 600, speed: 0, tempC: 30 })).length).toBe(1);
    expect(problemes(m({ program: "mixer", seconds: 180, speed: 0 })).length).toBe(1);
    expect(problemes(m({ program: "riz", seconds: 3600, speed: 0, tempC: 100 })).length).toBe(1);
  });

  it("turbo : impulsions seulement, jamais au fouet", () => {
    expect(problemes(m({ program: "turbo", seconds: 0, speed: 0, pulses: 3 }))).toEqual([]);
    expect(problemes(m({ program: "turbo", seconds: 0, speed: 0, pulses: 3, accessory: "whisk" }))).toContain("Jamais de Turbo avec le fouet");
    expect(problemes(m({ program: "turbo", seconds: 0, speed: 0, pulses: 21 })).length).toBe(1);
  });

  it("normaliser donne toujours un réglage accepté", () => {
    for (const p of PROGRAMMES)
      for (const x of [m({ program: p.cle, seconds: 999999, speed: 10, tempC: 999, reverse: true, accessory: "whisk", pulses: 99 }), m({ program: p.cle, seconds: -3, speed: -1, tempC: -5 })])
        expect(problemes(normaliser(x)), p.cle).toEqual([]);
  });

  it("sens et préchauffage : manuel et vapeur seulement", () => {
    expect(normaliser(m({ program: "rissoler", seconds: 300, tempC: 130, reverse: true })).reverse).toBe(false);
    expect(problemes(m({ program: "mijoter", seconds: 600, speed: 0, tempC: 90, reverse: true }))).toContain("Le sens se règle seulement en Manuel");
    expect(problemes(m({ program: "vapeur", seconds: 600, speed: 0, tempC: 120, preheat: true }))).toEqual([]);
    expect(problemes(m({ tempC: 0, preheat: true }))).toContain("Le préchauffage est pour la vapeur");
    expect(tempsTotal([{ type: "etape", text: "", machine: m({ program: "vapeur", seconds: 600, speed: 0, tempC: 120, preheat: true }) }]).robot).toBe(1200);
  });

  it("résumé lisible", () => {
    expect(resumeMachine(m({ seconds: 480, tempC: 90, reverse: true }))).toBe("Manuel · 8 min · 90 °C · vit. 1 · sens inverse");
    expect(resumeMachine(machineParDefaut("mijoter"))).toBe("Mijoter · 2 h · 90 °C");
  });
});

describe("blocs d'étapes", () => {
  const blocs = [
    { type: "partie", name: "Cuisson" },
    { type: "etape", text: "Verser le lait.", weigh: { label: "Lait entier", grams: 800 } },
    { type: "etape", text: "Chauffer.", machine: m({ seconds: 480, tempC: 90, reverse: true }) },
    { type: "etape", text: "Laisser refroidir.", timer: { seconds: 3600 } },
    { type: "etape", text: "Servir." },
  ];

  it("lit des blocs corrects", () => {
    const r = lireBlocs(blocs, ["Lait entier"]);
    expect(r.ok).toBe(true);
  });

  it("refuse un réglage hors limites, en disant quelle étape", () => {
    const r = lireBlocs([{ type: "etape", text: "x" }, { type: "etape", text: "Mixer", machine: m({ tempC: 90, speed: 5 }) }], []);
    expect(r).toEqual({ ok: false, erreurs: ["Étape 2 : Vitesse 3 au plus en chauffe ou en sens inverse"] });
  });

  it("refuse une pesée d'un ingrédient absent ou trop lourde", () => {
    const r = lireBlocs([{ type: "etape", text: "", weigh: { label: "Beurre", grams: 6000 } }], ["Lait entier"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erreurs).toHaveLength(2);
  });

  it("le texte suit le multiplicateur grâce à la quantité liée", () => {
    const r = lireBlocs(blocs, ["Lait entier"]);
    if (!r.ok) throw new Error();
    expect(texteDesEtapes(r.blocs)).toBe(
      "# Cuisson\nVerser le lait. — Peser {800 g} Lait entier\nChauffer. — Robot : Manuel · 8 min · 90 °C · vit. 1 · sens inverse\nLaisser refroidir. — Minuteur 1 h\nServir.",
    );
    expect(tempsTotal(r.blocs)).toEqual({ robot: 480, minuteurs: 3600, sansDuree: 1 });
  });

  it("ignore les étapes vides", () => {
    const r = lireBlocs([{ type: "etape", text: "  " }], []);
    expect(r).toEqual({ ok: true, blocs: [] });
  });
});

describe("reglageDuTexte", () => {
  it("lit un réglage Thermomix", () => {
    const m = reglageDuTexte("Cuire 7 min / 90 °C / vit. 2")!;
    expect(m).toMatchObject({ program: "manuel", seconds: 420, tempC: 90, speed: 2 });
  });
  it("ramène une vitesse trop haute à chaud", () => {
    const m = reglageDuTexte("Mixer 1 min 100°C vitesse 6")!;
    expect(m.speed).toBe(3);
    expect(problemes(m)).toEqual([]);
  });
  it("reconnaît varoma, pétrin, sens inverse, et rien quand il n'y a pas de réglage", () => {
    expect(reglageDuTexte("Varoma 20 min vitesse 1")?.program).toBe("vapeur");
    expect(reglageDuTexte("Pétrir 2 min mode épi")?.program).toBe("petrir");
    expect(reglageDuTexte("Mijoter 10 min 100 °C sens inverse vitesse cuillère")).toMatchObject({ reverse: true, speed: 1 });
    expect(reglageDuTexte("Laisser reposer 2 h au frais")).toBeNull();
    expect(reglageDuTexte("Cuire au four 20 min à 180 °C")).toBeNull();
  });
});

describe("recetteDepuisSchema", () => {
  it("convertit une recette Thermomix publiée en schema.org", () => {
    const r = recetteDepuisSchema(
      {
        name: "Crème pâtissière",
        recipeIngredient: ["500 g de lait", "4 jaunes d'oeufs", "100 g de sucre"],
        recipeInstructions: [
          { "@type": "HowToSection", name: "Crème", itemListElement: [{ "@type": "HowToStep", text: "Mettre tous les ingrédients dans le bol." }, { "@type": "HowToStep", text: "Cuire 7 min/90°C/vitesse 4." }] },
          { "@type": "HowToStep", text: "Filmer au contact et laisser refroidir." },
        ],
      },
      "https://www.cookomix.com/recettes/creme-patissiere/",
    );
    expect(r.title).toBe("Crème pâtissière");
    expect(r.ingredients).toHaveLength(3);
    expect(r.blocs?.[0]).toEqual({ type: "partie", name: "Crème" });
    const cuire = r.blocs?.[2] as Extract<Bloc, { type: "etape" }>;
    expect(cuire.machine).toMatchObject({ program: "manuel", seconds: 420, tempC: 90, speed: 3 });
    expect(r.source).toContain("cookomix");
  });
});

describe("blocsAvecReglages", () => {
  it("met un minuteur sur le four et le repos, rien sur le reste", () => {
    const b = blocsAvecReglages("Cuire au four 20 min à 180 °C.\nLaisser reposer 1 h au frais.\nServir.");
    expect(b.map((x) => (x.type === "etape" ? x.timer?.seconds ?? null : null))).toEqual([1200, 3600, null]);
  });
});
