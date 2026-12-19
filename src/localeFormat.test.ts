import { describe, it, expect, afterEach } from "vitest";
import {
  DEFAULT_DISPLAY_LOCALE,
  formatDisplayNumber,
  formatFixedNumber,
  formatGroupedNumber,
  getDisplayLocale,
  normalizeDisplayLocale,
  setDisplayLocale,
} from "./localeFormat";

afterEach(() => setDisplayLocale(DEFAULT_DISPLAY_LOCALE));

describe("localeFormat", () => {
  it("normalizes valid BCP 47 tags and falls back to en-US for garbage", () => {
    expect(normalizeDisplayLocale("es")).toBe("es");
    expect(normalizeDisplayLocale("es_ES")).toBe("es-ES");
    expect(normalizeDisplayLocale("pt-BR")).toBe("pt-BR");
    for (const bad of [undefined, null, 42, "", "  ", "not a locale", "e", "en--US", "<script>"]) {
      expect(normalizeDisplayLocale(bad)).toBe("en-US");
    }
  });

  it("uses the active display locale by default and resets on setDisplayLocale", () => {
    expect(getDisplayLocale()).toBe("en-US");
    expect(setDisplayLocale("es")).toBe("es");
    expect(getDisplayLocale()).toBe("es");
    expect(setDisplayLocale("garbage!")).toBe("en-US");
  });

  it("formats grouped counts and fixed decimals per locale", () => {
    expect(formatGroupedNumber(12480, "en-US")).toBe("12,480");
    expect(formatGroupedNumber(12480, "es")).toBe("12.480");
    expect(formatGroupedNumber(12480, "de-DE")).toBe("12.480");
    expect(formatFixedNumber(0.4123, 3, "en-US")).toBe("0.412");
    expect(formatFixedNumber(0.4123, 3, "es")).toBe("0,412");
    expect(formatDisplayNumber(1840, "es", { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe("1840,00");
  });

  it("follows the active locale after a switch and keeps independent locales explicit", () => {
    setDisplayLocale("es-ES");
    expect(formatGroupedNumber(51200)).toBe("51.200");
    expect(formatFixedNumber(0.412, 3)).toBe("0,412");
    expect(formatGroupedNumber(51200, "en-US")).toBe("51,200");
    expect(formatDisplayNumber(1234.5, "fr-FR")).toBe("1\u202f234,5");
  });
});
