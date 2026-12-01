/**
 * Pure parser for "Select by a typed or pasted id list" (roadmap 2.54).
 *
 * Accepts:
 * - Bare entity ids: `face-3`, `edge-0`, `solid-1`, `point-4`, `node-2`
 * - Inclusive ranges: `face-7..12` (ascending or descending, capped per range)
 * - Pasted Copy-reference lines from `formatEntityReference`:
 *     `examples/STP/bull.stp#face-12 — planar, 8,119.27 mm² (valid for 3 ops) — query {...}`
 * - Comma-, semicolon-, whitespace-, or newline-separated lists mixing any of the above.
 *
 * Unrecognized tokens are returned in `invalid` so the caller can report them
 * instead of silently ignoring typos. Pure and DOM-free.
 */

import type { EntityType } from "../protocol";
import { validateSelectorQuery, type SelectorQuery } from "../selectorQuery";

export interface ParsedEntityRef {
  entityId: string;
  entityType: EntityType;
  /** Present when parsed from a Copy-reference line carrying `(valid for N op|ops)`. */
  opCount?: number;
  /** Present when parsed from a Copy-reference line carrying `— query {...}`. */
  query?: SelectorQuery;
}

export interface ParseSelectIdListResult {
  refs: ParsedEntityRef[];
  invalid: string[];
}

/** Upper bound on a single `prefix-a..b` range to avoid accidental OOM on typos like `face-0..99999999`. */
export const MAX_ID_RANGE_SPAN = 5000;

type Prefix = "solid" | "node" | "face" | "edge" | "point";

const PREFIX_TO_TYPE: Record<Prefix, EntityType> = {
  solid: "volume",
  node: "volume",
  face: "surface",
  edge: "line",
  point: "point",
};

const SINGLE_ID_RE = /^(solid|node|face|edge|point)-(\d+)$/i;
const RANGE_ID_RE = /^(solid|node|face|edge|point)-(\d+)\.\.(\d+)$/i;
const COPY_REF_LINE_RE = /^[^\s#]*#(solid|node|face|edge|point)-(\d+)(?:\s|$)/i;
const VALID_FOR_OPS_RE = /\(valid for (\d+) ops?\)/i;
const QUERY_MARKER_RE = /(?:—|--)\s*query\s+(\{[\s\S]*\})\s*$/i;

function pushUnique(out: ParsedEntityRef[], seen: Set<string>, ref: ParsedEntityRef): void {
  const key = `${ref.entityType}:${ref.entityId}`;
  if (seen.has(key)) {
    // If a later duplicate carries a query that the earlier one lacked, keep the richer ref.
    if (ref.query) {
      const existing = out.find((r) => r.entityType === ref.entityType && r.entityId === ref.entityId);
      if (existing && !existing.query) {
        existing.query = ref.query;
        if (ref.opCount !== undefined) existing.opCount = ref.opCount;
      }
    }
    return;
  }
  seen.add(key);
  out.push(ref);
}

/** Tries to parse one full line as a Copy-reference block from `formatEntityReference`. */
function parseCopyReferenceLine(line: string): ParsedEntityRef | null {
  const m = COPY_REF_LINE_RE.exec(line);
  if (!m) return null;
  const prefix = m[1].toLowerCase() as Prefix;
  const index = Number(m[2]);
  if (!Number.isSafeInteger(index)) return null;
  const entityId = `${prefix}-${index}`;
  const entityType = PREFIX_TO_TYPE[prefix];

  let opCount: number | undefined;
  const opMatch = VALID_FOR_OPS_RE.exec(line);
  if (opMatch) {
    const n = Number(opMatch[1]);
    if (Number.isSafeInteger(n) && n >= 0) opCount = n;
  }

  let query: SelectorQuery | undefined;
  const qMatch = QUERY_MARKER_RE.exec(line);
  if (qMatch) {
    try {
      const parsed: unknown = JSON.parse(qMatch[1]);
      const valid = validateSelectorQuery(parsed);
      if (valid) query = valid;
    } catch {
      // Malformed JSON after "query" — keep the positional id without a query.
    }
  }

  return {
    entityId,
    entityType,
    ...(opCount !== undefined ? { opCount } : {}),
    ...(query !== undefined ? { query } : {}),
  };
}

/** Parses a typed or pasted id list / range / Copy-reference block. */
export function parseSelectIdList(input: string): ParseSelectIdListResult {
  const refs: ParsedEntityRef[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  const lines = input.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Full-line Copy-reference format: `<path>#face-12 — ... (valid for N ops) — query {...}`
    const copyRef = parseCopyReferenceLine(line);
    if (copyRef) {
      pushUnique(refs, seen, copyRef);
      continue;
    }

    // Otherwise split into whitespace/comma/semicolon-separated tokens.
    const tokens = line.split(/[\s,;]+/).filter(Boolean);
    for (const tok of tokens) {
      // Allow bare `#face-12` or `path#face-12` inline as well.
      const hashIdx = tok.lastIndexOf("#");
      const candidate = hashIdx >= 0 ? tok.slice(hashIdx + 1) : tok;

      const single = SINGLE_ID_RE.exec(candidate);
      if (single) {
        const prefix = single[1].toLowerCase() as Prefix;
        const index = Number(single[2]);
        if (Number.isSafeInteger(index)) {
          pushUnique(refs, seen, { entityId: `${prefix}-${index}`, entityType: PREFIX_TO_TYPE[prefix] });
          continue;
        }
      }

      const range = RANGE_ID_RE.exec(candidate);
      if (range) {
        const prefix = range[1].toLowerCase() as Prefix;
        const start = Number(range[2]);
        const end = Number(range[3]);
        const span = Math.abs(end - start);
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && span <= MAX_ID_RANGE_SPAN) {
          const step = start <= end ? 1 : -1;
          for (let i = start; step > 0 ? i <= end : i >= end; i += step) {
            pushUnique(refs, seen, { entityId: `${prefix}-${i}`, entityType: PREFIX_TO_TYPE[prefix] });
          }
          continue;
        }
      }

      invalid.push(tok);
    }
  }

  return { refs, invalid };
}

/**
 * Recognises a command-search query of the form `select <ids-or-ranges>` (e.g.
 * `"select face-3 face-7..12"`). Returns the parsed list and the raw tail when
 * at least one valid entity reference was found, or `null` so normal command
 * search proceeds untouched.
 */
export function parseSelectCommand(query: string): { tail: string; parsed: ParseSelectIdListResult } | null {
  const m = /^select\s+([\s\S]+)$/i.exec(query.trim());
  if (!m) return null;
  const tail = m[1].trim();
  if (!tail) return null;
  const parsed = parseSelectIdList(tail);
  if (parsed.refs.length === 0) return null;
  return { tail, parsed };
}
