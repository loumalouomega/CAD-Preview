#!/usr/bin/env node
/**
 * Canonical `--ui-*` token generator for the shared design layer (mechanism (a)
 * generated copies): `design/ui-tokens.json` is the one source; the token
 * section in `media/viewer.css` between the GENERATED:UI_TOKENS markers is
 * rendered from it and checked by `npm test` (`scripts/ui-tokens.test.mjs`).
 * Consumer repositories (VSCode-MDPA-Preview, KKSS) adopt the same generator +
 * marker pattern so the tokens are copied mechanically rather than by hand.
 *
 * CLI:
 *   node scripts/ui-tokens.mjs            # same as --check
 *   node scripts/ui-tokens.mjs --write    # regenerate media/viewer.css
 *   node scripts/ui-tokens.mjs --emit-css # print the generated CSS block
 *   node scripts/ui-tokens.mjs --emit-json# print the canonical JSON
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

export const START_MARKER = "/* GENERATED:UI_TOKENS:START — design/ui-tokens.json; run node scripts/ui-tokens.mjs --write */";
export const END_MARKER = "/* GENERATED:UI_TOKENS:END */";
export const TOKENS_FILE = "design/ui-tokens.json";
export const VIEWER_CSS_FILE = "media/viewer.css";
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/;
const COLOR_TOKENS_ALLOWED = new Set(["--ui-elev-1", "--ui-elev-2", "--ui-elev-3", "--ui-icon-accent"]);

function fail(message) {
  throw new Error(`ui-tokens: ${message}`);
}

function validateToken(token, where, seen, baseNames) {
  if (!token || typeof token !== "object" || Array.isArray(token)) fail(`${where}: token must be an object`);
  if (typeof token.name !== "string" || !/^--ui-[\w-]+$/.test(token.name)) fail(`${where}: token name must start with --ui- (got ${JSON.stringify(token.name)})`);
  if (baseNames && !baseNames.has(token.name)) fail(`${where}: ${token.name} overrides a token not declared in base`);
  if (seen.has(token.name)) fail(`${where}: duplicate token ${token.name}`);
  seen.add(token.name);
  if (typeof token.value !== "string" || !token.value.trim() || /[;\n\r]/.test(token.value)) fail(`${where}: ${token.name} has an invalid value`);
  if (token.note !== undefined && (typeof token.note !== "string" || !token.note.trim() || /[*\n\r]/.test(token.note))) fail(`${where}: ${token.name} has an invalid note`);
  if (COLOR_RE.test(token.value) && !COLOR_TOKENS_ALLOWED.has(token.name)) fail(`${where}: ${token.name} carries a colour — --ui-* is metrics-only except --ui-icon-accent and elevation shadows`);
}

export function validateCanonical(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) fail("canonical document must be an object");
  if (doc.version !== 1) fail(`unsupported canonical version ${JSON.stringify(doc.version)}`);
  const base = doc.base;
  if (!base || typeof base.selector !== "string" || !Array.isArray(base.groups) || base.groups.length === 0) fail("base must {selector, groups[]}");
  const baseSeen = new Set();
  for (const [gi, group] of base.groups.entries()) {
    if (!group || typeof group !== "object" || typeof group.comment !== "string" || !Array.isArray(group.tokens) || group.tokens.length === 0) fail(`base.groups[${gi}] must {comment, tokens[]}`);
    for (const token of group.tokens) validateToken(token, `base.groups[${gi}]`, baseSeen, null);
  }
  if (!Array.isArray(doc.overrides)) fail("overrides must be an array");
  for (const [oi, block] of doc.overrides.entries()) {
    if (!block || typeof block.selector !== "string" || !Array.isArray(block.tokens) || block.tokens.length === 0) fail(`overrides[${oi}] must {selector, tokens[]}`);
    if (block.comment !== undefined && typeof block.comment !== "string") fail(`overrides[${oi}].comment must be a string`);
    const seen = new Set();
    for (const token of block.tokens) validateToken(token, `overrides[${oi}]`, seen, baseSeen);
  }
  return doc;
}

