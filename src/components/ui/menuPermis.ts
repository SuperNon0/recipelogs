import type { Permission } from "@/lib/auth/permissions";
import type { MenuAction, MenuEntry, MenuSpec } from "./Menu";

const isAction = (e: MenuEntry): e is MenuAction => "label" in e;

/** Le menu sans les actions refusées, ni les séparateurs devenus inutiles. */
export function menuPermis(spec: MenuSpec, can: (p: Permission) => boolean): MenuSpec {
  const permise = (e: MenuEntry) => !isAction(e) || !e.needs || can(e.needs);
  const items = spec.items.filter(permise).filter((e, i, l) => {
    if (!("separator" in e)) return true;
    // Un séparateur ne reste qu'entre deux actions.
    return i > 0 && !("separator" in l[i - 1]) && l.slice(i + 1).some(isAction);
  });
  return { ...spec, quick: spec.quick?.filter(permise), items };
}
