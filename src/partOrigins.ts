/**
 * Who made a part and under what licence (roadmap "Author and licence per
 * Part"). Facts only: what a sidecar, a download record or a file header
 * states. Missing data reads "unknown", never a default licence, and sources
 * that disagree are all kept. Pure: no vscode, no WASM.
 */
import type { PartOrigin } from "./protocol";

const FIELDS = ["source", "author", "licence"] as const;

export function validatePartOrigins(value: unknown): PartOrigin[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: PartOrigin[] = [];
  for (const raw of value.slice(0, 10)) {
    if (!raw || typeof raw !== "object") continue;
    const origin: PartOrigin = {};
    for (const key of FIELDS) {
      const text = (raw as Record<string, unknown>)[key];
      if (typeof text === "string" && text.trim()) origin[key] = text.trim().slice(0, 500);
    }
    if (Object.keys(origin).length) out.push(origin);
  }
  return out.length ? out : undefined;
}

/** `<model>.origin.json`, written beside a downloaded file so its source survives. */
export function originRecordPath(modelPath: string): string {
  return `${modelPath}.origin.json`;
}

export function parseOriginRecord(text: string): PartOrigin[] {
  try {
    return validatePartOrigins((JSON.parse(text) as { origins?: unknown }).origins) ?? [];
  } catch {
    return [];
  }
}

export function serializeOriginRecord(origins: PartOrigin[]): string {
  return JSON.stringify({ version: 1, origins }, null, 2) + "\n";
}

/** The author and organisation a STEP header's FILE_NAME states; a header never states a licence. */
export function stepHeaderOrigin(text: string): PartOrigin | undefined {
  const header = text.slice(0, 20000);
  const match = /FILE_NAME\s*\(\s*'(?:[^']|'')*'\s*,\s*'(?:[^']|'')*'\s*,\s*\(([^()]*)\)\s*,\s*\(([^()]*)\)/.exec(header);
  if (!match) return undefined;
  const names = [match[1], match[2]]
    .flatMap((list) => [...list.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'").trim()))
    .filter((name) => name && !/^(unknown|none|author|organi[sz]ation)$/i.test(name));
  return names.length ? { source: "STEP file header", author: [...new Set(names)].join(", ") } : undefined;
}

/** A Part's own origins plus those of the file it sits in, without repeats. */
export function effectiveOrigins(own: PartOrigin[] | undefined, ofModel: PartOrigin[]): PartOrigin[] {
  const seen = new Set<string>();
  return [...(own ?? []), ...ofModel].filter((o) => {
    const key = FIELDS.map((f) => o[f] ?? "").join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One cell of a table: every stated value, or "unknown". */
export function originText(origins: PartOrigin[], field: keyof PartOrigin): string {
  const values = [...new Set(origins.map((o) => o[field]).filter((v): v is string => !!v))];
  return values.length ? values.join(" / ").replace(/[\t\r\n]+/g, " ") : "unknown";
}
