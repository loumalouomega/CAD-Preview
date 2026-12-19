import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import {
  canonicalTokenMap,
  checkRecipeCss,
  checkViewerCss,
  extractMarkedBlock,
  extractRecipeBlock,
  markedRecipeSection,
  markedTokenSection,
  renderRecipeSection,
  renderTokenSection,
  replaceMarkedBlock,
  replaceRecipeBlock,
  validateCanonical,
  validateRecipes,
} from './ui-tokens.mjs';
import { extractUiTokens } from './ui-drift-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doc = JSON.parse(readFileSync(path.join(ROOT, 'design/ui-tokens.json'), 'utf8'));
const recipes = JSON.parse(readFileSync(path.join(ROOT, 'design/ui-recipes.json'), 'utf8'));
const css = readFileSync(path.join(ROOT, 'media/viewer.css'), 'utf8');

describe('shared UI token generator', () => {
  it('keeps media/viewer.css byte-identical to the canonical design/ui-tokens.json section', () => {
    expect(checkViewerCss(css, doc)).toEqual({ ok: true });
    expect(extractMarkedBlock(css)).toBe(markedTokenSection(doc));
  });

  it('canonical tokens match what media/viewer.css declares (29 tokens, base + overrides)', () => {
    const base = canonicalTokenMap(doc);
    expect(Object.keys(base)).toHaveLength(29);
    const cssTokens = extractUiTokens(css);
    for (const name of Object.keys(base)) expect(cssTokens).toHaveProperty(name);
    expect(cssTokens['--ui-r-xs']).toBe(base['--ui-r-xs']);
    expect(cssTokens['--ui-s-5']).toBe(base['--ui-s-5']);
    // Last declaration wins in the flattened CSS view: HC overrides the icon
    // accent and light overrides the elevation shadows.
    expect(cssTokens['--ui-icon-accent']).toBe('currentColor');
    expect(cssTokens['--ui-elev-1']).toBe('0 1px 2px rgba(0, 0, 0, 0.12)');
    expect(base['--ui-icon-accent']).toBe('var(--vscode-button-background, var(--vscode-focusBorder, #0e639c))');
  });

  it('fails the gate when a local edit diverges from the canonical source', () => {
    const drifted = css.replace('--ui-r-xs: 3px;', '--ui-r-xs: 4px;');
    expect(drifted).not.toBe(css);
    const result = checkViewerCss(drifted, doc);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/drifted from design\/ui-tokens\.json/);
    const missing = css.replace(/\/\* GENERATED:UI_TOKENS:START[^\n]*\n/, '');
    expect(checkViewerCss(missing, doc).ok).toBe(false);
  });

  it('--write regenerates from canonical: changing a token value rewrites the CSS and the gate follows', () => {
    const updated = structuredClone(doc);
    updated.base.groups[0].tokens[0].value = '4px';
    const written = replaceMarkedBlock(css, updated);
    expect(written).toContain('--ui-r-xs: 4px;');
    expect(written).not.toContain('--ui-r-xs: 3px;');
    expect(checkViewerCss(written, updated)).toEqual({ ok: true });
    expect(checkViewerCss(written, doc).ok).toBe(false);
    expect(renderTokenSection(updated)).toContain(':root {');
  });

  it('rejects colour leaks, duplicate names and unknown overrides with clear messages', () => {
    const color = structuredClone(doc);
    color.base.groups[0].tokens[0].value = '#ff00ff';
    expect(() => validateCanonical(color)).toThrow(/carries a colour/);

    const duplicate = structuredClone(doc);
    duplicate.base.groups[0].tokens[1].name = '--ui-r-xs';
    expect(() => validateCanonical(duplicate)).toThrow(/duplicate token --ui-r-xs/);

    const unknown = structuredClone(doc);
    unknown.overrides[0].tokens[0].name = '--ui-not-declared';
    expect(() => validateCanonical(unknown)).toThrow(/not declared in base/);
  });
});

describe('shared UI recipe generator', () => {
  it('keeps media/viewer.css byte-identical to the canonical design/ui-recipes.json section', () => {
    expect(checkRecipeCss(css, recipes)).toEqual({ ok: true });
    expect(extractRecipeBlock(css)).toBe(markedRecipeSection(recipes));
    expect(recipes.recipes.map((r) => r.name)).toEqual([
      'ui-num', 'ui-glyph', 'ui-badge', 'ui-dot',
      'ui-button', 'ui-icon-button', 'ui-field', 'ui-segmented', 'ui-section-header', 'ui-toast', 'ui-spinner',
    ]);
    const rendered = renderRecipeSection(recipes);
    expect(rendered).toContain('.ui-badge:empty {');
    expect(rendered).toContain('.ui-dot-ok {');
    expect(rendered).toContain('.ui-segmented > button.active {');
    expect(rendered).toContain('@keyframes ui-spin {');
  });

  it('fails the gate when a recipe rule drifts or the markers disappear', () => {
    const drifted = css.replace('width: 14px;', 'width: 12px;');
    expect(drifted).not.toBe(css);
    const result = checkRecipeCss(drifted, recipes);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/recipes drifted from design\/ui-recipes\.json/);
    const missing = css.replace(/\/\* GENERATED:UI_RECIPES:START[^\n]*\n/, '');
    expect(checkRecipeCss(missing, recipes).ok).toBe(false);
  });

  it('--write regenerates recipes from canonical and the gate follows', () => {
    const updated = structuredClone(recipes);
    updated.recipes[0].rules[0].declarations[0][1] = 'var(--ui-font)';
    const written = replaceRecipeBlock(css, updated);
    expect(written).toContain('font-family: var(--ui-font);');
    expect(checkRecipeCss(written, updated)).toEqual({ ok: true });
    expect(checkRecipeCss(written, recipes).ok).toBe(false);
  });

  it('rejects literal colours outside theme/token vars and duplicate or malformed recipes', () => {
    const color = structuredClone(recipes);
    color.recipes[0].rules[0].declarations[0][1] = '#ff00ff';
    expect(() => validateRecipes(color)).toThrow(/carries a literal colour/);

    const duplicate = structuredClone(recipes);
    duplicate.recipes[1].name = 'ui-num';
    expect(() => validateRecipes(duplicate)).toThrow(/duplicate recipe ui-num/);

    const badSelector = structuredClone(recipes);
    badSelector.recipes[0].rules[0].selector = '.ui-num { color: red }';
    expect(() => validateRecipes(badSelector)).toThrow(/invalid selector/);

    const badKeyframes = structuredClone(recipes);
    badKeyframes.recipes.find((r) => r.name === 'ui-spinner').keyframes[0].frames[0].declarations[0][1] = '#fff';
    expect(() => validateRecipes(badKeyframes)).toThrow(/literal colour/);
  });
});
