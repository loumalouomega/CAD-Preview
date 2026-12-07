import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function countBareSelectorBlocks(css: string, selector: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\}|\\n)\\s*${escaped}\\s*\\{`, "g");
  return [...css.matchAll(re)].length;
}

describe("styleTokens (media/viewer.css)", () => {
  const rawCss = fs.readFileSync(path.join(ROOT, "media", "viewer.css"), "utf8");
  const css = stripComments(rawCss);

  it("defines consolidated selectors once rather than overriding them later", () => {
    for (const sel of ["#status", "#view-controls", ".panel-chevron", ".panel-icon", ".ui-field"]) {
      expect(countBareSelectorBlocks(css, sel), `duplicate rule for ${sel}`).toBe(1);
    }
  });

  it("replaces per-panel field classes with .ui-field", () => {
    for (const legacy of [".meshing-field", ".surface-field", ".tb-field", ".compose-field"]) {
      expect(css).not.toContain(legacy);
    }
  });

  it("uses VS Code theme variables for form tint badges", () => {
    for (const cls of [".edits-form-tint-add", ".edits-form-tint-cut", ".edits-form-tint-ref"]) {
      const m = css.match(new RegExp(`${cls.replace(".", "\\.")}\\s*\\{[^}]+\\}`));
      expect(m, `${cls} rule exists`).not.toBeNull();
      expect(m![0]).toContain("var(--vscode-");
    }
  });

  it("contains no retired Tier 0/1/2 section comments", () => {
    expect(rawCss).not.toMatch(/Tier\s+[012]/);
  });

  it("uses zero CSS transitions (instant state changes)", () => {
    const transitions = css.split(/\r?\n/).filter((l) => /^\s*transition\s*:/i.test(l));
    expect(transitions).toEqual([]);
  });

  it("introduces no new literal px font-sizes or border-radii outside :root", () => {
    const body = css.replace(/:root\s*\{[^}]*\}/g, "");
    const literalFontSizes = body.split(/\r?\n/).filter((l) => /font-size:\s*\d+(?:\.\d+)?px/i.test(l) && !l.includes("--ui-"));
    const literalRadii = body.split(/\r?\n/).filter((l) => /border-radius:\s*\d+(?:\.\d+)?px/i.test(l) && !l.includes("--ui-") && !/50%|999px/.test(l));
    expect(literalFontSizes.length).toBeLessThanOrEqual(11);
    expect(literalRadii.length).toBeLessThanOrEqual(11);
  });
});