/** Canonical base + override values flattened for quick lookups (does not apply selector cascade). */
export function canonicalTokenMap(doc) {
  validateCanonical(doc);
  const out = {};
  for (const group of doc.base.groups) for (const t of group.tokens) out[t.name] = t.value;
  return out;
}

const indentLines = (text, pad) =>
  text
    .split("\n")
    .map((line) => (line.length ? pad + line : ""))
    .join("\n");

/** Renders the CSS section exactly as media/viewer.css carries it. */
export function renderTokenSection(doc) {
  validateCanonical(doc);
  const chunks = [];
  const baseLines = [`${doc.base.selector} {`];
  for (const [gi, group] of doc.base.groups.entries()) {
    if (gi > 0) baseLines.push("");
    baseLines.push(indentLines(group.comment, "  "));
    for (const token of group.tokens) {
      baseLines.push(`  ${token.name}: ${token.value};${token.note ? ` /* ${token.note} */` : ""}`);
    }
  }
  baseLines.push("}");
  chunks.push(baseLines.join("\n"));
  for (const block of doc.overrides) {
    const lines = [];
    if (block.comment) lines.push(block.comment);
    for (const selectorLine of block.selector.split("\n")) lines.push(`${selectorLine}${selectorLine.endsWith(",") ? "" : " {"}`);
    for (const token of block.tokens) lines.push(`  ${token.name}: ${token.value};`);
    lines.push("}");
    chunks.push(lines.join("\n"));
  }
  return chunks.join("\n\n");
}

export function markedTokenSection(doc) {
  return `${START_MARKER}\n${renderTokenSection(doc)}\n${END_MARKER}`;
}

/** Returns the markup between markers, including the marker lines; null when absent. */
export function extractMarkedBlock(css) {
  const start = css.indexOf(START_MARKER);
  const end = css.indexOf(END_MARKER);
  if (start < 0 || end < 0 || end < start) return null;
  return css.slice(start, end + END_MARKER.length);
}

export function replaceMarkedBlock(css, doc) {
  const start = css.indexOf(START_MARKER);
  const end = css.indexOf(END_MARKER);
  if (start < 0 || end < 0 || end < start) {
    fail(`media/viewer.css has no ${START_MARKER} / ${END_MARKER} markers`);
  }
  return css.slice(0, start) + markedTokenSection(doc) + css.slice(end + END_MARKER.length);
}

export function checkViewerCss(css, doc) {
  const expected = markedTokenSection(doc);
  const actual = extractMarkedBlock(css);
  if (actual === null) return { ok: false, message: "media/viewer.css is missing the GENERATED:UI_TOKENS markers" };
  if (actual === expected) return { ok: true };
  const firstDiff = [...actual].findIndex((ch, i) => ch !== expected[i]);
  return {
    ok: false,
    message: `media/viewer.css tokens drifted from ${TOKENS_FILE} at char ${firstDiff} — run node scripts/ui-tokens.mjs --write`,
  };
}

export async function run(argv, root = new URL("../", import.meta.url)) {
  const repoRoot = path.resolve(fileURLToPath(root));
  const canonicalPath = path.join(repoRoot, TOKENS_FILE);
  const cssPath = path.join(repoRoot, VIEWER_CSS_FILE);
  const raw = await readFile(canonicalPath, "utf8");
  const doc = validateCanonical(JSON.parse(raw));
  if (argv.includes("--emit-json")) {
    process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
    return 0;
  }
  if (argv.includes("--emit-css")) {
    process.stdout.write(`${renderTokenSection(doc)}\n`);
    return 0;
  }
  if (argv.includes("--write")) {
    const css = await readFile(cssPath, "utf8");
    await writeFile(cssPath, replaceMarkedBlock(css, doc), "utf8");
    console.log(`ui-tokens: wrote ${VIEWER_CSS_FILE} from ${TOKENS_FILE}`);
    return 0;
  }
  const css = await readFile(cssPath, "utf8");
  const result = checkViewerCss(css, doc);
  if (!result.ok) {
    console.error(`ui-tokens: ${result.message}`);
    return 1;
  }
  console.log(`ui-tokens: ${VIEWER_CSS_FILE} matches ${TOKENS_FILE}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
