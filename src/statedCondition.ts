import type { StatedCondition, StatedQuantity } from "./protocol";

/** A condition the source file states about a Part (`Part.stated`): its validation and its one-line text. Pure. */

const MAX = 24;
const text = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v.slice(0, 300) : undefined);

export function validateStated(raw: unknown): StatedCondition | undefined {
  const r = raw as { kind?: unknown; values?: unknown; analysis?: unknown } | null | undefined;
  const kind = text(r?.kind);
  if (!kind) return undefined;
  const values = (Array.isArray(r?.values) ? r.values : []).slice(0, MAX).flatMap((q: { name?: unknown; value?: unknown; unit?: unknown } | null): StatedQuantity[] => {
    const name = text(q?.name), unit = text(q?.unit), v = q?.value;
    const value = typeof v === "number" && Number.isFinite(v) ? v : text(v)
      ?? (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as [number, number, number]) : undefined);
    return name && value !== undefined ? [{ name, value, ...(unit ? { unit } : {}) }] : [];
  });
  const analysis = text(r?.analysis);
  return { kind, values, ...(analysis ? { analysis } : {}) };
}

/** E.g. "force: total force 9000000 N, direction (0, 0, -1)". */
export function conditionText(c: StatedCondition): string {
  const show = (v: StatedQuantity): string => {
    // "pressure: 0.2 MPa", not "pressure: pressure 0.2 MPa".
    const name = v.name.startsWith(c.kind) ? v.name.slice(c.kind.length).trim() : v.name;
    const value = Array.isArray(v.value) ? `(${v.value.map((x) => Number(x.toPrecision(4))).join(", ")})` : v.value;
    return `${name} ${value}${v.unit ? ` ${v.unit}` : ""}`.trim();
  };
  return c.values.length ? `${c.kind}: ${c.values.map(show).join(", ")}` : c.kind;
}
